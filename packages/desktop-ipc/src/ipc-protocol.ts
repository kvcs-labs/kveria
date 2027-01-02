import { isAbsolute } from "node:path";
import {
  decodeCanvasLinkedViewMetadata,
  validateCanvasDocument,
  validateCanvasLinkedViewMetadata,
  validateCanvasLinkedViewParams,
  type CanvasDocument,
  type CanvasLinkedViewBinding,
} from "@kveria/canvas/core";
import {
  AcpClientError,
  validateAcpRegistryEntry,
  type AcpRegistryEntry,
  type AgentApprovalDecision,
  type AgentCancelRunRequest,
  type AgentCancelRunResult,
  type AgentGetSessionHistoryRequest,
  type AgentGetSessionHistoryResult,
  type AgentListSessionsRequest,
  type AgentListSessionsResult,
  type AgentResolveApprovalRequest,
  type AgentResolveApprovalResult,
  type AgentRunnerStreamEvent,
  type AgentSessionSummary,
  type AgentStartRunAcpConfig,
  type AgentStartRunCanvasContext,
  type AgentStartRunCanvasSelection,
  type AgentStartRunRequest,
  type AgentStartRunResult,
  type ContextInspectPromptRevisionItem,
  type ContextInspectSessionRequest,
  type ContextInspectSessionResult,
  type ContextInspectSessionTotals,
  type ContextInspectSnapshotRefSummary,
  type ContextInspectSnapshotRequest,
  type ContextInspectSnapshotResult,
  type ContextInspectSnapshotToolCallSummary,
  type ContextRollbackRevisionRequest,
  type ContextRollbackRevisionResult,
  type InteractiveAgentKind,
} from "@kveria/agent";
import {
  isPluginThemeSelectionId,
  isSafeRasterImageDataUrl,
  isValidAccentSeed,
  MAX_ATTACHMENT_BINARY_BYTES,
  normalizeAccentSeed,
  normalizeChord,
  normalizePageOrEntry,
  normalizeVisualAnnotationEntry,
  parseKveriaAnchorUri,
  resolveSafeAttachmentType,
  SUPPORTED_LOCALES,
  THEME_MODES,
  validateProviderEndpointUrl,
  validateGraphCanvasConfigPatch,
  validateCanvasSurfaceConfigPatch,
  validateSafeAnchorId,
  validateSafeAnnotationDocId,
  validateSafeRegexPattern,
  validateVisualAnnotationBbox,
  type AccentSeedId,
  type AgentProviderConfig,
  type AgentProviderKind,
  type CapabilityGrantMode,
  type CanvasSurfaceConfigPatch,
  type CornerStyle,
  type GraphCanvasConfigPatch,
  type DocMediaKind,
  type EditorDefaultViewMode,
  type ExplorerViewMode,
  type FindUnusedVaultAttachmentsResult,
  type InterfaceDensity,
  type KveriaPaths,
  type LineWidthMode,
  type LlmProviderBinding,
  type LocaleId,
  type MotionSpeedMode,
  type PluginCredentialHandle,
  type ProfileAppearanceConfig,
  type ProfileAvatarConfig,
  type ProfileConfig,
  type ProfileEditorBehaviorConfig,
  type ProviderFeatureFlags,
  type ProviderPricingConfig,
  type SafeAttachmentMimeType,
  type SourceRef,
  MAX_VAULT_GREP_CONTEXT_LINES,
  MAX_VAULT_GREP_MAX_MATCHES,
  type SourceRefAccessMode,
  type ThemeMode,
  type UnusedVaultAttachmentItem,
  type VaultAttachmentStorageMode,
  type VaultFileGroup,
  type VaultGrepMatch,
  type VaultGrepMode,
  type VaultItemCustomization,
  type VaultLinkUpdatePolicy,
  type VaultManifest,
  type VaultNewFilePlacement,
  type VisualAnnotationEntry,
  type VisualAnnotationInput,
  type VisualAnnotationSidecar,
  type WorkspaceWmConfig,
} from "@kveria/core";
import type {
  EbookDocument,
  EbookParseErrorCode,
  ReaderPageItem,
  ReadingDirection,
} from "@kveria/reader";
import {
  KvpkgError,
  parseCanvasNodesField,
  validatePluginHostThemeContribution,
} from "@kveria/plugin-host";
import type {
  ActivePluginCanvasNodeEntry,
  ActivePluginContributionsCatalog,
  ActivePluginThemeEntry,
  CapabilityConsentSummaryItem,
  KvpkgLockRecord,
  KvpkgTrustLevel,
  PluginLifecycleErrorRecord,
  PluginLifecycleState,
  PluginRuntimeHealth,
  PluginRuntimeKind,
  PluginViewerAvailabilityHint,
  PluginViewerRenderPayload,
} from "@kveria/plugin-host";
import type {
  AutoExtractPolicyDecision,
  KvcsQcceQueryResult,
  L1ExtractionBatchPlan,
  L1ExtractionJobResult,
  VaultCoverageTier,
} from "@kveria/retrieval";
import type {
  CoalescedFilesystemEvent,
  DoctorReport,
  FtsChunkHit,
  ReconcileVaultResult,
  ResolvedVaultSourceMount,
  SourceRefWatcherStatus,
  SqliteIntegrityReport,
  VaultCreationViewKind,
  VaultMountOrigin,
  VaultMountResolutionReport,
  VaultMountResolutionState,
  VaultSemanticProjection,
  VaultSourceMountOverride,
  VaultTargetFallbackReason,
} from "@kveria/storage";
import { redactSecretsAndPaths } from "@kveria/storage";
import {
  IPC_CHANNELS,
  IPC_EVENT_CHANNELS,
  type IpcChannelName,
  type IpcEventChannelName,
} from "./ipc-channels.ts";
import type {
  CompleteOnboardingDiskInput,
  CompleteOnboardingDiskResult,
  CredentialAuthScheme,
  CredentialMetadata,
  GpuStatusSummary,
  ProfileKeybindingsDocument,
  RelocateVaultSourceResult,
} from "./desktop-types.ts";
import { classifyOutboundHostname } from "./outbound-host.ts";
import {
  KVFLOW_EXTENSION,
  WORKFLOW_LIMITS,
  type WorkflowCancelRunRequest,
  type WorkflowCancelRunResult,
  type WorkflowDocument,
  type WorkflowGetRunRequest,
  type WorkflowGetRunResult,
  type WorkflowListRunsRequest,
  type WorkflowListRunsResult,
  type WorkflowPauseRunRequest,
  type WorkflowPauseRunResult,
  type WorkflowResumeRunRequest,
  type WorkflowResumeRunResult,
  type WorkflowRunRecord,
  type WorkflowRunRequest,
  type WorkflowRuntimeEvent,
  type WorkflowStartRunResult,
  type WorkflowValidateRequest,
  type WorkflowValidateResult,
  type WorkflowValidationIssue,
  type WorkflowValidationResult,
  type WorkflowTriggerConfigInput,
  type WorkflowTriggerCreateRequest,
  type WorkflowTriggerCreateResult,
  type WorkflowTriggerDeleteResult,
  type WorkflowTriggerListEventsRequest,
  type WorkflowTriggerListEventsResult,
  type WorkflowTriggerListRequest,
  type WorkflowTriggerListResult,
  type WorkflowTriggerStateResult,
  type WorkflowTriggerCancelRunsResult,
  validateWorkflowTriggerCreateInput,
  WorkflowError as WorkflowCoreError,
} from "@kveria/workflow/core";

export {
  IPC_CHANNELS,
  IPC_EVENT_CHANNELS,
  type IpcChannelName,
  type IpcEventChannelName,
};
export type {
  VisualAnchorPreview,
  VisualAnnotationEntry,
  VisualAnnotationInput,
  VisualAnnotationSidecar,
} from "@kveria/core";

/** Structured error codes emitted by IPC schema validation and host handlers. */
export type IpcErrorCode =
  | "INVALID_PAYLOAD"
  | "INVALID_IDENTIFIER"
  | "PROTOTYPE_POLLUTION_REJECTED"
  | "DIALOG_UNAVAILABLE"
  | "KEYBINDING_CONFLICT"
  | "FILE_NOT_FOUND"
  | "FILE_EXISTS"
  | "FILE_TOO_LARGE"
  | "SAVE_CONFLICT"
  | "EXPORT_TARGET_IS_SOURCE"
  | "VAULT_NOT_FOUND"
  | "VAULT_SCOPE_VIOLATION"
  | "VAULT_MANIFEST_INVALID"
  | "SOURCE_NOT_FOUND"
  | "SOURCE_READ_ONLY"
  | "PLUGIN_BUNDLE_INVALID"
  | "PLUGIN_INSTALL_FAILED"
  | "PLUGIN_NOT_FOUND"
  | "CAPABILITY_DENIED"
  | "PTY_CAPABILITY_DENIED"
  | "PTY_APPROVAL_REQUIRED"
  | "PTY_SESSION_NOT_FOUND"
  | "PTY_UNAVAILABLE"
  | "PTY_LIMIT_EXCEEDED"
  | "AGENT_RUN_NOT_FOUND"
  | "AGENT_APPROVAL_NOT_FOUND"
  | "AGENT_CAPABILITY_DENIED"
  | "AGENT_APPROVAL_REQUIRED"
  | "AGENT_CONFLICT"
  | "AIR_GAP_BLOCKED"
  | "PROVIDER_NOT_CONFIGURED"
  | "COST_CONFIRMATION_DECLINED"
  | "SAFE_STORAGE_UNAVAILABLE"
  | "CREDENTIAL_NOT_FOUND"
  | "INVALID_DOCUMENT"
  | "INVALID_JSON"
  | "UNSUPPORTED_SCHEMA_VERSION"
  | "UNSUPPORTED_ENGINE_VERSION"
  | "INVALID_ID"
  | "INVALID_NAME"
  | "INVALID_VARIABLE"
  | "INVALID_RUN_POLICY"
  | "INVALID_POSITION"
  | "INVALID_CONFIG"
  | "INVALID_EDGE"
  | "DUPLICATE_ID"
  | "DUPLICATE_EDGE"
  | "MISSING_REFERENCE"
  | "INVALID_PORT"
  | "INVALID_PORT_TYPE"
  | "CYCLE_DETECTED"
  | "PROTOTYPE_POLLUTION"
  | "UNSAFE_CONTENT"
  | "LIMIT_EXCEEDED"
  | "UNSUPPORTED_NODE"
  | "UNSUPPORTED_NODE_VERSION"
  | "VALIDATION_ERROR"
  | "NODE_FAILED"
  | "CANCELLED"
  | "TIMEOUT"
  | "BUDGET_EXCEEDED"
  | "INVALID_INPUT"
  | "INVALID_OUTPUT"
  | "INVALID_REGISTRY"
  | "INVALID_CHECKPOINT"
  | "CHECKPOINT_NOT_FOUND"
  | "RUN_NOT_FOUND"
  | "INVALID_STATE"
  | "UNSUPPORTED_OPERATION"
  | "INTERNAL_ERROR";

/** Typed error thrown when IPC payload validation or host execution fails. */
export class IpcProtocolError extends Error {
  readonly code: IpcErrorCode;
  readonly channel?: string;

  /**
   * Constructs an `IpcProtocolError` with an explicit machine-readable error code.
   *
   * @param code Structured IPC error code.
   * @param message Human-readable diagnostic description.
   * @param channel Optional originating IPC channel name.
   */
  constructor(code: IpcErrorCode, message: string, channel?: string) {
    super(message);
    this.name = "IpcProtocolError";
    this.code = code;
    this.channel = channel;
  }
}

/** Request payload accepted by `kveria:app:openExternal`. */
export interface AppOpenExternalRequest {
  readonly url: string;
}

/** Response returned by `kveria:app:openExternal`. */
export interface AppOpenExternalResult {
  readonly opened: boolean;
}

/** Response returned by `kveria:paths:resolve`. */
export interface PathsResolveResult {
  readonly paths: KveriaPaths;
  readonly isFirstLaunch: boolean;
}

/** Request payload accepted by `kveria:vault:open`. */
export interface VaultOpenRequest {
  readonly vaultIdOrPath: string;
}

/** Structured mount status report returned by `kveria:vault:open`, `kveria:vault:getMountStatus`, and `kveria:vault:setMountOverride`. */
export interface VaultMountStatusReport extends VaultMountResolutionReport {
  readonly unresolvedCount: number;
  readonly unresolvedSources: readonly ResolvedVaultSourceMount[];
  readonly offlineSources: readonly ResolvedVaultSourceMount[];
}

/** Response returned by `kveria:vault:open` and `kveria:vault:createQuickstart`. */
export interface VaultOpenResult {
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
  readonly mountReport?: VaultMountStatusReport;
}

/** Request payload accepted by `kveria:vault:createQuickstart`. */
export interface QuickstartVaultRequest {
  readonly name?: string;
  readonly rootUri?: string;
  readonly createdAt?: string;
  readonly seedIfEmpty?: boolean;
}

/** Supported native OS dialog picker modes. */
export type DialogOpenMode =
  "open-folder" | "open-files" | "open-vault" | "open-kvpkg";

/** Request payload accepted by `kveria:dialog:openPath`. */
export interface DialogOpenPathRequest {
  readonly mode: DialogOpenMode;
  readonly title?: string;
  readonly defaultPath?: string;
  readonly allowMultiple?: boolean;
}

/** Response returned by `kveria:dialog:openPath`. */
export interface DialogOpenPathResult {
  readonly canceled: boolean;
  readonly filePaths: readonly string[];
}

/** Request payload accepted by `kveria:profile:get`. */
export interface ProfileGetRequest {
  readonly profileId?: string;
}

/** Reason why a saved active Vault could not be restored at startup. */
export type VaultRestoreFailureReason =
  | "manifest_missing"
  | "manifest_invalid"
  | "manifest_unreadable"
  | "manifest_id_mismatch";

/** Startup Vault restore outcome returned alongside `profile:get`. */
export interface VaultRestoreResult {
  readonly attempted: boolean;
  readonly restored: boolean;
  readonly vaultId?: string;
  readonly manifestPath?: string;
  readonly failureReason?: VaultRestoreFailureReason;
}

/** Response returned by `kveria:profile:get`. */
export interface ProfileGetResult {
  readonly profile: ProfileConfig | null;
  readonly keybindings: ProfileKeybindingsDocument | null;
  readonly activeVault: VaultOpenResult | null;
  readonly vaultRestore?: VaultRestoreResult;
  readonly paths: KveriaPaths;
  readonly isFirstLaunch: boolean;
}

/** Request payload accepted by `kveria:profile:update`. */
export interface ProfileUpdateRequest {
  readonly profileId?: string;
  readonly locale?: LocaleId;
  readonly theme?: ThemeMode;
  readonly vimPreviewEnabled?: boolean;
  readonly appearance?: Partial<ProfileAppearanceConfig>;
  readonly editorBehavior?: Partial<ProfileEditorBehaviorConfig>;
  readonly workspaceWm?: Partial<WorkspaceWmConfig>;
  readonly avatar?: ProfileAvatarConfig;
  readonly itemCustomizations?: Readonly<
    Record<string, VaultItemCustomization>
  >;
  readonly fileGroups?: readonly VaultFileGroup[];
  readonly explorerViewMode?: ExplorerViewMode;
  readonly keymapOverrides?: Readonly<Record<string, string>>;
  readonly hardwareAcceleration?: boolean;
  readonly airGapped?: boolean;
  readonly globalPluginsEnabled?: boolean;
  readonly recentVaultIds?: readonly string[];
  readonly providers?: readonly LlmProviderBinding[];
  readonly activeProviderId?: string | null;
}

/** Request payload accepted by `kveria:credential:store`. */
export interface CredentialStoreRequest {
  readonly profileId?: string;
  readonly keyRef: string;
  readonly secret: string;
  readonly providerId?: string;
  readonly label?: string;
  readonly headerName?: string;
  readonly scheme?: CredentialAuthScheme;
}

/** Response returned by `kveria:credential:store`. */
export interface CredentialStoreResult {
  readonly entry: CredentialMetadata;
}

/** Request payload accepted by `kveria:credential:delete`. */
export interface CredentialDeleteRequest {
  readonly keyRef: string;
}

/** Response returned by `kveria:credential:delete`. */
export interface CredentialDeleteResult {
  readonly keyRef: string;
  readonly deleted: boolean;
}

/** Request payload accepted by `kveria:credential:list`. */
export interface CredentialListRequest {
  readonly profileId?: string;
}

/** Response returned by `kveria:credential:list`. */
export interface CredentialListResult {
  readonly entries: readonly CredentialMetadata[];
}

/** Response returned by `kveria:profile:update`. */
export interface ProfileUpdateResult {
  readonly profile: ProfileConfig;
  readonly profileFile: string;
  readonly keybindings: ProfileKeybindingsDocument;
  readonly keybindingsFile: string;
}

/** Request payload accepted by `kveria:vault:createVault`. */
export interface VaultCreateRequest {
  readonly name: string;
  readonly rootPath?: string;
  readonly id?: string;
  readonly initialNoteName?: string;
  readonly initialNoteContent?: string;
  readonly createdAt?: string;
  readonly newFilePlacement?: VaultNewFilePlacement;
}

/** Response returned by `kveria:vault:createVault`. */
export interface VaultCreateResult {
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
  readonly rootDir: string;
  readonly initialNotePath: string;
  readonly reconcile: ReconcileVaultResult;
}

/** Request payload accepted by `kveria:vault:scanTree`. */
export interface VaultScanTreeRequest {
  readonly vaultId?: string;
  readonly maxDepth?: number;
}

/** Hierarchical file/folder node returned by `kveria:vault:scanTree`. */
export interface VaultScannedExplorerNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly path: string;
  readonly kind: "folder" | "note" | "media" | "canvas" | "workflow";
  readonly status: "synced" | "relocated" | "missing" | "stale" | "offline";
  readonly sourceRefId: string;
  readonly access?: SourceRefAccessMode;
  readonly previousPath?: string;
  readonly expanded?: boolean;
  readonly documentText?: string;
  readonly readerPageIndex?: number;
  readonly readerAnchorId?: string;
  readonly docId?: string;
  readonly children?: readonly VaultScannedExplorerNode[];
}

/** Response returned by `kveria:vault:scanTree`. */
export interface VaultScanTreeResult {
  readonly vaultId: string;
  readonly nodes: readonly VaultScannedExplorerNode[];
  readonly mountReport?: VaultMountStatusReport;
}

/** Request payload accepted by `kveria:vault:readNote`. */
export interface VaultReadNoteRequest {
  readonly vaultId?: string;
  readonly filePath: string;
}

/** Response returned by `kveria:vault:readNote`. */
export interface VaultReadNoteResult {
  readonly vaultId: string;
  readonly filePath: string;
  readonly content: string;
  readonly byteSize: number;
  readonly mtimeMs: number;
  readonly sha256?: string;
}

/** Request payload accepted by `kveria:vault:saveNote`. */
export interface VaultSaveNoteRequest {
  readonly vaultId?: string;
  readonly filePath: string;
  readonly content: string;
  readonly expectedSha256?: string;
  readonly reconcile?: boolean;
}

/** Reason a guarded `kveria:vault:saveNote` write detected an external conflict. */
export type VaultSaveNoteConflictReason = "hash_mismatch" | "file_missing";

/** Successful disk write response returned by `kveria:vault:saveNote`. */
export interface VaultSaveNoteSuccessResult {
  readonly ok: true;
  readonly conflict: false;
  readonly vaultId: string;
  readonly filePath: string;
  readonly byteSize: number;
  readonly sha256: string;
  readonly reconciled: boolean;
}

/** Structured optimistic-concurrency conflict response returned by `kveria:vault:saveNote`. */
export interface VaultSaveNoteConflictResult {
  readonly ok: false;
  readonly conflict: true;
  readonly code: "SAVE_CONFLICT";
  readonly reason: VaultSaveNoteConflictReason;
  readonly vaultId: string;
  readonly filePath: string;
  readonly currentSha256: string | null;
  readonly diskExists: boolean;
  readonly reconciled: false;
}

/** Response returned by `kveria:vault:saveNote`. */
export type VaultSaveNoteResult =
  VaultSaveNoteSuccessResult | VaultSaveNoteConflictResult;

/** Request payload accepted by `kveria:vault:readCanvas`. */
export interface VaultReadCanvasRequest {
  readonly vaultId?: string;
  readonly filePath: string;
}

/** Response returned by `kveria:vault:readCanvas`. */
export interface VaultReadCanvasResult {
  readonly vaultId: string;
  readonly filePath: string;
  readonly content: string;
  readonly byteSize: number;
  readonly mtimeMs: number;
  readonly sha256: string;
  readonly readOnly: boolean;
  readonly sourceRefId: string;
}

/** Request payload accepted by `kveria:vault:saveCanvas`. */
export interface VaultSaveCanvasRequest {
  readonly vaultId?: string;
  readonly filePath: string;
  readonly content: string;
  readonly expectedSha256?: string;
  readonly reconcile?: boolean;
}

/** Successful disk write response returned by `kveria:vault:saveCanvas`. */
export interface VaultSaveCanvasSuccessResult {
  readonly ok: true;
  readonly conflict: false;
  readonly vaultId: string;
  readonly filePath: string;
  readonly byteSize: number;
  readonly sha256: string;
  readonly reconciled: boolean;
}

/** Structured optimistic-concurrency conflict response returned by `kveria:vault:saveCanvas`. */
export interface VaultSaveCanvasConflictResult {
  readonly ok: false;
  readonly conflict: true;
  readonly code: "SAVE_CONFLICT";
  readonly reason: VaultSaveNoteConflictReason;
  readonly vaultId: string;
  readonly filePath: string;
  readonly currentSha256: string | null;
  readonly diskExists: boolean;
  readonly reconciled: false;
}

/** Response returned by `kveria:vault:saveCanvas`. */
export type VaultSaveCanvasResult =
  VaultSaveCanvasSuccessResult | VaultSaveCanvasConflictResult;

/** Request payload accepted by `kveria:vault:createCanvas`. */
export interface VaultCreateCanvasRequest {
  readonly vaultId?: string;
  readonly parentDir?: string;
  readonly sourceRefId?: string;
  readonly activePath?: string;
  readonly activeSourceRefId?: string;
  readonly viewKind?: VaultCreationViewKind;
  readonly placement?: VaultNewFilePlacement;
  readonly fileName: string;
  readonly content?: string;
  readonly overwrite?: boolean;
  readonly autoRenameOnCollision?: boolean;
}

/** Response returned by `kveria:vault:createCanvas`. */
export interface VaultCreateCanvasResult {
  readonly vaultId: string;
  readonly filePath: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly hiddenByGlob?: boolean;
  readonly globWarning?: string;
  readonly fellBackToDefault?: boolean;
  readonly fallbackReason?: VaultTargetFallbackReason;
}

/** Request payload accepted by `kveria:vault:readWorkflow`. */
export interface VaultReadWorkflowRequest {
  readonly vaultId?: string;
  readonly filePath: string;
}

/** Response returned by `kveria:vault:readWorkflow`. */
export interface VaultReadWorkflowResult {
  readonly vaultId: string;
  readonly filePath: string;
  readonly content: string;
  readonly byteSize: number;
  readonly mtimeMs: number;
  readonly sha256: string;
  readonly readOnly: boolean;
  readonly sourceRefId: string;
}

/** Request payload accepted by `kveria:vault:saveWorkflow`. */
export interface VaultSaveWorkflowRequest {
  readonly vaultId?: string;
  readonly filePath: string;
  readonly content: string;
  readonly expectedSha256?: string;
  readonly reconcile?: boolean;
}

/** Successful disk write response returned by `kveria:vault:saveWorkflow`. */
export interface VaultSaveWorkflowSuccessResult {
  readonly ok: true;
  readonly conflict: false;
  readonly vaultId: string;
  readonly filePath: string;
  readonly byteSize: number;
  readonly sha256: string;
  readonly reconciled: boolean;
}

/** Structured optimistic-concurrency conflict response returned by `kveria:vault:saveWorkflow`. */
export interface VaultSaveWorkflowConflictResult {
  readonly ok: false;
  readonly conflict: true;
  readonly code: "SAVE_CONFLICT";
  readonly reason: VaultSaveNoteConflictReason;
  readonly vaultId: string;
  readonly filePath: string;
  readonly currentSha256: string | null;
  readonly diskExists: boolean;
  readonly reconciled: false;
}

/** Response returned by `kveria:vault:saveWorkflow`. */
export type VaultSaveWorkflowResult =
  VaultSaveWorkflowSuccessResult | VaultSaveWorkflowConflictResult;

/** Request payload accepted by `kveria:vault:createWorkflow`. */
export interface VaultCreateWorkflowRequest {
  readonly vaultId?: string;
  readonly parentDir?: string;
  readonly sourceRefId?: string;
  readonly activePath?: string;
  readonly activeSourceRefId?: string;
  readonly viewKind?: VaultCreationViewKind;
  readonly placement?: VaultNewFilePlacement;
  readonly fileName: string;
  readonly content?: string;
  readonly overwrite?: boolean;
  readonly autoRenameOnCollision?: boolean;
}

/** Response returned by `kveria:vault:createWorkflow`. */
export interface VaultCreateWorkflowResult {
  readonly vaultId: string;
  readonly filePath: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly hiddenByGlob?: boolean;
  readonly globWarning?: string;
  readonly fellBackToDefault?: boolean;
  readonly fallbackReason?: VaultTargetFallbackReason;
}

/** Request payload accepted by `kveria:workflow:create` to validate/normalize a document. */
export interface WorkflowCreateRequest {
  readonly document: unknown;
}

/** Response returned by `kveria:workflow:create`. */
export interface WorkflowCreateResult {
  readonly document: WorkflowDocument;
}

/** Request payload accepted by `kveria:vault:exportCanvas`. */
export interface VaultExportCanvasRequest {
  readonly vaultId?: string;
  readonly format: CanvasExportFormatIpc;
  readonly fileName: string;
  readonly content: string;
  readonly encoding: "utf8" | "base64";
  readonly sourcePath?: string;
  readonly filePath?: string;
  readonly parentDir?: string;
  readonly sourceRefId?: string;
  readonly activePath?: string;
  readonly activeSourceRefId?: string;
  readonly viewKind?: VaultCreationViewKind;
  readonly placement?: VaultNewFilePlacement;
  readonly overwrite?: boolean;
  readonly autoRenameOnCollision?: boolean;
}

/** Response returned by `kveria:vault:exportCanvas`. */
export interface VaultExportCanvasResult {
  readonly vaultId: string;
  readonly filePath: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly fileName: string;
  readonly format: CanvasExportFormatIpc;
  readonly byteSize: number;
  readonly sha256: string;
  readonly renamed: boolean;
}

/** Request payload accepted by `kveria:vault:importCanvas`. */
export interface VaultImportCanvasRequest {
  readonly vaultId?: string;
  readonly filePath: string;
}

/** Response returned by `kveria:vault:importCanvas`. */
export interface VaultImportCanvasResult {
  readonly vaultId: string;
  readonly filePath: string;
  readonly sourceSha256: string;
  readonly content: string;
  readonly warnings: readonly string[];
  readonly suggestedFileName: string;
}

/** Push event emitted on `kveria:vault:externalChange` after coalesced watcher reconciliation. */
export interface VaultExternalChangeEvent {
  readonly vaultId: string;
  readonly events: readonly CoalescedFilesystemEvent[];
  readonly affectedSourceRefIds: readonly string[];
  readonly reconcile?: ReconcileVaultResult;
  readonly timestamp: string;
}

/** Push event emitted on `kveria:vault:watcherStatus` when SourceRef watcher states update. */
export interface VaultWatcherStatusEvent {
  readonly vaultId: string;
  readonly statuses: readonly SourceRefWatcherStatus[];
  readonly timestamp: string;
}

/** Request payload accepted by `kveria:vault:createNote`. */
export interface VaultCreateNoteRequest {
  readonly vaultId?: string;
  readonly parentDir?: string;
  readonly sourceRefId?: string;
  readonly activePath?: string;
  readonly activeSourceRefId?: string;
  readonly viewKind?: VaultCreationViewKind;
  readonly placement?: VaultNewFilePlacement;
  readonly fileName: string;
  readonly content?: string;
  readonly overwrite?: boolean;
  readonly genericFile?: boolean;
  readonly autoRenameOnCollision?: boolean;
}

/** Response returned by `kveria:vault:createNote`. */
export interface VaultCreateNoteResult {
  readonly vaultId: string;
  readonly filePath: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly hiddenByGlob?: boolean;
  readonly globWarning?: string;
  readonly fellBackToDefault?: boolean;
  readonly fallbackReason?: VaultTargetFallbackReason;
}

/** Request payload accepted by `kveria:vault:createFolder`. */
export interface VaultCreateFolderRequest {
  readonly vaultId?: string;
  readonly parentDir?: string;
  readonly sourceRefId?: string;
  readonly activePath?: string;
  readonly activeSourceRefId?: string;
  readonly viewKind?: VaultCreationViewKind;
  readonly placement?: VaultNewFilePlacement;
  readonly folderName: string;
  readonly autoRenameOnCollision?: boolean;
}

/** Response returned by `kveria:vault:createFolder`. */
export interface VaultCreateFolderResult {
  readonly vaultId: string;
  readonly folderPath: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly hiddenByGlob?: boolean;
  readonly globWarning?: string;
  readonly fellBackToDefault?: boolean;
  readonly fallbackReason?: VaultTargetFallbackReason;
}

/** Request payload accepted by `kveria:vault:attachSource`. */
export interface VaultAttachSourceRequest {
  readonly vaultId?: string;
  readonly rootUri: string;
  readonly label?: string;
  readonly sourceRefId?: string;
  readonly access: SourceRefAccessMode;
  readonly includeGlobs?: readonly string[];
  readonly excludeGlobs?: readonly string[];
}

/** Response returned by `kveria:vault:attachSource`. */
export interface VaultAttachSourceResult {
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
  readonly source: SourceRef;
  readonly homeSourceCreated?: boolean;
}

/** Maximum number of dropped filesystem entries accepted in one import batch. */
export const MAX_DROPPED_IMPORT_ITEMS = 64;

/** Maximum byte size accepted for a single imported dropped file (256 MiB). */
export const MAX_DROPPED_IMPORT_FILE_BYTES = 256 * 1024 * 1024;

/** Maximum aggregate byte size accepted for one dropped file import batch (512 MiB). */
export const MAX_DROPPED_IMPORT_TOTAL_BYTES = 512 * 1024 * 1024;

/** One absolute filesystem path dropped from the OS file manager. */
export interface VaultImportDroppedItemInput {
  readonly path: string;
  readonly name?: string;
}

/** Request payload accepted by `kveria:vault:importDroppedItems`. */
export interface VaultImportDroppedItemsRequest {
  readonly vaultId?: string;
  readonly items: readonly VaultImportDroppedItemInput[];
  readonly parentDir?: string;
  readonly sourceRefId?: string;
  readonly activePath?: string;
  readonly activeSourceRefId?: string;
  readonly viewKind?: VaultCreationViewKind;
  readonly placement?: VaultNewFilePlacement;
  readonly folderAccess?: SourceRefAccessMode;
}

/** Machine-readable per-item failures returned by dropped-item import. */
export type VaultImportDroppedItemErrorCode =
  | "INVALID_PATH"
  | "NOT_FOUND"
  | "UNREADABLE"
  | "UNSUPPORTED_TYPE"
  | "FILE_TOO_LARGE"
  | "LIMIT_EXCEEDED"
  | "READ_ONLY"
  | "FAILED";

/** Structured metadata for one regular file copied into the active Vault. */
export interface VaultImportedFileItem {
  readonly kind: "file";
  readonly sourcePath: string;
  readonly originalName: string;
  readonly fileName: string;
  readonly filePath: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly byteSize: number;
  readonly sha256: string;
  readonly collided: boolean;
  readonly hiddenByGlob?: boolean;
  readonly globWarning?: string;
}

/** Structured metadata for one folder attached as an external SourceRef. */
export interface VaultAttachedFolderItem {
  readonly kind: "folder";
  readonly sourcePath: string;
  readonly source: SourceRef;
}

/** Structured per-item error returned by `kveria:vault:importDroppedItems`. */
export interface VaultImportDroppedItemError {
  readonly path?: string;
  readonly name?: string;
  readonly code: VaultImportDroppedItemErrorCode;
  readonly message: string;
}

/** Response returned by `kveria:vault:importDroppedItems`. */
export interface VaultImportDroppedItemsResult {
  readonly vaultId: string;
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
  readonly imported: readonly VaultImportedFileItem[];
  readonly attached: readonly VaultAttachedFolderItem[];
  readonly errors: readonly VaultImportDroppedItemError[];
  readonly fellBackToDefault?: boolean;
  readonly fallbackReason?: VaultTargetFallbackReason;
}

/** Request payload accepted by `kveria:vault:updateSettings`. */
export interface VaultUpdateSettingsRequest {
  readonly vaultId?: string;
  readonly newFilePlacement?: VaultNewFilePlacement;
  readonly defaultTargetSourceId?: string;
  readonly linkUpdatePolicy?: VaultLinkUpdatePolicy;
}

/** Response returned by `kveria:vault:updateSettings`. */
export interface VaultUpdateSettingsResult {
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
}

/** Request payload accepted by `kveria:vault:detachSource`. */
export interface VaultDetachSourceRequest {
  readonly vaultId?: string;
  readonly sourceRefId: string;
}

/** Response returned by `kveria:vault:detachSource`. */
export interface VaultDetachSourceResult {
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
  readonly detachedSourceId: string;
  readonly detachedRootPath?: string;
  readonly remainingSourceCount: number;
}

/** Request payload accepted by `kveria:vault:renameItem`. */
export interface VaultRenameItemRequest {
  readonly vaultId?: string;
  readonly itemPath: string;
  readonly newName: string;
  readonly linkPolicy?: "always" | "never";
}

/** Response returned by `kveria:vault:renameItem`. */
export interface VaultRenameItemResult {
  readonly ok?: boolean;
  readonly requiresConfirmation?: boolean;
  readonly reason?: "link_update_prompt";
  readonly pendingFileCount?: number;
  readonly pendingLinkCount?: number;
  readonly vaultId: string;
  readonly oldPath: string;
  readonly newPath: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly isDirectory: boolean;
  readonly rewrittenLinksCount: number;
  readonly rewrittenFiles: number;
  readonly skippedReadOnlyCount: number;
  readonly hiddenByGlob?: boolean;
  readonly globWarning?: string;
}

/** Request payload accepted by `kveria:vault:trashItem`. */
export interface VaultTrashItemRequest {
  readonly vaultId?: string;
  readonly itemPath: string;
  readonly confirmedNonEmpty?: boolean;
  readonly allowPermanentDeleteFallback?: boolean;
}

/** Response returned by `kveria:vault:trashItem`. */
export interface VaultTrashItemResult {
  readonly ok: boolean;
  readonly vaultId: string;
  readonly itemPath: string;
  readonly sourceRefId?: string;
  readonly relativePath?: string;
  readonly isDirectory: boolean;
  readonly trashed: boolean;
  readonly permanentlyDeleted: boolean;
  readonly requiresConfirmation?: boolean;
  readonly reason?: "non_empty_folder" | "trash_unavailable";
  readonly entryCount?: number;
  readonly errorMessage?: string;
}

/** Request payload accepted by `kveria:vault:moveItem`. */
export interface VaultMoveItemRequest {
  readonly vaultId?: string;
  readonly itemPath: string;
  readonly targetDirPath?: string;
  readonly targetSourceRefId?: string;
  readonly targetFileName?: string;
  readonly mode: "move" | "copy";
  readonly linkPolicy?: "always" | "never";
}

/** Response returned by `kveria:vault:moveItem`. */
export interface VaultMoveItemResult {
  readonly ok?: boolean;
  readonly requiresConfirmation?: boolean;
  readonly reason?: "link_update_prompt";
  readonly pendingFileCount?: number;
  readonly pendingLinkCount?: number;
  readonly vaultId: string;
  readonly mode: "move" | "copy";
  readonly oldPath: string;
  readonly newPath: string;
  readonly oldSourceRefId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly isDirectory: boolean;
  readonly rewrittenFileCount: number;
  readonly rewrittenLinkCount: number;
  readonly skippedReadOnlyCount: number;
  readonly hiddenByGlob?: boolean;
  readonly globWarning?: string;
}

/** Request payload accepted by `kveria:vault:saveAttachment`. */
export interface VaultSaveAttachmentRequest {
  readonly vaultId?: string;
  readonly activeNotePath?: string;
  readonly activeSourceRefId?: string;
  readonly fileName?: string;
  readonly mimeType?: string;
  readonly dataBase64: string;
  readonly isClipboardPaste?: boolean;
  readonly altText?: string;
  readonly storageMode?: VaultAttachmentStorageMode;
}

/** Response returned by `kveria:vault:saveAttachment`. */
export interface VaultSaveAttachmentResult {
  readonly vaultId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly filePath: string;
  readonly fileName: string;
  readonly sha256: string;
  readonly byteSize: number;
  readonly mimeType: SafeAttachmentMimeType;
  readonly linkTarget: string;
  readonly markdown: string;
  readonly mediaUrl: string;
  readonly deduplicated: boolean;
  readonly fellBackToManagedHome: boolean;
  readonly manifestUpdated: boolean;
  readonly manifest?: VaultManifest;
  readonly docId?: string;
  readonly registeredL0: boolean;
}

/** Request payload accepted by `kveria:vault:findUnusedAttachments`. */
export interface VaultFindUnusedAttachmentsRequest {
  readonly vaultId?: string;
}

/** Non-destructive response returned by `kveria:vault:findUnusedAttachments`. */
export type VaultFindUnusedAttachmentsResult = FindUnusedVaultAttachmentsResult;

export type { UnusedVaultAttachmentItem };

/** Request payload accepted by `kveria:vault:updateAttachmentSettings`. */
export interface VaultUpdateAttachmentSettingsRequest {
  readonly vaultId?: string;
  readonly attachmentStorageMode?: VaultAttachmentStorageMode;
  readonly compressOversizedImages?: boolean;
}

/** Response returned by `kveria:vault:updateAttachmentSettings`. */
export interface VaultUpdateAttachmentSettingsResult {
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
}

/** Request payload accepted by `kveria:vault:readAnnotations`. */
export interface VaultReadAnnotationsRequest {
  readonly vaultId?: string;
  readonly docId: string;
}

/** Response returned by `kveria:vault:readAnnotations`. */
export interface VaultReadAnnotationsResult {
  readonly vaultId: string;
  readonly docId: string;
  readonly exists: boolean;
  readonly sidecar: VisualAnnotationSidecar;
  readonly annotations: readonly VisualAnnotationEntry[];
}

/** Request payload accepted by `kveria:vault:upsertAnnotation`. */
export interface VaultUpsertAnnotationRequest {
  readonly vaultId?: string;
  readonly docId: string;
  readonly annotation: VisualAnnotationInput;
}

/** Response returned by visual annotation mutation channels. */
export interface VaultAnnotationMutationResult {
  readonly vaultId: string;
  readonly docId: string;
  readonly sidecar: VisualAnnotationSidecar;
  readonly annotations: readonly VisualAnnotationEntry[];
}

/** Request payload accepted by `kveria:vault:applyUserOcrCorrection`. */
export interface VaultApplyUserOcrCorrectionRequest {
  readonly vaultId?: string;
  readonly docId: string;
  readonly anchorId: string;
  readonly userCorrectedText: string;
}

/** Request payload accepted by `kveria:vault:applyMachineOcr`. */
export interface VaultApplyMachineOcrRequest {
  readonly vaultId?: string;
  readonly docId: string;
  readonly anchorId: string;
  readonly machineOcrText: string;
  readonly cropSha256?: string;
}

/** Request payload accepted by `kveria:vault:deleteAnnotation`. */
export interface VaultDeleteAnnotationRequest {
  readonly vaultId?: string;
  readonly docId: string;
  readonly anchorId: string;
}

/** Request payload accepted by `kveria:vault:exportCompanionNote`. */
export interface VaultExportCompanionNoteRequest {
  readonly vaultId?: string;
  readonly docId: string;
  readonly title?: string;
  readonly sourcePath?: string;
  readonly fileName?: string;
  readonly activePath?: string;
  readonly activeSourceRefId?: string;
  readonly parentDir?: string;
  readonly sourceRefId?: string;
  readonly placement?: VaultNewFilePlacement;
  readonly overwrite?: boolean;
  readonly autoRenameOnCollision?: boolean;
  readonly includeMachineOcrWhenVerified?: boolean;
}

/** Response returned by `kveria:vault:exportCompanionNote`. */
export interface VaultExportCompanionNoteResult {
  readonly vaultId: string;
  readonly docId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly filePath: string;
  readonly fileName: string;
  readonly sha256: string;
  readonly byteSize: number;
  readonly content: string;
  readonly annotationCount: number;
  readonly collided: boolean;
  readonly fellBackToDefault: boolean;
  readonly fallbackReason: VaultTargetFallbackReason;
  readonly hiddenByGlob: boolean;
  readonly globWarning?: string;
}

/** Request payload accepted by `kveria:vault:resolveAnchorPreview`. */
export interface VaultResolveAnchorPreviewRequest {
  readonly vaultId?: string;
  readonly uri: string;
}

/** Request payload accepted by `kveria:vault:readVisualDocument`. */
export interface VaultReadVisualDocumentRequest {
  readonly vaultId?: string;
  readonly docId?: string;
  readonly filePath?: string;
}

/** Response returned by `kveria:vault:readVisualDocument`. */
export interface VaultReadVisualDocumentResult {
  readonly vaultId: string;
  readonly docId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly filePath: string;
  readonly title: string;
  readonly mediaKind: DocMediaKind;
  readonly annotations: readonly VisualAnnotationEntry[];
  readonly sidecar: VisualAnnotationSidecar;
  readonly pages: readonly ReaderPageItem[];
  readonly readingDirection?: ReadingDirection;
  readonly book?: EbookDocument;
  readonly ebookErrorCode?: EbookParseErrorCode;
  readonly errorMessage?: string;
}

/** Request payload accepted by `kveria:pty:setApproval`. */
export interface PtySetApprovalRequest {
  readonly approved: boolean;
}

/** Response returned by `kveria:pty:setApproval`. */
export interface PtySetApprovalResult {
  readonly approved: boolean;
}

/** Supported panel kinds permitted to pop out into a floating Electron window. */
export type PopoutPanelKind =
  | "explorer"
  | "notes"
  | "graph"
  | "canvas"
  | "workflow"
  | "reader"
  | "evidence"
  | "agents"
  | "inspector"
  | "terminal";

/** Request payload accepted by `kveria:window:popoutPanel`. */
export interface WindowPopoutPanelRequest {
  readonly panel: PopoutPanelKind;
  readonly title: string;
  readonly notePath?: string;
  readonly agentSessionId?: string;
  readonly width?: number;
  readonly height?: number;
}

/** Response returned by `kveria:window:popoutPanel`. */
export interface WindowPopoutPanelResult {
  readonly windowId: string;
  readonly nativeWindowed: boolean;
}

/** Request payload accepted by `kveria:window:dockBackPanel`. */
export interface WindowDockBackPanelRequest {
  readonly windowId: string;
  readonly panel: PopoutPanelKind;
  readonly title: string;
  readonly notePath?: string;
  readonly agentSessionId?: string;
  readonly restoreToLayout?: boolean;
}

/** Response returned by `kveria:window:dockBackPanel`. */
export interface WindowDockBackPanelResult {
  readonly windowId: string;
  readonly dockedBack: boolean;
}

/** Push event emitted on `kveria:window:panelDockedBack` to the main workbench window. */
export interface WindowPanelDockedBackEvent {
  readonly windowId: string;
  readonly panel: PopoutPanelKind;
  readonly title: string;
  readonly notePath?: string;
  readonly agentSessionId?: string;
  readonly restoreToLayout: boolean;
}

/** Response returned by `kveria:window:minimize`, `kveria:window:toggleMaximize`, `kveria:window:close`, and fullscreen control channels. */
export interface WindowControlActionResult {
  readonly ok: boolean;
  readonly maximized?: boolean;
  readonly fullscreen?: boolean;
}

/** Request payload accepted by `kveria:window:setFullscreen`. */
export interface WindowSetFullscreenRequest {
  readonly fullscreen: boolean;
}

/** Response returned by `kveria:window:getState`. */
export interface WindowStateResult {
  readonly maximized: boolean;
  readonly frameless: boolean;
  readonly fullscreen: boolean;
}

/** Push event emitted on `kveria:window:maximizeChanged` when the window state toggles. */
export interface WindowMaximizeChangedEvent {
  readonly maximized: boolean;
}

/** Request payload accepted by `kveria:vault:reconcile`. */
export interface VaultReconcileRequest {
  readonly vaultId: string;
  readonly dryRun?: boolean;
  readonly confirmMissing?: boolean;
}

/** Request payload accepted by `kveria:vault:relocateSource`. */
export interface VaultRelocateSourceRequest {
  readonly vaultIdOrPath: string;
  readonly sourceRefId: string;
  readonly nextRootUri: string;
}

/** Request payload accepted by `kveria:vault:getMountStatus`. */
export interface VaultGetMountStatusRequest {
  readonly vaultId?: string;
}

/** Response returned by `kveria:vault:getMountStatus`. */
export type VaultGetMountStatusResult = VaultMountStatusReport;

/** Request payload accepted by `kveria:vault:setMountOverride`. */
export interface VaultSetMountOverrideRequest {
  readonly vaultId?: string;
  readonly sourceRefId: string;
  readonly localRootUriOrPath?: string;
  readonly offlineOnDevice?: boolean;
  readonly clearOverride?: boolean;
}

/** Response returned by `kveria:vault:setMountOverride`. */
export interface VaultSetMountOverrideResult {
  readonly vaultId: string;
  readonly sourceRefId: string;
  readonly mountsFilePath: string;
  readonly cleared: boolean;
  readonly override?: VaultSourceMountOverride;
  readonly mountReport: VaultMountStatusReport;
}

/** K-5 citation span descriptor serialized over `kveria:qcce:query`. */
export interface QcceK5SpanDto {
  readonly charStart: number;
  readonly charEnd: number;
  readonly quote: string;
  readonly quoteSha256: string;
  readonly docId: string;
  readonly blockId: string | null;
}

/** Ranked evidence card DTO serialized over `kveria:qcce:query`. */
export interface QcceEvidenceCardDto {
  readonly id: string;
  readonly title: string;
  readonly targetKind: "note" | "visual";
  readonly status: "grounded" | "relocated" | "stale";
  readonly sourceId: string;
  readonly sourceRefId?: string;
  readonly sourcePath: string;
  readonly previousPath?: string;
  readonly quote: string;
  readonly quoteSha256: string;
  readonly k5Span?: QcceK5SpanDto;
  readonly visualAnchorId?: string;
  readonly visualAnchorUri?: string;
  readonly pageIndex?: number;
  readonly docTitle?: string;
  readonly verificationReason?: string;
  readonly origin?: "qcce-l1" | "l0-fts5";
  readonly hopDistance?: number;
  readonly revealOrdinal?: number;
  readonly commitId?: string;
}

/** Request payload accepted by `kveria:qcce:query`. */
export interface QcceQueryRequest {
  readonly vaultId: string;
  readonly question: string;
  readonly maxRevealOrdinal?: number | null;
  readonly asOf?: string | null;
  readonly maxCards?: number;
  readonly maxContextBytes?: number;
  readonly hops?: number;
  readonly scopeFilter?: string | null;
  readonly includeStructuralHubs?: boolean;
  readonly includeReviewFlagged?: boolean;
  readonly ftsLimit?: number;
  readonly locale?: LocaleId;
}

/** Response returned by `kveria:qcce:query`. */
export interface QcceQueryResponse {
  readonly vaultId: string;
  readonly qcce: KvcsQcceQueryResult;
  readonly ftsHits: readonly FtsChunkHit[];
  readonly evidenceCards: readonly QcceEvidenceCardDto[];
  readonly coverageTier: VaultCoverageTier;
  readonly degradedToL0KeywordOnly: boolean;
  readonly l0FallbackNotice: string | null;
  readonly localQueryCostUsd: number;
  readonly asOfCommitSeq: number;
  readonly headCommitSeq: number;
  readonly horizon: string | number | null;
  readonly unextractedMatchedDocIds?: readonly string[];
  readonly l1ExtractPlan?: L1ExtractionBatchPlan | null;
}

/** Scoped document filter accepted by L1 extraction IPC handlers. */
export interface VaultExtractScope {
  readonly sourceRefId?: string;
  readonly parentDir?: string;
  readonly itemPaths?: readonly string[];
  readonly docIds?: readonly string[];
}

/** Request payload accepted by `kveria:vault:extractPlan`. */
export interface VaultExtractPlanRequest {
  readonly vaultId: string;
  readonly scope?: VaultExtractScope;
  readonly provider?: AgentProviderConfig;
}

/** Response returned by `kveria:vault:extractPlan`. */
export interface VaultExtractPlanResponse {
  readonly vaultId: string;
  readonly plan: L1ExtractionBatchPlan;
  readonly providerConfigured: boolean;
  readonly autoExtractPolicy: AutoExtractPolicyDecision;
}

/** Request payload accepted by `kveria:vault:extractRun`. */
export interface VaultExtractRunRequest extends VaultExtractPlanRequest {
  readonly confirmed?: boolean;
  readonly trigger?: "batch" | "on-demand";
  readonly maxBudgetUsd?: number;
}

/** Response returned by `kveria:vault:extractRun`. */
export interface VaultExtractRunResponse extends L1ExtractionJobResult {
  readonly vaultId: string;
}

/** Request payload accepted by `kveria:doctor:run`. */
export interface DoctorRunRequest {
  readonly vaultId: string;
  readonly checkHorizons?: boolean;
  readonly checkCharCutoffs?: boolean;
  readonly sinceCommitId?: string | null;
}

/** Response returned by `kveria:doctor:run`. */
export interface DoctorRunResponse {
  readonly vaultId: string;
  readonly sqliteIntegrity: SqliteIntegrityReport;
  readonly kvcsDoctor: DoctorReport;
  readonly ok: boolean;
}

/** Hard bounds applied to every `kveria:mcp:status` response field and array. */
export const MCP_STATUS_LIMITS = {
  maxConnections: 32,
  maxToolsPerServer: 128,
  maxCapabilitiesPerServer: 64,
  maxRecentErrors: 16,
  maxServerIdLength: 64,
  maxToolNameLength: 128,
  maxQualifiedToolNameLength: 200,
  maxCapabilityLength: 64,
  maxTargetLength: 256,
  maxDisplayNameLength: 120,
  maxErrorSummaryLength: 240,
  maxTimestampLength: 40,
} as const;

/** Local Kveria MCP server lifecycle state reported by `kveria:mcp:status`. */
export type McpLocalServerState =
  "disabled" | "running" | "error" | "unavailable";

/** Transport kind for an attached `/mcp` client connection. */
export type McpConnectionTransport = "stdio" | "remote" | "custom";

/** Remote MCP transport protocol reported for `remote` connections. */
export type McpRemoteProtocol = "streamable-http" | "sse";

/** Connection status for an attached `/mcp` client server. */
export type McpConnectionState = "connected" | "disconnected" | "error";

/** Origin of a redacted recent MCP error summary. */
export type McpStatusErrorSource = "local-mcp" | "mcp-client";

/** Request payload accepted by `kveria:mcp:status`. */
export interface McpStatusRequest {
  /** Optional attached `/mcp` server identifier to filter connections. */
  readonly serverId?: string;
}

/** Allowlisted MCP tool summary without descriptions, schemas, or source text. */
export interface McpStatusToolSummary {
  /** Tool name advertised by the Local MCP server or external MCP server. */
  readonly name: string;
  /** Optional collision-free qualified tool identifier (`mcp__<server>__<tool>`). */
  readonly qualifiedName?: string;
  /** Optional capability gating the tool (`vault:read`, `vault:write`, etc.). */
  readonly capability?: string;
  /** Whether the tool advertises read-only behavior. */
  readonly readOnly?: boolean;
  /** Whether the tool advertises destructive behavior. */
  readonly destructive?: boolean;
}

/** Bounded, K-10 redacted recent MCP error summary safe for IPC transport. */
export interface McpStatusErrorSummary {
  /** Whether the error originated from the Local MCP server or a `/mcp` client. */
  readonly source: McpStatusErrorSource;
  /** Stable uppercase error code token (for example `CAPABILITY_DENIED`). */
  readonly code: string;
  /** Bounded single-line K-10 redacted error summary without secrets or host paths. */
  readonly summary: string;
  /** Optional server identifier associated with the error. */
  readonly serverId?: string;
  /** Optional ISO-8601 UTC timestamp when the error was observed. */
  readonly occurredAt?: string;
}

/** Live status for the Kveria Local MCP server. */
export interface McpLocalServerStatus {
  /** Current Local MCP server lifecycle state. */
  readonly status: McpLocalServerState;
  /** Whether the Local MCP server is enabled for the active profile/Vault. */
  readonly enabled: boolean;
  /** Active transport (`"stdio"` when running, `"none"` otherwise). */
  readonly transport: "stdio" | "none";
  /** Active Vault identifier when bound, validated against the Vault ID grammar. */
  readonly vaultId?: string;
  /** Optional stable Local MCP client identifier. */
  readonly clientId?: string;
  /** Whether the Local MCP server is scoped read-only. */
  readonly readOnly: boolean;
  /** Allowlisted capability identifiers enforced by the Local MCP ACL. */
  readonly allowlistedCapabilities: readonly string[];
  /** Allowlisted tools exposed by the Local MCP server. */
  readonly allowlistedTools: readonly McpStatusToolSummary[];
  /** Bounded recent redacted Local MCP error summaries. */
  readonly recentErrors: readonly McpStatusErrorSummary[];
}

/** Live status for a single attached `/mcp` client connection. */
export interface McpClientConnectionStatus {
  /** Stable attached server identifier (`^[a-z0-9][a-z0-9._-]{0,63}$`). */
  readonly id: string;
  /** Sanitized human-readable server display name. */
  readonly displayName: string;
  /** Transport mechanism (`"stdio"`, `"remote"`, or `"custom"`). */
  readonly transport: McpConnectionTransport;
  /** Remote transport protocol when `transport === "remote"`. */
  readonly protocol?: McpRemoteProtocol;
  /** Current connection status. */
  readonly status: McpConnectionState;
  /** Sanitized command basename or credential-free endpoint origin. */
  readonly target: string;
  /** Capability gated by the security lattice for this connection. */
  readonly capability: string;
  /** ISO-8601 UTC timestamp when the server attached. */
  readonly attachedAt: string;
  /** Allowlisted discovered tools without descriptions or JSON schemas. */
  readonly allowlistedTools: readonly McpStatusToolSummary[];
  /** Bounded recent redacted connection error summaries. */
  readonly recentErrors: readonly McpStatusErrorSummary[];
}

/** Response returned by `kveria:mcp:status`. */
export interface McpStatusResult {
  /** ISO-8601 UTC timestamp when the snapshot was generated. */
  readonly generatedAt: string;
  /** Whether global MCP/plugin execution is enabled for the active profile. */
  readonly globalEnabled: boolean;
  /** Whether Air-Gapped intranet-only mode is active. */
  readonly airGapped: boolean;
  /** Local MCP server state and capability allowlist status. */
  readonly localServer: McpLocalServerStatus;
  /** Bounded `/mcp` client connection snapshots sorted deterministically by `id`. */
  readonly connections: readonly McpClientConnectionStatus[];
  /** Whether additional `/mcp` connections were omitted by the bound. */
  readonly connectionsTruncated: boolean;
  /** Bounded aggregated recent error summaries sorted newest-first. */
  readonly recentErrors: readonly McpStatusErrorSummary[];
  /** Whether additional recent errors were omitted by the bound. */
  readonly recentErrorsTruncated: boolean;
}

/** Partial raw MCP telemetry snapshot accepted from a host status provider. */
export interface McpStatusSnapshot {
  /** Optional ISO-8601 timestamp override; invalid values fall back to host clock. */
  readonly generatedAt?: string;
  /** Optional global MCP/plugin execution flag override. */
  readonly globalEnabled?: boolean;
  /** Optional Air-Gapped mode flag override. */
  readonly airGapped?: boolean;
  /** Optional Local MCP server telemetry snapshot. */
  readonly localServer?: Partial<McpLocalServerStatus>;
  /** Optional `/mcp` client connection telemetry snapshots. */
  readonly connections?: readonly McpClientConnectionStatus[];
  /** Optional recent redacted error summaries. */
  readonly recentErrors?: readonly McpStatusErrorSummary[];
}

/** Defaults applied while sanitizing a host MCP status snapshot. */
export interface McpStatusDefaults {
  /** Default global MCP/plugin execution flag. */
  readonly globalEnabled: boolean;
  /** Default Air-Gapped mode flag. */
  readonly airGapped: boolean;
  /** Default Local MCP server state used when the snapshot omits fields. */
  readonly localServer: McpLocalServerStatus;
}

/** Options accepted by `sanitizeMcpStatusSnapshot`. */
export interface SanitizeMcpStatusOptions {
  /** Deterministic fallback values for missing or malformed snapshot fields. */
  readonly defaults: McpStatusDefaults;
  /** Optional attached server identifier filter applied to connections. */
  readonly filterServerId?: string;
  /** Optional ISO-8601 clock used when the snapshot omits `generatedAt`. */
  readonly nowIso?: () => string;
  /** Optional explicit secret literals scrubbed alongside K-10 patterns. */
  readonly knownSecrets?: readonly string[];
}

/** High-level activation status returned by plugin lifecycle IPC channels. */
export type PluginActivationStatus =
  "active" | "disabled" | "consent_required" | "escalation_paused" | "error";

/** Capability consent diff payload describing initial or upgrade permission requests. */
export interface PluginCapabilityDiff {
  readonly reason: "initial-consent" | "capability-escalation";
  readonly previouslyApprovedCapabilities: readonly string[];
  readonly newCapabilities: readonly string[];
  readonly requestedCapabilities: readonly string[];
}

/** Rich lifecycle descriptor returned per plugin by `kveria:plugin:list` and action channels. */
export interface PluginListItem {
  readonly pluginId: string;
  readonly name: string;
  readonly version: string;
  readonly runtime: PluginRuntimeKind;
  readonly license: string;
  readonly bundleSha256: string;
  readonly manifestSha256: string;
  readonly trustLevel: KvpkgTrustLevel;
  readonly enabled: boolean;
  readonly status: PluginActivationStatus;
  readonly lifecycleState: PluginLifecycleState;
  readonly runtimeHealth: PluginRuntimeHealth | "unregistered";
  readonly requestedCapabilities: readonly string[];
  readonly grantedCapabilities: readonly string[];
  readonly networkAllow?: readonly string[];
  readonly consentSummary: readonly CapabilityConsentSummaryItem[];
  readonly capabilityDiff?: PluginCapabilityDiff;
  readonly vaultEnabled?: boolean;
  readonly activeVaultId?: string;
  readonly error?: PluginLifecycleErrorRecord;
  readonly updatedAt: string;
}

/** Request payload accepted by `kveria:plugin:installLocal`. */
export interface PluginInstallLocalRequest {
  readonly bundlePath: string;
  readonly expectedBundleSha256?: string;
  readonly overwrite?: boolean;
}

/** Response returned by `kveria:plugin:installLocal`. */
export interface PluginInstallLocalResult {
  readonly lockRecord: KvpkgLockRecord;
  readonly installDir: string;
  readonly lockFilePath: string;
  readonly lifecycle?: PluginListItem;
}

/** Request payload accepted by `kveria:plugin:list`. */
export interface PluginListRequest {
  readonly profileId?: string;
  readonly vaultId?: string;
}

/** Response returned by `kveria:plugin:list`. */
export interface PluginListResult {
  readonly profileId: string;
  readonly vaultId?: string;
  readonly globalPluginsEnabled: boolean;
  readonly airGapped: boolean;
  readonly plugins: readonly PluginListItem[];
}

/** Policy scope accepted by `kveria:plugin:enable` and `kveria:plugin:disable`. */
export type PluginPolicyScope = "profile" | "vault";

/** Request payload accepted by `kveria:plugin:enable`. */
export interface PluginEnableRequest {
  readonly pluginId: string;
  readonly scope?: PluginPolicyScope;
  readonly profileId?: string;
  readonly vaultId?: string;
}

/** Shared status result returned by `enable`, `grantCapabilities`, and `retry`. */
export interface PluginLifecycleActionResult {
  readonly pluginId: string;
  readonly status: PluginActivationStatus;
  readonly consentSummary?: readonly CapabilityConsentSummaryItem[];
  readonly capabilityDiff?: PluginCapabilityDiff;
  readonly error?: PluginLifecycleErrorRecord;
  readonly plugin: PluginListItem;
}

/** Response returned by `kveria:plugin:enable`. */
export type PluginEnableResult = PluginLifecycleActionResult;

/** Request payload accepted by `kveria:plugin:disable`. */
export interface PluginDisableRequest {
  readonly pluginId: string;
  readonly scope?: PluginPolicyScope;
  readonly profileId?: string;
  readonly vaultId?: string;
}

/** Response returned by `kveria:plugin:disable`. */
export interface PluginDisableResult {
  readonly pluginId: string;
  readonly status: PluginActivationStatus;
  readonly runtimeHealth: PluginRuntimeHealth | "unregistered";
  readonly plugin: PluginListItem;
}

/** Request payload accepted by `kveria:plugin:grantCapabilities`. */
export interface PluginGrantCapabilitiesRequest {
  readonly pluginId: string;
  readonly capabilities?: readonly string[];
  readonly expectedManifestSha256?: string;
  readonly autoActivate?: boolean;
  readonly allowedSourceRefIds?: readonly string[];
  readonly allowedVaultIds?: readonly string[];
  readonly profileId?: string;
}

/** Response returned by `kveria:plugin:grantCapabilities`. */
export type PluginGrantCapabilitiesResult = PluginLifecycleActionResult;

/** Request payload accepted by `kveria:plugin:retry`. */
export interface PluginRetryRequest {
  readonly pluginId: string;
  readonly profileId?: string;
}

/** Request payload accepted by `kveria:plugin:getContributions`. */
export interface PluginGetContributionsRequest {
  readonly vaultId?: string;
  readonly extension?: string;
  readonly sourceRefId?: string;
}

/** Response returned by `kveria:plugin:getContributions`. */
export interface PluginGetContributionsResult {
  readonly vaultId?: string;
  readonly catalog: ActivePluginContributionsCatalog;
  readonly viewerHints: readonly PluginViewerAvailabilityHint[];
}

/** Request payload accepted by `kveria:plugin:renderFileViewer`. */
export interface PluginRenderFileViewerRequest {
  readonly pluginId: string;
  readonly viewerId: string;
  readonly filePath: string;
  readonly vaultId?: string;
  readonly sourceRefId?: string;
  readonly timeoutMs?: number;
}

/** Response returned by `kveria:plugin:renderFileViewer`. */
export interface PluginRenderFileViewerResult {
  readonly pluginId: string;
  readonly viewerId: string;
  readonly panelKind: "file-viewer" | "custom-panel";
  readonly payload: PluginViewerRenderPayload;
}

/** Request payload accepted by `kveria:plugin:projectCanvas`. */
export interface PluginProjectCanvasRequest {
  readonly pluginId: string;
  readonly viewerId: string;
  readonly filePath: string;
  readonly vaultId?: string;
  readonly sourceRefId?: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly mode?: "linked" | "snapshot";
  readonly timeoutMs?: number;
}

/** Response returned by `kveria:plugin:projectCanvas`. */
export interface PluginProjectCanvasResult {
  readonly pluginId: string;
  readonly viewerId: string;
  readonly binding: CanvasLinkedViewBinding;
  readonly document: CanvasDocument;
  readonly warnings?: readonly string[];
}

/** Request payload accepted by `kveria:plugin:readCanvasNodeRenderer`. */
export interface PluginReadCanvasNodeRendererRequest {
  readonly pluginId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
}

/** Response returned by `kveria:plugin:readCanvasNodeRenderer`. */
export interface PluginReadCanvasNodeRendererResult {
  readonly pluginId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly entry: string;
  readonly sha256: string;
  /** Verified HTML mirrored for diagnostics; iframes mount `url` under strict CSP. */
  readonly html: string;
  /** Canonical `kveria-plugin-asset://` URL serving the verified renderer entry. */
  readonly url: string;
}

/** Request payload accepted by `kveria:plugin:invokeMotionNode`. */
export interface PluginInvokeMotionNodeRequest {
  readonly pluginId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly mode?: "generator" | "behavior";
  readonly nodeId: string;
  readonly timeMs: number;
  readonly frame: number;
  readonly fps: number;
  readonly durationMs: number;
  readonly seed?: number;
  readonly config?: Readonly<Record<string, unknown>>;
  readonly dtMs?: number;
  readonly actor?: Readonly<Record<string, unknown>>;
  readonly world?: Readonly<Record<string, unknown>>;
  readonly events?: readonly unknown[];
  readonly vaultId?: string;
  readonly sessionId?: string;
  readonly sourceRefId?: string;
  readonly approvedCapabilities?: readonly string[];
  readonly timeoutMs?: number;
}

/** Bounded plugin motion node output envelope returned over IPC. */
export interface PluginInvokeMotionNodeResult {
  readonly output?: Readonly<{
    readonly nodes: readonly unknown[];
    readonly edges: readonly unknown[];
    readonly strokes: readonly unknown[];
    readonly tracks?: readonly unknown[];
  }>;
  readonly usage?: Readonly<Record<string, unknown>>;
  readonly state?: Readonly<Record<string, unknown>>;
  readonly action?: Readonly<Record<string, unknown>>;
  readonly actions?: readonly Readonly<Record<string, unknown>>[];
  readonly events?: readonly Readonly<{
    readonly name: string;
    readonly payload?: unknown;
  }>[];
}

/** Response returned by `kveria:plugin:retry`. */
export type PluginRetryResult = PluginLifecycleActionResult;

/** Request payload accepted by `kveria:pty:open`. */
export interface PtyOpenRequest {
  readonly command: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly cols?: number;
  readonly rows?: number;
  readonly title?: string;
}

/** Response returned by `kveria:pty:open`. */
export interface PtyOpenResult {
  readonly sessionId: string;
  readonly pid: number;
  readonly command: string;
  readonly cwd: string;
  readonly cols: number;
  readonly rows: number;
  readonly createdAt: string;
}

/** Request payload accepted by `kveria:pty:write`. */
export interface PtyWriteRequest {
  readonly sessionId: string;
  readonly data: string;
}

/** Request payload accepted by `kveria:pty:resize`. */
export interface PtyResizeRequest {
  readonly sessionId: string;
  readonly cols: number;
  readonly rows: number;
}

/** Request payload accepted by `kveria:pty:close`. */
export interface PtyCloseRequest {
  readonly sessionId: string;
}

/** Response returned by `kveria:pty:close`. */
export interface PtyCloseResult {
  readonly sessionId: string;
  readonly closed: boolean;
}

/** Event pushed over `kveria:pty:data` with K-10 redacted terminal output. */
export interface PtyDataEvent {
  readonly sessionId: string;
  readonly data: string;
}

/** Event pushed over `kveria:pty:exit` when a PTY process terminates. */
export interface PtyExitEvent {
  readonly sessionId: string;
  readonly exitCode: number;
  readonly signal?: number;
}

/** Re-exported request/response types for complete IPC contract typing. */
export type {
  CoalescedFilesystemEvent,
  CompleteOnboardingDiskInput,
  CompleteOnboardingDiskResult,
  GpuStatusSummary,
  ProfileKeybindingsDocument,
  ReconcileVaultResult,
  RelocateVaultSourceResult,
  ResolvedVaultSourceMount,
  SourceRefWatcherStatus,
  VaultMountOrigin,
  VaultMountResolutionReport,
  VaultMountResolutionState,
  VaultSourceMountOverride,
};

/** Re-exported workflow IPC request/response/event types. */
export type {
  WorkflowCancelRunRequest,
  WorkflowCancelRunResult,
  WorkflowDocument,
  WorkflowGetRunRequest,
  WorkflowGetRunResult,
  WorkflowListRunsRequest,
  WorkflowListRunsResult,
  WorkflowPauseRunRequest,
  WorkflowPauseRunResult,
  WorkflowResumeRunRequest,
  WorkflowResumeRunResult,
  WorkflowRunRecord,
  WorkflowRunRequest,
  WorkflowRuntimeEvent,
  WorkflowStartRunResult,
  WorkflowValidateRequest,
  WorkflowValidateResult,
  WorkflowValidationIssue,
  WorkflowValidationResult,
  WorkflowTriggerCancelRunsResult,
  WorkflowTriggerCreateRequest,
  WorkflowTriggerCreateResult,
  WorkflowTriggerDeleteResult,
  WorkflowTriggerListEventsRequest,
  WorkflowTriggerListEventsResult,
  WorkflowTriggerListRequest,
  WorkflowTriggerListResult,
  WorkflowTriggerStateResult,
};

const VAULT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const PLUGIN_ID_RE = /^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/;
const SOURCE_REF_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const PTY_SESSION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;
const SHA256_HEX_RE = /^[0-9a-fA-F]{64}$/;
const PTY_SHELL_METACHAR_PATTERN = /[;&|`$()<>\n\r'"\0]/;
const PTY_DISALLOWED_RUNNERS: ReadonlySet<string> = new Set([
  "npx",
  "npx.cmd",
  "npx.exe",
  "bunx",
  "bunx.cmd",
  "bunx.exe",
]);
const PTY_MAX_WRITE_BYTES = 65_536;
const PTY_MAX_ARGS = 64;
const VALID_THEMES: ReadonlySet<string> = new Set<string>(THEME_MODES);
const VALID_DIALOG_MODES: ReadonlySet<string> = new Set([
  "open-folder",
  "open-files",
  "open-vault",
  "open-kvpkg",
]);
const VALID_DENSITIES: ReadonlySet<string> = new Set([
  "comfortable",
  "compact",
]);
const VALID_LINE_WIDTHS: ReadonlySet<string> = new Set([
  "narrow",
  "medium",
  "wide",
]);
const VALID_CORNER_STYLES: ReadonlySet<string> = new Set([
  "sharp",
  "m3",
  "pill",
]);
const VALID_MOTION_SPEEDS: ReadonlySet<string> = new Set([
  "snappy",
  "standard",
  "slow",
  "reduced",
]);
const VALID_VIEW_MODES: ReadonlySet<string> = new Set([
  "live-preview",
  "source",
  "reading",
]);
const VALID_EXPLORER_VIEW_MODES: ReadonlySet<string> = new Set([
  "tree",
  "clusters",
  "graph",
]);
const SAFE_GROUP_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const VALID_CREATION_VIEW_KINDS: ReadonlySet<string> = new Set([
  "tree",
  "clusters",
  "graph",
  "file-group",
]);
const VALID_NEW_FILE_PLACEMENTS: ReadonlySet<string> = new Set([
  "active-folder",
  "always-default",
]);
const VALID_ATTACHMENT_STORAGE_MODES: ReadonlySet<string> = new Set([
  "relative-assets",
  "same-folder",
  "vault-assets",
]);
const MAX_ATTACHMENT_BASE64_LENGTH =
  Math.ceil(MAX_ATTACHMENT_BINARY_BYTES / 3) * 4 + 4;
const STRICT_BASE64_RE =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const WINDOWS_ILLEGAL_SEGMENT_CHARS_RE = /[<>:"|?*]/;
/** Maximum UTF-8 byte size accepted when saving or reading a Vault note (16 MiB). */
export const MAX_NOTE_CONTENT_BYTES = 16 * 1024 * 1024;

/** Maximum UTF-8 byte size accepted when saving or reading a `.kvcanvas` file (16 MiB). */
export const MAX_CANVAS_CONTENT_BYTES = 16 * 1024 * 1024;
/** Maximum binary PNG export payload accepted from the renderer (16 MiB). */
export const MAX_CANVAS_EXPORT_BINARY_BYTES = 16 * 1024 * 1024;
/** Maximum base64-encoded PNG export payload length. */
export const MAX_CANVAS_EXPORT_BASE64_LENGTH =
  Math.ceil(MAX_CANVAS_EXPORT_BINARY_BYTES / 3) * 4 + 4;
/** Maximum binary WebM video export payload accepted from the renderer (64 MiB). */
export const MAX_CANVAS_EXPORT_VIDEO_BYTES = 64 * 1024 * 1024;
/** Maximum base64-encoded WebM video export payload length. */
export const MAX_CANVAS_EXPORT_VIDEO_BASE64_LENGTH =
  Math.ceil(MAX_CANVAS_EXPORT_VIDEO_BYTES / 3) * 4 + 4;
/** Supported Canvas export format identifiers accepted by export IPC. */
export const CANVAS_EXPORT_FORMAT_IDS = [
  "kvcanvas",
  "canvas",
  "markdown",
  "mermaid",
  "svg",
  "png",
  "animated-svg",
  "video",
  "pdf",
  "html",
  "excalidraw",
  "drawio",
] as const;
/** Canvas export format identifier accepted by export IPC. */
export type CanvasExportFormatIpc = (typeof CANVAS_EXPORT_FORMAT_IDS)[number];
/** Extension mapping for Canvas export IPC formats. */
export const CANVAS_EXPORT_FORMAT_EXTENSIONS: Readonly<
  Record<CanvasExportFormatIpc, string>
> = {
  kvcanvas: ".kvcanvas",
  canvas: ".canvas",
  markdown: ".md",
  mermaid: ".mmd",
  svg: ".svg",
  png: ".png",
  "animated-svg": ".svg",
  video: ".webm",
  pdf: ".pdf",
  html: ".html",
  excalidraw: ".excalidraw",
  drawio: ".drawio",
};

/** Maximum UTF-8 byte size accepted when saving or reading a `.kvflow` file (4 MiB). */
export const MAX_WORKFLOW_CONTENT_BYTES = WORKFLOW_LIMITS.maxFileBytes;

/** Maximum serialized byte size accepted for workflow run inputs. */
export const MAX_WORKFLOW_INPUTS_BYTES = 1024 * 1024;
const WORKFLOW_RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** Maximum raw byte size handed to a plugin file viewer before UTF-8/base64 encoding (16 MiB). */
export const MAX_PLUGIN_VIEWER_FILE_BYTES = 16 * 1024 * 1024;

/** Maximum raw byte size for one verified plugin Canvas sandbox renderer HTML asset (512 KiB). */
export const MAX_PLUGIN_CANVAS_NODE_RENDERER_BYTES = 512 * 1024;
const FORBIDDEN_PROTO_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function assertSafeObjectGraph(
  value: unknown,
  channel?: string,
  active: WeakSet<object> = new WeakSet<object>(),
  verified: WeakSet<object> = new WeakSet<object>(),
): void {
  if (value === null || typeof value !== "object") {
    return;
  }

  if (active.has(value)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "IPC payload contains a cyclic object reference.",
      channel,
    );
  }
  if (verified.has(value)) {
    return;
  }

  active.add(value);

  try {
    if (Array.isArray(value)) {
      for (const item of value) {
        assertSafeObjectGraph(item, channel, active, verified);
      }
      verified.add(value);
      return;
    }

    const proto = Object.getPrototypeOf(value) as object | null;
    if (proto !== Object.prototype && proto !== null) {
      throw new IpcProtocolError(
        "PROTOTYPE_POLLUTION_REJECTED",
        "IPC payload contains a non-plain object prototype.",
        channel,
      );
    }

    for (const key of Object.getOwnPropertyNames(value)) {
      if (FORBIDDEN_PROTO_KEYS.has(key)) {
        throw new IpcProtocolError(
          "PROTOTYPE_POLLUTION_REJECTED",
          `IPC payload contains forbidden prototype-pollution key "${key}".`,
          channel,
        );
      }
      const child = (value as Record<string, unknown>)[key];
      assertSafeObjectGraph(child, channel, active, verified);
    }
    verified.add(value);
  } finally {
    active.delete(value);
  }
}

function assertPlainObject(
  payload: unknown,
  channel: string,
): Record<string, unknown> {
  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `IPC channel "${channel}" requires a plain object payload.`,
      channel,
    );
  }
  assertSafeObjectGraph(payload, channel);
  return payload as Record<string, unknown>;
}

function assertNoControlOrNul(
  raw: string,
  field: string,
  channel: string,
  mode: "strict" | "multiline" | "nul-only" = "strict",
): void {
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 0) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${field} must not contain NUL bytes.`,
        channel,
      );
    }
    if (mode === "nul-only") {
      continue;
    }
    if (code <= 0x1f || code === 0x7f) {
      if (
        mode === "multiline" &&
        (code === 0x09 || code === 0x0a || code === 0x0d)
      ) {
        continue;
      }
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${field} must not contain control characters.`,
        channel,
      );
    }
  }
}

function requireNonEmptyString(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): string {
  const value = record[field];
  if (typeof value !== "string") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a string.`,
      channel,
    );
  }
  assertNoControlOrNul(value, field, channel);
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a non-empty string.`,
      channel,
    );
  }
  return trimmed;
}

function optionalNonEmptyString(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): string | undefined {
  const value = record[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a string when provided.`,
      channel,
    );
  }
  assertNoControlOrNul(value, field, channel);
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must not be blank when provided.`,
      channel,
    );
  }
  return trimmed;
}

function optionalBoolean(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): boolean | undefined {
  const value = record[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a boolean when provided.`,
      channel,
    );
  }
  return value;
}

function requireVaultId(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): string {
  const value = requireNonEmptyString(record, field, channel);
  if (!VAULT_ID_RE.test(value)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid ${field}: "${value}".`,
      channel,
    );
  }
  return value;
}

function requireSourceRefId(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): string {
  const value = requireNonEmptyString(record, field, channel);
  if (!SOURCE_REF_ID_RE.test(value)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid ${field}: "${value}".`,
      channel,
    );
  }
  return value;
}

function hasParentTraversalSegment(filePath: string): boolean {
  return filePath.split(/[\\/]+/).includes("..");
}

function validateVaultIdOrPath(raw: string, channel: string): string {
  if (VAULT_ID_RE.test(raw)) {
    return raw;
  }
  const lower = raw.toLowerCase();
  if (
    !isAbsolute(raw) ||
    hasParentTraversalSegment(raw) ||
    (!lower.endsWith(".vault.jsonc") && !lower.endsWith(".jsonc"))
  ) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid vaultIdOrPath: must be a valid vaultId or an absolute .vault.jsonc/.jsonc path without traversal ("${raw}").`,
      channel,
    );
  }
  return raw;
}

function optionalBoundedInt(
  record: Record<string, unknown>,
  field: string,
  min: number,
  max: number,
  channel: string,
): number | undefined {
  const value = record[field];
  if (value === undefined) {
    return undefined;
  }
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be an integer between ${min} and ${max}.`,
      channel,
    );
  }
  return value;
}

/**
 * Validates payload for `kveria:paths:resolve`. Accepts `undefined` or a safe
 * empty plain object and rejects non-objects or prototype-polluting keys.
 *
 * @param payload Raw IPC request payload.
 * @throws {IpcProtocolError} On non-plain-object or polluted payload.
 */
export function validatePathsResolveRequest(payload: unknown): void {
  if (payload === undefined) {
    return;
  }
  const obj = assertPlainObject(payload, IPC_CHANNELS.pathsResolve);
  if (Object.keys(obj).length > 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "kveria:paths:resolve does not accept request parameters.",
      IPC_CHANNELS.pathsResolve,
    );
  }
}

/**
 * Validates payload for `kveria:onboarding:complete`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `CompleteOnboardingDiskInput`.
 * @throws {IpcProtocolError} If locale, theme, or optional fields are invalid.
 */
export function validateOnboardingCompleteRequest(
  payload: unknown,
): CompleteOnboardingDiskInput {
  const channel = IPC_CHANNELS.onboardingComplete;
  const record = assertPlainObject(payload, channel);

  const locale = record.locale;
  if (
    typeof locale !== "string" ||
    !(SUPPORTED_LOCALES as readonly string[]).includes(locale)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported locale: ${String(locale)}.`,
      channel,
    );
  }

  const theme = record.theme;
  if (typeof theme !== "string" || !VALID_THEMES.has(theme)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported theme: ${String(theme)}.`,
      channel,
    );
  }

  if (typeof record.createQuickstart !== "boolean") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "createQuickstart must be a boolean.",
      channel,
    );
  }

  const vaultName = optionalNonEmptyString(record, "vaultName", channel);
  const vaultRootUri = optionalNonEmptyString(record, "vaultRootUri", channel);
  const createdAt = optionalNonEmptyString(record, "createdAt", channel);
  const avatar =
    record.avatar !== undefined
      ? validateProfileAvatar(record.avatar, channel)
      : undefined;

  return {
    locale: locale as LocaleId,
    theme: theme as ThemeMode,
    createQuickstart: record.createQuickstart,
    ...(vaultName !== undefined ? { vaultName } : {}),
    ...(vaultRootUri !== undefined ? { vaultRootUri } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(avatar !== undefined ? { avatar } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:open`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultOpenRequest`.
 * @throws {IpcProtocolError} If `vaultIdOrPath` is missing or malformed.
 */
export function validateVaultOpenRequest(payload: unknown): VaultOpenRequest {
  const channel = IPC_CHANNELS.vaultOpen;
  const record = assertPlainObject(payload, channel);
  const raw = requireNonEmptyString(record, "vaultIdOrPath", channel);
  return {
    vaultIdOrPath: validateVaultIdOrPath(raw, channel),
  };
}

/**
 * Validates payload for `kveria:vault:createQuickstart`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `QuickstartVaultRequest`.
 * @throws {IpcProtocolError} If optional strings are blank or polluted.
 */
export function validateQuickstartVaultRequest(
  payload: unknown,
): QuickstartVaultRequest {
  const channel = IPC_CHANNELS.vaultCreateQuickstart;
  if (payload === undefined) {
    return {};
  }
  const record = assertPlainObject(payload, channel);
  const name = optionalNonEmptyString(record, "name", channel);
  const rootUri = optionalNonEmptyString(record, "rootUri", channel);
  const createdAt = optionalNonEmptyString(record, "createdAt", channel);
  const seedIfEmpty = optionalBoolean(record, "seedIfEmpty", channel);
  return {
    ...(name !== undefined ? { name } : {}),
    ...(rootUri !== undefined ? { rootUri } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(seedIfEmpty !== undefined ? { seedIfEmpty } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:reconcile`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultReconcileRequest`.
 * @throws {IpcProtocolError} If `vaultId` or flags are invalid.
 */
export function validateVaultReconcileRequest(
  payload: unknown,
): VaultReconcileRequest {
  const channel = IPC_CHANNELS.vaultReconcile;
  const record = assertPlainObject(payload, channel);
  const vaultId = requireVaultId(record, "vaultId", channel);
  const dryRun = optionalBoolean(record, "dryRun", channel);
  const confirmMissing = optionalBoolean(record, "confirmMissing", channel);
  return {
    vaultId,
    ...(dryRun !== undefined ? { dryRun } : {}),
    ...(confirmMissing !== undefined ? { confirmMissing } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:relocateSource`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultRelocateSourceRequest`.
 * @throws {IpcProtocolError} If `vaultIdOrPath`, `sourceRefId`, or `nextRootUri` is invalid.
 */
export function validateVaultRelocateSourceRequest(
  payload: unknown,
): VaultRelocateSourceRequest {
  const channel = IPC_CHANNELS.vaultRelocateSource;
  const record = assertPlainObject(payload, channel);
  const vaultIdOrPath = validateVaultIdOrPath(
    requireNonEmptyString(record, "vaultIdOrPath", channel),
    channel,
  );
  const sourceRefId = requireSourceRefId(record, "sourceRefId", channel);
  const nextRootUri = requireNonEmptyString(record, "nextRootUri", channel);

  return {
    vaultIdOrPath,
    sourceRefId,
    nextRootUri,
  };
}

/**
 * Validates payload for `kveria:qcce:query`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `QcceQueryRequest`.
 * @throws {IpcProtocolError} If `vaultId`, `question`, or bounded integer parameters are invalid.
 */
export function validateQcceQueryRequest(payload: unknown): QcceQueryRequest {
  const channel = IPC_CHANNELS.qcceQuery;
  const record = assertPlainObject(payload, channel);
  const vaultId = requireVaultId(record, "vaultId", channel);
  const question = requireNonEmptyString(record, "question", channel);

  let maxRevealOrdinal: number | null | undefined;
  if (record.maxRevealOrdinal !== undefined) {
    if (record.maxRevealOrdinal === null) {
      maxRevealOrdinal = null;
    } else if (
      typeof record.maxRevealOrdinal === "number" &&
      Number.isInteger(record.maxRevealOrdinal) &&
      record.maxRevealOrdinal >= 0
    ) {
      maxRevealOrdinal = record.maxRevealOrdinal;
    } else {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "maxRevealOrdinal must be a non-negative integer or null.",
        channel,
      );
    }
  }

  const maxCards = optionalBoundedInt(record, "maxCards", 1, 256, channel);
  const maxContextBytes = optionalBoundedInt(
    record,
    "maxContextBytes",
    1,
    1_048_576,
    channel,
  );
  const hops = optionalBoundedInt(record, "hops", 1, 8, channel);
  const ftsLimit = optionalBoundedInt(record, "ftsLimit", 1, 200, channel);

  let scopeFilter: string | null | undefined;
  if (record.scopeFilter !== undefined) {
    if (record.scopeFilter === null) {
      scopeFilter = null;
    } else {
      scopeFilter = requireNonEmptyString(record, "scopeFilter", channel);
    }
  }

  let asOf: string | null | undefined;
  if (record.asOf !== undefined) {
    if (record.asOf === null) {
      asOf = null;
    } else {
      const parsedAsOf = requireNonEmptyString(record, "asOf", channel);
      if (parsedAsOf.length > 128) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "asOf must be 128 characters or fewer.",
          channel,
        );
      }
      asOf = parsedAsOf;
    }
  }

  let locale: LocaleId | undefined;
  if (record.locale !== undefined) {
    if (
      typeof record.locale !== "string" ||
      !SUPPORTED_LOCALES.includes(record.locale as LocaleId)
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "locale must be a supported locale identifier.",
        channel,
      );
    }
    locale = record.locale as LocaleId;
  }

  const includeStructuralHubs = optionalBoolean(
    record,
    "includeStructuralHubs",
    channel,
  );
  const includeReviewFlagged = optionalBoolean(
    record,
    "includeReviewFlagged",
    channel,
  );

  return {
    vaultId,
    question,
    ...(maxRevealOrdinal !== undefined ? { maxRevealOrdinal } : {}),
    ...(asOf !== undefined ? { asOf } : {}),
    ...(maxCards !== undefined ? { maxCards } : {}),
    ...(maxContextBytes !== undefined ? { maxContextBytes } : {}),
    ...(hops !== undefined ? { hops } : {}),
    ...(scopeFilter !== undefined ? { scopeFilter } : {}),
    ...(includeStructuralHubs !== undefined ? { includeStructuralHubs } : {}),
    ...(includeReviewFlagged !== undefined ? { includeReviewFlagged } : {}),
    ...(ftsLimit !== undefined ? { ftsLimit } : {}),
    ...(locale !== undefined ? { locale } : {}),
  };
}

function optionalStringArrayField(
  record: Record<string, unknown>,
  field: string,
  maxItems: number,
  maxLength: number,
  channel: string,
): readonly string[] | undefined {
  const raw = record[field];
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be an array of strings.`,
      channel,
    );
  }
  if (raw.length > maxItems) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} exceeds maximum length of ${maxItems}.`,
      channel,
    );
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${field} entries must be strings.`,
        channel,
      );
    }
    assertNoControlOrNul(item, field, channel);
    const trimmed = item.trim();
    if (trimmed.length === 0 || trimmed.length > maxLength) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${field} entries must be non-empty and ${maxLength} characters or fewer.`,
        channel,
      );
    }
    out.push(trimmed);
  }
  return out;
}

function validateVaultExtractScope(
  rawScope: unknown,
  channel: string,
): VaultExtractScope | undefined {
  if (rawScope === undefined) {
    return undefined;
  }
  const scope = assertPlainObject(rawScope, channel);
  const sourceRefId =
    scope.sourceRefId !== undefined
      ? requireSourceRefId(scope, "sourceRefId", channel)
      : undefined;
  let parentDir: string | undefined;
  if (scope.parentDir !== undefined) {
    parentDir = requireNonEmptyString(scope, "parentDir", channel);
    assertNoControlOrNul(parentDir, "parentDir", channel);
    if (parentDir.length > 1024) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "parentDir must be 1024 characters or fewer.",
        channel,
      );
    }
  }
  const itemPaths = optionalStringArrayField(
    scope,
    "itemPaths",
    5000,
    2048,
    channel,
  );
  const docIds = optionalStringArrayField(scope, "docIds", 5000, 512, channel);
  return {
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(parentDir !== undefined ? { parentDir } : {}),
    ...(itemPaths !== undefined ? { itemPaths } : {}),
    ...(docIds !== undefined ? { docIds } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:extractPlan`.
 *
 * @param payload Raw IPC request payload.
 * @param options Optional Air-Gapped validation context.
 * @returns Validated `VaultExtractPlanRequest`.
 * @throws {IpcProtocolError} If vault, scope, or provider fields are invalid.
 */
export function validateVaultExtractPlanRequest(
  payload: unknown,
  options: AgentProviderValidationOptions = {},
): VaultExtractPlanRequest {
  const channel = IPC_CHANNELS.vaultExtractPlan;
  const record = assertPlainObject(payload, channel);
  const vaultId = requireVaultId(record, "vaultId", channel);
  const scope = validateVaultExtractScope(record.scope, channel);
  const provider =
    record.provider !== undefined
      ? validateAgentProviderConfig(record.provider, channel, options)
      : undefined;
  return {
    vaultId,
    ...(scope !== undefined ? { scope } : {}),
    ...(provider !== undefined ? { provider } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:extractRun`.
 *
 * @param payload Raw IPC request payload.
 * @param options Optional Air-Gapped validation context.
 * @returns Validated `VaultExtractRunRequest`.
 * @throws {IpcProtocolError} If vault, scope, provider, trigger, or budget fields are invalid.
 */
export function validateVaultExtractRunRequest(
  payload: unknown,
  options: AgentProviderValidationOptions = {},
): VaultExtractRunRequest {
  const channel = IPC_CHANNELS.vaultExtractRun;
  const record = assertPlainObject(payload, channel);
  const planReq = validateVaultExtractPlanRequest(payload, options);
  const confirmed = optionalBoolean(record, "confirmed", channel);
  let trigger: "batch" | "on-demand" | undefined;
  if (record.trigger !== undefined) {
    if (record.trigger !== "batch" && record.trigger !== "on-demand") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        'trigger must be "batch" or "on-demand".',
        channel,
      );
    }
    trigger = record.trigger;
  }
  let maxBudgetUsd: number | undefined;
  if (record.maxBudgetUsd !== undefined) {
    if (
      typeof record.maxBudgetUsd !== "number" ||
      !Number.isFinite(record.maxBudgetUsd) ||
      record.maxBudgetUsd < 0
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "maxBudgetUsd must be a finite non-negative number.",
        channel,
      );
    }
    maxBudgetUsd = record.maxBudgetUsd;
  }
  return {
    ...planReq,
    ...(confirmed !== undefined ? { confirmed } : {}),
    ...(trigger !== undefined ? { trigger } : {}),
    ...(maxBudgetUsd !== undefined ? { maxBudgetUsd } : {}),
  };
}

/**
 * Validates payload for `kveria:doctor:run`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `DoctorRunRequest`.
 * @throws {IpcProtocolError} If `vaultId` or options are invalid.
 */
export function validateDoctorRunRequest(payload: unknown): DoctorRunRequest {
  const channel = IPC_CHANNELS.doctorRun;
  const record = assertPlainObject(payload, channel);
  const vaultId = requireVaultId(record, "vaultId", channel);
  const checkHorizons = optionalBoolean(record, "checkHorizons", channel);
  const checkCharCutoffs = optionalBoolean(record, "checkCharCutoffs", channel);

  let sinceCommitId: string | null | undefined;
  if (record.sinceCommitId !== undefined) {
    sinceCommitId =
      record.sinceCommitId === null
        ? null
        : requireNonEmptyString(record, "sinceCommitId", channel);
  }

  return {
    vaultId,
    ...(checkHorizons !== undefined ? { checkHorizons } : {}),
    ...(checkCharCutoffs !== undefined ? { checkCharCutoffs } : {}),
    ...(sinceCommitId !== undefined ? { sinceCommitId } : {}),
  };
}

/**
 * Validates payload for `kveria:plugin:installLocal`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PluginInstallLocalRequest`.
 * @throws {IpcProtocolError} If `bundlePath` is not a valid `.kvpkg` path or digest is malformed.
 */
export function validatePluginInstallLocalRequest(
  payload: unknown,
): PluginInstallLocalRequest {
  const channel = IPC_CHANNELS.pluginInstallLocal;
  const record = assertPlainObject(payload, channel);
  const bundlePath = requireNonEmptyString(record, "bundlePath", channel);
  if (
    !isAbsolute(bundlePath) ||
    hasParentTraversalSegment(bundlePath) ||
    !bundlePath.toLowerCase().endsWith(".kvpkg")
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "bundlePath must be an absolute .kvpkg path without '..' traversal.",
      channel,
    );
  }

  let expectedBundleSha256: string | undefined;
  if (record.expectedBundleSha256 !== undefined) {
    const rawHash = requireNonEmptyString(
      record,
      "expectedBundleSha256",
      channel,
    );
    if (!SHA256_HEX_RE.test(rawHash)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "expectedBundleSha256 must be a 64-character hexadecimal SHA-256 digest.",
        channel,
      );
    }
    expectedBundleSha256 = rawHash.toLowerCase();
  }

  const overwrite = optionalBoolean(record, "overwrite", channel);

  return {
    bundlePath,
    ...(expectedBundleSha256 !== undefined ? { expectedBundleSha256 } : {}),
    ...(overwrite !== undefined ? { overwrite } : {}),
  };
}

function requirePluginId(
  record: Record<string, unknown>,
  channel: string,
): string {
  const pluginId = requireNonEmptyString(record, "pluginId", channel);
  if (!PLUGIN_ID_RE.test(pluginId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid pluginId: "${pluginId}".`,
      channel,
    );
  }
  return pluginId;
}

function optionalProfileIdField(
  record: Record<string, unknown>,
  channel: string,
): string | undefined {
  const profileId = optionalNonEmptyString(record, "profileId", channel);
  if (profileId !== undefined && !VAULT_ID_RE.test(profileId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid profileId: "${profileId}".`,
      channel,
    );
  }
  return profileId;
}

function optionalPluginPolicyScope(
  record: Record<string, unknown>,
  channel: string,
): PluginPolicyScope | undefined {
  const scope = optionalNonEmptyString(record, "scope", channel);
  if (scope === undefined) {
    return undefined;
  }
  if (scope !== "profile" && scope !== "vault") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `scope must be "profile" or "vault", received "${scope}".`,
      channel,
    );
  }
  return scope;
}

function optionalSafeStringArrayField(
  record: Record<string, unknown>,
  field: string,
  maxLength: number,
  channel: string,
): string[] | undefined {
  const raw = record[field];
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw) || raw.length > maxLength) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be an array of at most ${maxLength} strings.`,
      channel,
    );
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item: unknown = raw[i];
    if (typeof item !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${field}[${i}] must be a string.`,
        channel,
      );
    }
    assertNoControlOrNul(item, `${field}[${i}]`, channel);
    const trimmed = item.trim();
    if (trimmed.length === 0 || FORBIDDEN_PROTO_KEYS.has(trimmed)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${field}[${i}] must be a non-empty safe identifier.`,
        channel,
      );
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

/**
 * Validates payload for `kveria:plugin:list`.
 *
 * @param payload Optional raw IPC request payload.
 * @returns Validated `PluginListRequest`.
 * @throws {IpcProtocolError} If payload is non-object or identifiers are invalid.
 */
export function validatePluginListRequest(
  payload: unknown = {},
): PluginListRequest {
  const channel = IPC_CHANNELS.pluginList;
  const record = assertPlainObject(payload, channel);
  const profileId = optionalProfileIdField(record, channel);
  const vaultId = optionalNonEmptyString(record, "vaultId", channel);
  if (vaultId !== undefined && !VAULT_ID_RE.test(vaultId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid vaultId: "${vaultId}".`,
      channel,
    );
  }
  return {
    ...(profileId !== undefined ? { profileId } : {}),
    ...(vaultId !== undefined ? { vaultId } : {}),
  };
}

/**
 * Validates payload for `kveria:plugin:enable`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PluginEnableRequest`.
 * @throws {IpcProtocolError} If `pluginId`, `scope`, `profileId`, or `vaultId` is invalid.
 */
export function validatePluginEnableRequest(
  payload: unknown,
): PluginEnableRequest {
  const channel = IPC_CHANNELS.pluginEnable;
  const record = assertPlainObject(payload, channel);
  const pluginId = requirePluginId(record, channel);
  const scope = optionalPluginPolicyScope(record, channel);
  const profileId = optionalProfileIdField(record, channel);
  const vaultId = optionalNonEmptyString(record, "vaultId", channel);
  if (vaultId !== undefined && !VAULT_ID_RE.test(vaultId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid vaultId: "${vaultId}".`,
      channel,
    );
  }
  return {
    pluginId,
    ...(scope !== undefined ? { scope } : {}),
    ...(profileId !== undefined ? { profileId } : {}),
    ...(vaultId !== undefined ? { vaultId } : {}),
  };
}

/**
 * Validates payload for `kveria:plugin:disable`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PluginDisableRequest`.
 * @throws {IpcProtocolError} If `pluginId`, `scope`, `profileId`, or `vaultId` is invalid.
 */
export function validatePluginDisableRequest(
  payload: unknown,
): PluginDisableRequest {
  const channel = IPC_CHANNELS.pluginDisable;
  const record = assertPlainObject(payload, channel);
  const pluginId = requirePluginId(record, channel);
  const scope = optionalPluginPolicyScope(record, channel);
  const profileId = optionalProfileIdField(record, channel);
  const vaultId = optionalNonEmptyString(record, "vaultId", channel);
  if (vaultId !== undefined && !VAULT_ID_RE.test(vaultId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid vaultId: "${vaultId}".`,
      channel,
    );
  }
  return {
    pluginId,
    ...(scope !== undefined ? { scope } : {}),
    ...(profileId !== undefined ? { profileId } : {}),
    ...(vaultId !== undefined ? { vaultId } : {}),
  };
}

/**
 * Validates payload for `kveria:plugin:grantCapabilities`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PluginGrantCapabilitiesRequest`.
 * @throws {IpcProtocolError} If `pluginId`, `capabilities`, or confinement IDs are invalid.
 */
export function validatePluginGrantCapabilitiesRequest(
  payload: unknown,
): PluginGrantCapabilitiesRequest {
  const channel = IPC_CHANNELS.pluginGrantCapabilities;
  const record = assertPlainObject(payload, channel);
  const pluginId = requirePluginId(record, channel);
  const capabilities = optionalSafeStringArrayField(
    record,
    "capabilities",
    64,
    channel,
  );
  let expectedManifestSha256: string | undefined;
  if (record.expectedManifestSha256 !== undefined) {
    const rawHash = requireNonEmptyString(
      record,
      "expectedManifestSha256",
      channel,
    );
    if (!SHA256_HEX_RE.test(rawHash)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "expectedManifestSha256 must be a 64-character hexadecimal SHA-256 digest.",
        channel,
      );
    }
    expectedManifestSha256 = rawHash.toLowerCase();
  }
  const autoActivate = optionalBoolean(record, "autoActivate", channel);
  const allowedSourceRefIds = optionalSafeStringArrayField(
    record,
    "allowedSourceRefIds",
    128,
    channel,
  );
  const allowedVaultIds = optionalSafeStringArrayField(
    record,
    "allowedVaultIds",
    128,
    channel,
  );
  if (allowedVaultIds !== undefined) {
    for (const id of allowedVaultIds) {
      if (!VAULT_ID_RE.test(id)) {
        throw new IpcProtocolError(
          "INVALID_IDENTIFIER",
          `Invalid allowedVaultIds entry: "${id}".`,
          channel,
        );
      }
    }
  }
  const profileId = optionalProfileIdField(record, channel);
  return {
    pluginId,
    ...(capabilities !== undefined ? { capabilities } : {}),
    ...(expectedManifestSha256 !== undefined ? { expectedManifestSha256 } : {}),
    ...(autoActivate !== undefined ? { autoActivate } : {}),
    ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
    ...(allowedVaultIds !== undefined ? { allowedVaultIds } : {}),
    ...(profileId !== undefined ? { profileId } : {}),
  };
}

const PLUGIN_CONTRIBUTION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

/**
 * Validates payload for `kveria:plugin:retry`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PluginRetryRequest`.
 * @throws {IpcProtocolError} If `pluginId` or `profileId` is invalid.
 */
export function validatePluginRetryRequest(
  payload: unknown,
): PluginRetryRequest {
  const channel = IPC_CHANNELS.pluginRetry;
  const record = assertPlainObject(payload, channel);
  const pluginId = requirePluginId(record, channel);
  const profileId = optionalProfileIdField(record, channel);
  return {
    pluginId,
    ...(profileId !== undefined ? { profileId } : {}),
  };
}

/**
 * Validates payload for `kveria:plugin:getContributions`.
 *
 * @param payload Optional IPC request payload.
 * @returns Validated `PluginGetContributionsRequest`.
 * @throws {IpcProtocolError} On invalid `vaultId`, `extension`, or `sourceRefId`.
 */
export function validatePluginGetContributionsRequest(
  payload: unknown,
): PluginGetContributionsRequest {
  const channel = IPC_CHANNELS.pluginGetContributions;
  if (payload === undefined || payload === null) {
    return {};
  }
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const extension = optionalNonEmptyString(record, "extension", channel);
  if (
    extension !== undefined &&
    !/^\.?[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/.test(extension)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Invalid extension filter: "${extension}".`,
      channel,
    );
  }
  const sourceRefId = optionalNonEmptyString(record, "sourceRefId", channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(extension !== undefined ? { extension } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
  };
}

/**
 * Validates payload for `kveria:plugin:renderFileViewer`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PluginRenderFileViewerRequest`.
 * @throws {IpcProtocolError} If `pluginId`, `viewerId`, `filePath`, or bounds are invalid.
 */
export function validatePluginRenderFileViewerRequest(
  payload: unknown,
): PluginRenderFileViewerRequest {
  const channel = IPC_CHANNELS.pluginRenderFileViewer;
  const record = assertPlainObject(payload, channel);
  const pluginId = requirePluginId(record, channel);
  const viewerId = requireScopedIdentifier(
    record,
    "viewerId",
    PLUGIN_CONTRIBUTION_ID_RE,
    channel,
  );
  const filePath = requireNonEmptyString(record, "filePath", channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const sourceRefId = optionalNonEmptyString(record, "sourceRefId", channel);
  const timeoutMs = optionalBoundedInt(
    record,
    "timeoutMs",
    100,
    120_000,
    channel,
  );
  return {
    pluginId,
    viewerId,
    filePath,
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  };
}

/**
 * Validates payload for `kveria:plugin:projectCanvas`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PluginProjectCanvasRequest`.
 * @throws {IpcProtocolError} If ids, path, params, mode, or bounds are invalid.
 */
export function validatePluginProjectCanvasRequest(
  payload: unknown,
): PluginProjectCanvasRequest {
  const channel = IPC_CHANNELS.pluginProjectCanvas;
  const record = assertPlainObject(payload, channel);
  const pluginId = requirePluginId(record, channel);
  const viewerId = requireScopedIdentifier(
    record,
    "viewerId",
    PLUGIN_CONTRIBUTION_ID_RE,
    channel,
  );
  const filePath = requireNonEmptyString(record, "filePath", channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const sourceRefId = optionalNonEmptyString(record, "sourceRefId", channel);
  let params: Readonly<Record<string, unknown>> | undefined;
  if (record.params !== undefined) {
    const validated = validateCanvasLinkedViewParams(record.params, "params");
    if (!validated.valid || validated.params === null) {
      throw new IpcProtocolError(
        validated.errors.some(
          (item) => item.includes("exceed") || item.includes("bytes"),
        )
          ? "LIMIT_EXCEEDED"
          : "INVALID_PAYLOAD",
        validated.errors[0] ?? "params must be a bounded safe JSON object.",
        channel,
      );
    }
    params = validated.params as Readonly<Record<string, unknown>>;
  }
  const mode = record.mode;
  if (mode !== undefined && mode !== "linked" && mode !== "snapshot") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      'mode must be "linked" or "snapshot".',
      channel,
    );
  }
  const timeoutMs = optionalBoundedInt(
    record,
    "timeoutMs",
    100,
    30_000,
    channel,
  );
  return {
    pluginId,
    viewerId,
    filePath,
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(params !== undefined ? { params } : {}),
    ...(mode !== undefined ? { mode } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  };
}

const PROJECTION_RESULT_KEYS: ReadonlySet<string> = new Set([
  "pluginId",
  "viewerId",
  "binding",
  "document",
  "warnings",
]);

/**
 * Validates a `kveria:plugin:projectCanvas` response before it reaches the
 * renderer, ensuring the document and attached linked-view metadata are valid.
 *
 * @param payload Raw projection result payload.
 * @returns Validated `PluginProjectCanvasResult`.
 * @throws {IpcProtocolError} On invalid bounds, document, binding, or metadata.
 */
export function validatePluginProjectCanvasResult(
  payload: unknown,
): PluginProjectCanvasResult {
  const channel = IPC_CHANNELS.pluginProjectCanvas;
  const record = assertPlainObject(payload, channel);
  for (const key of Object.keys(record)) {
    if (!PROJECTION_RESULT_KEYS.has(key)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported projection result field "${key}".`,
        channel,
      );
    }
  }
  const pluginId = requirePluginId(record, channel);
  const viewerId = requireScopedIdentifier(
    record,
    "viewerId",
    PLUGIN_CONTRIBUTION_ID_RE,
    channel,
  );
  const parsedDocument = validateCanvasDocument(record.document);
  if (!parsedDocument.valid || parsedDocument.document === null) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Invalid projected .kvcanvas document: ${parsedDocument.errors[0] ?? "validation failed"}`,
      channel,
    );
  }
  const decoded = decodeCanvasLinkedViewMetadata(parsedDocument.document);
  if (decoded.status !== "valid") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Projected document is missing valid linked-view metadata.",
      channel,
    );
  }
  const bindingErrors: string[] = [];
  const validatedBinding = validateCanvasLinkedViewMetadata(
    {
      schemaVersion: 1,
      mode: decoded.metadata.mode,
      binding: record.binding,
    },
    "binding",
    bindingErrors,
  );
  if (validatedBinding === null) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Invalid projection binding: ${bindingErrors[0] ?? "validation failed"}`,
      channel,
    );
  }
  const binding = validatedBinding.binding;
  const expected = decoded.metadata.binding;
  if (
    binding.pluginId !== pluginId ||
    binding.viewerId !== viewerId ||
    binding.pluginId !== expected.pluginId ||
    binding.viewerId !== expected.viewerId ||
    binding.sourceRefId !== expected.sourceRefId ||
    binding.relativePath !== expected.relativePath ||
    binding.sourceSha256 !== expected.sourceSha256 ||
    JSON.stringify(binding.params) !== JSON.stringify(expected.params)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Projection binding does not match attached linked-view metadata.",
      channel,
    );
  }
  let warnings: readonly string[] | undefined;
  if (record.warnings !== undefined) {
    if (
      !Array.isArray(record.warnings) ||
      record.warnings.length > 64 ||
      record.warnings.some(
        (item) =>
          typeof item !== "string" ||
          item.length === 0 ||
          item.length > 512 ||
          /[\u0000-\u001f\u007f]/.test(item) ||
          /<\s*\/?\s*(?:script|iframe|object|embed|style|link|meta)\b|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html/i.test(
            item,
          ),
      )
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "Projection warnings must be bounded safe strings.",
        channel,
      );
    }
    warnings = record.warnings as readonly string[];
  }
  return {
    pluginId,
    viewerId,
    binding,
    document: parsedDocument.document,
    ...(warnings !== undefined ? { warnings } : {}),
  };
}

function requireFiniteNumber(
  record: Record<string, unknown>,
  field: string,
  min: number,
  max: number,
  channel: string,
): number {
  const value = record[field];
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a finite number between ${min} and ${max}.`,
      channel,
    );
  }
  return value;
}

const MOTION_NODE_TYPE_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const MOTION_NODE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MOTION_EVENT_NAME_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/;
const MAX_MOTION_IPC_CONFIG_BYTES = 262_144;
const MAX_MOTION_IPC_OUTPUT_BYTES = 2_097_152;

function validateMotionSafeJson(
  value: unknown,
  field: string,
  channel: string,
  depth = 0,
): void {
  if (depth > 16) {
    throw new IpcProtocolError(
      "LIMIT_EXCEEDED",
      `${field} exceeds maximum JSON nesting depth (16).`,
      channel,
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
    if (value.length > 131_072) {
      throw new IpcProtocolError(
        "LIMIT_EXCEEDED",
        `${field} string exceeds maximum length.`,
        channel,
      );
    }
    assertNoControlOrNul(value, field, channel, "multiline");
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 4096) {
      throw new IpcProtocolError(
        "LIMIT_EXCEEDED",
        `${field} array exceeds maximum length (4096).`,
        channel,
      );
    }
    for (let index = 0; index < value.length; index += 1) {
      validateMotionSafeJson(
        value[index],
        `${field}[${index}]`,
        channel,
        depth + 1,
      );
    }
    return;
  }
  if (typeof value !== "object" || value === null) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} contains a non-JSON value.`,
      channel,
    );
  }
  const record = value as Record<string, unknown>;
  const entries = Object.entries(record);
  if (entries.length > 4096) {
    throw new IpcProtocolError(
      "LIMIT_EXCEEDED",
      `${field} object exceeds maximum entries (4096).`,
      channel,
    );
  }
  for (const [key, child] of entries) {
    if (key.length === 0 || key.length > 128 || FORBIDDEN_PROTO_KEYS.has(key)) {
      throw new IpcProtocolError(
        "PROTOTYPE_POLLUTION_REJECTED",
        `${field} contains forbidden key "${key}".`,
        channel,
      );
    }
    assertNoControlOrNul(key, `${field} key`, channel);
    validateMotionSafeJson(child, `${field}.${key}`, channel, depth + 1);
  }
}

function validateMotionPayloadSize(
  value: unknown,
  field: string,
  maxBytes: number,
  channel: string,
): void {
  let bytes: number;
  try {
    bytes = Buffer.byteLength(JSON.stringify(value), "utf8");
  } catch {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} is not JSON-serializable.`,
      channel,
    );
  }
  if (bytes > maxBytes) {
    throw new IpcProtocolError(
      "LIMIT_EXCEEDED",
      `${field} exceeds ${maxBytes} bytes.`,
      channel,
    );
  }
}

/**
 * Validates payload for `kveria:plugin:readCanvasNodeRenderer`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PluginReadCanvasNodeRendererRequest`.
 * @throws {IpcProtocolError} If `pluginId`, `nodeType`, or `typeVersion` is invalid.
 */
export function validatePluginReadCanvasNodeRendererRequest(
  payload: unknown,
): PluginReadCanvasNodeRendererRequest {
  const channel = IPC_CHANNELS.pluginReadCanvasNodeRenderer;
  const record = assertPlainObject(payload, channel);
  const pluginId = requirePluginId(record, channel);
  const nodeType = requireScopedIdentifier(
    record,
    "nodeType",
    /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/,
    channel,
  );
  const typeVersion = requireBoundedInt(
    record,
    "typeVersion",
    1,
    100_000,
    channel,
  );
  return { pluginId, nodeType, typeVersion };
}

/**
 * Validates payload for `kveria:plugin:invokeMotionNode`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PluginInvokeMotionNodeRequest`.
 * @throws {IpcProtocolError} On invalid ids, bounds, or unsafe JSON payloads.
 */
export function validatePluginInvokeMotionNodeRequest(
  payload: unknown,
): PluginInvokeMotionNodeRequest {
  const channel = IPC_CHANNELS.pluginInvokeMotionNode;
  const record = assertPlainObject(payload, channel);
  const pluginId = requirePluginId(record, channel);
  const nodeType = requireScopedIdentifier(
    record,
    "nodeType",
    MOTION_NODE_TYPE_RE,
    channel,
  );
  const typeVersion = requireBoundedInt(
    record,
    "typeVersion",
    1,
    100_000,
    channel,
  );
  const modeRaw = record.mode;
  if (
    modeRaw !== undefined &&
    modeRaw !== "generator" &&
    modeRaw !== "behavior"
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      'mode must be "generator" or "behavior".',
      channel,
    );
  }
  const nodeId = requireScopedIdentifier(
    record,
    "nodeId",
    MOTION_NODE_ID_RE,
    channel,
  );
  const timeMs = requireFiniteNumber(record, "timeMs", 0, 3_600_000, channel);
  const frame = requireBoundedInt(record, "frame", 0, 100_000_000, channel);
  const fps = requireBoundedInt(record, "fps", 1, 120, channel);
  const durationMs = requireFiniteNumber(
    record,
    "durationMs",
    0,
    3_600_000,
    channel,
  );
  const seed = optionalBoundedInt(
    record,
    "seed",
    0,
    Number.MAX_SAFE_INTEGER,
    channel,
  );
  let config: Record<string, unknown> | undefined;
  if (record.config !== undefined) {
    config = assertPlainObject(record.config, channel);
    validateMotionSafeJson(config, "config", channel);
    validateMotionPayloadSize(
      config,
      "config",
      MAX_MOTION_IPC_CONFIG_BYTES,
      channel,
    );
  }
  const dtMs =
    record.dtMs === undefined
      ? undefined
      : requireFiniteNumber(record, "dtMs", 0, 60_000, channel);
  const actor =
    record.actor === undefined
      ? undefined
      : assertPlainObject(record.actor, channel);
  if (actor !== undefined) {
    validateMotionSafeJson(actor, "actor", channel);
  }
  const world =
    record.world === undefined
      ? undefined
      : assertPlainObject(record.world, channel);
  if (world !== undefined) {
    validateMotionSafeJson(world, "world", channel);
  }
  let events: readonly unknown[] | undefined;
  if (record.events !== undefined) {
    if (!Array.isArray(record.events) || record.events.length > 64) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "events must be an array of at most 64 entries.",
        channel,
      );
    }
    validateMotionSafeJson(record.events, "events", channel);
    events = record.events;
  }
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const sessionId = optionalNonEmptyString(record, "sessionId", channel);
  const sourceRefId = optionalNonEmptyString(record, "sourceRefId", channel);
  let approvedCapabilities: readonly string[] | undefined;
  if (record.approvedCapabilities !== undefined) {
    if (
      !Array.isArray(record.approvedCapabilities) ||
      record.approvedCapabilities.length > 32 ||
      !record.approvedCapabilities.every(
        (item) => typeof item === "string" && item.length <= 64,
      )
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "approvedCapabilities must be an array of at most 32 strings.",
        channel,
      );
    }
    approvedCapabilities = record.approvedCapabilities as readonly string[];
  }
  const timeoutMs = optionalBoundedInt(
    record,
    "timeoutMs",
    10,
    30_000,
    channel,
  );
  return {
    pluginId,
    nodeType,
    typeVersion,
    ...(modeRaw !== undefined ? { mode: modeRaw } : {}),
    nodeId,
    timeMs,
    frame,
    fps,
    durationMs,
    ...(seed !== undefined ? { seed } : {}),
    ...(config !== undefined ? { config } : {}),
    ...(dtMs !== undefined ? { dtMs } : {}),
    ...(actor !== undefined ? { actor } : {}),
    ...(world !== undefined ? { world } : {}),
    ...(events !== undefined ? { events } : {}),
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(approvedCapabilities !== undefined ? { approvedCapabilities } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  };
}

/**
 * Validates and bounds a plugin motion node result before returning it to the
 * sandboxed renderer process.
 *
 * @param payload Raw bridge response.
 * @returns Validated `PluginInvokeMotionNodeResult`.
 * @throws {IpcProtocolError} On malformed or oversized responses.
 */
export function validatePluginInvokeMotionNodeResult(
  payload: unknown,
): PluginInvokeMotionNodeResult {
  const channel = IPC_CHANNELS.pluginInvokeMotionNode;
  const record = assertPlainObject(payload, channel);
  validateMotionSafeJson(record, "result", channel);
  validateMotionPayloadSize(
    record,
    "result",
    MAX_MOTION_IPC_OUTPUT_BYTES,
    channel,
  );
  const allowedKeys = new Set([
    "output",
    "usage",
    "state",
    "action",
    "actions",
    "events",
  ]);
  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Plugin motion result contains unsupported field "${key}".`,
        channel,
      );
    }
  }
  if (record.usage !== undefined) {
    assertPlainObject(record.usage, channel);
  }
  if (record.output !== undefined) {
    const output = record.output;
    if (
      typeof output !== "object" ||
      output === null ||
      Array.isArray(output)
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "Plugin motion result output must be a plain object.",
        channel,
      );
    }
    const outputRec = output as Record<string, unknown>;
    for (const key of ["nodes", "edges", "strokes"]) {
      if (!Array.isArray(outputRec[key])) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `Plugin motion result output.${key} must be an array.`,
          channel,
        );
      }
    }
    if (outputRec.tracks !== undefined && !Array.isArray(outputRec.tracks)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "Plugin motion result output.tracks must be an array.",
        channel,
      );
    }
  }
  if (record.state !== undefined) {
    assertPlainObject(record.state, channel);
  }
  if (record.action !== undefined) {
    assertPlainObject(record.action, channel);
  }
  if (record.actions !== undefined) {
    if (!Array.isArray(record.actions) || record.actions.length > 64) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "Plugin motion result actions must be an array of at most 64 entries.",
        channel,
      );
    }
    for (const action of record.actions) {
      assertPlainObject(action, channel);
    }
  }
  if (record.events !== undefined) {
    if (!Array.isArray(record.events) || record.events.length > 64) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "Plugin motion result events must be an array of at most 64 entries.",
        channel,
      );
    }
    for (const event of record.events) {
      if (typeof event !== "object" || event === null || Array.isArray(event)) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "Plugin motion result event must be a plain object.",
          channel,
        );
      }
      const eventRec = event as Record<string, unknown>;
      if (
        typeof eventRec.name !== "string" ||
        !MOTION_EVENT_NAME_RE.test(eventRec.name)
      ) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "Plugin motion result event.name must be a safe token.",
          channel,
        );
      }
    }
  }
  return record as unknown as PluginInvokeMotionNodeResult;
}

function requirePtySessionId(
  record: Record<string, unknown>,
  channel: string,
): string {
  const sessionId = requireNonEmptyString(record, "sessionId", channel);
  if (!PTY_SESSION_ID_RE.test(sessionId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid sessionId: "${sessionId}".`,
      channel,
    );
  }
  return sessionId;
}

function requireBoundedInt(
  record: Record<string, unknown>,
  field: string,
  min: number,
  max: number,
  channel: string,
): number {
  const value = record[field];
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be an integer between ${min} and ${max}.`,
      channel,
    );
  }
  return value;
}

function validatePtyCommandText(rawCommand: string, channel: string): string {
  if (PTY_SHELL_METACHAR_PATTERN.test(rawCommand)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "command must not contain shell metacharacters or control bytes.",
      channel,
    );
  }
  const segments = rawCommand.split(/[\\/]+/);
  const baseName = (segments[segments.length - 1] ?? rawCommand).toLowerCase();
  if (PTY_DISALLOWED_RUNNERS.has(baseName)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `On-the-fly runner "${baseName}" is forbidden for PTY sessions.`,
      channel,
    );
  }
  return rawCommand;
}

/**
 * Validates payload for `kveria:pty:open`, enforcing safe command syntax,
 * forbidden on-the-fly runner rejection, and bounded terminal dimensions.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PtyOpenRequest`.
 * @throws {IpcProtocolError} If command, args, cwd, cols, or rows are invalid.
 */
export function validatePtyOpenRequest(payload: unknown): PtyOpenRequest {
  const channel = IPC_CHANNELS.ptyOpen;
  const record = assertPlainObject(payload, channel);
  const command = validatePtyCommandText(
    requireNonEmptyString(record, "command", channel),
    channel,
  );

  let args: string[] | undefined;
  if (record.args !== undefined) {
    if (!Array.isArray(record.args) || record.args.length > PTY_MAX_ARGS) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `args must be an array of at most ${PTY_MAX_ARGS} strings.`,
        channel,
      );
    }
    const rawArgs: unknown[] = record.args;
    args = [];
    for (let i = 0; i < rawArgs.length; i += 1) {
      const item: unknown = rawArgs[i];
      if (typeof item !== "string") {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `args[${i}] must be a string.`,
          channel,
        );
      }
      assertNoControlOrNul(item, `args[${i}]`, channel);
      if (PTY_SHELL_METACHAR_PATTERN.test(item)) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `args[${i}] must not contain shell metacharacters.`,
          channel,
        );
      }
      args.push(item);
    }
  }

  const cwd = optionalNonEmptyString(record, "cwd", channel);
  const cols = optionalBoundedInt(record, "cols", 20, 400, channel);
  const rows = optionalBoundedInt(record, "rows", 5, 120, channel);
  const title = optionalNonEmptyString(record, "title", channel);

  return {
    command,
    ...(args !== undefined ? { args } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
    ...(cols !== undefined ? { cols } : {}),
    ...(rows !== undefined ? { rows } : {}),
    ...(title !== undefined ? { title } : {}),
  };
}

/**
 * Validates payload for `kveria:pty:write`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PtyWriteRequest`.
 * @throws {IpcProtocolError} If `sessionId` or `data` is invalid or oversized.
 */
export function validatePtyWriteRequest(payload: unknown): PtyWriteRequest {
  const channel = IPC_CHANNELS.ptyWrite;
  const record = assertPlainObject(payload, channel);
  const sessionId = requirePtySessionId(record, channel);
  const data = record.data;
  if (typeof data !== "string" || data.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "data must be a non-empty string.",
      channel,
    );
  }
  assertNoControlOrNul(data, "data", channel, "nul-only");
  if (data.length > PTY_MAX_WRITE_BYTES) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `data exceeds maximum chunk length (${PTY_MAX_WRITE_BYTES} characters).`,
      channel,
    );
  }
  return { sessionId, data };
}

/**
 * Validates payload for `kveria:pty:resize`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PtyResizeRequest`.
 * @throws {IpcProtocolError} If `sessionId`, `cols`, or `rows` is out of bounds.
 */
export function validatePtyResizeRequest(payload: unknown): PtyResizeRequest {
  const channel = IPC_CHANNELS.ptyResize;
  const record = assertPlainObject(payload, channel);
  const sessionId = requirePtySessionId(record, channel);
  const cols = requireBoundedInt(record, "cols", 20, 400, channel);
  const rows = requireBoundedInt(record, "rows", 5, 120, channel);
  return { sessionId, cols, rows };
}

/**
 * Validates payload for `kveria:pty:close`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PtyCloseRequest`.
 * @throws {IpcProtocolError} If `sessionId` is missing or malformed.
 */
export function validatePtyCloseRequest(payload: unknown): PtyCloseRequest {
  const channel = IPC_CHANNELS.ptyClose;
  const record = assertPlainObject(payload, channel);
  const sessionId = requirePtySessionId(record, channel);
  return { sessionId };
}

function optionalFiniteNumber(
  record: Record<string, unknown>,
  field: string,
  min: number,
  max: number,
  channel: string,
): number | undefined {
  const value = record[field];
  if (value === undefined) {
    return undefined;
  }
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a finite number between ${min} and ${max}.`,
      channel,
    );
  }
  return value;
}

function validateSafeSingleSegmentName(
  raw: string,
  field: string,
  channel: string,
): string {
  if (
    raw === "." ||
    raw === ".." ||
    raw.includes("/") ||
    raw.includes("\\") ||
    raw.includes("..") ||
    WINDOWS_ILLEGAL_SEGMENT_CHARS_RE.test(raw)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a single path segment without slashes, '..', or reserved characters.`,
      channel,
    );
  }
  return raw;
}

function optionalVaultPlacement(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): VaultNewFilePlacement | undefined {
  const value = optionalNonEmptyString(record, field, channel);
  if (value === undefined) {
    return undefined;
  }
  if (!VALID_NEW_FILE_PLACEMENTS.has(value)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported ${field}: "${value}".`,
      channel,
    );
  }
  return value as VaultNewFilePlacement;
}

function optionalCreationViewKind(
  record: Record<string, unknown>,
  channel: string,
): VaultCreationViewKind | undefined {
  const value = optionalNonEmptyString(record, "viewKind", channel);
  if (value === undefined) {
    return undefined;
  }
  if (!VALID_CREATION_VIEW_KINDS.has(value)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported viewKind: "${value}".`,
      channel,
    );
  }
  return value as VaultCreationViewKind;
}

function optionalConfinedAbsolutePath(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): string | undefined {
  const value = optionalNonEmptyString(record, field, channel);
  if (
    value !== undefined &&
    (!isAbsolute(value) || hasParentTraversalSegment(value))
  ) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `${field} must be an absolute path without '..' traversal: "${value}".`,
      channel,
    );
  }
  return value;
}

/**
 * Validates payload for `kveria:dialog:openPath`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `DialogOpenPathRequest`.
 * @throws {IpcProtocolError} If mode or optional path fields are invalid.
 */
export function validateDialogOpenPathRequest(
  payload: unknown,
): DialogOpenPathRequest {
  const channel = IPC_CHANNELS.dialogOpenPath;
  const record = assertPlainObject(payload, channel);
  const mode = requireNonEmptyString(record, "mode", channel);
  if (!VALID_DIALOG_MODES.has(mode)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported dialog mode: "${mode}".`,
      channel,
    );
  }
  const title = optionalNonEmptyString(record, "title", channel);
  const defaultPath = optionalNonEmptyString(record, "defaultPath", channel);
  if (defaultPath !== undefined && hasParentTraversalSegment(defaultPath)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "defaultPath must not contain '..' traversal segments.",
      channel,
    );
  }
  const allowMultiple = optionalBoolean(record, "allowMultiple", channel);

  return {
    mode: mode as DialogOpenMode,
    ...(title !== undefined ? { title } : {}),
    ...(defaultPath !== undefined ? { defaultPath } : {}),
    ...(allowMultiple !== undefined ? { allowMultiple } : {}),
  };
}

/**
 * Validates payload for `kveria:profile:get`.
 *
 * @param payload Raw IPC request payload (`undefined` or `{ profileId? }`).
 * @returns Validated `ProfileGetRequest`.
 * @throws {IpcProtocolError} If `profileId` is invalid or payload is polluted.
 */
export function validateProfileGetRequest(payload: unknown): ProfileGetRequest {
  const channel = IPC_CHANNELS.profileGet;
  if (payload === undefined) {
    return {};
  }
  const record = assertPlainObject(payload, channel);
  const profileId = optionalNonEmptyString(record, "profileId", channel);
  if (profileId !== undefined && !VAULT_ID_RE.test(profileId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid profileId: "${profileId}".`,
      channel,
    );
  }
  return {
    ...(profileId !== undefined ? { profileId } : {}),
  };
}

/**
 * Validates partial appearance customization updates inside `kveria:profile:update`.
 *
 * @param raw Raw `appearance` object.
 * @param channel Originating IPC channel.
 * @returns Validated `Partial<ProfileAppearanceConfig>`.
 * @throws {IpcProtocolError} On out-of-range metrics or invalid enum values.
 */
function validateAppearanceUpdate(
  raw: unknown,
  channel: string,
): Partial<ProfileAppearanceConfig> {
  const rec = assertPlainObject(raw, channel);
  const result: {
    accentSeed?: AccentSeedId;
    uiFontFamily?: string;
    uiFontSizePx?: number;
    editorFontFamily?: string;
    editorFontSizePx?: number;
    editorLineHeight?: number;
    monoFontFamily?: string;
    monoFontSizePx?: number;
    readableLineWidth?: LineWidthMode;
    density?: InterfaceDensity;
    cornerStyle?: CornerStyle;
    motionSpeed?: MotionSpeedMode;
    graph?: GraphCanvasConfigPatch;
    canvas?: CanvasSurfaceConfigPatch;
    themeId?: string;
  } = {};

  if (rec.accentSeed !== undefined) {
    const seed = requireNonEmptyString(rec, "accentSeed", channel);
    if (!isValidAccentSeed(seed)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported accentSeed: "${seed}".`,
        channel,
      );
    }
    result.accentSeed = normalizeAccentSeed(seed);
  }
  const uiFontFamily = optionalNonEmptyString(rec, "uiFontFamily", channel);
  if (uiFontFamily !== undefined) {
    result.uiFontFamily = uiFontFamily;
  }
  const uiFontSizePx = optionalBoundedInt(rec, "uiFontSizePx", 10, 32, channel);
  if (uiFontSizePx !== undefined) {
    result.uiFontSizePx = uiFontSizePx;
  }
  const editorFontFamily = optionalNonEmptyString(
    rec,
    "editorFontFamily",
    channel,
  );
  if (editorFontFamily !== undefined) {
    result.editorFontFamily = editorFontFamily;
  }
  const editorFontSizePx = optionalBoundedInt(
    rec,
    "editorFontSizePx",
    10,
    36,
    channel,
  );
  if (editorFontSizePx !== undefined) {
    result.editorFontSizePx = editorFontSizePx;
  }
  const editorLineHeight = optionalFiniteNumber(
    rec,
    "editorLineHeight",
    1.0,
    3.0,
    channel,
  );
  if (editorLineHeight !== undefined) {
    result.editorLineHeight = editorLineHeight;
  }
  const monoFontFamily = optionalNonEmptyString(rec, "monoFontFamily", channel);
  if (monoFontFamily !== undefined) {
    result.monoFontFamily = monoFontFamily;
  }
  const monoFontSizePx = optionalBoundedInt(
    rec,
    "monoFontSizePx",
    10,
    32,
    channel,
  );
  if (monoFontSizePx !== undefined) {
    result.monoFontSizePx = monoFontSizePx;
  }
  if (rec.readableLineWidth !== undefined) {
    const lw = requireNonEmptyString(rec, "readableLineWidth", channel);
    if (!VALID_LINE_WIDTHS.has(lw)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported readableLineWidth: "${lw}".`,
        channel,
      );
    }
    result.readableLineWidth = lw as LineWidthMode;
  }
  if (rec.density !== undefined) {
    const density = requireNonEmptyString(rec, "density", channel);
    if (!VALID_DENSITIES.has(density)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported density: "${density}".`,
        channel,
      );
    }
    result.density = density as InterfaceDensity;
  }
  if (rec.cornerStyle !== undefined) {
    const corner = requireNonEmptyString(rec, "cornerStyle", channel);
    if (!VALID_CORNER_STYLES.has(corner)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported cornerStyle: "${corner}".`,
        channel,
      );
    }
    result.cornerStyle = corner as CornerStyle;
  }
  if (rec.motionSpeed !== undefined) {
    const motion = requireNonEmptyString(rec, "motionSpeed", channel);
    if (!VALID_MOTION_SPEEDS.has(motion)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported motionSpeed: "${motion}".`,
        channel,
      );
    }
    result.motionSpeed = motion as MotionSpeedMode;
  }
  if (rec.graph !== undefined) {
    const graphResult = validateGraphCanvasConfigPatch(rec.graph);
    if (!graphResult.valid) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Invalid graph appearance configuration: ${graphResult.errors.join("; ")}`,
        channel,
      );
    }
    result.graph = graphResult.value;
  }
  if (rec.canvas !== undefined) {
    const canvasResult = validateCanvasSurfaceConfigPatch(rec.canvas);
    if (!canvasResult.valid) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Invalid canvas appearance configuration: ${canvasResult.errors.join("; ")}`,
        channel,
      );
    }
    result.canvas = canvasResult.value;
  }
  if (rec.themeId !== undefined) {
    const rawThemeSelection: unknown = rec.themeId;
    if (
      typeof rawThemeSelection !== "string" ||
      rawThemeSelection.length > 256
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "appearance.themeId must be a bounded plugin theme selection string.",
        channel,
      );
    }
    const themeSelection: string = rawThemeSelection;
    if (
      themeSelection.length > 0 &&
      !isPluginThemeSelectionId(themeSelection)
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Invalid plugin theme selection id: "${themeSelection.slice(0, 80)}".`,
        channel,
      );
    }
    result.themeId = themeSelection;
  }
  return result;
}

/**
 * Validates the active plugin theme descriptors returned inside a
 * `kveria:plugin:getContributions` catalog, enforcing closed descriptor schema,
 * canonical color/contrast rules, duplicate rejection, and `ui:theme` grants.
 *
 * Time Complexity: O(T * K), where T is active theme entries and K fixed tokens.
 * Space Complexity: O(T * K).
 *
 * @param catalog Active plugin contributions catalog from the host.
 * @returns Sanitized catalog with validated theme descriptors.
 * @throws {IpcProtocolError} If the theme list or any descriptor is invalid.
 */
export function validatePluginThemeCatalog(
  catalog: ActivePluginContributionsCatalog,
): ActivePluginContributionsCatalog {
  const channel = IPC_CHANNELS.pluginGetContributions;
  const rawThemes: unknown = (
    catalog as unknown as { readonly themes?: unknown }
  ).themes;
  if (rawThemes === undefined) {
    return { ...catalog, themes: [] };
  }
  if (!Array.isArray(rawThemes)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Plugin theme contributions catalog must be an array.",
      channel,
    );
  }
  if (rawThemes.length > 1024) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Plugin theme contributions catalog exceeds maximum entry count.",
      channel,
    );
  }
  const seen = new Set<string>();
  const themes: ActivePluginThemeEntry[] = [];
  for (let index = 0; index < rawThemes.length; index += 1) {
    const item: unknown = rawThemes[index];
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Plugin theme catalog entry ${index} must be an object.`,
        channel,
      );
    }
    const record = item as Record<string, unknown>;
    const pluginId = record.pluginId;
    const pluginName = record.pluginName;
    const pluginVersion = record.pluginVersion;
    const runtime = record.runtime;
    const grantedCapabilities = record.grantedCapabilities;
    const allowedSourceRefIds = record.allowedSourceRefIds;
    if (
      typeof pluginId !== "string" ||
      !/^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/.test(pluginId) ||
      typeof pluginName !== "string" ||
      pluginName.length === 0 ||
      pluginName.length > 256 ||
      typeof pluginVersion !== "string" ||
      pluginVersion.length === 0 ||
      pluginVersion.length > 64 ||
      (runtime !== "js-utility" &&
        runtime !== "wasm" &&
        runtime !== "sidecar" &&
        runtime !== "remote") ||
      !Array.isArray(grantedCapabilities) ||
      !grantedCapabilities.every((cap) => typeof cap === "string") ||
      !grantedCapabilities.includes("ui:theme")
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Plugin theme catalog entry ${index} has invalid metadata or lacks ui:theme grant.`,
        channel,
      );
    }
    if (
      allowedSourceRefIds !== undefined &&
      (!Array.isArray(allowedSourceRefIds) ||
        !allowedSourceRefIds.every((id) => typeof id === "string"))
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Plugin theme catalog entry ${index} has invalid allowedSourceRefIds.`,
        channel,
      );
    }
    let theme;
    try {
      theme = validatePluginHostThemeContribution(
        record.theme,
        `themes[${index}].theme`,
      );
    } catch (error: unknown) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Invalid plugin theme descriptor: ${error instanceof Error ? error.message : "unknown error"}`,
        channel,
      );
    }
    const key = `${pluginId}:${theme.id}`;
    if (seen.has(key)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Duplicate plugin theme descriptor "${key}".`,
        channel,
      );
    }
    seen.add(key);
    themes.push({
      pluginId,
      pluginName,
      pluginVersion,
      runtime,
      theme,
      grantedCapabilities,
      ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
    });
  }
  return { ...catalog, themes };
}

/**
 * Validates the active plugin Canvas node descriptors returned inside a
 * `kveria:plugin:getContributions` catalog, enforcing bounded metadata,
 * canonical manifest contribution validation, `ui:panel` grants, reserved type
 * rejection and duplicate detection per plugin.
 *
 * Time Complexity: O(N * F), where N is active Canvas nodes and F schema fields.
 * Space Complexity: O(N * F) for normalized contributions.
 *
 * @param catalog Active plugin contributions catalog from the host.
 * @returns Sanitized catalog with validated Canvas node descriptors.
 * @throws {IpcProtocolError} If the Canvas node list or any descriptor is invalid.
 */
export function validatePluginCanvasNodeCatalog(
  catalog: ActivePluginContributionsCatalog,
): ActivePluginContributionsCatalog {
  const channel = IPC_CHANNELS.pluginGetContributions;
  const rawNodes: unknown = (
    catalog as unknown as { readonly canvasNodes?: unknown }
  ).canvasNodes;
  if (rawNodes === undefined) {
    return { ...catalog, canvasNodes: [] };
  }
  if (!Array.isArray(rawNodes)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Plugin Canvas node contributions catalog must be an array.",
      channel,
    );
  }
  if (rawNodes.length > 1024) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Plugin Canvas node contributions catalog exceeds maximum entry count.",
      channel,
    );
  }
  const seen = new Set<string>();
  const canvasNodes: ActivePluginCanvasNodeEntry[] = [];
  for (let index = 0; index < rawNodes.length; index += 1) {
    const item: unknown = rawNodes[index];
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Plugin Canvas node catalog entry ${index} must be an object.`,
        channel,
      );
    }
    const record = item as Record<string, unknown>;
    const pluginId = record.pluginId;
    const pluginName = record.pluginName;
    const pluginVersion = record.pluginVersion;
    const runtime = record.runtime;
    const grantedCapabilities = record.grantedCapabilities;
    const allowedSourceRefIds = record.allowedSourceRefIds;
    if (
      typeof pluginId !== "string" ||
      !/^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/.test(pluginId) ||
      typeof pluginName !== "string" ||
      pluginName.length === 0 ||
      pluginName.length > 256 ||
      typeof pluginVersion !== "string" ||
      pluginVersion.length === 0 ||
      pluginVersion.length > 64 ||
      (runtime !== "js-utility" &&
        runtime !== "wasm" &&
        runtime !== "sidecar" &&
        runtime !== "remote") ||
      !Array.isArray(grantedCapabilities) ||
      !grantedCapabilities.every((cap) => typeof cap === "string") ||
      !grantedCapabilities.includes("ui:panel")
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Plugin Canvas node catalog entry ${index} has invalid metadata or lacks ui:panel grant.`,
        channel,
      );
    }
    if (
      allowedSourceRefIds !== undefined &&
      (!Array.isArray(allowedSourceRefIds) ||
        !allowedSourceRefIds.every((id) => typeof id === "string"))
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Plugin Canvas node catalog entry ${index} has invalid allowedSourceRefIds.`,
        channel,
      );
    }
    let node;
    try {
      const parsed = parseCanvasNodesField([record.node], "contributes");
      if (parsed === undefined || parsed.length !== 1) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          "Canvas node contribution is missing.",
        );
      }
      node = parsed[0]!;
    } catch (error: unknown) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Invalid plugin Canvas node contribution: ${error instanceof Error ? error.message : "unknown error"}`,
        channel,
      );
    }
    const key = `${pluginId}:${node.type}@${node.typeVersion}`;
    if (seen.has(key)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Duplicate plugin Canvas node descriptor "${key}".`,
        channel,
      );
    }
    seen.add(key);
    canvasNodes.push({
      pluginId,
      pluginName,
      pluginVersion,
      runtime,
      node,
      grantedCapabilities,
      ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
    });
  }
  return { ...catalog, canvasNodes };
}

function validateEditorBehaviorUpdate(
  raw: unknown,
  channel: string,
): Partial<ProfileEditorBehaviorConfig> {
  const rec = assertPlainObject(raw, channel);
  const autoSave = optionalBoolean(rec, "autoSave", channel);
  const spellcheck = optionalBoolean(rec, "spellcheck", channel);
  const showLineNumbers = optionalBoolean(rec, "showLineNumbers", channel);
  const showInlineTitle = optionalBoolean(rec, "showInlineTitle", channel);
  const tabSize = optionalBoundedInt(rec, "tabSize", 1, 8, channel);
  const autoPairBrackets = optionalBoolean(rec, "autoPairBrackets", channel);

  let defaultViewMode: EditorDefaultViewMode | undefined;
  if (rec.defaultViewMode !== undefined) {
    const mode = requireNonEmptyString(rec, "defaultViewMode", channel);
    if (!VALID_VIEW_MODES.has(mode)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported defaultViewMode: "${mode}".`,
        channel,
      );
    }
    defaultViewMode = mode as EditorDefaultViewMode;
  }

  return {
    ...(autoSave !== undefined ? { autoSave } : {}),
    ...(spellcheck !== undefined ? { spellcheck } : {}),
    ...(showLineNumbers !== undefined ? { showLineNumbers } : {}),
    ...(showInlineTitle !== undefined ? { showInlineTitle } : {}),
    ...(tabSize !== undefined ? { tabSize } : {}),
    ...(autoPairBrackets !== undefined ? { autoPairBrackets } : {}),
    ...(defaultViewMode !== undefined ? { defaultViewMode } : {}),
  };
}

function assertNoUnsafeMarkupOrUrl(
  raw: string,
  field: string,
  channel: string,
): void {
  const lower = raw.toLowerCase();
  if (
    lower.includes("<svg") ||
    lower.includes("javascript:") ||
    lower.includes("data:image/svg")
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} contains disallowed SVG or script URL content.`,
      channel,
    );
  }
}

function validateProfileAvatar(
  raw: unknown,
  channel: string,
): ProfileAvatarConfig {
  const rec = assertPlainObject(raw, channel);
  const kind = requireNonEmptyString(rec, "kind", channel);
  if (kind !== "initials" && kind !== "emoji" && kind !== "image") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported avatar.kind: "${kind}".`,
      channel,
    );
  }
  const value = requireNonEmptyString(rec, "value", channel);
  assertNoUnsafeMarkupOrUrl(value, "avatar.value", channel);

  if (kind === "image") {
    if (!isSafeRasterImageDataUrl(value)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "avatar.value must be a bounded PNG, JPEG, WEBP, or GIF base64 data URL (<= 256 KB).",
        channel,
      );
    }
  } else if (kind === "emoji") {
    if (value.length > 32) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "avatar.value emoji must not exceed 32 characters.",
        channel,
      );
    }
  } else if (value.length > 4) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "avatar.value initials must not exceed 4 characters.",
      channel,
    );
  }

  let accentSeed: AccentSeedId | undefined;
  if (rec.accentSeed !== undefined) {
    const seed = requireNonEmptyString(rec, "accentSeed", channel);
    if (!isValidAccentSeed(seed)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported avatar.accentSeed: "${seed}".`,
        channel,
      );
    }
    accentSeed = normalizeAccentSeed(seed);
  }

  return {
    kind,
    value,
    ...(accentSeed !== undefined ? { accentSeed } : {}),
  };
}

function validateItemCustomizations(
  raw: unknown,
  channel: string,
): Readonly<Record<string, VaultItemCustomization>> {
  const rec = assertPlainObject(raw, channel);
  const entries = Object.entries(rec);
  if (entries.length > 2048) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "itemCustomizations exceeds maximum entry limit (2048).",
      channel,
    );
  }
  const out: Record<string, VaultItemCustomization> = {};
  for (const [rawKey, rawVal] of entries) {
    assertNoControlOrNul(rawKey, "itemCustomizations key", channel);
    const key = rawKey.trim();
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      throw new IpcProtocolError(
        "PROTOTYPE_POLLUTION_REJECTED",
        `Forbidden key "${key}" rejected in itemCustomizations.`,
        channel,
      );
    }
    if (key.length === 0) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "itemCustomizations key must be non-empty.",
        channel,
      );
    }
    const item = assertPlainObject(rawVal, channel);
    let iconKind: "emoji" | "image" | undefined;
    if (item.iconKind !== undefined) {
      const kind = requireNonEmptyString(item, "iconKind", channel);
      if (kind !== "emoji" && kind !== "image") {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `Unsupported itemCustomizations["${key}"].iconKind: "${kind}".`,
          channel,
        );
      }
      iconKind = kind;
    }

    let iconValue: string | undefined;
    if (item.iconValue !== undefined) {
      if (iconKind === undefined) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `itemCustomizations["${key}"].iconKind is required when iconValue is specified.`,
          channel,
        );
      }
      const val = requireNonEmptyString(item, "iconValue", channel);
      assertNoUnsafeMarkupOrUrl(
        val,
        `itemCustomizations["${key}"].iconValue`,
        channel,
      );
      if (iconKind === "image") {
        if (!isSafeRasterImageDataUrl(val)) {
          throw new IpcProtocolError(
            "INVALID_PAYLOAD",
            `itemCustomizations["${key}"].iconValue must be a bounded PNG/JPEG/WEBP/GIF base64 data URL.`,
            channel,
          );
        }
      } else {
        if (val.length > 32) {
          throw new IpcProtocolError(
            "INVALID_PAYLOAD",
            `itemCustomizations["${key}"].iconValue emoji must not exceed 32 characters.`,
            channel,
          );
        }
      }
      iconValue = val;
    } else if (iconKind !== undefined) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `itemCustomizations["${key}"].iconValue is required when iconKind is specified.`,
        channel,
      );
    }

    let colorToken: AccentSeedId | "default" | undefined;
    if (item.colorToken !== undefined) {
      const token = requireNonEmptyString(item, "colorToken", channel);
      if (token !== "default" && !isValidAccentSeed(token)) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `Unsupported itemCustomizations["${key}"].colorToken: "${token}".`,
          channel,
        );
      }
      colorToken = token === "default" ? "default" : normalizeAccentSeed(token);
    }

    out[key] = {
      ...(iconKind !== undefined ? { iconKind } : {}),
      ...(iconValue !== undefined ? { iconValue } : {}),
      ...(colorToken !== undefined ? { colorToken } : {}),
    };
  }
  return out;
}

function validateFileGroups(
  raw: unknown,
  channel: string,
): readonly VaultFileGroup[] {
  if (!Array.isArray(raw) || raw.length > 128) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "fileGroups must be an array of at most 128 groups.",
      channel,
    );
  }
  const seenIds = new Set<string>();
  const out: VaultFileGroup[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = assertPlainObject(raw[i], channel);
    const id = requireNonEmptyString(entry, "id", channel);
    if (!SAFE_GROUP_ID_RE.test(id)) {
      throw new IpcProtocolError(
        "INVALID_IDENTIFIER",
        `Invalid fileGroups[${i}].id: "${id}".`,
        channel,
      );
    }
    if (seenIds.has(id)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Duplicate fileGroups id: "${id}".`,
        channel,
      );
    }
    seenIds.add(id);

    const name = requireNonEmptyString(entry, "name", channel);
    assertNoUnsafeMarkupOrUrl(name, `fileGroups[${i}].name`, channel);
    if (name.length > 80) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `fileGroups[${i}].name must not exceed 80 characters.`,
        channel,
      );
    }

    const rawColorToken = requireNonEmptyString(entry, "colorToken", channel);
    if (!isValidAccentSeed(rawColorToken)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported fileGroups[${i}].colorToken: "${rawColorToken}".`,
        channel,
      );
    }
    const colorToken = normalizeAccentSeed(rawColorToken);

    let iconEmoji: string | undefined;
    if (entry.iconEmoji !== undefined) {
      const emoji = requireNonEmptyString(entry, "iconEmoji", channel);
      assertNoUnsafeMarkupOrUrl(emoji, `fileGroups[${i}].iconEmoji`, channel);
      if (emoji.length > 32) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `fileGroups[${i}].iconEmoji must not exceed 32 characters.`,
          channel,
        );
      }
      iconEmoji = emoji;
    }

    const collapsed = optionalBoolean(entry, "collapsed", channel);

    if (!Array.isArray(entry.memberPaths) || entry.memberPaths.length > 4096) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `fileGroups[${i}].memberPaths must be an array of at most 4096 paths.`,
        channel,
      );
    }
    const memberPaths: string[] = [];
    const seenPaths = new Set<string>();
    const rawMembers: unknown[] = entry.memberPaths;
    for (let j = 0; j < rawMembers.length; j += 1) {
      const mp = rawMembers[j];
      if (typeof mp !== "string") {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `fileGroups[${i}].memberPaths[${j}] must be a string.`,
          channel,
        );
      }
      assertNoControlOrNul(mp, `fileGroups[${i}].memberPaths[${j}]`, channel);
      const trimmedPath = mp.trim();
      if (trimmedPath.length === 0) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `fileGroups[${i}].memberPaths[${j}] must be non-empty.`,
          channel,
        );
      }
      assertNoUnsafeMarkupOrUrl(
        trimmedPath,
        `fileGroups[${i}].memberPaths[${j}]`,
        channel,
      );
      if (!seenPaths.has(trimmedPath)) {
        seenPaths.add(trimmedPath);
        memberPaths.push(trimmedPath);
      }
    }

    out.push({
      id,
      name,
      colorToken,
      ...(iconEmoji !== undefined ? { iconEmoji } : {}),
      ...(collapsed !== undefined ? { collapsed } : {}),
      memberPaths,
    });
  }
  return out;
}

/** Validation context controlling Air-Gapped provider destination enforcement. */
export interface AgentProviderValidationOptions {
  /** Whether the active profile has Air-Gapped mode enabled. */
  readonly airGapped?: boolean;
}

function assertProviderEndpointDestinationPolicy(options: {
  readonly baseUrl: string;
  readonly field: string;
  readonly channel: string;
  readonly airGapped?: boolean;
  readonly declaredKind?: AgentProviderKind;
}): void {
  let parsed: URL;
  try {
    parsed = new URL(options.baseUrl);
  } catch {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${options.field} must be a valid HTTP(S) URL.`,
      options.channel,
    );
  }
  const category = classifyOutboundHostname(parsed.hostname);
  const endpointValidation = validateProviderEndpointUrl(options.baseUrl);
  const tier = endpointValidation.ok ? endpointValidation.tier : "cloud";
  if (
    options.airGapped === true &&
    (options.declaredKind === "cloud" ||
      tier === "cloud" ||
      category !== "loopback")
  ) {
    throw new IpcProtocolError(
      "AIR_GAP_BLOCKED",
      `${options.field} destination is blocked while Air-Gapped mode is active.`,
      options.channel,
    );
  }
  if (category === "link-local") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${options.field} must not target a link-local, metadata, or unspecified destination.`,
      options.channel,
    );
  }
}

const PROFILE_PROVIDER_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;
const CREDENTIAL_KEY_REF_IPC_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const CREDENTIAL_HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/;
const MAX_CREDENTIAL_SECRET_CHARS = 16_384;
const PROFILE_PROVIDER_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  "id",
  "kind",
  "label",
  "modelId",
  "endpointUrl",
  "credentialKeyRef",
]);

function validateProfileProviderBinding(
  raw: unknown,
  index: number,
  channel: string,
): LlmProviderBinding {
  const rec = assertPlainObject(raw, channel);
  for (const key of Object.keys(rec)) {
    if (FORBIDDEN_CREDENTIAL_SECRET_KEY_RE.test(key)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `providers[${index}] must not contain raw secret field "${key}".`,
        channel,
      );
    }
    if (!PROFILE_PROVIDER_ALLOWED_KEYS.has(key)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `providers[${index}] contains unsupported field "${key}".`,
        channel,
      );
    }
  }
  const id = requireNonEmptyString(rec, "id", channel);
  if (!PROFILE_PROVIDER_ID_RE.test(id) || FORBIDDEN_PROTO_KEYS.has(id)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid providers[${index}].id: "${id}".`,
      channel,
    );
  }
  const kind = requireNonEmptyString(rec, "kind", channel);
  if (kind !== "builtin" && kind !== "plugin") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported providers[${index}].kind: "${kind}".`,
      channel,
    );
  }
  let label: string | undefined;
  if (rec.label !== undefined) {
    if (typeof rec.label !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `providers[${index}].label must be a string.`,
        channel,
      );
    }
    assertNoControlOrNul(rec.label, `providers[${index}].label`, channel);
    const trimmedLabel = rec.label.trim();
    if (trimmedLabel.length > 80) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `providers[${index}].label must not exceed 80 characters.`,
        channel,
      );
    }
    if (trimmedLabel.length > 0) {
      label = trimmedLabel;
    }
  }
  const modelId = requireNonEmptyString(rec, "modelId", channel);
  if (modelId.length > 128) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `providers[${index}].modelId must not exceed 128 characters.`,
      channel,
    );
  }
  const endpointUrl = requireNonEmptyString(rec, "endpointUrl", channel);
  if (endpointUrl.length > 2048) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `providers[${index}].endpointUrl must not exceed 2048 characters.`,
      channel,
    );
  }
  const endpointValidation = validateProviderEndpointUrl(endpointUrl);
  if (!endpointValidation.ok) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `providers[${index}].endpointUrl is invalid (${endpointValidation.code}).`,
      channel,
    );
  }
  assertProviderEndpointDestinationPolicy({
    baseUrl: endpointValidation.endpointUrl,
    field: `providers[${index}].endpointUrl`,
    channel,
  });
  let credentialKeyRef: string | undefined;
  if (rec.credentialKeyRef !== undefined) {
    if (typeof rec.credentialKeyRef !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `providers[${index}].credentialKeyRef must be a string.`,
        channel,
      );
    }
    assertNoControlOrNul(
      rec.credentialKeyRef,
      `providers[${index}].credentialKeyRef`,
      channel,
    );
    const trimmedRef = rec.credentialKeyRef.trim();
    if (trimmedRef.length > 0) {
      if (!CREDENTIAL_KEY_REF_IPC_RE.test(trimmedRef)) {
        throw new IpcProtocolError(
          "INVALID_IDENTIFIER",
          `Invalid providers[${index}].credentialKeyRef: "${trimmedRef}".`,
          channel,
        );
      }
      credentialKeyRef = trimmedRef;
    }
  }
  return {
    id,
    kind,
    ...(label !== undefined ? { label } : {}),
    modelId,
    endpointUrl: endpointValidation.endpointUrl,
    ...(credentialKeyRef !== undefined ? { credentialKeyRef } : {}),
  };
}

function validateProfileProviders(
  raw: unknown,
  channel: string,
): readonly LlmProviderBinding[] {
  if (!Array.isArray(raw) || raw.length > 64) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "providers must be an array of at most 64 provider bindings.",
      channel,
    );
  }
  const seenIds = new Set<string>();
  const out: LlmProviderBinding[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const binding = validateProfileProviderBinding(raw[i], i, channel);
    if (seenIds.has(binding.id)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Duplicate providers id: "${binding.id}".`,
        channel,
      );
    }
    seenIds.add(binding.id);
    out.push(binding);
  }
  return out;
}

/**
 * Validates payload for `kveria:credential:store`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `CredentialStoreRequest`.
 * @throws {IpcProtocolError} If keyRef, secret, metadata, or scheme is invalid.
 */
export function validateCredentialStoreRequest(
  payload: unknown,
): CredentialStoreRequest {
  const channel = IPC_CHANNELS.credentialStore;
  const record = assertPlainObject(payload, channel);
  const profileId = optionalNonEmptyString(record, "profileId", channel);
  if (profileId !== undefined && !VAULT_ID_RE.test(profileId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid credential profileId: "${profileId}".`,
      channel,
    );
  }
  const keyRef = requireNonEmptyString(record, "keyRef", channel);
  if (!CREDENTIAL_KEY_REF_IPC_RE.test(keyRef)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      "credential keyRef must match /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.",
      channel,
    );
  }
  if (typeof record.secret !== "string" || record.secret.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "credential secret must be a non-empty string.",
      channel,
    );
  }
  if (
    record.secret.length > MAX_CREDENTIAL_SECRET_CHARS ||
    /[\r\n\0]/.test(record.secret)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "credential secret must be a single-line value within 16384 characters.",
      channel,
    );
  }
  const providerId = optionalNonEmptyString(record, "providerId", channel);
  if (providerId !== undefined && providerId.length > 64) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "credential providerId must not exceed 64 characters.",
      channel,
    );
  }
  let label: string | undefined;
  if (record.label !== undefined) {
    if (typeof record.label !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "credential label must be a string.",
        channel,
      );
    }
    assertNoControlOrNul(record.label, "credential label", channel);
    const trimmedLabel = record.label.trim();
    if (trimmedLabel.length > 80) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "credential label must not exceed 80 characters.",
        channel,
      );
    }
    if (trimmedLabel.length > 0) {
      label = trimmedLabel;
    }
  }
  let headerName: string | undefined;
  if (record.headerName !== undefined) {
    if (
      typeof record.headerName !== "string" ||
      !CREDENTIAL_HEADER_NAME_RE.test(record.headerName)
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "credential headerName must be a valid HTTP token.",
        channel,
      );
    }
    headerName = record.headerName;
  }
  let scheme: CredentialAuthScheme | undefined;
  if (record.scheme !== undefined) {
    if (record.scheme !== "Bearer" && record.scheme !== "Raw") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        'credential scheme must be "Bearer" or "Raw".',
        channel,
      );
    }
    scheme = record.scheme;
  }
  return {
    ...(profileId !== undefined ? { profileId } : {}),
    keyRef,
    secret: record.secret,
    ...(providerId !== undefined ? { providerId } : {}),
    ...(label !== undefined ? { label } : {}),
    ...(headerName !== undefined ? { headerName } : {}),
    ...(scheme !== undefined ? { scheme } : {}),
  };
}

/**
 * Validates payload for `kveria:credential:delete`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `CredentialDeleteRequest`.
 * @throws {IpcProtocolError} If `keyRef` is missing or malformed.
 */
export function validateCredentialDeleteRequest(
  payload: unknown,
): CredentialDeleteRequest {
  const channel = IPC_CHANNELS.credentialDelete;
  const record = assertPlainObject(payload, channel);
  const keyRef = requireNonEmptyString(record, "keyRef", channel);
  if (!CREDENTIAL_KEY_REF_IPC_RE.test(keyRef)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      "credential keyRef must match /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.",
      channel,
    );
  }
  return { keyRef };
}

/**
 * Validates payload for `kveria:credential:list`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `CredentialListRequest`.
 * @throws {IpcProtocolError} If `profileId` is malformed.
 */
export function validateCredentialListRequest(
  payload: unknown,
): CredentialListRequest {
  const channel = IPC_CHANNELS.credentialList;
  if (payload === undefined) {
    return {};
  }
  const record = assertPlainObject(payload, channel);
  const profileId = optionalNonEmptyString(record, "profileId", channel);
  if (profileId !== undefined && !VAULT_ID_RE.test(profileId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid credential profileId: "${profileId}".`,
      channel,
    );
  }
  return {
    ...(profileId !== undefined ? { profileId } : {}),
  };
}

/**
 * Validates payload for `kveria:profile:update`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `ProfileUpdateRequest`.
 * @throws {IpcProtocolError} If profile fields, fonts, chords, or flags are invalid.
 */
export function validateProfileUpdateRequest(
  payload: unknown,
): ProfileUpdateRequest {
  const channel = IPC_CHANNELS.profileUpdate;
  const record = assertPlainObject(payload, channel);

  const profileId = optionalNonEmptyString(record, "profileId", channel);
  if (profileId !== undefined && !VAULT_ID_RE.test(profileId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid profileId: "${profileId}".`,
      channel,
    );
  }

  let locale: LocaleId | undefined;
  if (record.locale !== undefined) {
    if (
      typeof record.locale !== "string" ||
      !(SUPPORTED_LOCALES as readonly string[]).includes(record.locale)
    ) {
      const desc =
        typeof record.locale === "string"
          ? record.locale
          : typeof record.locale;
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported locale: ${desc}.`,
        channel,
      );
    }
    locale = record.locale as LocaleId;
  }

  let theme: ThemeMode | undefined;
  if (record.theme !== undefined) {
    if (typeof record.theme !== "string" || !VALID_THEMES.has(record.theme)) {
      const desc =
        typeof record.theme === "string" ? record.theme : typeof record.theme;
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported theme: ${desc}.`,
        channel,
      );
    }
    theme = record.theme as ThemeMode;
  }

  const vimPreviewEnabled = optionalBoolean(
    record,
    "vimPreviewEnabled",
    channel,
  );
  const hardwareAcceleration = optionalBoolean(
    record,
    "hardwareAcceleration",
    channel,
  );
  const airGapped = optionalBoolean(record, "airGapped", channel);
  const globalPluginsEnabled = optionalBoolean(
    record,
    "globalPluginsEnabled",
    channel,
  );

  const appearance =
    record.appearance !== undefined
      ? validateAppearanceUpdate(record.appearance, channel)
      : undefined;
  const editorBehavior =
    record.editorBehavior !== undefined
      ? validateEditorBehaviorUpdate(record.editorBehavior, channel)
      : undefined;

  let workspaceWm: Partial<WorkspaceWmConfig> | undefined;
  if (record.workspaceWm !== undefined) {
    const wmRec = assertPlainObject(record.workspaceWm, channel);
    let modKey: "Alt" | "Meta" | undefined;
    if (wmRec.modKey !== undefined) {
      const candidate = requireNonEmptyString(wmRec, "modKey", channel);
      if (candidate !== "Alt" && candidate !== "Meta") {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `Unsupported workspaceWm.modKey: "${candidate}".`,
          channel,
        );
      }
      modKey = candidate;
    }
    const enableDragToDock = optionalBoolean(
      wmRec,
      "enableDragToDock",
      channel,
    );
    workspaceWm = {
      ...(modKey !== undefined ? { modKey } : {}),
      ...(enableDragToDock !== undefined ? { enableDragToDock } : {}),
    };
  }

  let keymapOverrides: Record<string, string> | undefined;
  if (record.keymapOverrides !== undefined) {
    const rawMap = assertPlainObject(record.keymapOverrides, channel);
    keymapOverrides = {};
    for (const [cmdId, rawChord] of Object.entries(rawMap)) {
      assertNoControlOrNul(cmdId, "keymapOverrides key", channel);
      const cleanCmdId = cmdId.trim();
      if (FORBIDDEN_PROTO_KEYS.has(cleanCmdId)) {
        throw new IpcProtocolError(
          "PROTOTYPE_POLLUTION_REJECTED",
          `Forbidden key "${cleanCmdId}" rejected in keymapOverrides.`,
          channel,
        );
      }
      if (cleanCmdId.length === 0) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "keymapOverrides commandId must be non-empty.",
          channel,
        );
      }
      if (typeof rawChord !== "string" || rawChord.trim().length === 0) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `keymapOverrides["${cleanCmdId}"] must be a non-empty chord string.`,
          channel,
        );
      }
      assertNoControlOrNul(
        rawChord,
        `keymapOverrides["${cleanCmdId}"]`,
        channel,
      );
      try {
        keymapOverrides[cleanCmdId] = normalizeChord(rawChord);
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        throw new IpcProtocolError("INVALID_PAYLOAD", msg, channel);
      }
    }
  }

  let recentVaultIds: string[] | undefined;
  if (record.recentVaultIds !== undefined) {
    if (
      !Array.isArray(record.recentVaultIds) ||
      record.recentVaultIds.length > 64
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "recentVaultIds must be an array of at most 64 vault IDs.",
        channel,
      );
    }
    recentVaultIds = [];
    for (let i = 0; i < record.recentVaultIds.length; i += 1) {
      const item: unknown = record.recentVaultIds[i];
      if (typeof item !== "string" || !VAULT_ID_RE.test(item.trim())) {
        throw new IpcProtocolError(
          "INVALID_IDENTIFIER",
          `Invalid recentVaultIds[${i}]: "${String(item)}".`,
          channel,
        );
      }
      recentVaultIds.push(item.trim());
    }
  }

  let avatar: ProfileAvatarConfig | undefined;
  if (record.avatar !== undefined) {
    avatar = validateProfileAvatar(record.avatar, channel);
  }

  let itemCustomizations:
    Readonly<Record<string, VaultItemCustomization>> | undefined;
  if (record.itemCustomizations !== undefined) {
    itemCustomizations = validateItemCustomizations(
      record.itemCustomizations,
      channel,
    );
  }

  let fileGroups: readonly VaultFileGroup[] | undefined;
  if (record.fileGroups !== undefined) {
    fileGroups = validateFileGroups(record.fileGroups, channel);
  }

  let explorerViewMode: ExplorerViewMode | undefined;
  if (record.explorerViewMode !== undefined) {
    const mode = requireNonEmptyString(record, "explorerViewMode", channel);
    if (!VALID_EXPLORER_VIEW_MODES.has(mode)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported explorerViewMode: "${mode}".`,
        channel,
      );
    }
    explorerViewMode = mode as ExplorerViewMode;
  }

  const providers =
    record.providers !== undefined
      ? validateProfileProviders(record.providers, channel)
      : undefined;
  let activeProviderId: string | null | undefined;
  if (record.activeProviderId !== undefined) {
    if (record.activeProviderId === null) {
      activeProviderId = null;
    } else {
      if (typeof record.activeProviderId !== "string") {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "activeProviderId must be a string or null when provided.",
          channel,
        );
      }
      assertNoControlOrNul(
        record.activeProviderId,
        "activeProviderId",
        channel,
      );
      const trimmedActive = record.activeProviderId.trim();
      if (!PROFILE_PROVIDER_ID_RE.test(trimmedActive)) {
        throw new IpcProtocolError(
          "INVALID_IDENTIFIER",
          `Invalid activeProviderId: "${record.activeProviderId}".`,
          channel,
        );
      }
      activeProviderId = trimmedActive;
    }
  }
  if (
    providers !== undefined &&
    typeof activeProviderId === "string" &&
    !providers.some((provider) => provider.id === activeProviderId)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `activeProviderId "${activeProviderId}" does not match any configured provider.`,
      channel,
    );
  }

  return {
    ...(profileId !== undefined ? { profileId } : {}),
    ...(locale !== undefined ? { locale } : {}),
    ...(theme !== undefined ? { theme } : {}),
    ...(vimPreviewEnabled !== undefined ? { vimPreviewEnabled } : {}),
    ...(appearance !== undefined ? { appearance } : {}),
    ...(editorBehavior !== undefined ? { editorBehavior } : {}),
    ...(workspaceWm !== undefined ? { workspaceWm } : {}),
    ...(avatar !== undefined ? { avatar } : {}),
    ...(itemCustomizations !== undefined ? { itemCustomizations } : {}),
    ...(fileGroups !== undefined ? { fileGroups } : {}),
    ...(explorerViewMode !== undefined ? { explorerViewMode } : {}),
    ...(keymapOverrides !== undefined ? { keymapOverrides } : {}),
    ...(hardwareAcceleration !== undefined ? { hardwareAcceleration } : {}),
    ...(airGapped !== undefined ? { airGapped } : {}),
    ...(globalPluginsEnabled !== undefined ? { globalPluginsEnabled } : {}),
    ...(recentVaultIds !== undefined ? { recentVaultIds } : {}),
    ...(providers !== undefined ? { providers } : {}),
    ...(activeProviderId !== undefined ? { activeProviderId } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:createVault`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultCreateRequest`.
 * @throws {IpcProtocolError} If name, id, or optional paths/notes are invalid.
 */
export function validateVaultCreateRequest(
  payload: unknown,
): VaultCreateRequest {
  const channel = IPC_CHANNELS.vaultCreateVault;
  const record = assertPlainObject(payload, channel);
  const name = requireNonEmptyString(record, "name", channel);
  const id = optionalNonEmptyString(record, "id", channel);
  if (id !== undefined && !VAULT_ID_RE.test(id)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid vault id: "${id}".`,
      channel,
    );
  }
  const rootPath = optionalNonEmptyString(record, "rootPath", channel);
  if (rootPath !== undefined) {
    if (!isAbsolute(rootPath) || hasParentTraversalSegment(rootPath)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "rootPath must be an absolute path without '..' traversal.",
        channel,
      );
    }
  }
  const initialNoteName = optionalNonEmptyString(
    record,
    "initialNoteName",
    channel,
  );
  if (initialNoteName !== undefined) {
    validateSafeSingleSegmentName(initialNoteName, "initialNoteName", channel);
  }

  let initialNoteContent: string | undefined;
  if (record.initialNoteContent !== undefined) {
    if (typeof record.initialNoteContent !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "initialNoteContent must be a string.",
        channel,
      );
    }
    assertNoControlOrNul(
      record.initialNoteContent,
      "initialNoteContent",
      channel,
      "multiline",
    );
    initialNoteContent = record.initialNoteContent;
  }

  const createdAt = optionalNonEmptyString(record, "createdAt", channel);
  const newFilePlacement = optionalVaultPlacement(
    record,
    "newFilePlacement",
    channel,
  );

  return {
    name,
    ...(rootPath !== undefined ? { rootPath } : {}),
    ...(id !== undefined ? { id } : {}),
    ...(initialNoteName !== undefined ? { initialNoteName } : {}),
    ...(initialNoteContent !== undefined ? { initialNoteContent } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(newFilePlacement !== undefined ? { newFilePlacement } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:scanTree`.
 *
 * @param payload Raw IPC request payload (`undefined` or `{ vaultId?, maxDepth? }`).
 * @returns Validated `VaultScanTreeRequest`.
 * @throws {IpcProtocolError} If `vaultId` or `maxDepth` is invalid.
 */
export function validateVaultScanTreeRequest(
  payload: unknown,
): VaultScanTreeRequest {
  const channel = IPC_CHANNELS.vaultScanTree;
  if (payload === undefined) {
    return {};
  }
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const maxDepth = optionalBoundedInt(record, "maxDepth", 1, 32, channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(maxDepth !== undefined ? { maxDepth } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:readNote`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultReadNoteRequest`.
 * @throws {IpcProtocolError} If `filePath` is relative, contains traversal, or is missing.
 */
export function validateVaultReadNoteRequest(
  payload: unknown,
): VaultReadNoteRequest {
  const channel = IPC_CHANNELS.vaultReadNote;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const filePath = requireNonEmptyString(record, "filePath", channel);
  if (!isAbsolute(filePath) || hasParentTraversalSegment(filePath)) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `Note path must be an absolute path without '..' traversal: "${filePath}".`,
      channel,
    );
  }
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    filePath,
  };
}

/**
 * Validates payload for `kveria:vault:saveNote`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultSaveNoteRequest`.
 * @throws {IpcProtocolError} If `filePath` is unsafe or `content` is not a bounded string.
 */
export function validateVaultSaveNoteRequest(
  payload: unknown,
): VaultSaveNoteRequest {
  const channel = IPC_CHANNELS.vaultSaveNote;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const filePath = requireNonEmptyString(record, "filePath", channel);
  if (!isAbsolute(filePath) || hasParentTraversalSegment(filePath)) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `Note path must be an absolute path without '..' traversal: "${filePath}".`,
      channel,
    );
  }
  const content = record.content;
  if (typeof content !== "string") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "content must be a string.",
      channel,
    );
  }
  assertNoControlOrNul(content, "content", channel, "multiline");
  if (Buffer.byteLength(content, "utf8") > MAX_NOTE_CONTENT_BYTES) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Note content exceeds ${MAX_NOTE_CONTENT_BYTES} bytes.`,
      channel,
    );
  }
  let expectedSha256: string | undefined;
  if (record.expectedSha256 !== undefined) {
    const rawHash = requireNonEmptyString(record, "expectedSha256", channel);
    if (!SHA256_HEX_RE.test(rawHash)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "expectedSha256 must be a 64-character hexadecimal SHA-256 digest.",
        channel,
      );
    }
    expectedSha256 = rawHash.toLowerCase();
  }
  const reconcile = optionalBoolean(record, "reconcile", channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    filePath,
    content,
    ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
    ...(reconcile !== undefined ? { reconcile } : {}),
  };
}

/**
 * Validates a `.kvcanvas` path: absolute, no '..' traversal, `.kvcanvas` suffix.
 *
 * @param filePath Candidate absolute path.
 * @param channel Originating IPC channel for error attribution.
 */
function assertCanvasFilePath(filePath: string, channel: string): void {
  if (!isAbsolute(filePath) || hasParentTraversalSegment(filePath)) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `Canvas path must be an absolute path without '..' traversal: "${filePath}".`,
      channel,
    );
  }
  if (!filePath.toLowerCase().endsWith(".kvcanvas")) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Canvas path must end with ".kvcanvas": "${filePath}".`,
      channel,
    );
  }
}

/**
 * Validates payload for `kveria:vault:readCanvas`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultReadCanvasRequest`.
 */
export function validateVaultReadCanvasRequest(
  payload: unknown,
): VaultReadCanvasRequest {
  const channel = IPC_CHANNELS.vaultReadCanvas;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const filePath = requireNonEmptyString(record, "filePath", channel);
  assertCanvasFilePath(filePath, channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    filePath,
  };
}

/**
 * Validates payload for `kveria:vault:saveCanvas`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultSaveCanvasRequest`.
 */
export function validateVaultSaveCanvasRequest(
  payload: unknown,
): VaultSaveCanvasRequest {
  const channel = IPC_CHANNELS.vaultSaveCanvas;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const filePath = requireNonEmptyString(record, "filePath", channel);
  assertCanvasFilePath(filePath, channel);
  const content = record.content;
  if (typeof content !== "string") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "content must be a string.",
      channel,
    );
  }
  assertNoControlOrNul(content, "content", channel, "multiline");
  if (Buffer.byteLength(content, "utf8") > MAX_CANVAS_CONTENT_BYTES) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Canvas content exceeds ${MAX_CANVAS_CONTENT_BYTES} bytes.`,
      channel,
    );
  }
  let expectedSha256: string | undefined;
  if (record.expectedSha256 !== undefined) {
    const rawHash = requireNonEmptyString(record, "expectedSha256", channel);
    if (!SHA256_HEX_RE.test(rawHash)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "expectedSha256 must be a 64-character hexadecimal SHA-256 digest.",
        channel,
      );
    }
    expectedSha256 = rawHash.toLowerCase();
  }
  const reconcile = optionalBoolean(record, "reconcile", channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    filePath,
    content,
    ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
    ...(reconcile !== undefined ? { reconcile } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:createCanvas`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultCreateCanvasRequest`.
 */
export function validateVaultCreateCanvasRequest(
  payload: unknown,
): VaultCreateCanvasRequest {
  const channel = IPC_CHANNELS.vaultCreateCanvas;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const parentDir = optionalConfinedAbsolutePath(record, "parentDir", channel);
  const sourceRefId =
    record.sourceRefId !== undefined
      ? requireSourceRefId(record, "sourceRefId", channel)
      : undefined;
  const activePath = optionalConfinedAbsolutePath(
    record,
    "activePath",
    channel,
  );
  const activeSourceRefId =
    record.activeSourceRefId !== undefined
      ? requireSourceRefId(record, "activeSourceRefId", channel)
      : undefined;
  const viewKind = optionalCreationViewKind(record, channel);
  const placement = optionalVaultPlacement(record, "placement", channel);
  let fileName = requireNonEmptyString(record, "fileName", channel);
  if (!fileName.toLowerCase().endsWith(".kvcanvas")) {
    fileName = `${fileName}.kvcanvas`;
  }
  fileName = validateSafeSingleSegmentName(fileName, "fileName", channel);
  if (fileName.length > 200) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "fileName must not exceed 200 characters.",
      channel,
    );
  }
  let content: string | undefined;
  if (record.content !== undefined) {
    if (typeof record.content !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "content must be a string.",
        channel,
      );
    }
    assertNoControlOrNul(record.content, "content", channel, "multiline");
    if (Buffer.byteLength(record.content, "utf8") > MAX_CANVAS_CONTENT_BYTES) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Canvas content exceeds ${MAX_CANVAS_CONTENT_BYTES} bytes.`,
        channel,
      );
    }
    content = record.content;
  }
  const overwrite = optionalBoolean(record, "overwrite", channel);
  const autoRenameOnCollision = optionalBoolean(
    record,
    "autoRenameOnCollision",
    channel,
  );
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(parentDir !== undefined ? { parentDir } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(activePath !== undefined ? { activePath } : {}),
    ...(activeSourceRefId !== undefined ? { activeSourceRefId } : {}),
    ...(viewKind !== undefined ? { viewKind } : {}),
    ...(placement !== undefined ? { placement } : {}),
    fileName,
    ...(content !== undefined ? { content } : {}),
    ...(overwrite !== undefined ? { overwrite } : {}),
    ...(autoRenameOnCollision !== undefined ? { autoRenameOnCollision } : {}),
  };
}

/**
 * Validates an export canvas path against the expected format extension.
 *
 * @param filePath Candidate absolute path.
 * @param expectedExtension Expected extension including dot.
 * @param channel Originating IPC channel.
 */
function assertCanvasExportPath(
  filePath: string,
  expectedExtension: string,
  channel: string,
): void {
  if (!isAbsolute(filePath) || hasParentTraversalSegment(filePath)) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `Canvas export path must be an absolute path without '..' traversal: "${filePath}".`,
      channel,
    );
  }
  if (!filePath.toLowerCase().endsWith(expectedExtension.toLowerCase())) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Canvas export path must end with "${expectedExtension}": "${filePath}".`,
      channel,
    );
  }
}

/**
 * Validates payload for `kveria:vault:exportCanvas`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated export request.
 * @throws {IpcProtocolError} If format, content, encoding, size, or paths are invalid.
 */
export function validateVaultExportCanvasRequest(
  payload: unknown,
): VaultExportCanvasRequest {
  const channel = IPC_CHANNELS.vaultExportCanvas;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const formatRaw = requireNonEmptyString(record, "format", channel);
  if (!(CANVAS_EXPORT_FORMAT_IDS as readonly string[]).includes(formatRaw)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported canvas export format: "${formatRaw}".`,
      channel,
    );
  }
  const format = formatRaw as CanvasExportFormatIpc;
  const extension = CANVAS_EXPORT_FORMAT_EXTENSIONS[format];
  const encodingRaw = requireNonEmptyString(record, "encoding", channel);
  if (encodingRaw !== "utf8" && encodingRaw !== "base64") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported export encoding: "${encodingRaw}".`,
      channel,
    );
  }
  const encoding = encodingRaw as "utf8" | "base64";
  const requiresBase64 = format === "png" || format === "video";
  if (requiresBase64 && encoding !== "base64") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${format === "png" ? "PNG" : "WebM video"} export content must use base64 encoding.`,
      channel,
    );
  }
  if (!requiresBase64 && encoding !== "utf8") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Export format "${format}" must use utf8 encoding.`,
      channel,
    );
  }
  const rawContent = record.content;
  if (typeof rawContent !== "string") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "content must be a string.",
      channel,
    );
  }
  const content = rawContent;
  if (content.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Export content must not be empty.",
      channel,
    );
  }
  if (encoding === "base64") {
    const binaryLimit =
      format === "video"
        ? MAX_CANVAS_EXPORT_VIDEO_BYTES
        : MAX_CANVAS_EXPORT_BINARY_BYTES;
    const base64Limit =
      format === "video"
        ? MAX_CANVAS_EXPORT_VIDEO_BASE64_LENGTH
        : MAX_CANVAS_EXPORT_BASE64_LENGTH;
    if (
      content.length > base64Limit ||
      content.length % 4 !== 0 ||
      !STRICT_BASE64_RE.test(content)
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "Base64 export content is invalid or exceeds size limits.",
        channel,
      );
    }
    const decoded = Buffer.from(content, "base64");
    if (decoded.byteLength === 0 || decoded.byteLength > binaryLimit) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Binary export content exceeds ${binaryLimit} bytes or is empty.`,
        channel,
      );
    }
  } else {
    assertNoControlOrNul(content, "content", channel, "multiline");
    if (Buffer.byteLength(content, "utf8") > MAX_CANVAS_CONTENT_BYTES) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Export content exceeds ${MAX_CANVAS_CONTENT_BYTES} bytes.`,
        channel,
      );
    }
  }
  let fileName = requireNonEmptyString(record, "fileName", channel);
  const lower = fileName.toLowerCase();
  fileName = validateSafeSingleSegmentName(fileName, "fileName", channel);
  if (!lower.endsWith(extension)) {
    fileName = `${fileName}${extension}`;
  }
  if (fileName.length > 200) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "fileName must not exceed 200 characters.",
      channel,
    );
  }
  const sourcePath = optionalConfinedAbsolutePath(
    record,
    "sourcePath",
    channel,
  );
  if (
    sourcePath !== undefined &&
    !sourcePath.toLowerCase().endsWith(".kvcanvas")
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "sourcePath must reference a .kvcanvas file.",
      channel,
    );
  }
  const filePath = optionalConfinedAbsolutePath(record, "filePath", channel);
  if (filePath !== undefined) {
    assertCanvasExportPath(filePath, extension, channel);
  }
  const parentDir = optionalConfinedAbsolutePath(record, "parentDir", channel);
  const sourceRefId =
    record.sourceRefId !== undefined
      ? requireSourceRefId(record, "sourceRefId", channel)
      : undefined;
  const activePath = optionalConfinedAbsolutePath(
    record,
    "activePath",
    channel,
  );
  const activeSourceRefId =
    record.activeSourceRefId !== undefined
      ? requireSourceRefId(record, "activeSourceRefId", channel)
      : undefined;
  const viewKind = optionalCreationViewKind(record, channel);
  const placement = optionalVaultPlacement(record, "placement", channel);
  const overwrite = optionalBoolean(record, "overwrite", channel);
  const autoRenameOnCollision = optionalBoolean(
    record,
    "autoRenameOnCollision",
    channel,
  );
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    format,
    fileName,
    content,
    encoding,
    ...(sourcePath !== undefined ? { sourcePath } : {}),
    ...(filePath !== undefined ? { filePath } : {}),
    ...(parentDir !== undefined ? { parentDir } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(activePath !== undefined ? { activePath } : {}),
    ...(activeSourceRefId !== undefined ? { activeSourceRefId } : {}),
    ...(viewKind !== undefined ? { viewKind } : {}),
    ...(placement !== undefined ? { placement } : {}),
    ...(overwrite !== undefined ? { overwrite } : {}),
    ...(autoRenameOnCollision !== undefined ? { autoRenameOnCollision } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:importCanvas`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated import request.
 */
export function validateVaultImportCanvasRequest(
  payload: unknown,
): VaultImportCanvasRequest {
  const channel = IPC_CHANNELS.vaultImportCanvas;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const filePath = requireNonEmptyString(record, "filePath", channel);
  if (!isAbsolute(filePath) || hasParentTraversalSegment(filePath)) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `Canvas import path must be an absolute path without '..' traversal: "${filePath}".`,
      channel,
    );
  }
  if (!filePath.toLowerCase().endsWith(".canvas")) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Canvas import path must end with ".canvas": "${filePath}".`,
      channel,
    );
  }
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    filePath,
  };
}

/**
 * Validates payload for `kveria:vault:createNote`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultCreateNoteRequest`.
 * @throws {IpcProtocolError} If `fileName`, `parentDir`, or `content` is invalid.
 */
export function validateVaultCreateNoteRequest(
  payload: unknown,
): VaultCreateNoteRequest {
  const channel = IPC_CHANNELS.vaultCreateNote;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const parentDir = optionalConfinedAbsolutePath(record, "parentDir", channel);
  const sourceRefId =
    record.sourceRefId !== undefined
      ? requireSourceRefId(record, "sourceRefId", channel)
      : undefined;
  const activePath = optionalConfinedAbsolutePath(
    record,
    "activePath",
    channel,
  );
  const activeSourceRefId =
    record.activeSourceRefId !== undefined
      ? requireSourceRefId(record, "activeSourceRefId", channel)
      : undefined;
  const viewKind = optionalCreationViewKind(record, channel);
  const placement = optionalVaultPlacement(record, "placement", channel);
  const fileName = validateSafeSingleSegmentName(
    requireNonEmptyString(record, "fileName", channel),
    "fileName",
    channel,
  );

  let content: string | undefined;
  if (record.content !== undefined) {
    if (typeof record.content !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "content must be a string.",
        channel,
      );
    }
    assertNoControlOrNul(record.content, "content", channel, "multiline");
    if (Buffer.byteLength(record.content, "utf8") > MAX_NOTE_CONTENT_BYTES) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Note content exceeds ${MAX_NOTE_CONTENT_BYTES} bytes.`,
        channel,
      );
    }
    content = record.content;
  }
  const overwrite = optionalBoolean(record, "overwrite", channel);
  const genericFile = optionalBoolean(record, "genericFile", channel);
  const autoRenameOnCollision = optionalBoolean(
    record,
    "autoRenameOnCollision",
    channel,
  );

  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(parentDir !== undefined ? { parentDir } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(activePath !== undefined ? { activePath } : {}),
    ...(activeSourceRefId !== undefined ? { activeSourceRefId } : {}),
    ...(viewKind !== undefined ? { viewKind } : {}),
    ...(placement !== undefined ? { placement } : {}),
    fileName,
    ...(content !== undefined ? { content } : {}),
    ...(overwrite !== undefined ? { overwrite } : {}),
    ...(genericFile !== undefined ? { genericFile } : {}),
    ...(autoRenameOnCollision !== undefined ? { autoRenameOnCollision } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:createFolder`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultCreateFolderRequest`.
 * @throws {IpcProtocolError} If `folderName` or `parentDir` is invalid.
 */
export function validateVaultCreateFolderRequest(
  payload: unknown,
): VaultCreateFolderRequest {
  const channel = IPC_CHANNELS.vaultCreateFolder;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const parentDir = optionalConfinedAbsolutePath(record, "parentDir", channel);
  const sourceRefId =
    record.sourceRefId !== undefined
      ? requireSourceRefId(record, "sourceRefId", channel)
      : undefined;
  const activePath = optionalConfinedAbsolutePath(
    record,
    "activePath",
    channel,
  );
  const activeSourceRefId =
    record.activeSourceRefId !== undefined
      ? requireSourceRefId(record, "activeSourceRefId", channel)
      : undefined;
  const viewKind = optionalCreationViewKind(record, channel);
  const placement = optionalVaultPlacement(record, "placement", channel);
  const folderName = validateSafeSingleSegmentName(
    requireNonEmptyString(record, "folderName", channel),
    "folderName",
    channel,
  );
  const autoRenameOnCollision = optionalBoolean(
    record,
    "autoRenameOnCollision",
    channel,
  );

  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(parentDir !== undefined ? { parentDir } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(activePath !== undefined ? { activePath } : {}),
    ...(activeSourceRefId !== undefined ? { activeSourceRefId } : {}),
    ...(viewKind !== undefined ? { viewKind } : {}),
    ...(placement !== undefined ? { placement } : {}),
    folderName,
    ...(autoRenameOnCollision !== undefined ? { autoRenameOnCollision } : {}),
  };
}

function optionalGlobPatternList(
  record: Record<string, unknown>,
  field: "includeGlobs" | "excludeGlobs",
  channel: string,
): readonly string[] | undefined {
  const raw = record[field];
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw) || raw.length > 64) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be an array of at most 64 glob strings.`,
      channel,
    );
  }
  const out: string[] = [];
  const items = raw as readonly unknown[];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (typeof item !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${field}[${i}] must be a string.`,
        channel,
      );
    }
    assertNoControlOrNul(item, `${field}[${i}]`, channel);
    const trimmed = item.trim();
    if (trimmed.length === 0 || trimmed.length > 256) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${field}[${i}] must be 1..256 characters.`,
        channel,
      );
    }
    out.push(trimmed);
  }
  return out;
}

/**
 * Validates payload for `kveria:vault:attachSource`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultAttachSourceRequest`.
 * @throws {IpcProtocolError} If `rootUri`, `access`, or optional fields are invalid.
 */
export function validateVaultAttachSourceRequest(
  payload: unknown,
): VaultAttachSourceRequest {
  const channel = IPC_CHANNELS.vaultAttachSource;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const rootUri = requireNonEmptyString(record, "rootUri", channel);
  if (hasParentTraversalSegment(rootUri)) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `rootUri must not contain '..' traversal segments: "${rootUri}".`,
      channel,
    );
  }
  const label = optionalNonEmptyString(record, "label", channel);
  if (label !== undefined && label.length > 120) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "label must not exceed 120 characters.",
      channel,
    );
  }
  const sourceRefId =
    record.sourceRefId !== undefined
      ? requireSourceRefId(record, "sourceRefId", channel)
      : undefined;
  const accessRaw = requireNonEmptyString(record, "access", channel);
  if (accessRaw !== "read-write" && accessRaw !== "read-only") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `access must be "read-write" or "read-only", received "${accessRaw}".`,
      channel,
    );
  }
  const includeGlobs = optionalGlobPatternList(record, "includeGlobs", channel);
  const excludeGlobs = optionalGlobPatternList(record, "excludeGlobs", channel);

  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    rootUri,
    ...(label !== undefined ? { label } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    access: accessRaw,
    ...(includeGlobs !== undefined ? { includeGlobs } : {}),
    ...(excludeGlobs !== undefined ? { excludeGlobs } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:importDroppedItems`, enforcing bounded
 * batch count, absolute traversal-free paths without control/NUL bytes, and
 * optional destination/folder-access fields.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultImportDroppedItemsRequest`.
 * @throws {IpcProtocolError} If items are empty/oversized or any path/field is invalid.
 */
export function validateVaultImportDroppedItemsRequest(
  payload: unknown,
): VaultImportDroppedItemsRequest {
  const channel = IPC_CHANNELS.vaultImportDroppedItems;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const rawItemsValue: unknown = record.items;
  if (!Array.isArray(rawItemsValue) || rawItemsValue.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "items must be a non-empty array of dropped filesystem entries.",
      channel,
    );
  }
  const rawItems: readonly unknown[] = rawItemsValue;
  if (rawItems.length > MAX_DROPPED_IMPORT_ITEMS) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `items must contain at most ${MAX_DROPPED_IMPORT_ITEMS} entries.`,
      channel,
    );
  }
  const items: VaultImportDroppedItemInput[] = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `items[${i}] must be an object.`,
        channel,
      );
    }
    const itemRecord = assertPlainObject(item, channel);
    const itemPath = requireNonEmptyString(itemRecord, "path", channel);
    if (!isAbsolute(itemPath)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `items[${i}].path must be an absolute path: "${itemPath}".`,
        channel,
      );
    }
    if (hasParentTraversalSegment(itemPath)) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `items[${i}].path must not contain '..' traversal segments: "${itemPath}".`,
        channel,
      );
    }
    const name = optionalNonEmptyString(itemRecord, "name", channel);
    if (name !== undefined && name.length > 512) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `items[${i}].name must not exceed 512 characters.`,
        channel,
      );
    }
    items.push({
      path: itemPath,
      ...(name !== undefined ? { name } : {}),
    });
  }
  const parentDir = optionalConfinedAbsolutePath(record, "parentDir", channel);
  const sourceRefId =
    record.sourceRefId !== undefined
      ? requireSourceRefId(record, "sourceRefId", channel)
      : undefined;
  const activePath = optionalConfinedAbsolutePath(
    record,
    "activePath",
    channel,
  );
  const activeSourceRefId =
    record.activeSourceRefId !== undefined
      ? requireSourceRefId(record, "activeSourceRefId", channel)
      : undefined;
  const viewKind = optionalCreationViewKind(record, channel);
  const placement = optionalVaultPlacement(record, "placement", channel);
  let folderAccess: SourceRefAccessMode | undefined;
  if (record.folderAccess !== undefined) {
    const rawAccess = requireNonEmptyString(record, "folderAccess", channel);
    if (rawAccess !== "read-write" && rawAccess !== "read-only") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `folderAccess must be "read-write" or "read-only", received "${rawAccess}".`,
        channel,
      );
    }
    folderAccess = rawAccess;
  }
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    items,
    ...(parentDir !== undefined ? { parentDir } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(activePath !== undefined ? { activePath } : {}),
    ...(activeSourceRefId !== undefined ? { activeSourceRefId } : {}),
    ...(viewKind !== undefined ? { viewKind } : {}),
    ...(placement !== undefined ? { placement } : {}),
    ...(folderAccess !== undefined ? { folderAccess } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:updateSettings`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultUpdateSettingsRequest`.
 * @throws {IpcProtocolError} If `newFilePlacement` or `defaultTargetSourceId` is invalid.
 */
export function validateVaultUpdateSettingsRequest(
  payload: unknown,
): VaultUpdateSettingsRequest {
  const channel = IPC_CHANNELS.vaultUpdateSettings;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const newFilePlacement = optionalVaultPlacement(
    record,
    "newFilePlacement",
    channel,
  );
  const defaultTargetSourceId =
    record.defaultTargetSourceId !== undefined
      ? requireSourceRefId(record, "defaultTargetSourceId", channel)
      : undefined;
  let linkUpdatePolicy: VaultLinkUpdatePolicy | undefined;
  if (record.linkUpdatePolicy !== undefined) {
    const rawPolicy = requireNonEmptyString(
      record,
      "linkUpdatePolicy",
      channel,
    );
    if (
      rawPolicy !== "always" &&
      rawPolicy !== "ask" &&
      rawPolicy !== "never"
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `linkUpdatePolicy must be "always", "ask", or "never", received "${rawPolicy}".`,
        channel,
      );
    }
    linkUpdatePolicy = rawPolicy;
  }
  if (
    newFilePlacement === undefined &&
    defaultTargetSourceId === undefined &&
    linkUpdatePolicy === undefined
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "At least one of newFilePlacement, defaultTargetSourceId, or linkUpdatePolicy must be specified.",
      channel,
    );
  }

  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(newFilePlacement !== undefined ? { newFilePlacement } : {}),
    ...(defaultTargetSourceId !== undefined ? { defaultTargetSourceId } : {}),
    ...(linkUpdatePolicy !== undefined ? { linkUpdatePolicy } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:detachSource`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultDetachSourceRequest`.
 * @throws {IpcProtocolError} If `sourceRefId` or `vaultId` is invalid.
 */
export function validateVaultDetachSourceRequest(
  payload: unknown,
): VaultDetachSourceRequest {
  const channel = IPC_CHANNELS.vaultDetachSource;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const sourceRefId = requireSourceRefId(record, "sourceRefId", channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    sourceRefId,
  };
}

/**
 * Validates payload for `kveria:vault:renameItem`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultRenameItemRequest`.
 * @throws {IpcProtocolError} If `itemPath`, `newName`, or `linkPolicy` is invalid.
 */
export function validateVaultRenameItemRequest(
  payload: unknown,
): VaultRenameItemRequest {
  const channel = IPC_CHANNELS.vaultRenameItem;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const itemPath = requireNonEmptyString(record, "itemPath", channel);
  if (!isAbsolute(itemPath) || hasParentTraversalSegment(itemPath)) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `itemPath must be an absolute path without '..' traversal: "${itemPath}".`,
      channel,
    );
  }
  const newName = validateSafeSingleSegmentName(
    requireNonEmptyString(record, "newName", channel),
    "newName",
    channel,
  );
  let linkPolicy: "always" | "never" | undefined;
  if (record.linkPolicy !== undefined) {
    const rawPolicy = requireNonEmptyString(record, "linkPolicy", channel);
    if (rawPolicy !== "always" && rawPolicy !== "never") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `linkPolicy must be "always" or "never", received "${rawPolicy}".`,
        channel,
      );
    }
    linkPolicy = rawPolicy;
  }

  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    itemPath,
    newName,
    ...(linkPolicy !== undefined ? { linkPolicy } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:trashItem`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultTrashItemRequest`.
 * @throws {IpcProtocolError} If `itemPath` or boolean flags are invalid.
 */
export function validateVaultTrashItemRequest(
  payload: unknown,
): VaultTrashItemRequest {
  const channel = IPC_CHANNELS.vaultTrashItem;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const itemPath = requireNonEmptyString(record, "itemPath", channel);
  if (!isAbsolute(itemPath) || hasParentTraversalSegment(itemPath)) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `itemPath must be an absolute path without '..' traversal: "${itemPath}".`,
      channel,
    );
  }
  const confirmedNonEmpty = optionalBoolean(
    record,
    "confirmedNonEmpty",
    channel,
  );
  const allowPermanentDeleteFallback = optionalBoolean(
    record,
    "allowPermanentDeleteFallback",
    channel,
  );
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    itemPath,
    ...(confirmedNonEmpty !== undefined ? { confirmedNonEmpty } : {}),
    ...(allowPermanentDeleteFallback !== undefined
      ? { allowPermanentDeleteFallback }
      : {}),
  };
}

/**
 * Validates payload for `kveria:vault:moveItem`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultMoveItemRequest`.
 * @throws {IpcProtocolError} If `itemPath`, target directory/source, `mode`, or `linkPolicy` is invalid.
 */
export function validateVaultMoveItemRequest(
  payload: unknown,
): VaultMoveItemRequest {
  const channel = IPC_CHANNELS.vaultMoveItem;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const itemPath = requireNonEmptyString(record, "itemPath", channel);
  if (!isAbsolute(itemPath) || hasParentTraversalSegment(itemPath)) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `itemPath must be an absolute path without '..' traversal: "${itemPath}".`,
      channel,
    );
  }
  const targetDirPath = optionalNonEmptyString(
    record,
    "targetDirPath",
    channel,
  );
  if (
    targetDirPath !== undefined &&
    (!isAbsolute(targetDirPath) || hasParentTraversalSegment(targetDirPath))
  ) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `targetDirPath must be an absolute path without '..' traversal: "${targetDirPath}".`,
      channel,
    );
  }
  const targetSourceRefId =
    record.targetSourceRefId !== undefined
      ? requireSourceRefId(record, "targetSourceRefId", channel)
      : undefined;
  if (targetDirPath === undefined && targetSourceRefId === undefined) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Either targetDirPath or targetSourceRefId must be specified.",
      channel,
    );
  }
  const targetFileName =
    record.targetFileName !== undefined
      ? validateSafeSingleSegmentName(
          requireNonEmptyString(record, "targetFileName", channel),
          "targetFileName",
          channel,
        )
      : undefined;
  const modeRaw = requireNonEmptyString(record, "mode", channel);
  if (modeRaw !== "move" && modeRaw !== "copy") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `mode must be "move" or "copy", received "${modeRaw}".`,
      channel,
    );
  }
  let linkPolicy: "always" | "never" | undefined;
  if (record.linkPolicy !== undefined) {
    const rawPolicy = requireNonEmptyString(record, "linkPolicy", channel);
    if (rawPolicy !== "always" && rawPolicy !== "never") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `linkPolicy must be "always" or "never", received "${rawPolicy}".`,
        channel,
      );
    }
    linkPolicy = rawPolicy;
  }
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    itemPath,
    ...(targetDirPath !== undefined ? { targetDirPath } : {}),
    ...(targetSourceRefId !== undefined ? { targetSourceRefId } : {}),
    ...(targetFileName !== undefined ? { targetFileName } : {}),
    mode: modeRaw,
    ...(linkPolicy !== undefined ? { linkPolicy } : {}),
  };
}

/**
 * Validates payload for `kveria:pty:setApproval`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `PtySetApprovalRequest`.
 * @throws {IpcProtocolError} If `approved` is missing or not a boolean.
 */
export function validatePtySetApprovalRequest(
  payload: unknown,
): PtySetApprovalRequest {
  const channel = IPC_CHANNELS.ptySetApproval;
  const record = assertPlainObject(payload, channel);
  if (typeof record.approved !== "boolean") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "approved must be a boolean.",
      channel,
    );
  }
  return { approved: record.approved };
}

/**
 * Validates payload for `kveria:app:getGpuStatus`. Accepts `undefined` or an
 * empty plain object and rejects non-objects or prototype-polluting keys.
 *
 * @param payload Raw IPC request payload.
 * @throws {IpcProtocolError} On non-plain-object or polluted payload.
 */
export function validateAppGetGpuStatusRequest(payload: unknown): void {
  const channel = IPC_CHANNELS.appGetGpuStatus;
  if (payload === undefined) {
    return;
  }
  const obj = assertPlainObject(payload, channel);
  if (Object.keys(obj).length > 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "kveria:app:getGpuStatus does not accept request parameters.",
      channel,
    );
  }
}

const EXTERNAL_URL_SCHEMES: ReadonlySet<string> = new Set([
  "http:",
  "https:",
  "mailto:",
]);

/**
 * Validates payload for `kveria:app:openExternal`. Only absolute `http:`,
 * `https:`, and `mailto:` URLs without embedded credentials or control bytes
 * are accepted so Markdown links cannot launch local files or script URLs.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `AppOpenExternalRequest` with a trimmed safe URL.
 * @throws {IpcProtocolError} If the URL is missing, malformed, or uses a disallowed scheme.
 */
export function validateAppOpenExternalRequest(
  payload: unknown,
): AppOpenExternalRequest {
  const channel = IPC_CHANNELS.appOpenExternal;
  const record = assertPlainObject(payload, channel);
  const rawUrl = requireNonEmptyString(record, "url", channel);
  if (rawUrl.length > 4096) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "url must not exceed 4096 characters.",
      channel,
    );
  }
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "url must be a valid absolute URL.",
      channel,
    );
  }
  if (!EXTERNAL_URL_SCHEMES.has(parsed.protocol)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported external URL scheme: "${parsed.protocol}".`,
      channel,
    );
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "url must not contain embedded userinfo credentials.",
      channel,
    );
  }
  return { url: trimmed };
}

const VALID_POPOUT_PANELS: ReadonlySet<string> = new Set([
  "explorer",
  "notes",
  "graph",
  "canvas",
  "workflow",
  "reader",
  "evidence",
  "agents",
  "inspector",
  "terminal",
]);

/**
 * Validates payload for `kveria:window:setFullscreen`, requiring a plain object
 * containing only a boolean `fullscreen` field.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `WindowSetFullscreenRequest`.
 * @throws {IpcProtocolError} If payload is invalid or contains unexpected keys.
 */
export function validateWindowSetFullscreenRequest(
  payload: unknown,
): WindowSetFullscreenRequest {
  const channel = IPC_CHANNELS.windowSetFullscreen;
  const record = assertPlainObject(payload, channel);
  for (const key of Object.keys(record)) {
    if (key !== "fullscreen") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${channel} received unexpected parameter "${key}".`,
        channel,
      );
    }
  }
  const fullscreen = record["fullscreen"];
  if (typeof fullscreen !== "boolean") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${channel} requires a boolean "fullscreen" parameter.`,
      channel,
    );
  }
  return { fullscreen };
}

/**
 * Validates that window control IPC requests (`minimize`, `toggleMaximize`, `close`,
 * `getState`, `toggleFullscreen`) carry either no payload or an empty plain object
 * without unexpected keys.
 *
 * @param payload Raw IPC request payload.
 * @param channel Originating IPC channel name.
 * @throws {IpcProtocolError} If payload is non-object or contains unexpected parameters.
 */
export function validateEmptyWindowControlPayload(
  payload: unknown,
  channel: string,
): void {
  if (payload === undefined) {
    return;
  }
  const obj = assertPlainObject(payload, channel);
  if (Object.keys(obj).length > 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${channel} does not accept request parameters.`,
      channel,
    );
  }
}

/**
 * Validates payload for `kveria:window:popoutPanel`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `WindowPopoutPanelRequest`.
 * @throws {IpcProtocolError} If panel kind, title, notePath, or dimensions are invalid.
 */
export function validateWindowPopoutPanelRequest(
  payload: unknown,
): WindowPopoutPanelRequest {
  const channel = IPC_CHANNELS.windowPopoutPanel;
  const record = assertPlainObject(payload, channel);
  const panel = requireNonEmptyString(record, "panel", channel);
  if (!VALID_POPOUT_PANELS.has(panel)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported popout panel kind: "${panel}".`,
      channel,
    );
  }
  const title = requireNonEmptyString(record, "title", channel);
  if (title.length > 160) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Popout window title must not exceed 160 characters.",
      channel,
    );
  }
  const notePath = optionalNonEmptyString(record, "notePath", channel);
  if (notePath !== undefined && hasParentTraversalSegment(notePath)) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `Popout notePath must not contain '..' traversal segments: "${notePath}".`,
      channel,
    );
  }
  const agentSessionId = optionalNonEmptyString(
    record,
    "agentSessionId",
    channel,
  );
  if (
    agentSessionId !== undefined &&
    !AGENT_SESSION_ID_RE.test(agentSessionId)
  ) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid agentSessionId: "${agentSessionId}".`,
      channel,
    );
  }
  const width = optionalBoundedInt(record, "width", 320, 3840, channel);
  const height = optionalBoundedInt(record, "height", 240, 2160, channel);
  return {
    panel: panel as PopoutPanelKind,
    title,
    ...(notePath !== undefined ? { notePath } : {}),
    ...(agentSessionId !== undefined ? { agentSessionId } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
  };
}

const WINDOW_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Validates payload for `kveria:window:dockBackPanel`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `WindowDockBackPanelRequest`.
 * @throws {IpcProtocolError} If `windowId`, `panel`, `title`, or `notePath` is invalid.
 */
export function validateWindowDockBackPanelRequest(
  payload: unknown,
): WindowDockBackPanelRequest {
  const channel = IPC_CHANNELS.windowDockBackPanel;
  const record = assertPlainObject(payload, channel);
  const windowId = requireNonEmptyString(record, "windowId", channel);
  if (!WINDOW_ID_RE.test(windowId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid floating windowId: "${windowId}".`,
      channel,
    );
  }
  const panel = requireNonEmptyString(record, "panel", channel);
  if (!VALID_POPOUT_PANELS.has(panel)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported dock-back panel kind: "${panel}".`,
      channel,
    );
  }
  const title = requireNonEmptyString(record, "title", channel);
  if (title.length > 160) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Dock-back window title must not exceed 160 characters.",
      channel,
    );
  }
  const notePath = optionalNonEmptyString(record, "notePath", channel);
  if (notePath !== undefined && hasParentTraversalSegment(notePath)) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `Dock-back notePath must not contain '..' traversal segments: "${notePath}".`,
      channel,
    );
  }
  const agentSessionId = optionalNonEmptyString(
    record,
    "agentSessionId",
    channel,
  );
  if (
    agentSessionId !== undefined &&
    !AGENT_SESSION_ID_RE.test(agentSessionId)
  ) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid agentSessionId: "${agentSessionId}".`,
      channel,
    );
  }
  const restoreToLayout = optionalBoolean(record, "restoreToLayout", channel);
  return {
    windowId,
    panel: panel as PopoutPanelKind,
    title,
    ...(notePath !== undefined ? { notePath } : {}),
    ...(agentSessionId !== undefined ? { agentSessionId } : {}),
    ...(restoreToLayout !== undefined ? { restoreToLayout } : {}),
  };
}

/** IPC request payload for `kveria:vault:grep`. */
export interface VaultGrepRequest {
  readonly vaultId?: string;
  readonly pattern: string;
  readonly mode?: VaultGrepMode;
  readonly caseSensitive?: boolean;
  readonly wholeWord?: boolean;
  readonly sourceId?: string;
  readonly includeGlobs?: readonly string[];
  readonly excludeGlobs?: readonly string[];
  readonly maxMatches?: number;
  readonly offset?: number;
  readonly contextLines?: number;
}

/** IPC response payload for `kveria:vault:grep`. */
export interface VaultGrepResponse {
  readonly vaultId: string;
  readonly pattern: string;
  readonly mode: VaultGrepMode;
  readonly caseSensitive: boolean;
  readonly matches: readonly VaultGrepMatch[];
  readonly totalMatches: number;
  readonly truncated: boolean;
  readonly offset?: number;
  readonly hasMore?: boolean;
  readonly searchedFiles: number;
  readonly skippedBinaryFiles: number;
  readonly skippedOversizeFiles: number;
}

const MAX_IPC_GREP_PATTERN_LENGTH = 512;

/**
 * Validates payload for `kveria:vault:grep`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultGrepRequest`.
 * @throws {IpcProtocolError} If `pattern`, `mode`, `sourceId`, `vaultId`, or `maxMatches` is invalid or unsafe.
 */
export function validateVaultGrepRequest(payload: unknown): VaultGrepRequest {
  const channel = IPC_CHANNELS.vaultGrep;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;

  const rawPattern = record.pattern;
  if (typeof rawPattern !== "string" || rawPattern.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "pattern must be a non-empty string.",
      channel,
    );
  }
  assertNoControlOrNul(rawPattern, "pattern", channel);
  if (rawPattern.length > MAX_IPC_GREP_PATTERN_LENGTH) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `pattern must not exceed ${MAX_IPC_GREP_PATTERN_LENGTH} characters.`,
      channel,
    );
  }

  let mode: VaultGrepMode | undefined;
  if (record.mode !== undefined) {
    if (record.mode !== "literal" && record.mode !== "regex") {
      const modeDesc =
        typeof record.mode === "string"
          ? record.mode
          : JSON.stringify(record.mode);
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported grep mode: "${modeDesc}".`,
        channel,
      );
    }
    mode = record.mode;
  }

  const caseSensitive = optionalBoolean(record, "caseSensitive", channel);
  const wholeWord = optionalBoolean(record, "wholeWord", channel);
  const sourceId =
    record.sourceId !== undefined
      ? requireSourceRefId(record, "sourceId", channel)
      : undefined;
  const parseGlobList = (
    key: "includeGlobs" | "excludeGlobs",
  ): string[] | undefined => {
    const raw = record[key];
    if (raw === undefined) {
      return undefined;
    }
    if (!Array.isArray(raw) || raw.length > 32) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${key} must be an array of at most 32 glob strings.`,
        channel,
      );
    }
    const out: string[] = [];
    for (const entry of raw) {
      if (typeof entry !== "string" || entry.length > 256) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `${key} entries must be strings of at most 256 characters.`,
          channel,
        );
      }
      assertNoControlOrNul(entry, key, channel);
      const trimmed = entry.trim();
      if (trimmed.length > 0) {
        out.push(trimmed);
      }
    }
    return out;
  };
  const includeGlobs = parseGlobList("includeGlobs");
  const excludeGlobs = parseGlobList("excludeGlobs");
  const maxMatches = optionalBoundedInt(
    record,
    "maxMatches",
    1,
    MAX_VAULT_GREP_MAX_MATCHES,
    channel,
  );
  const offset = optionalBoundedInt(record, "offset", 0, 1_000_000, channel);
  const contextLines = optionalBoundedInt(
    record,
    "contextLines",
    0,
    MAX_VAULT_GREP_CONTEXT_LINES,
    channel,
  );

  if (mode === "regex") {
    try {
      validateSafeRegexPattern(rawPattern);
      new RegExp(rawPattern, caseSensitive ? "g" : "gi");
    } catch (error: unknown) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        error instanceof Error ? error.message : String(error),
        channel,
      );
    }
  }

  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    pattern: rawPattern,
    ...(mode !== undefined ? { mode } : {}),
    ...(caseSensitive !== undefined ? { caseSensitive } : {}),
    ...(wholeWord !== undefined ? { wholeWord } : {}),
    ...(sourceId !== undefined ? { sourceId } : {}),
    ...(includeGlobs !== undefined ? { includeGlobs } : {}),
    ...(excludeGlobs !== undefined ? { excludeGlobs } : {}),
    ...(maxMatches !== undefined ? { maxMatches } : {}),
    ...(offset !== undefined ? { offset } : {}),
    ...(contextLines !== undefined ? { contextLines } : {}),
  };
}

export type {
  AgentCancelRunRequest,
  AgentCancelRunResult,
  AgentGetSessionHistoryRequest,
  AgentGetSessionHistoryResult,
  AgentListSessionsRequest,
  AgentListSessionsResult,
  AgentResolveApprovalRequest,
  AgentResolveApprovalResult,
  AgentRunnerStreamEvent,
  AgentSessionSummary,
  AgentStartRunAcpConfig,
  AgentStartRunCanvasContext,
  AgentStartRunCanvasSelection,
  AgentStartRunRequest,
  AgentStartRunResult,
  ContextInspectPromptRevisionItem,
  ContextInspectSessionRequest,
  ContextInspectSessionResult,
  ContextInspectSessionTotals,
  ContextInspectSnapshotRefSummary,
  ContextInspectSnapshotRequest,
  ContextInspectSnapshotResult,
  ContextInspectSnapshotToolCallSummary,
  ContextRollbackRevisionRequest,
  ContextRollbackRevisionResult,
};

const AGENT_SESSION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const AGENT_TURN_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,191}$/;
const SHA256_REVISION_ID_RE = /^[0-9a-fA-F]{64}$/;
const AGENT_RUN_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const AGENT_APPROVAL_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const AGENT_PROVIDER_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;
const MAX_AGENT_QUESTION_BYTES = 512 * 1024;
const VALID_AGENT_APPROVAL_DECISIONS: ReadonlySet<string> = new Set([
  "approve_once",
  "allow_session",
  "deny",
]);
const VALID_AGENT_PROVIDER_KINDS: ReadonlySet<string> = new Set([
  "cloud",
  "intranet",
  "local",
]);
const VALID_AGENT_RUNTIME_KINDS: ReadonlySet<string> = new Set([
  "builtin",
  "acp",
]);
const VALID_ACP_DEPLOYMENTS: ReadonlySet<string> = new Set([
  "cloud-subscription",
  "intranet-only",
  "local-only",
]);
const VALID_ACP_AUTH_MODES: ReadonlySet<string> = new Set([
  "external-subscription",
  "local-or-subscription",
  "intranet-token",
  "none",
]);
const VALID_GRANT_MODES: ReadonlySet<string> = new Set([
  "allow",
  "prompt",
  "deny",
]);
const ACP_AS_OF_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_ACP_ARRAY_ITEMS = 256;

function isValidCalendarDate(dateStr: string): boolean {
  const match = ACP_AS_OF_DATE_RE.exec(dateStr);
  if (match === null) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function assertBoundedArray(
  raw: unknown,
  fieldPath: string,
  channel: string,
  mustBeStringsMsg: string,
): readonly unknown[] {
  if (!Array.isArray(raw)) {
    throw new IpcProtocolError("INVALID_PAYLOAD", mustBeStringsMsg, channel);
  }
  if (raw.length > MAX_ACP_ARRAY_ITEMS) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${fieldPath} exceeds maximum length of ${MAX_ACP_ARRAY_ITEMS}.`,
      channel,
    );
  }
  return raw as readonly unknown[];
}
const FORBIDDEN_CREDENTIAL_SECRET_KEY_RE =
  /^(?:api[_-]?key|secret|client[_-]?secret|token|access[_-]?token|refresh[_-]?token|password|passwd|passphrase|private[_-]?key|authorization)$/i;

function requireScopedIdentifier(
  record: Record<string, unknown>,
  field: string,
  pattern: RegExp,
  channel: string,
): string {
  const value = requireNonEmptyString(record, field, channel);
  if (!pattern.test(value)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid ${field}: "${value}".`,
      channel,
    );
  }
  return value;
}

function validateAgentPricing(
  rawPricing: unknown,
  channel: string,
): ProviderPricingConfig {
  const rec = assertPlainObject(rawPricing, channel);
  const checkUsd = (field: string, required: boolean): number | undefined => {
    const val = rec[field];
    if (val === undefined) {
      if (required) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `provider.pricing.${field} must be a finite non-negative number.`,
          channel,
        );
      }
      return undefined;
    }
    if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `provider.pricing.${field} must be a finite non-negative number.`,
        channel,
      );
    }
    return val;
  };
  const inputUsdPerMillion = checkUsd("inputUsdPerMillion", true)!;
  const outputUsdPerMillion = checkUsd("outputUsdPerMillion", true)!;
  const cachedInputUsdPerMillion = checkUsd("cachedInputUsdPerMillion", false);
  const cacheWriteInputUsdPerMillion = checkUsd(
    "cacheWriteInputUsdPerMillion",
    false,
  );
  return {
    inputUsdPerMillion,
    outputUsdPerMillion,
    ...(cachedInputUsdPerMillion !== undefined
      ? { cachedInputUsdPerMillion }
      : {}),
    ...(cacheWriteInputUsdPerMillion !== undefined
      ? { cacheWriteInputUsdPerMillion }
      : {}),
  };
}

function validateAgentCredentialHandle(
  rawCreds: unknown,
  channel: string,
): PluginCredentialHandle {
  const rec = assertPlainObject(rawCreds, channel);
  for (const key of Object.keys(rec)) {
    if (FORBIDDEN_CREDENTIAL_SECRET_KEY_RE.test(key)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `provider.credentials must not contain raw secret field "${key}".`,
        channel,
      );
    }
  }
  const keyRef = requireNonEmptyString(rec, "keyRef", channel);
  const profileId = requireNonEmptyString(rec, "profileId", channel);
  const headerName = optionalNonEmptyString(rec, "headerName", channel);
  return {
    keyRef,
    profileId,
    ...(headerName !== undefined ? { headerName } : {}),
  };
}

function validateAgentProviderConfig(
  rawProvider: unknown,
  channel: string,
  options: AgentProviderValidationOptions = {},
): AgentProviderConfig {
  const rec = assertPlainObject(rawProvider, channel);
  for (const key of Object.keys(rec)) {
    if (FORBIDDEN_CREDENTIAL_SECRET_KEY_RE.test(key)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `provider must not contain raw secret field "${key}".`,
        channel,
      );
    }
  }
  const id = requireScopedIdentifier(rec, "id", AGENT_PROVIDER_ID_RE, channel);
  const kind = requireNonEmptyString(rec, "kind", channel);
  if (!VALID_AGENT_PROVIDER_KINDS.has(kind)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported provider.kind: "${kind}".`,
      channel,
    );
  }
  const baseUrl = requireNonEmptyString(rec, "baseUrl", channel);
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "provider.baseUrl must be a valid HTTP(S) URL.",
      channel,
    );
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "provider.baseUrl must use http: or https: scheme.",
      channel,
    );
  }
  if (parsedUrl.username.length > 0 || parsedUrl.password.length > 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "provider.baseUrl must not contain embedded userinfo credentials.",
      channel,
    );
  }
  assertProviderEndpointDestinationPolicy({
    baseUrl,
    field: "provider.baseUrl",
    channel,
    ...(options.airGapped !== undefined
      ? { airGapped: options.airGapped }
      : {}),
    declaredKind: kind as AgentProviderKind,
  });
  const model = requireNonEmptyString(rec, "model", channel);
  const flagsRec = assertPlainObject(rec.featureFlags, channel);
  const readBoolFlag = (field: string): boolean => {
    const val = flagsRec[field];
    if (typeof val !== "boolean") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `provider.featureFlags.${field} must be a boolean.`,
        channel,
      );
    }
    return val;
  };
  const featureFlags: ProviderFeatureFlags = {
    toolCalling: readBoolFlag("toolCalling"),
    structuredJson: readBoolFlag("structuredJson"),
    vision: readBoolFlag("vision"),
    prefixCacheHint: readBoolFlag("prefixCacheHint"),
  };
  const pricing =
    rec.pricing !== undefined
      ? validateAgentPricing(rec.pricing, channel)
      : undefined;
  const credentialKeyRef = optionalNonEmptyString(
    rec,
    "credentialKeyRef",
    channel,
  );
  const credentials =
    rec.credentials !== undefined
      ? validateAgentCredentialHandle(rec.credentials, channel)
      : undefined;
  const apiKeyHeader = optionalNonEmptyString(rec, "apiKeyHeader", channel);
  const timeoutMs = optionalBoundedInt(rec, "timeoutMs", 100, 600_000, channel);
  const pluginId = optionalNonEmptyString(rec, "pluginId", channel);
  if (pluginId !== undefined && !PLUGIN_ID_RE.test(pluginId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid provider.pluginId: "${pluginId}".`,
      channel,
    );
  }
  const pluginProviderId = optionalNonEmptyString(
    rec,
    "pluginProviderId",
    channel,
  );
  if (
    pluginProviderId !== undefined &&
    !PLUGIN_CONTRIBUTION_ID_RE.test(pluginProviderId)
  ) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      `Invalid provider.pluginProviderId: "${pluginProviderId}".`,
      channel,
    );
  }
  if ((pluginId !== undefined) !== (pluginProviderId !== undefined)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "provider.pluginId and provider.pluginProviderId must be provided together.",
      channel,
    );
  }

  return {
    id,
    kind: kind as AgentProviderKind,
    baseUrl,
    model,
    featureFlags,
    ...(pricing !== undefined ? { pricing } : {}),
    ...(credentialKeyRef !== undefined ? { credentialKeyRef } : {}),
    ...(credentials !== undefined ? { credentials } : {}),
    ...(apiKeyHeader !== undefined ? { apiKeyHeader } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(pluginId !== undefined ? { pluginId } : {}),
    ...(pluginProviderId !== undefined ? { pluginProviderId } : {}),
  };
}

function validateAcpAdapterEntry(
  rawAdapter: unknown,
  channel: string,
): AcpRegistryEntry {
  const rec = assertPlainObject(rawAdapter, channel);
  const id = requireNonEmptyString(rec, "id", channel);
  const displayName = requireNonEmptyString(rec, "displayName", channel);
  const command = requireNonEmptyString(rec, "command", channel);
  const deployment = requireNonEmptyString(rec, "deployment", channel);
  if (!VALID_ACP_DEPLOYMENTS.has(deployment)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported acp.adapter.deployment: "${deployment}".`,
      channel,
    );
  }
  const authMode = requireNonEmptyString(rec, "authMode", channel);
  if (!VALID_ACP_AUTH_MODES.has(authMode)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported acp.adapter.authMode: "${authMode}".`,
      channel,
    );
  }
  const rawArgs = assertBoundedArray(
    rec.args,
    "acp.adapter.args",
    channel,
    "acp.adapter.args must be an array of strings.",
  );
  const args: string[] = [];
  for (let i = 0; i < rawArgs.length; i += 1) {
    const val = rawArgs[i];
    if (typeof val !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `acp.adapter.args[${i}] must be a string.`,
        channel,
      );
    }
    args.push(val);
  }
  let alternateCommands: readonly string[] | undefined;
  if (rec.alternateCommands !== undefined) {
    const rawAlts = assertBoundedArray(
      rec.alternateCommands,
      "acp.adapter.alternateCommands",
      channel,
      "acp.adapter.alternateCommands must be an array of strings.",
    );
    const alts: string[] = [];
    for (let i = 0; i < rawAlts.length; i += 1) {
      const val = rawAlts[i];
      if (typeof val !== "string") {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `acp.adapter.alternateCommands[${i}] must be a string.`,
          channel,
        );
      }
      alts.push(val);
    }
    alternateCommands = alts;
  }
  const official = optionalBoolean(rec, "official", channel);
  const description = optionalNonEmptyString(rec, "description", channel);
  try {
    return validateAcpRegistryEntry({
      id,
      displayName,
      command,
      ...(alternateCommands !== undefined ? { alternateCommands } : {}),
      args,
      deployment: deployment as AcpRegistryEntry["deployment"],
      authMode: authMode as AcpRegistryEntry["authMode"],
      ...(official !== undefined ? { official } : {}),
      ...(description !== undefined ? { description } : {}),
    });
  } catch (error: unknown) {
    if (error instanceof AcpClientError) {
      throw new IpcProtocolError("INVALID_PAYLOAD", error.message, channel);
    }
    throw error;
  }
}

function validateAgentStartRunAcpConfig(
  rawAcp: unknown,
  channel: string,
): AgentStartRunAcpConfig {
  const rec = assertPlainObject(rawAcp, channel);
  const adapterId =
    rec.adapterId !== undefined
      ? requireScopedIdentifier(rec, "adapterId", AGENT_PROVIDER_ID_RE, channel)
      : undefined;
  const adapter =
    rec.adapter !== undefined
      ? validateAcpAdapterEntry(rec.adapter, channel)
      : undefined;
  const cwd = optionalNonEmptyString(rec, "cwd", channel);
  if (cwd !== undefined) {
    assertNoControlOrNul(cwd, "acp.cwd", channel);
    if (cwd.split(/[\\/]+/).includes("..")) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "acp.cwd must not contain '..' traversal segments.",
        channel,
      );
    }
  }
  let vaultWriteGrant: CapabilityGrantMode | undefined;
  if (rec.vaultWriteGrant !== undefined) {
    const rawGrant = requireNonEmptyString(rec, "vaultWriteGrant", channel);
    if (!VALID_GRANT_MODES.has(rawGrant)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported acp.vaultWriteGrant: "${rawGrant}".`,
        channel,
      );
    }
    vaultWriteGrant = rawGrant as CapabilityGrantMode;
  }
  const mcpReadOnly = optionalBoolean(rec, "mcpReadOnly", channel);
  let maxRevealOrdinal: number | null | undefined;
  if (rec.maxRevealOrdinal !== undefined) {
    if (rec.maxRevealOrdinal === null) {
      maxRevealOrdinal = null;
    } else {
      maxRevealOrdinal = optionalBoundedInt(
        rec,
        "maxRevealOrdinal",
        0,
        Number.MAX_SAFE_INTEGER,
        channel,
      );
    }
  }
  let asOf: string | null | undefined;
  if (rec.asOf !== undefined) {
    if (rec.asOf === null) {
      asOf = null;
    } else {
      const dateStr = requireNonEmptyString(rec, "asOf", channel);
      if (!isValidCalendarDate(dateStr)) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          'acp.asOf must be a valid calendar date matching "YYYY-MM-DD".',
          channel,
        );
      }
      asOf = dateStr;
    }
  }
  let allowedSourceRefIds: readonly string[] | undefined;
  if (rec.allowedSourceRefIds !== undefined) {
    const rawSourceIds = assertBoundedArray(
      rec.allowedSourceRefIds,
      "acp.allowedSourceRefIds",
      channel,
      "acp.allowedSourceRefIds must be an array of strings.",
    );
    const list: string[] = [];
    for (let i = 0; i < rawSourceIds.length; i += 1) {
      const val = rawSourceIds[i];
      if (typeof val !== "string" || !AGENT_SESSION_ID_RE.test(val.trim())) {
        throw new IpcProtocolError(
          "INVALID_IDENTIFIER",
          `Invalid acp.allowedSourceRefIds[${i}].`,
          channel,
        );
      }
      list.push(val.trim());
    }
    allowedSourceRefIds = list;
  }
  let allowedEnvKeys: readonly string[] | undefined;
  if (rec.allowedEnvKeys !== undefined) {
    const rawEnvKeys = assertBoundedArray(
      rec.allowedEnvKeys,
      "acp.allowedEnvKeys",
      channel,
      "acp.allowedEnvKeys must be an array of strings.",
    );
    const list: string[] = [];
    for (let i = 0; i < rawEnvKeys.length; i += 1) {
      const val = rawEnvKeys[i];
      if (typeof val !== "string" || val.trim().length === 0) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `acp.allowedEnvKeys[${i}] must be a non-empty string.`,
          channel,
        );
      }
      assertNoControlOrNul(val, `acp.allowedEnvKeys[${i}]`, channel);
      list.push(val.trim());
    }
    allowedEnvKeys = list;
  }

  return {
    ...(adapterId !== undefined ? { adapterId } : {}),
    ...(adapter !== undefined ? { adapter } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
    ...(vaultWriteGrant !== undefined ? { vaultWriteGrant } : {}),
    ...(mcpReadOnly !== undefined ? { mcpReadOnly } : {}),
    ...(maxRevealOrdinal !== undefined ? { maxRevealOrdinal } : {}),
    ...(asOf !== undefined ? { asOf } : {}),
    ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
    ...(allowedEnvKeys !== undefined ? { allowedEnvKeys } : {}),
  };
}

function validateAgentStartRunCanvasSelection(
  raw: unknown,
  channel: string,
): AgentStartRunCanvasSelection {
  const rec = assertPlainObject(raw, channel);
  const parseIds = (
    field: "nodeIds" | "edgeIds" | "strokeIds",
  ): string[] | undefined => {
    const value = rec[field];
    if (value === undefined) {
      return undefined;
    }
    if (!Array.isArray(value)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `canvasContext.selection.${field} must be an array of strings.`,
        channel,
      );
    }
    if (value.length > 32) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `canvasContext.selection.${field} must not exceed 32 entries.`,
        channel,
      );
    }
    const out: string[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i];
      if (typeof item !== "string" || !AGENT_SESSION_ID_RE.test(item)) {
        throw new IpcProtocolError(
          "INVALID_IDENTIFIER",
          `Invalid canvasContext.selection.${field}[${i}].`,
          channel,
        );
      }
      if (!out.includes(item)) {
        out.push(item);
      }
    }
    return out;
  };
  const nodeIds = parseIds("nodeIds");
  const edgeIds = parseIds("edgeIds");
  const strokeIds = parseIds("strokeIds");
  let summary: string | undefined;
  if (rec.summary !== undefined) {
    const rawSummary = requireNonEmptyString(rec, "summary", channel);
    assertNoControlOrNul(
      rawSummary,
      "canvasContext.selection.summary",
      channel,
      "multiline",
    );
    if (rawSummary.length > 512) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "canvasContext.selection.summary must not exceed 512 characters.",
        channel,
      );
    }
    summary = rawSummary;
  }
  return {
    ...(nodeIds !== undefined ? { nodeIds } : {}),
    ...(edgeIds !== undefined ? { edgeIds } : {}),
    ...(strokeIds !== undefined ? { strokeIds } : {}),
    ...(summary !== undefined ? { summary } : {}),
  };
}

function validateAgentStartRunCanvasContext(
  raw: unknown,
  channel: string,
): AgentStartRunCanvasContext {
  const rec = assertPlainObject(raw, channel);
  let filePath: string | undefined;
  if (rec.filePath !== undefined) {
    const rawPath = requireNonEmptyString(rec, "filePath", channel);
    assertNoControlOrNul(rawPath, "canvasContext.filePath", channel);
    if (rawPath.length > 4096 || rawPath.split(/[\\/]+/).includes("..")) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "canvasContext.filePath must not contain traversal or exceed 4096 characters.",
        channel,
      );
    }
    if (!rawPath.toLowerCase().endsWith(".kvcanvas")) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        'canvasContext.filePath must reference a ".kvcanvas" file.',
        channel,
      );
    }
    filePath = rawPath;
  }
  let sourceRefId: string | undefined;
  if (rec.sourceRefId !== undefined) {
    sourceRefId = requireScopedIdentifier(
      rec,
      "sourceRefId",
      AGENT_SESSION_ID_RE,
      channel,
    );
  }
  let relativePath: string | undefined;
  if (rec.relativePath !== undefined) {
    const rawPath = requireNonEmptyString(rec, "relativePath", channel);
    assertNoControlOrNul(rawPath, "canvasContext.relativePath", channel);
    if (
      rawPath.length > 1024 ||
      rawPath.startsWith("/") ||
      rawPath.startsWith("\\") ||
      rawPath.includes("\\") ||
      rawPath.includes(":") ||
      rawPath
        .split("/")
        .some(
          (segment) =>
            segment.length === 0 || segment === "." || segment === "..",
        )
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "canvasContext.relativePath must be a safe Vault-relative POSIX path.",
        channel,
      );
    }
    if (!rawPath.toLowerCase().endsWith(".kvcanvas")) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        'canvasContext.relativePath must reference a ".kvcanvas" file.',
        channel,
      );
    }
    relativePath = rawPath;
  }
  if (filePath === undefined && relativePath === undefined) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "canvasContext requires filePath or relativePath.",
      channel,
    );
  }
  const selection =
    rec.selection !== undefined
      ? validateAgentStartRunCanvasSelection(rec.selection, channel)
      : undefined;
  return {
    ...(filePath !== undefined ? { filePath } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(relativePath !== undefined ? { relativePath } : {}),
    ...(selection !== undefined ? { selection } : {}),
  };
}

/**
 * Validates payload for `kveria:agent:startRun`.
 *
 * @param payload Raw IPC request payload.
 * @param options Optional Air-Gapped validation context.
 * @returns Validated `AgentStartRunRequest`.
 * @throws {IpcProtocolError} If `question`, `sessionId`, `vaultId`, or `provider` is invalid or polluted.
 */
export function validateAgentStartRunRequest(
  payload: unknown,
  options: AgentProviderValidationOptions = {},
): AgentStartRunRequest {
  const channel = IPC_CHANNELS.agentStartRun;
  const record = assertPlainObject(payload, channel);

  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const sessionId =
    record.sessionId !== undefined
      ? requireScopedIdentifier(
          record,
          "sessionId",
          AGENT_SESSION_ID_RE,
          channel,
        )
      : undefined;
  const title = optionalNonEmptyString(record, "title", channel);
  if (title !== undefined && title.length > 200) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "title must not exceed 200 characters.",
      channel,
    );
  }

  const rawQuestion = record.question;
  if (typeof rawQuestion !== "string") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "question must be a string.",
      channel,
    );
  }
  assertNoControlOrNul(rawQuestion, "question", channel, "multiline");
  const trimmedQuestion = rawQuestion.trim();
  if (trimmedQuestion.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "question must be a non-empty string.",
      channel,
    );
  }
  if (Buffer.byteLength(rawQuestion, "utf8") > MAX_AGENT_QUESTION_BYTES) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `question exceeds ${MAX_AGENT_QUESTION_BYTES} bytes.`,
      channel,
    );
  }

  let runtimeKind: InteractiveAgentKind | undefined;
  if (record.runtimeKind !== undefined) {
    const rawKind = requireNonEmptyString(record, "runtimeKind", channel);
    if (!VALID_AGENT_RUNTIME_KINDS.has(rawKind)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported runtimeKind: "${rawKind}".`,
        channel,
      );
    }
    runtimeKind = rawKind as InteractiveAgentKind;
  }

  const provider =
    record.provider !== undefined
      ? validateAgentProviderConfig(record.provider, channel, options)
      : undefined;
  const acp =
    record.acp !== undefined
      ? validateAgentStartRunAcpConfig(record.acp, channel)
      : undefined;
  const canvasContext =
    record.canvasContext !== undefined
      ? validateAgentStartRunCanvasContext(record.canvasContext, channel)
      : undefined;
  const maxOutputTokens = optionalBoundedInt(
    record,
    "maxOutputTokens",
    1,
    128_000,
    channel,
  );

  let temperature: number | undefined;
  if (record.temperature !== undefined) {
    if (
      typeof record.temperature !== "number" ||
      !Number.isFinite(record.temperature) ||
      record.temperature < 0 ||
      record.temperature > 2
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "temperature must be a finite number between 0 and 2.",
        channel,
      );
    }
    temperature = record.temperature;
  }

  const allowDegradedFallback = optionalBoolean(
    record,
    "allowDegradedFallback",
    channel,
  );
  const enableBuiltInTools = optionalBoolean(
    record,
    "enableBuiltInTools",
    channel,
  );
  const stream = optionalBoolean(record, "stream", channel);
  const l0SpanTopK = optionalBoundedInt(record, "l0SpanTopK", 1, 64, channel);
  const l0SpanBudgetBytes = optionalBoundedInt(
    record,
    "l0SpanBudgetBytes",
    256,
    65_536,
    channel,
  );

  let locale: LocaleId | undefined;
  if (record.locale !== undefined) {
    const rawLocale = requireNonEmptyString(record, "locale", channel);
    if (!SUPPORTED_LOCALES.includes(rawLocale as LocaleId)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported locale: "${rawLocale}".`,
        channel,
      );
    }
    locale = rawLocale as LocaleId;
  }

  let activeSkillNames: readonly string[] | undefined;
  if (record.activeSkillNames !== undefined) {
    if (!Array.isArray(record.activeSkillNames)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "activeSkillNames must be an array of strings.",
        channel,
      );
    }
    if (record.activeSkillNames.length > 32) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "activeSkillNames must not exceed 32 entries.",
        channel,
      );
    }
    const rawSkills: readonly unknown[] = record.activeSkillNames;
    const parsedSkills: string[] = [];
    for (let i = 0; i < rawSkills.length; i += 1) {
      const item = rawSkills[i];
      if (typeof item !== "string" || item.trim().length === 0) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `activeSkillNames[${i}] must be a non-empty string.`,
          channel,
        );
      }
      assertNoControlOrNul(item, `activeSkillNames[${i}]`, channel);
      parsedSkills.push(item.trim());
    }
    activeSkillNames = parsedSkills;
  }

  const autoMatchSkills = optionalBoolean(record, "autoMatchSkills", channel);

  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(title !== undefined ? { title } : {}),
    question: rawQuestion,
    ...(runtimeKind !== undefined ? { runtimeKind } : {}),
    ...(provider !== undefined ? { provider } : {}),
    ...(acp !== undefined ? { acp } : {}),
    ...(canvasContext !== undefined ? { canvasContext } : {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(allowDegradedFallback !== undefined ? { allowDegradedFallback } : {}),
    ...(enableBuiltInTools !== undefined ? { enableBuiltInTools } : {}),
    ...(stream !== undefined ? { stream } : {}),
    ...(l0SpanTopK !== undefined ? { l0SpanTopK } : {}),
    ...(l0SpanBudgetBytes !== undefined ? { l0SpanBudgetBytes } : {}),
    ...(locale !== undefined ? { locale } : {}),
    ...(activeSkillNames !== undefined ? { activeSkillNames } : {}),
    ...(autoMatchSkills !== undefined ? { autoMatchSkills } : {}),
  };
}

/**
 * Validates payload for `kveria:agent:cancelRun`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `AgentCancelRunRequest`.
 * @throws {IpcProtocolError} If `runId` is invalid or payload is polluted.
 */
export function validateAgentCancelRunRequest(
  payload: unknown,
): AgentCancelRunRequest {
  const channel = IPC_CHANNELS.agentCancelRun;
  const record = assertPlainObject(payload, channel);
  const runId = requireScopedIdentifier(
    record,
    "runId",
    AGENT_RUN_ID_RE,
    channel,
  );
  return { runId };
}

/**
 * Validates payload for `kveria:agent:resolveApproval`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `AgentResolveApprovalRequest`.
 * @throws {IpcProtocolError} If `runId`, `approvalId`, or `decision` is invalid.
 */
export function validateAgentResolveApprovalRequest(
  payload: unknown,
): AgentResolveApprovalRequest {
  const channel = IPC_CHANNELS.agentResolveApproval;
  const record = assertPlainObject(payload, channel);
  const runId = requireScopedIdentifier(
    record,
    "runId",
    AGENT_RUN_ID_RE,
    channel,
  );
  const approvalId = requireScopedIdentifier(
    record,
    "approvalId",
    AGENT_APPROVAL_ID_RE,
    channel,
  );
  const decision = requireNonEmptyString(record, "decision", channel);
  if (!VALID_AGENT_APPROVAL_DECISIONS.has(decision)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported agent approval decision: "${decision}".`,
      channel,
    );
  }
  return {
    runId,
    approvalId,
    decision: decision as AgentApprovalDecision,
  };
}

/**
 * Validates payload for `kveria:agent:listSessions`. Accepts `undefined` or `{ vaultId? }`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `AgentListSessionsRequest`.
 * @throws {IpcProtocolError} If `vaultId` is invalid or payload is polluted.
 */
export function validateAgentListSessionsRequest(
  payload: unknown,
): AgentListSessionsRequest {
  const channel = IPC_CHANNELS.agentListSessions;
  if (payload === undefined) {
    return {};
  }
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
  };
}

/**
 * Validates payload for `kveria:agent:getSessionHistory`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `AgentGetSessionHistoryRequest`.
 * @throws {IpcProtocolError} If `sessionId`, `vaultId`, or `limit` is invalid.
 */
export function validateAgentGetSessionHistoryRequest(
  payload: unknown,
): AgentGetSessionHistoryRequest {
  const channel = IPC_CHANNELS.agentGetSessionHistory;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const sessionId = requireScopedIdentifier(
    record,
    "sessionId",
    AGENT_SESSION_ID_RE,
    channel,
  );
  const limit = optionalBoundedInt(record, "limit", 1, 1000, channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    sessionId,
    ...(limit !== undefined ? { limit } : {}),
  };
}

/**
 * Validates payload for `kveria:context:inspectSession`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `ContextInspectSessionRequest`.
 * @throws {IpcProtocolError} If `sessionId`, `vaultId`, `redactContent`, or `limit` is invalid.
 */
export function validateContextInspectSessionRequest(
  payload: unknown,
): ContextInspectSessionRequest {
  const channel = IPC_CHANNELS.contextInspectSession;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const sessionId = requireScopedIdentifier(
    record,
    "sessionId",
    AGENT_SESSION_ID_RE,
    channel,
  );
  const redactContent = optionalBoolean(record, "redactContent", channel);
  const limit = optionalBoundedInt(record, "limit", 1, 1000, channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    sessionId,
    ...(redactContent !== undefined ? { redactContent } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

/**
 * Validates payload for `kveria:context:inspectSnapshot`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `ContextInspectSnapshotRequest`.
 * @throws {IpcProtocolError} If `turnId`, `vaultId`, or `redactContent` is invalid.
 */
export function validateContextInspectSnapshotRequest(
  payload: unknown,
): ContextInspectSnapshotRequest {
  const channel = IPC_CHANNELS.contextInspectSnapshot;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const turnId = requireScopedIdentifier(
    record,
    "turnId",
    AGENT_TURN_ID_RE,
    channel,
  );
  const redactContent = optionalBoolean(record, "redactContent", channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    turnId,
    ...(redactContent !== undefined ? { redactContent } : {}),
  };
}

/**
 * Validates payload for `kveria:context:rollbackRevision`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `ContextRollbackRevisionRequest`.
 * @throws {IpcProtocolError} If `revisionId`, `vaultId`, `sessionId`, or `reason` is invalid.
 */
export function validateContextRollbackRevisionRequest(
  payload: unknown,
): ContextRollbackRevisionRequest {
  const channel = IPC_CHANNELS.contextRollbackRevision;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const revisionId = requireScopedIdentifier(
    record,
    "revisionId",
    SHA256_REVISION_ID_RE,
    channel,
  ).toLowerCase();
  const applyImmediately = optionalBoolean(record, "applyImmediately", channel);
  const sessionId =
    record.sessionId !== undefined
      ? requireScopedIdentifier(
          record,
          "sessionId",
          AGENT_SESSION_ID_RE,
          channel,
        )
      : undefined;
  let reason: string | undefined;
  if (record.reason !== undefined) {
    if (typeof record.reason !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "reason must be a string.",
        channel,
      );
    }
    assertNoControlOrNul(record.reason, "reason", channel);
    if (Buffer.byteLength(record.reason, "utf8") > 512) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "reason must not exceed 512 bytes.",
        channel,
      );
    }
    const trimmedReason = record.reason.trim();
    if (trimmedReason.length > 0) {
      reason = trimmedReason;
    }
  }
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    revisionId,
    ...(applyImmediately !== undefined ? { applyImmediately } : {}),
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(reason !== undefined ? { reason } : {}),
  };
}

/** Layer visibility mode accepted by `kveria:graph:project`. */
export type GraphLayerMode = "l0_only" | "l1_only" | "l0_l1";

/** Commit summary entry returned alongside a projected semantic graph. */
export interface GraphCommitSummary {
  readonly commitSeq: number;
  readonly commitId: string;
  readonly revealOrdinal: number;
  readonly stage: string;
  readonly createdAt: string;
}

/** IPC request payload for `kveria:graph:project`. */
export interface GraphProjectRequest {
  readonly vaultId?: string;
  readonly layerMode?: GraphLayerMode;
  readonly focusNodeId?: string | null;
  readonly depth?: number;
  readonly includeInvalidated?: boolean;
  readonly includeNeedsReview?: boolean;
  readonly includeIdentityLinks?: boolean;
  readonly includeGroundingEdges?: boolean;
  readonly asOfCommitSeq?: number;
  readonly asOfTimestamp?: string;
  readonly horizon?: number | null;
  readonly maxRevealOrdinal?: number | null;
  readonly maxCharEnd?: number | null;
  readonly scopeFilter?: string | null;
  readonly maxNodes?: number;
  readonly maxEdges?: number;
  readonly autoWarmCache?: boolean;
  readonly fileGroups?: readonly VaultFileGroup[];
}

/** IPC response payload for `kveria:graph:project`. */
export interface GraphProjectResponse {
  readonly vaultId: string;
  readonly layerMode: GraphLayerMode;
  readonly projection: VaultSemanticProjection;
  readonly commits: readonly GraphCommitSummary[];
}

const VALID_GRAPH_LAYER_MODES: ReadonlySet<string> = new Set([
  "l0_only",
  "l1_only",
  "l0_l1",
]);
const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}$/;

function optionalNullableNonNegativeInt(
  record: Record<string, unknown>,
  field: string,
  max: number,
  channel: string,
): number | null | undefined {
  const value = record[field];
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > max
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be an integer between 0 and ${max}, or null.`,
      channel,
    );
  }
  return value;
}

function validateIsoDateOrTimestamp(raw: string, channel: string): string {
  const trimmed = raw.trim();
  if (trimmed.length < 10 || trimmed.length > 64) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Invalid asOfTimestamp "${raw}"; expected YYYY-MM-DD or ISO-8601 timestamp.`,
      channel,
    );
  }
  const datePart = trimmed.slice(0, 10);
  if (!ISO_DATE_PREFIX_RE.test(datePart)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Invalid asOfTimestamp "${raw}"; expected YYYY-MM-DD prefix.`,
      channel,
    );
  }
  const year = Number(datePart.slice(0, 4));
  const month = Number(datePart.slice(5, 7));
  const day = Number(datePart.slice(8, 10));
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const maxDays = [
    31,
    isLeap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  const monthMax = maxDays[month - 1] ?? 0;
  if (year === 0 || month < 1 || month > 12 || day < 1 || day > monthMax) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Invalid calendar date in asOfTimestamp "${raw}".`,
      channel,
    );
  }
  if (trimmed.length > 10 && Number.isNaN(Date.parse(trimmed))) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Invalid ISO-8601 timestamp in asOfTimestamp "${raw}".`,
      channel,
    );
  }
  return trimmed;
}

/**
 * Validates payload for `kveria:graph:project`.
 *
 * @param payload Raw IPC request payload (`undefined` or `GraphProjectRequest`).
 * @returns Validated `GraphProjectRequest`.
 * @throws {IpcProtocolError} If layer mode, bounds, horizon, timestamp, or identifiers are invalid.
 */
export function validateGraphProjectRequest(
  payload: unknown,
): GraphProjectRequest {
  const channel = IPC_CHANNELS.graphProject;
  if (payload === undefined) {
    return {};
  }
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;

  let layerMode: GraphLayerMode | undefined;
  if (record.layerMode !== undefined) {
    const rawMode = requireNonEmptyString(record, "layerMode", channel);
    if (!VALID_GRAPH_LAYER_MODES.has(rawMode)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported layerMode: "${rawMode}". Expected "l0_only", "l1_only", or "l0_l1".`,
        channel,
      );
    }
    layerMode = rawMode as GraphLayerMode;
  }

  let focusNodeId: string | null | undefined;
  if (record.focusNodeId !== undefined) {
    if (record.focusNodeId === null) {
      focusNodeId = null;
    } else {
      const cleaned = requireNonEmptyString(record, "focusNodeId", channel);
      if (cleaned.length > 256) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "focusNodeId must not exceed 256 characters.",
          channel,
        );
      }
      focusNodeId = cleaned;
    }
  }

  const depth = optionalBoundedInt(record, "depth", 0, 6, channel);
  const includeInvalidated = optionalBoolean(
    record,
    "includeInvalidated",
    channel,
  );
  const includeNeedsReview = optionalBoolean(
    record,
    "includeNeedsReview",
    channel,
  );
  const includeIdentityLinks = optionalBoolean(
    record,
    "includeIdentityLinks",
    channel,
  );
  const includeGroundingEdges = optionalBoolean(
    record,
    "includeGroundingEdges",
    channel,
  );
  const autoWarmCache = optionalBoolean(record, "autoWarmCache", channel);

  const asOfCommitSeq = optionalBoundedInt(
    record,
    "asOfCommitSeq",
    0,
    10_000_000,
    channel,
  );

  let asOfTimestamp: string | undefined;
  if (record.asOfTimestamp !== undefined) {
    const rawTs = requireNonEmptyString(record, "asOfTimestamp", channel);
    asOfTimestamp = validateIsoDateOrTimestamp(rawTs, channel);
  }

  const horizon = optionalNullableNonNegativeInt(
    record,
    "horizon",
    10_000_000,
    channel,
  );
  const maxRevealOrdinal = optionalNullableNonNegativeInt(
    record,
    "maxRevealOrdinal",
    10_000_000,
    channel,
  );
  const maxCharEnd = optionalNullableNonNegativeInt(
    record,
    "maxCharEnd",
    1_000_000_000,
    channel,
  );

  let scopeFilter: string | null | undefined;
  if (record.scopeFilter !== undefined) {
    scopeFilter =
      record.scopeFilter === null
        ? null
        : requireNonEmptyString(record, "scopeFilter", channel);
  }

  const maxNodes = optionalBoundedInt(record, "maxNodes", 1, 2000, channel);
  const maxEdges = optionalBoundedInt(record, "maxEdges", 1, 5000, channel);
  const fileGroups =
    record.fileGroups !== undefined
      ? validateFileGroups(record.fileGroups, channel)
      : undefined;

  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(layerMode !== undefined ? { layerMode } : {}),
    ...(focusNodeId !== undefined ? { focusNodeId } : {}),
    ...(depth !== undefined ? { depth } : {}),
    ...(includeInvalidated !== undefined ? { includeInvalidated } : {}),
    ...(includeNeedsReview !== undefined ? { includeNeedsReview } : {}),
    ...(includeIdentityLinks !== undefined ? { includeIdentityLinks } : {}),
    ...(includeGroundingEdges !== undefined ? { includeGroundingEdges } : {}),
    ...(asOfCommitSeq !== undefined ? { asOfCommitSeq } : {}),
    ...(asOfTimestamp !== undefined ? { asOfTimestamp } : {}),
    ...(horizon !== undefined ? { horizon } : {}),
    ...(maxRevealOrdinal !== undefined ? { maxRevealOrdinal } : {}),
    ...(maxCharEnd !== undefined ? { maxCharEnd } : {}),
    ...(scopeFilter !== undefined ? { scopeFilter } : {}),
    ...(maxNodes !== undefined ? { maxNodes } : {}),
    ...(maxEdges !== undefined ? { maxEdges } : {}),
    ...(autoWarmCache !== undefined ? { autoWarmCache } : {}),
    ...(fileGroups !== undefined ? { fileGroups } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:getMountStatus`.
 *
 * @param payload Raw IPC request payload (`undefined` or `{ vaultId? }`).
 * @returns Validated `VaultGetMountStatusRequest`.
 * @throws {IpcProtocolError} If `vaultId` is invalid or payload is malformed.
 */
export function validateVaultGetMountStatusRequest(
  payload: unknown,
): VaultGetMountStatusRequest {
  const channel = IPC_CHANNELS.vaultGetMountStatus;
  if (payload === undefined) {
    return {};
  }
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:saveAttachment`, enforcing identifier
 * confinement, traversal-free absolute `activeNotePath`, single-segment
 * `fileName`, safe attachment MIME allowlist, strict base64 encoding, and
 * bounded binary size (`MAX_ATTACHMENT_BINARY_BYTES`).
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultSaveAttachmentRequest`.
 * @throws {IpcProtocolError} On malformed base64, oversize binary, unsupported MIME, or traversal.
 */
export function validateVaultSaveAttachmentRequest(
  payload: unknown,
): VaultSaveAttachmentRequest {
  const channel = IPC_CHANNELS.vaultSaveAttachment;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const activeNotePath = optionalConfinedAbsolutePath(
    record,
    "activeNotePath",
    channel,
  );
  const activeSourceRefId =
    record.activeSourceRefId !== undefined
      ? requireSourceRefId(record, "activeSourceRefId", channel)
      : undefined;
  const fileNameRaw = optionalNonEmptyString(record, "fileName", channel);
  const fileName =
    fileNameRaw !== undefined
      ? validateSafeSingleSegmentName(fileNameRaw, "fileName", channel)
      : undefined;
  const mimeType = optionalNonEmptyString(record, "mimeType", channel);
  const resolvedType = resolveSafeAttachmentType(mimeType, fileName);
  if (resolvedType === null) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Unsupported or mismatched attachment type (${mimeType ?? "unknown"} / ${fileName ?? "unnamed"}).`,
      channel,
    );
  }

  const rawDataBase64 = requireNonEmptyString(record, "dataBase64", channel);
  const compactBase64 = rawDataBase64.replace(/\s+/g, "");
  if (
    compactBase64.length === 0 ||
    compactBase64.length > MAX_ATTACHMENT_BASE64_LENGTH ||
    compactBase64.length % 4 !== 0 ||
    !STRICT_BASE64_RE.test(compactBase64)
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "dataBase64 must be a valid bounded base64-encoded binary payload.",
      channel,
    );
  }
  const decodedBytes = Buffer.from(compactBase64, "base64");
  if (
    decodedBytes.byteLength === 0 ||
    decodedBytes.byteLength > MAX_ATTACHMENT_BINARY_BYTES
  ) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Attachment payload exceeds ${MAX_ATTACHMENT_BINARY_BYTES} bytes or is empty.`,
      channel,
    );
  }

  const isClipboardPaste = optionalBoolean(record, "isClipboardPaste", channel);
  const altText = optionalNonEmptyString(record, "altText", channel);
  if (altText !== undefined && altText.length > 512) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "altText exceeds maximum length (512 characters).",
      channel,
    );
  }

  let storageMode: VaultAttachmentStorageMode | undefined;
  if (record.storageMode !== undefined) {
    const rawMode = requireNonEmptyString(record, "storageMode", channel);
    if (!VALID_ATTACHMENT_STORAGE_MODES.has(rawMode)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported storageMode: "${rawMode}".`,
        channel,
      );
    }
    storageMode = rawMode as VaultAttachmentStorageMode;
  }

  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(activeNotePath !== undefined ? { activeNotePath } : {}),
    ...(activeSourceRefId !== undefined ? { activeSourceRefId } : {}),
    ...(fileName !== undefined ? { fileName } : {}),
    mimeType: resolvedType.mimeType,
    dataBase64: compactBase64,
    ...(isClipboardPaste !== undefined ? { isClipboardPaste } : {}),
    ...(altText !== undefined ? { altText } : {}),
    ...(storageMode !== undefined ? { storageMode } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:findUnusedAttachments`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultFindUnusedAttachmentsRequest`.
 * @throws {IpcProtocolError} On invalid `vaultId` or non-plain object payload.
 */
export function validateVaultFindUnusedAttachmentsRequest(
  payload: unknown,
): VaultFindUnusedAttachmentsRequest {
  const channel = IPC_CHANNELS.vaultFindUnusedAttachments;
  if (payload === undefined) {
    return {};
  }
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:setMountOverride`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultSetMountOverrideRequest`.
 * @throws {IpcProtocolError} If identifiers, override fields, or path safety checks fail.
 */
export function validateVaultSetMountOverrideRequest(
  payload: unknown,
): VaultSetMountOverrideRequest {
  const channel = IPC_CHANNELS.vaultSetMountOverride;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const sourceRefId = requireSourceRefId(record, "sourceRefId", channel);
  const clearOverride = optionalBoolean(record, "clearOverride", channel);
  const offlineOnDevice = optionalBoolean(record, "offlineOnDevice", channel);
  const localRootUriOrPath = optionalNonEmptyString(
    record,
    "localRootUriOrPath",
    channel,
  );

  if (localRootUriOrPath !== undefined) {
    let decodedForTraversal = localRootUriOrPath;
    if (/^file:\/\//i.test(localRootUriOrPath)) {
      try {
        decodedForTraversal = decodeURIComponent(localRootUriOrPath);
      } catch {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `Mount override path contains malformed percent-encoding: "${localRootUriOrPath}".`,
          channel,
        );
      }
    }
    if (
      hasParentTraversalSegment(localRootUriOrPath) ||
      hasParentTraversalSegment(decodedForTraversal)
    ) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `Mount override path must not contain '..' traversal segments: "${localRootUriOrPath}".`,
        channel,
      );
    }
  }

  if (clearOverride === true) {
    if (localRootUriOrPath !== undefined || offlineOnDevice !== undefined) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "clearOverride cannot be combined with localRootUriOrPath or offlineOnDevice.",
        channel,
      );
    }
    return {
      ...(vaultId !== undefined ? { vaultId } : {}),
      sourceRefId,
      clearOverride: true,
    };
  }

  if (localRootUriOrPath !== undefined && offlineOnDevice === true) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "localRootUriOrPath cannot be combined with offlineOnDevice: true.",
      channel,
    );
  }

  if (localRootUriOrPath === undefined && offlineOnDevice !== true) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "Mount override requires localRootUriOrPath, offlineOnDevice: true, or clearOverride: true.",
      channel,
    );
  }

  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    sourceRefId,
    ...(localRootUriOrPath !== undefined ? { localRootUriOrPath } : {}),
    ...(offlineOnDevice !== undefined ? { offlineOnDevice } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:updateAttachmentSettings`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultUpdateAttachmentSettingsRequest`.
 * @throws {IpcProtocolError} On invalid `vaultId`, `attachmentStorageMode`, or `compressOversizedImages`.
 */
export function validateVaultUpdateAttachmentSettingsRequest(
  payload: unknown,
): VaultUpdateAttachmentSettingsRequest {
  const channel = IPC_CHANNELS.vaultUpdateAttachmentSettings;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  let attachmentStorageMode: VaultAttachmentStorageMode | undefined;
  if (record.attachmentStorageMode !== undefined) {
    const rawMode = requireNonEmptyString(
      record,
      "attachmentStorageMode",
      channel,
    );
    if (!VALID_ATTACHMENT_STORAGE_MODES.has(rawMode)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Unsupported attachmentStorageMode: "${rawMode}".`,
        channel,
      );
    }
    attachmentStorageMode = rawMode as VaultAttachmentStorageMode;
  }
  const compressOversizedImages = optionalBoolean(
    record,
    "compressOversizedImages",
    channel,
  );
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(attachmentStorageMode !== undefined ? { attachmentStorageMode } : {}),
    ...(compressOversizedImages !== undefined
      ? { compressOversizedImages }
      : {}),
  };
}

const MAX_ANNOTATION_TEXT_BYTES = 200_000;

function requireAnnotationDocId(
  record: Record<string, unknown>,
  channel: string,
): string {
  const raw = requireNonEmptyString(record, "docId", channel);
  try {
    return validateSafeAnnotationDocId(raw);
  } catch (error: unknown) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      error instanceof Error ? error.message : "Invalid annotation docId.",
      channel,
    );
  }
}

function requireAnnotationAnchorId(
  record: Record<string, unknown>,
  channel: string,
): string {
  const raw = requireNonEmptyString(record, "anchorId", channel);
  try {
    return validateSafeAnchorId(raw);
  } catch (error: unknown) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      error instanceof Error ? error.message : "Invalid visual anchorId.",
      channel,
    );
  }
}

function optionalAnnotationText(
  record: Record<string, unknown>,
  field: string,
  channel: string,
): string | undefined {
  const value = record[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a string when provided.`,
      channel,
    );
  }
  assertNoControlOrNul(value, field, channel, "multiline");
  if (Buffer.byteLength(value, "utf8") > MAX_ANNOTATION_TEXT_BYTES) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} exceeds ${MAX_ANNOTATION_TEXT_BYTES} bytes.`,
      channel,
    );
  }
  return value;
}

function validateVisualAnnotationInputPayload(
  raw: unknown,
  channel: string,
): VisualAnnotationInput {
  const record = assertPlainObject(raw, channel);
  const anchorId = requireAnnotationAnchorId(record, channel);
  const rawPage = record.pageOrEntry;
  if (typeof rawPage !== "string" && typeof rawPage !== "number") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "annotation.pageOrEntry must be a string or non-negative integer.",
      channel,
    );
  }
  let pageOrEntry: string;
  try {
    pageOrEntry = normalizePageOrEntry(rawPage);
  } catch (error: unknown) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      error instanceof Error ? error.message : "Invalid pageOrEntry.",
      channel,
    );
  }

  const rawBbox = record.normalizedBbox;
  if (rawBbox === undefined || rawBbox === null) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "annotation.normalizedBbox is required.",
      channel,
    );
  }
  const bboxRecord = assertPlainObject(rawBbox, channel);
  const bboxCandidate = {
    x: bboxRecord.x,
    y: bboxRecord.y,
    width: bboxRecord.width,
    height: bboxRecord.height,
  };
  if (!validateVisualAnnotationBbox(bboxCandidate)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "annotation.normalizedBbox must satisfy [0..1] normalized bounds.",
      channel,
    );
  }

  const candidate: Record<string, unknown> = {
    anchorId,
    pageOrEntry,
    normalizedBbox: bboxCandidate,
  };
  for (const field of [
    "pageSha256",
    "cropSha256",
    "color",
    "marginNote",
    "machineOcrText",
    "userCorrectedText",
    "createdAt",
    "updatedAt",
  ] as const) {
    if (record[field] !== undefined) {
      if (
        field === "marginNote" ||
        field === "machineOcrText" ||
        field === "userCorrectedText"
      ) {
        candidate[field] = optionalAnnotationText(record, field, channel);
      } else {
        if (typeof record[field] !== "string") {
          throw new IpcProtocolError(
            "INVALID_PAYLOAD",
            `annotation.${field} must be a string when provided.`,
            channel,
          );
        }
        assertNoControlOrNul(
          String(record[field]),
          `annotation.${field}`,
          channel,
        );
        candidate[field] = record[field];
      }
    }
  }

  try {
    normalizeVisualAnnotationEntry(
      candidate as unknown as VisualAnnotationInput,
      "1970-01-01T00:00:00.000Z",
    );
  } catch (error: unknown) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      error instanceof Error
        ? error.message
        : "Invalid visual annotation payload.",
      channel,
    );
  }

  return candidate as unknown as VisualAnnotationInput;
}

/**
 * Validates payload for `kveria:vault:readAnnotations`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultReadAnnotationsRequest`.
 * @throws {IpcProtocolError} On invalid `vaultId` or `docId`.
 */
export function validateVaultReadAnnotationsRequest(
  payload: unknown,
): VaultReadAnnotationsRequest {
  const channel = IPC_CHANNELS.vaultReadAnnotations;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const docId = requireAnnotationDocId(record, channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    docId,
  };
}

/**
 * Validates payload for `kveria:vault:upsertAnnotation`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultUpsertAnnotationRequest`.
 * @throws {IpcProtocolError} On invalid `docId`, `vaultId`, or annotation fields.
 */
export function validateVaultUpsertAnnotationRequest(
  payload: unknown,
): VaultUpsertAnnotationRequest {
  const channel = IPC_CHANNELS.vaultUpsertAnnotation;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const docId = requireAnnotationDocId(record, channel);
  const annotation = validateVisualAnnotationInputPayload(
    record.annotation,
    channel,
  );
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    docId,
    annotation,
  };
}

/**
 * Validates payload for `kveria:vault:applyUserOcrCorrection`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultApplyUserOcrCorrectionRequest`.
 * @throws {IpcProtocolError} On invalid identifiers or OCR text encoding.
 */
export function validateVaultApplyUserOcrCorrectionRequest(
  payload: unknown,
): VaultApplyUserOcrCorrectionRequest {
  const channel = IPC_CHANNELS.vaultApplyUserOcrCorrection;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const docId = requireAnnotationDocId(record, channel);
  const anchorId = requireAnnotationAnchorId(record, channel);
  const userCorrectedText = optionalAnnotationText(
    record,
    "userCorrectedText",
    channel,
  );
  if (userCorrectedText === undefined) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "userCorrectedText is required.",
      channel,
    );
  }
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    docId,
    anchorId,
    userCorrectedText,
  };
}

/**
 * Validates payload for `kveria:vault:applyMachineOcr`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultApplyMachineOcrRequest`.
 * @throws {IpcProtocolError} On invalid identifiers, OCR text, or crop digest.
 */
export function validateVaultApplyMachineOcrRequest(
  payload: unknown,
): VaultApplyMachineOcrRequest {
  const channel = IPC_CHANNELS.vaultApplyMachineOcr;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const docId = requireAnnotationDocId(record, channel);
  const anchorId = requireAnnotationAnchorId(record, channel);
  const machineOcrText = optionalAnnotationText(
    record,
    "machineOcrText",
    channel,
  );
  if (machineOcrText === undefined) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "machineOcrText is required.",
      channel,
    );
  }
  let cropSha256: string | undefined;
  if (record.cropSha256 !== undefined) {
    const rawHash = requireNonEmptyString(record, "cropSha256", channel);
    if (!SHA256_HEX_RE.test(rawHash)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "cropSha256 must be a 64-character hexadecimal SHA-256 digest.",
        channel,
      );
    }
    cropSha256 = rawHash.toLowerCase();
  }
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    docId,
    anchorId,
    machineOcrText,
    ...(cropSha256 !== undefined ? { cropSha256 } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:deleteAnnotation`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultDeleteAnnotationRequest`.
 * @throws {IpcProtocolError} On invalid identifiers.
 */
export function validateVaultDeleteAnnotationRequest(
  payload: unknown,
): VaultDeleteAnnotationRequest {
  const channel = IPC_CHANNELS.vaultDeleteAnnotation;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const docId = requireAnnotationDocId(record, channel);
  const anchorId = requireAnnotationAnchorId(record, channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    docId,
    anchorId,
  };
}

/**
 * Validates payload for `kveria:vault:exportCompanionNote`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultExportCompanionNoteRequest`.
 * @throws {IpcProtocolError} On invalid identifiers, paths, filenames, or options.
 */
export function validateVaultExportCompanionNoteRequest(
  payload: unknown,
): VaultExportCompanionNoteRequest {
  const channel = IPC_CHANNELS.vaultExportCompanionNote;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const docId = requireAnnotationDocId(record, channel);
  const title = optionalNonEmptyString(record, "title", channel);
  const sourcePath = optionalNonEmptyString(record, "sourcePath", channel);
  const rawFileName = optionalNonEmptyString(record, "fileName", channel);
  const fileName =
    rawFileName !== undefined
      ? validateSafeSingleSegmentName(rawFileName, "fileName", channel)
      : undefined;
  const activePath = optionalConfinedAbsolutePath(
    record,
    "activePath",
    channel,
  );
  const activeSourceRefId =
    record.activeSourceRefId !== undefined
      ? requireSourceRefId(record, "activeSourceRefId", channel)
      : undefined;
  const parentDir = optionalConfinedAbsolutePath(record, "parentDir", channel);
  const sourceRefId =
    record.sourceRefId !== undefined
      ? requireSourceRefId(record, "sourceRefId", channel)
      : undefined;
  const placement = optionalVaultPlacement(record, "placement", channel);
  const overwrite = optionalBoolean(record, "overwrite", channel);
  const autoRenameOnCollision = optionalBoolean(
    record,
    "autoRenameOnCollision",
    channel,
  );
  const includeMachineOcrWhenVerified = optionalBoolean(
    record,
    "includeMachineOcrWhenVerified",
    channel,
  );
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    docId,
    ...(title !== undefined ? { title } : {}),
    ...(sourcePath !== undefined ? { sourcePath } : {}),
    ...(fileName !== undefined ? { fileName } : {}),
    ...(activePath !== undefined ? { activePath } : {}),
    ...(activeSourceRefId !== undefined ? { activeSourceRefId } : {}),
    ...(parentDir !== undefined ? { parentDir } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(placement !== undefined ? { placement } : {}),
    ...(overwrite !== undefined ? { overwrite } : {}),
    ...(autoRenameOnCollision !== undefined ? { autoRenameOnCollision } : {}),
    ...(includeMachineOcrWhenVerified !== undefined
      ? { includeMachineOcrWhenVerified }
      : {}),
  };
}

/**
 * Validates payload for `kveria:vault:resolveAnchorPreview`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultResolveAnchorPreviewRequest`.
 * @throws {IpcProtocolError} On invalid `vaultId` or malformed `kveria://anchor/...` URI.
 */
export function validateVaultResolveAnchorPreviewRequest(
  payload: unknown,
): VaultResolveAnchorPreviewRequest {
  const channel = IPC_CHANNELS.vaultResolveAnchorPreview;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const uri = requireNonEmptyString(record, "uri", channel);
  try {
    parseKveriaAnchorUri(uri);
  } catch (error: unknown) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      error instanceof Error ? error.message : "Invalid kveria://anchor URI.",
      channel,
    );
  }
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    uri,
  };
}

/**
 * Validates payload for `kveria:vault:readVisualDocument`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultReadVisualDocumentRequest`.
 * @throws {IpcProtocolError} If neither valid `docId` nor confined `filePath` is supplied.
 */
export function validateVaultReadVisualDocumentRequest(
  payload: unknown,
): VaultReadVisualDocumentRequest {
  const channel = IPC_CHANNELS.vaultReadVisualDocument;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const docId =
    record.docId !== undefined
      ? requireAnnotationDocId(record, channel)
      : undefined;
  const filePath = optionalConfinedAbsolutePath(record, "filePath", channel);
  if (docId === undefined && filePath === undefined) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "readVisualDocument requires either docId or filePath.",
      channel,
    );
  }
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(docId !== undefined ? { docId } : {}),
    ...(filePath !== undefined ? { filePath } : {}),
  };
}

function validateWorkflowDocumentPayload(
  value: unknown,
  field: string,
  channel: string,
): unknown {
  if (typeof value === "string") {
    const bytes = Buffer.byteLength(value, "utf8");
    if (bytes > MAX_WORKFLOW_CONTENT_BYTES) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${field} exceeds ${MAX_WORKFLOW_CONTENT_BYTES} bytes.`,
        channel,
      );
    }
    return value;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be a plain object or serialized JSON string.`,
      channel,
    );
  }
  assertPlainObject(value, channel);
  let bytes: number;
  try {
    bytes = Buffer.byteLength(JSON.stringify(value), "utf8");
  } catch {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be JSON-serializable.`,
      channel,
    );
  }
  if (bytes > MAX_WORKFLOW_CONTENT_BYTES) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} exceeds ${MAX_WORKFLOW_CONTENT_BYTES} bytes.`,
      channel,
    );
  }
  return value;
}

function validateWorkflowRunIdField(
  record: Record<string, unknown>,
  channel: string,
): string {
  const runId = requireNonEmptyString(record, "runId", channel);
  if (!WORKFLOW_RUN_ID_RE.test(runId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      "runId must be a valid bounded workflow run identifier.",
      channel,
    );
  }
  return runId;
}

function validateWorkflowInvalidateNodeIdsField(
  record: Record<string, unknown>,
  channel: string,
): readonly string[] | undefined {
  if (record.invalidateNodeIds === undefined) {
    return undefined;
  }
  const raw = record.invalidateNodeIds;
  if (!Array.isArray(raw) || raw.length > WORKFLOW_LIMITS.maxNestedNodes) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `invalidateNodeIds must be an array of at most ${WORKFLOW_LIMITS.maxNestedNodes} identifiers.`,
      channel,
    );
  }
  const out: string[] = [];
  for (const item of raw) {
    if (
      typeof item !== "string" ||
      item.length === 0 ||
      item.length > 256 ||
      /[\u0000-\u001f\u007f]/.test(item)
    ) {
      throw new IpcProtocolError(
        "INVALID_IDENTIFIER",
        "invalidateNodeIds entries must be bounded non-empty strings.",
        channel,
      );
    }
    out.push(item);
  }
  return out;
}

/**
 * Validates payload for `kveria:workflow:validate`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated workflow validation request.
 * @throws {IpcProtocolError} On malformed document payload or bounds overflow.
 */
export function validateWorkflowValidateRequest(
  payload: unknown,
): WorkflowValidateRequest {
  const channel = IPC_CHANNELS.workflowValidate;
  const record = assertPlainObject(payload, channel);
  if (!Object.prototype.hasOwnProperty.call(record, "document")) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "document is required.",
      channel,
    );
  }
  const document = validateWorkflowDocumentPayload(
    record.document,
    "document",
    channel,
  );
  const requireRegisteredNodeTypes = optionalBoolean(
    record,
    "requireRegisteredNodeTypes",
    channel,
  );
  return {
    document,
    ...(requireRegisteredNodeTypes !== undefined
      ? { requireRegisteredNodeTypes }
      : {}),
  };
}

/**
 * Validates payload for `kveria:workflow:create`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated document create request.
 * @throws {IpcProtocolError} On malformed document payload.
 */
export function validateWorkflowCreateRequest(
  payload: unknown,
): WorkflowCreateRequest {
  const channel = IPC_CHANNELS.workflowCreate;
  const record = assertPlainObject(payload, channel);
  if (!Object.prototype.hasOwnProperty.call(record, "document")) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "document is required.",
      channel,
    );
  }
  return {
    document: validateWorkflowDocumentPayload(
      record.document,
      "document",
      channel,
    ),
  };
}

/**
 * Validates payload for `kveria:workflow:run`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated workflow run request with bounded document and inputs.
 * @throws {IpcProtocolError} On malformed document, inputs, seed, or bounds.
 */
export function validateWorkflowRunRequest(
  payload: unknown,
): WorkflowRunRequest {
  const channel = IPC_CHANNELS.workflowRun;
  const record = assertPlainObject(payload, channel);
  if (!Object.prototype.hasOwnProperty.call(record, "document")) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "document is required.",
      channel,
    );
  }
  const document = validateWorkflowDocumentPayload(
    record.document,
    "document",
    channel,
  );
  let inputs: WorkflowRunRequest["inputs"];
  if (record.inputs !== undefined) {
    if (
      typeof record.inputs !== "object" ||
      record.inputs === null ||
      Array.isArray(record.inputs)
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "inputs must be a plain object.",
        channel,
      );
    }
    const inputsRecord = assertPlainObject(record.inputs, channel);
    let bytes: number;
    try {
      bytes = Buffer.byteLength(JSON.stringify(inputsRecord), "utf8");
    } catch {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "inputs must be JSON-serializable.",
        channel,
      );
    }
    if (bytes > MAX_WORKFLOW_INPUTS_BYTES) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `inputs exceeds ${MAX_WORKFLOW_INPUTS_BYTES} bytes.`,
        channel,
      );
    }
    inputs = inputsRecord as WorkflowRunRequest["inputs"];
  }
  let seed: number | undefined;
  if (record.seed !== undefined) {
    if (
      typeof record.seed !== "number" ||
      !Number.isFinite(record.seed) ||
      !Number.isInteger(record.seed)
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "seed must be a finite integer.",
        channel,
      );
    }
    seed = record.seed;
  }
  const invalidateNodeIds = validateWorkflowInvalidateNodeIdsField(
    record,
    channel,
  );
  const useCache = optionalBoolean(record, "useCache", channel);
  return {
    document,
    ...(inputs !== undefined ? { inputs } : {}),
    ...(seed !== undefined ? { seed } : {}),
    ...(invalidateNodeIds !== undefined ? { invalidateNodeIds } : {}),
    ...(useCache !== undefined ? { useCache } : {}),
  };
}

/**
 * Validates payload for `kveria:workflow:cancelRun`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated cancel request.
 * @throws {IpcProtocolError} On invalid runId or malformed payload.
 */
export function validateWorkflowCancelRunRequest(
  payload: unknown,
): WorkflowCancelRunRequest {
  const channel = IPC_CHANNELS.workflowCancelRun;
  const record = assertPlainObject(payload, channel);
  return { runId: validateWorkflowRunIdField(record, channel) };
}

/**
 * Validates payload for `kveria:workflow:pauseRun`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated pause request.
 * @throws {IpcProtocolError} On invalid runId or malformed payload.
 */
export function validateWorkflowPauseRunRequest(
  payload: unknown,
): WorkflowPauseRunRequest {
  const channel = IPC_CHANNELS.workflowPauseRun;
  const record = assertPlainObject(payload, channel);
  return { runId: validateWorkflowRunIdField(record, channel) };
}

/**
 * Validates payload for `kveria:workflow:resumeRun`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated resume request with optional from-failed flag/document.
 * @throws {IpcProtocolError} On invalid runId, flags, document, or ids.
 */
export function validateWorkflowResumeRunRequest(
  payload: unknown,
): WorkflowResumeRunRequest {
  const channel = IPC_CHANNELS.workflowResumeRun;
  const record = assertPlainObject(payload, channel);
  const runId = validateWorkflowRunIdField(record, channel);
  const fromFailedNode = optionalBoolean(record, "fromFailedNode", channel);
  const invalidateNodeIds = validateWorkflowInvalidateNodeIdsField(
    record,
    channel,
  );
  let document: unknown;
  if (record.document !== undefined) {
    document = validateWorkflowDocumentPayload(
      record.document,
      "document",
      channel,
    );
  }
  return {
    runId,
    ...(fromFailedNode !== undefined ? { fromFailedNode } : {}),
    ...(invalidateNodeIds !== undefined ? { invalidateNodeIds } : {}),
    ...(document !== undefined ? { document } : {}),
  };
}

/**
 * Validates payload for `kveria:workflow:getRun`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated get-run request with optional bounded trace/log limits.
 * @throws {IpcProtocolError} On invalid runId or limit values.
 */
export function validateWorkflowGetRunRequest(
  payload: unknown,
): WorkflowGetRunRequest {
  const channel = IPC_CHANNELS.workflowGetRun;
  const record = assertPlainObject(payload, channel);
  const runId = validateWorkflowRunIdField(record, channel);
  const validateLimit = (
    field: "logLimit" | "traceLimit",
    max: number,
  ): number | undefined => {
    const value = record[field];
    if (value === undefined) {
      return undefined;
    }
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value <= 0 ||
      value > max
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${field} must be a positive integer <= ${max}.`,
        channel,
      );
    }
    return value;
  };
  const logLimit = validateLimit(
    "logLimit",
    WORKFLOW_LIMITS.maxStoredLogsPerRun,
  );
  const traceLimit = validateLimit(
    "traceLimit",
    WORKFLOW_LIMITS.maxStoredTracesPerRun,
  );
  return {
    runId,
    ...(logLimit !== undefined ? { logLimit } : {}),
    ...(traceLimit !== undefined ? { traceLimit } : {}),
  };
}

/**
 * Validates payload for `kveria:workflow:listRuns`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated list-runs request with optional workflow filter and limit.
 * @throws {IpcProtocolError} On invalid workflowId or limit values.
 */
export function validateWorkflowListRunsRequest(
  payload?: unknown,
): WorkflowListRunsRequest {
  const channel = IPC_CHANNELS.workflowListRuns;
  const record =
    payload === undefined ? {} : assertPlainObject(payload, channel);
  let workflowId: string | undefined;
  if (record.workflowId !== undefined) {
    if (typeof record.workflowId !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "workflowId must be a string.",
        channel,
      );
    }
    const trimmed = record.workflowId.trim();
    if (
      trimmed.length > 128 ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(trimmed)
    ) {
      throw new IpcProtocolError(
        "INVALID_IDENTIFIER",
        "workflowId must be a valid workflow document identifier.",
        channel,
      );
    }
    workflowId = trimmed;
  }
  let limit: number | undefined;
  if (record.limit !== undefined) {
    if (
      typeof record.limit !== "number" ||
      !Number.isInteger(record.limit) ||
      record.limit <= 0 ||
      record.limit > WORKFLOW_LIMITS.maxStoredRuns
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `limit must be a positive integer <= ${WORKFLOW_LIMITS.maxStoredRuns}.`,
        channel,
      );
    }
    limit = record.limit;
  }
  return {
    ...(workflowId !== undefined ? { workflowId } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

/**
 * Validates payload for `kveria:workflow:trigger:list`.
 *
 * @param payload Optional raw IPC request payload.
 * @returns Validated trigger list request with optional workflow filter.
 * @throws {IpcProtocolError} On invalid workflowId or malformed payload.
 */
export function validateWorkflowTriggerListRequest(
  payload?: unknown,
): WorkflowTriggerListRequest {
  const channel = IPC_CHANNELS.workflowTriggerList;
  const record =
    payload === undefined || payload === null
      ? {}
      : assertPlainObject(payload, channel);
  let workflowId: string | undefined;
  if (record.workflowId !== undefined) {
    if (typeof record.workflowId !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "workflowId must be a string.",
        channel,
      );
    }
    const trimmed = record.workflowId.trim();
    if (
      trimmed.length > 128 ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(trimmed)
    ) {
      throw new IpcProtocolError(
        "INVALID_IDENTIFIER",
        "workflowId must be a valid workflow document identifier.",
        channel,
      );
    }
    workflowId = trimmed;
  }
  return workflowId !== undefined ? { workflowId } : {};
}

/**
 * Validates payload for `kveria:workflow:trigger:create`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated trigger creation request.
 * @throws {IpcProtocolError} On malformed config, document, or bounds.
 */
export function validateWorkflowTriggerCreateRequest(
  payload: unknown,
): WorkflowTriggerCreateRequest {
  const channel = IPC_CHANNELS.workflowTriggerCreate;
  const record = assertPlainObject(payload, channel);
  if (!Object.prototype.hasOwnProperty.call(record, "document")) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "document is required.",
      channel,
    );
  }
  let normalized;
  try {
    normalized = validateWorkflowTriggerCreateInput(record);
  } catch (error: unknown) {
    const message =
      error instanceof WorkflowCoreError
        ? error.message
        : "Invalid trigger request.";
    throw new IpcProtocolError("INVALID_PAYLOAD", message, channel);
  }
  const document = validateWorkflowDocumentPayload(
    record.document,
    "document",
    channel,
  );
  const config = assertPlainObject(record.config, channel);
  return {
    ...(normalized.triggerId !== undefined
      ? { triggerId: normalized.triggerId }
      : {}),
    document,
    kind: normalized.kind,
    ...(normalized.name !== undefined ? { name: normalized.name } : {}),
    config: config as unknown as WorkflowTriggerConfigInput,
    inputs: normalized.inputs,
    maxConcurrency: normalized.maxConcurrency,
    maxRunsPerMinute: normalized.maxRunsPerMinute,
    enabled: normalized.enabled,
  };
}

function validateTriggerIdField(
  record: Record<string, unknown>,
  channel: string,
): string {
  const triggerId = requireNonEmptyString(record, "triggerId", channel);
  if (!WORKFLOW_RUN_ID_RE.test(triggerId)) {
    throw new IpcProtocolError(
      "INVALID_IDENTIFIER",
      "triggerId must be a valid bounded workflow trigger identifier.",
      channel,
    );
  }
  return triggerId;
}

/**
 * Validates payload for trigger pause/resume/delete/cancelRuns channels.
 *
 * @param payload Raw IPC request payload.
 * @param channel Originating trigger channel.
 * @returns Validated trigger identifier request.
 * @throws {IpcProtocolError} On invalid triggerId or malformed payload.
 */
export function validateWorkflowTriggerIdRequest(
  payload: unknown,
  channel: string,
): { readonly triggerId: string } {
  const record = assertPlainObject(payload, channel);
  return { triggerId: validateTriggerIdField(record, channel) };
}

/**
 * Validates payload for `kveria:workflow:trigger:listEvents`.
 *
 * @param payload Optional raw IPC request payload.
 * @returns Validated trigger events request.
 * @throws {IpcProtocolError} On invalid triggerId or limit.
 */
export function validateWorkflowTriggerListEventsRequest(
  payload?: unknown,
): WorkflowTriggerListEventsRequest {
  const channel = IPC_CHANNELS.workflowTriggerListEvents;
  const record =
    payload === undefined || payload === null
      ? {}
      : assertPlainObject(payload, channel);
  let triggerId: string | undefined;
  if (record.triggerId !== undefined) {
    triggerId = validateTriggerIdField(record, channel);
  }
  let limit: number | undefined;
  if (record.limit !== undefined) {
    if (
      typeof record.limit !== "number" ||
      !Number.isInteger(record.limit) ||
      record.limit <= 0 ||
      record.limit > 200
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "limit must be a positive integer <= 200.",
        channel,
      );
    }
    limit = record.limit;
  }
  return {
    ...(triggerId !== undefined ? { triggerId } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

/**
 * Validates a `.kvflow` path: absolute, no '..' traversal, `.kvflow` suffix.
 *
 * @param filePath Candidate absolute path.
 * @param channel Originating IPC channel for error attribution.
 */
function assertWorkflowFilePath(filePath: string, channel: string): void {
  if (!isAbsolute(filePath) || hasParentTraversalSegment(filePath)) {
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `Workflow path must be an absolute path without '..' traversal: "${filePath}".`,
      channel,
    );
  }
  if (!filePath.toLowerCase().endsWith(KVFLOW_EXTENSION)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Workflow path must end with "${KVFLOW_EXTENSION}": "${filePath}".`,
      channel,
    );
  }
}

/**
 * Validates payload for `kveria:vault:readWorkflow`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultReadWorkflowRequest`.
 */
export function validateVaultReadWorkflowRequest(
  payload: unknown,
): VaultReadWorkflowRequest {
  const channel = IPC_CHANNELS.vaultReadWorkflow;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const filePath = requireNonEmptyString(record, "filePath", channel);
  assertWorkflowFilePath(filePath, channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    filePath,
  };
}

/**
 * Validates payload for `kveria:vault:saveWorkflow`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultSaveWorkflowRequest`.
 */
export function validateVaultSaveWorkflowRequest(
  payload: unknown,
): VaultSaveWorkflowRequest {
  const channel = IPC_CHANNELS.vaultSaveWorkflow;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const filePath = requireNonEmptyString(record, "filePath", channel);
  assertWorkflowFilePath(filePath, channel);
  const content = record.content;
  if (typeof content !== "string") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "content must be a string.",
      channel,
    );
  }
  assertNoControlOrNul(content, "content", channel, "multiline");
  if (Buffer.byteLength(content, "utf8") > MAX_WORKFLOW_CONTENT_BYTES) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Workflow content exceeds ${MAX_WORKFLOW_CONTENT_BYTES} bytes.`,
      channel,
    );
  }
  let expectedSha256: string | undefined;
  if (record.expectedSha256 !== undefined) {
    const rawHash = requireNonEmptyString(record, "expectedSha256", channel);
    if (!SHA256_HEX_RE.test(rawHash)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "expectedSha256 must be a 64-character hexadecimal SHA-256 digest.",
        channel,
      );
    }
    expectedSha256 = rawHash.toLowerCase();
  }
  const reconcile = optionalBoolean(record, "reconcile", channel);
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    filePath,
    content,
    ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
    ...(reconcile !== undefined ? { reconcile } : {}),
  };
}

/**
 * Validates payload for `kveria:vault:createWorkflow`.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `VaultCreateWorkflowRequest`.
 */
export function validateVaultCreateWorkflowRequest(
  payload: unknown,
): VaultCreateWorkflowRequest {
  const channel = IPC_CHANNELS.vaultCreateWorkflow;
  const record = assertPlainObject(payload, channel);
  const vaultId =
    record.vaultId !== undefined
      ? requireVaultId(record, "vaultId", channel)
      : undefined;
  const parentDir = optionalConfinedAbsolutePath(record, "parentDir", channel);
  const sourceRefId =
    record.sourceRefId !== undefined
      ? requireSourceRefId(record, "sourceRefId", channel)
      : undefined;
  const activePath = optionalConfinedAbsolutePath(
    record,
    "activePath",
    channel,
  );
  const activeSourceRefId =
    record.activeSourceRefId !== undefined
      ? requireSourceRefId(record, "activeSourceRefId", channel)
      : undefined;
  const viewKind = optionalCreationViewKind(record, channel);
  const placement = optionalVaultPlacement(record, "placement", channel);
  let fileName = requireNonEmptyString(record, "fileName", channel);
  if (!fileName.toLowerCase().endsWith(KVFLOW_EXTENSION)) {
    fileName = `${fileName}${KVFLOW_EXTENSION}`;
  }
  fileName = validateSafeSingleSegmentName(fileName, "fileName", channel);
  if (fileName.length > 200) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "fileName must not exceed 200 characters.",
      channel,
    );
  }
  let content: string | undefined;
  if (record.content !== undefined) {
    if (typeof record.content !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "content must be a string.",
        channel,
      );
    }
    assertNoControlOrNul(record.content, "content", channel, "multiline");
    if (
      Buffer.byteLength(record.content, "utf8") > MAX_WORKFLOW_CONTENT_BYTES
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Workflow content exceeds ${MAX_WORKFLOW_CONTENT_BYTES} bytes.`,
        channel,
      );
    }
    content = record.content;
  }
  const overwrite = optionalBoolean(record, "overwrite", channel);
  const autoRenameOnCollision = optionalBoolean(
    record,
    "autoRenameOnCollision",
    channel,
  );
  return {
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(parentDir !== undefined ? { parentDir } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(activePath !== undefined ? { activePath } : {}),
    ...(activeSourceRefId !== undefined ? { activeSourceRefId } : {}),
    ...(viewKind !== undefined ? { viewKind } : {}),
    ...(placement !== undefined ? { placement } : {}),
    fileName,
    ...(content !== undefined ? { content } : {}),
    ...(overwrite !== undefined ? { overwrite } : {}),
    ...(autoRenameOnCollision !== undefined ? { autoRenameOnCollision } : {}),
  };
}

const MCP_SERVER_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MCP_CLIENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MCP_CAPABILITY_RE = /^[A-Za-z][A-Za-z0-9:._-]{0,63}$/;
const MCP_TOOL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MCP_ERROR_CODE_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const MCP_LOCAL_SERVER_STATES: ReadonlySet<string> = new Set([
  "disabled",
  "running",
  "error",
  "unavailable",
]);
const MCP_CONNECTION_TRANSPORTS: ReadonlySet<string> = new Set([
  "stdio",
  "remote",
  "custom",
]);
const MCP_REMOTE_PROTOCOLS: ReadonlySet<string> = new Set([
  "streamable-http",
  "sse",
]);
const MCP_CONNECTION_STATES: ReadonlySet<string> = new Set([
  "connected",
  "disconnected",
  "error",
]);
const MCP_ERROR_SOURCES: ReadonlySet<string> = new Set([
  "local-mcp",
  "mcp-client",
]);

function isPlainRecordValue(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  );
}

function sanitizeMcpText(
  raw: unknown,
  maxLength: number,
  knownSecrets?: readonly string[],
): string {
  if (typeof raw !== "string") {
    return "";
  }
  let text = redactSecretsAndPaths(raw, {
    redactSecrets: true,
    redactPaths: true,
    ...(knownSecrets !== undefined && knownSecrets.length > 0
      ? { knownSecrets }
      : {}),
  });
  text = text.replace(
    /\b([a-z][a-z0-9+.-]*:\/\/[^\s?#]+)[?#][^\s]*/gi,
    "$1?[REDACTED]",
  );
  text = text.replace(/[\u0000-\u001f\u007f]+/g, " ");
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > maxLength) {
    return `${text.slice(0, Math.max(0, maxLength - 1))}…`;
  }
  return text;
}

function sanitizeMcpIsoTimestamp(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") {
    return fallback;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MCP_STATUS_LIMITS.maxTimestampLength ||
    /[\u0000-\u001f\u007f]/.test(trimmed) ||
    Number.isNaN(Date.parse(trimmed))
  ) {
    return fallback;
  }
  return trimmed;
}

function sanitizeMcpCapabilities(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const capabilities: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (capabilities.length >= MCP_STATUS_LIMITS.maxCapabilitiesPerServer) {
      break;
    }
    if (typeof item !== "string") {
      continue;
    }
    const trimmed = item.trim();
    if (
      trimmed.length === 0 ||
      trimmed.length > MCP_STATUS_LIMITS.maxCapabilityLength ||
      !MCP_CAPABILITY_RE.test(trimmed) ||
      seen.has(trimmed)
    ) {
      continue;
    }
    seen.add(trimmed);
    capabilities.push(trimmed);
  }
  return capabilities;
}

function sanitizeMcpTools(raw: unknown): readonly McpStatusToolSummary[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const tools: McpStatusToolSummary[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (tools.length >= MCP_STATUS_LIMITS.maxToolsPerServer) {
      break;
    }
    let nameRaw: unknown;
    let qualifiedRaw: unknown;
    let capabilityRaw: unknown;
    let readOnlyRaw: unknown;
    let destructiveRaw: unknown;
    if (typeof item === "string") {
      nameRaw = item;
    } else if (isPlainRecordValue(item)) {
      nameRaw = item.name;
      qualifiedRaw = item.qualifiedName;
      capabilityRaw = item.capability;
      readOnlyRaw = item.readOnly;
      destructiveRaw = item.destructive;
    } else {
      continue;
    }
    if (typeof nameRaw !== "string") {
      continue;
    }
    const name = nameRaw.trim();
    if (
      name.length === 0 ||
      name.length > MCP_STATUS_LIMITS.maxToolNameLength ||
      !MCP_TOOL_NAME_RE.test(name)
    ) {
      continue;
    }
    const qualifiedName =
      typeof qualifiedRaw === "string" &&
      qualifiedRaw.trim().length > 0 &&
      qualifiedRaw.trim().length <=
        MCP_STATUS_LIMITS.maxQualifiedToolNameLength &&
      MCP_TOOL_NAME_RE.test(qualifiedRaw.trim())
        ? qualifiedRaw.trim()
        : undefined;
    const capability =
      typeof capabilityRaw === "string" &&
      capabilityRaw.trim().length > 0 &&
      MCP_CAPABILITY_RE.test(capabilityRaw.trim())
        ? capabilityRaw.trim()
        : undefined;
    const key = qualifiedName ?? name;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    tools.push({
      name,
      ...(qualifiedName !== undefined ? { qualifiedName } : {}),
      ...(capability !== undefined ? { capability } : {}),
      ...(typeof readOnlyRaw === "boolean" ? { readOnly: readOnlyRaw } : {}),
      ...(typeof destructiveRaw === "boolean"
        ? { destructive: destructiveRaw }
        : {}),
    });
  }
  return tools;
}

function sanitizeMcpErrors(
  raw: unknown,
  defaultSource: McpStatusErrorSource,
  defaultServerId: string | undefined,
  knownSecrets?: readonly string[],
): {
  readonly errors: readonly McpStatusErrorSummary[];
  readonly truncated: boolean;
} {
  if (!Array.isArray(raw)) {
    return { errors: [], truncated: false };
  }
  const errors: McpStatusErrorSummary[] = [];
  let truncated = raw.length > MCP_STATUS_LIMITS.maxRecentErrors;
  for (const item of raw) {
    if (errors.length >= MCP_STATUS_LIMITS.maxRecentErrors) {
      truncated = true;
      break;
    }
    if (!isPlainRecordValue(item)) {
      continue;
    }
    const source =
      typeof item.source === "string" && MCP_ERROR_SOURCES.has(item.source)
        ? (item.source as McpStatusErrorSource)
        : defaultSource;
    const codeCandidate =
      typeof item.code === "string"
        ? item.code
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9_]/g, "_")
            .slice(0, 64)
        : "ERROR";
    const code = MCP_ERROR_CODE_RE.test(codeCandidate)
      ? codeCandidate
      : "ERROR";
    const summaryRaw = item.summary ?? item.message;
    const sanitizedSummary = sanitizeMcpText(
      summaryRaw,
      MCP_STATUS_LIMITS.maxErrorSummaryLength,
      knownSecrets,
    );
    const summary =
      sanitizedSummary.length > 0 ? sanitizedSummary : "MCP error.";
    let serverId: string | undefined;
    if (
      typeof item.serverId === "string" &&
      MCP_SERVER_ID_RE.test(item.serverId.trim())
    ) {
      serverId = item.serverId.trim();
    } else if (defaultServerId !== undefined) {
      serverId = defaultServerId;
    }
    let occurredAt: string | undefined;
    if (typeof item.occurredAt === "string") {
      const trimmed = item.occurredAt.trim();
      if (
        trimmed.length > 0 &&
        trimmed.length <= MCP_STATUS_LIMITS.maxTimestampLength &&
        !/[\u0000-\u001f\u007f]/.test(trimmed) &&
        !Number.isNaN(Date.parse(trimmed))
      ) {
        occurredAt = trimmed;
      }
    }
    errors.push({
      source,
      code,
      summary,
      ...(serverId !== undefined ? { serverId } : {}),
      ...(occurredAt !== undefined ? { occurredAt } : {}),
    });
  }
  return { errors, truncated };
}

function sanitizeMcpTarget(
  raw: unknown,
  transport: McpConnectionTransport,
  knownSecrets?: readonly string[],
): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (transport === "remote") {
    try {
      const parsed = new URL(trimmed);
      if (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        parsed.hostname.length > 0
      ) {
        const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
        if (host.length > 0) {
          const port = parsed.port.length > 0 ? `:${parsed.port}` : "";
          return `${parsed.protocol}//${host}${port}`;
        }
      }
    } catch {
      // Fall through to bounded K-10 redaction.
    }
    return "unavailable";
  }
  if (transport === "stdio") {
    const base =
      trimmed
        .split(/[\\/]+/)
        .filter((segment) => segment.length > 0)
        .pop() ?? "";
    return (
      sanitizeMcpText(base, MCP_STATUS_LIMITS.maxTargetLength, knownSecrets) ||
      "stdio"
    );
  }
  return (
    sanitizeMcpText(trimmed, MCP_STATUS_LIMITS.maxTargetLength, knownSecrets) ||
    "custom"
  );
}

function sanitizeMcpLocalServerSnapshot(
  raw: unknown,
  defaults: McpLocalServerStatus,
  knownSecrets?: readonly string[],
): McpLocalServerStatus {
  const record = isPlainRecordValue(raw) ? raw : {};
  const status =
    typeof record.status === "string" &&
    MCP_LOCAL_SERVER_STATES.has(record.status)
      ? (record.status as McpLocalServerState)
      : defaults.status;
  const enabled =
    typeof record.enabled === "boolean" ? record.enabled : status === "running";
  const transport =
    record.transport === "stdio" || record.transport === "none"
      ? record.transport
      : status === "running"
        ? "stdio"
        : defaults.transport;
  let vaultId: string | undefined;
  if (record.vaultId !== undefined) {
    if (
      typeof record.vaultId === "string" &&
      VAULT_ID_RE.test(record.vaultId.trim())
    ) {
      vaultId = record.vaultId.trim();
    } else {
      vaultId = defaults.vaultId;
    }
  } else {
    vaultId = defaults.vaultId;
  }
  let clientId: string | undefined;
  if (record.clientId !== undefined) {
    if (
      typeof record.clientId === "string" &&
      MCP_CLIENT_ID_RE.test(record.clientId.trim())
    ) {
      clientId = record.clientId.trim();
    }
  } else {
    clientId = defaults.clientId;
  }
  const readOnly =
    typeof record.readOnly === "boolean" ? record.readOnly : defaults.readOnly;
  const allowlistedCapabilities =
    record.allowlistedCapabilities !== undefined
      ? sanitizeMcpCapabilities(record.allowlistedCapabilities)
      : defaults.allowlistedCapabilities;
  const allowlistedTools =
    record.allowlistedTools !== undefined
      ? sanitizeMcpTools(record.allowlistedTools)
      : defaults.allowlistedTools;
  const recentErrors =
    record.recentErrors !== undefined
      ? sanitizeMcpErrors(
          record.recentErrors,
          "local-mcp",
          undefined,
          knownSecrets,
        ).errors
      : defaults.recentErrors;
  return {
    status,
    enabled,
    transport,
    ...(vaultId !== undefined ? { vaultId } : {}),
    ...(clientId !== undefined ? { clientId } : {}),
    readOnly,
    allowlistedCapabilities,
    allowlistedTools,
    recentErrors,
  };
}

function sanitizeMcpConnectionsSnapshot(
  raw: unknown,
  generatedAt: string,
  filterServerId: string | undefined,
  knownSecrets?: readonly string[],
): {
  readonly connections: readonly McpClientConnectionStatus[];
  readonly truncated: boolean;
} {
  if (!Array.isArray(raw)) {
    return { connections: [], truncated: false };
  }
  const MAX_RAW_CONNECTIONS = MCP_STATUS_LIMITS.maxConnections * 8;
  let truncated = raw.length > MAX_RAW_CONNECTIONS;
  const sanitized: McpClientConnectionStatus[] = [];
  for (const item of raw.slice(0, MAX_RAW_CONNECTIONS)) {
    if (!isPlainRecordValue(item)) {
      continue;
    }
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (id.length === 0 || !MCP_SERVER_ID_RE.test(id)) {
      continue;
    }
    if (filterServerId !== undefined && id !== filterServerId) {
      continue;
    }
    const displayNameRaw = sanitizeMcpText(
      item.displayName,
      MCP_STATUS_LIMITS.maxDisplayNameLength,
      knownSecrets,
    );
    const displayName = displayNameRaw.length > 0 ? displayNameRaw : id;
    const transport =
      typeof item.transport === "string" &&
      MCP_CONNECTION_TRANSPORTS.has(item.transport)
        ? (item.transport as McpConnectionTransport)
        : "custom";
    const protocol =
      transport === "remote" &&
      typeof item.protocol === "string" &&
      MCP_REMOTE_PROTOCOLS.has(item.protocol)
        ? (item.protocol as McpRemoteProtocol)
        : undefined;
    const status =
      typeof item.status === "string" && MCP_CONNECTION_STATES.has(item.status)
        ? (item.status as McpConnectionState)
        : "error";
    const target = sanitizeMcpTarget(item.target, transport, knownSecrets);
    const capability =
      typeof item.capability === "string" &&
      MCP_CAPABILITY_RE.test(item.capability.trim())
        ? item.capability.trim()
        : "mcp:client";
    const attachedAt = sanitizeMcpIsoTimestamp(item.attachedAt, generatedAt);
    const allowlistedTools = sanitizeMcpTools(
      item.allowlistedTools ?? item.tools,
    );
    const recentErrors = sanitizeMcpErrors(
      item.recentErrors,
      "mcp-client",
      id,
      knownSecrets,
    ).errors;
    sanitized.push({
      id,
      displayName,
      transport,
      ...(protocol !== undefined ? { protocol } : {}),
      status,
      target,
      capability,
      attachedAt,
      allowlistedTools,
      recentErrors,
    });
  }
  sanitized.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (sanitized.length > MCP_STATUS_LIMITS.maxConnections) {
    truncated = true;
  }
  return {
    connections: sanitized.slice(0, MCP_STATUS_LIMITS.maxConnections),
    truncated,
  };
}

function mergeMcpRecentErrors(
  localServer: McpLocalServerStatus,
  connections: readonly McpClientConnectionStatus[],
  snapshotErrors: unknown,
  knownSecrets?: readonly string[],
  extraTruncated = false,
): {
  readonly errors: readonly McpStatusErrorSummary[];
  readonly truncated: boolean;
} {
  const combined: McpStatusErrorSummary[] = [];
  const seen = new Set<string>();
  let truncated = extraTruncated;
  const push = (error: McpStatusErrorSummary): void => {
    const key = `${error.source}|${error.serverId ?? ""}|${error.code}|${error.occurredAt ?? ""}|${error.summary}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    combined.push(error);
  };
  const topLevel = sanitizeMcpErrors(
    snapshotErrors,
    "local-mcp",
    undefined,
    knownSecrets,
  );
  if (topLevel.truncated) {
    truncated = true;
  }
  for (const error of topLevel.errors) {
    push(error);
  }
  for (const error of localServer.recentErrors) {
    push(error);
  }
  for (const connection of connections) {
    for (const error of connection.recentErrors) {
      push(error);
    }
  }
  combined.sort((a, b) => {
    const timeA = a.occurredAt !== undefined ? Date.parse(a.occurredAt) : 0;
    const timeB = b.occurredAt !== undefined ? Date.parse(b.occurredAt) : 0;
    if (timeA !== timeB) {
      return timeB - timeA;
    }
    if (a.code !== b.code) {
      return a.code < b.code ? -1 : 1;
    }
    if (a.source !== b.source) {
      return a.source < b.source ? -1 : 1;
    }
    if ((a.serverId ?? "") !== (b.serverId ?? "")) {
      return (a.serverId ?? "") < (b.serverId ?? "") ? -1 : 1;
    }
    return a.summary < b.summary ? -1 : a.summary > b.summary ? 1 : 0;
  });
  if (combined.length > MCP_STATUS_LIMITS.maxRecentErrors) {
    truncated = true;
  }
  return {
    errors: combined.slice(0, MCP_STATUS_LIMITS.maxRecentErrors),
    truncated,
  };
}

/**
 * Validates payload for `kveria:mcp:status`. Accepts `undefined`, an empty
 * plain object, or `{ serverId? }` and rejects unknown keys, prototype
 * pollution, and malformed server identifiers.
 *
 * @param payload Raw IPC request payload.
 * @returns Validated `McpStatusRequest`.
 * @throws {IpcProtocolError} If payload is malformed or contains unexpected keys.
 */
export function validateMcpStatusRequest(payload: unknown): McpStatusRequest {
  const channel = IPC_CHANNELS.mcpStatus;
  if (payload === undefined) {
    return {};
  }
  const record = assertPlainObject(payload, channel);
  for (const key of Object.keys(record)) {
    if (key !== "serverId") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${channel} received unexpected parameter "${key}".`,
        channel,
      );
    }
  }
  let serverId: string | undefined;
  if (record.serverId !== undefined) {
    if (typeof record.serverId !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "serverId must be a string.",
        channel,
      );
    }
    assertNoControlOrNul(record.serverId, "serverId", channel);
    const trimmed = record.serverId.trim();
    if (trimmed.length === 0 || !MCP_SERVER_ID_RE.test(trimmed)) {
      throw new IpcProtocolError(
        "INVALID_IDENTIFIER",
        `Invalid serverId: "${record.serverId}".`,
        channel,
      );
    }
    serverId = trimmed;
  }
  return {
    ...(serverId !== undefined ? { serverId } : {}),
  };
}

/**
 * Normalizes, bounds, and K-10 redacts an untrusted host MCP telemetry
 * snapshot into a deterministic `McpStatusResult` safe for IPC transport.
 * Source text, prompts, credentials, and host filesystem paths are never
 * copied; error summaries and targets are scrubbed and bounded.
 *
 * @param payload Raw snapshot supplied by the main-process status provider.
 * @param options Defaults, optional server filter, clock, and known secrets.
 * @returns Validated, bounded, redacted `McpStatusResult`.
 */
export function sanitizeMcpStatusSnapshot(
  payload: unknown,
  options: SanitizeMcpStatusOptions,
): McpStatusResult {
  const record = isPlainRecordValue(payload) ? payload : {};
  const fallbackTimestamp = (() => {
    try {
      const candidate = options.nowIso?.() ?? new Date().toISOString();
      return sanitizeMcpIsoTimestamp(candidate, new Date().toISOString());
    } catch {
      return new Date().toISOString();
    }
  })();
  const generatedAt = sanitizeMcpIsoTimestamp(
    record.generatedAt,
    fallbackTimestamp,
  );
  const globalEnabled =
    typeof record.globalEnabled === "boolean"
      ? record.globalEnabled
      : options.defaults.globalEnabled;
  const airGapped =
    typeof record.airGapped === "boolean"
      ? record.airGapped
      : options.defaults.airGapped;
  const localServer = sanitizeMcpLocalServerSnapshot(
    record.localServer,
    options.defaults.localServer,
    options.knownSecrets,
  );
  const connectionSnapshot = sanitizeMcpConnectionsSnapshot(
    record.connections,
    generatedAt,
    options.filterServerId,
    options.knownSecrets,
  );
  const mergedErrors = mergeMcpRecentErrors(
    localServer,
    connectionSnapshot.connections,
    record.recentErrors,
    options.knownSecrets,
    connectionSnapshot.truncated,
  );
  return {
    generatedAt,
    globalEnabled,
    airGapped,
    localServer,
    connections: connectionSnapshot.connections,
    connectionsTruncated: connectionSnapshot.truncated,
    recentErrors: mergedErrors.errors,
    recentErrorsTruncated: mergedErrors.truncated,
  };
}

function assertMcpClosedKeys(
  record: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
  label: string,
  channel: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${label} contains unsupported field "${key}".`,
        channel,
      );
    }
  }
}

function requireMcpStringField(
  record: Record<string, unknown>,
  field: string,
  maxLength: number,
  label: string,
  channel: string,
): string {
  const value = record[field];
  if (typeof value !== "string") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${label}.${field} must be a string.`,
      channel,
    );
  }
  assertNoControlOrNul(value, `${label}.${field}`, channel);
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${label}.${field} must be a non-empty string up to ${maxLength} characters.`,
      channel,
    );
  }
  return trimmed;
}

function requireMcpBooleanField(
  record: Record<string, unknown>,
  field: string,
  label: string,
  channel: string,
): boolean {
  const value = record[field];
  if (typeof value !== "boolean") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${label}.${field} must be a boolean.`,
      channel,
    );
  }
  return value;
}

function assertMcpRedactedText(
  value: string,
  field: string,
  channel: string,
): void {
  const redacted = redactSecretsAndPaths(value, {
    redactSecrets: true,
    redactPaths: true,
  });
  if (redacted !== value) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be K-10 redacted without secrets or host filesystem paths.`,
      channel,
    );
  }
}

function validateMcpTimestampField(
  record: Record<string, unknown>,
  field: string,
  label: string,
  channel: string,
): string {
  const value = requireMcpStringField(
    record,
    field,
    MCP_STATUS_LIMITS.maxTimestampLength,
    label,
    channel,
  );
  if (Number.isNaN(Date.parse(value))) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${label}.${field} must be a valid ISO-8601 timestamp.`,
      channel,
    );
  }
  return value;
}

function validateMcpToolsField(
  record: Record<string, unknown>,
  field: string,
  label: string,
  channel: string,
): readonly McpStatusToolSummary[] {
  const raw = record[field];
  if (!Array.isArray(raw)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${label}.${field} must be an array.`,
      channel,
    );
  }
  if (raw.length > MCP_STATUS_LIMITS.maxToolsPerServer) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${label}.${field} must not exceed ${MCP_STATUS_LIMITS.maxToolsPerServer} entries.`,
      channel,
    );
  }
  const allowedKeys = new Set([
    "name",
    "qualifiedName",
    "capability",
    "readOnly",
    "destructive",
  ]);
  const tools: McpStatusToolSummary[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = assertPlainObject(raw[i], channel);
    const itemLabel = `${label}.${field}[${i}]`;
    assertMcpClosedKeys(item, allowedKeys, itemLabel, channel);
    const name = requireMcpStringField(
      item,
      "name",
      MCP_STATUS_LIMITS.maxToolNameLength,
      itemLabel,
      channel,
    );
    if (!MCP_TOOL_NAME_RE.test(name)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${itemLabel}.name must be a valid MCP tool identifier.`,
        channel,
      );
    }
    let qualifiedName: string | undefined;
    if (item.qualifiedName !== undefined) {
      qualifiedName = requireMcpStringField(
        item,
        "qualifiedName",
        MCP_STATUS_LIMITS.maxQualifiedToolNameLength,
        itemLabel,
        channel,
      );
      if (!MCP_TOOL_NAME_RE.test(qualifiedName)) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `${itemLabel}.qualifiedName must be a valid qualified MCP tool identifier.`,
          channel,
        );
      }
    }
    let capability: string | undefined;
    if (item.capability !== undefined) {
      capability = requireMcpStringField(
        item,
        "capability",
        MCP_STATUS_LIMITS.maxCapabilityLength,
        itemLabel,
        channel,
      );
      if (!MCP_CAPABILITY_RE.test(capability)) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `${itemLabel}.capability must be a valid capability identifier.`,
          channel,
        );
      }
    }
    const readOnly =
      item.readOnly !== undefined
        ? requireMcpBooleanField(item, "readOnly", itemLabel, channel)
        : undefined;
    const destructive =
      item.destructive !== undefined
        ? requireMcpBooleanField(item, "destructive", itemLabel, channel)
        : undefined;
    tools.push({
      name,
      ...(qualifiedName !== undefined ? { qualifiedName } : {}),
      ...(capability !== undefined ? { capability } : {}),
      ...(readOnly !== undefined ? { readOnly } : {}),
      ...(destructive !== undefined ? { destructive } : {}),
    });
  }
  return tools;
}

function validateMcpErrorsField(
  record: Record<string, unknown>,
  field: string,
  label: string,
  channel: string,
): readonly McpStatusErrorSummary[] {
  const raw = record[field];
  if (!Array.isArray(raw)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${label}.${field} must be an array.`,
      channel,
    );
  }
  if (raw.length > MCP_STATUS_LIMITS.maxRecentErrors) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${label}.${field} must not exceed ${MCP_STATUS_LIMITS.maxRecentErrors} entries.`,
      channel,
    );
  }
  const allowedKeys = new Set([
    "source",
    "code",
    "summary",
    "serverId",
    "occurredAt",
  ]);
  const errors: McpStatusErrorSummary[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = assertPlainObject(raw[i], channel);
    const itemLabel = `${label}.${field}[${i}]`;
    assertMcpClosedKeys(item, allowedKeys, itemLabel, channel);
    const source = requireMcpStringField(
      item,
      "source",
      32,
      itemLabel,
      channel,
    );
    if (!MCP_ERROR_SOURCES.has(source)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${itemLabel}.source must be "local-mcp" or "mcp-client".`,
        channel,
      );
    }
    const code = requireMcpStringField(item, "code", 64, itemLabel, channel);
    if (!MCP_ERROR_CODE_RE.test(code)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${itemLabel}.code must be an uppercase error code token.`,
        channel,
      );
    }
    const summary = requireMcpStringField(
      item,
      "summary",
      MCP_STATUS_LIMITS.maxErrorSummaryLength,
      itemLabel,
      channel,
    );
    assertMcpRedactedText(summary, `${itemLabel}.summary`, channel);
    let serverId: string | undefined;
    if (item.serverId !== undefined) {
      serverId = requireMcpStringField(
        item,
        "serverId",
        MCP_STATUS_LIMITS.maxServerIdLength,
        itemLabel,
        channel,
      );
      if (!MCP_SERVER_ID_RE.test(serverId)) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `${itemLabel}.serverId must be a valid MCP server identifier.`,
          channel,
        );
      }
    }
    const occurredAt =
      item.occurredAt !== undefined
        ? validateMcpTimestampField(item, "occurredAt", itemLabel, channel)
        : undefined;
    errors.push({
      source: source as McpStatusErrorSource,
      code,
      summary,
      ...(serverId !== undefined ? { serverId } : {}),
      ...(occurredAt !== undefined ? { occurredAt } : {}),
    });
  }
  return errors;
}

function validateMcpCapabilitiesField(
  record: Record<string, unknown>,
  field: string,
  label: string,
  channel: string,
): readonly string[] {
  const raw = record[field];
  if (!Array.isArray(raw)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${label}.${field} must be an array.`,
      channel,
    );
  }
  if (raw.length > MCP_STATUS_LIMITS.maxCapabilitiesPerServer) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${label}.${field} must not exceed ${MCP_STATUS_LIMITS.maxCapabilitiesPerServer} entries.`,
      channel,
    );
  }
  const capabilities: string[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (typeof item !== "string") {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${label}.${field}[${i}] must be a string.`,
        channel,
      );
    }
    assertNoControlOrNul(item, `${label}.${field}[${i}]`, channel);
    const trimmed = item.trim();
    if (trimmed.length === 0 || !MCP_CAPABILITY_RE.test(trimmed)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${label}.${field}[${i}] must be a valid capability identifier.`,
        channel,
      );
    }
    capabilities.push(trimmed);
  }
  return capabilities;
}

/**
 * Strictly validates a `kveria:mcp:status` response before it crosses the IPC
 * boundary, enforcing closed keys, bounds, safe identifiers, and K-10 redaction
 * of error summaries and targets.
 *
 * @param payload Raw response payload.
 * @returns Validated `McpStatusResult`.
 * @throws {IpcProtocolError} If any field, bound, or redaction invariant fails.
 */
export function validateMcpStatusResult(payload: unknown): McpStatusResult {
  const channel = IPC_CHANNELS.mcpStatus;
  const record = assertPlainObject(payload, channel);
  assertMcpClosedKeys(
    record,
    new Set([
      "generatedAt",
      "globalEnabled",
      "airGapped",
      "localServer",
      "connections",
      "connectionsTruncated",
      "recentErrors",
      "recentErrorsTruncated",
    ]),
    "mcpStatus",
    channel,
  );
  const generatedAt = validateMcpTimestampField(
    record,
    "generatedAt",
    "mcpStatus",
    channel,
  );
  const globalEnabled = requireMcpBooleanField(
    record,
    "globalEnabled",
    "mcpStatus",
    channel,
  );
  const airGapped = requireMcpBooleanField(
    record,
    "airGapped",
    "mcpStatus",
    channel,
  );

  const localRecord = assertPlainObject(record.localServer, channel);
  const localLabel = "mcpStatus.localServer";
  assertMcpClosedKeys(
    localRecord,
    new Set([
      "status",
      "enabled",
      "transport",
      "vaultId",
      "clientId",
      "readOnly",
      "allowlistedCapabilities",
      "allowlistedTools",
      "recentErrors",
    ]),
    localLabel,
    channel,
  );
  const localStatus = requireMcpStringField(
    localRecord,
    "status",
    32,
    localLabel,
    channel,
  );
  if (!MCP_LOCAL_SERVER_STATES.has(localStatus)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${localLabel}.status is invalid.`,
      channel,
    );
  }
  const localEnabled = requireMcpBooleanField(
    localRecord,
    "enabled",
    localLabel,
    channel,
  );
  const localTransport = requireMcpStringField(
    localRecord,
    "transport",
    16,
    localLabel,
    channel,
  );
  if (localTransport !== "stdio" && localTransport !== "none") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${localLabel}.transport must be "stdio" or "none".`,
      channel,
    );
  }
  let localVaultId: string | undefined;
  if (localRecord.vaultId !== undefined) {
    localVaultId = requireMcpStringField(
      localRecord,
      "vaultId",
      MCP_STATUS_LIMITS.maxServerIdLength,
      localLabel,
      channel,
    );
    if (!VAULT_ID_RE.test(localVaultId)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${localLabel}.vaultId must be a valid Vault identifier.`,
        channel,
      );
    }
  }
  let localClientId: string | undefined;
  if (localRecord.clientId !== undefined) {
    localClientId = requireMcpStringField(
      localRecord,
      "clientId",
      MCP_STATUS_LIMITS.maxCapabilityLength * 2,
      localLabel,
      channel,
    );
    if (!MCP_CLIENT_ID_RE.test(localClientId)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${localLabel}.clientId must be a valid client identifier.`,
        channel,
      );
    }
  }
  const localReadOnly = requireMcpBooleanField(
    localRecord,
    "readOnly",
    localLabel,
    channel,
  );
  const localCapabilities = validateMcpCapabilitiesField(
    localRecord,
    "allowlistedCapabilities",
    localLabel,
    channel,
  );
  const localTools = validateMcpToolsField(
    localRecord,
    "allowlistedTools",
    localLabel,
    channel,
  );
  const localErrors = validateMcpErrorsField(
    localRecord,
    "recentErrors",
    localLabel,
    channel,
  );
  const localServer: McpLocalServerStatus = {
    status: localStatus as McpLocalServerState,
    enabled: localEnabled,
    transport: localTransport,
    ...(localVaultId !== undefined ? { vaultId: localVaultId } : {}),
    ...(localClientId !== undefined ? { clientId: localClientId } : {}),
    readOnly: localReadOnly,
    allowlistedCapabilities: localCapabilities,
    allowlistedTools: localTools,
    recentErrors: localErrors,
  };

  const rawConnections = record.connections;
  if (!Array.isArray(rawConnections)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "mcpStatus.connections must be an array.",
      channel,
    );
  }
  if (rawConnections.length > MCP_STATUS_LIMITS.maxConnections) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `mcpStatus.connections must not exceed ${MCP_STATUS_LIMITS.maxConnections} entries.`,
      channel,
    );
  }
  const connections: McpClientConnectionStatus[] = [];
  for (let i = 0; i < rawConnections.length; i += 1) {
    const connRecord = assertPlainObject(rawConnections[i], channel);
    const label = `mcpStatus.connections[${i}]`;
    assertMcpClosedKeys(
      connRecord,
      new Set([
        "id",
        "displayName",
        "transport",
        "protocol",
        "status",
        "target",
        "capability",
        "attachedAt",
        "allowlistedTools",
        "recentErrors",
      ]),
      label,
      channel,
    );
    const id = requireMcpStringField(
      connRecord,
      "id",
      MCP_STATUS_LIMITS.maxServerIdLength,
      label,
      channel,
    );
    if (!MCP_SERVER_ID_RE.test(id)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${label}.id must be a valid MCP server identifier.`,
        channel,
      );
    }
    const displayName = requireMcpStringField(
      connRecord,
      "displayName",
      MCP_STATUS_LIMITS.maxDisplayNameLength,
      label,
      channel,
    );
    const transport = requireMcpStringField(
      connRecord,
      "transport",
      16,
      label,
      channel,
    );
    if (!MCP_CONNECTION_TRANSPORTS.has(transport)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${label}.transport is invalid.`,
        channel,
      );
    }
    let protocol: McpRemoteProtocol | undefined;
    if (connRecord.protocol !== undefined) {
      const rawProtocol = requireMcpStringField(
        connRecord,
        "protocol",
        32,
        label,
        channel,
      );
      if (transport !== "remote" || !MCP_REMOTE_PROTOCOLS.has(rawProtocol)) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `${label}.protocol is only valid for remote streamable-http or sse transports.`,
          channel,
        );
      }
      protocol = rawProtocol as McpRemoteProtocol;
    }
    const status = requireMcpStringField(
      connRecord,
      "status",
      32,
      label,
      channel,
    );
    if (!MCP_CONNECTION_STATES.has(status)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${label}.status is invalid.`,
        channel,
      );
    }
    const target = requireMcpStringField(
      connRecord,
      "target",
      MCP_STATUS_LIMITS.maxTargetLength,
      label,
      channel,
    );
    assertMcpRedactedText(target, `${label}.target`, channel);
    if (
      transport === "remote" &&
      target !== "unavailable" &&
      !/^https?:\/\/[^\s/?#@]+$/i.test(target)
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${label}.target must be a credential-free HTTP(S) origin.`,
        channel,
      );
    }
    const capability = requireMcpStringField(
      connRecord,
      "capability",
      MCP_STATUS_LIMITS.maxCapabilityLength,
      label,
      channel,
    );
    if (!MCP_CAPABILITY_RE.test(capability)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `${label}.capability must be a valid capability identifier.`,
        channel,
      );
    }
    const attachedAt = validateMcpTimestampField(
      connRecord,
      "attachedAt",
      label,
      channel,
    );
    const allowlistedTools = validateMcpToolsField(
      connRecord,
      "allowlistedTools",
      label,
      channel,
    );
    const recentErrors = validateMcpErrorsField(
      connRecord,
      "recentErrors",
      label,
      channel,
    );
    connections.push({
      id,
      displayName,
      transport: transport as McpConnectionTransport,
      ...(protocol !== undefined ? { protocol } : {}),
      status: status as McpConnectionState,
      target,
      capability,
      attachedAt,
      allowlistedTools,
      recentErrors,
    });
  }
  const connectionsTruncated = requireMcpBooleanField(
    record,
    "connectionsTruncated",
    "mcpStatus",
    channel,
  );
  const recentErrors = validateMcpErrorsField(
    record,
    "recentErrors",
    "mcpStatus",
    channel,
  );
  const recentErrorsTruncated = requireMcpBooleanField(
    record,
    "recentErrorsTruncated",
    "mcpStatus",
    channel,
  );
  return {
    generatedAt,
    globalEnabled,
    airGapped,
    localServer,
    connections,
    connectionsTruncated,
    recentErrors,
    recentErrorsTruncated,
  };
}
