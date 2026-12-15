/** Canonical IPC channel names exposed across Kveria Electron preload/main. */
export const IPC_CHANNELS = {
  pathsResolve: "kveria:paths:resolve",
  onboardingComplete: "kveria:onboarding:complete",
  vaultOpen: "kveria:vault:open",
  vaultCreateQuickstart: "kveria:vault:createQuickstart",
  vaultCreateVault: "kveria:vault:createVault",
  vaultReconcile: "kveria:vault:reconcile",
  vaultRelocateSource: "kveria:vault:relocateSource",
  vaultGetMountStatus: "kveria:vault:getMountStatus",
  vaultSetMountOverride: "kveria:vault:setMountOverride",
  vaultAttachSource: "kveria:vault:attachSource",
  vaultUpdateSettings: "kveria:vault:updateSettings",
  vaultRenameItem: "kveria:vault:renameItem",
  vaultScanTree: "kveria:vault:scanTree",
  vaultReadNote: "kveria:vault:readNote",
  vaultSaveNote: "kveria:vault:saveNote",
  vaultCreateNote: "kveria:vault:createNote",
  vaultCreateFolder: "kveria:vault:createFolder",
  vaultSaveAttachment: "kveria:vault:saveAttachment",
  vaultFindUnusedAttachments: "kveria:vault:findUnusedAttachments",
  vaultUpdateAttachmentSettings: "kveria:vault:updateAttachmentSettings",
  vaultGrep: "kveria:vault:grep",
  graphProject: "kveria:graph:project",
  qcceQuery: "kveria:qcce:query",
  doctorRun: "kveria:doctor:run",
  pluginInstallLocal: "kveria:plugin:installLocal",
  pluginList: "kveria:plugin:list",
  pluginEnable: "kveria:plugin:enable",
  pluginDisable: "kveria:plugin:disable",
  pluginGrantCapabilities: "kveria:plugin:grantCapabilities",
  pluginRetry: "kveria:plugin:retry",
  dialogOpenPath: "kveria:dialog:openPath",
  profileGet: "kveria:profile:get",
  profileUpdate: "kveria:profile:update",
  ptyOpen: "kveria:pty:open",
  ptyWrite: "kveria:pty:write",
  ptyResize: "kveria:pty:resize",
  ptyClose: "kveria:pty:close",
  ptySetApproval: "kveria:pty:setApproval",
  appGetGpuStatus: "kveria:app:getGpuStatus",
  windowPopoutPanel: "kveria:window:popoutPanel",
  windowDockBackPanel: "kveria:window:dockBackPanel",
  windowMinimize: "kveria:window:minimize",
  windowToggleMaximize: "kveria:window:toggleMaximize",
  windowClose: "kveria:window:close",
  windowGetState: "kveria:window:getState",
  agentStartRun: "kveria:agent:startRun",
  agentCancelRun: "kveria:agent:cancelRun",
  agentResolveApproval: "kveria:agent:resolveApproval",
  agentListSessions: "kveria:agent:listSessions",
  agentGetSessionHistory: "kveria:agent:getSessionHistory",
  contextInspectSession: "kveria:context:inspectSession",
  contextInspectSnapshot: "kveria:context:inspectSnapshot",
  contextRollbackRevision: "kveria:context:rollbackRevision",
} as const;

/** Union of all valid Kveria IPC channel strings. */
export type IpcChannelName = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

/** Canonical renderer push event channels emitted from Electron main to renderer. */
export const IPC_EVENT_CHANNELS = {
  ptyData: "kveria:pty:data",
  ptyExit: "kveria:pty:exit",
  windowPanelDockedBack: "kveria:window:panelDockedBack",
  windowMaximizeChanged: "kveria:window:maximizeChanged",
  vaultExternalChange: "kveria:vault:externalChange",
  vaultWatcherStatus: "kveria:vault:watcherStatus",
  agentEvent: "kveria:agent:event",
} as const;

/** Union of all valid Kveria IPC push event channel strings. */
export type IpcEventChannelName =
  (typeof IPC_EVENT_CHANNELS)[keyof typeof IPC_EVENT_CHANNELS];
