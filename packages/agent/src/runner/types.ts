import type {
  AgentBudgetPolicy,
  AgentProviderConfig,
  AgentToolDefinition,
  CapabilityAccessDecision,
  CapabilityAccessRequest,
  CapabilityGrantMode,
  EnvMap,
  LocaleId,
  ProfileConfig,
  StratifiedCostEstimate,
  VaultManifest,
} from "@kveria/core";
import type {
  HostScopedFetchFn,
  PluginLifecycleManager,
} from "@kveria/plugin-host";
import type {
  WorkflowRuntime,
  WorkflowToolBudgetOverride,
  WorkflowToolApprovalHandler,
} from "@kveria/workflow";
import type {
  CompactionLogRecord,
  ContextRefRecord,
  DecisionRecord,
  EpisodicTimelineEntry,
  HarnessDatabase,
  HarnessSessionRecord,
  HarnessTurnRecord,
  PromptAuthorKind,
  ReconcileVaultResult,
  RedactedContextSnapshot,
  ToolCallRecord,
} from "@kveria/storage";
import type {
  AcpClientConfig,
  AcpPermissionContext,
  AcpRegistryEntry,
  InteractiveAgentKind,
  KveriaAcpClient,
  RequestPermissionResponse,
  Stream,
} from "../acp/index.ts";
import type {
  AgentApprovalDecision,
  AgentFetchFn,
  AgentStreamEvent,
  AgentTurnResult,
  PromptRevisionStatus,
} from "../agent/index.ts";
import type { SkillCatalog } from "../skills/index.ts";

/** Structured error codes emitted by `AgentSessionRunner`. */
export type AgentRunnerErrorCode =
  | "INVALID_PAYLOAD"
  | "INVALID_IDENTIFIER"
  | "FILE_NOT_FOUND"
  | "VAULT_SCOPE_VIOLATION"
  | "AGENT_RUN_NOT_FOUND"
  | "AGENT_APPROVAL_NOT_FOUND"
  | "AGENT_CAPABILITY_DENIED"
  | "AGENT_APPROVAL_REQUIRED"
  | "AGENT_CONFLICT"
  | "AIR_GAP_BLOCKED"
  | "INTERNAL_ERROR";

/** Typed error thrown by the protocol-neutral `AgentSessionRunner`. */
export class AgentSessionRunnerError extends Error {
  /** Machine-readable runner error classification. */
  readonly code: AgentRunnerErrorCode;
  /** Optional originating channel or operation identifier. */
  readonly channel?: string;

  /**
   * Constructs an `AgentSessionRunnerError`.
   *
   * @param code Machine-readable runner error code.
   * @param message K-10 redacted diagnostic message.
   * @param channel Optional operation/IPC channel name.
   */
  constructor(code: AgentRunnerErrorCode, message: string, channel?: string) {
    super(message);
    this.name = "AgentSessionRunnerError";
    this.code = code;
    this.channel = channel;
  }
}

/** External ACP adapter configuration accepted by `AgentSessionRunner.startRun`. */
export interface AgentStartRunAcpConfig {
  readonly adapterId?: string;
  readonly adapter?: AcpRegistryEntry;
  readonly cwd?: string;
  readonly vaultWriteGrant?: CapabilityGrantMode;
  readonly mcpReadOnly?: boolean;
  readonly maxRevealOrdinal?: number | null;
  readonly asOf?: string | null;
  readonly allowedSourceRefIds?: readonly string[];
  readonly allowedEnvKeys?: readonly string[];
}

/** Explicit bounded canvas selection context supplied to Built-in Agent tools. */
export interface AgentStartRunCanvasSelection {
  readonly nodeIds?: readonly string[];
  readonly edgeIds?: readonly string[];
  readonly strokeIds?: readonly string[];
  readonly summary?: string;
}

/** Explicit active-canvas/selection context supplied by the workbench UI. */
export interface AgentStartRunCanvasContext {
  /** Absolute canvas file path inside the active Vault, or SourceRef-relative path. */
  readonly filePath?: string;
  /** Optional declared SourceRef.id binding the active canvas. */
  readonly sourceRefId?: string;
  /** Optional safe SourceRef-relative `.kvcanvas` path. */
  readonly relativePath?: string;
  /** Bounded explicit selection summary (never inferred from DOM/host state). */
  readonly selection?: AgentStartRunCanvasSelection;
}

/** Request payload accepted by `AgentSessionRunner.startRun`. */
export interface AgentStartRunRequest {
  readonly vaultId?: string;
  readonly sessionId?: string;
  readonly title?: string;
  readonly question: string;
  readonly runtimeKind?: InteractiveAgentKind;
  readonly provider?: AgentProviderConfig;
  readonly acp?: AgentStartRunAcpConfig;
  readonly canvasContext?: AgentStartRunCanvasContext;
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly allowDegradedFallback?: boolean;
  readonly enableBuiltInTools?: boolean;
  /** When false, disables Built-in workflow tools for nested/workflow-spawned runs. */
  readonly workflowTools?: boolean;
  readonly stream?: boolean;
  readonly l0SpanTopK?: number;
  readonly l0SpanBudgetBytes?: number;
  readonly locale?: LocaleId;
  readonly activeSkillNames?: readonly string[];
  readonly autoMatchSkills?: boolean;
}

/** Response returned by `AgentSessionRunner.startRun`. */
export interface AgentStartRunResult {
  readonly runId: string;
  readonly sessionId: string;
  readonly vaultId: string;
  readonly status: "running";
  readonly startedAt: string;
}

/** Request payload accepted by `AgentSessionRunner.cancelRun`. */
export interface AgentCancelRunRequest {
  readonly runId: string;
}

/** Response returned by `AgentSessionRunner.cancelRun`. */
export interface AgentCancelRunResult {
  readonly runId: string;
  readonly cancelled: boolean;
}

/** Request payload accepted by `AgentSessionRunner.resolveApproval`. */
export interface AgentResolveApprovalRequest {
  readonly runId: string;
  readonly approvalId: string;
  readonly decision: AgentApprovalDecision;
}

/** Response returned by `AgentSessionRunner.resolveApproval`. */
export interface AgentResolveApprovalResult {
  readonly runId: string;
  readonly approvalId: string;
  readonly decision: AgentApprovalDecision;
  readonly resolved: boolean;
}

/** Request payload accepted by `AgentSessionRunner.listSessions`. */
export interface AgentListSessionsRequest {
  readonly vaultId?: string;
}

/** Summary entry returned inside `AgentListSessionsResult`. */
export interface AgentSessionSummary {
  readonly id: string;
  readonly vaultId: string;
  readonly title: string;
  readonly runtimeKind: string;
  readonly runtimeKinds?: readonly string[];
  readonly turnCount?: number;
  readonly forkedFromSessionId?: string | null;
  readonly headTurnId: string | null;
  readonly pinnedPromptRevisionSha256: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly activeRunId?: string;
  readonly activeRunStatus?: "running" | "awaiting_approval";
}

/** Response returned by `AgentSessionRunner.listSessions`. */
export interface AgentListSessionsResult {
  readonly vaultId: string;
  readonly sessions: readonly AgentSessionSummary[];
}

/** Request payload accepted by `AgentSessionRunner.getSessionHistory`. */
export interface AgentGetSessionHistoryRequest {
  readonly vaultId?: string;
  readonly sessionId: string;
  readonly limit?: number;
}

/** Response returned by `AgentSessionRunner.getSessionHistory`. */
export interface AgentGetSessionHistoryResult {
  readonly vaultId: string;
  readonly session: HarnessSessionRecord;
  readonly turns: readonly HarnessTurnRecord[];
  readonly decisions: readonly DecisionRecord[];
  readonly toolCalls: readonly ToolCallRecord[];
  readonly entries: readonly EpisodicTimelineEntry[];
  readonly contextRefs?: readonly ContextRefRecord[];
  readonly activeRun?: {
    readonly runId: string;
    readonly status: "running" | "awaiting_approval";
    readonly pendingApprovalIds: readonly string[];
  };
}

/** K-10 redacted agent stream event emitted by `AgentSessionRunner`. */
export type AgentRunnerStreamEvent = AgentStreamEvent & {
  readonly runId: string;
  readonly vaultId: string;
  readonly sessionId: string;
};

/** Request payload accepted by `AgentSessionRunner.inspectContextSession`. */
export interface ContextInspectSessionRequest {
  readonly vaultId?: string;
  readonly sessionId: string;
  readonly redactContent?: boolean;
  readonly limit?: number;
}

/** Prompt revision summary entry returned by `AgentSessionRunner.inspectContextSession`. */
export interface ContextInspectPromptRevisionItem {
  readonly sha256: string;
  readonly parentRevisionSha256: string | null;
  readonly authorKind: PromptAuthorKind;
  readonly status: PromptRevisionStatus;
  readonly rationale: string;
  readonly zone1aBytes: number;
  readonly zone1bBytes: number;
  readonly compiledBytes: number;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly createdAt: string;
  readonly isActive: boolean;
  readonly isPendingBoundary: boolean;
  readonly isPinnedToSession: boolean;
  readonly diffSummary: {
    readonly addedCount: number;
    readonly removedCount: number;
    readonly unchangedCount: number;
    readonly addedLines?: readonly string[];
    readonly removedLines?: readonly string[];
  };
  readonly rules: readonly string[];
}

/** Aggregated Layer-1 cost, cache-savings, and spill totals for a session. */
export interface ContextInspectSessionTotals {
  readonly snapshotCount: number;
  readonly totalEstimatedCostUsd: number;
  readonly totalActualCostUsd: number;
  readonly totalCacheHitSavingsUsd: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly totalCachedTokens: number;
  readonly totalSpilledBlobs: number;
  readonly compactionCount: number;
  readonly totalFreedBytes: number;
}

/** Response returned by `AgentSessionRunner.inspectContextSession`. */
export interface ContextInspectSessionResult {
  readonly vaultId: string;
  readonly sessionId: string;
  readonly contentRedacted: boolean;
  readonly pinnedPromptRevisionSha256: string | null;
  readonly activePromptRevisionSha256: string | null;
  readonly pendingBoundaryRevisionSha256: string | null;
  readonly snapshots: readonly RedactedContextSnapshot[];
  readonly compactionLogs: readonly CompactionLogRecord[];
  readonly promptRevisions: readonly ContextInspectPromptRevisionItem[];
  readonly totals: ContextInspectSessionTotals;
}

/** Request payload accepted by `AgentSessionRunner.inspectContextSnapshot`. */
export interface ContextInspectSnapshotRequest {
  readonly vaultId?: string;
  readonly turnId: string;
  readonly redactContent?: boolean;
}

/** Sanitized `ContextRef` detail attached to `ContextInspectSnapshotResult`. */
export interface ContextInspectSnapshotRefSummary {
  readonly id: string;
  readonly kind: string;
  readonly byteLength: number;
  readonly blobSha256: string | null;
  readonly spanSha256: string | null;
  readonly toolNames: readonly string[];
  readonly touchedDocs: readonly string[];
  readonly docIds: readonly string[];
  readonly commitIds: readonly string[];
  readonly summary: string;
  readonly createdAt: string;
}

/** Sanitized `ToolCall` detail attached to `ContextInspectSnapshotResult`. */
export interface ContextInspectSnapshotToolCallSummary {
  readonly id: string;
  readonly toolName: string;
  readonly callId: string;
  readonly status: string;
  readonly durationMs: number;
  readonly inputPreview: string;
  readonly outputPreview: string;
  readonly blobSha256: string | null;
  readonly createdAt: string;
}

/** Response returned by `AgentSessionRunner.inspectContextSnapshot`. */
export interface ContextInspectSnapshotResult {
  readonly vaultId: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly contentRedacted: boolean;
  readonly snapshot: RedactedContextSnapshot;
  readonly compactionLogs: readonly CompactionLogRecord[];
  readonly contextRefs: readonly ContextInspectSnapshotRefSummary[];
  readonly toolCalls: readonly ContextInspectSnapshotToolCallSummary[];
}

/** Request payload accepted by `AgentSessionRunner.rollbackPromptRevision`. */
export interface ContextRollbackRevisionRequest {
  readonly vaultId?: string;
  readonly revisionId: string;
  readonly applyImmediately?: boolean;
  readonly sessionId?: string;
  readonly reason?: string;
}

/** Response returned by `AgentSessionRunner.rollbackPromptRevision`. */
export interface ContextRollbackRevisionResult {
  readonly vaultId: string;
  readonly revisionId: string;
  readonly activeRevisionSha256: string | null;
  readonly pendingNextBoundaryRevisionSha256: string | null;
  readonly appliedImmediately: boolean;
  readonly sessionId?: string;
  readonly reason?: string;
}

/** Active Vault context descriptor supplied to `createAgentSessionRunner`. */
export interface ActiveVaultDescriptor {
  readonly manifest: VaultManifest;
  readonly manifestPath: string | null;
}

/** Option 3A capability posture policy governing core agent session execution. */
export interface AgentCapabilityPolicy {
  readonly vaultRead?: CapabilityGrantMode;
  readonly vaultWrite?: CapabilityGrantMode;
  readonly promptPropose?: CapabilityGrantMode;
  readonly processSpawn?: CapabilityGrantMode;
  readonly networkOutbound?: CapabilityGrantMode;
  readonly globalAgentEnabled?: boolean;
  readonly allowedVaultIds?: readonly string[];
  readonly runtimeSandboxPassed?: boolean;
  readonly capabilityEvaluator?: (
    request: CapabilityAccessRequest,
  ) => CapabilityAccessDecision;
}

/** Custom process spawn executor override used for `process_spawn` tools in tests/host. */
export type AgentProcessSpawnExecutor = (
  input: {
    readonly command: string;
    readonly args: readonly string[];
    readonly cwd: string;
  },
  signal?: AbortSignal,
) => Promise<Record<string, unknown>> | Record<string, unknown>;

/** Custom external network executor override used for `external_network` tools in tests/host. */
export type AgentExternalFetchExecutor = (
  input: {
    readonly url: string;
    readonly method: string;
  },
  signal?: AbortSignal,
) => Promise<Record<string, unknown>> | Record<string, unknown>;

/** Event sink callback subscribed to `AgentSessionRunner` live stream events. */
export type AgentRunnerEventSink = (event: AgentRunnerStreamEvent) => void;

/** Minimal structural PTY session manager contract decoupled from Electron host. */
export interface AgentPtyManagerLike {
  openSession(request: {
    readonly command: string;
    readonly args?: readonly string[];
    readonly cwd?: string;
  }): Promise<{
    readonly sessionId: string;
    readonly pid: number;
    readonly command: string;
  }>;
}

/** Minimal Vault manifest path resolver contract decoupled from Electron XDG store. */
export interface VaultPathResolverLike {
  resolveVaultManifestPath(vaultIdOrPath: string): string;
}

/** Canonical runner operation names mapped to optional error channel strings. */
export type AgentRunnerOperation =
  | "agentStartRun"
  | "agentResolveApproval"
  | "agentListSessions"
  | "agentGetSessionHistory"
  | "contextInspectSession"
  | "contextInspectSnapshot"
  | "contextRollbackRevision"
  | "harnessDatabase";

/** Pre-flight cost confirmation handler supplied by Desktop or CLI host. */
export type AgentRunnerCostConfirmationHandler = (
  estimate: StratifiedCostEstimate,
  context: {
    readonly vaultId: string;
    readonly sessionId: string;
    readonly runId: string;
  },
) => Promise<boolean> | boolean;

/** Configuration options accepted by `createAgentSessionRunner`. */
export interface AgentSessionRunnerOptions {
  readonly env?: EnvMap;
  readonly store?: VaultPathResolverLike;
  readonly nowIso?: () => string;
  readonly getActiveVault?: () => ActiveVaultDescriptor | null;
  readonly getActiveProfile?: () => ProfileConfig | null;
  readonly ptyManager?: AgentPtyManagerLike;
  readonly defaultProvider?: AgentProviderConfig;
  readonly budgetPolicy?: AgentBudgetPolicy;
  readonly frozenSystemRules?: readonly string[];
  readonly capabilityPolicy?: AgentCapabilityPolicy;
  readonly fetchFn?: AgentFetchFn;
  /** Optional unauthenticated external fetch handler isolated from LLM provider Bearer tokens. */
  readonly externalFetchFn?: AgentFetchFn;
  readonly hostScopedFetch?: HostScopedFetchFn;
  readonly harnessDatabaseFactory?: (
    vaultId: string,
    filename: string,
  ) => Promise<HarnessDatabase>;
  readonly processSpawnExecutor?: AgentProcessSpawnExecutor;
  readonly externalFetchExecutor?: AgentExternalFetchExecutor;
  readonly extraTools?: readonly AgentToolDefinition[];
  readonly skillCatalog?: SkillCatalog;
  readonly knownSecrets?: readonly string[];
  readonly acpRegistry?: readonly AcpRegistryEntry[];
  readonly acpClientFactory?: (config: AcpClientConfig) => KveriaAcpClient;
  readonly acpStreamFactory?: (input: {
    readonly adapter: AcpRegistryEntry;
    readonly cwd: string;
    readonly vaultId: string;
    readonly sessionId: string;
  }) => Stream | undefined;
  readonly onAcpPermissionRequest?: (
    context: AcpPermissionContext,
    runContext: {
      readonly vaultId: string;
      readonly sessionId: string;
      readonly runId: string;
    },
  ) => Promise<RequestPermissionResponse> | RequestPermissionResponse;
  readonly onConfirmCost?: AgentRunnerCostConfirmationHandler;
  readonly createError?: (
    code: AgentRunnerErrorCode,
    message: string,
    channel?: string,
  ) => Error;
  readonly operationChannels?: Partial<Record<AgentRunnerOperation, string>>;
  readonly reconcileVaultForAgent?: (input: {
    readonly vault: ActiveVaultDescriptor;
    readonly targetedManifest: VaultManifest;
    readonly touchedSourceRefIds: readonly string[];
  }) => Promise<ReconcileVaultResult> | ReconcileVaultResult;
  /** Optional lifecycle manager wiring active `LlmProvider` and `Tool` plugin contributions. */
  readonly pluginManager?: PluginLifecycleManager;
  /** Lazy durable workflow runtime provider enabling Built-in Agent workflow tools. */
  readonly getWorkflowRuntime?: () =>
    Promise<WorkflowRuntime> | WorkflowRuntime;
  /** Host-allowed workflow capability identifiers (defaults to full core pack set). */
  readonly workflowCapabilities?: readonly string[];
  /** Host-level maximum workflow budgets that tool overrides cannot exceed. */
  readonly workflowHostBudgetCaps?: WorkflowToolBudgetOverride;
  /** Optional user-selected/published workflow id filter for the Agent catalog. */
  readonly selectedWorkflowIds?: readonly string[];
  /** Optional explicit host approval handler for workflow tool side-effect hooks. */
  readonly workflowRequestApproval?: WorkflowToolApprovalHandler;
}

/** Shared Core Session Runner backed by per-Vault `harness.sqlite` (`v5`). */
export interface AgentSessionRunner {
  startRun(request: AgentStartRunRequest): Promise<AgentStartRunResult>;
  cancelRun(request: AgentCancelRunRequest): Promise<AgentCancelRunResult>;
  resolveApproval(
    request: AgentResolveApprovalRequest,
  ): Promise<AgentResolveApprovalResult>;
  listSessions(
    request?: AgentListSessionsRequest,
  ): Promise<AgentListSessionsResult>;
  getSessionHistory(
    request: AgentGetSessionHistoryRequest,
  ): Promise<AgentGetSessionHistoryResult>;
  inspectContextSession(
    request: ContextInspectSessionRequest,
  ): Promise<ContextInspectSessionResult>;
  inspectContextSnapshot(
    request: ContextInspectSnapshotRequest,
  ): Promise<ContextInspectSnapshotResult>;
  rollbackPromptRevision(
    request: ContextRollbackRevisionRequest,
  ): Promise<ContextRollbackRevisionResult>;
  getHarnessDatabase(vaultId?: string): Promise<HarnessDatabase>;
  invalidateSessionRuntime(sessionId: string, vaultId?: string): void;
  waitForRun(runId: string): Promise<AgentTurnResult | undefined>;
  subscribe(listener: AgentRunnerEventSink): () => void;
  disposeVault(vaultId: string): Promise<void>;
  disposeAll(): Promise<void>;
}
