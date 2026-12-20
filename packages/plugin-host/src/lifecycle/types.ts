import type { CanvasDocument } from "@kveria/canvas/core";
import type {
  CapabilityGrantMode,
  EnvMap,
  LatticeLayerName,
  ProfilePluginConsentRecord,
  PluginGraphLayoutHint,
  PluginGraphNodeStyleDefault,
  ProfilePluginEntry,
  SourceRefAccessMode,
  VaultPluginOverride,
} from "@kveria/core";
import type { PluginHostDispatcher } from "../host/dispatcher.ts";
import type {
  HostScopedFetchFn,
  PluginCredentialHandle,
  PluginHostDispatcherOptions,
  PluginHostCanvasNodeContribution,
  PluginHostFileViewerContribution,
  PluginHostIngestorContribution,
  PluginHostLlmProviderContribution,
  PluginHostManifest,
  PluginHostToolContribution,
  PluginHostWorkflowNodeContribution,
  PluginHostMotionNodeContribution,
  PluginHostThemeContribution,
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

export type {
  ProfilePluginConsentRecord,
  PluginGraphLayoutHint,
  PluginGraphNodeStyleDefault,
  ProfilePluginEntry,
  SourceRefAccessMode,
  VaultPluginOverride,
};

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
  /** Optional expected lowercase SHA-256 hex digest of `manifest.json` to prevent TOCTOU pre-seeding. */
  readonly expectedManifestSha256?: string;
  /** Whether to immediately activate the plugin after recording consent (defaults to `true`). */
  readonly autoActivate?: boolean;
}

/** Active `LlmProvider` contribution bound to a running `"active"` plugin. */
export interface ActivePluginLlmProviderEntry {
  /** Owning reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Human-readable plugin name. */
  readonly pluginName: string;
  /** Active semantic version of the owning plugin. */
  readonly pluginVersion: string;
  /** Isolated runtime kind executing the plugin. */
  readonly runtime: PluginRuntimeKind;
  /** Contributed LLM provider descriptor. */
  readonly provider: PluginHostLlmProviderContribution;
  /** Whether outbound network calls are blocked by offline/air-gapped policy. */
  readonly offlineMode: boolean;
}

/** Active `FileViewer / CustomPanel` contribution bound to a running `"active"` plugin. */
export interface ActivePluginFileViewerEntry {
  /** Owning reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Human-readable plugin name. */
  readonly pluginName: string;
  /** Active semantic version of the owning plugin. */
  readonly pluginVersion: string;
  /** Isolated runtime kind executing the plugin. */
  readonly runtime: PluginRuntimeKind;
  /** Contributed file-viewer descriptor. */
  readonly viewer: PluginHostFileViewerContribution;
  /** Effective `SourceRef` allowlist confining file reads/renders (`undefined` means unrestricted). */
  readonly allowedSourceRefIds?: readonly string[];
}

/** Active `Ingestor` contribution bound to a running `"active"` plugin. */
export interface ActivePluginIngestorEntry {
  /** Owning reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Human-readable plugin name. */
  readonly pluginName: string;
  /** Active semantic version of the owning plugin. */
  readonly pluginVersion: string;
  /** Isolated runtime kind executing the plugin. */
  readonly runtime: PluginRuntimeKind;
  /** Contributed ingestor descriptor. */
  readonly ingestor: PluginHostIngestorContribution;
  /** Effective `SourceRef` allowlist confining ingestion (`undefined` means unrestricted). */
  readonly allowedSourceRefIds?: readonly string[];
}

/** Active `Tool` contribution bound to a running `"active"` plugin. */
export interface ActivePluginToolEntry {
  /** Owning reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Human-readable plugin name. */
  readonly pluginName: string;
  /** Active semantic version of the owning plugin. */
  readonly pluginVersion: string;
  /** Isolated runtime kind executing the plugin. */
  readonly runtime: PluginRuntimeKind;
  /** Contributed tool descriptor and required capabilities. */
  readonly tool: PluginHostToolContribution;
  /** Capability names currently granted `"allow"` under the intersected policy. */
  readonly grantedCapabilities: readonly string[];
  /** Effective `SourceRef` allowlist confining tool file operations (`undefined` means unrestricted). */
  readonly allowedSourceRefIds?: readonly string[];
}

/** Active Canvas node type definition contribution bound to a running `"active"` plugin. */
export interface ActivePluginCanvasNodeEntry {
  /** Owning reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Human-readable plugin name. */
  readonly pluginName: string;
  /** Active semantic version of the owning plugin. */
  readonly pluginVersion: string;
  /** Isolated runtime kind executing the plugin. */
  readonly runtime: PluginRuntimeKind;
  /** Contributed Canvas node definition descriptor. */
  readonly node: PluginHostCanvasNodeContribution;
  /** Capability names currently granted `"allow"` under the intersected policy. */
  readonly grantedCapabilities: readonly string[];
  /** Effective `SourceRef` allowlist confining Vault reads (`undefined` means unrestricted). */
  readonly allowedSourceRefIds?: readonly string[];
}

/** Active workflow node type definition contribution bound to a running `"active"` plugin. */
export interface ActivePluginWorkflowNodeEntry {
  /** Owning reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Human-readable plugin name. */
  readonly pluginName: string;
  /** Active semantic version of the owning plugin. */
  readonly pluginVersion: string;
  /** Isolated runtime kind executing the plugin. */
  readonly runtime: PluginRuntimeKind;
  /** Contributed workflow node definition descriptor. */
  readonly node: PluginHostWorkflowNodeContribution;
  /** Capability names currently granted `"allow"` under the intersected policy. */
  readonly grantedCapabilities: readonly string[];
  /** Effective `SourceRef` allowlist confining Vault reads (`undefined` means unrestricted). */
  readonly allowedSourceRefIds?: readonly string[];
}

/** Active motion/generator node definition contribution bound to a running `"active"` plugin. */
export interface ActivePluginMotionNodeEntry {
  /** Owning reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Human-readable plugin name. */
  readonly pluginName: string;
  /** Active semantic version of the owning plugin. */
  readonly pluginVersion: string;
  /** Isolated runtime kind executing the plugin. */
  readonly runtime: PluginRuntimeKind;
  /** Contributed motion node definition descriptor. */
  readonly node: PluginHostMotionNodeContribution;
  /** Capability names currently granted `"allow"` under the intersected policy. */
  readonly grantedCapabilities: readonly string[];
  /** Effective `SourceRef` allowlist confining Vault reads (`undefined` means unrestricted). */
  readonly allowedSourceRefIds?: readonly string[];
}

/** Active validated token-only desktop theme contribution bound to an `"active"` plugin. */
export interface ActivePluginThemeEntry {
  /** Owning reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Human-readable plugin name. */
  readonly pluginName: string;
  /** Active semantic version of the owning plugin. */
  readonly pluginVersion: string;
  /** Isolated runtime kind executing the owning plugin. */
  readonly runtime: PluginRuntimeKind;
  /** Validated token-only theme contribution descriptor. */
  readonly theme: PluginHostThemeContribution;
  /** Capability names currently granted `"allow"` under the intersected policy. */
  readonly grantedCapabilities: readonly string[];
  /** Effective `SourceRef` allowlist confining Vault reads (`undefined` means unrestricted). */
  readonly allowedSourceRefIds?: readonly string[];
}

/** Active validated Graph/Canvas style and layout defaults contributed by one plugin. */
export interface ActivePluginGraphDefaultsEntry {
  /** Owning reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Human-readable plugin name. */
  readonly pluginName: string;
  /** Active semantic version of the owning plugin. */
  readonly pluginVersion: string;
  /** Safe declarative node style defaults keyed by node type or semantic role. */
  readonly nodeStyleDefaults?: Readonly<
    Record<string, PluginGraphNodeStyleDefault>
  >;
  /** Bounded declarative layout hints keyed by node type or semantic role. */
  readonly layoutHints?: Readonly<Record<string, PluginGraphLayoutHint>>;
}

/** Snapshot catalog of all active extension contributions across `"active"` plugins. */
export interface ActivePluginContributionsCatalog {
  readonly llmProviders: readonly ActivePluginLlmProviderEntry[];
  readonly fileViewers: readonly ActivePluginFileViewerEntry[];
  readonly ingestors: readonly ActivePluginIngestorEntry[];
  readonly tools: readonly ActivePluginToolEntry[];
  readonly graphDefaults: readonly ActivePluginGraphDefaultsEntry[];
  readonly canvasNodes: readonly ActivePluginCanvasNodeEntry[];
  readonly workflowNodes: readonly ActivePluginWorkflowNodeEntry[];
  readonly motionNodes: readonly ActivePluginMotionNodeEntry[];
  readonly themes: readonly ActivePluginThemeEntry[];
}

/** Hint describing an installed but currently unavailable file-viewer plugin for an extension. */
export interface PluginViewerAvailabilityHint {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly viewerId: string;
  readonly viewerLabel: string;
  readonly extensions: readonly string[];
  readonly state: PluginLifecycleState;
  readonly reason: "disabled" | "pending-consent" | "error" | "source-confined";
  readonly errorMessage?: string;
}

/** Request forwarded to `PluginLifecycleManager.invokeLlmProvider`. */
export interface PluginLlmInvokeInput {
  readonly modelId: string;
  readonly messages: readonly {
    readonly role: "system" | "user" | "assistant" | "tool";
    readonly content: string;
  }[];
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly tools?: readonly {
    readonly name: string;
    readonly description: string;
    readonly parametersSchema: Record<string, unknown>;
  }[];
  readonly stream?: boolean;
  readonly vaultId?: string;
  readonly timeoutMs?: number;
}

/** Structured completion result returned by `PluginLifecycleManager.invokeLlmProvider`. */
export interface PluginLlmInvokeOutput {
  readonly modelId: string;
  readonly content: string;
  readonly finishReason: "stop" | "length" | "aborted" | "error" | "tool_calls";
  readonly chunks?: readonly string[];
  readonly toolCalls?: readonly {
    readonly id: string;
    readonly name: string;
    readonly argumentsJson: string;
  }[];
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cachedTokens?: number;
}

/** Request forwarded to `PluginLifecycleManager.renderFileViewer`. */
export interface PluginFileViewerRenderInput {
  readonly filePath: string;
  readonly contentText?: string;
  readonly contentBase64?: string;
  readonly extension: string;
  readonly mimeType?: string;
  readonly vaultId?: string;
  readonly sourceRefId?: string;
  readonly timeoutMs?: number;
}

/** Document input forwarded to `PluginLifecycleManager.runIngestor`. */
export interface PluginIngestorDocumentInput {
  readonly sourceId: string;
  readonly mediaType: string;
  readonly content: string;
  readonly contentBase64?: string;
  readonly vaultId?: string;
  readonly sourceRefId?: string;
  readonly ingestorId?: string;
  readonly timeoutMs?: number;
}

/** Input forwarded to `PluginLifecycleManager.projectCanvasFileViewer`. */
export interface PluginCanvasProjectionInput {
  /** Safe Vault-relative or canonical source path shown to the projection method. */
  readonly filePath: string;
  /** Optional explicit Vault-relative POSIX source path for projection params. */
  readonly relativePath?: string;
  /** Lowercase dot-prefixed file extension. */
  readonly extension: string;
  /** UTF-8 source text when decodable. */
  readonly contentText?: string;
  /** Base64 source bytes when applicable. */
  readonly contentBase64?: string;
  /** Optional detected MIME media type. */
  readonly mimeType?: string;
  /** Lowercase SHA-256 hex digest of the bound source bytes. */
  readonly sourceSha256?: string;
  /** Bounded safe JSON parameters forwarded to the projection method. */
  readonly params?: Readonly<Record<string, unknown>>;
  /** Active Vault identifier. */
  readonly vaultId?: string;
  /** Owning SourceRef identifier enforced against policy confinement. */
  readonly sourceRefId?: string;
  /** Optional per-call timeout override in milliseconds. */
  readonly timeoutMs?: number;
}

/** Validated projected Canvas document returned by `projectCanvasFileViewer`. */
export interface PluginCanvasProjectionResult {
  /** Validated projected `.kvcanvas` document (no plugin-linked metadata attached). */
  readonly document: CanvasDocument;
  /** Bounded advisory warnings returned alongside the projection. */
  readonly warnings: readonly string[];
}

/** Execution context forwarded to `PluginLifecycleManager.invokePluginTool`. */
export interface PluginToolInvokeContext {
  readonly vaultId?: string;
  readonly sessionId?: string;
  readonly sourceRefId?: string;
  readonly approvedCapabilities?: readonly string[];
  readonly timeoutMs?: number;
}

/** Motion node invocation mode (`generator` or `behavior`). */
export type PluginMotionNodeMode = "generator" | "behavior";

/** Execution context forwarded to `PluginLifecycleManager.invokePluginMotionNode`. */
export interface PluginMotionNodeInvokeContext {
  readonly vaultId?: string;
  readonly sessionId?: string;
  readonly sourceRefId?: string;
  readonly approvedCapabilities?: readonly string[];
  readonly timeoutMs?: number;
  /** Requested execution mode (defaults to `"generator"`). */
  readonly mode?: PluginMotionNodeMode;
}

/** Execution context forwarded to `PluginLifecycleManager.invokePluginWorkflowNode`. */
export interface PluginWorkflowNodeInvokeContext {
  readonly vaultId?: string;
  readonly sessionId?: string;
  readonly sourceRefId?: string;
  readonly approvedCapabilities?: readonly string[];
  /** Explicit host approval for nodes declaring `requiresApproval`. */
  readonly approvalGranted?: boolean;
  readonly timeoutMs?: number;
}
