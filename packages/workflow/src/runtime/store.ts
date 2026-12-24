import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  applyVaultMigrations,
  openSqliteAdapter,
  type SqliteAdapter,
  type SqliteDriverKind,
  type SqliteRow,
} from "@kveria/storage";
import { WorkflowError } from "../errors.ts";
import { WORKFLOW_LIMITS } from "../limits.ts";
import type {
  WorkflowArtifactReference,
  WorkflowCacheEntryInput,
  WorkflowExecutionCheckpoint,
  WorkflowJsonObject,
  WorkflowJsonValue,
  WorkflowLogLevel,
  WorkflowLogRecord,
  WorkflowNodeTrace,
  WorkflowNodeTraceStatus,
  WorkflowRunStatus,
  WorkflowStructuredError,
  WorkflowUsage,
} from "../types.ts";
import { WORKFLOW_DB_MIGRATIONS } from "./schema.ts";

/** Persisted workflow run row serialized for runtime reconstruction. */
export interface StoredWorkflowRun {
  readonly runId: string;
  readonly workflowId: string;
  readonly workflowName: string;
  readonly documentSha256: string;
  readonly documentJson: string;
  readonly engineVersion: number;
  readonly status: WorkflowRunStatus;
  readonly seed: number;
  readonly inputsJson: string;
  readonly variablesJson: string;
  readonly policyJson: string;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly finishedAt: string | null;
  readonly durationMs: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly totalTokens: number;
  readonly totalCostUsd: number;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly errorJson: string | null;
  readonly outputJson: string | null;
  readonly metadataJson: string;
}

/** Input row payload accepted when inserting a new workflow run. */
export interface StoredWorkflowRunInsert {
  readonly runId: string;
  readonly workflowId: string;
  readonly workflowName: string;
  readonly documentSha256: string;
  readonly documentJson: string;
  readonly engineVersion: number;
  readonly status: WorkflowRunStatus;
  readonly seed: number;
  readonly inputsJson: string;
  readonly variablesJson: string;
  readonly policyJson: string;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly metadataJson: string;
}

/** Mutable workflow run columns updated as execution progresses. */
export interface StoredWorkflowRunPatch {
  readonly status?: WorkflowRunStatus;
  readonly updatedAt?: string;
  readonly finishedAt?: string | null;
  readonly durationMs?: number;
  readonly errorCode?: string | null;
  readonly errorMessage?: string | null;
  readonly errorJson?: string | null;
  readonly outputJson?: string | null;
  readonly totals?: WorkflowUsage;
}

/** Persisted workflow trigger row reconstructed into public trigger records. */
export interface StoredWorkflowTrigger {
  readonly triggerId: string;
  readonly workflowId: string;
  readonly workflowName: string;
  readonly documentSha256: string;
  readonly documentJson: string;
  readonly kind: "schedule" | "file-watch" | "webhook";
  readonly name: string;
  readonly state: "active" | "paused" | "error";
  readonly configJson: string;
  readonly secretHash: string | null;
  readonly inputsJson: string;
  readonly maxConcurrency: number;
  readonly maxRunsPerMinute: number;
  readonly nextFireAtMs: number | null;
  readonly lastFiredAt: string | null;
  readonly lastErrorJson: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Input payload accepted when inserting a durable workflow trigger row. */
export interface StoredWorkflowTriggerInsert {
  readonly triggerId: string;
  readonly workflowId: string;
  readonly workflowName: string;
  readonly documentSha256: string;
  readonly documentJson: string;
  readonly kind: "schedule" | "file-watch" | "webhook";
  readonly name: string;
  readonly state: "active" | "paused" | "error";
  readonly configJson: string;
  readonly secretHash: string | null;
  readonly inputsJson: string;
  readonly maxConcurrency: number;
  readonly maxRunsPerMinute: number;
  readonly nextFireAtMs: number | null;
  readonly lastFiredAt: string | null;
  readonly lastErrorJson: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Mutable workflow trigger columns updated by lifecycle/runtime transitions. */
export interface StoredWorkflowTriggerPatch {
  readonly name?: string;
  readonly state?: "active" | "paused" | "error";
  readonly configJson?: string;
  readonly secretHash?: string | null;
  readonly inputsJson?: string;
  readonly maxConcurrency?: number;
  readonly maxRunsPerMinute?: number;
  readonly nextFireAtMs?: number | null;
  readonly lastFiredAt?: string | null;
  readonly lastErrorJson?: string | null;
  readonly updatedAt?: string;
}

/** Persisted trigger event row linking an invocation attempt to a workflow run. */
export interface StoredWorkflowTriggerEvent {
  readonly eventId: string;
  readonly triggerId: string;
  readonly kind: "schedule" | "file-watch" | "webhook";
  readonly idempotencyKey: string;
  readonly status:
    "started" | "failed" | "denied" | "throttled" | "rate_limited";
  readonly runId: string | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly detailJson: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Input payload accepted when inserting a deduplicated trigger event row. */
export interface StoredWorkflowTriggerEventInsert {
  readonly eventId: string;
  readonly triggerId: string;
  readonly kind: "schedule" | "file-watch" | "webhook";
  readonly idempotencyKey: string;
  readonly status:
    "started" | "failed" | "denied" | "throttled" | "rate_limited";
  readonly detailJson: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Cached output row returned by the durable workflow cache. */
export interface StoredWorkflowCacheEntry {
  readonly cacheKey: string;
  readonly outputs: Readonly<Record<string, WorkflowJsonValue>>;
  readonly artifacts: readonly WorkflowArtifactReference[];
  readonly createdAtMs: number;
  readonly ttlMs: number | null;
}

/** Options accepted by {@link openWorkflowStore}. */
export interface WorkflowStoreOptions {
  readonly filename: string;
  readonly driver?: SqliteDriverKind;
  readonly nowIso?: () => string;
  readonly nowMs?: () => number;
}

/** Options accepted by {@link WorkflowStore.pruneRuns}. */
export interface WorkflowPruneRunsOptions {
  readonly maxRuns: number;
  readonly cutoffIso?: string;
}

/** Durable SQLite store for workflow runs, traces, logs, checkpoints, cache, and artifact refs. */
export interface WorkflowStore {
  readonly adapter: SqliteAdapter;
  readonly filename: string;
  insertRun(input: StoredWorkflowRunInsert): void;
  updateRun(runId: string, patch: StoredWorkflowRunPatch): void;
  getRun(runId: string): StoredWorkflowRun | undefined;
  listRuns(limit?: number): readonly StoredWorkflowRun[];
  deleteRun(runId: string): boolean;
  appendTrace(trace: WorkflowNodeTrace): void;
  listTraces(runId: string, limit?: number): readonly WorkflowNodeTrace[];
  appendLog(log: WorkflowLogRecord): void;
  listLogs(runId: string, limit?: number): readonly WorkflowLogRecord[];
  pruneLogs(runId: string, maxLogs: number): number;
  saveCheckpoint(
    runId: string,
    checkpointJson: string,
    updatedAt: string,
  ): void;
  getCheckpoint(runId: string): {
    readonly checkpoint: WorkflowExecutionCheckpoint;
    readonly updatedAt: string;
  } | null;
  deleteCheckpoint(runId: string): void;
  getCacheEntry(
    cacheKey: string,
    nowMs: number,
  ): StoredWorkflowCacheEntry | null;
  putCacheEntry(entry: WorkflowCacheEntryInput): boolean;
  deleteCacheEntriesByNodeIds(nodeIds: readonly string[]): number;
  clearCache(): number;
  pruneCache(maxEntries: number, maxAgeMs: number): number;
  getReferencedArtifactHashes(): ReadonlySet<string>;
  pruneRuns(options: WorkflowPruneRunsOptions): readonly string[];
  insertTrigger(input: StoredWorkflowTriggerInsert): void;
  getTrigger(triggerId: string): StoredWorkflowTrigger | undefined;
  listTriggers(limit?: number): readonly StoredWorkflowTrigger[];
  updateTrigger(triggerId: string, patch: StoredWorkflowTriggerPatch): void;
  deleteTrigger(triggerId: string): boolean;
  insertTriggerEvent(input: StoredWorkflowTriggerEventInsert): boolean;
  updateTriggerEvent(
    eventId: string,
    patch: {
      readonly status?: StoredWorkflowTriggerEvent["status"];
      readonly runId?: string | null;
      readonly errorCode?: string | null;
      readonly errorMessage?: string | null;
      readonly updatedAt?: string;
    },
  ): void;
  listTriggerEvents(options?: {
    readonly triggerId?: string;
    readonly limit?: number;
  }): readonly StoredWorkflowTriggerEvent[];
  countTriggerEventsSince(triggerId: string, sinceIso: string): number;
  pruneTriggerEvents(options: {
    readonly cutoffIso?: string;
    readonly maxPerTrigger: number;
  }): number;
  close(): void;
}

function parseJsonSafe<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseJsonValue(
  raw: string | null | undefined,
): WorkflowJsonValue | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  try {
    return JSON.parse(raw) as WorkflowJsonValue;
  } catch {
    return null;
  }
}

function parseJsonObject(raw: string): WorkflowJsonObject {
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
    // Corrupt cache rows are treated as misses.
  }
  return {};
}

function mapRunRow(row: SqliteRow): StoredWorkflowRun {
  return {
    runId: String(row.run_id),
    workflowId: String(row.workflow_id),
    workflowName: String(row.workflow_name),
    documentSha256: String(row.document_sha256),
    documentJson: String(row.document_json),
    engineVersion: Number(row.engine_version),
    status: String(row.status) as WorkflowRunStatus,
    seed: Number(row.seed),
    inputsJson: String(row.inputs_json),
    variablesJson: String(row.variables_json),
    policyJson: String(row.policy_json),
    startedAt: String(row.started_at),
    updatedAt: String(row.updated_at),
    finishedAt:
      row.finished_at === null || row.finished_at === undefined
        ? null
        : String(row.finished_at),
    durationMs: Number(row.duration_ms),
    totalInputTokens: Number(row.total_input_tokens),
    totalOutputTokens: Number(row.total_output_tokens),
    totalTokens: Number(row.total_tokens),
    totalCostUsd: Number(row.total_cost_usd),
    errorCode:
      row.error_code === null || row.error_code === undefined
        ? null
        : String(row.error_code),
    errorMessage:
      row.error_message === null || row.error_message === undefined
        ? null
        : String(row.error_message),
    errorJson:
      row.error_json === null || row.error_json === undefined
        ? null
        : String(row.error_json),
    outputJson:
      row.output_json === null || row.output_json === undefined
        ? null
        : String(row.output_json),
    metadataJson: String(row.metadata_json),
  };
}

function mapTriggerRow(row: SqliteRow): StoredWorkflowTrigger {
  return {
    triggerId: String(row.trigger_id),
    workflowId: String(row.workflow_id),
    workflowName: String(row.workflow_name),
    documentSha256: String(row.document_sha256),
    documentJson: String(row.document_json),
    kind: String(row.kind) as StoredWorkflowTrigger["kind"],
    name: String(row.name),
    state: String(row.state) as StoredWorkflowTrigger["state"],
    configJson: String(row.config_json),
    secretHash:
      row.secret_hash === null || row.secret_hash === undefined
        ? null
        : String(row.secret_hash),
    inputsJson: String(row.inputs_json),
    maxConcurrency: Number(row.max_concurrency),
    maxRunsPerMinute: Number(row.max_runs_per_minute),
    nextFireAtMs:
      row.next_fire_at_ms === null || row.next_fire_at_ms === undefined
        ? null
        : Number(row.next_fire_at_ms),
    lastFiredAt:
      row.last_fired_at === null || row.last_fired_at === undefined
        ? null
        : String(row.last_fired_at),
    lastErrorJson:
      row.last_error_json === null || row.last_error_json === undefined
        ? null
        : String(row.last_error_json),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapTriggerEventRow(row: SqliteRow): StoredWorkflowTriggerEvent {
  return {
    eventId: String(row.event_id),
    triggerId: String(row.trigger_id),
    kind: String(row.kind) as StoredWorkflowTriggerEvent["kind"],
    idempotencyKey: String(row.idempotency_key),
    status: String(row.status) as StoredWorkflowTriggerEvent["status"],
    runId:
      row.run_id === null || row.run_id === undefined
        ? null
        : String(row.run_id),
    errorCode:
      row.error_code === null || row.error_code === undefined
        ? null
        : String(row.error_code),
    errorMessage:
      row.error_message === null || row.error_message === undefined
        ? null
        : String(row.error_message),
    detailJson: String(row.detail_json ?? "{}"),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapTraceRow(row: SqliteRow): WorkflowNodeTrace {
  const errorJson =
    row.error_json === null || row.error_json === undefined
      ? null
      : String(row.error_json);
  const error =
    errorJson !== null
      ? (parseJsonSafe<WorkflowStructuredError | null>(errorJson, null) ??
        undefined)
      : undefined;
  return {
    runId: String(row.run_id),
    nodeId: String(row.node_id),
    nodeType: String(row.node_type),
    nodeTypeVersion: Number(row.node_type_version),
    status: String(row.status) as WorkflowNodeTraceStatus,
    attempts: Number(row.attempts),
    cacheHit: Number(row.cache_hit) === 1,
    startedAt: String(row.started_at),
    finishedAt: String(row.finished_at),
    durationMs: Number(row.duration_ms),
    usage: {
      inputTokens: Number(row.input_tokens),
      outputTokens: Number(row.output_tokens),
      totalTokens: Number(row.total_tokens),
      costUsd: Number(row.cost_usd ?? 0),
    },
    ...(row.input_preview !== null && row.input_preview !== undefined
      ? { inputPreview: String(row.input_preview) }
      : {}),
    outputPreview: String(row.output_preview),
    artifacts: parseJsonSafe<WorkflowArtifactReference[]>(
      String(row.artifacts_json ?? "[]"),
      [],
    ),
    ...(error !== undefined && error !== null ? { error } : {}),
  };
}

function mapLogRow(row: SqliteRow): WorkflowLogRecord {
  const nodeId =
    row.node_id === null || row.node_id === undefined
      ? undefined
      : String(row.node_id);
  const data = parseJsonValue(
    row.data_json === null || row.data_json === undefined
      ? null
      : String(row.data_json),
  );
  return {
    runId: String(row.run_id),
    ...(nodeId !== undefined ? { nodeId } : {}),
    level: String(row.level) as WorkflowLogLevel,
    message: String(row.message),
    ...(data !== null ? { data } : {}),
    timestamp: String(row.timestamp),
  };
}

/**
 * Opens (creating if absent) the durable workflow SQLite database under XDG
 * state, applies schema migrations, enables foreign keys/WAL, and returns a
 * synchronous typed store handle.
 *
 * @param options Database filename, optional driver, and optional clocks.
 * @returns Initialized durable `WorkflowStore`.
 */
export async function openWorkflowStore(
  options: WorkflowStoreOptions,
): Promise<WorkflowStore> {
  const filename = options.filename.trim();
  if (filename.length === 0 || filename.includes("\0")) {
    throw new WorkflowError(
      "VALIDATION_ERROR",
      "Workflow store filename must be non-empty.",
    );
  }
  if (filename !== ":memory:") {
    mkdirSync(dirname(filename), { recursive: true });
  }
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const nowMs = options.nowMs ?? (() => Date.now());
  const adapter = await openSqliteAdapter({
    filename,
    ...(options.driver !== undefined ? { driver: options.driver } : {}),
  });
  try {
    adapter.pragma("foreign_keys = ON");
    adapter.pragma("journal_mode = WAL");
    applyVaultMigrations(adapter, WORKFLOW_DB_MIGRATIONS, nowIso);
  } catch (error: unknown) {
    try {
      adapter.close();
    } catch {
      // Preserve the initialization error.
    }
    throw error;
  }

  const getRun = (runId: string): StoredWorkflowRun | undefined => {
    const row = adapter
      .prepare("SELECT * FROM workflow_runs WHERE run_id = ?")
      .get(runId);
    return row === undefined ? undefined : mapRunRow(row);
  };

  const updateRun = (runId: string, patch: StoredWorkflowRunPatch): void => {
    const assignments: string[] = [];
    const values: Array<string | number | null> = [];
    const push = (column: string, value: string | number | null): void => {
      assignments.push(`${column} = ?`);
      values.push(value);
    };
    if (patch.status !== undefined) {
      push("status", patch.status);
    }
    if (patch.updatedAt !== undefined) {
      push("updated_at", patch.updatedAt);
    }
    if (patch.finishedAt !== undefined) {
      push("finished_at", patch.finishedAt);
    }
    if (patch.durationMs !== undefined) {
      push("duration_ms", patch.durationMs);
    }
    if (patch.errorCode !== undefined) {
      push("error_code", patch.errorCode);
    }
    if (patch.errorMessage !== undefined) {
      push("error_message", patch.errorMessage);
    }
    if (patch.errorJson !== undefined) {
      push("error_json", patch.errorJson);
    }
    if (patch.outputJson !== undefined) {
      push("output_json", patch.outputJson);
    }
    if (patch.totals !== undefined) {
      push("total_input_tokens", patch.totals.inputTokens);
      push("total_output_tokens", patch.totals.outputTokens);
      push("total_tokens", patch.totals.totalTokens);
      push("total_cost_usd", patch.totals.costUsd);
    }
    if (assignments.length === 0) {
      return;
    }
    values.push(runId);
    adapter
      .prepare(
        `UPDATE workflow_runs SET ${assignments.join(", ")} WHERE run_id = ?`,
      )
      .run(...values);
  };

  const registerArtifactRefs = (
    runId: string,
    nodeId: string,
    artifacts: readonly WorkflowArtifactReference[],
    createdAt: string,
  ): void => {
    const insertArtifact = adapter.prepare(
      `INSERT INTO workflow_artifacts
        (sha256, ref, byte_length, mime_type, created_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(sha256) DO UPDATE SET last_used_at = excluded.last_used_at`,
    );
    const insertRef = adapter.prepare(
      `INSERT INTO workflow_artifact_refs
        (run_id, node_id, artifact_sha256, ref, byte_length, mime_type, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(run_id, node_id, artifact_sha256) DO UPDATE SET
         ref = excluded.ref,
         byte_length = excluded.byte_length,
         mime_type = excluded.mime_type,
         created_at = excluded.created_at`,
    );
    for (const artifact of artifacts) {
      insertArtifact.run(
        artifact.sha256,
        artifact.ref,
        artifact.byteLength,
        artifact.mimeType,
        createdAt,
        createdAt,
      );
      insertRef.run(
        runId,
        nodeId,
        artifact.sha256,
        artifact.ref,
        artifact.byteLength,
        artifact.mimeType,
        createdAt,
      );
    }
  };

  const recomputeTotals = (runId: string, updatedAt: string): void => {
    const row = adapter
      .prepare(
        `SELECT
           COALESCE(SUM(input_tokens), 0) AS input_tokens,
           COALESCE(SUM(output_tokens), 0) AS output_tokens,
           COALESCE(SUM(total_tokens), 0) AS total_tokens,
           COALESCE(SUM(cost_usd), 0) AS cost_usd
         FROM workflow_node_traces
         WHERE run_id = ?`,
      )
      .get(runId);
    if (row === undefined) {
      return;
    }
    adapter
      .prepare(
        `UPDATE workflow_runs
         SET total_input_tokens = ?, total_output_tokens = ?, total_tokens = ?, total_cost_usd = ?, updated_at = ?
         WHERE run_id = ?`,
      )
      .run(
        Number(row.input_tokens ?? 0),
        Number(row.output_tokens ?? 0),
        Number(row.total_tokens ?? 0),
        Number(row.cost_usd ?? 0),
        updatedAt,
        runId,
      );
  };

  return {
    adapter,
    filename,

    insertRun(input: StoredWorkflowRunInsert): void {
      adapter
        .prepare(
          `INSERT INTO workflow_runs (
             run_id, workflow_id, workflow_name, document_sha256, document_json,
             engine_version, status, seed, inputs_json, variables_json, policy_json,
             started_at, updated_at, metadata_json
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.runId,
          input.workflowId,
          input.workflowName,
          input.documentSha256,
          input.documentJson,
          input.engineVersion,
          input.status,
          input.seed,
          input.inputsJson,
          input.variablesJson,
          input.policyJson,
          input.startedAt,
          input.updatedAt,
          input.metadataJson,
        );
    },

    updateRun,

    getRun,

    listRuns(limit = 100): readonly StoredWorkflowRun[] {
      const safeLimit =
        Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 100;
      return adapter
        .prepare(
          `SELECT * FROM workflow_runs ORDER BY started_at DESC, run_id DESC LIMIT ?`,
        )
        .all(safeLimit)
        .map(mapRunRow);
    },

    deleteRun(runId: string): boolean {
      const result = adapter
        .prepare("DELETE FROM workflow_runs WHERE run_id = ?")
        .run(runId);
      if (result.changes > 0) {
        adapter
          .prepare(
            "DELETE FROM workflow_artifacts WHERE sha256 NOT IN (SELECT DISTINCT artifact_sha256 FROM workflow_artifact_refs)",
          )
          .run();
      }
      return result.changes > 0;
    },

    appendTrace(trace: WorkflowNodeTrace): void {
      adapter
        .prepare(
          `INSERT INTO workflow_node_traces (
             run_id, node_id, node_type, node_type_version, status, attempts, cache_hit,
             started_at, finished_at, duration_ms, input_tokens, output_tokens, total_tokens,
             cost_usd, input_preview, output_preview, artifacts_json, error_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          trace.runId,
          trace.nodeId,
          trace.nodeType,
          trace.nodeTypeVersion,
          trace.status,
          trace.attempts,
          trace.cacheHit ? 1 : 0,
          trace.startedAt,
          trace.finishedAt,
          trace.durationMs,
          trace.usage.inputTokens,
          trace.usage.outputTokens,
          trace.usage.totalTokens,
          trace.usage.costUsd,
          trace.inputPreview ?? "",
          trace.outputPreview,
          JSON.stringify(trace.artifacts),
          trace.error !== undefined ? JSON.stringify(trace.error) : null,
          trace.finishedAt,
        );
      if (trace.artifacts.length > 0) {
        registerArtifactRefs(
          trace.runId,
          trace.nodeId,
          trace.artifacts,
          trace.finishedAt,
        );
      }
      recomputeTotals(trace.runId, trace.finishedAt);
    },

    listTraces(runId: string, limit?: number): readonly WorkflowNodeTrace[] {
      if (limit !== undefined) {
        if (!Number.isInteger(limit) || limit <= 0) {
          return [];
        }
        const rows = adapter
          .prepare(
            `SELECT * FROM workflow_node_traces WHERE run_id = ? ORDER BY id DESC LIMIT ?`,
          )
          .all(runId, Math.min(limit, WORKFLOW_LIMITS.maxStoredTracesPerRun))
          .map(mapTraceRow)
          .reverse();
        return rows;
      }
      return adapter
        .prepare(
          `SELECT * FROM workflow_node_traces WHERE run_id = ? ORDER BY id ASC`,
        )
        .all(runId)
        .map(mapTraceRow);
    },

    appendLog(log: WorkflowLogRecord): void {
      adapter
        .prepare(
          `INSERT INTO workflow_logs (run_id, node_id, level, message, data_json, timestamp)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          log.runId,
          log.nodeId ?? null,
          log.level,
          log.message,
          log.data !== undefined ? JSON.stringify(log.data) : null,
          log.timestamp,
        );
    },

    listLogs(runId: string, limit?: number): readonly WorkflowLogRecord[] {
      if (limit !== undefined) {
        if (!Number.isInteger(limit) || limit <= 0) {
          return [];
        }
        return adapter
          .prepare(
            `SELECT * FROM workflow_logs WHERE run_id = ? ORDER BY id DESC LIMIT ?`,
          )
          .all(runId, Math.min(limit, WORKFLOW_LIMITS.maxStoredLogsPerRun))
          .map(mapLogRow)
          .reverse();
      }
      return adapter
        .prepare(`SELECT * FROM workflow_logs WHERE run_id = ? ORDER BY id ASC`)
        .all(runId)
        .map(mapLogRow);
    },

    pruneLogs(runId: string, maxLogs: number): number {
      if (!Number.isInteger(maxLogs) || maxLogs < 0) {
        return 0;
      }
      const result = adapter
        .prepare(
          `DELETE FROM workflow_logs
           WHERE run_id = ?
             AND id NOT IN (
               SELECT id FROM workflow_logs WHERE run_id = ? ORDER BY id DESC LIMIT ?
             )`,
        )
        .run(runId, runId, maxLogs);
      return result.changes;
    },

    saveCheckpoint(runId, checkpointJson, updatedAt): void {
      adapter
        .prepare(
          `INSERT INTO workflow_checkpoints (run_id, checkpoint_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(run_id) DO UPDATE SET
             checkpoint_json = excluded.checkpoint_json,
             updated_at = excluded.updated_at`,
        )
        .run(runId, checkpointJson, updatedAt);
    },

    getCheckpoint(runId) {
      const row = adapter
        .prepare(
          "SELECT checkpoint_json, updated_at FROM workflow_checkpoints WHERE run_id = ?",
        )
        .get(runId);
      if (row === undefined) {
        return null;
      }
      const parsed = parseJsonSafe<WorkflowExecutionCheckpoint | null>(
        String(row.checkpoint_json),
        null,
      );
      if (
        parsed === null ||
        typeof parsed !== "object" ||
        parsed.checkpointVersion !== 1
      ) {
        return null;
      }
      return {
        checkpoint: parsed,
        updatedAt: String(row.updated_at),
      };
    },

    deleteCheckpoint(runId: string): void {
      adapter
        .prepare("DELETE FROM workflow_checkpoints WHERE run_id = ?")
        .run(runId);
    },

    getCacheEntry(
      cacheKey: string,
      nowMsValue: number,
    ): StoredWorkflowCacheEntry | null {
      const row = adapter
        .prepare("SELECT * FROM workflow_cache_entries WHERE cache_key = ?")
        .get(cacheKey);
      if (row === undefined) {
        return null;
      }
      const createdAtMs = Number(row.created_at_ms);
      const ttlRaw = row.ttl_ms;
      const ttlMs =
        ttlRaw === null || ttlRaw === undefined ? null : Number(ttlRaw);
      if (
        ttlMs !== null &&
        Number.isFinite(ttlMs) &&
        createdAtMs + ttlMs <= nowMsValue
      ) {
        adapter
          .prepare("DELETE FROM workflow_cache_entries WHERE cache_key = ?")
          .run(cacheKey);
        return null;
      }
      const artifacts = parseJsonSafe<WorkflowArtifactReference[]>(
        String(row.artifacts_json ?? "[]"),
        [],
      );
      const outputs = parseJsonObject(String(row.output_json));
      if (Object.keys(outputs).length === 0) {
        const raw = String(row.output_json);
        if (raw.trim() !== "{}") {
          return null;
        }
      }
      adapter
        .prepare(
          "UPDATE workflow_cache_entries SET last_used_at = ?, hits = hits + 1 WHERE cache_key = ?",
        )
        .run(new Date(nowMsValue).toISOString(), cacheKey);
      return {
        cacheKey,
        outputs,
        artifacts,
        createdAtMs,
        ttlMs,
      };
    },

    putCacheEntry(entry: WorkflowCacheEntryInput): boolean {
      const outputJson = JSON.stringify(entry.outputs);
      if (
        typeof outputJson !== "string" ||
        outputJson.length > WORKFLOW_LIMITS.maxCacheEntryBytes ||
        new TextEncoder().encode(outputJson).byteLength >
          WORKFLOW_LIMITS.maxCacheEntryBytes
      ) {
        return false;
      }
      const createdAt = nowIso();
      const createdAtMs = entry.createdAtMs ?? nowMs();
      adapter
        .prepare(
          `INSERT INTO workflow_cache_entries (
             cache_key, node_type, node_type_version, node_id, config_hash, input_hash,
             output_json, artifacts_json, ttl_ms, created_at, created_at_ms, last_used_at, hits
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
           ON CONFLICT(cache_key) DO UPDATE SET
             node_type = excluded.node_type,
             node_type_version = excluded.node_type_version,
             node_id = excluded.node_id,
             config_hash = excluded.config_hash,
             input_hash = excluded.input_hash,
             output_json = excluded.output_json,
             artifacts_json = excluded.artifacts_json,
             ttl_ms = excluded.ttl_ms,
             created_at = excluded.created_at,
             created_at_ms = excluded.created_at_ms,
             last_used_at = excluded.last_used_at,
             hits = 0`,
        )
        .run(
          entry.cacheKey,
          entry.nodeType,
          entry.nodeTypeVersion,
          entry.nodeId,
          entry.configHash,
          entry.inputHash,
          outputJson,
          JSON.stringify(entry.artifacts ?? []),
          entry.ttlMs ?? null,
          createdAt,
          createdAtMs,
          createdAt,
        );
      return true;
    },

    deleteCacheEntriesByNodeIds(nodeIds: readonly string[]): number {
      const unique = [
        ...new Set(
          nodeIds.filter((id) => typeof id === "string" && id.length > 0),
        ),
      ];
      if (unique.length === 0) {
        return 0;
      }
      let deleted = 0;
      const chunkSize = 256;
      for (let start = 0; start < unique.length; start += chunkSize) {
        const chunk = unique.slice(start, start + chunkSize);
        const placeholders = chunk.map(() => "?").join(", ");
        const result = adapter
          .prepare(
            `DELETE FROM workflow_cache_entries WHERE node_id IN (${placeholders})`,
          )
          .run(...chunk);
        deleted += result.changes;
      }
      return deleted;
    },

    clearCache(): number {
      const result = adapter
        .prepare("DELETE FROM workflow_cache_entries")
        .run();
      return result.changes;
    },

    pruneCache(maxEntries: number, maxAgeMs: number): number {
      const safeMaxEntries =
        Number.isInteger(maxEntries) && maxEntries >= 0
          ? maxEntries
          : WORKFLOW_LIMITS.maxCacheEntries;
      const safeMaxAgeMs =
        Number.isFinite(maxAgeMs) && maxAgeMs >= 0
          ? maxAgeMs
          : WORKFLOW_LIMITS.maxCacheTtlMs;
      const now = nowMs();
      const expiryResult = adapter
        .prepare(
          `DELETE FROM workflow_cache_entries
           WHERE (ttl_ms IS NOT NULL AND created_at_ms + ttl_ms <= ?)
              OR created_at_ms < ?`,
        )
        .run(now, now - safeMaxAgeMs);
      const countRow = adapter
        .prepare("SELECT COUNT(*) AS count FROM workflow_cache_entries")
        .get();
      const count = Number(countRow?.count ?? 0);
      let deleted = expiryResult.changes;
      if (count > safeMaxEntries) {
        const overflow = count - safeMaxEntries;
        const evictResult = adapter
          .prepare(
            `DELETE FROM workflow_cache_entries
             WHERE cache_key IN (
               SELECT cache_key FROM workflow_cache_entries
               ORDER BY last_used_at ASC, created_at_ms ASC
               LIMIT ?
             )`,
          )
          .run(overflow);
        deleted += evictResult.changes;
      }
      return deleted;
    },

    getReferencedArtifactHashes(): ReadonlySet<string> {
      const rows = adapter
        .prepare("SELECT DISTINCT artifact_sha256 FROM workflow_artifact_refs")
        .all();
      return new Set(rows.map((row) => String(row.artifact_sha256)));
    },

    pruneRuns(options: WorkflowPruneRunsOptions): readonly string[] {
      const rows = adapter
        .prepare(
          `SELECT run_id, updated_at FROM workflow_runs
           WHERE status IN ('completed', 'failed', 'cancelled')
           ORDER BY updated_at ASC, run_id ASC`,
        )
        .all();
      const toDelete: string[] = [];
      const maxRuns =
        Number.isInteger(options.maxRuns) && options.maxRuns >= 0
          ? options.maxRuns
          : WORKFLOW_LIMITS.maxStoredRuns;
      const cutoff = options.cutoffIso;
      let remaining = rows.length;
      for (const row of rows) {
        const runId = String(row.run_id);
        const updatedAt = String(row.updated_at);
        const aged = cutoff !== undefined && updatedAt < cutoff;
        const overLimit = remaining > maxRuns;
        if (aged || overLimit) {
          toDelete.push(runId);
          remaining -= 1;
        }
      }
      if (toDelete.length > 0) {
        const deleteStmt = adapter.prepare(
          "DELETE FROM workflow_runs WHERE run_id = ?",
        );
        adapter.transaction(() => {
          for (const runId of toDelete) {
            deleteStmt.run(runId);
          }
          adapter
            .prepare(
              "DELETE FROM workflow_artifacts WHERE sha256 NOT IN (SELECT DISTINCT artifact_sha256 FROM workflow_artifact_refs)",
            )
            .run();
        });
      }
      return toDelete;
    },

    insertTrigger(input: StoredWorkflowTriggerInsert): void {
      adapter
        .prepare(
          `INSERT INTO workflow_triggers (
             trigger_id, workflow_id, workflow_name, document_sha256, document_json,
             kind, name, state, config_json, secret_hash, inputs_json,
             max_concurrency, max_runs_per_minute, next_fire_at_ms, last_fired_at,
             last_error_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.triggerId,
          input.workflowId,
          input.workflowName,
          input.documentSha256,
          input.documentJson,
          input.kind,
          input.name,
          input.state,
          input.configJson,
          input.secretHash,
          input.inputsJson,
          input.maxConcurrency,
          input.maxRunsPerMinute,
          input.nextFireAtMs,
          input.lastFiredAt,
          input.lastErrorJson,
          input.createdAt,
          input.updatedAt,
        );
    },

    getTrigger(triggerId: string): StoredWorkflowTrigger | undefined {
      const row = adapter
        .prepare("SELECT * FROM workflow_triggers WHERE trigger_id = ?")
        .get(triggerId);
      return row === undefined ? undefined : mapTriggerRow(row);
    },

    listTriggers(limit = 128): readonly StoredWorkflowTrigger[] {
      const safeLimit =
        Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 128;
      return adapter
        .prepare(
          `SELECT * FROM workflow_triggers ORDER BY created_at ASC, trigger_id ASC LIMIT ?`,
        )
        .all(safeLimit)
        .map(mapTriggerRow);
    },

    updateTrigger(triggerId: string, patch: StoredWorkflowTriggerPatch): void {
      const assignments: string[] = [];
      const values: Array<string | number | null> = [];
      const push = (column: string, value: string | number | null): void => {
        assignments.push(`${column} = ?`);
        values.push(value);
      };
      if (patch.name !== undefined) {
        push("name", patch.name);
      }
      if (patch.state !== undefined) {
        push("state", patch.state);
      }
      if (patch.configJson !== undefined) {
        push("config_json", patch.configJson);
      }
      if (patch.secretHash !== undefined) {
        push("secret_hash", patch.secretHash);
      }
      if (patch.inputsJson !== undefined) {
        push("inputs_json", patch.inputsJson);
      }
      if (patch.maxConcurrency !== undefined) {
        push("max_concurrency", patch.maxConcurrency);
      }
      if (patch.maxRunsPerMinute !== undefined) {
        push("max_runs_per_minute", patch.maxRunsPerMinute);
      }
      if (patch.nextFireAtMs !== undefined) {
        push("next_fire_at_ms", patch.nextFireAtMs);
      }
      if (patch.lastFiredAt !== undefined) {
        push("last_fired_at", patch.lastFiredAt);
      }
      if (patch.lastErrorJson !== undefined) {
        push("last_error_json", patch.lastErrorJson);
      }
      if (patch.updatedAt !== undefined) {
        push("updated_at", patch.updatedAt);
      }
      if (assignments.length === 0) {
        return;
      }
      values.push(triggerId);
      adapter
        .prepare(
          `UPDATE workflow_triggers SET ${assignments.join(", ")} WHERE trigger_id = ?`,
        )
        .run(...values);
    },

    deleteTrigger(triggerId: string): boolean {
      const result = adapter
        .prepare("DELETE FROM workflow_triggers WHERE trigger_id = ?")
        .run(triggerId);
      return result.changes > 0;
    },

    insertTriggerEvent(input: StoredWorkflowTriggerEventInsert): boolean {
      const result = adapter
        .prepare(
          `INSERT OR IGNORE INTO workflow_trigger_events (
             event_id, trigger_id, kind, idempotency_key, status,
             detail_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.eventId,
          input.triggerId,
          input.kind,
          input.idempotencyKey,
          input.status,
          input.detailJson,
          input.createdAt,
          input.updatedAt,
        );
      return result.changes > 0;
    },

    updateTriggerEvent(
      eventId: string,
      patch: {
        readonly status?: StoredWorkflowTriggerEvent["status"];
        readonly runId?: string | null;
        readonly errorCode?: string | null;
        readonly errorMessage?: string | null;
        readonly updatedAt?: string;
      },
    ): void {
      const assignments: string[] = [];
      const values: Array<string | null> = [];
      if (patch.status !== undefined) {
        assignments.push("status = ?");
        values.push(patch.status);
      }
      if (patch.runId !== undefined) {
        assignments.push("run_id = ?");
        values.push(patch.runId);
      }
      if (patch.errorCode !== undefined) {
        assignments.push("error_code = ?");
        values.push(patch.errorCode);
      }
      if (patch.errorMessage !== undefined) {
        assignments.push("error_message = ?");
        values.push(patch.errorMessage);
      }
      if (patch.updatedAt !== undefined) {
        assignments.push("updated_at = ?");
        values.push(patch.updatedAt);
      }
      if (assignments.length === 0) {
        return;
      }
      values.push(eventId);
      adapter
        .prepare(
          `UPDATE workflow_trigger_events SET ${assignments.join(", ")} WHERE event_id = ?`,
        )
        .run(...values);
    },

    listTriggerEvents(options = {}): readonly StoredWorkflowTriggerEvent[] {
      const safeLimit =
        options.limit !== undefined &&
        Number.isInteger(options.limit) &&
        options.limit > 0
          ? Math.min(options.limit, 500)
          : 100;
      if (options.triggerId !== undefined) {
        return adapter
          .prepare(
            `SELECT * FROM workflow_trigger_events WHERE trigger_id = ?
             ORDER BY created_at DESC, event_id DESC LIMIT ?`,
          )
          .all(options.triggerId, safeLimit)
          .map(mapTriggerEventRow);
      }
      return adapter
        .prepare(
          `SELECT * FROM workflow_trigger_events
           ORDER BY created_at DESC, event_id DESC LIMIT ?`,
        )
        .all(safeLimit)
        .map(mapTriggerEventRow);
    },

    countTriggerEventsSince(triggerId: string, sinceIso: string): number {
      const row = adapter
        .prepare(
          `SELECT COUNT(*) AS count FROM workflow_trigger_events
           WHERE trigger_id = ? AND created_at >= ? AND status = 'started'`,
        )
        .get(triggerId, sinceIso);
      return Number(row?.count ?? 0);
    },

    pruneTriggerEvents(options: {
      readonly cutoffIso?: string;
      readonly maxPerTrigger: number;
    }): number {
      let deleted = 0;
      if (options.cutoffIso !== undefined) {
        const aged = adapter
          .prepare("DELETE FROM workflow_trigger_events WHERE created_at < ?")
          .run(options.cutoffIso);
        deleted += aged.changes;
      }
      const safeMax =
        Number.isInteger(options.maxPerTrigger) && options.maxPerTrigger >= 0
          ? options.maxPerTrigger
          : 200;
      const triggerRows = adapter
        .prepare("SELECT DISTINCT trigger_id FROM workflow_trigger_events")
        .all();
      for (const row of triggerRows) {
        const triggerId = String(row.trigger_id);
        const overflow = adapter
          .prepare(
            `DELETE FROM workflow_trigger_events
             WHERE trigger_id = ?
               AND event_id NOT IN (
                 SELECT event_id FROM workflow_trigger_events
                 WHERE trigger_id = ?
                 ORDER BY created_at DESC, event_id DESC LIMIT ?
               )`,
          )
          .run(triggerId, triggerId, safeMax);
        deleted += overflow.changes;
      }
      return deleted;
    },

    close(): void {
      adapter.close();
    },
  };
}

/**
 * Rehydrates a JSON object/array payload from a stored run row with a fallback.
 *
 * @param raw Stored JSON text or null.
 * @param fallback Value returned when absent or malformed.
 * @returns Parsed JSON value or fallback.
 */
export function parseStoredWorkflowJson<T>(
  raw: string | null | undefined,
  fallback: T,
): T {
  return parseJsonSafe(raw ?? "", fallback);
}
