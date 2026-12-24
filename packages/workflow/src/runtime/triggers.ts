import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  lstatSync,
  readdirSync,
  realpathSync,
  watch,
  type FSWatcher,
} from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { normalizeWorkflowError, WorkflowError } from "../errors.ts";
import {
  parseStoredWorkflowJson,
  type StoredWorkflowTrigger,
  type WorkflowStore,
} from "./store.ts";
import type { WorkflowNodeTypeRegistry } from "../types.ts";
import type {
  WorkflowDocument,
  WorkflowJsonObject,
  WorkflowJsonValue,
  WorkflowStructuredError,
} from "../types.ts";
import {
  compileWorkflowTriggerGlobs,
  computeNextWorkflowScheduleFireMs,
  isLoopbackBindAddress,
  matchesWorkflowTriggerPath,
  validateWorkflowTriggerConfig,
  validateWorkflowTriggerCreateInput,
  WORKFLOW_TRIGGER_LIMITS,
  type WorkflowFileWatchTriggerConfig,
  type WorkflowScheduleTriggerConfig,
  type WorkflowTriggerCancelRunsResult,
  type WorkflowTriggerConfig,
  type WorkflowTriggerController,
  type WorkflowTriggerCreateRequest,
  type WorkflowTriggerCreateResult,
  type WorkflowTriggerDeleteResult,
  type WorkflowTriggerEventRecord,
  type WorkflowTriggerEventStatus,
  type WorkflowTriggerListRequest,
  type WorkflowTriggerPolicy,
  type WorkflowTriggerRecord,
  type WorkflowTriggerRunDelegate,
  type WorkflowTriggerRunDelegateResult,
  type WorkflowTriggerRunRequest,
  type WorkflowTriggerSourceRoot,
  type WorkflowTriggerStateResult,
  type WorkflowTriggerTimers,
  type WorkflowWebhookTriggerConfig,
} from "../triggers.ts";
import {
  resolveWorkflowVariables,
  assertSafeWorkflowJsonValue,
} from "../variables.ts";
import {
  computeWorkflowDocumentSha256,
  serializeWorkflowDocument,
} from "../migrations.ts";
import type { WorkflowRedactor } from "./redaction.ts";

/** Maximum delay accepted by a single timer handle before chaining. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/** Dependency bundle used to construct a runtime trigger controller. */
export interface WorkflowTriggerControllerOptions {
  readonly store: WorkflowStore;
  readonly redactor: WorkflowRedactor;
  readonly registry: WorkflowNodeTypeRegistry;
  readonly policy: WorkflowTriggerPolicy;
  readonly nowIso: () => string;
  readonly nowMs: () => number;
  readonly prepareDocument: (raw: unknown) => Promise<{
    readonly document: WorkflowDocument;
    readonly persistedDocumentJson: string;
    readonly persistedDocumentSha256: string;
  }>;
  readonly getRunStatus: (runId: string) => string | null;
  readonly cancelRun: (runId: string) => Promise<{
    readonly cancelled: boolean;
    readonly status: string | null;
  }>;
}

interface FileWatchConfigInternal {
  readonly rootPath: string;
  readonly canonicalRoot: string;
  readonly config: WorkflowFileWatchTriggerConfig;
  readonly includeMatcher: (path: string) => boolean;
  readonly excludeMatcher: (path: string) => boolean;
  readonly sourceIncludeMatcher: ((path: string) => boolean) | null;
  readonly sourceExcludeMatcher: ((path: string) => boolean) | null;
}

interface FileSnapshotEntry {
  readonly mtimeMs: number;
  readonly size: number;
}

interface PendingWatchEntry {
  readonly path: string;
  readonly change: "add" | "change" | "delete";
  readonly mtimeMs?: number;
  readonly size?: number;
}

interface FileWatcherRuntime {
  readonly triggerId: string;
  readonly generation: number;
  readonly resolved: FileWatchConfigInternal;
  readonly watchers: Map<string, FSWatcher>;
  readonly snapshot: Map<string, FileSnapshotEntry>;
  readonly pending: Map<string, PendingWatchEntry>;
  timer: unknown;
  pendingOverflow: boolean;
  closed: boolean;
}

interface WebhookListenerRuntime {
  readonly triggerId: string;
  readonly generation: number;
  readonly server: Server;
  readonly bindAddress: string;
  port: number;
  readonly path: string;
  closed: boolean;
}

interface ScheduleTimerRuntime {
  readonly triggerId: string;
  readonly generation: number;
  readonly scheduledFor: number;
  handle: unknown;
}

interface TriggerEventOutcome {
  readonly claimed: boolean;
  readonly deduplicated: boolean;
  readonly eventId: string | null;
  readonly status: WorkflowTriggerEventStatus | null;
  readonly runId: string | null;
  readonly error: WorkflowStructuredError | null;
}

function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function errorFromUnknown(
  error: unknown,
  redactor: WorkflowRedactor,
  fallback: WorkflowError["code"] = "INTERNAL_ERROR",
): WorkflowStructuredError {
  const normalized =
    error instanceof WorkflowError
      ? error
      : normalizeWorkflowError(error, fallback);
  return redactor.sanitizeStructuredError(normalized.toStructured());
}

function toPublicStructuredError(
  raw: string | null,
  redactor: WorkflowRedactor,
): WorkflowStructuredError | null {
  if (raw === null) {
    return null;
  }
  const parsed = parseStoredWorkflowJson<WorkflowStructuredError | null>(
    raw,
    null,
  );
  if (parsed === null) {
    return null;
  }
  return redactor.sanitizeStructuredError(parsed);
}

function isTerminalRunStatus(status: string | null): boolean {
  return (
    status === "completed" || status === "failed" || status === "cancelled"
  );
}

function defaultTriggerTimers(): WorkflowTriggerTimers {
  return {
    setTimeout: (callback, delayMs) =>
      globalThis.setTimeout(() => {
        void callback();
      }, delayMs),
    clearTimeout: (handle) => {
      globalThis.clearTimeout(
        handle as ReturnType<typeof globalThis.setTimeout>,
      );
    },
  };
}

function isPathInsideRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return (
    rel.length > 0 &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  );
}

function assertNoSymlinkSegments(root: string, candidate: string): boolean {
  if (!isPathInsideRoot(root, candidate)) {
    return false;
  }
  const rel = relative(root, candidate);
  const segments = rel.split(sep).filter((segment) => segment.length > 0);
  let current = root;
  for (let index = 0; index < segments.length; index += 1) {
    current = join(current, segments[index]!);
    try {
      const stat = lstatSync(current);
      if (stat.isSymbolicLink()) {
        return false;
      }
    } catch {
      // Only the final event target may be missing (deletion); missing parent fails closed.
      return index === segments.length - 1;
    }
  }
  return true;
}

/**
 * Creates the durable workflow trigger controller owned by one runtime.
 *
 * @param options Runtime store, redactor, policy, and run/status hooks.
 * @returns Trigger controller implementing create/list/lifecycle/events APIs.
 */
export function createWorkflowTriggerController(
  options: WorkflowTriggerControllerOptions,
): WorkflowTriggerController {
  const { store, redactor, policy, nowIso, nowMs } = options;
  const timers = policy.timers ?? defaultTriggerTimers();
  const createEventId =
    policy.createEventId ?? (() => `trgevt-${randomUUID()}`);
  const createTriggerId =
    policy.createTriggerId ?? (() => `trgt-${randomUUID()}`);
  let disposed = false;
  const generations = new Map<string, number>();
  const scheduleTimers = new Map<string, ScheduleTimerRuntime>();
  const fileWatchers = new Map<string, FileWatcherRuntime>();
  const webhookListeners = new Map<string, WebhookListenerRuntime>();
  const activeRunsByTrigger = new Map<string, Set<string>>();
  const runTriggerIds = new Map<string, string>();

  const bumpGeneration = (triggerId: string): number => {
    const next = (generations.get(triggerId) ?? 0) + 1;
    generations.set(triggerId, next);
    return next;
  };

  const currentGeneration = (triggerId: string): number =>
    generations.get(triggerId) ?? 0;

  const generateSecret = (): string => randomBytes(24).toString("base64url");

  const parseConfigForRow = (
    row: StoredWorkflowTrigger,
  ): WorkflowTriggerConfig => {
    const raw = parseStoredWorkflowJson<unknown>(row.configJson, null);
    return validateWorkflowTriggerConfig(row.kind, raw).config;
  };

  const resolveInputsForRow = (
    row: StoredWorkflowTrigger,
  ): Readonly<Record<string, WorkflowJsonValue>> => {
    const raw = parseStoredWorkflowJson<Record<string, WorkflowJsonValue>>(
      row.inputsJson,
      {},
    );
    return raw;
  };

  const buildRecord = (row: StoredWorkflowTrigger): WorkflowTriggerRecord => {
    const config = parseConfigForRow(row);
    const listener =
      row.kind === "webhook"
        ? (() => {
            const runtime = webhookListeners.get(row.triggerId);
            if (runtime === undefined || runtime.closed) {
              return null;
            }
            return {
              bindAddress: runtime.bindAddress,
              port: runtime.port,
              path: runtime.path,
            };
          })()
        : undefined;
    return {
      triggerId: row.triggerId,
      workflowId: row.workflowId,
      workflowName: row.workflowName,
      documentSha256: row.documentSha256,
      kind: row.kind,
      name: row.name,
      state: row.state,
      config,
      inputs: resolveInputsForRow(row),
      maxConcurrency: row.maxConcurrency,
      maxRunsPerMinute: row.maxRunsPerMinute,
      nextFireAt:
        row.nextFireAtMs === null
          ? null
          : new Date(row.nextFireAtMs).toISOString(),
      lastFiredAt: row.lastFiredAt,
      lastError: toPublicStructuredError(row.lastErrorJson, redactor),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      ...(row.kind === "webhook"
        ? { webhookSecretConfigured: row.secretHash !== null }
        : {}),
      ...(listener !== undefined ? { listener } : {}),
    };
  };

  const requireRow = (triggerId: string): StoredWorkflowTrigger => {
    if (typeof triggerId !== "string" || triggerId.trim().length === 0) {
      throw new WorkflowError(
        "WORKFLOW_NOT_FOUND",
        "Workflow trigger identifier must be non-empty.",
      );
    }
    const row = store.getTrigger(triggerId);
    if (row === undefined) {
      throw new WorkflowError(
        "WORKFLOW_NOT_FOUND",
        `Workflow trigger "${triggerId}" was not found.`,
      );
    }
    return row;
  };

  const requireDelegate = (): WorkflowTriggerRunDelegate => {
    const delegate = policy.runDelegate;
    if (delegate === undefined) {
      throw new WorkflowError(
        "INVALID_STATE",
        "Trigger execution delegate is not configured.",
      );
    }
    return delegate;
  };

  const checkKindPolicy = (
    kind: "schedule" | "file-watch" | "webhook",
    config?: WorkflowTriggerConfig,
  ): void => {
    if (kind === "schedule" && policy.allowSchedule === false) {
      throw new WorkflowError(
        "CAPABILITY_DENIED",
        "Schedule triggers are disabled by host policy.",
      );
    }
    if (kind === "file-watch" && policy.allowFileWatch === false) {
      throw new WorkflowError(
        "CAPABILITY_DENIED",
        "File-watch triggers are disabled by host policy.",
      );
    }
    if (kind === "webhook") {
      if (policy.allowWebhook !== true) {
        throw new WorkflowError(
          "CAPABILITY_DENIED",
          "Webhook triggers require explicit opt-in via host trigger policy.",
        );
      }
      if (policy.isAirGapped?.() === true) {
        throw new WorkflowError(
          "CAPABILITY_DENIED",
          "Webhook triggers are unavailable while Air-Gap mode is enabled.",
        );
      }
      if (
        config !== undefined &&
        "bindAddress" in config &&
        !isLoopbackBindAddress(config.bindAddress) &&
        policy.allowNonLoopbackWebhook !== true
      ) {
        throw new WorkflowError(
          "CAPABILITY_DENIED",
          "Non-loopback webhook bindings require explicit host opt-in.",
        );
      }
    }
  };

  const resolveSourceRoot = (
    sourceRefId: string,
  ): {
    readonly root: WorkflowTriggerSourceRoot;
    readonly canonicalRoot: string;
  } => {
    const roots = policy.sourceRoots?.() ?? [];
    const root = roots.find(
      (candidate) => candidate.sourceRefId === sourceRefId,
    );
    if (root === undefined) {
      throw new WorkflowError(
        "CAPABILITY_DENIED",
        `File-watch sourceRefId "${sourceRefId}" is not a registered Vault SourceRef.`,
      );
    }
    let rootStat;
    try {
      rootStat = lstatSync(root.rootPath);
    } catch {
      throw new WorkflowError(
        "INVALID_STATE",
        `Watched SourceRef "${sourceRefId}" root is unavailable.`,
      );
    }
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      throw new WorkflowError(
        "CAPABILITY_DENIED",
        `Watched SourceRef "${sourceRefId}" root must be a real directory.`,
      );
    }
    let canonicalRoot: string;
    try {
      canonicalRoot = realpathSync(root.rootPath);
    } catch {
      throw new WorkflowError(
        "INVALID_STATE",
        `Watched SourceRef "${sourceRefId}" root cannot be resolved.`,
      );
    }
    return { root, canonicalRoot };
  };

  const buildFileWatchResolved = (
    triggerId: string,
    config: WorkflowFileWatchTriggerConfig,
  ): FileWatchConfigInternal => {
    const { root, canonicalRoot } = resolveSourceRoot(config.sourceRefId);
    const includeMatcher = compileWorkflowTriggerGlobs(config.includeGlobs);
    const excludeMatcher =
      config.excludeGlobs.length > 0
        ? compileWorkflowTriggerGlobs(config.excludeGlobs)
        : null;
    const sourceIncludeMatcher =
      root.includeGlobs !== undefined && root.includeGlobs.length > 0
        ? compileWorkflowTriggerGlobs(root.includeGlobs)
        : null;
    const sourceExcludeMatcher =
      root.excludeGlobs !== undefined && root.excludeGlobs.length > 0
        ? compileWorkflowTriggerGlobs(root.excludeGlobs)
        : null;
    void triggerId;
    return {
      rootPath: root.rootPath,
      canonicalRoot,
      config,
      includeMatcher: (rel) =>
        includeMatcher(rel) &&
        (sourceIncludeMatcher === null || sourceIncludeMatcher(rel)),
      excludeMatcher: (rel) =>
        (excludeMatcher !== null && excludeMatcher(rel)) ||
        (sourceExcludeMatcher !== null && sourceExcludeMatcher(rel)),
      sourceIncludeMatcher,
      sourceExcludeMatcher,
    };
  };

  const matchesFileWatchPath = (
    resolved: FileWatchConfigInternal,
    relPath: string,
  ): boolean => {
    if (!resolved.includeMatcher(relPath)) {
      return false;
    }
    return !resolved.excludeMatcher(relPath);
  };

  const stopScheduleTimer = (triggerId: string): void => {
    const timer = scheduleTimers.get(triggerId);
    if (timer !== undefined) {
      timers.clearTimeout(timer.handle);
      scheduleTimers.delete(triggerId);
    }
  };

  const stopFileWatcher = (triggerId: string): void => {
    const runtime = fileWatchers.get(triggerId);
    if (runtime === undefined) {
      return;
    }
    runtime.closed = true;
    if (runtime.timer !== null) {
      timers.clearTimeout(runtime.timer);
      runtime.timer = null;
    }
    for (const watcher of runtime.watchers.values()) {
      try {
        watcher.close();
      } catch {
        // Ignore watcher close races during teardown.
      }
    }
    runtime.watchers.clear();
    runtime.pending.clear();
    fileWatchers.delete(triggerId);
  };

  const stopWebhookListener = (triggerId: string): void => {
    const runtime = webhookListeners.get(triggerId);
    if (runtime === undefined) {
      return;
    }
    runtime.closed = true;
    webhookListeners.delete(triggerId);
    try {
      runtime.server.closeAllConnections?.();
    } catch {
      // Best-effort connection teardown.
    }
    try {
      runtime.server.close();
    } catch {
      // Ignore double-close races.
    }
  };

  const stopAllRuntime = (triggerId: string): void => {
    bumpGeneration(triggerId);
    stopScheduleTimer(triggerId);
    stopFileWatcher(triggerId);
    stopWebhookListener(triggerId);
  };

  const updateRunState = (triggerId: string, runId: string): void => {
    const status = options.getRunStatus(runId);
    if (isTerminalRunStatus(status) || status === null) {
      const set = activeRunsByTrigger.get(triggerId);
      set?.delete(runId);
      if (set !== undefined && set.size === 0) {
        activeRunsByTrigger.delete(triggerId);
      }
      runTriggerIds.delete(runId);
      return;
    }
    const set = activeRunsByTrigger.get(triggerId) ?? new Set<string>();
    set.add(runId);
    activeRunsByTrigger.set(triggerId, set);
    runTriggerIds.set(runId, triggerId);
  };

  const outcomeFromPayload = (
    outcome: TriggerEventOutcome,
  ): Record<string, unknown> => {
    if (outcome.claimed && outcome.status === "started") {
      return {
        ok: true,
        accepted: true,
        eventId: outcome.eventId,
        runId: outcome.runId,
        status: 202,
      };
    }
    if (outcome.deduplicated) {
      return { ok: false, code: "DUPLICATE_EVENT", status: 409 };
    }
    if (outcome.status === "throttled" || outcome.status === "rate_limited") {
      return { ok: false, code: "TRIGGER_LIMIT_EXCEEDED", status: 429 };
    }
    if (outcome.status === "denied") {
      return { ok: false, code: "TRIGGER_DENIED", status: 403 };
    }
    return { ok: false, code: "TRIGGER_RUN_FAILED", status: 500 };
  };

  const processTriggerEvent = async (
    row: StoredWorkflowTrigger,
    input: {
      readonly idempotencyKey: string;
      readonly detail: WorkflowJsonObject;
      readonly eventPayload: WorkflowJsonValue;
    },
  ): Promise<TriggerEventOutcome> => {
    const dedupOutcome = (): TriggerEventOutcome => ({
      claimed: false,
      deduplicated: true,
      eventId: null,
      status: null,
      runId: null,
      error: null,
    });
    if (row.state !== "active" || disposed) {
      return {
        claimed: false,
        deduplicated: false,
        eventId: null,
        status: "denied",
        runId: null,
        error: {
          code: "INVALID_STATE",
          message: "Workflow trigger is not active.",
        },
      };
    }
    const active = activeRunsByTrigger.get(row.triggerId);
    if (active !== undefined && active.size >= row.maxConcurrency) {
      const eventId = createEventId();
      const timestamp = nowIso();
      const message = redactor.redactText(
        `Trigger concurrency limit (${row.maxConcurrency}) reached.`,
      );
      const sanitizedDetail = redactor.sanitizeJsonValue(
        input.detail as WorkflowJsonValue,
      ) as WorkflowJsonObject;
      const inserted = store.insertTriggerEvent({
        eventId,
        triggerId: row.triggerId,
        kind: row.kind,
        idempotencyKey: input.idempotencyKey,
        status: "throttled",
        detailJson: JSON.stringify(sanitizedDetail),
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      if (!inserted) {
        return dedupOutcome();
      }
      store.updateTriggerEvent(eventId, {
        status: "throttled",
        errorCode: "LIMIT_EXCEEDED",
        errorMessage: message,
        updatedAt: timestamp,
      });
      const structured: WorkflowStructuredError = {
        code: "LIMIT_EXCEEDED",
        message,
      };
      store.updateTrigger(row.triggerId, {
        lastFiredAt: timestamp,
        lastErrorJson: JSON.stringify(structured),
        updatedAt: timestamp,
      });
      return {
        claimed: true,
        deduplicated: false,
        eventId,
        status: "throttled",
        runId: null,
        error: structured,
      };
    }
    const windowStart = new Date(nowMs() - 60_000).toISOString();
    const recentCount = store.countTriggerEventsSince(
      row.triggerId,
      windowStart,
    );
    if (recentCount >= row.maxRunsPerMinute) {
      const eventId = createEventId();
      const timestamp = nowIso();
      const message = redactor.redactText(
        `Trigger rate limit (${row.maxRunsPerMinute}/min) exceeded.`,
      );
      const sanitizedDetail = redactor.sanitizeJsonValue(
        input.detail as WorkflowJsonValue,
      ) as WorkflowJsonObject;
      const inserted = store.insertTriggerEvent({
        eventId,
        triggerId: row.triggerId,
        kind: row.kind,
        idempotencyKey: input.idempotencyKey,
        status: "rate_limited",
        detailJson: JSON.stringify(sanitizedDetail),
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      if (!inserted) {
        return dedupOutcome();
      }
      store.updateTriggerEvent(eventId, {
        status: "rate_limited",
        errorCode: "LIMIT_EXCEEDED",
        errorMessage: message,
        updatedAt: timestamp,
      });
      const structured: WorkflowStructuredError = {
        code: "LIMIT_EXCEEDED",
        message,
      };
      store.updateTrigger(row.triggerId, {
        lastFiredAt: timestamp,
        lastErrorJson: JSON.stringify(structured),
        updatedAt: timestamp,
      });
      return {
        claimed: true,
        deduplicated: false,
        eventId,
        status: "rate_limited",
        runId: null,
        error: structured,
      };
    }
    const eventId = createEventId();
    const createdAt = nowIso();
    const sanitizedDetail = redactor.sanitizeJsonValue(
      input.detail as WorkflowJsonValue,
    ) as WorkflowJsonObject;
    const inserted = store.insertTriggerEvent({
      eventId,
      triggerId: row.triggerId,
      kind: row.kind,
      idempotencyKey: input.idempotencyKey,
      status: "started",
      detailJson: JSON.stringify(sanitizedDetail),
      createdAt,
      updatedAt: createdAt,
    });
    if (!inserted) {
      return dedupOutcome();
    }
    const failOutcome = (
      status: WorkflowTriggerEventStatus,
      code: WorkflowError["code"],
      message: string,
    ): TriggerEventOutcome => {
      const timestamp = nowIso();
      const sanitizedMessage = redactor.redactText(message);
      store.updateTriggerEvent(eventId, {
        status,
        errorCode: code,
        errorMessage: sanitizedMessage,
        updatedAt: timestamp,
      });
      const structured: WorkflowStructuredError = {
        code,
        message: sanitizedMessage,
      };
      store.updateTrigger(row.triggerId, {
        lastFiredAt: timestamp,
        lastErrorJson: JSON.stringify(structured),
        updatedAt: timestamp,
      });
      return {
        claimed: true,
        deduplicated: false,
        eventId,
        status,
        runId: null,
        error: structured,
      };
    };
    let delegate: WorkflowTriggerRunDelegate;
    try {
      delegate = requireDelegate();
    } catch (error: unknown) {
      const structured = errorFromUnknown(error, redactor, "INVALID_STATE");
      return failOutcome("failed", structured.code, structured.message);
    }
    const config = parseConfigForRow(row);
    const eventInputVariable =
      "eventInputVariable" in config ? config.eventInputVariable : undefined;
    const storedInputs = { ...resolveInputsForRow(row) };
    if (eventInputVariable !== undefined) {
      const sanitizedPayload = redactor.sanitizeJsonValue(input.eventPayload);
      assertSafeWorkflowJsonValue(sanitizedPayload, {
        path: "trigger.event",
        maxBytes: WORKFLOW_TRIGGER_LIMITS.webhook.maxBodyBytes * 4,
      });
      storedInputs[eventInputVariable] = sanitizedPayload;
    }
    try {
      const parsedDocument = parseStoredWorkflowJson<WorkflowDocument>(
        row.documentJson,
        {} as WorkflowDocument,
      );
      const request: WorkflowTriggerRunRequest = {
        triggerId: row.triggerId,
        triggerKind: row.kind,
        triggerName: row.name,
        workflowId: row.workflowId,
        workflowName: row.workflowName,
        document: parsedDocument,
        inputs: storedInputs,
        idempotencyKey: input.idempotencyKey,
        eventId,
        eventPayload: redactor.sanitizeJsonValue(input.eventPayload),
      };
      const result: WorkflowTriggerRunDelegateResult = await delegate(request);
      if (
        typeof result.runId !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(result.runId)
      ) {
        throw new WorkflowError(
          "INVALID_OUTPUT",
          "Trigger run delegate returned an invalid runId.",
        );
      }
      const timestamp = nowIso();
      store.updateTriggerEvent(eventId, {
        status: "started",
        runId: result.runId,
        errorCode: null,
        errorMessage: null,
        updatedAt: timestamp,
      });
      store.updateTrigger(row.triggerId, {
        lastFiredAt: timestamp,
        lastErrorJson: null,
        updatedAt: timestamp,
      });
      updateRunState(row.triggerId, result.runId);
      return {
        claimed: true,
        deduplicated: false,
        eventId,
        status: "started",
        runId: result.runId,
        error: null,
      };
    } catch (error: unknown) {
      const structured = errorFromUnknown(error, redactor, "NODE_FAILED");
      const status: WorkflowTriggerEventStatus =
        structured.code === "APPROVAL_DENIED" ||
        structured.code === "APPROVAL_REQUIRED" ||
        structured.code === "CAPABILITY_DENIED"
          ? "denied"
          : "failed";
      const timestamp = nowIso();
      store.updateTriggerEvent(eventId, {
        status,
        errorCode: structured.code,
        errorMessage: structured.message,
        updatedAt: timestamp,
      });
      store.updateTrigger(row.triggerId, {
        lastFiredAt: timestamp,
        lastErrorJson: JSON.stringify(structured),
        updatedAt: timestamp,
      });
      return {
        claimed: true,
        deduplicated: false,
        eventId,
        status,
        runId: null,
        error: structured,
      };
    }
  };

  const scheduleTimerFor = (
    row: StoredWorkflowTrigger,
    scheduledFor: number,
    generation: number,
  ): void => {
    stopScheduleTimer(row.triggerId);
    const delay = Math.max(
      0,
      Math.min(scheduledFor - nowMs(), MAX_TIMER_DELAY_MS),
    );
    const timer: ScheduleTimerRuntime = {
      triggerId: row.triggerId,
      generation,
      scheduledFor,
      handle: null,
    };
    timer.handle = timers.setTimeout(async () => {
      await onScheduleTimer(row.triggerId, generation, scheduledFor);
    }, delay);
    scheduleTimers.set(row.triggerId, timer);
  };

  const armSchedule = (triggerId: string, generation: number): void => {
    if (disposed || generation !== currentGeneration(triggerId)) {
      return;
    }
    const row = store.getTrigger(triggerId);
    if (
      row === undefined ||
      row.state !== "active" ||
      row.kind !== "schedule"
    ) {
      return;
    }
    let config: WorkflowScheduleTriggerConfig;
    try {
      config = parseConfigForRow(row) as WorkflowScheduleTriggerConfig;
    } catch {
      return;
    }
    let nextMs = row.nextFireAtMs;
    if (nextMs === null) {
      try {
        nextMs = computeNextWorkflowScheduleFireMs(config, nowMs());
      } catch {
        nextMs = null;
      }
      if (nextMs === null) {
        return;
      }
      store.updateTrigger(triggerId, {
        nextFireAtMs: nextMs,
        updatedAt: nowIso(),
      });
    }
    const now = nowMs();
    if (nextMs <= now) {
      if (config.catchUp === "skip") {
        try {
          nextMs = computeNextWorkflowScheduleFireMs(config, now);
        } catch {
          return;
        }
        store.updateTrigger(triggerId, {
          nextFireAtMs: nextMs,
          updatedAt: nowIso(),
        });
        scheduleTimerFor(row, nextMs, generation);
        return;
      }
      // Catch-up run-once fires via timer 0 so callers/delegates finish wiring.
      scheduleTimerFor(row, nextMs, generation);
      return;
    }
    scheduleTimerFor(row, nextMs, generation);
  };

  const onScheduleTimer = async (
    triggerId: string,
    generation: number,
    scheduledFor: number,
  ): Promise<void> => {
    stopScheduleTimer(triggerId);
    if (disposed || generation !== currentGeneration(triggerId)) {
      return;
    }
    const row = store.getTrigger(triggerId);
    if (
      row === undefined ||
      row.state !== "active" ||
      row.kind !== "schedule"
    ) {
      return;
    }
    let config: WorkflowScheduleTriggerConfig;
    try {
      config = parseConfigForRow(row) as WorkflowScheduleTriggerConfig;
    } catch {
      return;
    }
    const now = nowMs();
    if (now < scheduledFor - 5) {
      scheduleTimerFor(row, scheduledFor, generation);
      return;
    }
    const scheduledIso = new Date(scheduledFor).toISOString();
    const firedAt = nowIso();
    await processTriggerEvent(row, {
      idempotencyKey: `schedule:${triggerId}:${scheduledFor}`,
      detail: {
        scheduledFor: scheduledIso,
        firedAt,
        catchUp: scheduledFor < now - 1_000,
      },
      eventPayload: {
        kind: "schedule",
        scheduledFor: scheduledIso,
        firedAt,
        catchUp: scheduledFor < now - 1_000,
      },
    });
    if (disposed || generation !== currentGeneration(triggerId)) {
      return;
    }
    const latest = store.getTrigger(triggerId);
    if (latest === undefined || latest.state !== "active") {
      return;
    }
    let nextMs: number;
    try {
      nextMs = computeNextWorkflowScheduleFireMs(
        config,
        Math.max(scheduledFor, nowMs()),
      );
    } catch (error: unknown) {
      const structured = errorFromUnknown(error, redactor, "INVALID_CONFIG");
      stopScheduleTimer(triggerId);
      store.updateTrigger(triggerId, {
        state: "error",
        lastErrorJson: JSON.stringify(structured),
        updatedAt: nowIso(),
      });
      return;
    }
    store.updateTrigger(triggerId, {
      nextFireAtMs: nextMs,
      updatedAt: nowIso(),
    });
    const updated = store.getTrigger(triggerId);
    if (updated !== undefined) {
      scheduleTimerFor(updated, nextMs, generation);
    }
  };

  const refreshFileWatcher = (
    runtime: FileWatcherRuntime,
  ): {
    readonly directories: readonly string[];
    readonly files: Map<string, FileSnapshotEntry>;
  } => {
    const directories: string[] = [];
    const files = new Map<string, FileSnapshotEntry>();
    const stack: string[] = [runtime.resolved.canonicalRoot];
    while (stack.length > 0) {
      const currentDir = stack.pop()!;
      if (
        directories.length >=
        WORKFLOW_TRIGGER_LIMITS.fileWatch.maxWatchedDirectories
      ) {
        throw new WorkflowError(
          "LIMIT_EXCEEDED",
          "File-watch trigger exceeds the maximum watched directory count.",
        );
      }
      directories.push(currentDir);
      let entries: { readonly name: string }[];
      try {
        entries = readdirSync(currentDir, {
          withFileTypes: true,
        }) as unknown as { readonly name: string }[];
      } catch {
        continue;
      }
      for (const entry of entries) {
        const fullPath = join(currentDir, entry.name);
        let stat;
        try {
          stat = lstatSync(fullPath);
        } catch {
          continue;
        }
        if (stat.isSymbolicLink()) {
          continue;
        }
        if (stat.isDirectory()) {
          stack.push(fullPath);
          continue;
        }
        if (!stat.isFile()) {
          continue;
        }
        if (files.size >= WORKFLOW_TRIGGER_LIMITS.fileWatch.maxTrackedFiles) {
          throw new WorkflowError(
            "LIMIT_EXCEEDED",
            "File-watch trigger exceeds the maximum tracked file count.",
          );
        }
        const rel = relative(runtime.resolved.canonicalRoot, fullPath)
          .split(sep)
          .join("/");
        if (rel.length === 0 || rel.startsWith("..")) {
          continue;
        }
        if (!matchesFileWatchPath(runtime.resolved, rel)) {
          continue;
        }
        files.set(rel, { mtimeMs: stat.mtimeMs, size: stat.size });
      }
    }
    directories.sort();
    return { directories, files };
  };

  const queueFileWatchChange = (
    runtime: FileWatcherRuntime,
    entry: PendingWatchEntry,
  ): void => {
    if (runtime.closed) {
      return;
    }
    if (!runtime.resolved.config.events.includes(entry.change)) {
      return;
    }
    if (
      runtime.pending.size >=
        WORKFLOW_TRIGGER_LIMITS.fileWatch.maxPendingPaths &&
      !runtime.pending.has(entry.path)
    ) {
      runtime.pendingOverflow = true;
    } else {
      runtime.pending.set(entry.path, entry);
    }
    if (runtime.timer !== null) {
      timers.clearTimeout(runtime.timer);
    }
    runtime.timer = timers.setTimeout(async () => {
      runtime.timer = null;
      await flushFileWatcher(runtime);
    }, runtime.resolved.config.debounceMs);
  };

  const inspectFileWatchPath = (
    runtime: FileWatcherRuntime,
    relativePath: string,
    knownExists?: boolean,
  ): void => {
    if (runtime.closed) {
      return;
    }
    const normalized = relativePath.split(sep).join("/");
    if (
      normalized.length === 0 ||
      normalized.startsWith("..") ||
      normalized.includes("\u0000")
    ) {
      return;
    }
    const candidate = resolve(runtime.resolved.canonicalRoot, normalized);
    if (!assertNoSymlinkSegments(runtime.resolved.canonicalRoot, candidate)) {
      return;
    }
    let stat;
    try {
      stat = lstatSync(candidate);
    } catch {
      const previous = runtime.snapshot.get(normalized);
      if (previous !== undefined) {
        runtime.snapshot.delete(normalized);
        queueFileWatchChange(runtime, { path: normalized, change: "delete" });
      }
      return;
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return;
    }
    if (!matchesFileWatchPath(runtime.resolved, normalized)) {
      return;
    }
    const snapshot = runtime.snapshot.get(normalized);
    const current: FileSnapshotEntry = {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    };
    runtime.snapshot.set(normalized, current);
    if (snapshot === undefined) {
      if (knownExists !== true) {
        queueFileWatchChange(runtime, {
          path: normalized,
          change: "add",
          mtimeMs: current.mtimeMs,
          size: current.size,
        });
      }
      return;
    }
    if (
      snapshot.mtimeMs !== current.mtimeMs ||
      snapshot.size !== current.size
    ) {
      queueFileWatchChange(runtime, {
        path: normalized,
        change: "change",
        mtimeMs: current.mtimeMs,
        size: current.size,
      });
    }
  };

  const attachDirectoryWatchers = (
    runtime: FileWatcherRuntime,
    directories: readonly string[],
  ): void => {
    for (const directory of directories) {
      if (runtime.watchers.has(directory)) {
        continue;
      }
      try {
        const watcher = watch(
          directory,
          { persistent: false },
          (_eventType, filename) => {
            if (runtime.closed) {
              return;
            }
            if (filename === null || filename === undefined) {
              refreshWatcherTree(runtime);
              return;
            }
            const relativePath = relative(
              runtime.resolved.canonicalRoot,
              join(directory, String(filename)),
            );
            if (
              relativePath.length === 0 ||
              relativePath.startsWith("..") ||
              relativePath.includes("\u0000")
            ) {
              return;
            }
            const fullPath = join(runtime.resolved.canonicalRoot, relativePath);
            if (
              !assertNoSymlinkSegments(runtime.resolved.canonicalRoot, fullPath)
            ) {
              return;
            }
            try {
              const stat = lstatSync(fullPath);
              if (stat.isDirectory()) {
                refreshWatcherTree(runtime);
                return;
              }
            } catch {
              // Missing target (deletion) is handled below.
            }
            inspectFileWatchPath(runtime, relativePath);
          },
        );
        watcher.on("error", () => {
          // Watcher errors fail quiet per-event; trigger remains bounded.
        });
        runtime.watchers.set(directory, watcher);
      } catch {
        // Inaccessible directory remains unwatched; no event leaks outside root.
      }
    }
  };

  const refreshWatcherTree = (runtime: FileWatcherRuntime): void => {
    if (runtime.closed) {
      return;
    }
    let tree: ReturnType<typeof refreshFileWatcher>;
    try {
      tree = refreshFileWatcher(runtime);
    } catch {
      return;
    }
    const activeDirs = new Set(tree.directories);
    for (const [directory, watcher] of runtime.watchers) {
      if (!activeDirs.has(directory)) {
        try {
          watcher.close();
        } catch {
          // Ignore close races.
        }
        runtime.watchers.delete(directory);
      }
    }
    attachDirectoryWatchers(runtime, tree.directories);
    const previousFiles = new Set(runtime.snapshot.keys());
    for (const [rel, entry] of tree.files) {
      const previous = runtime.snapshot.get(rel);
      runtime.snapshot.set(rel, entry);
      if (previous === undefined) {
        queueFileWatchChange(runtime, {
          path: rel,
          change: "add",
          mtimeMs: entry.mtimeMs,
          size: entry.size,
        });
      } else if (
        previous.mtimeMs !== entry.mtimeMs ||
        previous.size !== entry.size
      ) {
        queueFileWatchChange(runtime, {
          path: rel,
          change: "change",
          mtimeMs: entry.mtimeMs,
          size: entry.size,
        });
      }
    }
    for (const rel of previousFiles) {
      if (!tree.files.has(rel)) {
        runtime.snapshot.delete(rel);
        queueFileWatchChange(runtime, { path: rel, change: "delete" });
      }
    }
  };

  const flushFileWatcher = async (
    runtime: FileWatcherRuntime,
  ): Promise<void> => {
    if (
      runtime.closed ||
      disposed ||
      runtime.generation !== currentGeneration(runtime.triggerId)
    ) {
      return;
    }
    const entries = [...runtime.pending.values()]
      .sort((left, right) =>
        left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
      )
      .slice(0, WORKFLOW_TRIGGER_LIMITS.fileWatch.maxPendingPaths);
    const overflow = runtime.pendingOverflow;
    runtime.pending.clear();
    runtime.pendingOverflow = false;
    if (entries.length === 0) {
      return;
    }
    const row = store.getTrigger(runtime.triggerId);
    if (row === undefined || row.state !== "active") {
      return;
    }
    const idempotencyKey = `file-watch:${runtime.triggerId}:${sha256Text(
      JSON.stringify(
        entries.map((entry) => ({
          path: entry.path,
          change: entry.change,
          mtimeMs: entry.mtimeMs ?? null,
          size: entry.size ?? null,
        })),
      ),
    )}`;
    const files = entries.map((entry) => ({
      path: entry.path,
      change: entry.change,
      ...(entry.mtimeMs !== undefined ? { mtimeMs: entry.mtimeMs } : {}),
      ...(entry.size !== undefined ? { size: entry.size } : {}),
    }));
    await processTriggerEvent(row, {
      idempotencyKey,
      detail: {
        sourceRefId: runtime.resolved.config.sourceRefId,
        files,
        ...(overflow ? { truncated: true } : {}),
      },
      eventPayload: {
        kind: "file-watch",
        sourceRefId: runtime.resolved.config.sourceRefId,
        files,
        ...(overflow ? { truncated: true } : {}),
      },
    });
  };

  const startFileWatcher = (
    row: StoredWorkflowTrigger,
    generation: number,
  ): void => {
    const config = parseConfigForRow(row) as WorkflowFileWatchTriggerConfig;
    const resolved = buildFileWatchResolved(row.triggerId, config);
    const runtime: FileWatcherRuntime = {
      triggerId: row.triggerId,
      generation,
      resolved,
      watchers: new Map(),
      snapshot: new Map(),
      pending: new Map(),
      timer: null,
      pendingOverflow: false,
      closed: false,
    };
    let tree: ReturnType<typeof refreshFileWatcher>;
    try {
      tree = refreshFileWatcher(runtime);
    } catch (error: unknown) {
      throw error instanceof WorkflowError
        ? error
        : new WorkflowError(
            "INVALID_STATE",
            "Unable to enumerate file-watch SourceRef root.",
          );
    }
    for (const [rel, entry] of tree.files) {
      runtime.snapshot.set(rel, entry);
    }
    attachDirectoryWatchers(runtime, tree.directories);
    fileWatchers.set(row.triggerId, runtime);
  };

  const readWebhookBody = (
    req: IncomingMessage,
    maxBytes: number,
  ): Promise<
    | { readonly ok: true; readonly body: Buffer }
    | { readonly ok: false; readonly status: number }
  > =>
    new Promise((resolvePromise) => {
      const chunks: Buffer[] = [];
      let total = 0;
      let settled = false;
      const finish = (
        result:
          | { readonly ok: true; readonly body: Buffer }
          | { readonly ok: false; readonly status: number },
      ): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolvePromise(result);
      };
      const timer = globalThis.setTimeout(() => {
        finish({ ok: false, status: 408 });
        req.destroy();
      }, WORKFLOW_TRIGGER_LIMITS.webhook.bodyTimeoutMs);
      req.on("data", (chunk: Buffer | string) => {
        if (settled) {
          return;
        }
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buffer.byteLength;
        if (total > maxBytes) {
          finish({ ok: false, status: 413 });
          req.resume();
          return;
        }
        chunks.push(buffer);
      });
      req.on("end", () => {
        finish({ ok: true, body: Buffer.concat(chunks) });
      });
      req.on("error", () => {
        finish({ ok: false, status: 400 });
      });
    });

  const sendJson = (
    res: ServerResponse,
    status: number,
    payload: Record<string, unknown>,
    extraHeaders?: Readonly<Record<string, string>>,
  ): void => {
    if (res.headersSent || res.writableEnded) {
      return;
    }
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...(extraHeaders ?? {}),
    });
    res.end(body);
  };

  const verifyWebhookSecret = (
    provided: string,
    storedHashHex: string | null,
  ): boolean => {
    if (storedHashHex === null) {
      return false;
    }
    let expected: Buffer;
    try {
      expected = Buffer.from(storedHashHex, "hex");
    } catch {
      return false;
    }
    if (expected.byteLength !== 32) {
      return false;
    }
    const candidate = createHash("sha256").update(provided, "utf8").digest();
    return timingSafeEqual(candidate, expected);
  };

  const handleWebhookRequest = async (
    runtime: WebhookListenerRuntime,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    if (
      runtime.closed ||
      disposed ||
      runtime.generation !== currentGeneration(runtime.triggerId)
    ) {
      sendJson(res, 404, { ok: false, error: { code: "NOT_FOUND" } });
      return;
    }
    if (req.method !== "POST") {
      sendJson(
        res,
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED" } },
        { allow: "POST" },
      );
      return;
    }
    let pathname: string;
    try {
      pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      sendJson(res, 400, { ok: false, error: { code: "INVALID_REQUEST" } });
      return;
    }
    if (pathname !== runtime.path) {
      sendJson(res, 404, { ok: false, error: { code: "NOT_FOUND" } });
      return;
    }
    if (policy.isAirGapped?.() === true) {
      sendJson(res, 403, { ok: false, error: { code: "AIR_GAP_BLOCKED" } });
      return;
    }
    const row = store.getTrigger(runtime.triggerId);
    if (row === undefined || row.state !== "active") {
      sendJson(res, 404, { ok: false, error: { code: "NOT_FOUND" } });
      return;
    }
    const config = parseConfigForRow(row) as WorkflowWebhookTriggerConfig;
    const authorization = req.headers.authorization;
    const directHeader = req.headers["x-kveria-webhook-secret"];
    let providedSecret: string | null = null;
    if (typeof authorization === "string") {
      const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
      if (match !== null) {
        providedSecret = match[1] ?? null;
      }
    }
    if (providedSecret === null && typeof directHeader === "string") {
      providedSecret = directHeader.trim();
    }
    if (
      providedSecret === null ||
      providedSecret.length === 0 ||
      providedSecret.length >
        WORKFLOW_TRIGGER_LIMITS.webhook.maxSecretChars + 32 ||
      !verifyWebhookSecret(providedSecret, row.secretHash)
    ) {
      sendJson(res, 401, { ok: false, error: { code: "UNAUTHORIZED" } });
      return;
    }
    const bodyResult = await readWebhookBody(req, config.maxBodyBytes);
    if (!bodyResult.ok) {
      sendJson(res, bodyResult.status, {
        ok: false,
        error: {
          code:
            bodyResult.status === 413 ? "PAYLOAD_TOO_LARGE" : "INVALID_REQUEST",
        },
      });
      return;
    }
    let parsedBody: WorkflowJsonValue;
    if (bodyResult.body.byteLength === 0) {
      parsedBody = {};
    } else {
      try {
        const parsed: unknown = JSON.parse(bodyResult.body.toString("utf8"));
        assertSafeWorkflowJsonValue(parsed, {
          path: "webhook.payload",
          maxBytes: config.maxBodyBytes,
        });
        parsedBody = parsed;
      } catch {
        sendJson(res, 400, {
          ok: false,
          error: { code: "INVALID_JSON" },
        });
        return;
      }
    }
    const headerRaw = req.headers[config.idempotencyHeader];
    let idempotencyKey: string;
    if (headerRaw !== undefined) {
      if (Array.isArray(headerRaw)) {
        sendJson(res, 400, {
          ok: false,
          error: { code: "INVALID_IDEMPOTENCY_KEY" },
        });
        return;
      }
      const trimmed = headerRaw.trim();
      if (!/^[A-Za-z0-9._:-]{1,128}$/.test(trimmed)) {
        sendJson(res, 400, {
          ok: false,
          error: { code: "INVALID_IDEMPOTENCY_KEY" },
        });
        return;
      }
      idempotencyKey = `webhook:${trimmed}`;
    } else {
      idempotencyKey = `webhook-body:${sha256Text(bodyResult.body.toString("utf8"))}`;
    }
    const outcome = await processTriggerEvent(row, {
      idempotencyKey,
      detail: {
        path: config.path,
        bodyBytes: bodyResult.body.byteLength,
        ...(headerRaw !== undefined ? { hasExplicitIdempotencyKey: true } : {}),
      },
      eventPayload: parsedBody,
    });
    const payloadResult = outcomeFromPayload(outcome);
    const status =
      typeof payloadResult.status === "number" ? payloadResult.status : 200;
    const { status: _ignored, ...bodyPayload } = payloadResult;
    void _ignored;
    sendJson(res, status, bodyPayload);
  };

  const startWebhookListener = async (
    row: StoredWorkflowTrigger,
    generation: number,
  ): Promise<void> => {
    const config = parseConfigForRow(row) as WorkflowWebhookTriggerConfig;
    checkKindPolicy("webhook", config);
    if (row.secretHash === null) {
      throw new WorkflowError(
        "INVALID_CONFIG",
        "Webhook trigger is missing configured secret material.",
      );
    }
    let runtime: WebhookListenerRuntime;
    const server = createServer((req, res) => {
      void handleWebhookRequest(runtime, req, res).catch(() => {
        sendJson(res, 500, {
          ok: false,
          error: { code: "INTERNAL_ERROR" },
        });
      });
    });
    runtime = {
      triggerId: row.triggerId,
      generation,
      server,
      bindAddress: config.bindAddress,
      port: config.port,
      path: config.path,
      closed: false,
    };
    server.requestTimeout = 10_000;
    server.headersTimeout = 5_000;
    server.keepAliveTimeout = 1_000;
    server.maxHeadersCount = 32;
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const onError = (error: Error): void => {
        server.removeListener("listening", onListening);
        rejectPromise(error);
      };
      const onListening = (): void => {
        server.removeListener("error", onError);
        resolvePromise();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      try {
        server.listen(config.port, config.bindAddress);
      } catch (error: unknown) {
        server.removeListener("listening", onListening);
        rejectPromise(
          error instanceof Error
            ? error
            : new Error("Webhook listener failed to start."),
        );
      }
    });
    const address = server.address();
    runtime.port =
      typeof address === "object" && address !== null
        ? address.port
        : config.port;
    webhookListeners.set(row.triggerId, runtime);
  };

  const activateRow = async (
    row: StoredWorkflowTrigger,
    generation: number,
  ): Promise<void> => {
    if (row.kind === "schedule") {
      armSchedule(row.triggerId, generation);
      return;
    }
    if (row.kind === "file-watch") {
      startFileWatcher(row, generation);
      return;
    }
    await startWebhookListener(row, generation);
  };

  const markRowError = (triggerId: string, error: unknown): void => {
    const structured = errorFromUnknown(error, redactor, "INVALID_STATE");
    try {
      store.updateTrigger(triggerId, {
        state: "error",
        lastErrorJson: JSON.stringify(structured),
        updatedAt: nowIso(),
      });
    } catch {
      // Ignore persistence errors during isolated startup/activation.
    }
  };

  const controller: WorkflowTriggerController = {
    async create(
      request: WorkflowTriggerCreateRequest,
    ): Promise<WorkflowTriggerCreateResult> {
      if (disposed) {
        throw new WorkflowError(
          "INVALID_STATE",
          "Workflow runtime is disposed.",
        );
      }
      const normalized = validateWorkflowTriggerCreateInput(request);
      checkKindPolicy(normalized.kind, normalized.config);
      if (normalized.kind === "schedule") {
        // Ensure next-fire calculation succeeds before persistence.
        computeNextWorkflowScheduleFireMs(
          normalized.config as WorkflowScheduleTriggerConfig,
          nowMs(),
        );
      }
      if (normalized.kind === "file-watch") {
        const config = normalized.config as WorkflowFileWatchTriggerConfig;
        const { canonicalRoot } = resolveSourceRoot(config.sourceRefId);
        let rootStat;
        try {
          rootStat = lstatSync(canonicalRoot);
        } catch {
          throw new WorkflowError(
            "INVALID_STATE",
            "Watched SourceRef root is unavailable.",
          );
        }
        if (!rootStat.isDirectory()) {
          throw new WorkflowError(
            "CAPABILITY_DENIED",
            "Watched SourceRef root must be a directory.",
          );
        }
      }
      if (policy.runDelegate === undefined) {
        throw new WorkflowError(
          "INVALID_STATE",
          "Trigger execution delegate is not configured.",
        );
      }
      if (
        store.listTriggers(WORKFLOW_TRIGGER_LIMITS.maxTriggers + 1).length >=
        WORKFLOW_TRIGGER_LIMITS.maxTriggers
      ) {
        throw new WorkflowError(
          "LIMIT_EXCEEDED",
          `Workflow trigger count exceeds ${WORKFLOW_TRIGGER_LIMITS.maxTriggers}.`,
        );
      }
      const prepared = await options.prepareDocument(request.document);
      const document = prepared.document;
      const config = normalized.config;
      if (
        "eventInputVariable" in config &&
        config.eventInputVariable !== undefined
      ) {
        const variable = document.variables.find(
          (candidate) => candidate.name === config.eventInputVariable,
        );
        if (variable === undefined) {
          throw new WorkflowError(
            "INVALID_CONFIG",
            `config.eventInputVariable "${config.eventInputVariable}" is not declared in the workflow variables.`,
          );
        }
        if (variable.type !== "json") {
          throw new WorkflowError(
            "INVALID_CONFIG",
            `config.eventInputVariable "${config.eventInputVariable}" must be a json workflow variable.`,
          );
        }
      }
      const eventVariableName =
        "eventInputVariable" in config ? config.eventInputVariable : undefined;
      const inputsForResolution: Record<string, unknown> = {
        ...normalized.inputs,
      };
      if (
        eventVariableName !== undefined &&
        !Object.prototype.hasOwnProperty.call(
          inputsForResolution,
          eventVariableName,
        )
      ) {
        inputsForResolution[eventVariableName] = null;
      }
      const resolvedInputs = resolveWorkflowVariables(
        document.variables,
        inputsForResolution,
      );
      const sanitizedInputs = redactor.sanitizeJsonValue(
        resolvedInputs as WorkflowJsonValue,
      ) as WorkflowJsonObject;
      let triggerId = normalized.triggerId;
      if (triggerId === undefined) {
        triggerId = createTriggerId();
        if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(triggerId)) {
          throw new WorkflowError(
            "INVALID_ID",
            "Generated workflow trigger id is invalid.",
          );
        }
      }
      if (store.getTrigger(triggerId) !== undefined) {
        throw new WorkflowError(
          "DUPLICATE_ID",
          `Workflow trigger "${triggerId}" already exists.`,
        );
      }
      let webhookSecret: string | undefined;
      let secretHash: string | null = null;
      if (config && "bindAddress" in config) {
        const provided = normalized.webhookSecret;
        webhookSecret = provided ?? generateSecret();
        secretHash = sha256Text(webhookSecret);
      }
      let nextFireAtMs: number | null = null;
      if (config && "schedule" in config) {
        nextFireAtMs = computeNextWorkflowScheduleFireMs(
          config as WorkflowScheduleTriggerConfig,
          nowMs(),
        );
      }
      const timestamp = nowIso();
      const name =
        normalized.name ?? `${normalized.kind}: ${document.name}`.slice(0, 128);
      const state = normalized.enabled ? "active" : "paused";
      const documentJson = prepared.persistedDocumentJson;
      const row: StoredWorkflowTrigger = {
        triggerId,
        workflowId: document.id,
        workflowName: redactor.redactText(document.name),
        documentSha256: prepared.persistedDocumentSha256,
        documentJson,
        kind: normalized.kind,
        name,
        state,
        configJson: JSON.stringify(config),
        secretHash,
        inputsJson: JSON.stringify(sanitizedInputs),
        maxConcurrency: normalized.maxConcurrency,
        maxRunsPerMinute: normalized.maxRunsPerMinute,
        nextFireAtMs,
        lastFiredAt: null,
        lastErrorJson: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      store.insertTrigger(row);
      if (state === "active") {
        const generation = bumpGeneration(triggerId);
        try {
          await activateRow(row, generation);
        } catch (error: unknown) {
          stopAllRuntime(triggerId);
          try {
            store.deleteTrigger(triggerId);
          } catch {
            // Preserve activation failure.
          }
          if (error instanceof WorkflowError) {
            throw error;
          }
          throw new WorkflowError(
            "INVALID_STATE",
            "Unable to activate workflow trigger listener or watcher.",
          );
        }
      }
      const stored = store.getTrigger(triggerId) ?? row;
      const result: WorkflowTriggerCreateResult = {
        trigger: buildRecord(stored),
        ...(normalized.webhookSecretProvided === false &&
        webhookSecret !== undefined
          ? { generatedWebhookSecret: webhookSecret }
          : {}),
      };
      return result;
    },

    list(
      request: WorkflowTriggerListRequest = {},
    ): readonly WorkflowTriggerRecord[] {
      const rows = store.listTriggers(WORKFLOW_TRIGGER_LIMITS.maxTriggers);
      const filtered =
        request.workflowId !== undefined
          ? rows.filter((row) => row.workflowId === request.workflowId)
          : rows;
      return filtered.map(buildRecord);
    },

    get(triggerId: string): WorkflowTriggerRecord | null {
      const row = store.getTrigger(triggerId);
      return row === undefined ? null : buildRecord(row);
    },

    async pause(triggerId: string): Promise<WorkflowTriggerStateResult> {
      if (disposed) {
        throw new WorkflowError(
          "INVALID_STATE",
          "Workflow runtime is disposed.",
        );
      }
      const row = requireRow(triggerId);
      if (row.state === "paused") {
        stopAllRuntime(triggerId);
        return { trigger: buildRecord(row) };
      }
      stopAllRuntime(triggerId);
      store.updateTrigger(triggerId, {
        state: "paused",
        updatedAt: nowIso(),
      });
      return { trigger: buildRecord(requireRow(triggerId)) };
    },

    async resume(triggerId: string): Promise<WorkflowTriggerStateResult> {
      if (disposed) {
        throw new WorkflowError(
          "INVALID_STATE",
          "Workflow runtime is disposed.",
        );
      }
      const row = requireRow(triggerId);
      const config = parseConfigForRow(row);
      checkKindPolicy(row.kind, config);
      if (row.kind === "file-watch") {
        resolveSourceRoot(
          (config as WorkflowFileWatchTriggerConfig).sourceRefId,
        );
      }
      if (row.state === "active") {
        return { trigger: buildRecord(row) };
      }
      stopAllRuntime(triggerId);
      const generation = bumpGeneration(triggerId);
      // Compute next schedule deadline before activation.
      let nextFireAtMs = row.nextFireAtMs;
      if (row.kind === "schedule") {
        if (nextFireAtMs === null) {
          nextFireAtMs = computeNextWorkflowScheduleFireMs(
            config as WorkflowScheduleTriggerConfig,
            nowMs(),
          );
        }
      }
      store.updateTrigger(triggerId, {
        state: "active",
        lastErrorJson: null,
        ...(row.kind === "schedule" ? { nextFireAtMs } : {}),
        updatedAt: nowIso(),
      });
      const activeRow = requireRow(triggerId);
      try {
        await activateRow(activeRow, generation);
      } catch (error: unknown) {
        stopAllRuntime(triggerId);
        markRowError(triggerId, error);
        throw error instanceof WorkflowError
          ? error
          : new WorkflowError(
              "INVALID_STATE",
              "Unable to resume workflow trigger.",
            );
      }
      // Schedule activation loads nextFireAtMs from the persisted row.
      return { trigger: buildRecord(requireRow(triggerId)) };
    },

    async delete(triggerId: string): Promise<WorkflowTriggerDeleteResult> {
      if (disposed) {
        throw new WorkflowError(
          "INVALID_STATE",
          "Workflow runtime is disposed.",
        );
      }
      requireRow(triggerId);
      stopAllRuntime(triggerId);
      const deleted = store.deleteTrigger(triggerId);
      activeRunsByTrigger.delete(triggerId);
      generations.delete(triggerId);
      return { triggerId, deleted };
    },

    async cancelRuns(
      triggerId: string,
    ): Promise<WorkflowTriggerCancelRunsResult> {
      if (disposed) {
        throw new WorkflowError(
          "INVALID_STATE",
          "Workflow runtime is disposed.",
        );
      }
      requireRow(triggerId);
      const active = [...(activeRunsByTrigger.get(triggerId) ?? [])];
      const cancelledRunIds: string[] = [];
      for (const runId of active) {
        try {
          const result = await options.cancelRun(runId);
          if (result.cancelled || result.status === "cancelled") {
            cancelledRunIds.push(runId);
          }
        } catch {
          // Missing/terminal runs are ignored; active tracking reconciles below.
        }
        updateRunState(triggerId, runId);
      }
      return { triggerId, cancelledRunIds };
    },

    listEvents(request = {}): readonly WorkflowTriggerEventRecord[] {
      const rows = store.listTriggerEvents({
        ...(request.triggerId !== undefined
          ? { triggerId: request.triggerId }
          : {}),
        ...(request.limit !== undefined ? { limit: request.limit } : {}),
      });
      return rows.map((row) => {
        const error =
          row.errorCode !== null || row.errorMessage !== null
            ? redactor.sanitizeStructuredError({
                code: (row.errorCode ??
                  "INTERNAL_ERROR") as WorkflowError["code"],
                message: row.errorMessage ?? "Trigger event failed.",
              })
            : null;
        return {
          eventId: row.eventId,
          triggerId: row.triggerId,
          kind: row.kind,
          idempotencyKey: row.idempotencyKey,
          status: row.status,
          runId: row.runId,
          error,
          detail: parseStoredWorkflowJson<WorkflowJsonObject>(
            row.detailJson,
            {},
          ),
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        };
      });
    },

    async start(): Promise<void> {
      if (disposed) {
        return;
      }
      try {
        store.pruneTriggerEvents({
          cutoffIso: new Date(
            nowMs() - WORKFLOW_TRIGGER_LIMITS.maxEventAgeMs,
          ).toISOString(),
          maxPerTrigger: WORKFLOW_TRIGGER_LIMITS.maxStoredEventsPerTrigger,
        });
      } catch {
        // Best-effort event retention pruning.
      }
      const rows = store.listTriggers(WORKFLOW_TRIGGER_LIMITS.maxTriggers);
      const deferredSchedules: StoredWorkflowTrigger[] = [];
      for (const row of rows) {
        if (row.state !== "active") {
          continue;
        }
        if (row.kind === "schedule" && policy.allowSchedule === false) {
          continue;
        }
        if (row.kind === "file-watch" && policy.allowFileWatch === false) {
          continue;
        }
        if (
          row.kind === "webhook" &&
          (policy.allowWebhook !== true || policy.isAirGapped?.() === true)
        ) {
          // Host policy opt-out/air-gap leaves persisted state intact but unstarted.
          continue;
        }
        try {
          const config = parseConfigForRow(row);
          checkKindPolicy(row.kind, config);
          if (policy.runDelegate === undefined) {
            throw new WorkflowError(
              "INVALID_STATE",
              "Trigger execution delegate is not configured.",
            );
          }
          if (row.kind === "webhook" && row.secretHash === null) {
            throw new WorkflowError(
              "INVALID_CONFIG",
              "Webhook trigger is missing configured secret material.",
            );
          }
          if (row.kind === "file-watch") {
            resolveSourceRoot(
              (config as WorkflowFileWatchTriggerConfig).sourceRefId,
            );
          }
          if (row.kind === "schedule") {
            deferredSchedules.push(row);
            continue;
          }
          const generation = bumpGeneration(row.triggerId);
          try {
            await activateRow(row, generation);
            if (row.lastErrorJson !== null) {
              store.updateTrigger(row.triggerId, {
                lastErrorJson: null,
                updatedAt: nowIso(),
              });
            }
          } catch (error: unknown) {
            stopAllRuntime(row.triggerId);
            markRowError(row.triggerId, error);
          }
        } catch (error: unknown) {
          stopAllRuntime(row.triggerId);
          markRowError(row.triggerId, error);
        }
      }
      // Arm schedules after async webhook binds finish so due catch-up timers
      // cannot fire before the runtime handle is handed back to the host.
      for (const row of deferredSchedules) {
        const generation = bumpGeneration(row.triggerId);
        try {
          await activateRow(row, generation);
          if (row.lastErrorJson !== null) {
            store.updateTrigger(row.triggerId, {
              lastErrorJson: null,
              updatedAt: nowIso(),
            });
          }
        } catch (error: unknown) {
          stopAllRuntime(row.triggerId);
          markRowError(row.triggerId, error);
        }
      }
    },

    onRunTerminal(runId: string): void {
      const triggerId = runTriggerIds.get(runId);
      if (triggerId === undefined) {
        return;
      }
      const set = activeRunsByTrigger.get(triggerId);
      set?.delete(runId);
      if (set !== undefined && set.size === 0) {
        activeRunsByTrigger.delete(triggerId);
      }
      runTriggerIds.delete(runId);
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const triggerId of [...scheduleTimers.keys()]) {
        stopScheduleTimer(triggerId);
      }
      for (const triggerId of [...fileWatchers.keys()]) {
        stopFileWatcher(triggerId);
      }
      for (const triggerId of [...webhookListeners.keys()]) {
        stopWebhookListener(triggerId);
      }
      activeRunsByTrigger.clear();
      runTriggerIds.clear();
    },
  };
  return controller;
}
