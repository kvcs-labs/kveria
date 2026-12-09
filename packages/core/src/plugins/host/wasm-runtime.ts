import { readFileSync } from "node:fs";
import {
  resolveConfinedEntryPoint,
  toDiagnosticMessage,
} from "./confinement.ts";
import {
  PluginHostError,
  type PluginInvokeRequest,
  type PluginRuntimeAdapter,
  type PluginRuntimeHealth,
  type RegisteredPluginConfig,
  type WasmHostAbiFactory,
} from "./types.ts";

/** Options accepted by `WasmRuntime`. */
export interface WasmRuntimeOptions {
  /** Registered plugin configuration and manifest metadata. */
  readonly config: RegisteredPluginConfig;
  /** Optional explicit capability-gated WASM ABI import factory. */
  readonly wasmAbiFactory?: WasmHostAbiFactory;
}

/**
 * Isolated WebAssembly plugin runtime providing linear memory isolation,
 * zero ambient filesystem/network globals, explicit capability-gated host
 * ABI imports, and trap isolation on `WebAssembly.RuntimeError`.
 */
export class WasmRuntime implements PluginRuntimeAdapter {
  /** Runtime kind identifier. */
  readonly runtime = "wasm" as const;

  private readonly config: RegisteredPluginConfig;
  private readonly wasmAbiFactory?: WasmHostAbiFactory;
  private instance: WebAssembly.Instance | undefined;
  private memory: WebAssembly.Memory | undefined;
  private health: PluginRuntimeHealth = "idle";
  private disposed = false;
  private startingPromise: Promise<void> | undefined;

  /**
   * Creates a `WasmRuntime` instance.
   *
   * @param options Plugin config and optional capability-gated ABI factory.
   */
  constructor(options: WasmRuntimeOptions) {
    this.config = options.config;
    this.wasmAbiFactory = options.wasmAbiFactory;
  }

  /**
   * Returns the current health state of the WebAssembly instance.
   *
   * @returns Current `PluginRuntimeHealth`.
   */
  getHealth(): PluginRuntimeHealth {
    return this.health;
  }

  /**
   * Loads the confined `.wasm` module from `installDir`, compiles it, and
   * instantiates it with only explicitly provided ABI imports.
   *
   * Time Complexity: O(B), where B is the `.wasm` binary byte size.
   * Space Complexity: O(B) plus WASM linear memory pages.
   *
   * @throws {PluginHostError} On unsafe entrypoint, invalid WASM bytes, or missing ABI imports.
   */
  start(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(
        new PluginHostError(
          "PLUGIN_UNHEALTHY",
          `WASM plugin "${this.config.manifest.id}" has already been disposed.`,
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
          `Cannot start wasm plugin "${this.config.manifest.id}" in state "${this.health}".`,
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
        `Cannot start wasm plugin "${this.config.manifest.id}" in state "${this.health}".`,
      );
    }

    const { resolvedEntryPath } = resolveConfinedEntryPoint(
      this.config.installDir,
      this.config.manifest.entryPoint,
    );

    const rawBytes = new Uint8Array(readFileSync(resolvedEntryPath));

    if (this.disposed || this.health !== "idle") {
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `WASM plugin "${this.config.manifest.id}" was disposed before compile.`,
      );
    }

    let compiledModule: WebAssembly.Module;
    try {
      compiledModule = await WebAssembly.compile(rawBytes);
    } catch (error) {
      if (!this.disposed) {
        this.health = "crashed";
      }
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Invalid WebAssembly module for "${this.config.manifest.id}": ${toDiagnosticMessage(error)}`,
        { cause: error },
      );
    }

    if (this.disposed || this.health !== "idle") {
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `WASM plugin "${this.config.manifest.id}" was disposed during compilation.`,
      );
    }

    const imports: WebAssembly.Imports =
      this.wasmAbiFactory !== undefined
        ? this.wasmAbiFactory({
            pluginId: this.config.manifest.id,
            manifest: this.config.manifest,
            getMemory: () => this.memory,
          })
        : {};

    let instantiated: WebAssembly.Instance;
    try {
      instantiated = await WebAssembly.instantiate(compiledModule, imports);
    } catch (error) {
      if (!this.disposed) {
        this.health = "crashed";
      }
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Failed to instantiate WebAssembly module for "${this.config.manifest.id}": ${toDiagnosticMessage(error)}`,
        { cause: error },
      );
    }

    if (this.disposed || this.health !== "idle") {
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `WASM plugin "${this.config.manifest.id}" was disposed during instantiation.`,
      );
    }

    this.instance = instantiated;
    this.memory =
      instantiated.exports.memory instanceof WebAssembly.Memory
        ? instantiated.exports.memory
        : undefined;
    this.health = "running";
  }

  /**
   * Executes an exported WebAssembly function and isolates `WebAssembly.RuntimeError`
   * traps (`unreachable`, out-of-bounds) into `PluginHostError("RUNTIME_CRASHED")`.
   *
   * Time Complexity: O(A) argument validation plus target WASM function runtime.
   * Space Complexity: O(A), where A is argument count.
   *
   * @param request Invocation descriptor naming the exported WASM function and arguments.
   * @returns Value returned by the exported WASM function.
   * @throws {PluginHostError} If unhealthy, export missing, invalid arguments, or WASM traps.
   */
  invoke(request: PluginInvokeRequest): Promise<unknown> {
    if (this.health !== "running" || this.instance === undefined) {
      return Promise.reject(
        new PluginHostError(
          "PLUGIN_UNHEALTHY",
          `WASM plugin "${this.config.manifest.id}" is not running (health: ${this.health}).`,
        ),
      );
    }

    const exported = this.instance.exports[request.method];
    if (typeof exported !== "function") {
      return Promise.reject(
        new PluginHostError(
          "INVALID_PLUGIN_CONFIG",
          `Exported WASM function "${request.method}" not found in "${this.config.manifest.id}".`,
        ),
      );
    }

    let args: readonly (number | bigint)[];
    try {
      args = this.extractWasmArgs(request.params);
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }

    try {
      const fn = exported as (
        ...fnArgs: readonly (number | bigint)[]
      ) => unknown;
      return Promise.resolve(fn(...args));
    } catch (error) {
      this.health = "crashed";
      this.instance = undefined;
      this.memory = undefined;
      return Promise.reject(
        new PluginHostError(
          "RUNTIME_CRASHED",
          `WASM trap in plugin "${this.config.manifest.id}" method "${request.method}": ${toDiagnosticMessage(error)}`,
          { cause: error },
        ),
      );
    }
  }

  /**
   * Releases the WebAssembly instance and linear memory references.
   *
   * Time Complexity: O(1).
   * Space Complexity: O(1).
   */
  dispose(): Promise<void> {
    this.disposed = true;
    this.instance = undefined;
    this.memory = undefined;
    this.health = "stopped";
    return Promise.resolve();
  }

  private extractWasmArgs(
    params: Record<string, unknown> | undefined,
  ): readonly (number | bigint)[] {
    if (params === undefined) {
      return [];
    }

    const rawValues: unknown[] =
      params.args !== undefined
        ? Array.isArray(params.args)
          ? params.args
          : (() => {
              throw new PluginHostError(
                "INVALID_PLUGIN_CONFIG",
                'WASM invocation "params.args" must be an array.',
              );
            })()
        : Object.values(params);

    const validated: (number | bigint)[] = [];
    for (const value of rawValues) {
      if (typeof value !== "number" && typeof value !== "bigint") {
        throw new PluginHostError(
          "INVALID_PLUGIN_CONFIG",
          `WASM arguments must be numbers or bigints, got ${typeof value}.`,
        );
      }
      validated.push(value);
    }
    return validated;
  }
}
