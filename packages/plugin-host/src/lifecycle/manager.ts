import {
  CANVAS_LINKED_VIEW_EXTENSION_KEY,
  CANVAS_LINKED_VIEW_LIMITS,
  validateCanvasDocument,
  validateCanvasLinkedViewParams,
  type CanvasDocument,
} from "@kveria/canvas/core";
import {
  type CapabilityGrantMode,
  evaluateCapabilityAccess,
} from "@kveria/core";
import {
  resolveStartupTimeoutMs,
  runPromiseWithStartupTimeout,
} from "../host/confinement.ts";
import {
  resolvePluginHostContributes,
  sanitizePluginViewerPayload,
  verifyIngestedSpansK5,
  type PluginViewerRenderPayload,
  type VerifiedIngestedEvidenceSpan,
} from "../host/contributes.ts";
import {
  createPluginHostDispatcher,
  type PluginHostDispatcher,
} from "../host/dispatcher.ts";
import {
  type HostScopedFetchFn,
  PluginHostError,
  type PluginHostContributes,
  type PluginInvokeRequest,
  type PluginRuntimeKind,
  type RegisteredPluginConfig,
} from "../host/types.ts";
import {
  buildSanitizedPluginErrorRecord,
  verifyInstalledPluginOffline,
} from "./integrity.ts";
import {
  assertPluginSourceRefAccess,
  detectCapabilityEscalation,
  isSourceRefAllowedForPlugin,
  resolveEffectivePluginPolicy,
} from "./policy.ts";
import { createGlobalPluginRegistry } from "./registry.ts";
import type {
  ActivePluginContributionsCatalog,
  ActivePluginFileViewerEntry,
  ActivePluginIngestorEntry,
  ActivePluginLlmProviderEntry,
  ActivePluginToolEntry,
  ApprovePluginConsentOptions,
  EffectivePluginPolicy,
  GlobalPluginRegistryInterface,
  InstalledPluginRecord,
  ManagedPluginStatusSnapshot,
  PluginFileViewerRenderInput,
  PluginCanvasProjectionInput,
  PluginCanvasProjectionResult,
  PluginIngestorDocumentInput,
  PluginLifecycleManagerOptions,
  PluginLlmInvokeInput,
  PluginLlmInvokeOutput,
  PluginRuntimeBindingOptions,
  PluginToolInvokeContext,
  PluginWorkflowNodeInvokeContext,
  PluginMotionNodeInvokeContext,
  PluginViewerAvailabilityHint,
  ProfilePluginEntry,
  ProfilePluginPolicyConfig,
  RegistryInstallOptions,
  VaultActivationSummary,
  VaultPluginOverride,
  VaultPluginPolicyConfig,
} from "./types.ts";

interface ActivePluginEntryContributions {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly pluginVersion: string;
  readonly runtime: PluginRuntimeKind;
  readonly manifestCapabilities: readonly string[];
  readonly contributes: PluginHostContributes;
  readonly effectivePolicy: EffectivePluginPolicy;
}

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function cloneGrants(
  grants: Readonly<Record<string, CapabilityGrantMode>> | undefined,
): Record<string, CapabilityGrantMode> {
  const out: Record<string, CapabilityGrantMode> = {};
  if (grants === undefined) {
    return out;
  }
  for (const [key, value] of Object.entries(grants)) {
    if (!FORBIDDEN_KEYS.has(key)) {
      out[key] = value;
    }
  }
  return out;
}

function getSafeEntry<T>(
  record: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined {
  if (record === undefined || FORBIDDEN_KEYS.has(key)) {
    return undefined;
  }
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function normalizeDotExtension(rawExtension: string): string {
  const trimmed = rawExtension.trim().toLowerCase();
  if (trimmed.length === 0) {
    return "";
  }
  return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
}

const PROJECTION_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "document",
  "warnings",
]);
const PROJECTION_UNSAFE_TEXT_RE =
  /<\s*\/?\s*(?:script|iframe|object|embed|style|link|meta)\b|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html/i;
const PROJECTION_CONTROL_RE = /[\u0000-\u001f\u007f]/;

function isPlainProjectionRecord(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizePluginCanvasProjectionResponse(
  pluginId: string,
  rawResult: unknown,
  maxPayloadBytes: number,
): PluginCanvasProjectionResult {
  if (!isPlainProjectionRecord(rawResult)) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Canvas projection plugin "${pluginId}" returned a non-object payload.`,
    );
  }
  for (const key of Object.getOwnPropertyNames(rawResult)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Canvas projection plugin "${pluginId}" returned forbidden key "${key}".`,
      );
    }
    if (!PROJECTION_RESPONSE_KEYS.has(key)) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Canvas projection plugin "${pluginId}" returned unsupported field "${key}".`,
      );
    }
  }
  let serializedBytes: number;
  try {
    serializedBytes = new TextEncoder().encode(
      JSON.stringify(rawResult),
    ).byteLength;
  } catch {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Canvas projection plugin "${pluginId}" returned non-JSON-serializable output.`,
    );
  }
  if (serializedBytes > maxPayloadBytes) {
    throw new PluginHostError(
      "PAYLOAD_TOO_LARGE",
      `Canvas projection plugin "${pluginId}" payload (${serializedBytes} bytes) exceeds ${maxPayloadBytes} bytes.`,
    );
  }
  const rawDocument = rawResult.document;
  if (!isPlainProjectionRecord(rawDocument)) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Canvas projection plugin "${pluginId}" must return a plain "document" .kvcanvas object.`,
    );
  }
  const rawExtensions = rawDocument.extensions;
  if (
    isPlainProjectionRecord(rawExtensions) &&
    Object.hasOwn(rawExtensions, CANVAS_LINKED_VIEW_EXTENSION_KEY)
  ) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Canvas projection plugin "${pluginId}" must not supply host-managed "${CANVAS_LINKED_VIEW_EXTENSION_KEY}" metadata.`,
    );
  }
  const validation = validateCanvasDocument(rawDocument);
  if (!validation.valid || validation.document === null) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Canvas projection plugin "${pluginId}" returned an invalid .kvcanvas document: ${validation.errors[0] ?? "validation failed"}`,
    );
  }
  const warnings: string[] = [];
  if (rawResult.warnings !== undefined) {
    if (!Array.isArray(rawResult.warnings)) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Canvas projection plugin "${pluginId}" warnings must be an array.`,
      );
    }
    if (rawResult.warnings.length > CANVAS_LINKED_VIEW_LIMITS.maxWarnings) {
      throw new PluginHostError(
        "LIMIT_EXCEEDED",
        `Canvas projection plugin "${pluginId}" returned more than ${CANVAS_LINKED_VIEW_LIMITS.maxWarnings} warnings.`,
      );
    }
    for (const warning of rawResult.warnings) {
      if (
        typeof warning !== "string" ||
        warning.trim().length === 0 ||
        warning.length > CANVAS_LINKED_VIEW_LIMITS.maxWarningChars ||
        PROJECTION_CONTROL_RE.test(warning) ||
        PROJECTION_UNSAFE_TEXT_RE.test(warning)
      ) {
        throw new PluginHostError(
          "INVALID_PLUGIN_CONFIG",
          `Canvas projection plugin "${pluginId}" returned an invalid warning entry.`,
        );
      }
      warnings.push(warning.trim());
    }
  }
  return {
    document: validation.document as CanvasDocument,
    warnings,
  };
}

function normalizePluginLlmResponse(
  pluginId: string,
  requestedModelId: string,
  rawResult: unknown,
): PluginLlmInvokeOutput {
  if (
    typeof rawResult !== "object" ||
    rawResult === null ||
    Array.isArray(rawResult)
  ) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `LlmProvider plugin "${pluginId}" returned invalid non-object response.`,
    );
  }
  const rec = rawResult as Record<string, unknown>;
  const chunks = Array.isArray(rec.chunks)
    ? rec.chunks.filter((c): c is string => typeof c === "string")
    : undefined;
  const content =
    typeof rec.content === "string"
      ? rec.content
      : chunks !== undefined
        ? chunks.join("")
        : undefined;
  if (content === undefined) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `LlmProvider plugin "${pluginId}" response must include string "content" or "chunks".`,
    );
  }
  const rawFinish = rec.finishReason;
  const finishReason: PluginLlmInvokeOutput["finishReason"] =
    rawFinish === "stop" ||
    rawFinish === "length" ||
    rawFinish === "aborted" ||
    rawFinish === "error" ||
    rawFinish === "tool_calls"
      ? rawFinish
      : "stop";

  const toolCalls = Array.isArray(rec.toolCalls)
    ? rec.toolCalls
        .filter(
          (tc): tc is Record<string, unknown> =>
            typeof tc === "object" && tc !== null && !Array.isArray(tc),
        )
        .map((tc, index) => ({
          id:
            typeof tc.id === "string" && tc.id.trim().length > 0
              ? tc.id.trim()
              : `plugin-tc-${index + 1}`,
          name: typeof tc.name === "string" ? tc.name.trim() : "",
          argumentsJson:
            typeof tc.argumentsJson === "string"
              ? tc.argumentsJson
              : JSON.stringify(tc.arguments ?? {}),
        }))
        .filter((tc) => tc.name.length > 0)
    : undefined;

  return {
    modelId:
      typeof rec.modelId === "string" && rec.modelId.trim().length > 0
        ? rec.modelId.trim()
        : requestedModelId,
    content,
    finishReason,
    ...(chunks !== undefined ? { chunks } : {}),
    ...(toolCalls !== undefined && toolCalls.length > 0 ? { toolCalls } : {}),
    ...(typeof rec.inputTokens === "number" && Number.isFinite(rec.inputTokens)
      ? { inputTokens: Math.max(0, Math.trunc(rec.inputTokens)) }
      : {}),
    ...(typeof rec.outputTokens === "number" &&
    Number.isFinite(rec.outputTokens)
      ? { outputTokens: Math.max(0, Math.trunc(rec.outputTokens)) }
      : {}),
    ...(typeof rec.cachedTokens === "number" &&
    Number.isFinite(rec.cachedTokens)
      ? { cachedTokens: Math.max(0, Math.trunc(rec.cachedTokens)) }
      : {}),
  };
}

function createOfflineActivationFetchGuard(
  pluginId: string,
  innerFetchFor: HostScopedFetchFn | undefined,
  isActivating: () => boolean,
  isOfflineMode: () => boolean,
): HostScopedFetchFn | undefined {
  if (innerFetchFor === undefined) {
    return undefined;
  }
  return (creds, url, init) => {
    if (isActivating()) {
      return Promise.reject(
        new PluginHostError(
          "NETWORK_NOT_ALLOWED",
          `Network fetch is forbidden during offline plugin activation for "${pluginId}".`,
          {
            blockingLayer: "runtimeSandboxPassed",
            reasonCode: "ACTIVATION_NETWORK_FORBIDDEN",
          },
        ),
      );
    }
    if (isOfflineMode()) {
      return Promise.reject(
        new PluginHostError(
          "NETWORK_NOT_ALLOWED",
          `Outbound network fetch is blocked in offline mode for "${pluginId}".`,
          {
            blockingLayer: "runtimeSandboxPassed",
            reasonCode: "OFFLINE_MODE_BLOCKED",
          },
        ),
      );
    }
    return innerFetchFor(creds, url, init);
  };
}

/**
 * Coordinates global plugin installation, Profile + Vault policy intersection,
 * one-shot and upgrade `capability-escalation` consent pausing, strict offline
 * integrity/network enforcement, 5-second startup/handshake timeouts, hot
 * runtime teardown, and per-plugin fault isolation.
 */
export class PluginLifecycleManager {
  private readonly registry: GlobalPluginRegistryInterface;
  private readonly dispatcher: PluginHostDispatcher;
  private readonly offlineMode: boolean;
  private readonly startupTimeoutMs: number;
  private readonly runtimeBindings: Readonly<
    Record<string, PluginRuntimeBindingOptions>
  >;
  private readonly onHandshake?: (
    pluginId: string,
    record: InstalledPluginRecord,
  ) => Promise<void>;
  private readonly nowIso: () => string;

  private profilePolicy: ProfilePluginPolicyConfig;
  private vaultPolicy: VaultPluginPolicyConfig | undefined;
  private readonly statuses = new Map<string, ManagedPluginStatusSnapshot>();
  private readonly activeContributions = new Map<
    string,
    ActivePluginEntryContributions
  >();
  private readonly baselineApprovedCapabilities = new Map<
    string,
    readonly string[]
  >();
  private disposed = false;

  /**
   * Creates a `PluginLifecycleManager` instance.
   *
   * @param options Registry, runtime host dispatcher, Profile/Vault policies, and lifecycle hooks.
   * @throws {PluginHostError} If `startupTimeoutMs` is invalid.
   */
  constructor(options: PluginLifecycleManagerOptions) {
    this.registry =
      options.registry ??
      createGlobalPluginRegistry({
        pluginsDir: options.pluginsDir,
        env: options.env,
      });
    this.startupTimeoutMs = resolveStartupTimeoutMs(options.startupTimeoutMs);
    this.dispatcher =
      options.dispatcher ??
      createPluginHostDispatcher({
        ...options.dispatcherOptions,
        defaultStartupTimeoutMs:
          options.dispatcherOptions?.defaultStartupTimeoutMs ??
          this.startupTimeoutMs,
      });
    this.profilePolicy = options.profilePolicy;
    this.vaultPolicy = options.vaultPolicy;
    this.offlineMode = options.offlineMode ?? true;
    this.runtimeBindings = options.runtimeBindings ?? {};
    this.onHandshake = options.onHandshake;
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());

    for (const [pluginId, entry] of Object.entries(
      this.profilePolicy.plugins,
    )) {
      if (!FORBIDDEN_KEYS.has(pluginId) && entry.consent !== undefined) {
        this.baselineApprovedCapabilities.set(pluginId, [
          ...entry.consent.approvedCapabilities,
        ]);
      }
    }
  }

  /**
   * Returns the underlying global plugin registry.
   *
   * @returns Configured `GlobalPluginRegistryInterface`.
   */
  getRegistry(): GlobalPluginRegistryInterface {
    return this.registry;
  }

  /**
   * Returns the current Profile plugin policy configuration.
   *
   * @returns Active `ProfilePluginPolicyConfig`.
   */
  getProfilePolicy(): ProfilePluginPolicyConfig {
    return this.profilePolicy;
  }

  /**
   * Returns the current Vault plugin policy configuration, if any Vault is active.
   *
   * @returns Active `VaultPluginPolicyConfig` or `undefined`.
   */
  getVaultPolicy(): VaultPluginPolicyConfig | undefined {
    return this.vaultPolicy;
  }

  /**
   * Returns the latest lifecycle status snapshot for `pluginId`, or `undefined`.
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @returns Current `ManagedPluginStatusSnapshot` or `undefined`.
   */
  getPluginStatus(pluginId: string): ManagedPluginStatusSnapshot | undefined {
    return this.statuses.get(pluginId);
  }

  /**
   * Lists all managed plugin status snapshots sorted deterministically by `pluginId`.
   *
   * @returns Sorted array of `ManagedPluginStatusSnapshot` records.
   */
  listPluginStatuses(): readonly ManagedPluginStatusSnapshot[] {
    return [...this.statuses.values()].sort((a, b) =>
      a.pluginId < b.pluginId ? -1 : a.pluginId > b.pluginId ? 1 : 0,
    );
  }

  /**
   * Activates all globally installed plugins eligible for the target Vault
   * concurrently while isolating integrity, timeout, and crash faults per plugin
   * so workbench startup never throws or blocks.
   *
   * Time Complexity: O(P), where P is installed plugin count (plus per-plugin verification).
   * Space Complexity: O(P).
   *
   * @param vaultPolicy Optional Vault policy overrides replacing the current Vault context.
   * @returns Deterministic summary of active, pending-consent, disabled, and errored plugins.
   */
  async activateForVault(
    vaultPolicy?: VaultPluginPolicyConfig,
  ): Promise<VaultActivationSummary> {
    this.assertNotDisposed();
    if (vaultPolicy !== undefined) {
      this.vaultPolicy = vaultPolicy;
    }

    const activeVaultId = this.vaultPolicy?.vaultId ?? "__none__";
    const scan = this.registry.scanInstalledPlugins();
    const presentIds = new Set<string>();

    for (const bad of scan.corrupted) {
      presentIds.add(bad.pluginId);
      await this.safeUnregisterRuntime(bad.pluginId);
      this.statuses.set(bad.pluginId, {
        pluginId: bad.pluginId,
        version: bad.version,
        runtime: "js-utility",
        state: "error",
        runtimeHealth: "unregistered",
        activeVaultId,
        error: {
          code: bad.errorCode,
          message: bad.errorMessage,
          timestamp: this.nowIso(),
          retryable: false,
        },
        updatedAt: this.nowIso(),
      });
    }

    for (const record of scan.installed) {
      presentIds.add(record.pluginId);
    }

    // Tear down any previously tracked plugin no longer installed on disk.
    for (const existingId of [...this.statuses.keys()]) {
      if (!presentIds.has(existingId)) {
        await this.safeUnregisterRuntime(existingId);
        this.statuses.delete(existingId);
      }
    }

    await Promise.allSettled(
      scan.installed.map((record) => this.reconcileInstalledPlugin(record)),
    );

    return this.buildVaultActivationSummary(activeVaultId);
  }

  /**
   * Hot-switches the active Vault by tearing down active runtimes bound to the
   * previous Vault and activating eligible plugins under the new Vault policy
   * without restarting Kveria.
   *
   * Time Complexity: O(P).
   * Space Complexity: O(P).
   *
   * @param nextVaultPolicy Target Vault policy overrides and source access rules.
   * @returns Deterministic activation summary for the new Vault.
   */
  async switchVault(
    nextVaultPolicy: VaultPluginPolicyConfig,
  ): Promise<VaultActivationSummary> {
    this.assertNotDisposed();
    await this.teardownAllActiveRuntimes();
    this.vaultPolicy = nextVaultPolicy;
    return this.activateForVault(nextVaultPolicy);
  }

  /**
   * Updates the Profile plugin policy and immediately reconciles active
   * runtimes, tearing down newly disabled or revoked plugins on the fly.
   *
   * Time Complexity: O(P).
   * Space Complexity: O(P).
   *
   * @param nextProfilePolicy Updated Profile plugin defaults and grants.
   * @returns Updated Vault activation summary.
   */
  async updateProfilePolicy(
    nextProfilePolicy: ProfilePluginPolicyConfig,
  ): Promise<VaultActivationSummary> {
    this.assertNotDisposed();
    this.profilePolicy = nextProfilePolicy;
    for (const [pluginId, entry] of Object.entries(nextProfilePolicy.plugins)) {
      if (!FORBIDDEN_KEYS.has(pluginId) && entry.consent !== undefined) {
        this.baselineApprovedCapabilities.set(pluginId, [
          ...entry.consent.approvedCapabilities,
        ]);
      }
    }
    return this.activateForVault();
  }

  /**
   * Updates the active Vault's plugin overrides and immediately reconciles
   * active runtimes (hot teardown on disable or confinement narrowing).
   *
   * Time Complexity: O(P).
   * Space Complexity: O(P).
   *
   * @param nextVaultPolicy Updated Vault policy overrides.
   * @returns Updated Vault activation summary.
   */
  async updateVaultPolicy(
    nextVaultPolicy: VaultPluginPolicyConfig,
  ): Promise<VaultActivationSummary> {
    this.assertNotDisposed();
    this.vaultPolicy = nextVaultPolicy;
    return this.activateForVault(nextVaultPolicy);
  }

  /**
   * Installs or upgrades a `.kvpkg` plugin into `$KVERIA_DATA_PATH/plugins/`
   * strictly offline and reconciles its lifecycle state. If the upgrade adds
   * new capabilities beyond previously approved consent, immediately tears
   * down any prior running runtime and pauses in `"pending-consent"`.
   *
   * Time Complexity: O(N + B) for verification/install plus reconciliation.
   * Space Complexity: O(N + B).
   *
   * @param options `.kvpkg` bytes, optional pinned bundle hash, and install options.
   * @returns Updated `ManagedPluginStatusSnapshot` for the installed plugin.
   * @throws {KvpkgError} If `.kvpkg` verification or atomic install fails.
   */
  async installOrUpgradeFromKvpkg(
    options: RegistryInstallOptions,
  ): Promise<ManagedPluginStatusSnapshot> {
    this.assertNotDisposed();
    const record = await this.registry.installFromKvpkg(options);
    await this.safeUnregisterRuntime(record.pluginId);
    await this.reconcileInstalledPlugin(record);
    return this.statuses.get(record.pluginId)!;
  }

  /**
   * Reloads an already-installed plugin from `$KVERIA_DATA_PATH/plugins/`,
   * re-verifying offline integrity and checking for `capability-escalation`
   * against prior consent before restarting.
   *
   * Time Complexity: O(F + B), where F is verified file count and B is file bytes.
   * Space Complexity: O(F).
   *
   * @param pluginId Reverse-DNS plugin identifier to reload.
   * @returns Updated `ManagedPluginStatusSnapshot`.
   */
  async reloadPlugin(pluginId: string): Promise<ManagedPluginStatusSnapshot> {
    this.assertNotDisposed();
    await this.safeUnregisterRuntime(pluginId);

    let record: InstalledPluginRecord | undefined;
    try {
      record = this.registry.getInstalledPlugin(pluginId);
    } catch (error) {
      const snapshot: ManagedPluginStatusSnapshot = {
        pluginId,
        version: "unknown",
        runtime: "js-utility",
        state: "error",
        runtimeHealth: "unregistered",
        activeVaultId: this.vaultPolicy?.vaultId,
        error: buildSanitizedPluginErrorRecord(error, this.nowIso()),
        updatedAt: this.nowIso(),
      };
      this.statuses.set(pluginId, snapshot);
      return snapshot;
    }

    if (record === undefined) {
      const snapshot: ManagedPluginStatusSnapshot = {
        pluginId,
        version: "unknown",
        runtime: "js-utility",
        state: "error",
        runtimeHealth: "unregistered",
        activeVaultId: this.vaultPolicy?.vaultId,
        error: {
          code: "PLUGIN_NOT_FOUND",
          message: `Plugin "${pluginId}" is not installed in global registry.`,
          timestamp: this.nowIso(),
          retryable: false,
        },
        updatedAt: this.nowIso(),
      };
      this.statuses.set(pluginId, snapshot);
      return snapshot;
    }

    await this.reconcileInstalledPlugin(record);
    return this.statuses.get(pluginId)!;
  }

  /**
   * Hot-disables a plugin at either Profile or Vault scope and immediately tears
   * down its active runtime without restarting Kveria.
   *
   * Time Complexity: O(1) beyond runtime disposal.
   * Space Complexity: O(1).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param scope Policy scope to disable (`"profile"` or `"vault"`, defaults to `"vault"`).
   * @returns Updated `ManagedPluginStatusSnapshot` in `"disabled"` state.
   */
  async disablePlugin(
    pluginId: string,
    scope: "profile" | "vault" = "vault",
  ): Promise<ManagedPluginStatusSnapshot> {
    this.assertNotDisposed();
    await this.safeUnregisterRuntime(pluginId);

    if (scope === "profile") {
      const existing = getSafeEntry(this.profilePolicy.plugins, pluginId);
      const updatedEntry: ProfilePluginEntry = {
        ...(existing ?? { grants: {} }),
        enabled: false,
      };
      this.profilePolicy = {
        ...this.profilePolicy,
        plugins: {
          ...this.profilePolicy.plugins,
          [pluginId]: updatedEntry,
        },
      };
    } else {
      const baseVault = this.vaultPolicy ?? {
        vaultId: "__none__",
        overrides: {},
      };
      const existingOverride = getSafeEntry(baseVault.overrides, pluginId);
      const updatedOverride: VaultPluginOverride = {
        ...(existingOverride ?? {}),
        enabled: false,
      };
      this.vaultPolicy = {
        ...baseVault,
        overrides: {
          ...baseVault.overrides,
          [pluginId]: updatedOverride,
        },
      };
    }

    const record = this.tryGetInstalledPlugin(pluginId);
    if (record !== undefined) {
      await this.reconcileInstalledPlugin(record);
      return this.statuses.get(pluginId)!;
    }

    const effectivePolicy = resolveEffectivePluginPolicy(
      this.profilePolicy,
      this.vaultPolicy,
      pluginId,
      { offlineMode: this.offlineMode },
    );
    const snapshot: ManagedPluginStatusSnapshot = {
      pluginId,
      version: this.statuses.get(pluginId)?.version ?? "unknown",
      runtime: this.statuses.get(pluginId)?.runtime ?? "js-utility",
      state: "disabled",
      runtimeHealth: "unregistered",
      effectivePolicy,
      activeVaultId: this.vaultPolicy?.vaultId,
      updatedAt: this.nowIso(),
    };
    this.statuses.set(pluginId, snapshot);
    return snapshot;
  }

  /**
   * Enables a plugin at Profile or Vault scope (Vault enablement never overrides
   * a Profile disablement) and reconciles its activation immediately.
   *
   * Time Complexity: O(1) beyond plugin verification/startup.
   * Space Complexity: O(1).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param scope Policy scope (`"profile"` or `"vault"`, defaults to `"profile"`).
   * @returns Updated `ManagedPluginStatusSnapshot`.
   */
  async enablePlugin(
    pluginId: string,
    scope: "profile" | "vault" = "profile",
  ): Promise<ManagedPluginStatusSnapshot> {
    this.assertNotDisposed();

    if (scope === "profile") {
      const existing = getSafeEntry(this.profilePolicy.plugins, pluginId);
      const updatedEntry: ProfilePluginEntry = {
        ...(existing ?? { grants: {} }),
        enabled: true,
      };
      this.profilePolicy = {
        ...this.profilePolicy,
        plugins: {
          ...this.profilePolicy.plugins,
          [pluginId]: updatedEntry,
        },
      };
    } else {
      const baseVault = this.vaultPolicy ?? {
        vaultId: "__none__",
        overrides: {},
      };
      const existingOverride = getSafeEntry(baseVault.overrides, pluginId);
      const updatedOverride: VaultPluginOverride = {
        ...(existingOverride ?? {}),
        enabled: true,
      };
      this.vaultPolicy = {
        ...baseVault,
        overrides: {
          ...baseVault.overrides,
          [pluginId]: updatedOverride,
        },
      };
    }

    const record = this.tryGetInstalledPlugin(pluginId);
    if (record !== undefined) {
      await this.reconcileInstalledPlugin(record);
      return this.statuses.get(pluginId)!;
    }

    const effectivePolicy = resolveEffectivePluginPolicy(
      this.profilePolicy,
      this.vaultPolicy,
      pluginId,
      { offlineMode: this.offlineMode },
    );
    const snapshot: ManagedPluginStatusSnapshot = {
      pluginId,
      version: "unknown",
      runtime: "js-utility",
      state: effectivePolicy.enabled ? "error" : "disabled",
      runtimeHealth: "unregistered",
      effectivePolicy,
      activeVaultId: this.vaultPolicy?.vaultId,
      ...(effectivePolicy.enabled
        ? {
            error: {
              code: "PLUGIN_NOT_FOUND",
              message: `Plugin "${pluginId}" is not installed in global registry.`,
              timestamp: this.nowIso(),
              retryable: false,
            },
          }
        : {}),
      updatedAt: this.nowIso(),
    };
    this.statuses.set(pluginId, snapshot);
    return snapshot;
  }

  /**
   * Revokes a capability grant (`"deny"`) at Profile or Vault scope, tears down
   * any running runtime immediately, and re-evaluates the plugin under the
   * narrowed permission lattice.
   *
   * Time Complexity: O(1) beyond runtime teardown and re-evaluation.
   * Space Complexity: O(1).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param capability Capability identifier to revoke (e.g. `"vault:write"`).
   * @param scope Scope where revocation applies (`"profile"` or `"vault"`).
   * @returns Updated `ManagedPluginStatusSnapshot`.
   */
  async revokeCapability(
    pluginId: string,
    capability: string,
    scope: "profile" | "vault" = "profile",
  ): Promise<ManagedPluginStatusSnapshot> {
    this.assertNotDisposed();
    await this.safeUnregisterRuntime(pluginId);

    if (scope === "profile") {
      const existing = getSafeEntry(this.profilePolicy.plugins, pluginId);
      const nextGrants = cloneGrants(existing?.grants);
      nextGrants[capability] = "deny";

      const prevConsent = existing?.consent;
      const nextConsent =
        prevConsent !== undefined
          ? {
              ...prevConsent,
              approvedCapabilities: prevConsent.approvedCapabilities.filter(
                (cap) => cap !== capability,
              ),
            }
          : undefined;

      const baseline = this.baselineApprovedCapabilities.get(pluginId);
      if (baseline !== undefined) {
        this.baselineApprovedCapabilities.set(
          pluginId,
          baseline.filter((cap) => cap !== capability),
        );
      }

      const updatedEntry: ProfilePluginEntry = {
        enabled: existing?.enabled ?? false,
        grants: nextGrants,
        ...(existing?.allowedVaultIds !== undefined
          ? { allowedVaultIds: existing.allowedVaultIds }
          : {}),
        ...(existing?.allowedSourceRefIds !== undefined
          ? { allowedSourceRefIds: existing.allowedSourceRefIds }
          : {}),
        ...(existing?.pinnedBundleSha256 !== undefined
          ? { pinnedBundleSha256: existing.pinnedBundleSha256 }
          : {}),
        ...(existing?.pinnedManifestSha256 !== undefined
          ? { pinnedManifestSha256: existing.pinnedManifestSha256 }
          : {}),
        ...(nextConsent !== undefined ? { consent: nextConsent } : {}),
      };
      this.profilePolicy = {
        ...this.profilePolicy,
        plugins: {
          ...this.profilePolicy.plugins,
          [pluginId]: updatedEntry,
        },
      };
    } else {
      const baseVault = this.vaultPolicy ?? {
        vaultId: "__none__",
        overrides: {},
      };
      const existingOverride = getSafeEntry(baseVault.overrides, pluginId);
      const nextGrants = cloneGrants(existingOverride?.grants);
      nextGrants[capability] = "deny";

      const updatedOverride: VaultPluginOverride = {
        ...(existingOverride ?? {}),
        grants: nextGrants,
      };
      this.vaultPolicy = {
        ...baseVault,
        overrides: {
          ...baseVault.overrides,
          [pluginId]: updatedOverride,
        },
      };
    }

    const record = this.tryGetInstalledPlugin(pluginId);
    if (record !== undefined) {
      await this.reconcileInstalledPlugin(record);
      return this.statuses.get(pluginId)!;
    }

    const snapshot: ManagedPluginStatusSnapshot = {
      pluginId,
      version: this.statuses.get(pluginId)?.version ?? "unknown",
      runtime: this.statuses.get(pluginId)?.runtime ?? "js-utility",
      state: "disabled",
      runtimeHealth: "unregistered",
      activeVaultId: this.vaultPolicy?.vaultId,
      updatedAt: this.nowIso(),
    };
    this.statuses.set(pluginId, snapshot);
    return snapshot;
  }

  /**
   * Records user consent approval for a plugin paused in `"pending-consent"`
   * (`"initial-consent"` or `"capability-escalation"`), grants `"allow"` for
   * the approved capabilities, and optionally activates the plugin immediately.
   *
   * Time Complexity: O(C) plus optional plugin activation cost.
   * Space Complexity: O(C).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param options Optional capability subset and `autoActivate` flag.
   * @returns Updated `ManagedPluginStatusSnapshot`.
   * @throws {PluginHostError} If the plugin is not installed.
   */
  async approvePluginConsent(
    pluginId: string,
    options?: ApprovePluginConsentOptions,
  ): Promise<ManagedPluginStatusSnapshot> {
    this.assertNotDisposed();
    const record = this.registry.getInstalledPlugin(pluginId);
    if (record === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `Cannot approve consent for uninstalled plugin "${pluginId}".`,
      );
    }

    if (options?.expectedManifestSha256 !== undefined) {
      const expectedHash = options.expectedManifestSha256.trim().toLowerCase();
      if (expectedHash !== record.lockRecord.manifestSha256.toLowerCase()) {
        throw new PluginHostError(
          "CAPABILITY_DENIED",
          `Manifest SHA-256 mismatch for "${pluginId}" consent approval.`,
          {
            blockingLayer: "manifestHashVerified",
            reasonCode: "MANIFEST_HASH_MISMATCH",
          },
        );
      }
    }

    const declaredCapabilities = new Set(record.manifest.capabilities);
    const requestedCaps = options?.capabilities ?? record.manifest.capabilities;
    const approvedCaps: string[] = [];
    const seenCaps = new Set<string>();
    for (const rawCap of requestedCaps) {
      const cap = rawCap.trim();
      if (FORBIDDEN_KEYS.has(cap) || !declaredCapabilities.has(cap)) {
        throw new PluginHostError(
          "CAPABILITY_DENIED",
          `Cannot grant undeclared capability "${rawCap}" for plugin "${pluginId}".`,
          {
            blockingLayer: "manifestDeclared",
            reasonCode: "CAPABILITY_UNDECLARED",
          },
        );
      }
      if (!seenCaps.has(cap)) {
        seenCaps.add(cap);
        approvedCaps.push(cap);
      }
    }
    const existing = getSafeEntry(this.profilePolicy.plugins, pluginId);
    const nextGrants = cloneGrants(existing?.grants);
    for (const cap of approvedCaps) {
      nextGrants[cap] = "allow";
    }

    const updatedEntry: ProfilePluginEntry = {
      enabled: existing?.enabled ?? true,
      grants: nextGrants,
      ...(existing?.allowedVaultIds !== undefined
        ? { allowedVaultIds: existing.allowedVaultIds }
        : {}),
      ...(existing?.allowedSourceRefIds !== undefined
        ? { allowedSourceRefIds: existing.allowedSourceRefIds }
        : {}),
      ...(existing?.pinnedBundleSha256 !== undefined
        ? { pinnedBundleSha256: existing.pinnedBundleSha256 }
        : {}),
      ...(existing?.pinnedManifestSha256 !== undefined
        ? { pinnedManifestSha256: existing.pinnedManifestSha256 }
        : {}),
      consent: {
        approvedCapabilities: approvedCaps,
        approvedVersion: record.version,
        approvedManifestSha256: record.lockRecord.manifestSha256,
        consentedAt: this.nowIso(),
      },
    };

    this.baselineApprovedCapabilities.set(pluginId, approvedCaps);
    this.profilePolicy = {
      ...this.profilePolicy,
      plugins: {
        ...this.profilePolicy.plugins,
        [pluginId]: updatedEntry,
      },
    };

    if (options?.autoActivate !== false) {
      await this.reconcileInstalledPlugin(record);
    } else {
      await this.safeUnregisterRuntime(pluginId);
      const effectivePolicy = resolveEffectivePluginPolicy(
        this.profilePolicy,
        this.vaultPolicy,
        pluginId,
        { offlineMode: this.offlineMode },
      );
      this.statuses.set(pluginId, {
        pluginId,
        version: record.version,
        runtime: record.manifest.runtime ?? "js-utility",
        state: "disabled",
        runtimeHealth: "unregistered",
        effectivePolicy,
        activeVaultId: this.vaultPolicy?.vaultId,
        updatedAt: this.nowIso(),
      });
    }

    return this.statuses.get(pluginId)!;
  }

  /**
   * Rejects pending consent for a plugin, tearing down any runtime and keeping
   * it disabled in Profile policy.
   *
   * Time Complexity: O(1) beyond runtime disposal.
   * Space Complexity: O(1).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @returns Updated `ManagedPluginStatusSnapshot` in `"disabled"` state.
   */
  async rejectPluginConsent(
    pluginId: string,
  ): Promise<ManagedPluginStatusSnapshot> {
    return this.disablePlugin(pluginId, "profile");
  }

  /**
   * Hot-tears down an active plugin runtime and uninstalls it (or a specific
   * version) cleanly from `$KVERIA_DATA_PATH/plugins/` without app restart.
   *
   * Time Complexity: O(F), where F is removed files.
   * Space Complexity: O(1).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param version Optional semantic version to remove (omitting removes all versions).
   */
  async uninstallPlugin(pluginId: string, version?: string): Promise<void> {
    this.assertNotDisposed();
    await this.safeUnregisterRuntime(pluginId);
    this.registry.uninstall(pluginId, version);

    const remaining = this.tryGetInstalledPlugin(pluginId);
    if (remaining === undefined) {
      this.statuses.delete(pluginId);
      this.baselineApprovedCapabilities.delete(pluginId);
      return;
    }
    await this.reconcileInstalledPlugin(remaining);
  }

  /**
   * Retries activation for a plugin currently in `"error"` state without
   * throwing globally on failure.
   *
   * Time Complexity: O(1) beyond plugin verification/startup.
   * Space Complexity: O(1).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @returns Updated `ManagedPluginStatusSnapshot`.
   */
  async retryPlugin(pluginId: string): Promise<ManagedPluginStatusSnapshot> {
    this.assertNotDisposed();
    return this.reloadPlugin(pluginId);
  }

  /**
   * Invokes a method on an `"active"` managed plugin while enforcing effective
   * `SourceRef` confinement and read-only source guards before forwarding to
   * the isolated `PluginHostDispatcher`.
   *
   * Time Complexity: O(C + S) plus runtime invocation cost.
   * Space Complexity: O(1).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param request Invocation payload including optional `sourceRefId`.
   * @returns Structured response from the isolated plugin runtime.
   * @throws {PluginHostError} If plugin is not active, sourceRef is forbidden, or invocation fails.
   */
  async invokePlugin<T = unknown>(
    pluginId: string,
    request: PluginInvokeRequest,
  ): Promise<T> {
    this.assertNotDisposed();
    const snapshot = this.statuses.get(pluginId);
    if (snapshot === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `Plugin "${pluginId}" is not managed in the active Vault.`,
      );
    }
    if (snapshot.state === "pending-consent") {
      throw new PluginHostError(
        "CAPABILITY_APPROVAL_REQUIRED",
        `Plugin "${pluginId}" is paused awaiting user consent (${snapshot.pendingConsent?.reason ?? "consent"}).`,
        {
          blockingLayer: "profileGrantMode",
          reasonCode: "PROFILE_APPROVAL_REQUIRED",
        },
      );
    }
    if (snapshot.state === "disabled") {
      throw new PluginHostError(
        "CAPABILITY_DENIED",
        `Plugin "${pluginId}" is disabled in the active Vault.`,
        {
          blockingLayer: "vaultScopeAllowed",
          reasonCode: "PLUGIN_DISABLED",
        },
      );
    }
    if (snapshot.state === "error") {
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `Plugin "${pluginId}" is in error state: ${snapshot.error?.message ?? "unknown failure"}`,
      );
    }

    if (
      request.sourceRefId !== undefined &&
      snapshot.effectivePolicy !== undefined
    ) {
      const accessKind = request.requiredCapabilities?.includes("vault:write")
        ? "write"
        : "read";
      assertPluginSourceRefAccess(
        snapshot.effectivePolicy,
        request.sourceRefId,
        accessKind,
        this.vaultPolicy,
      );
    }

    try {
      return await this.dispatcher.invokePlugin<T>(pluginId, request);
    } catch (error) {
      const health = this.safeGetDispatcherHealth(pluginId);
      if (health === "crashed" || health === "stopped") {
        this.activeContributions.delete(pluginId);
        this.statuses.set(pluginId, {
          ...snapshot,
          state: "error",
          runtimeHealth: health,
          error: buildSanitizedPluginErrorRecord(error, this.nowIso()),
          updatedAt: this.nowIso(),
        });
      }
      throw error;
    }
  }

  /**
   * Lists all active extension contributions (`llmProviders`, `fileViewers`,
   * `ingestors`, `tools`) across currently `"active"` plugins, optionally filtered
   * by `sourceRefId` confinement.
   *
   * Time Complexity: O(P * C), where P is active plugins and C is contributions per plugin.
   * Space Complexity: O(P * C).
   *
   * @param options Optional `sourceRefId` confinement filter.
   * @returns Deterministic catalog of active plugin extension contributions.
   */
  getActiveContributions(options?: {
    readonly sourceRefId?: string;
  }): ActivePluginContributionsCatalog {
    this.assertNotDisposed();
    const llmProviders: ActivePluginLlmProviderEntry[] = [];
    const fileViewers: ActivePluginFileViewerEntry[] = [];
    const ingestors: ActivePluginIngestorEntry[] = [];
    const tools: ActivePluginToolEntry[] = [];
    const graphDefaults: ActivePluginContributionsCatalog["graphDefaults"][number][] =
      [];
    const canvasNodes: ActivePluginContributionsCatalog["canvasNodes"][number][] =
      [];
    const workflowNodes: ActivePluginContributionsCatalog["workflowNodes"][number][] =
      [];
    const motionNodes: ActivePluginContributionsCatalog["motionNodes"][number][] =
      [];
    const themes: ActivePluginContributionsCatalog["themes"][number][] = [];

    const sortedIds = [...this.activeContributions.keys()].sort();
    for (const pluginId of sortedIds) {
      const entry = this.activeContributions.get(pluginId);
      if (entry === undefined) {
        continue;
      }
      const snapshot = this.statuses.get(pluginId);
      if (snapshot?.state !== "active") {
        continue;
      }
      if (
        options?.sourceRefId !== undefined &&
        !isSourceRefAllowedForPlugin(entry.effectivePolicy, options.sourceRefId)
      ) {
        continue;
      }
      const allowedSourceRefIds = entry.effectivePolicy.allowedSourceRefIds;
      const grantedCapabilities = Object.entries(entry.effectivePolicy.grants)
        .filter(([, mode]) => mode === "allow")
        .map(([cap]) => cap);

      for (const provider of entry.contributes.llmProviders ?? []) {
        llmProviders.push({
          pluginId: entry.pluginId,
          pluginName: entry.pluginName,
          pluginVersion: entry.pluginVersion,
          runtime: entry.runtime,
          provider,
          offlineMode: entry.effectivePolicy.offlineMode,
        });
      }
      for (const viewer of entry.contributes.fileViewers ?? []) {
        fileViewers.push({
          pluginId: entry.pluginId,
          pluginName: entry.pluginName,
          pluginVersion: entry.pluginVersion,
          runtime: entry.runtime,
          viewer,
          ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
        });
      }
      for (const ingestor of entry.contributes.ingestors ?? []) {
        ingestors.push({
          pluginId: entry.pluginId,
          pluginName: entry.pluginName,
          pluginVersion: entry.pluginVersion,
          runtime: entry.runtime,
          ingestor,
          ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
        });
      }
      for (const tool of entry.contributes.tools ?? []) {
        tools.push({
          pluginId: entry.pluginId,
          pluginName: entry.pluginName,
          pluginVersion: entry.pluginVersion,
          runtime: entry.runtime,
          tool,
          grantedCapabilities,
          ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
        });
      }
      const canvasNodesGranted =
        entry.manifestCapabilities.includes("ui:panel") &&
        entry.effectivePolicy.grants["ui:panel"] === "allow";
      if (canvasNodesGranted) {
        for (const node of entry.contributes.canvasNodes ?? []) {
          canvasNodes.push({
            pluginId: entry.pluginId,
            pluginName: entry.pluginName,
            pluginVersion: entry.pluginVersion,
            runtime: entry.runtime,
            node,
            grantedCapabilities,
            ...(allowedSourceRefIds !== undefined
              ? { allowedSourceRefIds }
              : {}),
          });
        }
      }
      for (const node of entry.contributes.workflowNodes ?? []) {
        workflowNodes.push({
          pluginId: entry.pluginId,
          pluginName: entry.pluginName,
          pluginVersion: entry.pluginVersion,
          runtime: entry.runtime,
          node,
          grantedCapabilities,
          ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
        });
      }
      for (const node of entry.contributes.motionNodes ?? []) {
        motionNodes.push({
          pluginId: entry.pluginId,
          pluginName: entry.pluginName,
          pluginVersion: entry.pluginVersion,
          runtime: entry.runtime,
          node,
          grantedCapabilities,
          ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
        });
      }
      const themeGranted =
        entry.manifestCapabilities.includes("ui:theme") &&
        entry.effectivePolicy.grants["ui:theme"] === "allow";
      if (themeGranted) {
        for (const theme of entry.contributes.themes ?? []) {
          themes.push({
            pluginId: entry.pluginId,
            pluginName: entry.pluginName,
            pluginVersion: entry.pluginVersion,
            runtime: entry.runtime,
            theme,
            grantedCapabilities,
            ...(allowedSourceRefIds !== undefined
              ? { allowedSourceRefIds }
              : {}),
          });
        }
      }
      if (
        entry.contributes.nodeStyleDefaults !== undefined ||
        entry.contributes.layoutHints !== undefined
      ) {
        graphDefaults.push({
          pluginId: entry.pluginId,
          pluginName: entry.pluginName,
          pluginVersion: entry.pluginVersion,
          ...(entry.contributes.nodeStyleDefaults !== undefined
            ? { nodeStyleDefaults: entry.contributes.nodeStyleDefaults }
            : {}),
          ...(entry.contributes.layoutHints !== undefined
            ? { layoutHints: entry.contributes.layoutHints }
            : {}),
        });
      }
    }

    return {
      llmProviders,
      fileViewers,
      ingestors,
      tools,
      graphDefaults,
      canvasNodes,
      workflowNodes,
      motionNodes,
      themes,
    };
  }

  /**
   * Returns active `FileViewer / CustomPanel` contributions matching `extension`
   * (case-insensitive, dot-prefixed), respecting `sourceRefId` confinement.
   *
   * Time Complexity: O(P * V).
   * Space Complexity: O(V).
   *
   * @param extension File extension (with or without leading dot).
   * @param options Optional `sourceRefId` confinement filter.
   * @returns Matching active file-viewer contributions.
   */
  findFileViewersForExtension(
    extension: string,
    options?: { readonly sourceRefId?: string },
  ): readonly ActivePluginFileViewerEntry[] {
    const normalizedExt = normalizeDotExtension(extension);
    if (normalizedExt.length <= 1) {
      return [];
    }
    return this.getActiveContributions(options).fileViewers.filter((item) =>
      item.viewer.extensions.some((ext) => ext.toLowerCase() === normalizedExt),
    );
  }

  /**
   * Finds installed plugins that declare a `FileViewer` for `extension` yet are
   * currently unavailable (`disabled`, `pending-consent`, `error`, or confined
   * away from `sourceRefId`) so the UI can show a direct Plugin Manager shortcut.
   *
   * Time Complexity: O(P * V).
   * Space Complexity: O(V).
   *
   * @param extension File extension (with or without leading dot).
   * @param options Optional `sourceRefId` confinement check.
   * @returns Hints describing installed but inactive/confined viewer plugins.
   */
  findInstalledFileViewerHints(
    extension?: string,
    options?: { readonly sourceRefId?: string },
  ): readonly PluginViewerAvailabilityHint[] {
    this.assertNotDisposed();
    const normalizedExt =
      extension !== undefined ? normalizeDotExtension(extension) : undefined;
    if (normalizedExt !== undefined && normalizedExt.length <= 1) {
      return [];
    }
    const hints: PluginViewerAvailabilityHint[] = [];
    let installed: readonly InstalledPluginRecord[];
    try {
      installed = this.registry.scanInstalledPlugins().installed;
    } catch {
      return [];
    }
    for (const record of installed) {
      const contributes = resolvePluginHostContributes(record.manifest);
      const viewers = contributes.fileViewers ?? [];
      if (viewers.length === 0) {
        continue;
      }
      const status = this.statuses.get(record.pluginId);
      const state = status?.state ?? "disabled";
      const sourceConfined =
        state === "active" &&
        options?.sourceRefId !== undefined &&
        status?.effectivePolicy !== undefined &&
        !isSourceRefAllowedForPlugin(
          status.effectivePolicy,
          options.sourceRefId,
        );
      if (state === "active" && !sourceConfined) {
        continue;
      }
      for (const viewer of viewers) {
        if (
          normalizedExt !== undefined &&
          !viewer.extensions.some((ext) => ext.toLowerCase() === normalizedExt)
        ) {
          continue;
        }
        hints.push({
          pluginId: record.pluginId,
          pluginName: record.manifest.name,
          viewerId: viewer.id,
          viewerLabel: viewer.label,
          extensions: viewer.extensions,
          state,
          reason:
            sourceConfined || state === "active" ? "source-confined" : state,
          ...(status?.error?.message !== undefined
            ? { errorMessage: status.error.message }
            : {}),
        });
      }
    }
    return hints;
  }

  /**
   * Returns active `Ingestor` contributions matching a file's extension or MIME
   * `mediaType`, respecting `sourceRefId` confinement.
   *
   * Time Complexity: O(P * I).
   * Space Complexity: O(I).
   *
   * @param input Extension and/or MIME mediaType to match.
   * @param options Optional `sourceRefId` confinement filter.
   * @returns Matching active ingestor contributions.
   */
  findIngestorsForFile(
    input: { readonly extension?: string; readonly mediaType?: string },
    options?: { readonly sourceRefId?: string },
  ): readonly ActivePluginIngestorEntry[] {
    const normalizedExt =
      input.extension !== undefined
        ? normalizeDotExtension(input.extension)
        : "";
    const normalizedMime = input.mediaType?.trim().toLowerCase() ?? "";
    return this.getActiveContributions(options).ingestors.filter((entry) => {
      const extMatch =
        normalizedExt.length > 1 &&
        entry.ingestor.extensions.some(
          (ext) => ext.toLowerCase() === normalizedExt,
        );
      const mimeMatch =
        normalizedMime.length > 0 &&
        entry.ingestor.mediaTypes.some(
          (mt) => mt.toLowerCase() === normalizedMime,
        );
      return extMatch || mimeMatch;
    });
  }

  /**
   * Executes a completion request against an `"active"` plugin's contributed
   * `LlmProvider`, enforcing capability grants (`"llm:complete"`, plus
   * `"network:outbound"` and offline/air-gap lockout for remote/cloud providers)
   * without ever returning raw OS credentials.
   *
   * Time Complexity: O(C) lattice checks plus isolated plugin RPC latency.
   * Space Complexity: O(1) beyond request/response payload.
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param providerId Contributed provider identifier within `pluginId`.
   * @param request Model, messages, optional tools, and generation parameters.
   * @returns Normalized `PluginLlmInvokeOutput` with text/chunks and token usage.
   * @throws {PluginHostError} If plugin/provider is inactive, blocked offline, or faults.
   */
  async invokeLlmProvider(
    pluginId: string,
    providerId: string,
    request: PluginLlmInvokeInput,
  ): Promise<PluginLlmInvokeOutput> {
    const active = this.requireActiveContributionEntry(pluginId);
    const provider = active.contributes.llmProviders?.find(
      (item) => item.id === providerId,
    );
    if (provider === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `LlmProvider "${providerId}" is not registered by active plugin "${pluginId}".`,
      );
    }
    if (request.modelId.trim().length === 0) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `LlmProvider "${providerId}" invocation requires a non-empty modelId.`,
      );
    }

    const usesOutboundNetwork =
      active.runtime === "remote" ||
      provider.kind === "cloud" ||
      active.manifestCapabilities.includes("network:outbound");
    if (
      usesOutboundNetwork &&
      (this.profilePolicy.airGapped === true ||
        active.effectivePolicy.offlineMode)
    ) {
      throw new PluginHostError(
        "NETWORK_NOT_ALLOWED",
        `Plugin LlmProvider "${pluginId}/${providerId}" is blocked while offline or Air-Gapped mode is active.`,
        {
          blockingLayer: "runtimeSandboxPassed",
          reasonCode: "OFFLINE_MODE_BLOCKED",
        },
      );
    }

    const requiredCapabilities = usesOutboundNetwork
      ? ["llm:complete", "network:outbound"]
      : ["llm:complete"];
    for (const cap of requiredCapabilities) {
      const grant = getSafeEntry(active.effectivePolicy.grants, cap) ?? "deny";
      if (grant !== "allow") {
        throw new PluginHostError(
          grant === "prompt"
            ? "CAPABILITY_APPROVAL_REQUIRED"
            : "CAPABILITY_DENIED",
          `Plugin "${pluginId}" lacks "${cap}" grant for LlmProvider "${providerId}".`,
          {
            blockingLayer: "profileGrantMode",
            reasonCode:
              grant === "prompt"
                ? "PROFILE_APPROVAL_REQUIRED"
                : "PROFILE_CAPABILITY_DENIED",
          },
        );
      }
    }

    const rawResult = await this.invokePlugin<unknown>(pluginId, {
      method: provider.method ?? "llm.complete",
      params: {
        providerId,
        modelId: request.modelId,
        messages: request.messages,
        ...(request.temperature !== undefined
          ? { temperature: request.temperature }
          : {}),
        ...(request.maxTokens !== undefined
          ? { maxTokens: request.maxTokens }
          : {}),
        ...(request.tools !== undefined ? { tools: request.tools } : {}),
        ...(request.stream !== undefined ? { stream: request.stream } : {}),
        ...(request.vaultId !== undefined ? { vaultId: request.vaultId } : {}),
      },
      requiredCapabilities,
      ...(request.vaultId !== undefined ? { vaultId: request.vaultId } : {}),
      ...(request.timeoutMs !== undefined
        ? { timeoutMs: request.timeoutMs }
        : {}),
    });

    return normalizePluginLlmResponse(pluginId, request.modelId, rawResult);
  }

  /**
   * Renders a Vault file through an `"active"` plugin's `FileViewer / CustomPanel`
   * contribution, enforcing `"ui:panel"`, `allowedSourceRefIds` confinement, and
   * strict DOM XSS sanitization on the returned structured payload.
   *
   * Time Complexity: O(N), where N is rendered payload size.
   * Space Complexity: O(N).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param viewerId Contributed file-viewer identifier.
   * @param request File path, content/bytes, extension, and Vault/SourceRef scope.
   * @returns Sanitized structured `PluginViewerRenderPayload`.
   * @throws {PluginHostError} On inactive plugin, forbidden `sourceRefId`, fault, or unsafe payload.
   */
  async renderFileViewer(
    pluginId: string,
    viewerId: string,
    request: PluginFileViewerRenderInput,
  ): Promise<PluginViewerRenderPayload> {
    const active = this.requireActiveContributionEntry(pluginId);
    const viewer = active.contributes.fileViewers?.find(
      (item) => item.id === viewerId,
    );
    if (viewer === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `FileViewer "${viewerId}" is not registered by active plugin "${pluginId}".`,
      );
    }
    if (viewer.panelKind === "canvas-projection") {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `FileViewer "${viewerId}" on "${pluginId}" is a "canvas-projection" viewer; use projectCanvasFileViewer.`,
      );
    }

    const normalizedExt = normalizeDotExtension(request.extension);
    if (
      viewer.extensions.length > 0 &&
      !viewer.extensions.some((ext) => ext.toLowerCase() === normalizedExt)
    ) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `FileViewer "${viewerId}" on "${pluginId}" does not support extension "${normalizedExt}".`,
      );
    }

    if (
      active.effectivePolicy.allowedSourceRefIds !== undefined &&
      request.sourceRefId === undefined
    ) {
      throw new PluginHostError(
        "CAPABILITY_DENIED",
        `Plugin "${pluginId}" is confined to allowedSourceRefIds (${active.effectivePolicy.allowedSourceRefIds.join(", ")}) and requires request.sourceRefId.`,
      );
    }

    const requiredCapabilities: string[] = ["ui:panel"];
    if (
      request.sourceRefId !== undefined ||
      active.manifestCapabilities.includes("vault:read")
    ) {
      requiredCapabilities.push("vault:read");
    }

    const rawResult = await this.invokePlugin<unknown>(pluginId, {
      method: viewer.method ?? "viewer.render",
      params: {
        viewerId,
        filePath: request.filePath,
        extension: normalizedExt,
        ...(request.contentText !== undefined
          ? { contentText: request.contentText }
          : {}),
        ...(request.contentBase64 !== undefined
          ? { contentBase64: request.contentBase64 }
          : {}),
        ...(request.mimeType !== undefined
          ? { mimeType: request.mimeType }
          : {}),
        ...(request.vaultId !== undefined ? { vaultId: request.vaultId } : {}),
        ...(request.sourceRefId !== undefined
          ? { sourceRefId: request.sourceRefId }
          : {}),
      },
      requiredCapabilities,
      ...(request.vaultId !== undefined ? { vaultId: request.vaultId } : {}),
      ...(request.sourceRefId !== undefined
        ? { sourceRefId: request.sourceRefId }
        : {}),
      ...(request.timeoutMs !== undefined
        ? { timeoutMs: request.timeoutMs }
        : {}),
    });

    return sanitizePluginViewerPayload(pluginId, rawResult);
  }

  /**
   * Projects a Vault file through an `"active"` plugin's
   * `panelKind: "canvas-projection"` contribution into a validated `.kvcanvas`
   * document. The plugin RPC returns bounded JSON only; host-managed linked-view
   * metadata is never accepted from the plugin and is attached by the desktop
   * host after this validated projection result is returned.
   *
   * Time Complexity: O(N), where N is the projected document payload size.
   * Space Complexity: O(N).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param viewerId Contributed Canvas projection viewer identifier.
   * @param request Source path/content/SHA-256, bounded params, and Vault scope.
   * @returns Validated projected `.kvcanvas` document and bounded warnings.
   * @throws {PluginHostError} On inactive plugin, forbidden SourceRef, limit breach, or invalid projection.
   */
  async projectCanvasFileViewer(
    pluginId: string,
    viewerId: string,
    request: PluginCanvasProjectionInput,
  ): Promise<PluginCanvasProjectionResult> {
    const active = this.requireActiveContributionEntry(pluginId);
    const viewer = active.contributes.fileViewers?.find(
      (item) => item.id === viewerId,
    );
    if (viewer === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `FileViewer "${viewerId}" is not registered by active plugin "${pluginId}".`,
      );
    }
    if (viewer.panelKind !== "canvas-projection") {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `FileViewer "${viewerId}" on "${pluginId}" is not a "canvas-projection" viewer.`,
      );
    }
    const normalizedExt = normalizeDotExtension(request.extension);
    if (
      viewer.extensions.length > 0 &&
      !viewer.extensions.some((ext) => ext.toLowerCase() === normalizedExt)
    ) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `FileViewer "${viewerId}" on "${pluginId}" does not support extension "${normalizedExt}".`,
      );
    }
    if (
      active.effectivePolicy.allowedSourceRefIds !== undefined &&
      request.sourceRefId === undefined
    ) {
      throw new PluginHostError(
        "CAPABILITY_DENIED",
        `Plugin "${pluginId}" is confined to allowedSourceRefIds (${active.effectivePolicy.allowedSourceRefIds.join(", ")}) and requires request.sourceRefId.`,
      );
    }
    if (
      request.contentText === undefined &&
      request.contentBase64 === undefined
    ) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Canvas projection for "${pluginId}/${viewerId}" requires bounded contentText or contentBase64.`,
      );
    }
    if (request.contentText !== undefined) {
      const textBytes = new TextEncoder().encode(
        request.contentText,
      ).byteLength;
      if (textBytes > CANVAS_LINKED_VIEW_LIMITS.maxSourceBytes) {
        throw new PluginHostError(
          "LIMIT_EXCEEDED",
          `Canvas projection source text exceeds ${CANVAS_LINKED_VIEW_LIMITS.maxSourceBytes} bytes.`,
        );
      }
    }
    if (request.contentBase64 !== undefined) {
      const base64 = request.contentBase64;
      if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
        throw new PluginHostError(
          "INVALID_PLUGIN_CONFIG",
          "Canvas projection contentBase64 is not valid base64.",
        );
      }
      const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
      const decodedBytes = (base64.length / 4) * 3 - padding;
      if (decodedBytes > CANVAS_LINKED_VIEW_LIMITS.maxSourceBytes) {
        throw new PluginHostError(
          "LIMIT_EXCEEDED",
          `Canvas projection source bytes exceed ${CANVAS_LINKED_VIEW_LIMITS.maxSourceBytes} bytes.`,
        );
      }
    }
    let sourceSha256: string | undefined;
    if (request.sourceSha256 !== undefined) {
      if (!/^[0-9a-f]{64}$/i.test(request.sourceSha256)) {
        throw new PluginHostError(
          "INVALID_PLUGIN_CONFIG",
          "Canvas projection sourceSha256 must be a 64-character hexadecimal digest.",
        );
      }
      sourceSha256 = request.sourceSha256.toLowerCase();
    }
    const paramsValidation = validateCanvasLinkedViewParams(
      request.params ?? {},
      "params",
    );
    if (!paramsValidation.valid || paramsValidation.params === null) {
      throw new PluginHostError(
        paramsValidation.errors.some((item) => item.includes("exceed"))
          ? "LIMIT_EXCEEDED"
          : "INVALID_PLUGIN_CONFIG",
        `Invalid Canvas projection params: ${paramsValidation.errors[0] ?? "validation failed"}`,
      );
    }
    const projection = viewer.projection;
    const method = projection?.method ?? "canvas.project";
    const configuredTimeoutMs =
      projection?.timeoutMs ??
      CANVAS_LINKED_VIEW_LIMITS.defaultProjectionTimeoutMs;
    const timeoutMs = Math.min(
      CANVAS_LINKED_VIEW_LIMITS.maxProjectionTimeoutMs,
      Math.max(
        100,
        request.timeoutMs !== undefined
          ? Math.min(request.timeoutMs, configuredTimeoutMs)
          : configuredTimeoutMs,
      ),
    );
    const maxPayloadBytes = Math.min(
      CANVAS_LINKED_VIEW_LIMITS.maxProjectionPayloadBytes,
      Math.max(
        1024,
        projection?.maxPayloadBytes ??
          CANVAS_LINKED_VIEW_LIMITS.defaultProjectionPayloadBytes,
      ),
    );

    const requiredCapabilities: string[] = ["ui:panel"];
    if (
      request.sourceRefId !== undefined ||
      active.manifestCapabilities.includes("vault:read")
    ) {
      requiredCapabilities.push("vault:read");
    }
    const sourcePath = request.relativePath ?? request.filePath;
    const rawResult = await this.invokePlugin<unknown>(pluginId, {
      method,
      params: {
        viewerId,
        source: {
          path: sourcePath,
          ...(request.relativePath !== undefined
            ? { relativePath: request.relativePath }
            : {}),
          extension: normalizedExt,
          ...(request.mimeType !== undefined
            ? { mimeType: request.mimeType }
            : {}),
          ...(request.contentText !== undefined
            ? { contentText: request.contentText }
            : {}),
          ...(request.contentBase64 !== undefined
            ? { contentBase64: request.contentBase64 }
            : {}),
          ...(sourceSha256 !== undefined ? { sourceSha256 } : {}),
        },
        params: paramsValidation.params,
      },
      requiredCapabilities,
      ...(request.vaultId !== undefined ? { vaultId: request.vaultId } : {}),
      ...(request.sourceRefId !== undefined
        ? { sourceRefId: request.sourceRefId }
        : {}),
      timeoutMs,
    });
    return sanitizePluginCanvasProjectionResponse(
      pluginId,
      rawResult,
      maxPayloadBytes,
    );
  }

  /**
   * Executes an `"active"` plugin's `Ingestor` contribution on a document while
   * enforcing `"vault:read"`, `allowedSourceRefIds` confinement, and KVCS K-5
   * span integrity (`quoteHash === computeQuoteHash(...)` and valid bounds).
   *
   * Time Complexity: O(S * L), where S is emitted spans and L is average excerpt length.
   * Space Complexity: O(S).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param doc Input document metadata, content, and optional `sourceRefId`.
   * @returns K-5 verified evidence spans ready for Vault storage indexing.
   * @throws {PluginHostError} If plugin/ingestor is inactive, confined, or emits invalid K-5 spans.
   */
  async runIngestor(
    pluginId: string,
    doc: PluginIngestorDocumentInput,
  ): Promise<readonly VerifiedIngestedEvidenceSpan[]> {
    const active = this.requireActiveContributionEntry(pluginId);
    const ingestors = active.contributes.ingestors ?? [];
    if (ingestors.length === 0) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `Plugin "${pluginId}" does not declare any active ingestors.`,
      );
    }
    const ingestor =
      doc.ingestorId !== undefined
        ? ingestors.find((item) => item.id === doc.ingestorId)
        : (ingestors.find((item) =>
            item.mediaTypes.some(
              (mt) => mt.toLowerCase() === doc.mediaType.trim().toLowerCase(),
            ),
          ) ?? ingestors[0]);
    if (ingestor === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `Ingestor "${String(doc.ingestorId)}" is not registered by active plugin "${pluginId}".`,
      );
    }

    const rawResult = await this.invokePlugin<unknown>(pluginId, {
      method: ingestor.method ?? "ingestor.ingest",
      params: {
        ingestorId: ingestor.id,
        sourceId: doc.sourceId,
        mediaType: doc.mediaType,
        content: doc.content,
        ...(doc.contentBase64 !== undefined
          ? { contentBase64: doc.contentBase64 }
          : {}),
        ...(doc.vaultId !== undefined ? { vaultId: doc.vaultId } : {}),
        ...(doc.sourceRefId !== undefined
          ? { sourceRefId: doc.sourceRefId }
          : {}),
      },
      requiredCapabilities: ["vault:read"],
      ...(doc.vaultId !== undefined ? { vaultId: doc.vaultId } : {}),
      ...(doc.sourceRefId !== undefined
        ? { sourceRefId: doc.sourceRefId }
        : {}),
      ...(doc.timeoutMs !== undefined ? { timeoutMs: doc.timeoutMs } : {}),
    });

    return verifyIngestedSpansK5(pluginId, rawResult, doc);
  }

  /**
   * Executes a contributed agent `Tool` on an `"active"` plugin after enforcing
   * EVERY required capability against both the plugin's intersected grants and
   * Option 3A session approvals, offline/air-gap lockout, and `allowedSourceRefIds`.
   *
   * Time Complexity: O(C + S) plus isolated runtime invocation latency.
   * Space Complexity: O(1).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param toolName Contributed tool function name.
   * @param args Structured arguments object passed by the agent loop.
   * @param ctx Optional Vault, session, `sourceRefId`, and Option 3A approved capabilities.
   * @returns Structured tool result returned by the plugin runtime.
   * @throws {PluginHostError} On capability denial, approval requirement, confinement violation, or fault.
   */
  async invokePluginTool(
    pluginId: string,
    toolName: string,
    args: Record<string, unknown>,
    ctx?: PluginToolInvokeContext,
  ): Promise<unknown> {
    const active = this.requireActiveContributionEntry(pluginId);
    const tool = active.contributes.tools?.find(
      (item) => item.name === toolName,
    );
    if (tool === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `Tool "${toolName}" is not registered by active plugin "${pluginId}".`,
      );
    }

    for (const cap of tool.requiredCapabilities) {
      if (
        cap === "network:outbound" &&
        (this.profilePolicy.airGapped === true ||
          active.effectivePolicy.offlineMode)
      ) {
        throw new PluginHostError(
          "NETWORK_NOT_ALLOWED",
          `Plugin tool "${pluginId}/${toolName}" outbound network access is blocked in offline/Air-Gapped mode.`,
          {
            blockingLayer: "runtimeSandboxPassed",
            reasonCode: "OFFLINE_MODE_BLOCKED",
          },
        );
      }
      const grant = getSafeEntry(active.effectivePolicy.grants, cap) ?? "deny";
      if (grant === "deny") {
        throw new PluginHostError(
          "CAPABILITY_DENIED",
          `Plugin "${pluginId}" lacks "${cap}" grant for tool "${toolName}".`,
          {
            blockingLayer: "profileGrantMode",
            reasonCode: "PROFILE_CAPABILITY_DENIED",
          },
        );
      }
      if (
        grant === "prompt" &&
        !(ctx?.approvedCapabilities?.includes(cap) ?? false)
      ) {
        throw new PluginHostError(
          "CAPABILITY_APPROVAL_REQUIRED",
          `Plugin tool "${pluginId}/${toolName}" requires interactive approval for "${cap}".`,
          {
            blockingLayer: "profileGrantMode",
            reasonCode: "PROFILE_APPROVAL_REQUIRED",
          },
        );
      }
    }

    if (ctx?.sourceRefId !== undefined) {
      const accessKind = tool.requiredCapabilities.includes("vault:write")
        ? "write"
        : "read";
      assertPluginSourceRefAccess(
        active.effectivePolicy,
        ctx.sourceRefId,
        accessKind,
        this.vaultPolicy,
      );
    }

    return await this.invokePlugin(pluginId, {
      method: tool.method ?? "tool.execute",
      params: {
        toolName,
        args,
        ...(ctx?.vaultId !== undefined ? { vaultId: ctx.vaultId } : {}),
        ...(ctx?.sessionId !== undefined ? { sessionId: ctx.sessionId } : {}),
        ...(ctx?.sourceRefId !== undefined
          ? { sourceRefId: ctx.sourceRefId }
          : {}),
      },
      requiredCapabilities: tool.requiredCapabilities,
      ...(ctx?.vaultId !== undefined ? { vaultId: ctx.vaultId } : {}),
      ...(ctx?.sourceRefId !== undefined
        ? { sourceRefId: ctx.sourceRefId }
        : {}),
      ...(ctx?.timeoutMs !== undefined ? { timeoutMs: ctx.timeoutMs } : {}),
    });
  }

  /**
   * Invokes a contributed plugin workflow node executor inside its isolated
   * plugin runtime after enforcing every declared capability, offline/air-gap
   * lockout, explicit approval flag, and SourceRef confinement.
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param nodeType Contributed workflow node type token.
   * @param typeVersion Registered integer type version.
   * @param params Bounded node execution parameters.
   * @param ctx Optional Vault/session/approval execution context.
   * @returns Raw runtime result to be validated by the workflow node bridge.
   * @throws {PluginHostError} On capability denial, approval requirement, confinement violation, or runtime fault.
   */
  async invokePluginWorkflowNode(
    pluginId: string,
    nodeType: string,
    typeVersion: number,
    params: Record<string, unknown>,
    ctx?: PluginWorkflowNodeInvokeContext,
  ): Promise<unknown> {
    const active = this.requireActiveContributionEntry(pluginId);
    const node = active.contributes.workflowNodes?.find(
      (item) => item.type === nodeType && item.typeVersion === typeVersion,
    );
    if (node === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `Workflow node "${nodeType}@${typeVersion}" is not registered by active plugin "${pluginId}".`,
      );
    }
    if (node.requiresApproval === true && ctx?.approvalGranted !== true) {
      throw new PluginHostError(
        "CAPABILITY_APPROVAL_REQUIRED",
        `Plugin workflow node "${pluginId}/${nodeType}" requires explicit host approval before execution.`,
        {
          blockingLayer: "profileGrantMode",
          reasonCode: "WORKFLOW_NODE_APPROVAL_REQUIRED",
        },
      );
    }
    for (const cap of node.requiredCapabilities) {
      if (
        cap === "network:outbound" &&
        (this.profilePolicy.airGapped === true ||
          active.effectivePolicy.offlineMode)
      ) {
        throw new PluginHostError(
          "NETWORK_NOT_ALLOWED",
          `Plugin workflow node "${pluginId}/${nodeType}" outbound network access is blocked in offline/Air-Gapped mode.`,
          {
            blockingLayer: "runtimeSandboxPassed",
            reasonCode: "OFFLINE_MODE_BLOCKED",
          },
        );
      }
      const grant = getSafeEntry(active.effectivePolicy.grants, cap) ?? "deny";
      if (grant === "deny") {
        throw new PluginHostError(
          "CAPABILITY_DENIED",
          `Plugin "${pluginId}" lacks "${cap}" grant for workflow node "${nodeType}".`,
          {
            blockingLayer: "profileGrantMode",
            reasonCode: "PROFILE_CAPABILITY_DENIED",
          },
        );
      }
      if (
        grant === "prompt" &&
        !(ctx?.approvedCapabilities?.includes(cap) ?? false)
      ) {
        throw new PluginHostError(
          "CAPABILITY_APPROVAL_REQUIRED",
          `Plugin workflow node "${pluginId}/${nodeType}" requires interactive approval for "${cap}".`,
          {
            blockingLayer: "profileGrantMode",
            reasonCode: "PROFILE_APPROVAL_REQUIRED",
          },
        );
      }
    }
    if (ctx?.sourceRefId !== undefined) {
      const accessKind = node.requiredCapabilities.includes("vault:write")
        ? "write"
        : "read";
      assertPluginSourceRefAccess(
        active.effectivePolicy,
        ctx.sourceRefId,
        accessKind,
        this.vaultPolicy,
      );
    }
    const timeoutMs = ctx?.timeoutMs ?? node.executor.timeoutMs;
    return await this.invokePlugin(pluginId, {
      method: node.executor.method,
      params: {
        nodeType,
        typeVersion,
        ...params,
        ...(ctx?.vaultId !== undefined ? { vaultId: ctx.vaultId } : {}),
        ...(ctx?.sessionId !== undefined ? { sessionId: ctx.sessionId } : {}),
        ...(ctx?.sourceRefId !== undefined
          ? { sourceRefId: ctx.sourceRefId }
          : {}),
      },
      requiredCapabilities: node.requiredCapabilities,
      ...(ctx?.vaultId !== undefined ? { vaultId: ctx.vaultId } : {}),
      ...(ctx?.sourceRefId !== undefined
        ? { sourceRefId: ctx.sourceRefId }
        : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
  }

  /**
   * Invokes a contributed plugin motion node executor inside its isolated
   * runtime after enforcing its declared role, capabilities, offline/air-gap
   * lockout, and optional SourceRef confinement. No approval flag applies to
   * v1 motion nodes because they are pure bounded computation.
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param nodeType Contributed motion node type token.
   * @param typeVersion Registered integer type version.
   * @param params Bounded motion node parameters (`mode`, time context, config).
   * @param ctx Optional Vault/session/role execution context.
   * @returns Raw runtime result to be validated by the motion node bridge.
   * @throws {PluginHostError} On role mismatch, capability denial, confinement violation, or runtime fault.
   */
  async invokePluginMotionNode(
    pluginId: string,
    nodeType: string,
    typeVersion: number,
    params: Record<string, unknown>,
    ctx?: PluginMotionNodeInvokeContext,
  ): Promise<unknown> {
    const active = this.requireActiveContributionEntry(pluginId);
    const node = active.contributes.motionNodes?.find(
      (item) => item.type === nodeType && item.typeVersion === typeVersion,
    );
    if (node === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `Motion node "${nodeType}@${typeVersion}" is not registered by active plugin "${pluginId}".`,
      );
    }
    const mode =
      ctx?.mode ?? (params.mode === "behavior" ? "behavior" : "generator");
    const role = node.role ?? "generator";
    if (role !== "both" && role !== mode) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Plugin motion node "${pluginId}/${nodeType}" role "${role}" does not allow "${mode}" mode.`,
      );
    }
    for (const cap of node.requiredCapabilities) {
      if (
        cap === "network:outbound" &&
        (this.profilePolicy.airGapped === true ||
          active.effectivePolicy.offlineMode)
      ) {
        throw new PluginHostError(
          "NETWORK_NOT_ALLOWED",
          `Plugin motion node "${pluginId}/${nodeType}" outbound network access is blocked in offline/Air-Gapped mode.`,
          {
            blockingLayer: "runtimeSandboxPassed",
            reasonCode: "OFFLINE_MODE_BLOCKED",
          },
        );
      }
      const grant = getSafeEntry(active.effectivePolicy.grants, cap) ?? "deny";
      if (grant === "deny") {
        throw new PluginHostError(
          "CAPABILITY_DENIED",
          `Plugin "${pluginId}" lacks "${cap}" grant for motion node "${nodeType}".`,
          {
            blockingLayer: "profileGrantMode",
            reasonCode: "PROFILE_CAPABILITY_DENIED",
          },
        );
      }
      if (
        grant === "prompt" &&
        !(ctx?.approvedCapabilities?.includes(cap) ?? false)
      ) {
        throw new PluginHostError(
          "CAPABILITY_APPROVAL_REQUIRED",
          `Plugin motion node "${pluginId}/${nodeType}" requires interactive approval for "${cap}".`,
          {
            blockingLayer: "profileGrantMode",
            reasonCode: "PROFILE_APPROVAL_REQUIRED",
          },
        );
      }
    }
    if (ctx?.sourceRefId !== undefined) {
      const accessKind = node.requiredCapabilities.includes("vault:write")
        ? "write"
        : "read";
      assertPluginSourceRefAccess(
        active.effectivePolicy,
        ctx.sourceRefId,
        accessKind,
        this.vaultPolicy,
      );
    }
    const timeoutMs = ctx?.timeoutMs ?? node.executor.timeoutMs;
    return await this.invokePlugin(pluginId, {
      method: node.executor.method,
      params: {
        nodeType,
        typeVersion,
        mode,
        ...params,
        ...(ctx?.vaultId !== undefined ? { vaultId: ctx.vaultId } : {}),
        ...(ctx?.sessionId !== undefined ? { sessionId: ctx.sessionId } : {}),
        ...(ctx?.sourceRefId !== undefined
          ? { sourceRefId: ctx.sourceRefId }
          : {}),
      },
      requiredCapabilities: node.requiredCapabilities,
      ...(ctx?.vaultId !== undefined ? { vaultId: ctx.vaultId } : {}),
      ...(ctx?.sourceRefId !== undefined
        ? { sourceRefId: ctx.sourceRefId }
        : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
  }

  private requireActiveContributionEntry(
    pluginId: string,
  ): ActivePluginEntryContributions {
    this.assertNotDisposed();
    const snapshot = this.statuses.get(pluginId);
    if (snapshot === undefined) {
      throw new PluginHostError(
        "PLUGIN_NOT_FOUND",
        `Plugin "${pluginId}" is not managed in the active Vault.`,
      );
    }
    if (snapshot.state === "pending-consent") {
      throw new PluginHostError(
        "CAPABILITY_APPROVAL_REQUIRED",
        `Plugin "${pluginId}" is paused awaiting user consent (${snapshot.pendingConsent?.reason ?? "consent"}).`,
        {
          blockingLayer: "profileGrantMode",
          reasonCode: "PROFILE_APPROVAL_REQUIRED",
        },
      );
    }
    if (snapshot.state === "disabled") {
      throw new PluginHostError(
        "CAPABILITY_DENIED",
        `Plugin "${pluginId}" is disabled in the active Vault.`,
        {
          blockingLayer: "vaultScopeAllowed",
          reasonCode: "PLUGIN_DISABLED",
        },
      );
    }
    if (snapshot.state === "error") {
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `Plugin "${pluginId}" is in error state: ${snapshot.error?.message ?? "unknown failure"}`,
      );
    }
    const entry = this.activeContributions.get(pluginId);
    if (entry === undefined) {
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `Plugin "${pluginId}" has no active extension registration.`,
      );
    }
    return entry;
  }

  /**
   * Gracefully tears down all active plugin runtimes and marks this lifecycle
   * manager disposed.
   *
   * Time Complexity: O(P), where P is registered plugin count.
   * Space Complexity: O(1).
   */
  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    await this.dispatcher.disposeAll();
    this.statuses.clear();
    this.activeContributions.clear();
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new PluginHostError(
        "HOST_DISPOSED",
        "PluginLifecycleManager has been disposed.",
      );
    }
  }

  private tryGetInstalledPlugin(
    pluginId: string,
  ): InstalledPluginRecord | undefined {
    try {
      return this.registry.getInstalledPlugin(pluginId);
    } catch {
      return undefined;
    }
  }

  private safeGetDispatcherHealth(
    pluginId: string,
  ): ManagedPluginStatusSnapshot["runtimeHealth"] {
    try {
      return this.dispatcher.getPluginHealth(pluginId);
    } catch {
      return "unregistered";
    }
  }

  private async safeUnregisterRuntime(pluginId: string): Promise<void> {
    this.activeContributions.delete(pluginId);
    try {
      await this.dispatcher.unregisterPlugin(pluginId);
    } catch {
      // Ignore teardown errors to guarantee fault isolation.
    }
  }

  private async teardownAllActiveRuntimes(): Promise<void> {
    const snapshots = this.dispatcher.listPlugins();
    await Promise.allSettled(
      snapshots.map((item) => this.safeUnregisterRuntime(item.pluginId)),
    );
  }

  private async reconcileInstalledPlugin(
    record: InstalledPluginRecord,
  ): Promise<void> {
    const { pluginId, version, manifest } = record;
    const runtime = manifest.runtime ?? "js-utility";
    const activeVaultId = this.vaultPolicy?.vaultId;
    const profileEntry = getSafeEntry(this.profilePolicy.plugins, pluginId);
    const effectivePolicy = resolveEffectivePluginPolicy(
      this.profilePolicy,
      this.vaultPolicy,
      pluginId,
      { offlineMode: this.offlineMode },
    );

    // Gate 1: Strict offline cryptographic verification before any activation.
    const integrity = verifyInstalledPluginOffline(record.installDir, {
      expectedBundleSha256: profileEntry?.pinnedBundleSha256,
      expectedManifestSha256: profileEntry?.pinnedManifestSha256,
    });
    if (!integrity.valid) {
      await this.safeUnregisterRuntime(pluginId);
      this.statuses.set(pluginId, {
        pluginId,
        version,
        runtime,
        state: "error",
        runtimeHealth: "unregistered",
        effectivePolicy,
        activeVaultId,
        error: {
          code: integrity.errorCode ?? "INTEGRITY_VERIFICATION_FAILED",
          message:
            integrity.errorMessage ??
            `Offline integrity verification failed for "${pluginId}".`,
          blockingLayer: "manifestHashVerified",
          reasonCode: "MANIFEST_HASH_MISMATCH",
          timestamp: this.nowIso(),
          retryable: false,
        },
        updatedAt: this.nowIso(),
      });
      return;
    }

    // Gate 2: Profile + Vault enablement intersection.
    if (!effectivePolicy.enabled) {
      await this.safeUnregisterRuntime(pluginId);
      this.statuses.set(pluginId, {
        pluginId,
        version,
        runtime,
        state: "disabled",
        runtimeHealth: "unregistered",
        effectivePolicy,
        activeVaultId,
        updatedAt: this.nowIso(),
      });
      return;
    }

    // Gate 3: Capability escalation and initial consent pause detection.
    const baselineCaps = this.baselineApprovedCapabilities.get(pluginId);
    const escalation = detectCapabilityEscalation(
      manifest,
      profileEntry,
      baselineCaps,
    );
    if (escalation.detected) {
      await this.safeUnregisterRuntime(pluginId);
      this.statuses.set(pluginId, {
        pluginId,
        version,
        runtime,
        state: "pending-consent",
        runtimeHealth: "unregistered",
        effectivePolicy,
        pendingConsent: escalation,
        activeVaultId,
        updatedAt: this.nowIso(),
      });
      return;
    }

    // Gate 4: Evaluate explicit denies and Vault ACLs via the 6-layer lattice.
    const latticeFailure = this.evaluateActivationLattice(
      record,
      effectivePolicy,
      activeVaultId,
    );
    if (latticeFailure !== undefined) {
      await this.safeUnregisterRuntime(pluginId);
      this.statuses.set(pluginId, {
        pluginId,
        version,
        runtime,
        state: "error",
        runtimeHealth: "unregistered",
        effectivePolicy,
        activeVaultId,
        error: latticeFailure,
        updatedAt: this.nowIso(),
      });
      return;
    }

    // Gate 5: Isolated runtime registration, 5s startup/handshake timeout, and offline network guard.
    const binding = getSafeEntry(this.runtimeBindings, pluginId);
    const startupTimeoutMs = resolveStartupTimeoutMs(
      binding?.startupTimeoutMs,
      this.startupTimeoutMs,
    );
    let activatingPhase = true;
    const guardedFetchFor = createOfflineActivationFetchGuard(
      pluginId,
      binding?.fetchFor,
      () => activatingPhase,
      () => effectivePolicy.offlineMode,
    );

    const registeredConfig: RegisteredPluginConfig = {
      manifest,
      installDir: record.installDir,
      expectedManifestSha256: record.lockRecord.manifestSha256,
      actualManifestSha256: integrity.manifestSha256,
      globalPluginsEnabled: this.profilePolicy.globalPluginsEnabled,
      profileGrants: effectivePolicy.grants,
      ...(effectivePolicy.allowedVaultIds !== undefined
        ? { allowedVaultIds: effectivePolicy.allowedVaultIds }
        : {}),
      ...(activeVaultId !== undefined ? { activeVaultId } : {}),
      ...(effectivePolicy.allowedSourceRefIds !== undefined
        ? { allowedSourceRefIds: effectivePolicy.allowedSourceRefIds }
        : {}),
      offlineMode: effectivePolicy.offlineMode,
      startupTimeoutMs,
      ...(binding?.defaultTimeoutMs !== undefined
        ? { defaultTimeoutMs: binding.defaultTimeoutMs }
        : {}),
      ...(binding?.handshakeMethod !== undefined
        ? { handshakeMethod: binding.handshakeMethod }
        : {}),
      ...(binding?.handshakeParams !== undefined
        ? { handshakeParams: binding.handshakeParams }
        : {}),
      ...(binding?.credentials !== undefined
        ? { credentials: binding.credentials }
        : {}),
      ...(guardedFetchFor !== undefined ? { fetchFor: guardedFetchFor } : {}),
      ...(binding?.runtimeSandboxPassed !== undefined
        ? { runtimeSandboxPassed: binding.runtimeSandboxPassed }
        : {}),
    };

    try {
      await this.safeUnregisterRuntime(pluginId);
      const deadlineMs = Date.now() + startupTimeoutMs;
      this.dispatcher.registerPlugin(registeredConfig);
      await this.dispatcher.startPlugin(pluginId);

      if (this.onHandshake !== undefined) {
        const remainingMs = deadlineMs - Date.now();
        if (remainingMs <= 0) {
          throw new PluginHostError(
            "RUNTIME_TIMEOUT",
            `Plugin "${pluginId}" handshake exceeded ${startupTimeoutMs}ms.`,
          );
        }
        await runPromiseWithStartupTimeout(
          this.onHandshake(pluginId, record),
          remainingMs,
          pluginId,
        );
      }

      activatingPhase = false;
      this.baselineApprovedCapabilities.set(pluginId, [
        ...manifest.capabilities,
      ]);

      this.activeContributions.set(pluginId, {
        pluginId,
        pluginName: manifest.name,
        pluginVersion: version,
        runtime,
        manifestCapabilities: manifest.capabilities,
        contributes: resolvePluginHostContributes(manifest),
        effectivePolicy,
      });

      this.statuses.set(pluginId, {
        pluginId,
        version,
        runtime,
        state: "active",
        runtimeHealth: this.safeGetDispatcherHealth(pluginId),
        effectivePolicy,
        activeVaultId,
        updatedAt: this.nowIso(),
      });
    } catch (error) {
      activatingPhase = false;
      await this.safeUnregisterRuntime(pluginId);
      this.statuses.set(pluginId, {
        pluginId,
        version,
        runtime,
        state: "error",
        runtimeHealth: "unregistered",
        effectivePolicy,
        activeVaultId,
        error: buildSanitizedPluginErrorRecord(error, this.nowIso()),
        updatedAt: this.nowIso(),
      });
    }
  }

  private evaluateActivationLattice(
    record: InstalledPluginRecord,
    effectivePolicy: EffectivePluginPolicy,
    activeVaultId: string | undefined,
  ) {
    if (
      effectivePolicy.allowedVaultIds !== undefined &&
      activeVaultId === undefined
    ) {
      return {
        code: "CAPABILITY_DENIED",
        message: `Plugin "${record.pluginId}" requires an active vaultId within allowedVaultIds.`,
        blockingLayer: "vaultScopeAllowed" as const,
        reasonCode: "VAULT_SCOPE_FORBIDDEN",
        timestamp: this.nowIso(),
        retryable: false,
      };
    }

    for (const capability of record.manifest.capabilities) {
      const grantMode =
        getSafeEntry(effectivePolicy.grants, capability) ?? "deny";
      const decision = evaluateCapabilityAccess({
        pluginId: record.pluginId,
        capability,
        manifestCapabilities: record.manifest.capabilities,
        expectedManifestSha256: record.lockRecord.manifestSha256,
        actualManifestSha256: record.lockRecord.manifestSha256,
        globalPluginsEnabled: this.profilePolicy.globalPluginsEnabled,
        profileGrantMode: grantMode,
        allowedVaultIds: effectivePolicy.allowedVaultIds,
        activeVaultId,
        runtimeSandboxPassed: true,
      });

      if (decision.verdict !== "allow") {
        return {
          code:
            decision.verdict === "prompt"
              ? "CAPABILITY_APPROVAL_REQUIRED"
              : "CAPABILITY_DENIED",
          message: `Capability "${capability}" blocked for "${record.pluginId}" (${decision.reasonCode}).`,
          blockingLayer: decision.blockingLayer,
          reasonCode: decision.reasonCode,
          timestamp: this.nowIso(),
          retryable: false,
        };
      }
    }

    return undefined;
  }

  private buildVaultActivationSummary(vaultId: string): VaultActivationSummary {
    const snapshots = this.listPluginStatuses();
    const activePluginIds: string[] = [];
    const pendingConsentPluginIds: string[] = [];
    const disabledPluginIds: string[] = [];
    const erroredPluginIds: string[] = [];

    for (const snapshot of snapshots) {
      switch (snapshot.state) {
        case "active":
          activePluginIds.push(snapshot.pluginId);
          break;
        case "pending-consent":
          pendingConsentPluginIds.push(snapshot.pluginId);
          break;
        case "disabled":
          disabledPluginIds.push(snapshot.pluginId);
          break;
        case "error":
          erroredPluginIds.push(snapshot.pluginId);
          break;
      }
    }

    return {
      vaultId,
      activePluginIds,
      pendingConsentPluginIds,
      disabledPluginIds,
      erroredPluginIds,
      snapshots,
    };
  }
}

/**
 * Convenience factory creating a `PluginLifecycleManager`.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param options Registry, host dispatcher, Profile/Vault policies, and lifecycle hooks.
 * @returns Configured `PluginLifecycleManager` instance.
 */
export function createPluginLifecycleManager(
  options: PluginLifecycleManagerOptions,
): PluginLifecycleManager {
  return new PluginLifecycleManager(options);
}
