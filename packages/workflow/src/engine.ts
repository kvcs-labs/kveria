import {
  WorkflowError,
  type WorkflowErrorCode,
  type WorkflowStructuredError,
} from "./errors.ts";
import {
  canonicalWorkflowJson,
  deriveWorkflowSeed,
  isPlainWorkflowRecord,
  normalizeWorkflowSeed,
  sha256HexText,
  truncateWorkflowPreview,
  workflowUtf8ByteLength,
} from "./json.ts";
import { DEFAULT_WORKFLOW_REGISTRY } from "./default-registry.ts";
import { WORKFLOW_LIMITS } from "./limits.ts";
import { resolveWorkflowRunPolicy } from "./policy.ts";
import { findWorkflowPort } from "./registry.ts";
import { computeWorkflowDocumentSha256 } from "./migrations.ts";
import type {
  ResolvedWorkflowRunPolicy,
  WorkflowArtifactReference,
  WorkflowArtifactStoreLike,
  WorkflowCacheAdapter,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowExecutionCheckpoint,
  WorkflowExecutionOptions,
  WorkflowExecutionResult,
  WorkflowGraph,
  WorkflowJsonObject,
  WorkflowJsonValue,
  WorkflowLogLevel,
  WorkflowLogRecord,
  WorkflowNode,
  WorkflowNodeCheckpointEntry,
  WorkflowNodeExecutorContext,
  WorkflowNodeExecutorOutput,
  WorkflowNodeTrace,
  WorkflowNodeTypeRegistry,
  WorkflowRuntimeEvent,
  WorkflowUsage,
} from "./types.ts";
import {
  assertValidWorkflowDocument,
  isValidWorkflowId,
} from "./validation.ts";
import {
  assertSafeWorkflowJsonValue,
  resolveWorkflowVariables,
} from "./variables.ts";

const zeroUsage = (): WorkflowUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  costUsd: 0,
});

function addUsage(left: WorkflowUsage, right: WorkflowUsage): WorkflowUsage {
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    totalTokens: left.totalTokens + right.totalTokens,
    costUsd: left.costUsd + right.costUsd,
  };
}

function normalizeUsage(
  raw: Partial<WorkflowUsage> | undefined,
  nodeId: string,
): WorkflowUsage {
  if (raw === undefined) {
    return zeroUsage();
  }
  if (!isPlainWorkflowRecord(raw)) {
    throw new WorkflowError(
      "INVALID_OUTPUT",
      `Node "${nodeId}" returned malformed usage metadata.`,
      [],
      { nodeId, retryable: false },
    );
  }
  const readTokenField = (
    field: "inputTokens" | "outputTokens" | "totalTokens",
  ): number => {
    const value = raw[field];
    if (value === undefined) {
      return 0;
    }
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new WorkflowError(
        "INVALID_OUTPUT",
        `Node "${nodeId}" usage.${field} must be a non-negative integer.`,
        [],
        { nodeId, retryable: false },
      );
    }
    return value;
  };
  const inputTokens = readTokenField("inputTokens");
  const outputTokens = readTokenField("outputTokens");
  const explicitTotal = raw.totalTokens;
  let totalTokens: number;
  if (explicitTotal === undefined) {
    totalTokens = inputTokens + outputTokens;
  } else {
    totalTokens = readTokenField("totalTokens");
  }
  const rawCost = raw.costUsd;
  let costUsd = 0;
  if (rawCost !== undefined) {
    if (
      typeof rawCost !== "number" ||
      !Number.isFinite(rawCost) ||
      rawCost < 0
    ) {
      throw new WorkflowError(
        "INVALID_OUTPUT",
        `Node "${nodeId}" usage.costUsd must be a finite non-negative number.`,
        [],
        { nodeId, retryable: false },
      );
    }
    costUsd = rawCost;
  }
  return { inputTokens, outputTokens, totalTokens, costUsd };
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted === true) {
    return Promise.reject(
      new WorkflowError("CANCELLED", "Workflow sleep was cancelled.", [], {
        retryable: false,
      }),
    );
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      },
      Math.min(ms, 2_147_483_647),
    );
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(
        new WorkflowError("CANCELLED", "Workflow sleep was cancelled.", [], {
          retryable: false,
        }),
      );
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

interface LinkedSignals {
  readonly signal: AbortSignal;
  readonly dispose: () => void;
}

function linkAbortSignals(signals: readonly AbortSignal[]): LinkedSignals {
  const controller = new AbortController();
  const unique = [...new Set(signals)];
  const listeners: Array<{
    readonly signal: AbortSignal;
    readonly fn: () => void;
  }> = [];
  let disposed = false;
  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const entry of listeners) {
      entry.signal.removeEventListener("abort", entry.fn);
    }
  };
  for (const signal of unique) {
    if (signal.aborted) {
      controller.abort();
      dispose();
      return { signal: controller.signal, dispose };
    }
    const fn = (): void => controller.abort();
    listeners.push({ signal, fn });
    signal.addEventListener("abort", fn, { once: true });
  }
  return { signal: controller.signal, dispose };
}

function isWorkflowArtifactReferenceValue(value: WorkflowJsonValue): boolean {
  if (!isPlainWorkflowRecord(value)) {
    return false;
  }
  return (
    value.$artifact === true &&
    typeof value.sha256 === "string" &&
    typeof value.ref === "string" &&
    typeof value.byteLength === "number" &&
    typeof value.mimeType === "string"
  );
}

function supportsPortValue(
  dataType: string,
  value: WorkflowJsonValue,
): boolean {
  switch (dataType) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    case "array":
      return Array.isArray(value);
    case "object":
    case "approval":
      return isPlainWorkflowRecord(value);
    case "any":
    case "json":
    case "control":
      return true;
    default:
      return true;
  }
}

interface NodeExecutionOutcome {
  readonly status: "succeeded" | "failed" | "cancelled" | "skipped";
  readonly outputs: Readonly<Record<string, WorkflowJsonValue>>;
  readonly usage: WorkflowUsage;
  readonly attempts: number;
  readonly cacheHit: boolean;
  readonly artifacts: readonly WorkflowArtifactReference[];
  readonly durationMs: number;
  readonly error?: WorkflowError;
  readonly trace: WorkflowNodeTrace;
}

interface GraphRequest {
  readonly graph: WorkflowGraph;
  readonly scopePath: readonly string[];
  readonly topLevel: boolean;
  readonly signal: AbortSignal;
  readonly subgraphInput: WorkflowJsonValue;
  readonly subgraphItem?: WorkflowJsonValue;
  readonly subgraphIndex?: number;
  readonly subgraphIteration?: number;
  readonly subgraphAccumulator?: WorkflowJsonValue;
}

interface GraphResult {
  readonly status: "completed" | "failed" | "paused" | "cancelled";
  readonly output: WorkflowJsonValue | null;
  readonly error: WorkflowError | null;
}

interface NodeState {
  status:
    "pending" | "running" | "succeeded" | "failed" | "skipped" | "cancelled";
  outputs: Readonly<Record<string, WorkflowJsonValue>>;
}

class WorkflowEngineRun {
  private readonly document: WorkflowDocument;
  private readonly options: WorkflowExecutionOptions;
  private readonly registry: WorkflowNodeTypeRegistry;
  private readonly policy: ResolvedWorkflowRunPolicy;
  private readonly variables: Readonly<Record<string, WorkflowJsonValue>>;
  private readonly seed: number;
  private readonly documentSha256: string;
  private readonly nowIso: () => string;
  private readonly nowMs: () => number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly redactText: (text: string) => string;
  private readonly sanitizeArtifactValue: (
    value: WorkflowJsonValue,
  ) => WorkflowJsonValue;
  private readonly maxInlineBytes: number;
  private readonly maxArtifactBytes: number;
  private readonly useCache: boolean;
  private readonly bypassCacheNodeIds: ReadonlySet<string>;
  private readonly allowedCapabilities: ReadonlySet<string>;
  private readonly cache: WorkflowCacheAdapter | null;
  private readonly artifacts: WorkflowArtifactStoreLike | null;

  private readonly runController = new AbortController();
  private abortReason: "cancelled" | "timeout" | "budget" | "fail-fast" | null =
    null;
  private budgetError: WorkflowError | null = null;
  private failureError: WorkflowError | null = null;
  private graphError: WorkflowError | null = null;
  private usage: WorkflowUsage = zeroUsage();
  private readonly traces: WorkflowNodeTrace[] = [];
  private readonly logs: WorkflowLogRecord[] = [];
  private readonly completedEntries: Record<
    string,
    WorkflowNodeCheckpointEntry
  > = {};
  private latestCheckpoint: WorkflowExecutionCheckpoint;
  private runTimeoutTimer: ReturnType<typeof setTimeout> | undefined;
  private externalSignalCleanup: (() => void) | undefined;
  private runStartMs: number;

  constructor(
    document: WorkflowDocument,
    options: WorkflowExecutionOptions,
    registry: WorkflowNodeTypeRegistry,
  ) {
    this.document = document;
    this.options = options;
    this.registry = registry;
    this.policy = resolveWorkflowRunPolicy(document.runPolicy);
    this.variables = resolveWorkflowVariables(
      document.variables,
      options.inputs ?? {},
    );
    this.seed = normalizeWorkflowSeed(options.seed ?? 0);
    this.documentSha256 = options.documentSha256 ?? "";
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
    this.redactText = options.redactText ?? ((text) => text);
    this.sanitizeArtifactValue =
      options.sanitizeArtifactValue ?? ((value) => value);
    this.maxInlineBytes =
      options.maxInlineBytes ?? WORKFLOW_LIMITS.maxInlineOutputBytes;
    this.maxArtifactBytes =
      options.maxArtifactBytes ?? WORKFLOW_LIMITS.maxArtifactBytes;
    this.useCache = options.useCache !== false;
    this.bypassCacheNodeIds = options.bypassCacheNodeIds ?? new Set<string>();
    this.allowedCapabilities = options.capabilities ?? new Set<string>();
    this.cache = options.cache ?? null;
    this.artifacts = options.artifacts ?? null;
    this.runStartMs = this.nowMs();
    this.latestCheckpoint = this.buildCheckpoint();
  }

  private buildCheckpoint(): WorkflowExecutionCheckpoint {
    return {
      checkpointVersion: 1,
      runId: this.options.runId,
      workflowId: this.document.id,
      documentSha256: this.documentSha256,
      seed: this.seed,
      variables: { ...this.variables },
      completed: { ...this.completedEntries },
      updatedAt: this.nowIso(),
    };
  }

  private publishCheckpoint(): void {
    this.latestCheckpoint = this.buildCheckpoint();
    this.options.onCheckpoint?.(this.latestCheckpoint);
  }

  private emit(event: WorkflowRuntimeEvent): void {
    this.options.emit?.(event);
  }

  private recordTrace(trace: WorkflowNodeTrace): void {
    if (this.traces.length >= WORKFLOW_LIMITS.maxStoredTracesPerRun) {
      throw new WorkflowError(
        "LIMIT_EXCEEDED",
        `Run trace count exceeds ${WORKFLOW_LIMITS.maxStoredTracesPerRun}.`,
        [],
        { retryable: false },
      );
    }
    this.traces.push(trace);
    this.options.onNodeTrace?.(trace);
  }

  private structuredError(error: WorkflowError): WorkflowStructuredError {
    const structured = error.toStructured();
    return {
      ...structured,
      message: this.redactText(structured.message),
    };
  }

  private previewOutput(
    outputs: Readonly<Record<string, WorkflowJsonValue>>,
  ): string {
    let serialized: string;
    try {
      serialized = JSON.stringify(outputs);
    } catch {
      serialized = "{}";
    }
    return truncateWorkflowPreview(
      this.redactText(serialized),
      WORKFLOW_LIMITS.maxEventPreviewChars,
    );
  }

  private traceInputPreview(
    inputs: Readonly<Record<string, WorkflowJsonValue>>,
  ): string {
    return this.traceOutputPreview(inputs);
  }

  private traceOutputPreview(
    outputs: Readonly<Record<string, WorkflowJsonValue>>,
  ): string {
    let serialized: string;
    try {
      serialized = JSON.stringify(outputs);
    } catch {
      serialized = "{}";
    }
    return truncateWorkflowPreview(
      this.redactText(serialized),
      WORKFLOW_LIMITS.maxTraceOutputBytes,
    );
  }

  private applyUsageAndBudget(usage: WorkflowUsage, nodeId: string): void {
    this.usage = addUsage(this.usage, usage);
    if (this.abortReason !== null) {
      return;
    }
    if (this.usage.costUsd > this.policy.maxCostUsd) {
      this.budgetError = new WorkflowError(
        "BUDGET_EXCEEDED",
        `Run exceeded cost budget of $${this.policy.maxCostUsd}.`,
        [],
        { nodeId, retryable: false },
      );
      this.abortReason = "budget";
      this.runController.abort();
      return;
    }
    if (this.usage.totalTokens > this.policy.maxTokens) {
      this.budgetError = new WorkflowError(
        "BUDGET_EXCEEDED",
        `Run exceeded token budget of ${this.policy.maxTokens} tokens.`,
        [],
        { nodeId, retryable: false },
      );
      this.abortReason = "budget";
      this.runController.abort();
    }
  }

  private validateInitialCheckpoint(
    checkpoint: WorkflowExecutionCheckpoint,
  ): void {
    if (
      checkpoint.checkpointVersion !== 1 ||
      checkpoint.runId !== this.options.runId ||
      checkpoint.workflowId !== this.document.id ||
      checkpoint.documentSha256 !== this.documentSha256 ||
      checkpoint.seed !== this.seed
    ) {
      throw new WorkflowError(
        "INVALID_CHECKPOINT",
        "Checkpoint does not match the target workflow run, document, or seed.",
      );
    }
    if (
      canonicalWorkflowJson(checkpoint.variables as WorkflowJsonValue) !==
      canonicalWorkflowJson(this.variables as WorkflowJsonValue)
    ) {
      throw new WorkflowError(
        "INVALID_CHECKPOINT",
        "Checkpoint variables do not match the resolved run inputs.",
      );
    }
    const nodeIds = new Set(this.document.nodes.map((node) => node.id));
    for (const [nodeId, entry] of Object.entries(checkpoint.completed)) {
      if (!nodeIds.has(nodeId)) {
        throw new WorkflowError(
          "INVALID_CHECKPOINT",
          `Checkpoint references unknown node "${nodeId}".`,
        );
      }
      if (entry.status !== "succeeded" && entry.status !== "skipped") {
        throw new WorkflowError(
          "INVALID_CHECKPOINT",
          `Checkpoint entry for node "${nodeId}" has invalid status.`,
        );
      }
      try {
        assertSafeWorkflowJsonValue(entry.outputs, {
          path: `checkpoint.completed.${nodeId}.outputs`,
          maxBytes: WORKFLOW_LIMITS.maxCheckpointBytes,
        });
      } catch (error: unknown) {
        throw new WorkflowError(
          "INVALID_CHECKPOINT",
          error instanceof Error
            ? error.message
            : `Checkpoint outputs for "${nodeId}" are malformed.`,
          [],
          { cause: error },
        );
      }
      const usage = normalizeUsage(entry.usage, nodeId);
      this.completedEntries[nodeId] = {
        ...entry,
        usage,
        artifacts: [...(entry.artifacts ?? [])],
      };
      this.usage = addUsage(this.usage, usage);
    }
  }

  private createStructuredError(
    error: unknown,
    code: WorkflowErrorCode = "NODE_FAILED",
    nodeId?: string,
  ): WorkflowError {
    if (error instanceof WorkflowError) {
      const message = this.redactText(error.message);
      return new WorkflowError(error.code, message, error.errors, {
        ...(error.nodeId !== undefined
          ? { nodeId: error.nodeId }
          : nodeId !== undefined
            ? { nodeId }
            : {}),
        ...(error.retryable !== undefined
          ? { retryable: error.retryable }
          : {}),
        ...(error.details !== undefined ? { details: error.details } : {}),
      });
    }
    const message =
      error instanceof Error
        ? error.message
        : typeof error === "string"
          ? error
          : "Unknown workflow error.";
    return new WorkflowError(code, this.redactText(message), [], {
      ...(nodeId !== undefined ? { nodeId } : {}),
    });
  }

  private isDefaultRetryable(code: string): boolean {
    return ![
      "CAPABILITY_DENIED",
      "VALIDATION_ERROR",
      "INVALID_INPUT",
      "INVALID_OUTPUT",
      "CANCELLED",
      "UNSUPPORTED_NODE",
      "UNSUPPORTED_NODE_VERSION",
      "UNSUPPORTED_OPERATION",
      "INVALID_CHECKPOINT",
      "CHECKPOINT_NOT_FOUND",
      "RUN_NOT_FOUND",
      "INVALID_STATE",
      "LIMIT_EXCEEDED",
    ].includes(code);
  }

  private isAborted(signal?: AbortSignal): boolean {
    return this.runController.signal.aborted || signal?.aborted === true;
  }

  private createSkippedOutcome(
    node: WorkflowNode,
    scopedNodeId: string,
    reason: string,
  ): NodeExecutionOutcome {
    const timestamp = this.nowIso();
    const trace: WorkflowNodeTrace = {
      runId: this.options.runId,
      nodeId: scopedNodeId,
      nodeType: node.type,
      nodeTypeVersion: node.typeVersion,
      status: "skipped",
      attempts: 0,
      cacheHit: false,
      startedAt: timestamp,
      finishedAt: timestamp,
      durationMs: 0,
      usage: zeroUsage(),
      outputPreview: "",
      artifacts: [],
    };
    this.recordTrace(trace);
    this.emit({
      type: "node_skipped",
      runId: this.options.runId,
      workflowId: this.document.id,
      nodeId: scopedNodeId,
      nodeType: node.type,
      nodeTypeVersion: node.typeVersion,
      reason,
      timestamp,
    });
    return {
      status: "skipped",
      outputs: {},
      usage: zeroUsage(),
      attempts: 0,
      cacheHit: false,
      artifacts: [],
      durationMs: 0,
      trace,
    };
  }

  private async executeNode(
    request: GraphRequest,
    node: WorkflowNode,
    inputs: Readonly<Record<string, WorkflowJsonValue>>,
  ): Promise<NodeExecutionOutcome> {
    const scopedNodeId =
      request.scopePath.length > 0
        ? `${request.scopePath.join("/")}/${node.id}`
        : node.id;
    const registration = this.registry.get(node.type, node.typeVersion);
    const startedAt = this.nowIso();
    const startMs = this.nowMs();
    const seedKey = `${scopedNodeId}#${request.subgraphIteration ?? ""}#${request.subgraphIndex ?? ""}`;
    const nodeSeed = deriveWorkflowSeed(this.seed, seedKey);

    if (registration === undefined) {
      const error = new WorkflowError(
        "UNSUPPORTED_NODE",
        `Node "${scopedNodeId}" uses unsupported type "${node.type}@${node.typeVersion}".`,
        [],
        { nodeId: scopedNodeId, retryable: false },
      );
      return this.buildFailedOutcome(
        node,
        scopedNodeId,
        error,
        0,
        startedAt,
        startMs,
      );
    }

    const missingCapabilities = (
      registration.requiredCapabilities ?? []
    ).filter((capability) => !this.allowedCapabilities.has(capability));
    if (missingCapabilities.length > 0) {
      this.emit({
        type: "node_started",
        runId: this.options.runId,
        workflowId: this.document.id,
        nodeId: scopedNodeId,
        nodeType: node.type,
        nodeTypeVersion: node.typeVersion,
        attempt: 1,
        timestamp: this.nowIso(),
      });
      const error = new WorkflowError(
        "CAPABILITY_DENIED",
        `Node "${scopedNodeId}" requires denied capability "${missingCapabilities[0] ?? ""}".`,
        [],
        { nodeId: scopedNodeId, retryable: false },
      );
      return this.buildFailedOutcome(
        node,
        scopedNodeId,
        error,
        1,
        startedAt,
        startMs,
      );
    }

    if (this.isAborted(request.signal)) {
      return this.buildCancelledOutcome(
        node,
        scopedNodeId,
        0,
        startedAt,
        startMs,
      );
    }

    const cachePolicy =
      typeof node.cache === "object" && node.cache !== null
        ? node.cache
        : { enabled: node.cache !== false };
    const cacheEligible =
      this.useCache &&
      this.policy.cacheEnabled &&
      this.cache !== null &&
      registration.cacheable === true &&
      registration.sideEffectful !== true &&
      node.sideEffectful !== true &&
      cachePolicy.enabled !== false;
    const bypassForNode =
      this.bypassCacheNodeIds.has(node.id) ||
      this.bypassCacheNodeIds.has(scopedNodeId) ||
      request.scopePath.some((ancestor) =>
        this.bypassCacheNodeIds.has(ancestor),
      );
    const cacheReadAllowed = cacheEligible && !bypassForNode;
    const cacheWriteAllowed = cacheEligible;

    const subgraphContext: WorkflowJsonValue = {
      input: request.subgraphInput ?? null,
      item: request.subgraphItem ?? null,
      index: request.subgraphIndex ?? null,
      iteration: request.subgraphIteration ?? null,
      accumulator: request.subgraphAccumulator ?? null,
    };
    const configHash = await sha256HexText(canonicalWorkflowJson(node.config));
    const inputHash = await sha256HexText(
      canonicalWorkflowJson({
        inputs: inputs as WorkflowJsonValue,
        subgraph: subgraphContext,
      }),
    );
    const cacheKey = await sha256HexText(
      canonicalWorkflowJson({
        nodeType: node.type,
        nodeTypeVersion: node.typeVersion,
        config: node.config,
        inputs: inputs as WorkflowJsonValue,
        subgraph: subgraphContext,
        seed: this.seed,
      }),
    );

    this.emit({
      type: "node_started",
      runId: this.options.runId,
      workflowId: this.document.id,
      nodeId: scopedNodeId,
      nodeType: node.type,
      nodeTypeVersion: node.typeVersion,
      attempt: 1,
      timestamp: this.nowIso(),
    });

    if (cacheReadAllowed && this.cache !== null) {
      let cached: Awaited<ReturnType<WorkflowCacheAdapter["get"]>>;
      try {
        cached = await this.cache.get(cacheKey);
      } catch {
        cached = null;
      }
      if (cached !== null && isPlainWorkflowRecord(cached.outputs)) {
        const cachedOutputs = cached.outputs as Readonly<
          Record<string, WorkflowJsonValue>
        >;
        const artifacts = [...(cached.artifacts ?? [])];
        const finishedAt = this.nowIso();
        const durationMs = Math.max(0, this.nowMs() - startMs);
        const trace: WorkflowNodeTrace = {
          runId: this.options.runId,
          nodeId: scopedNodeId,
          nodeType: node.type,
          nodeTypeVersion: node.typeVersion,
          status: "succeeded",
          attempts: 0,
          cacheHit: true,
          startedAt,
          finishedAt,
          durationMs,
          usage: zeroUsage(),
          inputPreview: this.traceInputPreview(inputs),
          outputPreview: this.traceOutputPreview(cachedOutputs),
          artifacts,
        };
        this.recordTrace(trace);
        this.emit({
          type: "node_completed",
          runId: this.options.runId,
          workflowId: this.document.id,
          nodeId: scopedNodeId,
          nodeType: node.type,
          nodeTypeVersion: node.typeVersion,
          attempts: 0,
          cacheHit: true,
          durationMs,
          usage: zeroUsage(),
          outputPreview: this.previewOutput(cachedOutputs),
          artifacts,
          timestamp: finishedAt,
        });
        return {
          status: "succeeded",
          outputs: { ...cachedOutputs },
          usage: zeroUsage(),
          attempts: 0,
          cacheHit: true,
          artifacts,
          durationMs,
          trace,
        };
      }
    }

    const maxAttempts = node.maxAttempts ?? this.policy.defaultMaxAttempts;
    const timeoutMs = node.timeoutMs ?? this.policy.defaultNodeTimeoutMs;
    let attempts = 0;
    let finalError: WorkflowError | null = null;
    let resultValue: WorkflowNodeExecutorOutput | void = undefined;

    while (attempts < maxAttempts) {
      if (this.isAborted(request.signal)) {
        return this.buildCancelledOutcome(
          node,
          scopedNodeId,
          attempts,
          startedAt,
          startMs,
          inputs,
        );
      }
      attempts += 1;
      if (attempts > 1) {
        this.emit({
          type: "node_started",
          runId: this.options.runId,
          workflowId: this.document.id,
          nodeId: scopedNodeId,
          nodeType: node.type,
          nodeTypeVersion: node.typeVersion,
          attempt: attempts,
          timestamp: this.nowIso(),
        });
      }
      const signalLink = linkAbortSignals([
        this.runController.signal,
        request.signal,
      ]);
      const attemptController = new AbortController();
      const onLinkedAbort = (): void => attemptController.abort();
      if (signalLink.signal.aborted) {
        attemptController.abort();
      } else {
        signalLink.signal.addEventListener("abort", onLinkedAbort, {
          once: true,
        });
      }
      let timedOut = false;
      const timeoutTimer = setTimeout(() => {
        timedOut = true;
        attemptController.abort();
      }, timeoutMs);
      const context: WorkflowNodeExecutorContext = {
        runId: this.options.runId,
        workflowId: this.document.id,
        nodeId: scopedNodeId,
        scopePath: request.scopePath,
        node,
        config: node.config,
        inputs,
        variables: this.variables,
        policy: this.policy,
        seed: nodeSeed,
        attempt: attempts,
        signal: attemptController.signal,
        ...(request.subgraphInput !== undefined
          ? { subgraphInput: request.subgraphInput }
          : {}),
        ...(request.subgraphItem !== undefined
          ? { subgraphItem: request.subgraphItem }
          : {}),
        ...(request.subgraphIndex !== undefined
          ? { subgraphIndex: request.subgraphIndex }
          : {}),
        ...(request.subgraphIteration !== undefined
          ? { subgraphIteration: request.subgraphIteration }
          : {}),
        ...(request.subgraphAccumulator !== undefined
          ? { subgraphAccumulator: request.subgraphAccumulator }
          : {}),
        runSubgraph: (body, input, subOptions) =>
          this.runSubgraph(
            request,
            node,
            attemptController.signal,
            body,
            input,
            subOptions,
          ),
        ...(this.options.host !== undefined ? { host: this.options.host } : {}),
        log: (level, message, data) => {
          this.appendNodeLog(scopedNodeId, level, message, data);
        },
      };

      let executorPromise: Promise<WorkflowNodeExecutorOutput | void>;
      try {
        executorPromise = Promise.resolve().then(() =>
          registration.execute(context),
        );
      } catch (error: unknown) {
        clearTimeout(timeoutTimer);
        signalLink.signal.removeEventListener("abort", onLinkedAbort);
        signalLink.dispose();
        executorPromise = Promise.reject(
          error instanceof Error
            ? error
            : new WorkflowError(
                "NODE_FAILED",
                typeof error === "string"
                  ? error
                  : "Node execution threw a non-Error value.",
              ),
        );
      }
      try {
        const raced = await new Promise<WorkflowNodeExecutorOutput | void>(
          (resolve, reject) => {
            let settled = false;
            const cleanup = (): void => {
              clearTimeout(timeoutTimer);
              attemptController.signal.removeEventListener(
                "abort",
                onAttemptAbort,
              );
              signalLink.signal.removeEventListener("abort", onLinkedAbort);
              signalLink.dispose();
            };
            const onAttemptAbort = (): void => {
              if (settled) {
                return;
              }
              settled = true;
              cleanup();
              reject(
                timedOut
                  ? new WorkflowError(
                      "TIMEOUT",
                      `Node "${scopedNodeId}" timed out after ${timeoutMs}ms.`,
                      [],
                      { nodeId: scopedNodeId, retryable: true },
                    )
                  : new WorkflowError(
                      "CANCELLED",
                      `Node "${scopedNodeId}" was cancelled.`,
                      [],
                      { nodeId: scopedNodeId, retryable: false },
                    ),
              );
            };
            if (attemptController.signal.aborted) {
              onAttemptAbort();
            } else {
              attemptController.signal.addEventListener(
                "abort",
                onAttemptAbort,
                {
                  once: true,
                },
              );
            }
            executorPromise.then(
              (value) => {
                if (settled) {
                  return;
                }
                settled = true;
                cleanup();
                resolve(value);
              },
              (error: unknown) => {
                if (settled) {
                  return;
                }
                settled = true;
                cleanup();
                reject(
                  error instanceof Error
                    ? error
                    : new WorkflowError(
                        "NODE_FAILED",
                        typeof error === "string"
                          ? error
                          : "Node execution rejected with a non-Error value.",
                      ),
                );
              },
            );
          },
        );
        resultValue = raced;
        finalError = null;
        break;
      } catch (error: unknown) {
        if (
          this.isAborted(request.signal) ||
          this.runController.signal.aborted
        ) {
          const reason = this.abortReason;
          if (
            reason === null ||
            reason === "fail-fast" ||
            reason === "budget" ||
            reason === "timeout"
          ) {
            // Node timeouts do not abort the run controller; reaching here means
            // the run or parent scope was aborted.
          }
          return this.buildCancelledOutcome(
            node,
            scopedNodeId,
            attempts,
            startedAt,
            startMs,
            inputs,
          );
        }
        const normalized = this.createStructuredError(
          error,
          "NODE_FAILED",
          scopedNodeId,
        );
        const retryable =
          normalized.retryable ?? this.isDefaultRetryable(normalized.code);
        if (!retryable || attempts >= maxAttempts) {
          finalError = normalized;
          break;
        }
        const baseDelay =
          node.retryBackoffMs ?? this.policy.defaultRetryBackoffMs;
        const multiplier = this.policy.defaultRetryBackoffMultiplier;
        const computedDelay = Math.round(
          baseDelay * Math.pow(multiplier, attempts - 1),
        );
        const delayMs = Math.max(
          0,
          Math.min(computedDelay, WORKFLOW_LIMITS.maxRetryBackoffMs),
        );
        this.emit({
          type: "node_retrying",
          runId: this.options.runId,
          workflowId: this.document.id,
          nodeId: scopedNodeId,
          nodeType: node.type,
          nodeTypeVersion: node.typeVersion,
          nextAttempt: attempts + 1,
          delayMs,
          error: this.structuredError(normalized),
          timestamp: this.nowIso(),
        });
        const sleepLink = linkAbortSignals([
          this.runController.signal,
          request.signal,
        ]);
        try {
          await this.sleep(delayMs, sleepLink.signal);
        } catch {
          sleepLink.dispose();
          return this.buildCancelledOutcome(
            node,
            scopedNodeId,
            attempts,
            startedAt,
            startMs,
            inputs,
          );
        } finally {
          sleepLink.dispose();
        }
      }
    }

    if (finalError !== null) {
      return this.buildFailedOutcome(
        node,
        scopedNodeId,
        finalError,
        attempts,
        startedAt,
        startMs,
        inputs,
      );
    }
    if (this.isAborted(request.signal)) {
      return this.buildCancelledOutcome(
        node,
        scopedNodeId,
        attempts,
        startedAt,
        startMs,
        inputs,
      );
    }

    try {
      const resultObject =
        resultValue !== undefined && resultValue !== null ? resultValue : {};
      const rawOutputs = resultObject.outputs;
      const outputRecord: Record<string, WorkflowJsonValue> = {};
      if (rawOutputs !== undefined) {
        if (!isPlainWorkflowRecord(rawOutputs)) {
          throw new WorkflowError(
            "INVALID_OUTPUT",
            `Node "${scopedNodeId}" outputs must be a plain object.`,
            [],
            { nodeId: scopedNodeId, retryable: false },
          );
        }
        for (const [portName, value] of Object.entries(rawOutputs)) {
          const port = findWorkflowPort(registration, portName, "output");
          if (port === undefined) {
            throw new WorkflowError(
              "INVALID_OUTPUT",
              `Node "${scopedNodeId}" produced undeclared output port "${portName}".`,
              [],
              { nodeId: scopedNodeId, retryable: false },
            );
          }
          assertSafeWorkflowJsonValue(value, {
            path: `output.${portName}`,
            maxDepth: WORKFLOW_LIMITS.maxJsonDepth,
            maxBytes: WORKFLOW_LIMITS.maxArtifactBytes,
          });
          if (!supportsPortValue(port.dataType, value)) {
            throw new WorkflowError(
              "INVALID_OUTPUT",
              `Node "${scopedNodeId}" output port "${portName}" must match data type "${port.dataType}".`,
              [],
              { nodeId: scopedNodeId, retryable: false },
            );
          }
          outputRecord[portName] = value;
        }
      }
      if (
        resultObject.output !== undefined &&
        !Object.prototype.hasOwnProperty.call(outputRecord, "out")
      ) {
        const outPort = findWorkflowPort(registration, "out", "output");
        if (outPort === undefined) {
          throw new WorkflowError(
            "INVALID_OUTPUT",
            `Node "${scopedNodeId}" cannot use convenience output because no "out" port is declared.`,
            [],
            { nodeId: scopedNodeId, retryable: false },
          );
        }
        assertSafeWorkflowJsonValue(resultObject.output, {
          path: "output.out",
          maxDepth: WORKFLOW_LIMITS.maxJsonDepth,
          maxBytes: WORKFLOW_LIMITS.maxArtifactBytes,
        });
        if (!supportsPortValue(outPort.dataType, resultObject.output)) {
          throw new WorkflowError(
            "INVALID_OUTPUT",
            `Node "${scopedNodeId}" output port "out" must match data type "${outPort.dataType}".`,
            [],
            { nodeId: scopedNodeId, retryable: false },
          );
        }
        outputRecord.out = resultObject.output;
      }
      const usage = normalizeUsage(resultObject.usage, scopedNodeId);
      const artifacts: WorkflowArtifactReference[] = [];
      for (const [portName, value] of Object.entries(outputRecord)) {
        if (isWorkflowArtifactReferenceValue(value)) {
          continue;
        }
        const serialized = JSON.stringify(value);
        const byteLength = workflowUtf8ByteLength(serialized);
        if (byteLength <= this.maxInlineBytes) {
          continue;
        }
        if (byteLength > this.maxArtifactBytes || this.artifacts === null) {
          throw new WorkflowError(
            "LIMIT_EXCEEDED",
            byteLength > this.maxArtifactBytes
              ? `Node "${scopedNodeId}" output "${portName}" exceeds artifact size limit ${this.maxArtifactBytes} bytes.`
              : `Node "${scopedNodeId}" output "${portName}" exceeds inline limit and no artifact store is configured.`,
            [],
            { nodeId: scopedNodeId, retryable: false },
          );
        }
        const sanitized = this.sanitizeArtifactValue(value);
        const artifactText = JSON.stringify(sanitized);
        let stored;
        try {
          stored = await this.artifacts.put(artifactText, {
            mimeType: "application/json",
          });
        } catch (error: unknown) {
          throw this.createStructuredError(error, "NODE_FAILED", scopedNodeId);
        }
        const artifactRef: WorkflowArtifactReference = {
          $artifact: true,
          sha256: stored.sha256,
          ref: stored.ref,
          byteLength: stored.byteLength,
          mimeType: stored.mimeType,
          preview: truncateWorkflowPreview(
            this.redactText(artifactText),
            WORKFLOW_LIMITS.maxEventPreviewChars,
          ),
        };
        outputRecord[portName] = artifactRef as unknown as WorkflowJsonValue;
        artifacts.push(artifactRef);
      }

      const finishedAt = this.nowIso();
      const durationMs = Math.max(0, this.nowMs() - startMs);
      const trace: WorkflowNodeTrace = {
        runId: this.options.runId,
        nodeId: scopedNodeId,
        nodeType: node.type,
        nodeTypeVersion: node.typeVersion,
        status: "succeeded",
        attempts,
        cacheHit: false,
        startedAt,
        finishedAt,
        durationMs,
        usage,
        inputPreview: this.traceInputPreview(inputs),
        outputPreview: this.traceOutputPreview(outputRecord),
        artifacts,
      };
      this.recordTrace(trace);
      this.emit({
        type: "node_completed",
        runId: this.options.runId,
        workflowId: this.document.id,
        nodeId: scopedNodeId,
        nodeType: node.type,
        nodeTypeVersion: node.typeVersion,
        attempts,
        cacheHit: false,
        durationMs,
        usage,
        outputPreview: this.previewOutput(outputRecord),
        artifacts,
        timestamp: finishedAt,
      });
      if (cacheWriteAllowed && this.cache !== null) {
        try {
          await this.cache.set({
            cacheKey,
            nodeId: scopedNodeId,
            nodeType: node.type,
            nodeTypeVersion: node.typeVersion,
            configHash,
            inputHash,
            outputs: outputRecord,
            artifacts,
            ...(typeof cachePolicy.ttlMs === "number"
              ? { ttlMs: cachePolicy.ttlMs }
              : {}),
            createdAtMs: this.nowMs(),
          });
        } catch {
          // Cache persistence is best-effort and never invalidates a completed node.
        }
      }
      this.applyUsageAndBudget(usage, scopedNodeId);
      return {
        status: "succeeded",
        outputs: outputRecord,
        usage,
        attempts,
        cacheHit: false,
        artifacts,
        durationMs,
        trace,
      };
    } catch (error: unknown) {
      const normalized = this.createStructuredError(
        error,
        "NODE_FAILED",
        scopedNodeId,
      );
      return this.buildFailedOutcome(
        node,
        scopedNodeId,
        normalized,
        attempts,
        startedAt,
        startMs,
        inputs,
      );
    }
  }

  private appendNodeLog(
    nodeId: string,
    level: WorkflowLogLevel,
    message: string,
    data?: WorkflowJsonObject,
  ): void {
    if (
      level !== "debug" &&
      level !== "info" &&
      level !== "warn" &&
      level !== "error"
    ) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "Invalid workflow log level.",
        [],
        {
          nodeId,
          retryable: false,
        },
      );
    }
    if (typeof message !== "string") {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "Workflow log message must be a string.",
        [],
        { nodeId, retryable: false },
      );
    }
    if (this.logs.length >= WORKFLOW_LIMITS.maxStoredLogsPerRun) {
      throw new WorkflowError(
        "LIMIT_EXCEEDED",
        `Run log count exceeds ${WORKFLOW_LIMITS.maxStoredLogsPerRun}.`,
        [],
        { nodeId, retryable: false },
      );
    }
    const safeMessage = truncateWorkflowPreview(
      this.redactText(message),
      WORKFLOW_LIMITS.maxLogMessageChars,
    );
    let safeData: WorkflowJsonObject | undefined;
    if (data !== undefined) {
      try {
        assertSafeWorkflowJsonValue(data, {
          path: "log.data",
          maxBytes: WORKFLOW_LIMITS.maxLogDataBytes,
        });
        if (isPlainWorkflowRecord(data)) {
          safeData = JSON.parse(JSON.stringify(data)) as WorkflowJsonObject;
        }
      } catch {
        safeData = { truncated: true };
      }
    }
    const timestamp = this.nowIso();
    this.logs.push({
      runId: this.options.runId,
      nodeId,
      level,
      message: safeMessage,
      ...(safeData !== undefined ? { data: safeData } : {}),
      timestamp,
    });
    this.emit({
      type: "node_log",
      runId: this.options.runId,
      workflowId: this.document.id,
      nodeId,
      level,
      message: safeMessage,
      ...(safeData !== undefined ? { data: safeData } : {}),
      timestamp,
    });
  }

  private buildFailedOutcome(
    node: WorkflowNode,
    scopedNodeId: string,
    error: WorkflowError,
    attempts: number,
    startedAt: string,
    startMs: number,
    inputs?: Readonly<Record<string, WorkflowJsonValue>>,
  ): NodeExecutionOutcome {
    const finishedAt = this.nowIso();
    const durationMs = Math.max(0, this.nowMs() - startMs);
    const structured = this.structuredError(error);
    const trace: WorkflowNodeTrace = {
      runId: this.options.runId,
      nodeId: scopedNodeId,
      nodeType: node.type,
      nodeTypeVersion: node.typeVersion,
      status: "failed",
      attempts,
      cacheHit: false,
      startedAt,
      finishedAt,
      durationMs,
      usage: zeroUsage(),
      ...(inputs !== undefined
        ? { inputPreview: this.traceInputPreview(inputs) }
        : {}),
      outputPreview: "",
      artifacts: [],
      error: structured,
    };
    this.recordTrace(trace);
    this.emit({
      type: "node_failed",
      runId: this.options.runId,
      workflowId: this.document.id,
      nodeId: scopedNodeId,
      nodeType: node.type,
      nodeTypeVersion: node.typeVersion,
      attempts,
      durationMs,
      error: structured,
      timestamp: finishedAt,
    });
    return {
      status: "failed",
      outputs: {},
      usage: zeroUsage(),
      attempts,
      cacheHit: false,
      artifacts: [],
      durationMs,
      error,
      trace,
    };
  }

  private buildCancelledOutcome(
    node: WorkflowNode,
    scopedNodeId: string,
    attempts: number,
    startedAt: string,
    startMs: number,
    inputs?: Readonly<Record<string, WorkflowJsonValue>>,
  ): NodeExecutionOutcome {
    const finishedAt = this.nowIso();
    const durationMs = Math.max(0, this.nowMs() - startMs);
    const error = new WorkflowError(
      "CANCELLED",
      `Node "${scopedNodeId}" was cancelled.`,
      [],
      { nodeId: scopedNodeId, retryable: false },
    );
    const structured = this.structuredError(error);
    const trace: WorkflowNodeTrace = {
      runId: this.options.runId,
      nodeId: scopedNodeId,
      nodeType: node.type,
      nodeTypeVersion: node.typeVersion,
      status: "cancelled",
      attempts,
      cacheHit: false,
      startedAt,
      finishedAt,
      durationMs,
      usage: zeroUsage(),
      ...(inputs !== undefined
        ? { inputPreview: this.traceInputPreview(inputs) }
        : {}),
      outputPreview: "",
      artifacts: [],
      error: structured,
    };
    this.recordTrace(trace);
    this.emit({
      type: "node_failed",
      runId: this.options.runId,
      workflowId: this.document.id,
      nodeId: scopedNodeId,
      nodeType: node.type,
      nodeTypeVersion: node.typeVersion,
      attempts,
      durationMs,
      error: structured,
      timestamp: finishedAt,
    });
    return {
      status: "cancelled",
      outputs: {},
      usage: zeroUsage(),
      attempts,
      cacheHit: false,
      artifacts: [],
      durationMs,
      error,
      trace,
    };
  }

  private async runSubgraph(
    parentRequest: GraphRequest,
    parentNode: WorkflowNode,
    parentSignal: AbortSignal,
    body: WorkflowGraph,
    input: WorkflowJsonValue,
    options?: {
      readonly item?: WorkflowJsonValue;
      readonly index?: number;
      readonly iteration?: number;
      readonly accumulator?: WorkflowJsonValue;
      readonly concurrency?: number;
      readonly signal?: AbortSignal;
    },
  ): Promise<{ readonly output: WorkflowJsonValue }> {
    const linked = linkAbortSignals(
      options?.signal !== undefined
        ? [parentSignal, options.signal]
        : [parentSignal],
    );
    try {
      const result = await this.executeGraphRequest({
        graph: body,
        scopePath: [...parentRequest.scopePath, parentNode.id],
        topLevel: false,
        signal: linked.signal,
        subgraphInput: input,
        ...(options?.item !== undefined ? { subgraphItem: options.item } : {}),
        ...(options?.index !== undefined
          ? { subgraphIndex: options.index }
          : {}),
        ...(options?.iteration !== undefined
          ? { subgraphIteration: options.iteration }
          : {}),
        ...(options?.accumulator !== undefined
          ? { subgraphAccumulator: options.accumulator }
          : {}),
      });
      if (result.status === "completed") {
        return { output: result.output ?? null };
      }
      if (result.status === "cancelled") {
        throw new WorkflowError(
          "CANCELLED",
          "Subgraph execution was cancelled.",
          [],
          { retryable: false },
        );
      }
      if (result.error !== null) {
        throw result.error;
      }
      throw new WorkflowError(
        "NODE_FAILED",
        "Subgraph execution failed without an error.",
        [],
        { retryable: false },
      );
    } finally {
      linked.dispose();
    }
  }

  private async executeGraphRequest(
    request: GraphRequest,
  ): Promise<GraphResult> {
    const nodes = request.graph.nodes;
    const incomingEdges = new Map<string, WorkflowEdge[]>();
    for (const node of nodes) {
      incomingEdges.set(node.id, []);
    }
    for (const edge of request.graph.edges) {
      incomingEdges.get(edge.target)?.push(edge);
    }
    const states = new Map<string, NodeState>();
    for (const node of nodes) {
      if (request.topLevel) {
        const existing = this.completedEntries[node.id];
        if (existing !== undefined) {
          states.set(node.id, {
            status: existing.status === "succeeded" ? "succeeded" : "skipped",
            outputs: existing.outputs,
          });
          continue;
        }
      }
      states.set(node.id, { status: "pending", outputs: {} });
    }
    const inFlight = new Map<string, Promise<void>>();
    const scopedIdFor = (nodeId: string): string =>
      request.scopePath.length > 0
        ? `${request.scopePath.join("/")}/${nodeId}`
        : nodeId;

    const applyOutcome = (
      node: WorkflowNode,
      outcome: NodeExecutionOutcome,
    ): void => {
      const state = states.get(node.id);
      if (state === undefined) {
        return;
      }
      const scopedNodeId = scopedIdFor(node.id);
      if (outcome.status === "succeeded") {
        state.status = "succeeded";
        state.outputs = outcome.outputs;
        if (request.topLevel) {
          this.completedEntries[node.id] = {
            nodeId: node.id,
            status: "succeeded",
            outputs: outcome.outputs,
            usage: outcome.usage,
            attempts: outcome.attempts,
            cacheHit: outcome.cacheHit,
            startedAt: outcome.trace.startedAt,
            finishedAt: outcome.trace.finishedAt,
            durationMs: outcome.durationMs,
            artifacts: outcome.artifacts,
          };
          this.publishCheckpoint();
        }
        return;
      }
      if (outcome.status === "skipped") {
        state.status = "skipped";
        state.outputs = {};
        if (request.topLevel) {
          this.completedEntries[node.id] = {
            nodeId: node.id,
            status: "skipped",
            outputs: {},
            usage: zeroUsage(),
            attempts: 0,
            cacheHit: false,
            startedAt: outcome.trace.startedAt,
            finishedAt: outcome.trace.finishedAt,
            durationMs: 0,
            artifacts: [],
          };
          this.publishCheckpoint();
        }
        return;
      }
      if (outcome.status === "failed") {
        state.status = "failed";
        state.outputs = {};
        if (this.failureError === null) {
          this.failureError =
            outcome.error ??
            new WorkflowError(
              "NODE_FAILED",
              `Node "${scopedNodeId}" failed.`,
              [],
              { nodeId: scopedNodeId, retryable: false },
            );
        }
        if (this.policy.failFast) {
          if (this.abortReason === null) {
            this.abortReason = "fail-fast";
          }
          this.runController.abort();
        }
        return;
      }
      state.status = "cancelled";
      state.outputs = {};
    };

    let progress: boolean;
    while (true) {
      progress = false;
      const pauseRequested =
        request.topLevel && this.options.pauseRequested?.() === true;
      for (const node of nodes) {
        const state = states.get(node.id);
        if (state === undefined || state.status !== "pending") {
          continue;
        }
        const incoming = incomingEdges.get(node.id) ?? [];
        const ready = incoming.every((edge) => {
          const sourceState = states.get(edge.source);
          return (
            sourceState !== undefined &&
            sourceState.status !== "pending" &&
            sourceState.status !== "running"
          );
        });
        if (!ready) {
          continue;
        }
        if (this.abortReason !== null || this.isAborted(request.signal)) {
          continue;
        }
        if (pauseRequested) {
          continue;
        }
        if (inFlight.size >= this.policy.maxParallelNodes) {
          break;
        }
        let skipReason: string | null =
          node.disabled === true ? "disabled" : null;
        const activeInputs = new Map<string, WorkflowJsonValue[]>();
        let activeIncomingCount = 0;
        let anySourceFailed = false;
        for (const edge of incoming) {
          const sourceState = states.get(edge.source);
          if (sourceState === undefined) {
            continue;
          }
          if (sourceState.status === "failed") {
            anySourceFailed = true;
          }
          if (
            sourceState.status === "succeeded" &&
            Object.prototype.hasOwnProperty.call(
              sourceState.outputs,
              edge.sourcePort,
            )
          ) {
            activeIncomingCount += 1;
            const value = sourceState.outputs[edge.sourcePort] ?? null;
            const list = activeInputs.get(edge.targetPort) ?? [];
            list.push(value);
            activeInputs.set(edge.targetPort, list);
          }
        }
        if (
          skipReason === null &&
          incoming.length > 0 &&
          activeIncomingCount === 0
        ) {
          skipReason = anySourceFailed ? "upstream_failed" : "inactive_inputs";
        }
        const registration = this.registry.get(node.type, node.typeVersion);
        const inputs: Record<string, WorkflowJsonValue> = {};
        if (skipReason === null) {
          for (const [portName, values] of activeInputs) {
            const port =
              registration !== undefined
                ? findWorkflowPort(registration, portName, "input")
                : undefined;
            if (port?.multiple === true) {
              inputs[portName] = values;
            } else {
              inputs[portName] = values[0] ?? null;
            }
          }
          if (registration !== undefined) {
            for (const port of registration.ports) {
              if (
                port.direction === "input" &&
                port.required === true &&
                !Object.prototype.hasOwnProperty.call(inputs, port.id) &&
                incoming.length > 0
              ) {
                skipReason = "inactive_required_input";
                break;
              }
            }
          }
        }
        if (skipReason !== null) {
          state.status = "skipped";
          state.outputs = {};
          progress = true;
          const skipped = this.createSkippedOutcome(
            node,
            scopedIdFor(node.id),
            skipReason,
          );
          applyOutcome(node, skipped);
          continue;
        }
        state.status = "running";
        progress = true;
        const scopedNodeId = scopedIdFor(node.id);
        const task = (async () => {
          let outcome: NodeExecutionOutcome;
          try {
            outcome = await this.executeNode(request, node, inputs);
          } catch (error: unknown) {
            const normalized = this.createStructuredError(
              error,
              "NODE_FAILED",
              scopedNodeId,
            );
            const startedAt = this.nowIso();
            const startMs = this.nowMs();
            outcome = this.buildFailedOutcome(
              node,
              scopedNodeId,
              normalized,
              0,
              startedAt,
              startMs,
            );
          }
          try {
            applyOutcome(node, outcome);
          } catch (error: unknown) {
            if (this.graphError === null) {
              this.graphError = this.createStructuredError(
                error,
                "INTERNAL_ERROR",
              );
            }
            if (this.abortReason === null) {
              this.abortReason = "fail-fast";
            }
            this.runController.abort();
            const failedState = states.get(node.id);
            if (failedState !== undefined && failedState.status === "running") {
              failedState.status = "failed";
              failedState.outputs = {};
            }
          }
        })().finally(() => {
          inFlight.delete(node.id);
        });
        inFlight.set(node.id, task);
      }

      if (inFlight.size > 0) {
        await Promise.race([...inFlight.values()]);
        continue;
      }
      const pendingNodes = nodes.filter(
        (node) => states.get(node.id)?.status === "pending",
      );
      if (pendingNodes.length === 0) {
        break;
      }
      if (this.abortReason !== null || this.isAborted(request.signal)) {
        break;
      }
      if (request.topLevel && this.options.pauseRequested?.() === true) {
        break;
      }
      if (progress) {
        continue;
      }
      if (this.graphError === null) {
        this.graphError = new WorkflowError(
          "VALIDATION_ERROR",
          "Workflow graph contains an unschedulable cycle; use structured loop primitives with embedded body graphs.",
        );
      }
      break;
    }

    let status: "completed" | "failed" | "paused" | "cancelled" = "completed";
    let error: WorkflowError | null = null;
    if (this.abortReason === "cancelled" || this.isAborted(request.signal)) {
      if (this.abortReason !== "budget" && this.abortReason !== "timeout") {
        status = "cancelled";
        error = new WorkflowError(
          "CANCELLED",
          "Workflow run was cancelled.",
          [],
          {
            retryable: false,
          },
        );
      }
    }
    if (status === "completed" && this.abortReason === "timeout") {
      status = "failed";
      error = new WorkflowError(
        "TIMEOUT",
        `Workflow run exceeded maximum duration ${this.policy.maxDurationMs}ms.`,
        [],
        { retryable: false },
      );
    } else if (status === "completed" && this.abortReason === "budget") {
      status = "failed";
      error =
        this.budgetError ??
        new WorkflowError(
          "BUDGET_EXCEEDED",
          "Workflow run exceeded its budget.",
          [],
          { retryable: false },
        );
    } else if (status === "completed" && this.failureError !== null) {
      status = "failed";
      error = this.failureError;
    } else if (status === "completed" && this.graphError !== null) {
      status = "failed";
      error = this.graphError;
    } else if (status === "completed") {
      const pendingNodes = nodes.filter(
        (node) => states.get(node.id)?.status === "pending",
      );
      if (
        pendingNodes.length > 0 &&
        request.topLevel &&
        this.options.pauseRequested?.() === true
      ) {
        status = "paused";
      }
    }

    if (
      this.abortReason === "fail-fast" &&
      this.failureError !== null &&
      status !== "cancelled"
    ) {
      status = "failed";
      error = this.failureError;
    }

    let output: WorkflowJsonValue | null = null;
    if (status === "completed") {
      const endOutputs: WorkflowJsonValue[] = [];
      let hasEndNode = false;
      for (const node of nodes) {
        if (node.type !== "core.end") {
          continue;
        }
        hasEndNode = true;
        const state = states.get(node.id);
        if (state?.status === "succeeded") {
          endOutputs.push(state.outputs.out ?? null);
        }
      }
      if (endOutputs.length === 1) {
        output = endOutputs[0] ?? null;
      } else if (endOutputs.length > 1) {
        output = endOutputs;
      } else if (!hasEndNode) {
        for (let index = nodes.length - 1; index >= 0; index -= 1) {
          const node = nodes[index];
          if (node === undefined) {
            continue;
          }
          const state = states.get(node.id);
          if (
            state?.status === "succeeded" &&
            Object.prototype.hasOwnProperty.call(state.outputs, "out")
          ) {
            output = state.outputs.out ?? null;
            break;
          }
        }
      }
    }

    return { status, output, error };
  }

  async execute(): Promise<WorkflowExecutionResult> {
    this.runStartMs = this.nowMs();
    const runIdValue: unknown = this.options.runId;
    if (!isValidWorkflowId(runIdValue)) {
      throw new WorkflowError("INVALID_ID", "Invalid workflow run id.");
    }
    const inputCheckpoint = this.options.initialCheckpoint;
    if (inputCheckpoint !== undefined) {
      this.validateInitialCheckpoint(inputCheckpoint);
    }
    const externalSignal = this.options.signal;
    const onExternalAbort = (): void => {
      if (this.abortReason === null) {
        this.abortReason = "cancelled";
      }
      this.runController.abort();
    };
    if (externalSignal !== undefined) {
      if (externalSignal.aborted) {
        onExternalAbort();
      } else {
        externalSignal.addEventListener("abort", onExternalAbort, {
          once: true,
        });
        this.externalSignalCleanup = () => {
          externalSignal.removeEventListener("abort", onExternalAbort);
        };
      }
    }
    this.runTimeoutTimer = setTimeout(() => {
      if (this.abortReason === null) {
        this.abortReason = "timeout";
      }
      this.runController.abort();
    }, this.policy.maxDurationMs);

    try {
      this.emit({
        type: inputCheckpoint !== undefined ? "run_resumed" : "run_started",
        runId: this.options.runId,
        workflowId: this.document.id,
        seed: this.seed,
        timestamp: this.nowIso(),
      });
      this.publishCheckpoint();
      const rootSignal = new AbortController().signal;
      let graphResult: GraphResult;
      try {
        graphResult = await this.executeGraphRequest({
          graph: {
            nodes: this.document.nodes,
            edges: this.document.edges,
            ...(this.document.extensions !== undefined
              ? { extensions: this.document.extensions }
              : {}),
          },
          scopePath: [],
          topLevel: true,
          signal: rootSignal,
          subgraphInput: null,
        });
      } catch (error: unknown) {
        graphResult = {
          status: "failed",
          output: null,
          error: this.createStructuredError(error, "INTERNAL_ERROR"),
        };
      }
      if (this.externalSignalCleanup !== undefined) {
        this.externalSignalCleanup();
        this.externalSignalCleanup = undefined;
      }
      if (this.runTimeoutTimer !== undefined) {
        clearTimeout(this.runTimeoutTimer);
        this.runTimeoutTimer = undefined;
      }
      let status: "completed" | "failed" | "paused" | "cancelled";
      let error: WorkflowError | null = null;
      if (this.abortReason === "cancelled") {
        status = "cancelled";
        error = new WorkflowError(
          "CANCELLED",
          "Workflow run was cancelled.",
          [],
          {
            retryable: false,
          },
        );
      } else if (this.abortReason === "timeout") {
        status = "failed";
        error = new WorkflowError(
          "TIMEOUT",
          `Workflow run exceeded maximum duration ${this.policy.maxDurationMs}ms.`,
          [],
          { retryable: false },
        );
      } else if (this.abortReason === "budget") {
        status = "failed";
        error =
          this.budgetError ??
          new WorkflowError(
            "BUDGET_EXCEEDED",
            "Workflow run exceeded its budget.",
            [],
            { retryable: false },
          );
      } else if (this.failureError !== null) {
        status = "failed";
        error = this.failureError;
      } else if (graphResult.status === "failed" || this.graphError !== null) {
        status = "failed";
        error =
          this.graphError ??
          graphResult.error ??
          new WorkflowError("NODE_FAILED", "Workflow graph execution failed.");
      } else if (graphResult.status === "cancelled") {
        status = "cancelled";
        error =
          graphResult.error ??
          new WorkflowError("CANCELLED", "Workflow run was cancelled.", [], {
            retryable: false,
          });
      } else if (graphResult.status === "paused") {
        status = "paused";
      } else {
        status = "completed";
      }
      const output = status === "completed" ? graphResult.output : null;
      this.publishCheckpoint();
      const durationMs = Math.max(0, this.nowMs() - this.runStartMs);
      const usage = { ...this.usage };
      const structured = error !== null ? this.structuredError(error) : null;
      const timestamp = this.nowIso();
      if (status === "completed") {
        this.emit({
          type: "run_completed",
          runId: this.options.runId,
          workflowId: this.document.id,
          durationMs,
          usage,
          outputPreview: truncateWorkflowPreview(
            this.redactText(JSON.stringify(output)),
            WORKFLOW_LIMITS.maxEventPreviewChars,
          ),
          timestamp,
        });
      } else if (status === "failed") {
        this.emit({
          type: "run_failed",
          runId: this.options.runId,
          workflowId: this.document.id,
          durationMs,
          usage,
          error:
            structured ??
            this.structuredError(
              new WorkflowError("NODE_FAILED", "Workflow run failed."),
            ),
          timestamp,
        });
      } else if (status === "cancelled") {
        this.emit({
          type: "run_cancelled",
          runId: this.options.runId,
          workflowId: this.document.id,
          durationMs,
          usage,
          error:
            structured ??
            this.structuredError(
              new WorkflowError("CANCELLED", "Workflow run was cancelled."),
            ),
          timestamp,
        });
      } else {
        const completedCount = Object.keys(this.completedEntries).length;
        this.emit({
          type: "run_paused",
          runId: this.options.runId,
          workflowId: this.document.id,
          completedCount,
          pendingCount: Math.max(
            0,
            this.document.nodes.length - completedCount,
          ),
          timestamp,
        });
      }
      return {
        runId: this.options.runId,
        workflowId: this.document.id,
        status,
        output,
        error: structured,
        nodeTraces: [...this.traces],
        logs: [...this.logs],
        checkpoint: this.latestCheckpoint,
        durationMs,
        usage,
      };
    } finally {
      if (this.externalSignalCleanup !== undefined) {
        this.externalSignalCleanup();
        this.externalSignalCleanup = undefined;
      }
      if (this.runTimeoutTimer !== undefined) {
        clearTimeout(this.runTimeoutTimer);
        this.runTimeoutTimer = undefined;
      }
    }
  }
}

/**
 * Executes a validated `.kvflow` document with the browser-safe headless
 * engine. Supports DAG scheduling, bounded concurrency, retries, timeouts,
 * cancellation, pause checkpoints, deterministic seeds, caching, artifacts,
 * capability gating, budgets, and structured node/run events.
 *
 * Complexity: Time `O(V + E + X)` in graph nodes/edges plus executed nodes `X`
 * (payload serialization/hashing linear in output size), Space `O(V + E + X)`.
 *
 * @param options Execution document, run id, inputs, policy hooks, and adapters.
 * @returns Structured execution result with output, traces, logs, usage, checkpoint.
 * @throws {WorkflowError} On document validation failure or invalid run options.
 */
export async function executeWorkflow(
  options: WorkflowExecutionOptions,
): Promise<WorkflowExecutionResult> {
  if (typeof options.runId !== "string" || options.runId.trim().length === 0) {
    throw new WorkflowError("INVALID_ID", "Workflow runId must be non-empty.");
  }
  const registry = options.registry ?? DEFAULT_WORKFLOW_REGISTRY;
  const document = assertValidWorkflowDocument(options.document, {
    registry,
    requireRegisteredNodeTypes: true,
  });
  const documentSha256 =
    options.documentSha256 ?? (await computeWorkflowDocumentSha256(document));
  const run = new WorkflowEngineRun(
    document,
    { ...options, document, documentSha256 },
    registry,
  );
  return await run.execute();
}
