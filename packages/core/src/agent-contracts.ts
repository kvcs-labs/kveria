import type { LocaleId } from "./i18n/index.ts";
import type { EvidenceCard } from "./retrieval/qcce-pipeline.ts";

/** Opaque credential reference passed to host-owned scoped fetch brokers. */
export interface PluginCredentialHandle {
  /** Opaque secret reference identifier (never a raw API key). */
  readonly keyRef: string;
  /** Profile identifier scoping the credential grant. */
  readonly profileId: string;
  /** Optional custom HTTP header name used by the host broker. */
  readonly headerName?: string;
}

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
  /** Optional plugin identifier when this provider routes through a sandboxed plugin. */
  readonly pluginId?: string;
  /** Optional contributed provider identifier within `pluginId`. */
  readonly pluginProviderId?: string;
}

/** Default Zone 1 system prefix budget in UTF-8 bytes (16 KiB). */
export const DEFAULT_ZONE1_BUDGET_BYTES = 16 * 1024;

/** Default Zone 2 semi-static metadata budget in UTF-8 bytes (16 KiB). */
export const DEFAULT_ZONE2_BUDGET_BYTES = 16 * 1024;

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
  /** Optional UTF-8 byte budget for Zone 1 frozen prefix (defaults to `16384`). */
  readonly zone1BudgetBytes?: number;
  /** Optional UTF-8 byte budget for Zone 2 semi-static snapshot (defaults to `16384`). */
  readonly zone2BudgetBytes?: number;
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

/** Operation classification used for Option 3A capability gating on agent tools. */
export type AgentToolOperationKind =
  | "vault_read"
  | "vault_write"
  | "prompt_proposal"
  | "process_spawn"
  | "external_network";

/** Bounded preview metadata attached to an approval request card. */
export interface AgentToolApprovalPreview {
  /** Localized one-line change summary. */
  readonly summary: string;
  /** Optional added element count. */
  readonly added?: number;
  /** Optional updated element count. */
  readonly updated?: number;
  /** Optional removed element count. */
  readonly removed?: number;
}

/** Localized approval metadata supplied by a tool before approval prompting. */
export interface AgentToolApprovalMetadata {
  /** Concise localized human-readable approval summary. */
  readonly summary: string;
  /** Optional safe target path/identifier displayed on the card. */
  readonly target?: string;
  /** Optional bounded preview/diff summary for multi-node or large changes. */
  readonly preview?: AgentToolApprovalPreview;
}

/** Tool definition exposed to tool-capable OpenAI-compatible models. */
export interface AgentToolDefinition {
  /** Unique tool function identifier. */
  readonly name: string;
  /** Concise description guiding model invocation. */
  readonly description: string;
  /** JSON Schema describing accepted parameters. */
  readonly parametersSchema: Record<string, unknown>;
  /** Optional Option 3A operation classification controlling capability gating. */
  readonly operationKind?: AgentToolOperationKind;
  /** Optional capability lattice identifier (e.g. `"vault:read"`, `"vault:write"`). */
  readonly capability?: string;
  /** Optional explicit flag forcing approval request before execution. */
  readonly requiresApproval?: boolean;
  /** Optional localized approval summary/preview builder used by approval cards. */
  readonly describeApproval?: (
    args: Record<string, unknown>,
    context: { readonly locale?: LocaleId },
  ) => AgentToolApprovalMetadata | undefined;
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
  | "APPROVAL_DENIED"
  | "ABORTED"
  | "TOOL_LOOP_EXCEEDED"
  | "PROVIDER_RATE_LIMITED"
  | "PROVIDER_NETWORK_OFFLINE"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_ERROR"
  | "INVALID_PROVIDER_RESPONSE";

/** Alias of `AgentErrorCode` for consumers importing `AgentRuntimeErrorCode`. */
export type AgentRuntimeErrorCode = AgentErrorCode;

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
