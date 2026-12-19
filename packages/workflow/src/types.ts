import type { WorkflowErrorCode, WorkflowStructuredError } from "./errors.ts";
export type { WorkflowErrorCode, WorkflowStructuredError } from "./errors.ts";

/** JSON-compatible primitive value preserved in workflow config/extensions. */
export type WorkflowJsonPrimitive = string | number | boolean | null;

/** Recursive JSON-compatible value preserved by forward-compatible validation. */
export type WorkflowJsonValue =
  | WorkflowJsonPrimitive
  | readonly WorkflowJsonValue[]
  | { readonly [key: string]: WorkflowJsonValue };

/** JSON-compatible plain object record used for configs and extension bags. */
export type WorkflowJsonObject = Readonly<Record<string, WorkflowJsonValue>>;

/** Generic extension bag preserved across load/save/migration round-trips. */
export type WorkflowExtensionBag = WorkflowJsonObject;

/** Supported typed workflow input variable types. */
export type WorkflowVariableType = "string" | "number" | "boolean" | "json";

/** Typed validation constraints for a workflow input variable. */
export interface WorkflowVariableValidation {
  /** Inclusive minimum for numeric variables. */
  readonly min?: number;
  /** Inclusive maximum for numeric variables. */
  readonly max?: number;
  /** Inclusive minimum UTF-16 length for string variables. */
  readonly minLength?: number;
  /** Inclusive maximum UTF-16 length for string variables. */
  readonly maxLength?: number;
  /** Allowed enum values matched with strict JSON equality. */
  readonly enumValues?: readonly WorkflowJsonValue[];
  /** ECMAScript regular expression source for string variables. */
  readonly pattern?: string;
}

/** Typed workflow input variable declaration (defaults and validation; no secrets). */
export interface WorkflowVariable {
  readonly name: string;
  readonly type: WorkflowVariableType;
  readonly required?: boolean;
  readonly defaultValue?: WorkflowJsonValue;
  readonly description?: string;
  readonly label?: string;
  readonly validation?: WorkflowVariableValidation;
  readonly extensions?: WorkflowExtensionBag;
  readonly [key: string]: unknown;
}

/** Approval handling mode applied to approval node primitives. */
export type WorkflowApprovalMode = "never" | "prompt" | "allow";

/** Declarative `.kvflow` run policy with runtime bounds and retry defaults. */
export interface WorkflowRunPolicy {
  readonly maxDurationMs?: number;
  readonly maxCostUsd?: number;
  readonly maxTokens?: number;
  readonly maxParallelNodes?: number;
  readonly approvalMode?: WorkflowApprovalMode;
  readonly defaultNodeTimeoutMs?: number;
  readonly defaultMaxAttempts?: number;
  readonly defaultRetryBackoffMs?: number;
  readonly defaultRetryBackoffMultiplier?: number;
  readonly failFast?: boolean;
  readonly cacheEnabled?: boolean;
  readonly extensions?: WorkflowExtensionBag;
  readonly [key: string]: unknown;
}

/** Normalized run policy with every required bound and default materialized. */
export interface ResolvedWorkflowRunPolicy {
  readonly maxDurationMs: number;
  readonly maxCostUsd: number;
  readonly maxTokens: number;
  readonly maxParallelNodes: number;
  readonly approvalMode: WorkflowApprovalMode;
  readonly defaultNodeTimeoutMs: number;
  readonly defaultMaxAttempts: number;
  readonly defaultRetryBackoffMs: number;
  readonly defaultRetryBackoffMultiplier: number;
  readonly failFast: boolean;
  readonly cacheEnabled: boolean;
}

/** Optional per-node cache override policy. */
export interface WorkflowNodeCachePolicy {
  readonly enabled?: boolean;
  readonly ttlMs?: number;
}

/** 2D node position in workflow authoring coordinates. */
export interface WorkflowPosition {
  readonly x: number;
  readonly y: number;
}

/** Portable workflow node record with forward-compatible unknown fields. */
export interface WorkflowNode {
  readonly id: string;
  readonly type: string;
  readonly typeVersion: number;
  readonly position: WorkflowPosition;
  readonly config: WorkflowJsonObject;
  readonly disabled?: boolean;
  readonly label?: string;
  readonly timeoutMs?: number;
  readonly maxAttempts?: number;
  readonly retryBackoffMs?: number;
  readonly cache?: boolean | WorkflowNodeCachePolicy;
  readonly sideEffectful?: boolean;
  readonly extensions?: WorkflowExtensionBag;
  readonly [key: string]: unknown;
}

/** Supported workflow edge semantics. */
export type WorkflowEdgeKind = "data" | "control" | "approval";

/** Directed connection between two workflow node ports. */
export interface WorkflowEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly kind: WorkflowEdgeKind;
  readonly sourcePort: string;
  readonly targetPort: string;
  readonly label?: string;
  readonly extensions?: WorkflowExtensionBag;
  readonly [key: string]: unknown;
}

/** Embedded loop/subflow body graph used by explicit control primitives. */
export interface WorkflowGraph {
  readonly nodes: readonly WorkflowNode[];
  readonly edges: readonly WorkflowEdge[];
  readonly extensions?: WorkflowExtensionBag;
}

/** Complete deterministic `.kvflow` workflow document. */
export interface WorkflowDocument {
  readonly format: "kveria.workflow";
  readonly schemaVersion: 1;
  readonly engineVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly metadata?: WorkflowJsonObject;
  readonly variables: readonly WorkflowVariable[];
  readonly runPolicy: WorkflowRunPolicy;
  readonly nodes: readonly WorkflowNode[];
  readonly edges: readonly WorkflowEdge[];
  readonly extensions?: WorkflowExtensionBag;
  readonly [key: string]: unknown;
}

/** Single structured validation issue with a JSON-ish path and machine code. */
export interface WorkflowValidationIssue {
  readonly path: string;
  readonly code: WorkflowErrorCode;
  readonly message: string;
}

/** Optional validation context controlling registry checks and migration metadata. */
export interface WorkflowValidationOptions {
  /** Node type registry used to validate ports/versions (defaults to built-ins). */
  readonly registry?: WorkflowNodeTypeRegistry;
  /** Reject node types/versions not present in the registry instead of warning. */
  readonly requireRegisteredNodeTypes?: boolean;
  /** Optional flag marking that a migration was applied. */
  readonly migrated?: boolean;
  /** Optional warning strings collected before document validation. */
  readonly warnings?: readonly string[];
}

/** Result returned by workflow document validation/migration/parsing. */
export interface WorkflowValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly issues: readonly WorkflowValidationIssue[];
  readonly document: WorkflowDocument | null;
  readonly migrated: boolean;
  readonly warnings: readonly string[];
}

/** One typed node port contract description. */
export interface WorkflowPortDefinition {
  readonly id: string;
  readonly direction: "input" | "output";
  readonly dataType: string;
  readonly label?: string;
  readonly required?: boolean;
  readonly multiple?: boolean;
}

/** Token usage and monetary cost reported by a node or accumulated for a run. */
export interface WorkflowUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly costUsd: number;
}

/** Node executor output contract returned to the headless runtime. */
export interface WorkflowNodeExecutorOutput {
  readonly outputs?: Readonly<Record<string, WorkflowJsonValue>>;
  readonly output?: WorkflowJsonValue;
  readonly usage?: Partial<WorkflowUsage>;
}

/** Options passed to nested graph execution from loop/foreach/map/fanout primitives. */
export interface WorkflowSubgraphExecutionOptions {
  readonly item?: WorkflowJsonValue;
  readonly index?: number;
  readonly iteration?: number;
  readonly accumulator?: WorkflowJsonValue;
  readonly concurrency?: number;
  readonly signal?: AbortSignal;
}

/** Result returned by a nested subgraph invocation. */
export interface WorkflowSubgraphResult {
  readonly output: WorkflowJsonValue;
}

/** Callback supplied to node executors for executing embedded body graphs. */
export type WorkflowSubgraphRunner = (
  body: WorkflowGraph,
  input: WorkflowJsonValue,
  options?: WorkflowSubgraphExecutionOptions,
) => Promise<WorkflowSubgraphResult>;

/** Log severity level emitted by workflow node executors. */
export type WorkflowLogLevel = "debug" | "info" | "warn" | "error";

/** Supported workflow node categories used by authoring palettes and inspectors. */
export type WorkflowNodeCategory =
  | "control"
  | "ai"
  | "data"
  | "vault"
  | "canvas"
  | "integration"
  | "export"
  | "test"
  | "custom";

/** Supported schema-driven node configuration field kinds. */
export type WorkflowNodeConfigFieldKind =
  | "string"
  | "text"
  | "number"
  | "integer"
  | "boolean"
  | "select"
  | "json"
  | "variable";

/** Select option metadata rendered by schema-driven config forms. */
export interface WorkflowNodeConfigOption {
  readonly value: string;
  readonly label: string;
  readonly labelZhCn?: string;
}

/** Declarative configuration field description for schema-driven inspectors. */
export interface WorkflowNodeConfigField {
  readonly key: string;
  readonly kind: WorkflowNodeConfigFieldKind;
  readonly label: string;
  readonly labelZhCn?: string;
  readonly description?: string;
  readonly descriptionZhCn?: string;
  readonly required?: boolean;
  readonly defaultValue?: WorkflowJsonValue;
  readonly options?: readonly WorkflowNodeConfigOption[];
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly placeholder?: string;
}

/** Declarative node configuration schema used by the editor inspector. */
export interface WorkflowNodeConfigSchema {
  readonly fields: readonly WorkflowNodeConfigField[];
}

/** Host approval prompt handed to a workflow node execution adapter. */
export interface WorkflowNodeHostApprovalRequest {
  readonly runId: string;
  readonly nodeId: string;
  readonly prompt: string;
  readonly signal: AbortSignal;
}

/** Resolved host approval decision. */
export interface WorkflowNodeHostApprovalResult {
  readonly decision: "approved" | "rejected" | "denied";
  readonly reason?: string;
}

/** Shared host request envelope for provider-backed workflow nodes. */
export interface WorkflowNodeHostRequestBase {
  readonly runId: string;
  readonly nodeId: string;
  readonly config: WorkflowJsonObject;
  readonly inputs: Readonly<Record<string, WorkflowJsonValue>>;
  readonly variables: Readonly<Record<string, WorkflowJsonValue>>;
  readonly signal: AbortSignal;
}

/** Host request for `agent.builtin` and `agent.acp` node execution. */
export interface WorkflowNodeHostAgentRequest extends WorkflowNodeHostRequestBase {
  readonly kind: "agent.builtin" | "agent.acp";
  readonly prompt: string;
  readonly sessionId?: string;
  readonly agentId?: string;
}

/** Host request for `llm.complete` provider execution with credential references. */
export interface WorkflowNodeHostLlmRequest extends WorkflowNodeHostRequestBase {
  readonly prompt: string;
  readonly system?: string;
  readonly providerId?: string;
  readonly model?: string;
  readonly credentialRef?: string;
  readonly maxTokens?: number;
  readonly maxCostUsd?: number;
}

/** Host request for QCCE and Vault retrieval nodes. */
export interface WorkflowNodeHostSearchRequest extends WorkflowNodeHostRequestBase {
  readonly query: string;
  readonly limit?: number;
}

/** Host request for Vault note reads and approval-gated writes. */
export interface WorkflowNodeHostVaultNoteRequest extends WorkflowNodeHostRequestBase {
  readonly path: string;
  readonly content?: string;
  readonly approval?: WorkflowJsonValue;
}

/** Host request for writing canvas evidence through validated canvas commands. */
export interface WorkflowNodeHostCanvasEvidenceRequest extends WorkflowNodeHostRequestBase {
  readonly canvasPath: string;
  readonly title: string;
  readonly text: string;
  readonly citation?: string;
  readonly sourcePath?: string;
}

/** Host request for baking a Canvas generator node into a `.kvcanvas` file. */
export interface WorkflowNodeHostCanvasGenerateRequest extends WorkflowNodeHostRequestBase {
  readonly canvasPath: string;
  readonly sourceNodeId: string;
  readonly timeMs?: number;
  readonly expectedSha256?: string;
}

/** Supported pure-text Canvas motion render formats for workflow execution. */
export type WorkflowCanvasRenderMotionFormat = "svg" | "animated-svg";

/** Host request for rendering a `.kvcanvas` motion timeline as SVG text. */
export interface WorkflowNodeHostCanvasRenderRequest extends WorkflowNodeHostRequestBase {
  readonly canvasPath: string;
  readonly format: WorkflowCanvasRenderMotionFormat;
  readonly timeMs?: number;
  readonly frameRate?: number;
  readonly durationMs?: number;
  readonly theme?: "light" | "dark" | "auto";
}

/** Host request for capability-gated MCP and plugin tool calls. */
export interface WorkflowNodeHostToolRequest extends WorkflowNodeHostRequestBase {
  readonly kind: "mcp.tool" | "plugin.tool";
  readonly server?: string;
  readonly pluginId?: string;
  readonly tool: string;
  readonly args: WorkflowJsonObject;
}

/** Host response from a provider-backed workflow node execution. */
export interface WorkflowNodeHostResult {
  readonly output: WorkflowJsonValue;
  readonly usage?: Partial<WorkflowUsage>;
}

/**
 * Optional execution host adapter injected into the headless engine for
 * provider-backed and side-effectful core workflow nodes. Without an adapter,
 * such nodes fail closed with structured capability errors.
 */
export interface WorkflowNodeExecutionHost {
  readonly requestApproval?: (
    request: WorkflowNodeHostApprovalRequest,
  ) => Promise<WorkflowNodeHostApprovalResult> | WorkflowNodeHostApprovalResult;
  readonly runAgent?: (
    request: WorkflowNodeHostAgentRequest,
  ) => Promise<WorkflowNodeHostResult> | WorkflowNodeHostResult;
  readonly completeLlm?: (
    request: WorkflowNodeHostLlmRequest,
  ) => Promise<WorkflowNodeHostResult> | WorkflowNodeHostResult;
  readonly queryQcce?: (
    request: WorkflowNodeHostSearchRequest,
  ) => Promise<WorkflowNodeHostResult> | WorkflowNodeHostResult;
  readonly searchVault?: (
    request: WorkflowNodeHostSearchRequest,
  ) => Promise<WorkflowNodeHostResult> | WorkflowNodeHostResult;
  readonly readNote?: (
    request: WorkflowNodeHostVaultNoteRequest,
  ) => Promise<WorkflowNodeHostResult> | WorkflowNodeHostResult;
  readonly writeNote?: (
    request: WorkflowNodeHostVaultNoteRequest,
  ) => Promise<WorkflowNodeHostResult> | WorkflowNodeHostResult;
  readonly addCanvasEvidence?: (
    request: WorkflowNodeHostCanvasEvidenceRequest,
  ) => Promise<WorkflowNodeHostResult> | WorkflowNodeHostResult;
  readonly generateCanvasNodes?: (
    request: WorkflowNodeHostCanvasGenerateRequest,
  ) => Promise<WorkflowNodeHostResult> | WorkflowNodeHostResult;
  readonly renderCanvasMotion?: (
    request: WorkflowNodeHostCanvasRenderRequest,
  ) => Promise<WorkflowNodeHostResult> | WorkflowNodeHostResult;
  readonly callMcpTool?: (
    request: WorkflowNodeHostToolRequest,
  ) => Promise<WorkflowNodeHostResult> | WorkflowNodeHostResult;
  readonly callPluginTool?: (
    request: WorkflowNodeHostToolRequest,
  ) => Promise<WorkflowNodeHostResult> | WorkflowNodeHostResult;
}

/** Execution context passed to a registered node executor. */
export interface WorkflowNodeExecutorContext {
  readonly runId: string;
  readonly workflowId: string;
  readonly nodeId: string;
  readonly scopePath: readonly string[];
  readonly node: WorkflowNode;
  readonly config: WorkflowJsonObject;
  readonly inputs: Readonly<Record<string, WorkflowJsonValue>>;
  readonly variables: Readonly<Record<string, WorkflowJsonValue>>;
  readonly policy: ResolvedWorkflowRunPolicy;
  readonly seed: number;
  readonly attempt: number;
  readonly signal: AbortSignal;
  readonly subgraphInput?: WorkflowJsonValue;
  readonly subgraphItem?: WorkflowJsonValue;
  readonly subgraphIndex?: number;
  readonly subgraphIteration?: number;
  readonly subgraphAccumulator?: WorkflowJsonValue;
  readonly runSubgraph: WorkflowSubgraphRunner;
  readonly host?: WorkflowNodeExecutionHost;
  readonly log: (
    level: WorkflowLogLevel,
    message: string,
    data?: WorkflowJsonObject,
  ) => void;
}

/** Executable node implementation registered in the versioned type registry. */
export type WorkflowNodeExecutor = (
  context: WorkflowNodeExecutorContext,
) =>
  | Promise<WorkflowNodeExecutorOutput | void>
  | WorkflowNodeExecutorOutput
  | void;

/** Versioned node type registration including port and safety metadata. */
export interface WorkflowNodeTypeRegistration {
  readonly type: string;
  readonly typeVersion: number;
  readonly ports: readonly WorkflowPortDefinition[];
  readonly execute: WorkflowNodeExecutor;
  readonly label?: string;
  readonly description?: string;
  readonly category?: WorkflowNodeCategory;
  readonly icon?: string;
  readonly configSchema?: WorkflowNodeConfigSchema;
  readonly cacheable?: boolean;
  readonly sideEffectful?: boolean;
  readonly isLoop?: boolean;
  readonly emitsApproval?: boolean;
  readonly requiredCapabilities?: readonly string[];
}

/** Versioned node type registry contract used by validation and runtime. */
export interface WorkflowNodeTypeRegistry {
  get(
    type: string,
    typeVersion: number,
  ): WorkflowNodeTypeRegistration | undefined;
  hasType(type: string): boolean;
  list(): readonly WorkflowNodeTypeRegistration[];
}

/** Content-addressed artifact reference embedded in large node outputs. */
export interface WorkflowArtifactReference {
  readonly $artifact: true;
  readonly sha256: string;
  readonly ref: string;
  readonly byteLength: number;
  readonly mimeType: string;
  readonly preview?: string;
}

/** Metadata returned after storing a content-addressed workflow artifact. */
export interface WorkflowArtifactRecord {
  readonly sha256: string;
  readonly ref: string;
  readonly byteLength: number;
  readonly mimeType: string;
  readonly deduplicated: boolean;
}

/** Metadata for a stored workflow artifact discovered on disk. */
export interface WorkflowArtifactEntry {
  readonly sha256: string;
  readonly ref: string;
  readonly byteLength: number;
  readonly mimeType: string;
  readonly path: string;
  readonly mtimeMs: number;
}

/** Options accepted when storing a workflow artifact. */
export interface WorkflowArtifactPutOptions {
  readonly mimeType?: string;
}

/** Options accepted when reading a workflow artifact. */
export interface WorkflowArtifactReadOptions {
  readonly maxBytes?: number;
  readonly verifyHash?: boolean;
}

/** Minimal artifact storage adapter accepted by the browser-safe engine. */
export interface WorkflowArtifactStoreLike {
  put(
    data: Uint8Array | string,
    options?: WorkflowArtifactPutOptions,
  ): Promise<WorkflowArtifactRecord>;
  stat?(sha256: string): Promise<WorkflowArtifactEntry | undefined>;
  get?(
    sha256: string,
    options?: WorkflowArtifactReadOptions,
  ): Promise<Uint8Array>;
  delete?(sha256: string): Promise<boolean>;
  resolveRef?(ref: string): string;
  list?(): Promise<readonly WorkflowArtifactEntry[]>;
}

/** Cached deterministic node output record returned by cache adapters. */
export interface WorkflowCacheRecord {
  readonly cacheKey: string;
  readonly outputs: Readonly<Record<string, WorkflowJsonValue>>;
  readonly artifacts?: readonly WorkflowArtifactReference[];
}

/** Cache entry metadata stored by persistent cache adapters. */
export interface WorkflowCacheEntryInput {
  readonly cacheKey: string;
  readonly nodeId: string;
  readonly nodeType: string;
  readonly nodeTypeVersion: number;
  readonly configHash: string;
  readonly inputHash: string;
  readonly outputs: Readonly<Record<string, WorkflowJsonValue>>;
  readonly artifacts?: readonly WorkflowArtifactReference[];
  readonly ttlMs?: number;
  readonly createdAtMs?: number;
}

/** Minimal cache adapter contract used by the browser-safe engine. */
export interface WorkflowCacheAdapter {
  get(
    cacheKey: string,
  ): Promise<WorkflowCacheRecord | null> | WorkflowCacheRecord | null;
  set(entry: WorkflowCacheEntryInput): Promise<void> | void;
}

/** Per-node successful/skipped checkpoint result persisted for pause/resume. */
export interface WorkflowNodeCheckpointEntry {
  readonly nodeId: string;
  readonly status: "succeeded" | "skipped";
  readonly outputs: Readonly<Record<string, WorkflowJsonValue>>;
  readonly usage: WorkflowUsage;
  readonly attempts: number;
  readonly cacheHit: boolean;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
  readonly artifacts: readonly WorkflowArtifactReference[];
}

/** Serializable execution checkpoint enabling pause and failed-node resume. */
export interface WorkflowExecutionCheckpoint {
  readonly checkpointVersion: 1;
  readonly runId: string;
  readonly workflowId: string;
  readonly documentSha256: string;
  readonly seed: number;
  readonly variables: Readonly<Record<string, WorkflowJsonValue>>;
  readonly completed: Readonly<Record<string, WorkflowNodeCheckpointEntry>>;
  readonly updatedAt: string;
}

/** Persisted node execution trace status. */
export type WorkflowNodeTraceStatus =
  "succeeded" | "failed" | "skipped" | "cancelled";

/** Durable node execution trace record with redacted preview and artifacts. */
export interface WorkflowNodeTrace {
  readonly runId: string;
  readonly nodeId: string;
  readonly nodeType: string;
  readonly nodeTypeVersion: number;
  readonly status: WorkflowNodeTraceStatus;
  readonly attempts: number;
  readonly cacheHit: boolean;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
  readonly usage: WorkflowUsage;
  readonly inputPreview?: string;
  readonly outputPreview: string;
  readonly artifacts: readonly WorkflowArtifactReference[];
  readonly error?: WorkflowStructuredError;
}

/** Durable node/run log entry with redacted message and bounded data payload. */
export interface WorkflowLogRecord {
  readonly runId: string;
  readonly nodeId?: string;
  readonly level: WorkflowLogLevel;
  readonly message: string;
  readonly data?: WorkflowJsonValue;
  readonly timestamp: string;
}

/** Event emitted when a run begins or resumes execution. */
export interface WorkflowRunStartedEvent {
  readonly type: "run_started" | "run_resumed";
  readonly runId: string;
  readonly workflowId: string;
  readonly seed: number;
  readonly timestamp: string;
}

/** Event emitted when a run pauses cleanly between nodes. */
export interface WorkflowRunPausedEvent {
  readonly type: "run_paused";
  readonly runId: string;
  readonly workflowId: string;
  readonly completedCount: number;
  readonly pendingCount: number;
  readonly timestamp: string;
}

/** Event emitted when a run completes successfully. */
export interface WorkflowRunCompletedEvent {
  readonly type: "run_completed";
  readonly runId: string;
  readonly workflowId: string;
  readonly durationMs: number;
  readonly usage: WorkflowUsage;
  readonly outputPreview: string;
  readonly timestamp: string;
}

/** Event emitted when a run fails with a structured error. */
export interface WorkflowRunFailedEvent {
  readonly type: "run_failed";
  readonly runId: string;
  readonly workflowId: string;
  readonly durationMs: number;
  readonly usage: WorkflowUsage;
  readonly error: WorkflowStructuredError;
  readonly timestamp: string;
}

/** Event emitted when a run is cancelled cooperatively. */
export interface WorkflowRunCancelledEvent {
  readonly type: "run_cancelled";
  readonly runId: string;
  readonly workflowId: string;
  readonly durationMs: number;
  readonly usage: WorkflowUsage;
  readonly error: WorkflowStructuredError;
  readonly timestamp: string;
}

/** Event emitted when a node starts awaiting cache or execution. */
export interface WorkflowNodeStartedEvent {
  readonly type: "node_started";
  readonly runId: string;
  readonly workflowId: string;
  readonly nodeId: string;
  readonly nodeType: string;
  readonly nodeTypeVersion: number;
  readonly attempt: number;
  readonly timestamp: string;
}

/** Event emitted before sleeping between retry attempts. */
export interface WorkflowNodeRetryingEvent {
  readonly type: "node_retrying";
  readonly runId: string;
  readonly workflowId: string;
  readonly nodeId: string;
  readonly nodeType: string;
  readonly nodeTypeVersion: number;
  readonly nextAttempt: number;
  readonly delayMs: number;
  readonly error: WorkflowStructuredError;
  readonly timestamp: string;
}

/** Event emitted when a node completes (including a cache hit). */
export interface WorkflowNodeCompletedEvent {
  readonly type: "node_completed";
  readonly runId: string;
  readonly workflowId: string;
  readonly nodeId: string;
  readonly nodeType: string;
  readonly nodeTypeVersion: number;
  readonly attempts: number;
  readonly cacheHit: boolean;
  readonly durationMs: number;
  readonly usage: WorkflowUsage;
  readonly outputPreview: string;
  readonly artifacts: readonly WorkflowArtifactReference[];
  readonly timestamp: string;
}

/** Event emitted when a node exhausts retries or fails non-retryably. */
export interface WorkflowNodeFailedEvent {
  readonly type: "node_failed";
  readonly runId: string;
  readonly workflowId: string;
  readonly nodeId: string;
  readonly nodeType: string;
  readonly nodeTypeVersion: number;
  readonly attempts: number;
  readonly durationMs: number;
  readonly error: WorkflowStructuredError;
  readonly timestamp: string;
}

/** Event emitted when a node is skipped due to disabled state or inactive branch. */
export interface WorkflowNodeSkippedEvent {
  readonly type: "node_skipped";
  readonly runId: string;
  readonly workflowId: string;
  readonly nodeId: string;
  readonly nodeType: string;
  readonly nodeTypeVersion: number;
  readonly reason: string;
  readonly timestamp: string;
}

/** Event emitted for node logs. */
export interface WorkflowNodeLogEvent {
  readonly type: "node_log";
  readonly runId: string;
  readonly workflowId: string;
  readonly nodeId: string;
  readonly level: WorkflowLogLevel;
  readonly message: string;
  readonly data?: WorkflowJsonValue;
  readonly timestamp: string;
}

/** Union of all validated runtime events streamed over IPC or local subscriptions. */
export type WorkflowRuntimeEvent =
  | WorkflowRunStartedEvent
  | WorkflowRunPausedEvent
  | WorkflowRunCompletedEvent
  | WorkflowRunFailedEvent
  | WorkflowRunCancelledEvent
  | WorkflowNodeStartedEvent
  | WorkflowNodeRetryingEvent
  | WorkflowNodeCompletedEvent
  | WorkflowNodeFailedEvent
  | WorkflowNodeSkippedEvent
  | WorkflowNodeLogEvent;

/** Options accepted by the browser-safe headless workflow engine. */
export interface WorkflowExecutionOptions {
  readonly document: WorkflowDocument;
  readonly runId: string;
  readonly inputs?: Readonly<Record<string, WorkflowJsonValue>>;
  readonly seed?: number;
  readonly registry?: WorkflowNodeTypeRegistry;
  readonly signal?: AbortSignal;
  readonly pauseRequested?: () => boolean;
  readonly nowIso?: () => string;
  readonly nowMs?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly emit?: (event: WorkflowRuntimeEvent) => void;
  readonly onNodeTrace?: (trace: WorkflowNodeTrace) => void;
  readonly onCheckpoint?: (checkpoint: WorkflowExecutionCheckpoint) => void;
  readonly cache?: WorkflowCacheAdapter | null;
  readonly artifacts?: WorkflowArtifactStoreLike | null;
  readonly initialCheckpoint?: WorkflowExecutionCheckpoint;
  readonly bypassCacheNodeIds?: ReadonlySet<string>;
  readonly useCache?: boolean;
  readonly capabilities?: ReadonlySet<string>;
  readonly host?: WorkflowNodeExecutionHost;
  readonly redactText?: (text: string) => string;
  readonly sanitizeArtifactValue?: (
    value: WorkflowJsonValue,
  ) => WorkflowJsonValue;
  readonly maxArtifactBytes?: number;
  readonly maxInlineBytes?: number;
  readonly documentSha256?: string;
}

/** Result returned by the headless workflow engine after completion/pause/cancel. */
export interface WorkflowExecutionResult {
  readonly runId: string;
  readonly workflowId: string;
  readonly status: "completed" | "failed" | "paused" | "cancelled";
  readonly output: WorkflowJsonValue | null;
  readonly error: WorkflowStructuredError | null;
  readonly nodeTraces: readonly WorkflowNodeTrace[];
  readonly logs: readonly WorkflowLogRecord[];
  readonly checkpoint: WorkflowExecutionCheckpoint;
  readonly durationMs: number;
  readonly usage: WorkflowUsage;
}

/** Lifecycle status persisted for a workflow run. */
export type WorkflowRunStatus =
  "running" | "paused" | "completed" | "failed" | "cancelled";

/** Public durable run history record returned by runtime APIs and IPC. */
export interface WorkflowRunRecord {
  readonly runId: string;
  readonly workflowId: string;
  readonly workflowName: string;
  readonly documentSha256: string;
  readonly engineVersion: number;
  readonly status: WorkflowRunStatus;
  readonly seed: number;
  readonly inputs: Readonly<Record<string, WorkflowJsonValue>>;
  readonly variables: Readonly<Record<string, WorkflowJsonValue>>;
  readonly policy: ResolvedWorkflowRunPolicy;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly finishedAt: string | null;
  readonly durationMs: number;
  readonly usage: WorkflowUsage;
  readonly error: WorkflowStructuredError | null;
  readonly output: WorkflowJsonValue | null;
  readonly nodeTraces: readonly WorkflowNodeTrace[];
  readonly logs: readonly WorkflowLogRecord[];
  readonly checkpoint: WorkflowExecutionCheckpoint | null;
}

/** Request accepted when validating a raw `.kvflow` payload. */
export interface WorkflowValidateRequest {
  readonly document: unknown;
  readonly requireRegisteredNodeTypes?: boolean;
}

/** Result returned when validating a raw `.kvflow` payload. */
export interface WorkflowValidateResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly issues: readonly WorkflowValidationIssue[];
  readonly warnings: readonly string[];
  readonly migrated: boolean;
  readonly document: WorkflowDocument | null;
}

/** Request payload accepted when starting a workflow run. */
export interface WorkflowRunRequest {
  readonly document: unknown;
  readonly inputs?: Readonly<Record<string, WorkflowJsonValue>>;
  readonly seed?: number;
  readonly invalidateNodeIds?: readonly string[];
  readonly useCache?: boolean;
  readonly documentSha256?: string;
}

/** Result returned immediately after scheduling a workflow run. */
export interface WorkflowStartRunResult {
  readonly runId: string;
  readonly workflowId: string;
  readonly status: "running";
  readonly startedAt: string;
  readonly seed: number;
}

/** Request payload accepted when cancelling a run. */
export interface WorkflowCancelRunRequest {
  readonly runId: string;
}

/** Result returned after cancelling or observing a missing/cancelled run. */
export interface WorkflowCancelRunResult {
  readonly runId: string;
  readonly cancelled: boolean;
  readonly status: WorkflowRunStatus | null;
}

/** Request payload accepted when pausing a run. */
export interface WorkflowPauseRunRequest {
  readonly runId: string;
}

/** Result returned after a pause request settles. */
export interface WorkflowPauseRunResult {
  readonly runId: string;
  readonly paused: boolean;
  readonly status: WorkflowRunStatus | null;
}

/** Request payload accepted when resuming a paused or failed run. */
export interface WorkflowResumeRunRequest {
  readonly runId: string;
  readonly fromFailedNode?: boolean;
  readonly invalidateNodeIds?: readonly string[];
  readonly document?: unknown;
}

/** Result returned after scheduling a resume. */
export interface WorkflowResumeRunResult {
  readonly runId: string;
  readonly workflowId: string;
  readonly status: "running";
  readonly resumedFromFailedNode: boolean;
  readonly startedAt: string;
}

/** Request payload accepted when listing workflow runs. */
export interface WorkflowListRunsRequest {
  readonly workflowId?: string;
  readonly limit?: number;
}

/** Result returned when listing workflow runs. */
export interface WorkflowListRunsResult {
  readonly runs: readonly WorkflowRunRecord[];
}

/** Request payload accepted when reading a run record. */
export interface WorkflowGetRunRequest {
  readonly runId: string;
  readonly logLimit?: number;
  readonly traceLimit?: number;
}

/** Result returned when reading a workflow run record. */
export interface WorkflowGetRunResult {
  readonly run: WorkflowRunRecord | null;
}

/** Filter options accepted by runtime event subscriptions. */
export interface WorkflowSubscribeOptions {
  readonly runId?: string;
}

/** Runtime event listener signature. */
export type WorkflowRuntimeEventListener = (
  event: WorkflowRuntimeEvent,
) => void;
