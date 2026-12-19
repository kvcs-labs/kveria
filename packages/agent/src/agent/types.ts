import type {
  AgentBudgetPolicy,
  AgentCostConfirmationHandler,
  AgentErrorCode,
  AgentFallbackEvidenceRetriever,
  AgentFallbackReason,
  AgentProviderConfig,
  AgentResponseFormat,
  AgentToolApprovalPreview,
  AgentToolCall,
  AgentToolDefinition,
  AgentTurnUsage,
  CompiledThreeZoneContext,
  ContextRef,
  DialogueEntry,
  EvidenceCard,
  LocaleId,
  ObservationSpillCallback,
  PeerAgentContext,
  QcceCandidateRecord,
  QueryCoverageMetadata,
  SnapshotFact,
  StandardFetchFn,
  StratifiedCostEstimate,
  VaultCoverageReport,
  Zone1ToolSchemaDescriptor,
} from "@kveria/core";
import type { HostScopedFetchFn } from "@kveria/plugin-host";
import type { L0SourceSpan } from "@kveria/retrieval";
import type {
  CitedNoteSpan,
  CompactionAction,
  HarnessBillingMode,
  HarnessDatabase,
  KvcsVaultLedger,
  ReconcileVaultResult,
  VaultBlobStore,
  VaultDatabase,
} from "@kveria/storage";
import type { AcpQuotaSummary } from "../acp/types.ts";
import type { SkillCatalog } from "../skills/catalog.ts";
import type { SkillDescriptor } from "../skills/types.ts";
import type { PromptRevisionManager } from "./prompt-revisions.ts";

/** Fetch transport accepted by the OpenAI adapter (standard or host-scoped). */
export type AgentFetchFn = StandardFetchFn | HostScopedFetchFn;

/** User resolution decision returned for a pending `approval_required` gate. */
export type AgentApprovalDecision = "approve_once" | "allow_session" | "deny";

/** Option 3A gated operation kinds that require explicit approval before executing. */
export type AgentApprovalOperationKind =
  "vault_write" | "prompt_proposal" | "process_spawn" | "external_network";

/**
 * Two-tier trust boundary displayed on unified approval cards:
 * - `"vault-confined-mcp"`: Vault-confined Local MCP / built-in Vault tools.
 * - `"external-agent-host-access"`: external ACP agent native shell, host
 *   filesystem, or `session/request_permission` host access.
 */
export type AgentApprovalTrustBoundary =
  "vault-confined-mcp" | "external-agent-host-access";

/** Structured approval request payload emitted via `approval_required` and `onApprovalRequest`. */
export interface AgentApprovalRequest {
  /** Unique approval gate identifier for this pending operation. */
  readonly approvalId: string;
  /** Active session identifier, if bound. */
  readonly sessionId?: string;
  /** 1-based turn index within the runtime session. */
  readonly turnId: number;
  /** Gated operation classification. */
  readonly operationKind: AgentApprovalOperationKind;
  /** Capability lattice identifier (for example `"vault:write"`). */
  readonly capability: string;
  /** Optional explicit two-tier trust boundary rendered on unified approval cards. */
  readonly trustBoundary?: AgentApprovalTrustBoundary;
  /** Originating tool call identifier when triggered by a tool call. */
  readonly toolCallId?: string;
  /** Originating tool name when triggered by a tool call. */
  readonly toolName?: string;
  /** Concise human-readable description of the requested action. */
  readonly summary: string;
  /** Optional Vault-relative path, command, or redacted host target. */
  readonly target?: string;
  /** Optional bounded arguments preview for UI inspection. */
  readonly argumentsPreview?: Readonly<Record<string, unknown>>;
  /** Optional bounded change preview/diff summary for multi-node tool calls. */
  readonly preview?: AgentToolApprovalPreview;
}

/** Asynchronous approval callback resolving a gated operation or cancelling on abort. */
export type AgentApprovalRequestHandler = (
  request: AgentApprovalRequest,
  signal?: AbortSignal,
) => Promise<AgentApprovalDecision> | AgentApprovalDecision;

/** Compiled Three-Zone context telemetry emitted at `turn_start`. */
export interface TurnStartContextTelemetry {
  readonly zone1aBytes: number;
  readonly zone1bBytes: number;
  readonly zone1Bytes: number;
  readonly zone2Bytes: number;
  readonly zone3Bytes: number;
  readonly zone1BudgetBytes: number | null;
  readonly zone2BudgetBytes: number | null;
  readonly zone3BudgetBytes: number | null;
  readonly zone1Sha256: string | null;
  readonly pinnedRevisionId: string | null;
  readonly citedSpans: readonly CitedNoteSpan[];
  readonly spilledBlobCount: number;
  readonly compactionAction: CompactionAction;
  readonly bytesBefore: number;
  readonly bytesAfter: number;
  readonly previewBlobSha256: string | null;
  readonly estimatedInputTokens: number;
  readonly estimatedCostUsd: number | null;
}

/** Discriminated union of all 11 structured lifecycle events streamed by `BuiltInAgentRuntime`. */
export type AgentStreamEvent =
  | {
      readonly type: "turn_start";
      readonly turnId: number;
      readonly sessionId?: string;
      readonly questionPreview: string;
      readonly providerId: string;
      readonly model: string;
      readonly runtimeKind?: "builtin" | "acp";
      readonly contextTelemetry?: TurnStartContextTelemetry;
      readonly timestamp: string;
    }
  | {
      readonly type: "cost_estimate";
      readonly turnId: number;
      readonly sessionId?: string;
      readonly costEstimate: StratifiedCostEstimate;
      readonly timestamp: string;
    }
  | {
      readonly type: "text_delta";
      readonly turnId: number;
      readonly sessionId?: string;
      readonly delta: string;
      readonly timestamp: string;
    }
  | {
      readonly type: "thinking_delta";
      readonly turnId: number;
      readonly sessionId?: string;
      readonly delta: string;
      readonly ephemeral: true;
      readonly timestamp: string;
    }
  | {
      readonly type: "tool_call";
      readonly turnId: number;
      readonly sessionId?: string;
      readonly toolCall: AgentToolCall;
      readonly step: number;
      readonly timestamp: string;
    }
  | {
      readonly type: "approval_required";
      readonly turnId: number;
      readonly sessionId?: string;
      readonly approval: AgentApprovalRequest;
      readonly timestamp: string;
    }
  | {
      readonly type: "tool_result";
      readonly turnId: number;
      readonly sessionId?: string;
      readonly toolCallId: string;
      readonly toolName: string;
      readonly status: "ok" | "error" | "denied";
      readonly outputPreview: string;
      readonly durationMs: number;
      readonly blobSha256?: string;
      readonly timestamp: string;
    }
  | {
      readonly type: "citations";
      readonly turnId: number;
      readonly sessionId?: string;
      readonly evidenceCards: readonly EvidenceCard[];
      readonly l0Spans?: readonly L0SourceSpan[];
      readonly timestamp: string;
    }
  | {
      readonly type: "usage_actual";
      readonly turnId: number;
      readonly sessionId?: string;
      readonly usage?: AgentTurnUsage;
      readonly estimatedActualUsd?: number;
      readonly cumulativeSessionUsd?: number;
      readonly cachedTokens?: number;
      readonly cacheReadRatio?: number;
      readonly billingMode?: HarnessBillingMode;
      readonly quotaSummary?: AcpQuotaSummary;
      readonly timestamp: string;
    }
  | {
      readonly type: "turn_end";
      readonly turnId: number;
      readonly sessionId?: string;
      readonly answer: string;
      readonly degradedToL0Fts5: boolean;
      readonly fallbackReason?: AgentFallbackReason;
      readonly statusBanner?: string;
      readonly toolLoopSteps: number;
      readonly zone1Sha256: string;
      readonly zone1CacheHit: boolean;
      readonly runtimeKind?: "builtin" | "acp";
      readonly adapterId?: string;
      readonly billingMode?: HarnessBillingMode;
      readonly producedCommits?: readonly string[];
      readonly touchedPaths?: readonly string[];
      readonly reconcile?: ReconcileVaultResult;
      readonly handoffContextRef?: ContextRef;
      readonly cachedTokens?: number;
      readonly actualCostUsd?: number;
      readonly cacheHitSavingsUsd?: number;
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly spilledBlobCount?: number;
      readonly timestamp: string;
    }
  | {
      readonly type: "error";
      readonly turnId: number;
      readonly sessionId?: string;
      readonly code: AgentErrorCode | "INTERNAL_ERROR";
      readonly message: string;
      readonly retryable: boolean;
      readonly aborted: boolean;
      readonly timestamp: string;
    };

/** Union of all 11 `AgentStreamEvent` discriminator strings. */
export type AgentStreamEventKind = AgentStreamEvent["type"];

/** Callback invoked for each structured `AgentStreamEvent` emitted during a turn. */
export type AgentStreamEventListener = (
  event: AgentStreamEvent,
) => void | Promise<void>;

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
  /** Optional structured lifecycle event listener covering all 11 `AgentStreamEvent` kinds. */
  readonly onEvent?: AgentStreamEventListener;
  /** Optional asynchronous Option 3A approval gate for write, prompt-proposal, spawn, and external-network ops. */
  readonly onApprovalRequest?: AgentApprovalRequestHandler;
  /** When `true`, requests `external_network` approval before calling `kind: "cloud"` providers. */
  readonly requireApprovalForExternalNetwork?: boolean;
  /** Requests upstream SSE `stream: true` when supported by the OpenAI-compatible provider. */
  readonly stream?: boolean;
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
  /** Optional explicit `SkillDescriptor` list injected into the trailing turn (`Zone 2`). */
  readonly activeSkills?: readonly SkillDescriptor[];
  /** Whether to also match frontmatter `triggers` from `skillCatalog` (default `true`). */
  readonly autoMatchSkills?: boolean;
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
  /** Skill names injected into the trailing turn (`Zone 2`) for this turn. */
  readonly activatedSkillNames?: readonly string[];
  /** Executing runtime kind (`"builtin"` or `"acp"`). */
  readonly runtimeKind?: "builtin" | "acp";
  /** Adapter or provider identifier that executed this turn. */
  readonly adapterId?: string;
  /** Honest billing classification recorded for this turn. */
  readonly billingMode?: HarnessBillingMode;
  /** Honest ACP quota summary when `runtimeKind === "acp"`. */
  readonly quotaSummary?: AcpQuotaSummary;
  /** KVCS commit IDs produced during this turn (including ACP `turn_end` reconcile). */
  readonly producedCommits?: readonly string[];
  /** Vault-relative paths touched during this turn. */
  readonly touchedPaths?: readonly string[];
  /** Incremental `reconcileVault` report triggered on ACP `turn_end`. */
  readonly reconcile?: ReconcileVaultResult;
  /** Bounded `<= 12 KiB` `ContextRef` runtime handoff used when switching runtimes. */
  readonly handoffContextRef?: ContextRef;
  /** Measured USD saved across this turn via provider prompt-cache hits. */
  readonly cacheHitSavingsUsd?: number;
  /** Persisted `turns.id` anchoring this turn's `context_snapshots` row. */
  readonly contextSnapshotTurnId?: string;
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
  /** Optional `SkillCatalog` for on-demand `SKILL.md` trailing-turn injection (`Option 4A`). */
  readonly skillCatalog?: SkillCatalog;
  /** Optional maximum UTF-8 byte budget for injected `[Active Skills]` trailing block. */
  readonly skillMaxBytes?: number;
  /** Optional maximum number of skills injected per trailing turn. */
  readonly skillMaxCount?: number;
  /** Optional default structured lifecycle event listener applied across turns. */
  readonly onEvent?: AgentStreamEventListener;
  /** Optional default asynchronous Option 3A approval handler applied across turns. */
  readonly onApprovalRequest?: AgentApprovalRequestHandler;
  /** When `true`, gates `kind: "cloud"` outbound provider calls behind `external_network` approval. */
  readonly requireApprovalForExternalNetwork?: boolean;
  /** Optional ISO-8601 timestamp generator used for stream events and persistence. */
  readonly nowIso?: () => string;
  /** Optional pre-hydrated Zone 3 dialogue entries when resuming an existing session. */
  readonly initialDialogue?: readonly DialogueEntry[];
  /** Optional bounded `<= 12 KiB` `ContextRef` handoff injected when switching runtimes mid-session. */
  readonly initialContextRef?: ContextRef;
  /** Optional starting turn counter when resuming an existing session from `harness.sqlite`. */
  readonly initialTurnCounter?: number;
  /** Optional pre-approved session capabilities (`"vault:write"`, `"network:outbound"`, etc.). */
  readonly initialApprovedCapabilities?: readonly string[];
  /** Optional K-10 redaction transform applied before persisting text previews to `harness.sqlite`. */
  readonly redactPersistedText?: (text: string) => string;
  /**
   * When `true`, persists the stripped, redacted user turn to `harnessDatabase`
   * immediately after pre-flight validation so live decisions and tool calls
   * can link to `turns(id)` while keeping `CompactionLog` and `ContextRef` intact.
   */
  readonly persistUserTurnEarly?: boolean;
  /** Optional sandboxed plugin LLM provider invoker when `provider.pluginId` is set. */
  readonly invokePluginProvider?: (input: {
    readonly provider: AgentProviderConfig;
    readonly messages: readonly {
      readonly role: "system" | "user" | "assistant" | "tool";
      readonly content: string | null;
      readonly tool_calls?: readonly {
        readonly id: string;
        readonly type: "function";
        readonly function: {
          readonly name: string;
          readonly arguments: string;
        };
      }[];
      readonly tool_call_id?: string;
    }[];
    readonly tools?: readonly AgentToolDefinition[];
    readonly maxOutputTokens?: number;
    readonly temperature?: number;
    readonly signal?: AbortSignal;
    readonly stream?: boolean;
    readonly onTextDelta?: (delta: string) => void | Promise<void>;
    readonly onThinkingDelta?: (delta: string) => void | Promise<void>;
  }) => Promise<{
    readonly content: string;
    readonly toolCalls: readonly AgentToolCall[];
    readonly rawToolCalls: readonly {
      readonly id: string;
      readonly type: "function";
      readonly function: { readonly name: string; readonly arguments: string };
    }[];
    readonly finishReason: string;
    readonly usage?: AgentTurnUsage;
    readonly streamedDeltas?: boolean;
  }>;
}

/** Alias of `BuiltInAgentRuntimeOptions` for callers referencing `AgentRuntimeOptions`. */
export type AgentRuntimeOptions = BuiltInAgentRuntimeOptions;
