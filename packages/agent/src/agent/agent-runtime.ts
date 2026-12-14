import {
  AgentRuntimeError,
  assertWithinBudgetCaps,
  attachThreeZoneCacheTelemetry,
  boundAndSpillZone3Observation,
  boundZone3ObservationSync,
  buildOpenAiMessagesFromThreeZone,
  calculateMeasuredTurnCost,
  compileThreeZoneContext,
  computeQuoteHash,
  createTurnObservationBudget,
  DEFAULT_OBSERVATION_PREVIEW_MAX_BYTES,
  DEFAULT_OBSERVATION_SPILL_THRESHOLD_BYTES,
  DEFAULT_PER_TURN_OBSERVATION_CAP_BYTES,
  estimateAgentTurnCost,
  extractAndStripThinkingBlocks,
  formatCoverageDisclosureForZone2,
  persistCompactionToHarness,
  runQccePipeline,
  ThreeZoneInvariantError,
  truncateUtf8OnCharBoundary,
  utf8ByteLength,
  validateZone1PeerInvariance,
  type AgentFallbackReason,
  type AgentProviderConfig,
  type AgentToolCall,
  type AgentTurnUsage,
  type CompiledThreeZoneContext,
  type ContextRef,
  type DialogueEntry,
  type EvidenceCard,
  type PeerAgentContext,
  type QueryCoverageMetadata,
  type SnapshotFact,
  type StratifiedCostEstimate,
} from "@kveria/core";
import {
  formatL0SpansForTrailingTurn,
  selectDeterministicL0Spans,
  type L0SourceSpan,
  type SelectDeterministicL0SpansResult,
} from "@kveria/retrieval";
import { formatMatchedSkillsForTrailingTurn } from "../skills/discovery.ts";
import type { SkillDescriptor } from "../skills/types.ts";
import {
  invokeOpenAiCompatibleChat,
  type OpenAiChatMessage,
} from "./openai-adapter.ts";
import type { PromptRevisionSnapshot } from "./prompt-revisions.ts";
import type {
  AgentTurnRequest,
  AgentTurnResult,
  BuiltInAgentRuntimeOptions,
} from "./types.ts";

const MAX_EVIDENCE_PROMPT_BYTES = 4096;
const DEFAULT_FALLBACK_FTS_LIMIT = 8;

/** Snapshot of active session spend, turns, and Zone 1 prefix-cache state. */
export interface AgentSessionStats {
  /** Total completed turns in the current session. */
  readonly turnCount: number;
  /** Cumulative estimated USD spend across completed turns. */
  readonly cumulativeSessionUsd: number;
  /** Zone 1 SHA-256 digest from the most recent completed turn, if any. */
  readonly previousZone1Sha256?: string;
  /** Zone 1a static protocol + tool-schema SHA-256 digest from the most recent completed turn, if any. */
  readonly previousZone1aSha256?: string;
  /** Zone 1b policy SHA-256 digest from the most recent completed turn, if any. */
  readonly previousZone1bSha256?: string;
  /** Task-start pinned Zone 1b prompt revision SHA-256, if active. */
  readonly pinnedPromptRevisionSha256?: string;
  /** Number of Zone 3 dialogue entries currently buffered in session history. */
  readonly dialogueLength: number;
  /** Measured cached prompt tokens from the most recent completed turn, if reported. */
  readonly lastCachedTokens?: number;
  /** Measured cache read ratio (`[0, 1]`) from the most recent completed turn, if reported. */
  readonly lastCacheReadRatio?: number;
  /** Active `<= 12 KiB` `ContextRef` summarizing compacted head turns, if any. */
  readonly activeContextRef?: ContextRef;
  /** Cumulative number of oversized payloads spilled to `VaultBlobStore` in this session. */
  readonly spilledBlobCount?: number;
}

/** Built-in OpenAI-compatible / intranet agent runtime with stratified cost governance. */
export interface BuiltInAgentRuntime {
  /** Active provider configuration bound to this runtime instance. */
  readonly provider: AgentProviderConfig;
  /**
   * Computes a pure pre-flight stratified cost estimate without mutating session
   * state or issuing any outbound network request.
   *
   * @param request Turn request parameters and optional overrides.
   * @returns Stratified pre-flight cost estimate with UX tier and display badge.
   * @throws {AgentRuntimeError} With `INVALID_CONFIG` if token limits or pricing are invalid.
   */
  estimateTurnCost(request: AgentTurnRequest): StratifiedCostEstimate;
  /**
   * Executes one agent turn with pre-flight budget/confirmation gating, bounded
   * tool calling or open-weight single-turn grounded synthesis, and graceful
   * `L0` + `FTS5` fallback on transient provider failures.
   *
   * @param request Turn prompt, optional tools, confirmation handler, and `AbortSignal`.
   * @returns Grounded turn result with spend tracking and optional fallback metadata.
   * @throws {AgentRuntimeError} On budget caps, declined confirmation, abort, loop limit, or non-retryable config/provider errors.
   */
  runTurn(request: AgentTurnRequest): Promise<AgentTurnResult>;
  /**
   * Returns current session spend, completed turn count, and Zone 1 prefix-cache digest.
   *
   * @returns Immutable snapshot of active session metrics.
   */
  getSessionStats(): AgentSessionStats;
  /**
   * Clears Zone 3 session history, prefix-cache digest, and cumulative spend,
   * promoting any boundary-queued prompt revision on `promptRevisionManager`.
   *
   * @returns Nothing.
   */
  resetSession(): void;
  /**
   * Advances to a new task boundary without clearing Zone 3 dialogue, promoting
   * any queued approved Zone 1b revision (`pendingNextBoundaryRevisionSha256`)
   * and pinning the updated hash in `sessions.pinned_prompt_revision_sha256`.
   *
   * @returns Newly pinned prompt revision SHA-256, if any.
   */
  advanceTaskBoundary(): string | undefined;
  /**
   * Immediately applies an approved Zone 1b prompt revision mid-session (user
   * "Apply now" acknowledgment of one cold KV-cache write), updating both runtime
   * state and `sessions.pinned_prompt_revision_sha256`.
   *
   * @param sha256 Optional approved revision SHA-256 (defaults to pending boundary or active revision).
   * @returns Newly pinned prompt revision SHA-256, if any.
   * @throws {AgentRuntimeError} With `INVALID_CONFIG` if `sha256` is missing or unapproved.
   */
  applyPromptRevisionNow(sha256?: string): string | undefined;
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  if (error instanceof AgentRuntimeError && error.code === "ABORTED") {
    return true;
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    return true;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return true;
  }
  return false;
}

function boundEvidenceCards(
  cards: readonly EvidenceCard[],
  maxBytes = MAX_EVIDENCE_PROMPT_BYTES,
): readonly EvidenceCard[] {
  const bounded: EvidenceCard[] = [];
  let usedBytes = 0;
  for (const card of cards) {
    const cardBytes = Buffer.byteLength(card.excerpt, "utf8");
    if (bounded.length > 0 && usedBytes + cardBytes > maxBytes) {
      break;
    }
    if (cardBytes > maxBytes && bounded.length === 0) {
      const truncated = truncateUtf8OnCharBoundary(card.excerpt, maxBytes);
      bounded.push({ ...card, excerpt: truncated });
      break;
    }
    usedBytes += cardBytes;
    bounded.push(card);
  }
  return bounded;
}

function formatEvidenceCardsForZone2(cards: readonly EvidenceCard[]): string {
  if (cards.length === 0) {
    return "No local grounded evidence cards matched this query.";
  }
  return cards
    .map(
      (card, index) =>
        `[${index + 1}] source=${card.sourceId} span=${card.startOffset}-${card.endOffset} sha256=${card.quoteHash.slice(0, 12)}: ${card.excerpt}`,
    )
    .join("\n");
}

function buildStatusBanner(reason: AgentFallbackReason): string {
  switch (reason) {
    case "rate-limited":
      return "Provider rate limit reached (HTTP 429). Showing local L0 and FTS5 grounded evidence instead.";
    case "network-offline":
      return "Provider is offline or unreachable. Showing local L0 and FTS5 grounded evidence instead.";
    case "timeout":
      return "Provider request timed out. Showing local L0 and FTS5 grounded evidence instead.";
    case "provider-error":
      return "Provider returned a temporary server error. Showing local L0 and FTS5 grounded evidence instead.";
  }
}

function buildDegradedFallbackAnswer(
  banner: string,
  cards: readonly EvidenceCard[],
  coverage?: QueryCoverageMetadata,
): string {
  const coverageLine =
    coverage !== undefined
      ? `\nCoverage: ${coverage.disclosure.badgeLabel} — ${coverage.disclosure.message}`
      : "";
  if (cards.length === 0) {
    return `${banner}${coverageLine}\n\nNo matching local L0 or FTS5 evidence cards were found in the active Vault.`;
  }
  const lines = cards.map(
    (card, index) =>
      `${index + 1}. [${card.sourceId} @ ${card.startOffset}-${card.endOffset}] ${card.excerpt}`,
  );
  return `${banner}${coverageLine}\n\nGrounded local evidence:\n${lines.join("\n")}`;
}

async function retrieveLocalEvidence(
  question: string,
  request: AgentTurnRequest,
  options: BuiltInAgentRuntimeOptions,
): Promise<readonly EvidenceCard[]> {
  if (request.signal?.aborted) {
    throw new AgentRuntimeError("ABORTED", "Agent request aborted by caller.", {
      cause: new DOMException("The operation was aborted.", "AbortError"),
    });
  }

  const customRetriever =
    request.retrieveFallbackEvidence ?? options.retrieveFallbackEvidence;
  if (customRetriever !== undefined) {
    const cards = await customRetriever(question, request.signal);
    return boundEvidenceCards(cards);
  }

  if (options.database !== undefined) {
    const ftsHits = options.database.searchChunksFts(
      question,
      DEFAULT_FALLBACK_FTS_LIMIT,
    );
    const cards: EvidenceCard[] = ftsHits.map((hit) => ({
      id: hit.chunkId,
      sourceId: hit.docId,
      commitSeq: 0,
      startOffset: 0,
      endOffset: hit.content.length,
      quoteHash: computeQuoteHash(hit.content),
      excerpt: hit.content,
      score: Math.abs(hit.rank),
      viaNeighborExpansion: false,
    }));
    return boundEvidenceCards(cards);
  }

  if (options.qcceCorpus !== undefined) {
    const pipelineResult = runQccePipeline({
      query: question,
      maxCommitSeq: options.maxCommitSeq ?? Number.MAX_SAFE_INTEGER,
      topK: DEFAULT_FALLBACK_FTS_LIMIT,
      maxContextBytes: MAX_EVIDENCE_PROMPT_BYTES,
      corpus: options.qcceCorpus,
    });
    return pipelineResult.cards;
  }

  return [];
}

function mergeUsage(
  accumulated: AgentTurnUsage | undefined,
  stepUsage: AgentTurnUsage | undefined,
): AgentTurnUsage | undefined {
  if (stepUsage === undefined) {
    return accumulated;
  }
  if (accumulated === undefined) {
    return stepUsage;
  }
  const sumOptional = (a?: number, b?: number): number | undefined => {
    if (a === undefined && b === undefined) {
      return undefined;
    }
    return (a ?? 0) + (b ?? 0);
  };
  const promptTokens = sumOptional(
    accumulated.promptTokens,
    stepUsage.promptTokens,
  );
  const cachedPromptTokens = sumOptional(
    accumulated.cachedPromptTokens,
    stepUsage.cachedPromptTokens,
  );
  const cacheCreationPromptTokens = sumOptional(
    accumulated.cacheCreationPromptTokens,
    stepUsage.cacheCreationPromptTokens,
  );
  const uncachedPromptTokens = sumOptional(
    accumulated.uncachedPromptTokens,
    stepUsage.uncachedPromptTokens,
  );
  const cacheReadRatio =
    promptTokens !== undefined && cachedPromptTokens !== undefined
      ? promptTokens > 0
        ? Math.min(1, Math.max(0, cachedPromptTokens / promptTokens))
        : 0
      : undefined;
  return {
    promptTokens,
    cachedPromptTokens,
    cacheCreationPromptTokens,
    uncachedPromptTokens,
    cacheReadRatio,
    completionTokens: sumOptional(
      accumulated.completionTokens,
      stepUsage.completionTokens,
    ),
    totalTokens: sumOptional(accumulated.totalTokens, stepUsage.totalTokens),
  };
}

function roundMicroUsd(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value * 1_000_000) / 1_000_000;
}

function resolveEffectiveMaxOutputTokens(
  requestMaxOutputTokens: number | undefined,
  policyMaxOutputTokens: number,
): number {
  if (requestMaxOutputTokens === undefined) {
    return policyMaxOutputTokens;
  }
  if (!Number.isFinite(requestMaxOutputTokens) || requestMaxOutputTokens < 0) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      "request.maxOutputTokens must be a finite non-negative number.",
    );
  }
  return Math.min(Math.floor(requestMaxOutputTokens), policyMaxOutputTokens);
}

function buildExpandedWireEstimate(
  baseCompiled: CompiledThreeZoneContext,
  wireMessages: readonly OpenAiChatMessage[],
  systemMessageCount: number,
  priorZone1Sha256: string | undefined,
  provider: AgentProviderConfig,
  maxOutputTokens: number,
  confirmationThresholdUsd: number,
  isBatchBuild: boolean | undefined,
  previousUsage?: AgentTurnUsage,
): StratifiedCostEstimate {
  const expandedDialogue: DialogueEntry[] = [];
  const toolCallPayloads: string[] = [];
  for (let i = systemMessageCount; i < wireMessages.length; i += 1) {
    const msg = wireMessages[i];
    if (msg === undefined) {
      continue;
    }
    const role: DialogueEntry["role"] =
      msg.role === "user" || msg.role === "assistant" || msg.role === "tool"
        ? msg.role
        : "assistant";
    expandedDialogue.push({
      id: `wire-${i}`,
      role,
      content: msg.content ?? "",
    });
    if (msg.tool_calls !== undefined && msg.tool_calls.length > 0) {
      toolCallPayloads.push(JSON.stringify(msg.tool_calls));
    }
  }
  // Trailing Zone 2 + agent context are already serialized inside `wireMessages`.
  const expandedContext: CompiledThreeZoneContext = {
    ...baseCompiled,
    zone2SemiStaticSnapshot: "",
    trailingAgentContext: undefined,
    zone3AppendOnlyDialogue: expandedDialogue,
  };
  return estimateAgentTurnCost({
    compiledContext: expandedContext,
    previousZone1Sha256: priorZone1Sha256,
    provider,
    maxOutputTokens,
    confirmationThresholdUsd,
    isBatchBuild,
    extraInputText:
      toolCallPayloads.length > 0 ? toolCallPayloads.join("\n") : undefined,
    previousUsage,
  });
}

function validatePositiveOptionalBudget(
  value: number | undefined,
  label: string,
): void {
  if (value === undefined) {
    return;
  }
  if (!Number.isFinite(value) || value <= 0) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      `${label} must be a positive finite number.`,
    );
  }
}

function validateNonNegativeOptionalBudget(
  value: number | undefined,
  label: string,
): void {
  if (value === undefined) {
    return;
  }
  if (!Number.isFinite(value) || value < 0) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      `${label} must be a non-negative finite number.`,
    );
  }
}

function validateRuntimeOptions(options: BuiltInAgentRuntimeOptions): void {
  const { budgetPolicy } = options;
  if (
    !Number.isInteger(budgetPolicy.maxToolLoopSteps) ||
    budgetPolicy.maxToolLoopSteps < 0
  ) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      "budgetPolicy.maxToolLoopSteps must be a non-negative integer.",
    );
  }
  if (
    !Number.isFinite(budgetPolicy.maxOutputTokens) ||
    budgetPolicy.maxOutputTokens < 0
  ) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      "budgetPolicy.maxOutputTokens must be a finite non-negative number.",
    );
  }
  if (
    !Number.isFinite(budgetPolicy.dialogueBudgetBytes) ||
    budgetPolicy.dialogueBudgetBytes <= 0
  ) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      "budgetPolicy.dialogueBudgetBytes must be a positive finite number.",
    );
  }
  validatePositiveOptionalBudget(
    budgetPolicy.observationSpillThresholdBytes,
    "budgetPolicy.observationSpillThresholdBytes",
  );
  validateNonNegativeOptionalBudget(
    budgetPolicy.perTurnObservationCapBytes,
    "budgetPolicy.perTurnObservationCapBytes",
  );
  validateNonNegativeOptionalBudget(
    budgetPolicy.observationPreviewMaxBytes,
    "budgetPolicy.observationPreviewMaxBytes",
  );
  try {
    validateZone1PeerInvariance(
      options.zone1aProtocolRules ?? options.frozenSystemRules ?? [],
      options.agentContext,
      options.zone1bPolicyRules,
      options.zone1aToolSchemas,
    );
  } catch (error) {
    if (error instanceof ThreeZoneInvariantError) {
      throw new AgentRuntimeError("INVALID_CONFIG", error.message, {
        cause: error,
      });
    }
    throw error;
  }
}

/**
 * Creates a built-in Kveria agent runtime integrating Wheel-TS Three-Zone prefix
 * caching, stratified cost estimation & budget caps, write-time 4 KiB blob spilling,
 * zero thinking persistence, `<= 12 KiB` `ContextRef` compaction, open-weight
 * single-turn synthesis, and graceful `L0` + `FTS5` fallback on provider outages.
 *
 * Time Complexity: O(R + F + N) per turn for Three-Zone context compilation,
 * plus bounded `O(maxToolLoopSteps)` provider/tool iterations.
 * Space Complexity: O(R + F + N) for bounded Zone 3 history.
 *
 * @param options Provider, budget policy, immutable Zone 1 rules, and optional stores.
 * @returns Stateful `BuiltInAgentRuntime` instance for the current session.
 * @throws {AgentRuntimeError} With `INVALID_CONFIG` if budget policy parameters are invalid.
 */
export function createBuiltInAgentRuntime(
  options: BuiltInAgentRuntimeOptions,
): BuiltInAgentRuntime {
  validateRuntimeOptions(options);

  const zone1aRules = [
    ...(options.zone1aProtocolRules ?? options.frozenSystemRules ?? []),
  ];
  const zone1aToolSchemas = options.zone1aToolSchemas;
  const revisionManager = options.promptRevisionManager;
  const effectiveHarnessDb =
    options.harnessDatabase ?? revisionManager?.harnessDatabase;
  const dialogueHistory: DialogueEntry[] = [];
  const entryIdToDbTurnId = new Map<string, string>();
  const spillThresholdBytes =
    options.budgetPolicy.observationSpillThresholdBytes ??
    DEFAULT_OBSERVATION_SPILL_THRESHOLD_BYTES;
  const perTurnObservationCapBytes =
    options.budgetPolicy.perTurnObservationCapBytes ??
    DEFAULT_PER_TURN_OBSERVATION_CAP_BYTES;
  const previewMaxBytes =
    options.budgetPolicy.observationPreviewMaxBytes ??
    DEFAULT_OBSERVATION_PREVIEW_MAX_BYTES;

  let activeZone1bRules: readonly string[] | undefined =
    options.zone1bPolicyRules !== undefined
      ? [...options.zone1bPolicyRules]
      : undefined;
  let pinnedPromptRevisionSha256: string | undefined =
    options.pinnedPromptRevisionSha256;
  let previousZone1Sha256: string | undefined;
  let previousZone1aSha256: string | undefined;
  let previousZone1bSha256: string | undefined;
  let previousUsage: AgentTurnUsage | undefined;
  let cumulativeSessionUsd = 0;
  let turnCounter = 0;
  let resetGeneration = 0;
  let activeContextRef: ContextRef | undefined;
  let spilledBlobCount = 0;

  function resolveSessionId(
    requestAgentContext?: PeerAgentContext,
  ): string | undefined {
    return (
      options.sessionId ??
      requestAgentContext?.sessionId ??
      options.agentContext?.sessionId
    );
  }

  function validateZone1bRulesOrThrow(
    rules: readonly string[] | undefined,
  ): void {
    try {
      validateZone1PeerInvariance(
        zone1aRules,
        options.agentContext,
        rules,
        zone1aToolSchemas,
      );
    } catch (error) {
      if (error instanceof ThreeZoneInvariantError) {
        throw new AgentRuntimeError("INVALID_CONFIG", error.message, {
          cause: error,
        });
      }
      throw error;
    }
  }

  function resolveApprovedRevisionOrThrow(
    sha256: string,
  ): PromptRevisionSnapshot {
    if (revisionManager === undefined) {
      throw new AgentRuntimeError(
        "INVALID_CONFIG",
        "Cannot resolve prompt revision without promptRevisionManager.",
      );
    }
    const rev = revisionManager.getRevision(sha256);
    if (rev === undefined) {
      throw new AgentRuntimeError(
        "INVALID_CONFIG",
        `Prompt revision not found: ${sha256}`,
      );
    }
    if (rev.status !== "approved") {
      throw new AgentRuntimeError(
        "INVALID_CONFIG",
        `Prompt revision ${sha256} is not approved (status: ${rev.status}).`,
      );
    }
    return rev;
  }

  function syncPinnedRevisionAtStartOrBoundary(
    forceBoundarySwitch: boolean,
  ): string | undefined {
    const initSessionId = resolveSessionId();
    if (revisionManager === undefined) {
      if (
        pinnedPromptRevisionSha256 !== undefined &&
        effectiveHarnessDb !== undefined
      ) {
        const record = effectiveHarnessDb.getPromptRevision(
          pinnedPromptRevisionSha256,
        );
        if (record !== undefined && record.approvedBy === null) {
          throw new AgentRuntimeError(
            "INVALID_CONFIG",
            `Cannot pin unapproved prompt revision ${pinnedPromptRevisionSha256}.`,
          );
        }
      }
      return pinnedPromptRevisionSha256;
    }

    const existingSession =
      initSessionId !== undefined
        ? effectiveHarnessDb?.getSession(initSessionId)
        : undefined;

    if (
      !forceBoundarySwitch &&
      options.pinnedPromptRevisionSha256 === undefined &&
      existingSession?.pinnedPromptRevisionSha256 !== null &&
      existingSession?.pinnedPromptRevisionSha256 !== undefined
    ) {
      const pinnedRev = resolveApprovedRevisionOrThrow(
        existingSession.pinnedPromptRevisionSha256,
      );
      validateZone1bRulesOrThrow(pinnedRev.rules);
      activeZone1bRules = [...pinnedRev.rules];
      pinnedPromptRevisionSha256 = pinnedRev.sha256;
      return pinnedPromptRevisionSha256;
    }

    let targetRev: PromptRevisionSnapshot | undefined;
    if (
      !forceBoundarySwitch &&
      options.pinnedPromptRevisionSha256 !== undefined
    ) {
      targetRev = resolveApprovedRevisionOrThrow(
        options.pinnedPromptRevisionSha256,
      );
    } else {
      revisionManager.applyPendingRevisionAtBoundary();
      targetRev = revisionManager.getActiveRevision();
    }

    if (targetRev !== undefined) {
      validateZone1bRulesOrThrow(targetRev.rules);
      activeZone1bRules = [...targetRev.rules];
      pinnedPromptRevisionSha256 = targetRev.sha256;
      if (existingSession !== undefined && initSessionId !== undefined) {
        revisionManager.pinRevisionForSession(initSessionId, {
          revisionSha256: targetRev.sha256,
          forceBoundarySwitch: true,
        });
      }
    }

    return pinnedPromptRevisionSha256;
  }

  syncPinnedRevisionAtStartOrBoundary(false);

  function compileTurnContext(
    userEntry: DialogueEntry,
    semiStaticFacts: readonly SnapshotFact[] = [],
    agentContext: PeerAgentContext | undefined = options.agentContext,
    request?: Pick<
      AgentTurnRequest,
      "touchedPaths" | "producedCommits" | "agentContext"
    >,
  ): {
    readonly compiled: CompiledThreeZoneContext;
    readonly userEntry: DialogueEntry;
  } {
    try {
      const compiled = compileThreeZoneContext({
        zone1aProtocolRules: zone1aRules,
        zone1aToolSchemas,
        zone1bPolicyRules: activeZone1bRules,
        zone1bRevisionSha256: pinnedPromptRevisionSha256,
        semiStaticFacts,
        dialogue: [...dialogueHistory, userEntry],
        dialogueBudgetBytes: options.budgetPolicy.dialogueBudgetBytes,
        agentContext,
        priorContextRef: activeContextRef,
        sessionId: resolveSessionId(agentContext),
        touchedDocs: request?.touchedPaths,
        commitIds: request?.producedCommits,
      });
      return { compiled, userEntry };
    } catch (error) {
      if (error instanceof ThreeZoneInvariantError) {
        throw new AgentRuntimeError("INVALID_CONFIG", error.message, {
          cause: error,
        });
      }
      throw error;
    }
  }

  function finalizeCompiledTelemetry(
    compiled: CompiledThreeZoneContext,
    usage: AgentTurnUsage | undefined,
  ): CompiledThreeZoneContext {
    if (usage?.cachedPromptTokens === undefined) {
      return compiled;
    }
    return attachThreeZoneCacheTelemetry(compiled, {
      promptTokens: usage.promptTokens,
      cachedTokens: usage.cachedPromptTokens,
      cacheWriteTokens: usage.cacheCreationPromptTokens,
      cacheReadRatio: usage.cacheReadRatio,
    });
  }

  function persistTurnToHarness(
    sessionId: string | undefined,
    compiled: CompiledThreeZoneContext,
    entries: readonly DialogueEntry[],
    usage: AgentTurnUsage | undefined,
  ): void {
    const harnessDb = effectiveHarnessDb;
    if (harnessDb === undefined || sessionId === undefined) {
      return;
    }
    const fkSafePinnedSha =
      pinnedPromptRevisionSha256 !== undefined &&
      harnessDb.getPromptRevision(pinnedPromptRevisionSha256) !== undefined
        ? pinnedPromptRevisionSha256
        : null;
    const existingSession = harnessDb.getSession(sessionId);
    if (existingSession === undefined) {
      harnessDb.createSession({
        id: sessionId,
        vaultId: options.vaultId ?? "default",
        runtimeKind: "builtin",
        pinnedPromptRevisionSha256: fkSafePinnedSha,
      });
    } else if (
      existingSession.pinnedPromptRevisionSha256 === null &&
      fkSafePinnedSha !== null
    ) {
      harnessDb.pinSessionPromptRevision(sessionId, fkSafePinnedSha);
    }

    const genSuffix = resetGeneration > 0 ? `:r${resetGeneration}` : "";
    for (const entry of entries) {
      const dbTurnId = `${sessionId}:${entry.id}${genSuffix}`;
      if (harnessDb.getTurn(dbTurnId) !== undefined) {
        continue;
      }
      const preview =
        entry.preview ?? truncateUtf8OnCharBoundary(entry.content, 512);
      harnessDb.appendTurn({
        id: dbTurnId,
        sessionId,
        role: entry.role,
        contentPreview: preview,
        contentBlobSha256: entry.blobSha256 ?? null,
        contentByteLength: entry.byteLength ?? utf8ByteLength(entry.content),
        zone2Snapshot:
          entry.role === "user" && compiled.zone2SemiStaticSnapshot.length > 0
            ? compiled.zone2SemiStaticSnapshot
            : null,
        promptRevisionSha256: fkSafePinnedSha,
        touchedPaths: entry.touchedPaths,
        producedCommits: entry.producedCommits,
      });
      entryIdToDbTurnId.set(entry.id, dbTurnId);
    }

    if (
      compiled.appliedCompactionTier > 0 &&
      compiled.contextRef !== undefined
    ) {
      const anchorEntry = entries[0];
      const anchorTurnId =
        anchorEntry !== undefined
          ? entryIdToDbTurnId.get(anchorEntry.id)
          : undefined;
      if (anchorTurnId !== undefined) {
        persistCompactionToHarness({
          harnessDatabase: harnessDb,
          sessionId,
          turnId: anchorTurnId,
          contextRef: compiled.contextRef,
          zone1Bytes: compiled.zone1ByteLength,
          zone2Bytes: utf8ByteLength(compiled.zone2SemiStaticSnapshot),
          zone3Bytes: compiled.totalZone3Bytes,
          droppedFromTurnId:
            entryIdToDbTurnId.get(compiled.contextRef.span.fromEntryId) ?? null,
          droppedToTurnId:
            entryIdToDbTurnId.get(compiled.contextRef.span.toEntryId) ?? null,
          cachedTokens: usage?.cachedPromptTokens ?? null,
        });
      }
    }
  }

  function appendL0CoverageFacts(
    semiStaticFacts: SnapshotFact[],
    request: AgentTurnRequest,
  ): SelectDeterministicL0SpansResult | undefined {
    if (options.database === undefined) {
      return undefined;
    }
    const spanResult = selectDeterministicL0Spans({
      query: request.question,
      database: options.database,
      ledger: options.ledger,
      topK: request.l0SpanTopK ?? options.l0SpanTopK,
      maxBytes: request.l0SpanBudgetBytes ?? options.l0SpanBudgetBytes,
      onlyUnextracted: true,
      locale: request.locale ?? options.locale,
    });
    semiStaticFacts.push({
      key: "coverage_disclosure",
      value: formatCoverageDisclosureForZone2(spanResult.coverage),
    });
    if (spanResult.spans.length > 0) {
      semiStaticFacts.push({
        key: "unextracted_source_spans",
        value: formatL0SpansForTrailingTurn(spanResult.spans),
      });
    }
    return spanResult;
  }

  function appendSkillFacts(
    semiStaticFacts: SnapshotFact[],
    request: AgentTurnRequest,
    sessionId: string | undefined,
  ): readonly string[] {
    const maxSkills =
      options.skillMaxCount !== undefined
        ? Math.max(1, Math.floor(options.skillMaxCount))
        : undefined;
    const selected: SkillDescriptor[] = [];
    const seen = new Set<string>();

    const tryPushSkill = (skill: SkillDescriptor): void => {
      if (seen.has(skill.name)) {
        return;
      }
      if (maxSkills !== undefined && selected.length >= maxSkills) {
        return;
      }
      seen.add(skill.name);
      selected.push(skill);
    };

    for (const explicitSkill of request.activeSkills ?? []) {
      tryPushSkill(explicitSkill);
    }

    if (
      options.skillCatalog !== undefined &&
      (maxSkills === undefined || selected.length < maxSkills)
    ) {
      const matched = options.skillCatalog.matchForPrompt(request.question, {
        sessionId,
        includeTriggerMatches: request.autoMatchSkills,
        maxSkills:
          maxSkills !== undefined
            ? Math.max(1, maxSkills - selected.length)
            : undefined,
        maxBytes: options.skillMaxBytes,
      });
      for (const hit of matched) {
        tryPushSkill(hit.skill);
      }
    }

    if (selected.length === 0) {
      return [];
    }

    const formatted = formatMatchedSkillsForTrailingTurn(selected, {
      maxBytes: options.skillMaxBytes,
    });
    if (formatted.length > 0) {
      semiStaticFacts.push({
        key: "active_skills",
        value: formatted,
      });
    }
    return selected.map((skill) => skill.name);
  }

  return {
    provider: options.provider,

    estimateTurnCost(request: AgentTurnRequest): StratifiedCostEstimate {
      const boundUser = boundZone3ObservationSync({
        id: `turn-${turnCounter + 1}-user`,
        role: "user",
        rawContent: request.question,
        spillThresholdBytes,
        previewMaxBytes,
        touchedPaths: request.touchedPaths,
        producedCommits: request.producedCommits,
      });
      const semiStaticFacts: SnapshotFact[] = [
        ...(request.semiStaticFacts ?? []),
      ];
      appendL0CoverageFacts(semiStaticFacts, request);
      const effectiveAgentContext =
        request.agentContext ?? options.agentContext;
      appendSkillFacts(
        semiStaticFacts,
        request,
        resolveSessionId(effectiveAgentContext),
      );
      const { compiled } = compileTurnContext(
        boundUser.entry,
        semiStaticFacts,
        effectiveAgentContext,
        request,
      );
      const effectiveMaxOutputTokens = resolveEffectiveMaxOutputTokens(
        request.maxOutputTokens,
        options.budgetPolicy.maxOutputTokens,
      );
      return estimateAgentTurnCost({
        compiledContext: compiled,
        previousZone1Sha256,
        provider: options.provider,
        maxOutputTokens: effectiveMaxOutputTokens,
        confirmationThresholdUsd: options.budgetPolicy.confirmationThresholdUsd,
        isBatchBuild: request.isBatchBuild,
        previousUsage,
      });
    },

    async runTurn(request: AgentTurnRequest): Promise<AgentTurnResult> {
      if (request.signal?.aborted) {
        throw new AgentRuntimeError(
          "ABORTED",
          "Agent request aborted by caller.",
          {
            cause: new DOMException("The operation was aborted.", "AbortError"),
          },
        );
      }

      const nextTurnId = turnCounter + 1;
      const canUseTools =
        options.provider.featureFlags.toolCalling === true &&
        (request.tools?.length ?? 0) > 0;
      const effectiveMaxOutputTokens = resolveEffectiveMaxOutputTokens(
        request.maxOutputTokens,
        options.budgetPolicy.maxOutputTokens,
      );
      const effectiveAgentContext =
        request.agentContext ?? options.agentContext;
      const effectiveSessionId = resolveSessionId(effectiveAgentContext);
      const turnObservationBudget = createTurnObservationBudget(
        perTurnObservationCapBytes,
      );
      const turnSpilledBlobHashes: string[] = [];

      // Open-weight degradation: retrieve local grounded evidence cards upfront and
      // embed into Zone 2 so Zone 1 remains frozen and no `tools` payload is sent.
      let preRetrievedCards: readonly EvidenceCard[] = [];
      const semiStaticFacts: SnapshotFact[] = [
        ...(request.semiStaticFacts ?? []),
      ];
      const l0SpanResult = appendL0CoverageFacts(semiStaticFacts, request);
      const l0FallbackSpans: readonly L0SourceSpan[] | undefined =
        l0SpanResult?.spans;
      const activatedSkillNames = appendSkillFacts(
        semiStaticFacts,
        request,
        effectiveSessionId,
      );
      if (!options.provider.featureFlags.toolCalling) {
        preRetrievedCards = await retrieveLocalEvidence(
          request.question,
          request,
          options,
        );
        semiStaticFacts.push({
          key: "grounded_evidence",
          value: formatEvidenceCardsForZone2(preRetrievedCards),
        });
      }

      const boundUser = await boundAndSpillZone3Observation({
        id: `turn-${nextTurnId}-user`,
        role: "user",
        rawContent: request.question,
        spillThresholdBytes,
        previewMaxBytes,
        touchedPaths: request.touchedPaths,
        producedCommits: request.producedCommits,
        blobStore: options.blobStore,
        onSpillBlob: options.onSpillBlob,
      });
      if (boundUser.strippedThinkingText.length > 0) {
        request.onThinkingDelta?.(boundUser.strippedThinkingText);
      }
      if (boundUser.blobSha256 !== undefined) {
        turnSpilledBlobHashes.push(boundUser.blobSha256);
      }
      if (boundUser.truncated) {
        turnObservationBudget.consume(boundUser.writtenBytes);
      }

      const { compiled, userEntry } = compileTurnContext(
        boundUser.entry,
        semiStaticFacts,
        effectiveAgentContext,
        request,
      );
      const costEstimate = estimateAgentTurnCost({
        compiledContext: compiled,
        previousZone1Sha256,
        provider: options.provider,
        maxOutputTokens: effectiveMaxOutputTokens,
        confirmationThresholdUsd: options.budgetPolicy.confirmationThresholdUsd,
        isBatchBuild: request.isBatchBuild,
        previousUsage,
      });

      // Enforce hard budget caps BEFORE any outbound network call.
      assertWithinBudgetCaps(
        costEstimate,
        cumulativeSessionUsd,
        options.budgetPolicy,
      );

      if (costEstimate.tier === "confirmation-required") {
        if (request.onConfirmCost === undefined) {
          throw new AgentRuntimeError(
            "COST_CONFIRMATION_DECLINED",
            "Turn requires explicit cost confirmation before calling provider.",
          );
        }
        const confirmed = await request.onConfirmCost(costEstimate);
        if (!confirmed) {
          throw new AgentRuntimeError(
            "COST_CONFIRMATION_DECLINED",
            "User declined cost confirmation for agent turn.",
          );
        }
      }

      const wireMessages: OpenAiChatMessage[] =
        buildOpenAiMessagesFromThreeZone(
          compiled,
          compiled.zone3AppendOnlyDialogue.at(-1)?.id === userEntry.id
            ? undefined
            : userEntry.content,
        );
      const systemMessageCount =
        compiled.zone1FrozenSystemPrefix.length > 0 ? 1 : 0;
      const toolMap = new Map(
        (request.tools ?? []).map((tool) => [tool.name, tool]),
      );
      const toolCallsExecuted: AgentToolCall[] = [];
      const newDialogueEntries: DialogueEntry[] = [userEntry];
      let toolLoopSteps = 0;
      let completedRemoteCalls = 0;
      let turnAccruedUsd = 0;
      let accumulatedUsage: AgentTurnUsage | undefined;
      let lastStepUsage: AgentTurnUsage | undefined;
      let finalAnswer: string;
      let spendCommitted = false;

      const commitTurnSpend = () => {
        if (spendCommitted) {
          return;
        }
        spendCommitted = true;
        if (turnAccruedUsd > 0) {
          cumulativeSessionUsd = roundMicroUsd(
            cumulativeSessionUsd + turnAccruedUsd,
          );
        }
        if (completedRemoteCalls > 0) {
          previousZone1Sha256 = compiled.zone1Sha256;
          previousZone1aSha256 = compiled.zone1aSha256;
          previousZone1bSha256 = compiled.zone1bSha256;
          if (accumulatedUsage !== undefined) {
            previousUsage = accumulatedUsage;
          }
        }
      };

      try {
        while (true) {
          if (request.signal?.aborted) {
            throw new AgentRuntimeError(
              "ABORTED",
              "Agent request aborted by caller.",
              {
                cause: new DOMException(
                  "The operation was aborted.",
                  "AbortError",
                ),
              },
            );
          }

          let stepEstimate = costEstimate;
          if (completedRemoteCalls > 0) {
            stepEstimate = buildExpandedWireEstimate(
              compiled,
              wireMessages,
              systemMessageCount,
              compiled.zone1Sha256,
              options.provider,
              effectiveMaxOutputTokens,
              options.budgetPolicy.confirmationThresholdUsd,
              request.isBatchBuild,
              lastStepUsage ?? previousUsage,
            );
            const combinedTurnEstimate: StratifiedCostEstimate = {
              ...stepEstimate,
              estimatedMinUsd: roundMicroUsd(
                turnAccruedUsd + stepEstimate.estimatedMinUsd,
              ),
              estimatedWorstCaseUsd: roundMicroUsd(
                turnAccruedUsd + stepEstimate.estimatedWorstCaseUsd,
              ),
            };
            assertWithinBudgetCaps(
              combinedTurnEstimate,
              cumulativeSessionUsd,
              options.budgetPolicy,
            );
          }

          const completion = await invokeOpenAiCompatibleChat({
            provider: options.provider,
            messages: wireMessages,
            tools: canUseTools ? request.tools : undefined,
            responseFormat: request.responseFormat,
            maxOutputTokens: effectiveMaxOutputTokens,
            temperature: request.temperature,
            signal: request.signal,
            fetchFn: options.fetchFn,
            hostScopedFetch: options.hostScopedFetch,
          });
          completedRemoteCalls += 1;
          lastStepUsage = completion.usage;
          accumulatedUsage = mergeUsage(accumulatedUsage, completion.usage);
          const stepCost = calculateMeasuredTurnCost({
            provider: options.provider,
            usage: completion.usage,
            fallbackEstimate: stepEstimate,
          });
          turnAccruedUsd = roundMicroUsd(turnAccruedUsd + stepCost.totalUsd);

          const strippedStepContent = extractAndStripThinkingBlocks(
            completion.content,
          );
          if (strippedStepContent.thinkingText.length > 0) {
            request.onThinkingDelta?.(strippedStepContent.thinkingText);
          }

          if (!canUseTools || completion.toolCalls.length === 0) {
            finalAnswer = strippedStepContent.cleanText;
            break;
          }

          if (toolLoopSteps >= options.budgetPolicy.maxToolLoopSteps) {
            throw new AgentRuntimeError(
              "TOOL_LOOP_EXCEEDED",
              `Agent tool loop exceeded maxToolLoopSteps (${options.budgetPolicy.maxToolLoopSteps}).`,
            );
          }

          toolLoopSteps += 1;
          wireMessages.push({
            role: "assistant",
            content:
              strippedStepContent.cleanText.length > 0
                ? strippedStepContent.cleanText
                : null,
            tool_calls: completion.rawToolCalls,
          });

          for (const toolCall of completion.toolCalls) {
            if (request.signal?.aborted) {
              throw new AgentRuntimeError(
                "ABORTED",
                "Agent request aborted by caller.",
                {
                  cause: new DOMException(
                    "The operation was aborted.",
                    "AbortError",
                  ),
                },
              );
            }
            const toolStartMs = performance.now();
            const toolDef = toolMap.get(toolCall.name);
            let rawToolResult: string | Record<string, unknown>;
            let toolStatus: "ok" | "error" = "ok";
            if (toolDef === undefined) {
              toolStatus = "error";
              rawToolResult = {
                error: "UNKNOWN_TOOL",
                toolName: toolCall.name,
              };
            } else if (toolCall.parsedArguments === undefined) {
              toolStatus = "error";
              rawToolResult = {
                error: "INVALID_TOOL_ARGUMENTS",
                toolName: toolCall.name,
              };
            } else {
              rawToolResult = await toolDef.execute(
                toolCall.parsedArguments,
                request.signal,
              );
            }
            const toolDurationMs = Math.max(
              0,
              Math.round(performance.now() - toolStartMs),
            );

            const boundTool = await boundAndSpillZone3Observation({
              id: `turn-${nextTurnId}-tool-${toolCallsExecuted.length + 1}`,
              role: "tool",
              rawContent: rawToolResult,
              toolName: toolCall.name,
              callId: toolCall.id,
              status: toolStatus,
              durationMs: toolDurationMs,
              spillThresholdBytes,
              previewMaxBytes,
              remainingTurnBytes: turnObservationBudget.remainingBytes,
              blobStore: options.blobStore,
              onSpillBlob: options.onSpillBlob,
            });
            turnObservationBudget.consume(boundTool.writtenBytes);
            if (boundTool.strippedThinkingText.length > 0) {
              request.onThinkingDelta?.(boundTool.strippedThinkingText);
            }
            if (boundTool.blobSha256 !== undefined) {
              turnSpilledBlobHashes.push(boundTool.blobSha256);
            }

            toolCallsExecuted.push(toolCall);
            wireMessages.push({
              role: "tool",
              tool_call_id: toolCall.id,
              content: boundTool.entry.content,
            });
            newDialogueEntries.push(boundTool.entry);
          }
        }
      } catch (error) {
        commitTurnSpend();

        if (isAbortError(error, request.signal)) {
          if (error instanceof AgentRuntimeError && error.code === "ABORTED") {
            throw error;
          }
          throw new AgentRuntimeError(
            "ABORTED",
            "Agent request aborted by caller.",
            {
              cause: new DOMException(
                "The operation was aborted.",
                "AbortError",
              ),
            },
          );
        }

        const shouldDegrade =
          request.allowDegradedFallback !== false &&
          error instanceof AgentRuntimeError &&
          error.retryable &&
          error.fallbackReason !== undefined;
        if (!shouldDegrade) {
          throw error;
        }

        const fallbackCards =
          preRetrievedCards.length > 0
            ? preRetrievedCards
            : await retrieveLocalEvidence(request.question, request, options);
        const reason = error.fallbackReason;
        if (reason === undefined) {
          throw error;
        }
        const banner = buildStatusBanner(reason);
        const fallbackAnswer = buildDegradedFallbackAnswer(
          banner,
          fallbackCards,
          l0SpanResult?.coverage,
        );

        const compiledWithTelemetry = finalizeCompiledTelemetry(
          compiled,
          accumulatedUsage,
        );

        return {
          answer: fallbackAnswer,
          degradedToL0Fts5: true,
          fallbackReason: reason,
          statusBanner: banner,
          evidenceCards: fallbackCards,
          toolCallsExecuted,
          toolLoopSteps,
          usedToolCalling: canUseTools,
          costEstimate,
          estimatedActualUsd: turnAccruedUsd,
          cumulativeSessionUsd,
          zone1Sha256: compiled.zone1Sha256,
          zone1aSha256: compiled.zone1aSha256,
          zone1bSha256: compiled.zone1bSha256,
          ...(pinnedPromptRevisionSha256 !== undefined
            ? { pinnedPromptRevisionSha256 }
            : {}),
          zone1CacheHit: costEstimate.zone1CacheHit,
          usage: accumulatedUsage,
          cachedTokens: compiledWithTelemetry.cachedTokens,
          cacheReadRatio:
            compiledWithTelemetry.cacheReadRatio ??
            accumulatedUsage?.cacheReadRatio,
          compiledContext: compiledWithTelemetry,
          spilledBlobHashes:
            turnSpilledBlobHashes.length > 0
              ? turnSpilledBlobHashes
              : undefined,
          contextRef: compiledWithTelemetry.contextRef,
          ...(l0SpanResult !== undefined
            ? { coverage: l0SpanResult.coverage }
            : {}),
          ...(l0FallbackSpans !== undefined ? { l0FallbackSpans } : {}),
          ...(activatedSkillNames.length > 0 ? { activatedSkillNames } : {}),
        };
      }

      commitTurnSpend();
      turnCounter = nextTurnId;

      const boundAssistant = await boundAndSpillZone3Observation({
        id: `turn-${nextTurnId}-assistant`,
        role: "assistant",
        rawContent: finalAnswer,
        spillThresholdBytes,
        previewMaxBytes,
        touchedPaths: request.touchedPaths,
        producedCommits: request.producedCommits,
        blobStore: options.blobStore,
        onSpillBlob: options.onSpillBlob,
      });
      if (boundAssistant.blobSha256 !== undefined) {
        turnSpilledBlobHashes.push(boundAssistant.blobSha256);
      }
      newDialogueEntries.push(boundAssistant.entry);

      if (compiled.appliedCompactionTier > 0) {
        const survivingPrior =
          compiled.zone3AppendOnlyDialogue.at(-1)?.id === userEntry.id
            ? compiled.zone3AppendOnlyDialogue.slice(0, -1)
            : compiled.zone3AppendOnlyDialogue;
        dialogueHistory.length = 0;
        dialogueHistory.push(...survivingPrior, ...newDialogueEntries);
        activeContextRef = compiled.contextRef;
      } else {
        dialogueHistory.push(...newDialogueEntries);
      }

      spilledBlobCount += turnSpilledBlobHashes.length;
      persistTurnToHarness(
        effectiveSessionId,
        compiled,
        newDialogueEntries,
        accumulatedUsage,
      );

      const compiledWithTelemetry = finalizeCompiledTelemetry(
        compiled,
        accumulatedUsage,
      );

      return {
        answer: finalAnswer,
        degradedToL0Fts5: false,
        evidenceCards: preRetrievedCards,
        toolCallsExecuted,
        toolLoopSteps,
        usedToolCalling: canUseTools,
        costEstimate,
        estimatedActualUsd: turnAccruedUsd,
        cumulativeSessionUsd,
        zone1Sha256: compiled.zone1Sha256,
        zone1aSha256: compiled.zone1aSha256,
        zone1bSha256: compiled.zone1bSha256,
        ...(pinnedPromptRevisionSha256 !== undefined
          ? { pinnedPromptRevisionSha256 }
          : {}),
        zone1CacheHit: costEstimate.zone1CacheHit,
        usage: accumulatedUsage,
        cachedTokens: compiledWithTelemetry.cachedTokens,
        cacheReadRatio:
          compiledWithTelemetry.cacheReadRatio ??
          accumulatedUsage?.cacheReadRatio,
        compiledContext: compiledWithTelemetry,
        spilledBlobHashes:
          turnSpilledBlobHashes.length > 0 ? turnSpilledBlobHashes : undefined,
        contextRef: compiledWithTelemetry.contextRef,
        ...(l0SpanResult !== undefined
          ? { coverage: l0SpanResult.coverage }
          : {}),
        ...(l0FallbackSpans !== undefined ? { l0FallbackSpans } : {}),
        ...(activatedSkillNames.length > 0 ? { activatedSkillNames } : {}),
      };
    },

    getSessionStats(): AgentSessionStats {
      return {
        turnCount: turnCounter,
        cumulativeSessionUsd,
        previousZone1Sha256,
        previousZone1aSha256,
        previousZone1bSha256,
        pinnedPromptRevisionSha256,
        dialogueLength: dialogueHistory.length,
        lastCachedTokens: previousUsage?.cachedPromptTokens,
        lastCacheReadRatio: previousUsage?.cacheReadRatio,
        activeContextRef,
        spilledBlobCount,
      };
    },

    resetSession(): void {
      dialogueHistory.length = 0;
      entryIdToDbTurnId.clear();
      previousZone1Sha256 = undefined;
      previousZone1aSha256 = undefined;
      previousZone1bSha256 = undefined;
      previousUsage = undefined;
      cumulativeSessionUsd = 0;
      turnCounter = 0;
      resetGeneration += 1;
      activeContextRef = undefined;
      spilledBlobCount = 0;
      if (revisionManager !== undefined) {
        syncPinnedRevisionAtStartOrBoundary(true);
      }
    },

    advanceTaskBoundary(): string | undefined {
      return syncPinnedRevisionAtStartOrBoundary(true);
    },

    applyPromptRevisionNow(sha256?: string): string | undefined {
      if (revisionManager === undefined) {
        throw new AgentRuntimeError(
          "INVALID_CONFIG",
          "applyPromptRevisionNow requires a promptRevisionManager.",
        );
      }
      let targetRev: PromptRevisionSnapshot | undefined;
      if (sha256 !== undefined) {
        targetRev = resolveApprovedRevisionOrThrow(sha256);
        revisionManager.rollbackToRevision(targetRev.sha256, {
          applyImmediately: true,
        });
      } else {
        targetRev =
          revisionManager.applyPendingRevisionAtBoundary() ??
          revisionManager.getActiveRevision();
      }
      if (targetRev === undefined) {
        return pinnedPromptRevisionSha256;
      }
      validateZone1bRulesOrThrow(targetRev.rules);
      activeZone1bRules = [...targetRev.rules];
      pinnedPromptRevisionSha256 = targetRev.sha256;

      const sessionId = resolveSessionId();
      if (
        sessionId !== undefined &&
        effectiveHarnessDb?.getSession(sessionId) !== undefined
      ) {
        revisionManager.pinRevisionForSession(sessionId, {
          revisionSha256: targetRev.sha256,
          forceBoundarySwitch: true,
        });
      }
      return pinnedPromptRevisionSha256;
    },
  };
}
