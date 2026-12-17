import { useSyncExternalStore } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import {
  DEFAULT_PROFILE_APPEARANCE,
  DEFAULT_PROFILE_AVATAR,
  DEFAULT_PROFILE_EDITOR_BEHAVIOR,
  DEFAULT_WORKSPACE_WM_CONFIG,
  allocateNextAvailableSegmentName,
  applyMachineOcrResult,
  applyUserOcrCorrection,
  buildAttachmentCandidateFilenames,
  buildKveriaAnchorUri,
  buildKveriaMediaUrl,
  createDefaultManagedVaultHomeSource,
  createDefaultProfile,
  getDefaultAccentSeedForTheme,
  createQuickstartVaultManifest,
  detectKeybindingConflicts,
  extractVaultLinks,
  formatAttachmentMarkdownLink,
  getEffectiveOcrText,
  getPosixDirname,
  getSourceRefAccess,
  getVaultAttachmentStorageMode,
  getVaultCompressOversizedImages,
  grepInMemoryDocuments,
  isSafeEditorImageSrc,
  normalizePosixPath,
  normalizeProfileConfig,
  normalizeVisualAnnotationEntry,
  parseKveriaAnchorUri,
  parseKveriaMediaUrl,
  resolveKeybindings,
  resolvePosixPath,
  resolveSafeAttachmentType,
  SAFE_ATTACHMENT_EXTENSIONS,
  shouldIncludeVaultPath,
  validateSafeRegexPattern,
  verifyVimActivationCommand,
  type AccentSeedId,
  type ExplorerViewMode,
  type FindUnusedVaultAttachmentsResult,
  type InMemoryGrepDocument,
  type LlmProviderBinding,
  type LocaleId,
  type ProfileAppearanceConfig,
  type ProfileAvatarConfig,
  type ProfileConfig,
  type ProfileEditorBehaviorConfig,
  type SourceRef,
  type SourceRefAccessMode,
  type ThemeMode,
  type UnusedVaultAttachmentItem,
  type VaultAttachmentStorageMode,
  type VaultCoverageTier,
  type VaultFileGroup,
  type VaultGrepMatch,
  type VaultGrepMode,
  type VaultGrepResult,
  type VaultItemCustomization,
  type VaultLinkUpdatePolicy,
  type VaultManifest,
  type VaultNewFilePlacement,
  type VisualAnchorPreview,
  type VisualAnnotationEntry,
  type VisualAnnotationInput,
  type WorkspaceWmConfig,
} from "@kveria/core";
import {
  clampSplitRatio,
  closeTabOrLeaf,
  collectLeaves,
  createDefaultWorkspaceLayout,
  createDragHistory,
  dockFloatingPanelBack,
  dockTabIntoLeaf,
  ensurePanelVisible,
  findLeafById,
  focusTabInLeaf,
  moveOrSwapTabAcrossLeaves,
  popOutTabToFloating,
  pushLayoutSnapshot,
  recallFromScratchpad,
  redoLayoutSnapshot,
  resizeSplitRatio,
  sendTabToScratchpad,
  splitLeaf,
  toggleScratchpad,
  toggleZoomLeaf,
  undoLayoutSnapshot,
  updateFloatingPanelBounds,
  type DockZone,
  type DragHistoryState,
  type FloatingPanelEntry,
  type LayoutNode,
  type PanelKind,
  type PanelTabItem,
  type SplitAxis,
  type WorkspaceLayoutState,
} from "@kveria/panel-wm";
import {
  computeUtf8Sha256Hex,
  verifyK5CitationSpan,
  type EditorAttachmentInput,
  type EditorAttachmentSaveResult,
  type K5CitationSpan,
} from "@kveria/editor";
import {
  DEMO_READER_ANCHORS,
  DEMO_READER_PAGES,
  clampZoomPercent,
  mergeAnnotationsIntoReaderAnchors,
  resolveReaderPageIndex,
  type EbookDocument,
  type EbookParseErrorCode,
  type NormalizedBbox,
  type PdfDocumentHandle,
  type ReaderPageItem,
  type ReaderVisualAnchor,
  type ReadingDirection,
  type VisualBookmark,
} from "@kveria/reader";
import { loadPdfDocumentFromSource } from "./reader-pdf.ts";
import {
  TERMINAL_I18N_DICTIONARY,
  getTerminalTranslations,
  type OpenPtySessionInput,
  type PtySessionRecord,
  type TerminalTranslationCatalog,
} from "@kveria/terminal";
import {
  DEFAULT_PRIVACY_COST_SETTINGS,
  DEFAULT_WORKBENCH_DOCUMENT,
  DEMO_INSTALLED_PLUGINS,
  buildK5SpanFromQuote,
  countGroundedEvidenceCards,
  createDemoEvidenceCards,
  createDemoExplorerSources,
} from "./workbench/demo-data.ts";
import { sanitizeUserErrorMessage } from "./workbench/error-sanitizer.ts";
import {
  WORKBENCH_I18N_DICTIONARY,
  getWorkbenchTranslations,
  type WorkbenchTranslationCatalog,
} from "./workbench/i18n.ts";
import {
  DEFAULT_QCCE_MAX_CARDS,
  buildSynthesisPromptPreview,
  clampQcceMaxCards,
  estimateEvidenceSynthesis,
  parseAsOfInput,
  parseVisualAnchorTarget,
} from "./workbench/qcce-helpers.ts";
import {
  buildAgentProviderConfigFromPreset,
  deriveAgentApprovalTrustBoundary,
  findAgentPresetForRuntime,
  getAgentCommandRuntimeSupport,
  isAgentProviderPresetBlockedByAirGap,
  normalizeAgentRuntimeKind,
  normalizeStreamCitations,
  parseAgentSlashCommand,
  resolveAgentProviderPresets,
  type AgentProviderPreset,
} from "./workbench/agent-chat-helpers.ts";
import { classifyProviderEndpointForUi } from "./workbench/provider-helpers.ts";
import {
  buildFallbackL1ExtractionPlan,
  buildVaultExtractScopeRequest,
  canAutoExtractWithActiveProvider,
  resolveActiveExtractionProvider,
} from "./workbench/l1-extraction-helpers.ts";
import {
  getKveriaBridge,
  type ActivePluginContributionsUi,
  type AgentChatApprovalDecision,
  type AgentChatApprovalItem,
  type AgentChatCitationItem,
  type AgentChatSessionState,
  type AgentChatToolCallItem,
  type AgentChatTurnMessage,
  type AgentChatUsageActual,
  type AgentContextInspectUiState,
  type AgentRuntimePreference,
  type AgentRunnerStreamEventUi,
  type ContextInspectSnapshotResult,
  type AgentSessionSummaryItem,
  type BridgePluginListItem,
  type CreateVaultFolderOptions,
  type CreateVaultNoteOptions,
  type CredentialMetadataUi,
  type CreationWarningBanner,
  type DroppedFileEntry,
  type EvidenceCard,
  type EvidenceFilter,
  type GpuStatusSummary,
  type GraphCommitSummary,
  type GraphProjectionQuery,
  type GraphProjectionSnapshot,
  type GraphProvenanceTarget,
  type InstalledPluginEntry,
  type KveriaRendererBridge,
  type L1ExtractionScopeUi,
  type PendingCrossSourceMovePrompt,
  type PendingDetachSourceConfirmation,
  type PendingLinkUpdatePrompt,
  type PendingSynthesisContext,
  type PendingTrashConfirmation,
  type PluginFaultStatus,
  type PluginViewerAvailabilityHintUi,
  type PrivacyCostSettings,
  type QcceQueryResultSummary,
  type RecoveryActionId,
  type ResolvedVaultSourceMountUi,
  type SettingsSectionId,
  type VaultCreationViewKindUi,
  type VaultExplorerNode,
  type VaultExternalChangeEventUi,
  type VaultLinkUpdateToast,
  type VaultMountStatusReportUi,
  type VaultSearchTier,
} from "./workbench/types.ts";
import { inferExplorerKindFromName } from "./workbench/VaultExplorer.tsx";
import {
  buildDropImportSuccessMessage,
  localizeDropImportBridgeError,
  summarizeDropImportErrors,
} from "./workbench/drop-import.tsx";
import type { L1ExtractionBatchPlan } from "@kveria/retrieval";

export { DEFAULT_WORKBENCH_DOCUMENT } from "./workbench/demo-data.ts";

/** Four explicit steps of zero-config first-launch onboarding. */
export type OnboardingStep = "locale" | "theme" | "vault-tour" | "finish";

/** Top-level workspace tabs rendered inside the Kveria workbench shell. */
export type WorkbenchTabId =
  "notes" | "graph" | "reader" | "evidence" | "agents";

/** Mode for Command Palette `<dialog>` (`"commands"` vs `"quick-open"`). */
export type CommandPaletteMode = "commands" | "quick-open";

/** Pending editor cursor/scroll target triggered by Vault Grep or navigation. */
export interface PendingJumpLocation {
  readonly notePath: string;
  readonly line: number;
  readonly utf8ByteOffset: number;
  readonly matchLength: number;
  readonly seq: number;
}

/** Per-note external conflict snapshot used by the 4-action conflict banner. */
export interface NoteConflictState {
  readonly detectedAt: string;
  readonly source: "external-change" | "save-conflict";
  readonly diskExists: boolean;
  readonly diskSha256: string | null;
  readonly diskText: string | null;
  readonly showDiff: boolean;
}

/** Per-note-path editor buffer keeping split/multi-tab notes isolated. */
export interface NoteBufferEntry {
  readonly text: string;
  readonly lastSavedText: string;
  readonly dirty: boolean;
  readonly lastSavedSha256?: string;
  readonly externalConflict?: NoteConflictState;
  readonly deletedOnDisk?: boolean;
  readonly bufferId?: string;
}

/** Per-path queue entry coordinating serialized note saves. */
interface NoteSaveQueueEntry {
  running: Promise<boolean> | null;
  runningContent: string | null;
  pending: {
    readonly promise: Promise<boolean>;
    readonly resolve: (result: boolean) => void;
  } | null;
}

/** Last successfully persisted content snapshot for self-conflict detection. */
interface NoteSaveCompletionSnapshot {
  readonly sha256: string;
  readonly text: string;
}

/** Complete UI and workspace state managed by Zustand. */
export interface WorkbenchState {
  readonly isFirstLaunch: boolean;
  readonly hydrated: boolean;
  readonly onboardingStep: OnboardingStep;
  readonly onboardingSelectedVaultDir: string | null;
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly appearance: ProfileAppearanceConfig;
  readonly editorBehavior: ProfileEditorBehaviorConfig;
  readonly workspaceWm: WorkspaceWmConfig;
  readonly avatar: ProfileAvatarConfig;
  readonly itemCustomizations: Readonly<Record<string, VaultItemCustomization>>;
  readonly fileGroups: readonly VaultFileGroup[];
  readonly explorerViewMode: ExplorerViewMode;
  readonly keymapOverrides: Readonly<Record<string, string>>;
  readonly workspaceLayout: WorkspaceLayoutState;
  readonly layoutHistory: DragHistoryState;
  readonly nextBlankTabSeq: number;
  readonly hardwareAcceleration: boolean;
  readonly hardwareAccelerationRestartRequired: boolean;
  readonly gpuStatus: GpuStatusSummary | null;
  readonly profileDir: string;
  readonly profile: ProfileConfig | null;
  readonly activeVault: VaultManifest | null;
  readonly activeTabId: WorkbenchTabId;
  readonly activeDocumentText: string;
  readonly lastSavedDocumentText: string;
  readonly activeNotePath: string | null;
  readonly noteBuffersByPath: Readonly<Record<string, NoteBufferEntry>>;
  readonly noteDirty: boolean;
  readonly savingNote: boolean;
  readonly noteSaveNotice: string | null;
  readonly dropImportNotice: string | null;
  readonly dropImportError: string | null;
  readonly livePreviewEnabled: boolean;
  readonly cursorUtf8Offset: number;
  readonly activeCitationSpan: K5CitationSpan | null;
  readonly vimPreviewEnabled: boolean;
  readonly lastVimError: string | null;
  readonly sidebarOpen: boolean;
  readonly inspectorOpen: boolean;
  readonly commandPaletteOpen: boolean;
  readonly commandPaletteMode: CommandPaletteMode;
  readonly vaultGrepOpen: boolean;
  readonly vaultGrepQuery: string;
  readonly vaultGrepMode: VaultGrepMode;
  readonly vaultGrepCaseSensitive: boolean;
  readonly vaultGrepLoading: boolean;
  readonly vaultGrepError: string | null;
  readonly vaultGrepResult: VaultGrepResult | null;
  readonly vaultSearchTier: VaultSearchTier;
  readonly qcceQuery: string;
  readonly qcceAsOfInput: string;
  readonly qcceMaxCards: number;
  readonly qcceLoading: boolean;
  readonly qcceError: string | null;
  readonly qcceLastQuery: string | null;
  readonly qcceCoverageTier: VaultCoverageTier | null;
  readonly qcceDegradedToL0KeywordOnly: boolean;
  readonly qcceL0FallbackNotice: string | null;
  readonly qcceLocalQueryCostUsd: number;
  readonly qcceAsOfCommitSeq: number | null;
  readonly qcceHeadCommitSeq: number | null;
  readonly qcceHorizon: string | number | null;
  readonly qcceUnextractedMatchedDocIds: readonly string[];
  readonly l1HitExtractPlan: L1ExtractionBatchPlan | null;
  readonly l1ExtractHitsLoading: boolean;
  readonly l1ExtractPromptDismissed: boolean;
  readonly l1ExtractDialogOpen: boolean;
  readonly l1ExtractScope: L1ExtractionScopeUi | null;
  readonly l1ExtractPlan: L1ExtractionBatchPlan | null;
  readonly l1ExtractPlanLoading: boolean;
  readonly l1ExtractPlanError: string | null;
  readonly l1ExtractProviderConfigured: boolean;
  readonly l1ExtractRunning: boolean;
  readonly l1ExtractError: string | null;
  readonly l1ExtractNotice: string | null;
  readonly l1AutoExtractLocalOnly: boolean;
  readonly pendingSynthesisContext: PendingSynthesisContext | null;
  readonly synthesisHandoffNotice: string | null;
  readonly pendingJumpLocation: PendingJumpLocation | null;
  readonly graphProjection: GraphProjectionSnapshot | null;
  readonly graphCommits: readonly GraphCommitSummary[];
  readonly graphLoading: boolean;
  readonly graphError: string | null;
  readonly graphQuery: GraphProjectionQuery;
  readonly agentTerminalOpen: boolean;
  readonly ptyCapabilityApproved: boolean;
  readonly ptySessions: readonly PtySessionRecord[];
  readonly activePtySessionId: string | null;
  readonly ptyNotice: string | null;
  readonly ptyError: string | null;
  readonly agentSessions: readonly AgentSessionSummaryItem[];
  readonly agentSessionStatesById: Readonly<
    Record<string, AgentChatSessionState>
  >;
  readonly activeAgentSessionId: string;
  readonly agentSelectedProviderId: string;
  readonly agentProviderCustomized: boolean;
  readonly contextInspectRedactContent: boolean;
  readonly contextInspectBySessionId: Readonly<
    Record<string, AgentContextInspectUiState>
  >;
  readonly groundedCardCount: number;
  readonly readerPages: readonly ReaderPageItem[];
  readonly readerPdfDocument: PdfDocumentHandle | null;
  readonly readerBook: EbookDocument | null;
  readonly readerBookChapterIndex: number;
  readonly readerEbookErrorCode: EbookParseErrorCode | null;
  readonly readerAnchors: readonly ReaderVisualAnchor[];
  readonly readerBookmarks: readonly VisualBookmark[];
  readonly readerDocId: string | null;
  readonly readerSourcePath: string | null;
  readonly readerAnnotations: readonly VisualAnnotationEntry[];
  readonly readerNotice: string | null;
  readonly readerPendingHighlight: {
    readonly pageIndex: number;
    readonly bbox: NormalizedBbox;
  } | null;
  readonly readerCurrentPage: number;
  readonly readerZoomPercent: number;
  readonly readerDirection: ReadingDirection;
  readonly readerTwoPageSpread: boolean;
  readonly activeVisualAnchorId: string | null;
  readonly readerErrorMessage: string | null;
  readonly readerFullscreen: boolean;
  readonly explorerSources: readonly VaultExplorerNode[];
  readonly explorerSearchQuery: string;
  readonly activeExplorerNodeId: string | null;
  readonly activeFileGroupId: string | null;
  readonly creationWarning: CreationWarningBanner | null;
  readonly lastCreatedItemPath: string | null;
  readonly linkUpdateToast: VaultLinkUpdateToast | null;
  readonly pendingTrashConfirmation: PendingTrashConfirmation | null;
  readonly pendingDetachConfirmation: PendingDetachSourceConfirmation | null;
  readonly pendingCrossSourceMovePrompt: PendingCrossSourceMovePrompt | null;
  readonly pendingLinkUpdatePrompt: PendingLinkUpdatePrompt | null;
  readonly attachmentStorageMode: VaultAttachmentStorageMode;
  readonly compressOversizedImages: boolean;
  readonly unusedAttachmentsReport: FindUnusedVaultAttachmentsResult | null;
  readonly unusedAttachmentsScanning: boolean;
  readonly unusedAttachmentsError: string | null;
  readonly inMemoryAttachmentPreviews: Readonly<Record<string, string>>;
  readonly evidenceCards: readonly EvidenceCard[];
  readonly evidenceFilter: EvidenceFilter;
  readonly recoveryNotice: string | null;
  readonly recoveryError: string | null;
  readonly vaultRestoreNotice: string | null;
  readonly recoveryBarOpen: boolean;
  readonly vaultMountReport: VaultMountStatusReportUi | null;
  readonly mapFoldersDialogOpen: boolean;
  readonly mapFoldersAutoPrompted: boolean;
  readonly mapFoldersBusySourceId: string | null;
  readonly mapFoldersError: string | null;
  readonly settingsOpen: boolean;
  readonly settingsSection: SettingsSectionId;
  readonly credentialRefs: readonly CredentialMetadataUi[];
  readonly providerNotice: string | null;
  readonly providerError: string | null;
  readonly privacyCostSettings: PrivacyCostSettings;
  readonly installedPlugins: readonly InstalledPluginEntry[];
  readonly activePluginContributions: ActivePluginContributionsUi;
  readonly pluginViewerHints: readonly PluginViewerAvailabilityHintUi[];
  readonly pendingConsentPluginId: string | null;
  readonly pluginNotice: string | null;
  readonly pluginError: string | null;
  hydrateFromBridge: (
    preferredNotePath?: string,
    preferredAgentSessionId?: string,
  ) => Promise<void>;
  selectLocale: (locale: LocaleId) => void;
  selectTheme: (theme: ThemeMode) => void;
  updateAppearance: (patch: Partial<ProfileAppearanceConfig>) => void;
  updateEditorBehavior: (patch: Partial<ProfileEditorBehaviorConfig>) => void;
  updateWorkspaceWm: (patch: Partial<WorkspaceWmConfig>) => void;
  resizeWorkspaceSplit: (
    splitId: string,
    nextRatio: number,
    recordHistory?: boolean,
  ) => void;
  resizeSidebarRatio: (nextRatio: number, recordHistory?: boolean) => void;
  resizeInspectorRatio: (nextRatio: number, recordHistory?: boolean) => void;
  splitWorkspaceLeaf: (
    leafId: string,
    axis: SplitAxis,
    tab?: PanelTabItem,
    position?: "after" | "before",
  ) => void;
  dockTabIntoWorkspaceLeaf: (
    targetLeafId: string,
    tab: PanelTabItem,
    zone: DockZone,
    sourceLeafId?: string,
  ) => void;
  openExplorerNodeInLeaf: (
    nodeId: string,
    targetLeafId: string,
    zone: DockZone,
  ) => void;
  openExplorerNodeInSplit: (nodeId: string, axis: SplitAxis) => void;
  popOutExplorerNode: (nodeId: string) => Promise<void>;
  openGraphPanel: (targetLeafId?: string, axis?: SplitAxis) => void;
  projectVaultGraph: (
    overrides?: Partial<GraphProjectionQuery>,
  ) => Promise<GraphProjectionSnapshot | null>;
  jumpToGraphProvenance: (
    target: GraphProvenanceTarget,
    options?: { readonly openInNewTab?: boolean },
  ) => void;
  openNewBlankTab: () => void;
  toggleRecoveryBar: (open?: boolean) => void;
  focusWorkspaceLeafTab: (leafId: string, tabKey: string) => void;
  closeWorkspaceTabOrLeaf: (leafId: string, tabKey?: string) => void;
  moveOrSwapWorkspaceLeafTab: (
    fromLeafId: string,
    toLeafId: string,
    tabKey?: string,
  ) => void;
  toggleWorkspaceZoomLeaf: (leafId?: string) => void;
  popOutWorkspaceTab: (leafId: string, tabKey?: string) => Promise<void>;
  dockFloatingWorkspacePanelBack: (
    floatingId: string,
    targetLeafId?: string,
    zone?: DockZone,
    fallbackTab?: PanelTabItem,
  ) => void;
  dismissFloatingWorkspacePanel: (floatingId: string) => void;
  updateFloatingWorkspacePanelBounds: (
    floatingId: string,
    bounds: Partial<Pick<FloatingPanelEntry, "x" | "y" | "width" | "height">>,
  ) => void;
  toggleWorkspaceScratchpad: (open?: boolean) => void;
  selectWorkspaceScratchpadTab: (tabKey: string) => void;
  sendWorkspaceTabToScratchpad: (leafId: string, tabKey?: string) => void;
  recallWorkspaceScratchpadTab: (
    tabKey: string,
    targetLeafId?: string,
    zone?: DockZone,
  ) => void;
  undoWorkspaceLayout: () => void;
  redoWorkspaceLayout: () => void;
  resetWorkspaceLayout: () => void;
  updateKeymapOverrides: (
    overrides: Readonly<Record<string, string>>,
  ) => Promise<boolean>;
  setHardwareAcceleration: (enabled: boolean) => Promise<void>;
  setOnboardingStep: (step: OnboardingStep) => void;
  setOnboardingSelectedVaultDir: (dir: string | null) => void;
  browseOnboardingVaultFolder: () => Promise<string | null>;
  completeOnboarding: (options: {
    readonly createQuickstart: boolean;
    readonly vaultRootUri?: string;
  }) => void;
  setActiveTab: (tab: WorkbenchTabId) => void;
  setActiveDocumentText: (text: string) => void;
  setNoteBufferText: (
    notePath: string | null | undefined,
    text: string,
  ) => void;
  saveActiveNote: () => Promise<boolean>;
  saveNoteForPath: (notePath?: string | null) => Promise<boolean>;
  loadNotePathIntoBuffer: (notePath: string) => Promise<void>;
  handleVaultExternalChange: (
    event: VaultExternalChangeEventUi,
  ) => Promise<void>;
  toggleNoteConflictDiff: (notePath: string) => Promise<void>;
  resolveNoteConflictReloadFromDisk: (notePath: string) => Promise<boolean>;
  resolveNoteConflictOverwriteDisk: (notePath: string) => Promise<boolean>;
  resolveNoteConflictSaveAsCopy: (notePath: string) => Promise<boolean>;
  saveDeletedNoteBackToDisk: (notePath: string) => Promise<boolean>;
  closeDeletedNoteTab: (
    notePath: string,
    tabKey?: string,
    leafId?: string,
  ) => void;
  dismissNoteSaveNotice: () => void;
  dismissVaultRestoreNotice: () => void;
  setLivePreviewEnabled: (enabled: boolean) => void;
  toggleLivePreview: () => void;
  setCursorUtf8Offset: (offset: number) => void;
  setActiveCitationSpan: (span: K5CitationSpan | null) => void;
  updateVaultAttachmentSettings: (patch: {
    readonly attachmentStorageMode?: VaultAttachmentStorageMode;
    readonly compressOversizedImages?: boolean;
  }) => Promise<boolean>;
  savePastedOrDroppedAttachment: (
    notePath: string | null,
    attachment: EditorAttachmentInput,
  ) => Promise<EditorAttachmentSaveResult | null>;
  findUnusedAttachments: () => Promise<FindUnusedVaultAttachmentsResult | null>;
  resolveEditorImageUrl: (
    notePath: string | null,
    rawSrc: string,
  ) => string | null;
  openQuickstartVault: (vaultRootUri?: string) => void;
  openQuickstartVaultAsync: (vaultRootUri?: string) => Promise<boolean>;
  openVaultFromDisk: (vaultIdOrPath?: string) => Promise<boolean>;
  openFolderAsVault: (folderPath?: string) => Promise<boolean>;
  createNewVault: (name: string, rootPath?: string) => Promise<boolean>;
  createNewNote: (
    fileName: string,
    parentDir?: string,
    sourceRefId?: string,
    options?: CreateVaultNoteOptions,
  ) => Promise<boolean>;
  createNewFile: (
    fileName: string,
    parentDir?: string,
    sourceRefId?: string,
    options?: CreateVaultNoteOptions,
  ) => Promise<boolean>;
  createNewFolder: (
    folderName: string,
    parentDir?: string,
    sourceRefId?: string,
    options?: CreateVaultFolderOptions,
  ) => Promise<boolean>;
  renameVaultItem: (
    oldPath: string,
    newName: string,
    options?: { readonly linkPolicy?: "always" | "never" },
  ) => Promise<boolean>;
  trashVaultItem: (
    itemPath: string,
    options?: {
      readonly confirmedNonEmpty?: boolean;
      readonly allowPermanentDeleteFallback?: boolean;
    },
  ) => Promise<boolean>;
  detachVaultSource: (sourceRefId: string) => Promise<boolean>;
  moveOrCopyVaultItem: (input: {
    readonly itemPath: string;
    readonly targetDirPath?: string;
    readonly targetSourceRefId?: string;
    readonly mode: "move" | "copy";
    readonly linkPolicy?: "always" | "never";
  }) => Promise<boolean>;
  requestDetachVaultSource: (sourceRefId: string) => void;
  requestCrossSourceMovePrompt: (prompt: PendingCrossSourceMovePrompt) => void;
  resolvePendingTrashConfirmation: (confirmed: boolean) => Promise<boolean>;
  resolvePendingDetachConfirmation: (confirmed: boolean) => Promise<boolean>;
  resolvePendingCrossSourceMove: (
    decision: "move" | "copy" | "cancel",
  ) => Promise<boolean>;
  resolvePendingLinkUpdatePrompt: (
    decision: "always" | "never" | "cancel",
  ) => Promise<boolean>;
  dismissLinkUpdateToast: () => void;
  updateVaultSettings: (patch: {
    readonly newFilePlacement?: VaultNewFilePlacement;
    readonly defaultTargetSourceId?: string;
    readonly linkUpdatePolicy?: VaultLinkUpdatePolicy;
  }) => Promise<boolean>;
  attachExternalFolder: (input: {
    readonly rootUri: string;
    readonly access: SourceRefAccessMode;
    readonly label?: string;
  }) => Promise<SourceRef | null>;
  setActiveFileGroupId: (groupId: string | null) => void;
  dismissCreationWarning: () => void;
  enableVimPreviewWithCommand: (command: string) => boolean;
  setVimPreviewEnabled: (enabled: boolean) => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  toggleInspector: () => void;
  setInspectorOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean, mode?: CommandPaletteMode) => void;
  setVaultGrepOpen: (open: boolean) => void;
  setVaultGrepQuery: (query: string) => void;
  setVaultGrepMode: (mode: VaultGrepMode) => void;
  setVaultGrepCaseSensitive: (caseSensitive: boolean) => void;
  runVaultGrep: (overrides?: {
    readonly pattern?: string;
    readonly mode?: VaultGrepMode;
    readonly caseSensitive?: boolean;
    readonly sourceId?: string;
    readonly maxMatches?: number;
  }) => Promise<VaultGrepResult | null>;
  jumpToVaultGrepMatch: (match: VaultGrepMatch, openInNewTab?: boolean) => void;
  setVaultSearchTier: (tier: VaultSearchTier) => void;
  openQcceSearchDialog: (initialQuery?: string) => void;
  setQcceQuery: (query: string) => void;
  setQcceAsOfInput: (asOf: string) => void;
  setQcceMaxCards: (maxCards: number) => void;
  resetQcceQuery: () => void;
  runQcceQuery: (overrides?: {
    readonly question?: string;
    readonly asOfInput?: string;
    readonly maxCards?: number;
  }) => Promise<QcceQueryResultSummary | null>;
  handoffEvidenceToAgentSynthesis: (options?: {
    readonly cardIds?: readonly string[];
  }) => PendingSynthesisContext | null;
  clearPendingSynthesisContext: () => void;
  openL1ExtractConsent: (scope: L1ExtractionScopeUi) => Promise<void>;
  closeL1ExtractConsent: () => void;
  retryL1ExtractPlan: () => Promise<void>;
  confirmL1Extract: () => Promise<boolean>;
  setL1AutoExtractLocalOnly: (enabled: boolean) => void;
  answerQcceHitsFromL0Now: () => void;
  extractQcceHitDocs: () => Promise<void>;
  dismissQcceExtractPrompt: () => void;
  toggleAgentTerminal: () => void;
  setPtyCapabilityApproved: (approved: boolean) => void;
  openPtySession: (
    input?: OpenPtySessionInput,
  ) => Promise<PtySessionRecord | null>;
  selectPtySession: (sessionId: string) => void;
  writePtySession: (sessionId: string, data: string) => Promise<void>;
  resizePtySession: (
    sessionId: string,
    cols: number,
    rows: number,
  ) => Promise<void>;
  closePtySession: (sessionId: string) => Promise<void>;
  appendPtySessionOutput: (sessionId: string, chunk: string) => void;
  markPtySessionExited: (
    sessionId: string,
    exitCode: number,
    signal?: number,
  ) => void;
  clearPtySessionOutput: (sessionId: string) => void;
  dismissPtyBanner: () => void;
  setReaderCurrentPage: (pageIndex: number) => void;
  setReaderZoomPercent: (zoomPercent: number) => void;
  setReaderDirection: (direction: ReadingDirection) => void;
  setReaderTwoPageSpread: (twoPageSpread: boolean) => void;
  enterReaderFullscreen: () => boolean;
  exitReaderFullscreen: () => void;
  toggleReaderFullscreen: () => boolean;
  setReaderBookChapterIndex: (chapterIndex: number) => void;
  setActiveVisualAnchorId: (anchorId: string | null) => void;
  addVisualBookmark: (bookmark?: Partial<VisualBookmark>) => VisualBookmark;
  removeVisualBookmark: (bookmarkId: string) => void;
  jumpToVisualBookmark: (bookmarkId: string) => void;
  loadReaderDocument: (
    pages: readonly ReaderPageItem[],
    options?: {
      readonly anchors?: readonly ReaderVisualAnchor[];
      readonly readingDirection?: ReadingDirection;
      readonly errorMessage?: string | null;
      readonly title?: string;
      readonly docId?: string | null;
      readonly sourcePath?: string | null;
      readonly annotations?: readonly VisualAnnotationEntry[];
    },
  ) => void;
  openReaderVisualDocument: (target: {
    readonly docId?: string;
    readonly filePath?: string;
    readonly title?: string;
  }) => Promise<boolean>;
  loadReaderAnnotations: (
    docId?: string | null,
    sourcePath?: string | null,
  ) => Promise<boolean>;
  saveReaderAnnotation: (input: VisualAnnotationInput) => Promise<boolean>;
  deleteReaderAnnotation: (anchorId: string) => Promise<boolean>;
  applyReaderUserOcrCorrection: (
    anchorId: string,
    userCorrectedText: string,
  ) => Promise<boolean>;
  applyReaderMachineOcr: (
    anchorId: string,
    machineOcrText: string,
    cropSha256?: string,
  ) => Promise<boolean>;
  exportReaderCompanionNote: (options?: {
    readonly title?: string;
  }) => Promise<{
    readonly relativePath: string;
    readonly filePath: string;
    readonly collided: boolean;
  } | null>;
  copyReaderAnchorLink: (uri: string) => Promise<void>;
  resolveAnchorPreview: (uri: string) => Promise<VisualAnchorPreview | null>;
  jumpToVisualAnchorUri: (uri: string) => Promise<boolean>;
  toggleExplorerFolder: (folderId: string) => void;
  setExplorerSearchQuery: (query: string) => void;
  selectExplorerNode: (
    nodeId: string,
    options?: { readonly openInNewTab?: boolean },
  ) => void;
  ingestDroppedFiles: (files: readonly DroppedFileEntry[]) => void;
  importDroppedEntries: (
    entries: readonly DroppedFileEntry[],
    options?: { readonly folderAccess?: SourceRefAccessMode },
  ) => Promise<boolean>;
  dismissDropImportStatus: () => void;
  updateAvatar: (avatar: ProfileAvatarConfig) => void;
  setExplorerViewMode: (mode: ExplorerViewMode) => void;
  updateItemCustomization: (
    itemPath: string,
    next: VaultItemCustomization | null,
  ) => void;
  createFileGroup: (input: {
    readonly name: string;
    readonly colorToken: AccentSeedId;
    readonly iconEmoji?: string;
  }) => VaultFileGroup;
  toggleFileGroupCollapsed: (groupId: string) => void;
  toggleFileGroupMembership: (groupId: string, itemPath: string) => void;
  deleteFileGroup: (groupId: string) => void;
  setEvidenceFilter: (filter: EvidenceFilter) => void;
  jumpToEvidenceCard: (cardId: string) => void;
  runRecoveryAction: (
    action: RecoveryActionId,
    options?: {
      readonly sourceNodeId?: string;
      readonly nextRootUri?: string;
    },
  ) => Promise<void>;
  dismissRecoveryBanner: () => void;
  openMapFoldersDialog: () => void;
  closeMapFoldersDialog: () => void;
  refreshVaultMountStatus: () => Promise<VaultMountStatusReportUi | null>;
  locateMountSourceFolder: (
    sourceRefId: string,
    explicitFolderPath?: string,
  ) => Promise<boolean>;
  keepMountSourceOffline: (sourceRefId: string) => Promise<boolean>;
  keepAllUnresolvedSourcesOffline: () => Promise<boolean>;
  clearMountSourceOverride: (sourceRefId: string) => Promise<boolean>;
  setSettingsOpen: (open: boolean, section?: SettingsSectionId) => void;
  setSettingsSection: (section: SettingsSectionId) => void;
  updatePrivacyCostSettings: (patch: Partial<PrivacyCostSettings>) => void;
  clearProviderFeedback: () => void;
  refreshCredentialRefs: () => Promise<void>;
  saveProviderBinding: (
    binding: LlmProviderBinding,
    options?: {
      readonly previousId?: string | null;
      readonly makeActive?: boolean;
    },
  ) => Promise<boolean>;
  removeProviderBinding: (providerId: string) => Promise<boolean>;
  selectActiveProvider: (providerId: string) => Promise<boolean>;
  storeProviderCredential: (input: {
    readonly keyRef: string;
    readonly secret: string;
    readonly providerId?: string;
    readonly label?: string;
    readonly headerName?: string;
    readonly scheme?: "Bearer" | "Raw";
  }) => Promise<boolean>;
  deleteProviderCredential: (keyRef: string) => Promise<boolean>;
  togglePluginEnabled: (pluginId: string) => Promise<void> | void;
  togglePluginVaultOverride: (
    pluginId: string,
    enabledInVault: boolean,
  ) => Promise<void>;
  refreshPluginsFromBridge: () => Promise<void>;
  openPluginConsentDialog: (pluginId: string) => void;
  closePluginConsentDialog: () => void;
  approvePluginConsent: (
    pluginId: string,
    capabilities?: readonly string[],
  ) => Promise<boolean>;
  cancelPluginConsent: (pluginId: string) => Promise<void>;
  retryPlugin: (pluginId: string) => Promise<boolean>;
  importLocalKvpkgPlugin: (bundlePathOrName: string) => Promise<boolean>;
  dismissPluginBanner: () => void;
  selectAgentProvider: (providerId: string, targetSessionId?: string) => void;
  selectAgentRuntime: (
    runtime: AgentRuntimePreference,
    targetSessionId?: string,
  ) => void;
  selectAgentSession: (
    sessionId: string,
    options?: { readonly targetLeafId?: string },
  ) => Promise<void>;
  createNewAgentSession: (options?: {
    readonly title?: string;
    readonly openInNewTab?: boolean;
    readonly targetLeafId?: string;
  }) => string;
  forkAgentSession: (
    sourceSessionId?: string,
    options?: {
      readonly turnIndex?: number;
      readonly title?: string;
      readonly openSplit?: boolean;
      readonly targetLeafId?: string;
      readonly selectForked?: boolean;
    },
  ) => string;
  rewindAgentSession: (sessionId: string, turnTarget: string) => boolean;
  compactAgentSession: (sessionId: string) => boolean;
  setAgentSessionGoal: (sessionId: string, goalText: string | null) => void;
  toggleAgentSessionSkill: (
    sessionId: string,
    skillName: string,
    active: boolean,
  ) => void;
  refreshAgentSessionsFromBridge: () => Promise<void>;
  loadAgentSessionHistory: (sessionId: string) => Promise<void>;
  loadContextInspection: (sessionId?: string) => Promise<void>;
  selectContextInspectTurn: (
    turnId: string,
    sessionId?: string,
  ) => Promise<void>;
  setContextInspectRedactContent: (
    redactContent: boolean,
    sessionId?: string,
  ) => Promise<void>;
  rollbackContextPromptRevision: (
    revisionId: string,
    sessionId?: string,
  ) => Promise<boolean>;
  openContextInspectorPanel: (sessionId?: string) => void;
  handleAgentStreamEvent: (event: AgentRunnerStreamEventUi) => void;
  sendAgentPrompt: (
    question: string,
    options?: {
      readonly sessionId?: string;
      readonly targetLeafId?: string;
      readonly includeSynthesisContext?: boolean;
    },
  ) => Promise<void>;
  cancelAgentRun: (sessionId?: string) => Promise<void>;
  resolveAgentApproval: (
    sessionId: string,
    runId: string,
    approvalId: string,
    decision: AgentChatApprovalDecision,
  ) => Promise<void>;
  jumpToAgentCitation: (citation: AgentChatCitationItem) => void;
}

/** Initialization options accepted when instantiating a desktop store. */
export interface WorkbenchStoreOptions {
  readonly isFirstLaunch?: boolean;
  readonly locale?: LocaleId;
  readonly theme?: ThemeMode;
  readonly appearance?: ProfileAppearanceConfig;
  readonly editorBehavior?: ProfileEditorBehaviorConfig;
  readonly workspaceWm?: WorkspaceWmConfig;
  readonly avatar?: ProfileAvatarConfig;
  readonly itemCustomizations?: Readonly<
    Record<string, VaultItemCustomization>
  >;
  readonly fileGroups?: readonly VaultFileGroup[];
  readonly explorerViewMode?: ExplorerViewMode;
  readonly workspaceLayout?: WorkspaceLayoutState;
  readonly keymapOverrides?: Readonly<Record<string, string>>;
  readonly hardwareAcceleration?: boolean;
  readonly gpuStatus?: GpuStatusSummary | null;
  readonly profileDir?: string;
  readonly groundedCardCount?: number;
  readonly activeDocumentText?: string;
  readonly livePreviewEnabled?: boolean;
  readonly activeCitationSpan?: K5CitationSpan | null;
  readonly activeTabId?: WorkbenchTabId;
  readonly sidebarOpen?: boolean;
  readonly inspectorOpen?: boolean;
  readonly readerPages?: readonly ReaderPageItem[];
  readonly readerAnchors?: readonly ReaderVisualAnchor[];
  readonly readerDirection?: ReadingDirection;
  readonly readerDocId?: string | null;
  readonly readerSourcePath?: string | null;
  readonly readerAnnotations?: readonly VisualAnnotationEntry[];
  readonly readerCurrentPage?: number;
  readonly readerFullscreen?: boolean;
  readonly explorerSources?: readonly VaultExplorerNode[];
  readonly evidenceCards?: readonly EvidenceCard[];
  readonly settingsOpen?: boolean;
  readonly settingsSection?: SettingsSectionId;
  readonly agentTerminalOpen?: boolean;
  readonly ptyCapabilityApproved?: boolean;
  readonly ptySessions?: readonly PtySessionRecord[];
  readonly privacyCostSettings?: PrivacyCostSettings;
  readonly installedPlugins?: readonly InstalledPluginEntry[];
  readonly activePluginContributions?: ActivePluginContributionsUi;
  readonly pluginViewerHints?: readonly PluginViewerAvailabilityHintUi[];
  readonly pendingConsentPluginId?: string | null;
  readonly contextInspectRedactContent?: boolean;
}

const EMPTY_ACTIVE_PLUGIN_CONTRIBUTIONS: ActivePluginContributionsUi = {
  llmProviders: [],
  fileViewers: [],
  ingestors: [],
  tools: [],
};

async function refreshActivePluginContributions(
  setState: (partial: Partial<WorkbenchState>) => void,
  vaultId?: string,
): Promise<void> {
  const bridge = getKveriaBridge();
  if (bridge?.getActivePluginContributions === undefined) {
    return;
  }
  try {
    const contribRes = await bridge.getActivePluginContributions(
      vaultId !== undefined ? { vaultId } : undefined,
    );
    setState({
      activePluginContributions: contribRes.catalog,
      pluginViewerHints: contribRes.viewerHints,
    });
  } catch {
    // Best-effort refresh after lifecycle mutation.
  }
}

function mapBridgePluginToEntry(
  item: BridgePluginListItem,
): InstalledPluginEntry {
  const faultStatus: PluginFaultStatus =
    item.status === "error" || item.status === "escalation_paused"
      ? "degraded"
      : item.status === "active"
        ? "healthy"
        : "disabled";
  return {
    id: item.pluginId,
    name: item.name,
    version: item.version,
    runtime: item.runtime,
    license: item.license,
    sha256: item.bundleSha256 || item.manifestSha256,
    capabilities: item.requestedCapabilities,
    faultStatus,
    enabled: item.enabled,
    activationStatus: item.status,
    consentSummary: item.consentSummary,
    ...(item.capabilityDiff !== undefined
      ? { capabilityDiff: item.capabilityDiff }
      : {}),
    grantedCapabilities: item.grantedCapabilities,
    ...(item.networkAllow !== undefined
      ? { networkAllow: item.networkAllow }
      : {}),
    ...(item.vaultEnabled !== undefined
      ? { vaultEnabled: item.vaultEnabled }
      : {}),
    ...(item.error !== undefined ? { error: item.error } : {}),
  };
}

function upsertPluginEntry(
  plugins: readonly InstalledPluginEntry[],
  nextEntry: InstalledPluginEntry,
): readonly InstalledPluginEntry[] {
  const idx = plugins.findIndex((p) => p.id === nextEntry.id);
  if (idx < 0) {
    return [...plugins, nextEntry];
  }
  return plugins.map((p, i) => (i === idx ? nextEntry : p));
}

function toggleFolderInTree(
  nodes: readonly VaultExplorerNode[],
  folderId: string,
): readonly VaultExplorerNode[] {
  return nodes.map((node) => {
    const nextChildren =
      node.children !== undefined
        ? toggleFolderInTree(node.children, folderId)
        : undefined;
    if (node.id === folderId && node.kind === "folder") {
      return {
        ...node,
        expanded: !(node.expanded ?? false),
        ...(nextChildren !== undefined ? { children: nextChildren } : {}),
      };
    }
    return nextChildren !== undefined
      ? { ...node, children: nextChildren }
      : node;
  });
}

function findNodeInTree(
  nodes: readonly VaultExplorerNode[],
  nodeId: string,
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.id === nodeId) {
      return node;
    }
    if (node.children !== undefined) {
      const childMatch = findNodeInTree(node.children, nodeId);
      if (childMatch !== null) {
        return childMatch;
      }
    }
  }
  return null;
}

function findFirstNoteInTree(
  nodes: readonly VaultExplorerNode[],
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.kind === "note") {
      return node;
    }
    if (node.children !== undefined) {
      const match = findFirstNoteInTree(node.children);
      if (match !== null) {
        return match;
      }
    }
  }
  return null;
}

function findNodeByPathInTree(
  nodes: readonly VaultExplorerNode[],
  filePath: string,
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.path === filePath) {
      return node;
    }
    if (node.children !== undefined) {
      const match = findNodeByPathInTree(node.children, filePath);
      if (match !== null) {
        return match;
      }
    }
  }
  return null;
}

function updateNodeTextInTree(
  nodes: readonly VaultExplorerNode[],
  nodeId: string,
  documentText: string,
): readonly VaultExplorerNode[] {
  return nodes.map((node) => {
    const nextChildren =
      node.children !== undefined
        ? updateNodeTextInTree(node.children, nodeId, documentText)
        : undefined;
    if (node.id === nodeId) {
      return {
        ...node,
        documentText,
        ...(nextChildren !== undefined ? { children: nextChildren } : {}),
      };
    }
    return nextChildren !== undefined
      ? { ...node, children: nextChildren }
      : node;
  });
}

function markSourcesSynced(
  nodes: readonly VaultExplorerNode[],
  targetNodeId?: string,
  forceBranchSync = false,
): readonly VaultExplorerNode[] {
  return nodes.map((node) => {
    const matchesTarget =
      forceBranchSync || targetNodeId === undefined || node.id === targetNodeId;
    const shouldRecover =
      matchesTarget &&
      (node.status === "missing" || node.status === "relocated");
    const nextChildren =
      node.children !== undefined
        ? markSourcesSynced(
            node.children,
            targetNodeId,
            forceBranchSync || node.id === targetNodeId,
          )
        : undefined;
    return {
      ...node,
      status: shouldRecover ? "synced" : node.status,
      ...(shouldRecover ? { previousPath: undefined } : {}),
      ...(node.id === targetNodeId && node.kind === "folder"
        ? { expanded: true }
        : {}),
      ...(nextChildren !== undefined ? { children: nextChildren } : {}),
    };
  });
}

function appendIngestedNodesToTree(
  nodes: readonly VaultExplorerNode[],
  vaultRootUri: string,
  files: readonly DroppedFileEntry[],
): {
  readonly nextNodes: readonly VaultExplorerNode[];
  readonly lastAddedId: string | null;
} {
  const cleanRoot = vaultRootUri.replace(/\/+$/, "");
  let nextNodes = [...nodes];
  let lastAddedId: string | null = null;

  for (let idx = 0; idx < files.length; idx += 1) {
    const entry = files[idx];
    if (entry === undefined) {
      continue;
    }
    const cleanName = entry.name.trim();
    if (cleanName.length === 0) {
      continue;
    }
    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const safeSlug = slug.length > 0 ? slug : `item-${idx}`;

    if (entry.isDirectory) {
      const folderId = `ingested-folder-${safeSlug}-${nextNodes.length + 1}`;
      const newFolder: VaultExplorerNode = {
        id: folderId,
        parentId: null,
        name: cleanName,
        path: entry.path ?? `${cleanRoot}/${cleanName}`,
        kind: "folder",
        status: "synced",
        sourceRefId: `linked-${safeSlug}`,
        expanded: true,
        children: [],
      };
      nextNodes = [...nextNodes, newFolder];
      lastAddedId = folderId;
      continue;
    }

    const kind = inferExplorerKindFromName(cleanName);
    const targetFolderId =
      kind === "media" ? "src-folder-media" : "src-folder-notes";
    const nodeId = `ingested-${kind}-${safeSlug}-${Date.now().toString(36)}-${idx}`;
    const newNode: VaultExplorerNode = {
      id: nodeId,
      parentId: targetFolderId,
      name: cleanName,
      path:
        entry.path ??
        `${cleanRoot}/${kind === "media" ? "media" : "notes"}/${cleanName}`,
      kind,
      status: "synced",
      sourceRefId: kind === "media" ? "visual-media" : "primary-notes",
      ...(entry.textContent !== undefined
        ? { documentText: entry.textContent }
        : {}),
      ...(kind === "media"
        ? {
            readerPageIndex: 0,
            readerAnchorId: DEMO_READER_ANCHORS[0]?.id,
            docId: "doc:demo:kvcs-chronicles-ch1",
          }
        : {}),
    };
    lastAddedId = nodeId;

    const folderIndex = nextNodes.findIndex((n) => n.id === targetFolderId);
    if (folderIndex >= 0) {
      const folder = nextNodes[folderIndex]!;
      nextNodes[folderIndex] = {
        ...folder,
        expanded: true,
        children: [...(folder.children ?? []), newNode],
      };
    } else {
      nextNodes = [...nextNodes, { ...newNode, parentId: null }];
    }
  }

  return { nextNodes, lastAddedId };
}

function createInitialVaultData(
  vaultRootUri: string,
  docText: string,
): {
  readonly explorerSources: readonly VaultExplorerNode[];
  readonly evidenceCards: readonly EvidenceCard[];
  readonly groundedCardCount: number;
} {
  const explorerSources = createDemoExplorerSources(vaultRootUri);
  const evidenceCards = createDemoEvidenceCards(docText, vaultRootUri);
  return {
    explorerSources,
    evidenceCards,
    groundedCardCount: countGroundedEvidenceCards(evidenceCards),
  };
}

function resolveVaultRestoreNotice(
  locale: LocaleId,
  failureReason: string | undefined,
): string {
  const t = getWorkbenchTranslations(locale);
  switch (failureReason) {
    case "manifest_missing":
      return t.vaultRestoreMissingNotice;
    case "manifest_invalid":
      return t.vaultRestoreInvalidNotice;
    case "manifest_id_mismatch":
      return t.vaultRestoreMismatchNotice;
    case "manifest_unreadable":
    default:
      return t.vaultRestoreUnreadableNotice;
  }
}

function translateKnownBanner(
  message: string | null,
  fromLocale: LocaleId,
  toLocale: LocaleId,
): string | null {
  if (message === null || fromLocale === toLocale) {
    return message;
  }
  const fromCatalog = WORKBENCH_I18N_DICTIONARY[fromLocale];
  const toCatalog = WORKBENCH_I18N_DICTIONARY[toLocale];
  for (const key of Object.keys(
    fromCatalog,
  ) as (keyof WorkbenchTranslationCatalog)[]) {
    if (fromCatalog[key] === message) {
      return toCatalog[key];
    }
  }
  return message;
}

function translateKnownTerminalBanner(
  message: string | null,
  fromLocale: LocaleId,
  toLocale: LocaleId,
): string | null {
  if (message === null || fromLocale === toLocale) {
    return message;
  }
  const fromCatalog = TERMINAL_I18N_DICTIONARY[fromLocale];
  const toCatalog = TERMINAL_I18N_DICTIONARY[toLocale];
  for (const key of Object.keys(
    fromCatalog,
  ) as (keyof TerminalTranslationCatalog)[]) {
    if (fromCatalog[key] === message) {
      return toCatalog[key];
    }
  }
  return message;
}

function localizeEbookParseError(
  code: EbookParseErrorCode,
  locale: LocaleId,
  fallbackMessage?: string,
): string {
  const t = getWorkbenchTranslations(locale);
  switch (code) {
    case "UNSUPPORTED_FORMAT":
      return t.readerEbookUnsupported;
    case "ENCRYPTED_DRM":
      return t.readerEbookEncrypted;
    case "CORRUPT_FILE":
      return t.readerEbookCorrupt;
    case "OVERSIZED_INPUT":
      return t.readerEbookOversized;
    case "LIMIT_EXCEEDED":
      return t.readerEbookLimitExceeded;
    case "EMPTY_BOOK":
      return t.readerEbookEmpty;
    default:
      return fallbackMessage !== undefined && fallbackMessage.trim().length > 0
        ? fallbackMessage
        : t.readerEbookParseFailed;
  }
}

const MAX_PTY_OUTPUT_CHARS = 128_000;

function mapPtyErrorMessage(rawError: unknown, locale: LocaleId): string {
  const t = getTerminalTranslations(locale);
  const code =
    rawError !== null &&
    typeof rawError === "object" &&
    typeof (rawError as { readonly code?: unknown }).code === "string"
      ? (rawError as { readonly code: string }).code
      : "";
  const message =
    rawError instanceof Error
      ? rawError.message
      : typeof rawError === "string"
        ? rawError
        : "";

  if (
    code === "PTY_APPROVAL_REQUIRED" ||
    message.includes("PTY_APPROVAL_REQUIRED")
  ) {
    return t.errorApprovalRequired;
  }
  if (
    code === "PTY_CAPABILITY_DENIED" ||
    message.includes("PTY_CAPABILITY_DENIED")
  ) {
    return t.errorCapabilityDenied;
  }
  if (code === "PTY_UNAVAILABLE" || message.includes("PTY_UNAVAILABLE")) {
    return t.errorHostUnavailable;
  }
  if (code === "PTY_LIMIT_EXCEEDED" || message.includes("PTY_LIMIT_EXCEEDED")) {
    return t.errorLimitExceeded;
  }
  if (
    code === "PTY_SESSION_NOT_FOUND" ||
    message.includes("PTY_SESSION_NOT_FOUND")
  ) {
    return t.errorSessionNotFound;
  }
  return sanitizeUserErrorMessage(rawError, locale);
}

function collectInMemoryGrepDocs(
  nodes: readonly VaultExplorerNode[],
  noteBuffersByPath: Readonly<Record<string, NoteBufferEntry>>,
  activeNotePath: string | null,
  activeDocumentText: string,
): InMemoryGrepDocument[] {
  const docs: InMemoryGrepDocument[] = [];
  const seenPaths = new Set<string>();

  const computeRelativePath = (node: VaultExplorerNode): string => {
    const clean = node.path.replace(/\\/g, "/");
    const marker = `/${node.sourceRefId}/`;
    const markerIdx = clean.indexOf(marker);
    if (markerIdx !== -1) {
      return clean.slice(markerIdx + marker.length);
    }
    const parts = clean.split("/").filter((seg) => seg.length > 0);
    if (parts.length >= 2) {
      return parts.slice(-2).join("/");
    }
    return node.name;
  };

  const visit = (list: readonly VaultExplorerNode[]): void => {
    for (const node of list) {
      if (node.kind === "note") {
        const bufferText = noteBuffersByPath[node.path]?.text;
        const text =
          bufferText ??
          (node.path === activeNotePath
            ? activeDocumentText
            : node.documentText);
        if (text !== undefined && !seenPaths.has(node.path)) {
          seenPaths.add(node.path);
          docs.push({
            sourceRefId: node.sourceRefId,
            docPath: node.path,
            relativePath: computeRelativePath(node),
            text,
          });
        }
      }
      if (node.children !== undefined) {
        visit(node.children);
      }
    }
  };

  visit(nodes);

  if (
    activeNotePath !== null &&
    !seenPaths.has(activeNotePath) &&
    activeDocumentText.length > 0
  ) {
    const clean = activeNotePath.replace(/\\/g, "/");
    const name = clean.split("/").pop() ?? clean;
    docs.push({
      sourceRefId: "active-buffer",
      docPath: activeNotePath,
      relativePath: name,
      text: activeDocumentText,
    });
  }

  return docs;
}

function findExplorerNodeForGrepMatch(
  nodes: readonly VaultExplorerNode[],
  match: VaultGrepMatch,
): VaultExplorerNode | null {
  const targetNormalized = match.docPath.replace(/\\/g, "/");
  const relSuffix = `/${match.relativePath.replace(/\\/g, "/")}`;

  const search = (
    list: readonly VaultExplorerNode[],
    predicate: (node: VaultExplorerNode) => boolean,
  ): VaultExplorerNode | null => {
    for (const node of list) {
      if (node.kind !== "folder" && predicate(node)) {
        return node;
      }
      if (node.children !== undefined) {
        const child = search(node.children, predicate);
        if (child !== null) {
          return child;
        }
      }
    }
    return null;
  };

  return (
    search(
      nodes,
      (node) => node.path.replace(/\\/g, "/") === targetNormalized,
    ) ??
    search(
      nodes,
      (node) =>
        node.sourceRefId === match.sourceRefId &&
        node.path.replace(/\\/g, "/").endsWith(relSuffix),
    ) ??
    search(nodes, (node) => node.path.replace(/\\/g, "/").endsWith(relSuffix))
  );
}

function findExplorerNodeForEvidenceCard(
  nodes: readonly VaultExplorerNode[],
  card: EvidenceCard,
): VaultExplorerNode | null {
  const normalizedSourcePath = card.sourcePath.replace(/\\/g, "/");
  const cleanRel = normalizedSourcePath.replace(/^\/+/, "");
  const relSuffix = cleanRel.length > 0 ? `/${cleanRel}` : "";
  const expectedNodeId =
    card.sourceRefId !== undefined && cleanRel.length > 0
      ? `node:${card.sourceRefId}:${cleanRel}`
      : null;

  const search = (
    list: readonly VaultExplorerNode[],
    predicate: (node: VaultExplorerNode) => boolean,
  ): VaultExplorerNode | null => {
    for (const node of list) {
      if (node.kind !== "folder" && predicate(node)) {
        return node;
      }
      if (node.children !== undefined) {
        const child = search(node.children, predicate);
        if (child !== null) {
          return child;
        }
      }
    }
    return null;
  };

  return (
    search(
      nodes,
      (node) => node.path.replace(/\\/g, "/") === normalizedSourcePath,
    ) ??
    search(nodes, (node) => node.id === card.sourceId) ??
    (expectedNodeId !== null
      ? search(nodes, (node) => node.id === expectedNodeId)
      : null) ??
    (card.sourceRefId !== undefined && relSuffix.length > 0
      ? search(
          nodes,
          (node) =>
            node.sourceRefId === card.sourceRefId &&
            node.path.replace(/\\/g, "/").endsWith(relSuffix),
        )
      : null) ??
    (relSuffix.length > 0
      ? search(nodes, (node) =>
          node.path.replace(/\\/g, "/").endsWith(relSuffix),
        )
      : null)
  );
}

function buildInMemoryQcceFallbackCards(input: {
  readonly question: string;
  readonly maxCards: number;
  readonly explorerSources: readonly VaultExplorerNode[];
  readonly noteBuffersByPath: Readonly<Record<string, NoteBufferEntry>>;
  readonly activeNotePath: string | null;
  readonly activeDocumentText: string;
  readonly existingCards: readonly EvidenceCard[];
}): readonly EvidenceCard[] {
  const tokens = [
    ...new Set(
      input.question
        .toLowerCase()
        .split(/[\s,.;:!?()[\]{}"'`]+/)
        .map((token) => token.trim())
        .filter((token) => token.length >= 2),
    ),
  ];
  const effectiveTokens =
    tokens.length > 0 ? tokens : [input.question.trim().toLowerCase()];

  const results: EvidenceCard[] = [];
  const seenIds = new Set<string>();

  for (const card of input.existingCards) {
    const haystack =
      `${card.title}\n${card.quote}\n${card.sourcePath}`.toLowerCase();
    if (effectiveTokens.some((tok) => haystack.includes(tok))) {
      results.push(card);
      seenIds.add(card.id);
      if (results.length >= input.maxCards) {
        return results;
      }
    }
  }

  const docs = collectInMemoryGrepDocs(
    input.explorerSources,
    input.noteBuffersByPath,
    input.activeNotePath,
    input.activeDocumentText,
  );
  for (const doc of docs) {
    const lines = doc.text.split(/\r?\n/);
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
      const line = lines[lineIdx] ?? "";
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        continue;
      }
      const lower = trimmed.toLowerCase();
      if (!effectiveTokens.some((tok) => lower.includes(tok))) {
        continue;
      }
      const cardId = `l0-${doc.sourceRefId}-${doc.relativePath}-${lineIdx + 1}`;
      if (seenIds.has(cardId)) {
        continue;
      }
      seenIds.add(cardId);
      const span = buildK5SpanFromQuote(doc.text, trimmed, doc.relativePath);
      const docTitle =
        doc.relativePath.split(/[\\/]/).pop() ?? doc.relativePath;
      results.push({
        id: cardId,
        title: docTitle,
        targetKind: "note",
        status: "grounded",
        sourceId: doc.sourceRefId,
        sourcePath: doc.docPath,
        quote: trimmed,
        quoteSha256: span.quoteSha256,
        k5Span: span,
        docTitle,
        origin: "l0-fts5",
      });
      if (results.length >= input.maxCards) {
        return results;
      }
    }
  }

  return results;
}

function normalizeNoteNameInput(rawName: string, genericFile = false): string {
  const trimmed = rawName.trim().split(/[\\/]/).pop()?.trim() ?? "";
  if (trimmed.length === 0) {
    return genericFile ? "untitled.txt" : "Untitled.md";
  }
  if (genericFile) {
    return trimmed;
  }
  if (/\.(md|markdown|txt)$/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}.md`;
}

function isAbsoluteFilesystemPath(candidate: string): boolean {
  const trimmed = candidate.trim();
  return trimmed.startsWith("/") || /^[A-Za-z]:[\\/]/.test(trimmed);
}

function rewriteRenamedPathKey(
  candidate: string,
  oldPath: string,
  newPath: string,
  isDirectory: boolean,
): string {
  if (candidate === oldPath) {
    return newPath;
  }
  if (!isDirectory) {
    return candidate;
  }
  if (candidate.startsWith(`${oldPath}/`)) {
    return `${newPath}${candidate.slice(oldPath.length)}`;
  }
  if (candidate.startsWith(`${oldPath}\\`)) {
    return `${newPath}${candidate.slice(oldPath.length).replace(/\\/g, "/")}`;
  }
  return candidate;
}

function isPathInsideScope(
  candidate: string,
  targetPath: string,
  isDirectory: boolean,
): boolean {
  if (candidate === targetPath) {
    return true;
  }
  if (!isDirectory) {
    return false;
  }
  return (
    candidate.startsWith(`${targetPath}/`) ||
    candidate.startsWith(`${targetPath}\\`)
  );
}

function remapTabNotePath(
  tab: PanelTabItem,
  oldPath: string,
  newPath: string,
  isDirectory: boolean,
): PanelTabItem {
  if (tab.kind !== "notes" || tab.notePath === undefined) {
    return tab;
  }
  const mappedPath = rewriteRenamedPathKey(
    tab.notePath,
    oldPath,
    newPath,
    isDirectory,
  );
  if (mappedPath === tab.notePath) {
    return tab;
  }
  const nextTitle = mappedPath.split(/[\\/]/).pop() ?? tab.title;
  const nextKey =
    tab.key === `note:${tab.notePath}` ? `note:${mappedPath}` : tab.key;
  return {
    ...tab,
    key: nextKey,
    title: nextTitle,
    notePath: mappedPath,
  };
}

function remapLayoutNodePaths(
  node: LayoutNode,
  oldPath: string,
  newPath: string,
  isDirectory: boolean,
): LayoutNode {
  if (node.type === "split") {
    const nextFirst = remapLayoutNodePaths(
      node.first,
      oldPath,
      newPath,
      isDirectory,
    );
    const nextSecond = remapLayoutNodePaths(
      node.second,
      oldPath,
      newPath,
      isDirectory,
    );
    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }
    return {
      ...node,
      first: nextFirst,
      second: nextSecond,
    };
  }

  let changed = false;
  let nextActiveKey = node.activeTabKey;
  const nextTabs = node.tabs.map((tab) => {
    const mapped = remapTabNotePath(tab, oldPath, newPath, isDirectory);
    if (mapped !== tab) {
      changed = true;
      if (node.activeTabKey === tab.key) {
        nextActiveKey = mapped.key;
      }
    }
    return mapped;
  });

  if (!changed) {
    return node;
  }
  return {
    ...node,
    tabs: nextTabs,
    activeTabKey: nextActiveKey,
  };
}

function remapWorkspaceLayoutPaths(
  layout: WorkspaceLayoutState,
  oldPath: string,
  newPath: string,
  isDirectory: boolean,
): WorkspaceLayoutState {
  const nextRoot = remapLayoutNodePaths(
    layout.root,
    oldPath,
    newPath,
    isDirectory,
  );
  let floatingChanged = false;
  const nextFloating = layout.floatingPanels.map((panel) => {
    const mappedTab = remapTabNotePath(
      panel.tab,
      oldPath,
      newPath,
      isDirectory,
    );
    if (mappedTab !== panel.tab) {
      floatingChanged = true;
      return { ...panel, tab: mappedTab };
    }
    return panel;
  });
  let scratchpadChanged = false;
  let nextActiveScratchKey = layout.activeScratchpadTabKey;
  const nextScratch = layout.scratchpadTabs.map((tab) => {
    const mapped = remapTabNotePath(tab, oldPath, newPath, isDirectory);
    if (mapped !== tab) {
      scratchpadChanged = true;
      if (layout.activeScratchpadTabKey === tab.key) {
        nextActiveScratchKey = mapped.key;
      }
    }
    return mapped;
  });
  if (nextRoot === layout.root && !floatingChanged && !scratchpadChanged) {
    return layout;
  }
  return {
    ...layout,
    root: nextRoot,
    ...(floatingChanged ? { floatingPanels: nextFloating } : {}),
    ...(scratchpadChanged
      ? {
          scratchpadTabs: nextScratch,
          activeScratchpadTabKey: nextActiveScratchKey,
        }
      : {}),
  };
}

function pruneLayoutNodeNotePaths(
  node: LayoutNode,
  removedPath: string,
  isDirectory: boolean,
): LayoutNode {
  if (node.type === "split") {
    return {
      ...node,
      first: pruneLayoutNodeNotePaths(node.first, removedPath, isDirectory),
      second: pruneLayoutNodeNotePaths(node.second, removedPath, isDirectory),
    };
  }
  const nextTabs = node.tabs.filter(
    (tab) =>
      tab.notePath === undefined ||
      !isPathInsideScope(tab.notePath, removedPath, isDirectory),
  );
  if (nextTabs.length === node.tabs.length) {
    return node;
  }
  if (nextTabs.length === 0) {
    const fallbackTab: PanelTabItem = {
      key: "notes",
      kind: "notes",
      title: "Notes",
      closable: false,
    };
    return {
      ...node,
      tabs: [fallbackTab],
      activeTabKey: fallbackTab.key,
    };
  }
  const activeStillExists = nextTabs.some((t) => t.key === node.activeTabKey);
  return {
    ...node,
    tabs: nextTabs,
    activeTabKey: activeStillExists ? node.activeTabKey : nextTabs[0]!.key,
  };
}

function pruneWorkspaceLayoutNotePaths(
  layout: WorkspaceLayoutState,
  removedPath: string,
  isDirectory: boolean,
): WorkspaceLayoutState {
  return {
    ...layout,
    root: pruneLayoutNodeNotePaths(layout.root, removedPath, isDirectory),
    scratchpadTabs: layout.scratchpadTabs.filter(
      (tab) =>
        tab.notePath === undefined ||
        !isPathInsideScope(tab.notePath, removedPath, isDirectory),
    ),
    floatingPanels: layout.floatingPanels.filter(
      (fp) =>
        fp.tab.notePath === undefined ||
        !isPathInsideScope(fp.tab.notePath, removedPath, isDirectory),
    ),
  };
}

function removeNodeByPathFromTree(
  nodes: readonly VaultExplorerNode[],
  targetPath: string,
): readonly VaultExplorerNode[] {
  const out: VaultExplorerNode[] = [];
  for (const node of nodes) {
    if (node.path === targetPath) {
      continue;
    }
    if (node.children !== undefined) {
      out.push({
        ...node,
        children: removeNodeByPathFromTree(node.children, targetPath),
      });
    } else {
      out.push(node);
    }
  }
  return out;
}

function removePathsFromVaultState(
  prev: WorkbenchState,
  removedPath: string,
  isDirectory: boolean,
  nextExplorerSources: readonly VaultExplorerNode[],
): Partial<WorkbenchState> {
  const nextBuffers: Record<string, NoteBufferEntry> = {};
  for (const [key, buf] of Object.entries(prev.noteBuffersByPath)) {
    if (!isPathInsideScope(key, removedPath, isDirectory)) {
      nextBuffers[key] = buf;
    }
  }
  const nextCustomizations: Record<string, VaultItemCustomization> = {};
  for (const [key, custom] of Object.entries(prev.itemCustomizations)) {
    if (!isPathInsideScope(key, removedPath, isDirectory)) {
      nextCustomizations[key] = custom;
    }
  }
  const nextGroups: readonly VaultFileGroup[] = prev.fileGroups.map(
    (group: VaultFileGroup) => ({
      ...group,
      memberPaths: group.memberPaths.filter(
        (mp: string) => !isPathInsideScope(mp, removedPath, isDirectory),
      ),
    }),
  );
  const nextLayout = pruneWorkspaceLayoutNotePaths(
    prev.workspaceLayout,
    removedPath,
    isDirectory,
  );

  const activeWasRemoved =
    prev.activeNotePath !== null &&
    isPathInsideScope(prev.activeNotePath, removedPath, isDirectory);
  const fallbackNote = activeWasRemoved
    ? findFirstNoteInTree(nextExplorerSources)
    : null;
  const fallbackBuffer =
    fallbackNote !== null ? nextBuffers[fallbackNote.path] : undefined;

  return {
    noteBuffersByPath: nextBuffers,
    itemCustomizations: nextCustomizations,
    fileGroups: nextGroups,
    workspaceLayout: nextLayout,
    ...(activeWasRemoved
      ? {
          activeNotePath: fallbackNote?.path ?? null,
          activeExplorerNodeId: fallbackNote?.id ?? null,
          activeDocumentText:
            fallbackBuffer?.text ?? fallbackNote?.documentText ?? "",
          lastSavedDocumentText:
            fallbackBuffer?.lastSavedText ?? fallbackNote?.documentText ?? "",
          noteDirty: fallbackBuffer?.dirty ?? false,
          noteSaveNotice: null,
        }
      : {}),
    ...(prev.profile !== null
      ? {
          profile: {
            ...prev.profile,
            itemCustomizations: nextCustomizations,
            fileGroups: nextGroups,
          },
        }
      : {}),
  };
}

function remapRenamedVaultState(
  prev: WorkbenchState,
  oldPath: string,
  newPath: string,
  isDirectory: boolean,
): Pick<
  WorkbenchState,
  | "noteBuffersByPath"
  | "itemCustomizations"
  | "fileGroups"
  | "workspaceLayout"
  | "layoutHistory"
> & {
  readonly activeNotePath?: string;
  readonly pendingJumpLocation?: PendingJumpLocation;
  readonly profile?: WorkbenchState["profile"];
} {
  const nextBuffers: Record<
    string,
    WorkbenchState["noteBuffersByPath"][string]
  > = {};
  for (const [key, buf] of Object.entries(prev.noteBuffersByPath)) {
    const mapped = rewriteRenamedPathKey(key, oldPath, newPath, isDirectory);
    nextBuffers[mapped] = buf;
  }
  const nextCustomizations: Record<string, VaultItemCustomization> = {};
  for (const [key, custom] of Object.entries(prev.itemCustomizations)) {
    const mapped = rewriteRenamedPathKey(key, oldPath, newPath, isDirectory);
    nextCustomizations[mapped] = custom;
  }
  const nextGroups: readonly VaultFileGroup[] = prev.fileGroups.map(
    (group: VaultFileGroup) => ({
      ...group,
      memberPaths: group.memberPaths.map((mp: string) =>
        rewriteRenamedPathKey(mp, oldPath, newPath, isDirectory),
      ),
    }),
  );
  const mappedActiveNotePath =
    prev.activeNotePath !== null
      ? rewriteRenamedPathKey(
          prev.activeNotePath,
          oldPath,
          newPath,
          isDirectory,
        )
      : null;
  const nextWorkspaceLayout = remapWorkspaceLayoutPaths(
    prev.workspaceLayout,
    oldPath,
    newPath,
    isDirectory,
  );
  const mappedJumpPath =
    prev.pendingJumpLocation !== null
      ? rewriteRenamedPathKey(
          prev.pendingJumpLocation.notePath,
          oldPath,
          newPath,
          isDirectory,
        )
      : null;
  return {
    ...(mappedActiveNotePath !== null &&
    mappedActiveNotePath !== prev.activeNotePath
      ? { activeNotePath: mappedActiveNotePath }
      : {}),
    ...(mappedJumpPath !== null &&
    prev.pendingJumpLocation !== null &&
    mappedJumpPath !== prev.pendingJumpLocation.notePath
      ? {
          pendingJumpLocation: {
            ...prev.pendingJumpLocation,
            notePath: mappedJumpPath,
          },
        }
      : {}),
    noteBuffersByPath: nextBuffers,
    itemCustomizations: nextCustomizations,
    fileGroups: nextGroups,
    workspaceLayout: nextWorkspaceLayout,
    layoutHistory:
      nextWorkspaceLayout !== prev.workspaceLayout
        ? { ...prev.layoutHistory, present: nextWorkspaceLayout }
        : prev.layoutHistory,
    ...(prev.profile !== null
      ? {
          profile: {
            ...prev.profile,
            itemCustomizations: nextCustomizations,
            fileGroups: nextGroups,
          },
        }
      : {}),
  };
}

function isFileMissingError(error: unknown): boolean {
  if (error !== null && typeof error === "object") {
    const code = (error as { readonly code?: unknown }).code;
    if (code === "FILE_NOT_FOUND" || code === "ENOENT") {
      return true;
    }
    const msg = (error as { readonly message?: unknown }).message;
    if (typeof msg === "string" && /not found|enoent|no such file/i.test(msg)) {
      return true;
    }
  }
  return false;
}

function buildConflictCopyFileName(notePath: string): string {
  const baseName = notePath.split(/[\\/]/).pop()?.trim() || "note.md";
  const dotIdx = baseName.lastIndexOf(".");
  if (dotIdx > 0) {
    return `${baseName.slice(0, dotIdx)}.conflict${baseName.slice(dotIdx)}`;
  }
  return `${baseName}.conflict`;
}

function isStandardNoteExtension(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    lower.endsWith(".md") ||
    lower.endsWith(".markdown") ||
    lower.endsWith(".txt")
  );
}

function findNodeByIdInTree(
  nodes: readonly VaultExplorerNode[],
  nodeId: string,
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.id === nodeId) {
      return node;
    }
    if (node.children !== undefined) {
      const nested = findNodeByIdInTree(node.children, nodeId);
      if (nested !== null) {
        return nested;
      }
    }
  }
  return null;
}

function resolveVaultExternalPath(
  state: WorkbenchState,
  sourceRefId: string,
  rawPathOrRel: string | undefined,
): string | null {
  if (rawPathOrRel === undefined) {
    return null;
  }
  const normalizedInput = rawPathOrRel.trim().replace(/\\/g, "/");
  if (normalizedInput.length === 0) {
    return null;
  }
  if (
    Object.hasOwn(state.noteBuffersByPath, normalizedInput) ||
    state.activeNotePath === normalizedInput
  ) {
    return normalizedInput;
  }
  for (const leaf of collectLeaves(state.workspaceLayout.root)) {
    for (const tab of leaf.tabs) {
      if (tab.kind === "notes" && tab.notePath === normalizedInput) {
        return normalizedInput;
      }
    }
  }

  if (
    normalizedInput.startsWith("/") ||
    /^[A-Za-z]:\//.test(normalizedInput) ||
    normalizedInput.startsWith("$KVERIA_VAULT_PATH") ||
    normalizedInput.startsWith("memory://")
  ) {
    return normalizedInput;
  }

  const rel = normalizedInput.replace(/^(\.\/|\/)+/, "");
  if (rel.length === 0) {
    return null;
  }
  const exactNode = findNodeByIdInTree(
    state.explorerSources,
    `node:${sourceRefId}:${rel}`,
  );
  if (exactNode !== null) {
    return exactNode.path;
  }

  const rootNode = state.explorerSources.find(
    (node) => node.sourceRefId === sourceRefId && node.parentId === null,
  );
  if (rootNode !== undefined && !rootNode.path.startsWith("./")) {
    return `${rootNode.path.replace(/[\\/]+$/, "")}/${rel}`;
  }

  const mountResolved = state.vaultMountReport?.sources.find(
    (src) => src.sourceRefId === sourceRefId && src.resolvedPath !== undefined,
  )?.resolvedPath;
  if (mountResolved !== undefined) {
    return `${mountResolved.replace(/[\\/]+$/, "")}/${rel}`;
  }

  const manifestSource = state.activeVault?.sources.find(
    (src) => src.id === sourceRefId,
  );
  if (
    manifestSource !== undefined &&
    (manifestSource.rootUri.startsWith("/") ||
      /^[A-Za-z]:[\\/]/.test(manifestSource.rootUri) ||
      manifestSource.rootUri.startsWith("$KVERIA_VAULT_PATH"))
  ) {
    return `${manifestSource.rootUri.replace(/[\\/]+$/, "")}/${rel}`;
  }

  const openMatches = new Set<string>();
  const suffix = `/${rel}`;
  for (const key of Object.keys(state.noteBuffersByPath)) {
    if (key === rel || key.endsWith(suffix)) {
      openMatches.add(key);
    }
  }
  if (
    state.activeNotePath !== null &&
    (state.activeNotePath === rel || state.activeNotePath.endsWith(suffix))
  ) {
    openMatches.add(state.activeNotePath);
  }
  for (const leaf of collectLeaves(state.workspaceLayout.root)) {
    for (const tab of leaf.tabs) {
      if (
        tab.kind === "notes" &&
        tab.notePath !== undefined &&
        (tab.notePath === rel || tab.notePath.endsWith(suffix))
      ) {
        openMatches.add(tab.notePath);
      }
    }
  }
  if (openMatches.size === 1) {
    return [...openMatches][0]!;
  }

  return rel;
}

function collectLayoutNotePaths(layout: WorkspaceLayoutState): Set<string> {
  const openPaths = new Set<string>();
  for (const leaf of collectLeaves(layout.root)) {
    for (const tab of leaf.tabs) {
      if (tab.kind === "notes" && tab.notePath !== undefined) {
        openPaths.add(tab.notePath);
      }
    }
  }
  for (const panel of layout.floatingPanels) {
    if (panel.tab.kind === "notes" && panel.tab.notePath !== undefined) {
      openPaths.add(panel.tab.notePath);
    }
  }
  for (const tab of layout.scratchpadTabs) {
    if (tab.kind === "notes" && tab.notePath !== undefined) {
      openPaths.add(tab.notePath);
    }
  }
  return openPaths;
}

function collectOpenNotePaths(state: WorkbenchState): Set<string> {
  const openPaths = collectLayoutNotePaths(state.workspaceLayout);
  for (const key of Object.keys(state.noteBuffersByPath)) {
    openPaths.add(key);
  }
  if (state.activeNotePath !== null) {
    openPaths.add(state.activeNotePath);
  }
  return openPaths;
}

function clearSoleNoteTabInLeaf(
  node: LayoutNode,
  notePath: string,
  explicitTabKey?: string,
  explicitLeafId?: string,
): LayoutNode {
  if (node.type === "split") {
    const nextFirst = clearSoleNoteTabInLeaf(
      node.first,
      notePath,
      explicitTabKey,
      explicitLeafId,
    );
    const nextSecond = clearSoleNoteTabInLeaf(
      node.second,
      notePath,
      explicitTabKey,
      explicitLeafId,
    );
    return nextFirst === node.first && nextSecond === node.second
      ? node
      : { ...node, first: nextFirst, second: nextSecond };
  }
  if (explicitLeafId !== undefined && node.id !== explicitLeafId) {
    return node;
  }
  let changed = false;
  let nextActiveKey = node.activeTabKey;
  const nextTabs = node.tabs.map((tab) => {
    const matches =
      tab.kind === "notes" &&
      (explicitTabKey !== undefined
        ? tab.key === explicitTabKey
        : tab.notePath === notePath);
    if (matches) {
      changed = true;
      const { notePath: _omitted, ...rest } = tab;
      const resetKey = "tab-notes";
      if (node.activeTabKey === tab.key) {
        nextActiveKey = resetKey;
      }
      return {
        ...rest,
        key: resetKey,
        title: "Knowledge View",
      };
    }
    return tab;
  });
  return changed
    ? { ...node, tabs: nextTabs, activeTabKey: nextActiveKey }
    : node;
}

function removeDeletedPathFromLayout(
  layout: WorkspaceLayoutState,
  notePath: string,
  explicitTabKey?: string,
  explicitLeafId?: string,
): WorkspaceLayoutState {
  let nextLayout = layout;
  const hasExplicitTarget =
    explicitTabKey !== undefined || explicitLeafId !== undefined;
  const leaves = collectLeaves(nextLayout.root);
  for (const leaf of leaves) {
    if (explicitLeafId !== undefined && leaf.id !== explicitLeafId) {
      continue;
    }
    const matchingTabs = leaf.tabs.filter(
      (tab) =>
        tab.kind === "notes" &&
        (explicitTabKey !== undefined
          ? tab.key === explicitTabKey
          : tab.notePath === notePath),
    );
    for (const matchTab of matchingTabs) {
      const currentLeaves = collectLeaves(nextLayout.root);
      const currentLeaf = findLeafById(nextLayout.root, leaf.id);
      if (
        currentLeaf !== null &&
        (currentLeaf.tabs.length > 1 || currentLeaves.length > 1)
      ) {
        nextLayout = closeTabOrLeaf(nextLayout, leaf.id, matchTab.key);
      }
    }
  }

  const cleanedRoot = clearSoleNoteTabInLeaf(
    nextLayout.root,
    notePath,
    explicitTabKey,
    explicitLeafId,
  );
  if (hasExplicitTarget) {
    return cleanedRoot === nextLayout.root
      ? nextLayout
      : { ...nextLayout, root: cleanedRoot };
  }

  const nextFloating = nextLayout.floatingPanels.filter(
    (panel) => !(panel.tab.kind === "notes" && panel.tab.notePath === notePath),
  );
  const nextScratch = nextLayout.scratchpadTabs.filter(
    (tab) => !(tab.kind === "notes" && tab.notePath === notePath),
  );
  const nextActiveScratch = nextScratch.some(
    (t) => t.key === nextLayout.activeScratchpadTabKey,
  )
    ? nextLayout.activeScratchpadTabKey
    : (nextScratch[0]?.key ?? null);

  return {
    ...nextLayout,
    root: cleanedRoot,
    floatingPanels: nextFloating,
    scratchpadTabs: nextScratch,
    activeScratchpadTabKey: nextActiveScratch,
  };
}

function findParentFolderInTree(
  nodes: readonly VaultExplorerNode[],
  targetNodeId: string,
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.kind === "folder" && node.children !== undefined) {
      if (node.children.some((child) => child.id === targetNodeId)) {
        return node;
      }
      const nested = findParentFolderInTree(node.children, targetNodeId);
      if (nested !== null) {
        return nested;
      }
    }
  }
  return null;
}

function findFolderByPathInTree(
  nodes: readonly VaultExplorerNode[],
  dirPath: string,
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.kind === "folder" && node.path === dirPath) {
      return node;
    }
    if (node.children !== undefined) {
      const nested = findFolderByPathInTree(node.children, dirPath);
      if (nested !== null) {
        return nested;
      }
    }
  }
  return null;
}

function findRootFolderForSource(
  nodes: readonly VaultExplorerNode[],
  sourceRefId: string,
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.kind === "folder" && node.sourceRefId === sourceRefId) {
      return node;
    }
  }
  return null;
}

function insertChildNodeIntoFolder(
  nodes: readonly VaultExplorerNode[],
  targetFolderId: string,
  childNode: VaultExplorerNode,
): readonly VaultExplorerNode[] {
  return nodes.map((node) => {
    if (node.id === targetFolderId && node.kind === "folder") {
      return {
        ...node,
        expanded: true,
        children: [...(node.children ?? []), childNode],
      };
    }
    if (node.children !== undefined) {
      return {
        ...node,
        children: insertChildNodeIntoFolder(
          node.children,
          targetFolderId,
          childNode,
        ),
      };
    }
    return node;
  });
}

function computeSourceRelativePath(
  sourceRootUri: string,
  folderPath: string,
  itemName: string,
): string {
  const cleanRoot = sourceRootUri.replace(/[\\/]+$/, "");
  const cleanFolder = folderPath.replace(/[\\/]+$/, "");
  if (cleanFolder === cleanRoot || cleanFolder.length === 0) {
    return itemName;
  }
  if (
    cleanFolder.startsWith(`${cleanRoot}/`) ||
    cleanFolder.startsWith(`${cleanRoot}\\`)
  ) {
    const sub = cleanFolder.slice(cleanRoot.length + 1).replace(/\\/g, "/");
    return sub.length === 0 ? itemName : `${sub}/${itemName}`;
  }
  return itemName;
}

function updateNodeRenameInTree(
  nodes: readonly VaultExplorerNode[],
  oldPath: string,
  newPath: string,
  newName: string,
): readonly VaultExplorerNode[] {
  return nodes.map((node) => {
    if (node.path === oldPath) {
      const updatedChildren =
        node.kind === "folder" && node.children !== undefined
          ? rewriteDescendantPaths(node.children, oldPath, newPath)
          : node.children;
      return {
        ...node,
        name: newName,
        path: newPath,
        ...(updatedChildren !== undefined ? { children: updatedChildren } : {}),
      };
    }
    if (node.children !== undefined) {
      return {
        ...node,
        children: updateNodeRenameInTree(
          node.children,
          oldPath,
          newPath,
          newName,
        ),
      };
    }
    return node;
  });
}

function rewriteDescendantPaths(
  nodes: readonly VaultExplorerNode[],
  oldPrefix: string,
  newPrefix: string,
): readonly VaultExplorerNode[] {
  return nodes.map((node) => {
    const nextPath = node.path.startsWith(oldPrefix)
      ? `${newPrefix}${node.path.slice(oldPrefix.length)}`
      : node.path;
    return {
      ...node,
      path: nextPath,
      ...(node.children !== undefined
        ? {
            children: rewriteDescendantPaths(
              node.children,
              oldPrefix,
              newPrefix,
            ),
          }
        : {}),
    };
  });
}

function collectBlankTabTakenNames(
  explorerSources: readonly VaultExplorerNode[],
  noteBuffersByPath: Readonly<Record<string, NoteBufferEntry>>,
  workspaceLayout: WorkspaceLayoutState,
): Set<string> {
  const taken = new Set<string>();
  const addBasename = (rawPath: string | undefined): void => {
    if (rawPath === undefined) {
      return;
    }
    const base = rawPath.split(/[\\/]/).pop()?.trim();
    if (base !== undefined && base.length > 0) {
      taken.add(base.toLowerCase());
    }
  };
  const visitExplorer = (nodes: readonly VaultExplorerNode[]): void => {
    for (const node of nodes) {
      taken.add(node.name.toLowerCase());
      addBasename(node.path);
      if (node.children !== undefined && node.children.length > 0) {
        visitExplorer(node.children);
      }
    }
  };
  visitExplorer(explorerSources);

  for (const pathKey of Object.keys(noteBuffersByPath)) {
    addBasename(pathKey);
  }

  for (const leaf of collectLeaves(workspaceLayout.root)) {
    for (const tab of leaf.tabs) {
      taken.add(tab.key.toLowerCase());
      taken.add(tab.title.toLowerCase());
      addBasename(tab.notePath);
    }
  }
  for (const tab of workspaceLayout.scratchpadTabs) {
    taken.add(tab.key.toLowerCase());
    taken.add(tab.title.toLowerCase());
    addBasename(tab.notePath);
  }
  for (const panel of workspaceLayout.floatingPanels) {
    taken.add(panel.tab.key.toLowerCase());
    taken.add(panel.tab.title.toLowerCase());
    addBasename(panel.tab.notePath);
  }
  return taken;
}

function resolveCreatedBlankNotePath(
  noteName: string,
  state: WorkbenchState,
): string | null {
  const suffixForward = `/${noteName}`.toLowerCase();
  const suffixBackward = `\\${noteName}`.toLowerCase();
  const matchesName = (candidate: string): boolean => {
    const lower = candidate.toLowerCase();
    return (
      lower === noteName.toLowerCase() ||
      lower.endsWith(suffixForward) ||
      lower.endsWith(suffixBackward)
    );
  };
  for (const pathKey of Object.keys(state.noteBuffersByPath)) {
    if (matchesName(pathKey)) {
      return pathKey;
    }
  }
  const visitExplorer = (
    nodes: readonly VaultExplorerNode[],
  ): string | null => {
    for (const node of nodes) {
      if (node.kind === "note" && matchesName(node.path)) {
        return node.path;
      }
      if (node.children !== undefined) {
        const nested = visitExplorer(node.children);
        if (nested !== null) {
          return nested;
        }
      }
    }
    return null;
  };
  const fromExplorer = visitExplorer(state.explorerSources);
  if (fromExplorer !== null) {
    return fromExplorer;
  }
  return state.activeNotePath;
}

function persistProfilePatchSafely(
  patch: Parameters<NonNullable<KveriaRendererBridge["updateProfile"]>>[0],
): void {
  const bridge = getKveriaBridge();
  if (bridge?.updateProfile === undefined) {
    return;
  }
  void bridge.updateProfile(patch).catch(() => undefined);
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.byteLength, i + chunkSize));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function computeBytesSha256HexBrowser(
  bytes: Uint8Array,
): Promise<string> {
  if (globalThis.crypto?.subtle !== undefined) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-256",
      copy.buffer,
    );
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let acc = "";
  for (let i = 0; i < Math.min(bytes.byteLength, 256); i += 1) {
    acc += bytes[i]!.toString(16).padStart(2, "0");
  }
  return computeUtf8Sha256Hex(`${bytes.byteLength}:${acc}`);
}

function resolveExplorerNodeRelativePath(node: VaultExplorerNode): string {
  const prefix = `node:${node.sourceRefId}:`;
  if (node.id.startsWith(prefix)) {
    return normalizePosixPath(node.id.slice(prefix.length));
  }
  return normalizePosixPath(node.name);
}

function scanInMemoryUnusedAttachments(input: {
  readonly vaultId: string;
  readonly explorerSources: readonly VaultExplorerNode[];
  readonly noteBuffersByPath: Readonly<Record<string, NoteBufferEntry>>;
  readonly activeNotePath: string | null;
  readonly activeDocumentText: string;
}): FindUnusedVaultAttachmentsResult {
  const attachments: Array<{
    readonly item: UnusedVaultAttachmentItem;
    readonly key: string;
    readonly basename: string;
  }> = [];
  const noteTexts: Array<{
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly content: string;
  }> = [];

  const visit = (nodes: readonly VaultExplorerNode[]): void => {
    for (const node of nodes) {
      if (node.kind === "folder") {
        if (node.children !== undefined) {
          visit(node.children);
        }
        continue;
      }
      const relPath = resolveExplorerNodeRelativePath(node);
      const lower = relPath.toLowerCase();
      if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
        const bufferText =
          input.noteBuffersByPath[node.path]?.text ??
          (node.path === input.activeNotePath
            ? input.activeDocumentText
            : undefined) ??
          node.documentText ??
          "";
        noteTexts.push({
          sourceRefId: node.sourceRefId,
          relativePath: relPath,
          content: bufferText,
        });
        continue;
      }
      const dotIdx = lower.lastIndexOf(".");
      const ext = dotIdx === -1 ? "" : lower.slice(dotIdx);
      if (SAFE_ATTACHMENT_EXTENSIONS.has(ext)) {
        const baseName = relPath.includes("/")
          ? relPath.slice(relPath.lastIndexOf("/") + 1)
          : relPath;
        attachments.push({
          item: {
            sourceRefId: node.sourceRefId,
            relativePath: relPath,
            filePath: node.path,
            byteSize: node.documentText?.length ?? 0,
            mediaKind: ext === ".pdf" ? "pdf" : "image",
            sourceAccess: "read-write",
          },
          key: `${node.sourceRefId}\0${relPath}`,
          basename: baseName,
        });
      }
    }
  };
  visit(input.explorerSources);

  if (
    input.activeNotePath !== null &&
    !noteTexts.some(
      (n) =>
        n.relativePath === input.activeNotePath ||
        findNodeByPathInTree(input.explorerSources, input.activeNotePath!) !==
          null,
    )
  ) {
    noteTexts.push({
      sourceRefId: input.explorerSources[0]?.sourceRefId ?? "notes",
      relativePath: normalizePosixPath(input.activeNotePath),
      content: input.activeDocumentText,
    });
  }

  const referencedKeys = new Set<string>();
  const referencedPaths = new Set<string>();
  const referencedBasenames = new Set<string>();

  for (const note of noteTexts) {
    const noteDir = getPosixDirname(note.relativePath);
    const links = extractVaultLinks(note.content, { includeKveriaMedia: true });
    for (const link of links) {
      const target = link.rawTarget.trim();
      if (target.toLowerCase().startsWith("kveria-media://")) {
        const parsed = parseKveriaMediaUrl(target);
        if (parsed !== null && parsed.vaultId === input.vaultId) {
          referencedKeys.add(`${parsed.sourceId}\0${parsed.relativePath}`);
        }
        continue;
      }
      if (link.syntax === "markdown") {
        const resolved = target.startsWith("/")
          ? normalizePosixPath(target.slice(1))
          : resolvePosixPath(noteDir, target);
        referencedKeys.add(`${note.sourceRefId}\0${resolved}`);
        referencedPaths.add(resolved);
      } else if (target.startsWith("./") || target.startsWith("../")) {
        const resolved = resolvePosixPath(noteDir, target);
        referencedKeys.add(`${note.sourceRefId}\0${resolved}`);
      } else if (target.includes("/")) {
        const norm = normalizePosixPath(target);
        referencedKeys.add(`${note.sourceRefId}\0${norm}`);
        referencedPaths.add(norm);
      } else {
        referencedBasenames.add(target);
      }
    }
  }

  const unusedAttachments = attachments
    .filter(
      (att) =>
        !referencedKeys.has(att.key) &&
        !referencedPaths.has(att.item.relativePath) &&
        !referencedBasenames.has(att.basename),
    )
    .map((att) => att.item);

  return {
    vaultId: input.vaultId,
    unusedAttachments,
    scannedAttachmentCount: attachments.length,
    scannedNoteCount: noteTexts.length,
    totalReclaimableBytes: unusedAttachments.reduce(
      (sum, item) => sum + item.byteSize,
      0,
    ),
    offlineSourceIds: [],
  };
}

function mergeLocalVisualAnnotationEntry(
  existing: VisualAnnotationEntry | undefined,
  input: VisualAnnotationInput,
  nowIso: string,
): VisualAnnotationEntry {
  if (existing === undefined) {
    return normalizeVisualAnnotationEntry(input, nowIso);
  }
  const pageSha256 = input.pageSha256 ?? existing.pageSha256;
  const cropSha256 = input.cropSha256 ?? existing.cropSha256;
  const color = input.color ?? existing.color;
  return normalizeVisualAnnotationEntry(
    {
      anchorId: input.anchorId,
      pageOrEntry: input.pageOrEntry,
      normalizedBbox: input.normalizedBbox,
      marginNote: input.marginNote ?? existing.marginNote,
      machineOcrText: input.machineOcrText ?? existing.machineOcrText,
      userCorrectedText: input.userCorrectedText ?? existing.userCorrectedText,
      createdAt: existing.createdAt,
      updatedAt: nowIso,
      ...(pageSha256 !== undefined ? { pageSha256 } : {}),
      ...(cropSha256 !== undefined ? { cropSha256 } : {}),
      ...(color !== undefined ? { color } : {}),
    },
    nowIso,
  );
}

function visualBboxTupleMatches(
  bbox: NormalizedBbox,
  candidate: VisualAnnotationEntry["normalizedBbox"],
): boolean {
  return (
    Math.abs(bbox[0] - candidate.x) <= 1e-6 &&
    Math.abs(bbox[1] - candidate.y) <= 1e-6 &&
    Math.abs(bbox[2] - candidate.width) <= 1e-6 &&
    Math.abs(bbox[3] - candidate.height) <= 1e-6
  );
}

function isFocusedActiveReaderTab(layout: WorkspaceLayoutState): boolean {
  const focused =
    findLeafById(layout.root, layout.focusedLeafId) ??
    collectLeaves(layout.root)[0] ??
    null;
  if (focused === null) {
    return false;
  }
  const activeTab = focused.tabs.find(
    (tab) => tab.key === focused.activeTabKey,
  );
  return activeTab?.kind === "reader";
}

/**
 * Creates an isolated Zustand store instance for Kveria desktop UI and tests.
 * Zero-config first launch starts with `profile: null` and `activeVault: null`
 * until the user finishes onboarding.
 *
 * @param initial Initial overrides useful for testing or session restore.
 * @returns Zustand vanilla `StoreApi<WorkbenchState>` instance.
 */
export function createWorkbenchStore(
  initial: WorkbenchStoreOptions = {},
): StoreApi<WorkbenchState> {
  const isFirstLaunch = initial.isFirstLaunch ?? true;
  const locale = initial.locale ?? "en";
  const theme = initial.theme ?? "system";
  const appearance = initial.appearance ?? { ...DEFAULT_PROFILE_APPEARANCE };
  const editorBehavior = initial.editorBehavior ?? {
    ...DEFAULT_PROFILE_EDITOR_BEHAVIOR,
  };
  const workspaceWm = initial.workspaceWm ?? {
    ...DEFAULT_WORKSPACE_WM_CONFIG,
  };
  const initialTabId: WorkbenchTabId = initial.activeTabId ?? "notes";
  const initialLayout: WorkspaceLayoutState =
    initial.workspaceLayout ??
    ensurePanelVisible(createDefaultWorkspaceLayout(), initialTabId);
  const initialLayoutHistory = createDragHistory(initialLayout);
  const keymapOverrides = initial.keymapOverrides ?? {};
  const hardwareAcceleration = initial.hardwareAcceleration ?? true;
  const profileDir =
    initial.profileDir ?? "$KVERIA_CONFIG_PATH/profiles/default";
  const activeDocumentText =
    initial.activeDocumentText ?? DEFAULT_WORKBENCH_DOCUMENT;
  const initialEvidenceCards = initial.evidenceCards ?? [];
  let nextJumpSeq = 0;
  let nextBufferSeq = 0;
  let latestVaultGrepReqSeq = 0;
  let latestGraphProjectReqSeq = 0;
  let latestQcceQueryReqSeq = 0;
  let latestL1PlanReqSeq = 0;
  let nextSynthesisSeq = 0;
  let nextAgentSeq = 0;
  let externalChangeQueue: Promise<void> = Promise.resolve();
  const cancelledAgentRunIds = new Set<string>();
  const contextInspectReqSeqBySession = new Map<string, number>();

  const emptyContextInspectState = (): AgentContextInspectUiState => ({
    loading: false,
    error: null,
    session: null,
    selectedTurnId: null,
    snapshot: null,
    snapshotLoading: false,
    rollbackBusyRevisionId: null,
    rollbackNotice: null,
    rollbackError: null,
  });

  const nextContextInspectSeq = (sessionId: string): number => {
    const next = (contextInspectReqSeqBySession.get(sessionId) ?? 0) + 1;
    contextInspectReqSeqBySession.set(sessionId, next);
    return next;
  };

  const allocateBufferId = (): string => {
    nextBufferSeq += 1;
    return `buf-${nextBufferSeq}`;
  };

  const upsertNoteBufferPreservingSyncMeta = (
    existing: NoteBufferEntry | undefined,
    nextValues: {
      readonly text: string;
      readonly lastSavedText: string;
      readonly dirty: boolean;
      readonly lastSavedSha256?: string;
    },
  ): NoteBufferEntry => {
    const sha = nextValues.lastSavedSha256 ?? existing?.lastSavedSha256;
    return {
      text: nextValues.text,
      lastSavedText: nextValues.lastSavedText,
      dirty: nextValues.dirty,
      bufferId: existing?.bufferId ?? allocateBufferId(),
      ...(sha !== undefined ? { lastSavedSha256: sha } : {}),
      ...(existing?.externalConflict !== undefined
        ? { externalConflict: existing.externalConflict }
        : {}),
      ...(existing?.deletedOnDisk !== undefined
        ? { deletedOnDisk: existing.deletedOnDisk }
        : {}),
    };
  };

  const createAgentId = (prefix: string): string => {
    nextAgentSeq += 1;
    if (
      typeof crypto !== "undefined" &&
      typeof crypto.randomUUID === "function"
    ) {
      return `${prefix}-${crypto.randomUUID().slice(0, 8)}-${nextAgentSeq}`;
    }
    return `${prefix}-${Date.now().toString(36)}-${nextAgentSeq}`;
  };

  const DEFAULT_AGENT_SESSION_ID = "sess-main";
  const defaultAgentSessionTitle = (loc: LocaleId): string =>
    loc === "zh-CN" ? "主会话" : "Primary Session";

  const makeEmptyAgentSessionState = (
    sessionId: string,
    title = defaultAgentSessionTitle(locale),
    overrides: Partial<AgentChatSessionState> = {},
  ): AgentChatSessionState => {
    const now = new Date().toISOString();
    return {
      sessionId,
      title,
      runtimeKind: "built-in",
      providerId: "builtin-local",
      model: "qwen2.5-coder",
      status: "idle",
      activeRunId: null,
      messages: [],
      activeSkills: [],
      cumulativeSessionUsd: 0,
      lastError: null,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
  };

  const resolveDefaultAgentSessionPreset = (
    profile: ProfileConfig | null,
    contributions: ActivePluginContributionsUi,
    preferredProviderId: string,
    runtimeKind?: string | null,
  ): AgentProviderPreset => {
    const presets = resolveAgentProviderPresets(profile, contributions);
    const selected =
      presets.find((preset) => preset.id === preferredProviderId) ??
      presets.find(
        (preset) =>
          profile?.activeProviderId !== undefined &&
          preset.id === profile.activeProviderId,
      ) ??
      presets[0]!;
    if (runtimeKind === undefined || runtimeKind === null) {
      return selected;
    }
    const normalizedRuntime = normalizeAgentRuntimeKind(runtimeKind);
    if (selected.runtime === normalizedRuntime) {
      return selected;
    }
    return findAgentPresetForRuntime(presets, normalizedRuntime) ?? selected;
  };

  const applyPresetToSessionState = (
    session: AgentChatSessionState,
    match: AgentProviderPreset,
    options: {
      readonly markCustomized: boolean;
      readonly respectCustomization: boolean;
    },
  ): AgentChatSessionState => {
    if (options.respectCustomization && session.providerCustomized === true) {
      return session;
    }
    const providerUnchanged =
      session.providerId === match.id &&
      session.model === match.model &&
      session.runtimeKind === match.runtime;
    if (
      providerUnchanged &&
      (!options.markCustomized || session.providerCustomized === true)
    ) {
      return session;
    }
    return {
      ...session,
      providerId: match.id,
      model: match.model,
      runtimeKind: match.runtime,
      ...(options.markCustomized ? { providerCustomized: true } : {}),
      updatedAt: new Date().toISOString(),
    };
  };

  const rebindPinnedAgentTabInLayout = (
    root: LayoutNode,
    targetLeafId: string | undefined,
    focusedLeafId: string,
    nextSessionId: string,
    nextTitle?: string,
  ): LayoutNode => {
    const resolvedLeafId =
      targetLeafId !== undefined && findLeafById(root, targetLeafId) !== null
        ? targetLeafId
        : focusedLeafId;
    const visit = (node: LayoutNode): LayoutNode => {
      if (node.type === "leaf") {
        if (node.id !== resolvedLeafId) {
          return node;
        }
        let changed = false;
        const nextTabs = node.tabs.map((tab) => {
          if (
            tab.key === node.activeTabKey &&
            tab.kind === "agents" &&
            tab.agentSessionId !== undefined
          ) {
            changed = true;
            return {
              ...tab,
              agentSessionId: nextSessionId,
              ...(nextTitle !== undefined ? { title: nextTitle } : {}),
            };
          }
          return tab;
        });
        return changed ? { ...node, tabs: nextTabs } : node;
      }
      const nextFirst = visit(node.first);
      const nextSecond = visit(node.second);
      if (nextFirst === node.first && nextSecond === node.second) {
        return node;
      }
      return { ...node, first: nextFirst, second: nextSecond };
    };
    return visit(root);
  };

  const upsertAgentSessionSummary = (
    list: readonly AgentSessionSummaryItem[],
    session: AgentChatSessionState,
  ): readonly AgentSessionSummaryItem[] => {
    const summary: AgentSessionSummaryItem = {
      id: session.sessionId,
      title: session.title,
      runtimeKind: session.runtimeKind,
      ...(session.parentSessionId !== undefined
        ? { parentSessionId: session.parentSessionId }
        : {}),
      ...(session.forkedAtTurnIndex !== undefined
        ? { forkedAtTurnIndex: session.forkedAtTurnIndex }
        : {}),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      ...(session.activeRunId !== null
        ? { activeRunId: session.activeRunId }
        : {}),
      ...(session.status === "running" || session.status === "awaiting_approval"
        ? { activeRunStatus: session.status }
        : {}),
      turnCount: session.messages.length,
    };
    const idx = list.findIndex((item) => item.id === session.sessionId);
    if (idx < 0) {
      return [summary, ...list];
    }
    return list.map((item, i) => (i === idx ? summary : item));
  };

  const applyAgentProviderSelection = (
    match: AgentProviderPreset,
    targetSessionId?: string,
    options: { readonly profileDriven?: boolean } = {},
  ): void => {
    const profileDriven = options.profileDriven === true;
    set((prev) => {
      const resolvedId = targetSessionId ?? prev.activeAgentSessionId;
      const existingSession = prev.agentSessionStatesById[resolvedId];
      const currentSession =
        existingSession ?? makeEmptyAgentSessionState(resolvedId);
      const isPrimary = resolvedId === prev.activeAgentSessionId;
      const updatedSession = applyPresetToSessionState(currentSession, match, {
        markCustomized: !profileDriven,
        respectCustomization: profileDriven,
      });
      const sessionStateChanged =
        existingSession === undefined || updatedSession !== existingSession;
      return {
        ...(isPrimary
          ? {
              agentSelectedProviderId: match.id,
              ...(!profileDriven ? { agentProviderCustomized: true } : {}),
              privacyCostSettings: {
                ...prev.privacyCostSettings,
                agentRuntime: match.runtime,
              },
            }
          : {}),
        ...(sessionStateChanged
          ? {
              agentSessionStatesById: {
                ...prev.agentSessionStatesById,
                [resolvedId]: updatedSession,
              },
              agentSessions: upsertAgentSessionSummary(
                prev.agentSessions,
                updatedSession,
              ),
            }
          : {}),
      };
    });
  };

  const initialDefaultAgentSession = makeEmptyAgentSessionState(
    DEFAULT_AGENT_SESSION_ID,
    defaultAgentSessionTitle(locale),
  );

  const clearedGraphState = () => {
    latestGraphProjectReqSeq += 1;
    return {
      graphProjection: null,
      graphCommits: [] as readonly GraphCommitSummary[],
      graphLoading: false,
      graphError: null,
    };
  };

  const refreshGraphIfNeeded = (requireNull: boolean): void => {
    const cur = get();
    if (
      getKveriaBridge()?.projectGraph === undefined ||
      cur.activeVault === null ||
      (requireNull && cur.graphProjection !== null)
    ) {
      return;
    }
    void cur.projectVaultGraph();
  };

  const syncMountStatusAndAutoPrompt = async (
    bridge: KveriaRendererBridge,
    vaultId: string,
  ): Promise<void> => {
    if (
      get().vaultMountReport === null &&
      bridge.getVaultMountStatus !== undefined
    ) {
      try {
        const status = await bridge.getVaultMountStatus({ vaultId });
        set({ vaultMountReport: status });
      } catch {
        // Ignore mount status failure in partial bridge mocks.
      }
    }
    const effectiveReport = get().vaultMountReport;
    if (effectiveReport !== null && effectiveReport.unresolvedCount > 0) {
      set({
        mapFoldersDialogOpen: true,
        mapFoldersAutoPrompted: true,
      });
    }
  };

  const applyLocalMountOverrideReport = (
    prevReport: VaultMountStatusReportUi | null,
    sourceRefId: string,
    patchSource: (
      src: ResolvedVaultSourceMountUi,
    ) => ResolvedVaultSourceMountUi,
  ): VaultMountStatusReportUi | null => {
    if (prevReport === null) {
      return null;
    }
    const sources: ResolvedVaultSourceMountUi[] = prevReport.sources.map(
      (src) => (src.sourceRefId === sourceRefId ? patchSource(src) : src),
    );
    const unresolvedSources = sources.filter(
      (s) => s.state === "unmapped" || s.state === "missing_on_disk",
    );
    const offlineSources = sources.filter(
      (s) => s.state === "offline_on_device",
    );
    return {
      ...prevReport,
      sources,
      resolvedCount: sources.filter((s) => s.state === "resolved").length,
      unmappedCount: sources.filter((s) => s.state === "unmapped").length,
      offlineOnDeviceCount: offlineSources.length,
      missingOnDiskCount: sources.filter((s) => s.state === "missing_on_disk")
        .length,
      needsMapping: unresolvedSources.length > 0,
      unresolvedCount: unresolvedSources.length,
      unresolvedSources,
      offlineSources,
    };
  };

  const syncVaultTreeFromBridge = async (
    bridge: KveriaRendererBridge,
    vaultId: string,
    preferredNotePath?: string,
  ): Promise<void> => {
    if (bridge.scanVaultTree === undefined) {
      return;
    }
    const scanned = await bridge.scanVaultTree({ vaultId });
    const targetNode =
      preferredNotePath !== undefined
        ? (findNodeByPathInTree(scanned.nodes, preferredNotePath) ??
          findFirstNoteInTree(scanned.nodes))
        : findFirstNoteInTree(scanned.nodes);

    let nextDoc: string | undefined;
    let nextSha256: string | undefined;
    let nextPath: string | null = targetNode?.path ?? null;
    if (
      targetNode !== null &&
      targetNode.kind === "note" &&
      bridge.readNote !== undefined
    ) {
      try {
        const readRes = await bridge.readNote({
          vaultId,
          filePath: targetNode.path,
        });
        nextDoc = readRes.content;
        nextSha256 = readRes.sha256;
        nextPath = readRes.filePath;
      } catch {
        nextDoc = targetNode.documentText;
      }
    } else if (targetNode?.documentText !== undefined) {
      nextDoc = targetNode.documentText;
    }

    set((prev) => ({
      explorerSources: scanned.nodes,
      ...(scanned.mountReport !== undefined
        ? { vaultMountReport: scanned.mountReport }
        : {}),
      ...(targetNode !== null ? { activeExplorerNodeId: targetNode.id } : {}),
      ...(nextPath !== null ? { activeNotePath: nextPath } : {}),
      ...(nextDoc !== undefined
        ? {
            activeDocumentText: nextDoc,
            lastSavedDocumentText: nextDoc,
            noteDirty: false,
            ...(nextPath !== null
              ? {
                  noteBuffersByPath: {
                    ...prev.noteBuffersByPath,
                    [nextPath]: {
                      text: nextDoc,
                      lastSavedText: nextDoc,
                      dirty: false,
                      bufferId:
                        prev.noteBuffersByPath[nextPath]?.bufferId ??
                        allocateBufferId(),
                      ...(nextSha256 !== undefined
                        ? { lastSavedSha256: nextSha256 }
                        : {}),
                    },
                  },
                }
              : {}),
          }
        : {}),
    }));
  };

  const refreshExplorerTreeNonDestructive = async (
    bridge: KveriaRendererBridge,
    vaultId: string,
  ): Promise<void> => {
    if (bridge.scanVaultTree === undefined) {
      return;
    }
    const scanned = await bridge.scanVaultTree({ vaultId });
    set((prev) => {
      if (prev.activeVault?.id !== vaultId) {
        return prev;
      }
      const matchedActive =
        prev.activeNotePath !== null
          ? findNodeByPathInTree(scanned.nodes, prev.activeNotePath)
          : null;
      return {
        explorerSources: scanned.nodes,
        ...(scanned.mountReport !== undefined
          ? { vaultMountReport: scanned.mountReport }
          : {}),
        ...(matchedActive !== null
          ? { activeExplorerNodeId: matchedActive.id }
          : {}),
      };
    });
  };

  const syncNoteSelectionFromTab = (tab: PanelTabItem | undefined): void => {
    if (
      tab === undefined ||
      tab.kind !== "notes" ||
      tab.notePath === undefined
    ) {
      return;
    }
    const targetPath = tab.notePath;
    const current = get();
    const existingBuffer = current.noteBuffersByPath[targetPath];
    const matchingNode = findNodeByPathInTree(
      current.explorerSources,
      targetPath,
    );

    if (existingBuffer !== undefined) {
      set({
        activeNotePath: targetPath,
        activeDocumentText: existingBuffer.text,
        lastSavedDocumentText: existingBuffer.lastSavedText,
        noteDirty: existingBuffer.dirty,
        noteSaveNotice: null,
        ...(matchingNode !== null
          ? { activeExplorerNodeId: matchingNode.id }
          : {}),
      });
      return;
    }

    const fallbackText =
      matchingNode?.documentText ?? current.activeDocumentText;
    set((prev) => ({
      activeNotePath: targetPath,
      activeDocumentText: fallbackText,
      lastSavedDocumentText: fallbackText,
      noteDirty: false,
      noteSaveNotice: null,
      ...(matchingNode !== null
        ? { activeExplorerNodeId: matchingNode.id }
        : {}),
      noteBuffersByPath: {
        ...prev.noteBuffersByPath,
        [targetPath]: upsertNoteBufferPreservingSyncMeta(
          prev.noteBuffersByPath[targetPath],
          {
            text: fallbackText,
            lastSavedText: fallbackText,
            dirty: false,
          },
        ),
      },
    }));

    void get().loadNotePathIntoBuffer(targetPath);
  };

  let set!: StoreApi<WorkbenchState>["setState"];
  let get!: StoreApi<WorkbenchState>["getState"];
  let latestReaderPdfLoadSeq = 0;

  const disposeReaderPdfDocument = (handle: PdfDocumentHandle | null): void => {
    if (handle === null) {
      return;
    }
    void handle.destroy().catch(() => {});
  };

  const beginReaderDocumentTransition = (): number => {
    latestReaderPdfLoadSeq += 1;
    const previous = get().readerPdfDocument;
    if (previous !== null) {
      set({ readerPdfDocument: null });
      disposeReaderPdfDocument(previous);
    }
    return latestReaderPdfLoadSeq;
  };

  const loadL1ExtractionPlanForScope = async (
    scope: L1ExtractionScopeUi,
  ): Promise<void> => {
    const planSeq = ++latestL1PlanReqSeq;
    const state = get();
    const airGapped = state.privacyCostSettings.airGapped;
    const { preset, provider } = resolveActiveExtractionProvider(
      state.profile,
      state.activePluginContributions,
      state.agentSelectedProviderId,
      airGapped,
    );
    if (isAgentProviderPresetBlockedByAirGap(preset, airGapped)) {
      set({
        l1ExtractPlanLoading: false,
        l1ExtractPlanError: null,
        l1ExtractPlan: null,
        l1ExtractProviderConfigured: true,
      });
      return;
    }
    set({
      l1ExtractPlanLoading: true,
      l1ExtractPlanError: null,
      l1ExtractPlan: null,
      l1ExtractProviderConfigured: true,
    });
    const bridge = getKveriaBridge();
    try {
      if (
        bridge?.vaultExtractPlan !== undefined &&
        state.activeVault !== null
      ) {
        const scopeRequest = buildVaultExtractScopeRequest(scope);
        const res = await bridge.vaultExtractPlan({
          vaultId: state.activeVault.id,
          ...(scopeRequest !== undefined ? { scope: scopeRequest } : {}),
          provider,
        });
        if (planSeq !== latestL1PlanReqSeq) {
          return;
        }
        set({
          l1ExtractPlan: res.plan,
          l1ExtractPlanLoading: false,
          l1ExtractProviderConfigured: res.providerConfigured,
        });
        return;
      }
      const fallbackPlan = buildFallbackL1ExtractionPlan({
        scope,
        explorerNodes: state.explorerSources,
        evidenceCards: state.evidenceCards,
        provider,
        locale: state.locale,
      });
      if (planSeq !== latestL1PlanReqSeq) {
        return;
      }
      set({
        l1ExtractPlan: fallbackPlan,
        l1ExtractPlanLoading: false,
        l1ExtractProviderConfigured: true,
      });
    } catch (error: unknown) {
      if (planSeq !== latestL1PlanReqSeq) {
        return;
      }
      set({
        l1ExtractPlanLoading: false,
        l1ExtractPlanError: sanitizeUserErrorMessage(error, get().locale),
      });
    }
  };

  const noteSaveQueues = new Map<string, NoteSaveQueueEntry>();
  const lastCompletedNoteSaveByPath = new Map<
    string,
    NoteSaveCompletionSnapshot
  >();

  const updateSavingNoteFromQueues = (): void => {
    set({ savingNote: noteSaveQueues.size > 0 });
  };

  const resolveNoteSaveContent = (
    state: WorkbenchState,
    targetPath: string | null,
    notePath?: string | null,
  ): string => {
    const targetEntry =
      targetPath !== null ? state.noteBuffersByPath[targetPath] : undefined;
    return (
      targetEntry?.text ??
      (targetPath === state.activeNotePath || notePath === undefined
        ? state.activeDocumentText
        : ((targetPath !== null
            ? findNodeByPathInTree(state.explorerSources, targetPath)
                ?.documentText
            : undefined) ?? state.activeDocumentText))
    );
  };

  const reconcileNoteSaveSuccess = (
    targetPath: string,
    savedContent: string,
    nextSha256: string | undefined,
  ): void => {
    set((prev) => {
      const existing = prev.noteBuffersByPath[targetPath];
      const isActive = prev.activeNotePath === targetPath;
      const currentText =
        existing?.text ?? (isActive ? prev.activeDocumentText : savedContent);
      const hasNewerEdits = currentText !== savedContent;
      return {
        recoveryError: null,
        noteBuffersByPath: {
          ...prev.noteBuffersByPath,
          [targetPath]: {
            text: currentText,
            lastSavedText: savedContent,
            dirty: hasNewerEdits,
            bufferId: existing?.bufferId ?? allocateBufferId(),
            ...(nextSha256 !== undefined
              ? { lastSavedSha256: nextSha256 }
              : {}),
          },
        },
        ...(isActive
          ? {
              activeDocumentText: currentText,
              lastSavedDocumentText: savedContent,
              noteDirty: hasNewerEdits,
            }
          : {}),
        noteSaveNotice: getWorkbenchTranslations(prev.locale).headerSavedBadge,
      };
    });
  };

  const projectGraphAfterNoteSave = (): void => {
    if (get().graphProjection !== null || get().activeTabId === "graph") {
      void get().projectVaultGraph();
    }
  };

  const executeNoteSavePass = async (
    targetPath: string | null,
  ): Promise<boolean> => {
    const initialState = get();
    const initialEntry =
      targetPath !== null
        ? initialState.noteBuffersByPath[targetPath]
        : undefined;
    if (
      initialEntry?.externalConflict !== undefined ||
      initialEntry?.deletedOnDisk === true
    ) {
      return false;
    }
    let contentToSave = resolveNoteSaveContent(
      initialState,
      targetPath,
      targetPath,
    );
    const bridge = getKveriaBridge();
    if (
      bridge?.saveNote !== undefined &&
      initialState.activeVault !== null &&
      targetPath !== null
    ) {
      const vaultId = initialState.activeVault.id;
      let targetEntry = initialEntry;
      let expectedSha256 = targetEntry?.lastSavedSha256;
      let selfConflictRetries = 0;
      try {
        while (true) {
          const saveRes = await bridge.saveNote({
            vaultId,
            filePath: targetPath,
            content: contentToSave,
            ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
            reconcile: true,
          });
          if (saveRes?.conflict === true || saveRes?.ok === false) {
            const currentSha256 = saveRes.currentSha256 ?? null;
            const ownCompletedSave =
              currentSha256 !== null
                ? lastCompletedNoteSaveByPath.get(targetPath)
                : undefined;
            if (
              ownCompletedSave !== undefined &&
              ownCompletedSave.sha256 === currentSha256
            ) {
              if (contentToSave === ownCompletedSave.text) {
                reconcileNoteSaveSuccess(
                  targetPath,
                  contentToSave,
                  ownCompletedSave.sha256,
                );
                projectGraphAfterNoteSave();
                return true;
              }
              if (selfConflictRetries < 2) {
                selfConflictRetries += 1;
                const latestState = get();
                targetEntry =
                  latestState.noteBuffersByPath[targetPath] ?? targetEntry;
                if (
                  targetEntry?.externalConflict !== undefined ||
                  targetEntry?.deletedOnDisk === true
                ) {
                  return false;
                }
                contentToSave = resolveNoteSaveContent(
                  latestState,
                  targetPath,
                  targetPath,
                );
                expectedSha256 = targetEntry?.lastSavedSha256 ?? currentSha256;
                continue;
              }
            }
            if (
              saveRes.diskExists === false ||
              saveRes.reason === "file_missing"
            ) {
              set((prev) => {
                const existingBuf = prev.noteBuffersByPath[targetPath];
                const resolvedText = existingBuf?.text ?? contentToSave;
                const resolvedLastSaved =
                  existingBuf?.lastSavedText ??
                  (targetPath === prev.activeNotePath
                    ? prev.lastSavedDocumentText
                    : resolvedText);
                return {
                  recoveryError: sanitizeUserErrorMessage(
                    { code: saveRes.code ?? "SAVE_CONFLICT" },
                    prev.locale,
                  ),
                  noteBuffersByPath: {
                    ...prev.noteBuffersByPath,
                    [targetPath]: {
                      text: resolvedText,
                      lastSavedText: resolvedLastSaved,
                      dirty: existingBuf?.dirty ?? prev.noteDirty,
                      bufferId: existingBuf?.bufferId ?? allocateBufferId(),
                      ...(existingBuf?.lastSavedSha256 !== undefined
                        ? { lastSavedSha256: existingBuf.lastSavedSha256 }
                        : {}),
                      deletedOnDisk: true,
                    },
                  },
                };
              });
              return false;
            }

            let diskContent: string | null = null;
            let diskSha256: string | null = saveRes.currentSha256 ?? null;
            if (bridge.readNote !== undefined) {
              try {
                const diskRead = await bridge.readNote({
                  vaultId,
                  filePath: targetPath,
                });
                diskContent = diskRead.content;
                diskSha256 = diskRead.sha256 ?? diskSha256;
              } catch (readErr: unknown) {
                if (isFileMissingError(readErr)) {
                  set((prev) => {
                    const existingBuf = prev.noteBuffersByPath[targetPath];
                    return {
                      recoveryError: sanitizeUserErrorMessage(
                        { code: saveRes.code ?? "SAVE_CONFLICT" },
                        prev.locale,
                      ),
                      noteBuffersByPath: {
                        ...prev.noteBuffersByPath,
                        [targetPath]: {
                          text: existingBuf?.text ?? contentToSave,
                          lastSavedText:
                            existingBuf?.lastSavedText ?? contentToSave,
                          dirty: existingBuf?.dirty ?? prev.noteDirty,
                          bufferId: existingBuf?.bufferId ?? allocateBufferId(),
                          ...(existingBuf?.lastSavedSha256 !== undefined
                            ? { lastSavedSha256: existingBuf.lastSavedSha256 }
                            : {}),
                          deletedOnDisk: true,
                        },
                      },
                    };
                  });
                  return false;
                }
              }
            }

            set((prev) => {
              const existingBuf = prev.noteBuffersByPath[targetPath];
              const resolvedText = existingBuf?.text ?? contentToSave;
              const resolvedLastSaved =
                existingBuf?.lastSavedText ??
                (targetPath === prev.activeNotePath
                  ? prev.lastSavedDocumentText
                  : resolvedText);
              return {
                recoveryError: sanitizeUserErrorMessage(
                  { code: saveRes.code ?? "SAVE_CONFLICT" },
                  prev.locale,
                ),
                noteBuffersByPath: {
                  ...prev.noteBuffersByPath,
                  [targetPath]: {
                    text: resolvedText,
                    lastSavedText: resolvedLastSaved,
                    dirty: existingBuf?.dirty ?? prev.noteDirty,
                    bufferId: existingBuf?.bufferId ?? allocateBufferId(),
                    ...(existingBuf?.lastSavedSha256 !== undefined
                      ? { lastSavedSha256: existingBuf.lastSavedSha256 }
                      : {}),
                    externalConflict: {
                      detectedAt: new Date().toISOString(),
                      source: "save-conflict",
                      diskExists: true,
                      diskSha256,
                      diskText: diskContent,
                      showDiff:
                        existingBuf?.externalConflict?.showDiff ?? false,
                    },
                  },
                },
              };
            });
            return false;
          }
          const nextSha256 =
            saveRes?.sha256 ??
            (contentToSave === targetEntry?.lastSavedText
              ? expectedSha256
              : undefined);
          if (nextSha256 !== undefined) {
            lastCompletedNoteSaveByPath.set(targetPath, {
              sha256: nextSha256,
              text: contentToSave,
            });
          }
          reconcileNoteSaveSuccess(targetPath, contentToSave, nextSha256);
          projectGraphAfterNoteSave();
          return true;
        }
      } catch (err: unknown) {
        set({
          recoveryError: sanitizeUserErrorMessage(err, initialState.locale),
        });
        return false;
      }
    }

    if (targetPath !== null) {
      set((prev) => {
        const matchingNode = findNodeByPathInTree(
          prev.explorerSources,
          targetPath,
        );
        const nodeId =
          matchingNode?.id ??
          (targetPath === prev.activeNotePath
            ? prev.activeExplorerNodeId
            : null);
        const existing = prev.noteBuffersByPath[targetPath];
        const isActive = prev.activeNotePath === targetPath;
        const currentText =
          existing?.text ??
          (isActive ? prev.activeDocumentText : contentToSave);
        const hasNewerEdits = currentText !== contentToSave;
        return {
          recoveryError: null,
          noteBuffersByPath: {
            ...prev.noteBuffersByPath,
            [targetPath]: {
              text: currentText,
              lastSavedText: contentToSave,
              dirty: hasNewerEdits,
              bufferId: existing?.bufferId ?? allocateBufferId(),
              ...(existing?.lastSavedSha256 !== undefined &&
              contentToSave === existing.lastSavedText
                ? { lastSavedSha256: existing.lastSavedSha256 }
                : {}),
            },
          },
          ...(isActive
            ? {
                activeDocumentText: currentText,
                lastSavedDocumentText: contentToSave,
                noteDirty: hasNewerEdits,
              }
            : {}),
          noteSaveNotice: getWorkbenchTranslations(prev.locale)
            .headerSavedBadge,
          ...(nodeId !== null
            ? {
                explorerSources: updateNodeTextInTree(
                  prev.explorerSources,
                  nodeId,
                  currentText,
                ),
              }
            : {}),
        };
      });
      return true;
    }

    set((prev) => {
      const currentText = prev.activeDocumentText;
      const hasNewerEdits = currentText !== contentToSave;
      return {
        recoveryError: null,
        lastSavedDocumentText: contentToSave,
        noteDirty: hasNewerEdits,
        noteSaveNotice: getWorkbenchTranslations(prev.locale).headerSavedBadge,
        ...(prev.activeExplorerNodeId !== null
          ? {
              explorerSources: updateNodeTextInTree(
                prev.explorerSources,
                prev.activeExplorerNodeId,
                currentText,
              ),
            }
          : {}),
      };
    });
    return true;
  };

  const startNoteSavePass = (
    targetPath: string,
    queue: NoteSaveQueueEntry,
    contentSnapshot: string,
  ): Promise<boolean> => {
    queue.runningContent = contentSnapshot;
    updateSavingNoteFromQueues();
    const passPromise = (async (): Promise<boolean> => {
      try {
        return await executeNoteSavePass(targetPath);
      } finally {
        queue.running = null;
        queue.runningContent = null;
        const pending = queue.pending;
        if (pending !== null) {
          queue.pending = null;
          const nextContent = resolveNoteSaveContent(
            get(),
            targetPath,
            targetPath,
          );
          const nextPass = startNoteSavePass(targetPath, queue, nextContent);
          void nextPass.then(
            (result) => pending.resolve(result),
            () => pending.resolve(false),
          );
        } else if (noteSaveQueues.get(targetPath) === queue) {
          noteSaveQueues.delete(targetPath);
        }
        updateSavingNoteFromQueues();
      }
    })();
    queue.running = passPromise;
    return passPromise;
  };

  const requestQueuedNoteSave = (targetPath: string): Promise<boolean> => {
    const contentSnapshot = resolveNoteSaveContent(
      get(),
      targetPath,
      targetPath,
    );
    let queue = noteSaveQueues.get(targetPath);
    if (queue === undefined) {
      queue = {
        running: null,
        runningContent: null,
        pending: null,
      };
      noteSaveQueues.set(targetPath, queue);
    }
    if (queue.running !== null) {
      if (queue.pending !== null) {
        return queue.pending.promise;
      }
      if (queue.runningContent === contentSnapshot) {
        return queue.running;
      }
      let resolvePending!: (result: boolean) => void;
      const pendingPromise = new Promise<boolean>((resolve) => {
        resolvePending = resolve;
      });
      queue.pending = {
        promise: pendingPromise,
        resolve: resolvePending,
      };
      return pendingPromise;
    }
    return startNoteSavePass(targetPath, queue, contentSnapshot);
  };

  return createStore<WorkbenchState>((setFn, getFn) => {
    set = setFn;
    get = getFn;

    return {
      isFirstLaunch,
      hydrated: false,
      onboardingStep: "locale",
      onboardingSelectedVaultDir: null,
      locale,
      theme,
      appearance,
      editorBehavior,
      workspaceWm,
      avatar: initial.avatar ?? { ...DEFAULT_PROFILE_AVATAR },
      itemCustomizations: initial.itemCustomizations ?? {},
      fileGroups: initial.fileGroups ?? [],
      explorerViewMode: initial.explorerViewMode ?? "tree",
      keymapOverrides,
      workspaceLayout: initialLayout,
      layoutHistory: initialLayoutHistory,
      nextBlankTabSeq: 2,
      hardwareAcceleration,
      hardwareAccelerationRestartRequired: false,
      gpuStatus: initial.gpuStatus ?? null,
      profileDir,
      profile: isFirstLaunch ? null : createDefaultProfile({ locale, theme }),
      activeVault: null,
      activeTabId: initial.activeTabId ?? "notes",
      activeDocumentText,
      lastSavedDocumentText: activeDocumentText,
      activeNotePath: null,
      noteBuffersByPath: {},
      noteDirty: false,
      savingNote: false,
      noteSaveNotice: null,
      dropImportNotice: null,
      dropImportError: null,
      livePreviewEnabled: initial.livePreviewEnabled ?? true,
      cursorUtf8Offset: 0,
      activeCitationSpan: initial.activeCitationSpan ?? null,
      vimPreviewEnabled: false,
      lastVimError: null,
      sidebarOpen: initial.sidebarOpen ?? true,
      inspectorOpen: initial.inspectorOpen ?? true,
      commandPaletteOpen: false,
      commandPaletteMode: "commands",
      vaultGrepOpen: false,
      vaultGrepQuery: "",
      vaultGrepMode: "literal",
      vaultGrepCaseSensitive: false,
      vaultGrepLoading: false,
      vaultGrepError: null,
      vaultGrepResult: null,
      vaultSearchTier: "grep",
      qcceQuery: "",
      qcceAsOfInput: "",
      qcceMaxCards: DEFAULT_QCCE_MAX_CARDS,
      qcceLoading: false,
      qcceError: null,
      qcceLastQuery: null,
      qcceCoverageTier: null,
      qcceDegradedToL0KeywordOnly: false,
      qcceL0FallbackNotice: null,
      qcceLocalQueryCostUsd: 0,
      qcceAsOfCommitSeq: null,
      qcceHeadCommitSeq: null,
      qcceHorizon: null,
      qcceUnextractedMatchedDocIds: [],
      l1HitExtractPlan: null,
      l1ExtractHitsLoading: false,
      l1ExtractPromptDismissed: false,
      l1ExtractDialogOpen: false,
      l1ExtractScope: null,
      l1ExtractPlan: null,
      l1ExtractPlanLoading: false,
      l1ExtractPlanError: null,
      l1ExtractProviderConfigured: true,
      l1ExtractRunning: false,
      l1ExtractError: null,
      l1ExtractNotice: null,
      l1AutoExtractLocalOnly: false,
      pendingSynthesisContext: null,
      synthesisHandoffNotice: null,
      pendingJumpLocation: null,
      graphProjection: null,
      graphCommits: [],
      graphLoading: false,
      graphError: null,
      graphQuery: {
        layerMode: "l0_l1",
        focusNodeId: null,
        depth: 2,
        includeInvalidated: false,
      },
      agentTerminalOpen: initial.agentTerminalOpen ?? false,
      ptyCapabilityApproved: initial.ptyCapabilityApproved ?? false,
      ptySessions: initial.ptySessions ?? [],
      activePtySessionId: initial.ptySessions?.[0]?.sessionId ?? null,
      ptyNotice: null,
      ptyError: null,
      agentSessions: [
        {
          id: initialDefaultAgentSession.sessionId,
          title: initialDefaultAgentSession.title,
          runtimeKind: initialDefaultAgentSession.runtimeKind,
          createdAt: initialDefaultAgentSession.createdAt,
          updatedAt: initialDefaultAgentSession.updatedAt,
          turnCount: 0,
        },
      ],
      agentSessionStatesById: {
        [initialDefaultAgentSession.sessionId]: initialDefaultAgentSession,
      },
      activeAgentSessionId: initialDefaultAgentSession.sessionId,
      agentSelectedProviderId: "builtin-local",
      agentProviderCustomized: false,
      contextInspectRedactContent: initial.contextInspectRedactContent ?? true,
      contextInspectBySessionId: {},
      groundedCardCount:
        initial.groundedCardCount ??
        countGroundedEvidenceCards(initialEvidenceCards),
      readerPages: initial.readerPages ?? DEMO_READER_PAGES,
      readerPdfDocument: null,
      readerBook: null,
      readerBookChapterIndex: 0,
      readerEbookErrorCode: null,
      readerAnchors: initial.readerAnchors ?? DEMO_READER_ANCHORS,
      readerBookmarks: [],
      readerDocId:
        initial.readerDocId !== undefined
          ? initial.readerDocId
          : "doc:demo:kvcs-chronicles-ch1",
      readerSourcePath:
        initial.readerSourcePath !== undefined
          ? initial.readerSourcePath
          : "media/kvcs-chronicles-ch1.cbz",
      readerAnnotations: initial.readerAnnotations ?? [],
      readerNotice: null,
      readerPendingHighlight: null,
      readerCurrentPage: initial.readerCurrentPage ?? 0,
      readerZoomPercent: 100,
      readerDirection: initial.readerDirection ?? "rtl",
      readerTwoPageSpread: false,
      activeVisualAnchorId:
        (initial.readerAnchors ?? DEMO_READER_ANCHORS)[0]?.id ?? null,
      readerErrorMessage: null,
      readerFullscreen: initial.readerFullscreen ?? false,
      explorerSources: initial.explorerSources ?? [],
      explorerSearchQuery: "",
      activeExplorerNodeId: null,
      activeFileGroupId: null,
      creationWarning: null,
      lastCreatedItemPath: null,
      linkUpdateToast: null,
      pendingTrashConfirmation: null,
      pendingDetachConfirmation: null,
      pendingCrossSourceMovePrompt: null,
      pendingLinkUpdatePrompt: null,
      attachmentStorageMode: "relative-assets",
      compressOversizedImages: false,
      unusedAttachmentsReport: null,
      unusedAttachmentsScanning: false,
      unusedAttachmentsError: null,
      inMemoryAttachmentPreviews: {},
      evidenceCards: initialEvidenceCards,
      evidenceFilter: "all",
      recoveryNotice: null,
      recoveryError: null,
      vaultRestoreNotice: null,
      recoveryBarOpen: false,
      vaultMountReport: null,
      mapFoldersDialogOpen: false,
      mapFoldersAutoPrompted: false,
      mapFoldersBusySourceId: null,
      mapFoldersError: null,
      settingsOpen: initial.settingsOpen ?? false,
      settingsSection: initial.settingsSection ?? "appearance",
      credentialRefs: [],
      providerNotice: null,
      providerError: null,
      privacyCostSettings:
        initial.privacyCostSettings ?? DEFAULT_PRIVACY_COST_SETTINGS,
      installedPlugins: initial.installedPlugins ?? DEMO_INSTALLED_PLUGINS,
      activePluginContributions:
        initial.activePluginContributions ?? EMPTY_ACTIVE_PLUGIN_CONTRIBUTIONS,
      pluginViewerHints: initial.pluginViewerHints ?? [],
      pendingConsentPluginId: initial.pendingConsentPluginId ?? null,
      pluginNotice: null,
      pluginError: null,

      hydrateFromBridge: async (preferredNotePath, preferredAgentSessionId) => {
        const bridge = getKveriaBridge();
        if (bridge === undefined) {
          set({ hydrated: true });
          if (preferredNotePath !== undefined) {
            await get().loadNotePathIntoBuffer(preferredNotePath);
          }
          if (preferredAgentSessionId !== undefined) {
            await get().selectAgentSession(preferredAgentSessionId);
          }
          return;
        }
        try {
          if (bridge.getGpuStatus !== undefined) {
            try {
              const gpu = await bridge.getGpuStatus();
              set({ gpuStatus: gpu });
            } catch {
              // Ignore GPU status failure in headless browser stubs.
            }
          }
          if (bridge.getProfile === undefined) {
            set({ hydrated: true });
            if (preferredNotePath !== undefined) {
              await get().loadNotePathIntoBuffer(preferredNotePath);
            }
            if (preferredAgentSessionId !== undefined) {
              await get().selectAgentSession(preferredAgentSessionId);
            }
            return;
          }
          const profileResult = await bridge.getProfile();
          if (profileResult.isFirstLaunch || profileResult.profile === null) {
            set({
              isFirstLaunch: true,
              hydrated: true,
              profileDir: `${profileResult.paths.profilesDir}/default`,
            });
            return;
          }
          const normalized = normalizeProfileConfig(profileResult.profile);
          const nextAppearance = normalized.appearance ?? {
            ...DEFAULT_PROFILE_APPEARANCE,
          };
          const nextEditorBehavior = normalized.editorBehavior ?? {
            ...DEFAULT_PROFILE_EDITOR_BEHAVIOR,
          };
          const nextWorkspaceWm = normalized.workspaceWm ?? {
            ...DEFAULT_WORKSPACE_WM_CONFIG,
          };
          const activeVault = profileResult.activeVault?.manifest ?? null;
          const initialMountReport =
            profileResult.activeVault?.mountReport ?? null;
          const vaultRestoreNotice =
            profileResult.vaultRestore?.attempted === true &&
            profileResult.vaultRestore.restored === false
              ? resolveVaultRestoreNotice(
                  normalized.locale,
                  profileResult.vaultRestore.failureReason,
                )
              : null;
          const initialAgentProviderId =
            normalized.activeProviderId !== undefined &&
            normalized.providers.some(
              (provider) => provider.id === normalized.activeProviderId,
            )
              ? normalized.activeProviderId
              : "builtin-local";
          const initialAgentPresets = resolveAgentProviderPresets(
            normalized,
            get().activePluginContributions,
          );
          const initialAgentPreset =
            initialAgentPresets.find(
              (preset) => preset.id === initialAgentProviderId,
            ) ?? initialAgentPresets[0]!;
          set((prev) => {
            const candidateSessionIds = Array.from(
              new Set([prev.activeAgentSessionId, DEFAULT_AGENT_SESSION_ID]),
            );
            let nextSessionStates = prev.agentSessionStatesById;
            let nextSessionSummaries = prev.agentSessions;
            for (const sessionId of candidateSessionIds) {
              const existingSession = prev.agentSessionStatesById[sessionId];
              if (existingSession === undefined) {
                continue;
              }
              const updatedSession = applyPresetToSessionState(
                existingSession,
                initialAgentPreset,
                {
                  markCustomized: false,
                  respectCustomization: true,
                },
              );
              if (updatedSession === existingSession) {
                continue;
              }
              nextSessionStates = {
                ...nextSessionStates,
                [sessionId]: updatedSession,
              };
              nextSessionSummaries = upsertAgentSessionSummary(
                nextSessionSummaries,
                updatedSession,
              );
            }
            const sessionsChanged =
              nextSessionStates !== prev.agentSessionStatesById;
            return {
              isFirstLaunch: false,
              hydrated: true,
              profile: normalized,
              profileDir: `${profileResult.paths.profilesDir}/${normalized.id}`,
              locale: normalized.locale,
              theme: normalized.theme,
              appearance: nextAppearance,
              editorBehavior: nextEditorBehavior,
              workspaceWm: nextWorkspaceWm,
              avatar: normalized.avatar ?? { ...DEFAULT_PROFILE_AVATAR },
              itemCustomizations: normalized.itemCustomizations ?? {},
              fileGroups: normalized.fileGroups ?? [],
              explorerViewMode: normalized.explorerViewMode ?? "tree",
              livePreviewEnabled:
                nextEditorBehavior.defaultViewMode !== "source",
              keymapOverrides: normalized.keymapOverrides,
              vimPreviewEnabled: normalized.vimPreviewEnabled,
              agentSelectedProviderId: initialAgentProviderId,
              hardwareAcceleration: normalized.hardwareAcceleration ?? true,
              privacyCostSettings: {
                ...prev.privacyCostSettings,
                airGapped: normalized.airGapped ?? false,
                agentRuntime: initialAgentPreset.runtime,
              },
              activeVault,
              vaultRestoreNotice,
              vaultMountReport: initialMountReport,
              mapFoldersDialogOpen: false,
              mapFoldersAutoPrompted: false,
              mapFoldersError: null,
              ...(sessionsChanged
                ? {
                    agentSessionStatesById: nextSessionStates,
                    agentSessions: nextSessionSummaries,
                  }
                : {}),
              ...(activeVault !== null
                ? {
                    attachmentStorageMode:
                      getVaultAttachmentStorageMode(activeVault),
                    compressOversizedImages:
                      getVaultCompressOversizedImages(activeVault),
                  }
                : {}),
            };
          });

          if (activeVault !== null) {
            if (bridge.scanVaultTree !== undefined) {
              await syncVaultTreeFromBridge(
                bridge,
                activeVault.id,
                preferredNotePath,
              );
            } else {
              const rootUri =
                activeVault.sources[0]?.rootUri ??
                "$KVERIA_VAULT_PATH/quickstart";
              const seeded = createInitialVaultData(
                rootUri,
                get().activeDocumentText,
              );
              set({
                explorerSources: seeded.explorerSources,
                evidenceCards: seeded.evidenceCards,
                groundedCardCount: seeded.groundedCardCount,
              });
            }
            await syncMountStatusAndAutoPrompt(bridge, activeVault.id);
            if (
              preferredNotePath !== undefined &&
              get().activeNotePath !== preferredNotePath
            ) {
              await get().loadNotePathIntoBuffer(preferredNotePath);
            }
            if (bridge.listAgentSessions !== undefined) {
              void get().refreshAgentSessionsFromBridge();
            }
            if (preferredAgentSessionId !== undefined) {
              await get().selectAgentSession(preferredAgentSessionId);
            }
          } else if (preferredAgentSessionId !== undefined) {
            await get().selectAgentSession(preferredAgentSessionId);
          }
          if (
            bridge.listPlugins !== undefined ||
            bridge.getActivePluginContributions !== undefined
          ) {
            await get().refreshPluginsFromBridge();
          }
          if (bridge.listCredentials !== undefined) {
            void get().refreshCredentialRefs();
          }
        } catch {
          set({ hydrated: true });
        }
      },

      selectLocale: (nextLocale) => {
        const state = get();
        set({
          locale: nextLocale,
          ...(state.profile !== null
            ? { profile: { ...state.profile, locale: nextLocale } }
            : {}),
          recoveryNotice: translateKnownBanner(
            state.recoveryNotice,
            state.locale,
            nextLocale,
          ),
          recoveryError: translateKnownBanner(
            state.recoveryError,
            state.locale,
            nextLocale,
          ),
          pluginNotice: translateKnownBanner(
            state.pluginNotice,
            state.locale,
            nextLocale,
          ),
          pluginError: translateKnownBanner(
            state.pluginError,
            state.locale,
            nextLocale,
          ),
          vaultRestoreNotice: translateKnownBanner(
            state.vaultRestoreNotice,
            state.locale,
            nextLocale,
          ),
          dropImportNotice: translateKnownBanner(
            state.dropImportNotice,
            state.locale,
            nextLocale,
          ),
          dropImportError: translateKnownBanner(
            state.dropImportError,
            state.locale,
            nextLocale,
          ),
          ptyNotice: translateKnownTerminalBanner(
            state.ptyNotice,
            state.locale,
            nextLocale,
          ),
          ptyError: translateKnownTerminalBanner(
            state.ptyError,
            state.locale,
            nextLocale,
          ),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({ locale: nextLocale });
        }
      },

      selectTheme: (nextTheme) => {
        const state = get();
        const previousDefaultAccent = getDefaultAccentSeedForTheme(state.theme);
        const nextAccent =
          state.appearance.accentSeed === previousDefaultAccent
            ? getDefaultAccentSeedForTheme(nextTheme)
            : state.appearance.accentSeed;
        const nextAppearance: ProfileAppearanceConfig =
          nextAccent === state.appearance.accentSeed
            ? state.appearance
            : { ...state.appearance, accentSeed: nextAccent };
        set({
          theme: nextTheme,
          appearance: nextAppearance,
          ...(state.profile !== null
            ? {
                profile: {
                  ...state.profile,
                  theme: nextTheme,
                  appearance: nextAppearance,
                },
              }
            : {}),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({
            theme: nextTheme,
            ...(nextAccent !== state.appearance.accentSeed
              ? { appearance: { accentSeed: nextAccent } }
              : {}),
          });
        }
      },

      updateAppearance: (patch) => {
        const state = get();
        const nextAppearance: ProfileAppearanceConfig = {
          ...state.appearance,
          ...patch,
        };
        set({
          appearance: nextAppearance,
          ...(state.profile !== null
            ? { profile: { ...state.profile, appearance: nextAppearance } }
            : {}),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({ appearance: patch });
        }
      },

      updateEditorBehavior: (patch) => {
        const state = get();
        const nextEditorBehavior: ProfileEditorBehaviorConfig = {
          ...state.editorBehavior,
          ...patch,
        };
        set({
          editorBehavior: nextEditorBehavior,
          ...(patch.defaultViewMode !== undefined
            ? { livePreviewEnabled: patch.defaultViewMode !== "source" }
            : {}),
          ...(state.profile !== null
            ? {
                profile: {
                  ...state.profile,
                  editorBehavior: nextEditorBehavior,
                },
              }
            : {}),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({ editorBehavior: patch });
        }
      },

      updateWorkspaceWm: (patch) => {
        const state = get();
        const nextWorkspaceWm: WorkspaceWmConfig = {
          ...state.workspaceWm,
          ...patch,
        };
        set({
          workspaceWm: nextWorkspaceWm,
          ...(state.profile !== null
            ? {
                profile: {
                  ...state.profile,
                  workspaceWm: nextWorkspaceWm,
                },
              }
            : {}),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({ workspaceWm: patch });
        }
      },

      resizeWorkspaceSplit: (splitId, nextRatio, recordHistory = false) => {
        set((prev) => {
          const nextLayout = resizeSplitRatio(
            prev.workspaceLayout,
            splitId,
            nextRatio,
          );
          if (nextLayout === prev.workspaceLayout) {
            return prev;
          }
          const nextHistory = recordHistory
            ? pushLayoutSnapshot(prev.layoutHistory, nextLayout)
            : { ...prev.layoutHistory, present: nextLayout };
          return {
            workspaceLayout: nextLayout,
            layoutHistory: nextHistory,
          };
        });
      },

      resizeSidebarRatio: (nextRatio, recordHistory = false) => {
        set((prev) => {
          const clamped = clampSplitRatio(nextRatio, 0.12, 0.4);
          if (clamped === prev.workspaceLayout.sidebarRatio) {
            return prev;
          }
          const nextLayout: WorkspaceLayoutState = {
            ...prev.workspaceLayout,
            sidebarRatio: clamped,
          };
          const nextHistory = recordHistory
            ? pushLayoutSnapshot(prev.layoutHistory, nextLayout)
            : { ...prev.layoutHistory, present: nextLayout };
          return {
            workspaceLayout: nextLayout,
            layoutHistory: nextHistory,
          };
        });
      },

      resizeInspectorRatio: (nextRatio, recordHistory = false) => {
        set((prev) => {
          const clamped = clampSplitRatio(nextRatio, 0.12, 0.4);
          if (clamped === prev.workspaceLayout.inspectorRatio) {
            return prev;
          }
          const nextLayout: WorkspaceLayoutState = {
            ...prev.workspaceLayout,
            inspectorRatio: clamped,
          };
          const nextHistory = recordHistory
            ? pushLayoutSnapshot(prev.layoutHistory, nextLayout)
            : { ...prev.layoutHistory, present: nextLayout };
          return {
            workspaceLayout: nextLayout,
            layoutHistory: nextHistory,
          };
        });
      },

      splitWorkspaceLeaf: (leafId, axis, tab, position = "after") => {
        set((prev) => {
          const existingLeaf = findLeafById(prev.workspaceLayout.root, leafId);
          const activeTab =
            existingLeaf?.tabs.find(
              (item) => item.key === existingLeaf.activeTabKey,
            ) ?? existingLeaf?.tabs[0];
          const fallbackKind: PanelKind =
            activeTab?.kind === "notes" ? "evidence" : "notes";
          const nextTab: PanelTabItem = tab ?? {
            key: `tab-${fallbackKind}-${prev.workspaceLayout.nextNodeSeq}`,
            kind: fallbackKind,
            title:
              fallbackKind === "evidence" ? "QCCE Evidence" : "Knowledge View",
            closable: true,
          };
          const nextLayout = splitLeaf(
            prev.workspaceLayout,
            leafId,
            axis,
            nextTab,
            position,
          );
          if (nextLayout === prev.workspaceLayout) {
            return prev;
          }
          return {
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          };
        });
      },

      dockTabIntoWorkspaceLeaf: (targetLeafId, tab, zone, sourceLeafId) => {
        set((prev) => {
          const nextLayout = dockTabIntoLeaf(
            prev.workspaceLayout,
            targetLeafId,
            tab,
            zone,
            sourceLeafId,
          );
          if (nextLayout === prev.workspaceLayout) {
            return prev;
          }
          const nextTabId: WorkbenchTabId =
            tab.kind === "notes" ||
            tab.kind === "graph" ||
            tab.kind === "reader" ||
            tab.kind === "evidence" ||
            tab.kind === "agents"
              ? tab.kind
              : prev.activeTabId;
          return {
            activeTabId: nextTabId,
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
            readerFullscreen:
              prev.readerFullscreen &&
              nextTabId === "reader" &&
              isFocusedActiveReaderTab(nextLayout),
          };
        });
        syncNoteSelectionFromTab(tab);
      },

      openExplorerNodeInLeaf: (nodeId, targetLeafId, zone) => {
        const state = get();
        const node = findNodeInTree(state.explorerSources, nodeId);
        if (node === null || node.kind === "folder") {
          return;
        }
        if (node.kind === "media") {
          const anchorId =
            node.readerAnchorId ?? state.readerAnchors[0]?.id ?? null;
          const anchor =
            anchorId !== null
              ? (state.readerAnchors.find((item) => item.id === anchorId) ??
                null)
              : null;
          const maxPage = Math.max(0, state.readerPages.length - 1);
          const targetPage =
            node.readerPageIndex ??
            anchor?.pageIndex ??
            state.readerCurrentPage;
          const mediaTab: PanelTabItem = {
            key: `explorer:${node.path}`,
            kind: "reader",
            title: node.name,
            notePath: node.path,
            closable: true,
          };
          set({
            activeExplorerNodeId: nodeId,
            activeVisualAnchorId: anchorId,
            readerCurrentPage: Math.max(0, Math.min(maxPage, targetPage)),
            readerDocId: node.docId ?? state.readerDocId,
            readerSourcePath: node.path,
            readerPendingHighlight: null,
          });
          get().dockTabIntoWorkspaceLeaf(targetLeafId, mediaTab, zone);
          if (node.docId !== undefined) {
            const bridge = getKveriaBridge();
            if (
              bridge?.readVisualDocument !== undefined &&
              state.activeVault !== null
            ) {
              void get().openReaderVisualDocument({
                docId: node.docId,
                filePath: node.path,
              });
            } else if (node.docId !== state.readerDocId) {
              void get().loadReaderAnnotations(node.docId, node.path);
            }
          }
          return;
        }

        const existingLeaf = findLeafById(
          state.workspaceLayout.root,
          targetLeafId,
        );
        const existingPathTab = existingLeaf?.tabs.find(
          (item) => item.kind === "notes" && item.notePath === node.path,
        );
        const tabKey = existingPathTab?.key ?? `note:${node.path}`;
        const noteTab: PanelTabItem = {
          key: tabKey,
          kind: "notes",
          title: node.name,
          notePath: node.path,
          closable: true,
        };

        // Ensure buffer exists before docking so split editors render the target file immediately.
        if (state.noteBuffersByPath[node.path] === undefined) {
          const seedText = node.documentText ?? state.activeDocumentText;
          set((prev) => ({
            noteBuffersByPath: {
              ...prev.noteBuffersByPath,
              [node.path]: upsertNoteBufferPreservingSyncMeta(
                prev.noteBuffersByPath[node.path],
                {
                  text: seedText,
                  lastSavedText: seedText,
                  dirty: false,
                },
              ),
            },
          }));
        }

        get().dockTabIntoWorkspaceLeaf(targetLeafId, noteTab, zone);
        void get().loadNotePathIntoBuffer(node.path);
      },

      openExplorerNodeInSplit: (nodeId, axis) => {
        const focusedLeafId = get().workspaceLayout.focusedLeafId;
        const zone: DockZone = axis === "horizontal" ? "right" : "bottom";
        get().openExplorerNodeInLeaf(nodeId, focusedLeafId, zone);
      },

      popOutExplorerNode: async (nodeId) => {
        const state = get();
        const node = findNodeInTree(state.explorerSources, nodeId);
        if (node === null || node.kind === "folder") {
          return;
        }
        const kind: PanelKind = node.kind === "media" ? "reader" : "notes";
        const bridge = getKveriaBridge();
        let windowId: string | undefined;
        let nativeWindowed = false;
        if (bridge?.popoutPanel !== undefined) {
          try {
            const res = await bridge.popoutPanel({
              panel: kind,
              title: node.name,
              notePath: node.path,
              width: 760,
              height: 560,
            });
            windowId = res.windowId;
            nativeWindowed = res.nativeWindowed;
          } catch {
            nativeWindowed = false;
          }
        }
        const floatId =
          windowId ?? `float-${state.workspaceLayout.nextNodeSeq}`;
        const tab: PanelTabItem = {
          key:
            kind === "reader" ? `explorer:${node.path}` : `note:${node.path}`,
          kind,
          title: node.name,
          notePath: node.path,
          closable: true,
        };
        set((prev) => {
          const nextLayout: WorkspaceLayoutState = {
            ...prev.workspaceLayout,
            floatingPanels: [
              ...prev.workspaceLayout.floatingPanels,
              {
                id: floatId,
                tab,
                x: 80 + (prev.workspaceLayout.floatingPanels.length % 5) * 28,
                y: 80 + (prev.workspaceLayout.floatingPanels.length % 5) * 24,
                width: 640,
                height: 460,
                nativeWindowed,
              },
            ],
            nextNodeSeq: prev.workspaceLayout.nextNodeSeq + 1,
          };
          return {
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          };
        });
      },

      openGraphPanel: (targetLeafId, axis) => {
        if (axis !== undefined) {
          const leafId = targetLeafId ?? get().workspaceLayout.focusedLeafId;
          const seq = get().workspaceLayout.nextNodeSeq;
          const nextTab: PanelTabItem = {
            key: `tab-graph-${seq}`,
            kind: "graph",
            title: getWorkbenchTranslations(get().locale).explorerModeGraph,
            closable: true,
          };
          get().splitWorkspaceLeaf(leafId, axis, nextTab, "after");
          set({ activeTabId: "graph" });
          if (
            getKveriaBridge()?.projectGraph !== undefined &&
            get().activeVault !== null
          ) {
            void get().projectVaultGraph();
          }
          return;
        }
        set((prev) => {
          const nextLayout = ensurePanelVisible(prev.workspaceLayout, "graph", {
            title: getWorkbenchTranslations(prev.locale).explorerModeGraph,
            closable: true,
          });
          return {
            activeTabId: "graph",
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          };
        });
        if (
          getKveriaBridge()?.projectGraph !== undefined &&
          get().activeVault !== null
        ) {
          void get().projectVaultGraph();
        }
      },

      projectVaultGraph: async (overrides) => {
        const current = get();
        const nextQuery: GraphProjectionQuery = {
          ...current.graphQuery,
          ...overrides,
        };
        set({ graphQuery: nextQuery });

        const bridge = getKveriaBridge();
        if (
          bridge?.projectGraph === undefined ||
          current.activeVault === null
        ) {
          return null;
        }

        const reqSeq = ++latestGraphProjectReqSeq;
        set({ graphLoading: true, graphError: null });
        try {
          const response = await bridge.projectGraph({
            vaultId: current.activeVault.id,
            layerMode: nextQuery.layerMode,
            focusNodeId: nextQuery.focusNodeId,
            depth: nextQuery.depth,
            includeInvalidated: nextQuery.includeInvalidated,
            ...(nextQuery.asOfCommitSeq !== undefined
              ? { asOfCommitSeq: nextQuery.asOfCommitSeq }
              : {}),
            ...(nextQuery.asOfTimestamp !== undefined
              ? { asOfTimestamp: nextQuery.asOfTimestamp }
              : {}),
            ...(nextQuery.horizon !== undefined
              ? { horizon: nextQuery.horizon }
              : {}),
            ...(current.fileGroups.length > 0
              ? { fileGroups: current.fileGroups }
              : {}),
            autoWarmCache: true,
          });
          if (reqSeq !== latestGraphProjectReqSeq) {
            return null;
          }
          set({
            graphProjection: response.projection,
            graphCommits: response.commits,
            graphLoading: false,
            graphError: null,
          });
          return response.projection;
        } catch (err: unknown) {
          if (reqSeq !== latestGraphProjectReqSeq) {
            return null;
          }
          set({
            graphLoading: false,
            graphError: sanitizeUserErrorMessage(err, get().locale),
          });
          return null;
        }
      },

      jumpToGraphProvenance: (target, options) => {
        const state = get();
        const matchNodeByPath = (
          list: readonly VaultExplorerNode[],
        ): VaultExplorerNode | null => {
          if (target.canonicalPath === null) {
            return null;
          }
          const cleanTarget = target.canonicalPath.replace(/\\/g, "/");
          for (const node of list) {
            if (node.kind !== "folder") {
              const cleanNode = node.path.replace(/\\/g, "/");
              if (
                cleanNode === cleanTarget ||
                cleanNode.endsWith(`/${cleanTarget}`)
              ) {
                return node;
              }
            }
            if (node.children !== undefined) {
              const childMatch = matchNodeByPath(node.children);
              if (childMatch !== null) {
                return childMatch;
              }
            }
          }
          return null;
        };

        const matchingNode = matchNodeByPath(state.explorerSources);
        if (matchingNode !== null) {
          get().selectExplorerNode(matchingNode.id, options);
        }

        const ev = target.evidence;
        if (ev !== null && ev.charStart !== null) {
          const span: K5CitationSpan = {
            charStart: ev.charStart,
            charEnd: ev.charEnd ?? ev.charStart,
            quote: ev.quote ?? "",
            quoteSha256: ev.quoteSha256 ?? "",
            docId: ev.docId ?? target.docId ?? "",
            blockId: ev.blockId ?? null,
          };
          const targetPath =
            matchingNode?.path ??
            target.canonicalPath ??
            state.activeNotePath ??
            "";
          set({
            activeCitationSpan: span,
            cursorUtf8Offset: ev.charStart,
            pendingJumpLocation: {
              notePath: targetPath,
              line: 1,
              utf8ByteOffset: ev.charStart,
              matchLength: ev.quote?.length ?? 0,
              seq: ++nextJumpSeq,
            },
          });
        }
      },

      openNewBlankTab: () => {
        const state = get();
        const takenNames = collectBlankTabTakenNames(
          state.explorerSources,
          state.noteBuffersByPath,
          state.workspaceLayout,
        );
        let seq = Math.max(2, state.nextBlankTabSeq);
        while (
          takenNames.has(`untitled-${seq}.md`) ||
          takenNames.has(`tab-notes-${seq}`) ||
          takenNames.has(`note ${seq}`)
        ) {
          seq += 1;
        }
        set({ nextBlankTabSeq: seq + 1 });

        if (state.activeVault !== null) {
          const noteName = `Untitled-${seq}.md`;
          void (async () => {
            const created = await get().createNewNote(noteName);
            const after = get();
            const targetPath = resolveCreatedBlankNotePath(noteName, after);
            if (created && targetPath !== null) {
              const title = targetPath.split(/[\\/]/).pop() ?? noteName;
              after.dockTabIntoWorkspaceLeaf(
                after.workspaceLayout.focusedLeafId,
                {
                  key: `note:${targetPath}`,
                  kind: "notes",
                  title,
                  notePath: targetPath,
                  closable: true,
                },
                "center",
              );
            }
          })();
          return;
        }
        const memoryPath = `memory://Untitled-${seq}.md`;
        const memoryDoc = `# Note ${seq}\n\n`;
        set((prev) => ({
          activeTabId: "notes",
          activeNotePath: memoryPath,
          activeDocumentText: memoryDoc,
          lastSavedDocumentText: memoryDoc,
          noteDirty: false,
          noteBuffersByPath: {
            ...prev.noteBuffersByPath,
            [memoryPath]: {
              text: memoryDoc,
              lastSavedText: memoryDoc,
              dirty: false,
              bufferId: allocateBufferId(),
            },
          },
        }));
        const tab: PanelTabItem = {
          key: `tab-notes-${seq}`,
          kind: "notes",
          title: `Note ${seq}`,
          notePath: memoryPath,
          closable: true,
        };
        get().dockTabIntoWorkspaceLeaf(
          get().workspaceLayout.focusedLeafId,
          tab,
          "center",
        );
      },

      toggleRecoveryBar: (open) => {
        set((prev) => ({
          recoveryBarOpen: open ?? !prev.recoveryBarOpen,
        }));
      },

      focusWorkspaceLeafTab: (leafId, tabKey) => {
        let focusedTab: PanelTabItem | undefined;
        set((prev) => {
          const nextLayout = focusTabInLeaf(
            prev.workspaceLayout,
            leafId,
            tabKey,
          );
          const leaf = findLeafById(nextLayout.root, leafId);
          const active = leaf?.tabs.find((item) => item.key === tabKey);
          focusedTab = active;
          const nextTabId: WorkbenchTabId =
            active !== undefined &&
            (active.kind === "notes" ||
              active.kind === "graph" ||
              active.kind === "reader" ||
              active.kind === "evidence" ||
              active.kind === "agents")
              ? active.kind
              : prev.activeTabId;
          return {
            activeTabId: nextTabId,
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
            readerFullscreen:
              prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
          };
        });
        syncNoteSelectionFromTab(focusedTab);
        if (focusedTab?.kind === "graph") {
          refreshGraphIfNeeded(true);
        }
      },

      closeWorkspaceTabOrLeaf: (leafId, tabKey) => {
        set((prev) => {
          const nextLayout = closeTabOrLeaf(
            prev.workspaceLayout,
            leafId,
            tabKey,
          );
          if (nextLayout === prev.workspaceLayout) {
            return prev;
          }
          return {
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
            readerFullscreen:
              prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
          };
        });
      },

      moveOrSwapWorkspaceLeafTab: (fromLeafId, toLeafId, tabKey) => {
        let movedTab: PanelTabItem | undefined;
        set((prev) => {
          const nextLayout = moveOrSwapTabAcrossLeaves(
            prev.workspaceLayout,
            fromLeafId,
            toLeafId,
            tabKey,
          );
          if (nextLayout === prev.workspaceLayout) {
            return prev;
          }
          const destLeaf = findLeafById(nextLayout.root, toLeafId);
          movedTab = destLeaf?.tabs.find(
            (item) => item.key === destLeaf.activeTabKey,
          );
          const nextActiveTabId: WorkbenchTabId =
            movedTab?.kind === "notes" ||
            movedTab?.kind === "graph" ||
            movedTab?.kind === "reader" ||
            movedTab?.kind === "evidence" ||
            movedTab?.kind === "agents"
              ? movedTab.kind
              : prev.activeTabId;
          return {
            activeTabId: nextActiveTabId,
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
            readerFullscreen:
              prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
          };
        });
        syncNoteSelectionFromTab(movedTab);
      },

      toggleWorkspaceZoomLeaf: (leafId) => {
        set((prev) => {
          const nextLayout = toggleZoomLeaf(prev.workspaceLayout, leafId);
          if (nextLayout === prev.workspaceLayout) {
            return prev;
          }
          return {
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          };
        });
      },

      popOutWorkspaceTab: async (leafId, tabKey) => {
        const current = get();
        const leaf = findLeafById(current.workspaceLayout.root, leafId);
        if (leaf === null) {
          return;
        }
        const targetTab =
          tabKey !== undefined
            ? leaf.tabs.find((item) => item.key === tabKey)
            : (leaf.tabs.find((item) => item.key === leaf.activeTabKey) ??
              leaf.tabs[0]);
        if (targetTab === undefined) {
          return;
        }

        let windowId: string | undefined;
        let nativeWindowed = false;
        const bridge = getKveriaBridge();
        if (bridge?.popoutPanel !== undefined) {
          try {
            const res = await bridge.popoutPanel({
              panel: targetTab.kind,
              title: targetTab.title,
              ...(targetTab.notePath !== undefined
                ? { notePath: targetTab.notePath }
                : {}),
              ...(targetTab.agentSessionId !== undefined
                ? { agentSessionId: targetTab.agentSessionId }
                : {}),
              width: 760,
              height: 560,
            });
            windowId = res.windowId;
            nativeWindowed = res.nativeWindowed;
          } catch {
            nativeWindowed = false;
          }
        }

        set((prev) => {
          const nextLayout = popOutTabToFloating(
            prev.workspaceLayout,
            leafId,
            targetTab.key,
            {
              ...(windowId !== undefined ? { windowId } : {}),
              nativeWindowed,
            },
          );
          if (nextLayout === prev.workspaceLayout) {
            return prev;
          }
          return {
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
            readerFullscreen:
              prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
          };
        });
      },

      dockFloatingWorkspacePanelBack: (
        floatingId,
        targetLeafId,
        zone = "center",
        fallbackTab,
      ) => {
        let dockedTab: PanelTabItem | undefined;
        set((prev) => {
          const existingFloating = prev.workspaceLayout.floatingPanels.find(
            (item) => item.id === floatingId,
          );
          if (existingFloating !== undefined) {
            dockedTab = existingFloating.tab;
            const nextLayout = dockFloatingPanelBack(
              prev.workspaceLayout,
              floatingId,
              targetLeafId,
              zone,
            );
            if (nextLayout === prev.workspaceLayout) {
              return prev;
            }
            return {
              workspaceLayout: nextLayout,
              layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
            };
          }
          if (fallbackTab !== undefined) {
            dockedTab = fallbackTab;
            const resolvedTarget =
              targetLeafId ?? prev.workspaceLayout.focusedLeafId;
            const nextLayout = dockTabIntoLeaf(
              prev.workspaceLayout,
              resolvedTarget,
              fallbackTab,
              zone,
            );
            if (nextLayout === prev.workspaceLayout) {
              return prev;
            }
            return {
              workspaceLayout: nextLayout,
              layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
            };
          }
          return prev;
        });
        syncNoteSelectionFromTab(dockedTab);
      },

      dismissFloatingWorkspacePanel: (floatingId) => {
        set((prev) => {
          const remaining = prev.workspaceLayout.floatingPanels.filter(
            (item) => item.id !== floatingId,
          );
          if (remaining.length === prev.workspaceLayout.floatingPanels.length) {
            return prev;
          }
          const nextLayout: WorkspaceLayoutState = {
            ...prev.workspaceLayout,
            floatingPanels: remaining,
          };
          return {
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          };
        });
      },

      updateFloatingWorkspacePanelBounds: (floatingId, bounds) => {
        set((prev) => {
          const nextLayout = updateFloatingPanelBounds(
            prev.workspaceLayout,
            floatingId,
            bounds,
          );
          if (nextLayout === prev.workspaceLayout) {
            return prev;
          }
          return {
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          };
        });
      },

      toggleWorkspaceScratchpad: (open) => {
        set((prev) => {
          const nextLayout = toggleScratchpad(prev.workspaceLayout, open);
          return {
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          };
        });
      },

      selectWorkspaceScratchpadTab: (tabKey) => {
        set((prev) => {
          if (
            !prev.workspaceLayout.scratchpadTabs.some(
              (item) => item.key === tabKey,
            )
          ) {
            return prev;
          }
          const nextLayout: WorkspaceLayoutState = {
            ...prev.workspaceLayout,
            activeScratchpadTabKey: tabKey,
          };
          return {
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          };
        });
      },

      sendWorkspaceTabToScratchpad: (leafId, tabKey) => {
        set((prev) => {
          const nextLayout = sendTabToScratchpad(
            prev.workspaceLayout,
            leafId,
            tabKey,
          );
          if (nextLayout === prev.workspaceLayout) {
            return prev;
          }
          return {
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
            readerFullscreen:
              prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
          };
        });
      },

      recallWorkspaceScratchpadTab: (tabKey, targetLeafId, zone = "center") => {
        let recalledTab: PanelTabItem | undefined;
        set((prev) => {
          recalledTab = prev.workspaceLayout.scratchpadTabs.find(
            (item) => item.key === tabKey,
          );
          const nextLayout = recallFromScratchpad(
            prev.workspaceLayout,
            tabKey,
            targetLeafId,
            zone,
          );
          if (nextLayout === prev.workspaceLayout) {
            return prev;
          }
          return {
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
            readerFullscreen:
              prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
          };
        });
        syncNoteSelectionFromTab(recalledTab);
      },

      undoWorkspaceLayout: () => {
        set((prev) => {
          const nextHistory = undoLayoutSnapshot(prev.layoutHistory);
          if (nextHistory === prev.layoutHistory) {
            return prev;
          }
          return {
            workspaceLayout: nextHistory.present,
            layoutHistory: nextHistory,
            readerFullscreen:
              prev.readerFullscreen &&
              isFocusedActiveReaderTab(nextHistory.present),
          };
        });
      },

      redoWorkspaceLayout: () => {
        set((prev) => {
          const nextHistory = redoLayoutSnapshot(prev.layoutHistory);
          if (nextHistory === prev.layoutHistory) {
            return prev;
          }
          return {
            workspaceLayout: nextHistory.present,
            layoutHistory: nextHistory,
            readerFullscreen:
              prev.readerFullscreen &&
              isFocusedActiveReaderTab(nextHistory.present),
          };
        });
      },

      resetWorkspaceLayout: () => {
        set((prev) => {
          const nextLayout = ensurePanelVisible(
            createDefaultWorkspaceLayout(),
            prev.activeTabId,
          );
          return {
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
            readerFullscreen:
              prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
          };
        });
      },

      updateKeymapOverrides: async (overrides) => {
        const state = get();
        const resolved = resolveKeybindings(overrides);
        const conflicts = detectKeybindingConflicts(resolved);
        set({
          keymapOverrides: overrides,
          ...(state.profile !== null
            ? { profile: { ...state.profile, keymapOverrides: overrides } }
            : {}),
        });
        if (conflicts.length > 0) {
          return false;
        }
        const bridge = getKveriaBridge();
        if (bridge?.updateProfile !== undefined && state.profile !== null) {
          try {
            await bridge.updateProfile({ keymapOverrides: overrides });
          } catch {
            return false;
          }
        }
        return true;
      },

      setHardwareAcceleration: async (enabled) => {
        const state = get();
        set({
          hardwareAcceleration: enabled,
          hardwareAccelerationRestartRequired: true,
          ...(state.profile !== null
            ? { profile: { ...state.profile, hardwareAcceleration: enabled } }
            : {}),
        });
        const bridge = getKveriaBridge();
        if (bridge?.updateProfile !== undefined && state.profile !== null) {
          try {
            await bridge.updateProfile({ hardwareAcceleration: enabled });
          } catch {
            // Preserve local toggle state cleanly.
          }
        }
      },

      setOnboardingStep: (step) => {
        set({ onboardingStep: step });
      },

      setOnboardingSelectedVaultDir: (dir) => {
        set({ onboardingSelectedVaultDir: dir });
      },

      browseOnboardingVaultFolder: async () => {
        const bridge = getKveriaBridge();
        if (bridge?.openDialogPath === undefined) {
          return null;
        }
        try {
          const picked = await bridge.openDialogPath({ mode: "open-folder" });
          if (picked.canceled || picked.filePaths.length === 0) {
            return null;
          }
          const chosen = picked.filePaths[0] ?? null;
          if (chosen !== null) {
            set({ onboardingSelectedVaultDir: chosen });
          }
          return chosen;
        } catch {
          return null;
        }
      },

      completeOnboarding: ({ createQuickstart, vaultRootUri }) => {
        const state = get();
        const profile = createDefaultProfile({
          locale: state.locale,
          theme: state.theme,
          avatar: state.avatar,
        });
        const chosenRoot =
          vaultRootUri ??
          state.onboardingSelectedVaultDir ??
          "$KVERIA_VAULT_PATH/quickstart";
        const activeVault = createQuickstart
          ? createQuickstartVaultManifest("Quickstart Vault", chosenRoot)
          : null;
        const seeded = createQuickstart
          ? createInitialVaultData(chosenRoot, state.activeDocumentText)
          : null;
        set({
          isFirstLaunch: false,
          onboardingStep: "finish",
          profile,
          activeVault,
          ...(seeded !== null
            ? {
                explorerSources:
                  initial.explorerSources ?? seeded.explorerSources,
                evidenceCards: initial.evidenceCards ?? seeded.evidenceCards,
                groundedCardCount:
                  initial.groundedCardCount ?? seeded.groundedCardCount,
              }
            : {}),
        });

        const bridge = getKveriaBridge();
        if (bridge?.completeOnboarding !== undefined) {
          const customRoot =
            vaultRootUri ?? state.onboardingSelectedVaultDir ?? undefined;
          void bridge
            .completeOnboarding({
              locale: state.locale,
              theme: state.theme,
              createQuickstart,
              avatar: state.avatar,
              ...(customRoot !== undefined ? { vaultRootUri: customRoot } : {}),
            })
            .then(async (result) => {
              const normalized = normalizeProfileConfig(result.profile);
              set({
                profile: normalized,
                profileDir: `${result.paths.profilesDir}/${normalized.id}`,
                ...(result.quickstartVault !== null
                  ? {
                      activeVault: result.quickstartVault,
                      ...clearedGraphState(),
                    }
                  : {}),
              });
              if (result.quickstartVault !== null) {
                await syncVaultTreeFromBridge(
                  bridge,
                  result.quickstartVault.id,
                );
                if (get().activeTabId === "graph") {
                  refreshGraphIfNeeded(false);
                }
              }
              if (
                bridge.listPlugins !== undefined ||
                bridge.getActivePluginContributions !== undefined
              ) {
                await get().refreshPluginsFromBridge();
              }
            })
            .catch(() => undefined);
        }
      },

      setActiveTab: (tab) => {
        set((prev) => {
          const nextLayout = ensurePanelVisible(prev.workspaceLayout, tab);
          return {
            activeTabId: tab,
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
            readerFullscreen:
              prev.readerFullscreen &&
              tab === "reader" &&
              isFocusedActiveReaderTab(nextLayout),
          };
        });
        if (tab === "graph") {
          refreshGraphIfNeeded(true);
        }
      },

      setNoteBufferText: (notePath, text) => {
        set((prev) => {
          const resolvedPath = notePath ?? prev.activeNotePath;
          const matchingNode =
            resolvedPath !== null
              ? findNodeByPathInTree(prev.explorerSources, resolvedPath)
              : null;
          const targetNodeId =
            matchingNode?.id ??
            (resolvedPath === prev.activeNotePath
              ? prev.activeExplorerNodeId
              : null);

          if (resolvedPath !== null) {
            const existing = prev.noteBuffersByPath[resolvedPath];
            const lastSaved =
              existing?.lastSavedText ??
              (resolvedPath === prev.activeNotePath
                ? prev.lastSavedDocumentText
                : (matchingNode?.documentText ?? text));
            const dirty = text !== lastSaved;
            const isActivePath =
              resolvedPath === prev.activeNotePath || notePath === undefined;
            return {
              noteBuffersByPath: {
                ...prev.noteBuffersByPath,
                [resolvedPath]: {
                  text,
                  lastSavedText: lastSaved,
                  dirty,
                  bufferId: existing?.bufferId ?? allocateBufferId(),
                  ...(existing?.lastSavedSha256 !== undefined
                    ? { lastSavedSha256: existing.lastSavedSha256 }
                    : {}),
                  ...(existing?.externalConflict !== undefined
                    ? { externalConflict: existing.externalConflict }
                    : {}),
                  ...(existing?.deletedOnDisk !== undefined
                    ? { deletedOnDisk: existing.deletedOnDisk }
                    : {}),
                },
              },
              ...(isActivePath
                ? {
                    activeNotePath: resolvedPath,
                    activeDocumentText: text,
                    lastSavedDocumentText: lastSaved,
                    noteDirty: dirty,
                    noteSaveNotice: null,
                    pendingJumpLocation: null,
                  }
                : {}),
              ...(targetNodeId !== null
                ? {
                    explorerSources: updateNodeTextInTree(
                      prev.explorerSources,
                      targetNodeId,
                      text,
                    ),
                  }
                : {}),
            };
          }

          return {
            activeDocumentText: text,
            noteDirty: text !== prev.lastSavedDocumentText,
            noteSaveNotice: null,
            pendingJumpLocation: null,
            ...(prev.activeExplorerNodeId !== null
              ? {
                  explorerSources: updateNodeTextInTree(
                    prev.explorerSources,
                    prev.activeExplorerNodeId,
                    text,
                  ),
                }
              : {}),
          };
        });
      },

      setActiveDocumentText: (text) => {
        get().setNoteBufferText(get().activeNotePath, text);
      },

      loadNotePathIntoBuffer: async (notePath) => {
        const state = get();
        const bridge = getKveriaBridge();
        const matchingNode = findNodeByPathInTree(
          state.explorerSources,
          notePath,
        );
        if (
          bridge?.readNote !== undefined &&
          state.activeVault !== null &&
          notePath.length > 0 &&
          !notePath.startsWith("$KVERIA_VAULT_PATH")
        ) {
          try {
            const res = await bridge.readNote({
              vaultId: state.activeVault.id,
              filePath: notePath,
            });
            set((prev) => {
              const existingByRes = prev.noteBuffersByPath[res.filePath];
              const existingByNote = prev.noteBuffersByPath[notePath];
              if (
                existingByRes?.dirty === true ||
                existingByNote?.dirty === true ||
                existingByRes?.deletedOnDisk === true ||
                existingByNote?.deletedOnDisk === true ||
                existingByRes?.externalConflict !== undefined ||
                existingByNote?.externalConflict !== undefined
              ) {
                return prev;
              }
              const isCurrent =
                prev.activeNotePath === res.filePath ||
                prev.activeNotePath === notePath;
              const matchesPendingJump =
                prev.pendingJumpLocation !== null &&
                (prev.pendingJumpLocation.notePath === res.filePath ||
                  prev.pendingJumpLocation.notePath === notePath);
              const stableBufferId =
                existingByRes?.bufferId ??
                existingByNote?.bufferId ??
                allocateBufferId();
              return {
                noteBuffersByPath: {
                  ...prev.noteBuffersByPath,
                  [notePath]: {
                    text: res.content,
                    lastSavedText: res.content,
                    dirty: false,
                    bufferId: stableBufferId,
                    ...(res.sha256 !== undefined
                      ? { lastSavedSha256: res.sha256 }
                      : {}),
                  },
                  [res.filePath]: {
                    text: res.content,
                    lastSavedText: res.content,
                    dirty: false,
                    bufferId: stableBufferId,
                    ...(res.sha256 !== undefined
                      ? { lastSavedSha256: res.sha256 }
                      : {}),
                  },
                },
                ...(isCurrent
                  ? {
                      activeNotePath: res.filePath,
                      activeDocumentText: res.content,
                      lastSavedDocumentText: res.content,
                      noteDirty: false,
                      ...(prev.activeCitationSpan !== null
                        ? { activeCitationSpan: { ...prev.activeCitationSpan } }
                        : {}),
                    }
                  : {}),
                ...(matchesPendingJump && prev.pendingJumpLocation !== null
                  ? {
                      pendingJumpLocation: {
                        ...prev.pendingJumpLocation,
                        notePath: res.filePath,
                        seq: ++nextJumpSeq,
                      },
                    }
                  : {}),
              };
            });
            return;
          } catch {
            // Keep fallback documentText smoothly when path is virtual or unread.
          }
        }
        if (matchingNode?.documentText !== undefined) {
          const docText = matchingNode.documentText;
          set((prev) => {
            const existing = prev.noteBuffersByPath[notePath];
            if (
              existing?.dirty === true ||
              existing?.deletedOnDisk === true ||
              existing?.externalConflict !== undefined
            ) {
              return prev;
            }
            const isCurrent = prev.activeNotePath === notePath;
            return {
              noteBuffersByPath: {
                ...prev.noteBuffersByPath,
                [notePath]: upsertNoteBufferPreservingSyncMeta(existing, {
                  text: docText,
                  lastSavedText: docText,
                  dirty: false,
                }),
              },
              ...(isCurrent
                ? {
                    activeDocumentText: docText,
                    lastSavedDocumentText: docText,
                    noteDirty: false,
                  }
                : {}),
            };
          });
        }
      },

      saveNoteForPath: async (notePath) => {
        const state = get();
        const targetPath = notePath ?? state.activeNotePath;
        const targetEntry =
          targetPath !== null ? state.noteBuffersByPath[targetPath] : undefined;
        if (
          targetEntry?.externalConflict !== undefined ||
          targetEntry?.deletedOnDisk === true
        ) {
          return false;
        }
        if (targetPath === null) {
          set({ savingNote: true });
          try {
            return await executeNoteSavePass(null);
          } finally {
            updateSavingNoteFromQueues();
          }
        }
        return requestQueuedNoteSave(targetPath);
      },

      saveActiveNote: async () => get().saveNoteForPath(get().activeNotePath),

      dismissNoteSaveNotice: () => {
        set({ noteSaveNotice: null });
      },

      dismissVaultRestoreNotice: () => {
        set({ vaultRestoreNotice: null });
      },

      handleVaultExternalChange: (event) => {
        const run = externalChangeQueue
          .catch(() => undefined)
          .then(async () => {
            const initial = get();
            if (
              initial.activeVault === null ||
              event.vaultId !== initial.activeVault.id
            ) {
              return;
            }
            const vaultId = initial.activeVault.id;
            const bridge = getKveriaBridge();
            const t = getWorkbenchTranslations(initial.locale);

            // 1. Apply reconciled moves/renames first (deduplicated) so oldPath is not treated as deleted.
            const relocations: Array<{
              readonly oldPath: string;
              readonly newPath: string;
              movedAndEdited: boolean;
            }> = [];
            const relocationIndexByPair = new Map<string, number>();
            const relocatedOldPaths = new Set<string>();
            const relocatedNewPaths = new Map<string, boolean>();

            const addRelocation = (
              oldPath: string | null,
              newPath: string | null,
              movedAndEdited: boolean,
            ): void => {
              if (oldPath === null || newPath === null || oldPath === newPath) {
                return;
              }
              const pairKey = `${oldPath}->${newPath}`;
              const existingIdx = relocationIndexByPair.get(pairKey);
              if (existingIdx !== undefined) {
                if (movedAndEdited) {
                  relocations[existingIdx]!.movedAndEdited = true;
                  relocatedNewPaths.set(newPath, true);
                }
                return;
              }
              relocationIndexByPair.set(pairKey, relocations.length);
              relocations.push({ oldPath, newPath, movedAndEdited });
              relocatedOldPaths.add(oldPath);
              relocatedNewPaths.set(newPath, movedAndEdited);
            };

            for (const pair of event.reconcile?.relocated ?? []) {
              const oldPath = resolveVaultExternalPath(
                initial,
                pair.previousSourceRefId ?? pair.sourceRefId,
                pair.oldPath,
              );
              const newPath = resolveVaultExternalPath(
                initial,
                pair.sourceRefId,
                pair.newPath,
              );
              addRelocation(oldPath, newPath, pair.movedAndEdited === true);
            }

            for (const item of event.reconcile?.changes ?? []) {
              if (
                item.action !== "relocated" &&
                item.action !== "moved-and-edited"
              ) {
                continue;
              }
              const oldPath =
                item.oldPath !== undefined
                  ? resolveVaultExternalPath(
                      initial,
                      item.previousSourceRefId ?? item.sourceRefId,
                      item.oldPath,
                    )
                  : resolveVaultExternalPath(
                      initial,
                      item.previousSourceRefId ?? item.sourceRefId,
                      item.previousRelativePath,
                    );
              const newPath =
                item.newPath !== undefined
                  ? resolveVaultExternalPath(
                      initial,
                      item.sourceRefId,
                      item.newPath,
                    )
                  : resolveVaultExternalPath(
                      initial,
                      item.sourceRefId,
                      item.relativePath,
                    );
              addRelocation(
                oldPath,
                newPath,
                item.action === "moved-and-edited",
              );
            }

            if (relocations.length > 0) {
              set((prev) => {
                if (prev.activeVault?.id !== vaultId) {
                  return prev;
                }
                let nextState: WorkbenchState = prev;
                let touchedOpenBuffer = false;
                const openBefore = collectOpenNotePaths(prev);
                for (const rel of relocations) {
                  if (openBefore.has(rel.oldPath)) {
                    touchedOpenBuffer = true;
                  }
                  const remapped = remapRenamedVaultState(
                    nextState,
                    rel.oldPath,
                    rel.newPath,
                    false,
                  );
                  const nextBuffers = { ...remapped.noteBuffersByPath };
                  const movedBuf = nextBuffers[rel.newPath];
                  if (movedBuf?.deletedOnDisk === true) {
                    const { deletedOnDisk: _cleared, ...restBuf } = movedBuf;
                    nextBuffers[rel.newPath] = restBuf;
                  }
                  nextState = {
                    ...nextState,
                    ...remapped,
                    noteBuffersByPath: nextBuffers,
                  };
                }
                return {
                  ...(nextState.activeNotePath !== prev.activeNotePath
                    ? { activeNotePath: nextState.activeNotePath }
                    : {}),
                  ...(nextState.pendingJumpLocation !== prev.pendingJumpLocation
                    ? { pendingJumpLocation: nextState.pendingJumpLocation }
                    : {}),
                  noteBuffersByPath: nextState.noteBuffersByPath,
                  itemCustomizations: nextState.itemCustomizations,
                  fileGroups: nextState.fileGroups,
                  workspaceLayout: nextState.workspaceLayout,
                  layoutHistory: nextState.layoutHistory,
                  ...(nextState.profile !== prev.profile
                    ? { profile: nextState.profile }
                    : {}),
                  ...(touchedOpenBuffer
                    ? { noteSaveNotice: t.externalRelocatedNotice }
                    : {}),
                };
              });
            }

            const afterRelocate = get();
            if (afterRelocate.activeVault?.id !== vaultId) {
              return;
            }
            const openPaths = collectOpenNotePaths(afterRelocate);

            // 2. Identify externally removed files (excluding relocated oldPaths).
            const removedPaths = new Set<string>();
            for (const ev of event.events) {
              if (ev.action === "removed") {
                const resolved = resolveVaultExternalPath(
                  afterRelocate,
                  ev.sourceRefId,
                  ev.canonicalPath,
                );
                if (resolved !== null && !relocatedOldPaths.has(resolved)) {
                  removedPaths.add(resolved);
                }
              }
            }
            for (const item of event.reconcile?.changes ?? []) {
              if (
                item.action === "retracted" ||
                item.action === "missing-pending"
              ) {
                const resolved = resolveVaultExternalPath(
                  afterRelocate,
                  item.sourceRefId,
                  item.relativePath,
                );
                if (resolved !== null && !relocatedOldPaths.has(resolved)) {
                  removedPaths.add(resolved);
                }
              }
            }

            const openRemovedPaths = [...removedPaths].filter((p) =>
              openPaths.has(p),
            );
            if (openRemovedPaths.length > 0) {
              set((prev) => {
                if (prev.activeVault?.id !== vaultId) {
                  return prev;
                }
                const nextBuffers = { ...prev.noteBuffersByPath };
                for (const removedPath of openRemovedPaths) {
                  const existing = nextBuffers[removedPath];
                  const fallbackNode = findNodeByPathInTree(
                    prev.explorerSources,
                    removedPath,
                  );
                  const text =
                    existing?.text ??
                    (prev.activeNotePath === removedPath
                      ? prev.activeDocumentText
                      : (fallbackNode?.documentText ?? ""));
                  const lastSavedText =
                    existing?.lastSavedText ??
                    (prev.activeNotePath === removedPath
                      ? prev.lastSavedDocumentText
                      : text);
                  const {
                    externalConflict: _clearedConflict,
                    ...restExisting
                  } = existing ?? {
                    text,
                    lastSavedText,
                    dirty:
                      prev.activeNotePath === removedPath
                        ? prev.noteDirty
                        : false,
                  };
                  nextBuffers[removedPath] = {
                    ...restExisting,
                    text,
                    lastSavedText,
                    dirty:
                      existing?.dirty ??
                      (prev.activeNotePath === removedPath
                        ? prev.noteDirty
                        : false),
                    bufferId: existing?.bufferId ?? allocateBufferId(),
                    deletedOnDisk: true,
                  };
                }
                return { noteBuffersByPath: nextBuffers };
              });
            }

            // 3. Identify modified / restored / moved-and-edited open buffers.
            const modifiedPaths = new Set<string>();
            for (const ev of event.events) {
              if (ev.action === "modified" || ev.action === "added") {
                const resolved = resolveVaultExternalPath(
                  afterRelocate,
                  ev.sourceRefId,
                  ev.canonicalPath,
                );
                if (
                  resolved !== null &&
                  !removedPaths.has(resolved) &&
                  !relocatedOldPaths.has(resolved)
                ) {
                  modifiedPaths.add(resolved);
                }
              }
            }
            for (const item of event.reconcile?.changes ?? []) {
              if (
                item.action === "edited" ||
                item.action === "restored" ||
                item.action === "moved-and-edited" ||
                item.action === "relocated"
              ) {
                const resolved = resolveVaultExternalPath(
                  afterRelocate,
                  item.sourceRefId,
                  item.relativePath,
                );
                if (resolved !== null && !removedPaths.has(resolved)) {
                  modifiedPaths.add(resolved);
                }
              }
            }

            for (const modPath of modifiedPaths) {
              if (!openPaths.has(modPath)) {
                continue;
              }
              const currentState = get();
              if (currentState.activeVault?.id !== vaultId) {
                return;
              }
              const currentBuf = currentState.noteBuffersByPath[modPath];
              const isCurrentlyDirty =
                currentBuf !== undefined
                  ? currentBuf.dirty
                  : currentState.activeNotePath === modPath
                    ? currentState.noteDirty
                    : false;

              if (bridge?.readNote !== undefined) {
                try {
                  const readRes = await bridge.readNote({
                    vaultId,
                    filePath: modPath,
                  });
                  set((prev) => {
                    if (prev.activeVault?.id !== vaultId) {
                      return prev;
                    }
                    const latestBuf = prev.noteBuffersByPath[modPath];
                    const latestDirty =
                      latestBuf !== undefined
                        ? latestBuf.dirty
                        : prev.activeNotePath === modPath
                          ? prev.noteDirty
                          : false;

                    if (!latestDirty) {
                      const isUnchangedEcho =
                        latestBuf !== undefined &&
                        latestBuf.deletedOnDisk !== true &&
                        latestBuf.externalConflict === undefined &&
                        readRes.content === latestBuf.text &&
                        readRes.sha256 === latestBuf.lastSavedSha256;
                      if (isUnchangedEcho) {
                        return prev;
                      }
                      const stableId =
                        latestBuf?.bufferId ?? allocateBufferId();
                      const nextEntry: NoteBufferEntry = {
                        text: readRes.content,
                        lastSavedText: readRes.content,
                        dirty: false,
                        bufferId: stableId,
                        ...(readRes.sha256 !== undefined
                          ? { lastSavedSha256: readRes.sha256 }
                          : {}),
                      };
                      const nextBuffers = {
                        ...prev.noteBuffersByPath,
                        [modPath]: nextEntry,
                        ...(readRes.filePath !== modPath
                          ? { [readRes.filePath]: nextEntry }
                          : {}),
                      };
                      const isActive =
                        prev.activeNotePath === modPath ||
                        prev.activeNotePath === readRes.filePath;
                      const matchingNode = findNodeByPathInTree(
                        prev.explorerSources,
                        modPath,
                      );
                      const wasPureRelocation =
                        relocatedNewPaths.get(modPath) === false &&
                        latestBuf?.lastSavedSha256 !== undefined &&
                        readRes.sha256 === latestBuf.lastSavedSha256;
                      return {
                        noteBuffersByPath: nextBuffers,
                        recoveryError: null,
                        ...(isActive
                          ? {
                              activeDocumentText: readRes.content,
                              lastSavedDocumentText: readRes.content,
                              noteDirty: false,
                            }
                          : {}),
                        ...(matchingNode !== null
                          ? {
                              explorerSources: updateNodeTextInTree(
                                prev.explorerSources,
                                matchingNode.id,
                                readRes.content,
                              ),
                            }
                          : {}),
                        noteSaveNotice: wasPureRelocation
                          ? t.externalRelocatedNotice
                          : t.externalReloadNotice,
                      };
                    }

                    if (
                      readRes.sha256 !== undefined &&
                      latestBuf?.lastSavedSha256 !== undefined &&
                      readRes.sha256 === latestBuf.lastSavedSha256
                    ) {
                      if (latestBuf.deletedOnDisk === true) {
                        const { deletedOnDisk: _cleared, ...rest } = latestBuf;
                        return {
                          noteBuffersByPath: {
                            ...prev.noteBuffersByPath,
                            [modPath]: rest,
                          },
                        };
                      }
                      return prev;
                    }

                    const baseText =
                      latestBuf?.text ??
                      (prev.activeNotePath === modPath
                        ? prev.activeDocumentText
                        : "");
                    const baseSaved =
                      latestBuf?.lastSavedText ??
                      (prev.activeNotePath === modPath
                        ? prev.lastSavedDocumentText
                        : baseText);
                    const { deletedOnDisk: _clearedDeleted, ...restLatest } =
                      latestBuf ?? {
                        text: baseText,
                        lastSavedText: baseSaved,
                        dirty: true,
                      };
                    return {
                      noteBuffersByPath: {
                        ...prev.noteBuffersByPath,
                        [modPath]: {
                          ...restLatest,
                          text: baseText,
                          lastSavedText: baseSaved,
                          dirty: true,
                          bufferId: latestBuf?.bufferId ?? allocateBufferId(),
                          externalConflict: {
                            detectedAt: new Date().toISOString(),
                            source: "external-change",
                            diskExists: true,
                            diskSha256: readRes.sha256 ?? null,
                            diskText: readRes.content,
                            showDiff:
                              latestBuf?.externalConflict?.showDiff ?? false,
                          },
                        },
                      },
                    };
                  });
                } catch (readErr: unknown) {
                  if (isFileMissingError(readErr)) {
                    set((prev) => {
                      if (prev.activeVault?.id !== vaultId) {
                        return prev;
                      }
                      const latestBuf = prev.noteBuffersByPath[modPath];
                      const fallbackText =
                        latestBuf?.text ??
                        (prev.activeNotePath === modPath
                          ? prev.activeDocumentText
                          : "");
                      const fallbackSaved =
                        latestBuf?.lastSavedText ?? fallbackText;
                      const { externalConflict: _clearedConflict, ...rest } =
                        latestBuf ?? {
                          text: fallbackText,
                          lastSavedText: fallbackSaved,
                          dirty: isCurrentlyDirty,
                        };
                      return {
                        noteBuffersByPath: {
                          ...prev.noteBuffersByPath,
                          [modPath]: {
                            ...rest,
                            text: fallbackText,
                            lastSavedText: fallbackSaved,
                            dirty: latestBuf?.dirty ?? isCurrentlyDirty,
                            bufferId: latestBuf?.bufferId ?? allocateBufferId(),
                            deletedOnDisk: true,
                          },
                        },
                      };
                    });
                  }
                }
              } else if (isCurrentlyDirty) {
                set((prev) => {
                  if (prev.activeVault?.id !== vaultId) {
                    return prev;
                  }
                  const latestBuf = prev.noteBuffersByPath[modPath];
                  const fallbackText =
                    latestBuf?.text ??
                    (prev.activeNotePath === modPath
                      ? prev.activeDocumentText
                      : "");
                  const fallbackSaved =
                    latestBuf?.lastSavedText ?? fallbackText;
                  return {
                    noteBuffersByPath: {
                      ...prev.noteBuffersByPath,
                      [modPath]: {
                        ...(latestBuf ?? {
                          text: fallbackText,
                          lastSavedText: fallbackSaved,
                          dirty: true,
                        }),
                        bufferId: latestBuf?.bufferId ?? allocateBufferId(),
                        externalConflict: {
                          detectedAt: new Date().toISOString(),
                          source: "external-change",
                          diskExists: true,
                          diskSha256: null,
                          diskText: null,
                          showDiff:
                            latestBuf?.externalConflict?.showDiff ?? false,
                        },
                      },
                    },
                  };
                });
              }
            }

            if (get().activeVault?.id !== vaultId) {
              return;
            }

            // 4. Refresh Vault Explorer tree without clobbering open/dirty/deleted buffers.
            if (bridge?.scanVaultTree !== undefined) {
              try {
                await refreshExplorerTreeNonDestructive(bridge, vaultId);
              } catch {
                // Keep current explorer tree when transient scan fails.
              }
            }

            if (
              get().activeVault?.id === vaultId &&
              (get().graphProjection !== null || get().activeTabId === "graph")
            ) {
              void get().projectVaultGraph();
            }
          });
        externalChangeQueue = run;
        return run;
      },

      toggleNoteConflictDiff: async (notePath) => {
        const state = get();
        const existing = state.noteBuffersByPath[notePath];
        if (existing?.externalConflict === undefined) {
          return;
        }
        const nextShowDiff = !existing.externalConflict.showDiff;
        let nextDiskText = existing.externalConflict.diskText;
        let nextDiskSha = existing.externalConflict.diskSha256;

        const bridge = getKveriaBridge();
        if (
          nextShowDiff &&
          nextDiskText === null &&
          bridge?.readNote !== undefined &&
          state.activeVault !== null
        ) {
          try {
            const readRes = await bridge.readNote({
              vaultId: state.activeVault.id,
              filePath: notePath,
            });
            nextDiskText = readRes.content;
            nextDiskSha = readRes.sha256 ?? nextDiskSha;
          } catch {
            // Leave diskText null if disk read fails.
          }
        }

        set((prev) => {
          const latest = prev.noteBuffersByPath[notePath];
          if (latest?.externalConflict === undefined) {
            return prev;
          }
          return {
            noteBuffersByPath: {
              ...prev.noteBuffersByPath,
              [notePath]: {
                ...latest,
                externalConflict: {
                  ...latest.externalConflict,
                  diskText: nextDiskText,
                  diskSha256: nextDiskSha,
                  showDiff: nextShowDiff,
                },
              },
            },
          };
        });
      },

      resolveNoteConflictReloadFromDisk: async (notePath) => {
        const state = get();
        const existing = state.noteBuffersByPath[notePath];
        const bridge = getKveriaBridge();
        let nextText = existing?.externalConflict?.diskText ?? null;
        let nextSha = existing?.externalConflict?.diskSha256 ?? undefined;

        if (bridge?.readNote !== undefined && state.activeVault !== null) {
          try {
            const readRes = await bridge.readNote({
              vaultId: state.activeVault.id,
              filePath: notePath,
            });
            nextText = readRes.content;
            nextSha = readRes.sha256 ?? nextSha;
          } catch (err: unknown) {
            if (isFileMissingError(err)) {
              set((prev) => {
                const latest = prev.noteBuffersByPath[notePath];
                if (latest === undefined) {
                  return prev;
                }
                const { externalConflict: _clearedConflict, ...rest } = latest;
                return {
                  recoveryError: null,
                  noteBuffersByPath: {
                    ...prev.noteBuffersByPath,
                    [notePath]: {
                      ...rest,
                      deletedOnDisk: true,
                    },
                  },
                };
              });
              return false;
            }
            set({
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
            });
            return false;
          }
        }

        if (nextText === null) {
          return false;
        }

        const resolvedText = nextText;
        set((prev) => {
          const latest = prev.noteBuffersByPath[notePath];
          const t = getWorkbenchTranslations(prev.locale);
          const matchingNode = findNodeByPathInTree(
            prev.explorerSources,
            notePath,
          );
          const isActive = prev.activeNotePath === notePath;
          return {
            recoveryError: null,
            noteSaveNotice: t.externalConflictReloadedNotice,
            noteBuffersByPath: {
              ...prev.noteBuffersByPath,
              [notePath]: {
                text: resolvedText,
                lastSavedText: resolvedText,
                dirty: false,
                bufferId: latest?.bufferId ?? allocateBufferId(),
                ...(nextSha !== undefined ? { lastSavedSha256: nextSha } : {}),
              },
            },
            ...(isActive
              ? {
                  activeDocumentText: resolvedText,
                  lastSavedDocumentText: resolvedText,
                  noteDirty: false,
                }
              : {}),
            ...(matchingNode !== null
              ? {
                  explorerSources: updateNodeTextInTree(
                    prev.explorerSources,
                    matchingNode.id,
                    resolvedText,
                  ),
                }
              : {}),
          };
        });
        return true;
      },

      resolveNoteConflictOverwriteDisk: async (notePath) => {
        const state = get();
        const existing = state.noteBuffersByPath[notePath];
        if (existing === undefined) {
          return false;
        }
        const contentToSave = existing.text;
        const expectedSha256 =
          existing.externalConflict?.diskSha256 ?? undefined;
        const bridge = getKveriaBridge();

        set({ savingNote: true });
        if (bridge?.saveNote !== undefined && state.activeVault !== null) {
          try {
            const saveRes = await bridge.saveNote({
              vaultId: state.activeVault.id,
              filePath: notePath,
              content: contentToSave,
              ...(expectedSha256 !== null && expectedSha256 !== undefined
                ? { expectedSha256 }
                : {}),
              reconcile: true,
            });
            if (saveRes?.conflict === true || saveRes?.ok === false) {
              if (
                saveRes.diskExists === false ||
                saveRes.reason === "file_missing"
              ) {
                set((prev) => {
                  const latest = prev.noteBuffersByPath[notePath] ?? existing;
                  const { externalConflict: _clearedConflict, ...rest } =
                    latest;
                  return {
                    savingNote: false,
                    recoveryError: sanitizeUserErrorMessage(
                      { code: saveRes.code ?? "SAVE_CONFLICT" },
                      prev.locale,
                    ),
                    noteBuffersByPath: {
                      ...prev.noteBuffersByPath,
                      [notePath]: {
                        ...rest,
                        deletedOnDisk: true,
                      },
                    },
                  };
                });
                return false;
              }
              let diskContent: string | null =
                existing.externalConflict?.diskText ?? null;
              let diskSha256: string | null =
                saveRes.currentSha256 ?? expectedSha256 ?? null;
              if (bridge.readNote !== undefined) {
                try {
                  const freshRead = await bridge.readNote({
                    vaultId: state.activeVault.id,
                    filePath: notePath,
                  });
                  diskContent = freshRead.content;
                  diskSha256 = freshRead.sha256 ?? diskSha256;
                } catch {
                  // Keep fallback diskSha256 if read fails.
                }
              }
              set((prev) => {
                const latest = prev.noteBuffersByPath[notePath] ?? existing;
                return {
                  savingNote: false,
                  recoveryError: sanitizeUserErrorMessage(
                    { code: saveRes.code ?? "SAVE_CONFLICT" },
                    prev.locale,
                  ),
                  noteBuffersByPath: {
                    ...prev.noteBuffersByPath,
                    [notePath]: {
                      ...latest,
                      externalConflict: {
                        detectedAt: new Date().toISOString(),
                        source: "save-conflict",
                        diskExists: true,
                        diskSha256,
                        diskText: diskContent,
                        showDiff: latest.externalConflict?.showDiff ?? false,
                      },
                    },
                  },
                };
              });
              return false;
            }

            const nextSha256 = saveRes.sha256;
            set((prev) => {
              const t = getWorkbenchTranslations(prev.locale);
              const matchingNode = findNodeByPathInTree(
                prev.explorerSources,
                notePath,
              );
              return {
                savingNote: false,
                recoveryError: null,
                noteSaveNotice: t.headerSavedBadge,
                noteBuffersByPath: {
                  ...prev.noteBuffersByPath,
                  [notePath]: {
                    text: contentToSave,
                    lastSavedText: contentToSave,
                    dirty: false,
                    bufferId: existing.bufferId ?? allocateBufferId(),
                    ...(nextSha256 !== undefined
                      ? { lastSavedSha256: nextSha256 }
                      : {}),
                  },
                },
                ...(prev.activeNotePath === notePath
                  ? {
                      activeDocumentText: contentToSave,
                      lastSavedDocumentText: contentToSave,
                      noteDirty: false,
                    }
                  : {}),
                ...(matchingNode !== null
                  ? {
                      explorerSources: updateNodeTextInTree(
                        prev.explorerSources,
                        matchingNode.id,
                        contentToSave,
                      ),
                    }
                  : {}),
              };
            });
            return true;
          } catch (err: unknown) {
            set({
              savingNote: false,
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
            });
            return false;
          }
        }

        set((prev) => {
          const t = getWorkbenchTranslations(prev.locale);
          return {
            savingNote: false,
            recoveryError: null,
            noteSaveNotice: t.headerSavedBadge,
            noteBuffersByPath: {
              ...prev.noteBuffersByPath,
              [notePath]: {
                text: contentToSave,
                lastSavedText: contentToSave,
                dirty: false,
                bufferId: existing.bufferId ?? allocateBufferId(),
              },
            },
            ...(prev.activeNotePath === notePath
              ? {
                  activeDocumentText: contentToSave,
                  lastSavedDocumentText: contentToSave,
                  noteDirty: false,
                }
              : {}),
          };
        });
        return true;
      },

      resolveNoteConflictSaveAsCopy: async (notePath) => {
        const state = get();
        const existing = state.noteBuffersByPath[notePath];
        if (existing === undefined || state.activeVault === null) {
          return false;
        }
        const copyFileName = buildConflictCopyFileName(notePath);
        const matchingNode = findNodeByPathInTree(
          state.explorerSources,
          notePath,
        );
        const sourceObj =
          matchingNode !== null
            ? state.activeVault.sources.find(
                (src) => src.id === matchingNode.sourceRefId,
              )
            : undefined;
        const isReadOnlySource =
          matchingNode?.access === "read-only" ||
          (sourceObj !== undefined &&
            getSourceRefAccess(sourceObj) === "read-only");
        const parentDir = getPosixDirname(notePath);
        const bridge = getKveriaBridge();

        if (bridge?.createNote !== undefined) {
          try {
            const createRes = await bridge.createNote({
              vaultId: state.activeVault.id,
              ...(!isReadOnlySource && parentDir.length > 0
                ? { parentDir }
                : {}),
              ...(!isReadOnlySource && matchingNode?.sourceRefId !== undefined
                ? { sourceRefId: matchingNode.sourceRefId }
                : {}),
              activePath: notePath,
              ...(matchingNode?.sourceRefId !== undefined
                ? { activeSourceRefId: matchingNode.sourceRefId }
                : {}),
              viewKind: "tree",
              placement: "active-folder",
              fileName: copyFileName,
              content: existing.text,
              autoRenameOnCollision: true,
              ...(!isStandardNoteExtension(copyFileName)
                ? { genericFile: true }
                : {}),
            });

            let copySha256: string | undefined;
            if (bridge.readNote !== undefined) {
              try {
                const copyRead = await bridge.readNote({
                  vaultId: state.activeVault.id,
                  filePath: createRes.filePath,
                });
                copySha256 = copyRead.sha256;
              } catch {
                // Continue cleanly without SHA if immediate read fails.
              }
            }

            if (bridge.scanVaultTree !== undefined) {
              try {
                await refreshExplorerTreeNonDestructive(
                  bridge,
                  state.activeVault.id,
                );
              } catch {
                // Keep existing tree on transient scan failure.
              }
            }

            let diskText = existing.externalConflict?.diskText ?? null;
            let diskSha256 = existing.externalConflict?.diskSha256 ?? null;
            let diskDeleted = false;
            if (diskText === null && bridge.readNote !== undefined) {
              try {
                const origRead = await bridge.readNote({
                  vaultId: state.activeVault.id,
                  filePath: notePath,
                });
                diskText = origRead.content;
                diskSha256 = origRead.sha256 ?? diskSha256;
              } catch (readErr: unknown) {
                if (isFileMissingError(readErr)) {
                  diskDeleted = true;
                }
              }
            }

            set((prev) => {
              const t = getWorkbenchTranslations(prev.locale);
              const nextBuffers = { ...prev.noteBuffersByPath };
              if (diskText !== null) {
                nextBuffers[notePath] = {
                  text: diskText,
                  lastSavedText: diskText,
                  dirty: false,
                  bufferId: existing.bufferId ?? allocateBufferId(),
                  ...(diskSha256 !== null
                    ? { lastSavedSha256: diskSha256 }
                    : {}),
                };
              } else if (diskDeleted) {
                const { externalConflict: _clearedConflict, ...restOrig } =
                  existing;
                nextBuffers[notePath] = {
                  ...restOrig,
                  deletedOnDisk: true,
                };
              } else {
                const { externalConflict: _clearedConflict, ...restOrig } =
                  existing;
                nextBuffers[notePath] = {
                  ...restOrig,
                  lastSavedText: existing.lastSavedText,
                  dirty: existing.text !== existing.lastSavedText,
                };
              }

              nextBuffers[createRes.filePath] = {
                text: existing.text,
                lastSavedText: existing.text,
                dirty: false,
                bufferId: allocateBufferId(),
                ...(copySha256 !== undefined
                  ? { lastSavedSha256: copySha256 }
                  : {}),
              };

              const copyTitle =
                createRes.filePath.split(/[\\/]/).pop() ?? copyFileName;
              const nextLayout = dockTabIntoLeaf(
                prev.workspaceLayout,
                prev.workspaceLayout.focusedLeafId,
                {
                  key: `note:${createRes.filePath}`,
                  kind: "notes",
                  title: copyTitle,
                  notePath: createRes.filePath,
                  closable: true,
                },
                "center",
              );

              const copyNode = findNodeByPathInTree(
                prev.explorerSources,
                createRes.filePath,
              );

              return {
                recoveryError: null,
                noteSaveNotice: `${t.externalConflictSavedCopyNotice}: ${copyTitle}`,
                activeTabId: "notes",
                activeNotePath: createRes.filePath,
                activeDocumentText: existing.text,
                lastSavedDocumentText: existing.text,
                noteDirty: false,
                ...(copyNode !== null
                  ? { activeExplorerNodeId: copyNode.id }
                  : {}),
                noteBuffersByPath: nextBuffers,
                workspaceLayout: nextLayout,
                layoutHistory: pushLayoutSnapshot(
                  prev.layoutHistory,
                  nextLayout,
                ),
              };
            });
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
            });
            return false;
          }
        }

        // In-memory / mock-bridge fallback for unit tests without bridge.createNote.
        const copyPath =
          parentDir.length > 0 ? `${parentDir}/${copyFileName}` : copyFileName;
        const diskText = existing.externalConflict?.diskText ?? null;
        const diskSha256 = existing.externalConflict?.diskSha256 ?? null;
        set((prev) => {
          const t = getWorkbenchTranslations(prev.locale);
          const nextBuffers = { ...prev.noteBuffersByPath };
          if (diskText !== null) {
            nextBuffers[notePath] = {
              text: diskText,
              lastSavedText: diskText,
              dirty: false,
              bufferId: existing.bufferId ?? allocateBufferId(),
              ...(diskSha256 !== null ? { lastSavedSha256: diskSha256 } : {}),
            };
          } else {
            const { externalConflict: _clearedConflict, ...restOrig } =
              existing;
            nextBuffers[notePath] = {
              ...restOrig,
              dirty: false,
              lastSavedText: existing.text,
            };
          }
          nextBuffers[copyPath] = {
            text: existing.text,
            lastSavedText: existing.text,
            dirty: false,
            bufferId: allocateBufferId(),
          };
          const copyTitle = copyPath.split(/[\\/]/).pop() ?? copyFileName;
          const nextLayout = dockTabIntoLeaf(
            prev.workspaceLayout,
            prev.workspaceLayout.focusedLeafId,
            {
              key: `note:${copyPath}`,
              kind: "notes",
              title: copyTitle,
              notePath: copyPath,
              closable: true,
            },
            "center",
          );
          return {
            recoveryError: null,
            noteSaveNotice: `${t.externalConflictSavedCopyNotice}: ${copyTitle}`,
            activeTabId: "notes",
            activeNotePath: copyPath,
            activeDocumentText: existing.text,
            lastSavedDocumentText: existing.text,
            noteDirty: false,
            noteBuffersByPath: nextBuffers,
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          };
        });
        return true;
      },

      saveDeletedNoteBackToDisk: async (notePath) => {
        const state = get();
        const existing = state.noteBuffersByPath[notePath];
        if (existing === undefined || state.activeVault === null) {
          return false;
        }
        const contentToSave = existing.text;
        const bridge = getKveriaBridge();
        set({ savingNote: true });

        if (bridge?.saveNote !== undefined) {
          try {
            const saveRes = await bridge.saveNote({
              vaultId: state.activeVault.id,
              filePath: notePath,
              content: contentToSave,
              reconcile: true,
            });
            if (saveRes?.conflict === true || saveRes?.ok === false) {
              set({
                savingNote: false,
                recoveryError: sanitizeUserErrorMessage(
                  { code: saveRes.code ?? "SAVE_CONFLICT" },
                  state.locale,
                ),
              });
              return false;
            }
            if (bridge.scanVaultTree !== undefined) {
              try {
                await refreshExplorerTreeNonDestructive(
                  bridge,
                  state.activeVault.id,
                );
              } catch {
                // Keep existing tree on transient scan failure.
              }
            }
            set((prev) => {
              const t = getWorkbenchTranslations(prev.locale);
              return {
                savingNote: false,
                recoveryError: null,
                noteSaveNotice: t.externalDeletedRestoredNotice,
                noteBuffersByPath: {
                  ...prev.noteBuffersByPath,
                  [notePath]: {
                    text: contentToSave,
                    lastSavedText: contentToSave,
                    dirty: false,
                    bufferId: existing.bufferId ?? allocateBufferId(),
                    ...(saveRes.sha256 !== undefined
                      ? { lastSavedSha256: saveRes.sha256 }
                      : {}),
                  },
                },
                ...(prev.activeNotePath === notePath
                  ? {
                      activeDocumentText: contentToSave,
                      lastSavedDocumentText: contentToSave,
                      noteDirty: false,
                    }
                  : {}),
              };
            });
            return true;
          } catch (err: unknown) {
            if (bridge.createNote !== undefined) {
              try {
                const fileName = notePath.split(/[\\/]/).pop() ?? "note.md";
                const parentDir = getPosixDirname(notePath);
                const createRes = await bridge.createNote({
                  vaultId: state.activeVault.id,
                  ...(parentDir.length > 0 ? { parentDir } : {}),
                  activePath: notePath,
                  fileName,
                  content: contentToSave,
                  overwrite: true,
                  ...(!isStandardNoteExtension(fileName)
                    ? { genericFile: true }
                    : {}),
                });
                if (bridge.scanVaultTree !== undefined) {
                  try {
                    await refreshExplorerTreeNonDestructive(
                      bridge,
                      state.activeVault.id,
                    );
                  } catch {
                    // Ignore transient scan failure.
                  }
                }
                set((prev) => {
                  const t = getWorkbenchTranslations(prev.locale);
                  const nextBuffers = { ...prev.noteBuffersByPath };
                  delete nextBuffers[notePath];
                  nextBuffers[createRes.filePath] = {
                    text: contentToSave,
                    lastSavedText: contentToSave,
                    dirty: false,
                    bufferId: existing.bufferId ?? allocateBufferId(),
                  };
                  const remappedLayout = remapWorkspaceLayoutPaths(
                    prev.workspaceLayout,
                    notePath,
                    createRes.filePath,
                    false,
                  );
                  return {
                    savingNote: false,
                    recoveryError: null,
                    noteSaveNotice: t.externalDeletedRestoredNotice,
                    noteBuffersByPath: nextBuffers,
                    workspaceLayout: remappedLayout,
                    layoutHistory: {
                      ...prev.layoutHistory,
                      present: remappedLayout,
                    },
                    ...(prev.activeNotePath === notePath
                      ? {
                          activeNotePath: createRes.filePath,
                          activeDocumentText: contentToSave,
                          lastSavedDocumentText: contentToSave,
                          noteDirty: false,
                        }
                      : {}),
                  };
                });
                return true;
              } catch (fallbackErr: unknown) {
                set({
                  savingNote: false,
                  recoveryError: sanitizeUserErrorMessage(
                    fallbackErr,
                    state.locale,
                  ),
                });
                return false;
              }
            }
            set({
              savingNote: false,
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
            });
            return false;
          }
        }

        set((prev) => {
          const t = getWorkbenchTranslations(prev.locale);
          return {
            savingNote: false,
            recoveryError: null,
            noteSaveNotice: t.externalDeletedRestoredNotice,
            noteBuffersByPath: {
              ...prev.noteBuffersByPath,
              [notePath]: {
                text: contentToSave,
                lastSavedText: contentToSave,
                dirty: false,
                bufferId: existing.bufferId ?? allocateBufferId(),
              },
            },
            ...(prev.activeNotePath === notePath
              ? {
                  activeDocumentText: contentToSave,
                  lastSavedDocumentText: contentToSave,
                  noteDirty: false,
                }
              : {}),
          };
        });
        return true;
      },

      closeDeletedNoteTab: (notePath, tabKey, leafId) => {
        set((prev) => {
          const nextLayout = removeDeletedPathFromLayout(
            prev.workspaceLayout,
            notePath,
            tabKey,
            leafId,
          );
          const stillOpenElsewhere =
            collectLayoutNotePaths(nextLayout).has(notePath);
          const nextBuffers = { ...prev.noteBuffersByPath };
          if (!stillOpenElsewhere) {
            delete nextBuffers[notePath];
          }

          const focusedLeaf = findLeafById(
            nextLayout.root,
            nextLayout.focusedLeafId,
          );
          const activeTab = focusedLeaf?.tabs.find(
            (item) => item.key === focusedLeaf.activeTabKey,
          );

          let nextActiveNotePath = prev.activeNotePath;
          let nextActiveDocumentText = prev.activeDocumentText;
          let nextLastSavedDocumentText = prev.lastSavedDocumentText;
          let nextNoteDirty = prev.noteDirty;

          if (prev.activeNotePath === notePath) {
            if (
              activeTab?.kind === "notes" &&
              activeTab.notePath !== undefined
            ) {
              const nextBuf = nextBuffers[activeTab.notePath];
              const nextNode = findNodeByPathInTree(
                prev.explorerSources,
                activeTab.notePath,
              );
              nextActiveNotePath = activeTab.notePath;
              nextActiveDocumentText =
                nextBuf?.text ?? nextNode?.documentText ?? "";
              nextLastSavedDocumentText =
                nextBuf?.lastSavedText ?? nextActiveDocumentText;
              nextNoteDirty = nextBuf?.dirty ?? false;
            } else {
              nextActiveNotePath = null;
              nextActiveDocumentText = "";
              nextLastSavedDocumentText = "";
              nextNoteDirty = false;
            }
          }

          return {
            noteBuffersByPath: nextBuffers,
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
            activeNotePath: nextActiveNotePath,
            activeDocumentText: nextActiveDocumentText,
            lastSavedDocumentText: nextLastSavedDocumentText,
            noteDirty: nextNoteDirty,
            recoveryError: null,
            noteSaveNotice: null,
          };
        });
      },

      setLivePreviewEnabled: (enabled) => {
        set({ livePreviewEnabled: enabled });
      },

      toggleLivePreview: () => {
        set((prev) => ({ livePreviewEnabled: !prev.livePreviewEnabled }));
      },

      setCursorUtf8Offset: (offset) => {
        set({ cursorUtf8Offset: offset });
      },

      setActiveCitationSpan: (span) => {
        set({ activeCitationSpan: span });
      },

      updateVaultAttachmentSettings: async (patch) => {
        const state = get();
        const nextMode =
          patch.attachmentStorageMode ?? state.attachmentStorageMode;
        const nextCompress =
          patch.compressOversizedImages ?? state.compressOversizedImages;

        set((prev) => ({
          attachmentStorageMode: nextMode,
          compressOversizedImages: nextCompress,
          ...(prev.activeVault !== null
            ? {
                activeVault: {
                  ...prev.activeVault,
                  attachmentStorageMode: nextMode,
                  compressOversizedImages: nextCompress,
                },
              }
            : {}),
        }));

        const bridge = getKveriaBridge();
        if (
          bridge?.updateVaultAttachmentSettings !== undefined &&
          state.activeVault !== null
        ) {
          try {
            const res = await bridge.updateVaultAttachmentSettings({
              vaultId: state.activeVault.id,
              ...(patch.attachmentStorageMode !== undefined
                ? { attachmentStorageMode: patch.attachmentStorageMode }
                : {}),
              ...(patch.compressOversizedImages !== undefined
                ? { compressOversizedImages: patch.compressOversizedImages }
                : {}),
            });
            set({
              activeVault: res.manifest,
              attachmentStorageMode: getVaultAttachmentStorageMode(
                res.manifest,
              ),
              compressOversizedImages: getVaultCompressOversizedImages(
                res.manifest,
              ),
            });
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
            return false;
          }
        }
        return true;
      },

      savePastedOrDroppedAttachment: async (notePath, attachment) => {
        const state = get();
        const resolvedType = resolveSafeAttachmentType(
          attachment.mimeType,
          attachment.fileName,
        );
        if (resolvedType === null) {
          return null;
        }
        const bridge = getKveriaBridge();
        if (
          bridge?.saveAttachment !== undefined &&
          state.activeVault !== null
        ) {
          try {
            const res = await bridge.saveAttachment({
              vaultId: state.activeVault.id,
              ...(notePath !== null ? { activeNotePath: notePath } : {}),
              ...(attachment.fileName !== undefined
                ? { fileName: attachment.fileName }
                : {}),
              mimeType: attachment.mimeType,
              dataBase64: uint8ArrayToBase64(attachment.bytes),
              isClipboardPaste: attachment.isClipboardPaste,
              ...(attachment.altText !== undefined
                ? { altText: attachment.altText }
                : {}),
              storageMode: state.attachmentStorageMode,
            });
            if (res.manifestUpdated && res.manifest !== undefined) {
              set({ activeVault: res.manifest });
            }
            await syncVaultTreeFromBridge(
              bridge,
              state.activeVault.id,
              notePath ?? undefined,
            );
            return {
              markdown: res.markdown,
              linkTarget: res.linkTarget,
              previewUrl: res.mediaUrl,
              fileName: res.fileName,
              deduplicated: res.deduplicated,
            };
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
            return null;
          }
        }

        // Pure browser/demo fallback when running without Electron preload bridge.
        const sha256Hex = await computeBytesSha256HexBrowser(attachment.bytes);
        const candidates = buildAttachmentCandidateFilenames({
          sha256Hex,
          extension: resolvedType.extension,
          fileName: attachment.fileName,
          isClipboardPaste: attachment.isClipboardPaste,
        });
        const finalFileName = candidates.primaryFileName;
        const vaultId = state.activeVault?.id ?? "quickstart-vault";
        const noteNode =
          notePath !== null
            ? findNodeByPathInTree(state.explorerSources, notePath)
            : null;
        const activeSource =
          state.activeVault?.sources.find(
            (src) => src.id === noteNode?.sourceRefId,
          ) ?? state.activeVault?.sources[0];
        const fallsBackToVaultAssets =
          state.attachmentStorageMode === "vault-assets" ||
          activeSource?.access === "read-only" ||
          activeSource?.allowBinaryAttachments === false;
        const targetSourceId = fallsBackToVaultAssets
          ? "notes"
          : (activeSource?.id ?? "notes");
        const relativePath =
          state.attachmentStorageMode === "same-folder" &&
          !fallsBackToVaultAssets
            ? finalFileName
            : `assets/${finalFileName}`;
        const mediaUrl = buildKveriaMediaUrl(
          vaultId,
          targetSourceId,
          relativePath,
        );
        const linkTarget = fallsBackToVaultAssets
          ? mediaUrl
          : state.attachmentStorageMode === "same-folder"
            ? `./${finalFileName}`
            : `./assets/${finalFileName}`;
        const altLabel =
          attachment.altText ?? finalFileName.replace(/\.[^.]+$/, "");
        const markdown = formatAttachmentMarkdownLink({
          altText: altLabel,
          linkTarget,
        });
        const previewDataUrl =
          resolvedType.mimeType !== "application/pdf" &&
          resolvedType.mimeType !== "image/svg+xml"
            ? `data:${resolvedType.mimeType};base64,${uint8ArrayToBase64(attachment.bytes)}`
            : undefined;
        const rootUri =
          activeSource?.rootUri ?? "$KVERIA_VAULT_PATH/quickstart";
        const { nextNodes } = appendIngestedNodesToTree(
          state.explorerSources,
          rootUri,
          [
            {
              name: relativePath,
              isDirectory: false,
            },
          ],
        );
        set((prev) => ({
          explorerSources: nextNodes,
          ...(previewDataUrl !== undefined
            ? {
                inMemoryAttachmentPreviews: {
                  ...prev.inMemoryAttachmentPreviews,
                  [linkTarget]: previewDataUrl,
                  [mediaUrl]: previewDataUrl,
                },
              }
            : {}),
        }));
        return {
          markdown,
          linkTarget,
          ...(previewDataUrl !== undefined
            ? { previewUrl: previewDataUrl }
            : { previewUrl: mediaUrl }),
          fileName: finalFileName,
          deduplicated: false,
        };
      },

      findUnusedAttachments: async () => {
        const state = get();
        const bridge = getKveriaBridge();
        set({
          unusedAttachmentsScanning: true,
          unusedAttachmentsError: null,
        });
        if (
          bridge?.findUnusedAttachments !== undefined &&
          state.activeVault !== null
        ) {
          try {
            const report = await bridge.findUnusedAttachments({
              vaultId: state.activeVault.id,
            });
            set({
              unusedAttachmentsReport: report,
              unusedAttachmentsScanning: false,
              unusedAttachmentsError: null,
            });
            return report;
          } catch (err: unknown) {
            set({
              unusedAttachmentsScanning: false,
              unusedAttachmentsError: sanitizeUserErrorMessage(
                err,
                get().locale,
              ),
            });
            return null;
          }
        }
        const report = scanInMemoryUnusedAttachments({
          vaultId: state.activeVault?.id ?? "quickstart-vault",
          explorerSources: state.explorerSources,
          noteBuffersByPath: state.noteBuffersByPath,
          activeNotePath: state.activeNotePath,
          activeDocumentText: state.activeDocumentText,
        });
        set({
          unusedAttachmentsReport: report,
          unusedAttachmentsScanning: false,
          unusedAttachmentsError: null,
        });
        return report;
      },

      resolveEditorImageUrl: (notePath, rawSrc) => {
        const state = get();
        const trimmed = rawSrc.trim();
        if (!isSafeEditorImageSrc(trimmed)) {
          return null;
        }
        const inMemory = state.inMemoryAttachmentPreviews[trimmed];
        if (inMemory !== undefined) {
          return inMemory;
        }
        if (
          trimmed.toLowerCase().startsWith("kveria-media://") ||
          trimmed.toLowerCase().startsWith("data:") ||
          trimmed.toLowerCase().startsWith("blob:")
        ) {
          return trimmed;
        }
        if (state.activeVault === null || notePath === null) {
          return trimmed;
        }
        const noteNode = findNodeByPathInTree(state.explorerSources, notePath);
        const sourceRefId =
          noteNode?.sourceRefId ?? state.activeVault.sources[0]?.id;
        if (sourceRefId === undefined) {
          return trimmed;
        }
        const noteRelPath =
          noteNode !== null
            ? resolveExplorerNodeRelativePath(noteNode)
            : normalizePosixPath(notePath);
        const noteRelDir = getPosixDirname(noteRelPath);
        const targetRel = trimmed.startsWith("/")
          ? normalizePosixPath(trimmed.slice(1))
          : resolvePosixPath(noteRelDir, trimmed);
        if (targetRel.length === 0 || targetRel.startsWith("..")) {
          return null;
        }
        try {
          const resolvedMedia = buildKveriaMediaUrl(
            state.activeVault.id,
            sourceRefId,
            targetRel,
          );
          return (
            state.inMemoryAttachmentPreviews[resolvedMedia] ?? resolvedMedia
          );
        } catch {
          return null;
        }
      },

      openQuickstartVault: (vaultRootUri) => {
        void get().openQuickstartVaultAsync(vaultRootUri);
      },

      openQuickstartVaultAsync: async (vaultRootUri) => {
        const state = get();
        const resolvedRootUri = vaultRootUri ?? "$KVERIA_VAULT_PATH/quickstart";
        const seeded = createInitialVaultData(
          resolvedRootUri,
          state.activeDocumentText,
        );
        set({
          activeVault: createQuickstartVaultManifest(
            "Quickstart Vault",
            resolvedRootUri,
          ),
          explorerSources:
            state.explorerSources.length > 0
              ? state.explorerSources
              : seeded.explorerSources,
          evidenceCards:
            state.evidenceCards.length > 0
              ? state.evidenceCards
              : seeded.evidenceCards,
          groundedCardCount:
            state.evidenceCards.length > 0
              ? countGroundedEvidenceCards(state.evidenceCards)
              : (initial.groundedCardCount ?? seeded.groundedCardCount),
          recoveryNotice: null,
          recoveryError: null,
          vaultMountReport: null,
          mapFoldersDialogOpen: false,
          mapFoldersAutoPrompted: false,
          mapFoldersBusySourceId: null,
          mapFoldersError: null,
          ...clearedGraphState(),
        });

        const bridge = getKveriaBridge();
        if (bridge?.createQuickstartVault !== undefined) {
          try {
            const res = await bridge.createQuickstartVault({
              seedIfEmpty: true,
              ...(vaultRootUri !== undefined ? { rootUri: vaultRootUri } : {}),
            });
            set({
              activeVault: res.manifest,
              attachmentStorageMode: getVaultAttachmentStorageMode(
                res.manifest,
              ),
              compressOversizedImages: getVaultCompressOversizedImages(
                res.manifest,
              ),
              unusedAttachmentsReport: null,
              unusedAttachmentsError: null,
              ...clearedGraphState(),
            });
            await syncVaultTreeFromBridge(bridge, res.manifest.id);
            if (get().activeTabId === "graph") {
              refreshGraphIfNeeded(false);
            }
            if (
              bridge.listPlugins !== undefined ||
              bridge.getActivePluginContributions !== undefined
            ) {
              await get().refreshPluginsFromBridge();
            }
            return true;
          } catch {
            return false;
          }
        }
        return true;
      },

      openVaultFromDisk: async (vaultIdOrPath) => {
        const bridge = getKveriaBridge();
        if (bridge === undefined) {
          return false;
        }
        let target = vaultIdOrPath?.trim();
        if (
          (target === undefined || target.length === 0) &&
          bridge.openDialogPath !== undefined
        ) {
          try {
            const picked = await bridge.openDialogPath({ mode: "open-vault" });
            if (picked.canceled || picked.filePaths.length === 0) {
              return false;
            }
            target = picked.filePaths[0];
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
            return false;
          }
        }
        if (target === undefined || target.length === 0) {
          return false;
        }
        if (bridge.openVault !== undefined) {
          try {
            const res = await bridge.openVault({ vaultIdOrPath: target });
            set({
              activeVault: res.manifest,
              vaultMountReport: res.mountReport ?? null,
              mapFoldersDialogOpen: false,
              mapFoldersAutoPrompted: false,
              mapFoldersBusySourceId: null,
              mapFoldersError: null,
              attachmentStorageMode: getVaultAttachmentStorageMode(
                res.manifest,
              ),
              compressOversizedImages: getVaultCompressOversizedImages(
                res.manifest,
              ),
              unusedAttachmentsReport: null,
              unusedAttachmentsError: null,
              recoveryNotice: null,
              recoveryError: null,
              vaultRestoreNotice: null,
              ...clearedGraphState(),
            });
            await syncVaultTreeFromBridge(bridge, res.manifest.id);
            await syncMountStatusAndAutoPrompt(bridge, res.manifest.id);
            if (get().activeTabId === "graph") {
              refreshGraphIfNeeded(false);
            }
            if (
              bridge.listPlugins !== undefined ||
              bridge.getActivePluginContributions !== undefined
            ) {
              await get().refreshPluginsFromBridge();
            }
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
            return false;
          }
        }
        return false;
      },

      openFolderAsVault: async (folderPath) => {
        const bridge = getKveriaBridge();
        let targetDir = folderPath?.trim();
        if (
          (targetDir === undefined || targetDir.length === 0) &&
          bridge?.openDialogPath !== undefined
        ) {
          try {
            const picked = await bridge.openDialogPath({ mode: "open-folder" });
            if (picked.canceled || picked.filePaths.length === 0) {
              return false;
            }
            targetDir = picked.filePaths[0];
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
            return false;
          }
        }
        if (targetDir === undefined || targetDir.length === 0) {
          return false;
        }
        const folderName =
          targetDir.split(/[\\/]/).filter(Boolean).pop() ?? "Local Vault";
        if (bridge?.createVault !== undefined) {
          try {
            const created = await bridge.createVault({
              name: folderName,
              rootPath: targetDir,
            });
            set({
              activeVault: created.manifest,
              vaultMountReport: null,
              mapFoldersDialogOpen: false,
              mapFoldersAutoPrompted: false,
              mapFoldersBusySourceId: null,
              mapFoldersError: null,
              attachmentStorageMode: getVaultAttachmentStorageMode(
                created.manifest,
              ),
              compressOversizedImages: getVaultCompressOversizedImages(
                created.manifest,
              ),
              unusedAttachmentsReport: null,
              unusedAttachmentsError: null,
              recoveryNotice: null,
              recoveryError: null,
              ...clearedGraphState(),
            });
            await syncVaultTreeFromBridge(
              bridge,
              created.manifest.id,
              created.initialNotePath,
            );
            if (get().activeTabId === "graph") {
              refreshGraphIfNeeded(false);
            }
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
            return false;
          }
        }
        const localManifest = createQuickstartVaultManifest(
          folderName,
          targetDir,
        );
        const seeded = createInitialVaultData(
          targetDir,
          get().activeDocumentText,
        );
        set({
          activeVault: localManifest,
          explorerSources: seeded.explorerSources,
          evidenceCards: seeded.evidenceCards,
          groundedCardCount: seeded.groundedCardCount,
          recoveryNotice: null,
          recoveryError: null,
          vaultMountReport: null,
          mapFoldersDialogOpen: false,
          mapFoldersAutoPrompted: false,
          mapFoldersBusySourceId: null,
          mapFoldersError: null,
          ...clearedGraphState(),
        });
        return true;
      },

      createNewVault: async (name, rootPath) => {
        const cleanName = name.trim();
        if (cleanName.length === 0) {
          return false;
        }
        const bridge = getKveriaBridge();
        if (bridge?.createVault !== undefined) {
          try {
            const created = await bridge.createVault({
              name: cleanName,
              ...(rootPath !== undefined && rootPath.trim().length > 0
                ? { rootPath: rootPath.trim() }
                : {}),
            });
            set({
              activeVault: created.manifest,
              vaultMountReport: null,
              mapFoldersDialogOpen: false,
              mapFoldersAutoPrompted: false,
              mapFoldersBusySourceId: null,
              mapFoldersError: null,
              attachmentStorageMode: getVaultAttachmentStorageMode(
                created.manifest,
              ),
              compressOversizedImages: getVaultCompressOversizedImages(
                created.manifest,
              ),
              unusedAttachmentsReport: null,
              unusedAttachmentsError: null,
              recoveryNotice: null,
              recoveryError: null,
              ...clearedGraphState(),
            });
            await syncVaultTreeFromBridge(
              bridge,
              created.manifest.id,
              created.initialNotePath,
            );
            if (get().activeTabId === "graph") {
              refreshGraphIfNeeded(false);
            }
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
            return false;
          }
        }
        const slug = cleanName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");
        const resolvedRoot =
          rootPath?.trim() || `$KVERIA_VAULT_PATH/${slug || "vault"}`;
        const manifest = createQuickstartVaultManifest(cleanName, resolvedRoot);
        const initialDoc = `# ${cleanName}\n\nCreated in Kveria local-first Vault.\n`;
        const seeded = createInitialVaultData(resolvedRoot, initialDoc);
        set({
          activeVault: manifest,
          activeDocumentText: initialDoc,
          lastSavedDocumentText: initialDoc,
          noteDirty: false,
          vaultMountReport: null,
          mapFoldersDialogOpen: false,
          mapFoldersAutoPrompted: false,
          mapFoldersBusySourceId: null,
          mapFoldersError: null,
          explorerSources: seeded.explorerSources,
          evidenceCards: seeded.evidenceCards,
          groundedCardCount: seeded.groundedCardCount,
          ...clearedGraphState(),
        });
        return true;
      },

      createNewNote: async (fileName, parentDir, sourceRefId, options) => {
        const state = get();
        if (state.activeVault === null) {
          return false;
        }
        const genericFile = options?.genericFile === true;
        const autoRenameOnCollision =
          options?.autoRenameOnCollision ?? fileName.trim().length === 0;
        const normalizedName = normalizeNoteNameInput(fileName, genericFile);
        const isMarkdownOrText = /\.(md|markdown|txt)$/i.test(normalizedName);
        const title = normalizedName.replace(/\.(md|markdown|txt)$/i, "");
        const initialContent = isMarkdownOrText ? `# ${title}\n\n` : "";

        const activeNode =
          state.activeExplorerNodeId !== null
            ? findNodeInTree(state.explorerSources, state.activeExplorerNodeId)
            : null;
        const activeNoteNode =
          state.activeNotePath !== null
            ? findNodeByPathInTree(state.explorerSources, state.activeNotePath)
            : null;
        const resolvedActiveNode = activeNode ?? activeNoteNode;
        const rawActivePath =
          resolvedActiveNode?.path ?? state.activeNotePath ?? undefined;
        const activePath =
          rawActivePath !== undefined && isAbsoluteFilesystemPath(rawActivePath)
            ? rawActivePath
            : undefined;
        const activeSourceRefId = resolvedActiveNode?.sourceRefId;
        const targetGroupId =
          options?.fileGroupId !== undefined
            ? options.fileGroupId
            : state.explorerViewMode === "clusters"
              ? state.activeFileGroupId
              : null;
        const viewKind: VaultCreationViewKindUi =
          targetGroupId !== null
            ? "file-group"
            : state.explorerViewMode === "clusters"
              ? "clusters"
              : "tree";
        const placement =
          options?.placement ??
          state.activeVault.newFilePlacement ??
          "active-folder";

        const appendToTargetGroup = (createdFilePath: string): void => {
          if (targetGroupId === null || targetGroupId.trim().length === 0) {
            return;
          }
          const cur = get();
          const nextGroups = cur.fileGroups.map((group) => {
            if (group.id !== targetGroupId) {
              return group;
            }
            if (group.memberPaths.includes(createdFilePath)) {
              return group;
            }
            return {
              ...group,
              memberPaths: [...group.memberPaths, createdFilePath],
            };
          });
          set({
            fileGroups: nextGroups,
            ...(cur.profile !== null
              ? { profile: { ...cur.profile, fileGroups: nextGroups } }
              : {}),
          });
          if (cur.profile !== null) {
            persistProfilePatchSafely({ fileGroups: nextGroups });
          }
        };

        const bridge = getKveriaBridge();
        if (bridge?.createNote !== undefined) {
          try {
            const res = await bridge.createNote({
              vaultId: state.activeVault.id,
              fileName: normalizedName,
              content: initialContent,
              ...(parentDir !== undefined ? { parentDir } : {}),
              ...(sourceRefId !== undefined ? { sourceRefId } : {}),
              ...(parentDir === undefined &&
              sourceRefId === undefined &&
              activePath !== undefined
                ? { activePath }
                : {}),
              ...(parentDir === undefined &&
              sourceRefId === undefined &&
              activeSourceRefId !== undefined
                ? { activeSourceRefId }
                : {}),
              ...(parentDir === undefined && sourceRefId === undefined
                ? { viewKind, placement }
                : {}),
              ...(genericFile ? { genericFile: true } : {}),
              ...(autoRenameOnCollision ? { autoRenameOnCollision: true } : {}),
            });
            await syncVaultTreeFromBridge(
              bridge,
              state.activeVault.id,
              res.filePath,
            );
            const nextWarning: CreationWarningBanner | null =
              res.hiddenByGlob === true
                ? {
                    reason: "glob-hidden",
                    sourceRefId: res.sourceRefId,
                    relativePath: res.relativePath,
                    filePath: res.filePath,
                    ...(res.globWarning !== undefined
                      ? { detail: res.globWarning }
                      : {}),
                  }
                : res.fallbackReason === "read-only-context" ||
                    res.fallbackReason === "offline-context"
                  ? {
                      reason: "read-only-fallback",
                      sourceRefId: res.sourceRefId,
                      relativePath: res.relativePath,
                      filePath: res.filePath,
                    }
                  : null;
            set((prev) => {
              const existingBuf = prev.noteBuffersByPath[res.filePath];
              const existingSha256 = existingBuf?.lastSavedSha256;
              const resolvedText = existingBuf?.text ?? initialContent;
              const resolvedLastSaved =
                existingBuf?.lastSavedText ?? initialContent;
              return {
                activeTabId: "notes",
                activeNotePath: res.filePath,
                activeDocumentText: resolvedText,
                lastSavedDocumentText: resolvedLastSaved,
                noteDirty: false,
                creationWarning: nextWarning,
                lastCreatedItemPath: res.filePath,
                noteBuffersByPath: {
                  ...prev.noteBuffersByPath,
                  [res.filePath]: {
                    text: resolvedText,
                    lastSavedText: resolvedLastSaved,
                    dirty: false,
                    bufferId: existingBuf?.bufferId ?? allocateBufferId(),
                    ...(existingSha256 !== undefined
                      ? { lastSavedSha256: existingSha256 }
                      : {}),
                  },
                },
              };
            });
            appendToTargetGroup(res.filePath);
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
            });
            return false;
          }
        }

        // In-memory resolution honoring SourceRef.access, placement, auto-increment, and globs.
        const sources = state.activeVault.sources;
        const defaultWritableSource =
          (state.activeVault.defaultTargetSourceId !== undefined
            ? sources.find(
                (s) =>
                  s.id === state.activeVault!.defaultTargetSourceId &&
                  getSourceRefAccess(s) === "read-write",
              )
            : undefined) ??
          sources.find(
            (s) =>
              (s.id === "notes" || s.id === "primary-notes") &&
              getSourceRefAccess(s) === "read-write",
          ) ??
          sources.find((s) => getSourceRefAccess(s) === "read-write");

        if (sourceRefId !== undefined) {
          const explicitSrc = sources.find((s) => s.id === sourceRefId);
          if (explicitSrc === undefined) {
            set({
              recoveryError: sanitizeUserErrorMessage(
                { code: "SOURCE_NOT_FOUND" },
                state.locale,
              ),
            });
            return false;
          }
          if (getSourceRefAccess(explicitSrc) === "read-only") {
            set({
              recoveryError: sanitizeUserErrorMessage(
                new Error(
                  `SOURCE_READ_ONLY: SourceRef "${explicitSrc.id}" is read-only.`,
                ),
                state.locale,
              ),
            });
            return false;
          }
        }

        let targetSource: SourceRef | undefined = defaultWritableSource;
        let targetFolder: VaultExplorerNode | null = null;
        let fellBackFromReadOnly = false;

        if (parentDir !== undefined) {
          const explicitFolder = findFolderByPathInTree(
            state.explorerSources,
            parentDir,
          );
          if (explicitFolder !== null) {
            const folderSource = sources.find(
              (s) => s.id === explicitFolder.sourceRefId,
            );
            if (
              folderSource !== undefined &&
              getSourceRefAccess(folderSource) === "read-only"
            ) {
              set({
                recoveryError: sanitizeUserErrorMessage(
                  new Error(
                    `SOURCE_READ_ONLY: SourceRef "${folderSource.id}" is read-only.`,
                  ),
                  state.locale,
                ),
              });
              return false;
            }
            targetFolder = explicitFolder;
            targetSource = folderSource ?? defaultWritableSource;
          }
        } else if (
          viewKind === "tree" &&
          placement === "active-folder" &&
          resolvedActiveNode !== null
        ) {
          const activeSrc = sources.find(
            (s) => s.id === resolvedActiveNode.sourceRefId,
          );
          const isReadOnlyCtx =
            resolvedActiveNode.access === "read-only" ||
            (activeSrc !== undefined &&
              getSourceRefAccess(activeSrc) === "read-only");
          if (isReadOnlyCtx) {
            fellBackFromReadOnly = true;
            targetSource = defaultWritableSource;
          } else {
            targetSource = activeSrc ?? defaultWritableSource;
            targetFolder =
              resolvedActiveNode.kind === "folder"
                ? resolvedActiveNode
                : findParentFolderInTree(
                    state.explorerSources,
                    resolvedActiveNode.id,
                  );
          }
        }

        if (targetFolder === null && targetSource !== undefined) {
          targetFolder =
            findRootFolderForSource(state.explorerSources, targetSource.id) ??
            findFolderByPathInTree(
              state.explorerSources,
              `${targetSource.rootUri.replace(/\/+$/, "")}/notes`,
            ) ??
            state.explorerSources.find(
              (n) =>
                n.kind === "folder" &&
                n.access !== "read-only" &&
                n.id !== "src-folder-media",
            ) ??
            null;
        }

        const siblingNames =
          targetFolder?.children?.map((child) => child.name) ?? [];
        const finalFileName = autoRenameOnCollision
          ? allocateNextAvailableSegmentName(normalizedName, siblingNames).name
          : normalizedName;
        const finalTitle = finalFileName.replace(/\.(md|markdown|txt)$/i, "");
        const finalContent = isMarkdownOrText
          ? `# ${finalTitle}\n\n`
          : initialContent;

        let nextNodes: readonly VaultExplorerNode[];
        let addedNode: VaultExplorerNode | null = null;
        if (targetFolder !== null) {
          const cleanDir = targetFolder.path.replace(/[\\/]+$/, "");
          const newPath = `${cleanDir}/${finalFileName}`;
          const newNodeId = `node:${targetFolder.sourceRefId}:${finalFileName}-${Date.now().toString(36)}`;
          const newNode: VaultExplorerNode = {
            id: newNodeId,
            parentId: targetFolder.id,
            name: finalFileName,
            path: newPath,
            kind: inferExplorerKindFromName(finalFileName),
            status: "synced",
            sourceRefId: targetFolder.sourceRefId,
            documentText: finalContent,
          };
          nextNodes = insertChildNodeIntoFolder(
            state.explorerSources,
            targetFolder.id,
            newNode,
          );
          addedNode = newNode;
        } else {
          const rootUri =
            targetSource?.rootUri ??
            state.activeVault.sources[0]?.rootUri ??
            "$KVERIA_VAULT_PATH/quickstart";
          const ingested = appendIngestedNodesToTree(
            state.explorerSources,
            rootUri,
            [
              {
                name: finalFileName,
                isDirectory: false,
                textContent: finalContent,
              },
            ],
          );
          nextNodes = ingested.nextNodes;
          addedNode =
            ingested.lastAddedId !== null
              ? findNodeInTree(nextNodes, ingested.lastAddedId)
              : null;
        }

        let inMemWarning: CreationWarningBanner | null = null;
        if (addedNode !== null && targetSource !== undefined) {
          const relPath = computeSourceRelativePath(
            targetSource.rootUri,
            targetFolder?.path ?? targetSource.rootUri,
            finalFileName,
          );
          const visible = shouldIncludeVaultPath(
            relPath,
            targetSource.includeGlobs,
            targetSource.excludeGlobs,
          );
          if (!visible) {
            inMemWarning = {
              reason: "glob-hidden",
              sourceRefId: targetSource.id,
              relativePath: relPath,
              filePath: addedNode.path,
            };
          } else if (fellBackFromReadOnly) {
            inMemWarning = {
              reason: "read-only-fallback",
              sourceRefId: targetSource.id,
              relativePath: relPath,
              filePath: addedNode.path,
            };
          }
        }

        set((prev) => ({
          explorerSources: nextNodes,
          ...(addedNode !== null ? { activeExplorerNodeId: addedNode.id } : {}),
          activeNotePath: addedNode?.path ?? null,
          activeTabId: "notes",
          activeDocumentText: finalContent,
          lastSavedDocumentText: finalContent,
          noteDirty: false,
          creationWarning: inMemWarning,
          lastCreatedItemPath: addedNode?.path ?? null,
          ...(addedNode?.path !== undefined
            ? {
                noteBuffersByPath: {
                  ...prev.noteBuffersByPath,
                  [addedNode.path]: {
                    text: finalContent,
                    lastSavedText: finalContent,
                    dirty: false,
                    bufferId: allocateBufferId(),
                  },
                },
              }
            : {}),
        }));
        if (addedNode !== null) {
          appendToTargetGroup(addedNode.path);
        }
        return true;
      },

      createNewFile: async (fileName, parentDir, sourceRefId, options) =>
        await get().createNewNote(fileName, parentDir, sourceRefId, {
          ...options,
          genericFile: true,
        }),

      createNewFolder: async (folderName, parentDir, sourceRefId, options) => {
        const state = get();
        if (state.activeVault === null) {
          return false;
        }
        const autoRenameOnCollision =
          options?.autoRenameOnCollision ?? folderName.trim().length === 0;
        const cleanName =
          folderName.trim().length > 0 ? folderName.trim() : "Untitled";

        const activeNode =
          state.activeExplorerNodeId !== null
            ? findNodeInTree(state.explorerSources, state.activeExplorerNodeId)
            : null;
        const activeNoteNode =
          state.activeNotePath !== null
            ? findNodeByPathInTree(state.explorerSources, state.activeNotePath)
            : null;
        const resolvedActiveNode = activeNode ?? activeNoteNode;
        const rawActivePath =
          resolvedActiveNode?.path ?? state.activeNotePath ?? undefined;
        const activePath =
          rawActivePath !== undefined && isAbsoluteFilesystemPath(rawActivePath)
            ? rawActivePath
            : undefined;
        const activeSourceRefId = resolvedActiveNode?.sourceRefId;
        const viewKind: VaultCreationViewKindUi =
          state.explorerViewMode === "clusters"
            ? state.activeFileGroupId !== null
              ? "file-group"
              : "clusters"
            : "tree";
        const placement =
          options?.placement ??
          state.activeVault.newFilePlacement ??
          "active-folder";

        const bridge = getKveriaBridge();
        if (bridge?.createFolder !== undefined) {
          try {
            const res = await bridge.createFolder({
              vaultId: state.activeVault.id,
              folderName: cleanName,
              ...(parentDir !== undefined ? { parentDir } : {}),
              ...(sourceRefId !== undefined ? { sourceRefId } : {}),
              ...(parentDir === undefined &&
              sourceRefId === undefined &&
              activePath !== undefined
                ? { activePath }
                : {}),
              ...(parentDir === undefined &&
              sourceRefId === undefined &&
              activeSourceRefId !== undefined
                ? { activeSourceRefId }
                : {}),
              ...(parentDir === undefined && sourceRefId === undefined
                ? { viewKind, placement }
                : {}),
              ...(autoRenameOnCollision ? { autoRenameOnCollision: true } : {}),
            });
            const prevExplorerNodeId = state.activeExplorerNodeId;
            await syncVaultTreeFromBridge(
              bridge,
              state.activeVault.id,
              state.activeNotePath ?? undefined,
            );
            set({
              ...(prevExplorerNodeId !== null
                ? { activeExplorerNodeId: prevExplorerNodeId }
                : {}),
              lastCreatedItemPath: res.folderPath,
              creationWarning:
                res.hiddenByGlob === true
                  ? {
                      reason: "glob-hidden",
                      sourceRefId: res.sourceRefId,
                      relativePath: res.relativePath,
                      filePath: res.folderPath,
                      ...(res.globWarning !== undefined
                        ? { detail: res.globWarning }
                        : {}),
                    }
                  : res.fallbackReason === "read-only-context" ||
                      res.fallbackReason === "offline-context"
                    ? {
                        reason: "read-only-fallback",
                        sourceRefId: res.sourceRefId,
                        relativePath: res.relativePath,
                        filePath: res.folderPath,
                      }
                    : null,
            });
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
            });
            return false;
          }
        }

        const sources = state.activeVault.sources;
        const defaultWritableSource =
          (state.activeVault.defaultTargetSourceId !== undefined
            ? sources.find(
                (s) =>
                  s.id === state.activeVault!.defaultTargetSourceId &&
                  getSourceRefAccess(s) === "read-write",
              )
            : undefined) ??
          sources.find((s) => getSourceRefAccess(s) === "read-write");

        let targetSource: SourceRef | undefined = defaultWritableSource;
        let targetFolder: VaultExplorerNode | null = null;
        let fellBackFromReadOnly = false;

        if (
          viewKind === "tree" &&
          placement === "active-folder" &&
          resolvedActiveNode !== null
        ) {
          const activeSrc = sources.find(
            (s) => s.id === resolvedActiveNode.sourceRefId,
          );
          const isReadOnlyCtx =
            resolvedActiveNode.access === "read-only" ||
            (activeSrc !== undefined &&
              getSourceRefAccess(activeSrc) === "read-only");
          if (isReadOnlyCtx) {
            fellBackFromReadOnly = true;
            targetSource = defaultWritableSource;
          } else {
            targetSource = activeSrc ?? defaultWritableSource;
            targetFolder =
              resolvedActiveNode.kind === "folder"
                ? resolvedActiveNode
                : findParentFolderInTree(
                    state.explorerSources,
                    resolvedActiveNode.id,
                  );
          }
        }

        if (targetFolder === null && targetSource !== undefined) {
          targetFolder =
            findRootFolderForSource(state.explorerSources, targetSource.id) ??
            null;
        }

        const siblingNames =
          targetFolder?.children?.map((child) => child.name) ??
          state.explorerSources.map((child) => child.name);
        const finalFolderName = autoRenameOnCollision
          ? allocateNextAvailableSegmentName(cleanName, siblingNames).name
          : cleanName;

        let nextNodes: readonly VaultExplorerNode[];
        let newFolderNode: VaultExplorerNode;
        if (targetFolder !== null) {
          const cleanDir = targetFolder.path.replace(/[\\/]+$/, "");
          const folderPath = `${cleanDir}/${finalFolderName}`;
          newFolderNode = {
            id: `folder:${targetFolder.sourceRefId}:${finalFolderName}-${Date.now().toString(36)}`,
            parentId: targetFolder.id,
            name: finalFolderName,
            path: folderPath,
            kind: "folder",
            status: "synced",
            sourceRefId: targetFolder.sourceRefId,
            expanded: true,
            children: [],
          };
          nextNodes = insertChildNodeIntoFolder(
            state.explorerSources,
            targetFolder.id,
            newFolderNode,
          );
        } else {
          const rootUri =
            targetSource?.rootUri ??
            state.activeVault.sources[0]?.rootUri ??
            "$KVERIA_VAULT_PATH/quickstart";
          const ingested = appendIngestedNodesToTree(
            state.explorerSources,
            rootUri,
            [{ name: finalFolderName, isDirectory: true }],
          );
          nextNodes = ingested.nextNodes;
          newFolderNode =
            (ingested.lastAddedId !== null
              ? findNodeInTree(nextNodes, ingested.lastAddedId)
              : null) ?? nextNodes[nextNodes.length - 1]!;
        }

        let folderWarning: CreationWarningBanner | null = null;
        if (targetSource !== undefined) {
          const relFolderPath = computeSourceRelativePath(
            targetSource.rootUri,
            targetFolder?.path ?? targetSource.rootUri,
            finalFolderName,
          );
          const visible = shouldIncludeVaultPath(
            relFolderPath,
            [],
            targetSource.excludeGlobs,
          );
          if (!visible) {
            folderWarning = {
              reason: "glob-hidden",
              sourceRefId: targetSource.id,
              relativePath: relFolderPath,
              filePath: newFolderNode.path,
            };
          } else if (fellBackFromReadOnly) {
            folderWarning = {
              reason: "read-only-fallback",
              sourceRefId: targetSource.id,
              relativePath: relFolderPath,
              filePath: newFolderNode.path,
            };
          }
        }

        set({
          explorerSources: nextNodes,
          lastCreatedItemPath: newFolderNode.path,
          creationWarning: folderWarning,
        });
        return true;
      },

      renameVaultItem: async (oldPath, newName, options) => {
        const state = get();
        const cleanNewName = newName.trim();
        if (state.activeVault === null || cleanNewName.length === 0) {
          return false;
        }
        const existingNode = findNodeByPathInTree(
          state.explorerSources,
          oldPath,
        );
        const bridge = getKveriaBridge();
        if (bridge?.renameVaultItem !== undefined) {
          try {
            const res = await bridge.renameVaultItem({
              vaultId: state.activeVault.id,
              itemPath: oldPath,
              newName: cleanNewName,
              ...(options?.linkPolicy !== undefined
                ? { linkPolicy: options.linkPolicy }
                : {}),
            });
            if (
              res.ok === false &&
              res.requiresConfirmation === true &&
              res.reason === "link_update_prompt"
            ) {
              set({
                pendingLinkUpdatePrompt: {
                  action: "rename",
                  itemPath: oldPath,
                  itemName: oldPath.split(/[\\/]/).pop() ?? oldPath,
                  newName: cleanNewName,
                  pendingFileCount: res.pendingFileCount ?? 0,
                  pendingLinkCount: res.pendingLinkCount ?? 0,
                  skippedReadOnlyCount: res.skippedReadOnlyCount ?? 0,
                },
              });
              return false;
            }
            const preferredActiveNote =
              res.isDirectory && state.activeNotePath !== null
                ? rewriteRenamedPathKey(
                    state.activeNotePath,
                    res.oldPath,
                    res.newPath,
                    true,
                  )
                : res.isDirectory
                  ? undefined
                  : res.newPath;
            await syncVaultTreeFromBridge(
              bridge,
              state.activeVault.id,
              preferredActiveNote,
            );
            const rewrittenLinkCount = res.rewrittenLinksCount ?? 0;
            const rewrittenFileCount = res.rewrittenFiles ?? 0;
            const skippedReadOnlyCount = res.skippedReadOnlyCount ?? 0;
            const itemName = res.newPath.split(/[\\/]/).pop() ?? cleanNewName;
            set((prev) => ({
              ...remapRenamedVaultState(
                prev,
                res.oldPath,
                res.newPath,
                res.isDirectory,
              ),
              pendingLinkUpdatePrompt: null,
              linkUpdateToast:
                rewrittenLinkCount > 0 || skippedReadOnlyCount > 0
                  ? {
                      id: `toast-${Date.now().toString(36)}`,
                      action: "rename",
                      itemName,
                      rewrittenFileCount,
                      rewrittenLinkCount,
                      skippedReadOnlyCount,
                    }
                  : prev.linkUpdateToast,
              creationWarning:
                res.hiddenByGlob === true
                  ? {
                      reason: "glob-hidden",
                      sourceRefId: res.sourceRefId,
                      relativePath: res.relativePath,
                      filePath: res.newPath,
                      ...(res.globWarning !== undefined
                        ? { detail: res.globWarning }
                        : {}),
                    }
                  : null,
            }));
            if (get().profile !== null) {
              const updatedState = get();
              persistProfilePatchSafely({
                itemCustomizations: updatedState.itemCustomizations,
                fileGroups: updatedState.fileGroups,
              });
            }
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
              pendingLinkUpdatePrompt: null,
            });
            return false;
          }
        }

        if (existingNode === null) {
          return false;
        }
        const source = state.activeVault.sources.find(
          (s) => s.id === existingNode.sourceRefId,
        );
        if (
          existingNode.access === "read-only" ||
          (source !== undefined && getSourceRefAccess(source) === "read-only")
        ) {
          set({
            recoveryError: sanitizeUserErrorMessage(
              new Error(
                `SOURCE_READ_ONLY: SourceRef "${existingNode.sourceRefId}" is read-only.`,
              ),
              state.locale,
            ),
          });
          return false;
        }

        const slashIdx = Math.max(
          oldPath.lastIndexOf("/"),
          oldPath.lastIndexOf("\\"),
        );
        const parentPrefix = slashIdx >= 0 ? oldPath.slice(0, slashIdx) : "";
        const newPath =
          parentPrefix.length > 0
            ? `${parentPrefix}/${cleanNewName}`
            : cleanNewName;
        const parentNode = findParentFolderInTree(
          state.explorerSources,
          existingNode.id,
        );
        const siblings = (parentNode?.children ?? state.explorerSources)
          .filter((item) => item.id !== existingNode.id)
          .map((item) => item.name);
        if (
          siblings.some(
            (sib) => sib.toLowerCase() === cleanNewName.toLowerCase(),
          )
        ) {
          set({
            recoveryError: getWorkbenchTranslations(state.locale)
              .explorerRenameCollisionError,
          });
          return false;
        }

        const nextNodes = updateNodeRenameInTree(
          state.explorerSources,
          oldPath,
          newPath,
          cleanNewName,
        );
        set((prev) => ({
          explorerSources: nextNodes,
          ...remapRenamedVaultState(
            prev,
            oldPath,
            newPath,
            existingNode.kind === "folder",
          ),
        }));
        return true;
      },

      trashVaultItem: async (itemPath, options) => {
        const state = get();
        if (state.activeVault === null) {
          return false;
        }
        const existingNode = findNodeByPathInTree(
          state.explorerSources,
          itemPath,
        );
        const itemName =
          existingNode?.name ?? itemPath.split(/[\\/]/).pop() ?? itemPath;
        const bridge = getKveriaBridge();
        if (bridge?.trashVaultItem !== undefined) {
          try {
            const res = await bridge.trashVaultItem({
              vaultId: state.activeVault.id,
              itemPath,
              ...(options?.confirmedNonEmpty !== undefined
                ? { confirmedNonEmpty: options.confirmedNonEmpty }
                : {}),
              ...(options?.allowPermanentDeleteFallback !== undefined
                ? {
                    allowPermanentDeleteFallback:
                      options.allowPermanentDeleteFallback,
                  }
                : {}),
            });
            if (!res.ok && res.requiresConfirmation === true && res.reason) {
              set({
                pendingTrashConfirmation: {
                  itemPath: res.itemPath,
                  itemName,
                  isDirectory: res.isDirectory,
                  reason: res.reason,
                  ...(res.entryCount !== undefined
                    ? { entryCount: res.entryCount }
                    : {}),
                  ...(options?.confirmedNonEmpty !== undefined
                    ? { confirmedNonEmpty: options.confirmedNonEmpty }
                    : {}),
                  ...(res.errorMessage !== undefined
                    ? { errorMessage: res.errorMessage }
                    : {}),
                },
              });
              return false;
            }
            const prevActive = state.activeNotePath;
            const preferredAfter =
              prevActive !== null &&
              !isPathInsideScope(prevActive, res.itemPath, res.isDirectory)
                ? prevActive
                : undefined;
            await syncVaultTreeFromBridge(
              bridge,
              state.activeVault.id,
              preferredAfter,
            );
            set((prev) => ({
              pendingTrashConfirmation: null,
              ...removePathsFromVaultState(
                prev,
                res.itemPath,
                res.isDirectory,
                prev.explorerSources,
              ),
            }));
            if (get().profile !== null) {
              const updatedState = get();
              persistProfilePatchSafely({
                itemCustomizations: updatedState.itemCustomizations,
                fileGroups: updatedState.fileGroups,
              });
            }
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
              pendingTrashConfirmation: null,
            });
            return false;
          }
        }

        if (existingNode === null) {
          return false;
        }
        if (existingNode.parentId === null) {
          set({
            recoveryError: getWorkbenchTranslations(state.locale)
              .explorerDetachSourceAction,
          });
          return false;
        }
        const source = state.activeVault.sources.find(
          (s) => s.id === existingNode.sourceRefId,
        );
        if (
          existingNode.access === "read-only" ||
          (source !== undefined && getSourceRefAccess(source) === "read-only")
        ) {
          set({
            recoveryError: sanitizeUserErrorMessage(
              new Error(
                `SOURCE_READ_ONLY: SourceRef "${existingNode.sourceRefId}" is read-only.`,
              ),
              state.locale,
            ),
          });
          return false;
        }
        const childCount = existingNode.children?.length ?? 0;
        if (
          existingNode.kind === "folder" &&
          childCount > 0 &&
          options?.confirmedNonEmpty !== true
        ) {
          set({
            pendingTrashConfirmation: {
              itemPath: existingNode.path,
              itemName: existingNode.name,
              isDirectory: true,
              reason: "non_empty_folder",
              entryCount: childCount,
            },
          });
          return false;
        }
        const nextNodes = removeNodeByPathFromTree(
          state.explorerSources,
          existingNode.path,
        );
        set((prev) => ({
          explorerSources: nextNodes,
          pendingTrashConfirmation: null,
          ...removePathsFromVaultState(
            prev,
            existingNode.path,
            existingNode.kind === "folder",
            nextNodes,
          ),
        }));
        return true;
      },

      detachVaultSource: async (sourceRefId) => {
        const state = get();
        if (state.activeVault === null) {
          return false;
        }
        const rootNode = findRootFolderForSource(
          state.explorerSources,
          sourceRefId,
        );
        const bridge = getKveriaBridge();
        if (bridge?.detachVaultSource !== undefined) {
          try {
            const res = await bridge.detachVaultSource({
              vaultId: state.activeVault.id,
              sourceRefId,
            });
            const removedRootPath = res.detachedRootPath ?? rootNode?.path;
            const prevActive = state.activeNotePath;
            const preferredAfter =
              prevActive !== null &&
              (removedRootPath === undefined ||
                !isPathInsideScope(prevActive, removedRootPath, true))
                ? prevActive
                : undefined;
            set({ activeVault: res.manifest });
            await syncVaultTreeFromBridge(
              bridge,
              res.manifest.id,
              preferredAfter,
            );
            set((prev) => ({
              pendingDetachConfirmation: null,
              ...(removedRootPath !== undefined
                ? removePathsFromVaultState(
                    prev,
                    removedRootPath,
                    true,
                    prev.explorerSources,
                  )
                : {}),
            }));
            if (get().profile !== null) {
              const updatedState = get();
              persistProfilePatchSafely({
                itemCustomizations: updatedState.itemCustomizations,
                fileGroups: updatedState.fileGroups,
              });
            }
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
              pendingDetachConfirmation: null,
            });
            return false;
          }
        }

        if (state.activeVault.sources.length <= 1) {
          set({
            recoveryError: getWorkbenchTranslations(state.locale)
              .explorerDetachSourceLastTooltip,
            pendingDetachConfirmation: null,
          });
          return false;
        }
        const remainingSources = state.activeVault.sources.filter(
          (s) => s.id !== sourceRefId,
        );
        const currentDefaultId = state.activeVault.defaultTargetSourceId;
        const currentDefaultValid =
          currentDefaultId !== undefined &&
          currentDefaultId !== sourceRefId &&
          remainingSources.some(
            (s) =>
              s.id === currentDefaultId &&
              getSourceRefAccess(s) === "read-write",
          );
        const fallbackDefaultId = currentDefaultValid
          ? currentDefaultId
          : remainingSources.find((s) => getSourceRefAccess(s) === "read-write")
              ?.id;
        const nextNodes = state.explorerSources.filter(
          (n) => n.sourceRefId !== sourceRefId,
        );
        const removedPath = rootNode?.path;
        set((prev) => {
          const restVault = { ...prev.activeVault! };
          delete (restVault as { defaultTargetSourceId?: string })
            .defaultTargetSourceId;
          return {
            activeVault: {
              ...restVault,
              ...(fallbackDefaultId !== undefined
                ? { defaultTargetSourceId: fallbackDefaultId }
                : {}),
              sources: remainingSources,
            },
            explorerSources: nextNodes,
            pendingDetachConfirmation: null,
            ...(removedPath !== undefined
              ? removePathsFromVaultState(prev, removedPath, true, nextNodes)
              : {}),
          };
        });
        return true;
      },

      moveOrCopyVaultItem: async ({
        itemPath,
        targetDirPath,
        targetSourceRefId,
        mode,
        linkPolicy,
      }) => {
        const state = get();
        if (state.activeVault === null) {
          return false;
        }
        const bridge = getKveriaBridge();
        if (bridge?.moveVaultItem !== undefined) {
          try {
            const res = await bridge.moveVaultItem({
              vaultId: state.activeVault.id,
              itemPath,
              ...(targetDirPath !== undefined ? { targetDirPath } : {}),
              ...(targetSourceRefId !== undefined ? { targetSourceRefId } : {}),
              mode,
              ...(linkPolicy !== undefined ? { linkPolicy } : {}),
            });
            if (
              res.ok === false &&
              res.requiresConfirmation === true &&
              res.reason === "link_update_prompt"
            ) {
              set({
                pendingCrossSourceMovePrompt: null,
                pendingLinkUpdatePrompt: {
                  action: "move",
                  itemPath,
                  itemName: itemPath.split(/[\\/]/).pop() ?? itemPath,
                  ...(targetDirPath !== undefined ? { targetDirPath } : {}),
                  ...(targetSourceRefId !== undefined
                    ? { targetSourceRefId }
                    : {}),
                  pendingFileCount: res.pendingFileCount ?? 0,
                  pendingLinkCount: res.pendingLinkCount ?? 0,
                  skippedReadOnlyCount: res.skippedReadOnlyCount ?? 0,
                },
              });
              return false;
            }
            const preferredActiveNote =
              mode === "move"
                ? res.isDirectory && state.activeNotePath !== null
                  ? rewriteRenamedPathKey(
                      state.activeNotePath,
                      res.oldPath,
                      res.newPath,
                      true,
                    )
                  : res.isDirectory
                    ? undefined
                    : res.newPath
                : (state.activeNotePath ?? undefined);
            await syncVaultTreeFromBridge(
              bridge,
              state.activeVault.id,
              preferredActiveNote,
            );
            const itemName = res.newPath.split(/[\\/]/).pop() ?? res.newPath;
            set((prev) => ({
              ...(mode === "move"
                ? remapRenamedVaultState(
                    prev,
                    res.oldPath,
                    res.newPath,
                    res.isDirectory,
                  )
                : {}),
              pendingCrossSourceMovePrompt: null,
              pendingLinkUpdatePrompt: null,
              linkUpdateToast:
                mode === "move" &&
                (res.rewrittenLinkCount > 0 || res.skippedReadOnlyCount > 0)
                  ? {
                      id: `toast-${Date.now().toString(36)}`,
                      action: "move",
                      itemName,
                      rewrittenFileCount: res.rewrittenFileCount,
                      rewrittenLinkCount: res.rewrittenLinkCount,
                      skippedReadOnlyCount: res.skippedReadOnlyCount,
                    }
                  : prev.linkUpdateToast,
              creationWarning:
                res.hiddenByGlob === true
                  ? {
                      reason: "glob-hidden",
                      sourceRefId: res.sourceRefId,
                      relativePath: res.relativePath,
                      filePath: res.newPath,
                      ...(res.globWarning !== undefined
                        ? { detail: res.globWarning }
                        : {}),
                    }
                  : null,
            }));
            if (mode === "move" && get().profile !== null) {
              const updatedState = get();
              persistProfilePatchSafely({
                itemCustomizations: updatedState.itemCustomizations,
                fileGroups: updatedState.fileGroups,
              });
            }
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
              pendingCrossSourceMovePrompt: null,
              pendingLinkUpdatePrompt: null,
            });
            return false;
          }
        }

        const existingNode = findNodeByPathInTree(
          state.explorerSources,
          itemPath,
        );
        const destFolder =
          targetDirPath !== undefined
            ? findFolderByPathInTree(state.explorerSources, targetDirPath)
            : targetSourceRefId !== undefined
              ? findRootFolderForSource(
                  state.explorerSources,
                  targetSourceRefId,
                )
              : null;
        if (
          existingNode === null ||
          destFolder === null ||
          existingNode.parentId === null
        ) {
          return false;
        }
        const originSource = state.activeVault.sources.find(
          (s) => s.id === existingNode.sourceRefId,
        );
        const destSource = state.activeVault.sources.find(
          (s) => s.id === destFolder.sourceRefId,
        );
        const originAccess =
          existingNode.access ??
          (originSource !== undefined
            ? getSourceRefAccess(originSource)
            : "read-write");
        const destAccess =
          destFolder.access ??
          (destSource !== undefined
            ? getSourceRefAccess(destSource)
            : "read-write");
        if (destAccess === "read-only") {
          return false;
        }
        if (mode === "move" && originAccess === "read-only") {
          return false;
        }
        const cleanExistingPath = existingNode.path.replace(/[\\/]+$/, "");
        const cleanDestPath = destFolder.path.replace(/[\\/]+$/, "");
        if (
          cleanDestPath === cleanExistingPath ||
          cleanDestPath.startsWith(`${cleanExistingPath}/`)
        ) {
          return false;
        }
        const newPath = `${cleanDestPath}/${existingNode.name}`;
        if (
          existingNode.parentId === destFolder.id ||
          findNodeByPathInTree(state.explorerSources, newPath) !== null
        ) {
          return false;
        }
        const copySuffix = Date.now().toString(36);
        const rewriteSubtree = (
          node: VaultExplorerNode,
          nextParentId: string,
          nextParentPath: string,
        ): VaultExplorerNode => {
          const rewrittenPath = `${nextParentPath}/${node.name}`;
          const nextId =
            mode === "move"
              ? node.id
              : `${node.kind}:${destFolder.sourceRefId}:${rewrittenPath}:${copySuffix}`;
          return {
            ...node,
            id: nextId,
            parentId: nextParentId,
            sourceRefId: destFolder.sourceRefId,
            access: destAccess,
            path: rewrittenPath,
            ...(node.children !== undefined
              ? {
                  children: node.children.map((child) =>
                    rewriteSubtree(child, nextId, rewrittenPath),
                  ),
                }
              : {}),
          };
        };
        if (mode === "move") {
          const pruned = removeNodeByPathFromTree(
            state.explorerSources,
            existingNode.path,
          );
          const movedNode = rewriteSubtree(
            existingNode,
            destFolder.id,
            cleanDestPath,
          );
          const nextNodes = insertChildNodeIntoFolder(
            pruned,
            destFolder.id,
            movedNode,
          );
          set((prev) => ({
            explorerSources: nextNodes,
            pendingCrossSourceMovePrompt: null,
            ...remapRenamedVaultState(
              prev,
              existingNode.path,
              newPath,
              existingNode.kind === "folder",
            ),
          }));
        } else {
          const copiedNode = rewriteSubtree(
            existingNode,
            destFolder.id,
            cleanDestPath,
          );
          const nextNodes = insertChildNodeIntoFolder(
            state.explorerSources,
            destFolder.id,
            copiedNode,
          );
          set({
            explorerSources: nextNodes,
            pendingCrossSourceMovePrompt: null,
          });
        }
        return true;
      },

      requestDetachVaultSource: (sourceRefId) => {
        const state = get();
        if (state.activeVault === null) {
          return;
        }
        const source = state.activeVault.sources.find(
          (s) => s.id === sourceRefId,
        );
        const rootNode = findRootFolderForSource(
          state.explorerSources,
          sourceRefId,
        );
        if (source === undefined && rootNode === null) {
          return;
        }
        set({
          pendingDetachConfirmation: {
            sourceRefId,
            label: source?.label ?? rootNode?.name ?? sourceRefId,
            rootPath: rootNode?.path ?? source?.rootUri ?? sourceRefId,
          },
        });
      },

      requestCrossSourceMovePrompt: (prompt) => {
        set({ pendingCrossSourceMovePrompt: prompt });
      },

      resolvePendingTrashConfirmation: async (confirmed) => {
        const pending = get().pendingTrashConfirmation;
        if (pending === null) {
          return false;
        }
        if (!confirmed) {
          set({ pendingTrashConfirmation: null });
          return false;
        }
        set({ pendingTrashConfirmation: null });
        if (pending.reason === "non_empty_folder") {
          return await get().trashVaultItem(pending.itemPath, {
            confirmedNonEmpty: true,
          });
        }
        return await get().trashVaultItem(pending.itemPath, {
          confirmedNonEmpty: pending.confirmedNonEmpty ?? true,
          allowPermanentDeleteFallback: true,
        });
      },

      resolvePendingDetachConfirmation: async (confirmed) => {
        const pending = get().pendingDetachConfirmation;
        if (pending === null) {
          return false;
        }
        set({ pendingDetachConfirmation: null });
        if (!confirmed) {
          return false;
        }
        return await get().detachVaultSource(pending.sourceRefId);
      },

      resolvePendingCrossSourceMove: async (decision) => {
        const pending = get().pendingCrossSourceMovePrompt;
        if (pending === null) {
          return false;
        }
        set({ pendingCrossSourceMovePrompt: null });
        if (decision === "cancel") {
          return false;
        }
        return await get().moveOrCopyVaultItem({
          itemPath: pending.itemPath,
          targetDirPath: pending.targetDirPath,
          targetSourceRefId: pending.targetSourceRefId,
          mode: decision,
        });
      },

      resolvePendingLinkUpdatePrompt: async (decision) => {
        const pending = get().pendingLinkUpdatePrompt;
        if (pending === null) {
          return false;
        }
        set({ pendingLinkUpdatePrompt: null });
        if (decision === "cancel") {
          return false;
        }
        if (pending.action === "rename" && pending.newName !== undefined) {
          return await get().renameVaultItem(
            pending.itemPath,
            pending.newName,
            {
              linkPolicy: decision,
            },
          );
        }
        return await get().moveOrCopyVaultItem({
          itemPath: pending.itemPath,
          ...(pending.targetDirPath !== undefined
            ? { targetDirPath: pending.targetDirPath }
            : {}),
          ...(pending.targetSourceRefId !== undefined
            ? { targetSourceRefId: pending.targetSourceRefId }
            : {}),
          mode: "move",
          linkPolicy: decision,
        });
      },

      dismissLinkUpdateToast: () => {
        set({ linkUpdateToast: null });
      },

      updateVaultSettings: async (patch) => {
        const state = get();
        if (state.activeVault === null) {
          return false;
        }
        const bridge = getKveriaBridge();
        if (bridge?.updateVaultSettings !== undefined) {
          try {
            const res = await bridge.updateVaultSettings({
              vaultId: state.activeVault.id,
              ...patch,
            });
            set({ activeVault: res.manifest });
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
            });
            return false;
          }
        }
        set({
          activeVault: {
            ...state.activeVault,
            ...(patch.newFilePlacement !== undefined
              ? { newFilePlacement: patch.newFilePlacement }
              : {}),
            ...(patch.defaultTargetSourceId !== undefined
              ? { defaultTargetSourceId: patch.defaultTargetSourceId }
              : {}),
            ...(patch.linkUpdatePolicy !== undefined
              ? { linkUpdatePolicy: patch.linkUpdatePolicy }
              : {}),
          },
        });
        return true;
      },

      attachExternalFolder: async ({ rootUri, access, label }) => {
        const state = get();
        const cleanRoot = rootUri.trim();
        if (state.activeVault === null || cleanRoot.length === 0) {
          return null;
        }
        const bridge = getKveriaBridge();
        if (bridge?.attachVaultSource !== undefined) {
          try {
            const res = await bridge.attachVaultSource({
              vaultId: state.activeVault.id,
              rootUri: cleanRoot,
              access,
              ...(label !== undefined && label.trim().length > 0
                ? { label: label.trim() }
                : {}),
            });
            set({ activeVault: res.manifest });
            await syncVaultTreeFromBridge(bridge, res.manifest.id);
            return res.source;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
            });
            return null;
          }
        }

        const baseName =
          label?.trim() ||
          cleanRoot.split(/[\\/]/).filter(Boolean).pop() ||
          "external";
        const slug =
          baseName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "") || "external";
        const taken = new Set(state.activeVault.sources.map((s) => s.id));
        let sourceId = slug;
        let suffix = 2;
        while (taken.has(sourceId)) {
          sourceId = `${slug}-${suffix}`;
          suffix += 1;
        }
        const newSource: SourceRef = {
          id: sourceId,
          label: baseName,
          rootUri: cleanRoot,
          includeGlobs: ["**/*"],
          excludeGlobs: ["**/.git/**", "**/node_modules/**"],
          access,
          respectGitignore: true,
        };
        let nextSources = [...state.activeVault.sources, newSource];
        let nextDefaultId = state.activeVault.defaultTargetSourceId;
        if (
          nextDefaultId === undefined &&
          !nextSources.some((s) => getSourceRefAccess(s) === "read-write")
        ) {
          const home = createDefaultManagedVaultHomeSource();
          nextSources = [...nextSources, home];
          nextDefaultId = home.id;
        }
        const nextManifest: VaultManifest = {
          ...state.activeVault,
          ...(nextDefaultId !== undefined
            ? { defaultTargetSourceId: nextDefaultId }
            : {}),
          sources: nextSources,
        };
        const folderNode: VaultExplorerNode = {
          id: `src-${sourceId}`,
          parentId: null,
          name: baseName,
          path: cleanRoot,
          kind: "folder",
          status: "synced",
          sourceRefId: sourceId,
          access,
          expanded: true,
          children: [],
        };
        set((prev) => ({
          activeVault: nextManifest,
          explorerSources: [...prev.explorerSources, folderNode],
          activeExplorerNodeId: folderNode.id,
        }));
        return newSource;
      },

      setActiveFileGroupId: (groupId) => {
        set({ activeFileGroupId: groupId });
      },

      dismissCreationWarning: () => {
        set({ creationWarning: null });
      },

      enableVimPreviewWithCommand: (command) => {
        const parsed = verifyVimActivationCommand(command);
        if (!parsed.accepted || parsed.enableVim === undefined) {
          set({ lastVimError: command });
          return false;
        }
        set({
          vimPreviewEnabled: parsed.enableVim,
          lastVimError: null,
        });
        if (get().profile !== null) {
          persistProfilePatchSafely({ vimPreviewEnabled: parsed.enableVim });
        }
        return true;
      },

      setVimPreviewEnabled: (enabled) => {
        set({
          vimPreviewEnabled: enabled,
          lastVimError: null,
        });
        if (get().profile !== null) {
          persistProfilePatchSafely({ vimPreviewEnabled: enabled });
        }
      },

      toggleSidebar: () => {
        set((prev) => ({ sidebarOpen: !prev.sidebarOpen }));
      },

      setSidebarOpen: (open) => {
        set({ sidebarOpen: open });
      },

      toggleInspector: () => {
        set((prev) => ({ inspectorOpen: !prev.inspectorOpen }));
      },

      setInspectorOpen: (open) => {
        set({ inspectorOpen: open });
      },

      setCommandPaletteOpen: (open, mode) => {
        set((prev) => ({
          commandPaletteOpen: open,
          commandPaletteMode: mode ?? prev.commandPaletteMode,
        }));
      },

      setVaultGrepOpen: (open) => {
        set((prev) => ({
          vaultGrepOpen: open,
          ...(open ? {} : { vaultGrepLoading: false }),
          ...(open && prev.vaultGrepError !== null
            ? { vaultGrepError: null }
            : {}),
        }));
      },

      setVaultGrepQuery: (query) => {
        set({ vaultGrepQuery: query });
      },

      setVaultGrepMode: (mode) => {
        set({ vaultGrepMode: mode, vaultGrepError: null });
      },

      setVaultGrepCaseSensitive: (caseSensitive) => {
        set({ vaultGrepCaseSensitive: caseSensitive });
      },

      runVaultGrep: async (overrides) => {
        const reqSeq = ++latestVaultGrepReqSeq;
        const state = get();
        const pattern = overrides?.pattern ?? state.vaultGrepQuery;
        const mode = overrides?.mode ?? state.vaultGrepMode;
        const caseSensitive =
          overrides?.caseSensitive ?? state.vaultGrepCaseSensitive;

        if (pattern.length === 0) {
          set({
            vaultGrepQuery: pattern,
            vaultGrepMode: mode,
            vaultGrepCaseSensitive: caseSensitive,
            vaultGrepLoading: false,
            vaultGrepError: null,
            vaultGrepResult: null,
          });
          return null;
        }

        if (mode === "regex") {
          try {
            validateSafeRegexPattern(pattern);
            new RegExp(pattern, caseSensitive ? "g" : "gi");
          } catch (error: unknown) {
            const detail =
              error instanceof Error ? error.message : String(error);
            set({
              vaultGrepQuery: pattern,
              vaultGrepMode: mode,
              vaultGrepCaseSensitive: caseSensitive,
              vaultGrepLoading: false,
              vaultGrepError: detail,
              vaultGrepResult: null,
            });
            return null;
          }
        }

        set({
          vaultGrepQuery: pattern,
          vaultGrepMode: mode,
          vaultGrepCaseSensitive: caseSensitive,
          vaultGrepLoading: true,
          vaultGrepError: null,
        });

        try {
          const bridge = getKveriaBridge();
          if (bridge?.vaultGrep !== undefined && state.activeVault !== null) {
            const response = await bridge.vaultGrep({
              vaultId: state.activeVault.id,
              pattern,
              mode,
              caseSensitive,
              ...(overrides?.sourceId !== undefined
                ? { sourceId: overrides.sourceId }
                : {}),
              maxMatches: overrides?.maxMatches ?? 200,
            });
            if (reqSeq !== latestVaultGrepReqSeq) {
              return null;
            }
            const result: VaultGrepResult = {
              matches: response.matches,
              totalMatches: response.totalMatches,
              truncated: response.truncated,
              searchedFiles: response.searchedFiles,
              skippedBinaryFiles: response.skippedBinaryFiles,
              skippedOversizeFiles: response.skippedOversizeFiles,
            };
            set({
              vaultGrepLoading: false,
              vaultGrepError: null,
              vaultGrepResult: result,
            });
            return result;
          }

          const docs = collectInMemoryGrepDocs(
            state.explorerSources,
            state.noteBuffersByPath,
            state.activeNotePath,
            state.activeDocumentText,
          );
          const result = grepInMemoryDocuments(docs, {
            pattern,
            mode,
            caseSensitive,
            ...(overrides?.sourceId !== undefined
              ? { sourceId: overrides.sourceId }
              : {}),
            maxMatches: overrides?.maxMatches ?? 200,
          });
          if (reqSeq !== latestVaultGrepReqSeq) {
            return null;
          }
          set({
            vaultGrepLoading: false,
            vaultGrepError: null,
            vaultGrepResult: result,
          });
          return result;
        } catch (error: unknown) {
          if (reqSeq !== latestVaultGrepReqSeq) {
            return null;
          }
          set({
            vaultGrepLoading: false,
            vaultGrepError: sanitizeUserErrorMessage(error, get().locale),
            vaultGrepResult: null,
          });
          return null;
        }
      },

      jumpToVaultGrepMatch: (match, openInNewTab = false) => {
        const state = get();
        const matchingNode = findExplorerNodeForGrepMatch(
          state.explorerSources,
          match,
        );

        if (matchingNode !== null && matchingNode.kind === "media") {
          set({ vaultGrepOpen: false });
          get().selectExplorerNode(matchingNode.id, { openInNewTab });
          return;
        }

        const targetPath = matchingNode?.path ?? match.docPath;
        const fileName =
          matchingNode?.name ??
          targetPath.split(/[\\/]/).pop() ??
          match.relativePath;

        set((prev) => {
          const existingBuffer = prev.noteBuffersByPath[targetPath];
          const nextLayout = ensurePanelVisible(
            prev.workspaceLayout,
            "notes",
            openInNewTab
              ? {
                  key: `note:${targetPath}`,
                  title: fileName,
                  notePath: targetPath,
                }
              : {
                  title: fileName,
                  notePath: targetPath,
                },
          );
          const nextText = existingBuffer?.text ?? matchingNode?.documentText;
          const nextLastSaved =
            existingBuffer?.lastSavedText ?? matchingNode?.documentText;
          const nextDirty = existingBuffer?.dirty ?? false;
          const nextSeq = ++nextJumpSeq;

          return {
            vaultGrepOpen: false,
            activeExplorerNodeId: matchingNode?.id ?? prev.activeExplorerNodeId,
            activeTabId: "notes",
            activeNotePath: targetPath,
            noteSaveNotice: null,
            cursorUtf8Offset: match.utf8ByteOffset,
            pendingJumpLocation: {
              notePath: targetPath,
              line: match.line,
              utf8ByteOffset: match.utf8ByteOffset,
              matchLength: match.matchLength,
              seq: nextSeq,
            },
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
            ...(nextText !== undefined && nextLastSaved !== undefined
              ? {
                  activeDocumentText: nextText,
                  lastSavedDocumentText: nextLastSaved,
                  noteDirty: nextDirty,
                  noteBuffersByPath: {
                    ...prev.noteBuffersByPath,
                    [targetPath]: upsertNoteBufferPreservingSyncMeta(
                      existingBuffer,
                      {
                        text: nextText,
                        lastSavedText: nextLastSaved,
                        dirty: nextDirty,
                      },
                    ),
                  },
                }
              : {}),
          };
        });

        void get().loadNotePathIntoBuffer(targetPath);
      },

      setVaultSearchTier: (tier) => {
        set({
          vaultSearchTier: tier,
          vaultGrepError: null,
          qcceError: null,
        });
      },

      openQcceSearchDialog: (initialQuery) => {
        set({
          vaultGrepOpen: true,
          vaultSearchTier: "qcce",
          qcceError: null,
          ...(initialQuery !== undefined ? { qcceQuery: initialQuery } : {}),
        });
        if (initialQuery !== undefined && initialQuery.trim().length > 0) {
          void get().runQcceQuery({ question: initialQuery });
        }
      },

      setQcceQuery: (query) => {
        set({ qcceQuery: query });
      },

      setQcceAsOfInput: (asOf) => {
        set({ qcceAsOfInput: asOf });
      },

      setQcceMaxCards: (maxCards) => {
        set({ qcceMaxCards: clampQcceMaxCards(maxCards) });
      },

      resetQcceQuery: () => {
        latestQcceQueryReqSeq += 1;
        const state = get();
        const rootUri =
          state.activeVault?.sources[0]?.rootUri ??
          "$KVERIA_VAULT_PATH/quickstart";
        const seededCards =
          state.activeVault !== null
            ? createDemoEvidenceCards(state.activeDocumentText, rootUri)
            : [];
        set({
          qcceQuery: "",
          qcceAsOfInput: "",
          qcceMaxCards: DEFAULT_QCCE_MAX_CARDS,
          qcceLoading: false,
          qcceError: null,
          qcceLastQuery: null,
          qcceCoverageTier: null,
          qcceDegradedToL0KeywordOnly: false,
          qcceL0FallbackNotice: null,
          qcceLocalQueryCostUsd: 0,
          qcceAsOfCommitSeq: null,
          qcceHeadCommitSeq: null,
          qcceHorizon: null,
          qcceUnextractedMatchedDocIds: [],
          l1HitExtractPlan: null,
          l1ExtractHitsLoading: false,
          l1ExtractPromptDismissed: false,
          evidenceCards: seededCards,
          groundedCardCount: countGroundedEvidenceCards(seededCards),
        });
      },

      runQcceQuery: async (overrides) => {
        const reqSeq = ++latestQcceQueryReqSeq;
        const state = get();
        const t = getWorkbenchTranslations(state.locale);
        const rawQuery = overrides?.question ?? state.qcceQuery;
        const question = rawQuery.trim();
        const rawAsOf = overrides?.asOfInput ?? state.qcceAsOfInput;
        const maxCards = clampQcceMaxCards(
          overrides?.maxCards ?? state.qcceMaxCards,
        );

        if (question.length === 0) {
          set({
            qcceQuery: rawQuery,
            qcceAsOfInput: rawAsOf,
            qcceMaxCards: maxCards,
            qcceLoading: false,
            qcceError: null,
            qcceLastQuery: null,
            qcceCoverageTier: null,
            qcceDegradedToL0KeywordOnly: false,
            qcceL0FallbackNotice: null,
            qcceUnextractedMatchedDocIds: [],
            l1HitExtractPlan: null,
            l1ExtractHitsLoading: false,
            l1ExtractPromptDismissed: false,
          });
          return null;
        }

        const { asOf, maxRevealOrdinal } = parseAsOfInput(rawAsOf);
        set({
          qcceQuery: rawQuery,
          qcceAsOfInput: rawAsOf,
          qcceMaxCards: maxCards,
          qcceLoading: true,
          qcceError: null,
        });

        try {
          const bridge = getKveriaBridge();
          if (bridge?.queryQcce !== undefined && state.activeVault !== null) {
            const response = await bridge.queryQcce({
              vaultId: state.activeVault.id,
              question,
              maxCards,
              ...(maxRevealOrdinal !== null ? { maxRevealOrdinal } : {}),
              ...(asOf !== null ? { asOf } : {}),
              locale: state.locale,
            });
            if (reqSeq !== latestQcceQueryReqSeq) {
              return null;
            }

            const mappedCards: EvidenceCard[] =
              response.evidenceCards !== undefined
                ? [...response.evidenceCards]
                : (response.qcce?.cards ?? []).map((card) => ({
                    id: card.assertionId,
                    title: `${card.subjectLabel ?? card.subjectId} · ${card.predicate} · ${card.objectLabel ?? card.objectRef}`,
                    targetKind: "note" as const,
                    status: card.needsReview
                      ? ("stale" as const)
                      : ("grounded" as const),
                    sourceId: card.docId,
                    sourcePath: card.docId,
                    quote: card.quote,
                    quoteSha256: card.quoteSha256,
                    k5Span: {
                      charStart: card.charStart,
                      charEnd: card.charEnd,
                      quote: card.quote,
                      quoteSha256: card.quoteSha256,
                      docId: card.docId,
                      blockId: card.blockId,
                    },
                    docTitle: card.docId,
                    origin: "qcce-l1" as const,
                    hopDistance: card.hopDistance,
                    revealOrdinal: card.revealOrdinal,
                    commitId: card.commitId,
                  }));

            const coverageTier: VaultCoverageTier =
              response.coverageTier ??
              response.qcce?.coverage?.tier ??
              (mappedCards.some((c) => c.origin !== "l0-fts5")
                ? "L1_PARTIAL"
                : "L0_INDEXED");
            const degraded =
              response.degradedToL0KeywordOnly ??
              (coverageTier === "L0_INDEXED" ||
                ((response.qcce?.cards?.length ?? 0) === 0 &&
                  (response.ftsHits?.length ?? 0) > 0));
            const fallbackNotice =
              response.l0FallbackNotice !== undefined
                ? response.l0FallbackNotice
                : degraded
                  ? (response.qcce?.coverage?.disclosure?.message ??
                    t.qcceL0FallbackBanner)
                  : null;
            const localCost = response.localQueryCostUsd ?? 0;
            const asOfSeq = response.asOfCommitSeq ?? maxRevealOrdinal ?? 0;
            const headSeq = response.headCommitSeq ?? asOfSeq;
            const horizon =
              response.horizon !== undefined
                ? response.horizon
                : (asOf ?? maxRevealOrdinal ?? null);

            const unextractedIds =
              response.unextractedMatchedDocIds ??
              response.qcce?.coverage?.unextractedMatchedDocIds ??
              [];
            let hitExtractPlan = response.l1ExtractPlan ?? null;
            if (
              unextractedIds.length > 0 &&
              hitExtractPlan === null &&
              bridge.vaultExtractPlan !== undefined
            ) {
              try {
                const extraction = resolveActiveExtractionProvider(
                  state.profile,
                  state.activePluginContributions,
                  state.agentSelectedProviderId,
                  state.privacyCostSettings.airGapped,
                );
                if (
                  isAgentProviderPresetBlockedByAirGap(
                    extraction.preset,
                    state.privacyCostSettings.airGapped,
                  )
                ) {
                  hitExtractPlan = null;
                } else {
                  const planRes = await bridge.vaultExtractPlan({
                    vaultId: state.activeVault.id,
                    scope: { docIds: [...unextractedIds] },
                    provider: extraction.provider,
                  });
                  if (reqSeq !== latestQcceQueryReqSeq) {
                    return null;
                  }
                  hitExtractPlan = planRes.plan;
                }
              } catch {
                hitExtractPlan = null;
              }
            }

            set({
              qcceLoading: false,
              qcceError: null,
              qcceLastQuery: question,
              qcceCoverageTier: coverageTier,
              qcceDegradedToL0KeywordOnly: degraded,
              qcceL0FallbackNotice: fallbackNotice,
              qcceLocalQueryCostUsd: localCost,
              qcceAsOfCommitSeq: asOfSeq,
              qcceHeadCommitSeq: headSeq,
              qcceHorizon: horizon,
              qcceUnextractedMatchedDocIds: unextractedIds,
              l1HitExtractPlan: hitExtractPlan,
              l1ExtractHitsLoading: false,
              l1ExtractPromptDismissed: false,
              evidenceCards: mappedCards,
              groundedCardCount: countGroundedEvidenceCards(mappedCards),
            });

            return {
              question,
              cards: mappedCards,
              coverageTier,
              degradedToL0KeywordOnly: degraded,
              l0FallbackNotice: fallbackNotice,
              localQueryCostUsd: localCost,
              asOfCommitSeq: asOfSeq,
              headCommitSeq: headSeq,
              horizon,
            };
          }

          const fallbackCards = buildInMemoryQcceFallbackCards({
            question,
            maxCards,
            explorerSources: state.explorerSources,
            noteBuffersByPath: state.noteBuffersByPath,
            activeNotePath: state.activeNotePath,
            activeDocumentText: state.activeDocumentText,
            existingCards: state.evidenceCards,
          });
          if (reqSeq !== latestQcceQueryReqSeq) {
            return null;
          }

          const coverageTier: VaultCoverageTier = "L0_INDEXED";
          const degraded = true;
          const fallbackNotice = t.qcceL0FallbackBanner;
          const asOfSeq = maxRevealOrdinal ?? 0;
          const horizon = asOf ?? maxRevealOrdinal ?? null;
          const fallbackUnextractedIds = [
            ...new Set(
              fallbackCards
                .filter((card) => card.origin === "l0-fts5")
                .map((card) => card.sourceId),
            ),
          ];
          let fallbackHitPlan: L1ExtractionBatchPlan | null = null;
          if (fallbackUnextractedIds.length > 0) {
            try {
              const extraction = resolveActiveExtractionProvider(
                state.profile,
                state.activePluginContributions,
                state.agentSelectedProviderId,
                state.privacyCostSettings.airGapped,
              );
              fallbackHitPlan = isAgentProviderPresetBlockedByAirGap(
                extraction.preset,
                state.privacyCostSettings.airGapped,
              )
                ? null
                : buildFallbackL1ExtractionPlan({
                    scope: {
                      kind: "query-hits",
                      label: fallbackUnextractedIds.length.toString(),
                      docIds: fallbackUnextractedIds,
                    },
                    explorerNodes: state.explorerSources,
                    evidenceCards: fallbackCards,
                    provider: extraction.provider,
                    locale: state.locale,
                  });
            } catch {
              fallbackHitPlan = null;
            }
          }

          set({
            qcceLoading: false,
            qcceError: null,
            qcceLastQuery: question,
            qcceCoverageTier: coverageTier,
            qcceDegradedToL0KeywordOnly: degraded,
            qcceL0FallbackNotice: fallbackNotice,
            qcceLocalQueryCostUsd: 0,
            qcceAsOfCommitSeq: asOfSeq,
            qcceHeadCommitSeq: 0,
            qcceHorizon: horizon,
            qcceUnextractedMatchedDocIds: fallbackUnextractedIds,
            l1HitExtractPlan: fallbackHitPlan,
            l1ExtractHitsLoading: false,
            l1ExtractPromptDismissed: false,
            evidenceCards: fallbackCards,
            groundedCardCount: countGroundedEvidenceCards(fallbackCards),
          });

          return {
            question,
            cards: fallbackCards,
            coverageTier,
            degradedToL0KeywordOnly: degraded,
            l0FallbackNotice: fallbackNotice,
            localQueryCostUsd: 0,
            asOfCommitSeq: asOfSeq,
            headCommitSeq: 0,
            horizon,
          };
        } catch (error: unknown) {
          if (reqSeq !== latestQcceQueryReqSeq) {
            return null;
          }
          set({
            qcceLoading: false,
            qcceError: sanitizeUserErrorMessage(error, get().locale),
          });
          return null;
        }
      },

      handoffEvidenceToAgentSynthesis: (options) => {
        const state = get();
        const t = getWorkbenchTranslations(state.locale);
        const requestedIds = options?.cardIds;
        const candidateCards =
          requestedIds !== undefined
            ? state.evidenceCards.filter((card) =>
                requestedIds.includes(card.id),
              )
            : state.evidenceFilter === "all"
              ? state.evidenceCards
              : state.evidenceCards.filter(
                  (card) => card.status === state.evidenceFilter,
                );
        const selectedCards = (
          candidateCards.length > 0 ? candidateCards : state.evidenceCards
        ).slice(0, DEFAULT_QCCE_MAX_CARDS);

        if (selectedCards.length === 0) {
          return null;
        }

        const queryText = (state.qcceLastQuery ?? state.qcceQuery).trim();
        const estimate = estimateEvidenceSynthesis(
          selectedCards,
          state.profile,
          state.privacyCostSettings.airGapped,
        );
        const context: PendingSynthesisContext = {
          id: `synth-${++nextSynthesisSeq}`,
          query: queryText,
          createdAt: new Date().toISOString(),
          cards: selectedCards,
          coverageTier: state.qcceCoverageTier ?? "L0_INDEXED",
          degradedToL0KeywordOnly: state.qcceDegradedToL0KeywordOnly,
          asOfCommitSeq: state.qcceAsOfCommitSeq ?? 0,
          estimatedTokens: estimate.estimatedTokens,
          estimatedCostUsd: estimate.estimatedCostUsd,
          isLocalProvider: estimate.isLocalProvider,
          promptPreview: buildSynthesisPromptPreview(queryText, selectedCards),
        };

        const notice = t.qcceSynthesizeHandoffNotice.replace(
          "{count}",
          String(selectedCards.length),
        );

        set((prev) => {
          const nextLayout = ensurePanelVisible(prev.workspaceLayout, "agents");
          return {
            pendingSynthesisContext: context,
            synthesisHandoffNotice: notice,
            vaultGrepOpen: false,
            activeTabId: "agents",
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          };
        });

        return context;
      },

      clearPendingSynthesisContext: () => {
        set({
          pendingSynthesisContext: null,
          synthesisHandoffNotice: null,
        });
      },

      openL1ExtractConsent: async (scope) => {
        latestL1PlanReqSeq += 1;
        set({
          l1ExtractDialogOpen: true,
          l1ExtractScope: scope,
          l1ExtractPlan: null,
          l1ExtractPlanLoading: true,
          l1ExtractPlanError: null,
          l1ExtractError: null,
          l1ExtractNotice: null,
        });
        await loadL1ExtractionPlanForScope(scope);
      },

      closeL1ExtractConsent: () => {
        if (get().l1ExtractRunning) {
          return;
        }
        latestL1PlanReqSeq += 1;
        set({
          l1ExtractDialogOpen: false,
          l1ExtractScope: null,
          l1ExtractPlan: null,
          l1ExtractPlanLoading: false,
          l1ExtractPlanError: null,
          l1ExtractError: null,
        });
      },

      retryL1ExtractPlan: async () => {
        const scope = get().l1ExtractScope;
        if (scope === null) {
          return;
        }
        await loadL1ExtractionPlanForScope(scope);
      },

      confirmL1Extract: async () => {
        const state = get();
        const scope = state.l1ExtractScope;
        const plan = state.l1ExtractPlan;
        const t = getWorkbenchTranslations(state.locale);
        const { preset, provider } = resolveActiveExtractionProvider(
          state.profile,
          state.activePluginContributions,
          state.agentSelectedProviderId,
          state.privacyCostSettings.airGapped,
        );
        if (
          isAgentProviderPresetBlockedByAirGap(
            preset,
            state.privacyCostSettings.airGapped,
          )
        ) {
          set({
            l1ExtractError: t.l1ExtractAirGapBlocked.replace(
              "{provider}",
              preset.label,
            ),
          });
          return false;
        }
        if (
          scope === null ||
          plan === null ||
          state.l1ExtractRunning ||
          plan.totalDocuments === 0
        ) {
          return false;
        }
        const bridge = getKveriaBridge();
        set({ l1ExtractRunning: true, l1ExtractError: null });
        try {
          if (
            bridge?.vaultExtractRun !== undefined &&
            state.activeVault !== null
          ) {
            const scopeRequest = buildVaultExtractScopeRequest(scope);
            const res = await bridge.vaultExtractRun({
              vaultId: state.activeVault.id,
              ...(scopeRequest !== undefined ? { scope: scopeRequest } : {}),
              provider,
              confirmed: true,
              trigger:
                scope.kind === "query-hits" || scope.kind === "docs"
                  ? "on-demand"
                  : "batch",
            });
            const processedSet = new Set(res.processedDocIds);
            const notice = t.l1ExtractResultNoticeFormat
              .replace("{processed}", String(res.processedDocIds.length))
              .replace("{failed}", String(res.failedDocs.length));
            set((prev) => {
              const remaining = prev.qcceUnextractedMatchedDocIds.filter(
                (docId) => !processedSet.has(docId),
              );
              return {
                l1ExtractRunning: false,
                l1ExtractDialogOpen: false,
                l1ExtractScope: null,
                l1ExtractPlan: null,
                l1ExtractPlanError: null,
                l1ExtractNotice: notice,
                qcceUnextractedMatchedDocIds: remaining,
                l1HitExtractPlan:
                  remaining.length === 0 ? null : prev.l1HitExtractPlan,
                l1ExtractPromptDismissed:
                  remaining.length === 0
                    ? false
                    : prev.l1ExtractPromptDismissed,
              };
            });
            return res.status === "completed" || res.processedDocIds.length > 0;
          }

          const processedDocIds = plan.documents.map((doc) => doc.docId);
          const processedSet = new Set(processedDocIds);
          const notice = t.l1ExtractResultNoticeFormat
            .replace("{processed}", String(processedDocIds.length))
            .replace("{failed}", "0");
          set((prev) => {
            const remaining = prev.qcceUnextractedMatchedDocIds.filter(
              (docId) => !processedSet.has(docId),
            );
            return {
              l1ExtractRunning: false,
              l1ExtractDialogOpen: false,
              l1ExtractScope: null,
              l1ExtractPlan: null,
              l1ExtractPlanError: null,
              l1ExtractNotice: notice,
              qcceUnextractedMatchedDocIds: remaining,
              l1HitExtractPlan:
                remaining.length === 0 ? null : prev.l1HitExtractPlan,
              l1ExtractPromptDismissed:
                remaining.length === 0 ? false : prev.l1ExtractPromptDismissed,
            };
          });
          return true;
        } catch (error: unknown) {
          set({
            l1ExtractRunning: false,
            l1ExtractError: sanitizeUserErrorMessage(error, get().locale),
          });
          return false;
        }
      },

      setL1AutoExtractLocalOnly: (enabled) => {
        const state = get();
        if (!enabled) {
          set({ l1AutoExtractLocalOnly: false });
          return;
        }
        const plan = state.l1ExtractPlan ?? state.l1HitExtractPlan;
        const freeLocal =
          plan !== null
            ? plan.isFreeLocalModel
            : canAutoExtractWithActiveProvider(
                state.profile,
                state.activePluginContributions,
                state.agentSelectedProviderId,
                state.privacyCostSettings.airGapped,
              );
        set({ l1AutoExtractLocalOnly: freeLocal });
      },

      answerQcceHitsFromL0Now: () => {
        set({ l1ExtractPromptDismissed: true });
      },

      extractQcceHitDocs: async () => {
        const state = get();
        const ids = state.qcceUnextractedMatchedDocIds;
        if (ids.length === 0) {
          return;
        }
        const t = getWorkbenchTranslations(state.locale);
        set({ l1ExtractHitsLoading: true });
        try {
          await get().openL1ExtractConsent({
            kind: "query-hits",
            label: t.l1ExtractScopeQueryHitsLabel.replace(
              "{count}",
              String(ids.length),
            ),
            docIds: [...ids],
          });
        } finally {
          set({ l1ExtractHitsLoading: false });
        }
      },

      dismissQcceExtractPrompt: () => {
        set({ l1ExtractPromptDismissed: true });
      },

      toggleAgentTerminal: () => {
        set((prev) => ({ agentTerminalOpen: !prev.agentTerminalOpen }));
      },

      setPtyCapabilityApproved: (approved) => {
        set({
          ptyCapabilityApproved: approved,
          ptyError: null,
        });
        const bridge = getKveriaBridge();
        if (bridge?.setPtyApproval !== undefined) {
          void bridge.setPtyApproval({ approved }).catch((err: unknown) => {
            set({ ptyError: mapPtyErrorMessage(err, get().locale) });
          });
        }
      },

      openPtySession: async (input = {}) => {
        const state = get();
        const t = getTerminalTranslations(state.locale);
        if (!state.ptyCapabilityApproved) {
          set({
            ptyNotice: null,
            ptyError: t.errorApprovalRequired,
          });
          return null;
        }

        const bridge = getKveriaBridge();
        if (bridge?.openPty === undefined) {
          set({
            ptyNotice: null,
            ptyError: t.errorHostUnavailable,
          });
          return null;
        }

        if (bridge.setPtyApproval !== undefined) {
          await bridge.setPtyApproval({ approved: true });
        }

        const command = input.command?.trim() || "sh";
        const title = input.title?.trim() || command;
        try {
          const opened = await bridge.openPty({
            command,
            ...(input.args !== undefined ? { args: input.args } : {}),
            ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
            ...(input.cols !== undefined ? { cols: input.cols } : {}),
            ...(input.rows !== undefined ? { rows: input.rows } : {}),
            title,
          });
          const record: PtySessionRecord = {
            sessionId: opened.sessionId,
            title,
            command: opened.command,
            cwd: opened.cwd,
            cols: opened.cols,
            rows: opened.rows,
            status: "active",
            outputBuffer: "",
            pid: opened.pid,
          };
          set((prev) => ({
            ptySessions: [...prev.ptySessions, record],
            activePtySessionId: record.sessionId,
            ptyNotice: null,
            ptyError: null,
          }));
          return record;
        } catch (err: unknown) {
          set({
            ptyNotice: null,
            ptyError: mapPtyErrorMessage(err, get().locale),
          });
          return null;
        }
      },

      selectPtySession: (sessionId) => {
        const state = get();
        if (state.ptySessions.some((item) => item.sessionId === sessionId)) {
          set({ activePtySessionId: sessionId });
        }
      },

      writePtySession: async (sessionId, data) => {
        const state = get();
        const session = state.ptySessions.find(
          (item) => item.sessionId === sessionId,
        );
        if (session === undefined || session.status !== "active") {
          set({
            ptyError: getTerminalTranslations(state.locale)
              .errorSessionNotFound,
          });
          return;
        }
        const bridge = getKveriaBridge();
        if (bridge?.writePty === undefined) {
          return;
        }
        try {
          await bridge.writePty({ sessionId, data });
        } catch (err: unknown) {
          set({ ptyError: mapPtyErrorMessage(err, get().locale) });
        }
      },

      resizePtySession: async (sessionId, cols, rows) => {
        set((prev) => ({
          ptySessions: prev.ptySessions.map((item) =>
            item.sessionId === sessionId ? { ...item, cols, rows } : item,
          ),
        }));
        const bridge = getKveriaBridge();
        if (bridge?.resizePty === undefined) {
          return;
        }
        try {
          await bridge.resizePty({ sessionId, cols, rows });
        } catch (err: unknown) {
          set({ ptyError: mapPtyErrorMessage(err, get().locale) });
        }
      },

      closePtySession: async (sessionId) => {
        const bridge = getKveriaBridge();
        if (bridge?.closePty !== undefined) {
          try {
            await bridge.closePty({ sessionId });
          } catch (err: unknown) {
            set({ ptyError: mapPtyErrorMessage(err, get().locale) });
          }
        }
        set((prev) => {
          const remaining = prev.ptySessions.filter(
            (item) => item.sessionId !== sessionId,
          );
          const nextActiveId =
            prev.activePtySessionId === sessionId
              ? (remaining[remaining.length - 1]?.sessionId ?? null)
              : prev.activePtySessionId;
          return {
            ptySessions: remaining,
            activePtySessionId: nextActiveId,
          };
        });
      },

      appendPtySessionOutput: (sessionId, chunk) => {
        if (chunk.length === 0) {
          return;
        }
        set((prev) => ({
          ptySessions: prev.ptySessions.map((item) => {
            if (item.sessionId !== sessionId) {
              return item;
            }
            const combined = `${item.outputBuffer}${chunk}`;
            const bounded =
              combined.length > MAX_PTY_OUTPUT_CHARS
                ? combined.slice(combined.length - MAX_PTY_OUTPUT_CHARS)
                : combined;
            return { ...item, outputBuffer: bounded };
          }),
        }));
      },

      markPtySessionExited: (sessionId, exitCode, signal) => {
        set((prev) => ({
          ptySessions: prev.ptySessions.map((item) =>
            item.sessionId === sessionId
              ? {
                  ...item,
                  status: "exited",
                  exitCode,
                  ...(signal !== undefined ? { signal } : {}),
                }
              : item,
          ),
        }));
      },

      clearPtySessionOutput: (sessionId) => {
        set((prev) => ({
          ptySessions: prev.ptySessions.map((item) =>
            item.sessionId === sessionId ? { ...item, outputBuffer: "" } : item,
          ),
        }));
      },

      dismissPtyBanner: () => {
        set({ ptyNotice: null, ptyError: null });
      },

      setReaderCurrentPage: (pageIndex) => {
        const state = get();
        const maxIndex = Math.max(0, state.readerPages.length - 1);
        const safePage = Number.isFinite(pageIndex)
          ? Math.max(0, Math.min(maxIndex, Math.trunc(pageIndex)))
          : 0;
        set({
          readerCurrentPage: safePage,
          ...(state.readerPendingHighlight !== null &&
          state.readerPendingHighlight.pageIndex !== safePage
            ? { readerPendingHighlight: null }
            : {}),
        });
      },

      setReaderZoomPercent: (zoomPercent) => {
        set({ readerZoomPercent: clampZoomPercent(zoomPercent) });
      },

      setReaderDirection: (direction) => {
        set({ readerDirection: direction });
      },

      setReaderTwoPageSpread: (twoPageSpread) => {
        set({ readerTwoPageSpread: twoPageSpread });
      },

      enterReaderFullscreen: () => {
        const state = get();
        if (!isFocusedActiveReaderTab(state.workspaceLayout)) {
          return false;
        }
        if (!state.readerFullscreen) {
          set({ readerFullscreen: true });
        }
        return true;
      },

      exitReaderFullscreen: () => {
        if (!get().readerFullscreen) {
          return;
        }
        set({ readerFullscreen: false });
      },

      toggleReaderFullscreen: () => {
        const state = get();
        if (state.readerFullscreen) {
          set({ readerFullscreen: false });
          return false;
        }
        if (!isFocusedActiveReaderTab(state.workspaceLayout)) {
          return false;
        }
        set({ readerFullscreen: true });
        return true;
      },

      setReaderBookChapterIndex: (nextChapterIndex) => {
        const state = get();
        const chapterCount = state.readerBook?.chapters.length ?? 0;
        const clamped =
          chapterCount <= 0
            ? 0
            : Math.max(
                0,
                Math.min(
                  chapterCount - 1,
                  Number.isFinite(nextChapterIndex)
                    ? Math.trunc(nextChapterIndex)
                    : 0,
                ),
              );
        set({ readerBookChapterIndex: clamped });
      },

      setActiveVisualAnchorId: (anchorId) => {
        const state = get();
        const merged = mergeAnnotationsIntoReaderAnchors(
          state.readerPages,
          state.readerAnchors,
          state.readerAnnotations,
        );
        const target =
          anchorId === null
            ? null
            : (merged.find((item) => item.id === anchorId) ?? null);
        let targetPage = target?.pageIndex;
        if (targetPage === undefined && anchorId !== null) {
          const annotation = state.readerAnnotations.find(
            (item) => item.anchorId === anchorId,
          );
          if (annotation !== undefined) {
            targetPage = resolveReaderPageIndex(
              state.readerPages,
              annotation.pageOrEntry,
            );
          }
        }
        set({
          activeVisualAnchorId: anchorId,
          ...(targetPage !== undefined
            ? { readerCurrentPage: targetPage }
            : {}),
          ...(anchorId === null ? { readerPendingHighlight: null } : {}),
        });
      },

      addVisualBookmark: (bookmark) => {
        const state = get();
        const pageIndex =
          bookmark?.pageIndex !== undefined
            ? Math.max(
                0,
                Math.min(
                  Math.max(0, state.readerPages.length - 1),
                  Math.trunc(bookmark.pageIndex),
                ),
              )
            : state.readerCurrentPage;
        const pageItem = state.readerPages[pageIndex];
        const activeAnchor =
          state.activeVisualAnchorId !== null
            ? (state.readerAnchors.find(
                (a) => a.id === state.activeVisualAnchorId,
              ) ?? null)
            : null;
        const uniqueSuffix =
          typeof crypto !== "undefined" &&
          typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        const nextBookmark: VisualBookmark = {
          id: bookmark?.id ?? `bm-${pageIndex}-${uniqueSuffix}`,
          pageIndex,
          label:
            bookmark?.label ??
            `Page ${pageIndex + 1}${pageItem ? ` — ${pageItem.label}` : ""}`,
          createdAt: bookmark?.createdAt ?? new Date().toISOString(),
          ...(bookmark?.bbox !== undefined
            ? { bbox: bookmark.bbox }
            : activeAnchor !== null && activeAnchor.pageIndex === pageIndex
              ? { bbox: activeAnchor.bbox }
              : {}),
        };
        set({ readerBookmarks: [...state.readerBookmarks, nextBookmark] });
        return nextBookmark;
      },

      removeVisualBookmark: (bookmarkId) => {
        set((prev) => ({
          readerBookmarks: prev.readerBookmarks.filter(
            (item) => item.id !== bookmarkId,
          ),
        }));
      },

      jumpToVisualBookmark: (bookmarkId) => {
        const state = get();
        const found = state.readerBookmarks.find(
          (item) => item.id === bookmarkId,
        );
        if (found === undefined) {
          return;
        }
        const maxIndex = Math.max(0, state.readerPages.length - 1);
        set({
          readerCurrentPage: Math.max(0, Math.min(maxIndex, found.pageIndex)),
        });
      },

      loadReaderDocument: (pages, options = {}) => {
        const anchors = options.anchors ?? [];
        beginReaderDocumentTransition();
        set((prev) => {
          const docChanged =
            options.docId !== undefined && options.docId !== prev.readerDocId;
          return {
            readerPages: pages,
            readerPdfDocument: null,
            readerBook: null,
            readerBookChapterIndex: 0,
            readerEbookErrorCode: null,
            readerAnchors: anchors,
            readerAnnotations:
              options.annotations !== undefined
                ? options.annotations
                : docChanged
                  ? []
                  : prev.readerAnnotations,
            readerDocId:
              options.docId !== undefined ? options.docId : prev.readerDocId,
            readerSourcePath:
              options.sourcePath !== undefined
                ? options.sourcePath
                : prev.readerSourcePath,
            readerCurrentPage: 0,
            readerDirection: options.readingDirection ?? prev.readerDirection,
            activeVisualAnchorId: anchors[0]?.id ?? null,
            readerPendingHighlight: null,
            readerNotice: null,
            readerErrorMessage: options.errorMessage ?? null,
          };
        });
      },

      openReaderVisualDocument: async ({ docId, filePath }) => {
        const state = get();
        const bridge = getKveriaBridge();
        const requestSeq = beginReaderDocumentTransition();
        if (
          bridge?.readVisualDocument !== undefined &&
          state.activeVault !== null
        ) {
          let res: Awaited<
            ReturnType<NonNullable<KveriaRendererBridge["readVisualDocument"]>>
          >;
          try {
            res = await bridge.readVisualDocument({
              vaultId: state.activeVault.id,
              ...(docId !== undefined ? { docId } : {}),
              ...(filePath !== undefined ? { filePath } : {}),
            });
          } catch {
            if (requestSeq === latestReaderPdfLoadSeq) {
              set({
                readerNotice: getWorkbenchTranslations(state.locale)
                  .readerVisualDocumentLoadFailed,
              });
            }
            return false;
          }
          if (requestSeq !== latestReaderPdfLoadSeq) {
            return false;
          }

          let pdfDocument: PdfDocumentHandle | null = null;
          let pdfErrorMessage: string | null = null;
          const firstPage = res.pages[0];
          if (
            res.mediaKind === "pdf" &&
            res.errorMessage === undefined &&
            firstPage !== undefined &&
            firstPage.mimeType === "application/pdf"
          ) {
            try {
              const handle = await loadPdfDocumentFromSource(firstPage.src);
              if (requestSeq !== latestReaderPdfLoadSeq) {
                disposeReaderPdfDocument(handle);
                return false;
              }
              pdfDocument = handle;
            } catch {
              if (requestSeq !== latestReaderPdfLoadSeq) {
                return false;
              }
              pdfErrorMessage = getWorkbenchTranslations(
                get().locale,
              ).readerPdfDocumentLoadFailed;
            }
          }

          const localizedEbookError =
            res.ebookErrorCode !== undefined
              ? localizeEbookParseError(
                  res.ebookErrorCode,
                  state.locale,
                  res.errorMessage,
                )
              : null;

          set((prev) => {
            const nextLayout = ensurePanelVisible(
              prev.workspaceLayout,
              "reader",
            );
            return {
              readerPages: res.pages,
              readerPdfDocument: pdfDocument,
              readerBook: res.book ?? null,
              readerBookChapterIndex: 0,
              readerEbookErrorCode: res.ebookErrorCode ?? null,
              readerAnchors: [],
              readerAnnotations: res.annotations,
              readerDocId: res.docId,
              readerSourcePath: res.relativePath,
              readerCurrentPage: 0,
              readerZoomPercent: 100,
              readerDirection: res.readingDirection ?? prev.readerDirection,
              activeVisualAnchorId: null,
              readerPendingHighlight: null,
              readerErrorMessage:
                localizedEbookError ?? res.errorMessage ?? pdfErrorMessage,
              readerNotice: null,
              activeTabId: "reader",
              workspaceLayout: nextLayout,
              layoutHistory: { ...prev.layoutHistory, present: nextLayout },
            };
          });
          return true;
        }
        if (docId !== undefined && docId !== state.readerDocId) {
          set({
            readerDocId: docId,
            ...(filePath !== undefined ? { readerSourcePath: filePath } : {}),
            readerAnnotations: [],
            readerBook: null,
            readerBookChapterIndex: 0,
            readerEbookErrorCode: null,
          });
        } else if (filePath !== undefined) {
          set({ readerSourcePath: filePath });
        }
        set({ activeTabId: "reader", readerPendingHighlight: null });
        if (
          docId !== undefined &&
          bridge?.readAnnotations !== undefined &&
          state.activeVault !== null
        ) {
          await get().loadReaderAnnotations(docId, filePath ?? null);
        }
        return true;
      },

      loadReaderAnnotations: async (docId, sourcePath) => {
        const state = get();
        const targetDocId = docId !== undefined ? docId : state.readerDocId;
        set({
          readerDocId: targetDocId,
          ...(sourcePath !== undefined ? { readerSourcePath: sourcePath } : {}),
          readerNotice: null,
        });
        if (targetDocId === null) {
          set({ readerAnnotations: [] });
          return false;
        }
        const bridge = getKveriaBridge();
        if (
          bridge?.readAnnotations !== undefined &&
          state.activeVault !== null
        ) {
          try {
            const res = await bridge.readAnnotations({
              vaultId: state.activeVault.id,
              docId: targetDocId,
            });
            set({ readerAnnotations: res.annotations, readerNotice: null });
            return true;
          } catch {
            set({
              readerNotice: getWorkbenchTranslations(state.locale)
                .readerAnnotationSaveFailed,
            });
            return false;
          }
        }
        if (docId !== undefined && docId !== state.readerDocId) {
          set({ readerAnnotations: [] });
        }
        return true;
      },

      saveReaderAnnotation: async (input) => {
        const state = get();
        const docId = state.readerDocId;
        if (docId === null) {
          return false;
        }
        const bridge = getKveriaBridge();
        try {
          if (
            bridge?.upsertAnnotation !== undefined &&
            state.activeVault !== null
          ) {
            const res = await bridge.upsertAnnotation({
              vaultId: state.activeVault.id,
              docId,
              annotation: input,
            });
            set({ readerAnnotations: res.annotations, readerNotice: null });
            return true;
          }
          const existing = state.readerAnnotations.find(
            (item) => item.anchorId === input.anchorId,
          );
          const merged = mergeLocalVisualAnnotationEntry(
            existing,
            input,
            new Date().toISOString(),
          );
          set((prev) => ({
            readerAnnotations: [
              ...prev.readerAnnotations.filter(
                (item) => item.anchorId !== merged.anchorId,
              ),
              merged,
            ],
            readerNotice: null,
          }));
          return true;
        } catch {
          set({
            readerNotice: getWorkbenchTranslations(state.locale)
              .readerAnnotationSaveFailed,
          });
          return false;
        }
      },

      deleteReaderAnnotation: async (anchorId) => {
        const state = get();
        const docId = state.readerDocId;
        if (docId === null) {
          return false;
        }
        const bridge = getKveriaBridge();
        try {
          if (
            bridge?.deleteAnnotation !== undefined &&
            state.activeVault !== null
          ) {
            const res = await bridge.deleteAnnotation({
              vaultId: state.activeVault.id,
              docId,
              anchorId,
            });
            set((prev) => ({
              readerAnnotations: res.annotations,
              readerNotice: null,
              ...(prev.activeVisualAnchorId === anchorId
                ? { activeVisualAnchorId: null, readerPendingHighlight: null }
                : {}),
            }));
            return true;
          }
          set((prev) => ({
            readerAnnotations: prev.readerAnnotations.filter(
              (item) => item.anchorId !== anchorId,
            ),
            readerNotice: null,
            ...(prev.activeVisualAnchorId === anchorId
              ? { activeVisualAnchorId: null, readerPendingHighlight: null }
              : {}),
          }));
          return true;
        } catch {
          set({
            readerNotice: getWorkbenchTranslations(state.locale)
              .readerAnnotationSaveFailed,
          });
          return false;
        }
      },

      applyReaderUserOcrCorrection: async (anchorId, userCorrectedText) => {
        const state = get();
        const docId = state.readerDocId;
        if (docId === null) {
          return false;
        }
        const bridge = getKveriaBridge();
        try {
          if (
            bridge?.applyUserOcrCorrection !== undefined &&
            state.activeVault !== null
          ) {
            const res = await bridge.applyUserOcrCorrection({
              vaultId: state.activeVault.id,
              docId,
              anchorId,
              userCorrectedText,
            });
            set({ readerAnnotations: res.annotations, readerNotice: null });
            return true;
          }
          const existing = state.readerAnnotations.find(
            (item) => item.anchorId === anchorId,
          );
          if (existing === undefined) {
            return false;
          }
          const updated = applyUserOcrCorrection(existing, {
            userCorrectedText,
          });
          set((prev) => ({
            readerAnnotations: prev.readerAnnotations.map((item) =>
              item.anchorId === anchorId ? updated : item,
            ),
            readerNotice: null,
          }));
          return true;
        } catch {
          set({
            readerNotice: getWorkbenchTranslations(state.locale)
              .readerAnnotationSaveFailed,
          });
          return false;
        }
      },

      applyReaderMachineOcr: async (anchorId, machineOcrText, cropSha256) => {
        const state = get();
        const docId = state.readerDocId;
        if (docId === null) {
          return false;
        }
        const bridge = getKveriaBridge();
        try {
          if (
            bridge?.applyMachineOcr !== undefined &&
            state.activeVault !== null
          ) {
            const res = await bridge.applyMachineOcr({
              vaultId: state.activeVault.id,
              docId,
              anchorId,
              machineOcrText,
              ...(cropSha256 !== undefined ? { cropSha256 } : {}),
            });
            set({ readerAnnotations: res.annotations, readerNotice: null });
            return true;
          }
          const existing = state.readerAnnotations.find(
            (item) => item.anchorId === anchorId,
          );
          if (existing === undefined) {
            return false;
          }
          const updated = applyMachineOcrResult(existing, {
            machineOcrText,
            ...(cropSha256 !== undefined ? { cropSha256 } : {}),
          });
          set((prev) => ({
            readerAnnotations: prev.readerAnnotations.map((item) =>
              item.anchorId === anchorId ? updated : item,
            ),
            readerNotice: null,
          }));
          return true;
        } catch {
          set({
            readerNotice: getWorkbenchTranslations(state.locale)
              .readerAnnotationSaveFailed,
          });
          return false;
        }
      },

      exportReaderCompanionNote: async (options) => {
        const state = get();
        const docId = state.readerDocId;
        const t = getWorkbenchTranslations(state.locale);
        if (docId === null) {
          set({ readerNotice: t.readerCompanionNoteExportFailed });
          return null;
        }
        const bridge = getKveriaBridge();
        if (
          bridge?.exportCompanionNote === undefined ||
          state.activeVault === null
        ) {
          set({ readerNotice: t.readerCompanionNoteExportFailed });
          return null;
        }
        try {
          const activeNoteNode =
            state.activeNotePath !== null
              ? findNodeByPathInTree(
                  state.explorerSources,
                  state.activeNotePath,
                )
              : null;
          const res = await bridge.exportCompanionNote({
            vaultId: state.activeVault.id,
            docId,
            ...(options?.title !== undefined ? { title: options.title } : {}),
            ...(state.activeNotePath !== null
              ? { activePath: state.activeNotePath }
              : {}),
            ...(activeNoteNode?.sourceRefId !== undefined
              ? { activeSourceRefId: activeNoteNode.sourceRefId }
              : {}),
            autoRenameOnCollision: true,
          });
          set({
            readerNotice: t.readerCompanionNoteExported.replace(
              "{path}",
              res.relativePath,
            ),
          });
          if (bridge.scanVaultTree !== undefined) {
            await refreshExplorerTreeNonDestructive(
              bridge,
              state.activeVault.id,
            );
          }
          return {
            relativePath: res.relativePath,
            filePath: res.filePath,
            collided: res.collided,
          };
        } catch {
          set({ readerNotice: t.readerCompanionNoteExportFailed });
          return null;
        }
      },

      copyReaderAnchorLink: async (uri) => {
        const state = get();
        const t = getWorkbenchTranslations(state.locale);
        try {
          parseKveriaAnchorUri(uri);
        } catch {
          set({ readerNotice: t.readerAnchorJumpFailed });
          return;
        }
        if (
          typeof navigator !== "undefined" &&
          navigator.clipboard !== undefined &&
          typeof navigator.clipboard.writeText === "function"
        ) {
          try {
            await navigator.clipboard.writeText(uri);
          } catch {
            // Clipboard permission failure is non-fatal; notice still confirms link.
          }
        }
        set({ readerNotice: t.readerAnchorLinkCopied });
      },

      resolveAnchorPreview: async (uri) => {
        let parsed;
        try {
          parsed = parseKveriaAnchorUri(uri);
        } catch {
          return null;
        }
        const state = get();
        const bridge = getKveriaBridge();
        if (
          bridge?.resolveAnchorPreview !== undefined &&
          state.activeVault !== null
        ) {
          try {
            return await bridge.resolveAnchorPreview({
              vaultId: state.activeVault.id,
              uri,
            });
          } catch {
            return null;
          }
        }
        const pageIndex = resolveReaderPageIndex(
          state.readerPages,
          parsed.pageOrEntry,
        );
        const page = state.readerPages[pageIndex];
        const annotation =
          (parsed.anchorId !== undefined
            ? state.readerAnnotations.find(
                (item) => item.anchorId === parsed.anchorId,
              )
            : undefined) ??
          state.readerAnnotations.find(
            (item) =>
              item.pageOrEntry === parsed.pageOrEntry &&
              visualBboxTupleMatches(
                [
                  item.normalizedBbox.x,
                  item.normalizedBbox.y,
                  item.normalizedBbox.width,
                  item.normalizedBbox.height,
                ],
                parsed.normalizedBbox,
              ),
          );
        const resolvedAnchorId = annotation?.anchorId ?? parsed.anchorId;
        const ocrText =
          annotation !== undefined
            ? getEffectiveOcrText(annotation).trim()
            : "";
        const resolvedUri = (() => {
          try {
            return buildKveriaAnchorUri({
              docId: parsed.docId,
              pageOrEntry: parsed.pageOrEntry,
              normalizedBbox: parsed.normalizedBbox,
              ...(resolvedAnchorId !== undefined
                ? { anchorId: resolvedAnchorId }
                : {}),
            });
          } catch {
            return uri;
          }
        })();
        const base: VisualAnchorPreview = {
          uri: resolvedUri,
          docId: parsed.docId,
          pageOrEntry: parsed.pageOrEntry,
          pageIndex,
          normalizedBbox: parsed.normalizedBbox,
          ...(resolvedAnchorId !== undefined
            ? { anchorId: resolvedAnchorId }
            : {}),
          kind: "unavailable",
          ...(annotation?.marginNote.trim()
            ? { marginNote: annotation.marginNote }
            : {}),
          ...(ocrText.length > 0 ? { ocrText } : {}),
          ...(annotation !== undefined
            ? { ocrProvenance: annotation.ocrProvenance }
            : {}),
        };
        if (page !== undefined && page.mimeType.startsWith("image/")) {
          const safeRaster =
            page.src.toLowerCase().startsWith("kveria-media://") ||
            /^data:image\/(?:png|jpeg|jpg|webp|gif|avif|bmp);base64,[A-Za-z0-9+/=]+$/i.test(
              page.src,
            );
          if (safeRaster) {
            return {
              ...base,
              kind: "image",
              mimeType: page.mimeType,
              mediaUrl: page.src,
              ...(page.width !== undefined ? { imageWidth: page.width } : {}),
              ...(page.height !== undefined
                ? { imageHeight: page.height }
                : {}),
            };
          }
        }
        return {
          ...base,
          reason: "Preview unavailable until the visual document is loaded.",
        };
      },

      jumpToVisualAnchorUri: async (uri) => {
        const state = get();
        const t = getWorkbenchTranslations(state.locale);
        let parsed;
        try {
          parsed = parseKveriaAnchorUri(uri);
        } catch {
          set({ readerNotice: t.readerAnchorJumpFailed });
          return false;
        }
        if (state.readerDocId !== parsed.docId) {
          const bridge = getKveriaBridge();
          if (
            bridge?.readVisualDocument !== undefined &&
            state.activeVault !== null
          ) {
            await get().openReaderVisualDocument({ docId: parsed.docId });
          } else {
            await get().loadReaderAnnotations(parsed.docId, null);
          }
        }
        const current = get();
        const pageIndex = resolveReaderPageIndex(
          current.readerPages,
          parsed.pageOrEntry,
        );
        const merged = mergeAnnotationsIntoReaderAnchors(
          current.readerPages,
          current.readerAnchors,
          current.readerAnnotations,
        );
        const matchingAnchor =
          (parsed.anchorId !== undefined
            ? merged.find((item) => item.id === parsed.anchorId)
            : undefined) ??
          merged.find(
            (item) =>
              item.pageIndex === pageIndex &&
              visualBboxTupleMatches(item.bbox, parsed.normalizedBbox),
          );
        const bbox: NormalizedBbox = [
          parsed.normalizedBbox.x,
          parsed.normalizedBbox.y,
          parsed.normalizedBbox.width,
          parsed.normalizedBbox.height,
        ];
        set((prev) => {
          const maxPage = Math.max(0, prev.readerPages.length - 1);
          const nextLayout = ensurePanelVisible(prev.workspaceLayout, "reader");
          return {
            activeTabId: "reader",
            readerDocId: parsed.docId,
            readerCurrentPage: Math.max(0, Math.min(maxPage, pageIndex)),
            ...(matchingAnchor !== undefined
              ? { activeVisualAnchorId: matchingAnchor.id }
              : {}),
            readerPendingHighlight: {
              pageIndex: Math.max(0, Math.min(maxPage, pageIndex)),
              bbox,
            },
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
            readerNotice: null,
          };
        });
        return true;
      },

      toggleExplorerFolder: (folderId) => {
        set((prev) => ({
          activeExplorerNodeId: folderId,
          explorerSources: toggleFolderInTree(prev.explorerSources, folderId),
        }));
      },

      setExplorerSearchQuery: (query) => {
        set({ explorerSearchQuery: query });
      },

      selectExplorerNode: (nodeId, options) => {
        const state = get();
        const target = findNodeInTree(state.explorerSources, nodeId);
        if (target === null) {
          return;
        }
        const openInNewTab = options?.openInNewTab === true;
        if (target.kind === "folder") {
          set({
            activeExplorerNodeId: nodeId,
            explorerSources: toggleFolderInTree(state.explorerSources, nodeId),
          });
          return;
        }
        if (target.kind === "media") {
          const anchorId =
            target.readerAnchorId ?? state.readerAnchors[0]?.id ?? null;
          const anchor =
            anchorId !== null
              ? (state.readerAnchors.find((item) => item.id === anchorId) ??
                null)
              : null;
          const maxPage = Math.max(0, state.readerPages.length - 1);
          const targetPage =
            target.readerPageIndex ??
            anchor?.pageIndex ??
            state.readerCurrentPage;
          const nodeDocId = target.docId ?? state.readerDocId;
          set((prev) => {
            const nextLayout = ensurePanelVisible(
              prev.workspaceLayout,
              "reader",
              openInNewTab
                ? {
                    key: `explorer:${target.path}`,
                    title: target.name,
                    notePath: target.path,
                  }
                : undefined,
            );
            return {
              activeExplorerNodeId: nodeId,
              activeTabId: "reader",
              activeVisualAnchorId: anchorId,
              readerCurrentPage: Math.max(0, Math.min(maxPage, targetPage)),
              readerDocId: nodeDocId,
              readerSourcePath: target.path,
              readerPendingHighlight: null,
              workspaceLayout: nextLayout,
              layoutHistory: { ...prev.layoutHistory, present: nextLayout },
            };
          });
          if (target.docId !== undefined) {
            const bridge = getKveriaBridge();
            if (
              bridge?.readVisualDocument !== undefined &&
              state.activeVault !== null
            ) {
              void get().openReaderVisualDocument({
                docId: target.docId,
                filePath: target.path,
              });
            } else if (target.docId !== state.readerDocId) {
              void get().loadReaderAnnotations(target.docId, target.path);
            }
          }
          return;
        }
        set((prev) => {
          const existingBuffer = prev.noteBuffersByPath[target.path];
          const nextLayout = ensurePanelVisible(
            prev.workspaceLayout,
            "notes",
            openInNewTab
              ? {
                  key: `note:${target.path}`,
                  title: target.name,
                  notePath: target.path,
                }
              : {
                  title: target.name,
                  notePath: target.path,
                },
          );
          const nextText = existingBuffer?.text ?? target.documentText;
          const nextLastSaved =
            existingBuffer?.lastSavedText ?? target.documentText;
          const nextDirty = existingBuffer?.dirty ?? false;
          return {
            activeExplorerNodeId: nodeId,
            activeTabId: "notes",
            activeNotePath: target.path,
            noteSaveNotice: null,
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
            ...(nextText !== undefined && nextLastSaved !== undefined
              ? {
                  activeDocumentText: nextText,
                  lastSavedDocumentText: nextLastSaved,
                  noteDirty: nextDirty,
                  noteBuffersByPath: {
                    ...prev.noteBuffersByPath,
                    [target.path]: upsertNoteBufferPreservingSyncMeta(
                      existingBuffer,
                      {
                        text: nextText,
                        lastSavedText: nextLastSaved,
                        dirty: nextDirty,
                      },
                    ),
                  },
                }
              : {}),
          };
        });

        void get().loadNotePathIntoBuffer(target.path);
      },

      importDroppedEntries: async (entries, options) => {
        const state = get();
        const t = getWorkbenchTranslations(state.locale);
        if (entries.length === 0) {
          return false;
        }
        if (state.activeVault === null) {
          set({
            dropImportNotice: null,
            dropImportError: t.dropImportErrorNoVault,
          });
          return false;
        }
        const bridge = getKveriaBridge();
        if (bridge?.importVaultDroppedItems === undefined) {
          set({
            dropImportNotice: null,
            dropImportError: t.dropImportErrorFallback,
          });
          return false;
        }
        const pathEntries: Array<{
          readonly path: string;
          readonly name: string;
        }> = [];
        for (const entry of entries) {
          const cleanPath = entry.path?.trim();
          if (cleanPath !== undefined && cleanPath.length > 0) {
            pathEntries.push({
              path: cleanPath,
              name: entry.name.trim(),
            });
          }
        }
        if (pathEntries.length === 0) {
          set({
            dropImportNotice: null,
            dropImportError: t.dropImportErrorInvalid,
          });
          return false;
        }

        const activeNode =
          state.activeExplorerNodeId !== null
            ? findNodeInTree(state.explorerSources, state.activeExplorerNodeId)
            : null;
        const activeNoteNode =
          state.activeNotePath !== null
            ? findNodeByPathInTree(state.explorerSources, state.activeNotePath)
            : null;
        const resolvedActiveNode = activeNode ?? activeNoteNode;
        const rawActivePath =
          resolvedActiveNode?.path ?? state.activeNotePath ?? undefined;
        const activePath =
          rawActivePath !== undefined && isAbsoluteFilesystemPath(rawActivePath)
            ? rawActivePath
            : undefined;
        const activeSourceRefId = resolvedActiveNode?.sourceRefId;
        const viewKind: VaultCreationViewKindUi =
          state.explorerViewMode === "clusters"
            ? state.activeFileGroupId !== null
              ? "file-group"
              : "clusters"
            : "tree";
        const placement = state.activeVault.newFilePlacement ?? "active-folder";

        try {
          const res = await bridge.importVaultDroppedItems({
            vaultId: state.activeVault.id,
            items: pathEntries.map((entry) => ({
              path: entry.path,
              ...(entry.name.length > 0 ? { name: entry.name } : {}),
            })),
            ...(activePath !== undefined ? { activePath } : {}),
            ...(activeSourceRefId !== undefined ? { activeSourceRefId } : {}),
            viewKind,
            placement,
            folderAccess: options?.folderAccess ?? "read-write",
          });

          set({ activeVault: res.manifest });
          const preferredPath =
            res.imported[0]?.filePath ?? state.activeNotePath ?? undefined;
          await syncVaultTreeFromBridge(bridge, res.manifest.id, preferredPath);

          if (bridge.scanVaultTree === undefined && res.imported.length > 0) {
            const vaultRootUri =
              res.manifest.sources[0]?.rootUri ??
              "$KVERIA_VAULT_PATH/quickstart";
            const ingested = appendIngestedNodesToTree(
              get().explorerSources,
              vaultRootUri,
              res.imported.map((item) => ({
                name: item.fileName,
                path: item.filePath,
                isDirectory: false,
              })),
            );
            set({
              explorerSources: ingested.nextNodes,
              ...(ingested.lastAddedId !== null
                ? { activeExplorerNodeId: ingested.lastAddedId }
                : {}),
            });
          }

          const firstImported = res.imported[0];
          if (firstImported !== undefined) {
            const firstNode = findNodeByPathInTree(
              get().explorerSources,
              firstImported.filePath,
            );
            if (firstNode !== null) {
              get().selectExplorerNode(firstNode.id);
            }
          }

          const notice = buildDropImportSuccessMessage(
            state.locale,
            res.imported.length,
            res.attached.length,
          );
          const error = summarizeDropImportErrors(state.locale, res.errors);
          set({
            dropImportNotice: notice,
            dropImportError: error,
            ...(res.errors.length === 0 ? { creationWarning: null } : {}),
          });
          return res.errors.length === 0;
        } catch (err: unknown) {
          set({
            dropImportNotice: null,
            dropImportError: localizeDropImportBridgeError(err, state.locale),
          });
          return false;
        }
      },

      dismissDropImportStatus: () => {
        set({ dropImportNotice: null, dropImportError: null });
      },

      ingestDroppedFiles: (files) => {
        if (files.length === 0) {
          return;
        }
        const state = get();
        const vaultRootUri =
          state.activeVault?.sources[0]?.rootUri ??
          "$KVERIA_VAULT_PATH/quickstart";
        const { nextNodes, lastAddedId } = appendIngestedNodesToTree(
          state.explorerSources,
          vaultRootUri,
          files,
        );
        const added =
          lastAddedId !== null ? findNodeInTree(nextNodes, lastAddedId) : null;
        set({
          explorerSources: nextNodes,
          ...(lastAddedId !== null
            ? { activeExplorerNodeId: lastAddedId }
            : {}),
          ...(added !== null &&
          added.kind === "note" &&
          added.documentText !== undefined
            ? {
                activeTabId: "notes",
                activeNotePath: added.path,
                activeDocumentText: added.documentText,
                lastSavedDocumentText: added.documentText,
                noteDirty: false,
              }
            : {}),
        });
      },

      updateAvatar: (nextAvatar) => {
        const state = get();
        set({
          avatar: nextAvatar,
          ...(state.profile !== null
            ? { profile: { ...state.profile, avatar: nextAvatar } }
            : {}),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({ avatar: nextAvatar });
        }
      },

      setExplorerViewMode: (mode) => {
        const state = get();
        set({
          explorerViewMode: mode,
          ...(state.profile !== null
            ? { profile: { ...state.profile, explorerViewMode: mode } }
            : {}),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({ explorerViewMode: mode });
        }
      },

      updateItemCustomization: (itemPath, next) => {
        const cleanPath = itemPath.trim();
        if (
          cleanPath.length === 0 ||
          cleanPath === "__proto__" ||
          cleanPath === "constructor" ||
          cleanPath === "prototype"
        ) {
          return;
        }
        const state = get();
        const updatedMap: Record<string, VaultItemCustomization> = {
          ...state.itemCustomizations,
        };
        if (next === null) {
          delete updatedMap[cleanPath];
        } else {
          updatedMap[cleanPath] = next;
        }
        set({
          itemCustomizations: updatedMap,
          ...(state.profile !== null
            ? {
                profile: {
                  ...state.profile,
                  itemCustomizations: updatedMap,
                },
              }
            : {}),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({ itemCustomizations: updatedMap });
        }
      },

      createFileGroup: ({ name, colorToken, iconEmoji }) => {
        const state = get();
        const baseSlug = name
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");
        let candidateId = baseSlug.length > 0 ? baseSlug.slice(0, 48) : "group";
        const existingIds = new Set(state.fileGroups.map((g) => g.id));
        let suffix = 2;
        while (existingIds.has(candidateId)) {
          const prefix = (baseSlug.length > 0 ? baseSlug : "group").slice(
            0,
            48,
          );
          candidateId = `${prefix}-${suffix}`;
          suffix += 1;
        }
        const cleanEmoji = iconEmoji?.trim();
        const created: VaultFileGroup = {
          id: candidateId,
          name: name.trim(),
          colorToken,
          ...(cleanEmoji !== undefined && cleanEmoji.length > 0
            ? { iconEmoji: cleanEmoji }
            : {}),
          collapsed: false,
          memberPaths: [],
        };
        const nextGroups = [...state.fileGroups, created];
        set({
          fileGroups: nextGroups,
          activeFileGroupId: created.id,
          ...(state.profile !== null
            ? { profile: { ...state.profile, fileGroups: nextGroups } }
            : {}),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({ fileGroups: nextGroups });
        }
        return created;
      },

      toggleFileGroupCollapsed: (groupId) => {
        const state = get();
        const nextGroups = state.fileGroups.map((group) =>
          group.id === groupId
            ? { ...group, collapsed: !(group.collapsed ?? false) }
            : group,
        );
        set({
          fileGroups: nextGroups,
          ...(state.profile !== null
            ? { profile: { ...state.profile, fileGroups: nextGroups } }
            : {}),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({ fileGroups: nextGroups });
        }
      },

      toggleFileGroupMembership: (groupId, itemPath) => {
        const cleanPath = itemPath.trim();
        if (cleanPath.length === 0) {
          return;
        }
        const state = get();
        const nextGroups = state.fileGroups.map((group) => {
          if (group.id !== groupId) {
            return group;
          }
          const exists = group.memberPaths.includes(cleanPath);
          const nextMembers = exists
            ? group.memberPaths.filter((p) => p !== cleanPath)
            : [...group.memberPaths, cleanPath];
          return {
            ...group,
            memberPaths: nextMembers,
          };
        });
        set({
          fileGroups: nextGroups,
          ...(state.profile !== null
            ? { profile: { ...state.profile, fileGroups: nextGroups } }
            : {}),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({ fileGroups: nextGroups });
        }
      },

      deleteFileGroup: (groupId) => {
        const state = get();
        const nextGroups = state.fileGroups.filter(
          (group) => group.id !== groupId,
        );
        set({
          fileGroups: nextGroups,
          ...(state.activeFileGroupId === groupId
            ? { activeFileGroupId: null }
            : {}),
          ...(state.profile !== null
            ? { profile: { ...state.profile, fileGroups: nextGroups } }
            : {}),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({ fileGroups: nextGroups });
        }
      },

      setEvidenceFilter: (filter) => {
        set({ evidenceFilter: filter });
      },

      jumpToEvidenceCard: (cardId) => {
        const state = get();
        const card = state.evidenceCards.find((item) => item.id === cardId);
        if (card === undefined) {
          return;
        }
        const matchingNode = findExplorerNodeForEvidenceCard(
          state.explorerSources,
          card,
        );
        if (card.targetKind === "visual") {
          const parsedUri =
            card.visualAnchorUri !== undefined
              ? parseVisualAnchorTarget(card.visualAnchorUri)
              : null;
          const anchorId =
            card.visualAnchorId ??
            parsedUri?.anchorId ??
            matchingNode?.readerAnchorId ??
            state.readerAnchors[0]?.id ??
            null;
          const targetPage =
            card.pageIndex ??
            parsedUri?.pageIndex ??
            matchingNode?.readerPageIndex;
          state.setActiveVisualAnchorId(anchorId);
          set((prev) => {
            const nextLayout = ensurePanelVisible(
              prev.workspaceLayout,
              "reader",
            );
            return {
              vaultGrepOpen: false,
              activeTabId: "reader",
              ...(matchingNode !== null
                ? { activeExplorerNodeId: matchingNode.id }
                : {}),
              workspaceLayout: nextLayout,
              layoutHistory: { ...prev.layoutHistory, present: nextLayout },
              ...(targetPage !== undefined
                ? { readerCurrentPage: targetPage }
                : {}),
            };
          });
          return;
        }

        const targetPath = matchingNode?.path ?? card.sourcePath;
        const fileName =
          matchingNode?.name ??
          card.docTitle ??
          targetPath.split(/[\\/]/).pop() ??
          "Note";
        const reuseActiveUnnamedBuffer =
          state.activeNotePath === null &&
          targetPath.endsWith("/quickstart-note.md");
        const existingBuffer = state.noteBuffersByPath[targetPath];
        const targetText = reuseActiveUnnamedBuffer
          ? state.activeDocumentText
          : (existingBuffer?.text ??
            matchingNode?.documentText ??
            (targetPath === state.activeNotePath
              ? state.activeDocumentText
              : undefined));
        const targetLastSaved = reuseActiveUnnamedBuffer
          ? state.lastSavedDocumentText
          : (existingBuffer?.lastSavedText ??
            matchingNode?.documentText ??
            (targetPath === state.activeNotePath
              ? state.lastSavedDocumentText
              : undefined));
        const targetDirty = reuseActiveUnnamedBuffer
          ? state.noteDirty
          : (existingBuffer?.dirty ?? false);
        const switchingNote =
          !reuseActiveUnnamedBuffer &&
          targetPath.length > 0 &&
          targetPath !== state.activeNotePath;

        if (card.k5Span !== undefined) {
          const verification =
            targetText !== undefined
              ? verifyK5CitationSpan(targetText, card.k5Span)
              : { valid: true as const, reason: "ok" as const };
          const nextCards = !verification.valid
            ? state.evidenceCards.map((item) =>
                item.id === card.id
                  ? {
                      ...item,
                      status: "stale" as const,
                      verificationReason: verification.reason,
                    }
                  : item,
              )
            : state.evidenceCards;

          set((prev) => {
            const nextLayout = ensurePanelVisible(
              prev.workspaceLayout,
              "notes",
              switchingNote
                ? {
                    title: fileName,
                    notePath: targetPath,
                  }
                : undefined,
            );
            return {
              vaultGrepOpen: false,
              ...(!verification.valid
                ? {
                    evidenceCards: nextCards,
                    groundedCardCount: countGroundedEvidenceCards(nextCards),
                  }
                : {}),
              activeCitationSpan: { ...card.k5Span! },
              activeTabId: "notes",
              ...(switchingNote ? { activeNotePath: targetPath } : {}),
              ...(matchingNode !== null
                ? { activeExplorerNodeId: matchingNode.id }
                : {}),
              ...(switchingNote &&
              targetText !== undefined &&
              targetLastSaved !== undefined
                ? {
                    activeDocumentText: targetText,
                    lastSavedDocumentText: targetLastSaved,
                    noteDirty: targetDirty,
                    noteBuffersByPath: {
                      ...prev.noteBuffersByPath,
                      [targetPath]: upsertNoteBufferPreservingSyncMeta(
                        prev.noteBuffersByPath[targetPath] ?? existingBuffer,
                        {
                          text: targetText,
                          lastSavedText: targetLastSaved,
                          dirty: targetDirty,
                        },
                      ),
                    },
                  }
                : {}),
              workspaceLayout: nextLayout,
              layoutHistory: { ...prev.layoutHistory, present: nextLayout },
            };
          });
          if (switchingNote && existingBuffer === undefined) {
            void get().loadNotePathIntoBuffer(targetPath);
          }
          return;
        }

        set((prev) => {
          const nextLayout = ensurePanelVisible(
            prev.workspaceLayout,
            "notes",
            switchingNote
              ? {
                  title: fileName,
                  notePath: targetPath,
                }
              : undefined,
          );
          return {
            vaultGrepOpen: false,
            activeTabId: "notes",
            ...(switchingNote ? { activeNotePath: targetPath } : {}),
            ...(matchingNode !== null
              ? { activeExplorerNodeId: matchingNode.id }
              : {}),
            ...(switchingNote &&
            targetText !== undefined &&
            targetLastSaved !== undefined
              ? {
                  activeDocumentText: targetText,
                  lastSavedDocumentText: targetLastSaved,
                  noteDirty: targetDirty,
                }
              : {}),
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          };
        });
        if (switchingNote && existingBuffer === undefined) {
          void get().loadNotePathIntoBuffer(targetPath);
        }
      },

      runRecoveryAction: async (action, options = {}) => {
        const state = get();
        const t = getWorkbenchTranslations(state.locale);
        const bridge = getKveriaBridge();

        if (action === "rebuild-cache") {
          set({
            recoveryNotice: t.recoveryCacheRebuilt,
            recoveryError: null,
          });
          return;
        }

        if (action === "locate-moved-folder") {
          let pickedFolderUri = options.nextRootUri;
          if (
            pickedFolderUri === undefined &&
            bridge?.openDialogPath !== undefined
          ) {
            try {
              const dialogRes = await bridge.openDialogPath({
                mode: "open-folder",
              });
              if (dialogRes.canceled || dialogRes.filePaths.length === 0) {
                return;
              }
              pickedFolderUri = dialogRes.filePaths[0];
            } catch (err: unknown) {
              set({
                recoveryNotice: null,
                recoveryError: sanitizeUserErrorMessage(err, get().locale),
              });
              return;
            }
          }

          const current = get();
          const prevSources = current.explorerSources;
          const prevCards = current.evidenceCards;
          const prevCount = current.groundedCardCount;
          const targetNode =
            options.sourceNodeId !== undefined
              ? findNodeInTree(current.explorerSources, options.sourceNodeId)
              : null;
          const nextSources = markSourcesSynced(
            current.explorerSources,
            options.sourceNodeId,
          );
          const nextCards = current.evidenceCards.map((card) =>
            card.status === "relocated"
              ? {
                  ...card,
                  status: "grounded" as const,
                  previousPath: undefined,
                }
              : card,
          );
          set({
            explorerSources: nextSources,
            evidenceCards: nextCards,
            groundedCardCount: countGroundedEvidenceCards(nextCards),
            recoveryNotice: t.recoveryLocateSuccess,
            recoveryError: null,
          });

          if (
            bridge?.relocateVaultSource !== undefined &&
            current.activeVault !== null
          ) {
            const sourceRefId =
              targetNode?.sourceRefId ??
              current.activeVault.sources[0]?.id ??
              "primary-notes";
            const nextRootUri =
              pickedFolderUri ??
              targetNode?.path ??
              current.activeVault.sources[0]?.rootUri ??
              "$KVERIA_VAULT_PATH/quickstart";
            try {
              await bridge.relocateVaultSource({
                vaultIdOrPath: current.activeVault.id,
                sourceRefId,
                nextRootUri,
              });
              if (bridge.scanVaultTree !== undefined) {
                await syncVaultTreeFromBridge(bridge, current.activeVault.id);
              }
            } catch (err: unknown) {
              set({
                explorerSources: prevSources,
                evidenceCards: prevCards,
                groundedCardCount: prevCount,
                recoveryNotice: null,
                recoveryError: sanitizeUserErrorMessage(err, get().locale),
              });
            }
          }
          return;
        }

        let hasStale = false;
        const verifiedCards: EvidenceCard[] = state.evidenceCards.map(
          (card) => {
            if (card.targetKind !== "note" || card.k5Span === undefined) {
              return card;
            }
            const check = verifyK5CitationSpan(
              state.activeDocumentText,
              card.k5Span,
            );
            if (check.valid) {
              if (card.status === "relocated") {
                return card;
              }
              return {
                ...card,
                status: "grounded",
                verificationReason: undefined,
              };
            }
            hasStale = true;
            return {
              ...card,
              status: "stale",
              verificationReason: check.reason,
            };
          },
        );

        set({
          evidenceCards: verifiedCards,
          groundedCardCount: countGroundedEvidenceCards(verifiedCards),
          recoveryNotice: hasStale
            ? t.recoveryCitationsStaleDetected
            : t.recoveryCitationsVerifiedOk,
          recoveryError: null,
        });

        if (bridge?.runDoctor !== undefined && state.activeVault !== null) {
          try {
            await bridge.runDoctor({
              vaultId: state.activeVault.id,
              checkHorizons: true,
              checkCharCutoffs: true,
            });
          } catch (err: unknown) {
            set({
              recoveryNotice: null,
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
          }
        }
      },

      dismissRecoveryBanner: () => {
        set({ recoveryNotice: null, recoveryError: null });
      },

      openMapFoldersDialog: () => {
        set({
          mapFoldersDialogOpen: true,
          mapFoldersAutoPrompted: false,
          mapFoldersError: null,
        });
        const bridge = getKveriaBridge();
        if (
          bridge?.getVaultMountStatus !== undefined &&
          get().activeVault !== null
        ) {
          void get().refreshVaultMountStatus();
        }
      },

      closeMapFoldersDialog: () => {
        set({
          mapFoldersDialogOpen: false,
          mapFoldersAutoPrompted: false,
          mapFoldersBusySourceId: null,
          mapFoldersError: null,
        });
      },

      refreshVaultMountStatus: async () => {
        const state = get();
        const bridge = getKveriaBridge();
        if (
          state.activeVault === null ||
          bridge?.getVaultMountStatus === undefined
        ) {
          return state.vaultMountReport;
        }
        try {
          const report = await bridge.getVaultMountStatus({
            vaultId: state.activeVault.id,
          });
          set({ vaultMountReport: report });
          return report;
        } catch (err: unknown) {
          set({
            mapFoldersError: sanitizeUserErrorMessage(err, get().locale),
          });
          return null;
        }
      },

      locateMountSourceFolder: async (sourceRefId, explicitFolderPath) => {
        const state = get();
        if (state.activeVault === null) {
          return false;
        }
        const bridge = getKveriaBridge();
        set({
          mapFoldersBusySourceId: sourceRefId,
          mapFoldersError: null,
        });

        let folderPath = explicitFolderPath?.trim();
        if (
          (folderPath === undefined || folderPath.length === 0) &&
          bridge?.openDialogPath !== undefined
        ) {
          try {
            const picked = await bridge.openDialogPath({
              mode: "open-folder",
              title: getWorkbenchTranslations(state.locale)
                .mapFoldersDialogTitle,
            });
            if (picked.canceled || picked.filePaths.length === 0) {
              set({ mapFoldersBusySourceId: null });
              return false;
            }
            folderPath = picked.filePaths[0];
          } catch (err: unknown) {
            set({
              mapFoldersBusySourceId: null,
              mapFoldersError: sanitizeUserErrorMessage(err, get().locale),
            });
            return false;
          }
        }

        if (folderPath === undefined || folderPath.length === 0) {
          set({ mapFoldersBusySourceId: null });
          return false;
        }

        if (bridge?.setVaultMountOverride !== undefined) {
          try {
            const res = await bridge.setVaultMountOverride({
              vaultId: state.activeVault.id,
              sourceRefId,
              localRootUriOrPath: folderPath,
            });
            set({
              vaultMountReport: res.mountReport,
              mapFoldersBusySourceId: null,
              mapFoldersError: null,
            });
            await syncVaultTreeFromBridge(bridge, state.activeVault.id);
            if (get().activeTabId === "graph") {
              refreshGraphIfNeeded(false);
            }
            const cur = get();
            if (
              cur.mapFoldersAutoPrompted &&
              res.mountReport.unresolvedCount === 0
            ) {
              set({
                mapFoldersDialogOpen: false,
                mapFoldersAutoPrompted: false,
              });
            }
            return true;
          } catch (err: unknown) {
            set({
              mapFoldersBusySourceId: null,
              mapFoldersError: sanitizeUserErrorMessage(err, get().locale),
            });
            return false;
          }
        }

        const nextReport = applyLocalMountOverrideReport(
          get().vaultMountReport,
          sourceRefId,
          (src) => ({
            ...src,
            state: "resolved" as const,
            origin: "local-override" as const,
            resolvedPath: folderPath,
            override: {
              localRootUriOrPath: folderPath,
              updatedAt: new Date().toISOString(),
            },
            reason: undefined,
          }),
        );
        set((prev) => ({
          vaultMountReport: nextReport,
          explorerSources: prev.explorerSources.map((node) =>
            node.sourceRefId === sourceRefId
              ? { ...node, path: folderPath, status: "synced" as const }
              : node,
          ),
          mapFoldersBusySourceId: null,
          mapFoldersError: null,
          ...(prev.mapFoldersAutoPrompted &&
          nextReport !== null &&
          nextReport.unresolvedCount === 0
            ? {
                mapFoldersDialogOpen: false,
                mapFoldersAutoPrompted: false,
              }
            : {}),
        }));
        return true;
      },

      keepMountSourceOffline: async (sourceRefId) => {
        const state = get();
        if (state.activeVault === null) {
          return false;
        }
        const bridge = getKveriaBridge();
        set({
          mapFoldersBusySourceId: sourceRefId,
          mapFoldersError: null,
        });

        if (bridge?.setVaultMountOverride !== undefined) {
          try {
            const res = await bridge.setVaultMountOverride({
              vaultId: state.activeVault.id,
              sourceRefId,
              offlineOnDevice: true,
            });
            set({
              vaultMountReport: res.mountReport,
              mapFoldersBusySourceId: null,
              mapFoldersError: null,
            });
            await syncVaultTreeFromBridge(bridge, state.activeVault.id);
            const cur = get();
            if (
              cur.mapFoldersAutoPrompted &&
              res.mountReport.unresolvedCount === 0
            ) {
              set({
                mapFoldersDialogOpen: false,
                mapFoldersAutoPrompted: false,
              });
            }
            return true;
          } catch (err: unknown) {
            set({
              mapFoldersBusySourceId: null,
              mapFoldersError: sanitizeUserErrorMessage(err, get().locale),
            });
            return false;
          }
        }

        const nextReport = applyLocalMountOverrideReport(
          get().vaultMountReport,
          sourceRefId,
          (src) => ({
            ...src,
            state: "offline_on_device" as const,
            origin: "offline-override" as const,
            resolvedPath: undefined,
            override: {
              ...src.override,
              offlineOnDevice: true,
              updatedAt: new Date().toISOString(),
            },
            reason: "Marked offline on this device in vault-mounts.json.",
          }),
        );
        if (nextReport !== null) {
          set((prev) => ({
            vaultMountReport: nextReport,
            explorerSources: prev.explorerSources.map((node) =>
              node.sourceRefId === sourceRefId
                ? { ...node, status: "offline" as const, children: [] }
                : node,
            ),
            mapFoldersBusySourceId: null,
            ...(prev.mapFoldersAutoPrompted && nextReport.unresolvedCount === 0
              ? {
                  mapFoldersDialogOpen: false,
                  mapFoldersAutoPrompted: false,
                }
              : {}),
          }));
        } else {
          set({ mapFoldersBusySourceId: null });
        }
        return true;
      },

      keepAllUnresolvedSourcesOffline: async () => {
        const state = get();
        const report = state.vaultMountReport;
        const firstUnresolved = report?.unresolvedSources[0];
        if (
          state.activeVault === null ||
          report === null ||
          firstUnresolved === undefined
        ) {
          return true;
        }
        const bridge = getKveriaBridge();
        if (bridge?.setVaultMountOverride !== undefined) {
          set({
            mapFoldersBusySourceId: firstUnresolved.sourceRefId,
            mapFoldersError: null,
          });
          try {
            let latestReport = report;
            for (const src of report.unresolvedSources) {
              const res = await bridge.setVaultMountOverride({
                vaultId: state.activeVault.id,
                sourceRefId: src.sourceRefId,
                offlineOnDevice: true,
              });
              latestReport = res.mountReport;
            }
            set({
              vaultMountReport: latestReport,
              mapFoldersBusySourceId: null,
              mapFoldersError: null,
            });
            await syncVaultTreeFromBridge(bridge, state.activeVault.id);
            const cur = get();
            if (
              cur.mapFoldersAutoPrompted &&
              latestReport.unresolvedCount === 0
            ) {
              set({
                mapFoldersDialogOpen: false,
                mapFoldersAutoPrompted: false,
              });
            }
            return true;
          } catch (err: unknown) {
            set({
              mapFoldersBusySourceId: null,
              mapFoldersError: sanitizeUserErrorMessage(err, get().locale),
            });
            return false;
          }
        }

        for (const src of report.unresolvedSources) {
          const ok = await get().keepMountSourceOffline(src.sourceRefId);
          if (!ok) {
            return false;
          }
        }
        return true;
      },

      clearMountSourceOverride: async (sourceRefId) => {
        const state = get();
        if (state.activeVault === null) {
          return false;
        }
        const bridge = getKveriaBridge();
        if (bridge?.setVaultMountOverride === undefined) {
          return false;
        }
        set({
          mapFoldersBusySourceId: sourceRefId,
          mapFoldersError: null,
        });
        try {
          const res = await bridge.setVaultMountOverride({
            vaultId: state.activeVault.id,
            sourceRefId,
            clearOverride: true,
          });
          set({
            vaultMountReport: res.mountReport,
            mapFoldersBusySourceId: null,
            mapFoldersError: null,
          });
          await syncVaultTreeFromBridge(bridge, state.activeVault.id);
          return true;
        } catch (err: unknown) {
          set({
            mapFoldersBusySourceId: null,
            mapFoldersError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      },

      setSettingsOpen: (open, section) => {
        set((prev) => ({
          settingsOpen: open,
          ...(section !== undefined ? { settingsSection: section } : {}),
          ...(open && section === undefined
            ? { settingsSection: prev.settingsSection }
            : {}),
        }));
        if (open) {
          void get().refreshCredentialRefs();
        }
      },

      setSettingsSection: (section) => {
        set({ settingsSection: section });
      },

      updatePrivacyCostSettings: (patch) => {
        const state = get();
        set((prev) => ({
          privacyCostSettings: {
            ...prev.privacyCostSettings,
            ...patch,
          },
        }));
        if (patch.agentRuntime !== undefined) {
          const presets = resolveAgentProviderPresets(
            state.profile,
            state.activePluginContributions,
          );
          const resolvedId = state.activeAgentSessionId;
          const currentSession = state.agentSessionStatesById[resolvedId];
          const currentPreset = presets.find(
            (preset) =>
              preset.id ===
              (currentSession?.providerId ?? state.agentSelectedProviderId),
          );
          if (currentPreset?.runtime !== patch.agentRuntime) {
            const match = findAgentPresetForRuntime(
              presets,
              patch.agentRuntime,
            );
            if (match !== undefined) {
              applyAgentProviderSelection(match, resolvedId);
            }
          }
        }
        if (patch.airGapped !== undefined && state.profile !== null) {
          persistProfilePatchSafely({ airGapped: patch.airGapped });
        }
      },

      clearProviderFeedback: () => {
        set({ providerNotice: null, providerError: null });
      },

      refreshCredentialRefs: async () => {
        const bridge = getKveriaBridge();
        if (bridge?.listCredentials === undefined) {
          return;
        }
        try {
          const profileId = get().profile?.id;
          const res = await bridge.listCredentials(
            profileId !== undefined ? { profileId } : undefined,
          );
          set({ credentialRefs: res.entries });
        } catch {
          set({ credentialRefs: [] });
        }
      },

      saveProviderBinding: async (binding, options = {}) => {
        const state = get();
        if (state.profile === null) {
          return false;
        }
        const existing = state.profile.providers;
        const previousId = options.previousId ?? null;
        const nextProviders: LlmProviderBinding[] = existing
          .filter(
            (provider) =>
              provider.id !== previousId && provider.id !== binding.id,
          )
          .concat(binding);
        const currentActive = state.profile.activeProviderId;
        const nextActive =
          options.makeActive === true ||
          currentActive === undefined ||
          (previousId !== null && currentActive === previousId)
            ? binding.id
            : currentActive !== undefined &&
                nextProviders.some((provider) => provider.id === currentActive)
              ? currentActive
              : nextProviders[0]?.id;
        const previousProfile = state.profile;
        const previousSelected = state.agentSelectedProviderId;
        const previousSessions = state.agentSessionStatesById;
        const previousSessionsList = state.agentSessions;
        const previousRuntime = state.privacyCostSettings.agentRuntime;
        const nextProfile = normalizeProfileConfig({
          ...state.profile,
          providers: nextProviders,
          activeProviderId: nextActive,
        });
        const t = getWorkbenchTranslations(state.locale);
        set({
          profile: nextProfile,
          providerError: null,
          providerNotice: t.settingsProviderSavedNotice,
        });
        const bridge = getKveriaBridge();
        if (bridge?.updateProfile !== undefined) {
          try {
            await bridge.updateProfile({
              providers: nextProviders,
              activeProviderId: nextActive ?? null,
            });
          } catch (err: unknown) {
            set({
              profile: previousProfile,
              providerNotice: null,
              providerError: sanitizeUserErrorMessage(err, state.locale),
            });
            return false;
          }
        }
        const presets = resolveAgentProviderPresets(
          nextProfile,
          state.activePluginContributions,
        );
        const targetPreset =
          (nextActive !== undefined
            ? presets.find((preset) => preset.id === nextActive)
            : undefined) ?? presets[0];
        if (targetPreset !== undefined) {
          applyAgentProviderSelection(targetPreset, undefined, {
            profileDriven: true,
          });
        } else {
          set({
            agentSelectedProviderId: previousSelected,
            agentSessionStatesById: previousSessions,
            agentSessions: previousSessionsList,
            privacyCostSettings: {
              ...get().privacyCostSettings,
              agentRuntime: previousRuntime,
            },
          });
        }
        return true;
      },

      removeProviderBinding: async (providerId) => {
        const state = get();
        if (state.profile === null) {
          return false;
        }
        const nextProviders = state.profile.providers.filter(
          (provider) => provider.id !== providerId,
        );
        if (nextProviders.length === state.profile.providers.length) {
          return false;
        }
        const currentActive = state.profile.activeProviderId;
        const airGapped = state.privacyCostSettings.airGapped;
        const isSelectableUnderAirGap = (
          provider: LlmProviderBinding | undefined,
        ): provider is LlmProviderBinding =>
          provider !== undefined &&
          !(
            airGapped &&
            classifyProviderEndpointForUi(provider.endpointUrl) === "cloud"
          );
        const currentProvider = nextProviders.find(
          (provider) => provider.id === currentActive,
        );
        const nextActive =
          currentActive !== providerId &&
          isSelectableUnderAirGap(currentProvider)
            ? currentProvider.id
            : nextProviders.find((provider) =>
                isSelectableUnderAirGap(provider),
              )?.id;
        const previousProfile = state.profile;
        const previousSelected = state.agentSelectedProviderId;
        const previousSessions = state.agentSessionStatesById;
        const previousSessionsList = state.agentSessions;
        const previousRuntime = state.privacyCostSettings.agentRuntime;
        const nextProfile = normalizeProfileConfig({
          ...state.profile,
          providers: nextProviders,
          activeProviderId: nextActive,
        });
        const t = getWorkbenchTranslations(state.locale);
        set({
          profile: nextProfile,
          providerError: null,
          providerNotice: t.settingsProviderRemovedNotice,
        });
        const bridge = getKveriaBridge();
        if (bridge?.updateProfile !== undefined) {
          try {
            await bridge.updateProfile({
              providers: nextProviders,
              activeProviderId: nextActive ?? null,
            });
          } catch (err: unknown) {
            set({
              profile: previousProfile,
              providerNotice: null,
              providerError: sanitizeUserErrorMessage(err, state.locale),
            });
            return false;
          }
        }
        const presets = resolveAgentProviderPresets(
          nextProfile,
          state.activePluginContributions,
        );
        const targetPreset =
          (nextActive !== undefined
            ? presets.find((preset) => preset.id === nextActive)
            : undefined) ?? presets[0];
        if (targetPreset !== undefined) {
          applyAgentProviderSelection(targetPreset, undefined, {
            profileDriven: true,
          });
        } else {
          set({
            agentSelectedProviderId: previousSelected,
            agentSessionStatesById: previousSessions,
            agentSessions: previousSessionsList,
            privacyCostSettings: {
              ...get().privacyCostSettings,
              agentRuntime: previousRuntime,
            },
          });
        }
        return true;
      },

      selectActiveProvider: async (providerId) => {
        const state = get();
        if (state.profile === null) {
          return false;
        }
        const binding = state.profile.providers.find(
          (provider) => provider.id === providerId,
        );
        if (binding === undefined) {
          return false;
        }
        const t = getWorkbenchTranslations(state.locale);
        if (
          state.privacyCostSettings.airGapped &&
          classifyProviderEndpointForUi(binding.endpointUrl) === "cloud"
        ) {
          set({
            providerNotice: null,
            providerError: t.settingsProviderErrorAirGapActiveBlocked,
          });
          return false;
        }
        const previousProfile = state.profile;
        const nextProfile = normalizeProfileConfig({
          ...state.profile,
          activeProviderId: providerId,
        });
        set({
          profile: nextProfile,
          providerError: null,
          providerNotice: t.settingsProviderActiveNotice,
        });
        const bridge = getKveriaBridge();
        if (bridge?.updateProfile !== undefined) {
          try {
            await bridge.updateProfile({ activeProviderId: providerId });
          } catch (err: unknown) {
            set({
              profile: previousProfile,
              providerNotice: null,
              providerError: sanitizeUserErrorMessage(err, state.locale),
            });
            return false;
          }
        }
        const presets = resolveAgentProviderPresets(
          nextProfile,
          state.activePluginContributions,
        );
        const match = presets.find((preset) => preset.id === providerId);
        if (match !== undefined) {
          applyAgentProviderSelection(match, undefined, {
            profileDriven: true,
          });
        }
        return true;
      },

      storeProviderCredential: async (input) => {
        const state = get();
        const bridge = getKveriaBridge();
        const t = getWorkbenchTranslations(state.locale);
        if (bridge?.storeCredential === undefined) {
          set({
            providerNotice: null,
            providerError: t.settingsProviderErrorKeychainUnavailable,
          });
          return false;
        }
        try {
          const res = await bridge.storeCredential({
            keyRef: input.keyRef.trim(),
            secret: input.secret,
            ...(input.providerId !== undefined
              ? { providerId: input.providerId.trim() }
              : {}),
            ...(input.label !== undefined ? { label: input.label.trim() } : {}),
            ...(input.headerName !== undefined
              ? { headerName: input.headerName }
              : {}),
            ...(input.scheme !== undefined ? { scheme: input.scheme } : {}),
          });
          set((prev) => ({
            credentialRefs: [
              ...prev.credentialRefs.filter(
                (entry) => entry.keyRef !== res.entry.keyRef,
              ),
              res.entry,
            ],
            providerError: null,
            providerNotice: t.settingsProviderCredentialStoredNotice,
          }));
          return true;
        } catch (err: unknown) {
          set({
            providerNotice: null,
            providerError: sanitizeUserErrorMessage(err, state.locale),
          });
          return false;
        }
      },

      deleteProviderCredential: async (keyRef) => {
        const state = get();
        const bridge = getKveriaBridge();
        const t = getWorkbenchTranslations(state.locale);
        if (bridge?.deleteCredential === undefined) {
          set({
            providerNotice: null,
            providerError: t.settingsProviderErrorKeychainUnavailable,
          });
          return false;
        }
        try {
          await bridge.deleteCredential({ keyRef });
          set((prev) => ({
            credentialRefs: prev.credentialRefs.filter(
              (entry) => entry.keyRef !== keyRef,
            ),
            providerError: null,
            providerNotice: t.settingsProviderCredentialDeletedNotice,
          }));
          return true;
        } catch (err: unknown) {
          set({
            providerNotice: null,
            providerError: sanitizeUserErrorMessage(err, state.locale),
          });
          return false;
        }
      },

      refreshPluginsFromBridge: async () => {
        const bridge = getKveriaBridge();
        if (
          bridge?.listPlugins === undefined &&
          bridge?.getActivePluginContributions === undefined
        ) {
          return;
        }
        try {
          const vaultId = get().activeVault?.id;
          const [res, contribRes] = await Promise.all([
            bridge.listPlugins !== undefined
              ? bridge.listPlugins(
                  vaultId !== undefined ? { vaultId } : undefined,
                )
              : Promise.resolve(null),
            bridge.getActivePluginContributions !== undefined
              ? bridge
                  .getActivePluginContributions(
                    vaultId !== undefined ? { vaultId } : undefined,
                  )
                  .catch(() => null)
              : Promise.resolve(null),
          ]);
          set((prev) => {
            const entries =
              res !== null
                ? res.plugins.map(mapBridgePluginToEntry)
                : prev.installedPlugins;
            const escalated = entries.find(
              (p) => p.activationStatus === "escalation_paused",
            );
            return {
              installedPlugins: entries,
              ...(contribRes !== null
                ? {
                    activePluginContributions: contribRes.catalog,
                    pluginViewerHints: contribRes.viewerHints,
                  }
                : {}),
              pendingConsentPluginId:
                prev.pendingConsentPluginId ?? escalated?.id ?? null,
            };
          });
        } catch (err: unknown) {
          set({
            pluginError: sanitizeUserErrorMessage(err, get().locale),
          });
        }
      },

      openPluginConsentDialog: (pluginId) => {
        set({ pendingConsentPluginId: pluginId });
      },

      closePluginConsentDialog: () => {
        set({ pendingConsentPluginId: null });
      },

      togglePluginEnabled: (pluginId) => {
        const state = get();
        const t = getWorkbenchTranslations(state.locale);
        const current = state.installedPlugins.find((p) => p.id === pluginId);
        if (current === undefined) {
          return;
        }

        const bridge = getKveriaBridge();
        if (
          bridge?.enablePlugin === undefined ||
          bridge?.disablePlugin === undefined
        ) {
          set((prev) => ({
            installedPlugins: prev.installedPlugins.map((plugin) => {
              if (plugin.id !== pluginId) {
                return plugin;
              }
              const nextEnabled = !plugin.enabled;
              return {
                ...plugin,
                enabled: nextEnabled,
                faultStatus: nextEnabled ? "healthy" : "disabled",
                activationStatus: nextEnabled ? "active" : "disabled",
              };
            }),
          }));
          return;
        }

        if (current.enabled) {
          return bridge.disablePlugin({ pluginId, scope: "profile" }).then(
            async (res) => {
              const updated = mapBridgePluginToEntry(res.plugin);
              set((prev) => ({
                installedPlugins: upsertPluginEntry(
                  prev.installedPlugins,
                  updated,
                ),
                pendingConsentPluginId:
                  prev.pendingConsentPluginId === pluginId
                    ? null
                    : prev.pendingConsentPluginId,
                pluginNotice: t.settingsPluginDisabledNotice,
                pluginError: null,
              }));
              await refreshActivePluginContributions(
                set,
                get().activeVault?.id,
              );
            },
            (err: unknown) => {
              set({
                pluginNotice: null,
                pluginError: sanitizeUserErrorMessage(err, get().locale),
              });
            },
          );
        }

        return bridge.enablePlugin({ pluginId, scope: "profile" }).then(
          async (res) => {
            const updated = mapBridgePluginToEntry(res.plugin);
            const needsConsent =
              res.status === "consent_required" ||
              res.status === "escalation_paused";
            set((prev) => ({
              installedPlugins: upsertPluginEntry(
                prev.installedPlugins,
                updated,
              ),
              pendingConsentPluginId: needsConsent
                ? pluginId
                : prev.pendingConsentPluginId,
              pluginNotice:
                res.status === "active"
                  ? t.settingsPluginActivatedNotice
                  : null,
              pluginError:
                res.status === "error"
                  ? sanitizeUserErrorMessage(
                      res.error ?? "INTERNAL_ERROR",
                      get().locale,
                    )
                  : null,
            }));
            await refreshActivePluginContributions(set, get().activeVault?.id);
          },
          (err: unknown) => {
            set({
              pluginNotice: null,
              pluginError: sanitizeUserErrorMessage(err, get().locale),
            });
          },
        );
      },

      togglePluginVaultOverride: async (pluginId, enabledInVault) => {
        const state = get();
        const vaultId = state.activeVault?.id;
        if (vaultId === undefined) {
          return;
        }
        const bridge = getKveriaBridge();
        if (
          bridge?.enablePlugin === undefined ||
          bridge?.disablePlugin === undefined
        ) {
          set((prev) => ({
            installedPlugins: prev.installedPlugins.map((plugin) =>
              plugin.id === pluginId
                ? { ...plugin, vaultEnabled: enabledInVault }
                : plugin,
            ),
          }));
          return;
        }
        try {
          const res = enabledInVault
            ? await bridge.enablePlugin({ pluginId, scope: "vault", vaultId })
            : await bridge.disablePlugin({
                pluginId,
                scope: "vault",
                vaultId,
              });
          const updated = mapBridgePluginToEntry(res.plugin);
          set((prev) => ({
            installedPlugins: upsertPluginEntry(prev.installedPlugins, updated),
            pluginError: null,
          }));
          await refreshActivePluginContributions(set, vaultId);
        } catch (err: unknown) {
          set({
            pluginNotice: null,
            pluginError: sanitizeUserErrorMessage(err, get().locale),
          });
        }
      },

      approvePluginConsent: async (pluginId, capabilities) => {
        const state = get();
        const t = getWorkbenchTranslations(state.locale);
        const bridge = getKveriaBridge();
        if (bridge?.grantPluginCapabilities === undefined) {
          set((prev) => ({
            installedPlugins: prev.installedPlugins.map((p) =>
              p.id === pluginId
                ? {
                    ...p,
                    enabled: true,
                    faultStatus: "healthy",
                    activationStatus: "active",
                    grantedCapabilities: capabilities ?? p.capabilities,
                    capabilityDiff: undefined,
                    error: undefined,
                  }
                : p,
            ),
            pendingConsentPluginId: null,
            pluginNotice: t.settingsPluginActivatedNotice,
            pluginError: null,
          }));
          return true;
        }
        try {
          const res = await bridge.grantPluginCapabilities({
            pluginId,
            ...(capabilities !== undefined ? { capabilities } : {}),
            autoActivate: true,
          });
          const updated = mapBridgePluginToEntry(res.plugin);
          set((prev) => ({
            installedPlugins: upsertPluginEntry(prev.installedPlugins, updated),
            pendingConsentPluginId: null,
            pluginNotice:
              res.status === "active" ? t.settingsPluginActivatedNotice : null,
            pluginError:
              res.status === "error"
                ? sanitizeUserErrorMessage(
                    res.error ?? "INTERNAL_ERROR",
                    get().locale,
                  )
                : null,
          }));
          await refreshActivePluginContributions(set, get().activeVault?.id);
          return res.status === "active";
        } catch (err: unknown) {
          set({
            pendingConsentPluginId: null,
            pluginNotice: null,
            pluginError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      },

      cancelPluginConsent: async (pluginId) => {
        const state = get();
        const plugin = state.installedPlugins.find((p) => p.id === pluginId);
        set({ pendingConsentPluginId: null });
        if (
          plugin?.capabilityDiff?.reason === "initial-consent" &&
          getKveriaBridge()?.disablePlugin !== undefined
        ) {
          try {
            const res = await getKveriaBridge()!.disablePlugin!({
              pluginId,
              scope: "profile",
            });
            const updated = mapBridgePluginToEntry(res.plugin);
            set((prev) => ({
              installedPlugins: upsertPluginEntry(
                prev.installedPlugins,
                updated,
              ),
            }));
            await refreshActivePluginContributions(set, get().activeVault?.id);
          } catch {
            // Keep dialog closed cleanly.
          }
        }
      },

      retryPlugin: async (pluginId) => {
        const state = get();
        const t = getWorkbenchTranslations(state.locale);
        const bridge = getKveriaBridge();
        if (bridge?.retryPlugin === undefined) {
          set((prev) => ({
            installedPlugins: prev.installedPlugins.map((p) =>
              p.id === pluginId
                ? {
                    ...p,
                    enabled: true,
                    faultStatus: "healthy",
                    activationStatus: "active",
                    error: undefined,
                  }
                : p,
            ),
            pluginNotice: t.settingsPluginActivatedNotice,
            pluginError: null,
          }));
          return true;
        }
        try {
          const res = await bridge.retryPlugin({ pluginId });
          const updated = mapBridgePluginToEntry(res.plugin);
          const needsConsent =
            res.status === "consent_required" ||
            res.status === "escalation_paused";
          set((prev) => ({
            installedPlugins: upsertPluginEntry(prev.installedPlugins, updated),
            pendingConsentPluginId: needsConsent
              ? pluginId
              : prev.pendingConsentPluginId,
            pluginNotice:
              res.status === "active" ? t.settingsPluginActivatedNotice : null,
            pluginError:
              res.status === "error"
                ? sanitizeUserErrorMessage(
                    res.error ?? "INTERNAL_ERROR",
                    get().locale,
                  )
                : null,
          }));
          await refreshActivePluginContributions(set, get().activeVault?.id);
          return res.status === "active";
        } catch (err: unknown) {
          set({
            pluginNotice: null,
            pluginError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      },

      importLocalKvpkgPlugin: (bundlePathOrName) => {
        const state = get();
        const t = getWorkbenchTranslations(state.locale);
        const trimmed = bundlePathOrName.trim();
        const hasTraversal = trimmed.split(/[\\/]+/).includes("..");
        if (
          trimmed.length === 0 ||
          hasTraversal ||
          !trimmed.toLowerCase().endsWith(".kvpkg")
        ) {
          set({
            pluginNotice: null,
            pluginError: sanitizeUserErrorMessage(
              "PLUGIN_BUNDLE_INVALID",
              state.locale,
            ),
          });
          return Promise.resolve(false);
        }

        const basename = trimmed.split(/[\\/]/).pop() ?? trimmed;
        const slug = basename
          .replace(/\.kvpkg$/i, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");
        const fallbackPluginId = `local-${slug.length > 0 ? slug : "kvpkg-plugin"}`;
        const fallbackEntry: InstalledPluginEntry = {
          id: fallbackPluginId,
          name: basename.replace(/\.kvpkg$/i, ""),
          version: "0.1.0",
          runtime: "worker",
          license: "MIT",
          sha256: computeUtf8Sha256Hex(trimmed),
          capabilities: ["reader.archive", "fs.read.vault"],
          faultStatus: "healthy",
          enabled: true,
          activationStatus: "active",
          sourceBundleName: basename,
        };

        const bridge = getKveriaBridge();
        if (bridge?.installLocalPlugin !== undefined) {
          const prevPlugins = state.installedPlugins;
          return bridge
            .installLocalPlugin({
              bundlePath: trimmed,
            })
            .then(
              async (result) => {
                const lifecycle =
                  typeof result === "object" &&
                  result !== null &&
                  "lifecycle" in result
                    ? (
                        result as {
                          readonly lifecycle?: BridgePluginListItem;
                        }
                      ).lifecycle
                    : undefined;
                if (lifecycle !== undefined) {
                  const mapped = mapBridgePluginToEntry(lifecycle);
                  const needsConsent =
                    mapped.activationStatus === "escalation_paused" ||
                    mapped.activationStatus === "consent_required";
                  set((prev) => ({
                    installedPlugins: upsertPluginEntry(
                      prev.installedPlugins,
                      mapped,
                    ),
                    pendingConsentPluginId: needsConsent
                      ? mapped.id
                      : prev.pendingConsentPluginId,
                    pluginNotice: t.settingsImportKvpkgSuccess,
                    pluginError: null,
                  }));
                  await refreshActivePluginContributions(
                    set,
                    get().activeVault?.id,
                  );
                  return true;
                }

                const record =
                  typeof result === "object" &&
                  result !== null &&
                  "lockRecord" in result
                    ? (
                        result as {
                          readonly lockRecord?: {
                            readonly id?: unknown;
                            readonly version?: unknown;
                            readonly runtime?: unknown;
                            readonly bundleSha256?: unknown;
                            readonly capabilities?: unknown;
                          };
                        }
                      ).lockRecord
                    : undefined;
                const resolvedId =
                  typeof record?.id === "string" && record.id.length > 0
                    ? record.id
                    : fallbackEntry.id;
                const resolvedRuntime =
                  record?.runtime === "worker" ||
                  record?.runtime === "js-utility" ||
                  record?.runtime === "wasm" ||
                  record?.runtime === "mcp" ||
                  record?.runtime === "sidecar" ||
                  record?.runtime === "remote"
                    ? record.runtime
                    : fallbackEntry.runtime;
                const resolvedCapabilities = Array.isArray(record?.capabilities)
                  ? record.capabilities.filter(
                      (c): c is string => typeof c === "string",
                    )
                  : fallbackEntry.capabilities;
                const resolvedEntry: InstalledPluginEntry = {
                  ...fallbackEntry,
                  id: resolvedId,
                  name: resolvedId,
                  version:
                    typeof record?.version === "string" &&
                    record.version.length > 0
                      ? record.version
                      : fallbackEntry.version,
                  runtime: resolvedRuntime,
                  sha256:
                    typeof record?.bundleSha256 === "string" &&
                    record.bundleSha256.length > 0
                      ? record.bundleSha256
                      : fallbackEntry.sha256,
                  capabilities: resolvedCapabilities,
                };
                const deduped = get().installedPlugins.filter(
                  (p) => p.id !== resolvedEntry.id,
                );
                set({
                  installedPlugins: [...deduped, resolvedEntry],
                  pluginNotice: t.settingsImportKvpkgSuccess,
                  pluginError: null,
                });
                if (bridge.listPlugins !== undefined) {
                  await get().refreshPluginsFromBridge();
                }
                return true;
              },
              (err: unknown) => {
                set({
                  installedPlugins: prevPlugins,
                  pluginNotice: null,
                  pluginError: sanitizeUserErrorMessage(err, get().locale),
                });
                return false;
              },
            );
        }

        const deduped = state.installedPlugins.filter(
          (p) => p.id !== fallbackEntry.id,
        );
        set({
          installedPlugins: [...deduped, fallbackEntry],
          pluginNotice: t.settingsImportKvpkgSuccess,
          pluginError: null,
        });
        return Promise.resolve(true);
      },

      dismissPluginBanner: () => {
        set({ pluginNotice: null, pluginError: null });
      },

      selectAgentProvider: (providerId, targetSessionId) => {
        const state = get();
        const presets = resolveAgentProviderPresets(
          state.profile,
          state.activePluginContributions,
        );
        const match = presets.find((p) => p.id === providerId);
        if (match === undefined) {
          return;
        }
        applyAgentProviderSelection(match, targetSessionId);
      },

      selectAgentRuntime: (runtime, targetSessionId) => {
        const state = get();
        const presets = resolveAgentProviderPresets(
          state.profile,
          state.activePluginContributions,
        );
        const resolvedId = targetSessionId ?? state.activeAgentSessionId;
        const currentSession =
          state.agentSessionStatesById[resolvedId] ??
          makeEmptyAgentSessionState(resolvedId);
        const currentPreset = presets.find(
          (preset) =>
            preset.id ===
            (currentSession.providerId || state.agentSelectedProviderId),
        );
        const currentRuntime = normalizeAgentRuntimeKind(
          currentPreset?.runtime ?? currentSession.runtimeKind,
        );
        if (currentRuntime === runtime) {
          if (
            currentPreset !== undefined &&
            (currentPreset.id !== currentSession.providerId ||
              currentSession.runtimeKind !== runtime ||
              (resolvedId === state.activeAgentSessionId &&
                state.privacyCostSettings.agentRuntime !== runtime))
          ) {
            applyAgentProviderSelection(currentPreset, resolvedId);
          } else if (
            resolvedId === state.activeAgentSessionId &&
            state.privacyCostSettings.agentRuntime !== runtime
          ) {
            set((prev) => ({
              privacyCostSettings: {
                ...prev.privacyCostSettings,
                agentRuntime: runtime,
              },
            }));
          }
          return;
        }
        const match = findAgentPresetForRuntime(presets, runtime);
        if (match === undefined) {
          return;
        }
        applyAgentProviderSelection(match, resolvedId);
      },

      selectAgentSession: async (sessionId, options = {}) => {
        const state = get();
        const existing = state.agentSessionStatesById[sessionId];
        if (existing === undefined) {
          const summary = state.agentSessions.find((s) => s.id === sessionId);
          const seededPreset = resolveDefaultAgentSessionPreset(
            state.profile,
            state.activePluginContributions,
            state.agentSelectedProviderId,
            summary?.runtimeKind,
          );
          const seeded = makeEmptyAgentSessionState(
            sessionId,
            summary?.title ?? sessionId,
            {
              providerId: seededPreset.id,
              model: seededPreset.model,
              runtimeKind: seededPreset.runtime,
              createdAt: summary?.createdAt ?? new Date().toISOString(),
              updatedAt: summary?.updatedAt ?? new Date().toISOString(),
              ...(summary?.activeRunId !== undefined
                ? {
                    activeRunId: summary.activeRunId,
                    status: summary.activeRunStatus ?? "running",
                  }
                : {}),
            },
          );
          set((prev) => ({
            activeAgentSessionId: sessionId,
            workspaceLayout: {
              ...prev.workspaceLayout,
              root: rebindPinnedAgentTabInLayout(
                prev.workspaceLayout.root,
                options.targetLeafId,
                prev.workspaceLayout.focusedLeafId,
                sessionId,
                seeded.title,
              ),
            },
            agentSessionStatesById: {
              ...prev.agentSessionStatesById,
              [sessionId]: seeded,
            },
            agentSessions: upsertAgentSessionSummary(
              prev.agentSessions,
              seeded,
            ),
          }));
        } else {
          set((prev) => ({
            activeAgentSessionId: sessionId,
            workspaceLayout: {
              ...prev.workspaceLayout,
              root: rebindPinnedAgentTabInLayout(
                prev.workspaceLayout.root,
                options.targetLeafId,
                prev.workspaceLayout.focusedLeafId,
                sessionId,
                existing.title,
              ),
            },
          }));
        }

        const after = get().agentSessionStatesById[sessionId];
        if (
          after !== undefined &&
          after.messages.length === 0 &&
          getKveriaBridge()?.getAgentSessionHistory !== undefined &&
          get().activeVault !== null
        ) {
          await get().loadAgentSessionHistory(sessionId);
        }
      },

      createNewAgentSession: (options = {}) => {
        const state = get();
        const sessionId = createAgentId("sess");
        const presets = resolveAgentProviderPresets(
          state.profile,
          state.activePluginContributions,
        );
        const preset =
          presets.find((p) => p.id === state.agentSelectedProviderId) ??
          presets[0]!;
        const title =
          options.title?.trim() ||
          (state.locale === "zh-CN"
            ? `会话 ${state.agentSessions.length + 1}`
            : `Session ${state.agentSessions.length + 1}`);
        const nextSession = makeEmptyAgentSessionState(sessionId, title, {
          providerId: preset.id,
          model: preset.model,
          runtimeKind: preset.runtime,
        });

        set((prev) => ({
          activeAgentSessionId: sessionId,
          ...(!options.openInNewTab
            ? {
                workspaceLayout: {
                  ...prev.workspaceLayout,
                  root: rebindPinnedAgentTabInLayout(
                    prev.workspaceLayout.root,
                    options.targetLeafId,
                    prev.workspaceLayout.focusedLeafId,
                    sessionId,
                    title,
                  ),
                },
              }
            : {}),
          agentSessionStatesById: {
            ...prev.agentSessionStatesById,
            [sessionId]: nextSession,
          },
          agentSessions: upsertAgentSessionSummary(
            prev.agentSessions,
            nextSession,
          ),
        }));

        if (options.openInNewTab) {
          const leafId =
            options.targetLeafId !== undefined &&
            findLeafById(get().workspaceLayout.root, options.targetLeafId) !==
              null
              ? options.targetLeafId
              : get().workspaceLayout.focusedLeafId;
          get().dockTabIntoWorkspaceLeaf(
            leafId,
            {
              key: `tab-agents-${sessionId}`,
              kind: "agents",
              title,
              agentSessionId: sessionId,
              closable: true,
            },
            "center",
          );
        }

        return sessionId;
      },

      forkAgentSession: (sourceSessionId, options = {}) => {
        const state = get();
        const resolvedSourceId = sourceSessionId ?? state.activeAgentSessionId;
        const source =
          state.agentSessionStatesById[resolvedSourceId] ??
          makeEmptyAgentSessionState(resolvedSourceId);

        let copiedMessages = [...source.messages];
        let forkedAtTurnIndex = source.messages.length;
        if (
          options.turnIndex !== undefined &&
          Number.isFinite(options.turnIndex)
        ) {
          const clamped = Math.max(0, Math.trunc(options.turnIndex));
          if (clamped === 0) {
            copiedMessages = [];
            forkedAtTurnIndex = 0;
          } else {
            const byTurnId = source.messages.findIndex(
              (m) => m.turnId === clamped && m.role === "assistant",
            );
            const sliceEnd =
              byTurnId >= 0
                ? byTurnId + 1
                : Math.min(source.messages.length, clamped * 2);
            copiedMessages = source.messages.slice(0, sliceEnd);
            forkedAtTurnIndex = clamped;
          }
        }

        const forkedId = createAgentId("fork");
        const forkedTitle = options.title?.trim() || `${source.title} (Fork)`;
        const now = new Date().toISOString();
        const systemNotice: AgentChatTurnMessage = {
          id: createAgentId("sys"),
          turnId: copiedMessages.length + 1,
          role: "system",
          content:
            state.locale === "zh-CN"
              ? `已从「${source.title}」创建零拷贝分支（保留 ${copiedMessages.length} 条上下文）。`
              : `Forked zero-copy branch from "${source.title}" (${copiedMessages.length} context message(s) inherited).`,
          streaming: false,
          toolCalls: [],
          approvals: [],
          citations: [],
          timestamp: now,
        };
        const forkedSession: AgentChatSessionState = {
          ...source,
          sessionId: forkedId,
          title: forkedTitle,
          parentSessionId: source.sessionId,
          forkedAtTurnIndex,
          status: "idle",
          activeRunId: null,
          messages: [
            ...copiedMessages.map((msg) => ({
              ...msg,
              streaming: false,
              approvals: msg.approvals.map((ap) =>
                ap.status === "pending"
                  ? {
                      ...ap,
                      status: "resolved" as const,
                      decision: "deny" as const,
                    }
                  : ap,
              ),
            })),
            systemNotice,
          ],
          lastError: null,
          createdAt: now,
          updatedAt: now,
        };

        const shouldSelect = options.selectForked !== false;
        const targetLeafId =
          options.targetLeafId !== undefined &&
          findLeafById(state.workspaceLayout.root, options.targetLeafId) !==
            null
            ? options.targetLeafId
            : state.workspaceLayout.focusedLeafId;

        const pinUnboundAgentTabInNode = (node: LayoutNode): LayoutNode => {
          if (node.type === "leaf") {
            if (node.id !== targetLeafId) {
              return node;
            }
            return {
              ...node,
              tabs: node.tabs.map((tab) =>
                tab.kind === "agents" && tab.agentSessionId === undefined
                  ? { ...tab, agentSessionId: resolvedSourceId }
                  : tab,
              ),
            };
          }
          return {
            ...node,
            first: pinUnboundAgentTabInNode(node.first),
            second: pinUnboundAgentTabInNode(node.second),
          };
        };

        set((prev) => ({
          ...(shouldSelect ? { activeAgentSessionId: forkedId } : {}),
          ...(options.openSplit !== false
            ? {
                workspaceLayout: {
                  ...prev.workspaceLayout,
                  root: pinUnboundAgentTabInNode(prev.workspaceLayout.root),
                },
              }
            : {}),
          agentSessionStatesById: {
            ...prev.agentSessionStatesById,
            [forkedId]: forkedSession,
          },
          agentSessions: upsertAgentSessionSummary(
            prev.agentSessions,
            forkedSession,
          ),
        }));

        if (options.openSplit !== false) {
          get().splitWorkspaceLeaf(
            targetLeafId,
            "horizontal",
            {
              key: `tab-agents-${forkedId}`,
              kind: "agents",
              title: forkedTitle,
              agentSessionId: forkedId,
              closable: true,
            },
            "after",
          );
          set({ activeTabId: "agents" });
        }

        return forkedId;
      },

      rewindAgentSession: (sessionId, turnTarget) => {
        const state = get();
        const session = state.agentSessionStatesById[sessionId];
        if (session === undefined) {
          return false;
        }
        const trimmed = turnTarget.trim();
        const parsedIdx = Number.parseInt(trimmed, 10);
        let nextMessages: AgentChatTurnMessage[];
        if (Number.isInteger(parsedIdx) && parsedIdx >= 0) {
          if (parsedIdx === 0) {
            nextMessages = [];
          } else {
            const matchIdx = session.messages.findIndex(
              (m) => m.turnId === parsedIdx && m.role === "assistant",
            );
            const sliceEnd =
              matchIdx >= 0
                ? matchIdx + 1
                : Math.min(session.messages.length, parsedIdx * 2);
            nextMessages = session.messages.slice(0, sliceEnd);
          }
        } else {
          const idIdx = session.messages.findIndex((m) => m.id === trimmed);
          if (idIdx < 0) {
            return false;
          }
          nextMessages = session.messages.slice(0, idIdx + 1);
        }

        const now = new Date().toISOString();
        const noticeMsg: AgentChatTurnMessage = {
          id: createAgentId("sys"),
          turnId: nextMessages.length + 1,
          role: "system",
          content:
            state.locale === "zh-CN"
              ? "对话上下文指针已回退。磁盘文件与 KVCS 提交记录均未被修改。"
              : "Dialogue context pointer moved only. No files on disk or KVCS commits were modified or rolled back.",
          streaming: false,
          toolCalls: [],
          approvals: [],
          citations: [],
          timestamp: now,
        };
        const updated: AgentChatSessionState = {
          ...session,
          messages: [...nextMessages, noticeMsg],
          updatedAt: now,
        };
        set((prev) => ({
          agentSessionStatesById: {
            ...prev.agentSessionStatesById,
            [sessionId]: updated,
          },
          agentSessions: upsertAgentSessionSummary(prev.agentSessions, updated),
        }));
        return true;
      },

      compactAgentSession: (sessionId) => {
        const state = get();
        const session = state.agentSessionStatesById[sessionId];
        if (session === undefined) {
          return false;
        }
        const nonSystem = session.messages.filter((m) => m.role !== "system");
        const keepTail = nonSystem.slice(-4);
        const droppedCount = Math.max(0, nonSystem.length - keepTail.length);
        const now = new Date().toISOString();
        const noticeText =
          droppedCount > 0
            ? state.locale === "zh-CN"
              ? `已压缩较早的 ${droppedCount} 条对话轮次，保留最近上下文。`
              : `Compacted ${droppedCount} older dialogue turn(s) while preserving recent context.`
            : state.locale === "zh-CN"
              ? "当前对话体积已在预算内，无需截断历史轮次。"
              : "Dialogue fits within Zone 3 budget; no turns truncated.";
        const noticeMsg: AgentChatTurnMessage = {
          id: createAgentId("sys"),
          turnId: keepTail.length + 1,
          role: "system",
          content: noticeText,
          streaming: false,
          toolCalls: [],
          approvals: [],
          citations: [],
          timestamp: now,
        };
        const updated: AgentChatSessionState = {
          ...session,
          messages: [...keepTail, noticeMsg],
          compactedNotice: noticeText,
          updatedAt: now,
        };
        set((prev) => ({
          agentSessionStatesById: {
            ...prev.agentSessionStatesById,
            [sessionId]: updated,
          },
          agentSessions: upsertAgentSessionSummary(prev.agentSessions, updated),
        }));
        return true;
      },

      setAgentSessionGoal: (sessionId, goalText) => {
        set((prev) => {
          const session =
            prev.agentSessionStatesById[sessionId] ??
            makeEmptyAgentSessionState(sessionId);
          const now = new Date().toISOString();
          const cleanGoal = goalText?.trim() || undefined;
          const noticeMsg: AgentChatTurnMessage = {
            id: createAgentId("sys"),
            turnId: session.messages.length + 1,
            role: "system",
            content:
              cleanGoal !== undefined
                ? prev.locale === "zh-CN"
                  ? `已设置会话目标：${cleanGoal}`
                  : `Session goal updated: ${cleanGoal}`
                : prev.locale === "zh-CN"
                  ? "已清除会话目标。"
                  : "Session goal cleared.",
            streaming: false,
            toolCalls: [],
            approvals: [],
            citations: [],
            timestamp: now,
          };
          const updated: AgentChatSessionState = {
            ...session,
            activeGoal: cleanGoal,
            messages: [...session.messages, noticeMsg],
            updatedAt: now,
          };
          return {
            agentSessionStatesById: {
              ...prev.agentSessionStatesById,
              [sessionId]: updated,
            },
            agentSessions: upsertAgentSessionSummary(
              prev.agentSessions,
              updated,
            ),
          };
        });
      },

      toggleAgentSessionSkill: (sessionId, skillName, active) => {
        const trimmed = skillName.trim();
        if (trimmed.length === 0) {
          return;
        }
        set((prev) => {
          const session =
            prev.agentSessionStatesById[sessionId] ??
            makeEmptyAgentSessionState(sessionId);
          const nextSkills = active
            ? session.activeSkills.includes(trimmed)
              ? session.activeSkills
              : [...session.activeSkills, trimmed]
            : session.activeSkills.filter((s) => s !== trimmed);
          const updated: AgentChatSessionState = {
            ...session,
            activeSkills: nextSkills,
            updatedAt: new Date().toISOString(),
          };
          return {
            agentSessionStatesById: {
              ...prev.agentSessionStatesById,
              [sessionId]: updated,
            },
          };
        });
      },

      refreshAgentSessionsFromBridge: async () => {
        const state = get();
        const bridge = getKveriaBridge();
        if (
          bridge?.listAgentSessions === undefined ||
          state.activeVault === null
        ) {
          return;
        }
        try {
          const res = await bridge.listAgentSessions({
            vaultId: state.activeVault.id,
          });
          set((prev) => {
            const nextMap = { ...prev.agentSessionStatesById };
            let nextSummaries: readonly AgentSessionSummaryItem[] = [
              ...prev.agentSessions,
            ];
            for (const item of res.sessions) {
              const existing = nextMap[item.id];
              const seededPreset =
                existing === undefined
                  ? resolveDefaultAgentSessionPreset(
                      prev.profile,
                      prev.activePluginContributions,
                      prev.agentSelectedProviderId,
                      item.runtimeKind,
                    )
                  : undefined;
              const merged: AgentChatSessionState =
                existing !== undefined
                  ? {
                      ...existing,
                      title: item.title || existing.title,
                      runtimeKind: normalizeAgentRuntimeKind(item.runtimeKind),
                      updatedAt: item.updatedAt,
                      ...(item.activeRunId !== undefined
                        ? {
                            activeRunId: item.activeRunId,
                            status: item.activeRunStatus ?? "running",
                          }
                        : {}),
                    }
                  : makeEmptyAgentSessionState(item.id, item.title || item.id, {
                      providerId: seededPreset!.id,
                      model: seededPreset!.model,
                      runtimeKind: seededPreset!.runtime,
                      createdAt: item.createdAt,
                      updatedAt: item.updatedAt,
                      ...(item.activeRunId !== undefined
                        ? {
                            activeRunId: item.activeRunId,
                            status: item.activeRunStatus ?? "running",
                          }
                        : {}),
                    });
              nextMap[item.id] = merged;
              nextSummaries = upsertAgentSessionSummary(nextSummaries, merged);
            }
            return {
              agentSessionStatesById: nextMap,
              agentSessions: nextSummaries,
            };
          });
        } catch {
          // Keep local session list intact if host list query fails.
        }
      },

      loadAgentSessionHistory: async (sessionId) => {
        const state = get();
        const bridge = getKveriaBridge();
        if (
          bridge?.getAgentSessionHistory === undefined ||
          state.activeVault === null
        ) {
          return;
        }
        try {
          const history = await bridge.getAgentSessionHistory({
            vaultId: state.activeVault.id,
            sessionId,
          });
          const mappedToolCallsByTurn = new Map<
            string,
            AgentChatToolCallItem[]
          >();
          for (const tc of history.toolCalls) {
            const arr = mappedToolCallsByTurn.get(tc.turnId) ?? [];
            arr.push({
              toolCallId: tc.callId,
              toolName: tc.toolName,
              step: arr.length + 1,
              argumentsJson: "{}",
              status: tc.status,
              outputPreview: tc.outputPreview,
              durationMs: tc.durationMs,
            });
            mappedToolCallsByTurn.set(tc.turnId, arr);
          }
          const messages: AgentChatTurnMessage[] = history.turns.map(
            (turn, index) => ({
              id: turn.id,
              turnId: index + 1,
              role: turn.role,
              content: turn.contentPreview,
              streaming: false,
              toolCalls: mappedToolCallsByTurn.get(turn.id) ?? [],
              approvals: [],
              citations: [],
              timestamp: turn.createdAt,
            }),
          );
          set((prev) => {
            const base =
              prev.agentSessionStatesById[sessionId] ??
              makeEmptyAgentSessionState(
                sessionId,
                history.session.title || sessionId,
              );
            const updated: AgentChatSessionState = {
              ...base,
              title: history.session.title || base.title,
              runtimeKind: normalizeAgentRuntimeKind(
                history.session.runtimeKind,
              ),
              messages: messages.length > 0 ? messages : base.messages,
              activeRunId: history.activeRun?.runId ?? null,
              status: history.activeRun?.status ?? "idle",
              updatedAt: history.session.updatedAt,
            };
            return {
              agentSessionStatesById: {
                ...prev.agentSessionStatesById,
                [sessionId]: updated,
              },
              agentSessions: upsertAgentSessionSummary(
                prev.agentSessions,
                updated,
              ),
            };
          });
        } catch {
          // Session may be local-only prior to its first backend run.
        }
      },

      loadContextInspection: async (sessionId) => {
        const state = get();
        const targetSessionId = sessionId ?? state.activeAgentSessionId;
        const bridge = getKveriaBridge();
        if (
          bridge?.inspectContextSession === undefined ||
          state.activeVault === null
        ) {
          set((prev) => {
            if (prev.contextInspectBySessionId[targetSessionId] !== undefined) {
              return prev;
            }
            return {
              contextInspectBySessionId: {
                ...prev.contextInspectBySessionId,
                [targetSessionId]: emptyContextInspectState(),
              },
            };
          });
          return;
        }
        const seq = nextContextInspectSeq(targetSessionId);
        const existingBefore = state.contextInspectBySessionId[targetSessionId];
        set((prev) => ({
          contextInspectBySessionId: {
            ...prev.contextInspectBySessionId,
            [targetSessionId]: {
              ...(prev.contextInspectBySessionId[targetSessionId] ??
                emptyContextInspectState()),
              loading: true,
              error: null,
            },
          },
        }));
        const vaultId = state.activeVault.id;
        const redactContent = state.contextInspectRedactContent;
        try {
          const result = await bridge.inspectContextSession({
            vaultId,
            sessionId: targetSessionId,
            redactContent,
          });
          if (contextInspectReqSeqBySession.get(targetSessionId) !== seq) {
            return;
          }
          const prevSelected = existingBefore?.selectedTurnId ?? null;
          const targetTurnId =
            prevSelected !== null &&
            result.snapshots.some(
              (snapshot) => snapshot.turnId === prevSelected,
            )
              ? prevSelected
              : (result.snapshots[result.snapshots.length - 1]?.turnId ?? null);
          let snapshot: ContextInspectSnapshotResult | null = null;
          let snapshotError: string | null = null;
          if (
            targetTurnId !== null &&
            bridge.inspectContextSnapshot !== undefined
          ) {
            try {
              snapshot = await bridge.inspectContextSnapshot({
                vaultId,
                turnId: targetTurnId,
                redactContent,
              });
            } catch (err: unknown) {
              snapshotError = sanitizeUserErrorMessage(err, get().locale);
            }
          }
          if (contextInspectReqSeqBySession.get(targetSessionId) !== seq) {
            return;
          }
          set((prev) => {
            const existing =
              prev.contextInspectBySessionId[targetSessionId] ??
              emptyContextInspectState();
            return {
              contextInspectBySessionId: {
                ...prev.contextInspectBySessionId,
                [targetSessionId]: {
                  ...existing,
                  loading: false,
                  error: snapshotError,
                  session: result,
                  selectedTurnId: targetTurnId,
                  snapshot,
                  snapshotLoading: false,
                },
              },
            };
          });
        } catch (err: unknown) {
          if (contextInspectReqSeqBySession.get(targetSessionId) !== seq) {
            return;
          }
          set((prev) => {
            const existing =
              prev.contextInspectBySessionId[targetSessionId] ??
              emptyContextInspectState();
            return {
              contextInspectBySessionId: {
                ...prev.contextInspectBySessionId,
                [targetSessionId]: {
                  ...existing,
                  loading: false,
                  error: sanitizeUserErrorMessage(err, get().locale),
                },
              },
            };
          });
        }
      },

      selectContextInspectTurn: async (turnId, sessionId) => {
        const state = get();
        const targetSessionId = sessionId ?? state.activeAgentSessionId;
        const bridge = getKveriaBridge();
        const canFetch =
          bridge?.inspectContextSnapshot !== undefined &&
          state.activeVault !== null;
        const seq = nextContextInspectSeq(targetSessionId);
        set((prev) => {
          const existing =
            prev.contextInspectBySessionId[targetSessionId] ??
            emptyContextInspectState();
          return {
            contextInspectBySessionId: {
              ...prev.contextInspectBySessionId,
              [targetSessionId]: {
                ...existing,
                selectedTurnId: turnId,
                snapshotLoading: canFetch,
                error: null,
              },
            },
          };
        });
        if (!canFetch || state.activeVault === null) {
          return;
        }
        try {
          const snapshot = await bridge.inspectContextSnapshot({
            vaultId: state.activeVault.id,
            turnId,
            redactContent: state.contextInspectRedactContent,
          });
          if (contextInspectReqSeqBySession.get(targetSessionId) !== seq) {
            return;
          }
          set((prev) => {
            const existing =
              prev.contextInspectBySessionId[targetSessionId] ??
              emptyContextInspectState();
            return {
              contextInspectBySessionId: {
                ...prev.contextInspectBySessionId,
                [targetSessionId]: {
                  ...existing,
                  selectedTurnId: turnId,
                  snapshot,
                  snapshotLoading: false,
                  error: null,
                },
              },
            };
          });
        } catch (err: unknown) {
          if (contextInspectReqSeqBySession.get(targetSessionId) !== seq) {
            return;
          }
          set((prev) => {
            const existing =
              prev.contextInspectBySessionId[targetSessionId] ??
              emptyContextInspectState();
            return {
              contextInspectBySessionId: {
                ...prev.contextInspectBySessionId,
                [targetSessionId]: {
                  ...existing,
                  snapshotLoading: false,
                  error: sanitizeUserErrorMessage(err, get().locale),
                },
              },
            };
          });
        }
      },

      setContextInspectRedactContent: async (redactContent, sessionId) => {
        set({ contextInspectRedactContent: redactContent });
        const targetSessionId = sessionId ?? get().activeAgentSessionId;
        const ids = new Set<string>([
          targetSessionId,
          ...Object.keys(get().contextInspectBySessionId),
        ]);
        await Promise.all(
          Array.from(ids).map((id) => get().loadContextInspection(id)),
        );
      },

      rollbackContextPromptRevision: async (revisionId, sessionId) => {
        const state = get();
        const targetSessionId = sessionId ?? state.activeAgentSessionId;
        const bridge = getKveriaBridge();
        if (
          bridge?.rollbackPromptRevision === undefined ||
          state.activeVault === null
        ) {
          return false;
        }
        set((prev) => {
          const existing =
            prev.contextInspectBySessionId[targetSessionId] ??
            emptyContextInspectState();
          return {
            contextInspectBySessionId: {
              ...prev.contextInspectBySessionId,
              [targetSessionId]: {
                ...existing,
                rollbackBusyRevisionId: revisionId,
                rollbackNotice: null,
                rollbackError: null,
              },
            },
          };
        });
        try {
          await bridge.rollbackPromptRevision({
            vaultId: state.activeVault.id,
            revisionId,
            sessionId: targetSessionId,
            applyImmediately: true,
          });
          const t = getWorkbenchTranslations(get().locale);
          const notice = t.contextInspectorRollbackNoticeFormat.replace(
            "{revision}",
            revisionId.slice(0, 12),
          );
          set((prev) => {
            const existing =
              prev.contextInspectBySessionId[targetSessionId] ??
              emptyContextInspectState();
            return {
              contextInspectBySessionId: {
                ...prev.contextInspectBySessionId,
                [targetSessionId]: {
                  ...existing,
                  rollbackBusyRevisionId: null,
                  rollbackNotice: notice,
                  rollbackError: null,
                },
              },
            };
          });
          await get().loadContextInspection(targetSessionId);
          return true;
        } catch (err: unknown) {
          set((prev) => {
            const existing =
              prev.contextInspectBySessionId[targetSessionId] ??
              emptyContextInspectState();
            return {
              contextInspectBySessionId: {
                ...prev.contextInspectBySessionId,
                [targetSessionId]: {
                  ...existing,
                  rollbackBusyRevisionId: null,
                  rollbackError: sanitizeUserErrorMessage(err, get().locale),
                },
              },
            };
          });
          return false;
        }
      },

      openContextInspectorPanel: (sessionId) => {
        set((prev) => {
          const nextLayout = ensurePanelVisible(
            prev.workspaceLayout,
            "inspector",
            {
              title: getWorkbenchTranslations(prev.locale)
                .contextInspectorTitle,
              closable: true,
            },
          );
          return {
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          };
        });
        if (sessionId !== undefined) {
          void get().loadContextInspection(sessionId);
        }
      },

      handleAgentStreamEvent: (event) => {
        if (
          event.type !== "turn_start" &&
          cancelledAgentRunIds.has(event.runId)
        ) {
          return;
        }
        const shouldRefreshContextInspect =
          (event.type === "turn_start" || event.type === "turn_end") &&
          get().contextInspectBySessionId[event.sessionId] !== undefined;
        set((prev) => {
          const session =
            prev.agentSessionStatesById[event.sessionId] ??
            makeEmptyAgentSessionState(event.sessionId, event.sessionId);

          const expectedMsgId = `asst-${event.runId}-${event.turnId}`;
          const exactRunMsgIdx = session.messages.findIndex(
            (m) =>
              m.role === "assistant" &&
              (m.id === expectedMsgId ||
                (m.runId === event.runId && m.turnId === event.turnId)),
          );

          // Ignore stale non-turn_start events from superseded runs when another run is active.
          if (
            exactRunMsgIdx < 0 &&
            event.type !== "turn_start" &&
            session.activeRunId !== null &&
            session.activeRunId !== event.runId &&
            !session.messages.some((m) => m.runId === event.runId)
          ) {
            return prev;
          }

          const targetMsgIndex = (() => {
            if (exactRunMsgIdx >= 0) {
              return exactRunMsgIdx;
            }
            // Match optimistic pending assistant bubble created in `sendAgentPrompt`.
            for (let i = session.messages.length - 1; i >= 0; i -= 1) {
              const candidate = session.messages[i]!;
              if (
                candidate.role === "assistant" &&
                candidate.streaming &&
                candidate.turnId < 0 &&
                (candidate.runId === undefined ||
                  candidate.runId === event.runId)
              ) {
                return i;
              }
            }
            return -1;
          })();

          const ensureAssistantMsg = (): {
            readonly messages: AgentChatTurnMessage[];
            readonly index: number;
          } => {
            if (targetMsgIndex >= 0) {
              return {
                messages: [...session.messages],
                index: targetMsgIndex,
              };
            }
            const created: AgentChatTurnMessage = {
              id: expectedMsgId,
              runId: event.runId,
              turnId: event.turnId,
              role: "assistant",
              content: "",
              streaming: true,
              toolCalls: [],
              approvals: [],
              citations: [],
              timestamp: event.timestamp,
            };
            return {
              messages: [...session.messages, created],
              index: session.messages.length,
            };
          };

          const { messages, index } = ensureAssistantMsg();
          const currentMsg = messages[index]!;
          let nextMsg: AgentChatTurnMessage = {
            ...currentMsg,
            id: expectedMsgId,
            runId: event.runId,
            turnId: event.turnId,
          };
          let nextSessionStatus = session.status;
          let nextActiveRunId: string | null = session.activeRunId;
          let nextProviderId = session.providerId;
          let nextModel = session.model;
          let nextRuntimeKind = session.runtimeKind;
          let nextCumulativeUsd = session.cumulativeSessionUsd;
          let nextLastError = session.lastError;

          switch (event.type) {
            case "turn_start": {
              nextSessionStatus = "running";
              nextActiveRunId = event.runId;
              nextProviderId = event.providerId;
              nextModel = event.model;
              nextLastError = null;
              if (event.runtimeKind !== undefined) {
                nextRuntimeKind = normalizeAgentRuntimeKind(event.runtimeKind);
              }
              if (
                normalizeAgentRuntimeKind(
                  event.runtimeKind ?? nextRuntimeKind,
                ) === "external-acp"
              ) {
                const presets = resolveAgentProviderPresets(
                  prev.profile,
                  prev.activePluginContributions,
                );
                const matchedAcpPreset = presets.find(
                  (preset) =>
                    preset.runtime === "external-acp" &&
                    preset.acpAdapterId === event.providerId,
                );
                if (matchedAcpPreset !== undefined) {
                  nextProviderId = matchedAcpPreset.id;
                }
              }
              nextMsg = {
                ...nextMsg,
                streaming: true,
                runtimeKind: normalizeAgentRuntimeKind(
                  event.runtimeKind ?? nextRuntimeKind,
                ),
              };
              break;
            }
            case "cost_estimate": {
              nextMsg = {
                ...nextMsg,
                costEstimate: event.costEstimate,
              };
              break;
            }
            case "thinking_delta": {
              nextMsg = {
                ...nextMsg,
                thinkingText: `${nextMsg.thinkingText ?? ""}${event.delta}`,
              };
              break;
            }
            case "text_delta": {
              nextMsg = {
                ...nextMsg,
                content: `${nextMsg.content}${event.delta}`,
              };
              break;
            }
            case "tool_call": {
              const existingTcIdx = nextMsg.toolCalls.findIndex(
                (tc) => tc.toolCallId === event.toolCall.id,
              );
              const nextTc: AgentChatToolCallItem = {
                toolCallId: event.toolCall.id,
                toolName: event.toolCall.name,
                step: event.step,
                argumentsJson: event.toolCall.argumentsJson,
                status: "running",
              };
              nextMsg = {
                ...nextMsg,
                toolCalls:
                  existingTcIdx >= 0
                    ? nextMsg.toolCalls.map((tc, i) =>
                        i === existingTcIdx ? nextTc : tc,
                      )
                    : [...nextMsg.toolCalls, nextTc],
              };
              break;
            }
            case "approval_required": {
              nextSessionStatus = "awaiting_approval";
              nextActiveRunId = event.runId;
              const existingApIdx = nextMsg.approvals.findIndex(
                (ap) => ap.approvalId === event.approval.approvalId,
              );
              const nextAp: AgentChatApprovalItem = {
                approvalId: event.approval.approvalId,
                runId: event.runId,
                turnId: event.turnId,
                operationKind: event.approval.operationKind,
                capability: event.approval.capability,
                trustBoundary: deriveAgentApprovalTrustBoundary({
                  trustBoundary: event.approval.trustBoundary,
                  operationKind: event.approval.operationKind,
                  capability: event.approval.capability,
                  toolName: event.approval.toolName,
                }),
                ...(event.approval.toolCallId !== undefined
                  ? { toolCallId: event.approval.toolCallId }
                  : {}),
                ...(event.approval.toolName !== undefined
                  ? { toolName: event.approval.toolName }
                  : {}),
                summary: event.approval.summary,
                ...(event.approval.target !== undefined
                  ? { target: event.approval.target }
                  : {}),
                ...(event.approval.argumentsPreview !== undefined
                  ? { argumentsPreview: event.approval.argumentsPreview }
                  : {}),
                status: "pending",
              };
              nextMsg = {
                ...nextMsg,
                approvals:
                  existingApIdx >= 0
                    ? nextMsg.approvals.map((ap, i) =>
                        i === existingApIdx ? nextAp : ap,
                      )
                    : [...nextMsg.approvals, nextAp],
              };
              break;
            }
            case "tool_result": {
              const existingTcIdx = nextMsg.toolCalls.findIndex(
                (tc) => tc.toolCallId === event.toolCallId,
              );
              if (existingTcIdx >= 0) {
                nextMsg = {
                  ...nextMsg,
                  toolCalls: nextMsg.toolCalls.map((tc, i) =>
                    i === existingTcIdx
                      ? {
                          ...tc,
                          status: event.status,
                          outputPreview: event.outputPreview,
                          durationMs: event.durationMs,
                        }
                      : tc,
                  ),
                };
              } else {
                nextMsg = {
                  ...nextMsg,
                  toolCalls: [
                    ...nextMsg.toolCalls,
                    {
                      toolCallId: event.toolCallId,
                      toolName: event.toolName,
                      step: nextMsg.toolCalls.length + 1,
                      argumentsJson: "{}",
                      status: event.status,
                      outputPreview: event.outputPreview,
                      durationMs: event.durationMs,
                    },
                  ],
                };
              }
              break;
            }
            case "citations": {
              const normalized = normalizeStreamCitations(
                {
                  evidenceCards: event.evidenceCards,
                  l0Spans: event.l0Spans,
                },
                prev.evidenceCards,
              );
              const existingIds = new Set(nextMsg.citations.map((c) => c.id));
              const mergedCitations = [
                ...nextMsg.citations,
                ...normalized.filter((c) => !existingIds.has(c.id)),
              ];
              nextMsg = {
                ...nextMsg,
                citations: mergedCitations,
              };
              break;
            }
            case "usage_actual": {
              if (event.cumulativeSessionUsd !== undefined) {
                nextCumulativeUsd = event.cumulativeSessionUsd;
              }
              const usageActual: AgentChatUsageActual = {
                ...(event.usage !== undefined
                  ? {
                      ...(event.usage.promptTokens !== undefined
                        ? { promptTokens: event.usage.promptTokens }
                        : {}),
                      ...(event.usage.completionTokens !== undefined
                        ? { completionTokens: event.usage.completionTokens }
                        : {}),
                      ...(event.usage.totalTokens !== undefined
                        ? { totalTokens: event.usage.totalTokens }
                        : {}),
                    }
                  : {}),
                ...(event.cachedTokens !== undefined
                  ? { cachedTokens: event.cachedTokens }
                  : event.usage?.cachedPromptTokens !== undefined
                    ? { cachedTokens: event.usage.cachedPromptTokens }
                    : {}),
                ...(event.cacheReadRatio !== undefined
                  ? { cacheReadRatio: event.cacheReadRatio }
                  : {}),
                ...(event.estimatedActualUsd !== undefined
                  ? { estimatedActualUsd: event.estimatedActualUsd }
                  : {}),
                ...(event.cumulativeSessionUsd !== undefined
                  ? { cumulativeSessionUsd: event.cumulativeSessionUsd }
                  : {}),
                ...(event.billingMode !== undefined
                  ? { billingMode: event.billingMode }
                  : {}),
                ...(event.quotaSummary !== undefined
                  ? { quotaSummary: event.quotaSummary }
                  : {}),
              };
              nextMsg = {
                ...nextMsg,
                usageActual,
                ...(event.billingMode !== undefined
                  ? { billingMode: event.billingMode }
                  : {}),
                ...(event.quotaSummary !== undefined
                  ? { quotaSummary: event.quotaSummary }
                  : {}),
              };
              break;
            }
            case "turn_end": {
              nextSessionStatus = "idle";
              nextActiveRunId = null;
              if (event.runtimeKind !== undefined) {
                nextRuntimeKind = normalizeAgentRuntimeKind(event.runtimeKind);
              }
              const turnEndUsageActual: AgentChatUsageActual | undefined =
                nextMsg.usageActual !== undefined
                  ? {
                      ...nextMsg.usageActual,
                      ...(event.cachedTokens !== undefined
                        ? { cachedTokens: event.cachedTokens }
                        : {}),
                      ...(event.actualCostUsd !== undefined
                        ? { estimatedActualUsd: event.actualCostUsd }
                        : {}),
                      ...(event.billingMode !== undefined
                        ? { billingMode: event.billingMode }
                        : {}),
                    }
                  : event.inputTokens !== undefined ||
                      event.outputTokens !== undefined ||
                      event.cachedTokens !== undefined ||
                      event.actualCostUsd !== undefined ||
                      event.billingMode !== undefined
                    ? {
                        ...(event.inputTokens !== undefined
                          ? { promptTokens: event.inputTokens }
                          : {}),
                        ...(event.outputTokens !== undefined
                          ? { completionTokens: event.outputTokens }
                          : {}),
                        ...(event.inputTokens !== undefined ||
                        event.outputTokens !== undefined
                          ? {
                              totalTokens:
                                (event.inputTokens ?? 0) +
                                (event.outputTokens ?? 0),
                            }
                          : {}),
                        ...(event.cachedTokens !== undefined
                          ? { cachedTokens: event.cachedTokens }
                          : {}),
                        ...(event.actualCostUsd !== undefined
                          ? { estimatedActualUsd: event.actualCostUsd }
                          : {}),
                        ...(event.billingMode !== undefined
                          ? { billingMode: event.billingMode }
                          : {}),
                        ...(nextMsg.quotaSummary !== undefined
                          ? { quotaSummary: nextMsg.quotaSummary }
                          : {}),
                      }
                    : undefined;
              nextMsg = {
                ...nextMsg,
                streaming: false,
                ...(event.runtimeKind !== undefined
                  ? {
                      runtimeKind: normalizeAgentRuntimeKind(event.runtimeKind),
                    }
                  : {}),
                ...(event.billingMode !== undefined
                  ? { billingMode: event.billingMode }
                  : {}),
                ...(turnEndUsageActual !== undefined
                  ? { usageActual: turnEndUsageActual }
                  : {}),
                content:
                  nextMsg.content.trim().length > 0
                    ? nextMsg.content
                    : event.answer,
                degradedToL0Fts5: event.degradedToL0Fts5,
                ...(event.fallbackReason !== undefined
                  ? { fallbackReason: event.fallbackReason }
                  : {}),
                ...(event.statusBanner !== undefined
                  ? { statusBanner: event.statusBanner }
                  : {}),
              };
              break;
            }
            case "error": {
              nextSessionStatus = event.aborted ? "idle" : "error";
              nextActiveRunId = null;
              nextLastError = event.aborted ? null : event.message;
              nextMsg = {
                ...nextMsg,
                streaming: false,
                errorMessage: event.message,
              };
              break;
            }
          }

          messages[index] = nextMsg;
          const updatedSession: AgentChatSessionState = {
            ...session,
            providerId: nextProviderId,
            model: nextModel,
            runtimeKind: nextRuntimeKind,
            status: nextSessionStatus,
            activeRunId: nextActiveRunId,
            messages,
            cumulativeSessionUsd: nextCumulativeUsd,
            lastError: nextLastError,
            updatedAt: event.timestamp,
          };

          return {
            agentSessionStatesById: {
              ...prev.agentSessionStatesById,
              [event.sessionId]: updatedSession,
            },
            agentSessions: upsertAgentSessionSummary(
              prev.agentSessions,
              updatedSession,
            ),
          };
        });
        if (shouldRefreshContextInspect) {
          void get().loadContextInspection(event.sessionId);
        }
      },

      sendAgentPrompt: async (question, options = {}) => {
        const state = get();
        const sessionId = options.sessionId ?? state.activeAgentSessionId;
        const trimmed = question.trim();
        const synthesisCtx =
          options.includeSynthesisContext !== false
            ? state.pendingSynthesisContext
            : null;

        if (trimmed.length === 0 && synthesisCtx === null) {
          return;
        }

        const currentSession =
          state.agentSessionStatesById[sessionId] ??
          makeEmptyAgentSessionState(sessionId);
        const presets = resolveAgentProviderPresets(
          state.profile,
          state.activePluginContributions,
        );
        const matchedPreset = presets.find(
          (p) =>
            p.id ===
            (currentSession.providerId || state.agentSelectedProviderId),
        );
        const activePreset = matchedPreset ?? presets[0]!;
        const activeRuntime = normalizeAgentRuntimeKind(
          matchedPreset?.runtime ?? currentSession.runtimeKind,
        );

        // Handle slash commands directly without firing an LLM turn.
        if (trimmed.startsWith("/")) {
          const parsed = parseAgentSlashCommand(trimmed);
          if (parsed !== null) {
            const commandSupport = getAgentCommandRuntimeSupport(
              parsed.command,
              activeRuntime,
            );
            const commandSupported =
              activeRuntime === "built-in"
                ? commandSupport.builtIn
                : commandSupport.externalAcp;
            if (!commandSupported) {
              set((prev) => {
                const target =
                  prev.agentSessionStatesById[sessionId] ??
                  makeEmptyAgentSessionState(sessionId);
                const now = new Date().toISOString();
                const reason =
                  (prev.locale === "zh-CN"
                    ? commandSupport.reasonZh
                    : commandSupport.reasonEn) ??
                  (prev.locale === "zh-CN"
                    ? `当前运行时不支持 "/${parsed.command}"。`
                    : `"/${parsed.command}" is not supported by the selected runtime.`);
                const sysMsg: AgentChatTurnMessage = {
                  id: createAgentId("sys"),
                  turnId: target.messages.length + 1,
                  role: "system",
                  content: reason,
                  streaming: false,
                  toolCalls: [],
                  approvals: [],
                  citations: [],
                  timestamp: now,
                };
                return {
                  agentSessionStatesById: {
                    ...prev.agentSessionStatesById,
                    [sessionId]: {
                      ...target,
                      messages: [...target.messages, sysMsg],
                      updatedAt: now,
                    },
                  },
                };
              });
              return;
            }
            if (parsed.command === "fork") {
              const turnArg =
                typeof parsed.flags.turn === "string"
                  ? parsed.flags.turn
                  : parsed.positional[0];
              const turnIndex =
                turnArg !== undefined && /^\d+$/.test(turnArg)
                  ? Number.parseInt(turnArg, 10)
                  : undefined;
              const title =
                typeof parsed.flags.title === "string"
                  ? parsed.flags.title
                  : undefined;
              get().forkAgentSession(sessionId, {
                ...(turnIndex !== undefined ? { turnIndex } : {}),
                ...(title !== undefined ? { title } : {}),
                openSplit: true,
                targetLeafId: options.targetLeafId,
                selectForked: parsed.flags.select !== false,
              });
              return;
            }
            if (parsed.command === "rewind") {
              const target =
                typeof parsed.flags.turn === "string"
                  ? parsed.flags.turn
                  : (parsed.positional[0] ?? "0");
              get().rewindAgentSession(sessionId, target);
              return;
            }
            if (parsed.command === "compact") {
              get().compactAgentSession(sessionId);
              return;
            }
            if (parsed.command === "session") {
              const sub = (parsed.subcommand ?? "list").toLowerCase();
              if (sub === "create") {
                const title =
                  typeof parsed.flags.title === "string"
                    ? parsed.flags.title
                    : parsed.positional[1];
                get().createNewAgentSession({
                  title,
                  targetLeafId: options.targetLeafId,
                });
                return;
              }
              if (sub === "switch" || sub === "resume") {
                const targetId =
                  typeof parsed.flags.session === "string"
                    ? parsed.flags.session
                    : (parsed.positional[1] ??
                      get().agentSessions[0]?.id ??
                      sessionId);
                await get().selectAgentSession(targetId, {
                  targetLeafId: options.targetLeafId,
                });
                return;
              }
              if (sub === "rename") {
                const nextTitle =
                  typeof parsed.flags.title === "string"
                    ? parsed.flags.title
                    : parsed.positional.slice(1).join(" ");
                if (nextTitle.trim().length > 0) {
                  set((prev) => {
                    const cur = prev.agentSessionStatesById[sessionId];
                    if (cur === undefined) {
                      return prev;
                    }
                    const updated = { ...cur, title: nextTitle.trim() };
                    return {
                      agentSessionStatesById: {
                        ...prev.agentSessionStatesById,
                        [sessionId]: updated,
                      },
                      agentSessions: upsertAgentSessionSummary(
                        prev.agentSessions,
                        updated,
                      ),
                    };
                  });
                }
                return;
              }
              // Default: list sessions as a calm system message.
              const curState = get();
              const sessionLines = curState.agentSessions
                .map(
                  (s) =>
                    `- **${s.title}** (\`${s.id}\`)${s.id === sessionId ? (curState.locale === "zh-CN" ? " *(当前)*" : " *(active)*") : ""}`,
                )
                .join("\n");
              set((prev) => {
                const cur =
                  prev.agentSessionStatesById[sessionId] ??
                  makeEmptyAgentSessionState(sessionId);
                const now = new Date().toISOString();
                const sysMsg: AgentChatTurnMessage = {
                  id: createAgentId("sys"),
                  turnId: cur.messages.length + 1,
                  role: "system",
                  content:
                    prev.locale === "zh-CN"
                      ? `可用会话列表：\n${sessionLines}`
                      : `Available sessions:\n${sessionLines}`,
                  streaming: false,
                  toolCalls: [],
                  approvals: [],
                  citations: [],
                  timestamp: now,
                };
                return {
                  agentSessionStatesById: {
                    ...prev.agentSessionStatesById,
                    [sessionId]: {
                      ...cur,
                      messages: [...cur.messages, sysMsg],
                      updatedAt: now,
                    },
                  },
                };
              });
              return;
            }
            if (parsed.command === "goal") {
              const sub = (parsed.subcommand ?? "status").toLowerCase();
              if (sub === "set") {
                const objective = parsed.positional.slice(1).join(" ");
                get().setAgentSessionGoal(sessionId, objective || null);
                return;
              }
              if (sub === "cancel") {
                get().setAgentSessionGoal(sessionId, null);
                return;
              }
              const cur = get().agentSessionStatesById[sessionId];
              set((prev) => {
                const target =
                  prev.agentSessionStatesById[sessionId] ??
                  makeEmptyAgentSessionState(sessionId);
                const now = new Date().toISOString();
                const sysMsg: AgentChatTurnMessage = {
                  id: createAgentId("sys"),
                  turnId: target.messages.length + 1,
                  role: "system",
                  content:
                    cur?.activeGoal !== undefined
                      ? prev.locale === "zh-CN"
                        ? `当前目标 (${sub})：${cur.activeGoal}`
                        : `Current goal (${sub}): ${cur.activeGoal}`
                      : prev.locale === "zh-CN"
                        ? "当前会话未设置目标。可使用 `/goal set <目标内容>` 设置。"
                        : "No active goal set for this session. Use `/goal set <objective>`.",
                  streaming: false,
                  toolCalls: [],
                  approvals: [],
                  citations: [],
                  timestamp: now,
                };
                return {
                  agentSessionStatesById: {
                    ...prev.agentSessionStatesById,
                    [sessionId]: {
                      ...target,
                      messages: [...target.messages, sysMsg],
                      updatedAt: now,
                    },
                  },
                };
              });
              return;
            }
            if (parsed.command === "skills") {
              const sub = (parsed.subcommand ?? "list").toLowerCase();
              if (sub === "use" && parsed.positional[1] !== undefined) {
                get().toggleAgentSessionSkill(
                  sessionId,
                  parsed.positional[1],
                  true,
                );
                return;
              }
              if (sub === "clear") {
                if (parsed.positional[1] !== undefined) {
                  get().toggleAgentSessionSkill(
                    sessionId,
                    parsed.positional[1],
                    false,
                  );
                } else {
                  set((prev) => {
                    const target = prev.agentSessionStatesById[sessionId];
                    if (target === undefined) {
                      return prev;
                    }
                    return {
                      agentSessionStatesById: {
                        ...prev.agentSessionStatesById,
                        [sessionId]: { ...target, activeSkills: [] },
                      },
                    };
                  });
                }
                return;
              }
              const cur = get().agentSessionStatesById[sessionId];
              set((prev) => {
                const target =
                  prev.agentSessionStatesById[sessionId] ??
                  makeEmptyAgentSessionState(sessionId);
                const now = new Date().toISOString();
                const skillSummary =
                  cur !== undefined && cur.activeSkills.length > 0
                    ? prev.locale === "zh-CN"
                      ? `已启用技能：${cur.activeSkills.join("、")}`
                      : `Active skills: ${cur.activeSkills.join(", ")}`
                    : prev.locale === "zh-CN"
                      ? "当前未绑定技能。可使用 `/skills use <name>` 启用 SKILL.md 工作流。"
                      : "No active skills pinned. Use `/skills use <name>` to attach a SKILL.md workflow.";
                const sysMsg: AgentChatTurnMessage = {
                  id: createAgentId("sys"),
                  turnId: target.messages.length + 1,
                  role: "system",
                  content: skillSummary,
                  streaming: false,
                  toolCalls: [],
                  approvals: [],
                  citations: [],
                  timestamp: now,
                };
                return {
                  agentSessionStatesById: {
                    ...prev.agentSessionStatesById,
                    [sessionId]: {
                      ...target,
                      messages: [...target.messages, sysMsg],
                      updatedAt: now,
                    },
                  },
                };
              });
              return;
            }
            if (parsed.command === "mcp") {
              set((prev) => {
                const target =
                  prev.agentSessionStatesById[sessionId] ??
                  makeEmptyAgentSessionState(sessionId);
                const now = new Date().toISOString();
                const mcpPlugins = prev.installedPlugins.filter(
                  (p) => p.runtime === "mcp",
                );
                const summary =
                  mcpPlugins.length > 0
                    ? prev.locale === "zh-CN"
                      ? `MCP 插件：${mcpPlugins.map((p) => `${p.name} (${p.enabled ? "已启用" : "已禁用"})`).join("、")}`
                      : `MCP plugins: ${mcpPlugins.map((p) => `${p.name} (${p.enabled ? "enabled" : "disabled"})`).join(", ")}`
                    : prev.locale === "zh-CN"
                      ? "内置 Vault MCP 工具已就绪（`vault_search`、`vault_read_note`、`vault_write_note`）。"
                      : "Built-in Vault MCP tools ready (`vault_search`, `vault_read_note`, `vault_write_note`).";
                const sysMsg: AgentChatTurnMessage = {
                  id: createAgentId("sys"),
                  turnId: target.messages.length + 1,
                  role: "system",
                  content: summary,
                  streaming: false,
                  toolCalls: [],
                  approvals: [],
                  citations: [],
                  timestamp: now,
                };
                return {
                  agentSessionStatesById: {
                    ...prev.agentSessionStatesById,
                    [sessionId]: {
                      ...target,
                      messages: [...target.messages, sysMsg],
                      updatedAt: now,
                    },
                  },
                };
              });
              return;
            }
          }
        }

        if (
          isAgentProviderPresetBlockedByAirGap(
            activePreset,
            state.privacyCostSettings.airGapped,
          )
        ) {
          const uxT = getWorkbenchTranslations(state.locale);
          const blockedMessage = uxT.agentAirGapProviderBlocked.replace(
            "{provider}",
            activePreset.label,
          );
          set((prev) => {
            const target =
              prev.agentSessionStatesById[sessionId] ??
              makeEmptyAgentSessionState(sessionId);
            const now = new Date().toISOString();
            const sysMsg: AgentChatTurnMessage = {
              id: createAgentId("sys"),
              turnId: target.messages.length + 1,
              role: "system",
              content: blockedMessage,
              streaming: false,
              toolCalls: [],
              approvals: [],
              citations: [],
              timestamp: now,
            };
            const patched: AgentChatSessionState = {
              ...target,
              status: "idle",
              activeRunId: null,
              lastError: blockedMessage,
              messages: [...target.messages, sysMsg],
              updatedAt: now,
            };
            return {
              agentSessionStatesById: {
                ...prev.agentSessionStatesById,
                [sessionId]: patched,
              },
              agentSessions: upsertAgentSessionSummary(
                prev.agentSessions,
                patched,
              ),
            };
          });
          return;
        }

        if (
          currentSession.activeRunId !== null ||
          currentSession.status === "running" ||
          currentSession.status === "awaiting_approval"
        ) {
          return;
        }

        const effectiveQuestion =
          synthesisCtx !== null
            ? trimmed.length > 0
              ? `${trimmed}\n\n${synthesisCtx.promptPreview}`
              : synthesisCtx.promptPreview
            : trimmed;
        const displayUserText =
          trimmed.length > 0
            ? trimmed
            : synthesisCtx?.query ||
              (state.locale === "zh-CN"
                ? "综合分析已引用证据"
                : "Synthesize grounded evidence");

        if (synthesisCtx !== null) {
          get().clearPendingSynthesisContext();
        }

        const isAcpRuntime = activeRuntime === "external-acp";
        const providerConfig = buildAgentProviderConfigFromPreset(
          activePreset,
          state.privacyCostSettings.airGapped,
        );
        const now = new Date().toISOString();

        const pendingTurnToken = -1 - currentSession.messages.length;
        const userMsg: AgentChatTurnMessage = {
          id: createAgentId("user"),
          turnId: currentSession.messages.length + 1,
          role: "user",
          content: displayUserText,
          streaming: false,
          toolCalls: [],
          approvals: [],
          citations:
            synthesisCtx !== null
              ? synthesisCtx.cards.map((card) => ({
                  id: card.id,
                  title: card.title,
                  sourcePath: card.sourcePath,
                  quote: card.quote,
                  quoteSha256: card.quoteSha256,
                  ...(card.k5Span !== undefined
                    ? {
                        charStart: card.k5Span.charStart,
                        charEnd: card.k5Span.charEnd,
                        docId: card.k5Span.docId,
                        blockId: card.k5Span.blockId,
                      }
                    : {}),
                  evidenceCardId: card.id,
                }))
              : [],
          timestamp: now,
        };
        const assistantPlaceholder: AgentChatTurnMessage = {
          id: createAgentId("asst"),
          turnId: pendingTurnToken,
          role: "assistant",
          runtimeKind: activeRuntime,
          content: "",
          streaming: true,
          toolCalls: [],
          approvals: [],
          citations: [],
          timestamp: now,
        };

        const optimisticSession: AgentChatSessionState = {
          ...currentSession,
          providerId: activePreset.id,
          model: activePreset.model,
          runtimeKind: activeRuntime,
          status: "running",
          messages: [...currentSession.messages, userMsg, assistantPlaceholder],
          lastError: null,
          updatedAt: now,
        };

        set((prev) => ({
          agentSessionStatesById: {
            ...prev.agentSessionStatesById,
            [sessionId]: optimisticSession,
          },
          agentSessions: upsertAgentSessionSummary(
            prev.agentSessions,
            optimisticSession,
          ),
        }));

        const bridge = getKveriaBridge();
        if (bridge?.startAgentRun !== undefined) {
          const hasProfileProvider =
            state.profile?.providers.some((p) => p.id === activePreset.id) ??
            false;
          const shouldSendExplicitProvider =
            Boolean(currentSession.providerCustomized) ||
            state.agentProviderCustomized ||
            hasProfileProvider ||
            providerConfig.pluginId !== undefined;
          const acpAdapterId =
            activePreset.acpAdapterId ??
            (activePreset.id.startsWith("external-acp-")
              ? activePreset.id.slice("external-acp-".length)
              : activePreset.id);
          try {
            const started = await bridge.startAgentRun({
              ...(state.activeVault !== null
                ? { vaultId: state.activeVault.id }
                : {}),
              sessionId,
              title: currentSession.title,
              question: effectiveQuestion,
              runtimeKind: isAcpRuntime ? "acp" : "builtin",
              ...(!isAcpRuntime && shouldSendExplicitProvider
                ? { provider: providerConfig }
                : {}),
              ...(isAcpRuntime ? { acp: { adapterId: acpAdapterId } } : {}),
              stream: true,
              locale: state.locale,
              ...(currentSession.activeSkills.length > 0
                ? { activeSkillNames: currentSession.activeSkills }
                : {}),
            });
            set((prev) => {
              const latest = prev.agentSessionStatesById[sessionId];
              if (latest === undefined) {
                return prev;
              }
              // Only set activeRunId if the run is still streaming/awaiting approval.
              const stillActive = latest.messages.some((m) => m.streaming);
              if (!stillActive) {
                return prev;
              }
              const patched: AgentChatSessionState = {
                ...latest,
                activeRunId: started.runId,
                messages: latest.messages.map((m) =>
                  m.id === assistantPlaceholder.id
                    ? { ...m, runId: started.runId }
                    : m,
                ),
              };
              return {
                agentSessionStatesById: {
                  ...prev.agentSessionStatesById,
                  [sessionId]: patched,
                },
                agentSessions: upsertAgentSessionSummary(
                  prev.agentSessions,
                  patched,
                ),
              };
            });
          } catch (err: unknown) {
            const msgText = sanitizeUserErrorMessage(err, get().locale);
            set((prev) => {
              const latest = prev.agentSessionStatesById[sessionId];
              if (latest === undefined) {
                return prev;
              }
              const updatedMsgs = latest.messages.map((m) =>
                m.id === assistantPlaceholder.id
                  ? { ...m, streaming: false, errorMessage: msgText }
                  : m,
              );
              const patched: AgentChatSessionState = {
                ...latest,
                status: "error",
                activeRunId: null,
                lastError: msgText,
                messages: updatedMsgs,
              };
              return {
                agentSessionStatesById: {
                  ...prev.agentSessionStatesById,
                  [sessionId]: patched,
                },
                agentSessions: upsertAgentSessionSummary(
                  prev.agentSessions,
                  patched,
                ),
              };
            });
          }
          return;
        }

        // Pure in-memory fallback when running outside Electron host (browser demo / offline preview).
        const matchingCards = (
          synthesisCtx?.cards ??
          state.evidenceCards.filter((card) =>
            `${card.title} ${card.quote} ${card.sourcePath}`
              .toLowerCase()
              .includes(displayUserText.toLowerCase().split(/\s+/)[0] ?? ""),
          )
        ).slice(0, 3);
        const fallbackCitations: AgentChatCitationItem[] = matchingCards.map(
          (card) => ({
            id: card.id,
            title: card.title,
            sourcePath: card.sourcePath,
            quote: card.quote,
            quoteSha256: card.quoteSha256,
            ...(card.k5Span !== undefined
              ? {
                  charStart: card.k5Span.charStart,
                  charEnd: card.k5Span.charEnd,
                  docId: card.k5Span.docId,
                  blockId: card.k5Span.blockId,
                }
              : {}),
            evidenceCardId: card.id,
          }),
        );
        const fallbackBody =
          fallbackCitations.length > 0
            ? `Grounded synthesis for **${displayUserText}** using ${fallbackCitations.length} Vault citation(s):\n\n` +
              fallbackCitations
                .map((c, idx) => `- **[${idx + 1}] ${c.title}**: "${c.quote}"`)
                .join("\n")
            : `Local preview response for **${displayUserText}**. Connect an OpenAI-compatible or local provider in Settings to stream live runs.`;

        set((prev) => {
          const latest = prev.agentSessionStatesById[sessionId];
          if (latest === undefined) {
            return prev;
          }
          const updatedMsgs = latest.messages.map((m) =>
            m.id === assistantPlaceholder.id
              ? {
                  ...m,
                  turnId: latest.messages.length,
                  streaming: false,
                  content: fallbackBody,
                  citations: fallbackCitations,
                  degradedToL0Fts5: !isAcpRuntime,
                  runtimeKind: activeRuntime,
                  ...(isAcpRuntime
                    ? {
                        billingMode: "subscription" as const,
                      }
                    : {
                        billingMode: "local-free" as const,
                        costEstimate: {
                          tier: "local-free" as const,
                          displayBadge: "$0.00 (Local / Intranet)",
                          estimatedInputTokens: 256,
                          estimatedOutputTokens: 128,
                          estimatedMinUsd: 0,
                          estimatedWorstCaseUsd: 0,
                        },
                      }),
                }
              : m,
          );
          const patched: AgentChatSessionState = {
            ...latest,
            status: "idle",
            activeRunId: null,
            messages: updatedMsgs,
            updatedAt: new Date().toISOString(),
          };
          return {
            agentSessionStatesById: {
              ...prev.agentSessionStatesById,
              [sessionId]: patched,
            },
            agentSessions: upsertAgentSessionSummary(
              prev.agentSessions,
              patched,
            ),
          };
        });
      },

      cancelAgentRun: async (sessionId) => {
        const state = get();
        const targetId = sessionId ?? state.activeAgentSessionId;
        const session = state.agentSessionStatesById[targetId];
        if (session === undefined || session.activeRunId === null) {
          return;
        }
        const runId = session.activeRunId;
        cancelledAgentRunIds.add(runId);
        if (cancelledAgentRunIds.size > 100) {
          const oldest = cancelledAgentRunIds.values().next().value;
          if (oldest !== undefined) {
            cancelledAgentRunIds.delete(oldest);
          }
        }
        const bridge = getKveriaBridge();
        if (bridge?.cancelAgentRun !== undefined) {
          try {
            await bridge.cancelAgentRun({ runId });
          } catch {
            // Finalize UI status cleanly even if run already exited.
          }
        }
        set((prev) => {
          const cur = prev.agentSessionStatesById[targetId];
          if (cur === undefined) {
            return prev;
          }
          const patched: AgentChatSessionState = {
            ...cur,
            status: "idle",
            activeRunId: null,
            messages: cur.messages.map((m) =>
              m.streaming ? { ...m, streaming: false } : m,
            ),
            updatedAt: new Date().toISOString(),
          };
          return {
            agentSessionStatesById: {
              ...prev.agentSessionStatesById,
              [targetId]: patched,
            },
            agentSessions: upsertAgentSessionSummary(
              prev.agentSessions,
              patched,
            ),
          };
        });
      },

      resolveAgentApproval: async (sessionId, runId, approvalId, decision) => {
        set((prev) => {
          const cur = prev.agentSessionStatesById[sessionId];
          if (cur === undefined) {
            return prev;
          }
          return {
            agentSessionStatesById: {
              ...prev.agentSessionStatesById,
              [sessionId]: {
                ...cur,
                messages: cur.messages.map((m) => ({
                  ...m,
                  approvals: m.approvals.map((ap) =>
                    ap.approvalId === approvalId
                      ? { ...ap, resolving: true, error: undefined }
                      : ap,
                  ),
                })),
              },
            },
          };
        });

        const bridge = getKveriaBridge();
        try {
          if (bridge?.resolveAgentApproval !== undefined) {
            await bridge.resolveAgentApproval({
              runId,
              approvalId,
              decision,
            });
          }
          set((prev) => {
            const cur = prev.agentSessionStatesById[sessionId];
            if (cur === undefined) {
              return prev;
            }
            const nextMsgs = cur.messages.map((m) => ({
              ...m,
              approvals: m.approvals.map((ap) =>
                ap.approvalId === approvalId
                  ? {
                      ...ap,
                      status: "resolved" as const,
                      decision,
                      resolving: false,
                    }
                  : ap,
              ),
            }));
            const hasMorePending = nextMsgs.some((m) =>
              m.approvals.some((ap) => ap.status === "pending"),
            );
            const patched: AgentChatSessionState = {
              ...cur,
              status: hasMorePending
                ? "awaiting_approval"
                : cur.activeRunId !== null
                  ? "running"
                  : "idle",
              messages: nextMsgs,
            };
            return {
              agentSessionStatesById: {
                ...prev.agentSessionStatesById,
                [sessionId]: patched,
              },
              agentSessions: upsertAgentSessionSummary(
                prev.agentSessions,
                patched,
              ),
            };
          });
        } catch (err: unknown) {
          const errorMsg = sanitizeUserErrorMessage(err, get().locale);
          set((prev) => {
            const cur = prev.agentSessionStatesById[sessionId];
            if (cur === undefined) {
              return prev;
            }
            return {
              agentSessionStatesById: {
                ...prev.agentSessionStatesById,
                [sessionId]: {
                  ...cur,
                  messages: cur.messages.map((m) => ({
                    ...m,
                    approvals: m.approvals.map((ap) =>
                      ap.approvalId === approvalId
                        ? { ...ap, resolving: false, error: errorMsg }
                        : ap,
                    ),
                  })),
                },
              },
            };
          });
        }
      },

      jumpToAgentCitation: (citation) => {
        const state = get();
        const existingCard =
          citation.evidenceCardId !== undefined
            ? state.evidenceCards.find((c) => c.id === citation.evidenceCardId)
            : state.evidenceCards.find(
                (c) =>
                  c.quoteSha256 === citation.quoteSha256 ||
                  (citation.charStart === undefined &&
                    (c.sourcePath === citation.sourcePath ||
                      c.sourcePath.endsWith(`/${citation.sourcePath}`))),
              );
        if (existingCard !== undefined) {
          state.jumpToEvidenceCard(existingCard.id);
          return;
        }

        const cleanTarget = citation.sourcePath.replace(/\\/g, "/");
        const matchNodeByPath = (
          nodes: readonly VaultExplorerNode[],
        ): VaultExplorerNode | null => {
          for (const node of nodes) {
            if (node.kind !== "folder") {
              const cleanNode = node.path.replace(/\\/g, "/");
              if (
                cleanNode === cleanTarget ||
                cleanNode.endsWith(`/${cleanTarget}`) ||
                cleanTarget.endsWith(`/${node.name}`)
              ) {
                return node;
              }
            }
            if (node.children !== undefined) {
              const found = matchNodeByPath(node.children);
              if (found !== null) {
                return found;
              }
            }
          }
          return null;
        };

        const matchedNode = matchNodeByPath(state.explorerSources);
        const targetPath = matchedNode?.path ?? citation.sourcePath;
        const fileName =
          matchedNode?.name ??
          targetPath.split(/[\\/]/).pop() ??
          citation.title;
        const existingBuffer = state.noteBuffersByPath[targetPath];
        const targetText =
          existingBuffer?.text ??
          matchedNode?.documentText ??
          (targetPath === state.activeNotePath
            ? state.activeDocumentText
            : undefined);
        const charStart = citation.charStart ?? 0;
        const charEnd = citation.charEnd ?? charStart + citation.quote.length;

        const span: K5CitationSpan = {
          charStart,
          charEnd,
          quote: citation.quote,
          quoteSha256: citation.quoteSha256,
          docId: citation.docId ?? matchedNode?.id ?? citation.id,
          blockId: citation.blockId ?? null,
        };

        const switchingNote =
          targetPath.length > 0 && targetPath !== state.activeNotePath;

        set((prev) => {
          const nextLayout = ensurePanelVisible(
            prev.workspaceLayout,
            "notes",
            switchingNote
              ? {
                  title: fileName,
                  notePath: targetPath,
                }
              : undefined,
          );
          return {
            vaultGrepOpen: false,
            activeTabId: "notes",
            activeCitationSpan: span,
            cursorUtf8Offset: charStart,
            pendingJumpLocation: {
              notePath: targetPath,
              line: 1,
              utf8ByteOffset: charStart,
              matchLength: citation.quote.length,
              seq: ++nextJumpSeq,
            },
            ...(switchingNote ? { activeNotePath: targetPath } : {}),
            ...(matchedNode !== null
              ? { activeExplorerNodeId: matchedNode.id }
              : {}),
            ...(switchingNote && targetText !== undefined
              ? {
                  activeDocumentText: targetText,
                  lastSavedDocumentText:
                    existingBuffer?.lastSavedText ?? targetText,
                  noteDirty: existingBuffer?.dirty ?? false,
                  noteBuffersByPath: {
                    ...prev.noteBuffersByPath,
                    [targetPath]: upsertNoteBufferPreservingSyncMeta(
                      prev.noteBuffersByPath[targetPath] ?? existingBuffer,
                      {
                        text: targetText,
                        lastSavedText:
                          existingBuffer?.lastSavedText ?? targetText,
                        dirty: existingBuffer?.dirty ?? false,
                      },
                    ),
                  },
                }
              : {}),
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          };
        });
        if (
          switchingNote &&
          existingBuffer === undefined &&
          getKveriaBridge()?.readNote !== undefined
        ) {
          void get().loadNotePathIntoBuffer(targetPath);
        }
      },
    };
  });
}

/** Shared singleton store used by the browser/Electron renderer entry point. */
export const workbenchStore = createWorkbenchStore();

/** React hook selecting slices from a `StoreApi<WorkbenchState>`. */
export function useWorkbenchSlice<T>(
  store: StoreApi<WorkbenchState>,
  selector: (state: WorkbenchState) => T,
): T {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState()),
  );
}
