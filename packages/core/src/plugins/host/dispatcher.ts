import {
  type CapabilityGrantMode,
  evaluateCapabilityAccess,
} from "../../security/lattice.ts";
import {
  resolveStartupTimeoutMs,
  runPromiseWithStartupTimeout,
} from "./confinement.ts";
import { JsUtilityRuntime } from "./js-utility-runtime.ts";
import { RemoteRuntime } from "./remote-runtime.ts";
import { SidecarRuntime } from "./sidecar-runtime.ts";
import {
  PluginHostError,
  type PluginHostDispatcherOptions,
  type PluginHostStatusSnapshot,
  type PluginInvokeRequest,
  type PluginRuntimeAdapter,
  type PluginRuntimeHealth,
  type PluginRuntimeKind,
  type RegisteredPluginConfig,
} from "./types.ts";
import { WasmRuntime } from "./wasm-runtime.ts";

interface RegisteredPluginEntry {
  readonly config: RegisteredPluginConfig;
  readonly runtime: PluginRuntimeKind;
  adapter: PluginRuntimeAdapter;
}

const VALID_RUNTIMES: ReadonlySet<string> = new Set([
  "js-utility",
  "wasm",
  "sidecar",
  "remote",
]);

const LIFECYCLE_LATTICE_CAPABILITY = "__kveria:lifecycle__";

function getBaselineCapabilitiesForRuntime(
  runtime: PluginRuntimeKind,
): readonly string[] {
  switch (runtime) {
    case "sidecar":
      return ["process:spawn"];
    case "remote":
      return ["network:outbound"];
    case "js-utility":
    case "wasm":
      return [];
  }
}

/**
 * Multi-runtime plugin host dispatcher enforcing the 6-layer capability
 * lattice before startup and every invocation, maintaining isolated runtime
 * adapters per plugin ID, and isolating crashes and timeouts per plugin.
 */
export class PluginHostDispatcher {
  private readonly options: PluginHostDispatcherOptions;
  private readonly entries = new Map<string, RegisteredPluginEntry>();
  private disposed = false;

  /**
   * Creates a `PluginHostDispatcher` instance.
   *
   * @param options Optional runtime factories and host-level timeout/buffer defaults.
   */
  constructor(options: PluginHostDispatcherOptions = {}) {
    this.options = options;
  }

  /**
   * Registers a verified plugin configuration and instantiates its isolated
   * runtime adapter in `"idle"` state without starting it yet.
   *
   * Time Complexity: O(1).
   * Space Complexity: O(1).
   *
   * @param config Verified plugin manifest, digest pin, grants, and runtime config.
   * @throws {PluginHostError} If host is disposed, ID is duplicated, or config is invalid.
   */
  registerPlugin(config: RegisteredPluginConfig): void {
    this.assertNotDisposed();

    const pluginId = config.manifest.id;
    if (pluginId.trim().length === 0) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        "Plugin manifest.id must be a non-empty string.",
      );
    }
    if (this.entries.has(pluginId)) {
      throw new PluginHostError(
        "PLUGIN_ALREADY_REGISTERED",
        `Plugin "${pluginId}" is already registered.`,
      );
    }
    if (config.installDir.trim().length === 0) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Plugin "${pluginId}" installDir must be a non-empty string.`,
      );
    }
    if (config.manifest.entryPoint.trim().length === 0) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Plugin "${pluginId}" entryPoint must be a non-empty string.`,
      );
    }

    const runtime = config.manifest.runtime ?? "js-utility";
    if (!VALID_RUNTIMES.has(runtime)) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Unsupported plugin runtime "${String(runtime)}" for "${pluginId}".`,
      );
    }

    const adapter = this.createAdapter(runtime, config);
    this.entries.set(pluginId, { config, runtime, adapter });
  }

  /**
   * Evaluates all 6 security lattice layers and starts the isolated runtime
   * for a registered plugin.
   *
   * Time Complexity: O(C * M), where C is baseline capabilities and M is `manifest.capabilities.length`.
   * Space Complexity: O(1).
   *
   * @param pluginId Registered reverse-DNS plugin identifier.
   * @throws {PluginHostError} On lattice denial/approval requirement, missing plugin, or startup failure.
   */
  async startPlugin(pluginId: string): Promise<void> {
    this.assertNotDisposed();
    const entry = this.requireEntry(pluginId);

    this.enforceVaultPresence(entry.config, entry.config.activeVaultId);
    const baselineCaps = getBaselineCapabilitiesForRuntime(entry.runtime);
    this.enforceCapabilities(
      entry.config,
      baselineCaps,
      entry.config.activeVaultId,
      entry.config.runtimeSandboxPassed ?? true,
    );

    const startupTimeoutMs = resolveStartupTimeoutMs(
      entry.config.startupTimeoutMs,
      this.options.defaultStartupTimeoutMs,
    );
    const deadlineMs = Date.now() + startupTimeoutMs;

    let adapterStarted = false;
    try {
      await runPromiseWithStartupTimeout(
        entry.adapter.start(),
        startupTimeoutMs,
        pluginId,
      );
      adapterStarted = true;

      if (entry.config.handshakeMethod !== undefined) {
        const remainingMs = deadlineMs - Date.now();
        if (remainingMs <= 0) {
          throw new PluginHostError(
            "RUNTIME_TIMEOUT",
            `Plugin "${pluginId}" startup/handshake exceeded ${startupTimeoutMs}ms.`,
          );
        }
        await runPromiseWithStartupTimeout(
          entry.adapter.invoke({
            method: entry.config.handshakeMethod,
            params: entry.config.handshakeParams,
            timeoutMs: remainingMs,
          }),
          remainingMs,
          pluginId,
        );
      }
    } catch (error) {
      const isTimeout =
        error instanceof PluginHostError && error.code === "RUNTIME_TIMEOUT";
      if (adapterStarted || isTimeout) {
        try {
          await entry.adapter.dispose();
        } catch {
          // Ignore teardown error after startup or handshake failure.
        }
      }
      throw error;
    }
  }

  /**
   * Evaluates all 6 security lattice layers for runtime-baseline capabilities
   * plus `request.requiredCapabilities`, starts `"idle"` plugins on demand,
   * and executes `request.method` inside the plugin's isolated runtime.
   *
   * Time Complexity: O(C * M) lattice check plus runtime invocation cost.
   * Space Complexity: O(C).
   *
   * @param pluginId Registered reverse-DNS plugin identifier.
   * @param request Method name, params, timeout override, and capability/vault context.
   * @returns Structured response returned by the isolated runtime.
   * @throws {PluginHostError} On capability denial, unhealthy runtime, timeout, or crash.
   */
  async invokePlugin<T = unknown>(
    pluginId: string,
    request: PluginInvokeRequest,
  ): Promise<T> {
    this.assertNotDisposed();
    const entry = this.requireEntry(pluginId);

    if (request.method.trim().length === 0) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Invocation method for plugin "${pluginId}" must be non-empty.`,
      );
    }

    const baselineCaps = getBaselineCapabilitiesForRuntime(entry.runtime);
    const combinedCaps = [
      ...new Set([...baselineCaps, ...(request.requiredCapabilities ?? [])]),
    ];

    if (
      entry.config.activeVaultId !== undefined &&
      request.vaultId !== undefined &&
      request.vaultId !== entry.config.activeVaultId
    ) {
      throw new PluginHostError(
        "CAPABILITY_DENIED",
        `Vault override "${request.vaultId}" does not match activeVaultId "${entry.config.activeVaultId}" for plugin "${pluginId}".`,
        {
          blockingLayer: "vaultScopeAllowed",
          reasonCode: "VAULT_SCOPE_FORBIDDEN",
        },
      );
    }

    const effectiveVaultId = entry.config.activeVaultId ?? request.vaultId;
    this.enforceVaultPresence(entry.config, effectiveVaultId);
    this.enforceSourceRefConfinement(entry.config, request.sourceRefId);

    this.enforceCapabilities(
      entry.config,
      combinedCaps,
      effectiveVaultId,
      entry.config.runtimeSandboxPassed ?? true,
    );

    const currentHealth = entry.adapter.getHealth();
    if (currentHealth === "crashed" || currentHealth === "stopped") {
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `Plugin "${pluginId}" is unhealthy (state: ${currentHealth}); restart required.`,
      );
    }
    if (currentHealth === "idle") {
      await this.startPlugin(pluginId);
    }

    return (await entry.adapter.invoke(request)) as T;
  }

  /**
   * Tears down a plugin's runtime adapter (even if crashed), creates a fresh
   * isolated runtime instance, re-evaluates all 6 security layers, and starts it.
   *
   * Time Complexity: O(C * M) plus runtime startup cost.
   * Space Complexity: O(1).
   *
   * @param pluginId Registered reverse-DNS plugin identifier.
   * @throws {PluginHostError} If host is disposed, plugin is missing, or restart fails.
   */
  async restartPlugin(pluginId: string): Promise<void> {
    this.assertNotDisposed();
    const entry = this.requireEntry(pluginId);

    try {
      await entry.adapter.dispose();
    } catch {
      // Proceed with clean replacement adapter even if old runtime failed teardown.
    }

    entry.adapter = this.createAdapter(entry.runtime, entry.config);
    await this.startPlugin(pluginId);
  }

  /**
   * Idempotently disposes and removes a registered plugin from the host dispatcher.
   *
   * Time Complexity: O(1).
   * Space Complexity: O(1).
   *
   * @param pluginId Registered reverse-DNS plugin identifier.
   */
  async unregisterPlugin(pluginId: string): Promise<void> {
    if (this.disposed) {
      return;
    }
    const entry = this.entries.get(pluginId);
    if (entry === undefined) {
      return;
    }
    this.entries.delete(pluginId);
    await entry.adapter.dispose();
  }

  /**
   * Returns the current isolated runtime health state for a registered plugin.
   *
   * Time Complexity: O(1).
   * Space Complexity: O(1).
   *
   * @param pluginId Registered reverse-DNS plugin identifier.
   * @returns Current `PluginRuntimeHealth`.
   * @throws {PluginHostError} If plugin is not registered.
   */
  getPluginHealth(pluginId: string): PluginRuntimeHealth {
    return this.requireEntry(pluginId).adapter.getHealth();
  }

  /**
   * Lists all currently registered plugins along with their runtime and health.
   *
   * Time Complexity: O(N), where N is registered plugin count.
   * Space Complexity: O(N).
   *
   * @returns Read-only snapshot array of registered plugin statuses.
   */
  listPlugins(): readonly PluginHostStatusSnapshot[] {
    const snapshots: PluginHostStatusSnapshot[] = [];
    for (const [pluginId, entry] of this.entries) {
      snapshots.push({
        pluginId,
        runtime: entry.runtime,
        health: entry.adapter.getHealth(),
      });
    }
    return snapshots;
  }

  /**
   * Gracefully disposes all registered plugin runtimes and marks the host
   * dispatcher permanently disposed.
   *
   * Time Complexity: O(N), where N is registered plugin count.
   * Space Complexity: O(N).
   */
  async disposeAll(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    const adapters = [...this.entries.values()].map((entry) => entry.adapter);
    this.entries.clear();
    await Promise.allSettled(adapters.map((adapter) => adapter.dispose()));
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new PluginHostError(
        "HOST_DISPOSED",
        "PluginHostDispatcher has been disposed.",
      );
    }
  }

  private requireEntry(pluginId: string): RegisteredPluginEntry {
    const entry = this.entries.get(pluginId);
    if (entry === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `Plugin "${pluginId}" is not registered.`,
      );
    }
    return entry;
  }

  private createAdapter(
    runtime: PluginRuntimeKind,
    config: RegisteredPluginConfig,
  ): PluginRuntimeAdapter {
    switch (runtime) {
      case "js-utility":
        return new JsUtilityRuntime({
          config,
          utilityProcessFactory: this.options.utilityProcessFactory,
          defaultTimeoutMs: this.options.defaultTimeoutMs,
          defaultStartupTimeoutMs: this.options.defaultStartupTimeoutMs,
        });
      case "wasm":
        return new WasmRuntime({
          config,
          wasmAbiFactory: this.options.wasmAbiFactory,
        });
      case "sidecar":
        return new SidecarRuntime({
          config,
          defaultTimeoutMs: this.options.defaultTimeoutMs,
          defaultStartupTimeoutMs: this.options.defaultStartupTimeoutMs,
          maxLineBytes: this.options.maxSidecarLineBytes,
        });
      case "remote":
        return new RemoteRuntime({
          config,
          defaultTimeoutMs: this.options.defaultTimeoutMs,
        });
    }
  }

  private enforceVaultPresence(
    config: RegisteredPluginConfig,
    effectiveVaultId: string | undefined,
  ): void {
    if (
      config.allowedVaultIds !== undefined &&
      effectiveVaultId === undefined
    ) {
      throw new PluginHostError(
        "CAPABILITY_DENIED",
        `Plugin "${config.manifest.id}" requires an active vaultId within allowedVaultIds.`,
        {
          blockingLayer: "vaultScopeAllowed",
          reasonCode: "VAULT_SCOPE_FORBIDDEN",
        },
      );
    }
  }

  private enforceSourceRefConfinement(
    config: RegisteredPluginConfig,
    sourceRefId: string | undefined,
  ): void {
    if (
      config.allowedSourceRefIds !== undefined &&
      sourceRefId !== undefined &&
      !config.allowedSourceRefIds.includes(sourceRefId)
    ) {
      throw new PluginHostError(
        "CAPABILITY_DENIED",
        `Plugin "${config.manifest.id}" is confined and cannot access SourceRef "${sourceRefId}".`,
        {
          blockingLayer: "vaultScopeAllowed",
          reasonCode: "SOURCE_REF_FORBIDDEN",
        },
      );
    }
  }

  private enforceCapabilities(
    config: RegisteredPluginConfig,
    capabilities: readonly string[],
    activeVaultId: string | undefined,
    runtimeSandboxPassed: boolean,
  ): void {
    if (capabilities.length === 0) {
      // Enforce Layers 2, 3, 5, and 6 even when no explicit capability was requested.
      const decision = evaluateCapabilityAccess({
        pluginId: config.manifest.id,
        capability: LIFECYCLE_LATTICE_CAPABILITY,
        manifestCapabilities: [LIFECYCLE_LATTICE_CAPABILITY],
        expectedManifestSha256: config.expectedManifestSha256,
        actualManifestSha256: config.actualManifestSha256,
        globalPluginsEnabled: config.globalPluginsEnabled,
        profileGrantMode: "allow",
        allowedVaultIds: config.allowedVaultIds,
        activeVaultId,
        runtimeSandboxPassed,
      });
      this.throwIfDeniedOrPrompt(
        config.manifest.id,
        LIFECYCLE_LATTICE_CAPABILITY,
        decision,
      );
      return;
    }

    for (const capability of capabilities) {
      const grantMode: CapabilityGrantMode =
        config.profileGrants[capability] ?? "deny";
      const decision = evaluateCapabilityAccess({
        pluginId: config.manifest.id,
        capability,
        manifestCapabilities: config.manifest.capabilities,
        expectedManifestSha256: config.expectedManifestSha256,
        actualManifestSha256: config.actualManifestSha256,
        globalPluginsEnabled: config.globalPluginsEnabled,
        profileGrantMode: grantMode,
        allowedVaultIds: config.allowedVaultIds,
        activeVaultId,
        runtimeSandboxPassed,
      });
      this.throwIfDeniedOrPrompt(config.manifest.id, capability, decision);
    }
  }

  private throwIfDeniedOrPrompt(
    pluginId: string,
    capability: string,
    decision: ReturnType<typeof evaluateCapabilityAccess>,
  ): void {
    if (decision.verdict === "allow") {
      return;
    }
    if (decision.verdict === "prompt") {
      throw new PluginHostError(
        "CAPABILITY_APPROVAL_REQUIRED",
        `Capability "${capability}" requires user approval for plugin "${pluginId}" (${decision.reasonCode}).`,
        {
          blockingLayer: decision.blockingLayer,
          reasonCode: decision.reasonCode,
        },
      );
    }
    throw new PluginHostError(
      "CAPABILITY_DENIED",
      `Capability "${capability}" denied for plugin "${pluginId}" at layer "${String(decision.blockingLayer)}" (${decision.reasonCode}).`,
      {
        blockingLayer: decision.blockingLayer,
        reasonCode: decision.reasonCode,
      },
    );
  }
}

/**
 * Convenience factory creating a new isolated `PluginHostDispatcher`.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param options Optional runtime factories and host-level timeout/buffer defaults.
 * @returns Configured `PluginHostDispatcher` instance.
 */
export function createPluginHostDispatcher(
  options?: PluginHostDispatcherOptions,
): PluginHostDispatcher {
  return new PluginHostDispatcher(options);
}
