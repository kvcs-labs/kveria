import type { ChildProcessWithoutNullStreams } from "node:child_process";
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
} from "./types.ts";

const DEFAULT_MAX_LINE_BYTES = 1024 * 1024;
const MAX_STDERR_TAIL_BYTES = 4096;
const DISPOSE_KILL_GRACE_MS = 300;

interface PendingJsonRpcCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** Options accepted by `SidecarRuntime`. */
export interface SidecarRuntimeOptions {
  /** Registered plugin configuration and manifest metadata. */
  readonly config: RegisteredPluginConfig;
  /** Optional host-level default timeout in milliseconds. */
  readonly defaultTimeoutMs?: number;
  /** Optional host-level startup timeout in milliseconds (defaults to 5000ms). */
  readonly defaultStartupTimeoutMs?: number;
  /** Maximum permitted line length in bytes on stdout (defaults to 1 MiB). */
  readonly maxLineBytes?: number;
}

/**
 * Isolated OS-process sidecar runtime communicating via line-delimited
 * JSON-RPC 2.0 over `stdin`/`stdout` with strict `installDir` confinement,
 * `shell: false`, sanitized environment variables, and bounded line buffering.
 */
export class SidecarRuntime implements PluginRuntimeAdapter {
  /** Runtime kind identifier. */
  readonly runtime = "sidecar" as const;

  private readonly config: RegisteredPluginConfig;
  private readonly defaultTimeoutMs?: number;
  private readonly defaultStartupTimeoutMs?: number;
  private readonly maxLineBytes: number;
  private readonly pending = new Map<string, PendingJsonRpcCall>();
  private child: ChildProcessWithoutNullStreams | undefined;
  private health: PluginRuntimeHealth = "idle";
  private disposed = false;
  private startingPromise: Promise<void> | undefined;
  private stdoutBuffer = "";
  private stderrTail = "";
  private requestSeq = 0;

  /**
   * Creates a `SidecarRuntime` instance.
   *
   * @param options Plugin config, timeout default, and stdout line buffer cap.
   */
  constructor(options: SidecarRuntimeOptions) {
    this.config = options.config;
    this.defaultTimeoutMs = options.defaultTimeoutMs;
    this.defaultStartupTimeoutMs = options.defaultStartupTimeoutMs;
    this.maxLineBytes = options.maxLineBytes ?? DEFAULT_MAX_LINE_BYTES;
  }

  /**
   * Returns the current health state of the sidecar process.
   *
   * @returns Current `PluginRuntimeHealth`.
   */
  getHealth(): PluginRuntimeHealth {
    return this.health;
  }

  /**
   * Verifies `process:spawn` capability declaration, confines the sidecar
   * executable inside `installDir`, and spawns it with `shell: false` and a
   * minimal sanitized environment.
   *
   * Time Complexity: O(1) beyond process spawn.
   * Space Complexity: O(1).
   *
   * @throws {PluginHostError} If capability/config preconditions fail or spawn errors.
   */
  start(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(
        new PluginHostError(
          "PLUGIN_UNHEALTHY",
          `Sidecar plugin "${this.config.manifest.id}" has already been disposed.`,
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
          `Cannot start sidecar plugin "${this.config.manifest.id}" in state "${this.health}".`,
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
        `Cannot start sidecar plugin "${this.config.manifest.id}" in state "${this.health}".`,
      );
    }

    if (this.config.manifest.runtime !== "sidecar") {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `SidecarRuntime requires manifest.runtime === "sidecar" (got "${String(this.config.manifest.runtime)}").`,
      );
    }
    if (!this.config.manifest.capabilities.includes("process:spawn")) {
      throw new PluginHostError(
        "CAPABILITY_DENIED",
        `Sidecar plugin "${this.config.manifest.id}" must declare "process:spawn".`,
        {
          blockingLayer: "manifestDeclared",
          reasonCode: "CAPABILITY_NOT_DECLARED",
        },
      );
    }

    const { resolvedInstallDir, resolvedEntryPath } = resolveConfinedEntryPoint(
      this.config.installDir,
      this.config.manifest.entryPoint,
    );

    if (this.disposed || this.health !== "idle") {
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `Sidecar plugin "${this.config.manifest.id}" was disposed before spawn.`,
      );
    }

    const startupTimeoutMs = resolveStartupTimeoutMs(
      this.config.startupTimeoutMs,
      this.defaultStartupTimeoutMs,
    );

    const { spawn } =
      requireNodeBuiltinModule<typeof import("node:child_process")>(
        "node:child_process",
      );

    const spawned = spawn(resolvedEntryPath, [], {
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      cwd: resolvedInstallDir,
      env: {
        PATH: process.env.PATH ?? "",
        KVERIA_PLUGIN_ID: this.config.manifest.id,
        ...(this.config.offlineMode === true ? { KVERIA_OFFLINE: "1" } : {}),
      },
    });

    await new Promise<void>((resolveStart, rejectStart) => {
      let settled = false;

      const cleanupListeners = (): void => {
        clearTimeout(startupTimer);
        spawned.removeListener("spawn", onSpawn);
        spawned.removeListener("error", onStartError);
      };

      const startupTimer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        cleanupListeners();
        this.forceKillProcess(spawned);
        if (!this.disposed) {
          this.health = "crashed";
        }
        rejectStart(
          new PluginHostError(
            "RUNTIME_TIMEOUT",
            `Sidecar "${this.config.manifest.id}" startup timed out after ${startupTimeoutMs}ms.`,
          ),
        );
      }, startupTimeoutMs);

      const onSpawn = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanupListeners();
        resolveStart();
      };

      const onStartError = (error: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanupListeners();
        if (!this.disposed) {
          this.health = "crashed";
        }
        rejectStart(
          new PluginHostError(
            "RUNTIME_CRASHED",
            `Failed to spawn sidecar "${this.config.manifest.id}": ${error.message}`,
            { cause: error },
          ),
        );
      };

      spawned.once("spawn", onSpawn);
      spawned.once("error", onStartError);
    });

    if (this.disposed || this.health !== "idle") {
      this.forceKillProcess(spawned);
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `Sidecar plugin "${this.config.manifest.id}" was disposed during startup.`,
      );
    }

    this.child = spawned;
    this.health = "running";
    this.stdoutBuffer = "";
    this.stderrTail = "";

    spawned.stdout.setEncoding("utf8");
    spawned.stdout.on("data", (chunk: string) => {
      this.handleStdoutChunk(chunk);
    });

    spawned.stderr.setEncoding("utf8");
    spawned.stderr.on("data", (chunk: string) => {
      const combined = this.stderrTail + chunk;
      this.stderrTail =
        combined.length > MAX_STDERR_TAIL_BYTES
          ? combined.slice(-MAX_STDERR_TAIL_BYTES)
          : combined;
    });

    spawned.on("error", (error: Error) => {
      this.handleCrash(
        `Sidecar process error in "${this.config.manifest.id}": ${error.message}`,
        error,
      );
    });

    spawned.on("exit", (code: number | null, signal: string | null) => {
      if (this.disposed) {
        return;
      }
      const stderrNote =
        this.stderrTail.trim().length > 0
          ? ` (stderr: ${this.stderrTail.trim()})`
          : "";
      this.handleCrash(
        `Sidecar "${this.config.manifest.id}" exited unexpectedly (code=${String(code)}, signal=${String(signal)})${stderrNote}.`,
      );
    });
  }

  /**
   * Sends a line-delimited JSON-RPC 2.0 request to the sidecar process over
   * `stdin` and awaits the matching `id` response from `stdout`.
   *
   * Time Complexity: O(L) JSON serialization where L is payload size.
   * Space Complexity: O(L).
   *
   * @param request Method name, params, and timeout override.
   * @returns JSON-RPC `result` value returned by the sidecar.
   * @throws {PluginHostError} If unhealthy, timed out, or the sidecar crashes.
   */
  invoke(request: PluginInvokeRequest): Promise<unknown> {
    if (
      this.health !== "running" ||
      this.child === undefined ||
      !this.child.stdin.writable
    ) {
      return Promise.reject(
        new PluginHostError(
          "PLUGIN_UNHEALTHY",
          `Sidecar plugin "${this.config.manifest.id}" is not running (health: ${this.health}).`,
        ),
      );
    }

    let timeoutMs: number;
    let id: string;
    let line: string;
    try {
      timeoutMs = resolveInvocationTimeoutMs(
        request.timeoutMs,
        this.config.defaultTimeoutMs,
        this.defaultTimeoutMs,
      );

      this.requestSeq += 1;
      id = `kvr-rpc-${this.requestSeq}`;
      line = `${JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: request.method,
        params: request.params ?? {},
      })}\n`;
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }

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
            `Sidecar "${this.config.manifest.id}" timed out after ${timeoutMs}ms on method "${request.method}".`,
          ),
        );
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });

      this.child?.stdin.write(line, "utf8", (writeErr) => {
        if (writeErr !== null && writeErr !== undefined) {
          const entry = this.pending.get(id);
          if (entry !== undefined) {
            clearTimeout(entry.timer);
            this.pending.delete(id);
            entry.reject(
              new PluginHostError(
                "RUNTIME_CRASHED",
                `Failed to write JSON-RPC request to sidecar "${this.config.manifest.id}": ${writeErr.message}`,
                { cause: writeErr },
              ),
            );
          }
        }
      });
    });
  }

  /**
   * Sends `SIGTERM` (escalating to `SIGKILL` after a short grace window) and
   * rejects any in-flight JSON-RPC requests.
   *
   * Time Complexity: O(P), where P is pending in-flight requests.
   * Space Complexity: O(1).
   */
  async dispose(): Promise<void> {
    if (this.health === "stopped" && this.disposed) {
      return;
    }

    this.disposed = true;
    this.stdoutBuffer = "";
    this.rejectAllPending(
      new PluginHostError(
        "HOST_DISPOSED",
        `Sidecar plugin "${this.config.manifest.id}" was disposed.`,
      ),
    );

    if (this.startingPromise !== undefined) {
      try {
        await this.startingPromise;
      } catch {
        // Expected rejection when dispose interrupts startup.
      }
    }

    const proc = this.child;
    this.child = undefined;
    this.health = "stopped";

    if (proc === undefined) {
      return;
    }

    try {
      proc.stdin.end();
    } catch {
      // Ignore closed stdin during teardown.
    }

    if (proc.exitCode !== null || proc.signalCode !== null) {
      return;
    }

    await new Promise<void>((resolveDispose) => {
      let finished = false;
      const done = (): void => {
        if (finished) {
          return;
        }
        finished = true;
        clearTimeout(killTimer);
        resolveDispose();
      };

      proc.once("exit", done);

      const killTimer = setTimeout(() => {
        try {
          if (proc.exitCode === null && proc.signalCode === null) {
            proc.kill("SIGKILL");
          }
        } catch {
          // Ignore already exited child process.
        }
        done();
      }, DISPOSE_KILL_GRACE_MS);

      try {
        proc.kill("SIGTERM");
      } catch {
        done();
      }
    });
  }

  private handleStdoutChunk(chunk: string): void {
    if (this.health !== "running") {
      return;
    }

    this.stdoutBuffer += chunk;
    if (Buffer.byteLength(this.stdoutBuffer, "utf8") > this.maxLineBytes) {
      const firstNewline = this.stdoutBuffer.indexOf("\n");
      if (
        firstNewline === -1 ||
        Buffer.byteLength(this.stdoutBuffer.slice(0, firstNewline), "utf8") >
          this.maxLineBytes
      ) {
        this.terminateAfterCrash(
          `Sidecar "${this.config.manifest.id}" exceeded max stdout line buffer (${this.maxLineBytes} bytes).`,
        );
        return;
      }
    }

    let newlineIndex = this.stdoutBuffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const rawLine = this.stdoutBuffer.slice(0, newlineIndex).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1);

      if (Buffer.byteLength(rawLine, "utf8") > this.maxLineBytes) {
        this.terminateAfterCrash(
          `Sidecar "${this.config.manifest.id}" exceeded max stdout line buffer (${this.maxLineBytes} bytes).`,
        );
        return;
      }

      if (rawLine.length > 0) {
        this.processJsonRpcLine(rawLine);
        if (this.health !== "running") {
          break;
        }
      }

      newlineIndex = this.stdoutBuffer.indexOf("\n");
    }

    if (
      this.health === "running" &&
      Buffer.byteLength(this.stdoutBuffer, "utf8") > this.maxLineBytes
    ) {
      this.terminateAfterCrash(
        `Sidecar "${this.config.manifest.id}" exceeded max stdout line buffer (${this.maxLineBytes} bytes).`,
      );
    }
  }

  private processJsonRpcLine(rawLine: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine);
    } catch (error) {
      this.terminateAfterCrash(
        `Sidecar "${this.config.manifest.id}" emitted invalid JSON-RPC output: ${toDiagnosticMessage(error)}`,
        error,
      );
      return;
    }

    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return;
    }
    const msg = parsed as Record<string, unknown>;
    if (typeof msg.id !== "string") {
      return;
    }

    const entry = this.pending.get(msg.id);
    if (entry === undefined) {
      return;
    }

    clearTimeout(entry.timer);
    this.pending.delete(msg.id);

    if (msg.error !== undefined && msg.error !== null) {
      const errorObj = msg.error as Record<string, unknown>;
      const errorMsg =
        typeof errorObj.message === "string"
          ? errorObj.message
          : `JSON-RPC error in sidecar "${this.config.manifest.id}".`;
      entry.reject(new PluginHostError("RUNTIME_CRASHED", errorMsg));
      return;
    }

    entry.resolve(msg.result);
  }

  private terminateAfterCrash(message: string, cause?: unknown): void {
    const proc = this.child;
    this.handleCrash(message, cause);
    if (
      proc !== undefined &&
      proc.exitCode === null &&
      proc.signalCode === null
    ) {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Ignore kill failures on already-exited child.
      }
    }
  }

  private forceKillProcess(proc: ChildProcessWithoutNullStreams): void {
    try {
      proc.stdin.end();
    } catch {
      // Ignore closed stdin during forced teardown.
    }
    if (proc.exitCode === null && proc.signalCode === null) {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Ignore already exited child process.
      }
    }
  }

  private handleCrash(message: string, cause?: unknown): void {
    if (this.health === "crashed" || this.health === "stopped") {
      return;
    }
    this.health = "crashed";
    this.child = undefined;
    this.stdoutBuffer = "";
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
