import { WorkflowError, type WorkflowErrorCode } from "./errors.ts";
import { isPlainWorkflowRecord } from "./json.ts";
import type {
  WorkflowJsonObject,
  WorkflowJsonValue,
  WorkflowStructuredError,
} from "./types.ts";
import { assertSafeWorkflowJsonValue } from "./variables.ts";

/** Trigger lanes supported by durable local workflow triggers. */
export const WORKFLOW_TRIGGER_KINDS = [
  "schedule",
  "file-watch",
  "webhook",
] as const;

/** Durable workflow trigger kind identifier. */
export type WorkflowTriggerKind = (typeof WORKFLOW_TRIGGER_KINDS)[number];

/** Persisted lifecycle state of a workflow trigger. */
export type WorkflowTriggerState = "active" | "paused" | "error";

/** Catch-up behavior applied when a schedule was missed while offline. */
export type WorkflowTriggerCatchUpPolicy = "skip" | "run-once";

/** File change classifications emitted by file-watch triggers. */
export type WorkflowTriggerFileChangeType = "add" | "change" | "delete";

/** Persisted event outcome for one trigger invocation attempt. */
export type WorkflowTriggerEventStatus =
  "started" | "failed" | "denied" | "throttled" | "rate_limited";

/** Hard bounds enforced for trigger definitions, schedules, watchers, and webhooks. */
export const WORKFLOW_TRIGGER_LIMITS = {
  /** Maximum persisted trigger definitions. */
  maxTriggers: 128,
  /** Maximum stored trigger events per trigger. */
  maxStoredEventsPerTrigger: 200,
  /** Maximum retained trigger event age in milliseconds (30 days). */
  maxEventAgeMs: 30 * 24 * 60 * 60 * 1000,
  /** Maximum active script-style timers kept per runtime. */
  maxActiveTimers: 128,
  /** Maximum concurrent runs per trigger. */
  minConcurrency: 1,
  maxConcurrency: 16,
  defaultConcurrency: 1,
  /** Maximum accepted invocations per trigger in a rolling minute. */
  minRunsPerMinute: 1,
  maxRunsPerMinute: 600,
  defaultRunsPerMinute: 60,
  schedule: {
    /** Minimum interval schedule period (1 second). */
    minIntervalMs: 1_000,
    /** Maximum interval schedule period (30 days). */
    maxIntervalMs: 30 * 24 * 60 * 60 * 1_000,
    /** Maximum cron expression length. */
    maxCronExpressionChars: 128,
    /** Maximum days scanned when resolving the next cron occurrence. */
    maxCronSearchDays: 1_461,
    /** Maximum timezone identifier length. */
    maxTimezoneChars: 64,
  },
  fileWatch: {
    /** Minimum debounce window in milliseconds. */
    minDebounceMs: 25,
    /** Maximum debounce window in milliseconds. */
    maxDebounceMs: 60_000,
    /** Default debounce window in milliseconds. */
    defaultDebounceMs: 250,
    /** Maximum include/exclude glob entries per list. */
    maxGlobs: 32,
    /** Maximum glob pattern length. */
    maxGlobChars: 256,
    /** Maximum directories watched for one trigger. */
    maxWatchedDirectories: 2_048,
    /** Maximum files tracked in the watcher snapshot. */
    maxTrackedFiles: 16_384,
    /** Maximum paths coalesced into one debounced firing. */
    maxPendingPaths: 256,
  },
  webhook: {
    /** Default loopback bind address. */
    defaultBindAddress: "127.0.0.1",
    /** Default webhook path. */
    defaultPath: "/hooks/workflow",
    /** Minimum accepted header secret length. */
    minSecretChars: 16,
    /** Maximum accepted header secret length. */
    maxSecretChars: 256,
    /** Minimum accepted webhook request body bytes. */
    minBodyBytes: 256,
    /** Maximum accepted webhook request body bytes. */
    maxBodyBytes: 65_536,
    /** Default maximum webhook body bytes. */
    defaultMaxBodyBytes: 16_384,
    /** Maximum request header/body read timeout in milliseconds. */
    bodyTimeoutMs: 5_000,
    /** Maximum registered webhook listeners in one runtime. */
    maxListeners: 32,
  },
} as const;

/** Interval schedule definition (monotonic wall-clock milliseconds). */
export interface WorkflowScheduleInterval {
  readonly type: "interval";
  /** Period between firings in milliseconds (1000..2592000000). */
  readonly everyMs: number;
}

/** Five-field cron schedule definition (`minute hour day-of-month month day-of-week`). */
export interface WorkflowScheduleCron {
  readonly type: "cron";
  /** Bounded five-field cron expression (UTC/local via `timezone`). */
  readonly expression: string;
}

/** Supported schedule specification. */
export type WorkflowTriggerScheduleSpec =
  WorkflowScheduleInterval | WorkflowScheduleCron;

/** Validated schedule trigger configuration. */
export interface WorkflowScheduleTriggerConfig {
  readonly schedule: WorkflowTriggerScheduleSpec;
  /** IANA timezone identifier used to resolve cron wall-clock schedules. */
  readonly timezone: string;
  /** Explicit catch-up policy applied to missed schedule windows. */
  readonly catchUp: WorkflowTriggerCatchUpPolicy;
  /** Optional declared JSON workflow variable receiving event metadata. */
  readonly eventInputVariable?: string;
}

/** Validated file-watch trigger configuration. */
export interface WorkflowFileWatchTriggerConfig {
  /** Registered Vault `SourceRef` identifier whose root is watched. */
  readonly sourceRefId: string;
  /** Relative POSIX glob patterns selecting watched files. */
  readonly includeGlobs: readonly string[];
  /** Relative POSIX glob patterns excluded from watching. */
  readonly excludeGlobs: readonly string[];
  /** Debounce window in milliseconds. */
  readonly debounceMs: number;
  /** File change classes that may fire the trigger. */
  readonly events: readonly WorkflowTriggerFileChangeType[];
  /** Optional declared JSON workflow variable receiving event metadata. */
  readonly eventInputVariable?: string;
}

/** Validated webhook trigger configuration (secret material is never stored here). */
export interface WorkflowWebhookTriggerConfig {
  /** Normalized absolute URL path matched by the listener (for example `/hooks/deploy`). */
  readonly path: string;
  /** Bind address (loopback by default; non-loopback requires explicit host policy). */
  readonly bindAddress: string;
  /** Port (`0` requests an operating-system assigned ephemeral port). */
  readonly port: number;
  /** Maximum accepted request body bytes. */
  readonly maxBodyBytes: number;
  /** Header carrying caller-provided idempotency keys. */
  readonly idempotencyHeader: string;
  /** Optional declared JSON workflow variable receiving parsed request payload. */
  readonly eventInputVariable?: string;
}

/** Validated public trigger configuration union. */
export type WorkflowTriggerConfig =
  | WorkflowScheduleTriggerConfig
  | WorkflowFileWatchTriggerConfig
  | WorkflowWebhookTriggerConfig;

/** File-watch configuration accepted on create with bounded defaults. */
export interface WorkflowFileWatchTriggerConfigInput {
  /** Registered Vault `SourceRef` identifier whose root is watched. */
  readonly sourceRefId: string;
  /** Relative POSIX glob patterns selecting watched files (default matches all files). */
  readonly includeGlobs?: readonly string[];
  /** Relative POSIX glob patterns excluded from watching (default `[]`). */
  readonly excludeGlobs?: readonly string[];
  /** Debounce window in milliseconds (default `250`). */
  readonly debounceMs?: number;
  /** File change classes that may fire the trigger (default all). */
  readonly events?: readonly WorkflowTriggerFileChangeType[];
  /** Optional declared JSON workflow variable receiving event metadata. */
  readonly eventInputVariable?: string;
}

/** Webhook configuration accepted on create (adds one-time secret material). */
export interface WorkflowWebhookTriggerConfigInput {
  /** Normalized absolute URL path matched by the listener. */
  readonly path: string;
  /** Bind address (default `127.0.0.1`; non-loopback requires host policy opt-in). */
  readonly bindAddress?: string;
  /** Port (`0` requests an operating-system assigned ephemeral port). */
  readonly port?: number;
  /** Maximum accepted request body bytes (default 16384). */
  readonly maxBodyBytes?: number;
  /** Header carrying caller-provided idempotency keys. */
  readonly idempotencyHeader?: string;
  /** Optional declared JSON workflow variable receiving parsed request payload. */
  readonly eventInputVariable?: string;
  /** Shared secret (16..256 chars); generated by the host when omitted. */
  readonly secret?: string;
}

/** Trigger configuration input union accepted by create validation. */
export type WorkflowTriggerConfigInput =
  | WorkflowScheduleTriggerConfig
  | WorkflowFileWatchTriggerConfigInput
  | WorkflowWebhookTriggerConfigInput;

/** Normalized trigger creation request before document validation. */
export interface WorkflowTriggerNormalizedInput {
  readonly triggerId?: string;
  readonly kind: WorkflowTriggerKind;
  readonly name?: string;
  readonly config: WorkflowTriggerConfig;
  readonly inputs: Readonly<Record<string, WorkflowJsonValue>>;
  readonly maxConcurrency: number;
  readonly maxRunsPerMinute: number;
  readonly enabled: boolean;
  /** Locally generated or caller-provided webhook secret (never persisted plaintext). */
  readonly webhookSecret?: string;
  /** True when the caller supplied the webhook secret. */
  readonly webhookSecretProvided: boolean;
}

/** Runtime trigger controller contract exposed through `WorkflowRuntime.triggers`. */
export interface WorkflowTriggerController {
  create(
    request: WorkflowTriggerCreateRequest,
  ): Promise<WorkflowTriggerCreateResult>;
  list(request?: WorkflowTriggerListRequest): readonly WorkflowTriggerRecord[];
  get(triggerId: string): WorkflowTriggerRecord | null;
  pause(triggerId: string): Promise<WorkflowTriggerStateResult>;
  resume(triggerId: string): Promise<WorkflowTriggerStateResult>;
  delete(triggerId: string): Promise<WorkflowTriggerDeleteResult>;
  cancelRuns(triggerId: string): Promise<WorkflowTriggerCancelRunsResult>;
  listEvents(
    request?: WorkflowTriggerListEventsRequest,
  ): readonly WorkflowTriggerEventRecord[];
  start(): Promise<void>;
  onRunTerminal(runId: string): void;
  dispose(): void;
}

/** Request payload accepted when creating a durable workflow trigger. */
export interface WorkflowTriggerCreateRequest {
  readonly triggerId?: string;
  readonly document: unknown;
  readonly kind: WorkflowTriggerKind;
  readonly name?: string;
  readonly config: WorkflowTriggerConfigInput;
  readonly inputs?: Readonly<Record<string, WorkflowJsonValue>>;
  readonly maxConcurrency?: number;
  readonly maxRunsPerMinute?: number;
  readonly enabled?: boolean;
}

/** Persisted durable trigger definition surfaced to hosts and UI. */
export interface WorkflowTriggerRecord {
  readonly triggerId: string;
  readonly workflowId: string;
  readonly workflowName: string;
  readonly documentSha256: string;
  readonly kind: WorkflowTriggerKind;
  readonly name: string;
  readonly state: WorkflowTriggerState;
  readonly config: WorkflowTriggerConfig;
  readonly inputs: Readonly<Record<string, WorkflowJsonValue>>;
  readonly maxConcurrency: number;
  readonly maxRunsPerMinute: number;
  readonly nextFireAt: string | null;
  readonly lastFiredAt: string | null;
  readonly lastError: WorkflowStructuredError | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Whether a webhook trigger has persistent secret material configured. */
  readonly webhookSecretConfigured?: boolean;
  /** Live listener binding metadata for active webhook triggers. */
  readonly listener?: {
    readonly bindAddress: string;
    readonly port: number;
    readonly path: string;
  } | null;
}

/** Persisted trigger event record linking one trigger firing to a workflow run. */
export interface WorkflowTriggerEventRecord {
  readonly eventId: string;
  readonly triggerId: string;
  readonly kind: WorkflowTriggerKind;
  readonly idempotencyKey: string;
  readonly status: WorkflowTriggerEventStatus;
  readonly runId: string | null;
  readonly error: WorkflowStructuredError | null;
  readonly detail: WorkflowJsonObject;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Result returned after creating a trigger (includes one-time webhook secret if generated). */
export interface WorkflowTriggerCreateResult {
  readonly trigger: WorkflowTriggerRecord;
  /** One-time generated secret returned only when the caller did not provide one. */
  readonly generatedWebhookSecret?: string;
}

/** Request payload accepted when listing triggers. */
export interface WorkflowTriggerListRequest {
  readonly workflowId?: string;
}

/** Result returned when listing triggers. */
export interface WorkflowTriggerListResult {
  readonly triggers: readonly WorkflowTriggerRecord[];
}

/** Request payload accepted for trigger state mutations. */
export interface WorkflowTriggerIdRequest {
  readonly triggerId: string;
}

/** Result returned after pausing or resuming a trigger. */
export interface WorkflowTriggerStateResult {
  readonly trigger: WorkflowTriggerRecord;
}

/** Result returned after deleting a trigger. */
export interface WorkflowTriggerDeleteResult {
  readonly triggerId: string;
  readonly deleted: boolean;
}

/** Request payload accepted when listing trigger events. */
export interface WorkflowTriggerListEventsRequest {
  readonly triggerId?: string;
  readonly limit?: number;
}

/** Result returned when listing trigger events. */
export interface WorkflowTriggerListEventsResult {
  readonly events: readonly WorkflowTriggerEventRecord[];
}

/** Result returned after cancelling active runs launched by a trigger. */
export interface WorkflowTriggerCancelRunsResult {
  readonly triggerId: string;
  readonly cancelledRunIds: readonly string[];
}

/** Request context passed to a trigger execution delegate. */
export interface WorkflowTriggerRunRequest {
  readonly triggerId: string;
  readonly triggerKind: WorkflowTriggerKind;
  readonly triggerName: string;
  readonly workflowId: string;
  readonly workflowName: string;
  /** Redacted workflow document snapshot persisted with the trigger. */
  readonly document: unknown;
  readonly inputs: Readonly<Record<string, WorkflowJsonValue>>;
  readonly idempotencyKey: string;
  readonly eventId: string;
  readonly eventPayload: WorkflowJsonValue;
}

/** Result required from a host trigger execution delegate after starting a run. */
export interface WorkflowTriggerRunDelegateResult {
  readonly runId: string;
  readonly workflowId?: string;
}

/**
 * Host execution delegate that must route trigger-initiated runs through the
 * same capability, approval, budget, and plugin lifecycle boundaries as manual runs.
 */
export type WorkflowTriggerRunDelegate = (
  request: WorkflowTriggerRunRequest,
) => Promise<WorkflowTriggerRunDelegateResult>;

/** Registered Vault `SourceRef` root available for file-watch triggers. */
export interface WorkflowTriggerSourceRoot {
  readonly sourceRefId: string;
  readonly rootPath: string;
  readonly includeGlobs?: readonly string[];
  readonly excludeGlobs?: readonly string[];
}

/** Injectable timer facade used for deterministic schedule tests. */
export interface WorkflowTriggerTimers {
  readonly setTimeout: (
    callback: () => void | Promise<void>,
    delayMs: number,
  ) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
}

/** Host policy controlling opt-in trigger capabilities and safety boundaries. */
export interface WorkflowTriggerPolicy {
  /** Whether schedule triggers may be created/started (default `true`). */
  readonly allowSchedule?: boolean;
  /** Whether file-watch triggers may be created/started (default `true`). */
  readonly allowFileWatch?: boolean;
  /** Whether webhook triggers may be created/started (default `false`). */
  readonly allowWebhook?: boolean;
  /** Whether non-loopback webhook bind addresses are permitted (default `false`). */
  readonly allowNonLoopbackWebhook?: boolean;
  /** Returns registered Vault `SourceRef` roots for file-watch confinement. */
  readonly sourceRoots?: () => readonly WorkflowTriggerSourceRoot[];
  /** Returns whether the host is currently air-gapped (webhook fails closed). */
  readonly isAirGapped?: () => boolean;
  /** Host delegate launching authorized workflow runs. */
  readonly runDelegate?: WorkflowTriggerRunDelegate;
  /** Optional timer facade for deterministic schedule evaluation/tests. */
  readonly timers?: WorkflowTriggerTimers;
  /** Optional deterministic ID source for trigger events. */
  readonly createEventId?: () => string;
  /** Optional deterministic trigger ID generator. */
  readonly createTriggerId?: () => string;
  /** Optional explicit webhook default port fallback. */
  readonly defaultWebhookPort?: number;
}

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_VARIABLE_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const SAFE_SOURCE_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_BIND_ADDRESS_RE = /^[A-Za-z0-9.:[\]-]{1,64}$/;
const SAFE_HEADER_RE = /^x-[a-z0-9-]{1,60}$/;
const SAFE_WEBHOOK_PATH_RE = /^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*\/?$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function triggerError(
  message: string,
  code: WorkflowErrorCode = "INVALID_CONFIG",
): never {
  throw new WorkflowError(code, message);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertAllowedKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  path: string,
): void {
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_KEYS.has(key)) {
      triggerError(`${path}.${key} is a forbidden key.`, "PROTOTYPE_POLLUTION");
    }
    if (!allowed.has(key)) {
      triggerError(`${path}.${key} is not a supported field.`);
    }
  }
}

function requireSafeString(
  value: unknown,
  path: string,
  minLength: number,
  maxLength: number,
): string {
  if (typeof value !== "string") {
    triggerError(`${path} must be a string.`);
  }
  if (
    value.length < minLength ||
    value.length > maxLength ||
    value.trim().length === 0 ||
    CONTROL_CHARS_RE.test(value)
  ) {
    triggerError(
      `${path} must be a bounded string of ${minLength}..${maxLength} characters.`,
    );
  }
  return value;
}

function readOptionalInteger(
  value: unknown,
  path: string,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined) {
    return fallback;
  }
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    triggerError(`${path} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function validateEventInputVariable(
  value: unknown,
  path: string,
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const variable = requireSafeString(value, path, 1, 64);
  if (!SAFE_VARIABLE_RE.test(variable)) {
    triggerError(`${path} must be a safe declared workflow variable name.`);
  }
  return variable;
}

/**
 * Validates a relative POSIX glob pattern used for file-watch matching.
 *
 * @param raw Raw glob string.
 * @param path Diagnostic path label.
 * @returns Bounded glob string.
 */
export function assertWorkflowTriggerGlob(raw: unknown, path: string): string {
  const glob = requireSafeString(
    raw,
    path,
    1,
    WORKFLOW_TRIGGER_LIMITS.fileWatch.maxGlobChars,
  );
  if (
    glob.startsWith("/") ||
    glob.includes("\\") ||
    glob.split("/").includes("..")
  ) {
    triggerError(`${path} must be a relative POSIX glob without traversal.`);
  }
  return glob;
}

/**
 * Validates an IANA timezone identifier using the runtime Intl database.
 *
 * @param raw Candidate timezone string.
 * @param path Diagnostic path label.
 * @returns Validated timezone identifier.
 */
export function assertWorkflowTriggerTimezone(
  raw: unknown,
  path = "config.timezone",
): string {
  const timezone = requireSafeString(
    raw,
    path,
    1,
    WORKFLOW_TRIGGER_LIMITS.schedule.maxTimezoneChars,
  );
  if (!/^[A-Za-z0-9_+\-/]+$/.test(timezone)) {
    triggerError(`${path} must be a valid IANA timezone identifier.`);
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(
      new Date(0),
    );
  } catch {
    triggerError(`${path} must be a valid IANA timezone identifier.`);
  }
  return timezone;
}

/** Parsed five-field cron expression sets. */
export interface ParsedWorkflowCronExpression {
  readonly minutes: readonly number[];
  readonly hours: readonly number[];
  readonly daysOfMonth: readonly number[];
  readonly months: readonly number[];
  readonly daysOfWeek: readonly number[];
  readonly dayOfMonthRestricted: boolean;
  readonly dayOfWeekRestricted: boolean;
}

function parseCronField(
  raw: string,
  min: number,
  max: number,
  fieldName: string,
): { readonly values: number[]; readonly restricted: boolean } {
  if (raw.length === 0) {
    triggerError(`cron ${fieldName} field must not be empty.`);
  }
  const values = new Set<number>();
  let restricted = true;
  for (const part of raw.split(",")) {
    if (part.length === 0) {
      triggerError(`cron ${fieldName} field contains an empty list entry.`);
    }
    const slashParts = part.split("/");
    if (slashParts.length > 2) {
      triggerError(`cron ${fieldName} field contains an invalid step.`);
    }
    const rangeRaw = slashParts[0]!;
    let step = 1;
    if (slashParts.length === 2) {
      const stepRaw = slashParts[1]!;
      if (!/^[0-9]{1,4}$/.test(stepRaw)) {
        triggerError(`cron ${fieldName} step must be a positive integer.`);
      }
      step = Number(stepRaw);
      if (!Number.isInteger(step) || step < 1) {
        triggerError(`cron ${fieldName} step must be a positive integer.`);
      }
    }
    let start: number;
    let end: number;
    if (rangeRaw === "*") {
      start = min;
      end = max;
      if (slashParts.length === 1 && raw !== "*") {
        restricted = true;
      } else if (raw === "*") {
        restricted = false;
      }
    } else if (/^[0-9]{1,4}$/.test(rangeRaw)) {
      start = Number(rangeRaw);
      end = slashParts.length === 2 ? max : start;
      restricted = true;
    } else if (/^[0-9]{1,4}-[0-9]{1,4}$/.test(rangeRaw)) {
      const [left, right] = rangeRaw.split("-");
      start = Number(left);
      end = Number(right);
      restricted = true;
    } else {
      triggerError(`cron ${fieldName} field contains an invalid token.`);
    }
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < min ||
      end > max ||
      start > end
    ) {
      triggerError(`cron ${fieldName} range must stay within ${min}..${max}.`);
    }
    for (let value = start; value <= end; value += step) {
      values.add(value);
    }
  }
  if (values.size === 0) {
    triggerError(`cron ${fieldName} field selects no values.`);
  }
  return { values: [...values].sort((a, b) => a - b), restricted };
}

/**
 * Parses and validates a bounded five-field cron expression.
 *
 * @param expression Five-field cron expression.
 * @returns Parsed cron field sets.
 * @throws {WorkflowError} With `INVALID_CONFIG` for malformed expressions.
 */
export function parseWorkflowCronExpression(
  expression: string,
): ParsedWorkflowCronExpression {
  const trimmed = expression.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > WORKFLOW_TRIGGER_LIMITS.schedule.maxCronExpressionChars
  ) {
    triggerError(
      `cron expression must be 1..${WORKFLOW_TRIGGER_LIMITS.schedule.maxCronExpressionChars} characters.`,
    );
  }
  const fields = trimmed.split(/\s+/);
  if (fields.length !== 5) {
    triggerError(
      "cron expression must contain exactly five fields (minute hour day-of-month month day-of-week).",
    );
  }
  const minutes = parseCronField(fields[0]!, 0, 59, "minute");
  const hours = parseCronField(fields[1]!, 0, 23, "hour");
  const daysOfMonth = parseCronField(fields[2]!, 1, 31, "day-of-month");
  const months = parseCronField(fields[3]!, 1, 12, "month");
  const rawDaysOfWeek = parseCronField(fields[4]!, 0, 7, "day-of-week");
  const normalizedDow = new Set<number>();
  for (const day of rawDaysOfWeek.values) {
    normalizedDow.add(day === 7 ? 0 : day);
  }
  return {
    minutes: minutes.values,
    hours: hours.values,
    daysOfMonth: daysOfMonth.values,
    months: months.values,
    daysOfWeek: [...normalizedDow].sort((a, b) => a - b),
    dayOfMonthRestricted: fields[2] !== "*",
    dayOfWeekRestricted: fields[4] !== "*",
  };
}

/** Parsed local wall-clock components returned by timezone formatting. */
interface TimeZoneParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly weekday: number;
}

const WEEKDAY_MAP: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const MAX_TIMEZONE_FORMATTER_CACHE_SIZE = 256;
const TIMEZONE_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function getTimeZoneFormatter(timezone: string): Intl.DateTimeFormat {
  const key = timezone.toLowerCase();
  let formatter = TIMEZONE_FORMATTER_CACHE.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    if (TIMEZONE_FORMATTER_CACHE.size >= MAX_TIMEZONE_FORMATTER_CACHE_SIZE) {
      const oldestKey = TIMEZONE_FORMATTER_CACHE.keys().next().value;
      if (oldestKey !== undefined) {
        TIMEZONE_FORMATTER_CACHE.delete(oldestKey);
      }
    }
    TIMEZONE_FORMATTER_CACHE.set(key, formatter);
  }
  return formatter;
}

function getTimeZoneParts(ms: number, timezone: string): TimeZoneParts {
  const formatter = getTimeZoneFormatter(timezone);
  const parts = formatter.formatToParts(new Date(ms));
  const lookup = (type: string): string =>
    parts.find((part) => part.type === type)?.value ?? "0";
  const weekdayRaw = lookup("weekday");
  return {
    year: Number(lookup("year")),
    month: Number(lookup("month")),
    day: Number(lookup("day")),
    hour: Number(lookup("hour")) % 24,
    minute: Number(lookup("minute")),
    second: Number(lookup("second")),
    weekday: WEEKDAY_MAP[weekdayRaw] ?? 0,
  };
}

function localWallTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): number | null {
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let candidate = wallAsUtc;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = getTimeZoneParts(candidate, timezone);
    const renderedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
      0,
    );
    const offset = renderedAsUtc - candidate;
    const next = wallAsUtc - offset;
    if (next === candidate) {
      break;
    }
    candidate = next;
  }
  const matchesWallTime = (ms: number): boolean => {
    const check = getTimeZoneParts(ms, timezone);
    return (
      check.year === year &&
      check.month === month &&
      check.day === day &&
      check.hour === hour &&
      check.minute === minute
    );
  };
  if (!matchesWallTime(candidate)) {
    return null;
  }
  // During DST fall-back overlaps (notably in UTC-positive zones), iterative
  // offset lookup can converge to the second occurrence. Prefer the earliest.
  let earliest = candidate;
  for (const stepMs of [3_600_000, 1_800_000]) {
    if (matchesWallTime(earliest - stepMs)) {
      earliest -= stepMs;
    }
  }
  return earliest;
}

/**
 * Computes the next UTC timestamp strictly after `fromMs` matching a parsed
 * five-field cron expression in an explicit IANA timezone. Handles DST gaps by
 * skipping nonexistent local wall-clock times and resolves overlaps to the first
 * matching occurrence.
 *
 * @param parsed Parsed cron expression.
 * @param timezone Validated IANA timezone identifier.
 * @param fromMs Reference UTC timestamp in milliseconds.
 * @returns Next matching UTC timestamp or `null` when absent within search bound.
 */
export function computeNextWorkflowCronFireMs(
  parsed: ParsedWorkflowCronExpression,
  timezone: string,
  fromMs: number,
): number | null {
  if (!Number.isFinite(fromMs)) {
    return null;
  }
  const startMinuteMs = Math.floor(fromMs / 60_000) * 60_000 + 60_000;
  const startParts = getTimeZoneParts(startMinuteMs, timezone);
  const baseLocalDate = Date.UTC(
    startParts.year,
    startParts.month - 1,
    startParts.day,
  );
  const monthSet = new Set(parsed.months);
  const domSet = new Set(parsed.daysOfMonth);
  const dowSet = new Set(parsed.daysOfWeek);
  for (
    let dayOffset = 0;
    dayOffset < WORKFLOW_TRIGGER_LIMITS.schedule.maxCronSearchDays;
    dayOffset += 1
  ) {
    const localDay = new Date(baseLocalDate + dayOffset * 86_400_000);
    const year = localDay.getUTCFullYear();
    const month = localDay.getUTCMonth() + 1;
    const day = localDay.getUTCDate();
    const weekday = localDay.getUTCDay();
    if (!monthSet.has(month)) {
      continue;
    }
    const domMatch = domSet.has(day);
    const dowMatch = dowSet.has(weekday);
    let dayMatch: boolean;
    if (parsed.dayOfMonthRestricted && parsed.dayOfWeekRestricted) {
      dayMatch = domMatch || dowMatch;
    } else if (parsed.dayOfMonthRestricted) {
      dayMatch = domMatch;
    } else if (parsed.dayOfWeekRestricted) {
      dayMatch = dowMatch;
    } else {
      dayMatch = true;
    }
    if (!dayMatch) {
      continue;
    }
    for (const hour of parsed.hours) {
      for (const minute of parsed.minutes) {
        const candidate = localWallTimeToUtcMs(
          year,
          month,
          day,
          hour,
          minute,
          timezone,
        );
        if (candidate !== null && candidate > fromMs) {
          if (candidate >= startMinuteMs || dayOffset > 0) {
            return candidate;
          }
        }
      }
    }
  }
  return null;
}

/**
 * Computes the next scheduled firing timestamp strictly after `fromMs` for a
 * validated schedule configuration.
 *
 * @param config Validated schedule trigger configuration.
 * @param fromMs Reference timestamp in milliseconds.
 * @returns Next firing timestamp in milliseconds.
 * @throws {WorkflowError} If a cron expression cannot match within the bound.
 */
export function computeNextWorkflowScheduleFireMs(
  config: Pick<WorkflowScheduleTriggerConfig, "schedule" | "timezone">,
  fromMs: number,
): number {
  if (config.schedule.type === "interval") {
    return fromMs + config.schedule.everyMs;
  }
  const parsed = parseWorkflowCronExpression(config.schedule.expression);
  const next = computeNextWorkflowCronFireMs(parsed, config.timezone, fromMs);
  if (next === null) {
    triggerError(
      "cron schedule does not match any time within the bounded search window.",
    );
  }
  return next;
}

/**
 * Validates and normalizes a trigger configuration for its declared kind.
 *
 * @param kind Trigger kind.
 * @param raw Raw configuration object.
 * @returns Normalized persisted config plus optional webhook secret.
 */
export function validateWorkflowTriggerConfig(
  kind: WorkflowTriggerKind,
  raw: unknown,
): {
  readonly config: WorkflowTriggerConfig;
  readonly secret?: string;
} {
  if (!isPlainWorkflowRecord(raw)) {
    triggerError("config must be a plain object.");
  }
  const record = raw as Record<string, unknown>;
  if (kind === "schedule") {
    assertAllowedKeys(
      record,
      new Set(["schedule", "timezone", "catchUp", "eventInputVariable"]),
      "config",
    );
    if (!isPlainRecord(record.schedule)) {
      triggerError("config.schedule must be a plain object.");
    }
    const scheduleRaw = record.schedule;
    const scheduleType = scheduleRaw.type;
    let schedule: WorkflowTriggerScheduleSpec;
    if (scheduleType === "interval") {
      assertAllowedKeys(
        scheduleRaw,
        new Set(["type", "everyMs"]),
        "config.schedule",
      );
      const everyMs = readOptionalInteger(
        scheduleRaw.everyMs,
        "config.schedule.everyMs",
        WORKFLOW_TRIGGER_LIMITS.schedule.minIntervalMs,
        WORKFLOW_TRIGGER_LIMITS.schedule.maxIntervalMs,
        0,
      );
      if (everyMs === 0) {
        triggerError(
          "config.schedule.everyMs is required for interval schedules.",
        );
      }
      schedule = { type: "interval", everyMs };
    } else if (scheduleType === "cron") {
      assertAllowedKeys(
        scheduleRaw,
        new Set(["type", "expression"]),
        "config.schedule",
      );
      const expression = requireSafeString(
        scheduleRaw.expression,
        "config.schedule.expression",
        1,
        WORKFLOW_TRIGGER_LIMITS.schedule.maxCronExpressionChars,
      );
      parseWorkflowCronExpression(expression);
      schedule = { type: "cron", expression: expression.trim() };
    } else {
      triggerError('config.schedule.type must be "interval" or "cron".');
    }
    const timezone = assertWorkflowTriggerTimezone(record.timezone);
    const catchUpRaw = record.catchUp;
    if (catchUpRaw !== "skip" && catchUpRaw !== "run-once") {
      triggerError('config.catchUp must be "skip" or "run-once".');
    }
    const eventInputVariable = validateEventInputVariable(
      record.eventInputVariable,
      "config.eventInputVariable",
    );
    return {
      config: {
        schedule,
        timezone,
        catchUp: catchUpRaw,
        ...(eventInputVariable !== undefined ? { eventInputVariable } : {}),
      },
    };
  }
  if (kind === "file-watch") {
    assertAllowedKeys(
      record,
      new Set([
        "sourceRefId",
        "includeGlobs",
        "excludeGlobs",
        "debounceMs",
        "events",
        "eventInputVariable",
      ]),
      "config",
    );
    const sourceRefId = requireSafeString(
      record.sourceRefId,
      "config.sourceRefId",
      1,
      128,
    );
    if (!SAFE_SOURCE_REF_RE.test(sourceRefId)) {
      triggerError("config.sourceRefId must be a safe SourceRef identifier.");
    }
    const readGlobList = (
      value: unknown,
      path: string,
      fallback: readonly string[],
    ): readonly string[] => {
      if (value === undefined) {
        return fallback;
      }
      if (!Array.isArray(value)) {
        triggerError(`${path} must be an array of glob patterns.`);
      }
      if (value.length > WORKFLOW_TRIGGER_LIMITS.fileWatch.maxGlobs) {
        triggerError(
          `${path} must not exceed ${WORKFLOW_TRIGGER_LIMITS.fileWatch.maxGlobs} entries.`,
        );
      }
      return value.map((entry, index) =>
        assertWorkflowTriggerGlob(entry, `${path}[${index}]`),
      );
    };
    const includeGlobs = readGlobList(
      record.includeGlobs,
      "config.includeGlobs",
      ["**/*"],
    );
    if (includeGlobs.length === 0) {
      triggerError("config.includeGlobs must contain at least one pattern.");
    }
    const excludeGlobs = readGlobList(
      record.excludeGlobs,
      "config.excludeGlobs",
      [],
    );
    const debounceMs = readOptionalInteger(
      record.debounceMs,
      "config.debounceMs",
      WORKFLOW_TRIGGER_LIMITS.fileWatch.minDebounceMs,
      WORKFLOW_TRIGGER_LIMITS.fileWatch.maxDebounceMs,
      WORKFLOW_TRIGGER_LIMITS.fileWatch.defaultDebounceMs,
    );
    const allowedEvents: readonly WorkflowTriggerFileChangeType[] = [
      "add",
      "change",
      "delete",
    ];
    let events: WorkflowTriggerFileChangeType[] = [...allowedEvents];
    if (record.events !== undefined) {
      if (!Array.isArray(record.events) || record.events.length === 0) {
        triggerError(
          'config.events must be a non-empty array of "add", "change", or "delete".',
        );
      }
      const seen = new Set<WorkflowTriggerFileChangeType>();
      for (const entry of record.events) {
        if (entry !== "add" && entry !== "change" && entry !== "delete") {
          triggerError(
            'config.events entries must be "add", "change", or "delete".',
          );
        }
        seen.add(entry);
      }
      events = [...seen];
    }
    const eventInputVariable = validateEventInputVariable(
      record.eventInputVariable,
      "config.eventInputVariable",
    );
    return {
      config: {
        sourceRefId,
        includeGlobs,
        excludeGlobs,
        debounceMs,
        events,
        ...(eventInputVariable !== undefined ? { eventInputVariable } : {}),
      },
    };
  }
  assertAllowedKeys(
    record,
    new Set([
      "path",
      "bindAddress",
      "port",
      "maxBodyBytes",
      "idempotencyHeader",
      "eventInputVariable",
      "secret",
    ]),
    "config",
  );
  const path = requireSafeString(record.path, "config.path", 1, 128);
  if (!SAFE_WEBHOOK_PATH_RE.test(path) || path.includes("..")) {
    triggerError(
      "config.path must be a normalized absolute path such as /hooks/workflow.",
    );
  }
  const bindAddress =
    record.bindAddress === undefined
      ? WORKFLOW_TRIGGER_LIMITS.webhook.defaultBindAddress
      : requireSafeString(record.bindAddress, "config.bindAddress", 1, 64);
  if (!SAFE_BIND_ADDRESS_RE.test(bindAddress)) {
    triggerError("config.bindAddress must be a safe IP address or hostname.");
  }
  const port = readOptionalInteger(record.port, "config.port", 0, 65_535, 0);
  const maxBodyBytes = readOptionalInteger(
    record.maxBodyBytes,
    "config.maxBodyBytes",
    WORKFLOW_TRIGGER_LIMITS.webhook.minBodyBytes,
    WORKFLOW_TRIGGER_LIMITS.webhook.maxBodyBytes,
    WORKFLOW_TRIGGER_LIMITS.webhook.defaultMaxBodyBytes,
  );
  const idempotencyHeader =
    record.idempotencyHeader === undefined
      ? "x-kveria-idempotency-key"
      : requireSafeString(
          record.idempotencyHeader,
          "config.idempotencyHeader",
          3,
          64,
        ).toLowerCase();
  if (!SAFE_HEADER_RE.test(idempotencyHeader)) {
    triggerError(
      "config.idempotencyHeader must be a lowercase x-* header name.",
    );
  }
  const eventInputVariable = validateEventInputVariable(
    record.eventInputVariable,
    "config.eventInputVariable",
  );
  let secret: string | undefined;
  if (record.secret !== undefined) {
    secret = requireSafeString(
      record.secret,
      "config.secret",
      WORKFLOW_TRIGGER_LIMITS.webhook.minSecretChars,
      WORKFLOW_TRIGGER_LIMITS.webhook.maxSecretChars,
    );
  }
  return {
    config: {
      path,
      bindAddress,
      port,
      maxBodyBytes,
      idempotencyHeader,
      ...(eventInputVariable !== undefined ? { eventInputVariable } : {}),
    },
    ...(secret !== undefined ? { secret } : {}),
  };
}

/**
 * Validates trigger creation metadata and config before document resolution.
 *
 * @param raw Raw create request payload.
 * @returns Normalized trigger input metadata.
 * @throws {WorkflowError} With `INVALID_CONFIG` or `VALIDATION_ERROR` on invalid input.
 */
export function validateWorkflowTriggerCreateInput(
  raw: unknown,
): WorkflowTriggerNormalizedInput {
  if (!isPlainWorkflowRecord(raw)) {
    triggerError(
      "Trigger create request must be a plain object.",
      "VALIDATION_ERROR",
    );
  }
  const record = raw as Record<string, unknown>;
  assertAllowedKeys(
    record,
    new Set([
      "triggerId",
      "document",
      "kind",
      "name",
      "config",
      "inputs",
      "maxConcurrency",
      "maxRunsPerMinute",
      "enabled",
    ]),
    "trigger",
  );
  let triggerId: string | undefined;
  if (record.triggerId !== undefined) {
    triggerId = requireSafeString(record.triggerId, "triggerId", 1, 128);
    if (!SAFE_ID_RE.test(triggerId)) {
      triggerError(
        "triggerId must be a safe bounded identifier.",
        "VALIDATION_ERROR",
      );
    }
  }
  const kind = record.kind;
  if (kind !== "schedule" && kind !== "file-watch" && kind !== "webhook") {
    triggerError('kind must be "schedule", "file-watch", or "webhook".');
  }
  let name: string | undefined;
  if (record.name !== undefined) {
    name = requireSafeString(record.name, "name", 1, 128);
  }
  const { config, secret } = validateWorkflowTriggerConfig(kind, record.config);
  const inputsRaw = record.inputs ?? {};
  if (!isPlainWorkflowRecord(inputsRaw)) {
    triggerError("inputs must be a plain object.", "VALIDATION_ERROR");
  }
  assertSafeWorkflowJsonValue(inputsRaw, {
    path: "inputs",
    maxBytes: 64 * 1024,
  });
  const inputs = inputsRaw as Readonly<Record<string, WorkflowJsonValue>>;
  if (record.enabled !== undefined && typeof record.enabled !== "boolean") {
    triggerError("enabled must be a boolean.", "VALIDATION_ERROR");
  }
  const maxConcurrency = readOptionalInteger(
    record.maxConcurrency,
    "maxConcurrency",
    WORKFLOW_TRIGGER_LIMITS.minConcurrency,
    WORKFLOW_TRIGGER_LIMITS.maxConcurrency,
    WORKFLOW_TRIGGER_LIMITS.defaultConcurrency,
  );
  const maxRunsPerMinute = readOptionalInteger(
    record.maxRunsPerMinute,
    "maxRunsPerMinute",
    WORKFLOW_TRIGGER_LIMITS.minRunsPerMinute,
    WORKFLOW_TRIGGER_LIMITS.maxRunsPerMinute,
    WORKFLOW_TRIGGER_LIMITS.defaultRunsPerMinute,
  );
  return {
    ...(triggerId !== undefined ? { triggerId } : {}),
    kind,
    ...(name !== undefined ? { name } : {}),
    config,
    inputs,
    maxConcurrency,
    maxRunsPerMinute,
    enabled: record.enabled !== false,
    ...(secret !== undefined ? { webhookSecret: secret } : {}),
    webhookSecretProvided: secret !== undefined,
  };
}

function globToRegExpSource(pattern: string): string {
  let normalized = pattern.replace(/^\.\//, "");
  if (normalized.endsWith("/")) {
    normalized = `${normalized}**/*`;
  }
  let out = "";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index]!;
    if (char === "*") {
      const next = normalized[index + 1];
      if (next === "*") {
        const after = normalized[index + 2];
        if (after === "/") {
          out += "(?:.*/)?";
          index += 2;
        } else {
          out += ".*";
          index += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (char === "?") {
      out += "[^/]";
    } else if (char === "{") {
      const end = normalized.indexOf("}", index);
      if (end > index) {
        const options = normalized
          .slice(index + 1, end)
          .split(",")
          .map((item) => item.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        out += `(?:${options.join("|")})`;
        index = end;
      } else {
        out += "\\{";
      }
    } else if (/[.+^$()|[\]\\]/.test(char)) {
      out += `\\${char}`;
    } else {
      out += char;
    }
  }
  return `^${out}$`;
}

/**
 * Compiles validated relative POSIX glob patterns into a bounded matcher.
 *
 * Complexity: Time `O(P + G)` per path where `P` is path length and `G` is regex work.
 *
 * @param patterns Relative POSIX glob patterns.
 * @returns Deterministic matcher over normalized relative POSIX paths.
 */
export function compileWorkflowTriggerGlobs(
  patterns: readonly string[],
): (relativePath: string) => boolean {
  const regexes = patterns.map((pattern) => {
    try {
      return new RegExp(globToRegExpSource(pattern), "u");
    } catch {
      triggerError("config contains an invalid glob pattern.");
    }
  });
  return (relativePath: string): boolean => {
    const normalized = relativePath.replace(/^\.\//, "");
    return regexes.some((regex) => regex.test(normalized));
  };
}

/**
 * Tests whether a relative POSIX path matches include/exclude glob lists.
 *
 * @param relativePath Relative POSIX path.
 * @param includeGlobs Include pattern list.
 * @param excludeGlobs Exclude pattern list.
 * @returns True when included and not excluded.
 */
export function matchesWorkflowTriggerPath(
  relativePath: string,
  includeGlobs: readonly string[],
  excludeGlobs: readonly string[],
): boolean {
  const include = compileWorkflowTriggerGlobs(includeGlobs);
  if (!include(relativePath)) {
    return false;
  }
  if (excludeGlobs.length > 0) {
    const exclude = compileWorkflowTriggerGlobs(excludeGlobs);
    return !exclude(relativePath);
  }
  return true;
}

/**
 * Checks whether a webhook bind address is loopback-only.
 *
 * @param bindAddress Candidate bind address.
 * @returns True for loopback IPv4/IPv6/hostname bindings.
 */
export function isLoopbackBindAddress(bindAddress: string): boolean {
  const lowered = bindAddress.trim().toLowerCase();
  return (
    lowered === "127.0.0.1" || lowered === "::1" || lowered === "localhost"
  );
}
