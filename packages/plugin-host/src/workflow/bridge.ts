import { randomUUID } from "node:crypto";
import { PluginHostError } from "../host/types.ts";
import type { PluginLifecycleManager } from "../lifecycle/manager.ts";
import type { ActivePluginWorkflowNodeEntry } from "../lifecycle/types.ts";

/** Default maximum serialized payload bytes accepted by a plugin workflow node call. */
export const WORKFLOW_PLUGIN_NODE_DEFAULT_PAYLOAD_BYTES = 64 * 1024;

/** Default maximum concurrent calls per plugin workflow node. */
export const WORKFLOW_PLUGIN_NODE_DEFAULT_CONCURRENCY = 4;

/** Default maximum calls per workflow run per plugin workflow node. */
export const WORKFLOW_PLUGIN_NODE_DEFAULT_CALLS_PER_RUN = 100;

/** Bounded usage metadata returned by a sandboxed plugin workflow node executor. */
export interface PluginWorkflowNodeUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly totalTokens?: number;
  readonly costUsd?: number;
}

/** Normalized result returned by a sandboxed plugin workflow node executor. */
export interface PluginWorkflowNodeExecutionResult {
  readonly output: unknown;
  readonly usage?: PluginWorkflowNodeUsage;
}

/** Request passed to {@link PluginWorkflowNodeExecutorBridge.execute}. */
export interface PluginWorkflowNodeBridgeRequest {
  readonly pluginId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly runId: string;
  readonly nodeId: string;
  readonly attempt: number;
  readonly config: Readonly<Record<string, unknown>>;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly variables: Readonly<Record<string, unknown>>;
  readonly signal?: AbortSignal;
  readonly vaultId?: string;
  readonly sessionId?: string;
  readonly sourceRefId?: string;
  readonly approvedCapabilities?: readonly string[];
  readonly approvalGranted?: boolean;
  readonly timeoutMs?: number;
}

/** Options accepted by {@link PluginWorkflowNodeExecutorBridge}. */
export interface PluginWorkflowNodeExecutorBridgeOptions {
  /** Active lifecycle manager owning isolated plugin runtimes. */
  readonly manager: Pick<
    PluginLifecycleManager,
    "getActiveContributions" | "invokePluginWorkflowNode" | "invokePlugin"
  >;
  /** Default max concurrent invocations per plugin node type. */
  readonly defaultMaxConcurrency?: number;
  /** Default max serialized payload bytes per invocation. */
  readonly defaultMaxPayloadBytes?: number;
  /** Default max invocations per workflow run per plugin node type. */
  readonly defaultMaxCallsPerRun?: number;
  /** Optional cancellation grace timeout in milliseconds. */
  readonly cancelTimeoutMs?: number;
}

const MAX_JSON_DEPTH = 16;
const MAX_OUTPUT_BYTES = 1_048_576;
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertSafeJson(value: unknown, depth = 0): void {
  if (depth > MAX_JSON_DEPTH) {
    throw new PluginHostError(
      "LIMIT_EXCEEDED",
      "Plugin workflow node payload exceeds maximum JSON nesting depth.",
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
    if (value.length > MAX_OUTPUT_BYTES || CONTROL_CHARS_RE.test(value)) {
      throw new PluginHostError(
        "LIMIT_EXCEEDED",
        "Plugin workflow node string exceeds bounded content limits.",
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 2048) {
      throw new PluginHostError(
        "LIMIT_EXCEEDED",
        "Plugin workflow node array exceeds maximum length.",
      );
    }
    for (const item of value) {
      assertSafeJson(item, depth + 1);
    }
    return;
  }
  if (!isPlainRecord(value)) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      "Plugin workflow node payload contains a non-JSON value.",
    );
  }
  const entries = Object.entries(value);
  if (entries.length > 2048) {
    throw new PluginHostError(
      "LIMIT_EXCEEDED",
      "Plugin workflow node object exceeds maximum entries.",
    );
  }
  for (const [key, child] of entries) {
    if (
      FORBIDDEN_KEYS.has(key) ||
      key.length === 0 ||
      key.length > 128 ||
      CONTROL_CHARS_RE.test(key)
    ) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        "Plugin workflow node payload contains an unsafe key.",
      );
    }
    assertSafeJson(child, depth + 1);
  }
}

function byteLengthOfJson(value: unknown): number {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      "Plugin workflow node payload is not JSON-serializable.",
    );
  }
  return new TextEncoder().encode(serialized).byteLength;
}

function readUsage(raw: unknown): PluginWorkflowNodeUsage | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      "Plugin workflow node usage metadata must be a plain object.",
    );
  }
  const readNumber = (
    field: "inputTokens" | "outputTokens" | "totalTokens",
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
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Plugin workflow node usage.${field} must be a bounded non-negative integer.`,
      );
    }
    return value;
  };
  const inputTokens = readNumber("inputTokens");
  const outputTokens = readNumber("outputTokens");
  const totalTokens = readNumber("totalTokens");
  let costUsd: number | undefined;
  if (raw.costUsd !== undefined) {
    if (
      typeof raw.costUsd !== "number" ||
      !Number.isFinite(raw.costUsd) ||
      raw.costUsd < 0 ||
      raw.costUsd > 1_000_000
    ) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        "Plugin workflow node usage.costUsd must be a bounded non-negative number.",
      );
    }
    costUsd = raw.costUsd;
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}

function normalizeResult(raw: unknown): PluginWorkflowNodeExecutionResult {
  let output: unknown;
  let usage: PluginWorkflowNodeUsage | undefined;
  if (
    isPlainRecord(raw) &&
    Object.prototype.hasOwnProperty.call(raw, "output") &&
    Object.keys(raw).every((key) => key === "output" || key === "usage")
  ) {
    output = raw.output;
    usage = readUsage(raw.usage);
  } else {
    output = raw;
  }
  assertSafeJson(output);
  const bytes = byteLengthOfJson(output);
  if (bytes > MAX_OUTPUT_BYTES) {
    throw new PluginHostError(
      "LIMIT_EXCEEDED",
      `Plugin workflow node output exceeds ${MAX_OUTPUT_BYTES} bytes.`,
    );
  }
  return { output, ...(usage !== undefined ? { usage } : {}) };
}

interface SemaphoreWaiter {
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
  readonly cleanup: () => void;
}

class BoundedConcurrencyLimiter {
  private readonly active = new Map<string, number>();
  private readonly waiters = new Map<string, SemaphoreWaiter[]>();

  constructor(private readonly defaultLimit: number) {}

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
          "Plugin workflow node execution was cancelled before start.",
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
            "Plugin workflow node execution was cancelled while queued.",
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
 * Host executor bridge for plugin-contributed workflow nodes. Validates and
 * bounds JSON payloads, enforces per-run call limits and per-node concurrency,
 * propagates cancellation via optional cancel RPCs, normalizes timeouts/errors
 * into fail-closed `PluginHostError`s, and delegates isolated runtime execution
 * to `PluginLifecycleManager.invokePluginWorkflowNode`.
 */
export class PluginWorkflowNodeExecutorBridge {
  private readonly manager: PluginWorkflowNodeExecutorBridgeOptions["manager"];
  private readonly defaultMaxConcurrency: number;
  private readonly defaultMaxPayloadBytes: number;
  private readonly defaultMaxCallsPerRun: number;
  private readonly cancelTimeoutMs: number;
  private readonly limiter: BoundedConcurrencyLimiter;
  private readonly callsByRunKey = new Map<string, number>();
  private disposed = false;

  /**
   * Creates a workflow node executor bridge.
   *
   * @param options Lifecycle manager and optional host-level defaults.
   */
  constructor(options: PluginWorkflowNodeExecutorBridgeOptions) {
    this.manager = options.manager;
    this.defaultMaxConcurrency =
      options.defaultMaxConcurrency ?? WORKFLOW_PLUGIN_NODE_DEFAULT_CONCURRENCY;
    this.defaultMaxPayloadBytes =
      options.defaultMaxPayloadBytes ??
      WORKFLOW_PLUGIN_NODE_DEFAULT_PAYLOAD_BYTES;
    this.defaultMaxCallsPerRun =
      options.defaultMaxCallsPerRun ??
      WORKFLOW_PLUGIN_NODE_DEFAULT_CALLS_PER_RUN;
    this.cancelTimeoutMs = options.cancelTimeoutMs ?? 500;
    this.limiter = new BoundedConcurrencyLimiter(this.defaultMaxConcurrency);
  }

  /**
   * Lists active plugin workflow nodes in deterministic plugin/type/version order.
   *
   * @param options Optional SourceRef confinement filter.
   * @returns Sorted active workflow node entries.
   */
  listActiveNodes(options?: {
    readonly sourceRefId?: string;
  }): readonly ActivePluginWorkflowNodeEntry[] {
    const entries = [
      ...this.manager.getActiveContributions(
        options?.sourceRefId !== undefined
          ? { sourceRefId: options.sourceRefId }
          : undefined,
      ).workflowNodes,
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
   * Executes one plugin workflow node in its isolated runtime with bounded
   * payload validation, call-count limits, concurrency slots, timeout/cancel
   * propagation, and normalized output.
   *
   * @param request Node execution request supplied by the workflow engine adapter.
   * @returns Normalized bounded output and optional usage metadata.
   * @throws {PluginHostError} On capability, approval, payload, concurrency, timeout, cancel, or runtime failures.
   */
  async execute(
    request: PluginWorkflowNodeBridgeRequest,
  ): Promise<PluginWorkflowNodeExecutionResult> {
    if (this.disposed) {
      throw new PluginHostError(
        "HOST_DISPOSED",
        "Plugin workflow node bridge has been disposed.",
      );
    }
    if (request.signal?.aborted === true) {
      throw new PluginHostError(
        "CANCELLED",
        "Plugin workflow node execution was cancelled.",
      );
    }
    const active = this.listActiveNodes().find(
      (entry) =>
        entry.pluginId === request.pluginId &&
        entry.node.type === request.nodeType &&
        entry.node.typeVersion === request.typeVersion,
    );
    if (active === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `Active plugin workflow node "${request.pluginId}/${request.nodeType}@${request.typeVersion}" was not found.`,
      );
    }
    const node = active.node;
    const maxPayloadBytes =
      node.executor.maxPayloadBytes ?? this.defaultMaxPayloadBytes;
    const payload = {
      executionId: `wfn-${randomUUID()}`,
      nodeType: request.nodeType,
      typeVersion: request.typeVersion,
      runId: request.runId,
      nodeId: request.nodeId,
      attempt: request.attempt,
      config: request.config,
      inputs: request.inputs,
      variables: request.variables,
    };
    assertSafeJson(payload);
    if (byteLengthOfJson(payload) > maxPayloadBytes) {
      throw new PluginHostError(
        "PAYLOAD_TOO_LARGE",
        `Plugin workflow node payload exceeds ${maxPayloadBytes} bytes.`,
      );
    }
    const runKey = `${request.runId}:${request.pluginId}:${request.nodeType}@${request.typeVersion}`;
    const maxCalls = node.executor.maxCallsPerRun ?? this.defaultMaxCallsPerRun;
    const callCount = this.callsByRunKey.get(runKey) ?? 0;
    if (callCount >= maxCalls) {
      throw new PluginHostError(
        "LIMIT_EXCEEDED",
        `Plugin workflow node "${node.type}" exceeded maxCallsPerRun (${maxCalls}) for run "${request.runId}".`,
      );
    }
    this.callsByRunKey.set(runKey, callCount + 1);
    const concurrencyKey = `${request.pluginId}:${node.type}@${node.typeVersion}`;
    const maxConcurrency =
      node.executor.maxConcurrency ?? this.defaultMaxConcurrency;
    const timeoutMs = request.timeoutMs ?? node.executor.timeoutMs;
    return await this.limiter.run(
      concurrencyKey,
      maxConcurrency,
      request.signal,
      async () => {
        const execution = this.manager.invokePluginWorkflowNode(
          request.pluginId,
          request.nodeType,
          request.typeVersion,
          payload,
          {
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
            ...(request.approvalGranted === true
              ? { approvalGranted: true }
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
              void this.sendCancel(request, payload.executionId).catch(
                () => {},
              );
            }
            reject(
              new PluginHostError(
                "CANCELLED",
                `Plugin workflow node "${node.type}" was cancelled.`,
              ),
            );
          };
          request.signal?.addEventListener("abort", onAbort, { once: true });
        });
        try {
          const raw = await Promise.race([execution, abortPromise]);
          return normalizeResult(raw);
        } catch (error: unknown) {
          if (error instanceof PluginHostError) {
            throw error;
          }
          throw new PluginHostError(
            "RUNTIME_CRASHED",
            `Plugin workflow node "${node.type}" failed in isolated runtime.`,
            { cause: error },
          );
        } finally {
          if (onAbort !== undefined) {
            request.signal?.removeEventListener("abort", onAbort);
          }
        }
      },
    );
  }

  /**
   * Hot-tears down bridge state and clears per-run call counters. Plugin
   * runtime teardown itself is owned by `PluginLifecycleManager`.
   */
  dispose(): void {
    this.disposed = true;
    this.callsByRunKey.clear();
  }

  private async sendCancel(
    request: PluginWorkflowNodeBridgeRequest,
    executionId: string,
  ): Promise<void> {
    const node = this.listActiveNodes().find(
      (entry) =>
        entry.pluginId === request.pluginId &&
        entry.node.type === request.nodeType &&
        entry.node.typeVersion === request.typeVersion,
    )?.node;
    if (node?.executor.cancelMethod === undefined) {
      return;
    }
    await Promise.race([
      this.manager.invokePlugin(request.pluginId, {
        method: node.executor.cancelMethod,
        params: {
          executionId,
          nodeType: request.nodeType,
          typeVersion: request.typeVersion,
          runId: request.runId,
          nodeId: request.nodeId,
        },
        requiredCapabilities: [],
        timeoutMs: this.cancelTimeoutMs,
      }),
      new Promise<void>((resolve) => setTimeout(resolve, this.cancelTimeoutMs)),
    ]);
  }
}

/**
 * Creates a {@link PluginWorkflowNodeExecutorBridge} bound to a lifecycle manager.
 *
 * @param options Lifecycle manager and bounded bridge defaults.
 * @returns Shared workflow node executor bridge instance.
 */
export function createPluginWorkflowNodeExecutorBridge(
  options: PluginWorkflowNodeExecutorBridgeOptions,
): PluginWorkflowNodeExecutorBridge {
  return new PluginWorkflowNodeExecutorBridge(options);
}
