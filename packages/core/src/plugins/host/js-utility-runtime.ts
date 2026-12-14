import {
  requireNodeBuiltinModule,
  resolveConfinedEntryPoint,
  resolveInvocationTimeoutMs,
  resolveStartupTimeoutMs,
  toDiagnosticMessage,
} from "./confinement.ts";
import {
  PluginHostError,
  type PluginInvokeRequest,
  type PluginRuntimeAdapter,
  type PluginRuntimeHealth,
  type RegisteredPluginConfig,
  type UtilityProcessFactory,
  type UtilityProcessLike,
} from "./types.ts";

interface PendingUtilityCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** Options accepted by `JsUtilityRuntime`. */
export interface JsUtilityRuntimeOptions {
  /** Registered plugin configuration and manifest metadata. */
  readonly config: RegisteredPluginConfig;
  /** Optional Electron `utilityProcess.fork` or custom worker factory. */
  readonly utilityProcessFactory?: UtilityProcessFactory;
  /** Optional host-level default timeout in milliseconds. */
  readonly defaultTimeoutMs?: number;
  /** Optional host-level startup timeout in milliseconds (defaults to 5000ms). */
  readonly defaultStartupTimeoutMs?: number;
}

/**
 * Isolated JavaScript/TypeScript plugin runtime backed by either an injected
 * Electron `UtilityProcess` factory or a standard `node:worker_threads` worker
 * confined to `config.installDir` with sanitized environment variables.
 */
export class JsUtilityRuntime implements PluginRuntimeAdapter {
  /** Runtime kind identifier. */
  readonly runtime = "js-utility" as const;

  private readonly config: RegisteredPluginConfig;
  private readonly utilityProcessFactory?: UtilityProcessFactory;
  private readonly defaultTimeoutMs?: number;
  private readonly defaultStartupTimeoutMs?: number;
  private readonly pending = new Map<string, PendingUtilityCall>();
  private handle: UtilityProcessLike | undefined;
  private health: PluginRuntimeHealth = "idle";
  private disposed = false;
  private startingPromise: Promise<void> | undefined;
  private requestSeq = 0;

  /**
   * Creates a `JsUtilityRuntime` instance.
   *
   * @param options Plugin config, optional utility process factory, and timeout defaults.
   */
  constructor(options: JsUtilityRuntimeOptions) {
    this.config = options.config;
    this.utilityProcessFactory = options.utilityProcessFactory;
    this.defaultTimeoutMs = options.defaultTimeoutMs;
    this.defaultStartupTimeoutMs = options.defaultStartupTimeoutMs;
  }

  /**
   * Returns the current health state of the isolated JS worker.
   *
   * @returns Current `PluginRuntimeHealth`.
   */
  getHealth(): PluginRuntimeHealth {
    return this.health;
  }

  /**
   * Confines the plugin entrypoint inside `installDir` and starts the isolated
   * worker or utility process.
   *
   * Time Complexity: O(1) beyond worker startup.
   * Space Complexity: O(1).
   *
   * @throws {PluginHostError} If entrypoint confinement fails or the runtime is unhealthy.
   */
  start(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(
        new PluginHostError(
          "PLUGIN_UNHEALTHY",
          `Plugin "${this.config.manifest.id}" has already been disposed.`,
        ),
      );
    }
    if (this.health === "running") {
      return Promise.resolve();
    }
    if (this.startingPromise !== undefined) {
      return this.startingPromise;
    }
    if (this.health !== "idle") {
      return Promise.reject(
        new PluginHostError(
          "PLUGIN_UNHEALTHY",
          `Cannot start js-utility plugin "${this.config.manifest.id}" in state "${this.health}".`,
        ),
      );
    }

    const promise = this.startInternal().finally(() => {
      this.startingPromise = undefined;
    });
    this.startingPromise = promise;
    return promise;
  }

  private async startInternal(): Promise<void> {
    if (this.disposed || this.health !== "idle") {
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `Cannot start js-utility plugin "${this.config.manifest.id}" in state "${this.health}".`,
      );
    }

    const { resolvedInstallDir, resolvedEntryPath } = resolveConfinedEntryPoint(
      this.config.installDir,
      this.config.manifest.entryPoint,
    );

    if (this.disposed || this.health !== "idle") {
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `Plugin "${this.config.manifest.id}" was disposed before worker start.`,
      );
    }

    const sanitizedEnv: Record<string, string> = {
      PATH: process.env.PATH ?? "",
      KVERIA_PLUGIN_ID: this.config.manifest.id,
      ...(this.config.offlineMode === true ? { KVERIA_OFFLINE: "1" } : {}),
    };

    const startupTimeoutMs = resolveStartupTimeoutMs(
      this.config.startupTimeoutMs,
      this.defaultStartupTimeoutMs,
    );

    let spawned: UtilityProcessLike;
    try {
      spawned = await this.spawnWithTimeout(
        resolvedEntryPath,
        resolvedInstallDir,
        sanitizedEnv,
        startupTimeoutMs,
      );
    } catch (error) {
      if (!this.disposed) {
        this.health = "crashed";
      }
      if (error instanceof PluginHostError) {
        throw error;
      }
      throw new PluginHostError(
        "RUNTIME_CRASHED",
        `Failed to start js-utility worker for "${this.config.manifest.id}": ${toDiagnosticMessage(error)}`,
        { cause: error },
      );
    }

    if (this.disposed || this.health !== "idle") {
      await this.terminateHandleSafely(spawned);
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `Plugin "${this.config.manifest.id}" was disposed during worker startup.`,
      );
    }

    this.handle = spawned;
    this.health = "running";

    spawned.on("message", (payload: unknown) => {
      this.handleMessage(payload);
    });

    spawned.on("error", (error: Error) => {
      this.handleCrash(
        `Worker error in plugin "${this.config.manifest.id}": ${error.message}`,
        error,
      );
    });

    spawned.on("exit", (code: number) => {
      if (this.disposed) {
        return;
      }
      this.handleCrash(
        `Worker exited unexpectedly for plugin "${this.config.manifest.id}" with code ${code}.`,
      );
    });
  }

  private spawnWithTimeout(
    resolvedEntryPath: string,
    resolvedInstallDir: string,
    sanitizedEnv: Record<string, string>,
    startupTimeoutMs: number,
  ): Promise<UtilityProcessLike> {
    if (this.utilityProcessFactory === undefined) {
      const { Worker } = requireNodeBuiltinModule<
        typeof import("node:worker_threads")
      >("node:worker_threads");
      const { pathToFileURL } =
        requireNodeBuiltinModule<typeof import("node:url")>("node:url");
      const workerScriptUrl = pathToFileURL(resolvedEntryPath);
      return Promise.resolve(
        new Worker(workerScriptUrl, {
          workerData: {
            pluginId: this.config.manifest.id,
            installDir: resolvedInstallDir,
          },
          env: sanitizedEnv,
        }),
      );
    }

    const factory = this.utilityProcessFactory;
    return new Promise<UtilityProcessLike>((resolveSpawn, rejectSpawn) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        rejectSpawn(
          new PluginHostError(
            "RUNTIME_TIMEOUT",
            `js-utility plugin "${this.config.manifest.id}" startup timed out after ${startupTimeoutMs}ms.`,
          ),
        );
      }, startupTimeoutMs);

      Promise.resolve(
        factory(resolvedEntryPath, [], {
          cwd: resolvedInstallDir,
          env: sanitizedEnv,
        }),
      ).then(
        (handle) => {
          clearTimeout(timer);
          if (settled || this.disposed) {
            void this.terminateHandleSafely(handle);
            if (!settled) {
              settled = true;
              rejectSpawn(
                new PluginHostError(
                  "PLUGIN_UNHEALTHY",
                  `Plugin "${this.config.manifest.id}" was disposed during startup.`,
                ),
              );
            }
            return;
          }
          settled = true;
          resolveSpawn(handle);
        },
        (error: unknown) => {
          clearTimeout(timer);
          if (settled) {
            return;
          }
          settled = true;
          rejectSpawn(
            error instanceof Error
              ? error
              : new Error(toDiagnosticMessage(error)),
          );
        },
      );
    });
  }

  /**
   * Dispatches a structured `{ id, method, params }` message to the isolated
   * worker and enforces a per-call timeout.
   *
   * Time Complexity: O(1).
   * Space Complexity: O(1) per in-flight call.
   *
   * @param request Invocation method, parameters, and timeout override.
   * @returns Result returned by the worker for the matching request ID.
   * @throws {PluginHostError} On unhealthy state, timeout, or worker crash.
   */
  invoke(request: PluginInvokeRequest): Promise<unknown> {
    if (this.health !== "running" || this.handle === undefined) {
      return Promise.reject(
        new PluginHostError(
          "PLUGIN_UNHEALTHY",
          `Plugin "${this.config.manifest.id}" is not running (health: ${this.health}).`,
        ),
      );
    }

    let timeoutMs: number;
    try {
      timeoutMs = resolveInvocationTimeoutMs(
        request.timeoutMs,
        this.config.defaultTimeoutMs,
        this.defaultTimeoutMs,
      );
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }

    this.requestSeq += 1;
    const id = `kvr-js-${this.requestSeq}`;

    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        const entry = this.pending.get(id);
        if (entry === undefined) {
          return;
        }
        this.pending.delete(id);
        reject(
          new PluginHostError(
            "RUNTIME_TIMEOUT",
            `Plugin "${this.config.manifest.id}" timed out after ${timeoutMs}ms on method "${request.method}".`,
          ),
        );
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });

      try {
        this.handle?.postMessage({
          id,
          method: request.method,
          params: request.params ?? {},
        });
      } catch (error) {
        const entry = this.pending.get(id);
        if (entry !== undefined) {
          clearTimeout(entry.timer);
          this.pending.delete(id);
        }
        this.handleCrash(
          `Failed to post message to plugin "${this.config.manifest.id}": ${toDiagnosticMessage(error)}`,
          error,
        );
        reject(
          new PluginHostError(
            "RUNTIME_CRASHED",
            `Failed to post message to plugin "${this.config.manifest.id}": ${toDiagnosticMessage(error)}`,
            { cause: error },
          ),
        );
      }
    });
  }

  /**
   * Terminates the isolated worker/utility process and rejects pending calls.
   *
   * Time Complexity: O(P), where P is pending in-flight calls.
   * Space Complexity: O(1).
   */
  async dispose(): Promise<void> {
    if (this.health === "stopped" && this.disposed) {
      return;
    }

    this.disposed = true;
    this.rejectAllPending(
      new PluginHostError(
        "HOST_DISPOSED",
        `Plugin "${this.config.manifest.id}" was disposed.`,
      ),
    );

    if (this.startingPromise !== undefined) {
      try {
        await this.startingPromise;
      } catch {
        // Expected rejection when dispose interrupts startup.
      }
    }

    const activeHandle = this.handle;
    this.handle = undefined;
    this.health = "stopped";

    if (activeHandle !== undefined) {
      await this.terminateHandleSafely(activeHandle);
    }
  }

  private async terminateHandleSafely(
    activeHandle: UtilityProcessLike,
  ): Promise<void> {
    try {
      if (typeof activeHandle.terminate === "function") {
        await activeHandle.terminate();
      } else if (typeof activeHandle.kill === "function") {
        activeHandle.kill();
      }
    } catch {
      // Ignore teardown errors when the child/worker has already exited.
    }
  }

  private handleMessage(payload: unknown): void {
    if (typeof payload !== "object" || payload === null) {
      return;
    }
    const record = payload as Record<string, unknown>;
    if (typeof record.id !== "string") {
      return;
    }

    const entry = this.pending.get(record.id);
    if (entry === undefined) {
      return;
    }

    clearTimeout(entry.timer);
    this.pending.delete(record.id);

    if (record.error !== undefined && record.error !== null) {
      const message = this.extractWorkerErrorMessage(record.error);
      entry.reject(new PluginHostError("RUNTIME_CRASHED", message));
      return;
    }

    entry.resolve(record.result);
  }

  private extractWorkerErrorMessage(errValue: unknown): string {
    if (typeof errValue === "string") {
      return errValue;
    }
    if (typeof errValue === "object" && errValue !== null) {
      const msg = (errValue as Record<string, unknown>).message;
      if (typeof msg === "string" && msg.length > 0) {
        return msg;
      }
    }
    return `Plugin "${this.config.manifest.id}" reported an execution error.`;
  }

  private handleCrash(message: string, cause?: unknown): void {
    if (this.health === "crashed" || this.health === "stopped") {
      return;
    }
    this.health = "crashed";
    this.handle = undefined;
    this.rejectAllPending(
      new PluginHostError("RUNTIME_CRASHED", message, { cause }),
    );
  }

  private rejectAllPending(error: PluginHostError): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(error);
    }
  }
}
