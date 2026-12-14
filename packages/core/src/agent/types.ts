import type {
  CompiledThreeZoneContext,
  ContextRef,
  ObservationSpillCallback,
  PeerAgentContext,
  SnapshotFact,
  Zone1ToolSchemaDescriptor,
} from "../context/three-zone.ts";
import type { VaultBlobStore } from "../harness/blob-store.ts";
import type { HarnessDatabase } from "../harness/harness-database.ts";
import type { LocaleId } from "../i18n/en.ts";
import type { KvcsVaultLedger } from "../kvcs/ledger.ts";
import type {
  HostScopedFetchFn,
  PluginCredentialHandle,
} from "../plugins/host/types.ts";
import type {
  QueryCoverageMetadata,
  VaultCoverageReport,
} from "../retrieval/coverage.ts";
import type { L0SourceSpan } from "../retrieval/l0-spans.ts";
import type {
  EvidenceCard,
  QcceCandidateRecord,
} from "../retrieval/qcce-pipeline.ts";
import type { VaultDatabase } from "../storage/vault-database.ts";
import type { PromptRevisionManager } from "./prompt-revisions.ts";

/** Capability flags advertised by a built-in or custom OpenAI-compatible provider. */
export interface ProviderFeatureFlags {
  /** Whether the model reliably supports OpenAI-style function/tool calling. */
  readonly toolCalling: boolean;
  /** Whether the model reliably supports `response_format` JSON / schema outputs. */
  readonly structuredJson: boolean;
  /** Whether the model accepts multimodal image inputs. */
  readonly vision: boolean;
  /** Whether the provider / gateway benefits from Zone 1 Automatic Prefix Caching. */
  readonly prefixCacheHint: boolean;
}

/** Per-million-token USD pricing table for metered providers. */
export interface ProviderPricingConfig {
  /** Uncached prompt input cost in USD per 1,000,000 tokens. */
  readonly inputUsdPerMillion: number;
  /** Optional discounted cached prompt input cost in USD per 1,000,000 tokens. */
  readonly cachedInputUsdPerMillion?: number;
  /** Optional cache-write/creation prompt cost in USD per 1,000,000 tokens. */
  readonly cacheWriteInputUsdPerMillion?: number;
  /** Generated output cost in USD per 1,000,000 tokens. */
  readonly outputUsdPerMillion: number;
}

/** Provider deployment classification used for privacy and `$0` honesty badges. */
export type AgentProviderKind = "cloud" | "intranet" | "local";

/** Configuration for an OpenAI-compatible built-in or intranet agent provider. */
export interface AgentProviderConfig {
  /** Stable provider profile identifier. */
  readonly id: string;
  /** Deployment boundary determining `$0` local/intranet defaults. */
  readonly kind: AgentProviderKind;
  /** Base OpenAI-compatible HTTP(S) URL (for example `http://127.0.0.1:11434/v1`). */
  readonly baseUrl: string;
  /** Model identifier passed in `/chat/completions` payloads. */
  readonly model: string;
  /** Declared provider capability flags governing graceful degradation. */
  readonly featureFlags: ProviderFeatureFlags;
  /** Optional USD pricing table; omitted for free local/intranet models. */
  readonly pricing?: ProviderPricingConfig;
  /** Optional OS keychain reference identifier (`keyRef`) for audit metadata. */
  readonly credentialKeyRef?: string;
  /** Opaque host-managed credential handle forwarded to `HostScopedFetchFn`. */
  readonly credentials?: PluginCredentialHandle;
  /** Optional HTTP header name expected by the credential broker. */
  readonly apiKeyHeader?: string;
  /** Optional per-request HTTP timeout in milliseconds. */
  readonly timeoutMs?: number;
}

/** Stratified cost governance and loop-bounding policy for agent turns. */
export interface AgentBudgetPolicy {
  /** Worst-case USD threshold at or above which explicit confirmation is required. */
  readonly confirmationThresholdUsd: number;
  /** Optional hard maximum USD allowed for any single turn. */
  readonly perTurnUsdCap?: number;
  /** Optional hard maximum cumulative USD allowed across the session. */
  readonly perSessionUsdCap?: number;
  /** Maximum number of tool-calling execution rounds permitted per turn. */
  readonly maxToolLoopSteps: number;
  /** Default `max_tokens` ceiling requested per completion call. */
  readonly maxOutputTokens: number;
  /** Maximum UTF-8 byte budget allocated to Zone 3 dialogue compaction. */
  readonly dialogueBudgetBytes: number;
  /** Per-observation write-time spill threshold in UTF-8 bytes (default `4096`). */
  readonly observationSpillThresholdBytes?: number;
  /** Cumulative Zone 3 observation cap per turn in UTF-8 bytes (default `16384`). */
  readonly perTurnObservationCapBytes?: number;
  /** Maximum UTF-8 bytes retained for `preview` inside spilled observations (default `1024`). */
  readonly observationPreviewMaxBytes?: number;
}

/** Pre-flight UX tier emitted by stratified cost estimation. */
export type StratifiedCostTier =
  "local-free" | "inline-badge" | "confirmation-required";

/** Pre-flight token, prefix-cache, and USD spend estimate for a single turn. */
export interface StratifiedCostEstimate {
  /** Governance tier controlling inline badge vs. explicit confirmation prompt. */
  readonly tier: StratifiedCostTier;
  /** Calm human-readable badge text (`"$0 (Local / Intranet)"` or USD range). */
  readonly displayBadge: string;
  /** Total estimated input tokens across Zones 1, 2, and 3. */
  readonly estimatedInputTokens: number;
  /** Estimated Zone 1 tokens eligible for prefix-cache discount on this turn. */
  readonly estimatedCachedZone1Tokens: number;
  /** Upper-bound output tokens configured for this turn. */
  readonly estimatedOutputTokens: number;
  /** Lower-bound USD estimate (input-only lower bound). */
  readonly estimatedMinUsd: number;
  /** Worst-case USD estimate (input + `estimatedOutputTokens`). */
  readonly estimatedWorstCaseUsd: number;
  /** Deterministic SHA-256 hex digest of Zone 1 frozen system rules. */
  readonly zone1Sha256: string;
  /** Whether Zone 1 matches the previous turn's digest with prefix caching enabled. */
  readonly zone1CacheHit: boolean;
  /** Total estimated prompt tokens served from cache (Zone 1 plus reusable historical prefix). */
  readonly estimatedCachedTokens?: number;
  /** Estimated or measured prompt tokens written into provider cache. */
  readonly estimatedCacheWriteTokens?: number;
  /** Measured cache read ratio (`cachedTokens / promptTokens`) when derived from provider telemetry. */
  readonly measuredCacheReadRatio?: number;
  /** Indicates whether cached token estimation came from provider telemetry or Zone 1 heuristic. */
  readonly cacheEstimateSource?: "measured" | "heuristic";
}

/** Tool definition exposed to tool-capable OpenAI-compatible models. */
export interface AgentToolDefinition {
  /** Unique tool function identifier. */
  readonly name: string;
  /** Concise description guiding model invocation. */
  readonly description: string;
  /** JSON Schema describing accepted parameters. */
  readonly parametersSchema: Record<string, unknown>;
  /** Local executor invoked by the bounded agent tool loop. */
  readonly execute: (
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ) =>
    | Promise<string | Record<string, unknown>>
    | string
    | Record<string, unknown>;
}

/** Recorded tool invocation emitted by the provider and executed locally. */
export interface AgentToolCall {
  /** Provider-assigned tool call identifier. */
  readonly id: string;
  /** Invoked tool function name. */
  readonly name: string;
  /** Raw JSON argument string emitted by the model. */
  readonly argumentsJson: string;
  /** Parsed JSON arguments object when valid JSON was emitted. */
  readonly parsedArguments?: Record<string, unknown>;
}

/** Structured classification for provider failures eligible for L0+FTS5 fallback. */
export type AgentFallbackReason =
  "rate-limited" | "network-offline" | "timeout" | "provider-error";

/** Machine-readable error codes emitted by the built-in agent runtime. */
export type AgentErrorCode =
  | "INVALID_CONFIG"
  | "BUDGET_CAP_EXCEEDED"
  | "COST_CONFIRMATION_DECLINED"
  | "ABORTED"
  | "TOOL_LOOP_EXCEEDED"
  | "PROVIDER_RATE_LIMITED"
  | "PROVIDER_NETWORK_OFFLINE"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_ERROR"
  | "INVALID_PROVIDER_RESPONSE";

/** Optional metadata attached to an `AgentRuntimeError`. */
export interface AgentRuntimeErrorOptions {
  /** Degraded fallback classification when the error stems from provider failure. */
  readonly fallbackReason?: AgentFallbackReason;
  /** HTTP status code returned by the provider when available. */
  readonly httpStatus?: number;
  /** Whether the failure is transient and eligible for L0+FTS5 fallback. */
  readonly retryable?: boolean;
  /** Optional underlying error cause (never containing raw secrets or prompts). */
  readonly cause?: unknown;
}

/**
 * Structured error thrown by the Kveria built-in agent runtime and OpenAI adapter.
 * Satisfies KVCS K-10 by excluding raw API keys, headers, and prompt content.
 */
export class AgentRuntimeError extends Error {
  /** Machine-readable failure classification code. */
  readonly code: AgentErrorCode;
  /** Optional fallback classification for degraded L0+FTS5 recovery. */
  readonly fallbackReason?: AgentFallbackReason;
  /** Optional HTTP status code from the upstream provider. */
  readonly httpStatus?: number;
  /** Indicates whether transient failure fallback is appropriate. */
  readonly retryable: boolean;

  /**
   * Constructs an `AgentRuntimeError`.
   *
   * @param code Machine-readable error code.
   * @param message K-10 safe diagnostic description without secrets or prompts.
   * @param options Optional fallback classification, status, and cause metadata.
   */
  constructor(
    code: AgentErrorCode,
    message: string,
    options?: AgentRuntimeErrorOptions,
  ) {
    super(
      message,
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "AgentRuntimeError";
    this.code = code;
    this.fallbackReason = options?.fallbackReason;
    this.httpStatus = options?.httpStatus;
    this.retryable = options?.retryable ?? false;
  }
}

/** Standard Web Fetch function signature for unauthenticated local/test endpoints. */
export type StandardFetchFn = (
  url: string,
  init?: RequestInit,
) => Promise<Response>;

/** Fetch transport accepted by the OpenAI adapter (standard or host-scoped). */
export type AgentFetchFn = StandardFetchFn | HostScopedFetchFn;

/** OpenAI-compatible structured output specification. */
export interface AgentResponseFormat {
  /** Response schema mode requested from capable models. */
  readonly type: "json_object" | "json_schema";
  /** Optional JSON Schema payload when `type === "json_schema"`. */
  readonly json_schema?: Record<string, unknown>;
}

/** Token usage metadata reported by an OpenAI-compatible completion response. */
export interface AgentTurnUsage {
  /** Prompt tokens consumed as reported by the provider. */
  readonly promptTokens?: number;
  /** Cached prompt tokens reported by prefix-cache-aware providers. */
  readonly cachedPromptTokens?: number;
  /** Prompt tokens written into the provider cache when reported (Anthropic-style). */
  readonly cacheCreationPromptTokens?: number;
  /** Uncached prompt tokens computed or reported by the provider. */
  readonly uncachedPromptTokens?: number;
  /** Measured cache read ratio (`cachedPromptTokens / promptTokens`) in `[0, 1]`. */
  readonly cacheReadRatio?: number;
  /** Completion tokens generated by the provider. */
  readonly completionTokens?: number;
  /** Total tokens reported by the provider. */
  readonly totalTokens?: number;
}

/** Confirmation hook invoked before outbound calls when `tier === "confirmation-required"`. */
export type AgentCostConfirmationHandler = (
  estimate: StratifiedCostEstimate,
) => Promise<boolean> | boolean;

/** Local L0/FTS5/QCCE fallback retriever returning grounded `EvidenceCard`s. */
export type AgentFallbackEvidenceRetriever = (
  question: string,
  signal?: AbortSignal,
) => Promise<readonly EvidenceCard[]> | readonly EvidenceCard[];

/** Input request passed to `BuiltInAgentRuntime.runTurn` or `estimateTurnCost`. */
export interface AgentTurnRequest {
  /** User question or task prompt for the current turn. */
  readonly question: string;
  /** Optional semi-static Zone 2 snapshot facts for this turn. */
  readonly semiStaticFacts?: readonly SnapshotFact[];
  /** Optional per-agent identity metadata carried in the trailing user message for this turn. */
  readonly agentContext?: PeerAgentContext;
  /** Optional local tools available when `provider.featureFlags.toolCalling` is true. */
  readonly tools?: readonly AgentToolDefinition[];
  /** Optional structured JSON response format when `structuredJson` is supported. */
  readonly responseFormat?: AgentResponseFormat;
  /** Marks heavy batch operations that always trigger pre-flight confirmation when metered. */
  readonly isBatchBuild?: boolean;
  /** Optional per-turn `max_tokens` override bounded by budget policy. */
  readonly maxOutputTokens?: number;
  /** Optional sampling temperature forwarded to the provider. */
  readonly temperature?: number;
  /** Whether transient provider failures degrade gracefully to local `L0` + `FTS5` cards (default `true`). */
  readonly allowDegradedFallback?: boolean;
  /** Caller cancellation signal honored across pre-flight, HTTP, and tool loops. */
  readonly signal?: AbortSignal;
  /** Confirmation callback invoked when `costEstimate.tier === "confirmation-required"`. */
  readonly onConfirmCost?: AgentCostConfirmationHandler;
  /** Optional per-turn override for local `L0` + `FTS5` evidence retrieval. */
  readonly retrieveFallbackEvidence?: AgentFallbackEvidenceRetriever;
  /** Optional live UI callback receiving stripped thinking/reasoning traces without persistence. */
  readonly onThinkingDelta?: (thinkingText: string) => void;
  /** Optional Vault-relative or source paths touched during this turn. */
  readonly touchedPaths?: readonly string[];
  /** Optional KVCS commit identifiers produced during this turn. */
  readonly producedCommits?: readonly string[];
  /** Optional per-turn Top-K override for deterministic `[unextracted-source-span]` L0 spans. */
  readonly l0SpanTopK?: number;
  /** Optional per-turn UTF-8 byte budget override for deterministic L0 spans. */
  readonly l0SpanBudgetBytes?: number;
  /** Optional locale override (`"en"` or `"zh-CN"`) for honest coverage disclosure metadata. */
  readonly locale?: LocaleId;
}

/** Result returned by `BuiltInAgentRuntime.runTurn`. */
export interface AgentTurnResult {
  /** Final assistant answer or calm fallback evidence summary. */
  readonly answer: string;
  /** Whether the turn degraded to local `L0` + `FTS5` grounded evidence cards. */
  readonly degradedToL0Fts5: boolean;
  /** Machine-readable fallback cause when `degradedToL0Fts5` is `true`. */
  readonly fallbackReason?: AgentFallbackReason;
  /** Plain-language non-blocking status banner when degraded. */
  readonly statusBanner?: string;
  /** Grounded `EvidenceCard` records retrieved for open-weight synthesis or fallback. */
  readonly evidenceCards: readonly EvidenceCard[];
  /** Tool invocations executed during this turn's bounded tool loop. */
  readonly toolCallsExecuted: readonly AgentToolCall[];
  /** Number of tool-calling rounds executed during this turn. */
  readonly toolLoopSteps: number;
  /** Whether OpenAI `tools` capability was used during this turn. */
  readonly usedToolCalling: boolean;
  /** Pre-flight stratified cost estimate computed before outbound network calls. */
  readonly costEstimate: StratifiedCostEstimate;
  /** Estimated USD spend attributed to this turn (`0` on local/free or degraded failure). */
  readonly estimatedActualUsd: number;
  /** Cumulative USD spend tracked across the active runtime session. */
  readonly cumulativeSessionUsd: number;
  /** SHA-256 digest of Zone 1 frozen system rules for this turn. */
  readonly zone1Sha256: string;
  /** Deterministic SHA-256 hex digest of Zone 1a (static protocol + tool schemas). */
  readonly zone1aSha256?: string;
  /** Deterministic SHA-256 hex digest of Zone 1b (versioned policy rules). */
  readonly zone1bSha256?: string;
  /** Task-start pinned Zone 1b prompt revision SHA-256, if active. */
  readonly pinnedPromptRevisionSha256?: string;
  /** Whether Zone 1 prefix caching matched the prior successful turn. */
  readonly zone1CacheHit: boolean;
  /** Provider-reported token usage when available. */
  readonly usage?: AgentTurnUsage;
  /** Provider-reported cached prompt tokens across this turn when available. */
  readonly cachedTokens?: number;
  /** Measured cache read ratio (`cachedTokens / promptTokens`) in `[0, 1]` when available. */
  readonly cacheReadRatio?: number;
  /** Compiled Three-Zone context for this turn, backfilled with measured cache telemetry. */
  readonly compiledContext?: CompiledThreeZoneContext;
  /** Content-addressed SHA-256 digests of payloads spilled to `VaultBlobStore` during this turn. */
  readonly spilledBlobHashes?: readonly string[];
  /** Active `<= 12 KiB` `ContextRef` pointer when head truncation occurred or is active. */
  readonly contextRef?: ContextRef;
  /** 3-tier L0/L1 coverage metadata surfaced for honest cold-start attribution. */
  readonly coverage?: VaultCoverageReport | QueryCoverageMetadata;
  /** Deterministic `[unextracted-source-span]` L0 spans injected into trailing Zone 2. */
  readonly l0FallbackSpans?: readonly L0SourceSpan[];
}

/** Construction options for `createBuiltInAgentRuntime`. */
export interface BuiltInAgentRuntimeOptions {
  /** Target OpenAI-compatible cloud, intranet, or local provider configuration. */
  readonly provider: AgentProviderConfig;
  /** Cost governance, confirmation threshold, and tool-loop budget policy. */
  readonly budgetPolicy: AgentBudgetPolicy;
  /**
   * Static Zone 1a protocol rules compiled when `zone1aProtocolRules` is omitted.
   * Preserved for backward compatibility with single-array callers.
   */
  readonly frozenSystemRules?: readonly string[];
  /** Explicit static Zone 1a protocol rules kept byte-identical across Zone 1b revisions. */
  readonly zone1aProtocolRules?: readonly string[];
  /** Optional deterministic tool schemas compiled into Zone 1a for cache sharing. */
  readonly zone1aToolSchemas?: readonly Zone1ToolSchemaDescriptor[];
  /** Optional versioned Zone 1b policy rules compiled immediately after Zone 1a. */
  readonly zone1bPolicyRules?: readonly string[];
  /** Optional task-start pinned Zone 1b prompt revision SHA-256. */
  readonly pinnedPromptRevisionSha256?: string;
  /** Optional `PromptRevisionManager` enforcing Option 2A proposals and Option 3A pinning. */
  readonly promptRevisionManager?: PromptRevisionManager;
  /** Optional per-agent identity metadata emitted in the trailing user message rather than Zone 1. */
  readonly agentContext?: PeerAgentContext;
  /** Optional injectable fetch transport (`HostScopedFetchFn` or standard `fetch`). */
  readonly fetchFn?: AgentFetchFn;
  /** Optional explicit host-scoped fetch broker for credential-isolated providers. */
  readonly hostScopedFetch?: HostScopedFetchFn;
  /** Optional runtime-wide local fallback evidence retriever. */
  readonly retrieveFallbackEvidence?: AgentFallbackEvidenceRetriever;
  /** Optional local SQLite vault database used for automatic `L0` + `FTS5` fallback. */
  readonly database?: VaultDatabase;
  /** Optional `@kvcs/core` ledger used to track L1-extracted coverage metadata. */
  readonly ledger?: KvcsVaultLedger;
  /** Optional default Top-K cap for deterministic `[unextracted-source-span]` L0 spans. */
  readonly l0SpanTopK?: number;
  /** Optional default UTF-8 byte cap for deterministic `[unextracted-source-span]` L0 spans. */
  readonly l0SpanBudgetBytes?: number;
  /** Optional default locale (`"en"` or `"zh-CN"`) for honest coverage disclosure metadata. */
  readonly locale?: LocaleId;
  /** Optional in-memory QCCE corpus used when no custom retriever or database is given. */
  readonly qcceCorpus?: readonly QcceCandidateRecord[];
  /** Optional horizon cutoff applied when running QCCE over `qcceCorpus`. */
  readonly maxCommitSeq?: number;
  /** Optional Vault-scoped SHA-256 blob store for write-time 4 KiB observation spilling. */
  readonly blobStore?: VaultBlobStore;
  /** Optional spill callback used when `blobStore` is not provided. */
  readonly onSpillBlob?: ObservationSpillCallback;
  /** Optional Vault-scoped `harness.sqlite` ledger for append-only turns, `ContextRef`, and `CompactionLog`. */
  readonly harnessDatabase?: HarnessDatabase;
  /** Active session identifier used when persisting turns and compaction logs to `harnessDatabase`. */
  readonly sessionId?: string;
  /** Vault identifier used when auto-initializing a missing session in `harnessDatabase`. */
  readonly vaultId?: string;
}
