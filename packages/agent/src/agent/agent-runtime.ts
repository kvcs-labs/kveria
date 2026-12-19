import { randomUUID } from "node:crypto";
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
  DEFAULT_ZONE1_BUDGET_BYTES,
  DEFAULT_ZONE2_BUDGET_BYTES,
  estimateAgentTurnCost,
  extractAndStripThinkingBlocks,
  formatCoverageDisclosureForZone2,
  persistCompactionToHarness,
  runQccePipeline,
  scrubContextTextK10,
  ThreeZoneInvariantError,
  truncateUtf8OnCharBoundary,
  utf8ByteLength,
  validateZone1PeerInvariance,
  type AgentErrorCode,
  type AgentFallbackReason,
  type AgentProviderConfig,
  type AgentToolCall,
  type AgentToolDefinition,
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
import type {
  CitedNoteSpan,
  CompactionAction,
  HarnessBillingMode,
} from "@kveria/storage";
import { formatMatchedSkillsForTrailingTurn } from "../skills/discovery.ts";
import type { SkillDescriptor } from "../skills/types.ts";
import {
  invokeOpenAiCompatibleChat,
  type OpenAiChatMessage,
} from "./openai-adapter.ts";
import type { PromptRevisionSnapshot } from "./prompt-revisions.ts";
import type {
  AgentApprovalDecision,
  AgentApprovalOperationKind,
  AgentApprovalRequest,
  AgentStreamEvent,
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
  /**
   * Cancels the currently executing turn via its internal `AbortController`, if any.
   *
   * @returns `true` if an active turn was signaled to abort, `false` if idle.
   */
  cancelRun(): boolean;
}

/** Alias of `BuiltInAgentRuntime` for callers referencing `AgentRuntime`. */
export type AgentRuntime = BuiltInAgentRuntime;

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

function createAbortRuntimeError(): AgentRuntimeError {
  return new AgentRuntimeError("ABORTED", "Agent request aborted by caller.", {
    cause: new DOMException("The operation was aborted.", "AbortError"),
  });
}

function linkAbortSignals(
  callerSignal: AbortSignal | undefined,
  turnController: AbortController,
): () => void {
  if (callerSignal === undefined) {
    return () => {};
  }
  if (callerSignal.aborted) {
    turnController.abort(callerSignal.reason);
    return () => {};
  }
  const onAbort = (): void => {
    turnController.abort(callerSignal.reason);
  };
  callerSignal.addEventListener("abort", onAbort, { once: true });
  return () => {
    callerSignal.removeEventListener("abort", onAbort);
  };
}

async function awaitWithAbort<T>(
  work: Promise<T> | T,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) {
    throw createAbortRuntimeError();
  }
  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      reject(createAbortRuntimeError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([Promise.resolve(work), abortPromise]);
  } finally {
    if (onAbort !== undefined) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

function defaultCapabilityForOperation(
  opKind: AgentApprovalOperationKind,
): string {
  switch (opKind) {
    case "vault_write":
      return "vault:write";
    case "prompt_proposal":
      return "prompt:propose";
    case "process_spawn":
      return "process:spawn";
    case "external_network":
      return "network:outbound";
  }
}

function resolveToolApprovalSpec(toolDef: AgentToolDefinition):
  | {
      readonly operationKind: AgentApprovalOperationKind;
      readonly capability: string;
    }
  | undefined {
  const op = toolDef.operationKind;
  if (op === "vault_read") {
    if (toolDef.requiresApproval === true) {
      return {
        operationKind: "vault_write",
        capability: toolDef.capability ?? "vault:write",
      };
    }
    return undefined;
  }
  if (
    op === "vault_write" ||
    op === "prompt_proposal" ||
    op === "process_spawn" ||
    op === "external_network"
  ) {
    return {
      operationKind: op,
      capability: toolDef.capability ?? defaultCapabilityForOperation(op),
    };
  }
  if (toolDef.requiresApproval === true) {
    return {
      operationKind: "vault_write",
      capability: toolDef.capability ?? "vault:write",
    };
  }
  return undefined;
}

function extractTargetFromToolArgs(
  args: Record<string, unknown>,
): string | undefined {
  for (const key of ["filePath", "relativePath", "path", "url", "command"]) {
    const val = args[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return truncateUtf8OnCharBoundary(val.trim(), 200);
    }
  }
  return undefined;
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

function collectCitedSpans(
  cards: readonly EvidenceCard[],
  l0Spans: readonly L0SourceSpan[] | undefined,
): CitedNoteSpan[] {
  const spans: CitedNoteSpan[] = [];
  const seen = new Set<string>();

  for (const span of l0Spans ?? []) {
    const key = `${span.docId}:${span.startOffset}:${span.endOffset}:${span.quoteSha256}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    spans.push({
      docId: span.docId,
      title: span.relativePath,
      charStart: span.startOffset,
      charEnd: span.endOffset,
      sha256: span.quoteSha256,
    });
  }

  for (const card of cards) {
    const key = `${card.sourceId}:${card.startOffset}:${card.endOffset}:${card.quoteHash}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    spans.push({
      docId: card.sourceId,
      title: card.sourceId,
      charStart: card.startOffset,
      charEnd: card.endOffset,
      sha256: card.quoteHash,
    });
  }

  return spans;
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
  const dialogueHistory: DialogueEntry[] = [...(options.initialDialogue ?? [])];
  const entryIdToDbTurnId = new Map<string, string>();
  const sessionApprovedCapabilities = new Set<string>(
    options.initialApprovedCapabilities ?? [],
  );
  const redactPersistedText =
    options.redactPersistedText ?? ((text: string) => text);
  const nowTimestamp = options.nowIso ?? (() => new Date().toISOString());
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
  let turnCounter = options.initialTurnCounter ?? 0;
  let nextTurnSequence = options.initialTurnCounter ?? 0;
  let resetGeneration = 0;
  let activeContextRef: ContextRef | undefined = options.initialContextRef;
  let spilledBlobCount = 0;
  let activeTurnController: AbortController | undefined;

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
    persistCompaction = true,
    estimatedActualUsd?: number,
    compactionDetails?: {
      readonly spilledBlobCount?: number;
      readonly bytesBefore?: number;
      readonly bytesAfter?: number;
    },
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

    const billingMode: HarnessBillingMode =
      options.provider.pricing !== undefined ||
      options.provider.kind === "cloud"
        ? "api"
        : options.provider.kind === "local"
          ? "local-free"
          : "intranet-free";

    const genSuffix = resetGeneration > 0 ? `:r${resetGeneration}` : "";
    for (const entry of entries) {
      if (entryIdToDbTurnId.has(entry.id)) {
        continue;
      }
      const baseDbTurnId = `${sessionId}:${entry.id}${genSuffix}`;
      let dbTurnId = baseDbTurnId;
      while (harnessDb.getTurn(dbTurnId) !== undefined) {
        dbTurnId = `${baseDbTurnId}-${randomUUID().slice(0, 6)}`;
      }
      const preview = redactPersistedText(
        entry.preview ?? truncateUtf8OnCharBoundary(entry.content, 512),
      );
      const zone2Snapshot =
        entry.role === "user" && compiled.zone2SemiStaticSnapshot.length > 0
          ? redactPersistedText(compiled.zone2SemiStaticSnapshot)
          : null;
      const turnUsage: Record<string, unknown> =
        entry.role === "assistant"
          ? {
              ...(usage?.promptTokens !== undefined
                ? { promptTokens: usage.promptTokens }
                : {}),
              ...(usage?.cachedPromptTokens !== undefined
                ? { cachedPromptTokens: usage.cachedPromptTokens }
                : {}),
              ...(usage?.completionTokens !== undefined
                ? { completionTokens: usage.completionTokens }
                : {}),
              ...(usage?.totalTokens !== undefined
                ? { totalTokens: usage.totalTokens }
                : {}),
              ...(billingMode === "api" && estimatedActualUsd !== undefined
                ? {
                    estimatedActualUsd,
                    cumulativeSessionUsd,
                  }
                : {}),
            }
          : {};
      harnessDb.appendTurn({
        id: dbTurnId,
        sessionId,
        role: entry.role,
        runtimeKind: "builtin",
        adapterId: options.provider.id,
        billingMode,
        usage: turnUsage,
        contentPreview: preview,
        contentBlobSha256: entry.blobSha256 ?? null,
        contentByteLength: entry.byteLength ?? utf8ByteLength(entry.content),
        zone2Snapshot,
        promptRevisionSha256: fkSafePinnedSha,
        touchedPaths: entry.touchedPaths,
        producedCommits: entry.producedCommits,
      });
      entryIdToDbTurnId.set(entry.id, dbTurnId);
    }

    if (
      persistCompaction &&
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
          zone2Bytes:
            compiled.zone2ByteLength ??
            utf8ByteLength(compiled.zone2SemiStaticSnapshot),
          zone3Bytes: compiled.totalZone3Bytes,
          droppedFromTurnId:
            entryIdToDbTurnId.get(compiled.contextRef.span.fromEntryId) ?? null,
          droppedToTurnId:
            entryIdToDbTurnId.get(compiled.contextRef.span.toEntryId) ?? null,
          cachedTokens: usage?.cachedPromptTokens ?? null,
          compactionAction: "truncate",
          spilledBlobCount: compactionDetails?.spilledBlobCount ?? 0,
          bytesBefore: compactionDetails?.bytesBefore,
          bytesAfter: compactionDetails?.bytesAfter,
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
      nextTurnSequence += 1;
      const nextTurnId = nextTurnSequence;
      const effectiveAgentContext =
        request.agentContext ?? options.agentContext;
      const effectiveSessionId = resolveSessionId(effectiveAgentContext);

      const emitEvent = async (event: AgentStreamEvent): Promise<void> => {
        if (request.onEvent !== undefined) {
          try {
            await request.onEvent(event);
          } catch {
            // Isolate listener errors from runtime persistence and spend accounting.
          }
        }
        if (
          options.onEvent !== undefined &&
          options.onEvent !== request.onEvent
        ) {
          try {
            await options.onEvent(event);
          } catch {
            // Isolate listener errors from runtime persistence and spend accounting.
          }
        }
      };

      const emitErrorEvent = async (error: unknown): Promise<void> => {
        const aborted = isAbortError(error, request.signal);
        const code: AgentErrorCode | "INTERNAL_ERROR" = aborted
          ? "ABORTED"
          : error instanceof AgentRuntimeError
            ? error.code
            : "INTERNAL_ERROR";
        const message = aborted
          ? "Agent request aborted by caller."
          : error instanceof AgentRuntimeError
            ? error.message
            : error instanceof Error
              ? error.message
              : String(error);
        const retryable =
          error instanceof AgentRuntimeError ? error.retryable : false;
        await emitEvent({
          type: "error",
          turnId: nextTurnId,
          ...(effectiveSessionId !== undefined
            ? { sessionId: effectiveSessionId }
            : {}),
          code,
          message,
          retryable,
          aborted,
          timestamp: nowTimestamp(),
        });
      };

      if (request.signal?.aborted) {
        const abortErr = createAbortRuntimeError();
        await emitErrorEvent(abortErr);
        throw abortErr;
      }

      const effectiveMaxOutputTokens = resolveEffectiveMaxOutputTokens(
        request.maxOutputTokens,
        options.budgetPolicy.maxOutputTokens,
      );
      const canUseTools =
        options.provider.featureFlags.toolCalling === true &&
        (request.tools?.length ?? 0) > 0;
      const effectiveApprovalHandler =
        request.onApprovalRequest ?? options.onApprovalRequest;
      const requireExternalNetworkApproval =
        (request.requireApprovalForExternalNetwork ??
          options.requireApprovalForExternalNetwork) === true &&
        options.provider.kind === "cloud";

      const turnController = new AbortController();
      activeTurnController = turnController;
      const unlinkCallerSignal = linkAbortSignals(
        request.signal,
        turnController,
      );
      const turnSignal = turnController.signal;

      const emitThinking = async (thinkingText: string): Promise<void> => {
        if (thinkingText.length === 0) {
          return;
        }
        request.onThinkingDelta?.(thinkingText);
        await emitEvent({
          type: "thinking_delta",
          turnId: nextTurnId,
          ...(effectiveSessionId !== undefined
            ? { sessionId: effectiveSessionId }
            : {}),
          delta: thinkingText,
          ephemeral: true,
          timestamp: nowTimestamp(),
        });
      };

      const requestApprovalDecision = async (
        approval: AgentApprovalRequest,
      ): Promise<AgentApprovalDecision> => {
        if (sessionApprovedCapabilities.has(approval.capability)) {
          return "approve_once";
        }
        await emitEvent({
          type: "approval_required",
          turnId: nextTurnId,
          ...(effectiveSessionId !== undefined
            ? { sessionId: effectiveSessionId }
            : {}),
          approval,
          timestamp: nowTimestamp(),
        });
        if (effectiveApprovalHandler === undefined) {
          return "deny";
        }
        const decision = await awaitWithAbort(
          effectiveApprovalHandler(approval, turnSignal),
          turnSignal,
        );
        if (decision === "allow_session") {
          sessionApprovedCapabilities.add(approval.capability);
        }
        return decision;
      };

      let compiledForCatch: CompiledThreeZoneContext | undefined;
      let costEstimateForCatch: StratifiedCostEstimate | undefined;
      let l0SpanResult: SelectDeterministicL0SpansResult | undefined;
      let l0FallbackSpans: readonly L0SourceSpan[] | undefined;
      let activatedSkillNames: readonly string[] = [];
      let preRetrievedCards: readonly EvidenceCard[] = [];
      const turnSpilledBlobHashes: string[] = [];
      const toolCallsExecuted: AgentToolCall[] = [];
      let toolLoopSteps = 0;
      let completedRemoteCalls = 0;
      let turnAccruedUsd = 0;
      let turnCacheHitSavingsUsd = 0;
      let spilledFreedBytes = 0;
      let accumulatedUsage: AgentTurnUsage | undefined;
      let lastStepUsage: AgentTurnUsage | undefined;
      let spendCommitted = false;
      let snapshotTurnId: string | undefined;
      let previewBlobSha256: string | null = null;
      let initialCitedSpans: CitedNoteSpan[];
      const zone1BudgetBytes =
        options.budgetPolicy.zone1BudgetBytes ?? DEFAULT_ZONE1_BUDGET_BYTES;
      const zone2BudgetBytes =
        options.budgetPolicy.zone2BudgetBytes ?? DEFAULT_ZONE2_BUDGET_BYTES;
      const zone3BudgetBytes = options.budgetPolicy.dialogueBudgetBytes;
      const billingMode: HarnessBillingMode =
        options.provider.pricing !== undefined ||
        options.provider.kind === "cloud"
          ? "api"
          : options.provider.kind === "local"
            ? "local-free"
            : "intranet-free";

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
        if (completedRemoteCalls > 0 && compiledForCatch !== undefined) {
          previousZone1Sha256 = compiledForCatch.zone1Sha256;
          previousZone1aSha256 = compiledForCatch.zone1aSha256;
          previousZone1bSha256 = compiledForCatch.zone1bSha256;
          if (accumulatedUsage !== undefined) {
            previousUsage = accumulatedUsage;
          }
        }
      };

      const recordSnapshotStartForTurn = (
        dbTurnId: string,
        compiledCtx: CompiledThreeZoneContext,
        estimate: StratifiedCostEstimate,
        citedSpans: readonly CitedNoteSpan[],
        compactionAction: CompactionAction,
        bytesBefore: number,
        bytesAfter: number,
        timestamp: string,
      ) => {
        if (
          effectiveHarnessDb === undefined ||
          effectiveSessionId === undefined ||
          snapshotTurnId !== undefined
        ) {
          return;
        }
        const fkSafePinnedSha =
          pinnedPromptRevisionSha256 !== undefined &&
          effectiveHarnessDb.getPromptRevision(pinnedPromptRevisionSha256) !==
            undefined
            ? pinnedPromptRevisionSha256
            : null;
        effectiveHarnessDb.recordContextSnapshotStart({
          sessionId: effectiveSessionId,
          turnId: dbTurnId,
          runtimeKind: "builtin",
          adapterId: options.provider.id,
          zone1aBytes: compiledCtx.zone1aByteLength,
          zone1bBytes: compiledCtx.zone1bByteLength,
          zone1Bytes: compiledCtx.zone1ByteLength,
          zone2Bytes:
            compiledCtx.zone2ByteLength ??
            utf8ByteLength(compiledCtx.zone2SemiStaticSnapshot),
          zone3Bytes: compiledCtx.totalZone3Bytes,
          zone1BudgetBytes,
          zone2BudgetBytes,
          zone3BudgetBytes,
          zone1Sha256: compiledCtx.zone1Sha256,
          pinnedRevisionId: fkSafePinnedSha,
          citedSpans,
          spilledBlobCount: turnSpilledBlobHashes.length,
          spilledBlobHashes: turnSpilledBlobHashes,
          compactionAction,
          bytesBefore,
          bytesAfter,
          previewBlobSha256,
          estimatedInputTokens: estimate.estimatedInputTokens,
          estimatedCostUsd:
            billingMode === "api" ? estimate.estimatedWorstCaseUsd : 0,
          billingMode,
          createdAt: timestamp,
        });
        snapshotTurnId = dbTurnId;
      };

      try {
        const turnObservationBudget = createTurnObservationBudget(
          perTurnObservationCapBytes,
        );

        // Open-weight degradation: retrieve local grounded evidence cards upfront and
        // embed into Zone 2 so Zone 1 remains frozen and no `tools` payload is sent.
        const semiStaticFacts: SnapshotFact[] = [
          ...(request.semiStaticFacts ?? []),
        ];
        l0SpanResult = appendL0CoverageFacts(semiStaticFacts, request);
        l0FallbackSpans = l0SpanResult?.spans;
        activatedSkillNames = appendSkillFacts(
          semiStaticFacts,
          request,
          effectiveSessionId,
        );
        if (!options.provider.featureFlags.toolCalling) {
          preRetrievedCards = await retrieveLocalEvidence(
            request.question,
            { ...request, signal: turnSignal },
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
          await emitThinking(boundUser.strippedThinkingText);
        }
        if (boundUser.blobSha256 !== undefined) {
          turnSpilledBlobHashes.push(boundUser.blobSha256);
        }
        if (boundUser.truncated) {
          turnObservationBudget.consume(boundUser.writtenBytes);
          spilledFreedBytes += Math.max(
            0,
            boundUser.originalBytes - boundUser.writtenBytes,
          );
        }

        const { compiled, userEntry } = compileTurnContext(
          boundUser.entry,
          semiStaticFacts,
          effectiveAgentContext,
          request,
        );
        compiledForCatch = compiled;

        const costEstimate = estimateAgentTurnCost({
          compiledContext: compiled,
          previousZone1Sha256,
          provider: options.provider,
          maxOutputTokens: effectiveMaxOutputTokens,
          confirmationThresholdUsd:
            options.budgetPolicy.confirmationThresholdUsd,
          isBatchBuild: request.isBatchBuild,
          previousUsage,
        });
        costEstimateForCatch = costEstimate;

        initialCitedSpans = collectCitedSpans(
          preRetrievedCards,
          l0FallbackSpans,
        );
        const zone2BytesStart =
          compiled.zone2ByteLength ??
          utf8ByteLength(compiled.zone2SemiStaticSnapshot);
        const bytesAfterStart =
          compiled.zone1ByteLength + zone2BytesStart + compiled.totalZone3Bytes;
        const bytesBeforeStart =
          bytesAfterStart + (compiled.freedZone3Bytes ?? 0) + spilledFreedBytes;
        const startCompactionAction: CompactionAction =
          compiled.appliedCompactionTier > 0
            ? "truncate"
            : turnSpilledBlobHashes.length > 0
              ? "spill"
              : "none";

        if (options.blobStore !== undefined) {
          const z1a = redactPersistedText(
            scrubContextTextK10(compiled.zone1aProtocolPrefix),
          );
          const z1b = redactPersistedText(
            scrubContextTextK10(compiled.zone1bPolicyPrefix),
          );
          const z2 = redactPersistedText(
            scrubContextTextK10(compiled.zone2SemiStaticSnapshot),
          );
          const z3 = redactPersistedText(
            scrubContextTextK10(
              compiled.zone3AppendOnlyDialogue
                .map((e) => `[${e.role}] ${e.content}`)
                .join("\n\n"),
            ),
          );
          if (
            z1a.length > 0 ||
            z1b.length > 0 ||
            z2.length > 0 ||
            z3.length > 0
          ) {
            const putPreview = await options.blobStore.put(
              JSON.stringify({
                zone1aText: z1a,
                zone1bText: z1b,
                zone2Text: z2,
                zone3Text: z3,
              }),
            );
            previewBlobSha256 = putPreview.sha256;
          }
        }

        const startPinnedRevisionId =
          pinnedPromptRevisionSha256 !== undefined &&
          (effectiveHarnessDb === undefined ||
            effectiveHarnessDb.getPromptRevision(pinnedPromptRevisionSha256) !==
              undefined)
            ? pinnedPromptRevisionSha256
            : null;
        const startTimestamp = nowTimestamp();

        await emitEvent({
          type: "turn_start",
          turnId: nextTurnId,
          ...(effectiveSessionId !== undefined
            ? { sessionId: effectiveSessionId }
            : {}),
          questionPreview: truncateUtf8OnCharBoundary(request.question, 240),
          providerId: options.provider.id,
          model: options.provider.model,
          runtimeKind: "builtin",
          contextTelemetry: {
            zone1aBytes: compiled.zone1aByteLength,
            zone1bBytes: compiled.zone1bByteLength,
            zone1Bytes: compiled.zone1ByteLength,
            zone2Bytes: zone2BytesStart,
            zone3Bytes: compiled.totalZone3Bytes,
            zone1BudgetBytes,
            zone2BudgetBytes,
            zone3BudgetBytes,
            zone1Sha256: compiled.zone1Sha256,
            pinnedRevisionId: startPinnedRevisionId,
            citedSpans: initialCitedSpans,
            spilledBlobCount: turnSpilledBlobHashes.length,
            compactionAction: startCompactionAction,
            bytesBefore: bytesBeforeStart,
            bytesAfter: bytesAfterStart,
            previewBlobSha256,
            estimatedInputTokens: costEstimate.estimatedInputTokens,
            estimatedCostUsd:
              billingMode === "api" ? costEstimate.estimatedWorstCaseUsd : 0,
          },
          timestamp: startTimestamp,
        });

        await emitEvent({
          type: "cost_estimate",
          turnId: nextTurnId,
          ...(effectiveSessionId !== undefined
            ? { sessionId: effectiveSessionId }
            : {}),
          costEstimate,
          timestamp: nowTimestamp(),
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
          const confirmed = await awaitWithAbort(
            request.onConfirmCost(costEstimate),
            turnSignal,
          );
          if (!confirmed) {
            throw new AgentRuntimeError(
              "COST_CONFIRMATION_DECLINED",
              "User declined cost confirmation for agent turn.",
            );
          }
        }

        if (options.persistUserTurnEarly === true) {
          persistTurnToHarness(
            effectiveSessionId,
            compiled,
            [userEntry],
            undefined,
            false,
          );
          const earlyUserDbTurnId = entryIdToDbTurnId.get(userEntry.id);
          if (earlyUserDbTurnId !== undefined) {
            recordSnapshotStartForTurn(
              earlyUserDbTurnId,
              compiled,
              costEstimate,
              initialCitedSpans,
              startCompactionAction,
              bytesBeforeStart,
              bytesAfterStart,
              startTimestamp,
            );
          }
        }

        if (requireExternalNetworkApproval) {
          const networkDecision = await requestApprovalDecision({
            approvalId: `apr-${randomUUID()}`,
            ...(effectiveSessionId !== undefined
              ? { sessionId: effectiveSessionId }
              : {}),
            turnId: nextTurnId,
            operationKind: "external_network",
            capability: "network:outbound",
            summary: `Allow outbound LLM request to provider "${options.provider.id}" (${options.provider.model}).`,
            target: options.provider.baseUrl,
          });
          if (networkDecision === "deny") {
            throw new AgentRuntimeError(
              "APPROVAL_DENIED",
              `External network request to provider "${options.provider.id}" was denied.`,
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
        const newDialogueEntries: DialogueEntry[] = [userEntry];
        let finalAnswer: string;

        while (true) {
          if (turnSignal.aborted) {
            throw createAbortRuntimeError();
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

          let completion;
          if (options.provider.pluginId !== undefined) {
            if (options.invokePluginProvider === undefined) {
              throw new AgentRuntimeError(
                "INVALID_CONFIG",
                `Plugin LLM provider "${options.provider.pluginId}" requires an active plugin runtime invoker.`,
              );
            }
            completion = await options.invokePluginProvider({
              provider: options.provider,
              messages: wireMessages,
              tools: canUseTools ? request.tools : undefined,
              maxOutputTokens: effectiveMaxOutputTokens,
              temperature: request.temperature,
              signal: turnSignal,
              stream: request.stream,
              onTextDelta: async (delta) => {
                await emitEvent({
                  type: "text_delta",
                  turnId: nextTurnId,
                  ...(effectiveSessionId !== undefined
                    ? { sessionId: effectiveSessionId }
                    : {}),
                  delta,
                  timestamp: nowTimestamp(),
                });
              },
              onThinkingDelta: async (delta) => {
                await emitThinking(delta);
              },
            });
          } else {
            completion = await invokeOpenAiCompatibleChat({
              provider: options.provider,
              messages: wireMessages,
              tools: canUseTools ? request.tools : undefined,
              responseFormat: request.responseFormat,
              maxOutputTokens: effectiveMaxOutputTokens,
              temperature: request.temperature,
              signal: turnSignal,
              stream: request.stream,
              onTextDelta: async (delta) => {
                await emitEvent({
                  type: "text_delta",
                  turnId: nextTurnId,
                  ...(effectiveSessionId !== undefined
                    ? { sessionId: effectiveSessionId }
                    : {}),
                  delta,
                  timestamp: nowTimestamp(),
                });
              },
              onThinkingDelta: async (delta) => {
                await emitThinking(delta);
              },
              fetchFn: options.fetchFn,
              hostScopedFetch: options.hostScopedFetch,
            });
          }
          completedRemoteCalls += 1;
          lastStepUsage = completion.usage;
          accumulatedUsage = mergeUsage(accumulatedUsage, completion.usage);
          const stepCost = calculateMeasuredTurnCost({
            provider: options.provider,
            usage: completion.usage,
            fallbackEstimate: stepEstimate,
          });
          turnAccruedUsd = roundMicroUsd(turnAccruedUsd + stepCost.totalUsd);
          turnCacheHitSavingsUsd = roundMicroUsd(
            turnCacheHitSavingsUsd + stepCost.cacheHitSavingsUsd,
          );

          const strippedStepContent = completion.streamedDeltas
            ? { cleanText: completion.content, thinkingText: "" }
            : extractAndStripThinkingBlocks(completion.content);
          if (
            !completion.streamedDeltas &&
            strippedStepContent.thinkingText.length > 0
          ) {
            await emitThinking(strippedStepContent.thinkingText);
          }
          if (
            !completion.streamedDeltas &&
            strippedStepContent.cleanText.length > 0
          ) {
            await emitEvent({
              type: "text_delta",
              turnId: nextTurnId,
              ...(effectiveSessionId !== undefined
                ? { sessionId: effectiveSessionId }
                : {}),
              delta: strippedStepContent.cleanText,
              timestamp: nowTimestamp(),
            });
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
            if (turnSignal.aborted) {
              throw createAbortRuntimeError();
            }

            await emitEvent({
              type: "tool_call",
              turnId: nextTurnId,
              ...(effectiveSessionId !== undefined
                ? { sessionId: effectiveSessionId }
                : {}),
              toolCall,
              step: toolLoopSteps,
              timestamp: nowTimestamp(),
            });

            const toolStartMs = performance.now();
            const toolDef = toolMap.get(toolCall.name);
            let rawToolResult: string | Record<string, unknown>;
            let toolStatus: "ok" | "error" | "denied" = "ok";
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
              const approvalSpec = resolveToolApprovalSpec(toolDef);
              let permitted = true;
              if (approvalSpec !== undefined) {
                const target = extractTargetFromToolArgs(
                  toolCall.parsedArguments,
                );
                let metadata:
                  | ReturnType<
                      NonNullable<AgentToolDefinition["describeApproval"]>
                    >
                  | undefined;
                if (toolDef.describeApproval !== undefined) {
                  try {
                    metadata = toolDef.describeApproval(
                      toolCall.parsedArguments,
                      { locale: request.locale ?? options.locale },
                    );
                  } catch {
                    metadata = undefined;
                  }
                }
                const resolvedTarget = metadata?.target ?? target;
                const decision = await requestApprovalDecision({
                  approvalId: `apr-${randomUUID()}`,
                  ...(effectiveSessionId !== undefined
                    ? { sessionId: effectiveSessionId }
                    : {}),
                  turnId: nextTurnId,
                  operationKind: approvalSpec.operationKind,
                  capability: approvalSpec.capability,
                  toolCallId: toolCall.id,
                  toolName: toolCall.name,
                  summary:
                    metadata?.summary ??
                    `Approve ${approvalSpec.capability} for tool "${toolCall.name}"${resolvedTarget ? ` (${resolvedTarget})` : ""}.`,
                  ...(resolvedTarget !== undefined
                    ? { target: resolvedTarget }
                    : {}),
                  argumentsPreview: toolCall.parsedArguments,
                  ...(metadata?.preview !== undefined
                    ? { preview: metadata.preview }
                    : {}),
                });
                if (decision === "deny") {
                  permitted = false;
                  toolStatus = "denied";
                  rawToolResult = {
                    error: "APPROVAL_DENIED",
                    toolName: toolCall.name,
                    capability: approvalSpec.capability,
                    operationKind: approvalSpec.operationKind,
                  };
                }
              }

              if (permitted) {
                try {
                  rawToolResult = await awaitWithAbort(
                    toolDef.execute(toolCall.parsedArguments, turnSignal),
                    turnSignal,
                  );
                } catch (toolError) {
                  if (isAbortError(toolError, turnSignal)) {
                    throw toolError;
                  }
                  toolStatus = "error";
                  const errorCode =
                    typeof (toolError as { readonly code?: unknown })?.code ===
                    "string"
                      ? (toolError as { readonly code: string }).code
                      : "TOOL_EXECUTION_FAILED";
                  const rawMessage =
                    toolError instanceof Error
                      ? toolError.message
                      : String(toolError);
                  rawToolResult = {
                    error: errorCode,
                    toolName: toolCall.name,
                    message: redactPersistedText(rawMessage),
                  };
                }
              }
            }
            const toolDurationMs = Math.max(
              0,
              Math.round(performance.now() - toolStartMs),
            );

            const boundTool = await boundAndSpillZone3Observation({
              id: `turn-${nextTurnId}-tool-${toolCallsExecuted.length + 1}`,
              role: "tool",
              rawContent: rawToolResult!,
              toolName: toolCall.name,
              callId: toolCall.id,
              status: toolStatus === "denied" ? "error" : toolStatus,
              durationMs: toolDurationMs,
              spillThresholdBytes,
              previewMaxBytes,
              remainingTurnBytes: turnObservationBudget.remainingBytes,
              blobStore: options.blobStore,
              onSpillBlob: options.onSpillBlob,
            });
            turnObservationBudget.consume(boundTool.writtenBytes);
            if (boundTool.truncated) {
              spilledFreedBytes += Math.max(
                0,
                boundTool.originalBytes - boundTool.writtenBytes,
              );
            }
            if (boundTool.strippedThinkingText.length > 0) {
              await emitThinking(boundTool.strippedThinkingText);
            }
            if (boundTool.blobSha256 !== undefined) {
              turnSpilledBlobHashes.push(boundTool.blobSha256);
            }

            await emitEvent({
              type: "tool_result",
              turnId: nextTurnId,
              ...(effectiveSessionId !== undefined
                ? { sessionId: effectiveSessionId }
                : {}),
              toolCallId: toolCall.id,
              toolName: toolCall.name,
              status: toolStatus,
              outputPreview: boundTool.entry.preview ?? boundTool.entry.content,
              durationMs: toolDurationMs,
              ...(boundTool.blobSha256 !== undefined
                ? { blobSha256: boundTool.blobSha256 }
                : {}),
              timestamp: nowTimestamp(),
            });

            toolCallsExecuted.push(toolCall);
            wireMessages.push({
              role: "tool",
              tool_call_id: toolCall.id,
              content: boundTool.entry.content,
            });
            newDialogueEntries.push(boundTool.entry);
          }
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
        if (boundAssistant.strippedThinkingText.length > 0) {
          await emitThinking(boundAssistant.strippedThinkingText);
        }
        if (boundAssistant.blobSha256 !== undefined) {
          turnSpilledBlobHashes.push(boundAssistant.blobSha256);
        }
        if (boundAssistant.truncated) {
          spilledFreedBytes += Math.max(
            0,
            boundAssistant.originalBytes - boundAssistant.writtenBytes,
          );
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

        const finalZone2Bytes =
          compiled.zone2ByteLength ??
          utf8ByteLength(compiled.zone2SemiStaticSnapshot);
        const finalBytesAfter =
          compiled.zone1ByteLength + finalZone2Bytes + compiled.totalZone3Bytes;
        const finalBytesBefore =
          finalBytesAfter + (compiled.freedZone3Bytes ?? 0) + spilledFreedBytes;
        const finalCompactionAction: CompactionAction =
          compiled.appliedCompactionTier > 0
            ? "truncate"
            : turnSpilledBlobHashes.length > 0
              ? "spill"
              : "none";

        spilledBlobCount += turnSpilledBlobHashes.length;
        persistTurnToHarness(
          effectiveSessionId,
          compiled,
          newDialogueEntries,
          accumulatedUsage,
          true,
          turnAccruedUsd,
          {
            spilledBlobCount: turnSpilledBlobHashes.length,
            bytesBefore: finalBytesBefore,
            bytesAfter: finalBytesAfter,
          },
        );

        const finalUserDbTurnId = entryIdToDbTurnId.get(userEntry.id);
        const finalContextRefId =
          compiled.appliedCompactionTier > 0 &&
          compiled.contextRef !== undefined &&
          finalUserDbTurnId !== undefined
            ? `cref-${finalUserDbTurnId}-${compiled.contextRef.spanSha256.slice(0, 12)}`
            : null;
        if (
          effectiveHarnessDb !== undefined &&
          effectiveSessionId !== undefined &&
          finalUserDbTurnId !== undefined
        ) {
          if (snapshotTurnId === undefined) {
            recordSnapshotStartForTurn(
              finalUserDbTurnId,
              compiled,
              costEstimate,
              initialCitedSpans,
              finalCompactionAction,
              finalBytesBefore,
              finalBytesAfter,
              startTimestamp,
            );
          }
          effectiveHarnessDb.completeContextSnapshotTurnEnd({
            turnId: finalUserDbTurnId,
            inputTokens: accumulatedUsage?.promptTokens ?? null,
            outputTokens: accumulatedUsage?.completionTokens ?? null,
            cachedTokens: accumulatedUsage?.cachedPromptTokens ?? null,
            actualCostUsd: billingMode === "api" ? turnAccruedUsd : 0,
            cacheHitSavingsUsd:
              billingMode === "api" ? turnCacheHitSavingsUsd : 0,
            billingMode,
            status: "completed",
            citedSpans: initialCitedSpans,
            spilledBlobCount: turnSpilledBlobHashes.length,
            spilledBlobHashes: turnSpilledBlobHashes,
            compactionAction: finalCompactionAction,
            bytesBefore: finalBytesBefore,
            bytesAfter: finalBytesAfter,
            contextRefId: finalContextRefId,
            updatedAt: nowTimestamp(),
          });
        }

        const compiledWithTelemetry = finalizeCompiledTelemetry(
          compiled,
          accumulatedUsage,
        );

        if (
          preRetrievedCards.length > 0 ||
          (l0FallbackSpans !== undefined && l0FallbackSpans.length > 0)
        ) {
          await emitEvent({
            type: "citations",
            turnId: nextTurnId,
            ...(effectiveSessionId !== undefined
              ? { sessionId: effectiveSessionId }
              : {}),
            evidenceCards: preRetrievedCards,
            ...(l0FallbackSpans !== undefined
              ? { l0Spans: l0FallbackSpans }
              : {}),
            timestamp: nowTimestamp(),
          });
        }

        const cachedTokens = compiledWithTelemetry.cachedTokens;
        const cacheReadRatio =
          compiledWithTelemetry.cacheReadRatio ??
          accumulatedUsage?.cacheReadRatio;
        await emitEvent({
          type: "usage_actual",
          turnId: nextTurnId,
          ...(effectiveSessionId !== undefined
            ? { sessionId: effectiveSessionId }
            : {}),
          ...(accumulatedUsage !== undefined
            ? { usage: accumulatedUsage }
            : {}),
          estimatedActualUsd: turnAccruedUsd,
          cumulativeSessionUsd,
          ...(cachedTokens !== undefined ? { cachedTokens } : {}),
          ...(cacheReadRatio !== undefined ? { cacheReadRatio } : {}),
          timestamp: nowTimestamp(),
        });

        const finalActualCostUsd = billingMode === "api" ? turnAccruedUsd : 0;
        const finalCacheSavingsUsd =
          billingMode === "api" ? turnCacheHitSavingsUsd : 0;
        await emitEvent({
          type: "turn_end",
          turnId: nextTurnId,
          ...(effectiveSessionId !== undefined
            ? { sessionId: effectiveSessionId }
            : {}),
          answer: finalAnswer,
          degradedToL0Fts5: false,
          toolLoopSteps,
          zone1Sha256: compiled.zone1Sha256,
          zone1CacheHit: costEstimate.zone1CacheHit,
          ...(cachedTokens !== undefined ? { cachedTokens } : {}),
          actualCostUsd: finalActualCostUsd,
          cacheHitSavingsUsd: finalCacheSavingsUsd,
          ...(accumulatedUsage?.promptTokens !== undefined
            ? { inputTokens: accumulatedUsage.promptTokens }
            : {}),
          ...(accumulatedUsage?.completionTokens !== undefined
            ? { outputTokens: accumulatedUsage.completionTokens }
            : {}),
          spilledBlobCount: turnSpilledBlobHashes.length,
          timestamp: nowTimestamp(),
        });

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
          cachedTokens,
          cacheReadRatio,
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
          cacheHitSavingsUsd: finalCacheSavingsUsd,
          ...(snapshotTurnId !== undefined
            ? { contextSnapshotTurnId: snapshotTurnId }
            : {}),
        };
      } catch (error) {
        commitTurnSpend();

        if (isAbortError(error, turnSignal)) {
          if (
            snapshotTurnId !== undefined &&
            effectiveHarnessDb !== undefined
          ) {
            effectiveHarnessDb.completeContextSnapshotTurnEnd({
              turnId: snapshotTurnId,
              inputTokens: accumulatedUsage?.promptTokens ?? null,
              outputTokens: accumulatedUsage?.completionTokens ?? null,
              cachedTokens: accumulatedUsage?.cachedPromptTokens ?? null,
              actualCostUsd: billingMode === "api" ? turnAccruedUsd : 0,
              cacheHitSavingsUsd:
                billingMode === "api" ? turnCacheHitSavingsUsd : 0,
              billingMode,
              status: "cancelled",
              spilledBlobCount: turnSpilledBlobHashes.length,
              spilledBlobHashes: turnSpilledBlobHashes,
              updatedAt: nowTimestamp(),
            });
          }
          const abortErr =
            error instanceof AgentRuntimeError && error.code === "ABORTED"
              ? error
              : createAbortRuntimeError();
          await emitErrorEvent(abortErr);
          throw abortErr;
        }

        const shouldDegrade =
          compiledForCatch !== undefined &&
          costEstimateForCatch !== undefined &&
          request.allowDegradedFallback !== false &&
          error instanceof AgentRuntimeError &&
          error.retryable &&
          error.fallbackReason !== undefined;
        if (
          !shouldDegrade ||
          compiledForCatch === undefined ||
          costEstimateForCatch === undefined
        ) {
          if (
            snapshotTurnId !== undefined &&
            effectiveHarnessDb !== undefined
          ) {
            effectiveHarnessDb.completeContextSnapshotTurnEnd({
              turnId: snapshotTurnId,
              inputTokens: accumulatedUsage?.promptTokens ?? null,
              outputTokens: accumulatedUsage?.completionTokens ?? null,
              cachedTokens: accumulatedUsage?.cachedPromptTokens ?? null,
              actualCostUsd: billingMode === "api" ? turnAccruedUsd : 0,
              cacheHitSavingsUsd:
                billingMode === "api" ? turnCacheHitSavingsUsd : 0,
              billingMode,
              status: "failed",
              spilledBlobCount: turnSpilledBlobHashes.length,
              spilledBlobHashes: turnSpilledBlobHashes,
              updatedAt: nowTimestamp(),
            });
          }
          await emitErrorEvent(error);
          throw error;
        }
        const safeCompiled = compiledForCatch;
        const safeCostEstimate = costEstimateForCatch;

        const fallbackCards =
          preRetrievedCards.length > 0
            ? preRetrievedCards
            : await retrieveLocalEvidence(
                request.question,
                { ...request, signal: turnSignal },
                options,
              );
        const reason = error.fallbackReason;
        if (reason === undefined) {
          if (
            snapshotTurnId !== undefined &&
            effectiveHarnessDb !== undefined
          ) {
            effectiveHarnessDb.completeContextSnapshotTurnEnd({
              turnId: snapshotTurnId,
              inputTokens: accumulatedUsage?.promptTokens ?? null,
              outputTokens: accumulatedUsage?.completionTokens ?? null,
              cachedTokens: accumulatedUsage?.cachedPromptTokens ?? null,
              actualCostUsd: billingMode === "api" ? turnAccruedUsd : 0,
              cacheHitSavingsUsd:
                billingMode === "api" ? turnCacheHitSavingsUsd : 0,
              billingMode,
              status: "failed",
              spilledBlobCount: turnSpilledBlobHashes.length,
              spilledBlobHashes: turnSpilledBlobHashes,
              updatedAt: nowTimestamp(),
            });
          }
          await emitErrorEvent(error);
          throw error;
        }
        const banner = buildStatusBanner(reason);
        const fallbackAnswer = buildDegradedFallbackAnswer(
          banner,
          fallbackCards,
          l0SpanResult?.coverage,
        );

        const degradedCitedSpans = collectCitedSpans(
          fallbackCards,
          l0FallbackSpans,
        );
        if (snapshotTurnId !== undefined && effectiveHarnessDb !== undefined) {
          effectiveHarnessDb.completeContextSnapshotTurnEnd({
            turnId: snapshotTurnId,
            inputTokens: accumulatedUsage?.promptTokens ?? null,
            outputTokens: accumulatedUsage?.completionTokens ?? null,
            cachedTokens: accumulatedUsage?.cachedPromptTokens ?? null,
            actualCostUsd: billingMode === "api" ? turnAccruedUsd : 0,
            cacheHitSavingsUsd:
              billingMode === "api" ? turnCacheHitSavingsUsd : 0,
            billingMode,
            status: "completed",
            citedSpans: degradedCitedSpans,
            spilledBlobCount: turnSpilledBlobHashes.length,
            spilledBlobHashes: turnSpilledBlobHashes,
            updatedAt: nowTimestamp(),
          });
        }

        const compiledWithTelemetry = finalizeCompiledTelemetry(
          safeCompiled,
          accumulatedUsage,
        );

        if (
          fallbackCards.length > 0 ||
          (l0FallbackSpans !== undefined && l0FallbackSpans.length > 0)
        ) {
          await emitEvent({
            type: "citations",
            turnId: nextTurnId,
            ...(effectiveSessionId !== undefined
              ? { sessionId: effectiveSessionId }
              : {}),
            evidenceCards: fallbackCards,
            ...(l0FallbackSpans !== undefined
              ? { l0Spans: l0FallbackSpans }
              : {}),
            timestamp: nowTimestamp(),
          });
        }

        await emitEvent({
          type: "text_delta",
          turnId: nextTurnId,
          ...(effectiveSessionId !== undefined
            ? { sessionId: effectiveSessionId }
            : {}),
          delta: fallbackAnswer,
          timestamp: nowTimestamp(),
        });

        const cachedTokens = compiledWithTelemetry.cachedTokens;
        const cacheReadRatio =
          compiledWithTelemetry.cacheReadRatio ??
          accumulatedUsage?.cacheReadRatio;
        await emitEvent({
          type: "usage_actual",
          turnId: nextTurnId,
          ...(effectiveSessionId !== undefined
            ? { sessionId: effectiveSessionId }
            : {}),
          ...(accumulatedUsage !== undefined
            ? { usage: accumulatedUsage }
            : {}),
          estimatedActualUsd: turnAccruedUsd,
          cumulativeSessionUsd,
          ...(cachedTokens !== undefined ? { cachedTokens } : {}),
          ...(cacheReadRatio !== undefined ? { cacheReadRatio } : {}),
          timestamp: nowTimestamp(),
        });

        const degradedActualCostUsd =
          billingMode === "api" ? turnAccruedUsd : 0;
        const degradedCacheSavingsUsd =
          billingMode === "api" ? turnCacheHitSavingsUsd : 0;
        await emitEvent({
          type: "turn_end",
          turnId: nextTurnId,
          ...(effectiveSessionId !== undefined
            ? { sessionId: effectiveSessionId }
            : {}),
          answer: fallbackAnswer,
          degradedToL0Fts5: true,
          fallbackReason: reason,
          statusBanner: banner,
          toolLoopSteps,
          zone1Sha256: safeCompiled.zone1Sha256,
          zone1CacheHit: safeCostEstimate.zone1CacheHit,
          ...(cachedTokens !== undefined ? { cachedTokens } : {}),
          actualCostUsd: degradedActualCostUsd,
          cacheHitSavingsUsd: degradedCacheSavingsUsd,
          ...(accumulatedUsage?.promptTokens !== undefined
            ? { inputTokens: accumulatedUsage.promptTokens }
            : {}),
          ...(accumulatedUsage?.completionTokens !== undefined
            ? { outputTokens: accumulatedUsage.completionTokens }
            : {}),
          spilledBlobCount: turnSpilledBlobHashes.length,
          timestamp: nowTimestamp(),
        });

        return {
          answer: fallbackAnswer,
          degradedToL0Fts5: true,
          fallbackReason: reason,
          statusBanner: banner,
          evidenceCards: fallbackCards,
          toolCallsExecuted,
          toolLoopSteps,
          usedToolCalling: canUseTools,
          costEstimate: safeCostEstimate,
          estimatedActualUsd: turnAccruedUsd,
          cumulativeSessionUsd,
          zone1Sha256: safeCompiled.zone1Sha256,
          zone1aSha256: safeCompiled.zone1aSha256,
          zone1bSha256: safeCompiled.zone1bSha256,
          ...(pinnedPromptRevisionSha256 !== undefined
            ? { pinnedPromptRevisionSha256 }
            : {}),
          zone1CacheHit: safeCostEstimate.zone1CacheHit,
          usage: accumulatedUsage,
          cachedTokens,
          cacheReadRatio,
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
          cacheHitSavingsUsd: degradedCacheSavingsUsd,
          ...(snapshotTurnId !== undefined
            ? { contextSnapshotTurnId: snapshotTurnId }
            : {}),
        };
      } finally {
        unlinkCallerSignal();
        if (activeTurnController === turnController) {
          activeTurnController = undefined;
        }
      }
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
      activeTurnController?.abort(
        new DOMException("Session reset by caller.", "AbortError"),
      );
      activeTurnController = undefined;
      dialogueHistory.length = 0;
      entryIdToDbTurnId.clear();
      sessionApprovedCapabilities.clear();
      previousZone1Sha256 = undefined;
      previousZone1aSha256 = undefined;
      previousZone1bSha256 = undefined;
      previousUsage = undefined;
      cumulativeSessionUsd = 0;
      turnCounter = 0;
      nextTurnSequence = 0;
      resetGeneration += 1;
      activeContextRef = undefined;
      spilledBlobCount = 0;
      if (revisionManager !== undefined) {
        syncPinnedRevisionAtStartOrBoundary(true);
      }
    },

    cancelRun(): boolean {
      if (
        activeTurnController === undefined ||
        activeTurnController.signal.aborted
      ) {
        return false;
      }
      activeTurnController.abort(
        new DOMException("The operation was aborted.", "AbortError"),
      );
      return true;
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
