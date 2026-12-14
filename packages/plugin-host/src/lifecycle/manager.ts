import {
  type CapabilityGrantMode,
  evaluateCapabilityAccess,
} from "@kveria/core";
import {
  resolveStartupTimeoutMs,
  runPromiseWithStartupTimeout,
} from "../host/confinement.ts";
import {
  createPluginHostDispatcher,
  type PluginHostDispatcher,
} from "../host/dispatcher.ts";
import {
  type HostScopedFetchFn,
  PluginHostError,
  type PluginInvokeRequest,
  type RegisteredPluginConfig,
} from "../host/types.ts";
import {
  buildSanitizedPluginErrorRecord,
  verifyInstalledPluginOffline,
} from "./integrity.ts";
import {
  assertPluginSourceRefAccess,
  detectCapabilityEscalation,
  resolveEffectivePluginPolicy,
} from "./policy.ts";
import { createGlobalPluginRegistry } from "./registry.ts";
import type {
  ApprovePluginConsentOptions,
  EffectivePluginPolicy,
  GlobalPluginRegistryInterface,
  InstalledPluginRecord,
  ManagedPluginStatusSnapshot,
  PluginLifecycleManagerOptions,
  PluginRuntimeBindingOptions,
  ProfilePluginEntry,
  ProfilePluginPolicyConfig,
  RegistryInstallOptions,
  VaultActivationSummary,
  VaultPluginOverride,
  VaultPluginPolicyConfig,
} from "./types.ts";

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
