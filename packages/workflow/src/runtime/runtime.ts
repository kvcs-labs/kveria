import { randomUUID } from "node:crypto";
import type { EnvMap } from "@kveria/core";
import type { SqliteDriverKind } from "@kveria/storage";
import {
  WorkflowDocumentError,
  WorkflowError,
  normalizeWorkflowError,
  type WorkflowErrorCode,
  type WorkflowStructuredError,
} from "../errors.ts";
import { executeWorkflow } from "../engine.ts";
import {
  normalizeWorkflowSeed,
  truncateWorkflowPreview,
  workflowUtf8ByteLength,
} from "../json.ts";
import { WORKFLOW_LIMITS } from "../limits.ts";
import {
  applyWorkflowMigrations,
  computeWorkflowDocumentSha256,
  serializeWorkflowDocument,
} from "../migrations.ts";
import { resolveWorkflowRunPolicy } from "../policy.ts";
import { mergeWorkflowNodeTypeRegistries } from "../registry.ts";
import { DEFAULT_WORKFLOW_REGISTRY } from "../default-registry.ts";
import type {
  WorkflowArtifactReference,
  WorkflowCacheAdapter,
  WorkflowDocument,
  WorkflowExecutionCheckpoint,
  WorkflowJsonObject,
  WorkflowJsonValue,
  WorkflowLogRecord,
  WorkflowNodeTrace,
  WorkflowNodeExecutionHost,
  WorkflowNodeTypeRegistration,
  WorkflowNodeTypeRegistry,
  WorkflowResumeRunRequest,
  WorkflowResumeRunResult,
  WorkflowRunRecord,
  WorkflowRunRequest,
  WorkflowRunStatus,
  WorkflowRuntimeEvent,
  WorkflowRuntimeEventListener,
  WorkflowStartRunResult,
  WorkflowSubscribeOptions,
  WorkflowUsage,
  WorkflowValidateResult,
  WorkflowValidationResult,
  WorkflowCancelRunResult,
  WorkflowPauseRunResult,
} from "../types.ts";
import { resolveWorkflowVariables } from "../variables.ts";
import { validateWorkflowDocument } from "../validation.ts";
import {
  createWorkflowArtifactStore,
  type WorkflowArtifactStore,
} from "./artifacts.ts";
import {
  resolveWorkflowStoragePaths,
  type WorkflowStoragePaths,
} from "./paths.ts";
import { createWorkflowRedactor } from "./redaction.ts";
import {
  openWorkflowStore,
  parseStoredWorkflowJson,
  type StoredWorkflowRun,
} from "./store.ts";
import { createWorkflowTriggerController } from "./triggers.ts";
import type {
  WorkflowTriggerController,
  WorkflowTriggerPolicy,
} from "../triggers.ts";

/** Retention limits applied by runtime pruning. */
export interface WorkflowRuntimeRetentionOptions {
  readonly maxRuns?: number;
  readonly maxHistoryAgeMs?: number;
  readonly maxCacheEntries?: number;
  readonly maxCacheAgeMs?: number;
  readonly maxArtifactTotalBytes?: number;
  readonly maxArtifactAgeMs?: number;
}

/** Options accepted when creating a headless durable workflow runtime. */
export interface WorkflowRuntimeOptions {
  readonly env?: EnvMap;
  readonly storagePaths?: Partial<WorkflowStoragePaths>;
  readonly nowIso?: () => string;
  readonly nowMs?: () => number;
  readonly sqliteDriver?: SqliteDriverKind;
  readonly nodeTypes?: readonly WorkflowNodeTypeRegistration[];
  readonly capabilities?: readonly string[];
  readonly host?: WorkflowNodeExecutionHost;
  readonly knownSecrets?: readonly string[];
  readonly maxArtifactBytes?: number;
  readonly maxInlineOutputBytes?: number;
  readonly retention?: WorkflowRuntimeRetentionOptions;
  readonly createRunId?: () => string;
  /** Durable trigger host policy, execution delegate, and confinement callbacks. */
  readonly triggers?: WorkflowTriggerPolicy;
}

/** Options accepted by {@link WorkflowRuntime.waitForRun}. */
export interface WorkflowWaitForRunOptions {
  readonly timeoutMs?: number;
}

/** Options accepted by {@link WorkflowRuntime.getRun}. */
export interface WorkflowGetRunOptions {
  readonly logLimit?: number;
  readonly traceLimit?: number;
}

/** Options accepted by {@link WorkflowRuntime.invalidateCache}. */
export interface WorkflowCacheInvalidateOptions {
  readonly nodeIds?: readonly string[];
  readonly all?: boolean;
}

/** Summary returned by {@link WorkflowRuntime.prune}. */
export interface WorkflowRuntimePruneReport {
  readonly deletedRunIds: readonly string[];
  readonly deletedCacheEntries: number;
  readonly deletedArtifacts: number;
  readonly deletedArtifactBytes: number;
  readonly referencedArtifacts: number;
  readonly deletedTriggerEvents: number;
}

/** Public headless durable workflow runtime contract. */
export interface WorkflowRuntime {
  readonly paths: WorkflowStoragePaths;
  readonly nodeRegistry: WorkflowNodeTypeRegistry;
  readonly artifacts: WorkflowArtifactStore;
  readonly triggers: WorkflowTriggerController;
  create(document: unknown): WorkflowDocument;
  validate(request: unknown): WorkflowValidateResult;
  run(request: WorkflowRunRequest): Promise<WorkflowStartRunResult>;
  startRun(request: WorkflowRunRequest): Promise<WorkflowStartRunResult>;
  runAndWait(request: WorkflowRunRequest): Promise<WorkflowRunRecord>;
  waitForRun(
    runId: string,
    options?: WorkflowWaitForRunOptions,
  ): Promise<WorkflowRunRecord>;
  cancel(runId: string): Promise<WorkflowCancelRunResult>;
  pause(runId: string): Promise<WorkflowPauseRunResult>;
  resume(
    runId: string,
    request?: Omit<WorkflowResumeRunRequest, "runId">,
  ): Promise<WorkflowResumeRunResult>;
  getRun(
    runId: string,
    options?: WorkflowGetRunOptions,
  ): WorkflowRunRecord | null;
  listRuns(limit?: number): readonly WorkflowRunRecord[];
  subscribe(
    listener: WorkflowRuntimeEventListener,
    options?: WorkflowSubscribeOptions,
  ): () => void;
  invalidateCache(options?: WorkflowCacheInvalidateOptions): number;
  readArtifact(ref: string): Promise<Uint8Array>;
  readArtifactText(ref: string): Promise<string>;
  prune(): Promise<WorkflowRuntimePruneReport>;
  dispose(): void;
}

interface ActiveRunControl {
  readonly runId: string;
  readonly controller: AbortController;
  pauseRequested: boolean;
  readonly completion: Promise<void>;
  readonly resolveCompletion: () => void;
}

function invalidValidationResult(
  code: WorkflowErrorCode,
  message: string,
): WorkflowValidationResult {
  return {
    valid: false,
    errors: [message],
    issues: [{ path: "document", code, message }],
    document: null,
    migrated: false,
    warnings: [],
  };
}

function parseJsonObjectOrEmpty(raw: string): WorkflowJsonObject {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return parsed as WorkflowJsonObject;
    }
  } catch {
    // Malformed stored JSON falls back to an empty object.
  }
  return {};
}

function parseJsonValueOrNull(raw: string | null): WorkflowJsonValue | null {
  if (raw === null) {
    return null;
  }
  try {
    return JSON.parse(raw) as WorkflowJsonValue;
  } catch {
    return null;
  }
}

function usageFromRunRow(row: StoredWorkflowRun): WorkflowUsage {
  return {
    inputTokens: row.totalInputTokens,
    outputTokens: row.totalOutputTokens,
    totalTokens: row.totalTokens,
    costUsd: row.totalCostUsd,
  };
}

function isTerminalEvent(event: WorkflowRuntimeEvent): boolean {
  return (
    event.type === "run_completed" ||
    event.type === "run_failed" ||
    event.type === "run_cancelled" ||
    event.type === "run_paused"
  );
}

function getRunDurationMs(row: StoredWorkflowRun): number {
  return row.durationMs;
}

/**
 * Creates a headless durable workflow runtime backed by XDG state SQLite and
 * content-addressed artifact storage. Runtime orchestration runs in the calling
 * main/host process (outside renderer event loops) and emits redacted validated
 * events to subscribers.
 *
 * @param options Environment, storage overrides, clocks, node registry, and retention.
 * @returns Initialized `WorkflowRuntime` handle.
 */
export async function createWorkflowRuntime(
  options: WorkflowRuntimeOptions = {},
): Promise<WorkflowRuntime> {
  const env: EnvMap = options.env ?? process.env;
  const resolvedPaths = resolveWorkflowStoragePaths(env);
  const paths: WorkflowStoragePaths = {
    stateDir: options.storagePaths?.stateDir ?? resolvedPaths.stateDir,
    databaseFile:
      options.storagePaths?.databaseFile ?? resolvedPaths.databaseFile,
    artifactsDir:
      options.storagePaths?.artifactsDir ?? resolvedPaths.artifactsDir,
  };
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const nowMs = options.nowMs ?? (() => Date.now());
  const redactor = createWorkflowRedactor({
    ...(options.knownSecrets !== undefined
      ? { knownSecrets: options.knownSecrets }
      : {}),
  });
  const registry =
    options.nodeTypes !== undefined && options.nodeTypes.length > 0
      ? mergeWorkflowNodeTypeRegistries(
          DEFAULT_WORKFLOW_REGISTRY,
          options.nodeTypes,
        )
      : DEFAULT_WORKFLOW_REGISTRY;
  const store = await openWorkflowStore({
    filename: paths.databaseFile,
    ...(options.sqliteDriver !== undefined
      ? { driver: options.sqliteDriver }
      : {}),
    nowIso,
    nowMs,
  });
  const artifacts = createWorkflowArtifactStore({
    rootDir: paths.artifactsDir,
    ...(options.maxArtifactBytes !== undefined
      ? { maxArtifactBytes: options.maxArtifactBytes }
      : {}),
    nowMs,
  });
  const listeners = new Set<WorkflowRuntimeEventListener>();
  const activeRuns = new Map<string, ActiveRunControl>();
  const retention = {
    maxRuns: options.retention?.maxRuns ?? WORKFLOW_LIMITS.maxStoredRuns,
    maxHistoryAgeMs:
      options.retention?.maxHistoryAgeMs ?? WORKFLOW_LIMITS.maxHistoryAgeMs,
    maxCacheEntries:
      options.retention?.maxCacheEntries ?? WORKFLOW_LIMITS.maxCacheEntries,
    maxCacheAgeMs:
      options.retention?.maxCacheAgeMs ?? WORKFLOW_LIMITS.maxCacheTtlMs,
    maxArtifactTotalBytes:
      options.retention?.maxArtifactTotalBytes ??
      WORKFLOW_LIMITS.maxArtifactTotalBytes,
    maxArtifactAgeMs:
      options.retention?.maxArtifactAgeMs ?? WORKFLOW_LIMITS.maxArtifactAgeMs,
  };
  const capabilities = new Set<string>(options.capabilities ?? []);
  let disposed = false;

  const validateRawDocument = (
    raw: unknown,
    requireRegisteredNodeTypes: boolean,
  ): WorkflowValidationResult => {
    let parsed: unknown = raw;
    if (typeof raw === "string") {
      const bytes = workflowUtf8ByteLength(raw);
      if (bytes > WORKFLOW_LIMITS.maxFileBytes) {
        return invalidValidationResult(
          "FILE_TOO_LARGE",
          `document: file exceeds ${WORKFLOW_LIMITS.maxFileBytes}-byte limit (${bytes} bytes).`,
        );
      }
      try {
        parsed = JSON.parse(raw) as unknown;
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "invalid JSON";
        return invalidValidationResult(
          "INVALID_JSON",
          `document: invalid JSON (${message}).`,
        );
      }
    }
    const migration = applyWorkflowMigrations(parsed);
    if (!migration.ok) {
      return {
        valid: false,
        errors: migration.errors,
        issues: migration.errors.map((message) => ({
          path: "document.schemaVersion",
          code: "UNSUPPORTED_SCHEMA_VERSION" as const,
          message,
        })),
        document: null,
        migrated: migration.applied.length > 0,
        warnings: migration.applied.map((id) => `applied migration: ${id}`),
      };
    }
    return validateWorkflowDocumentWithRegistry(
      migration.raw,
      registry,
      requireRegisteredNodeTypes,
      migration.applied,
    );
  };

  const buildRunRecord = (
    row: StoredWorkflowRun,
    traceLimit?: number,
    logLimit?: number,
  ): WorkflowRunRecord => {
    const errorStructured = (() => {
      if (row.errorJson !== null) {
        const parsed = parseStoredWorkflowJson<WorkflowStructuredError | null>(
          row.errorJson,
          null,
        );
        if (parsed !== null) {
          return redactor.sanitizeStructuredError(parsed);
        }
      }
      if (row.errorCode !== null || row.errorMessage !== null) {
        return {
          code: (row.errorCode ?? "INTERNAL_ERROR") as WorkflowErrorCode,
          message: row.errorMessage ?? "Workflow run failed.",
        };
      }
      return null;
    })();
    const policyParsed = parseJsonObjectOrEmpty(row.policyJson);
    let policy;
    try {
      policy = resolveWorkflowRunPolicy(policyParsed);
    } catch {
      policy = resolveWorkflowRunPolicy({});
    }
    const checkpointRecord = store.getCheckpoint(row.runId);
    const usage = usageFromRunRow(row);
    return {
      runId: row.runId,
      workflowId: row.workflowId,
      workflowName: row.workflowName,
      documentSha256: row.documentSha256,
      engineVersion: row.engineVersion,
      status: row.status,
      seed: row.seed,
      inputs: parseJsonObjectOrEmpty(row.inputsJson),
      variables: parseJsonObjectOrEmpty(row.variablesJson),
      policy,
      startedAt: row.startedAt,
      updatedAt: row.updatedAt,
      finishedAt: row.finishedAt,
      durationMs: getRunDurationMs(row),
      usage,
      error: errorStructured,
      output: parseJsonValueOrNull(row.outputJson),
      nodeTraces: store.listTraces(row.runId, traceLimit),
      logs: store.listLogs(row.runId, logLimit),
      checkpoint: checkpointRecord?.checkpoint ?? null,
    };
  };

  const publishEvent = (event: WorkflowRuntimeEvent): void => {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber failures from runtime state.
      }
    }
  };

  const sanitizeArtifacts = (
    refs: readonly WorkflowArtifactReference[],
  ): readonly WorkflowArtifactReference[] =>
    refs.map((ref) => ({
      ...ref,
      ...(ref.preview !== undefined
        ? {
            preview: truncateWorkflowPreview(
              redactor.redactText(ref.preview),
              WORKFLOW_LIMITS.maxEventPreviewChars,
            ),
          }
        : {}),
    }));

  const sanitizeTrace = (trace: WorkflowNodeTrace): WorkflowNodeTrace => ({
    runId: trace.runId,
    nodeId: trace.nodeId,
    nodeType: trace.nodeType,
    nodeTypeVersion: trace.nodeTypeVersion,
    status: trace.status,
    attempts: trace.attempts,
    cacheHit: trace.cacheHit,
    startedAt: trace.startedAt,
    finishedAt: trace.finishedAt,
    durationMs: trace.durationMs,
    usage: { ...trace.usage },
    outputPreview: truncateWorkflowPreview(
      redactor.redactText(trace.outputPreview),
      WORKFLOW_LIMITS.maxTraceOutputBytes,
    ),
    artifacts: sanitizeArtifacts(trace.artifacts),
    ...(trace.error !== undefined
      ? { error: redactor.sanitizeStructuredError(trace.error) }
      : {}),
  });

  const sanitizeCheckpoint = (
    checkpoint: WorkflowExecutionCheckpoint,
  ): WorkflowExecutionCheckpoint => {
    const completed: Record<
      string,
      WorkflowExecutionCheckpoint["completed"][string]
    > = {};
    for (const [nodeId, entry] of Object.entries(checkpoint.completed)) {
      completed[nodeId] = {
        ...entry,
        outputs: redactor.sanitizeJsonValue(
          entry.outputs as WorkflowJsonValue,
        ) as unknown as Readonly<Record<string, WorkflowJsonValue>>,
        usage: { ...entry.usage },
        artifacts: sanitizeArtifacts(entry.artifacts),
      };
    }
    return {
      checkpointVersion: 1,
      runId: checkpoint.runId,
      workflowId: checkpoint.workflowId,
      documentSha256: checkpoint.documentSha256,
      seed: checkpoint.seed,
      variables: redactor.sanitizeJsonValue(
        checkpoint.variables as WorkflowJsonValue,
      ) as unknown as Readonly<Record<string, WorkflowJsonValue>>,
      completed,
      updatedAt: checkpoint.updatedAt,
    };
  };

  const persistCheckpoint = (
    runId: string,
    checkpoint: WorkflowExecutionCheckpoint,
  ): void => {
    const sanitized = sanitizeCheckpoint(checkpoint);
    const serialized = JSON.stringify(sanitized);
    if (
      workflowUtf8ByteLength(serialized) > WORKFLOW_LIMITS.maxCheckpointBytes
    ) {
      throw new WorkflowError(
        "LIMIT_EXCEEDED",
        `Workflow checkpoint exceeds ${WORKFLOW_LIMITS.maxCheckpointBytes} bytes.`,
      );
    }
    store.saveCheckpoint(runId, serialized, sanitized.updatedAt);
  };

  const sanitizeEvent = (event: WorkflowRuntimeEvent): WorkflowRuntimeEvent => {
    switch (event.type) {
      case "run_started":
      case "run_resumed":
        return {
          type: event.type,
          runId: event.runId,
          workflowId: event.workflowId,
          seed: event.seed,
          timestamp: event.timestamp,
        };
      case "run_paused":
        return {
          type: event.type,
          runId: event.runId,
          workflowId: event.workflowId,
          completedCount: event.completedCount,
          pendingCount: event.pendingCount,
          timestamp: event.timestamp,
        };
      case "run_completed":
        return {
          type: event.type,
          runId: event.runId,
          workflowId: event.workflowId,
          durationMs: event.durationMs,
          usage: { ...event.usage },
          outputPreview: truncateWorkflowPreview(
            redactor.redactText(event.outputPreview),
            WORKFLOW_LIMITS.maxEventPreviewChars,
          ),
          timestamp: event.timestamp,
        };
      case "run_failed":
      case "run_cancelled":
        return {
          type: event.type,
          runId: event.runId,
          workflowId: event.workflowId,
          durationMs: event.durationMs,
          usage: { ...event.usage },
          error: redactor.sanitizeStructuredError(event.error),
          timestamp: event.timestamp,
        };
      case "node_started":
        return {
          type: event.type,
          runId: event.runId,
          workflowId: event.workflowId,
          nodeId: event.nodeId,
          nodeType: event.nodeType,
          nodeTypeVersion: event.nodeTypeVersion,
          attempt: event.attempt,
          timestamp: event.timestamp,
        };
      case "node_retrying":
        return {
          type: event.type,
          runId: event.runId,
          workflowId: event.workflowId,
          nodeId: event.nodeId,
          nodeType: event.nodeType,
          nodeTypeVersion: event.nodeTypeVersion,
          nextAttempt: event.nextAttempt,
          delayMs: event.delayMs,
          error: redactor.sanitizeStructuredError(event.error),
          timestamp: event.timestamp,
        };
      case "node_completed":
        return {
          type: event.type,
          runId: event.runId,
          workflowId: event.workflowId,
          nodeId: event.nodeId,
          nodeType: event.nodeType,
          nodeTypeVersion: event.nodeTypeVersion,
          attempts: event.attempts,
          cacheHit: event.cacheHit,
          durationMs: event.durationMs,
          usage: { ...event.usage },
          outputPreview: truncateWorkflowPreview(
            redactor.redactText(event.outputPreview),
            WORKFLOW_LIMITS.maxEventPreviewChars,
          ),
          artifacts: sanitizeArtifacts(event.artifacts),
          timestamp: event.timestamp,
        };
      case "node_failed":
        return {
          type: event.type,
          runId: event.runId,
          workflowId: event.workflowId,
          nodeId: event.nodeId,
          nodeType: event.nodeType,
          nodeTypeVersion: event.nodeTypeVersion,
          attempts: event.attempts,
          durationMs: event.durationMs,
          error: redactor.sanitizeStructuredError(event.error),
          timestamp: event.timestamp,
        };
      case "node_skipped":
        return {
          type: event.type,
          runId: event.runId,
          workflowId: event.workflowId,
          nodeId: event.nodeId,
          nodeType: event.nodeType,
          nodeTypeVersion: event.nodeTypeVersion,
          reason: event.reason,
          timestamp: event.timestamp,
        };
      case "node_log":
        return {
          type: event.type,
          runId: event.runId,
          workflowId: event.workflowId,
          nodeId: event.nodeId,
          level: event.level,
          message: truncateWorkflowPreview(
            redactor.redactText(event.message),
            WORKFLOW_LIMITS.maxLogMessageChars,
          ),
          ...(event.data !== undefined
            ? { data: redactor.sanitizeJsonValue(event.data) }
            : {}),
          timestamp: event.timestamp,
        };
    }
  };

  const cacheAdapter: WorkflowCacheAdapter = {
    get(cacheKey: string) {
      const entry = store.getCacheEntry(cacheKey, nowMs());
      if (entry === null) {
        return null;
      }
      return {
        cacheKey: entry.cacheKey,
        outputs: entry.outputs,
        artifacts: entry.artifacts,
      };
    },
    set(entry) {
      const outputs = redactor.sanitizeJsonValue(
        entry.outputs as WorkflowJsonValue,
      ) as unknown as Readonly<Record<string, WorkflowJsonValue>>;
      store.putCacheEntry({
        ...entry,
        outputs,
        ...(entry.artifacts !== undefined
          ? { artifacts: sanitizeArtifacts(entry.artifacts) }
          : {}),
      });
    },
  };

  const pruneInternal = async (): Promise<WorkflowRuntimePruneReport> => {
    const cutoffIso = new Date(
      nowMs() - retention.maxHistoryAgeMs,
    ).toISOString();
    const deletedRunIds = store.pruneRuns({
      maxRuns: retention.maxRuns,
      cutoffIso,
    });
    const deletedCacheEntries = store.pruneCache(
      retention.maxCacheEntries,
      retention.maxCacheAgeMs,
    );
    const referencedHashes = store.getReferencedArtifactHashes();
    const artifactReport = await artifacts.prune({
      referencedHashes,
      maxTotalBytes: retention.maxArtifactTotalBytes,
      maxAgeMs: retention.maxArtifactAgeMs,
    });
    const deletedTriggerEvents = store.pruneTriggerEvents({
      cutoffIso,
      maxPerTrigger: 200,
    });
    return {
      deletedRunIds,
      deletedCacheEntries,
      deletedArtifacts: artifactReport.deletedCount,
      deletedArtifactBytes: artifactReport.deletedBytes,
      referencedArtifacts: artifactReport.referencedCount,
      deletedTriggerEvents,
    };
  };

  const executeRunInstance = async (params: {
    readonly control: ActiveRunControl;
    readonly document: WorkflowDocument;
    readonly persistedDocumentSha256: string;
    readonly executionInputs: Readonly<Record<string, unknown>>;
    readonly seed: number;
    readonly previousDurationMs: number;
    readonly initialCheckpoint?: WorkflowExecutionCheckpoint;
    readonly bypassCacheNodeIds?: ReadonlySet<string>;
    readonly useCache: boolean;
  }): Promise<void> => {
    const {
      control,
      document,
      persistedDocumentSha256,
      executionInputs,
      seed,
      previousDurationMs,
      initialCheckpoint,
      bypassCacheNodeIds,
      useCache,
    } = params;
    const runId = control.runId;
    const segmentStartMs = nowMs();
    let terminalEvent: WorkflowRuntimeEvent | null = null;
    let engineResult = null as Awaited<
      ReturnType<typeof executeWorkflow>
    > | null;
    let thrownError: unknown = null;

    try {
      engineResult = await executeWorkflow({
        document,
        runId,
        inputs: executionInputs as Readonly<Record<string, WorkflowJsonValue>>,
        seed,
        registry,
        signal: control.controller.signal,
        pauseRequested: () => control.pauseRequested,
        nowIso,
        nowMs,
        capabilities,
        ...(options.host !== undefined ? { host: options.host } : {}),
        useCache,
        documentSha256: persistedDocumentSha256,
        ...(initialCheckpoint !== undefined ? { initialCheckpoint } : {}),
        ...(bypassCacheNodeIds !== undefined && bypassCacheNodeIds.size > 0
          ? { bypassCacheNodeIds }
          : {}),
        cache: cacheAdapter,
        artifacts,
        redactText: redactor.redactText,
        sanitizeArtifactValue: (value) => redactor.sanitizeJsonValue(value),
        ...(options.maxArtifactBytes !== undefined
          ? { maxArtifactBytes: options.maxArtifactBytes }
          : {}),
        ...(options.maxInlineOutputBytes !== undefined
          ? { maxInlineBytes: options.maxInlineOutputBytes }
          : {}),
        emit: (event) => {
          const sanitized = sanitizeEvent(event);
          if (isTerminalEvent(sanitized)) {
            terminalEvent = sanitized;
            return;
          }
          if (sanitized.type === "node_log") {
            const log: WorkflowLogRecord = {
              runId: sanitized.runId,
              nodeId: sanitized.nodeId,
              level: sanitized.level,
              message: sanitized.message,
              ...(sanitized.data !== undefined ? { data: sanitized.data } : {}),
              timestamp: sanitized.timestamp,
            };
            store.appendLog(log);
          }
          publishEvent(sanitized);
        },
        onNodeTrace: (trace) => {
          store.appendTrace(sanitizeTrace(trace));
        },
        onCheckpoint: (checkpoint) => {
          persistCheckpoint(runId, checkpoint);
        },
      });
    } catch (error: unknown) {
      thrownError = error;
    }

    const finishedAt = nowIso();
    let status: WorkflowRunStatus;
    let errorStructured: WorkflowStructuredError | null;
    let output: WorkflowJsonValue | null = null;
    let durationMs = previousDurationMs;
    if (engineResult !== null) {
      status =
        engineResult.status === "completed"
          ? "completed"
          : engineResult.status === "failed"
            ? "failed"
            : engineResult.status === "cancelled"
              ? "cancelled"
              : "paused";
      errorStructured =
        engineResult.error !== null
          ? redactor.sanitizeStructuredError(engineResult.error)
          : null;
      output =
        engineResult.output !== null
          ? redactor.sanitizeJsonValue(engineResult.output)
          : null;
      durationMs += engineResult.durationMs;
    } else {
      const normalized = normalizeWorkflowError(thrownError, "INTERNAL_ERROR");
      errorStructured = redactor.sanitizeStructuredError(
        normalized.toStructured(),
      );
      status =
        normalized.code === "CANCELLED" || control.controller.signal.aborted
          ? "cancelled"
          : "failed";
      if (status === "cancelled") {
        errorStructured = {
          code: "CANCELLED",
          message: "Workflow run was cancelled.",
        };
      }
      durationMs += Math.max(0, nowMs() - segmentStartMs);
    }
    if (status === "failed" && errorStructured === null) {
      errorStructured = {
        code: "NODE_FAILED",
        message: "Workflow run failed.",
      };
    }
    const finishedAtValue = status === "paused" ? null : finishedAt;
    try {
      store.updateRun(runId, {
        status,
        updatedAt: finishedAt,
        finishedAt: finishedAtValue,
        durationMs,
        errorCode: errorStructured?.code ?? null,
        errorMessage: errorStructured?.message ?? null,
        errorJson:
          errorStructured !== null ? JSON.stringify(errorStructured) : null,
        outputJson: output !== null ? JSON.stringify(output) : null,
      });
      store.pruneLogs(runId, WORKFLOW_LIMITS.maxStoredLogsPerRun);
    } catch {
      // Preserve runtime teardown behavior if the store was disposed mid-run.
    }
    const finalRow = store.getRun(runId);
    const usage =
      finalRow !== undefined
        ? usageFromRunRow(finalRow)
        : { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 };
    if (terminalEvent === null) {
      const timestamp = finishedAt;
      if (status === "completed") {
        terminalEvent = {
          type: "run_completed",
          runId,
          workflowId: document.id,
          durationMs,
          usage,
          outputPreview: truncateWorkflowPreview(
            redactor.redactText(JSON.stringify(output)),
            WORKFLOW_LIMITS.maxEventPreviewChars,
          ),
          timestamp,
        };
      } else if (status === "failed") {
        terminalEvent = {
          type: "run_failed",
          runId,
          workflowId: document.id,
          durationMs,
          usage,
          error: errorStructured ?? {
            code: "NODE_FAILED",
            message: "Workflow run failed.",
          },
          timestamp,
        };
      } else if (status === "cancelled") {
        terminalEvent = {
          type: "run_cancelled",
          runId,
          workflowId: document.id,
          durationMs,
          usage,
          error: errorStructured ?? {
            code: "CANCELLED",
            message: "Workflow run was cancelled.",
          },
          timestamp,
        };
      } else {
        const checkpoint = store.getCheckpoint(runId)?.checkpoint;
        const completedCount = checkpoint
          ? Object.keys(checkpoint.completed).length
          : 0;
        terminalEvent = {
          type: "run_paused",
          runId,
          workflowId: document.id,
          completedCount,
          pendingCount: Math.max(0, document.nodes.length - completedCount),
          timestamp,
        };
      }
    }
    activeRuns.delete(runId);
    if (terminalEvent !== null) {
      triggerController.onRunTerminal(runId);
      publishEvent(terminalEvent);
    }
    control.resolveCompletion();
    try {
      await pruneInternal();
    } catch {
      // Retention pruning is best-effort and never invalidates persisted run state.
    }
  };

  const scheduleRun = (params: {
    readonly control: ActiveRunControl;
    readonly document: WorkflowDocument;
    readonly persistedDocumentSha256: string;
    readonly executionInputs: Readonly<Record<string, unknown>>;
    readonly seed: number;
    readonly previousDurationMs: number;
    readonly initialCheckpoint?: WorkflowExecutionCheckpoint;
    readonly bypassCacheNodeIds?: ReadonlySet<string>;
    readonly useCache: boolean;
  }): void => {
    setTimeout(() => {
      void executeRunInstance(params).catch(() => {
        // executeRunInstance catches engine failures; this guards teardown races.
        activeRuns.delete(params.control.runId);
        params.control.resolveCompletion();
      });
    }, 0);
  };

  const prepareDocumentAndInputs = async (
    request: WorkflowRunRequest,
  ): Promise<{
    readonly document: WorkflowDocument;
    readonly persistedDocumentJson: string;
    readonly persistedDocumentSha256: string;
    readonly executionInputs: Readonly<Record<string, unknown>>;
    readonly sanitizedInputsJson: string;
    readonly sanitizedVariablesJson: string;
    readonly resolvedPolicyJson: string;
    readonly seed: number;
    readonly bypassNodeIds: ReadonlySet<string>;
  }> => {
    if (
      typeof request !== "object" ||
      request === null ||
      Array.isArray(request)
    ) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "Workflow run request must be a plain object.",
      );
    }
    const validation = validateRawDocument(request.document, true);
    if (!validation.valid || validation.document === null) {
      const firstIssue = validation.issues[0];
      throw new WorkflowDocumentError(
        firstIssue?.code ?? "VALIDATION_ERROR",
        `Invalid .kvflow document: ${validation.errors[0] ?? "validation failed"}`,
        validation.errors,
      );
    }
    const document = validation.document;
    let executionInputs: Readonly<Record<string, WorkflowJsonValue>>;
    try {
      executionInputs = resolveWorkflowVariables(
        document.variables,
        request.inputs ?? {},
      );
    } catch (error: unknown) {
      const normalized = normalizeWorkflowError(error, "VALIDATION_ERROR");
      throw new WorkflowError(
        normalized.code,
        normalized.message,
        normalized.errors,
        { cause: error },
      );
    }
    const seed =
      request.seed === undefined ? 0 : normalizeWorkflowSeed(request.seed);
    const invalidateNodeIds = request.invalidateNodeIds ?? [];
    if (!Array.isArray(invalidateNodeIds)) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "invalidateNodeIds must be an array of node identifiers.",
      );
    }
    if (invalidateNodeIds.length > WORKFLOW_LIMITS.maxNestedNodes) {
      throw new WorkflowError(
        "LIMIT_EXCEEDED",
        `invalidateNodeIds must not exceed ${WORKFLOW_LIMITS.maxNestedNodes} entries.`,
      );
    }
    const bypassNodeIds = new Set<string>();
    for (const nodeId of invalidateNodeIds) {
      if (
        typeof nodeId !== "string" ||
        nodeId.length === 0 ||
        nodeId.length > WORKFLOW_LIMITS.maxIdLength
      ) {
        throw new WorkflowError(
          "INVALID_ID",
          "invalidateNodeIds entries must be non-empty bounded node identifiers.",
        );
      }
      bypassNodeIds.add(nodeId);
    }
    const sanitizedDocumentRaw = redactor.sanitizeJsonValue(
      document as unknown as WorkflowJsonValue,
    ) as unknown as WorkflowDocument;
    const persistedValidation = validateRawDocument(sanitizedDocumentRaw, true);
    if (!persistedValidation.valid || persistedValidation.document === null) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        `Workflow document cannot be persisted safely after redaction: ${persistedValidation.errors[0] ?? "validation failed"}`,
        persistedValidation.errors,
      );
    }
    const persistedDocument = persistedValidation.document;
    const persistedDocumentJson = serializeWorkflowDocument(persistedDocument);
    const persistedDocumentSha256 =
      await computeWorkflowDocumentSha256(persistedDocument);
    const rawInputsObject = (request.inputs ?? {}) as Readonly<
      Record<string, WorkflowJsonValue>
    >;
    const sanitizedInputs = redactor.sanitizeJsonValue(
      rawInputsObject as unknown as WorkflowJsonValue,
    );
    const sanitizedVariables = redactor.sanitizeJsonValue(
      executionInputs as unknown as WorkflowJsonValue,
    );
    const resolvedPolicy = resolveWorkflowRunPolicy(document.runPolicy);
    return {
      document,
      persistedDocumentJson,
      persistedDocumentSha256,
      executionInputs: rawInputsObject,
      sanitizedInputsJson: JSON.stringify(sanitizedInputs),
      sanitizedVariablesJson: JSON.stringify(sanitizedVariables),
      resolvedPolicyJson: JSON.stringify(resolvedPolicy),
      seed,
      bypassNodeIds,
    };
  };

  const prepareTriggerDocument = async (
    raw: unknown,
  ): Promise<{
    readonly document: WorkflowDocument;
    readonly persistedDocumentJson: string;
    readonly persistedDocumentSha256: string;
  }> => {
    const validation = validateRawDocument(raw, true);
    if (!validation.valid || validation.document === null) {
      const firstIssue = validation.issues[0];
      throw new WorkflowDocumentError(
        firstIssue?.code ?? "VALIDATION_ERROR",
        `Invalid .kvflow document: ${validation.errors[0] ?? "validation failed"}`,
        validation.errors,
      );
    }
    const sanitizedRaw = redactor.sanitizeJsonValue(
      validation.document as unknown as WorkflowJsonValue,
    ) as unknown as WorkflowDocument;
    const persistedValidation = validateRawDocument(sanitizedRaw, true);
    if (!persistedValidation.valid || persistedValidation.document === null) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        `Workflow document cannot be persisted safely after redaction: ${persistedValidation.errors[0] ?? "validation failed"}`,
        persistedValidation.errors,
      );
    }
    const persistedDocument = persistedValidation.document;
    const persistedDocumentJson = serializeWorkflowDocument(persistedDocument);
    const persistedDocumentSha256 =
      await computeWorkflowDocumentSha256(persistedDocument);
    return {
      document: persistedDocument,
      persistedDocumentJson,
      persistedDocumentSha256,
    };
  };

  let runtimeHandle: WorkflowRuntime | null = null;
  const triggerController = createWorkflowTriggerController({
    store,
    redactor,
    registry,
    policy: options.triggers ?? {},
    nowIso,
    nowMs,
    prepareDocument: prepareTriggerDocument,
    getRunStatus: (runId) =>
      runtimeHandle?.getRun(runId, { traceLimit: 0, logLimit: 0 })?.status ??
      null,
    cancelRun: async (runId) => {
      if (runtimeHandle === null) {
        return { cancelled: false, status: null };
      }
      const result = await runtimeHandle.cancel(runId);
      return { cancelled: result.cancelled, status: result.status };
    },
  });

  const startRunInternal = async (
    request: WorkflowRunRequest,
  ): Promise<WorkflowStartRunResult> => {
    if (disposed) {
      throw new WorkflowError("INVALID_STATE", "Workflow runtime is disposed.");
    }
    const prepared = await prepareDocumentAndInputs(request);
    const runId =
      options.createRunId !== undefined
        ? options.createRunId()
        : `wfrun-${randomUUID()}`;
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(runId)) {
      throw new WorkflowError(
        "INVALID_ID",
        "Generated workflow run id is invalid.",
      );
    }
    const startedAt = nowIso();
    store.insertRun({
      runId,
      workflowId: prepared.document.id,
      workflowName: redactor.redactText(prepared.document.name),
      documentSha256: prepared.persistedDocumentSha256,
      documentJson: prepared.persistedDocumentJson,
      engineVersion: prepared.document.engineVersion,
      status: "running",
      seed: prepared.seed,
      inputsJson: prepared.sanitizedInputsJson,
      variablesJson: prepared.sanitizedVariablesJson,
      policyJson: prepared.resolvedPolicyJson,
      startedAt,
      updatedAt: startedAt,
      metadataJson: "{}",
    });
    if (prepared.bypassNodeIds.size > 0) {
      store.deleteCacheEntriesByNodeIds([...prepared.bypassNodeIds]);
    }
    let resolveCompletion = (): void => undefined;
    const completion = new Promise<void>((resolve) => {
      resolveCompletion = resolve;
    });
    const control: ActiveRunControl = {
      runId,
      controller: new AbortController(),
      pauseRequested: false,
      completion,
      resolveCompletion,
    };
    activeRuns.set(runId, control);
    scheduleRun({
      control,
      document: prepared.document,
      persistedDocumentSha256: prepared.persistedDocumentSha256,
      executionInputs: prepared.executionInputs,
      seed: prepared.seed,
      previousDurationMs: 0,
      bypassCacheNodeIds: prepared.bypassNodeIds,
      useCache: request.useCache !== false,
    });
    return {
      runId,
      workflowId: prepared.document.id,
      status: "running",
      startedAt,
      seed: prepared.seed,
    };
  };

  const waitForRunInternal = async (
    runId: string,
    waitOptions: WorkflowWaitForRunOptions = {},
  ): Promise<WorkflowRunRecord> => {
    if (typeof runId !== "string" || runId.trim().length === 0) {
      throw new WorkflowError(
        "RUN_NOT_FOUND",
        "Workflow runId must be non-empty.",
      );
    }
    const active = activeRuns.get(runId);
    if (active !== undefined) {
      const timeoutMs = waitOptions.timeoutMs;
      if (timeoutMs !== undefined) {
        if (
          typeof timeoutMs !== "number" ||
          !Number.isFinite(timeoutMs) ||
          timeoutMs <= 0
        ) {
          throw new WorkflowError(
            "VALIDATION_ERROR",
            "waitForRun timeoutMs must be a positive finite number.",
          );
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            active.completion,
            new Promise<void>((_resolve, reject) => {
              timer = setTimeout(() => {
                reject(
                  new WorkflowError(
                    "TIMEOUT",
                    `Waiting for workflow run "${runId}" timed out after ${timeoutMs}ms.`,
                  ),
                );
              }, timeoutMs);
            }),
          ]);
        } finally {
          if (timer !== undefined) {
            clearTimeout(timer);
          }
        }
      } else {
        await active.completion;
      }
    }
    const record = getRunInternal(runId);
    if (record === null) {
      throw new WorkflowError(
        "RUN_NOT_FOUND",
        `Workflow run not found: "${runId}".`,
      );
    }
    return record;
  };

  const getRunInternal = (
    runId: string,
    getOptions: WorkflowGetRunOptions = {},
  ): WorkflowRunRecord | null => {
    const row = store.getRun(runId);
    if (row === undefined) {
      return null;
    }
    return buildRunRecord(row, getOptions.traceLimit, getOptions.logLimit);
  };

  const removeCheckpointEntriesForNodeIds = (
    document: WorkflowDocument,
    checkpoint: WorkflowExecutionCheckpoint,
    invalidated: ReadonlySet<string>,
  ): WorkflowExecutionCheckpoint => {
    if (invalidated.size === 0) {
      return checkpoint;
    }
    const descendants = new Set<string>(invalidated);
    let changed = true;
    while (changed) {
      changed = false;
      for (const edge of document.edges) {
        if (descendants.has(edge.source) && !descendants.has(edge.target)) {
          descendants.add(edge.target);
          changed = true;
        }
      }
    }
    const completed: Record<
      string,
      WorkflowExecutionCheckpoint["completed"][string]
    > = {};
    for (const [nodeId, entry] of Object.entries(checkpoint.completed)) {
      if (!descendants.has(nodeId)) {
        completed[nodeId] = entry;
      }
    }
    return { ...checkpoint, completed };
  };

  const resumeInternal = async (
    runId: string,
    request: Omit<WorkflowResumeRunRequest, "runId"> = {},
  ): Promise<WorkflowResumeRunResult> => {
    if (disposed) {
      throw new WorkflowError("INVALID_STATE", "Workflow runtime is disposed.");
    }
    if (typeof runId !== "string" || runId.trim().length === 0) {
      throw new WorkflowError(
        "RUN_NOT_FOUND",
        "Workflow runId must be non-empty.",
      );
    }
    if (activeRuns.has(runId)) {
      throw new WorkflowError(
        "INVALID_STATE",
        `Workflow run "${runId}" is currently active.`,
      );
    }
    const row = store.getRun(runId);
    if (row === undefined) {
      throw new WorkflowError(
        "RUN_NOT_FOUND",
        `Workflow run not found: "${runId}".`,
      );
    }
    const fromFailedNode = request.fromFailedNode === true;
    if (row.status === "paused") {
      // allowed
    } else if (row.status === "failed") {
      if (!fromFailedNode) {
        throw new WorkflowError(
          "INVALID_STATE",
          `Failed run "${runId}" requires resume with fromFailedNode: true.`,
        );
      }
    } else {
      throw new WorkflowError(
        "INVALID_STATE",
        `Workflow run "${runId}" cannot be resumed from status "${row.status}".`,
      );
    }
    const checkpointRecord = store.getCheckpoint(runId);
    if (checkpointRecord === null) {
      throw new WorkflowError(
        "CHECKPOINT_NOT_FOUND",
        `No checkpoint persisted for workflow run "${runId}".`,
      );
    }
    let document: WorkflowDocument;
    if (request.document !== undefined) {
      const validation = validateRawDocument(request.document, true);
      if (!validation.valid || validation.document === null) {
        const firstIssue = validation.issues[0];
        throw new WorkflowDocumentError(
          firstIssue?.code ?? "VALIDATION_ERROR",
          `Invalid .kvflow document: ${validation.errors[0] ?? "validation failed"}`,
          validation.errors,
        );
      }
      document = validation.document;
    } else {
      const validation = validateRawDocument(row.documentJson, true);
      if (!validation.valid || validation.document === null) {
        throw new WorkflowError(
          "INVALID_CHECKPOINT",
          `Persisted workflow document for run "${runId}" is no longer valid: ${validation.errors[0] ?? "validation failed"}`,
        );
      }
      document = validation.document;
    }
    if (document.id !== row.workflowId) {
      throw new WorkflowError(
        "INVALID_CHECKPOINT",
        `Document workflowId "${document.id}" does not match run workflowId "${row.workflowId}".`,
      );
    }
    const persistedDocumentSha256 =
      await computeWorkflowDocumentSha256(document);
    if (persistedDocumentSha256 !== row.documentSha256) {
      throw new WorkflowError(
        "INVALID_CHECKPOINT",
        "Workflow document digest does not match the persisted run document.",
      );
    }
    const invalidateNodeIds = request.invalidateNodeIds ?? [];
    if (!Array.isArray(invalidateNodeIds)) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "invalidateNodeIds must be an array.",
      );
    }
    const invalidated = new Set<string>();
    for (const nodeId of invalidateNodeIds) {
      if (typeof nodeId !== "string" || nodeId.length === 0) {
        throw new WorkflowError(
          "INVALID_ID",
          "invalidateNodeIds entries must be non-empty strings.",
        );
      }
      invalidated.add(nodeId);
    }
    if (fromFailedNode) {
      const traces = store.listTraces(runId);
      for (let index = traces.length - 1; index >= 0; index -= 1) {
        const trace = traces[index];
        if (trace !== undefined && trace.status === "failed") {
          const topLevelNodeId = trace.nodeId.split("/")[0] ?? trace.nodeId;
          invalidated.add(topLevelNodeId);
          break;
        }
      }
    }
    const checkpoint = removeCheckpointEntriesForNodeIds(
      document,
      checkpointRecord.checkpoint,
      invalidated,
    );
    if (invalidated.size > 0) {
      store.deleteCacheEntriesByNodeIds([...invalidated]);
    }
    const storedInputs = parseJsonObjectOrEmpty(row.inputsJson);
    const updatedAt = nowIso();
    store.updateRun(runId, {
      status: "running",
      updatedAt,
      finishedAt: null,
      errorCode: null,
      errorMessage: null,
      errorJson: null,
      outputJson: null,
    });
    let resolveCompletion = (): void => undefined;
    const completion = new Promise<void>((resolve) => {
      resolveCompletion = resolve;
    });
    const control: ActiveRunControl = {
      runId,
      controller: new AbortController(),
      pauseRequested: false,
      completion,
      resolveCompletion,
    };
    activeRuns.set(runId, control);
    scheduleRun({
      control,
      document,
      persistedDocumentSha256,
      executionInputs: storedInputs,
      seed: row.seed,
      previousDurationMs: row.durationMs,
      initialCheckpoint: checkpoint,
      bypassCacheNodeIds: invalidated,
      useCache: true,
    });
    return {
      runId,
      workflowId: document.id,
      status: "running",
      resumedFromFailedNode: fromFailedNode,
      startedAt: updatedAt,
    };
  };

  const runtime: WorkflowRuntime = {
    paths,
    nodeRegistry: registry,
    artifacts,
    triggers: triggerController,

    create(document: unknown): WorkflowDocument {
      const validation = validateRawDocument(document, false);
      if (!validation.valid || validation.document === null) {
        const firstIssue = validation.issues[0];
        throw new WorkflowDocumentError(
          firstIssue?.code ?? "INVALID_DOCUMENT",
          `Invalid .kvflow document: ${validation.errors[0] ?? "validation failed"}`,
          validation.errors,
        );
      }
      return validation.document;
    },

    validate(request: unknown): WorkflowValidateResult {
      const plainRequest =
        typeof request === "object" &&
        request !== null &&
        !Array.isArray(request)
          ? (request as Record<string, unknown>)
          : { document: request };
      const strict = plainRequest.requireRegisteredNodeTypes === true;
      const validation = validateRawDocument(plainRequest.document, strict);
      return {
        valid: validation.valid,
        errors: validation.errors,
        issues: validation.issues,
        warnings: validation.warnings,
        migrated: validation.migrated,
        document: validation.document,
      };
    },

    async run(request: WorkflowRunRequest): Promise<WorkflowStartRunResult> {
      return await startRunInternal(request);
    },

    async startRun(
      request: WorkflowRunRequest,
    ): Promise<WorkflowStartRunResult> {
      return await startRunInternal(request);
    },

    async runAndWait(request: WorkflowRunRequest): Promise<WorkflowRunRecord> {
      const started = await startRunInternal(request);
      return await waitForRunInternal(started.runId);
    },

    async waitForRun(
      runId: string,
      waitOptions: WorkflowWaitForRunOptions = {},
    ): Promise<WorkflowRunRecord> {
      return await waitForRunInternal(runId, waitOptions);
    },

    async cancel(runId: string): Promise<WorkflowCancelRunResult> {
      if (typeof runId !== "string" || runId.trim().length === 0) {
        throw new WorkflowError(
          "RUN_NOT_FOUND",
          "Workflow runId must be non-empty.",
        );
      }
      const active = activeRuns.get(runId);
      if (active !== undefined) {
        active.controller.abort();
        await active.completion;
        const record = getRunInternal(runId);
        if (record === null) {
          throw new WorkflowError(
            "RUN_NOT_FOUND",
            `Workflow run not found: "${runId}".`,
          );
        }
        return {
          runId,
          cancelled: record.status === "cancelled",
          status: record.status,
        };
      }
      const row = store.getRun(runId);
      if (row === undefined) {
        throw new WorkflowError(
          "RUN_NOT_FOUND",
          `Workflow run not found: "${runId}".`,
        );
      }
      if (row.status === "paused" || row.status === "running") {
        const updatedAt = nowIso();
        const error: WorkflowStructuredError = {
          code: "CANCELLED",
          message: "Workflow run was cancelled.",
        };
        store.updateRun(runId, {
          status: "cancelled",
          updatedAt,
          finishedAt: updatedAt,
          errorCode: error.code,
          errorMessage: error.message,
          errorJson: JSON.stringify(error),
          outputJson: null,
        });
        const updatedRow = store.getRun(runId);
        const usage =
          updatedRow !== undefined
            ? usageFromRunRow(updatedRow)
            : usageFromRunRow(row);
        const durationMs = updatedRow?.durationMs ?? row.durationMs;
        triggerController.onRunTerminal(runId);
        publishEvent(
          sanitizeEvent({
            type: "run_cancelled",
            runId,
            workflowId: row.workflowId,
            durationMs,
            usage,
            error,
            timestamp: updatedAt,
          }),
        );
        return { runId, cancelled: true, status: "cancelled" };
      }
      return { runId, cancelled: false, status: row.status };
    },

    async pause(runId: string): Promise<WorkflowPauseRunResult> {
      if (typeof runId !== "string" || runId.trim().length === 0) {
        throw new WorkflowError(
          "RUN_NOT_FOUND",
          "Workflow runId must be non-empty.",
        );
      }
      const active = activeRuns.get(runId);
      if (active === undefined) {
        const row = store.getRun(runId);
        if (row === undefined) {
          throw new WorkflowError(
            "RUN_NOT_FOUND",
            `Workflow run not found: "${runId}".`,
          );
        }
        return {
          runId,
          paused: row.status === "paused",
          status: row.status,
        };
      }
      active.pauseRequested = true;
      await active.completion;
      const record = getRunInternal(runId);
      if (record === null) {
        throw new WorkflowError(
          "RUN_NOT_FOUND",
          `Workflow run not found: "${runId}".`,
        );
      }
      return {
        runId,
        paused: record.status === "paused",
        status: record.status,
      };
    },

    async resume(runId, request = {}) {
      return await resumeInternal(runId, request);
    },

    getRun(
      runId: string,
      getOptions?: WorkflowGetRunOptions,
    ): WorkflowRunRecord | null {
      return getRunInternal(runId, getOptions);
    },

    listRuns(limit = 100): readonly WorkflowRunRecord[] {
      return store.listRuns(limit).map((row) => buildRunRecord(row));
    },

    subscribe(listener, subscribeOptions) {
      if (typeof listener !== "function") {
        throw new WorkflowError(
          "VALIDATION_ERROR",
          "Workflow event listener must be a function.",
        );
      }
      const filterRunId = subscribeOptions?.runId;
      const wrapped: WorkflowRuntimeEventListener = (event) => {
        if (filterRunId !== undefined && event.runId !== filterRunId) {
          return;
        }
        listener(event);
      };
      listeners.add(wrapped);
      return () => {
        listeners.delete(wrapped);
      };
    },

    invalidateCache(invalidateOptions = {}): number {
      if (invalidateOptions.all === true) {
        return store.clearCache();
      }
      const nodeIds = invalidateOptions.nodeIds ?? [];
      if (!Array.isArray(nodeIds)) {
        throw new WorkflowError(
          "VALIDATION_ERROR",
          "invalidateCache.nodeIds must be an array.",
        );
      }
      const validIds = nodeIds.filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      );
      return store.deleteCacheEntriesByNodeIds(validIds);
    },

    async readArtifact(ref: string): Promise<Uint8Array> {
      artifacts.resolveRef(ref);
      const sha256 = ref.split("/")[2] ?? "";
      return await artifacts.get(sha256);
    },

    async readArtifactText(ref: string): Promise<string> {
      artifacts.resolveRef(ref);
      return await artifacts.getTextByRef(ref);
    },

    async prune(): Promise<WorkflowRuntimePruneReport> {
      return await pruneInternal();
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      const disposedAt = nowIso();
      for (const control of activeRuns.values()) {
        control.pauseRequested = false;
        control.controller.abort();
        try {
          const row = store.getRun(control.runId);
          if (
            row !== undefined &&
            (row.status === "running" || row.status === "paused")
          ) {
            const error: WorkflowStructuredError = {
              code: "CANCELLED",
              message: "Workflow runtime disposed; run cancelled.",
            };
            store.updateRun(control.runId, {
              status: "cancelled",
              updatedAt: disposedAt,
              finishedAt: disposedAt,
              errorCode: error.code,
              errorMessage: error.message,
              errorJson: JSON.stringify(error),
              outputJson: null,
            });
          }
        } catch {
          // Best-effort cancellation state before store teardown.
        }
      }
      activeRuns.clear();
      listeners.clear();
      triggerController.dispose();
      try {
        store.close();
      } catch {
        // Ignore double-close errors on teardown.
      }
    },
  };
  runtimeHandle = runtime;
  await triggerController.start();
  return runtime;
}

function validateWorkflowDocumentWithRegistry(
  raw: unknown,
  registry: WorkflowNodeTypeRegistry,
  requireRegisteredNodeTypes: boolean,
  appliedMigrations: readonly string[],
): WorkflowValidationResult {
  return validateWorkflowDocument(raw, {
    registry,
    requireRegisteredNodeTypes,
    migrated: appliedMigrations.length > 0,
    warnings: appliedMigrations.map((id) => `applied migration: ${id}`),
  });
}
