import type {
  ActivePluginContributionsUi,
  AgentChatApprovalDecision,
  AgentChatCitationItem,
  AgentChatSessionState,
  AgentContextInspectUiState,
  AgentRunnerStreamEventUi,
  AgentRuntimePreference,
  AgentSessionSummaryItem,
  CreateVaultFolderOptions,
  CreateVaultNoteOptions,
  CreationWarningBanner,
  CredentialMetadataUi,
  DroppedFileEntry,
  EvidenceCard,
  EvidenceFilter,
  GpuStatusSummary,
  GraphCommitSummary,
  GraphProjectionQuery,
  GraphProjectionSnapshot,
  GraphProvenanceTarget,
  InstalledPluginEntry,
  L1ExtractionScopeUi,
  McpStatusResultUi,
  PendingCrossSourceMovePrompt,
  PendingDetachSourceConfirmation,
  PendingLinkUpdatePrompt,
  PendingSynthesisContext,
  PendingTrashConfirmation,
  CanvasAgentContextUi,
  CanvasAgentUndoEntryUi,
  CanvasExportSaveRequestUi,
  CanvasExportSaveResultUi,
  SaveGraphViewCanvasRequestUi,
  SaveGraphViewCanvasResultUi,
  PluginViewerAvailabilityHintUi,
  PrivacyCostSettings,
  QcceQueryResultSummary,
  RecoveryActionId,
  SettingsSectionId,
  VaultExplorerNode,
  VaultExternalChangeEventUi,
  VaultLinkUpdateToast,
  VaultMountStatusReportUi,
  VaultSearchTier,
} from "./types.ts";
import type {
  AccentSeedId,
  CanvasSurfaceConfigPatch,
  ExplorerViewMode,
  FindUnusedVaultAttachmentsResult,
  GraphCanvasConfigPatch,
  LlmProviderBinding,
  LocaleId,
  ProfileAppearanceConfig,
  ProfileAvatarConfig,
  ProfileConfig,
  ProfileEditorBehaviorConfig,
  SourceRef,
  SourceRefAccessMode,
  ThemeMode,
  VaultAttachmentStorageMode,
  VaultCoverageTier,
  VaultFileGroup,
  VaultGrepMatch,
  VaultGrepMode,
  VaultGrepResult,
  VaultItemCustomization,
  VaultLinkUpdatePolicy,
  VaultManifest,
  VaultNewFilePlacement,
  VisualAnchorPreview,
  VisualAnnotationEntry,
  VisualAnnotationInput,
  WorkspaceWmConfig,
} from "@kveria/core";
import type {
  EditorAttachmentInput,
  EditorAttachmentSaveResult,
  K5CitationSpan,
} from "@kveria/editor";
import type {
  DockZone,
  DragHistoryState,
  FloatingPanelEntry,
  PanelTabItem,
  SplitAxis,
  WorkspaceLayoutState,
} from "@kveria/panel-wm";
import type {
  EbookDocument,
  EbookParseErrorCode,
  NormalizedBbox,
  PdfDocumentHandle,
  ReaderPageItem,
  ReaderVisualAnchor,
  ReadingDirection,
  VisualBookmark,
} from "@kveria/reader";
import type { L1ExtractionBatchPlan } from "@kveria/retrieval";
import type {
  CanvasAgentSelectionSummary,
  CanvasDocument,
} from "@kveria/canvas/core";
import type {
  WorkflowCommand,
  WorkflowDocument,
  WorkflowDslCompileResult,
  WorkflowJsonValue,
  WorkflowRunRecord,
  WorkflowRuntimeEvent,
} from "@kveria/workflow/core";
import type { OpenPtySessionInput, PtySessionRecord } from "@kveria/terminal";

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

/** Conflict metadata for a `.kvcanvas` document backed by a Vault file. */
export interface CanvasDocumentConflictUi {
  readonly detectedAt: string;
  readonly source: "external-change" | "save-conflict";
  readonly diskExists: boolean;
  readonly diskSha256: string | null;
  readonly diskText?: string | null;
}

/** Per-path persisted/working `.kvcanvas` document state. */
export interface CanvasDocumentEntry {
  readonly document: CanvasDocument;
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly readOnly: boolean;
  readonly status: "loading" | "ready" | "error" | "unsupported";
  readonly error: string | null;
  readonly lastSavedSnapshot?: string;
  readonly lastSavedSha256?: string;
  readonly conflict?: CanvasDocumentConflictUi;
  readonly deletedOnDisk?: boolean;
  readonly sourceRefId?: string;
  readonly bufferId?: string;
}

/** Options accepted when creating a new Canvas document in the active Vault. */
export interface CreateVaultCanvasOptions {
  readonly content?: string;
}

/** Options accepted when opening a `.kvcanvas` file. */
export interface OpenCanvasFileOptions {
  readonly reload?: boolean;
  readonly sourceRefId?: string;
  readonly readOnly?: boolean;
}

/** Conflict metadata for a `.kvflow` document backed by a Vault file. */
export interface WorkflowDocumentConflictUi {
  readonly detectedAt: string;
  readonly source: "external-change" | "save-conflict";
  readonly diskExists: boolean;
  readonly diskSha256: string | null;
  readonly diskText?: string | null;
}

/** Per-path persisted/working `.kvflow` document state. */
export interface WorkflowDocumentEntry {
  readonly document: WorkflowDocument;
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly readOnly: boolean;
  readonly status: "loading" | "ready" | "error" | "unsupported";
  readonly error: string | null;
  readonly lastSavedSnapshot?: string;
  readonly lastSavedSha256?: string;
  readonly conflict?: WorkflowDocumentConflictUi;
  readonly deletedOnDisk?: boolean;
  readonly sourceRefId?: string;
  readonly bufferId?: string;
}

/** Undo/redo availability summary for a workflow document path. */
export interface WorkflowHistoryStatusUi {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
}

/** Options accepted when creating a new `.kvflow` document in the active Vault. */
export interface CreateWorkflowDocumentUiOptions {
  readonly content?: string;
  readonly title?: string;
}

/** Options accepted when opening a `.kvflow` file. */
export interface OpenWorkflowFileOptions {
  readonly reload?: boolean;
  readonly sourceRefId?: string;
  readonly readOnly?: boolean;
}

/** Per-path queue entry coordinating serialized note saves. */
export interface NoteSaveQueueEntry {
  running: Promise<boolean> | null;
  runningContent: string | null;
  pending: {
    readonly promise: Promise<boolean>;
    readonly resolve: (result: boolean) => void;
  } | null;
}

/** Last successfully persisted content snapshot for self-conflict detection. */
export interface NoteSaveCompletionSnapshot {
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
  readonly mcpStatus: McpStatusResultUi | null;
  readonly mcpStatusLoading: boolean;
  readonly mcpStatusError: string | null;
  readonly profileDir: string;
  readonly profile: ProfileConfig | null;
  readonly activeVault: VaultManifest | null;
  readonly activeTabId: WorkbenchTabId;
  readonly activeDocumentText: string;
  readonly lastSavedDocumentText: string;
  readonly activeNotePath: string | null;
  readonly noteBuffersByPath: Readonly<Record<string, NoteBufferEntry>>;
  readonly canvasDocumentsByPath: Readonly<Record<string, CanvasDocumentEntry>>;
  readonly canvasSelectionByPath: Readonly<
    Record<string, CanvasAgentSelectionSummary>
  >;
  readonly canvasAgentContext: CanvasAgentContextUi | null;
  readonly canvasAgentUndoByPath: Readonly<
    Record<string, readonly CanvasAgentUndoEntryUi[]>
  >;
  readonly canvasAgentHighlightByPath: Readonly<
    Record<string, readonly string[]>
  >;
  readonly workflowDocumentsByPath: Readonly<
    Record<string, WorkflowDocumentEntry>
  >;
  readonly workflowHistoryByPath: Readonly<
    Record<string, WorkflowHistoryStatusUi>
  >;
  readonly workflowRunsByPath: Readonly<
    Record<string, readonly WorkflowRunRecord[]>
  >;
  readonly workflowActiveRunIdByPath: Readonly<Record<string, string | null>>;
  readonly workflowRunEventsById: Readonly<
    Record<string, readonly WorkflowRuntimeEvent[]>
  >;
  readonly workflowActionErrorByPath: Readonly<Record<string, string | null>>;
  readonly workflowPendingInvalidationByPath: Readonly<
    Record<string, readonly string[]>
  >;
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
  readonly graphSaveDialogOpen: boolean;
  readonly canvasExportDialogOpen: boolean;
  readonly commandPaletteMode: CommandPaletteMode;
  readonly vaultGrepOpen: boolean;
  readonly vaultGrepQuery: string;
  readonly vaultGrepMode: VaultGrepMode;
  readonly vaultGrepCaseSensitive: boolean;
  readonly vaultGrepWholeWord: boolean;
  readonly vaultGrepSourceId: string;
  readonly vaultGrepIncludeGlobs: string;
  readonly vaultGrepExcludeGlobs: string;
  readonly vaultGrepMaxMatches: number;
  readonly vaultGrepContextLines: number;
  readonly vaultGrepHistory: readonly string[];
  readonly vaultGrepPinnedQuery: string | null;
  readonly vaultGrepPinnedResult: VaultGrepResult | null;
  readonly vaultGrepLoading: boolean;
  readonly vaultGrepLoadingMore: boolean;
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
  selectPluginTheme: (selectionId: string) => void;
  updateAppearance: (patch: Partial<ProfileAppearanceConfig>) => void;
  updateGraphConfig: (patch: GraphCanvasConfigPatch) => void;
  resetGraphConfig: () => void;
  updateCanvasConfig: (patch: CanvasSurfaceConfigPatch) => void;
  resetCanvasConfig: () => void;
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
  createNewCanvas: (
    fileName?: string,
    parentDir?: string,
    sourceRefId?: string,
    options?: CreateVaultCanvasOptions,
  ) => Promise<boolean>;
  openCanvasFile: (
    filePath: string,
    options?: OpenCanvasFileOptions,
  ) => Promise<boolean>;
  setCanvasDocument: (filePath: string, document: CanvasDocument) => void;
  setCanvasSelectionSummary: (
    filePath: string,
    selection: CanvasAgentSelectionSummary,
  ) => void;
  askAgentAboutCanvasSelection: (
    filePath: string,
    selection: CanvasAgentSelectionSummary,
    options?: { readonly title?: string; readonly sourceRefId?: string },
  ) => void;
  setCanvasAgentContext: (context: CanvasAgentContextUi | null) => void;
  clearCanvasAgentContext: () => void;
  undoCanvasAgentChange: (filePath: string) => Promise<boolean>;
  clearCanvasAgentHighlight: (filePath: string) => void;
  saveCanvasFile: (
    filePath?: string | null,
    document?: CanvasDocument,
  ) => Promise<boolean>;
  reloadCanvasFile: (filePath: string) => Promise<boolean>;
  resolveCanvasConflictReloadFromDisk: (filePath: string) => Promise<boolean>;
  resolveCanvasConflictOverwriteDisk: (filePath: string) => Promise<boolean>;
  resolveCanvasConflictSaveAsCopy: (filePath: string) => Promise<boolean>;
  saveDeletedCanvasBackToDisk: (filePath: string) => Promise<boolean>;
  dismissCanvasConflict: (filePath: string) => void;
  openCanvasPanel: (options?: {
    readonly filePath?: string | null;
    readonly targetLeafId?: string;
    readonly axis?: SplitAxis;
  }) => Promise<void>;
  saveGraphViewAsCanvas: (
    request: SaveGraphViewCanvasRequestUi,
  ) => Promise<SaveGraphViewCanvasResultUi>;
  exportCanvas: (
    request: CanvasExportSaveRequestUi,
  ) => Promise<CanvasExportSaveResultUi>;
  refreshSavedGraphView: (filePath: string) => Promise<boolean>;
  refreshLinkedCanvasView: (filePath: string) => Promise<boolean>;
  setGraphSaveDialogOpen: (open: boolean) => void;
  setCanvasExportDialogOpen: (open: boolean) => void;
  handleCanvasExternalChange: (
    event: VaultExternalChangeEventUi,
  ) => Promise<void>;
  createNewWorkflow: (
    fileName?: string,
    parentDir?: string,
    sourceRefId?: string,
    options?: CreateWorkflowDocumentUiOptions,
  ) => Promise<boolean>;
  createWorkflowFromTemplate: (
    templateId: string,
    fileName?: string,
    parentDir?: string,
  ) => Promise<boolean>;
  openWorkflowFile: (
    filePath: string,
    options?: OpenWorkflowFileOptions,
  ) => Promise<boolean>;
  setWorkflowDocument: (
    filePath: string,
    document: WorkflowDocument,
    options?: { readonly resetHistory?: boolean },
  ) => void;
  applyWorkflowCommand: (
    filePath: string,
    command: WorkflowCommand,
    label?: string,
  ) => boolean;
  undoWorkflowCommand: (filePath: string) => boolean;
  redoWorkflowCommand: (filePath: string) => boolean;
  applyWorkflowDsl: (
    filePath: string,
    source: string,
  ) => WorkflowDslCompileResult;
  saveWorkflowFile: (
    filePath?: string | null,
    document?: WorkflowDocument,
  ) => Promise<boolean>;
  reloadWorkflowFile: (filePath: string) => Promise<boolean>;
  resolveWorkflowConflictReloadFromDisk: (filePath: string) => Promise<boolean>;
  resolveWorkflowConflictOverwriteDisk: (filePath: string) => Promise<boolean>;
  resolveWorkflowConflictSaveAsCopy: (filePath: string) => Promise<boolean>;
  saveDeletedWorkflowBackToDisk: (filePath: string) => Promise<boolean>;
  dismissWorkflowConflict: (filePath: string) => void;
  openWorkflowPanel: (options?: {
    readonly filePath?: string | null;
  }) => Promise<void>;
  refreshWorkflowRuns: (filePath: string) => Promise<boolean>;
  startWorkflowRun: (
    filePath: string,
    inputs?: Readonly<Record<string, WorkflowJsonValue>>,
  ) => Promise<string | null>;
  cancelWorkflowRun: (runId: string) => Promise<boolean>;
  pauseWorkflowRun: (runId: string) => Promise<boolean>;
  resumeWorkflowRun: (
    runId: string,
    options?: {
      readonly fromFailedNode?: boolean;
      readonly invalidateNodeIds?: readonly string[];
      readonly document?: WorkflowDocument;
    },
  ) => Promise<boolean>;
  retryWorkflowNode: (
    filePath: string,
    runId: string,
    nodeId: string,
  ) => Promise<boolean>;
  runWorkflowFromHere: (
    filePath: string,
    nodeId: string,
  ) => Promise<string | null>;
  clearWorkflowCache: (filePath: string, nodeIds?: readonly string[]) => void;
  refreshWorkflowRun: (runId: string) => Promise<void>;
  handleWorkflowEvent: (event: WorkflowRuntimeEvent) => void;
  handleWorkflowExternalChange: (
    event: VaultExternalChangeEventUi,
  ) => Promise<void>;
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
  setVaultGrepWholeWord: (wholeWord: boolean) => void;
  setVaultGrepSourceId: (sourceId: string) => void;
  setVaultGrepIncludeGlobs: (globs: string) => void;
  setVaultGrepExcludeGlobs: (globs: string) => void;
  setVaultGrepMaxMatches: (maxMatches: number) => void;
  setVaultGrepContextLines: (contextLines: number) => void;
  recordVaultGrepHistory: (query: string) => void;
  clearVaultGrepHistory: () => void;
  pinVaultGrepResults: () => void;
  clearPinnedVaultGrepResults: () => void;
  runVaultGrep: (overrides?: {
    readonly pattern?: string;
    readonly mode?: VaultGrepMode;
    readonly caseSensitive?: boolean;
    readonly wholeWord?: boolean;
    readonly sourceId?: string;
    readonly includeGlobs?: string | readonly string[];
    readonly excludeGlobs?: string | readonly string[];
    readonly maxMatches?: number;
    readonly offset?: number;
    readonly contextLines?: number;
    readonly append?: boolean;
    readonly recordHistory?: boolean;
  }) => Promise<VaultGrepResult | null>;
  loadMoreVaultGrepMatches: () => Promise<VaultGrepResult | null>;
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
  refreshMcpStatus: () => Promise<void>;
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
  readonly mcpStatus?: McpStatusResultUi | null;
  readonly profileDir?: string;
  readonly groundedCardCount?: number;
  readonly activeDocumentText?: string;
  readonly livePreviewEnabled?: boolean;
  readonly activeCitationSpan?: K5CitationSpan | null;
  readonly activeTabId?: WorkbenchTabId;
  readonly sidebarOpen?: boolean;
  readonly inspectorOpen?: boolean;
  readonly graphSaveDialogOpen?: boolean;
  readonly canvasExportDialogOpen?: boolean;
  readonly readerPages?: readonly ReaderPageItem[];
  readonly readerAnchors?: readonly ReaderVisualAnchor[];
  readonly readerDirection?: ReadingDirection;
  readonly readerDocId?: string | null;
  readonly readerSourcePath?: string | null;
  readonly readerAnnotations?: readonly VisualAnnotationEntry[];
  readonly readerCurrentPage?: number;
  readonly readerFullscreen?: boolean;
  readonly explorerSources?: readonly VaultExplorerNode[];
  readonly canvasDocumentsByPath?: Readonly<
    Record<string, CanvasDocumentEntry>
  >;
  readonly workflowDocumentsByPath?: Readonly<
    Record<string, WorkflowDocumentEntry>
  >;
  readonly workflowRunsByPath?: Readonly<
    Record<string, readonly WorkflowRunRecord[]>
  >;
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

/** Union of action method names composed into `WorkbenchState`. */
export type WorkbenchActionKey =
  | "hydrateFromBridge"
  | "selectLocale"
  | "selectTheme"
  | "selectPluginTheme"
  | "updateAppearance"
  | "updateGraphConfig"
  | "resetGraphConfig"
  | "updateCanvasConfig"
  | "resetCanvasConfig"
  | "updateEditorBehavior"
  | "updateWorkspaceWm"
  | "resizeWorkspaceSplit"
  | "resizeSidebarRatio"
  | "resizeInspectorRatio"
  | "splitWorkspaceLeaf"
  | "dockTabIntoWorkspaceLeaf"
  | "openExplorerNodeInLeaf"
  | "openExplorerNodeInSplit"
  | "popOutExplorerNode"
  | "openGraphPanel"
  | "projectVaultGraph"
  | "jumpToGraphProvenance"
  | "openNewBlankTab"
  | "toggleRecoveryBar"
  | "focusWorkspaceLeafTab"
  | "closeWorkspaceTabOrLeaf"
  | "moveOrSwapWorkspaceLeafTab"
  | "toggleWorkspaceZoomLeaf"
  | "popOutWorkspaceTab"
  | "dockFloatingWorkspacePanelBack"
  | "dismissFloatingWorkspacePanel"
  | "updateFloatingWorkspacePanelBounds"
  | "toggleWorkspaceScratchpad"
  | "selectWorkspaceScratchpadTab"
  | "sendWorkspaceTabToScratchpad"
  | "recallWorkspaceScratchpadTab"
  | "undoWorkspaceLayout"
  | "redoWorkspaceLayout"
  | "resetWorkspaceLayout"
  | "updateKeymapOverrides"
  | "setHardwareAcceleration"
  | "setOnboardingStep"
  | "setOnboardingSelectedVaultDir"
  | "browseOnboardingVaultFolder"
  | "completeOnboarding"
  | "setActiveTab"
  | "setNoteBufferText"
  | "setActiveDocumentText"
  | "loadNotePathIntoBuffer"
  | "saveNoteForPath"
  | "saveActiveNote"
  | "createNewCanvas"
  | "openCanvasFile"
  | "setCanvasDocument"
  | "setCanvasSelectionSummary"
  | "askAgentAboutCanvasSelection"
  | "setCanvasAgentContext"
  | "clearCanvasAgentContext"
  | "undoCanvasAgentChange"
  | "clearCanvasAgentHighlight"
  | "saveCanvasFile"
  | "reloadCanvasFile"
  | "resolveCanvasConflictReloadFromDisk"
  | "resolveCanvasConflictOverwriteDisk"
  | "resolveCanvasConflictSaveAsCopy"
  | "saveDeletedCanvasBackToDisk"
  | "dismissCanvasConflict"
  | "openCanvasPanel"
  | "saveGraphViewAsCanvas"
  | "createNewWorkflow"
  | "createWorkflowFromTemplate"
  | "openWorkflowFile"
  | "setWorkflowDocument"
  | "applyWorkflowCommand"
  | "undoWorkflowCommand"
  | "redoWorkflowCommand"
  | "applyWorkflowDsl"
  | "saveWorkflowFile"
  | "reloadWorkflowFile"
  | "resolveWorkflowConflictReloadFromDisk"
  | "resolveWorkflowConflictOverwriteDisk"
  | "resolveWorkflowConflictSaveAsCopy"
  | "saveDeletedWorkflowBackToDisk"
  | "dismissWorkflowConflict"
  | "openWorkflowPanel"
  | "refreshWorkflowRuns"
  | "startWorkflowRun"
  | "cancelWorkflowRun"
  | "pauseWorkflowRun"
  | "resumeWorkflowRun"
  | "retryWorkflowNode"
  | "runWorkflowFromHere"
  | "clearWorkflowCache"
  | "refreshWorkflowRun"
  | "handleWorkflowEvent"
  | "handleWorkflowExternalChange"
  | "exportCanvas"
  | "refreshSavedGraphView"
  | "refreshLinkedCanvasView"
  | "setGraphSaveDialogOpen"
  | "setCanvasExportDialogOpen"
  | "handleCanvasExternalChange"
  | "dismissNoteSaveNotice"
  | "dismissVaultRestoreNotice"
  | "handleVaultExternalChange"
  | "toggleNoteConflictDiff"
  | "resolveNoteConflictReloadFromDisk"
  | "resolveNoteConflictOverwriteDisk"
  | "resolveNoteConflictSaveAsCopy"
  | "saveDeletedNoteBackToDisk"
  | "closeDeletedNoteTab"
  | "setLivePreviewEnabled"
  | "toggleLivePreview"
  | "setCursorUtf8Offset"
  | "setActiveCitationSpan"
  | "updateVaultAttachmentSettings"
  | "savePastedOrDroppedAttachment"
  | "findUnusedAttachments"
  | "resolveEditorImageUrl"
  | "openQuickstartVault"
  | "openQuickstartVaultAsync"
  | "openVaultFromDisk"
  | "openFolderAsVault"
  | "createNewVault"
  | "createNewNote"
  | "createNewFile"
  | "createNewFolder"
  | "renameVaultItem"
  | "trashVaultItem"
  | "detachVaultSource"
  | "moveOrCopyVaultItem"
  | "requestDetachVaultSource"
  | "requestCrossSourceMovePrompt"
  | "resolvePendingTrashConfirmation"
  | "resolvePendingDetachConfirmation"
  | "resolvePendingCrossSourceMove"
  | "resolvePendingLinkUpdatePrompt"
  | "dismissLinkUpdateToast"
  | "updateVaultSettings"
  | "attachExternalFolder"
  | "setActiveFileGroupId"
  | "dismissCreationWarning"
  | "enableVimPreviewWithCommand"
  | "setVimPreviewEnabled"
  | "toggleSidebar"
  | "setSidebarOpen"
  | "toggleInspector"
  | "setInspectorOpen"
  | "setCommandPaletteOpen"
  | "setVaultGrepOpen"
  | "setVaultGrepQuery"
  | "setVaultGrepMode"
  | "setVaultGrepCaseSensitive"
  | "setVaultGrepWholeWord"
  | "setVaultGrepSourceId"
  | "setVaultGrepIncludeGlobs"
  | "setVaultGrepExcludeGlobs"
  | "setVaultGrepMaxMatches"
  | "setVaultGrepContextLines"
  | "recordVaultGrepHistory"
  | "clearVaultGrepHistory"
  | "pinVaultGrepResults"
  | "clearPinnedVaultGrepResults"
  | "runVaultGrep"
  | "loadMoreVaultGrepMatches"
  | "jumpToVaultGrepMatch"
  | "setVaultSearchTier"
  | "openQcceSearchDialog"
  | "setQcceQuery"
  | "setQcceAsOfInput"
  | "setQcceMaxCards"
  | "resetQcceQuery"
  | "runQcceQuery"
  | "handoffEvidenceToAgentSynthesis"
  | "clearPendingSynthesisContext"
  | "openL1ExtractConsent"
  | "closeL1ExtractConsent"
  | "retryL1ExtractPlan"
  | "confirmL1Extract"
  | "setL1AutoExtractLocalOnly"
  | "answerQcceHitsFromL0Now"
  | "extractQcceHitDocs"
  | "dismissQcceExtractPrompt"
  | "toggleAgentTerminal"
  | "setPtyCapabilityApproved"
  | "openPtySession"
  | "selectPtySession"
  | "writePtySession"
  | "resizePtySession"
  | "closePtySession"
  | "appendPtySessionOutput"
  | "markPtySessionExited"
  | "clearPtySessionOutput"
  | "dismissPtyBanner"
  | "setReaderCurrentPage"
  | "setReaderZoomPercent"
  | "setReaderDirection"
  | "setReaderTwoPageSpread"
  | "enterReaderFullscreen"
  | "exitReaderFullscreen"
  | "toggleReaderFullscreen"
  | "setReaderBookChapterIndex"
  | "setActiveVisualAnchorId"
  | "addVisualBookmark"
  | "removeVisualBookmark"
  | "jumpToVisualBookmark"
  | "loadReaderDocument"
  | "openReaderVisualDocument"
  | "loadReaderAnnotations"
  | "saveReaderAnnotation"
  | "deleteReaderAnnotation"
  | "applyReaderUserOcrCorrection"
  | "applyReaderMachineOcr"
  | "exportReaderCompanionNote"
  | "copyReaderAnchorLink"
  | "resolveAnchorPreview"
  | "jumpToVisualAnchorUri"
  | "toggleExplorerFolder"
  | "setExplorerSearchQuery"
  | "selectExplorerNode"
  | "importDroppedEntries"
  | "dismissDropImportStatus"
  | "ingestDroppedFiles"
  | "updateAvatar"
  | "setExplorerViewMode"
  | "updateItemCustomization"
  | "createFileGroup"
  | "toggleFileGroupCollapsed"
  | "toggleFileGroupMembership"
  | "deleteFileGroup"
  | "setEvidenceFilter"
  | "jumpToEvidenceCard"
  | "runRecoveryAction"
  | "dismissRecoveryBanner"
  | "openMapFoldersDialog"
  | "closeMapFoldersDialog"
  | "refreshVaultMountStatus"
  | "locateMountSourceFolder"
  | "keepMountSourceOffline"
  | "keepAllUnresolvedSourcesOffline"
  | "clearMountSourceOverride"
  | "setSettingsOpen"
  | "setSettingsSection"
  | "updatePrivacyCostSettings"
  | "clearProviderFeedback"
  | "refreshCredentialRefs"
  | "refreshMcpStatus"
  | "saveProviderBinding"
  | "removeProviderBinding"
  | "selectActiveProvider"
  | "storeProviderCredential"
  | "deleteProviderCredential"
  | "refreshPluginsFromBridge"
  | "openPluginConsentDialog"
  | "closePluginConsentDialog"
  | "togglePluginEnabled"
  | "togglePluginVaultOverride"
  | "approvePluginConsent"
  | "cancelPluginConsent"
  | "retryPlugin"
  | "importLocalKvpkgPlugin"
  | "dismissPluginBanner"
  | "selectAgentProvider"
  | "selectAgentRuntime"
  | "selectAgentSession"
  | "createNewAgentSession"
  | "forkAgentSession"
  | "rewindAgentSession"
  | "compactAgentSession"
  | "setAgentSessionGoal"
  | "toggleAgentSessionSkill"
  | "refreshAgentSessionsFromBridge"
  | "loadAgentSessionHistory"
  | "loadContextInspection"
  | "selectContextInspectTurn"
  | "setContextInspectRedactContent"
  | "rollbackContextPromptRevision"
  | "openContextInspectorPanel"
  | "handleAgentStreamEvent"
  | "sendAgentPrompt"
  | "cancelAgentRun"
  | "resolveAgentApproval"
  | "jumpToAgentCitation";

/** Workbench state fields populated before action slices are composed. */
export type WorkbenchStateData = Omit<WorkbenchState, WorkbenchActionKey>;
