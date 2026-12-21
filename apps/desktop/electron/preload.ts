import { IPC_CHANNELS, IPC_EVENT_CHANNELS } from "@kveria/desktop-ipc/channels";
import type {
  AgentCancelRunRequest,
  AgentCancelRunResult,
  AgentGetSessionHistoryRequest,
  AgentGetSessionHistoryResult,
  AgentListSessionsRequest,
  AgentListSessionsResult,
  AgentResolveApprovalRequest,
  AgentResolveApprovalResult,
  AgentRunnerStreamEvent,
  AgentStartRunRequest,
  AgentStartRunResult,
  AppOpenExternalRequest,
  AppOpenExternalResult,
  CompleteOnboardingDiskInput,
  CompleteOnboardingDiskResult,
  ContextInspectSessionRequest,
  ContextInspectSessionResult,
  CredentialDeleteRequest,
  CredentialDeleteResult,
  CredentialListRequest,
  CredentialListResult,
  CredentialStoreRequest,
  CredentialStoreResult,
  ContextInspectSnapshotRequest,
  ContextInspectSnapshotResult,
  ContextRollbackRevisionRequest,
  ContextRollbackRevisionResult,
  DialogOpenPathRequest,
  DialogOpenPathResult,
  DoctorRunRequest,
  DoctorRunResponse,
  GpuStatusSummary,
  GraphProjectRequest,
  GraphProjectResponse,
  McpStatusRequest,
  McpStatusResult,
  PathsResolveResult,
  PluginDisableRequest,
  PluginDisableResult,
  PluginEnableRequest,
  PluginEnableResult,
  PluginGetContributionsRequest,
  PluginGetContributionsResult,
  PluginGrantCapabilitiesRequest,
  PluginGrantCapabilitiesResult,
  PluginInstallLocalRequest,
  PluginInstallLocalResult,
  PluginInvokeMotionNodeRequest,
  PluginInvokeMotionNodeResult,
  PluginListRequest,
  PluginListResult,
  PluginProjectCanvasRequest,
  PluginProjectCanvasResult,
  PluginReadCanvasNodeRendererRequest,
  PluginReadCanvasNodeRendererResult,
  PluginRenderFileViewerRequest,
  PluginRenderFileViewerResult,
  PluginRetryRequest,
  PluginRetryResult,
  ProfileGetRequest,
  ProfileGetResult,
  ProfileUpdateRequest,
  ProfileUpdateResult,
  PtyCloseRequest,
  PtyCloseResult,
  PtyDataEvent,
  PtyExitEvent,
  PtyOpenRequest,
  PtyOpenResult,
  PtyResizeRequest,
  PtySetApprovalRequest,
  PtySetApprovalResult,
  PtyWriteRequest,
  QcceQueryRequest,
  QcceQueryResponse,
  QuickstartVaultRequest,
  ReconcileVaultResult,
  RelocateVaultSourceResult,
  VisualAnchorPreview,
  VaultAnnotationMutationResult,
  VaultApplyMachineOcrRequest,
  VaultApplyUserOcrCorrectionRequest,
  VaultAttachSourceRequest,
  VaultAttachSourceResult,
  VaultImportCanvasRequest,
  VaultImportCanvasResult,
  VaultImportDroppedItemsRequest,
  VaultImportDroppedItemsResult,
  VaultCreateCanvasRequest,
  VaultCreateCanvasResult,
  VaultReadWorkflowRequest,
  VaultReadWorkflowResult,
  VaultSaveWorkflowRequest,
  VaultSaveWorkflowResult,
  VaultCreateWorkflowRequest,
  VaultCreateWorkflowResult,
  VaultCreateFolderRequest,
  VaultCreateFolderResult,
  VaultCreateNoteRequest,
  VaultCreateNoteResult,
  VaultCreateRequest,
  VaultCreateResult,
  VaultDeleteAnnotationRequest,
  VaultDetachSourceRequest,
  VaultDetachSourceResult,
  VaultExportCanvasRequest,
  VaultExportCanvasResult,
  VaultExportCompanionNoteRequest,
  VaultExportCompanionNoteResult,
  VaultExternalChangeEvent,
  VaultFindUnusedAttachmentsRequest,
  VaultFindUnusedAttachmentsResult,
  VaultGetMountStatusRequest,
  VaultGetMountStatusResult,
  VaultExtractPlanRequest,
  VaultExtractPlanResponse,
  VaultExtractRunRequest,
  VaultExtractRunResponse,
  VaultGrepRequest,
  VaultGrepResponse,
  VaultMoveItemRequest,
  VaultMoveItemResult,
  VaultOpenRequest,
  VaultOpenResult,
  VaultReadAnnotationsRequest,
  VaultReadAnnotationsResult,
  VaultReadCanvasRequest,
  VaultReadCanvasResult,
  VaultReadNoteRequest,
  VaultReadNoteResult,
  VaultReadVisualDocumentRequest,
  VaultReadVisualDocumentResult,
  VaultReconcileRequest,
  VaultRelocateSourceRequest,
  VaultRenameItemRequest,
  VaultRenameItemResult,
  VaultResolveAnchorPreviewRequest,
  VaultSaveAttachmentRequest,
  VaultSaveAttachmentResult,
  VaultSaveCanvasRequest,
  VaultSaveCanvasResult,
  VaultSaveNoteRequest,
  VaultSaveNoteResult,
  VaultScanTreeRequest,
  VaultScanTreeResult,
  VaultSetMountOverrideRequest,
  VaultSetMountOverrideResult,
  VaultTrashItemRequest,
  VaultTrashItemResult,
  VaultUpdateAttachmentSettingsRequest,
  VaultUpdateAttachmentSettingsResult,
  VaultUpdateSettingsRequest,
  VaultUpsertAnnotationRequest,
  VaultUpdateSettingsResult,
  VaultWatcherStatusEvent,
  WindowControlActionResult,
  WindowDockBackPanelRequest,
  WindowDockBackPanelResult,
  WindowMaximizeChangedEvent,
  WindowPanelDockedBackEvent,
  WindowPopoutPanelRequest,
  WindowPopoutPanelResult,
  WindowSetFullscreenRequest,
  WindowStateResult,
  WorkflowCancelRunRequest,
  WorkflowCancelRunResult,
  WorkflowCreateRequest,
  WorkflowCreateResult,
  WorkflowGetRunRequest,
  WorkflowGetRunResult,
  WorkflowListRunsRequest,
  WorkflowListRunsResult,
  WorkflowPauseRunRequest,
  WorkflowPauseRunResult,
  WorkflowResumeRunRequest,
  WorkflowResumeRunResult,
  WorkflowRunRequest,
  WorkflowRuntimeEvent,
  WorkflowStartRunResult,
  WorkflowValidateRequest,
  WorkflowValidateResult,
  WorkflowTriggerCancelRunsResult,
  WorkflowTriggerCreateRequest,
  WorkflowTriggerCreateResult,
  WorkflowTriggerDeleteResult,
  WorkflowTriggerListEventsRequest,
  WorkflowTriggerListEventsResult,
  WorkflowTriggerListRequest,
  WorkflowTriggerListResult,
  WorkflowTriggerStateResult,
} from "@kveria/desktop-ipc";

/** Listener signature accepted by `IpcRendererLike.on` and `removeListener`. */
export type IpcRendererEventListener = (
  event: unknown,
  payload: unknown,
) => void;

/** Minimal Electron `ipcRenderer` surface accepted by the preload bridge. */
export interface IpcRendererLike {
  invoke(channel: string, payload?: unknown): Promise<unknown>;
  on?(channel: string, listener: IpcRendererEventListener): void;
  removeListener?(channel: string, listener: IpcRendererEventListener): void;
}

/** Minimal Electron `contextBridge` surface accepted by `exposeKveriaPreloadBridge`. */
export interface ContextBridgeLike {
  exposeInMainWorld(apiKey: string, api: unknown): void;
}

/** Minimal Electron `webUtils` surface exposing OS paths for dropped `File` objects. */
export interface WebUtilsLike {
  getPathForFile(file: File): string;
}

/** Strict frozen preload API surface exposed to the sandboxed renderer process. */
export interface KveriaPreloadApi {
  resolvePaths(): Promise<PathsResolveResult>;
  completeOnboarding(
    input: CompleteOnboardingDiskInput,
  ): Promise<CompleteOnboardingDiskResult>;
  openVault(request: VaultOpenRequest): Promise<VaultOpenResult>;
  createQuickstartVault(
    request?: QuickstartVaultRequest,
  ): Promise<VaultOpenResult>;
  createVault(request: VaultCreateRequest): Promise<VaultCreateResult>;
  reconcileVault(request: VaultReconcileRequest): Promise<ReconcileVaultResult>;
  relocateVaultSource(
    request: VaultRelocateSourceRequest,
  ): Promise<RelocateVaultSourceResult>;
  getVaultMountStatus(
    request?: VaultGetMountStatusRequest,
  ): Promise<VaultGetMountStatusResult>;
  setVaultMountOverride(
    request: VaultSetMountOverrideRequest,
  ): Promise<VaultSetMountOverrideResult>;
  attachVaultSource(
    request: VaultAttachSourceRequest,
  ): Promise<VaultAttachSourceResult>;
  importVaultDroppedItems(
    request: VaultImportDroppedItemsRequest,
  ): Promise<VaultImportDroppedItemsResult>;
  getPathForFile(file: File): string | null;
  detachVaultSource(
    request: VaultDetachSourceRequest,
  ): Promise<VaultDetachSourceResult>;
  updateVaultSettings(
    request: VaultUpdateSettingsRequest,
  ): Promise<VaultUpdateSettingsResult>;
  renameVaultItem(
    request: VaultRenameItemRequest,
  ): Promise<VaultRenameItemResult>;
  trashVaultItem(request: VaultTrashItemRequest): Promise<VaultTrashItemResult>;
  moveVaultItem(request: VaultMoveItemRequest): Promise<VaultMoveItemResult>;
  scanVaultTree(request?: VaultScanTreeRequest): Promise<VaultScanTreeResult>;
  readNote(request: VaultReadNoteRequest): Promise<VaultReadNoteResult>;
  saveNote(request: VaultSaveNoteRequest): Promise<VaultSaveNoteResult>;
  createNote(request: VaultCreateNoteRequest): Promise<VaultCreateNoteResult>;
  readCanvas(request: VaultReadCanvasRequest): Promise<VaultReadCanvasResult>;
  saveCanvas(request: VaultSaveCanvasRequest): Promise<VaultSaveCanvasResult>;
  createCanvas(
    request: VaultCreateCanvasRequest,
  ): Promise<VaultCreateCanvasResult>;
  readWorkflow(
    request: VaultReadWorkflowRequest,
  ): Promise<VaultReadWorkflowResult>;
  saveWorkflow(
    request: VaultSaveWorkflowRequest,
  ): Promise<VaultSaveWorkflowResult>;
  createWorkflow(
    request: VaultCreateWorkflowRequest,
  ): Promise<VaultCreateWorkflowResult>;
  exportCanvas(
    request: VaultExportCanvasRequest,
  ): Promise<VaultExportCanvasResult>;
  importCanvas(
    request: VaultImportCanvasRequest,
  ): Promise<VaultImportCanvasResult>;
  createFolder(
    request: VaultCreateFolderRequest,
  ): Promise<VaultCreateFolderResult>;
  saveAttachment(
    request: VaultSaveAttachmentRequest,
  ): Promise<VaultSaveAttachmentResult>;
  findUnusedAttachments(
    request?: VaultFindUnusedAttachmentsRequest,
  ): Promise<VaultFindUnusedAttachmentsResult>;
  updateVaultAttachmentSettings(
    request: VaultUpdateAttachmentSettingsRequest,
  ): Promise<VaultUpdateAttachmentSettingsResult>;
  readVisualDocument(
    request: VaultReadVisualDocumentRequest,
  ): Promise<VaultReadVisualDocumentResult>;
  readAnnotations(
    request: VaultReadAnnotationsRequest,
  ): Promise<VaultReadAnnotationsResult>;
  upsertAnnotation(
    request: VaultUpsertAnnotationRequest,
  ): Promise<VaultAnnotationMutationResult>;
  applyUserOcrCorrection(
    request: VaultApplyUserOcrCorrectionRequest,
  ): Promise<VaultAnnotationMutationResult>;
  applyMachineOcr(
    request: VaultApplyMachineOcrRequest,
  ): Promise<VaultAnnotationMutationResult>;
  deleteAnnotation(
    request: VaultDeleteAnnotationRequest,
  ): Promise<VaultAnnotationMutationResult>;
  exportCompanionNote(
    request: VaultExportCompanionNoteRequest,
  ): Promise<VaultExportCompanionNoteResult>;
  resolveAnchorPreview(
    request: VaultResolveAnchorPreviewRequest,
  ): Promise<VisualAnchorPreview>;
  vaultGrep(request: VaultGrepRequest): Promise<VaultGrepResponse>;
  projectGraph(request?: GraphProjectRequest): Promise<GraphProjectResponse>;
  queryQcce(request: QcceQueryRequest): Promise<QcceQueryResponse>;
  vaultExtractPlan(
    request: VaultExtractPlanRequest,
  ): Promise<VaultExtractPlanResponse>;
  vaultExtractRun(
    request: VaultExtractRunRequest,
  ): Promise<VaultExtractRunResponse>;
  runDoctor(request: DoctorRunRequest): Promise<DoctorRunResponse>;
  installLocalPlugin(
    request: PluginInstallLocalRequest,
  ): Promise<PluginInstallLocalResult>;
  listPlugins(request?: PluginListRequest): Promise<PluginListResult>;
  enablePlugin(request: PluginEnableRequest): Promise<PluginEnableResult>;
  disablePlugin(request: PluginDisableRequest): Promise<PluginDisableResult>;
  grantPluginCapabilities(
    request: PluginGrantCapabilitiesRequest,
  ): Promise<PluginGrantCapabilitiesResult>;
  retryPlugin(request: PluginRetryRequest): Promise<PluginRetryResult>;
  getActivePluginContributions(
    request?: PluginGetContributionsRequest,
  ): Promise<PluginGetContributionsResult>;
  renderPluginFileViewer(
    request: PluginRenderFileViewerRequest,
  ): Promise<PluginRenderFileViewerResult>;
  projectPluginCanvas(
    request: PluginProjectCanvasRequest,
  ): Promise<PluginProjectCanvasResult>;
  readPluginCanvasNodeRenderer(
    request: PluginReadCanvasNodeRendererRequest,
  ): Promise<PluginReadCanvasNodeRendererResult>;
  invokePluginMotionNode(
    request: PluginInvokeMotionNodeRequest,
  ): Promise<PluginInvokeMotionNodeResult>;
  openDialogPath(request: DialogOpenPathRequest): Promise<DialogOpenPathResult>;
  openExternalUrl(
    request: AppOpenExternalRequest,
  ): Promise<AppOpenExternalResult>;
  getProfile(request?: ProfileGetRequest): Promise<ProfileGetResult>;
  updateProfile(request: ProfileUpdateRequest): Promise<ProfileUpdateResult>;
  storeCredential(
    request: CredentialStoreRequest,
  ): Promise<CredentialStoreResult>;
  deleteCredential(
    request: CredentialDeleteRequest,
  ): Promise<CredentialDeleteResult>;
  listCredentials(
    request?: CredentialListRequest,
  ): Promise<CredentialListResult>;
  openPty(request: PtyOpenRequest): Promise<PtyOpenResult>;
  writePty(request: PtyWriteRequest): Promise<void>;
  resizePty(request: PtyResizeRequest): Promise<void>;
  closePty(request: PtyCloseRequest): Promise<PtyCloseResult>;
  setPtyApproval(request: PtySetApprovalRequest): Promise<PtySetApprovalResult>;
  getGpuStatus(): Promise<GpuStatusSummary>;
  getMcpStatus(request?: McpStatusRequest): Promise<McpStatusResult>;
  popoutPanel(
    request: WindowPopoutPanelRequest,
  ): Promise<WindowPopoutPanelResult>;
  dockBackPanel(
    request: WindowDockBackPanelRequest,
  ): Promise<WindowDockBackPanelResult>;
  minimizeWindow(): Promise<WindowControlActionResult>;
  toggleMaximizeWindow(): Promise<WindowControlActionResult>;
  closeWindow(): Promise<WindowControlActionResult>;
  getWindowState(): Promise<WindowStateResult>;
  setWindowFullscreen(fullscreen: boolean): Promise<WindowControlActionResult>;
  toggleWindowFullscreen(): Promise<WindowControlActionResult>;
  startAgentRun(request: AgentStartRunRequest): Promise<AgentStartRunResult>;
  cancelAgentRun(request: AgentCancelRunRequest): Promise<AgentCancelRunResult>;
  resolveAgentApproval(
    request: AgentResolveApprovalRequest,
  ): Promise<AgentResolveApprovalResult>;
  listAgentSessions(
    request?: AgentListSessionsRequest,
  ): Promise<AgentListSessionsResult>;
  getAgentSessionHistory(
    request: AgentGetSessionHistoryRequest,
  ): Promise<AgentGetSessionHistoryResult>;
  inspectContextSession(
    request: ContextInspectSessionRequest,
  ): Promise<ContextInspectSessionResult>;
  inspectContextSnapshot(
    request: ContextInspectSnapshotRequest,
  ): Promise<ContextInspectSnapshotResult>;
  rollbackPromptRevision(
    request: ContextRollbackRevisionRequest,
  ): Promise<ContextRollbackRevisionResult>;
  validateWorkflow(
    request: WorkflowValidateRequest,
  ): Promise<WorkflowValidateResult>;
  createWorkflowDocument(
    request: WorkflowCreateRequest,
  ): Promise<WorkflowCreateResult>;
  runWorkflow(request: WorkflowRunRequest): Promise<WorkflowStartRunResult>;
  cancelWorkflowRun(
    request: WorkflowCancelRunRequest,
  ): Promise<WorkflowCancelRunResult>;
  pauseWorkflowRun(
    request: WorkflowPauseRunRequest,
  ): Promise<WorkflowPauseRunResult>;
  resumeWorkflowRun(
    request: WorkflowResumeRunRequest,
  ): Promise<WorkflowResumeRunResult>;
  getWorkflowRun(request: WorkflowGetRunRequest): Promise<WorkflowGetRunResult>;
  listWorkflowRuns(
    request?: WorkflowListRunsRequest,
  ): Promise<WorkflowListRunsResult>;
  listWorkflowTriggers(
    request?: WorkflowTriggerListRequest,
  ): Promise<WorkflowTriggerListResult>;
  createWorkflowTrigger(
    request: WorkflowTriggerCreateRequest,
  ): Promise<WorkflowTriggerCreateResult>;
  pauseWorkflowTrigger(request: {
    readonly triggerId: string;
  }): Promise<WorkflowTriggerStateResult>;
  resumeWorkflowTrigger(request: {
    readonly triggerId: string;
  }): Promise<WorkflowTriggerStateResult>;
  deleteWorkflowTrigger(request: {
    readonly triggerId: string;
  }): Promise<WorkflowTriggerDeleteResult>;
  listWorkflowTriggerEvents(
    request?: WorkflowTriggerListEventsRequest,
  ): Promise<WorkflowTriggerListEventsResult>;
  cancelWorkflowTriggerRuns(request: {
    readonly triggerId: string;
  }): Promise<WorkflowTriggerCancelRunsResult>;
  onWorkflowEvent(listener: (event: WorkflowRuntimeEvent) => void): () => void;
  onPtyData(listener: (event: PtyDataEvent) => void): () => void;
  onPtyExit(listener: (event: PtyExitEvent) => void): () => void;
  onPanelDockedBack(
    listener: (event: WindowPanelDockedBackEvent) => void,
  ): () => void;
  onWindowMaximizeChanged(
    listener: (event: WindowMaximizeChangedEvent) => void,
  ): () => void;
  onVaultExternalChange(
    listener: (event: VaultExternalChangeEvent) => void,
  ): () => void;
  onVaultWatcherStatus(
    listener: (event: VaultWatcherStatusEvent) => void,
  ): () => void;
  onAgentEvent(listener: (event: AgentRunnerStreamEvent) => void): () => void;
}

const VALID_GLOBAL_KEY_RE = /^[a-zA-Z_$][a-zA-Z0-9_$]{0,63}$/;

/**
 * Creates a frozen, narrow preload bridge API exposing ONLY typed async invoke
 * methods and PTY stream event subscribers with zero raw `ipcRenderer`, `fs`,
 * `child_process`, or `require` capabilities leaked to the renderer world.
 *
 * @param ipcRenderer Sandboxed Electron `ipcRenderer` instance or test stub.
 * @param webUtils Optional Electron `webUtils` adapter for OS dropped-file paths.
 * @returns Deep-frozen `KveriaPreloadApi` object.
 * @throws {Error} If `ipcRenderer.invoke` is missing or not a function.
 */
export function createKveriaPreloadApi(
  ipcRenderer: IpcRendererLike,
  webUtils?: WebUtilsLike,
): KveriaPreloadApi {
  if (
    ipcRenderer === null ||
    typeof ipcRenderer !== "object" ||
    typeof ipcRenderer.invoke !== "function"
  ) {
    throw new Error("ipcRenderer must provide an invoke(channel, payload) fn.");
  }

  const invokeChannel = <TResponse>(
    channel: string,
    payload?: unknown,
  ): Promise<TResponse> =>
    ipcRenderer.invoke(channel, payload) as Promise<TResponse>;

  const subscribeChannel = <TPayload>(
    channel: string,
    listener: (payload: TPayload) => void,
  ): (() => void) => {
    if (typeof ipcRenderer.on !== "function") {
      return () => {};
    }
    const wrapped: IpcRendererEventListener = (_event, payload) => {
      listener(payload as TPayload);
    };
    ipcRenderer.on(channel, wrapped);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      ipcRenderer.removeListener?.(channel, wrapped);
    };
  };

  /**
   * Resolves the real OS filesystem path for a dropped renderer `File` using
   * Electron's sandboxed preload `webUtils.getPathForFile`; returns `null` when
   * the API is unavailable or rejects a synthetic/non-disk file.
   *
   * @param file Renderer `File` instance passed through `contextBridge`.
   * @returns Absolute host path or `null`.
   */
  const resolvePathForFile = (file: File): string | null => {
    if (
      webUtils === undefined ||
      webUtils === null ||
      typeof webUtils.getPathForFile !== "function"
    ) {
      return null;
    }
    if (file === null || typeof file !== "object") {
      return null;
    }
    try {
      const path = webUtils.getPathForFile(file);
      return typeof path === "string" && path.trim().length > 0
        ? path.trim()
        : null;
    } catch {
      return null;
    }
  };

  const api: KveriaPreloadApi = {
    resolvePaths: () =>
      invokeChannel<PathsResolveResult>(IPC_CHANNELS.pathsResolve),
    completeOnboarding: (input) =>
      invokeChannel<CompleteOnboardingDiskResult>(
        IPC_CHANNELS.onboardingComplete,
        input,
      ),
    openVault: (request) =>
      invokeChannel<VaultOpenResult>(IPC_CHANNELS.vaultOpen, request),
    createQuickstartVault: (request) =>
      invokeChannel<VaultOpenResult>(
        IPC_CHANNELS.vaultCreateQuickstart,
        request,
      ),
    createVault: (request) =>
      invokeChannel<VaultCreateResult>(IPC_CHANNELS.vaultCreateVault, request),
    reconcileVault: (request) =>
      invokeChannel<ReconcileVaultResult>(IPC_CHANNELS.vaultReconcile, request),
    relocateVaultSource: (request) =>
      invokeChannel<RelocateVaultSourceResult>(
        IPC_CHANNELS.vaultRelocateSource,
        request,
      ),
    getVaultMountStatus: (request) =>
      invokeChannel<VaultGetMountStatusResult>(
        IPC_CHANNELS.vaultGetMountStatus,
        request,
      ),
    setVaultMountOverride: (request) =>
      invokeChannel<VaultSetMountOverrideResult>(
        IPC_CHANNELS.vaultSetMountOverride,
        request,
      ),
    attachVaultSource: (request) =>
      invokeChannel<VaultAttachSourceResult>(
        IPC_CHANNELS.vaultAttachSource,
        request,
      ),
    importVaultDroppedItems: (request) =>
      invokeChannel<VaultImportDroppedItemsResult>(
        IPC_CHANNELS.vaultImportDroppedItems,
        request,
      ),
    getPathForFile: (file) => resolvePathForFile(file),
    detachVaultSource: (request) =>
      invokeChannel<VaultDetachSourceResult>(
        IPC_CHANNELS.vaultDetachSource,
        request,
      ),
    updateVaultSettings: (request) =>
      invokeChannel<VaultUpdateSettingsResult>(
        IPC_CHANNELS.vaultUpdateSettings,
        request,
      ),
    renameVaultItem: (request) =>
      invokeChannel<VaultRenameItemResult>(
        IPC_CHANNELS.vaultRenameItem,
        request,
      ),
    trashVaultItem: (request) =>
      invokeChannel<VaultTrashItemResult>(IPC_CHANNELS.vaultTrashItem, request),
    moveVaultItem: (request) =>
      invokeChannel<VaultMoveItemResult>(IPC_CHANNELS.vaultMoveItem, request),
    scanVaultTree: (request) =>
      invokeChannel<VaultScanTreeResult>(IPC_CHANNELS.vaultScanTree, request),
    readNote: (request) =>
      invokeChannel<VaultReadNoteResult>(IPC_CHANNELS.vaultReadNote, request),
    saveNote: (request) =>
      invokeChannel<VaultSaveNoteResult>(IPC_CHANNELS.vaultSaveNote, request),
    createNote: (request) =>
      invokeChannel<VaultCreateNoteResult>(
        IPC_CHANNELS.vaultCreateNote,
        request,
      ),
    readCanvas: (request) =>
      invokeChannel<VaultReadCanvasResult>(
        IPC_CHANNELS.vaultReadCanvas,
        request,
      ),
    saveCanvas: (request) =>
      invokeChannel<VaultSaveCanvasResult>(
        IPC_CHANNELS.vaultSaveCanvas,
        request,
      ),
    createCanvas: (request) =>
      invokeChannel<VaultCreateCanvasResult>(
        IPC_CHANNELS.vaultCreateCanvas,
        request,
      ),
    readWorkflow: (request) =>
      invokeChannel<VaultReadWorkflowResult>(
        IPC_CHANNELS.vaultReadWorkflow,
        request,
      ),
    saveWorkflow: (request) =>
      invokeChannel<VaultSaveWorkflowResult>(
        IPC_CHANNELS.vaultSaveWorkflow,
        request,
      ),
    createWorkflow: (request) =>
      invokeChannel<VaultCreateWorkflowResult>(
        IPC_CHANNELS.vaultCreateWorkflow,
        request,
      ),
    exportCanvas: (request) =>
      invokeChannel<VaultExportCanvasResult>(
        IPC_CHANNELS.vaultExportCanvas,
        request,
      ),
    importCanvas: (request) =>
      invokeChannel<VaultImportCanvasResult>(
        IPC_CHANNELS.vaultImportCanvas,
        request,
      ),
    createFolder: (request) =>
      invokeChannel<VaultCreateFolderResult>(
        IPC_CHANNELS.vaultCreateFolder,
        request,
      ),
    saveAttachment: (request) =>
      invokeChannel<VaultSaveAttachmentResult>(
        IPC_CHANNELS.vaultSaveAttachment,
        request,
      ),
    findUnusedAttachments: (request) =>
      invokeChannel<VaultFindUnusedAttachmentsResult>(
        IPC_CHANNELS.vaultFindUnusedAttachments,
        request,
      ),
    updateVaultAttachmentSettings: (request) =>
      invokeChannel<VaultUpdateAttachmentSettingsResult>(
        IPC_CHANNELS.vaultUpdateAttachmentSettings,
        request,
      ),
    readVisualDocument: (request) =>
      invokeChannel<VaultReadVisualDocumentResult>(
        IPC_CHANNELS.vaultReadVisualDocument,
        request,
      ),
    readAnnotations: (request) =>
      invokeChannel<VaultReadAnnotationsResult>(
        IPC_CHANNELS.vaultReadAnnotations,
        request,
      ),
    upsertAnnotation: (request) =>
      invokeChannel<VaultAnnotationMutationResult>(
        IPC_CHANNELS.vaultUpsertAnnotation,
        request,
      ),
    applyUserOcrCorrection: (request) =>
      invokeChannel<VaultAnnotationMutationResult>(
        IPC_CHANNELS.vaultApplyUserOcrCorrection,
        request,
      ),
    applyMachineOcr: (request) =>
      invokeChannel<VaultAnnotationMutationResult>(
        IPC_CHANNELS.vaultApplyMachineOcr,
        request,
      ),
    deleteAnnotation: (request) =>
      invokeChannel<VaultAnnotationMutationResult>(
        IPC_CHANNELS.vaultDeleteAnnotation,
        request,
      ),
    exportCompanionNote: (request) =>
      invokeChannel<VaultExportCompanionNoteResult>(
        IPC_CHANNELS.vaultExportCompanionNote,
        request,
      ),
    resolveAnchorPreview: (request) =>
      invokeChannel<VisualAnchorPreview>(
        IPC_CHANNELS.vaultResolveAnchorPreview,
        request,
      ),
    vaultGrep: (request) =>
      invokeChannel<VaultGrepResponse>(IPC_CHANNELS.vaultGrep, request),
    projectGraph: (request) =>
      invokeChannel<GraphProjectResponse>(IPC_CHANNELS.graphProject, request),
    queryQcce: (request) =>
      invokeChannel<QcceQueryResponse>(IPC_CHANNELS.qcceQuery, request),
    vaultExtractPlan: (request) =>
      invokeChannel<VaultExtractPlanResponse>(
        IPC_CHANNELS.vaultExtractPlan,
        request,
      ),
    vaultExtractRun: (request) =>
      invokeChannel<VaultExtractRunResponse>(
        IPC_CHANNELS.vaultExtractRun,
        request,
      ),
    runDoctor: (request) =>
      invokeChannel<DoctorRunResponse>(IPC_CHANNELS.doctorRun, request),
    installLocalPlugin: (request) =>
      invokeChannel<PluginInstallLocalResult>(
        IPC_CHANNELS.pluginInstallLocal,
        request,
      ),
    listPlugins: (request) =>
      invokeChannel<PluginListResult>(IPC_CHANNELS.pluginList, request),
    enablePlugin: (request) =>
      invokeChannel<PluginEnableResult>(IPC_CHANNELS.pluginEnable, request),
    disablePlugin: (request) =>
      invokeChannel<PluginDisableResult>(IPC_CHANNELS.pluginDisable, request),
    grantPluginCapabilities: (request) =>
      invokeChannel<PluginGrantCapabilitiesResult>(
        IPC_CHANNELS.pluginGrantCapabilities,
        request,
      ),
    retryPlugin: (request) =>
      invokeChannel<PluginRetryResult>(IPC_CHANNELS.pluginRetry, request),
    getActivePluginContributions: (request) =>
      invokeChannel<PluginGetContributionsResult>(
        IPC_CHANNELS.pluginGetContributions,
        request,
      ),
    renderPluginFileViewer: (request) =>
      invokeChannel<PluginRenderFileViewerResult>(
        IPC_CHANNELS.pluginRenderFileViewer,
        request,
      ),
    projectPluginCanvas: (request) =>
      invokeChannel<PluginProjectCanvasResult>(
        IPC_CHANNELS.pluginProjectCanvas,
        request,
      ),
    readPluginCanvasNodeRenderer: (request) =>
      invokeChannel<PluginReadCanvasNodeRendererResult>(
        IPC_CHANNELS.pluginReadCanvasNodeRenderer,
        request,
      ),
    invokePluginMotionNode: (request) =>
      invokeChannel<PluginInvokeMotionNodeResult>(
        IPC_CHANNELS.pluginInvokeMotionNode,
        request,
      ),
    openDialogPath: (request) =>
      invokeChannel<DialogOpenPathResult>(IPC_CHANNELS.dialogOpenPath, request),
    openExternalUrl: (request) =>
      invokeChannel<AppOpenExternalResult>(
        IPC_CHANNELS.appOpenExternal,
        request,
      ),
    getProfile: (request) =>
      invokeChannel<ProfileGetResult>(IPC_CHANNELS.profileGet, request),
    updateProfile: (request) =>
      invokeChannel<ProfileUpdateResult>(IPC_CHANNELS.profileUpdate, request),
    storeCredential: (request) =>
      invokeChannel<CredentialStoreResult>(
        IPC_CHANNELS.credentialStore,
        request,
      ),
    deleteCredential: (request) =>
      invokeChannel<CredentialDeleteResult>(
        IPC_CHANNELS.credentialDelete,
        request,
      ),
    listCredentials: (request) =>
      invokeChannel<CredentialListResult>(IPC_CHANNELS.credentialList, request),
    openPty: (request) =>
      invokeChannel<PtyOpenResult>(IPC_CHANNELS.ptyOpen, request),
    writePty: (request) => invokeChannel<void>(IPC_CHANNELS.ptyWrite, request),
    resizePty: (request) =>
      invokeChannel<void>(IPC_CHANNELS.ptyResize, request),
    closePty: (request) =>
      invokeChannel<PtyCloseResult>(IPC_CHANNELS.ptyClose, request),
    setPtyApproval: (request) =>
      invokeChannel<PtySetApprovalResult>(IPC_CHANNELS.ptySetApproval, request),
    getGpuStatus: () =>
      invokeChannel<GpuStatusSummary>(IPC_CHANNELS.appGetGpuStatus),
    getMcpStatus: (request) =>
      invokeChannel<McpStatusResult>(IPC_CHANNELS.mcpStatus, request),
    popoutPanel: (request) =>
      invokeChannel<WindowPopoutPanelResult>(
        IPC_CHANNELS.windowPopoutPanel,
        request,
      ),
    dockBackPanel: (request) =>
      invokeChannel<WindowDockBackPanelResult>(
        IPC_CHANNELS.windowDockBackPanel,
        request,
      ),
    minimizeWindow: () =>
      invokeChannel<WindowControlActionResult>(IPC_CHANNELS.windowMinimize),
    toggleMaximizeWindow: () =>
      invokeChannel<WindowControlActionResult>(
        IPC_CHANNELS.windowToggleMaximize,
      ),
    closeWindow: () =>
      invokeChannel<WindowControlActionResult>(IPC_CHANNELS.windowClose),
    getWindowState: () =>
      invokeChannel<WindowStateResult>(IPC_CHANNELS.windowGetState),
    setWindowFullscreen: (fullscreen) =>
      invokeChannel<WindowControlActionResult>(
        IPC_CHANNELS.windowSetFullscreen,
        { fullscreen } satisfies WindowSetFullscreenRequest,
      ),
    toggleWindowFullscreen: () =>
      invokeChannel<WindowControlActionResult>(
        IPC_CHANNELS.windowToggleFullscreen,
      ),
    startAgentRun: (request) =>
      invokeChannel<AgentStartRunResult>(IPC_CHANNELS.agentStartRun, request),
    cancelAgentRun: (request) =>
      invokeChannel<AgentCancelRunResult>(IPC_CHANNELS.agentCancelRun, request),
    resolveAgentApproval: (request) =>
      invokeChannel<AgentResolveApprovalResult>(
        IPC_CHANNELS.agentResolveApproval,
        request,
      ),
    listAgentSessions: (request) =>
      invokeChannel<AgentListSessionsResult>(
        IPC_CHANNELS.agentListSessions,
        request,
      ),
    getAgentSessionHistory: (request) =>
      invokeChannel<AgentGetSessionHistoryResult>(
        IPC_CHANNELS.agentGetSessionHistory,
        request,
      ),
    inspectContextSession: (request) =>
      invokeChannel<ContextInspectSessionResult>(
        IPC_CHANNELS.contextInspectSession,
        request,
      ),
    inspectContextSnapshot: (request) =>
      invokeChannel<ContextInspectSnapshotResult>(
        IPC_CHANNELS.contextInspectSnapshot,
        request,
      ),
    rollbackPromptRevision: (request) =>
      invokeChannel<ContextRollbackRevisionResult>(
        IPC_CHANNELS.contextRollbackRevision,
        request,
      ),
    validateWorkflow: (request) =>
      invokeChannel<WorkflowValidateResult>(
        IPC_CHANNELS.workflowValidate,
        request,
      ),
    createWorkflowDocument: (request) =>
      invokeChannel<WorkflowCreateResult>(IPC_CHANNELS.workflowCreate, request),
    runWorkflow: (request) =>
      invokeChannel<WorkflowStartRunResult>(IPC_CHANNELS.workflowRun, request),
    cancelWorkflowRun: (request) =>
      invokeChannel<WorkflowCancelRunResult>(
        IPC_CHANNELS.workflowCancelRun,
        request,
      ),
    pauseWorkflowRun: (request) =>
      invokeChannel<WorkflowPauseRunResult>(
        IPC_CHANNELS.workflowPauseRun,
        request,
      ),
    resumeWorkflowRun: (request) =>
      invokeChannel<WorkflowResumeRunResult>(
        IPC_CHANNELS.workflowResumeRun,
        request,
      ),
    getWorkflowRun: (request) =>
      invokeChannel<WorkflowGetRunResult>(IPC_CHANNELS.workflowGetRun, request),
    listWorkflowRuns: (request) =>
      invokeChannel<WorkflowListRunsResult>(
        IPC_CHANNELS.workflowListRuns,
        request,
      ),
    listWorkflowTriggers: (request) =>
      invokeChannel<WorkflowTriggerListResult>(
        IPC_CHANNELS.workflowTriggerList,
        request,
      ),
    createWorkflowTrigger: (request) =>
      invokeChannel<WorkflowTriggerCreateResult>(
        IPC_CHANNELS.workflowTriggerCreate,
        request,
      ),
    pauseWorkflowTrigger: (request) =>
      invokeChannel<WorkflowTriggerStateResult>(
        IPC_CHANNELS.workflowTriggerPause,
        request,
      ),
    resumeWorkflowTrigger: (request) =>
      invokeChannel<WorkflowTriggerStateResult>(
        IPC_CHANNELS.workflowTriggerResume,
        request,
      ),
    deleteWorkflowTrigger: (request) =>
      invokeChannel<WorkflowTriggerDeleteResult>(
        IPC_CHANNELS.workflowTriggerDelete,
        request,
      ),
    listWorkflowTriggerEvents: (request) =>
      invokeChannel<WorkflowTriggerListEventsResult>(
        IPC_CHANNELS.workflowTriggerListEvents,
        request,
      ),
    cancelWorkflowTriggerRuns: (request) =>
      invokeChannel<WorkflowTriggerCancelRunsResult>(
        IPC_CHANNELS.workflowTriggerCancelRuns,
        request,
      ),
    onWorkflowEvent: (listener) =>
      subscribeChannel<WorkflowRuntimeEvent>(
        IPC_EVENT_CHANNELS.workflowEvent,
        listener,
      ),
    onPtyData: (listener) =>
      subscribeChannel<PtyDataEvent>(IPC_EVENT_CHANNELS.ptyData, listener),
    onPtyExit: (listener) =>
      subscribeChannel<PtyExitEvent>(IPC_EVENT_CHANNELS.ptyExit, listener),
    onPanelDockedBack: (listener) =>
      subscribeChannel<WindowPanelDockedBackEvent>(
        IPC_EVENT_CHANNELS.windowPanelDockedBack,
        listener,
      ),
    onWindowMaximizeChanged: (listener) =>
      subscribeChannel<WindowMaximizeChangedEvent>(
        IPC_EVENT_CHANNELS.windowMaximizeChanged,
        listener,
      ),
    onVaultExternalChange: (listener) =>
      subscribeChannel<VaultExternalChangeEvent>(
        IPC_EVENT_CHANNELS.vaultExternalChange,
        listener,
      ),
    onVaultWatcherStatus: (listener) =>
      subscribeChannel<VaultWatcherStatusEvent>(
        IPC_EVENT_CHANNELS.vaultWatcherStatus,
        listener,
      ),
    onAgentEvent: (listener) =>
      subscribeChannel<AgentRunnerStreamEvent>(
        IPC_EVENT_CHANNELS.agentEvent,
        listener,
      ),
  };

  return Object.freeze(api);
}

/**
 * Exposes the frozen Kveria preload API onto `window[globalKey]` using
 * Electron's `contextBridge.exposeInMainWorld`.
 *
 * @param contextBridge Electron `contextBridge` instance or test stub.
 * @param ipcRenderer Electron `ipcRenderer` instance or test stub.
 * @param globalKey Property name attached to the renderer global (`"kveria"` by default).
 * @param webUtils Optional Electron `webUtils` adapter for OS file path resolution.
 * @returns The frozen `KveriaPreloadApi` object exposed to the main world.
 * @throws {Error} If `contextBridge.exposeInMainWorld` is missing or `globalKey` is invalid.
 */
export function exposeKveriaPreloadBridge(
  contextBridge: ContextBridgeLike,
  ipcRenderer: IpcRendererLike,
  globalKey = "kveria",
  webUtils?: WebUtilsLike,
): KveriaPreloadApi {
  if (
    contextBridge === null ||
    typeof contextBridge !== "object" ||
    typeof contextBridge.exposeInMainWorld !== "function"
  ) {
    throw new Error(
      "contextBridge must provide exposeInMainWorld(apiKey, api).",
    );
  }
  if (!VALID_GLOBAL_KEY_RE.test(globalKey)) {
    throw new Error(`Invalid preload globalKey identifier: ${globalKey}`);
  }

  const api = createKveriaPreloadApi(ipcRenderer, webUtils);
  contextBridge.exposeInMainWorld(globalKey, api);
  return api;
}
