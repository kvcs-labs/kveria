import {
  attachThreeZoneCacheTelemetry,
  buildOpenAiMessagesFromThreeZone,
  compileThreeZoneContext,
  ThreeZoneInvariantError,
  validateZone1PeerInvariance,
  type CompiledThreeZoneContext,
  type DialogueEntry,
  type PeerAgentContext,
  type SnapshotFact,
} from "../context/three-zone.ts";
import {
  computeQuoteHash,
  runQccePipeline,
  type EvidenceCard,
} from "../retrieval/qcce-pipeline.ts";
import {
  assertWithinBudgetCaps,
  calculateMeasuredTurnCost,
  estimateAgentTurnCost,
} from "./cost-estimator.ts";
import {
  invokeOpenAiCompatibleChat,
  type OpenAiChatMessage,
} from "./openai-adapter.ts";
import {
  AgentRuntimeError,
  type AgentFallbackReason,
  type AgentProviderConfig,
  type AgentToolCall,
  type AgentTurnRequest,
  type AgentTurnResult,
  type AgentTurnUsage,
  type BuiltInAgentRuntimeOptions,
  type StratifiedCostEstimate,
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
  /** Number of Zone 3 dialogue entries currently buffered in session history. */
  readonly dialogueLength: number;
  /** Measured cached prompt tokens from the most recent completed turn, if reported. */
  readonly lastCachedTokens?: number;
  /** Measured cache read ratio (`[0, 1]`) from the most recent completed turn, if reported. */
  readonly lastCacheReadRatio?: number;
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
   * Clears Zone 3 session history, prefix-cache digest, and cumulative spend.
   *
   * @returns Nothing.
   */
  resetSession(): void;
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

function truncateUtf8OnCharBoundary(text: string, maxBytes: number): string {
  if (maxBytes <= 0 || text.length === 0) {
    return "";
  }
  if (Buffer.byteLength(text, "utf8") <= maxBytes) {
    return text;
  }
  let out = "";
  let usedBytes = 0;
  for (const ch of text) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (usedBytes + chBytes > maxBytes) {
      break;
    }
    out += ch;
    usedBytes += chBytes;
  }
  return out;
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
): string {
  if (cards.length === 0) {
    return `${banner}\n\nNo matching local L0 or FTS5 evidence cards were found in the active Vault.`;
  }
  const lines = cards.map(
    (card, index) =>
      `${index + 1}. [${card.sourceId} @ ${card.startOffset}-${card.endOffset}] ${card.excerpt}`,
  );
  return `${banner}\n\nGrounded local evidence:\n${lines.join("\n")}`;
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

function serializeToolOutput(output: string | Record<string, unknown>): string {
  if (typeof output === "string") {
    return output;
  }
  return JSON.stringify(output);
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
  try {
    validateZone1PeerInvariance(
      options.frozenSystemRules,
      options.agentContext,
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
 * caching, stratified cost estimation & budget caps, open-weight single-turn
 * evidence synthesis, and graceful `L0` + `FTS5` fallback on provider outages.
 *
 * Time Complexity: O(R + F + N) per turn for Three-Zone context compilation,
 * plus bounded `O(maxToolLoopSteps)` provider/tool iterations.
 * Space Complexity: O(R + F + N) for bounded Zone 3 history.
 *
 * @param options Provider, budget policy, immutable Zone 1 rules, and optional retrievers.
 * @returns Stateful `BuiltInAgentRuntime` instance for the current session.
 * @throws {AgentRuntimeError} With `INVALID_CONFIG` if budget policy parameters are invalid.
 */
export function createBuiltInAgentRuntime(
  options: BuiltInAgentRuntimeOptions,
): BuiltInAgentRuntime {
  validateRuntimeOptions(options);

  const frozenSystemRules = [...options.frozenSystemRules];
  const dialogueHistory: DialogueEntry[] = [];
  let previousZone1Sha256: string | undefined;
  let previousUsage: AgentTurnUsage | undefined;
  let cumulativeSessionUsd = 0;
  let turnCounter = 0;

  function compileTurnContext(
    question: string,
    turnId: number,
    semiStaticFacts: readonly SnapshotFact[] = [],
    agentContext: PeerAgentContext | undefined = options.agentContext,
  ): {
    readonly compiled: CompiledThreeZoneContext;
    readonly userEntry: DialogueEntry;
  } {
    const userEntry: DialogueEntry = {
      id: `turn-${turnId}-user`,
      role: "user",
      content: question,
    };
    try {
      const compiled = compileThreeZoneContext({
        frozenSystemRules,
        semiStaticFacts,
        dialogue: [...dialogueHistory, userEntry],
        dialogueBudgetBytes: options.budgetPolicy.dialogueBudgetBytes,
        agentContext,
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

  return {
    provider: options.provider,

    estimateTurnCost(request: AgentTurnRequest): StratifiedCostEstimate {
      const { compiled } = compileTurnContext(
        request.question,
        turnCounter + 1,
        request.semiStaticFacts ?? [],
        request.agentContext ?? options.agentContext,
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

      // Open-weight degradation: retrieve local grounded evidence cards upfront and
      // embed into Zone 2 so Zone 1 remains frozen and no `tools` payload is sent.
      let preRetrievedCards: readonly EvidenceCard[] = [];
      const semiStaticFacts: SnapshotFact[] = [
        ...(request.semiStaticFacts ?? []),
      ];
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

      const { compiled, userEntry } = compileTurnContext(
        request.question,
        nextTurnId,
        semiStaticFacts,
        request.agentContext ?? options.agentContext,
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

          if (!canUseTools || completion.toolCalls.length === 0) {
            finalAnswer = completion.content;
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
            content: completion.content.length > 0 ? completion.content : null,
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
            const toolDef = toolMap.get(toolCall.name);
            let toolOutputText: string;
            if (toolDef === undefined) {
              toolOutputText = JSON.stringify({
                error: "UNKNOWN_TOOL",
                toolName: toolCall.name,
              });
            } else if (toolCall.parsedArguments === undefined) {
              toolOutputText = JSON.stringify({
                error: "INVALID_TOOL_ARGUMENTS",
                toolName: toolCall.name,
              });
            } else {
              const rawResult = await toolDef.execute(
                toolCall.parsedArguments,
                request.signal,
              );
              toolOutputText = serializeToolOutput(rawResult);
            }

            toolCallsExecuted.push(toolCall);
            wireMessages.push({
              role: "tool",
              tool_call_id: toolCall.id,
              content: toolOutputText,
            });
            newDialogueEntries.push({
              id: `turn-${nextTurnId}-tool-${toolCallsExecuted.length}`,
              role: "tool",
              content: toolOutputText,
            });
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
          zone1CacheHit: costEstimate.zone1CacheHit,
          usage: accumulatedUsage,
          cachedTokens: compiledWithTelemetry.cachedTokens,
          cacheReadRatio:
            compiledWithTelemetry.cacheReadRatio ??
            accumulatedUsage?.cacheReadRatio,
          compiledContext: compiledWithTelemetry,
        };
      }

      commitTurnSpend();
      turnCounter = nextTurnId;

      newDialogueEntries.push({
        id: `turn-${nextTurnId}-assistant`,
        role: "assistant",
        content: finalAnswer,
      });
      dialogueHistory.push(...newDialogueEntries);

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
        zone1CacheHit: costEstimate.zone1CacheHit,
        usage: accumulatedUsage,
        cachedTokens: compiledWithTelemetry.cachedTokens,
        cacheReadRatio:
          compiledWithTelemetry.cacheReadRatio ??
          accumulatedUsage?.cacheReadRatio,
        compiledContext: compiledWithTelemetry,
      };
    },

    getSessionStats(): AgentSessionStats {
      return {
        turnCount: turnCounter,
        cumulativeSessionUsd,
        previousZone1Sha256,
        dialogueLength: dialogueHistory.length,
        lastCachedTokens: previousUsage?.cachedPromptTokens,
        lastCacheReadRatio: previousUsage?.cacheReadRatio,
      };
    },

    resetSession(): void {
      dialogueHistory.length = 0;
      previousZone1Sha256 = undefined;
      previousUsage = undefined;
      cumulativeSessionUsd = 0;
      turnCounter = 0;
    },
  };
}
