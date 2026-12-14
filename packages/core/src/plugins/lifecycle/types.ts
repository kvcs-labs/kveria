import type { EnvMap } from "../../paths.ts";
import type {
  CapabilityGrantMode,
  LatticeLayerName,
} from "../../security/lattice.ts";
import type { PluginHostDispatcher } from "../host/dispatcher.ts";
import type {
  HostScopedFetchFn,
  PluginCredentialHandle,
  PluginHostDispatcherOptions,
  PluginHostManifest,
  PluginRuntimeHealth,
  PluginRuntimeKind,
} from "../host/types.ts";
import type {
  KvpkgLimits,
  KvpkgLockRecord,
  KvpkgManifestValidator,
  KvpkgTrustLevel,
} from "../kvpkg/kvpkg.ts";

/** Lifecycle activation state tracked per plugin inside a Vault context. */
export type PluginLifecycleState =
  "disabled" | "pending-consent" | "active" | "error";

/** Reason why a plugin is paused in `"pending-consent"` state. */
export type PluginConsentReason = "initial-consent" | "capability-escalation";

/** Filesystem access posture of a Vault `SourceRef` used for confinement checks. */
export type SourceRefAccessMode = "read-only" | "read-write";

/** Recorded user consent baseline for a plugin inside a Profile. */
export interface ProfilePluginConsentRecord {
  /** Capabilities explicitly approved by the user during consent. */
  readonly approvedCapabilities: readonly string[];
  /** Plugin semantic version that was consented to. */
  readonly approvedVersion?: string;
  /** Lowercase SHA-256 hex digest of `manifest.json` when consent was granted. */
  readonly approvedManifestSha256?: string;
  /** ISO-8601 UTC timestamp when user consent was recorded. */
  readonly consentedAt: string;
}

/** Baseline plugin configuration and capability grants stored in a Profile. */
export interface ProfilePluginEntry {
  /** Whether the plugin is enabled by default in this Profile. */
  readonly enabled: boolean;
  /** Per-capability grant postures (`"allow"`, `"prompt"`, or `"deny"`). */
  readonly grants: Readonly<Record<string, CapabilityGrantMode>>;
  /** Optional allowlist of Vault IDs where this plugin may run. */
  readonly allowedVaultIds?: readonly string[];
  /** Optional baseline allowlist of `SourceRef` IDs permitted to this plugin. */
  readonly allowedSourceRefIds?: readonly string[];
  /** Optional pinned `.kvpkg` bundle SHA-256 digest required before activation. */
  readonly pinnedBundleSha256?: string;
  /** Optional pinned `manifest.json` SHA-256 digest required before activation. */
  readonly pinnedManifestSha256?: string;
  /** Previously recorded one-shot user consent metadata for upgrade diffing. */
  readonly consent?: ProfilePluginConsentRecord;
}

/** Profile-level plugin configuration composed with Vault overrides. */
export interface ProfilePluginPolicyConfig {
  /** Active Profile identifier (e.g. `"default"`). */
  readonly profileId: string;
  /** Global plugin execution kill-switch for the Profile. */
  readonly globalPluginsEnabled: boolean;
  /** When `true`, blocks outbound network calls for plugins and activates strictly offline. */
  readonly airGapped?: boolean;
  /** Per-plugin Profile defaults keyed by reverse-DNS `pluginId`. */
  readonly plugins: Readonly<Record<string, ProfilePluginEntry>>;
}

/** Per-Vault plugin override strictly narrowing Profile defaults. */
export interface VaultPluginOverride {
  /** Optional Vault-level disable switch (`true` cannot override Profile `false`). */
  readonly enabled?: boolean;
  /** Optional per-capability grant narrowing (`Vault` can only restrict, never escalate). */
  readonly grants?: Readonly<Record<string, CapabilityGrantMode>>;
  /** Optional Vault-specific `SourceRef` ID allowlist confining filesystem access. */
  readonly allowedSourceRefIds?: readonly string[];
}

/** Vault-level plugin policy overrides and `SourceRef` access metadata. */
export interface VaultPluginPolicyConfig {
  /** Active Vault identifier. */
  readonly vaultId: string;
  /** Optional list of valid `SourceRef` IDs defined in the Vault manifest. */
  readonly availableSourceRefIds?: readonly string[];
  /** Optional map of `SourceRef` ID to access mode (`"read-only"` or `"read-write"`). */
  readonly sourceRefAccess?: Readonly<Record<string, SourceRefAccessMode>>;
  /** Per-plugin Vault overrides keyed by reverse-DNS `pluginId`. */
  readonly overrides: Readonly<Record<string, VaultPluginOverride>>;
}

/** Resolved effective plugin policy produced by intersecting Profile and Vault rules. */
export interface EffectivePluginPolicy {
  /** Target reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Profile identifier that provided baseline defaults. */
  readonly profileId: string;
  /** Active Vault identifier for which the policy was resolved. */
  readonly vaultId: string;
  /** Effective activation flag (`profileEnabled && vaultEnabled`). */
  readonly enabled: boolean;
  /** Profile-level enablement before Vault narrowing. */
  readonly profileEnabled: boolean;
  /** Vault-level enablement flag (`true` unless Vault explicitly disabled). */
  readonly vaultEnabled: boolean;
  /** Effective intersected per-capability grants. */
  readonly grants: Readonly<Record<string, CapabilityGrantMode>>;
  /** Optional Vault ID allowlist inherited from Profile. */
  readonly allowedVaultIds?: readonly string[];
  /** Effective intersected `SourceRef` ID allowlist (`undefined` means unrestricted within Vault). */
  readonly allowedSourceRefIds?: readonly string[];
  /** Effective offline enforcement posture (`true` when air-gapped or offline mode is active). */
  readonly offlineMode: boolean;
  /** Audit trail of any Vault override fields clamped for attempting escalation. */
  readonly clampedVaultOverrides: readonly string[];
}

/** Plain-language summary item describing a single requested capability for consent UI. */
export interface CapabilityConsentSummaryItem {
  /** Symbolic capability identifier (e.g. `"vault:read"`). */
  readonly capability: string;
  /** Everyday English explanation of what the capability permits. */
  readonly description: string;
  /** `true` when this capability was newly added since the last consent baseline. */
  readonly isNew: boolean;
}

/** Structured consent / capability-escalation inspection report. */
export interface CapabilityEscalationReport {
  /** `true` when user consent is required before activating the plugin. */
  readonly detected: boolean;
  /** Reason consent is required (`"initial-consent"` or `"capability-escalation"`). */
  readonly reason: PluginConsentReason | null;
  /** Capabilities newly introduced or not yet approved by the user. */
  readonly newCapabilities: readonly string[];
  /** Capabilities previously approved by the user. */
  readonly previouslyApprovedCapabilities: readonly string[];
  /** Full list of capabilities declared in the plugin's current manifest. */
  readonly requestedCapabilities: readonly string[];
  /** Human-readable capability explanations for the consent prompt. */
  readonly plainLanguageSummary: readonly CapabilityConsentSummaryItem[];
}

/** Metadata descriptor for a plugin installed under `$KVERIA_DATA_PATH/plugins/`. */
export interface InstalledPluginRecord {
  /** Reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Installed semantic version directory name. */
  readonly version: string;
  /** Canonical installation directory `<pluginsDir>/<pluginId>/<version>`. */
  readonly installDir: string;
  /** Path to `manifest.json` inside `installDir`. */
  readonly manifestPath: string;
  /** Path to `.kvpkg-lock.json` inside `installDir`. */
  readonly lockFilePath: string;
  /** Path to `CHECKSUMS.sha256` inside `installDir`. */
  readonly checksumsFilePath: string;
  /** Parsed and validated plugin manifest. */
  readonly manifest: PluginHostManifest;
  /** Parsed cryptographic lock record from `.kvpkg-lock.json`. */
  readonly lockRecord: KvpkgLockRecord;
}

/** Corrupt or unreadable plugin installation discovered during registry scan. */
export interface CorruptedPluginInstallation {
  /** Reverse-DNS plugin identifier inferred from directory name. */
  readonly pluginId: string;
  /** Semantic version directory name if available. */
  readonly version: string;
  /** Path to the unreadable or tampered directory. */
  readonly installDir: string;
  /** Machine-readable failure classification code. */
  readonly errorCode: string;
  /** Sanitized human-readable failure message. */
  readonly errorMessage: string;
}

/** Result returned by scanning `$KVERIA_DATA_PATH/plugins/`. */
export interface PluginRegistryScanResult {
  /** Validly parsed installed plugin records (latest version per plugin ID). */
  readonly installed: readonly InstalledPluginRecord[];
  /** Per-plugin installation errors isolated during scanning. */
  readonly corrupted: readonly CorruptedPluginInstallation[];
}

/** Options accepted when installing a `.kvpkg` archive into `GlobalPluginRegistry`. */
export interface RegistryInstallOptions {
  /** Compressed `.kvpkg` bundle bytes. */
  readonly bundleBytes: Uint8Array;
  /** Optional expected bundle SHA-256 hex digest pinned prior to extraction. */
  readonly expectedBundleSha256?: string;
  /** Provenance trust tier persisted to `.kvpkg-lock.json`. */
  readonly trustLevel?: KvpkgTrustLevel;
  /** Whether to overwrite an existing identical `<id>/<version>` directory. */
  readonly overwrite?: boolean;
  /** Optional `.kvpkg` decompression and entry count safety ceilings. */
  readonly limits?: KvpkgLimits;
  /** Optional external manifest validation hook. */
  readonly validateManifest?: KvpkgManifestValidator;
}

/** Options accepted when verifying an installed plugin directory offline. */
export interface VerifyInstalledPluginOptions {
  /** Optional pinned bundle SHA-256 digest to enforce against `.kvpkg-lock.json`. */
  readonly expectedBundleSha256?: string;
  /** Optional pinned manifest SHA-256 digest to enforce against `manifest.json`. */
  readonly expectedManifestSha256?: string;
  /** Optional `.kvpkg` bundle bytes on disk to cross-check against `lockRecord.bundleSha256`. */
  readonly bundleBytes?: Uint8Array;
}

/** Outcome of offline cryptographic verification for an installed plugin directory. */
export interface PluginIntegrityVerificationResult {
  /** `true` when `.kvpkg-lock.json`, `manifest.json`, and `CHECKSUMS.sha256` all verify cleanly. */
  readonly valid: boolean;
  /** Plugin identifier from manifest/lockfile. */
  readonly pluginId: string;
  /** Plugin semantic version from manifest/lockfile. */
  readonly version: string;
  /** Canonical installation directory verified. */
  readonly installDir: string;
  /** Verified SHA-256 hex digest of `manifest.json`. */
  readonly manifestSha256: string;
  /** Recorded SHA-256 hex digest of the installed `.kvpkg` bundle. */
  readonly bundleSha256: string;
  /** Number of regular files verified against `CHECKSUMS.sha256`. */
  readonly verifiedFileCount: number;
  /** Machine-readable failure code when `valid` is `false`. */
  readonly errorCode?: string;
  /** Sanitized diagnostic error message when `valid` is `false`. */
  readonly errorMessage?: string;
}

/** Sanitized error record persisted when a plugin fails integrity, handshake, or runtime execution. */
export interface PluginLifecycleErrorRecord {
  /** Machine-readable failure classification code. */
  readonly code: string;
  /** Sanitized diagnostic description with secrets redacted and no stack traces. */
  readonly message: string;
  /** Blocking security lattice layer when rejected by capability evaluation. */
  readonly blockingLayer?: LatticeLayerName;
  /** Structured audit reason code when applicable. */
  readonly reasonCode?: string;
  /** ISO-8601 UTC timestamp when the failure was recorded. */
  readonly timestamp: string;
  /** Whether retrying activation may succeed without manual repair. */
  readonly retryable: boolean;
}

/** Live status snapshot describing a managed plugin inside the lifecycle manager. */
export interface ManagedPluginStatusSnapshot {
  /** Reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Installed semantic version string (or `"unknown"` if corrupted). */
  readonly version: string;
  /** Effective execution runtime kind. */
  readonly runtime: PluginRuntimeKind;
  /** Current lifecycle state (`"disabled"`, `"pending-consent"`, `"active"`, `"error"`). */
  readonly state: PluginLifecycleState;
  /** Underlying isolated runtime health (`"unregistered"` when torn down). */
  readonly runtimeHealth: PluginRuntimeHealth | "unregistered";
  /** Effective resolved Profile + Vault policy when evaluated. */
  readonly effectivePolicy?: EffectivePluginPolicy;
  /** Escalation or initial-consent report when `state === "pending-consent"`. */
  readonly pendingConsent?: CapabilityEscalationReport;
  /** Sanitized failure details when `state === "error"`. */
  readonly error?: PluginLifecycleErrorRecord;
  /** Active Vault ID associated with this lifecycle snapshot. */
  readonly activeVaultId?: string;
  /** ISO-8601 UTC timestamp of the last state transition. */
  readonly updatedAt: string;
}

/** Aggregate result returned after activating or reconciling plugins for a Vault. */
export interface VaultActivationSummary {
  /** Target Vault identifier that was activated. */
  readonly vaultId: string;
  /** Plugin IDs currently running in `"active"` state. */
  readonly activePluginIds: readonly string[];
  /** Plugin IDs paused in `"pending-consent"` awaiting user approval. */
  readonly pendingConsentPluginIds: readonly string[];
  /** Plugin IDs left `"disabled"` by Profile or Vault policy. */
  readonly disabledPluginIds: readonly string[];
  /** Plugin IDs isolated into `"error"` state without blocking workbench startup. */
  readonly erroredPluginIds: readonly string[];
  /** Complete per-plugin status snapshots sorted deterministically by `pluginId`. */
  readonly snapshots: readonly ManagedPluginStatusSnapshot[];
}

/** Per-plugin runtime integration bindings supplied by the host or tests. */
export interface PluginRuntimeBindingOptions {
  /** Opaque credential handle forwarded to `fetchFor` for remote plugins. */
  readonly credentials?: PluginCredentialHandle;
  /** Host-scoped fetch broker guarded against activation-time and offline network calls. */
  readonly fetchFor?: HostScopedFetchFn;
  /** Optional RPC/WASM method invoked during startup within the 5s handshake budget. */
  readonly handshakeMethod?: string;
  /** Optional structured params sent with `handshakeMethod`. */
  readonly handshakeParams?: Record<string, unknown>;
  /** Optional per-invocation timeout override in milliseconds. */
  readonly defaultTimeoutMs?: number;
  /** Optional per-plugin startup/handshake timeout override in milliseconds (defaults to 5000ms). */
  readonly startupTimeoutMs?: number;
  /** Optional explicit runtime sandbox verification flag (defaults to `true`). */
  readonly runtimeSandboxPassed?: boolean;
}

/** Configuration options accepted by `GlobalPluginRegistry`. */
export interface GlobalPluginRegistryOptions {
  /** Explicit plugins directory path (overrides `env` XDG resolution). */
  readonly pluginsDir?: string;
  /** Environment variable map used to resolve `$KVERIA_DATA_PATH/plugins`. */
  readonly env?: EnvMap;
}

/** Configuration options accepted by `PluginLifecycleManager`. */
export interface PluginLifecycleManagerOptions {
  /** Pre-configured global plugin registry instance. */
  readonly registry?: GlobalPluginRegistryInterface;
  /** Explicit plugins directory path when `registry` is omitted. */
  readonly pluginsDir?: string;
  /** Environment map used to resolve `$KVERIA_DATA_PATH/plugins` when `registry` is omitted. */
  readonly env?: EnvMap;
  /** Pre-configured isolated runtime host dispatcher. */
  readonly dispatcher?: PluginHostDispatcher;
  /** Options forwarded when constructing an internal `PluginHostDispatcher`. */
  readonly dispatcherOptions?: PluginHostDispatcherOptions;
  /** Initial Profile plugin policy configuration. */
  readonly profilePolicy: ProfilePluginPolicyConfig;
  /** Optional initial Vault plugin policy configuration. */
  readonly vaultPolicy?: VaultPluginPolicyConfig;
  /** Strict offline activation mode flag (defaults to `true`). */
  readonly offlineMode?: boolean;
  /** Injectable startup and handshake timeout in milliseconds (defaults to `5000`). */
  readonly startupTimeoutMs?: number;
  /** Optional per-plugin runtime bindings (`credentials`, `fetchFor`, `handshakeMethod`). */
  readonly runtimeBindings?: Readonly<
    Record<string, PluginRuntimeBindingOptions>
  >;
  /** Optional custom handshake callback executed inside the `startupTimeoutMs` budget. */
  readonly onHandshake?: (
    pluginId: string,
    record: InstalledPluginRecord,
  ) => Promise<void>;
  /** Optional clock provider returning ISO-8601 UTC timestamps. */
  readonly nowIso?: () => string;
}

/** Minimal registry contract consumed by `PluginLifecycleManager`. */
export interface GlobalPluginRegistryInterface {
  /** Returns the resolved global plugins directory path. */
  getPluginsDir(): string;
  /** Verifies and installs a `.kvpkg` bundle atomically into `$KVERIA_DATA_PATH/plugins/`. */
  installFromKvpkg(
    options: RegistryInstallOptions,
  ): Promise<InstalledPluginRecord>;
  /** Removes an installed plugin version (or all versions of `pluginId`) cleanly. */
  uninstall(pluginId: string, version?: string): void;
  /** Returns the active/latest installed record for `pluginId`, or `undefined`. */
  getInstalledPlugin(
    pluginId: string,
    version?: string,
  ): InstalledPluginRecord | undefined;
  /** Scans `$KVERIA_DATA_PATH/plugins/` and isolates corrupt entries per plugin. */
  scanInstalledPlugins(): PluginRegistryScanResult;
}

/** Options accepted when approving pending plugin consent. */
export interface ApprovePluginConsentOptions {
  /** Subset or full list of capabilities to approve (defaults to all requested capabilities). */
  readonly capabilities?: readonly string[];
  /** Whether to immediately activate the plugin after recording consent (defaults to `true`). */
  readonly autoActivate?: boolean;
}
