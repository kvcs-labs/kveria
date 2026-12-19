import { randomUUID } from "node:crypto";
import { PluginHostError } from "../host/types.ts";
import type { PluginLifecycleManager } from "../lifecycle/manager.ts";
import type {
  ActivePluginMotionNodeEntry,
  PluginMotionNodeMode,
} from "../lifecycle/types.ts";

/** Default maximum serialized payload bytes accepted by a plugin motion node call. */
export const MOTION_PLUGIN_NODE_DEFAULT_PAYLOAD_BYTES = 262_144;

/** Default maximum concurrent calls per plugin motion node. */
export const MOTION_PLUGIN_NODE_DEFAULT_CONCURRENCY = 4;

/** Default maximum calls per second per plugin motion node. */
export const MOTION_PLUGIN_NODE_DEFAULT_CALLS_PER_SECOND = 30;

/** Default maximum total in-flight calls across one bridge. */
export const MOTION_PLUGIN_NODE_DEFAULT_IN_FLIGHT = 64;

/** Hard maximum response bytes accepted from a plugin motion node runtime. */
export const MOTION_PLUGIN_NODE_MAX_OUTPUT_BYTES = 2_097_152;

/** Bounded usage metadata returned by a sandboxed plugin motion executor. */
export interface PluginMotionNodeUsage {
  readonly steps?: number;
  readonly operations?: number;
  readonly iterations?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly totalTokens?: number;
  readonly costUsd?: number;
}

/** Safe generator output envelope returned by a plugin motion node. */
export interface PluginMotionNodeGeneratorResult {
  readonly output: {
    readonly nodes: readonly unknown[];
    readonly edges: readonly unknown[];
    readonly strokes: readonly unknown[];
    readonly tracks?: readonly unknown[];
  };
  readonly usage?: PluginMotionNodeUsage;
}

/** Safe behavior event returned by a behavior-mode plugin motion node. */
export interface PluginMotionNodeBehaviorEvent {
  readonly name: string;
  readonly payload?: unknown;
}

/** Safe behavior result envelope returned by a behavior-mode plugin motion node. */
export interface PluginMotionNodeBehaviorResult {
  readonly state?: Readonly<Record<string, unknown>>;
  readonly action?: Readonly<Record<string, unknown>>;
  readonly actions?: readonly Readonly<Record<string, unknown>>[];
  readonly events?: readonly PluginMotionNodeBehaviorEvent[];
}

/** Normalized result returned by {@link PluginMotionNodeExecutorBridge.execute}. */
export type PluginMotionNodeExecutionResult =
  PluginMotionNodeGeneratorResult | PluginMotionNodeBehaviorResult;

/** Request passed to {@link PluginMotionNodeExecutorBridge.execute}. */
export interface PluginMotionNodeBridgeRequest {
  readonly pluginId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly mode?: PluginMotionNodeMode;
  readonly nodeId: string;
  readonly timeMs: number;
  readonly frame: number;
  readonly fps: number;
  readonly durationMs: number;
  readonly seed?: number;
  readonly config?: Readonly<Record<string, unknown>>;
  /** Optional behavior tick delta and actor/world snapshots for future actors. */
  readonly dtMs?: number;
  readonly actor?: Readonly<Record<string, unknown>>;
  readonly world?: Readonly<Record<string, unknown>>;
  readonly events?: readonly unknown[];
  readonly signal?: AbortSignal;
  readonly vaultId?: string;
  readonly sessionId?: string;
  readonly sourceRefId?: string;
  readonly approvedCapabilities?: readonly string[];
  readonly timeoutMs?: number;
}

/** Options accepted by {@link PluginMotionNodeExecutorBridge}. */
export interface PluginMotionNodeExecutorBridgeOptions {
  /** Active lifecycle manager owning isolated plugin runtimes. */
  readonly manager: Pick<
    PluginLifecycleManager,
    "getActiveContributions" | "invokePluginMotionNode" | "invokePlugin"
  >;
  /** Default max concurrent invocations per plugin motion node. */
  readonly defaultMaxConcurrency?: number;
  /** Default max serialized payload bytes per invocation. */
  readonly defaultMaxPayloadBytes?: number;
  /** Default max invocations per second per plugin motion node. */
  readonly defaultMaxCallsPerSecond?: number;
  /** Optional global maximum in-flight invocations across the bridge. */
  readonly maxTotalInFlight?: number;
  /** Optional global maximum accepted invocations across the bridge lifetime. */
  readonly maxTotalCalls?: number;
  /** Optional cancellation grace timeout in milliseconds. */
  readonly cancelTimeoutMs?: number;
}

const MAX_JSON_DEPTH = 20;
const MAX_ARRAY_LENGTH = 4096;
const MAX_OBJECT_ENTRIES = 4096;
const MAX_STRING_LENGTH = 131_072;
const MAX_MOTION_NODES = 256;
const MAX_MOTION_EDGES = 512;
const MAX_MOTION_STROKES = 128;
const MAX_MOTION_TRACKS = 256;
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const ALL_CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_TYPE_TOKEN_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_PLUGIN_ID_RE = /^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/;
const SAFE_EVENT_NAME_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/;
const GENERATOR_OUTPUT_KEYS = new Set(["nodes", "edges", "strokes", "tracks"]);
const BEHAVIOR_RESULT_KEYS = new Set(["state", "action", "actions", "events"]);
const USAGE_KEYS = new Set([
  "steps",
  "operations",
  "iterations",
  "inputTokens",
  "outputTokens",
  "totalTokens",
  "costUsd",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(message: string): never {
  throw new PluginHostError("INVALID_PLUGIN_CONFIG", message);
}

function assertSafeJson(
  value: unknown,
  path: string,
  depth = 0,
  maxStringLength = MAX_STRING_LENGTH,
): void {
  if (depth > MAX_JSON_DEPTH) {
    throw new PluginHostError(
      "LIMIT_EXCEEDED",
      `${path} exceeds maximum JSON nesting depth (${MAX_JSON_DEPTH}).`,
    );
  }
  if (
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return;
  }
  if (typeof value === "string") {
    if (value.length > maxStringLength || CONTROL_CHARS_RE.test(value)) {
      throw new PluginHostError(
        "LIMIT_EXCEEDED",
        `${path} exceeds bounded string content limits.`,
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_ARRAY_LENGTH) {
      throw new PluginHostError(
        "LIMIT_EXCEEDED",
        `${path} exceeds maximum array length (${MAX_ARRAY_LENGTH}).`,
      );
    }
    for (let index = 0; index < value.length; index += 1) {
      assertSafeJson(
        value[index],
        `${path}[${index}]`,
        depth + 1,
        maxStringLength,
      );
    }
    return;
  }
  if (!isPlainRecord(value)) {
    invalid(`${path} contains a non-JSON value.`);
  }
  const entries = Object.entries(value);
  if (entries.length > MAX_OBJECT_ENTRIES) {
    throw new PluginHostError(
      "LIMIT_EXCEEDED",
      `${path} exceeds maximum object entries (${MAX_OBJECT_ENTRIES}).`,
    );
  }
  for (const [key, child] of entries) {
    if (
      FORBIDDEN_KEYS.has(key) ||
      key.length === 0 ||
      key.length > 128 ||
      ALL_CONTROL_CHARS_RE.test(key)
    ) {
      invalid(`${path} contains an unsafe key "${key}".`);
    }
    assertSafeJson(child, `${path}.${key}`, depth + 1, maxStringLength);
  }
}

function byteLengthOfJson(value: unknown, path: string): number {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    invalid(`${path} is not JSON-serializable.`);
  }
  return new TextEncoder().encode(serialized).byteLength;
}

function requireByteLimit(
  value: unknown,
  path: string,
  maxBytes: number,
): void {
  if (byteLengthOfJson(value, path) > maxBytes) {
    throw new PluginHostError(
      "LIMIT_EXCEEDED",
      `${path} exceeds ${maxBytes} bytes.`,
    );
  }
}

function readUsage(raw: unknown): PluginMotionNodeUsage | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    invalid("Plugin motion node usage metadata must be a plain object.");
  }
  for (const key of Object.keys(raw)) {
    if (!USAGE_KEYS.has(key)) {
      invalid(`Plugin motion node usage contains unsupported field "${key}".`);
    }
  }
  const readInt = (
    field:
      | "steps"
      | "operations"
      | "iterations"
      | "inputTokens"
      | "outputTokens"
      | "totalTokens",
  ): number | undefined => {
    const value = raw[field];
    if (value === undefined) {
      return undefined;
    }
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < 0 ||
      value > 1_000_000_000
    ) {
      invalid(
        `Plugin motion node usage.${field} must be a bounded non-negative integer.`,
      );
    }
    return value;
  };
  const steps = readInt("steps");
  const operations = readInt("operations");
  const iterations = readInt("iterations");
  const inputTokens = readInt("inputTokens");
  const outputTokens = readInt("outputTokens");
  const totalTokens = readInt("totalTokens");
  let costUsd: number | undefined;
  if (raw.costUsd !== undefined) {
    if (
      typeof raw.costUsd !== "number" ||
      !Number.isFinite(raw.costUsd) ||
      raw.costUsd < 0 ||
      raw.costUsd > 1_000_000
    ) {
      invalid(
        "Plugin motion node usage.costUsd must be a bounded non-negative number.",
      );
    }
    costUsd = raw.costUsd;
  }
  return {
    ...(steps !== undefined ? { steps } : {}),
    ...(operations !== undefined ? { operations } : {}),
    ...(iterations !== undefined ? { iterations } : {}),
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}

function validateGeneratorResult(
  raw: unknown,
): PluginMotionNodeGeneratorResult {
  if (!isPlainRecord(raw)) {
    invalid(
      "Plugin motion generator node must return a plain object response.",
    );
  }
  for (const key of Object.keys(raw)) {
    if (key !== "output" && key !== "usage") {
      invalid(
        `Plugin motion generator node returned unsupported response field "${key}".`,
      );
    }
  }
  if (!Object.prototype.hasOwnProperty.call(raw, "output")) {
    invalid('Plugin motion generator node response requires "output".');
  }
  const output = raw.output;
  if (!isPlainRecord(output)) {
    invalid('Plugin motion generator node "output" must be a plain object.');
  }
  for (const key of Object.keys(output)) {
    if (!GENERATOR_OUTPUT_KEYS.has(key)) {
      invalid(
        `Plugin motion generator node output.${key} is not a supported field.`,
      );
    }
  }
  const readArray = (
    field: "nodes" | "edges" | "strokes" | "tracks",
    maxLength: number,
    required: boolean,
  ): readonly unknown[] => {
    const value = output[field];
    if (value === undefined) {
      if (required) {
        invalid(`Plugin motion generator node output.${field} is required.`);
      }
      return [];
    }
    if (!Array.isArray(value)) {
      invalid(`Plugin motion generator node output.${field} must be an array.`);
    }
    if (value.length > maxLength) {
      throw new PluginHostError(
        "LIMIT_EXCEEDED",
        `Plugin motion generator node output.${field} exceeds ${maxLength} entries.`,
      );
    }
    return value;
  };
  const nodes = readArray("nodes", MAX_MOTION_NODES, true);
  const edges = readArray("edges", MAX_MOTION_EDGES, true);
  const strokes = readArray("strokes", MAX_MOTION_STROKES, true);
  const tracks = readArray("tracks", MAX_MOTION_TRACKS, false);
  const normalizedOutput = {
    nodes,
    edges,
    strokes,
    ...(output.tracks !== undefined ? { tracks } : {}),
  };
  assertSafeJson(normalizedOutput, "Plugin motion generator node output");
  requireByteLimit(
    normalizedOutput,
    "Plugin motion generator node output",
    MOTION_PLUGIN_NODE_MAX_OUTPUT_BYTES,
  );
  const usage = readUsage(raw.usage);
  return {
    output: normalizedOutput,
    ...(usage !== undefined ? { usage } : {}),
  };
}

function validateBehaviorResult(raw: unknown): PluginMotionNodeBehaviorResult {
  if (!isPlainRecord(raw)) {
    invalid("Plugin motion behavior node must return a plain object response.");
  }
  for (const key of Object.keys(raw)) {
    if (!BEHAVIOR_RESULT_KEYS.has(key)) {
      invalid(
        `Plugin motion behavior node returned unsupported response field "${key}".`,
      );
    }
  }
  assertSafeJson(raw, "Plugin motion behavior node result");
  requireByteLimit(
    raw,
    "Plugin motion behavior node result",
    MOTION_PLUGIN_NODE_MAX_OUTPUT_BYTES,
  );
  let state: Record<string, unknown> | undefined;
  if (raw.state !== undefined) {
    if (!isPlainRecord(raw.state)) {
      invalid("Plugin motion behavior node state must be a plain object.");
    }
    state = raw.state;
  }
  const readAction = (
    value: unknown,
    path: string,
  ): Record<string, unknown> | undefined => {
    if (value === undefined) {
      return undefined;
    }
    if (!isPlainRecord(value)) {
      invalid(`${path} must be a plain object action record.`);
    }
    return value;
  };
  const action = readAction(raw.action, "Plugin motion behavior node action");
  let actions: readonly Record<string, unknown>[] | undefined;
  if (raw.actions !== undefined) {
    if (!Array.isArray(raw.actions)) {
      invalid("Plugin motion behavior node actions must be an array.");
    }
    if (raw.actions.length > 64) {
      throw new PluginHostError(
        "LIMIT_EXCEEDED",
        "Plugin motion behavior node actions exceeds 64 entries.",
      );
    }
    actions = raw.actions.map((item, index) => {
      const read = readAction(
        item,
        `Plugin motion behavior node actions[${index}]`,
      );
      if (read === undefined) {
        invalid(`Plugin motion behavior node actions[${index}] is required.`);
      }
      return read;
    });
  }
  let events: PluginMotionNodeBehaviorEvent[] | undefined;
  if (raw.events !== undefined) {
    if (!Array.isArray(raw.events)) {
      invalid("Plugin motion behavior node events must be an array.");
    }
    if (raw.events.length > 64) {
      throw new PluginHostError(
        "LIMIT_EXCEEDED",
        "Plugin motion behavior node events exceeds 64 entries.",
      );
    }
    events = [];
    for (let index = 0; index < raw.events.length; index += 1) {
      const item = raw.events[index];
      if (!isPlainRecord(item)) {
        invalid(
          `Plugin motion behavior node events[${index}] must be a plain object.`,
        );
      }
      for (const key of Object.keys(item)) {
        if (key !== "name" && key !== "payload") {
          invalid(
            `Plugin motion behavior node events[${index}] contains unsupported field "${key}".`,
          );
        }
      }
      if (
        typeof item.name !== "string" ||
        !SAFE_EVENT_NAME_RE.test(item.name)
      ) {
        invalid(
          `Plugin motion behavior node events[${index}].name must be a safe token.`,
        );
      }
      events.push({
        name: item.name,
        ...(item.payload !== undefined ? { payload: item.payload } : {}),
      });
    }
  }
  return {
    ...(state !== undefined ? { state } : {}),
    ...(action !== undefined ? { action } : {}),
    ...(actions !== undefined ? { actions } : {}),
    ...(events !== undefined ? { events } : {}),
  };
}

interface SemaphoreWaiter {
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
  readonly cleanup: () => void;
}

class BoundedConcurrencyLimiter {
  private readonly active = new Map<string, number>();
  private readonly waiters = new Map<string, SemaphoreWaiter[]>();

  async run<T>(
    key: string,
    limit: number,
    signal: AbortSignal | undefined,
    work: () => Promise<T>,
  ): Promise<T> {
    await this.acquire(key, Math.max(1, limit), signal);
    try {
      return await work();
    } finally {
      this.release(key);
    }
  }

  private acquire(
    key: string,
    limit: number,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    if (signal?.aborted === true) {
      return Promise.reject(
        new PluginHostError(
          "CANCELLED",
          "Plugin motion node execution was cancelled before start.",
        ),
      );
    }
    const active = this.active.get(key) ?? 0;
    if (active < limit) {
      this.active.set(key, active + 1);
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const queue = this.waiters.get(key) ?? [];
      const waiter: SemaphoreWaiter = {
        resolve: () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        },
        reject,
        cleanup: () => {
          signal?.removeEventListener("abort", onAbort);
        },
      };
      const onAbort = (): void => {
        const current = this.waiters.get(key) ?? [];
        const index = current.indexOf(waiter);
        if (index >= 0) {
          current.splice(index, 1);
          this.waiters.set(key, current);
        }
        waiter.cleanup();
        reject(
          new PluginHostError(
            "CANCELLED",
            "Plugin motion node execution was cancelled while queued.",
          ),
        );
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      queue.push(waiter);
      this.waiters.set(key, queue);
    });
  }

  private release(key: string): void {
    const queue = this.waiters.get(key);
    const next = queue?.shift();
    if (next !== undefined) {
      if (queue !== undefined) {
        this.waiters.set(key, queue);
      }
      next.resolve();
      return;
    }
    const active = (this.active.get(key) ?? 1) - 1;
    if (active <= 0) {
      this.active.delete(key);
    } else {
      this.active.set(key, active);
    }
  }
}

/**
 * Host executor bridge for plugin-contributed motion/generator nodes.
 * Validates request/response JSON bounds, enforces per-node concurrency,
 * per-second call-rate and optional global caps, propagates cancellation and
 * timeouts, guards against stale results after plugin teardown, and delegates
 * execution to the isolated plugin runtime through the lifecycle manager.
 */
export class PluginMotionNodeExecutorBridge {
  private readonly manager: PluginMotionNodeExecutorBridgeOptions["manager"];
  private readonly defaultMaxConcurrency: number;
  private readonly defaultMaxPayloadBytes: number;
  private readonly defaultMaxCallsPerSecond: number;
  private readonly maxTotalInFlight: number;
  private readonly maxTotalCalls: number | undefined;
  private readonly cancelTimeoutMs: number;
  private readonly limiter = new BoundedConcurrencyLimiter();
  private readonly callTimestampsByNode = new Map<string, number[]>();
  private totalInFlight = 0;
  private totalCalls = 0;
  private disposed = false;

  /**
   * Creates a plugin motion node bridge.
   *
   * @param options Lifecycle manager and optional host-level defaults/caps.
   */
  constructor(options: PluginMotionNodeExecutorBridgeOptions) {
    this.manager = options.manager;
    this.defaultMaxConcurrency =
      options.defaultMaxConcurrency ?? MOTION_PLUGIN_NODE_DEFAULT_CONCURRENCY;
    this.defaultMaxPayloadBytes =
      options.defaultMaxPayloadBytes ??
      MOTION_PLUGIN_NODE_DEFAULT_PAYLOAD_BYTES;
    this.defaultMaxCallsPerSecond =
      options.defaultMaxCallsPerSecond ??
      MOTION_PLUGIN_NODE_DEFAULT_CALLS_PER_SECOND;
    this.maxTotalInFlight =
      options.maxTotalInFlight ?? MOTION_PLUGIN_NODE_DEFAULT_IN_FLIGHT;
    this.maxTotalCalls = options.maxTotalCalls;
    this.cancelTimeoutMs = options.cancelTimeoutMs ?? 500;
  }

  /**
   * Lists active plugin motion nodes in deterministic plugin/type/version order.
   *
   * @param options Optional SourceRef confinement filter.
   * @returns Sorted active motion node entries.
   */
  listActiveMotionNodes(options?: {
    readonly sourceRefId?: string;
  }): readonly ActivePluginMotionNodeEntry[] {
    const entries = [
      ...this.manager.getActiveContributions(
        options?.sourceRefId !== undefined
          ? { sourceRefId: options.sourceRefId }
          : undefined,
      ).motionNodes,
    ];
    entries.sort((left, right) => {
      if (left.pluginId !== right.pluginId) {
        return left.pluginId < right.pluginId ? -1 : 1;
      }
      if (left.node.type !== right.node.type) {
        return left.node.type < right.node.type ? -1 : 1;
      }
      return left.node.typeVersion - right.node.typeVersion;
    });
    return entries;
  }

  /**
   * Executes one plugin motion node inside its isolated runtime with strict
   * request/output bounds, rate/concurrency limits, timeout/cancel propagation,
   * and stale-result teardown checks.
   *
   * @param request Bounded motion node execution request.
   * @returns Validated generator or behavior response envelope.
   * @throws {PluginHostError} On capability, role, payload, rate, concurrency, timeout, cancel, teardown, or runtime failures.
   */
  async execute(
    request: PluginMotionNodeBridgeRequest,
  ): Promise<PluginMotionNodeExecutionResult> {
    if (this.disposed) {
      throw new PluginHostError(
        "HOST_DISPOSED",
        "Plugin motion node bridge has been disposed.",
      );
    }
    if (request.signal?.aborted === true) {
      throw new PluginHostError(
        "CANCELLED",
        "Plugin motion node execution was cancelled.",
      );
    }
    if (
      typeof request.pluginId !== "string" ||
      !SAFE_PLUGIN_ID_RE.test(request.pluginId)
    ) {
      invalid("pluginId must be a reverse-DNS plugin identifier.");
    }
    if (
      typeof request.nodeType !== "string" ||
      !SAFE_TYPE_TOKEN_RE.test(request.nodeType)
    ) {
      invalid("nodeType must be a safe motion node type token.");
    }
    if (
      typeof request.typeVersion !== "number" ||
      !Number.isInteger(request.typeVersion) ||
      request.typeVersion < 1 ||
      request.typeVersion > 100_000
    ) {
      invalid("typeVersion must be a positive integer.");
    }
    const mode: PluginMotionNodeMode =
      request.mode === undefined
        ? "generator"
        : request.mode === "generator" || request.mode === "behavior"
          ? request.mode
          : invalid("mode must be generator or behavior.");
    if (
      typeof request.nodeId !== "string" ||
      !SAFE_ID_RE.test(request.nodeId)
    ) {
      invalid("nodeId must be a safe identifier token.");
    }
    const timeMs = request.timeMs;
    if (
      typeof timeMs !== "number" ||
      !Number.isFinite(timeMs) ||
      timeMs < 0 ||
      timeMs > 3_600_000
    ) {
      invalid("timeMs must be a finite number within [0, 3600000].");
    }
    if (
      typeof request.frame !== "number" ||
      !Number.isInteger(request.frame) ||
      request.frame < 0 ||
      request.frame > 100_000_000
    ) {
      invalid("frame must be a bounded non-negative integer.");
    }
    if (
      typeof request.fps !== "number" ||
      !Number.isInteger(request.fps) ||
      request.fps < 1 ||
      request.fps > 120
    ) {
      invalid("fps must be an integer within [1, 120].");
    }
    if (
      typeof request.durationMs !== "number" ||
      !Number.isFinite(request.durationMs) ||
      request.durationMs < 0 ||
      request.durationMs > 3_600_000
    ) {
      invalid("durationMs must be a finite number within [0, 3600000].");
    }
    const seed = request.seed ?? 1;
    if (
      typeof seed !== "number" ||
      !Number.isInteger(seed) ||
      seed < 0 ||
      seed > Number.MAX_SAFE_INTEGER
    ) {
      invalid("seed must be a bounded non-negative safe integer.");
    }
    const config = request.config ?? {};
    if (!isPlainRecord(config)) {
      invalid("config must be a plain JSON object.");
    }
    if (request.dtMs !== undefined) {
      if (
        typeof request.dtMs !== "number" ||
        !Number.isFinite(request.dtMs) ||
        request.dtMs < 0 ||
        request.dtMs > 60_000
      ) {
        invalid("dtMs must be a finite number within [0, 60000].");
      }
    }
    if (request.actor !== undefined && !isPlainRecord(request.actor)) {
      invalid("actor must be a plain JSON object.");
    }
    if (request.world !== undefined && !isPlainRecord(request.world)) {
      invalid("world must be a plain JSON object.");
    }
    if (request.events !== undefined && !Array.isArray(request.events)) {
      invalid("events must be an array.");
    }
    const active = this.listActiveMotionNodes().find(
      (entry) =>
        entry.pluginId === request.pluginId &&
        entry.node.type === request.nodeType &&
        entry.node.typeVersion === request.typeVersion,
    );
    if (active === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `Active plugin motion node "${request.pluginId}/${request.nodeType}@${request.typeVersion}" was not found.`,
      );
    }
    const node = active.node;
    const role = node.role ?? "generator";
    if (role !== "both" && role !== mode) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Plugin motion node "${request.pluginId}/${request.nodeType}" role "${role}" does not allow "${mode}" mode.`,
      );
    }
    if (
      this.maxTotalCalls !== undefined &&
      this.totalCalls >= this.maxTotalCalls
    ) {
      throw new PluginHostError(
        "LIMIT_EXCEEDED",
        `Plugin motion node bridge exceeded maxTotalCalls (${this.maxTotalCalls}).`,
      );
    }
    this.totalCalls += 1;
    const executionId = `mnode-${randomUUID()}`;
    const payload = {
      executionId,
      nodeType: request.nodeType,
      typeVersion: request.typeVersion,
      mode,
      nodeId: request.nodeId,
      timeMs,
      frame: request.frame,
      fps: request.fps,
      durationMs: request.durationMs,
      seed,
      config,
      ...(request.dtMs !== undefined ? { dtMs: request.dtMs } : {}),
      ...(request.actor !== undefined ? { actor: request.actor } : {}),
      ...(request.world !== undefined ? { world: request.world } : {}),
      ...(request.events !== undefined ? { events: request.events } : {}),
    };
    assertSafeJson(payload, "Plugin motion node payload");
    const maxPayloadBytes =
      node.executor.maxPayloadBytes ?? this.defaultMaxPayloadBytes;
    if (
      byteLengthOfJson(payload, "Plugin motion node payload") > maxPayloadBytes
    ) {
      throw new PluginHostError(
        "PAYLOAD_TOO_LARGE",
        `Plugin motion node payload exceeds ${maxPayloadBytes} bytes.`,
      );
    }
    const rateKey = `${request.pluginId}:${node.type}@${node.typeVersion}`;
    const maxPerSecond =
      node.executor.maxCallsPerSecond ?? this.defaultMaxCallsPerSecond;
    const now = Date.now();
    const timestamps = (this.callTimestampsByNode.get(rateKey) ?? []).filter(
      (stamp) => now - stamp < 1000,
    );
    if (timestamps.length >= maxPerSecond) {
      this.callTimestampsByNode.set(rateKey, timestamps);
      throw new PluginHostError(
        "LIMIT_EXCEEDED",
        `Plugin motion node "${node.type}" exceeded maxCallsPerSecond (${maxPerSecond}).`,
      );
    }
    timestamps.push(now);
    this.callTimestampsByNode.set(rateKey, timestamps);

    const concurrencyKey = `${request.pluginId}:${node.type}@${node.typeVersion}`;
    const maxConcurrency =
      node.executor.maxConcurrency ?? this.defaultMaxConcurrency;
    const timeoutMs = request.timeoutMs ?? node.executor.timeoutMs;
    return await this.limiter.run(
      concurrencyKey,
      maxConcurrency,
      request.signal,
      async () => {
        if (this.totalInFlight >= this.maxTotalInFlight) {
          throw new PluginHostError(
            "LIMIT_EXCEEDED",
            `Plugin motion node bridge exceeded maxTotalInFlight (${this.maxTotalInFlight}).`,
          );
        }
        this.totalInFlight += 1;
        try {
          const execution = this.manager.invokePluginMotionNode(
            request.pluginId,
            request.nodeType,
            request.typeVersion,
            payload,
            {
              mode,
              ...(request.vaultId !== undefined
                ? { vaultId: request.vaultId }
                : {}),
              ...(request.sessionId !== undefined
                ? { sessionId: request.sessionId }
                : {}),
              ...(request.sourceRefId !== undefined
                ? { sourceRefId: request.sourceRefId }
                : {}),
              ...(request.approvedCapabilities !== undefined
                ? { approvedCapabilities: request.approvedCapabilities }
                : {}),
              ...(timeoutMs !== undefined ? { timeoutMs } : {}),
            },
          );
          void execution.catch(() => undefined);
          let onAbort: (() => void) | undefined;
          const abortPromise = new Promise<never>((_resolve, reject) => {
            if (request.signal === undefined) {
              return;
            }
            onAbort = () => {
              if (node.executor.cancelMethod !== undefined) {
                void this.sendCancel(
                  request,
                  executionId,
                  node.executor.cancelMethod,
                ).catch(() => {});
              }
              reject(
                new PluginHostError(
                  "CANCELLED",
                  `Plugin motion node "${node.type}" was cancelled.`,
                ),
              );
            };
            request.signal?.addEventListener("abort", onAbort, { once: true });
          });
          try {
            const raw = await Promise.race([execution, abortPromise]);
            if (this.disposed) {
              throw new PluginHostError(
                "HOST_DISPOSED",
                "Plugin motion node bridge was disposed during execution.",
              );
            }
            const stillActive = this.listActiveMotionNodes().some(
              (entry) =>
                entry.pluginId === request.pluginId &&
                entry.node.type === request.nodeType &&
                entry.node.typeVersion === request.typeVersion,
            );
            if (!stillActive) {
              throw new PluginHostError(
                "PLUGIN_NOT_FOUND",
                `Plugin motion node "${request.pluginId}/${request.nodeType}@${request.typeVersion}" was disabled before returning results.`,
              );
            }
            return mode === "generator"
              ? validateGeneratorResult(raw)
              : validateBehaviorResult(raw);
          } catch (error: unknown) {
            if (error instanceof PluginHostError) {
              throw error;
            }
            throw new PluginHostError(
              "RUNTIME_CRASHED",
              `Plugin motion node "${node.type}" failed in isolated runtime.`,
              { cause: error },
            );
          } finally {
            if (onAbort !== undefined) {
              request.signal?.removeEventListener("abort", onAbort);
            }
          }
        } finally {
          this.totalInFlight = Math.max(0, this.totalInFlight - 1);
        }
      },
    );
  }

  /**
   * Hot-tears down bridge state and clears rate/call counters. Plugin runtime
   * teardown itself is owned by `PluginLifecycleManager`.
   */
  dispose(): void {
    this.disposed = true;
    this.callTimestampsByNode.clear();
  }

  private async sendCancel(
    request: PluginMotionNodeBridgeRequest,
    executionId: string,
    cancelMethod: string,
  ): Promise<void> {
    await Promise.race([
      this.manager.invokePlugin(request.pluginId, {
        method: cancelMethod,
        params: {
          executionId,
          nodeType: request.nodeType,
          typeVersion: request.typeVersion,
          nodeId: request.nodeId,
          mode: request.mode ?? "generator",
        },
        requiredCapabilities: [],
        timeoutMs: this.cancelTimeoutMs,
      }),
      new Promise<void>((resolve) => setTimeout(resolve, this.cancelTimeoutMs)),
    ]);
  }
}

/**
 * Creates a {@link PluginMotionNodeExecutorBridge} bound to a lifecycle manager.
 *
 * @param options Lifecycle manager and bounded bridge defaults.
 * @returns Shared plugin motion node executor bridge instance.
 */
export function createPluginMotionNodeExecutorBridge(
  options: PluginMotionNodeExecutorBridgeOptions,
): PluginMotionNodeExecutorBridge {
  return new PluginMotionNodeExecutorBridge(options);
}
