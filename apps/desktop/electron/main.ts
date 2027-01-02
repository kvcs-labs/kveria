import { createHash, randomUUID } from "node:crypto";
import { lookup as dnsLookupResolve } from "node:dns/promises";
import {
  closeSync,
  constants as fsConstants,
  copyFileSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  normalize,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  AgentRuntimeError,
  buildKveriaAnchorUri,
  createDefaultManagedVaultHomeSource,
  createDefaultProfile,
  classifyProviderEndpointTier,
  createQuickstartVaultManifest,
  DEFAULT_KEYBINDINGS,
  mergeProfileAppearancePatch,
  detectKeybindingConflicts,
  getEffectiveOcrText,
  getSourceRefAccess,
  getVaultLinkUpdatePolicy,
  normalizeProfileConfig,
  parseKveriaAnchorUri,
  parsePageOrEntryIndex,
  resolveKeybindings,
  resolveVaultStoragePaths,
  validateVaultManifest,
  type AgentProviderConfig,
  type AgentProviderKind,
  type LlmProviderBinding,
  type EnvMap,
  type KveriaPaths,
  type ProfileConfig,
  type SourceRef,
  type VaultManifest,
  type VisualAnchorPreview,
  type VisualAnnotationEntry,
  type VisualAnnotationSidecar,
} from "@kveria/core";
import {
  attachLinkedCanvasView,
  CANVAS_LINKED_VIEW_LIMITS,
  createEmptyCanvasDocument,
  decodeCanvasLinkedViewMetadata,
  importJsonCanvasDocument,
  isSafeRelativeVaultPath,
  parseCanvasDocument,
  serializeCanvasDocument,
  type CanvasLinkedViewBinding,
} from "@kveria/canvas/core";
import {
  EbookParseError,
  MAX_CBZ_INPUT_BYTES,
  MAX_EBOOK_INPUT_BYTES,
  MAX_PDF_INPUT_BYTES,
  clampPdfPageCount,
  parseCbzArchive,
  readPdfPageCount,
  type PdfJsModuleLike,
} from "@kveria/reader";
import {
  getEbookFormatFromFileName,
  parseEbookDocument,
} from "@kveria/ebook-parser";
import {
  createPluginLifecycleManager,
  createPluginMotionNodeExecutorBridge,
  createPluginWorkflowNodeExecutorBridge,
  describeCapabilityPlainLanguage,
  KvpkgError,
  PluginHostError,
  SIDECAR_KVPKG_MAX_BYTES,
  type InstalledPluginRecord,
  type ManagedPluginStatusSnapshot,
  type PluginHostDispatcher,
  type PluginHostDispatcherOptions,
  type PluginLifecycleManager,
  type PluginMotionNodeExecutorBridge,
  type PluginWorkflowNodeExecutorBridge,
  type PluginRuntimeBindingOptions,
  type ProfilePluginPolicyConfig,
  type VaultPluginPolicyConfig,
} from "@kveria/plugin-host";
import { validatePluginManifest } from "@kveria/plugin-sdk";
import {
  createL1ExtractionQueue,
  estimateL1ExtractionBatch,
  evaluateAutoExtractPolicy,
  grepVaultSources,
  runKvcsQcceQuery,
  type KvcsQcceQueryResult,
  type PlanL1ExtractionOptions,
} from "@kveria/retrieval";
import {
  allocateNonCollidingFileName,
  applyMachineOcrToAnnotation,
  applyUserOcrCorrectionToAnnotation,
  assertSourceRefWritable,
  checkCaseOnlyPathCollision,
  checkCreatedPathGlobVisibility,
  clearVaultSourceMountOverride,
  deleteVisualAnnotation,
  ensureManagedVaultHome,
  exportAnnotationsAsCompanionNote,
  findUnusedVaultAttachments,
  openKvcsVaultLedger,
  openVaultDatabase,
  planVaultLinkRewrites,
  projectGlobalGraph,
  projectLocalSubgraph,
  readAnnotationSidecar,
  reconcileTargetedRenameOrMove,
  reconcileVaultWithPlugins,
  requireWritableSourceRef,
  resolveSourceRootUri,
  resolveVaultAnnotationsDir,
  resolveVaultCreationTarget,
  resolveVaultMounts,
  rewriteVaultIncomingLinks,
  saveVaultAttachment,
  setVaultSourceMountOverride,
  SourceRefWatcherManager,
  upsertVisualAnnotation,
  validateSafeVaultSegmentName,
  VaultTargetError,
  type DocLocatorRecord,
  type FsWatchFactory,
  type FtsChunkHit,
  type KvcsVaultLedger,
  type ReconcilePluginIngestorHook,
  type SourceChunkRecord,
  type SourceRefWatcherStatus,
  type VaultDatabase,
  type VaultTargetErrorCode,
  type VaultTargetFallbackReason,
  type VisualAnchorRecord,
} from "@kveria/storage";
import {
  createAgentWorkflowExecutionHost,
  createOpenAiL1DocumentExtractor,
  type AgentFetchFn,
} from "@kveria/agent";
import {
  createAgentSessionRunner,
  type AgentSessionRunner,
  type AgentSessionRunnerOptions,
} from "./agent-session-runner.ts";
import {
  applyElectronHardwareAccelerationSwitches,
  collectGpuStatusSummary,
  resolveGpuAccelerationConfig,
  type ElectronGpuAppLike,
  type GpuAccelerationConfig,
  type GpuStatusSummary,
} from "./gpu-config.ts";
import {
  IPC_CHANNELS,
  IPC_EVENT_CHANNELS,
  IpcProtocolError,
  MAX_DROPPED_IMPORT_FILE_BYTES,
  MAX_DROPPED_IMPORT_TOTAL_BYTES,
  MAX_NOTE_CONTENT_BYTES,
  MAX_PLUGIN_VIEWER_FILE_BYTES,
  MAX_CANVAS_CONTENT_BYTES,
  MAX_WORKFLOW_CONTENT_BYTES,
  sanitizeMcpStatusSnapshot,
  validateAgentCancelRunRequest,
  validateAgentGetSessionHistoryRequest,
  validateAgentListSessionsRequest,
  validateAgentResolveApprovalRequest,
  validateAgentStartRunRequest,
  validateAppGetGpuStatusRequest,
  validateAppOpenExternalRequest,
  validateContextInspectSessionRequest,
  validateContextInspectSnapshotRequest,
  validateContextRollbackRevisionRequest,
  validateCredentialDeleteRequest,
  validateCredentialListRequest,
  validateCredentialStoreRequest,
  validateDialogOpenPathRequest,
  validateDoctorRunRequest,
  validateGraphProjectRequest,
  validateMcpStatusRequest,
  validateMcpStatusResult,
  validateOnboardingCompleteRequest,
  validatePathsResolveRequest,
  validatePluginInstallLocalRequest,
  validatePluginListRequest,
  validatePluginEnableRequest,
  validatePluginDisableRequest,
  validatePluginGrantCapabilitiesRequest,
  validatePluginRetryRequest,
  validatePluginGetContributionsRequest,
  validatePluginCanvasNodeCatalog,
  validatePluginThemeCatalog,
  validatePluginRenderFileViewerRequest,
  validatePluginProjectCanvasRequest,
  validatePluginProjectCanvasResult,
  validatePluginReadCanvasNodeRendererRequest,
  validatePluginInvokeMotionNodeRequest,
  validatePluginInvokeMotionNodeResult,
  validateProfileGetRequest,
  validateProfileUpdateRequest,
  validatePtyCloseRequest,
  validatePtyOpenRequest,
  validatePtyResizeRequest,
  validatePtySetApprovalRequest,
  validatePtyWriteRequest,
  validateQcceQueryRequest,
  validateQuickstartVaultRequest,
  validateVaultApplyMachineOcrRequest,
  validateVaultApplyUserOcrCorrectionRequest,
  validateVaultCreateCanvasRequest,
  validateVaultCreateFolderRequest,
  validateVaultExportCanvasRequest,
  validateVaultImportCanvasRequest,
  validateVaultCreateNoteRequest,
  validateVaultCreateRequest,
  validateVaultDeleteAnnotationRequest,
  validateVaultExportCompanionNoteRequest,
  validateVaultFindUnusedAttachmentsRequest,
  validateVaultGetMountStatusRequest,
  validateVaultExtractPlanRequest,
  validateVaultExtractRunRequest,
  validateVaultGrepRequest,
  validateVaultOpenRequest,
  validateVaultReadAnnotationsRequest,
  validateVaultReadCanvasRequest,
  validateVaultReadNoteRequest,
  validateVaultReadVisualDocumentRequest,
  validateVaultReconcileRequest,
  validateVaultResolveAnchorPreviewRequest,
  validateVaultRelocateSourceRequest,
  validateVaultAttachSourceRequest,
  validateVaultDetachSourceRequest,
  validateVaultImportDroppedItemsRequest,
  validateVaultUpdateSettingsRequest,
  validateVaultRenameItemRequest,
  validateVaultTrashItemRequest,
  validateVaultMoveItemRequest,
  validateVaultSaveAttachmentRequest,
  validateVaultSaveCanvasRequest,
  validateVaultSaveNoteRequest,
  validateVaultScanTreeRequest,
  validateVaultUpsertAnnotationRequest,
  validateVaultSetMountOverrideRequest,
  validateVaultUpdateAttachmentSettingsRequest,
  validateWindowDockBackPanelRequest,
  validateWindowPopoutPanelRequest,
  validateWindowSetFullscreenRequest,
  validateEmptyWindowControlPayload,
  validateWorkflowValidateRequest,
  validateWorkflowCreateRequest,
  validateWorkflowRunRequest,
  validateWorkflowCancelRunRequest,
  validateWorkflowPauseRunRequest,
  validateWorkflowResumeRunRequest,
  validateWorkflowGetRunRequest,
  validateWorkflowListRunsRequest,
  validateWorkflowTriggerListRequest,
  validateWorkflowTriggerCreateRequest,
  validateWorkflowTriggerIdRequest,
  validateWorkflowTriggerListEventsRequest,
  validateVaultReadWorkflowRequest,
  validateVaultSaveWorkflowRequest,
  validateVaultCreateWorkflowRequest,
  type AgentCancelRunResult,
  type AgentGetSessionHistoryResult,
  type AgentListSessionsResult,
  type AgentResolveApprovalResult,
  type AgentStartRunResult,
  type AppOpenExternalResult,
  type CompleteOnboardingDiskResult,
  type ContextInspectSessionResult,
  type ContextInspectSnapshotResult,
  type ContextRollbackRevisionResult,
  type CredentialDeleteResult,
  type CredentialListResult,
  type CredentialStoreResult,
  type DialogOpenPathResult,
  type DoctorRunResponse,
  type GraphLayerMode,
  type GraphProjectResponse,
  type IpcChannelName,
  type IpcErrorCode,
  type McpStatusDefaults,
  type McpStatusResult,
  type McpStatusSnapshot,
  type PathsResolveResult,
  type PluginActivationStatus,
  type PluginCapabilityDiff,
  type PluginDisableResult,
  type PluginEnableResult,
  type PluginGrantCapabilitiesResult,
  type PluginInstallLocalResult,
  type PluginListItem,
  type PluginListResult,
  type PluginRetryResult,
  type PluginGetContributionsResult,
  type PluginRenderFileViewerResult,
  type PluginProjectCanvasResult,
  type PluginReadCanvasNodeRendererResult,
  type PluginInvokeMotionNodeResult,
  type PopoutPanelKind,
  type ProfileGetResult,
  type ProfileUpdateResult,
  type PtyCloseResult,
  type PtyOpenResult,
  type PtySetApprovalResult,
  type QcceEvidenceCardDto,
  type QcceQueryResponse,
  type ReconcileVaultResult,
  type RelocateVaultSourceResult,
  type VaultAnnotationMutationResult,
  type VaultAttachSourceResult,
  type VaultAttachedFolderItem,
  type VaultCreateFolderResult,
  type VaultCreateCanvasResult,
  type VaultExportCanvasResult,
  type VaultImportCanvasResult,
  type VaultCreateWorkflowResult,
  type VaultCreateNoteResult,
  type VaultReadCanvasResult,
  type VaultReadWorkflowResult,
  type VaultSaveCanvasResult,
  type VaultSaveWorkflowResult,
  type VaultCreateResult,
  type VaultDetachSourceResult,
  type VaultExportCompanionNoteResult,
  type VaultExternalChangeEvent,
  type VaultExtractPlanResponse,
  type VaultExtractRunResponse,
  type VaultExtractScope,
  type VaultFindUnusedAttachmentsResult,
  type VaultGetMountStatusResult,
  type VaultGrepResponse,
  type VaultImportDroppedItemError,
  type VaultImportDroppedItemErrorCode,
  type VaultImportDroppedItemsResult,
  type VaultImportedFileItem,
  type VaultMountStatusReport,
  type VaultMoveItemResult,
  type VaultOpenResult,
  type VaultReadAnnotationsResult,
  type VaultReadNoteResult,
  type VaultReadVisualDocumentResult,
  type VaultRenameItemResult,
  type VaultRestoreFailureReason,
  type VaultRestoreResult,
  type VaultSaveAttachmentResult,
  type VaultSaveNoteResult,
  type VaultScannedExplorerNode,
  type VaultScanTreeResult,
  type VaultSetMountOverrideResult,
  type VaultTrashItemResult,
  type VaultUpdateAttachmentSettingsResult,
  type VaultUpdateSettingsResult,
  type VaultWatcherStatusEvent,
  type WindowControlActionResult,
  type WindowDockBackPanelResult,
  type WindowPanelDockedBackEvent,
  type WindowPopoutPanelResult,
  type WindowStateResult,
  type WorkflowCancelRunResult,
  type WorkflowCreateResult,
  type WorkflowGetRunResult,
  type WorkflowListRunsResult,
  type WorkflowPauseRunResult,
  type WorkflowResumeRunResult,
  type WorkflowStartRunResult,
  type WorkflowValidateResult,
  type WorkflowTriggerCancelRunsResult,
  type WorkflowTriggerCreateResult,
  type WorkflowTriggerDeleteResult,
  type WorkflowTriggerListEventsResult,
  type WorkflowTriggerListResult,
  type WorkflowTriggerStateResult,
} from "@kveria/desktop-ipc";
import {
  createEmptyWorkflowDocument,
  createPluginWorkflowNodeRegistrations,
  createWorkflowRuntime,
  createWorkflowToolService,
  createWorkflowToolTriggerDelegate,
  parseWorkflowDocument,
  serializeWorkflowDocument,
  WorkflowError,
  type WorkflowNodeHostApprovalRequest,
  type WorkflowNodeHostApprovalResult,
  type WorkflowRuntime,
  type WorkflowToolApprovalHandler,
  type WorkflowToolBudgetOverride,
} from "@kveria/workflow";
import type {
  WorkflowTriggerRunDelegate,
  WorkflowTriggerSourceRoot,
} from "@kveria/workflow/core";
import {
  registerMediaProtocol,
  resolveMediaRegion,
  type ElectronProtocolLike,
} from "./protocols/media-protocol.ts";
import {
  buildPluginCanvasNodeRendererAssetUrl,
  KVERIA_PLUGIN_ASSET_SCHEME,
  PluginAssetError,
  registerPluginAssetProtocol,
  verifyPluginCanvasNodeRendererAsset,
  type PluginCanvasNodeRendererAssetContext,
} from "./protocols/plugin-asset-protocol.ts";
import {
  createPtySessionManager,
  type PtyManagerOptions,
  type PtySessionManager,
} from "./pty/index.ts";
import {
  assertSandboxWebPreferences,
  DEFAULT_DESKTOP_CSP,
  ELECTRON_SANDBOX_WEB_PREFERENCES,
} from "./security.ts";
import {
  classifyOutboundHostname,
  createCredentialVault,
  createHostScopedFetch,
  createScopedStandardFetch,
  createXdgPersistenceStore,
  CredentialVaultError,
  writeFileAtomicallyClean,
  type CredentialVault,
  type DnsLookupFn,
  type ProfileKeybindingsDocument,
  type SafeStorageAdapter,
  type ScopedFetchTransport,
  type XdgPersistenceStore,
} from "@kveria/host-services";

async function loadNodePdfJs(): Promise<PdfJsModuleLike> {
  const mod = await import("pdfjs-dist/legacy/build/pdf.mjs");
  return mod as unknown as PdfJsModuleLike;
}

const ELECTRON_SPECIFIER: string = "electron";

/**
 * Resolves DNS A/AAAA records for a hostname before outbound provider transport
 * so the scoped network broker can block DNS-rebinding to wrapped IP literals.
 *
 * @param hostname DNS hostname to resolve.
 * @returns All resolved IPv4/IPv6 address strings.
 */
const defaultScopedDnsLookup: DnsLookupFn = async (hostname) => {
  const records = await dnsLookupResolve(hostname, { all: true });
  return records.map((record) => record.address);
};

/**
 * Normalizes string, `URL`, or `Request` standard-fetch inputs into a URL plus
 * optional `RequestInit` without altering the credential-handle call shape.
 *
 * @param input Standard fetch URL string, `URL`, or `Request` descriptor.
 * @param init Optional request overrides.
 * @returns Normalized URL string and merged request init.
 */
function normalizeStandardFetchRequest(
  input: string | URL | Request,
  init?: RequestInit,
): { readonly url: string; readonly init?: RequestInit } {
  if (typeof input === "string") {
    return init !== undefined ? { url: input, init } : { url: input };
  }
  if (input instanceof URL) {
    const url = input.href;
    return init !== undefined ? { url, init } : { url };
  }
  const request = input;
  const merged: RequestInit = {
    method: request.method,
    headers: request.headers,
    ...(request.body !== null ? { body: request.body } : {}),
    signal: request.signal,
    redirect: request.redirect,
    ...init,
  };
  return { url: request.url, init: merged };
}

const IGNORED_SCAN_DIRS: ReadonlySet<string> = new Set([
  ".git",
  "node_modules",
  ".kveria",
]);
const MEDIA_EXTENSIONS: ReadonlySet<string> = new Set([
  ".cbz",
  ".cbr",
  ".pdf",
  ".epub",
  ".mobi",
  ".azw3",
  ".azw",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".avif",
  ".gif",
  ".mp3",
  ".mp4",
  ".wav",
  ".flac",
]);

interface BoundedFileReadResult {
  readonly bytes: Buffer;
  readonly byteSize: number;
  readonly mtimeMs: number;
}

/**
 * Synchronously reads a regular file with a hard byte ceiling. The file is
 * opened with `O_NOFOLLOW`, checked with `fstatSync`, and rejected with a typed
 * `FILE_TOO_LARGE` protocol error before any byte is read when over limit.
 *
 * @param canonicalPath Resolved absolute file path inside an allowed Vault root.
 * @param maxBytes Inclusive maximum number of bytes allowed to be read.
 * @param channel Originating IPC channel for error attribution.
 * @param subject Human-readable label used in oversize diagnostics.
 * @returns Bounded file bytes together with observed size and modification time.
 * @throws {IpcProtocolError} On symlink escape, non-regular files, or oversize input.
 */
function readBoundedFileSync(
  canonicalPath: string,
  maxBytes: number,
  channel: string,
  subject: string,
): BoundedFileReadResult {
  const openFlags =
    fsConstants.O_RDONLY |
    (typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0);
  let fd: number;
  try {
    fd = openSync(canonicalPath, openFlags);
  } catch (error: unknown) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { readonly code?: unknown }).code)
        : "";
    if (code === "ELOOP") {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `Symbolic link target is forbidden inside Vault scope: ${canonicalPath}`,
        channel,
      );
    }
    if (code === "ENOENT") {
      throw new IpcProtocolError(
        "SOURCE_NOT_FOUND",
        `Target file does not exist: ${canonicalPath}`,
        channel,
      );
    }
    throw error;
  }

  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Target path is not a regular file: ${canonicalPath}`,
        channel,
      );
    }
    if (stat.size > maxBytes) {
      throw new IpcProtocolError(
        "FILE_TOO_LARGE",
        `${subject} exceeds the ${maxBytes}-byte read limit (${stat.size} bytes).`,
        channel,
      );
    }
    const expectedSize = stat.size;
    const buffer = Buffer.allocUnsafe(expectedSize);
    let offset = 0;
    while (offset < expectedSize) {
      const bytesRead = readSync(
        fd,
        buffer,
        offset,
        expectedSize - offset,
        offset,
      );
      if (bytesRead <= 0) {
        break;
      }
      offset += bytesRead;
    }
    return {
      bytes: offset === expectedSize ? buffer : buffer.subarray(0, offset),
      byteSize: offset,
      mtimeMs: stat.mtimeMs,
    };
  } finally {
    closeSync(fd);
  }
}

function mapPluginAssetErrorToIpc(
  error: PluginAssetError,
  channel: string,
): IpcProtocolError {
  switch (error.code) {
    case "NOT_FOUND":
      return new IpcProtocolError("SOURCE_NOT_FOUND", error.message, channel);
    case "LIMIT_EXCEEDED":
      return new IpcProtocolError("LIMIT_EXCEEDED", error.message, channel);
    case "INVALID_URL":
    case "UNSAFE_CONTENT":
      return new IpcProtocolError("UNSAFE_CONTENT", error.message, channel);
  }
}

/** Minimal Electron IPC invoke event shape decoupled from Electron types. */
export interface IpcMainInvokeEventLike {
  readonly sender?: ElectronWebContentsLike;
  readonly senderFrame?: { readonly url?: string };
}

/** Handler signature accepted by Electron's `ipcMain.handle`. */
export type IpcMainInvokeHandler = (
  event: IpcMainInvokeEventLike,
  payload?: unknown,
) => unknown;

/** Minimal `ipcMain` surface needed for registration and testing. */
export interface IpcMainLike {
  handle(channel: string, listener: IpcMainInvokeHandler): void;
  removeHandler?(channel: string): void;
}

/** Details passed to Electron `webContents.setWindowOpenHandler`. */
export interface ElectronWindowOpenHandlerDetailsLike {
  readonly url: string;
}

/** Result returned from Electron `webContents.setWindowOpenHandler`. */
export interface ElectronWindowOpenHandlerResultLike {
  readonly action: "allow" | "deny";
}

/** Minimal `will-navigate` event emitted by Electron `webContents`. */
export interface ElectronWillNavigateEventLike {
  readonly url?: string;
  preventDefault(): void;
}

/** Minimal Electron `WebContents` surface used for events and navigation lockdown. */
export interface ElectronWebContentsLike {
  send(channel: string, payload?: unknown): void;
  isDestroyed?(): boolean;
  on?(
    event: string,
    listener: (event: ElectronWillNavigateEventLike, url?: string) => void,
  ): void;
  setWindowOpenHandler?(
    handler: (
      details: ElectronWindowOpenHandlerDetailsLike,
    ) => ElectronWindowOpenHandlerResultLike,
  ): void;
}

/** Minimal Electron `BrowserWindow` instance surface. */
export interface ElectronBrowserWindowLike {
  readonly webContents?: ElectronWebContentsLike;
  loadFile(filePath: string): Promise<void>;
  loadURL(url: string): Promise<void>;
  on?(event: string, listener: () => void): void;
  minimize?(): void;
  maximize?(): void;
  unmaximize?(): void;
  isMaximized?(): boolean;
  setFullScreen?(fullscreen: boolean): void;
  isFullScreen?(): boolean;
  close?(): void;
  setMenuBarVisibility?(visible: boolean): void;
  removeMenu?(): void;
}

/** Minimal Electron `BrowserWindow` constructor surface. */
export interface ElectronBrowserWindowConstructor {
  new (options: {
    readonly width?: number;
    readonly height?: number;
    readonly show?: boolean;
    readonly frame?: boolean;
    readonly autoHideMenuBar?: boolean;
    readonly titleBarStyle?:
      "default" | "hidden" | "hiddenInset" | "customButtonsOnHover";
    readonly webPreferences: Record<string, unknown>;
  }): ElectronBrowserWindowLike;
  fromWebContents?(
    webContents: ElectronWebContentsLike,
  ): ElectronBrowserWindowLike | null;
}

/** Minimal Electron `Menu` surface used to suppress the default Chromium menu bar. */
export interface ElectronMenuLike {
  setApplicationMenu(menu: null): void;
}

/** Options passed to Electron's `dialog.showOpenDialog`. */
export interface ElectronOpenDialogOptions {
  readonly title?: string;
  readonly defaultPath?: string;
  readonly properties?: readonly string[];
  readonly filters?: readonly {
    readonly name: string;
    readonly extensions: readonly string[];
  }[];
}

/** Return shape of Electron's `dialog.showOpenDialog`. */
export interface ElectronOpenDialogResult {
  readonly canceled: boolean;
  readonly filePaths: readonly string[];
}

/** Minimal Electron `dialog` surface for native file and folder pickers. */
export interface ElectronDialogLike {
  showOpenDialog(
    options: ElectronOpenDialogOptions,
  ): Promise<ElectronOpenDialogResult>;
}

/** Minimal Electron `app` surface. */
export interface ElectronAppLike extends ElectronGpuAppLike {
  whenReady(): Promise<void>;
  on(event: string, listener: () => void): void;
  once?(event: string, listener: () => void): void;
  quit(): void;
}

/** Minimal Electron `shell` surface for OS Trash and external URL integration. */
export interface ElectronShellLike {
  trashItem(fullPath: string): Promise<void>;
  openExternal?(url: string): Promise<void> | void;
}

/** Injectable OS Trash function used by `kveria:vault:trashItem`. */
export type TrashItemFn = (targetPath: string) => Promise<void> | void;

/** Injectable OS external URL opener used by `kveria:app:openExternal`. */
export type OpenExternalFn = (url: string) => Promise<void> | void;

/**
 * Injectable provider returning raw MCP telemetry snapshots for
 * `kveria:mcp:status`. Output is bounded and K-10 redacted by the host before
 * crossing IPC; providers must never include source text, prompts, credentials,
 * or host filesystem paths.
 */
export type McpStatusProvider = () =>
  McpStatusSnapshot | Promise<McpStatusSnapshot>;

/** Minimal Electron module shape resolved dynamically at runtime. */
export interface ElectronModuleLike {
  readonly app: ElectronAppLike;
  readonly BrowserWindow: ElectronBrowserWindowConstructor;
  readonly ipcMain: IpcMainLike;
  readonly Menu?: ElectronMenuLike;
  readonly dialog?: ElectronDialogLike;
  readonly shell?: ElectronShellLike;
  readonly protocol?: ElectronProtocolLike;
  readonly safeStorage?: SafeStorageAdapter;
  readonly session?: {
    readonly defaultSession?: {
      readonly webRequest?: {
        onHeadersReceived(
          listener: (
            details: {
              readonly responseHeaders?: Record<string, string[]>;
              readonly url?: string;
            },
            callback: (response: {
              readonly responseHeaders?: Record<string, string[]>;
            }) => void,
          ) => void,
        ): void;
      };
    };
  };
}

/** Descriptor passed to `FloatingWindowFactory` when spawning a detached panel window. */
export interface SpawnFloatingWindowInput {
  readonly windowId: string;
  readonly panel: PopoutPanelKind;
  readonly title: string;
  readonly notePath?: string;
  readonly agentSessionId?: string;
  readonly width: number;
  readonly height: number;
}

/** Factory invoked by `kveria:window:popoutPanel` when native Electron windows are supported. */
export type FloatingWindowFactory = (
  input: SpawnFloatingWindowInput,
) => Promise<void> | void;

/** Configuration overrides for the Vault `SourceRefWatcherManager` inside `KveriaMainHost`. */
export interface KveriaMainHostWatcherOptions {
  readonly enabled?: boolean;
  readonly debounceMs?: number;
  readonly maxBatchMs?: number;
  readonly coalesceWindowMs?: number;
  readonly maxWatchedFiles?: number;
  readonly selfWriteTtlMs?: number;
  readonly fsWatchFactory?: FsWatchFactory;
  readonly nowMs?: () => number;
}

/** Configuration overrides for the `PluginLifecycleManager` inside `KveriaMainHost`. */
export interface KveriaMainHostPluginOptions {
  readonly dispatcher?: PluginHostDispatcher;
  readonly dispatcherOptions?: PluginHostDispatcherOptions;
  readonly offlineMode?: boolean;
  readonly startupTimeoutMs?: number;
  readonly runtimeBindings?: Readonly<
    Record<string, PluginRuntimeBindingOptions>
  >;
  readonly onHandshake?: (
    pluginId: string,
    record: InstalledPluginRecord,
  ) => Promise<void>;
}

/** Configuration options accepted by `createKveriaMainHost`. */
export interface KveriaMainHostOptions {
  readonly env?: EnvMap;
  readonly store?: XdgPersistenceStore;
  readonly nowIso?: () => string;
  readonly ptyManager?: PtySessionManager;
  readonly ptyOptions?: PtyManagerOptions;
  readonly agentRunner?: AgentSessionRunner;
  readonly agentRunnerOptions?: AgentSessionRunnerOptions;
  readonly dialog?: ElectronDialogLike;
  readonly trashItemFn?: TrashItemFn;
  readonly openExternalFn?: OpenExternalFn;
  readonly gpuStatusProvider?: () => GpuStatusSummary;
  readonly mcpStatusProvider?: McpStatusProvider;
  readonly floatingWindowFactory?: FloatingWindowFactory;
  readonly watcherOptions?: KveriaMainHostWatcherOptions;
  readonly pluginOptions?: KveriaMainHostPluginOptions;
  readonly credentialVault?: CredentialVault;
  readonly safeStorage?: SafeStorageAdapter;
  /** Optional DNS resolver override for deterministic SSRF tests. */
  readonly dnsLookup?: DnsLookupFn;
  /** Optional outbound transport override for deterministic provider transport tests. */
  readonly scopedFetchTransport?: ScopedFetchTransport;
  /** Optional pre-created workflow runtime override for host tests. */
  readonly workflowRuntime?: WorkflowRuntime;
  /** Optional explicit approval handler for workflow human.approval nodes. */
  readonly workflowApprovalHandler?: (
    request: WorkflowNodeHostApprovalRequest,
  ) => Promise<WorkflowNodeHostApprovalResult> | WorkflowNodeHostApprovalResult;
  /** Optional host-allowed workflow capabilities override. */
  readonly workflowCapabilities?: readonly string[];
  /** Optional host-level workflow budget caps. */
  readonly workflowHostBudgetCaps?: WorkflowToolBudgetOverride;
  /** Optional user-selected/published workflow id filter for Agent tools. */
  readonly selectedWorkflowIds?: readonly string[];
  /** Optional host approval handler for side-effectful trigger-initiated runs. */
  readonly workflowTriggerApprovalHandler?: WorkflowToolApprovalHandler;
  /** Whether webhook triggers may bind loopback listeners (default `true`; opt-in per trigger). */
  readonly enableWorkflowWebhookTriggers?: boolean;
}

/** Resolver returning the sender `BrowserWindow` for window control IPC handlers. */
export type WindowControlResolver = (
  sender?: ElectronWebContentsLike,
) => ElectronBrowserWindowLike | null;

/** Stateful Electron main-process host orchestrating IPC, Vault scope, and XDG persistence. */
export interface KveriaMainHost {
  readonly activeVaultManifest: VaultManifest | null;
  readonly activeVaultPath: string | null;
  readonly interactivePtyApproved: boolean;
  readonly store: XdgPersistenceStore;
  readonly ptyManager: PtySessionManager;
  readonly watcherManager: SourceRefWatcherManager;
  readonly agentRunner: AgentSessionRunner;
  readonly pluginManager: PluginLifecycleManager;
  readonly handlers: Readonly<Record<IpcChannelName, IpcMainInvokeHandler>>;
  invoke(channel: IpcChannelName, payload?: unknown): Promise<unknown>;
  resolvePluginCanvasNodeRendererAssetContext(request: {
    readonly pluginId: string;
    readonly nodeType: string;
    readonly typeVersion: number;
  }): Promise<PluginCanvasNodeRendererAssetContext | null>;
  setActiveVault(
    manifest: VaultManifest | null,
    manifestPath?: string | null,
  ): void;
  getWatcherStatuses(): readonly SourceRefWatcherStatus[];
  setDialog(dialog: ElectronDialogLike | null): void;
  setTrashItemFn(fn: TrashItemFn | null): void;
  setOpenExternalFn(fn: OpenExternalFn | null): void;
  setGpuStatusProvider(provider: (() => GpuStatusSummary) | null): void;
  setMcpStatusProvider(provider: McpStatusProvider | null): void;
  setFloatingWindowFactory(factory: FloatingWindowFactory | null): void;
  setWindowControlResolver(resolver: WindowControlResolver | null): void;
  attachWebContents(webContents: ElectronWebContentsLike | null): void;
  dispose(): void;
}

/** Renderer entry inputs used to derive navigation and IPC sender security policy. */
export interface RendererSecurityPolicyOptions {
  readonly rendererUrl?: string;
  readonly rendererEntryPath?: string;
  readonly expectedRendererUrl?: string;
  readonly expectedRendererOrigin?: string;
}

/** Immutable navigation and IPC sender-frame policy bound to one renderer entry. */
export interface RendererSecurityPolicy {
  readonly entryUrl: URL | null;
  readonly origin: string | null;
  isNavigationAllowed(targetUrl: string): boolean;
  isSenderFrameAllowed(senderFrameUrl: string | undefined): boolean;
}

/** Options accepted by `registerIpcHandlers`. */
export type RegisterIpcHandlersOptions = RendererSecurityPolicyOptions;

/** Options accepted by `launchElectronApp`. */
export interface LaunchElectronAppOptions {
  readonly host?: KveriaMainHost;
  readonly hostOptions?: KveriaMainHostOptions;
  readonly preloadPath?: string;
  readonly rendererEntryPath?: string;
  readonly rendererUrl?: string;
  readonly webPreferences?: Record<string, unknown>;
  readonly width?: number;
  readonly height?: number;
  readonly gpuConfig?: GpuAccelerationConfig;
  readonly switchesApplied?: readonly string[];
  readonly electronImporter?: () => Promise<ElectronModuleLike>;
}

/** Handle returned after `launchElectronApp` creates the main `BrowserWindow`. */
export interface LaunchedElectronApp {
  readonly host: KveriaMainHost;
  readonly window: ElectronBrowserWindowLike;
  readonly gpuConfig: GpuAccelerationConfig;
  readonly switchesApplied: readonly string[];
  readonly unregister: () => void;
}

interface ScopedVaultRoot {
  readonly sourceRef: SourceRef;
  readonly rawDir: string;
  readonly canonicalRoot: string;
}

function canonicalizeManifestPath(targetPath: string): string {
  const absolute = resolve(targetPath);
  return existsSync(absolute) ? realpathSync(absolute) : absolute;
}

function classifyVaultRestoreError(error: unknown): VaultRestoreFailureReason {
  const code =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code !== undefined
      ? String((error as { readonly code?: unknown }).code)
      : "";
  if (code === "ENOENT") {
    return "manifest_missing";
  }
  if (
    code === "EACCES" ||
    code === "EPERM" ||
    code === "EIO" ||
    code === "EISDIR" ||
    code === "ENOTDIR" ||
    code === "ELOOP"
  ) {
    return "manifest_unreadable";
  }
  const message = error instanceof Error ? error.message : String(error);
  if (message.toLowerCase().includes("not found")) {
    return "manifest_missing";
  }
  return "manifest_invalid";
}

function resolveVaultRootUri(
  rootUri: string,
  env: EnvMap,
  paths: KveriaPaths,
): string {
  const trimmed = rootUri.trim();
  if (trimmed.startsWith("file://")) {
    return fileURLToPath(trimmed);
  }

  const envTokenMap: Readonly<Record<string, string>> = {
    KVERIA_VAULT_PATH: paths.defaultVaultsDir,
    KVERIA_CONFIG_PATH: paths.configHome,
    KVERIA_DATA_PATH: paths.dataHome,
    KVERIA_STATE_PATH: paths.stateHome,
    KVERIA_CACHE_PATH: paths.cacheHome,
    HOME: env.HOME ?? env.USERPROFILE ?? "/tmp",
  };

  const expanded = trimmed.replace(
    /\$(?:\{(KVERIA_VAULT_PATH|KVERIA_CONFIG_PATH|KVERIA_DATA_PATH|KVERIA_STATE_PATH|KVERIA_CACHE_PATH|HOME)\}|(KVERIA_VAULT_PATH|KVERIA_CONFIG_PATH|KVERIA_DATA_PATH|KVERIA_STATE_PATH|KVERIA_CACHE_PATH|HOME)\b)/g,
    (match, bracedName: string | undefined, bareName: string | undefined) => {
      const name = bracedName ?? bareName;
      return name !== undefined ? (envTokenMap[name] ?? match) : match;
    },
  );
  return normalize(expanded);
}

async function withVaultResources<T>(
  vaultId: string,
  env: EnvMap,
  nowIso: (() => string) | undefined,
  action: (resources: {
    readonly database: VaultDatabase;
    readonly ledger: KvcsVaultLedger;
  }) => Promise<T> | T,
): Promise<T> {
  const storagePaths = resolveVaultStoragePaths(vaultId, env);
  let database: VaultDatabase | undefined;
  let ledger: KvcsVaultLedger | undefined;

  try {
    database = await openVaultDatabase({
      filename: storagePaths.databaseFile,
      nowIso,
    });
    ledger = await openKvcsVaultLedger({
      repoId: vaultId,
      database,
      nowIso,
    });
    return await action({ database, ledger });
  } finally {
    try {
      ledger?.close();
    } finally {
      database?.close();
    }
  }
}

function parsePageIndexFromPageOrEntry(pageOrEntry: string): number {
  const numeric = /^\d+$/.exec(pageOrEntry.trim());
  if (numeric !== null) {
    return Math.max(0, Number.parseInt(pageOrEntry.trim(), 10) - 1);
  }
  const trailingDigits = /(\d+)(?:\.[^.]+)?$/.exec(pageOrEntry.trim());
  if (trailingDigits?.[1] !== undefined) {
    return Math.max(0, Number.parseInt(trailingDigits[1], 10) - 1);
  }
  return 0;
}

function resolveQcceAsOfCommitSeq(input: {
  readonly ledger: KvcsVaultLedger;
  readonly qcce: KvcsQcceQueryResult;
  readonly maxRevealOrdinal: number | null | undefined;
  readonly asOf: string | null | undefined;
}): number {
  const headCommitSeq = input.ledger.getHeadCommitSeq();
  if (input.maxRevealOrdinal !== undefined && input.maxRevealOrdinal !== null) {
    return Math.min(input.maxRevealOrdinal, headCommitSeq);
  }
  if (input.asOf !== undefined && input.asOf !== null) {
    const trimmed = input.asOf.trim();
    const cutoffCandidate =
      trimmed.length === 10 && /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
        ? `${trimmed}T23:59:59.999Z`
        : trimmed;
    const cutoffMs = Date.parse(cutoffCandidate);
    let seqByTimestamp = 0;
    if (!Number.isNaN(cutoffMs)) {
      for (const commit of input.ledger.listCommits()) {
        const createdMs = Date.parse(commit.createdAt);
        if (!Number.isNaN(createdMs) && createdMs <= cutoffMs) {
          seqByTimestamp = Math.max(seqByTimestamp, commit.commitSeq);
        }
      }
    }
    let maxCardOrdinal = 0;
    for (const card of input.qcce.cards) {
      if (card.revealOrdinal > maxCardOrdinal) {
        maxCardOrdinal = card.revealOrdinal;
      }
    }
    return Math.min(headCommitSeq, Math.max(seqByTimestamp, maxCardOrdinal));
  }
  return headCommitSeq;
}

function classifyDesktopProviderKind(endpointUrl: string): AgentProviderKind {
  return classifyProviderEndpointTier(endpointUrl);
}

function buildDesktopProviderConfigFromBinding(
  binding: ProfileConfig["providers"][number],
): AgentProviderConfig {
  const kind = classifyDesktopProviderKind(binding.endpointUrl);
  return {
    id: binding.id,
    kind,
    baseUrl: binding.endpointUrl,
    model: binding.modelId,
    ...(binding.credentialKeyRef !== undefined
      ? { credentialKeyRef: binding.credentialKeyRef }
      : {}),
    featureFlags: {
      toolCalling: true,
      structuredJson: false,
      vision: false,
      prefixCacheHint: true,
    },
    ...(kind === "cloud"
      ? {
          pricing: {
            inputUsdPerMillion: 3.0,
            cachedInputUsdPerMillion: 0.75,
            outputUsdPerMillion: 15.0,
          },
        }
      : {}),
  };
}

function createDefaultLocalExtractionProvider(): AgentProviderConfig {
  return {
    id: "builtin-local",
    kind: "local",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5-coder",
    featureFlags: {
      toolCalling: false,
      structuredJson: false,
      vision: false,
      prefixCacheHint: true,
    },
  };
}

function resolveDesktopExtractionProvider(
  profile: ProfileConfig | null,
  requestProvider: AgentProviderConfig | undefined,
): {
  readonly provider: AgentProviderConfig;
  readonly providerConfigured: boolean;
} {
  if (requestProvider !== undefined) {
    return { provider: requestProvider, providerConfigured: true };
  }
  if (profile !== null && profile.providers.length > 0) {
    const binding =
      profile.providers.find((p) => p.id === profile.activeProviderId) ??
      profile.providers[0]!;
    return {
      provider: buildDesktopProviderConfigFromBinding(binding),
      providerConfigured: true,
    };
  }
  return {
    provider: createDefaultLocalExtractionProvider(),
    providerConfigured: false,
  };
}

function resolveDesktopProviderAirGapped(
  profile: ProfileConfig | null,
): boolean {
  return profile?.airGapped === true;
}

/**
 * Validates a provider destination against SSRF and Air-Gapped network policy
 * at the IPC/start boundary before any network transport or credential attach.
 *
 * @param provider Provider configuration to validate.
 * @param airGapped Whether the active profile has Air-Gapped mode enabled.
 * @param channel Originating IPC channel for structured error reporting.
 * @throws {IpcProtocolError} With `AIR_GAP_BLOCKED` for Air-Gap denials or `INVALID_PAYLOAD` for restricted destinations.
 */
function assertDesktopProviderDestinationPolicy(
  provider: AgentProviderConfig,
  airGapped: boolean,
  channel: string,
): void {
  let parsed: URL;
  try {
    parsed = new URL(provider.baseUrl.trim());
  } catch {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Provider "${provider.id}" baseUrl is not a valid HTTP(S) URL.`,
      channel,
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Provider "${provider.id}" baseUrl must use http: or https: scheme.`,
      channel,
    );
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Provider "${provider.id}" baseUrl must not contain embedded userinfo credentials.`,
      channel,
    );
  }
  const category = classifyOutboundHostname(parsed.hostname);
  const endpointTier = classifyProviderEndpointTier(provider.baseUrl);
  if (
    airGapped &&
    (provider.kind === "cloud" ||
      endpointTier === "cloud" ||
      category !== "loopback")
  ) {
    throw new IpcProtocolError(
      "AIR_GAP_BLOCKED",
      `Provider "${provider.id}" destination is blocked while Air-Gapped mode is active.`,
      channel,
    );
  }
  if (category === "link-local") {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `Provider "${provider.id}" baseUrl must not target a link-local, metadata, or unspecified destination.`,
      channel,
    );
  }
}

function resolveExtractionScopeItemPaths(
  manifest: VaultManifest,
  vaultBaseDir: string,
  env: EnvMap,
  itemPaths: readonly string[] | undefined,
): readonly string[] | undefined {
  if (itemPaths === undefined || itemPaths.length === 0) {
    return undefined;
  }
  const mountReport = resolveVaultMounts({ manifest, vaultBaseDir, env });
  const sourceById = new Map(manifest.sources.map((src) => [src.id, src]));
  const roots: Array<{ readonly sourceRefId: string; readonly root: string }> =
    [];
  for (const mount of mountReport.sources) {
    if (
      mount.state !== "resolved" ||
      mount.resolvedPath === undefined ||
      sourceById.get(mount.sourceRefId) === undefined
    ) {
      continue;
    }
    roots.push({
      sourceRefId: mount.sourceRefId,
      root: resolve(mount.resolvedPath),
    });
  }
  const normalized: string[] = [];
  for (const raw of itemPaths) {
    const trimmed = raw.trim().replace(/\\/g, "/");
    if (trimmed.length === 0) {
      continue;
    }
    if (isAbsolute(trimmed)) {
      const abs = resolve(trimmed);
      let converted: string | undefined;
      for (const entry of roots) {
        const rel = relative(entry.root, abs).replace(/\\/g, "/");
        if (rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel)) {
          converted = rel;
          break;
        }
        if (rel.length === 0) {
          converted = "";
          break;
        }
      }
      if (converted !== undefined && converted.length > 0) {
        normalized.push(converted);
      }
      continue;
    }
    normalized.push(trimmed.replace(/^\.\/+/, "").replace(/\/+$/, ""));
  }
  return normalized.length > 0 ? normalized : undefined;
}

function buildExtractionScopeOptions(
  manifest: VaultManifest,
  vaultBaseDir: string,
  env: EnvMap,
  scope: VaultExtractScope | undefined,
): Pick<
  PlanL1ExtractionOptions,
  "sourceRefId" | "parentDirs" | "itemPaths" | "docIds"
> {
  if (scope === undefined) {
    return {};
  }
  const itemPaths = resolveExtractionScopeItemPaths(
    manifest,
    vaultBaseDir,
    env,
    scope.itemPaths,
  );
  return {
    ...(scope.sourceRefId !== undefined
      ? { sourceRefId: scope.sourceRefId }
      : {}),
    ...(scope.parentDir !== undefined && scope.parentDir.trim().length > 0
      ? { parentDirs: [scope.parentDir] }
      : {}),
    ...(scope.docIds !== undefined ? { docIds: scope.docIds } : {}),
    ...(itemPaths !== undefined ? { itemPaths } : {}),
  };
}

function mapExtractionErrorCode(code: string): IpcErrorCode {
  if (
    code === "COST_CONFIRMATION_DECLINED" ||
    code === "AIR_GAP_BLOCKED" ||
    code === "PROVIDER_NOT_CONFIGURED"
  ) {
    return code;
  }
  if (code === "BUDGET_CAP_EXCEEDED" || code === "INVALID_CONFIG") {
    return "INVALID_PAYLOAD";
  }
  return "INTERNAL_ERROR";
}

function buildQcceRendererEvidenceCards(input: {
  readonly qcce: KvcsQcceQueryResult;
  readonly ftsHits: readonly FtsChunkHit[];
  readonly database: VaultDatabase;
  readonly sha256Hex: (text: string) => string;
  readonly maxCards: number;
}): readonly QcceEvidenceCardDto[] {
  const locators = input.database.listAllLocators();
  const locatorByDocId = new Map<string, DocLocatorRecord>();
  for (const loc of locators) {
    locatorByDocId.set(loc.docId, loc);
  }

  const anchorsCache = new Map<string, readonly VisualAnchorRecord[]>();
  const getDocAnchors = (docId: string): readonly VisualAnchorRecord[] => {
    const cached = anchorsCache.get(docId);
    if (cached !== undefined) {
      return cached;
    }
    const loaded = input.database.listDocVisualAnchors(docId);
    anchorsCache.set(docId, loaded);
    return loaded;
  };

  const resolveVisualTarget = (
    docId: string,
    blockId: string | null,
    quote: string,
    locator: DocLocatorRecord | undefined,
  ): {
    readonly visualAnchorId?: string;
    readonly visualAnchorUri?: string;
    readonly pageIndex?: number;
  } | null => {
    if (blockId !== null && blockId.startsWith("kveria://anchor/")) {
      try {
        const parsed = parseKveriaAnchorUri(blockId);
        return {
          visualAnchorUri: blockId,
          ...(parsed.anchorId !== undefined
            ? { visualAnchorId: parsed.anchorId }
            : {}),
          pageIndex: parsePageIndexFromPageOrEntry(parsed.pageOrEntry),
        };
      } catch {
        // Fall through to database anchor resolution if blockId URI is malformed.
      }
    }

    const isVisualMedia =
      locator?.mediaKind === "pdf" ||
      locator?.mediaKind === "comic" ||
      locator?.mediaKind === "image";
    const anchors = getDocAnchors(docId);
    if (anchors.length === 0 && !isVisualMedia) {
      return null;
    }

    const matched =
      anchors.find((a) => blockId !== null && a.anchorId === blockId) ??
      anchors.find(
        (a) =>
          a.userCorrectedText === quote ||
          a.machineOcrText === quote ||
          a.marginNote === quote,
      ) ??
      anchors[0];

    if (matched === undefined) {
      return isVisualMedia ? { pageIndex: 0 } : null;
    }

    let anchorUri: string | undefined;
    try {
      anchorUri = buildKveriaAnchorUri({
        docId,
        pageOrEntry: matched.pageOrEntry,
        normalizedBbox: matched.normalizedBbox,
        anchorId: matched.anchorId,
      });
    } catch {
      anchorUri = undefined;
    }

    return {
      visualAnchorId: matched.anchorId,
      ...(anchorUri !== undefined ? { visualAnchorUri: anchorUri } : {}),
      pageIndex: parsePageIndexFromPageOrEntry(matched.pageOrEntry),
    };
  };

  const formatCardLocation = (
    docId: string,
    locator: DocLocatorRecord | undefined,
  ): { readonly sourcePath: string; readonly docTitle: string } => {
    const sourcePath = locator?.canonicalPath ?? locator?.relativePath ?? docId;
    const docTitle =
      (locator?.relativePath ?? sourcePath).split(/[\\/]/).pop() ?? docId;
    return { sourcePath, docTitle };
  };

  const toCardStatus = (
    needsReview: boolean,
    locator: DocLocatorRecord | undefined,
  ): "grounded" | "relocated" | "stale" => {
    if (needsReview) {
      return "stale";
    }
    if (
      locator?.status === "missing-pending" ||
      locator?.status === "offline"
    ) {
      return "relocated";
    }
    return "grounded";
  };

  if (input.qcce.cards.length > 0) {
    return input.qcce.cards.slice(0, input.maxCards).map((card) => {
      const locator = locatorByDocId.get(card.docId);
      const { sourcePath, docTitle } = formatCardLocation(card.docId, locator);
      const visual = resolveVisualTarget(
        card.docId,
        card.blockId,
        card.quote,
        locator,
      );
      const subjectText = card.subjectLabel ?? card.subjectId;
      const objectText = card.objectLabel ?? card.objectRef;
      const title =
        subjectText.length > 0 && objectText.length > 0
          ? `${subjectText} · ${card.predicate} · ${objectText}`
          : docTitle;

      return {
        id: card.assertionId,
        title,
        targetKind: visual !== null ? "visual" : "note",
        status: toCardStatus(card.needsReview, locator),
        sourceId: card.docId,
        ...(locator?.sourceRefId !== undefined
          ? { sourceRefId: locator.sourceRefId }
          : {}),
        sourcePath,
        quote: card.quote,
        quoteSha256: card.quoteSha256,
        ...(visual !== null
          ? visual
          : {
              k5Span: {
                charStart: card.charStart,
                charEnd: card.charEnd,
                quote: card.quote,
                quoteSha256: card.quoteSha256,
                docId: card.docId,
                blockId: card.blockId,
              },
            }),
        docTitle,
        ...(card.needsReview && card.reviewReasons.length > 0
          ? { verificationReason: card.reviewReasons.join(", ") }
          : {}),
        origin: "qcce-l1" as const,
        hopDistance: card.hopDistance,
        revealOrdinal: card.revealOrdinal,
        commitId: card.commitId,
      };
    });
  }

  return input.ftsHits.slice(0, input.maxCards).map((hit) => {
    const locator = locatorByDocId.get(hit.docId);
    const { sourcePath, docTitle } = formatCardLocation(hit.docId, locator);
    const chunks = input.database.listDocChunks(hit.docId);
    const chunk = chunks.find((c) => c.chunkId === hit.chunkId);
    const quote = chunk?.content ?? hit.content;
    const quoteSha256 = chunk?.quoteSha256 ?? input.sha256Hex(quote);
    const visual = resolveVisualTarget(
      hit.docId,
      chunk?.chunkId ?? null,
      quote,
      locator,
    );

    return {
      id: `l0-${hit.chunkId}`,
      title: docTitle,
      targetKind: visual !== null ? "visual" : "note",
      status: toCardStatus(false, locator),
      sourceId: hit.docId,
      ...(locator?.sourceRefId !== undefined
        ? { sourceRefId: locator.sourceRefId }
        : {}),
      sourcePath,
      quote,
      quoteSha256,
      ...(visual !== null
        ? visual
        : chunk !== undefined && chunk.endOffset > chunk.startOffset
          ? {
              k5Span: {
                charStart: chunk.startOffset,
                charEnd: chunk.endOffset,
                quote,
                quoteSha256,
                docId: hit.docId,
                blockId: chunk.chunkId,
              },
            }
          : {}),
      docTitle,
      origin: "l0-fts5" as const,
    };
  });
}

function seedQuickstartNotesIfEmpty(rootDir: string): boolean {
  if (existsSync(rootDir)) {
    const stat = lstatSync(rootDir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return false;
    }
    const existing = readdirSync(rootDir);
    if (existing.length > 0) {
      return false;
    }
  }

  const notesDir = join(rootDir, "notes");
  mkdirSync(notesDir, { recursive: true });

  writeFileAtomicallyClean(
    join(notesDir, "quickstart-note.md"),
    [
      "# Quickstart Knowledge Note",
      "",
      "Kveria preserves **exact UTF-8 offsets** for *KVCS K-5* `quoteSha256` citations.",
      "",
      "## Local-First Knowledge Ledger",
      "",
      "- Notes live directly in your local folder without lock-in.",
      "- Every grounded claim records `charStart`, `charEnd`, and `quoteSha256`.",
      "",
    ].join("\n"),
  );

  writeFileAtomicallyClean(
    join(notesDir, "k5-offsets-spec.md"),
    [
      "# KVCS K-5 Character Offset Specification",
      "",
      "Every evidence anchor resolves against normalized UTF-8 byte spans inside tracked documents.",
      "",
      "- Relocation updates `doc_locators` without re-running LLM extraction.",
      "- `doctor --vault` verifies SQLite integrity and K-5 span digests.",
      "",
    ].join("\n"),
  );

  return true;
}

function hasSymlinkBetween(rootDir: string, targetPath: string): boolean {
  const rel = relative(rootDir, targetPath);
  if (rel.length === 0) {
    return false;
  }
  const segments = rel.split(/[\\/]+/).filter((s) => s.length > 0);
  let cursor = rootDir;
  for (const segment of segments) {
    cursor = join(cursor, segment);
    if (!existsSync(cursor)) {
      break;
    }
    if (lstatSync(cursor).isSymbolicLink()) {
      return true;
    }
  }
  return false;
}

/**
 * Atomically writes binary bytes through a sibling temporary file.
 *
 * @param targetPath Destination path inside a Vault SourceRef.
 * @param bytes Binary payload to persist.
 */
function writeBytesAtomicallyClean(
  targetPath: string,
  bytes: Uint8Array,
): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp-${randomUUID()}`;
  try {
    writeFileSync(tempPath, bytes, { flag: "wx", mode: 0o644 });
    renameSync(tempPath, targetPath);
  } catch (error: unknown) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

function isInsideCanonicalRoot(
  candidatePath: string,
  canonicalRoot: string,
  allowEqual: boolean,
): boolean {
  if (allowEqual && candidatePath === canonicalRoot) {
    return true;
  }
  return candidatePath.startsWith(`${canonicalRoot}${sep}`);
}

function normalizeNoteFileName(rawName: string, genericFile = false): string {
  if (genericFile) {
    return rawName;
  }
  const lower = rawName.toLowerCase();
  if (
    lower.endsWith(".md") ||
    lower.endsWith(".markdown") ||
    lower.endsWith(".txt")
  ) {
    return rawName;
  }
  return `${rawName}.md`;
}

function mapVaultTargetErrorToIpc(
  error: unknown,
  channel: string,
): IpcProtocolError {
  if (error instanceof IpcProtocolError) {
    return error;
  }
  if (error instanceof VaultTargetError) {
    const codeMap: Record<VaultTargetErrorCode, IpcErrorCode> = {
      SOURCE_READ_ONLY: "SOURCE_READ_ONLY",
      SOURCE_NOT_FOUND: "SOURCE_NOT_FOUND",
      SOURCE_OFFLINE: "SOURCE_NOT_FOUND",
      VAULT_SCOPE_VIOLATION: "VAULT_SCOPE_VIOLATION",
      INVALID_FILENAME: "INVALID_PAYLOAD",
      CASE_COLLISION: "FILE_EXISTS",
      FILE_EXISTS: "FILE_EXISTS",
    };
    return new IpcProtocolError(codeMap[error.code], error.message, channel);
  }
  const msg = error instanceof Error ? error.message : String(error);
  return new IpcProtocolError("INTERNAL_ERROR", msg, channel);
}

function mapWorkflowErrorToIpc(
  error: unknown,
  channel: string,
): IpcProtocolError {
  if (error instanceof IpcProtocolError) {
    return error;
  }
  if (error instanceof WorkflowError) {
    const mappedCode: IpcErrorCode =
      error.code === "APPROVAL_REQUIRED" || error.code === "APPROVAL_DENIED"
        ? "CAPABILITY_DENIED"
        : error.code === "WORKFLOW_NOT_FOUND"
          ? "FILE_NOT_FOUND"
          : error.code === "CONFLICT"
            ? "SAVE_CONFLICT"
            : error.code;
    return new IpcProtocolError(mappedCode, error.message, channel);
  }
  const message =
    error instanceof Error ? error.message : "Workflow operation failed.";
  return new IpcProtocolError("INTERNAL_ERROR", message, channel);
}

function slugifyVaultName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function scanDirectoryTree(
  dirPath: string,
  canonicalRoot: string,
  sourceRefId: string,
  parentId: string,
  depth: number,
  maxDepth: number,
): VaultScannedExplorerNode[] {
  if (depth >= maxDepth) {
    return [];
  }

  let entries: string[];
  try {
    entries = readdirSync(dirPath);
  } catch {
    return [];
  }

  const folders: VaultScannedExplorerNode[] = [];
  const files: VaultScannedExplorerNode[] = [];

  for (const entryName of entries.sort((a, b) => a.localeCompare(b))) {
    if (IGNORED_SCAN_DIRS.has(entryName)) {
      continue;
    }
    const candidatePath = join(dirPath, entryName);
    let stat: ReturnType<typeof lstatSync>;
    try {
      stat = lstatSync(candidatePath);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) {
      continue;
    }

    let realCandidate: string;
    try {
      realCandidate = realpathSync(candidatePath);
    } catch {
      continue;
    }
    if (!isInsideCanonicalRoot(realCandidate, canonicalRoot, false)) {
      continue;
    }

    const relPosix = relative(canonicalRoot, realCandidate).replace(/\\/g, "/");
    const nodeId = `node:${sourceRefId}:${relPosix}`;

    if (stat.isDirectory()) {
      const children = scanDirectoryTree(
        realCandidate,
        canonicalRoot,
        sourceRefId,
        nodeId,
        depth + 1,
        maxDepth,
      );
      folders.push({
        id: nodeId,
        parentId,
        name: entryName,
        path: realCandidate,
        kind: "folder",
        status: "synced",
        sourceRefId,
        expanded: depth === 0,
        children,
      });
    } else if (stat.isFile()) {
      const ext = extname(entryName).toLowerCase();
      const kind =
        ext === ".kvcanvas"
          ? "canvas"
          : ext === ".kvflow"
            ? "workflow"
            : MEDIA_EXTENSIONS.has(ext)
              ? "media"
              : "note";
      files.push({
        id: nodeId,
        parentId,
        name: entryName,
        path: realCandidate,
        kind,
        status: "synced",
        sourceRefId,
      });
    }
  }

  return [...folders, ...files];
}

function attachDocIdsToScannedNodes(
  nodes: readonly VaultScannedExplorerNode[],
  docIdByNodeId: ReadonlyMap<string, string>,
): VaultScannedExplorerNode[] {
  return nodes.map((node) => {
    const nextChildren =
      node.children !== undefined
        ? attachDocIdsToScannedNodes(node.children, docIdByNodeId)
        : undefined;
    if (node.kind === "media") {
      const docId = docIdByNodeId.get(node.id);
      return {
        ...node,
        ...(docId !== undefined ? { docId } : {}),
        ...(nextChildren !== undefined ? { children: nextChildren } : {}),
      };
    }
    return {
      ...node,
      ...(nextChildren !== undefined ? { children: nextChildren } : {}),
    };
  });
}

function mapAnnotationErrorToIpc(
  error: unknown,
  channel: string,
): IpcProtocolError {
  if (error instanceof IpcProtocolError) {
    return error;
  }
  if (error instanceof VaultTargetError) {
    return mapVaultTargetErrorToIpc(error, channel);
  }
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  if (lower.includes("not found") || lower.includes("does not exist")) {
    return new IpcProtocolError("FILE_NOT_FOUND", msg, channel);
  }
  if (
    lower.includes("symbolic link") ||
    lower.includes("escaped") ||
    lower.includes("outside") ||
    lower.includes("traversal") ||
    lower.includes("scope")
  ) {
    return new IpcProtocolError("VAULT_SCOPE_VIOLATION", msg, channel);
  }
  return new IpcProtocolError("INVALID_PAYLOAD", msg, channel);
}

function mapCredentialVaultError(error: unknown, channel: string): never {
  if (error instanceof CredentialVaultError) {
    if (error.code === "SAFE_STORAGE_UNAVAILABLE") {
      throw new IpcProtocolError(
        "SAFE_STORAGE_UNAVAILABLE",
        error.message,
        channel,
      );
    }
    if (error.code === "CREDENTIAL_NOT_FOUND") {
      throw new IpcProtocolError(
        "CREDENTIAL_NOT_FOUND",
        error.message,
        channel,
      );
    }
    if (error.code === "VAULT_CORRUPTED") {
      throw new IpcProtocolError("INTERNAL_ERROR", error.message, channel);
    }
    throw new IpcProtocolError("INVALID_PAYLOAD", error.message, channel);
  }
  const message =
    error instanceof Error
      ? error.message
      : "Credential vault operation failed.";
  throw new IpcProtocolError("INTERNAL_ERROR", message, channel);
}

/**
 * Instantiates the Kveria Electron main-process host tracking active Vault
 * confinement and providing schema-validated handlers for all IPC channels.
 *
 * @param options Optional environment, store, PTY manager, dialog, and clock overrides.
 * @returns Stateful `KveriaMainHost` controller.
 */
export function createKveriaMainHost(
  options: KveriaMainHostOptions = {},
): KveriaMainHost {
  const env = options.env ?? process.env;
  const store = options.store ?? createXdgPersistenceStore(env);
  const nowIso = options.nowIso;

  let interactivePtyApproved = false;
  let dialogProvider: ElectronDialogLike | null = options.dialog ?? null;
  let trashItemProvider: TrashItemFn | null = options.trashItemFn ?? null;
  let openExternalProvider: OpenExternalFn | null =
    options.openExternalFn ?? null;
  let gpuStatusProvider: (() => GpuStatusSummary) | null =
    options.gpuStatusProvider ?? null;
  let mcpStatusProvider: McpStatusProvider | null =
    options.mcpStatusProvider ?? null;
  let floatingWindowFactory: FloatingWindowFactory | null =
    options.floatingWindowFactory ?? null;
  let windowControlResolver: WindowControlResolver | null = null;
  let nextFloatingWindowSeq = 1;

  const ptyManager =
    options.ptyManager ??
    createPtySessionManager({
      env,
      nowIso,
      profileGrantMode:
        options.ptyOptions?.profileGrantMode ??
        (() => (interactivePtyApproved ? "allow" : "deny")),
      ...options.ptyOptions,
    });

  let activeVaultManifest: VaultManifest | null = null;
  let activeVaultPath: string | null = null;
  let attachedWebContents: ElectronWebContentsLike | null = null;
  let hostDisposed = false;
  let workflowRuntime: WorkflowRuntime | null = options.workflowRuntime ?? null;
  let workflowRuntimePromise: Promise<WorkflowRuntime> | null = null;
  let pluginWorkflowBridge: PluginWorkflowNodeExecutorBridge | null = null;
  let pluginMotionBridge: PluginMotionNodeExecutorBridge | null = null;
  let unsubscribeWorkflowEvents: (() => void) | undefined;
  const watcherEnabled = options.watcherOptions?.enabled !== false;

  const readSafeProfileForPlugins = (
    profileId = "default",
  ): ProfileConfig | null => {
    try {
      return store.readProfile(profileId);
    } catch {
      return null;
    }
  };

  const credentialVault: CredentialVault =
    options.credentialVault ??
    createCredentialVault({
      env,
      ...(options.safeStorage !== undefined
        ? { safeStorage: options.safeStorage }
        : {}),
    });
  const scopedFetchDnsLookup = options.dnsLookup ?? defaultScopedDnsLookup;
  const scopedNetworkAllow: string[] = ["127.0.0.1", "localhost"];
  const hostScopedFetchPolicy = { allowInsecureHttp: true, airGapped: false };
  const hostScopedFetch = createHostScopedFetch({
    vault: credentialVault,
    networkAllow: scopedNetworkAllow,
    policy: hostScopedFetchPolicy,
    dnsLookup: scopedFetchDnsLookup,
    ...(options.scopedFetchTransport !== undefined
      ? { transport: options.scopedFetchTransport }
      : {}),
  });
  const scopedStandardFetch = createScopedStandardFetch({
    networkAllow: scopedNetworkAllow,
    policy: hostScopedFetchPolicy,
    dnsLookup: scopedFetchDnsLookup,
    ...(options.scopedFetchTransport !== undefined
      ? { transport: options.scopedFetchTransport }
      : {}),
  });
  const refreshScopedNetworkAllow = (
    extraProvider?: AgentProviderConfig,
  ): void => {
    const profile = readSafeProfileForPlugins("default");
    const airGapped = profile?.airGapped === true;
    hostScopedFetchPolicy.airGapped = airGapped;
    const hosts = new Set<string>(["127.0.0.1", "localhost"]);
    const addHost = (endpointUrl: string | undefined): void => {
      if (endpointUrl === undefined) {
        return;
      }
      try {
        const parsed = new URL(endpointUrl.trim());
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return;
        }
        if (parsed.username !== "" || parsed.password !== "") {
          return;
        }
        const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
        if (host.length === 0) {
          return;
        }
        const category = classifyOutboundHostname(host);
        if (category === "link-local") {
          return;
        }
        if (airGapped && category !== "loopback") {
          return;
        }
        if (!host.includes(":")) {
          hosts.add(host);
        }
      } catch {
        // Invalid URLs never enter the allowlist.
      }
    };
    for (const binding of profile?.providers ?? []) {
      addHost(binding.endpointUrl);
    }
    addHost(extraProvider?.baseUrl);
    scopedNetworkAllow.splice(0, scopedNetworkAllow.length, ...hosts);
  };
  const syncScopedAirGapPolicy = (): void => {
    hostScopedFetchPolicy.airGapped =
      readSafeProfileForPlugins("default")?.airGapped === true;
  };
  refreshScopedNetworkAllow();
  const credentialAwareFetch = ((
    first: string | URL | Request | Parameters<typeof hostScopedFetch>[0],
    second?: string | RequestInit,
    third?: RequestInit,
  ): Promise<Response> => {
    syncScopedAirGapPolicy();
    if (
      typeof first === "string" ||
      first instanceof URL ||
      (typeof Request !== "undefined" && first instanceof Request)
    ) {
      const normalized = normalizeStandardFetchRequest(
        first,
        second as RequestInit | undefined,
      );
      return scopedStandardFetch(normalized.url, normalized.init);
    }
    const url = typeof second === "string" ? second : "";
    const init = typeof second === "string" ? third : second;
    return hostScopedFetch(
      first as Parameters<typeof hostScopedFetch>[0],
      url,
      init,
    );
  }) as AgentFetchFn;
  const attachProviderCredentialHandle = (
    provider: AgentProviderConfig | undefined,
    channel: string,
  ): AgentProviderConfig | undefined => {
    if (provider === undefined) {
      return undefined;
    }
    if (
      provider.credentialKeyRef === undefined ||
      provider.credentialKeyRef.trim().length === 0
    ) {
      return provider;
    }
    try {
      const handle = credentialVault.createCredentialHandle(
        provider.credentialKeyRef.trim(),
        { profileId: "default" },
      );
      return {
        ...provider,
        credentials: handle,
      };
    } catch (error: unknown) {
      mapCredentialVaultError(error, channel);
    }
  };

  const buildProfilePluginPolicy = (
    profileId = "default",
    profile = readSafeProfileForPlugins(profileId),
  ): ProfilePluginPolicyConfig => ({
    profileId,
    globalPluginsEnabled: profile?.globalPluginsEnabled ?? true,
    airGapped: profile?.airGapped ?? false,
    plugins: profile?.plugins ?? {},
  });

  const buildVaultPluginPolicy = (
    manifest: VaultManifest | null,
  ): VaultPluginPolicyConfig | undefined => {
    if (manifest === null) {
      return undefined;
    }
    const sourceRefAccess: Record<string, "read-write" | "read-only"> = {};
    for (const src of manifest.sources) {
      sourceRefAccess[src.id] = getSourceRefAccess(src);
    }
    return {
      vaultId: manifest.id,
      availableSourceRefIds: manifest.sources.map((src) => src.id),
      sourceRefAccess,
      overrides: manifest.pluginOverrides ?? {},
    };
  };

  const pluginManager = createPluginLifecycleManager({
    env,
    dispatcher: options.pluginOptions?.dispatcher,
    dispatcherOptions: options.pluginOptions?.dispatcherOptions,
    profilePolicy: buildProfilePluginPolicy("default"),
    vaultPolicy: buildVaultPluginPolicy(activeVaultManifest),
    offlineMode: options.pluginOptions?.offlineMode ?? true,
    startupTimeoutMs: options.pluginOptions?.startupTimeoutMs,
    runtimeBindings: options.pluginOptions?.runtimeBindings,
    onHandshake: options.pluginOptions?.onHandshake,
    nowIso,
  });

  const ensurePluginMotionBridge = (): PluginMotionNodeExecutorBridge => {
    if (pluginMotionBridge === null) {
      pluginMotionBridge = createPluginMotionNodeExecutorBridge({
        manager: pluginManager,
      });
    }
    return pluginMotionBridge;
  };

  let pluginReconcileContextKey: string | null = null;

  const ensurePluginsReconciled = async (
    profileId = "default",
  ): Promise<void> => {
    const contextKey = `${profileId}::${activeVaultManifest?.id ?? "__none__"}`;
    const nextProfilePolicy = buildProfilePluginPolicy(profileId);
    const nextVaultPolicy = buildVaultPluginPolicy(activeVaultManifest);

    if (pluginReconcileContextKey !== contextKey) {
      pluginReconcileContextKey = contextKey;
      try {
        await pluginManager.updateProfilePolicy(nextProfilePolicy);
        if (nextVaultPolicy !== undefined) {
          await pluginManager.switchVault(nextVaultPolicy);
        }
      } catch {
        // Per-plugin faults are isolated inside PluginLifecycleManager.
      }
      return;
    }

    // Reconcile any newly discovered plugins on disk without restarting already-evaluated plugins.
    const scan = pluginManager.getRegistry().scanInstalledPlugins();
    for (const record of scan.installed) {
      if (pluginManager.getPluginStatus(record.pluginId) === undefined) {
        try {
          await pluginManager.reloadPlugin(record.pluginId);
        } catch {
          // Fault-isolated per plugin.
        }
      }
    }
  };

  const buildPluginIngestorHook = (
    vaultId?: string,
  ): ReconcilePluginIngestorHook | undefined => {
    const catalog = pluginManager.getActiveContributions();
    if (catalog.ingestors.length === 0) {
      return undefined;
    }
    return async ({
      sourceRefId,
      relativePath,
      mediaType,
      rawBytes,
      textContent,
    }) => {
      const extension = extname(relativePath);
      const matches = pluginManager.findIngestorsForFile(
        { extension, mediaType },
        { sourceRefId },
      );
      if (matches.length === 0) {
        return [];
      }
      const selected = matches[0]!;
      const isTextLike =
        mediaType.startsWith("text/") ||
        mediaType === "application/json" ||
        mediaType.endsWith("+json") ||
        mediaType.endsWith("+xml");
      const sourceId = `${sourceRefId}:${relativePath}`;
      const content = textContent ?? Buffer.from(rawBytes).toString("utf8");
      try {
        return await pluginManager.runIngestor(selected.pluginId, {
          sourceId,
          mediaType,
          content,
          ...(!isTextLike && rawBytes.length > 0
            ? { contentBase64: Buffer.from(rawBytes).toString("base64") }
            : {}),
          ...(vaultId !== undefined ? { vaultId } : {}),
          sourceRefId,
          ingestorId: selected.ingestor.id,
        });
      } catch {
        return [];
      }
    };
  };

  const agentRunner =
    options.agentRunner ??
    createAgentSessionRunner({
      env,
      store,
      nowIso,
      ptyManager,
      pluginManager,
      getActiveVault: () =>
        activeVaultManifest !== null
          ? { manifest: activeVaultManifest, manifestPath: activeVaultPath }
          : null,
      getActiveProfile: () => store.readProfile("default"),
      fetchFn: credentialAwareFetch,
      getWorkflowRuntime: () => ensureWorkflowRuntime(),
      workflowCapabilities: options.workflowCapabilities ?? [
        "vault.read",
        "vault.write",
        "qcce.query",
        "canvas.write",
        "agent",
        "agent.acp",
        "llm",
        "mcp.tool",
        "plugin.tool",
      ],
      ...(options.workflowHostBudgetCaps !== undefined
        ? { workflowHostBudgetCaps: options.workflowHostBudgetCaps }
        : {}),
      ...(options.selectedWorkflowIds !== undefined
        ? { selectedWorkflowIds: options.selectedWorkflowIds }
        : {}),
      reconcileVaultForAgent: async ({ vault, targetedManifest }) => {
        await ensurePluginsReconciled("default");
        const vaultBaseDir =
          vault.manifestPath !== null
            ? dirname(vault.manifestPath)
            : dirname(store.resolveVaultManifestPath(vault.manifest.id));
        const pluginIngestorHook = buildPluginIngestorHook(vault.manifest.id);
        const selfWriteEntries: Array<{ filePath: string; sha256: string }> =
          [];
        const reconcileResult = await withVaultResources(
          vault.manifest.id,
          env,
          nowIso,
          async ({ database, ledger }) => {
            const res = await reconcileVaultWithPlugins({
              manifest: targetedManifest,
              database,
              ledger,
              vaultBaseDir,
              env,
              nowIso,
              ...(pluginIngestorHook !== undefined
                ? { pluginIngestor: pluginIngestorHook }
                : {}),
            });
            const mounts = resolveVaultMounts({
              manifest: targetedManifest,
              vaultBaseDir,
              env,
            });
            const rootBySourceId = new Map<string, string>();
            for (const src of mounts.sources) {
              if (src.state === "resolved" && src.resolvedPath !== undefined) {
                rootBySourceId.set(src.sourceRefId, src.resolvedPath);
              }
            }
            for (const item of res.changes) {
              if (item.action === "unchanged" || item.action === "retracted") {
                continue;
              }
              const rootDir = rootBySourceId.get(item.sourceRefId);
              if (rootDir === undefined) {
                continue;
              }
              const locator = database.getLocatorByDocId(item.docId);
              if (locator !== undefined) {
                selfWriteEntries.push({
                  filePath: join(rootDir, item.relativePath),
                  sha256: locator.contentSha256,
                });
              }
            }
            return res;
          },
        );
        for (const entry of selfWriteEntries) {
          watcherManager.recordSelfWrite(entry.filePath, entry.sha256);
        }
        const changedItems = reconcileResult.changes.filter(
          (c) => c.action !== "unchanged",
        );
        if (
          !hostDisposed &&
          activeVaultManifest?.id === vault.manifest.id &&
          changedItems.length > 0
        ) {
          const ts = nowIso ? nowIso() : new Date().toISOString();
          const timestampMs = Date.parse(ts) || Date.now();
          const eventPayload: VaultExternalChangeEvent = {
            vaultId: vault.manifest.id,
            events: changedItems.map((item) => ({
              sourceRefId: item.sourceRefId,
              canonicalPath: item.relativePath,
              action:
                item.action === "added" || item.action === "restored"
                  ? "added"
                  : item.action === "retracted"
                    ? "removed"
                    : "modified",
              osFileId: null,
              firstTimestampMs: timestampMs,
              lastTimestampMs: timestampMs,
            })),
            affectedSourceRefIds: [
              ...new Set(changedItems.map((c) => c.sourceRefId)),
            ],
            reconcile: reconcileResult,
            timestamp: ts,
          };
          pushToWebContents(
            IPC_EVENT_CHANNELS.vaultExternalChange,
            eventPayload,
          );
        }
        return reconcileResult;
      },
      ...options.agentRunnerOptions,
    });

  const mapSnapshotToActivationStatus = (
    snapshot: ManagedPluginStatusSnapshot,
  ): PluginActivationStatus => {
    switch (snapshot.state) {
      case "active":
        return "active";
      case "disabled":
        return "disabled";
      case "pending-consent":
        return snapshot.pendingConsent?.reason === "capability-escalation"
          ? "escalation_paused"
          : "consent_required";
      case "error":
        return "error";
    }
  };

  const buildPluginListItem = (
    snapshot: ManagedPluginStatusSnapshot,
    record?: InstalledPluginRecord,
  ): PluginListItem => {
    const requestedCapabilities =
      record?.manifest.capabilities ??
      snapshot.pendingConsent?.requestedCapabilities ??
      [];
    const grants = snapshot.effectivePolicy?.grants ?? {};
    const grantedCapabilities = requestedCapabilities.filter(
      (cap) => Object.hasOwn(grants, cap) && grants[cap] === "allow",
    );
    const consentSummary =
      snapshot.pendingConsent?.plainLanguageSummary ??
      requestedCapabilities.map((cap) => ({
        capability: cap,
        description: describeCapabilityPlainLanguage(
          cap,
          record?.manifest.networkAllow,
        ),
        isNew: false,
      }));
    const capabilityDiff: PluginCapabilityDiff | undefined =
      snapshot.pendingConsent !== undefined
        ? {
            reason: snapshot.pendingConsent.reason ?? "initial-consent",
            previouslyApprovedCapabilities:
              snapshot.pendingConsent.previouslyApprovedCapabilities,
            newCapabilities: snapshot.pendingConsent.newCapabilities,
            requestedCapabilities:
              snapshot.pendingConsent.requestedCapabilities,
          }
        : undefined;
    const status = mapSnapshotToActivationStatus(snapshot);
    const enabled =
      status === "active"
        ? true
        : status === "disabled" || status === "consent_required"
          ? false
          : (snapshot.effectivePolicy?.profileEnabled ?? false);

    return {
      pluginId: snapshot.pluginId,
      name: record?.manifest.name ?? snapshot.pluginId,
      version: snapshot.version,
      runtime: snapshot.runtime,
      license: record?.manifest.license ?? "UNKNOWN",
      bundleSha256: record?.lockRecord.bundleSha256 ?? "",
      manifestSha256: record?.lockRecord.manifestSha256 ?? "",
      trustLevel: record?.lockRecord.trustLevel ?? "local-unverified",
      enabled,
      status,
      lifecycleState: snapshot.state,
      runtimeHealth: snapshot.runtimeHealth,
      requestedCapabilities,
      grantedCapabilities,
      ...(record?.manifest.networkAllow !== undefined
        ? { networkAllow: record.manifest.networkAllow }
        : {}),
      consentSummary,
      ...(capabilityDiff !== undefined ? { capabilityDiff } : {}),
      ...(snapshot.effectivePolicy !== undefined
        ? { vaultEnabled: snapshot.effectivePolicy.vaultEnabled }
        : {}),
      ...(snapshot.activeVaultId !== undefined
        ? { activeVaultId: snapshot.activeVaultId }
        : {}),
      ...(snapshot.error !== undefined ? { error: snapshot.error } : {}),
      updatedAt: snapshot.updatedAt,
    };
  };

  const buildPluginActionResult = (
    snapshot: ManagedPluginStatusSnapshot,
    record?: InstalledPluginRecord,
  ): PluginEnableResult => {
    const item = buildPluginListItem(snapshot, record);
    return {
      pluginId: item.pluginId,
      status: item.status,
      ...(item.consentSummary.length > 0 ||
      item.status === "consent_required" ||
      item.status === "escalation_paused"
        ? { consentSummary: item.consentSummary }
        : {}),
      ...(item.capabilityDiff !== undefined
        ? { capabilityDiff: item.capabilityDiff }
        : {}),
      ...(item.error !== undefined ? { error: item.error } : {}),
      plugin: item,
    };
  };

  const persistPluginPolicyToStore = (
    profileId: string,
    persistVaultOverrides = false,
  ): void => {
    const currentPolicy = pluginManager.getProfilePolicy();
    const existing = readSafeProfileForPlugins(profileId);
    const baseProfile =
      existing ??
      createDefaultProfile({
        locale: "en",
        theme: "system",
      });
    const nextProfile = normalizeProfileConfig({
      ...baseProfile,
      id: profileId,
      globalPluginsEnabled: currentPolicy.globalPluginsEnabled,
      plugins: currentPolicy.plugins,
    });
    store.saveProfile(nextProfile);

    if (persistVaultOverrides && activeVaultManifest !== null) {
      const vaultPolicy = pluginManager.getVaultPolicy();
      if (
        vaultPolicy !== undefined &&
        vaultPolicy.vaultId === activeVaultManifest.id
      ) {
        const nextOverrides =
          Object.keys(vaultPolicy.overrides).length > 0
            ? vaultPolicy.overrides
            : undefined;
        const nextManifest: VaultManifest = {
          ...activeVaultManifest,
          ...(nextOverrides !== undefined
            ? { pluginOverrides: nextOverrides }
            : {}),
        };
        if (nextOverrides === undefined && "pluginOverrides" in nextManifest) {
          delete (nextManifest as { pluginOverrides?: unknown })
            .pluginOverrides;
        }
        activeVaultManifest = nextManifest;
        store.saveVaultManifest(nextManifest, activeVaultPath ?? undefined);
      }
    }
  };

  const pushToWebContents = (channel: string, payload: unknown): void => {
    if (
      attachedWebContents === null ||
      attachedWebContents.isDestroyed?.() === true
    ) {
      return;
    }
    attachedWebContents.send(channel, payload);
  };

  const resolveManifestBaseDirForVault = (manifest: VaultManifest): string =>
    activeVaultManifest !== null &&
    activeVaultManifest.id === manifest.id &&
    activeVaultPath !== null
      ? dirname(activeVaultPath)
      : dirname(store.resolveVaultManifestPath(manifest.id));

  const resolveAnnotationsDirForManifest = (manifest: VaultManifest): string =>
    resolveVaultAnnotationsDir({
      vaultId: manifest.id,
      vaultBaseDir: resolveManifestBaseDirForVault(manifest),
      env,
    });

  const buildVaultMountStatusReport = (
    manifest: VaultManifest,
    vaultBaseDir: string = resolveManifestBaseDirForVault(manifest),
  ): VaultMountStatusReport => {
    const report = resolveVaultMounts({
      manifest,
      vaultBaseDir,
      env,
    });
    const unresolvedSources = report.sources.filter(
      (item) => item.state === "unmapped" || item.state === "missing_on_disk",
    );
    const offlineSources = report.sources.filter(
      (item) => item.state === "offline_on_device",
    );
    return {
      ...report,
      unresolvedCount: unresolvedSources.length,
      unresolvedSources,
      offlineSources,
    };
  };

  const watcherManager = new SourceRefWatcherManager({
    debounceMs: options.watcherOptions?.debounceMs,
    maxBatchMs: options.watcherOptions?.maxBatchMs,
    coalesceWindowMs: options.watcherOptions?.coalesceWindowMs,
    maxWatchedFiles: options.watcherOptions?.maxWatchedFiles,
    selfWriteTtlMs: options.watcherOptions?.selfWriteTtlMs,
    fsWatchFactory: options.watcherOptions?.fsWatchFactory,
    nowMs: options.watcherOptions?.nowMs,
    reconcileRunner: async (manifest) => {
      if (hostDisposed || activeVaultManifest?.id !== manifest.id) {
        return {
          vaultId: manifest.id,
          dryRun: false,
          offlineSourceIds: [],
          changes: [],
          summary: {
            unchangedCount: 0,
            addedCount: 0,
            editedCount: 0,
            relocatedCount: 0,
            movedAndEditedCount: 0,
            sourceOfflineCount: 0,
            missingPendingCount: 0,
            retractedCount: 0,
            restoredCount: 0,
            skippedChunkTotal: 0,
            kvcsCommitsAppended: 0,
            llmCallsSavedByRelocation: 0,
          },
        };
      }
      return await reconcileActiveVault(manifest);
    },
    onBatch: (batch) => {
      if (hostDisposed || activeVaultManifest?.id !== batch.vaultId) {
        return;
      }
      const eventPayload: VaultExternalChangeEvent = {
        vaultId: batch.vaultId,
        events: batch.events,
        affectedSourceRefIds: batch.affectedSourceRefIds,
        ...(batch.reconcile !== undefined
          ? { reconcile: batch.reconcile }
          : {}),
        timestamp: nowIso ? nowIso() : new Date().toISOString(),
      };
      pushToWebContents(IPC_EVENT_CHANNELS.vaultExternalChange, eventPayload);
    },
    onStatusChange: (statuses) => {
      if (hostDisposed || activeVaultManifest === null) {
        return;
      }
      const statusPayload: VaultWatcherStatusEvent = {
        vaultId: activeVaultManifest.id,
        statuses,
        timestamp: nowIso ? nowIso() : new Date().toISOString(),
      };
      pushToWebContents(IPC_EVENT_CHANNELS.vaultWatcherStatus, statusPayload);
    },
  });

  const syncActiveVaultWatchers = (): void => {
    if (hostDisposed || !watcherEnabled) {
      return;
    }
    if (activeVaultManifest === null) {
      watcherManager.close();
      return;
    }
    watcherManager.start(activeVaultManifest, {
      vaultBaseDir: resolveManifestBaseDirForVault(activeVaultManifest),
      env,
    });
  };

  const unsubscribePty = ptyManager.subscribe({
    onData: (event) => {
      pushToWebContents(IPC_EVENT_CHANNELS.ptyData, event);
    },
    onExit: (event) => {
      pushToWebContents(IPC_EVENT_CHANNELS.ptyExit, event);
    },
  });

  const unsubscribeAgent = agentRunner.subscribe((event) => {
    pushToWebContents(IPC_EVENT_CHANNELS.agentEvent, event);
  });

  async function ensureWorkflowRuntime(): Promise<WorkflowRuntime> {
    if (hostDisposed) {
      throw new IpcProtocolError(
        "INVALID_STATE",
        "Workflow runtime is unavailable after host disposal.",
      );
    }
    const attachWorkflowSubscription = (
      runtime: WorkflowRuntime,
    ): WorkflowRuntime => {
      if (unsubscribeWorkflowEvents === undefined) {
        unsubscribeWorkflowEvents = runtime.subscribe((event) => {
          pushToWebContents(IPC_EVENT_CHANNELS.workflowEvent, event);
        });
      }
      return runtime;
    };
    if (workflowRuntime !== null) {
      return attachWorkflowSubscription(workflowRuntime);
    }
    if (workflowRuntimePromise === null) {
      workflowRuntimePromise = (async () => {
        try {
          await ensurePluginsReconciled("default");
        } catch {
          // Plugin faults remain isolated; workflow runtime still starts.
        }
        const bridge = createPluginWorkflowNodeExecutorBridge({
          manager: pluginManager,
        });
        const pluginEntries = bridge.listActiveNodes();
        const host = createAgentWorkflowExecutionHost({
          env,
          getActiveVault: () =>
            activeVaultManifest !== null
              ? { manifest: activeVaultManifest, manifestPath: activeVaultPath }
              : null,
          getActiveProfile: () => readSafeProfileForPlugins("default"),
          getAgentRunner: () => agentRunner,
          pluginManager,
          pluginMotionBridge: ensurePluginMotionBridge(),
          fetchFn: credentialAwareFetch,
          hostScopedFetch,
          attachCredential: (input) => {
            if (
              input.credentialRef === undefined ||
              input.credentialRef.trim().length === 0
            ) {
              return undefined;
            }
            try {
              return credentialVault.createCredentialHandle(
                input.credentialRef.trim(),
                { profileId: input.profileId ?? "default" },
              );
            } catch {
              return undefined;
            }
          },
          isAirGapped: () =>
            readSafeProfileForPlugins("default")?.airGapped === true,
          ...(options.workflowApprovalHandler !== undefined
            ? { requestApproval: options.workflowApprovalHandler }
            : {}),
        });
        pluginWorkflowBridge = bridge;
        const triggerCapabilities = [
          "vault.read",
          "vault.write",
          "qcce.query",
          "canvas.write",
          "agent",
          "agent.acp",
          "llm",
          "mcp.tool",
          "plugin.tool",
          "network.outbound",
          "process.spawn",
          "ui.panel",
        ];
        let createdTriggerRuntime: WorkflowRuntime | null = null;
        let triggerService: ReturnType<
          typeof createWorkflowToolService
        > | null = null;
        let triggerRunDelegate: WorkflowTriggerRunDelegate | null = null;
        const resolveTriggerSourceRoots =
          (): readonly WorkflowTriggerSourceRoot[] => {
            if (activeVaultManifest === null) {
              return [];
            }
            const manifest = activeVaultManifest;
            const vaultBaseDir = resolveManifestBaseDirForVault(manifest);
            const mounts = resolveVaultMounts({
              manifest,
              vaultBaseDir,
              env,
            });
            const byId = new Map(
              manifest.sources.map((entry) => [entry.id, entry]),
            );
            const roots: WorkflowTriggerSourceRoot[] = [];
            for (const mount of mounts.sources) {
              if (
                mount.state !== "resolved" ||
                mount.resolvedPath === undefined
              ) {
                continue;
              }
              const source = byId.get(mount.sourceRefId);
              if (source === undefined) {
                continue;
              }
              try {
                const stat = lstatSync(mount.resolvedPath);
                if (stat.isSymbolicLink() || !stat.isDirectory()) {
                  continue;
                }
              } catch {
                continue;
              }
              roots.push({
                sourceRefId: mount.sourceRefId,
                rootPath: mount.resolvedPath,
                ...(source.includeGlobs !== undefined
                  ? { includeGlobs: source.includeGlobs }
                  : {}),
                ...(source.excludeGlobs !== undefined
                  ? { excludeGlobs: source.excludeGlobs }
                  : {}),
              });
            }
            return roots;
          };
        const runtime = await createWorkflowRuntime({
          env,
          ...(nowIso !== undefined ? { nowIso } : {}),
          capabilities: triggerCapabilities,
          nodeTypes: createPluginWorkflowNodeRegistrations(
            pluginEntries,
            (request) => bridge.execute(request),
          ),
          host,
          triggers: {
            allowSchedule: true,
            allowFileWatch: true,
            allowWebhook: options.enableWorkflowWebhookTriggers !== false,
            allowNonLoopbackWebhook: false,
            isAirGapped: () =>
              readSafeProfileForPlugins("default")?.airGapped === true,
            sourceRoots: resolveTriggerSourceRoots,
            runDelegate: async (request) => {
              if (createdTriggerRuntime === null) {
                throw new WorkflowError(
                  "INVALID_STATE",
                  "Workflow runtime is not ready for trigger execution.",
                );
              }
              if (triggerService === null) {
                triggerService = createWorkflowToolService({
                  runtime: createdTriggerRuntime,
                  getVault: () =>
                    activeVaultManifest !== null
                      ? {
                          manifest: activeVaultManifest,
                          manifestPath: activeVaultPath,
                        }
                      : null,
                  env,
                  ...(options.workflowHostBudgetCaps !== undefined
                    ? { hostBudgetCaps: options.workflowHostBudgetCaps }
                    : {}),
                  capabilities: triggerCapabilities,
                  requireApprovalForSideEffects: true,
                  ...(options.workflowTriggerApprovalHandler !== undefined
                    ? {
                        requestApproval: options.workflowTriggerApprovalHandler,
                      }
                    : {}),
                });
                triggerRunDelegate =
                  createWorkflowToolTriggerDelegate(triggerService);
              }
              if (triggerRunDelegate === null) {
                throw new WorkflowError(
                  "INVALID_STATE",
                  "Workflow trigger delegate is not configured.",
                );
              }
              return await triggerRunDelegate(request);
            },
          },
        });
        createdTriggerRuntime = runtime;
        return runtime;
      })()
        .then((runtime) => {
          if (hostDisposed) {
            runtime.dispose();
            throw new IpcProtocolError(
              "INVALID_STATE",
              "Workflow runtime was disposed during host shutdown.",
            );
          }
          workflowRuntime = runtime;
          return attachWorkflowSubscription(runtime);
        })
        .catch((error: unknown) => {
          workflowRuntimePromise = null;
          throw error;
        });
    }
    return await workflowRuntimePromise;
  }

  const attachWebContents = (
    webContents: ElectronWebContentsLike | null,
  ): void => {
    attachedWebContents = webContents;
  };

  const setDialog = (dialog: ElectronDialogLike | null): void => {
    dialogProvider = dialog;
  };

  const setTrashItemFn = (fn: TrashItemFn | null): void => {
    trashItemProvider = fn;
  };

  const setOpenExternalFn = (fn: OpenExternalFn | null): void => {
    openExternalProvider = fn;
  };

  const setGpuStatusProvider = (
    provider: (() => GpuStatusSummary) | null,
  ): void => {
    gpuStatusProvider = provider;
  };

  const setMcpStatusProvider = (provider: McpStatusProvider | null): void => {
    mcpStatusProvider = provider;
  };

  const setFloatingWindowFactory = (
    factory: FloatingWindowFactory | null,
  ): void => {
    floatingWindowFactory = factory;
  };

  const setWindowControlResolver = (
    resolver: WindowControlResolver | null,
  ): void => {
    windowControlResolver = resolver;
  };

  const dispose = (): void => {
    hostDisposed = true;
    attachedWebContents = null;
    watcherManager.close();
    unsubscribeAgent();
    void agentRunner.disposeAll().catch(() => {});
    unsubscribePty();
    ptyManager.disposeAll();
    unsubscribeWorkflowEvents?.();
    unsubscribeWorkflowEvents = undefined;
    if (workflowRuntime !== null) {
      workflowRuntime.dispose();
      workflowRuntime = null;
    }
    pluginWorkflowBridge?.dispose();
    pluginWorkflowBridge = null;
    pluginMotionBridge?.dispose();
    pluginMotionBridge = null;
    const pendingRuntime = workflowRuntimePromise;
    workflowRuntimePromise = null;
    if (pendingRuntime !== null) {
      void pendingRuntime
        .then((runtime) => {
          if (runtime !== workflowRuntime) {
            runtime.dispose();
          }
        })
        .catch(() => undefined);
    }
    void pluginManager.dispose();
  };

  const activeVaultRestoreAttemptedProfiles = new Set<string>();
  const vaultRestoreFailureByProfile = new Map<string, VaultRestoreResult>();

  const persistActiveVaultSelection = (
    profileId: string,
    manifest: VaultManifest | null,
    manifestPath: string | null,
  ): void => {
    try {
      const existing = readSafeProfileForPlugins(profileId);
      if (existing === null) {
        return;
      }
      let nextActiveVaultPath: string | undefined;
      if (manifest !== null) {
        const canonicalizeSafeManifestPath = (
          candidatePath: string,
        ): string => {
          const canonicalPath = canonicalizeManifestPath(candidatePath);
          const lower = canonicalPath.toLowerCase();
          return lower.endsWith(".vault.jsonc") || lower.endsWith(".jsonc")
            ? canonicalPath
            : resolve(candidatePath);
        };
        if (manifestPath !== null && manifestPath.trim().length > 0) {
          nextActiveVaultPath = canonicalizeSafeManifestPath(manifestPath);
        } else {
          try {
            const resolved = store.resolveVaultManifestPath(manifest.id);
            if (existsSync(resolved)) {
              nextActiveVaultPath = canonicalizeSafeManifestPath(resolved);
            }
          } catch {
            nextActiveVaultPath = undefined;
          }
        }
      }
      const nextRecentVaultIds =
        manifest === null
          ? [...existing.recentVaultIds]
          : [
              manifest.id,
              ...existing.recentVaultIds.filter((id) => id !== manifest.id),
            ].slice(0, 64);
      const activeUnchanged =
        existing.activeVaultId === manifest?.id &&
        existing.activeVaultPath === nextActiveVaultPath;
      const recentUnchanged =
        existing.recentVaultIds.length === nextRecentVaultIds.length &&
        existing.recentVaultIds.every(
          (id, index) => id === nextRecentVaultIds[index],
        );
      if (activeUnchanged && recentUnchanged) {
        return;
      }
      store.saveProfile(
        normalizeProfileConfig({
          ...existing,
          activeVaultId: manifest?.id,
          activeVaultPath: nextActiveVaultPath,
          recentVaultIds: nextRecentVaultIds,
        }),
      );
    } catch {
      // Active Vault persistence is best effort and must never break IPC.
    }
  };

  const clearPersistedActiveVaultSelection = (profileId: string): void => {
    persistActiveVaultSelection(profileId, null, null);
  };

  const applyActiveVaultState = (
    manifest: VaultManifest | null,
    manifestPath: string | null,
    syncWatchers: boolean,
  ): void => {
    if (
      activeVaultManifest !== null &&
      activeVaultManifest.id !== manifest?.id
    ) {
      void agentRunner.disposeVault(activeVaultManifest.id).catch(() => {});
    }
    activeVaultManifest = manifest;
    activeVaultPath = manifestPath;
    pluginReconcileContextKey = null;
    if (syncWatchers) {
      syncActiveVaultWatchers();
    }
  };

  const setActiveVault = (
    manifest: VaultManifest | null,
    manifestPath: string | null = null,
    syncWatchers = true,
  ): void => {
    applyActiveVaultState(manifest, manifestPath, syncWatchers);
    if (manifest !== null) {
      vaultRestoreFailureByProfile.delete("default");
    }
    persistActiveVaultSelection("default", manifest, manifestPath);
  };

  const tryOpenRestoreCandidate = (
    reference: string,
    savedVaultId: string | undefined,
  ):
    | {
        readonly ok: true;
        readonly opened: {
          readonly manifest: VaultManifest;
          readonly manifestPath: string;
        };
      }
    | {
        readonly ok: false;
        readonly reason: VaultRestoreFailureReason;
        readonly manifestPath?: string;
      } => {
    let manifestPath: string;
    try {
      manifestPath = store.resolveVaultManifestPath(reference);
    } catch {
      return { ok: false, reason: "manifest_invalid" };
    }
    if (!existsSync(manifestPath)) {
      return { ok: false, reason: "manifest_missing", manifestPath };
    }
    let opened: {
      readonly manifest: VaultManifest;
      readonly manifestPath: string;
    };
    try {
      opened = store.openVaultManifest(manifestPath);
    } catch (error: unknown) {
      return {
        ok: false,
        reason: classifyVaultRestoreError(error),
        manifestPath,
      };
    }
    if (savedVaultId !== undefined && opened.manifest.id !== savedVaultId) {
      return {
        ok: false,
        reason: "manifest_id_mismatch",
        manifestPath: opened.manifestPath,
      };
    }
    return { ok: true, opened };
  };

  const restorePersistedActiveVault = (
    profileId: string,
    profile: ProfileConfig | null,
  ): VaultRestoreResult | undefined => {
    if (profile === null) {
      return undefined;
    }
    const savedVaultId = profile.activeVaultId;
    const savedVaultPath = profile.activeVaultPath;
    if (savedVaultId === undefined && savedVaultPath === undefined) {
      return undefined;
    }

    const candidates: string[] = [];
    if (savedVaultPath !== undefined) {
      candidates.push(savedVaultPath);
    }
    if (savedVaultId !== undefined) {
      try {
        const idPath = store.resolveVaultManifestPath(savedVaultId);
        if (!candidates.some((candidate) => candidate === idPath)) {
          candidates.push(idPath);
        }
      } catch {
        // Invalid saved identifiers are handled as a restore failure below.
      }
    }

    let failureReason: VaultRestoreFailureReason = "manifest_invalid";
    let failureManifestPath = savedVaultPath;
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index]!;
      const result = tryOpenRestoreCandidate(candidate, savedVaultId);
      if (result.ok) {
        const { manifest, manifestPath } = result.opened;
        applyActiveVaultState(manifest, manifestPath, true);
        persistActiveVaultSelection(profileId, manifest, manifestPath);
        vaultRestoreFailureByProfile.delete(profileId);
        return {
          attempted: true,
          restored: true,
          vaultId: manifest.id,
          manifestPath,
        };
      }
      failureReason = result.reason;
      if (result.manifestPath !== undefined) {
        failureManifestPath = result.manifestPath;
      }
      const canFallbackToSavedId =
        index === 0 &&
        candidates.length > 1 &&
        result.reason === "manifest_missing";
      if (!canFallbackToSavedId) {
        break;
      }
    }

    clearPersistedActiveVaultSelection(profileId);
    const failure: VaultRestoreResult = {
      attempted: true,
      restored: false,
      ...(savedVaultId !== undefined ? { vaultId: savedVaultId } : {}),
      ...(failureManifestPath !== undefined
        ? { manifestPath: failureManifestPath }
        : {}),
      failureReason,
    };
    vaultRestoreFailureByProfile.set(profileId, failure);
    return failure;
  };

  const resolveScopedVaultManifest = (
    vaultId: string,
    channel: string,
  ): VaultManifest => {
    if (activeVaultManifest !== null) {
      if (activeVaultManifest.id !== vaultId) {
        throw new IpcProtocolError(
          "VAULT_SCOPE_VIOLATION",
          `Requested Vault "${vaultId}" violates active Vault scope "${activeVaultManifest.id}".`,
          channel,
        );
      }
      return activeVaultManifest;
    }

    const manifestPath = store.resolveVaultManifestPath(vaultId);
    if (!existsSync(manifestPath)) {
      throw new IpcProtocolError(
        "VAULT_NOT_FOUND",
        `Vault "${vaultId}" does not exist at ${manifestPath}.`,
        channel,
      );
    }

    try {
      return store.openVaultManifest(manifestPath).manifest;
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new IpcProtocolError("VAULT_MANIFEST_INVALID", msg, channel);
    }
  };

  const resolveActiveVaultAndRoots = (
    requestedVaultId: string | undefined,
    channel: string,
  ): {
    readonly manifest: VaultManifest;
    readonly roots: readonly ScopedVaultRoot[];
  } => {
    let manifest: VaultManifest;
    if (activeVaultManifest !== null) {
      if (
        requestedVaultId !== undefined &&
        requestedVaultId !== activeVaultManifest.id
      ) {
        throw new IpcProtocolError(
          "VAULT_SCOPE_VIOLATION",
          `Requested Vault "${requestedVaultId}" violates active Vault scope "${activeVaultManifest.id}".`,
          channel,
        );
      }
      manifest = activeVaultManifest;
    } else if (requestedVaultId !== undefined) {
      manifest = resolveScopedVaultManifest(requestedVaultId, channel);
    } else {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        "No active Vault is open for scoped disk access.",
        channel,
      );
    }

    const vaultBaseDir =
      activeVaultManifest !== null &&
      activeVaultManifest.id === manifest.id &&
      activeVaultPath !== null
        ? dirname(activeVaultPath)
        : dirname(store.resolveVaultManifestPath(manifest.id));
    const mountReport = resolveVaultMounts({
      manifest,
      vaultBaseDir,
      env,
    });
    const sourceById = new Map(manifest.sources.map((src) => [src.id, src]));
    const roots: ScopedVaultRoot[] = [];
    for (const mount of mountReport.sources) {
      if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
        continue;
      }
      const src = sourceById.get(mount.sourceRefId);
      if (src === undefined || !existsSync(mount.resolvedPath)) {
        continue;
      }
      const stat = lstatSync(mount.resolvedPath);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        continue;
      }
      roots.push({
        sourceRef: src,
        rawDir: mount.resolvedPath,
        canonicalRoot: realpathSync(mount.resolvedPath),
      });
    }

    return { manifest, roots };
  };

  const assertExistingNoteInsideVault = (
    filePath: string,
    roots: readonly ScopedVaultRoot[],
    channel: string,
  ): { readonly canonicalPath: string; readonly root: ScopedVaultRoot } => {
    if (!existsSync(filePath)) {
      throw new IpcProtocolError(
        "FILE_NOT_FOUND",
        `Note file does not exist: ${filePath}`,
        channel,
      );
    }
    const stat = lstatSync(filePath);
    if (stat.isSymbolicLink()) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `Symbolic link note targets are outside Vault scope: ${filePath}`,
        channel,
      );
    }
    if (!stat.isFile()) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Target path is not a regular file: ${filePath}`,
        channel,
      );
    }

    const realTarget = realpathSync(filePath);
    for (const root of roots) {
      if (
        isInsideCanonicalRoot(realTarget, root.canonicalRoot, false) &&
        !hasSymlinkBetween(root.canonicalRoot, realTarget)
      ) {
        return { canonicalPath: realTarget, root };
      }
    }

    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `Path "${filePath}" resides outside active Vault SourceRef roots.`,
      channel,
    );
  };

  const resolveWritablePathInsideVault = (
    targetPath: string,
    roots: readonly ScopedVaultRoot[],
    channel: string,
    allowRootEqual = false,
  ): { readonly canonicalPath: string; readonly root: ScopedVaultRoot } => {
    const resolvedTarget = resolve(targetPath);

    if (existsSync(resolvedTarget)) {
      const existingStat = lstatSync(resolvedTarget);
      if (existingStat.isSymbolicLink()) {
        throw new IpcProtocolError(
          "VAULT_SCOPE_VIOLATION",
          `Symbolic link target is forbidden inside Vault scope: ${targetPath}`,
          channel,
        );
      }
      const realExisting = realpathSync(resolvedTarget);
      for (const root of roots) {
        const inRoot = isInsideCanonicalRoot(
          realExisting,
          root.canonicalRoot,
          allowRootEqual,
        );
        if (inRoot && !hasSymlinkBetween(root.canonicalRoot, realExisting)) {
          return { canonicalPath: realExisting, root };
        }
      }
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `Target path "${targetPath}" resides outside active Vault SourceRef roots.`,
        channel,
      );
    }

    let cursor = resolvedTarget;
    const missingSegments: string[] = [];
    while (!existsSync(cursor)) {
      const parent = resolve(cursor, "..");
      if (parent === cursor) {
        throw new IpcProtocolError(
          "VAULT_SCOPE_VIOLATION",
          `No existing ancestor directory for "${targetPath}".`,
          channel,
        );
      }
      missingSegments.unshift(relative(parent, cursor));
      cursor = parent;
    }

    const ancestorStat = lstatSync(cursor);
    if (ancestorStat.isSymbolicLink() || !ancestorStat.isDirectory()) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `Unsafe ancestor directory for "${targetPath}".`,
        channel,
      );
    }

    const canonicalAncestor = realpathSync(cursor);
    const canonicalTarget =
      missingSegments.length > 0
        ? join(canonicalAncestor, ...missingSegments)
        : canonicalAncestor;

    for (const root of roots) {
      const inRoot = isInsideCanonicalRoot(
        canonicalTarget,
        root.canonicalRoot,
        allowRootEqual,
      );
      if (inRoot && !hasSymlinkBetween(root.canonicalRoot, canonicalAncestor)) {
        return { canonicalPath: canonicalTarget, root };
      }
    }

    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `Target path "${targetPath}" resides outside active Vault SourceRef roots.`,
      channel,
    );
  };

  const reconcileActiveVault = async (
    manifest: VaultManifest,
  ): Promise<ReconcileVaultResult> => {
    await ensurePluginsReconciled("default");
    const vaultBaseDir =
      activeVaultManifest !== null &&
      activeVaultManifest.id === manifest.id &&
      activeVaultPath !== null
        ? dirname(activeVaultPath)
        : dirname(store.resolveVaultManifestPath(manifest.id));
    const pluginIngestorHook = buildPluginIngestorHook(manifest.id);
    return withVaultResources(
      manifest.id,
      env,
      nowIso,
      ({ database, ledger }) =>
        reconcileVaultWithPlugins({
          manifest,
          database,
          ledger,
          vaultBaseDir,
          env,
          nowIso,
          ...(pluginIngestorHook !== undefined
            ? { pluginIngestor: pluginIngestorHook }
            : {}),
        }),
    );
  };

  const handlePathsResolve = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): PathsResolveResult => {
    validatePathsResolveRequest(payload);
    return {
      paths: store.resolvePaths(),
      isFirstLaunch: store.isFirstLaunch(),
    };
  };

  const handleOnboardingComplete = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<CompleteOnboardingDiskResult> => {
    const req = validateOnboardingCompleteRequest(payload);
    const result = store.completeOnboarding(req);
    if (result.quickstartVault !== null) {
      setActiveVault(result.quickstartVault, result.quickstartVaultFile, false);
      const firstSource = result.quickstartVault.sources[0];
      if (firstSource !== undefined) {
        const rootDir = resolveVaultRootUri(
          firstSource.rootUri,
          env,
          result.paths,
        );
        seedQuickstartNotesIfEmpty(rootDir);
        await reconcileActiveVault(result.quickstartVault);
      }
      syncActiveVaultWatchers();
      await ensurePluginsReconciled("default");
    }
    return result;
  };

  const handleVaultOpen = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultOpenResult> => {
    const channel = IPC_CHANNELS.vaultOpen;
    const req = validateVaultOpenRequest(payload);
    const manifestPath = store.resolveVaultManifestPath(req.vaultIdOrPath);
    if (!existsSync(manifestPath)) {
      throw new IpcProtocolError(
        "VAULT_NOT_FOUND",
        `Vault manifest not found at ${manifestPath}.`,
        channel,
      );
    }

    let opened: VaultOpenResult;
    try {
      opened = store.openVaultManifest(manifestPath);
    } catch (error: unknown) {
      if (error instanceof IpcProtocolError) {
        throw error;
      }
      const msg = error instanceof Error ? error.message : String(error);
      throw new IpcProtocolError("VAULT_MANIFEST_INVALID", msg, channel);
    }
    setActiveVault(opened.manifest, opened.manifestPath);
    await ensurePluginsReconciled("default");
    const mountReport = buildVaultMountStatusReport(
      opened.manifest,
      dirname(opened.manifestPath),
    );
    return {
      ...opened,
      mountReport,
    };
  };

  const handleVaultCreateQuickstart = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultOpenResult> => {
    const channel = IPC_CHANNELS.vaultCreateQuickstart;
    const req = validateQuickstartVaultRequest(payload);
    const manifest = createQuickstartVaultManifest(
      req.name ?? "Quickstart Vault",
      req.rootUri ?? "$KVERIA_VAULT_PATH/quickstart",
      req.createdAt,
    );
    const validation = validateVaultManifest(manifest);
    if (!validation.valid) {
      throw new IpcProtocolError(
        "VAULT_MANIFEST_INVALID",
        validation.errors.join("; "),
        channel,
      );
    }
    const manifestPath = store.saveVaultManifest(manifest);
    setActiveVault(manifest, manifestPath, false);

    if (req.seedIfEmpty === true) {
      const firstSource = manifest.sources[0];
      if (firstSource !== undefined) {
        const paths = store.resolvePaths();
        const rootDir = resolveVaultRootUri(firstSource.rootUri, env, paths);
        seedQuickstartNotesIfEmpty(rootDir);
        await reconcileActiveVault(manifest);
      }
    }
    syncActiveVaultWatchers();
    await ensurePluginsReconciled("default");

    return {
      manifest,
      manifestPath,
    };
  };

  const handleVaultCreateVault = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultCreateResult> => {
    const channel = IPC_CHANNELS.vaultCreateVault;
    const req = validateVaultCreateRequest(payload);
    const paths = store.resolvePaths();

    const vaultId = req.id ?? slugifyVaultName(req.name);
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(vaultId)) {
      throw new IpcProtocolError(
        "INVALID_IDENTIFIER",
        `Derived vault id "${vaultId}" is invalid.`,
        channel,
      );
    }

    const createdAt =
      req.createdAt ?? (nowIso ? nowIso() : new Date().toISOString());
    const newFilePlacement = req.newFilePlacement ?? "active-folder";
    let manifest: VaultManifest;
    let manifestPath: string;
    let canonicalRootDir: string;

    if (req.rootPath !== undefined) {
      const rootUri = resolve(req.rootPath);
      const resolvedRootDir = resolveVaultRootUri(rootUri, env, paths);
      if (existsSync(resolvedRootDir)) {
        const stat = lstatSync(resolvedRootDir);
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
          throw new IpcProtocolError(
            "VAULT_SCOPE_VIOLATION",
            `Vault root directory must be a non-symlink directory: ${resolvedRootDir}`,
            channel,
          );
        }
      } else {
        mkdirSync(resolvedRootDir, { recursive: true });
      }
      canonicalRootDir = realpathSync(resolvedRootDir);
      manifest = {
        schemaVersion: 1,
        id: vaultId,
        name: req.name,
        createdAt,
        relocationHint: "prompt",
        defaultTargetSourceId: "notes",
        newFilePlacement,
        sources: [
          {
            id: "notes",
            label: "Notes",
            rootUri,
            includeGlobs: ["**/*.md", "**/*.txt"],
            excludeGlobs: ["**/.git/**", "**/node_modules/**"],
            access: "read-write",
          },
        ],
      };

      const validation = validateVaultManifest(manifest);
      if (!validation.valid) {
        throw new IpcProtocolError(
          "VAULT_MANIFEST_INVALID",
          validation.errors.join("; "),
          channel,
        );
      }
      manifestPath = store.saveVaultManifest(manifest);
    } else {
      const vaultBaseDir = join(paths.defaultVaultsDir, vaultId);
      if (existsSync(vaultBaseDir)) {
        const stat = lstatSync(vaultBaseDir);
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
          throw new IpcProtocolError(
            "VAULT_SCOPE_VIOLATION",
            `Vault directory must be a non-symlink directory: ${vaultBaseDir}`,
            channel,
          );
        }
      } else {
        mkdirSync(vaultBaseDir, { recursive: true });
      }
      const homeSource = createDefaultManagedVaultHomeSource();
      const draftManifest: VaultManifest = {
        schemaVersion: 1,
        id: vaultId,
        name: req.name,
        createdAt,
        relocationHint: "prompt",
        defaultTargetSourceId: homeSource.id,
        newFilePlacement,
        sources: [homeSource],
      };
      const validation = validateVaultManifest(draftManifest);
      if (!validation.valid) {
        throw new IpcProtocolError(
          "VAULT_MANIFEST_INVALID",
          validation.errors.join("; "),
          channel,
        );
      }

      let ensured;
      try {
        ensured = ensureManagedVaultHome({
          manifest: draftManifest,
          vaultBaseDir,
          env,
        });
      } catch (error: unknown) {
        throw mapVaultTargetErrorToIpc(error, channel);
      }
      manifest = ensured.manifest;
      canonicalRootDir = ensured.dirPath;
      const targetManifestPath = join(vaultBaseDir, `${vaultId}.vault.jsonc`);
      manifestPath = store.saveVaultManifest(manifest, targetManifestPath);
    }

    setActiveVault(manifest, manifestPath, false);

    const welcomeName = normalizeNoteFileName(
      req.initialNoteName ?? "welcome.md",
    );
    const initialNotePath = join(canonicalRootDir, welcomeName);
    if (!existsSync(initialNotePath)) {
      const initialContent =
        req.initialNoteContent ??
        `# ${req.name}\n\nCreated in Kveria local-first Vault.\n`;
      writeFileAtomicallyClean(initialNotePath, initialContent);
    }

    const reconcile = await reconcileActiveVault(manifest);
    syncActiveVaultWatchers();
    await ensurePluginsReconciled("default");
    return {
      manifest,
      manifestPath,
      rootDir: canonicalRootDir,
      initialNotePath,
      reconcile,
    };
  };

  const handleVaultReconcile = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<ReconcileVaultResult> => {
    const channel = IPC_CHANNELS.vaultReconcile;
    const req = validateVaultReconcileRequest(payload);
    const manifest = resolveScopedVaultManifest(req.vaultId, channel);
    const vaultBaseDir =
      activeVaultManifest !== null &&
      activeVaultManifest.id === manifest.id &&
      activeVaultPath !== null
        ? dirname(activeVaultPath)
        : dirname(store.resolveVaultManifestPath(manifest.id));

    if (req.dryRun !== true) {
      await ensurePluginsReconciled("default");
    }
    const pluginIngestorHook =
      req.dryRun === true ? undefined : buildPluginIngestorHook(manifest.id);

    return withVaultResources(
      req.vaultId,
      env,
      nowIso,
      ({ database, ledger }) =>
        reconcileVaultWithPlugins({
          manifest,
          database,
          ledger,
          vaultBaseDir,
          env,
          dryRun: req.dryRun,
          confirmMissing: req.confirmMissing,
          nowIso,
          ...(pluginIngestorHook !== undefined
            ? { pluginIngestor: pluginIngestorHook }
            : {}),
        }),
    );
  };

  const handleVaultRelocateSource = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): RelocateVaultSourceResult => {
    const channel = IPC_CHANNELS.vaultRelocateSource;
    const req = validateVaultRelocateSourceRequest(payload);
    const resolvedPath = store.resolveVaultManifestPath(req.vaultIdOrPath);
    if (!existsSync(resolvedPath)) {
      throw new IpcProtocolError(
        "VAULT_NOT_FOUND",
        `Vault manifest not found at ${resolvedPath}.`,
        channel,
      );
    }

    if (
      activeVaultManifest !== null &&
      activeVaultPath !== null &&
      canonicalizeManifestPath(resolvedPath) !==
        canonicalizeManifestPath(activeVaultPath)
    ) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `Manifest path "${resolvedPath}" violates active Vault scope "${activeVaultManifest.id}".`,
        channel,
      );
    }

    let currentManifest: VaultManifest;
    try {
      currentManifest = store.openVaultManifest(resolvedPath).manifest;
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new IpcProtocolError("VAULT_MANIFEST_INVALID", msg, channel);
    }

    if (
      activeVaultManifest !== null &&
      currentManifest.id !== activeVaultManifest.id
    ) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `Vault "${currentManifest.id}" violates active Vault scope "${activeVaultManifest.id}".`,
        channel,
      );
    }

    if (!currentManifest.sources.some((src) => src.id === req.sourceRefId)) {
      throw new IpcProtocolError(
        "SOURCE_NOT_FOUND",
        `SourceRef "${req.sourceRefId}" not found in Vault "${currentManifest.id}".`,
        channel,
      );
    }

    const result = store.relocateVaultSource(
      resolvedPath,
      req.sourceRefId,
      req.nextRootUri,
    );
    if (
      activeVaultManifest !== null &&
      result.manifest.id === activeVaultManifest.id
    ) {
      setActiveVault(result.manifest, result.manifestPath);
    }
    return result;
  };

  const handleVaultGetMountStatus = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultGetMountStatusResult => {
    const channel = IPC_CHANNELS.vaultGetMountStatus;
    const req = validateVaultGetMountStatusRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    return buildVaultMountStatusReport(manifest);
  };

  const handleVaultSetMountOverride = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultSetMountOverrideResult => {
    const channel = IPC_CHANNELS.vaultSetMountOverride;
    const req = validateVaultSetMountOverrideRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const vaultBaseDir = resolveManifestBaseDirForVault(manifest);

    if (!manifest.sources.some((src) => src.id === req.sourceRefId)) {
      throw new IpcProtocolError(
        "SOURCE_NOT_FOUND",
        `SourceRef "${req.sourceRefId}" not found in Vault "${manifest.id}".`,
        channel,
      );
    }

    if (req.clearOverride === true) {
      const cleared = clearVaultSourceMountOverride({
        vaultId: manifest.id,
        sourceRefId: req.sourceRefId,
        env,
      });
      if (
        activeVaultManifest !== null &&
        activeVaultManifest.id === manifest.id
      ) {
        syncActiveVaultWatchers();
      }
      const mountReport = buildVaultMountStatusReport(manifest, vaultBaseDir);
      return {
        vaultId: manifest.id,
        sourceRefId: req.sourceRefId,
        mountsFilePath: mountReport.mountsFilePath,
        cleared,
        mountReport,
      };
    }

    if (req.localRootUriOrPath !== undefined) {
      let resolvedDir: string;
      try {
        resolvedDir = resolveSourceRootUri(
          req.localRootUriOrPath,
          env,
          vaultBaseDir,
        );
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        throw new IpcProtocolError("VAULT_SCOPE_VIOLATION", msg, channel);
      }

      let dirStat: ReturnType<typeof lstatSync>;
      try {
        dirStat = lstatSync(resolvedDir);
      } catch {
        throw new IpcProtocolError(
          "SOURCE_NOT_FOUND",
          `Local mount directory does not exist: ${resolvedDir}`,
          channel,
        );
      }
      if (dirStat.isSymbolicLink()) {
        throw new IpcProtocolError(
          "VAULT_SCOPE_VIOLATION",
          `Symbolic link directories are rejected for Vault mount confinement: ${resolvedDir}`,
          channel,
        );
      }
      if (!dirStat.isDirectory()) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `Local mount target must be a directory: ${resolvedDir}`,
          channel,
        );
      }
    }

    const persisted = setVaultSourceMountOverride({
      vaultId: manifest.id,
      sourceRefId: req.sourceRefId,
      ...(req.localRootUriOrPath !== undefined
        ? { localRootUriOrPath: req.localRootUriOrPath }
        : {}),
      ...(req.offlineOnDevice !== undefined
        ? { offlineOnDevice: req.offlineOnDevice }
        : {}),
      env,
      nowIso,
    });

    if (
      activeVaultManifest !== null &&
      activeVaultManifest.id === manifest.id
    ) {
      syncActiveVaultWatchers();
    }

    const mountReport = buildVaultMountStatusReport(manifest, vaultBaseDir);
    return {
      vaultId: manifest.id,
      sourceRefId: req.sourceRefId,
      mountsFilePath: persisted.mountsFilePath,
      cleared: false,
      override: persisted.override,
      mountReport,
    };
  };

  const handleVaultAttachSource = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultAttachSourceResult> => {
    const channel = IPC_CHANNELS.vaultAttachSource;
    const req = validateVaultAttachSourceRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const paths = store.resolvePaths();
    const vaultBaseDir = resolveManifestBaseDirForVault(manifest);
    const manifestPath =
      activeVaultManifest !== null &&
      activeVaultManifest.id === manifest.id &&
      activeVaultPath !== null
        ? activeVaultPath
        : store.resolveVaultManifestPath(manifest.id);

    const trimmedRootUri = req.rootUri.trim();
    const resolvedDir = isAbsolute(trimmedRootUri)
      ? resolve(trimmedRootUri)
      : trimmedRootUri.startsWith("$") || trimmedRootUri.startsWith("file://")
        ? resolveVaultRootUri(trimmedRootUri, env, paths)
        : resolve(vaultBaseDir, trimmedRootUri);

    if (!existsSync(resolvedDir)) {
      throw new IpcProtocolError(
        "SOURCE_NOT_FOUND",
        `Folder does not exist on disk: ${trimmedRootUri}`,
        channel,
      );
    }
    const stat = lstatSync(resolvedDir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `Attached folder must be a non-symlink directory: ${trimmedRootUri}`,
        channel,
      );
    }

    const existingIds = new Set(manifest.sources.map((src) => src.id));
    let sourceId = req.sourceRefId;
    if (sourceId !== undefined) {
      if (existingIds.has(sourceId)) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `SourceRef "${sourceId}" already exists in Vault "${manifest.id}".`,
          channel,
        );
      }
    } else {
      const folderBase = basename(resolvedDir) || "external";
      const baseSlug = slugifyVaultName(folderBase) || "external";
      sourceId = baseSlug;
      let suffix = 2;
      while (existingIds.has(sourceId)) {
        sourceId = `${baseSlug}-${suffix}`;
        suffix += 1;
      }
    }

    const cleanLabel = req.label?.trim() || basename(resolvedDir) || sourceId;
    const newSource: SourceRef = {
      id: sourceId,
      label: cleanLabel,
      rootUri: trimmedRootUri,
      includeGlobs: req.includeGlobs ?? ["**/*"],
      excludeGlobs: req.excludeGlobs ?? ["**/.git/**", "**/node_modules/**"],
      access: req.access,
      respectGitignore: true,
    };

    const draftManifest: VaultManifest = {
      ...manifest,
      sources: [...manifest.sources, newSource],
    };
    const ensured = ensureManagedVaultHome({
      manifest: draftManifest,
      vaultBaseDir,
      env,
    });

    const validation = validateVaultManifest(ensured.manifest);
    if (!validation.valid) {
      throw new IpcProtocolError(
        "VAULT_MANIFEST_INVALID",
        validation.errors.join("; "),
        channel,
      );
    }

    store.saveVaultManifest(ensured.manifest, manifestPath);
    if (
      activeVaultManifest !== null &&
      ensured.manifest.id === activeVaultManifest.id
    ) {
      setActiveVault(ensured.manifest, manifestPath);
    }
    await reconcileActiveVault(ensured.manifest);

    return {
      manifest: ensured.manifest,
      manifestPath,
      source: newSource,
      ...(ensured.manifestUpdated ? { homeSourceCreated: true } : {}),
    };
  };

  const handleVaultDetachSource = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultDetachSourceResult> => {
    const channel = IPC_CHANNELS.vaultDetachSource;
    const req = validateVaultDetachSourceRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const manifestPath =
      activeVaultManifest !== null &&
      activeVaultManifest.id === manifest.id &&
      activeVaultPath !== null
        ? activeVaultPath
        : store.resolveVaultManifestPath(manifest.id);

    const targetSource = manifest.sources.find(
      (src) => src.id === req.sourceRefId,
    );
    if (targetSource === undefined) {
      throw new IpcProtocolError(
        "SOURCE_NOT_FOUND",
        `SourceRef "${req.sourceRefId}" is not declared in Vault "${manifest.id}".`,
        channel,
      );
    }
    if (manifest.sources.length <= 1) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Cannot detach the final remaining SourceRef "${req.sourceRefId}" from Vault "${manifest.id}".`,
        channel,
      );
    }

    const vaultBaseDir = resolveManifestBaseDirForVault(manifest);
    let detachedRootPath: string | undefined;
    try {
      detachedRootPath = resolveSourceRootUri(
        targetSource.rootUri,
        env,
        vaultBaseDir,
      );
    } catch {
      detachedRootPath = undefined;
    }

    const remainingSources = manifest.sources.filter(
      (src) => src.id !== req.sourceRefId,
    );
    const currentDefaultValid =
      manifest.defaultTargetSourceId !== undefined &&
      manifest.defaultTargetSourceId !== req.sourceRefId &&
      remainingSources.some(
        (src) =>
          src.id === manifest.defaultTargetSourceId &&
          getSourceRefAccess(src) === "read-write",
      );
    const fallbackDefaultId = currentDefaultValid
      ? manifest.defaultTargetSourceId
      : remainingSources.find((src) => getSourceRefAccess(src) === "read-write")
          ?.id;

    const restManifest = { ...manifest };
    delete (restManifest as { defaultTargetSourceId?: string })
      .defaultTargetSourceId;

    const nextManifest: VaultManifest = {
      ...restManifest,
      ...(fallbackDefaultId !== undefined
        ? { defaultTargetSourceId: fallbackDefaultId }
        : {}),
      sources: remainingSources,
    };

    const validation = validateVaultManifest(nextManifest);
    if (!validation.valid) {
      throw new IpcProtocolError(
        "VAULT_MANIFEST_INVALID",
        validation.errors.join("; "),
        channel,
      );
    }

    store.saveVaultManifest(nextManifest, manifestPath);
    if (
      activeVaultManifest !== null &&
      nextManifest.id === activeVaultManifest.id
    ) {
      setActiveVault(nextManifest, manifestPath, true);
    }
    await reconcileActiveVault(nextManifest);

    return {
      manifest: nextManifest,
      manifestPath,
      detachedSourceId: req.sourceRefId,
      ...(detachedRootPath !== undefined ? { detachedRootPath } : {}),
      remainingSourceCount: nextManifest.sources.length,
    };
  };

  const handleVaultUpdateSettings = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultUpdateSettingsResult => {
    const channel = IPC_CHANNELS.vaultUpdateSettings;
    const req = validateVaultUpdateSettingsRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const manifestPath =
      activeVaultManifest !== null &&
      activeVaultManifest.id === manifest.id &&
      activeVaultPath !== null
        ? activeVaultPath
        : store.resolveVaultManifestPath(manifest.id);

    if (req.defaultTargetSourceId !== undefined) {
      try {
        requireWritableSourceRef(
          manifest,
          req.defaultTargetSourceId,
          "update vault default target",
        );
      } catch (error: unknown) {
        throw mapVaultTargetErrorToIpc(error, channel);
      }
    }

    const updatedManifest: VaultManifest = {
      ...manifest,
      ...(req.newFilePlacement !== undefined
        ? { newFilePlacement: req.newFilePlacement }
        : {}),
      ...(req.defaultTargetSourceId !== undefined
        ? { defaultTargetSourceId: req.defaultTargetSourceId }
        : {}),
      ...(req.linkUpdatePolicy !== undefined
        ? { linkUpdatePolicy: req.linkUpdatePolicy }
        : {}),
    };

    const validation = validateVaultManifest(updatedManifest);
    if (!validation.valid) {
      throw new IpcProtocolError(
        "VAULT_MANIFEST_INVALID",
        validation.errors.join("; "),
        channel,
      );
    }

    store.saveVaultManifest(updatedManifest, manifestPath);
    if (
      activeVaultManifest !== null &&
      updatedManifest.id === activeVaultManifest.id
    ) {
      setActiveVault(updatedManifest, manifestPath, false);
    }

    return {
      manifest: updatedManifest,
      manifestPath,
    };
  };

  const handleVaultScanTree = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultScanTreeResult> => {
    const channel = IPC_CHANNELS.vaultScanTree;
    const req = validateVaultScanTreeRequest(payload);
    const maxDepth = req.maxDepth ?? 16;

    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const vaultBaseDir =
      activeVaultManifest !== null &&
      activeVaultManifest.id === manifest.id &&
      activeVaultPath !== null
        ? dirname(activeVaultPath)
        : dirname(store.resolveVaultManifestPath(manifest.id));
    const mountReport = buildVaultMountStatusReport(manifest, vaultBaseDir);
    const mountById = new Map(
      mountReport.sources.map((item) => [item.sourceRefId, item] as const),
    );
    const docIdByNodeId = new Map<string, string>();
    try {
      await withVaultResources(manifest.id, env, nowIso, ({ database }) => {
        for (const locator of database.listAllLocators()) {
          if (locator.status !== "retracted") {
            docIdByNodeId.set(
              `node:${locator.sourceRefId}:${locator.relativePath}`,
              locator.docId,
            );
          }
        }
      });
    } catch {
      // Scanning remains available even if the rebuildable index is unopened.
    }
    const nodes: VaultScannedExplorerNode[] = [];

    for (const src of manifest.sources) {
      const mount = mountById.get(src.id);
      const rawDir = mount?.resolvedPath ?? src.rootUri;
      const rootNodeId = `src-${src.id}`;
      if (mount?.state === "offline_on_device") {
        nodes.push({
          id: rootNodeId,
          parentId: null,
          name: src.label,
          path: rawDir,
          kind: "folder",
          status: "offline",
          sourceRefId: src.id,
          access: getSourceRefAccess(src),
          expanded: false,
          children: [],
        });
        continue;
      }
      if (
        mount?.state !== "resolved" ||
        mount.resolvedPath === undefined ||
        !existsSync(mount.resolvedPath)
      ) {
        nodes.push({
          id: rootNodeId,
          parentId: null,
          name: src.label,
          path: rawDir,
          kind: "folder",
          status: "missing",
          sourceRefId: src.id,
          access: getSourceRefAccess(src),
          expanded: false,
          children: [],
        });
        continue;
      }

      const stat = lstatSync(mount.resolvedPath);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        nodes.push({
          id: rootNodeId,
          parentId: null,
          name: src.label,
          path: rawDir,
          kind: "folder",
          status: "missing",
          sourceRefId: src.id,
          access: getSourceRefAccess(src),
          expanded: false,
          children: [],
        });
        continue;
      }

      const canonicalRoot = realpathSync(mount.resolvedPath);
      const children = scanDirectoryTree(
        canonicalRoot,
        canonicalRoot,
        src.id,
        rootNodeId,
        0,
        maxDepth,
      );
      nodes.push({
        id: rootNodeId,
        parentId: null,
        name: src.label,
        path: canonicalRoot,
        kind: "folder",
        status: "synced",
        sourceRefId: src.id,
        access: getSourceRefAccess(src),
        expanded: true,
        children,
      });
    }

    return {
      vaultId: manifest.id,
      nodes: attachDocIdsToScannedNodes(nodes, docIdByNodeId),
      mountReport,
    };
  };

  const handleVaultReadNote = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultReadNoteResult => {
    const channel = IPC_CHANNELS.vaultReadNote;
    const req = validateVaultReadNoteRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const { canonicalPath } = assertExistingNoteInsideVault(
      req.filePath,
      roots,
      channel,
    );
    const file = readBoundedFileSync(
      canonicalPath,
      MAX_NOTE_CONTENT_BYTES,
      channel,
      "Note content",
    );
    const content = file.bytes.toString("utf8");
    const sha256 = createHash("sha256").update(file.bytes).digest("hex");
    return {
      vaultId: manifest.id,
      filePath: canonicalPath,
      content,
      byteSize: file.byteSize,
      mtimeMs: file.mtimeMs,
      sha256,
    };
  };

  const resolveManifestBaseDir = (manifest: VaultManifest): string =>
    resolveManifestBaseDirForVault(manifest);

  const readDiskFileSha256OrMissing = (
    canonicalPath: string,
    channel: string,
  ):
    | { readonly exists: true; readonly sha256: string }
    | { readonly exists: false } => {
    const openFlags =
      fsConstants.O_RDONLY |
      (typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0);
    let fd: number;
    try {
      fd = openSync(canonicalPath, openFlags);
    } catch (error: unknown) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? String((error as { readonly code?: unknown }).code)
          : "";
      if (code === "ENOENT") {
        return { exists: false };
      }
      if (code === "ELOOP") {
        throw new IpcProtocolError(
          "VAULT_SCOPE_VIOLATION",
          `Symbolic link target is forbidden inside Vault scope: ${canonicalPath}`,
          channel,
        );
      }
      throw error;
    }

    try {
      const st = fstatSync(fd);
      if (!st.isFile()) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `Target path is not a regular file: ${canonicalPath}`,
          channel,
        );
      }
      const hash = createHash("sha256");
      const chunk = Buffer.allocUnsafe(64 * 1024);
      while (true) {
        const bytesRead = readSync(fd, chunk, 0, chunk.byteLength, null);
        if (bytesRead <= 0) {
          break;
        }
        hash.update(chunk.subarray(0, bytesRead));
      }
      return {
        exists: true,
        sha256: hash.digest("hex"),
      };
    } finally {
      closeSync(fd);
    }
  };

  const handleVaultSaveNote = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultSaveNoteResult> => {
    const channel = IPC_CHANNELS.vaultSaveNote;
    const req = validateVaultSaveNoteRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const { canonicalPath, root } = resolveWritablePathInsideVault(
      req.filePath,
      roots,
      channel,
      false,
    );
    try {
      assertSourceRefWritable(root.sourceRef, "save note");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }

    if (req.expectedSha256 !== undefined) {
      const diskState = readDiskFileSha256OrMissing(canonicalPath, channel);
      if (!diskState.exists) {
        return {
          ok: false,
          conflict: true,
          code: "SAVE_CONFLICT",
          reason: "file_missing",
          vaultId: manifest.id,
          filePath: canonicalPath,
          currentSha256: null,
          diskExists: false,
          reconciled: false,
        };
      }
      if (diskState.sha256 !== req.expectedSha256) {
        return {
          ok: false,
          conflict: true,
          code: "SAVE_CONFLICT",
          reason: "hash_mismatch",
          vaultId: manifest.id,
          filePath: canonicalPath,
          currentSha256: diskState.sha256,
          diskExists: true,
          reconciled: false,
        };
      }
    }

    const byteSize = Buffer.byteLength(req.content, "utf8");
    const sha256 = createHash("sha256")
      .update(req.content, "utf8")
      .digest("hex");

    // Register self-write BEFORE writing so fast OS watchers never echo our save.
    watcherManager.recordSelfWrite(canonicalPath, sha256);
    writeFileAtomicallyClean(canonicalPath, req.content);

    let reconciled = false;
    if (req.reconcile !== false) {
      await reconcileActiveVault(manifest);
      reconciled = true;
    }

    return {
      ok: true,
      conflict: false,
      vaultId: manifest.id,
      filePath: canonicalPath,
      byteSize,
      sha256,
      reconciled,
    };
  };

  const handleVaultReadCanvas = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultReadCanvasResult => {
    const channel = IPC_CHANNELS.vaultReadCanvas;
    const req = validateVaultReadCanvasRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const { canonicalPath, root } = assertExistingNoteInsideVault(
      req.filePath,
      roots,
      channel,
    );
    const file = readBoundedFileSync(
      canonicalPath,
      MAX_CANVAS_CONTENT_BYTES,
      channel,
      "Canvas content",
    );
    const content = file.bytes.toString("utf8");
    const parsed = parseCanvasDocument(content);
    if (!parsed.valid || parsed.document === null) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Invalid .kvcanvas document: ${parsed.errors[0] ?? "validation failed"}`,
        channel,
      );
    }
    const sha256 = createHash("sha256").update(file.bytes).digest("hex");
    return {
      vaultId: manifest.id,
      filePath: canonicalPath,
      content,
      byteSize: file.byteSize,
      mtimeMs: file.mtimeMs,
      sha256,
      readOnly: getSourceRefAccess(root.sourceRef) === "read-only",
      sourceRefId: root.sourceRef.id,
    };
  };

  const handleVaultSaveCanvas = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultSaveCanvasResult> => {
    const channel = IPC_CHANNELS.vaultSaveCanvas;
    const req = validateVaultSaveCanvasRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const parsed = parseCanvasDocument(req.content);
    if (!parsed.valid || parsed.document === null) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Invalid .kvcanvas document: ${parsed.errors[0] ?? "validation failed"}`,
        channel,
      );
    }
    const { canonicalPath, root } = resolveWritablePathInsideVault(
      req.filePath,
      roots,
      channel,
      false,
    );
    try {
      assertSourceRefWritable(root.sourceRef, "save canvas");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }

    if (req.expectedSha256 !== undefined) {
      const diskState = readDiskFileSha256OrMissing(canonicalPath, channel);
      if (!diskState.exists) {
        return {
          ok: false,
          conflict: true,
          code: "SAVE_CONFLICT",
          reason: "file_missing",
          vaultId: manifest.id,
          filePath: canonicalPath,
          currentSha256: null,
          diskExists: false,
          reconciled: false,
        };
      }
      if (diskState.sha256 !== req.expectedSha256) {
        return {
          ok: false,
          conflict: true,
          code: "SAVE_CONFLICT",
          reason: "hash_mismatch",
          vaultId: manifest.id,
          filePath: canonicalPath,
          currentSha256: diskState.sha256,
          diskExists: true,
          reconciled: false,
        };
      }
    }

    const byteSize = Buffer.byteLength(req.content, "utf8");
    const sha256 = createHash("sha256")
      .update(req.content, "utf8")
      .digest("hex");
    watcherManager.recordSelfWrite(canonicalPath, sha256);
    writeFileAtomicallyClean(canonicalPath, req.content);

    let reconciled = false;
    if (req.reconcile !== false) {
      await reconcileActiveVault(manifest);
      reconciled = true;
    }
    return {
      ok: true,
      conflict: false,
      vaultId: manifest.id,
      filePath: canonicalPath,
      byteSize,
      sha256,
      reconciled,
    };
  };

  const handleVaultCreateCanvas = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultCreateCanvasResult> => {
    const channel = IPC_CHANNELS.vaultCreateCanvas;
    const req = validateVaultCreateCanvasRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const vaultBaseDir = resolveManifestBaseDir(manifest);
    let target;
    let baseFileName: string;
    try {
      target = resolveVaultCreationTarget({
        manifest,
        vaultBaseDir,
        env,
        parentDir: req.parentDir,
        sourceRefId: req.sourceRefId,
        activePath: req.activePath,
        activeSourceRefId: req.activeSourceRefId,
        viewKind: req.viewKind,
        placement: req.placement,
      });
      baseFileName = validateSafeVaultSegmentName(req.fileName, "fileName");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }
    let finalFileName = baseFileName;
    if (req.autoRenameOnCollision === true && req.overwrite !== true) {
      try {
        finalFileName = allocateNonCollidingFileName({
          targetDir: target.dirPath,
          desiredName: baseFileName,
          relativeDir: target.relativeDir,
          sourceRefId: target.sourceRefId,
        }).fileName;
      } catch (error: unknown) {
        throw mapVaultTargetErrorToIpc(error, channel);
      }
    }
    const targetFile = join(target.dirPath, finalFileName);
    const { canonicalPath, root } = resolveWritablePathInsideVault(
      targetFile,
      roots,
      channel,
      false,
    );
    try {
      assertSourceRefWritable(root.sourceRef, "create canvas");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }
    const relPosix = relative(root.canonicalRoot, canonicalPath)
      .replace(/\\/g, "/")
      .normalize("NFC");
    if (existsSync(canonicalPath)) {
      if (req.overwrite !== true) {
        throw new IpcProtocolError(
          "FILE_EXISTS",
          `Canvas already exists: ${canonicalPath}`,
          channel,
        );
      }
    } else if (existsSync(target.dirPath)) {
      const siblingEntries = readdirSync(target.dirPath).map((entry) =>
        target.relativeDir.length === 0
          ? entry
          : `${target.relativeDir}/${entry}`,
      );
      const caseCollision = checkCaseOnlyPathCollision(
        relPosix,
        siblingEntries,
        root.sourceRef.id,
      );
      if (caseCollision !== undefined) {
        throw new IpcProtocolError(
          "FILE_EXISTS",
          `Case-only filename collision in "${root.sourceRef.id}": ${caseCollision.collidingPaths.join(" vs ")}`,
          channel,
        );
      }
    }
    const content =
      req.content ??
      serializeCanvasDocument(
        createEmptyCanvasDocument({
          title: finalFileName.replace(/\.kvcanvas$/i, ""),
        }),
      );
    const parsed = parseCanvasDocument(content);
    if (!parsed.valid || parsed.document === null) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Invalid .kvcanvas document: ${parsed.errors[0] ?? "validation failed"}`,
        channel,
      );
    }
    const visibility = checkCreatedPathGlobVisibility(root.sourceRef, relPosix);
    const createdSha256 = createHash("sha256")
      .update(content, "utf8")
      .digest("hex");
    watcherManager.recordSelfWrite(canonicalPath, createdSha256);
    writeFileAtomicallyClean(canonicalPath, content);
    await reconcileActiveVault(manifest);
    return {
      vaultId: manifest.id,
      filePath: canonicalPath,
      sourceRefId: root.sourceRef.id,
      relativePath: relPosix,
      hiddenByGlob: visibility.hiddenByGlob,
      ...(visibility.warningMessage !== undefined
        ? { globWarning: visibility.warningMessage }
        : {}),
      ...(target.fellBackToDefault
        ? { fellBackToDefault: true, fallbackReason: target.reason }
        : {}),
    };
  };

  const validateExportContentForFormat = (
    format: string,
    content: string,
    bytes: Buffer,
    channel: string,
  ): void => {
    if (format === "kvcanvas") {
      const parsed = parseCanvasDocument(content);
      if (!parsed.valid || parsed.document === null) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `Invalid .kvcanvas export content: ${parsed.errors[0] ?? "validation failed"}`,
          channel,
        );
      }
      return;
    }
    if (format === "canvas") {
      const imported = importJsonCanvasDocument(content);
      if (!imported.valid || imported.document === null) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `Invalid JSON Canvas export content: ${imported.errors[0] ?? "validation failed"}`,
          channel,
        );
      }
      return;
    }
    if (format === "svg" || format === "animated-svg") {
      if (
        !content.trimStart().startsWith("<svg") ||
        /<\s*script\b/i.test(content) ||
        /<\s*foreignObject\b/i.test(content) ||
        /javascript\s*:/i.test(content) ||
        /data\s*:\s*text\/html/i.test(content) ||
        /\son[a-z]+\s*=/i.test(content) ||
        /\bhref\s*=/i.test(content) ||
        /\burl\s*\(/i.test(content)
      ) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "SVG export content failed sanitization validation.",
          channel,
        );
      }
      return;
    }
    if (format === "html") {
      if (
        !content.trimStart().startsWith("<!DOCTYPE html>") ||
        /<\s*(?:script|iframe|object|embed|foreignObject)\b/i.test(content) ||
        /javascript\s*:/i.test(content) ||
        /vbscript\s*:/i.test(content) ||
        /data\s*:\s*text\/html/i.test(content) ||
        /<[^>]*\son[a-z]+\s*=/i.test(content) ||
        /<[^>]*\b(?:href|src)\s*=/i.test(content) ||
        /\burl\s*\(/i.test(content)
      ) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "HTML export content failed sanitization validation.",
          channel,
        );
      }
      return;
    }
    if (format === "pdf") {
      if (
        bytes.subarray(0, 5).toString("ascii") !== "%PDF-" ||
        !content.includes("%%EOF")
      ) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "PDF export content is missing a valid PDF header or trailer.",
          channel,
        );
      }
      return;
    }
    if (format === "excalidraw") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(content) as unknown;
      } catch {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "Excalidraw export content is not valid JSON.",
          channel,
        );
      }
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed) ||
        (parsed as Record<string, unknown>).type !== "excalidraw" ||
        !Array.isArray((parsed as Record<string, unknown>).elements)
      ) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "Excalidraw export content is missing the Excalidraw document structure.",
          channel,
        );
      }
      return;
    }
    if (format === "drawio") {
      if (
        !/<mxfile[\s>]/.test(content) ||
        /<!DOCTYPE\b/i.test(content) ||
        /<!ENTITY\b/i.test(content) ||
        /<\s*(?:script|iframe|object|embed|foreignObject)\b/i.test(content) ||
        /javascript\s*:/i.test(content) ||
        /<[^>]*\son[a-z]+\s*=/i.test(content)
      ) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "Draw.io export content failed XML sanitization validation.",
          channel,
        );
      }
      return;
    }
    if (format === "video") {
      const ebmlMagic = [0x1a, 0x45, 0xdf, 0xa3];
      if (bytes.byteLength < 12) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "WebM export content is too small to contain an EBML header.",
          channel,
        );
      }
      for (let index = 0; index < ebmlMagic.length; index += 1) {
        if (bytes[index] !== ebmlMagic[index]) {
          throw new IpcProtocolError(
            "INVALID_PAYLOAD",
            "WebM export content has an invalid EBML header signature.",
            channel,
          );
        }
      }
      const firstSizeByte = bytes[4];
      if (firstSizeByte === undefined || firstSizeByte === 0) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "WebM export content has an invalid EBML header size.",
          channel,
        );
      }
      let width = 1;
      let marker = 0x80;
      while ((firstSizeByte & marker) === 0) {
        width += 1;
        marker >>= 1;
        if (width > 8) {
          break;
        }
      }
      if (width > 8 || 4 + width > bytes.byteLength) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "WebM export content has an invalid EBML header size.",
          channel,
        );
      }
      let headerSize = firstSizeByte & (marker - 1);
      for (let index = 1; index < width; index += 1) {
        headerSize = headerSize * 256 + (bytes[4 + index] ?? 0);
      }
      const headerEnd = 4 + width + headerSize;
      if (headerSize <= 0 || headerEnd > bytes.byteLength) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "WebM export content has a truncated EBML header.",
          channel,
        );
      }
      const headerBytes = bytes.subarray(4 + width, headerEnd);
      const docTypeMarker = Buffer.from([0x42, 0x82]);
      const docTypeIndex = headerBytes.indexOf(docTypeMarker);
      const webmDocType = headerBytes.indexOf(Buffer.from("webm", "ascii"));
      if (docTypeIndex < 0 || webmDocType < 0 || webmDocType < docTypeIndex) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "WebM export content is missing the EBML webm DocType.",
          channel,
        );
      }
      const segmentMarker = Buffer.from([0x18, 0x53, 0x80, 0x67]);
      if (bytes.subarray(headerEnd).indexOf(segmentMarker) < 0) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "WebM export content is missing a Segment element.",
          channel,
        );
      }
      return;
    }
    if (format === "png") {
      const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      for (let index = 0; index < signature.length; index += 1) {
        if (bytes[index] !== signature[index]) {
          throw new IpcProtocolError(
            "INVALID_PAYLOAD",
            "PNG export content has an invalid PNG signature.",
            channel,
          );
        }
      }
      if (
        bytes.byteLength < 33 ||
        bytes.subarray(12, 16).toString("ascii") !== "IHDR"
      ) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "PNG export content is missing a valid IHDR chunk.",
          channel,
        );
      }
      const width = bytes.readUInt32BE(16);
      const height = bytes.readUInt32BE(20);
      if (
        width === 0 ||
        height === 0 ||
        width > 16384 ||
        height > 16384 ||
        width * height > 33_554_432
      ) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          "PNG export dimensions exceed allowed bounds.",
          channel,
        );
      }
    }
  };

  const handleVaultExportCanvas = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultExportCanvasResult> => {
    const channel = IPC_CHANNELS.vaultExportCanvas;
    const req = validateVaultExportCanvasRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const bytes =
      req.encoding === "base64"
        ? Buffer.from(req.content, "base64")
        : Buffer.from(req.content, "utf8");
    validateExportContentForFormat(req.format, req.content, bytes, channel);
    let sourceCanonicalPath: string | undefined;
    if (req.sourcePath !== undefined) {
      sourceCanonicalPath = assertExistingNoteInsideVault(
        req.sourcePath,
        roots,
        channel,
      ).canonicalPath;
    }
    let canonicalPath: string;
    let root: ScopedVaultRoot;
    let finalFileName: string;
    let baseFileName: string;
    let renamed = false;
    if (req.filePath !== undefined) {
      const resolved = resolveWritablePathInsideVault(
        req.filePath,
        roots,
        channel,
        false,
      );
      canonicalPath = resolved.canonicalPath;
      root = resolved.root;
      baseFileName = basename(req.filePath);
      finalFileName = baseFileName;
      if (
        sourceCanonicalPath !== undefined &&
        sourceCanonicalPath === canonicalPath
      ) {
        throw new IpcProtocolError(
          "EXPORT_TARGET_IS_SOURCE",
          "Export target must not overwrite the source canvas file.",
          channel,
        );
      }
      if (existsSync(canonicalPath) && req.overwrite !== true) {
        if (req.autoRenameOnCollision === true) {
          const allocated = allocateNonCollidingFileName({
            targetDir: dirname(canonicalPath),
            desiredName: baseFileName,
            relativeDir: relative(
              root.canonicalRoot,
              dirname(canonicalPath),
            ).replace(/\\/g, "/"),
            sourceRefId: root.sourceRef.id,
          });
          finalFileName = allocated.fileName;
          const nextPath = join(dirname(canonicalPath), finalFileName);
          const nextResolved = resolveWritablePathInsideVault(
            nextPath,
            roots,
            channel,
            false,
          );
          canonicalPath = nextResolved.canonicalPath;
          root = nextResolved.root;
          renamed = finalFileName !== baseFileName;
        } else {
          throw new IpcProtocolError(
            "FILE_EXISTS",
            `Export target already exists: ${canonicalPath}`,
            channel,
          );
        }
      }
    } else {
      const vaultBaseDir = resolveManifestBaseDir(manifest);
      let target;
      try {
        target = resolveVaultCreationTarget({
          manifest,
          vaultBaseDir,
          env,
          parentDir: req.parentDir,
          sourceRefId: req.sourceRefId,
          activePath: req.activePath,
          activeSourceRefId: req.activeSourceRefId,
          viewKind: req.viewKind,
          placement: req.placement,
        });
        baseFileName = validateSafeVaultSegmentName(req.fileName, "fileName");
      } catch (error: unknown) {
        throw mapVaultTargetErrorToIpc(error, channel);
      }
      finalFileName = baseFileName;
      if (req.overwrite !== true && req.autoRenameOnCollision !== false) {
        try {
          finalFileName = allocateNonCollidingFileName({
            targetDir: target.dirPath,
            desiredName: baseFileName,
            relativeDir: target.relativeDir,
            sourceRefId: target.sourceRefId,
          }).fileName;
        } catch (error: unknown) {
          throw mapVaultTargetErrorToIpc(error, channel);
        }
      }
      const targetFile = join(target.dirPath, finalFileName);
      const resolved = resolveWritablePathInsideVault(
        targetFile,
        roots,
        channel,
        false,
      );
      canonicalPath = resolved.canonicalPath;
      root = resolved.root;
      renamed = finalFileName !== baseFileName;
      if (
        sourceCanonicalPath !== undefined &&
        sourceCanonicalPath === canonicalPath
      ) {
        throw new IpcProtocolError(
          "EXPORT_TARGET_IS_SOURCE",
          "Export target must not overwrite the source canvas file.",
          channel,
        );
      }
      if (existsSync(canonicalPath) && req.overwrite !== true) {
        throw new IpcProtocolError(
          "FILE_EXISTS",
          `Canvas export already exists: ${canonicalPath}`,
          channel,
        );
      }
      if (!existsSync(canonicalPath) && existsSync(target.dirPath)) {
        const relPosix = relative(root.canonicalRoot, canonicalPath)
          .replace(/\\/g, "/")
          .normalize("NFC");
        const siblingEntries = readdirSync(target.dirPath).map((entry) =>
          target.relativeDir.length === 0
            ? entry
            : `${target.relativeDir}/${entry}`,
        );
        const caseCollision = checkCaseOnlyPathCollision(
          relPosix,
          siblingEntries,
          root.sourceRef.id,
        );
        if (caseCollision !== undefined) {
          throw new IpcProtocolError(
            "FILE_EXISTS",
            `Case-only filename collision in "${root.sourceRef.id}": ${caseCollision.collidingPaths.join(" vs ")}`,
            channel,
          );
        }
      }
    }
    try {
      assertSourceRefWritable(root.sourceRef, "export canvas");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }
    if (
      sourceCanonicalPath !== undefined &&
      sourceCanonicalPath === canonicalPath
    ) {
      throw new IpcProtocolError(
        "EXPORT_TARGET_IS_SOURCE",
        "Export target must not overwrite the source canvas file.",
        channel,
      );
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    watcherManager.recordSelfWrite(canonicalPath, sha256);
    writeBytesAtomicallyClean(canonicalPath, bytes);
    await reconcileActiveVault(manifest);
    const relPosix = relative(root.canonicalRoot, canonicalPath)
      .replace(/\\/g, "/")
      .normalize("NFC");
    return {
      vaultId: manifest.id,
      filePath: canonicalPath,
      sourceRefId: root.sourceRef.id,
      relativePath: relPosix,
      fileName: finalFileName,
      format: req.format,
      byteSize: bytes.byteLength,
      sha256,
      renamed,
    };
  };

  const handleVaultImportCanvas = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultImportCanvasResult => {
    const channel = IPC_CHANNELS.vaultImportCanvas;
    const req = validateVaultImportCanvasRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const { canonicalPath } = assertExistingNoteInsideVault(
      req.filePath,
      roots,
      channel,
    );
    const file = readBoundedFileSync(
      canonicalPath,
      MAX_CANVAS_CONTENT_BYTES,
      channel,
      "Canvas import",
    );
    const sourceSha256 = createHash("sha256").update(file.bytes).digest("hex");
    const imported = importJsonCanvasDocument(file.bytes.toString("utf8"));
    if (!imported.valid || imported.document === null) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Invalid JSON Canvas document: ${imported.errors[0] ?? "validation failed"}`,
        channel,
      );
    }
    const content = serializeCanvasDocument(imported.document);
    let suggestedFileName = basename(canonicalPath).replace(
      /\.canvas$/i,
      ".kvcanvas",
    );
    try {
      suggestedFileName = validateSafeVaultSegmentName(
        suggestedFileName,
        "fileName",
      );
    } catch {
      suggestedFileName = "Imported Canvas.kvcanvas";
    }
    return {
      vaultId: manifest.id,
      filePath: canonicalPath,
      sourceSha256,
      content,
      warnings: imported.warnings,
      suggestedFileName,
    };
  };

  const handleVaultReadWorkflow = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultReadWorkflowResult => {
    const channel = IPC_CHANNELS.vaultReadWorkflow;
    const req = validateVaultReadWorkflowRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const { canonicalPath, root } = assertExistingNoteInsideVault(
      req.filePath,
      roots,
      channel,
    );
    const file = readBoundedFileSync(
      canonicalPath,
      MAX_WORKFLOW_CONTENT_BYTES,
      channel,
      "Workflow content",
    );
    const content = file.bytes.toString("utf8");
    const parsed = parseWorkflowDocument(content);
    if (!parsed.valid || parsed.document === null) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Invalid .kvflow document: ${parsed.errors[0] ?? "validation failed"}`,
        channel,
      );
    }
    const sha256 = createHash("sha256").update(file.bytes).digest("hex");
    return {
      vaultId: manifest.id,
      filePath: canonicalPath,
      content,
      byteSize: file.byteSize,
      mtimeMs: file.mtimeMs,
      sha256,
      readOnly: getSourceRefAccess(root.sourceRef) === "read-only",
      sourceRefId: root.sourceRef.id,
    };
  };

  const handleVaultSaveWorkflow = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultSaveWorkflowResult> => {
    const channel = IPC_CHANNELS.vaultSaveWorkflow;
    const req = validateVaultSaveWorkflowRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const parsed = parseWorkflowDocument(req.content);
    if (!parsed.valid || parsed.document === null) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Invalid .kvflow document: ${parsed.errors[0] ?? "validation failed"}`,
        channel,
      );
    }
    const { canonicalPath, root } = resolveWritablePathInsideVault(
      req.filePath,
      roots,
      channel,
      false,
    );
    try {
      assertSourceRefWritable(root.sourceRef, "save workflow");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }
    if (req.expectedSha256 !== undefined) {
      const diskState = readDiskFileSha256OrMissing(canonicalPath, channel);
      if (!diskState.exists) {
        return {
          ok: false,
          conflict: true,
          code: "SAVE_CONFLICT",
          reason: "file_missing",
          vaultId: manifest.id,
          filePath: canonicalPath,
          currentSha256: null,
          diskExists: false,
          reconciled: false,
        };
      }
      if (diskState.sha256 !== req.expectedSha256) {
        return {
          ok: false,
          conflict: true,
          code: "SAVE_CONFLICT",
          reason: "hash_mismatch",
          vaultId: manifest.id,
          filePath: canonicalPath,
          currentSha256: diskState.sha256,
          diskExists: true,
          reconciled: false,
        };
      }
    }
    const byteSize = Buffer.byteLength(req.content, "utf8");
    const sha256 = createHash("sha256")
      .update(req.content, "utf8")
      .digest("hex");
    watcherManager.recordSelfWrite(canonicalPath, sha256);
    writeFileAtomicallyClean(canonicalPath, req.content);
    let reconciled = false;
    if (req.reconcile !== false) {
      await reconcileActiveVault(manifest);
      reconciled = true;
    }
    return {
      ok: true,
      conflict: false,
      vaultId: manifest.id,
      filePath: canonicalPath,
      byteSize,
      sha256,
      reconciled,
    };
  };

  const handleVaultCreateWorkflow = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultCreateWorkflowResult> => {
    const channel = IPC_CHANNELS.vaultCreateWorkflow;
    const req = validateVaultCreateWorkflowRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const vaultBaseDir = resolveManifestBaseDir(manifest);
    let target;
    let baseFileName: string;
    try {
      target = resolveVaultCreationTarget({
        manifest,
        vaultBaseDir,
        env,
        parentDir: req.parentDir,
        sourceRefId: req.sourceRefId,
        activePath: req.activePath,
        activeSourceRefId: req.activeSourceRefId,
        viewKind: req.viewKind,
        placement: req.placement,
      });
      baseFileName = validateSafeVaultSegmentName(req.fileName, "fileName");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }
    let finalFileName = baseFileName;
    if (req.autoRenameOnCollision === true && req.overwrite !== true) {
      try {
        finalFileName = allocateNonCollidingFileName({
          targetDir: target.dirPath,
          desiredName: baseFileName,
          relativeDir: target.relativeDir,
          sourceRefId: target.sourceRefId,
        }).fileName;
      } catch (error: unknown) {
        throw mapVaultTargetErrorToIpc(error, channel);
      }
    }
    const targetFile = join(target.dirPath, finalFileName);
    const { canonicalPath, root } = resolveWritablePathInsideVault(
      targetFile,
      roots,
      channel,
      false,
    );
    try {
      assertSourceRefWritable(root.sourceRef, "create workflow");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }
    const relPosix = relative(root.canonicalRoot, canonicalPath)
      .replace(/\\/g, "/")
      .normalize("NFC");
    if (existsSync(canonicalPath)) {
      if (req.overwrite !== true) {
        throw new IpcProtocolError(
          "FILE_EXISTS",
          `Workflow already exists: ${canonicalPath}`,
          channel,
        );
      }
    } else if (existsSync(target.dirPath)) {
      const siblingEntries = readdirSync(target.dirPath).map((entry) =>
        target.relativeDir.length === 0
          ? entry
          : `${target.relativeDir}/${entry}`,
      );
      const caseCollision = checkCaseOnlyPathCollision(
        relPosix,
        siblingEntries,
        root.sourceRef.id,
      );
      if (caseCollision !== undefined) {
        throw new IpcProtocolError(
          "FILE_EXISTS",
          `Case-only filename collision in "${root.sourceRef.id}": ${caseCollision.collidingPaths.join(" vs ")}`,
          channel,
        );
      }
    }
    const content =
      req.content ??
      serializeWorkflowDocument(
        createEmptyWorkflowDocument({
          name: finalFileName.replace(/\.kvflow$/i, ""),
        }),
      );
    const parsed = parseWorkflowDocument(content);
    if (!parsed.valid || parsed.document === null) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Invalid .kvflow document: ${parsed.errors[0] ?? "validation failed"}`,
        channel,
      );
    }
    const visibility = checkCreatedPathGlobVisibility(root.sourceRef, relPosix);
    const createdSha256 = createHash("sha256")
      .update(content, "utf8")
      .digest("hex");
    watcherManager.recordSelfWrite(canonicalPath, createdSha256);
    writeFileAtomicallyClean(canonicalPath, content);
    await reconcileActiveVault(manifest);
    return {
      vaultId: manifest.id,
      filePath: canonicalPath,
      sourceRefId: root.sourceRef.id,
      relativePath: relPosix,
      hiddenByGlob: visibility.hiddenByGlob,
      ...(visibility.warningMessage !== undefined
        ? { globWarning: visibility.warningMessage }
        : {}),
      ...(target.fellBackToDefault
        ? { fellBackToDefault: true, fallbackReason: target.reason }
        : {}),
    };
  };

  const handleVaultCreateNote = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultCreateNoteResult> => {
    const channel = IPC_CHANNELS.vaultCreateNote;
    const req = validateVaultCreateNoteRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const vaultBaseDir = resolveManifestBaseDir(manifest);

    let target;
    let baseFileName: string;
    try {
      target = resolveVaultCreationTarget({
        manifest,
        vaultBaseDir,
        env,
        parentDir: req.parentDir,
        sourceRefId: req.sourceRefId,
        activePath: req.activePath,
        activeSourceRefId: req.activeSourceRefId,
        viewKind: req.viewKind,
        placement: req.placement,
      });
      baseFileName = validateSafeVaultSegmentName(
        normalizeNoteFileName(req.fileName, req.genericFile === true),
        "fileName",
      );
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }

    let finalFileName = baseFileName;
    if (req.autoRenameOnCollision === true && req.overwrite !== true) {
      try {
        finalFileName = allocateNonCollidingFileName({
          targetDir: target.dirPath,
          desiredName: baseFileName,
          relativeDir: target.relativeDir,
          sourceRefId: target.sourceRefId,
        }).fileName;
      } catch (error: unknown) {
        throw mapVaultTargetErrorToIpc(error, channel);
      }
    }

    const targetFile = join(target.dirPath, finalFileName);
    const { canonicalPath, root } = resolveWritablePathInsideVault(
      targetFile,
      roots,
      channel,
      false,
    );
    try {
      assertSourceRefWritable(root.sourceRef, "create note");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }

    const relPosix = relative(root.canonicalRoot, canonicalPath)
      .replace(/\\/g, "/")
      .normalize("NFC");

    if (existsSync(canonicalPath)) {
      if (req.overwrite !== true) {
        throw new IpcProtocolError(
          "FILE_EXISTS",
          `Note already exists: ${canonicalPath}`,
          channel,
        );
      }
    } else if (existsSync(target.dirPath)) {
      const siblingEntries = readdirSync(target.dirPath).map((entry) =>
        target.relativeDir.length === 0
          ? entry
          : `${target.relativeDir}/${entry}`,
      );
      const caseCollision = checkCaseOnlyPathCollision(
        relPosix,
        siblingEntries,
        root.sourceRef.id,
      );
      if (caseCollision !== undefined) {
        throw new IpcProtocolError(
          "FILE_EXISTS",
          `Case-only filename collision in "${root.sourceRef.id}": ${caseCollision.collidingPaths.join(" vs ")}`,
          channel,
        );
      }
    }

    const isMarkdownOrText = /\.(md|markdown|txt)$/i.test(finalFileName);
    const title = finalFileName.replace(/\.(md|markdown|txt)$/i, "");
    const content = req.content ?? (isMarkdownOrText ? `# ${title}\n\n` : "");
    const visibility = checkCreatedPathGlobVisibility(root.sourceRef, relPosix);
    const createdSha256 = createHash("sha256")
      .update(content, "utf8")
      .digest("hex");

    watcherManager.recordSelfWrite(canonicalPath, createdSha256);
    writeFileAtomicallyClean(canonicalPath, content);
    await reconcileActiveVault(manifest);

    return {
      vaultId: manifest.id,
      filePath: canonicalPath,
      sourceRefId: root.sourceRef.id,
      relativePath: relPosix,
      hiddenByGlob: visibility.hiddenByGlob,
      ...(visibility.warningMessage !== undefined
        ? { globWarning: visibility.warningMessage }
        : {}),
      ...(target.fellBackToDefault
        ? { fellBackToDefault: true, fallbackReason: target.reason }
        : {}),
    };
  };

  const handleVaultCreateFolder = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultCreateFolderResult => {
    const channel = IPC_CHANNELS.vaultCreateFolder;
    const req = validateVaultCreateFolderRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const vaultBaseDir = resolveManifestBaseDir(manifest);

    let target;
    let baseFolderName: string;
    try {
      target = resolveVaultCreationTarget({
        manifest,
        vaultBaseDir,
        env,
        parentDir: req.parentDir,
        sourceRefId: req.sourceRefId,
        activePath: req.activePath,
        activeSourceRefId: req.activeSourceRefId,
        viewKind: req.viewKind,
        placement: req.placement,
      });
      baseFolderName = validateSafeVaultSegmentName(
        req.folderName,
        "folderName",
      );
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }

    let folderName = baseFolderName;
    if (req.autoRenameOnCollision === true) {
      try {
        folderName = allocateNonCollidingFileName({
          targetDir: target.dirPath,
          desiredName: baseFolderName,
          relativeDir: target.relativeDir,
          sourceRefId: target.sourceRefId,
        }).fileName;
      } catch (error: unknown) {
        throw mapVaultTargetErrorToIpc(error, channel);
      }
    }

    const targetFolder = join(target.dirPath, folderName);
    const { canonicalPath, root } = resolveWritablePathInsideVault(
      targetFolder,
      roots,
      channel,
      false,
    );
    try {
      assertSourceRefWritable(root.sourceRef, "create folder");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }

    const relPosix = relative(root.canonicalRoot, canonicalPath)
      .replace(/\\/g, "/")
      .normalize("NFC");

    if (existsSync(canonicalPath)) {
      throw new IpcProtocolError(
        "FILE_EXISTS",
        `Folder or file already exists: ${canonicalPath}`,
        channel,
      );
    }
    if (existsSync(target.dirPath)) {
      const siblingEntries = readdirSync(target.dirPath).map((entry) =>
        target.relativeDir.length === 0
          ? entry
          : `${target.relativeDir}/${entry}`,
      );
      const caseCollision = checkCaseOnlyPathCollision(
        relPosix,
        siblingEntries,
        root.sourceRef.id,
      );
      if (caseCollision !== undefined) {
        throw new IpcProtocolError(
          "FILE_EXISTS",
          `Case-only folder collision in "${root.sourceRef.id}": ${caseCollision.collidingPaths.join(" vs ")}`,
          channel,
        );
      }
    }

    const visibility = checkCreatedPathGlobVisibility(
      root.sourceRef,
      relPosix,
      { isDirectory: true },
    );

    mkdirSync(canonicalPath, { recursive: true });
    return {
      vaultId: manifest.id,
      folderPath: canonicalPath,
      sourceRefId: root.sourceRef.id,
      relativePath: relPosix,
      hiddenByGlob: visibility.hiddenByGlob,
      ...(visibility.warningMessage !== undefined
        ? { globWarning: visibility.warningMessage }
        : {}),
      ...(target.fellBackToDefault
        ? { fellBackToDefault: true, fallbackReason: target.reason }
        : {}),
    };
  };

  const handleVaultImportDroppedItems = async (
    event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultImportDroppedItemsResult> => {
    const channel = IPC_CHANNELS.vaultImportDroppedItems;
    const req = validateVaultImportDroppedItemsRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const vaultBaseDir = resolveManifestBaseDir(manifest);
    let currentManifest = manifest;
    let currentManifestPath =
      activeVaultManifest !== null &&
      activeVaultManifest.id === manifest.id &&
      activeVaultPath !== null
        ? activeVaultPath
        : store.resolveVaultManifestPath(manifest.id);

    const imported: VaultImportedFileItem[] = [];
    const attached: VaultAttachedFolderItem[] = [];
    const errors: VaultImportDroppedItemError[] = [];

    interface FileCandidate {
      readonly sourcePath: string;
      readonly originalName: string;
      readonly fileName: string;
      readonly byteSize: number;
    }
    const fileCandidates: FileCandidate[] = [];
    const folderPaths: Array<{
      readonly sourcePath: string;
      readonly name: string;
    }> = [];

    const pushError = (
      sourcePath: string | undefined,
      name: string | undefined,
      code: VaultImportDroppedItemErrorCode,
      message: string,
    ): void => {
      errors.push({
        ...(sourcePath !== undefined ? { path: sourcePath } : {}),
        ...(name !== undefined ? { name } : {}),
        code,
        message,
      });
    };

    const classifySourceError = (
      sourcePath: string,
      name: string,
      error: unknown,
    ): void => {
      if (error instanceof VaultTargetError) {
        if (error.code === "SOURCE_READ_ONLY") {
          throw mapVaultTargetErrorToIpc(error, channel);
        }
        if (error.code === "INVALID_FILENAME") {
          pushError(sourcePath, name, "INVALID_PATH", error.message);
          return;
        }
      }
      if (error instanceof IpcProtocolError) {
        if (
          error.code === "SOURCE_READ_ONLY" ||
          error.code === "VAULT_SCOPE_VIOLATION" ||
          error.code === "VAULT_NOT_FOUND"
        ) {
          throw error;
        }
        pushError(sourcePath, name, "FAILED", error.message);
        return;
      }
      const nodeCode =
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        typeof (error as { readonly code?: unknown }).code === "string"
          ? (error as { readonly code: string }).code
          : "";
      if (nodeCode === "ENOENT" || nodeCode === "ENOTDIR") {
        pushError(sourcePath, name, "NOT_FOUND", "Dropped item not found.");
        return;
      }
      if (
        nodeCode === "EACCES" ||
        nodeCode === "EPERM" ||
        nodeCode === "EISDIR" ||
        nodeCode === "ELOOP"
      ) {
        pushError(
          sourcePath,
          name,
          "UNREADABLE",
          "Dropped item is unreadable.",
        );
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      pushError(sourcePath, name, "FAILED", message);
    };

    // Classify every dropped path using lstat so symlinks and special files never pass.
    for (const item of req.items) {
      const sourcePath = resolve(item.path);
      const fallbackName = basename(sourcePath) || item.name || sourcePath;
      let stat: ReturnType<typeof lstatSync>;
      try {
        stat = lstatSync(sourcePath);
      } catch {
        pushError(
          sourcePath,
          item.name ?? fallbackName,
          "NOT_FOUND",
          "Dropped item not found.",
        );
        continue;
      }
      if (stat.isSymbolicLink()) {
        pushError(
          sourcePath,
          item.name ?? fallbackName,
          "UNSUPPORTED_TYPE",
          "Symbolic link dropped items are rejected.",
        );
        continue;
      }
      if (stat.isDirectory()) {
        folderPaths.push({
          sourcePath,
          name: item.name ?? fallbackName,
        });
        continue;
      }
      if (!stat.isFile()) {
        pushError(
          sourcePath,
          item.name ?? fallbackName,
          "UNSUPPORTED_TYPE",
          "Only regular files and folders can be imported.",
        );
        continue;
      }
      let safeFileName: string;
      try {
        safeFileName = validateSafeVaultSegmentName(
          basename(sourcePath),
          "fileName",
        );
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        pushError(
          sourcePath,
          item.name ?? fallbackName,
          "INVALID_PATH",
          message,
        );
        continue;
      }
      if (stat.size > MAX_DROPPED_IMPORT_FILE_BYTES) {
        pushError(
          sourcePath,
          item.name ?? safeFileName,
          "FILE_TOO_LARGE",
          `Dropped file exceeds the ${MAX_DROPPED_IMPORT_FILE_BYTES}-byte size limit.`,
        );
        continue;
      }
      fileCandidates.push({
        sourcePath,
        originalName: item.name ?? basename(sourcePath),
        fileName: safeFileName,
        byteSize: stat.size,
      });
    }

    const totalCandidateBytes = fileCandidates.reduce(
      (sum, candidate) => sum + candidate.byteSize,
      0,
    );
    let fellBackToDefault = false;
    let fallbackReason: VaultTargetFallbackReason | undefined;
    if (
      fileCandidates.length > 0 &&
      totalCandidateBytes > MAX_DROPPED_IMPORT_TOTAL_BYTES
    ) {
      for (const candidate of fileCandidates) {
        pushError(
          candidate.sourcePath,
          candidate.originalName,
          "LIMIT_EXCEEDED",
          `Dropped batch exceeds the ${MAX_DROPPED_IMPORT_TOTAL_BYTES}-byte total limit.`,
        );
      }
      fileCandidates.length = 0;
    }

    if (fileCandidates.length > 0) {
      let target: ReturnType<typeof resolveVaultCreationTarget>;
      try {
        target = resolveVaultCreationTarget({
          manifest,
          vaultBaseDir,
          env,
          ...(req.parentDir !== undefined ? { parentDir: req.parentDir } : {}),
          ...(req.sourceRefId !== undefined
            ? { sourceRefId: req.sourceRefId }
            : {}),
          ...(req.activePath !== undefined
            ? { activePath: req.activePath }
            : {}),
          ...(req.activeSourceRefId !== undefined
            ? { activeSourceRefId: req.activeSourceRefId }
            : {}),
          ...(req.viewKind !== undefined ? { viewKind: req.viewKind } : {}),
          ...(req.placement !== undefined ? { placement: req.placement } : {}),
        });
        assertSourceRefWritable(target.sourceRef, "import dropped file");
      } catch (error: unknown) {
        throw mapVaultTargetErrorToIpc(error, channel);
      }
      fellBackToDefault = target.fellBackToDefault;
      if (target.fellBackToDefault) {
        fallbackReason = target.reason;
      }

      for (const candidate of fileCandidates) {
        try {
          const freshStat = lstatSync(candidate.sourcePath);
          if (freshStat.isSymbolicLink() || !freshStat.isFile()) {
            pushError(
              candidate.sourcePath,
              candidate.originalName,
              "UNSUPPORTED_TYPE",
              "Dropped item is no longer a regular file.",
            );
            continue;
          }
          if (freshStat.size > MAX_DROPPED_IMPORT_FILE_BYTES) {
            pushError(
              candidate.sourcePath,
              candidate.originalName,
              "FILE_TOO_LARGE",
              `Dropped file exceeds the ${MAX_DROPPED_IMPORT_FILE_BYTES}-byte size limit.`,
            );
            continue;
          }
          const allocated = allocateNonCollidingFileName({
            targetDir: target.dirPath,
            desiredName: candidate.fileName,
            relativeDir: target.relativeDir,
            sourceRefId: target.sourceRefId,
          });
          const targetFile = join(target.dirPath, allocated.fileName);
          const { canonicalPath, root } = resolveWritablePathInsideVault(
            targetFile,
            roots,
            channel,
            false,
          );
          try {
            assertSourceRefWritable(root.sourceRef, "import dropped file");
          } catch (error: unknown) {
            throw mapVaultTargetErrorToIpc(error, channel);
          }
          const relPosix = relative(root.canonicalRoot, canonicalPath)
            .replace(/\\/g, "/")
            .normalize("NFC");
          const visibility = checkCreatedPathGlobVisibility(
            root.sourceRef,
            relPosix,
          );

          // Hash the source with bounded chunk reads before copying so watcher self-write
          // suppression is registered prior to the atomic binary-preserving copy.
          const sourceFd = openSync(candidate.sourcePath, "r");
          let byteSize = 0;
          let sha256: string;
          try {
            const fdStat = fstatSync(sourceFd);
            if (!fdStat.isFile()) {
              throw new IpcProtocolError(
                "INVALID_PAYLOAD",
                "Dropped item is not a regular file.",
                channel,
              );
            }
            if (fdStat.size > MAX_DROPPED_IMPORT_FILE_BYTES) {
              throw new IpcProtocolError(
                "FILE_TOO_LARGE",
                `Dropped file exceeds the ${MAX_DROPPED_IMPORT_FILE_BYTES}-byte size limit.`,
                channel,
              );
            }
            const hash = createHash("sha256");
            const chunk = Buffer.allocUnsafe(64 * 1024);
            while (true) {
              const bytesRead = readSync(
                sourceFd,
                chunk,
                0,
                chunk.byteLength,
                null,
              );
              if (bytesRead <= 0) {
                break;
              }
              hash.update(chunk.subarray(0, bytesRead));
              byteSize += bytesRead;
            }
            sha256 = hash.digest("hex");
          } finally {
            closeSync(sourceFd);
          }
          mkdirSync(dirname(canonicalPath), { recursive: true });
          watcherManager.recordSelfWrite(canonicalPath, sha256);
          copyFileSync(
            candidate.sourcePath,
            canonicalPath,
            fsConstants.COPYFILE_EXCL,
          );
          imported.push({
            kind: "file",
            sourcePath: candidate.sourcePath,
            originalName: candidate.originalName,
            fileName: allocated.fileName,
            filePath: canonicalPath,
            sourceRefId: root.sourceRef.id,
            relativePath: relPosix,
            byteSize,
            sha256,
            collided: allocated.collided,
            hiddenByGlob: visibility.hiddenByGlob,
            ...(visibility.warningMessage !== undefined
              ? { globWarning: visibility.warningMessage }
              : {}),
          });
        } catch (error: unknown) {
          if (
            error instanceof IpcProtocolError &&
            (error.code === "FILE_TOO_LARGE" ||
              error.code === "SOURCE_READ_ONLY" ||
              error.code === "VAULT_SCOPE_VIOLATION")
          ) {
            if (error.code === "FILE_TOO_LARGE") {
              pushError(
                candidate.sourcePath,
                candidate.originalName,
                "FILE_TOO_LARGE",
                error.message,
              );
              continue;
            }
            throw error;
          }
          classifySourceError(
            candidate.sourcePath,
            candidate.originalName,
            error,
          );
        }
      }

      if (imported.length > 0) {
        await reconcileActiveVault(manifest);
      }
    }

    for (const folder of folderPaths) {
      try {
        const res = await handleVaultAttachSource(event, {
          ...(req.vaultId !== undefined ? { vaultId: req.vaultId } : {}),
          rootUri: folder.sourcePath,
          label: folder.name || basename(folder.sourcePath) || "external",
          access: req.folderAccess ?? "read-write",
        });
        currentManifest = res.manifest;
        currentManifestPath = res.manifestPath;
        attached.push({
          kind: "folder",
          sourcePath: folder.sourcePath,
          source: res.source,
        });
      } catch (error: unknown) {
        if (error instanceof IpcProtocolError) {
          if (
            error.code === "SOURCE_READ_ONLY" ||
            error.code === "VAULT_SCOPE_VIOLATION" ||
            error.code === "VAULT_NOT_FOUND"
          ) {
            throw error;
          }
        }
        classifySourceError(folder.sourcePath, folder.name, error);
      }
    }

    if (attached.length > 0 && activeVaultManifest !== null) {
      currentManifest = activeVaultManifest;
      if (activeVaultPath !== null) {
        currentManifestPath = activeVaultPath;
      }
    }

    return {
      vaultId: currentManifest.id,
      manifest: currentManifest,
      manifestPath: currentManifestPath,
      imported,
      attached,
      errors,
      ...(fellBackToDefault
        ? {
            fellBackToDefault: true,
            ...(fallbackReason !== undefined ? { fallbackReason } : {}),
          }
        : {}),
    };
  };

  const resolveExistingNonRootVaultItem = (
    itemPath: string,
    roots: readonly ScopedVaultRoot[],
    channel: string,
  ): {
    readonly canonicalPath: string;
    readonly isDirectory: boolean;
    readonly matchedRoot: ScopedVaultRoot;
  } => {
    if (!existsSync(itemPath)) {
      throw new IpcProtocolError(
        "FILE_NOT_FOUND",
        `Vault item does not exist: ${itemPath}`,
        channel,
      );
    }
    const stat = lstatSync(itemPath);
    if (stat.isSymbolicLink()) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `Symbolic link items are outside Vault scope: ${itemPath}`,
        channel,
      );
    }
    const isDirectory = stat.isDirectory();
    if (!isDirectory && !stat.isFile()) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Target path is neither a regular file nor a directory: ${itemPath}`,
        channel,
      );
    }
    const canonicalPath = realpathSync(itemPath);
    for (const root of roots) {
      if (
        isInsideCanonicalRoot(canonicalPath, root.canonicalRoot, false) &&
        !hasSymlinkBetween(root.canonicalRoot, canonicalPath)
      ) {
        return { canonicalPath, isDirectory, matchedRoot: root };
      }
    }
    throw new IpcProtocolError(
      "VAULT_SCOPE_VIOLATION",
      `Path "${itemPath}" resides outside active Vault SourceRef roots (or is a root itself).`,
      channel,
    );
  };

  const collectConfinedRelPathsInTree = (
    targetPath: string,
    canonicalRoot: string,
    isDirectory: boolean,
    channel: string,
  ): readonly string[] => {
    if (!isDirectory) {
      return [
        relative(canonicalRoot, targetPath)
          .replace(/\\/g, "/")
          .normalize("NFC"),
      ];
    }
    const collected: string[] = [];
    const stack: string[] = [targetPath];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      const entries = readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = join(dir, entry.name);
        const st = lstatSync(full);
        if (st.isSymbolicLink()) {
          throw new IpcProtocolError(
            "VAULT_SCOPE_VIOLATION",
            `Symbolic link inside directory tree is forbidden: ${full}`,
            channel,
          );
        }
        const real = realpathSync(full);
        if (!isInsideCanonicalRoot(real, canonicalRoot, false)) {
          throw new IpcProtocolError(
            "VAULT_SCOPE_VIOLATION",
            `Entry escapes SourceRef root: ${full}`,
            channel,
          );
        }
        if (st.isDirectory()) {
          stack.push(real);
        } else if (st.isFile()) {
          collected.push(
            relative(canonicalRoot, real).replace(/\\/g, "/").normalize("NFC"),
          );
        }
      }
    }
    return collected;
  };

  const copyConfinedTree = (
    srcPath: string,
    destPath: string,
    isDirectory: boolean,
  ): void => {
    if (!isDirectory) {
      mkdirSync(dirname(destPath), { recursive: true });
      copyFileSync(srcPath, destPath);
      return;
    }
    mkdirSync(destPath, { recursive: true });
    const stack: Array<{ readonly src: string; readonly dest: string }> = [
      { src: srcPath, dest: destPath },
    ];
    while (stack.length > 0) {
      const current = stack.pop()!;
      const entries = readdirSync(current.src, { withFileTypes: true });
      for (const entry of entries) {
        const nextSrc = join(current.src, entry.name);
        const nextDest = join(current.dest, entry.name);
        const st = lstatSync(nextSrc);
        if (st.isSymbolicLink()) {
          throw new Error(`Symbolic link encountered during copy: ${nextSrc}`);
        }
        if (st.isDirectory()) {
          mkdirSync(nextDest, { recursive: true });
          stack.push({ src: nextSrc, dest: nextDest });
        } else if (st.isFile()) {
          copyFileSync(nextSrc, nextDest);
        }
      }
    }
  };

  const handleVaultRenameItem = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultRenameItemResult> => {
    const channel = IPC_CHANNELS.vaultRenameItem;
    const req = validateVaultRenameItemRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const vaultBaseDir = resolveManifestBaseDir(manifest);
    const {
      canonicalPath: realOldPath,
      isDirectory,
      matchedRoot,
    } = resolveExistingNonRootVaultItem(req.itemPath, roots, channel);

    try {
      assertSourceRefWritable(matchedRoot.sourceRef, "rename item");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }

    let cleanNewName: string;
    try {
      cleanNewName = validateSafeVaultSegmentName(req.newName, "newName");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }

    const parentDir = dirname(realOldPath);
    const oldBaseName = basename(realOldPath);
    const oldRelPosix = relative(matchedRoot.canonicalRoot, realOldPath)
      .replace(/\\/g, "/")
      .normalize("NFC");

    if (cleanNewName === oldBaseName) {
      const visibility = checkCreatedPathGlobVisibility(
        matchedRoot.sourceRef,
        oldRelPosix,
        { isDirectory },
      );
      return {
        ok: true,
        vaultId: manifest.id,
        oldPath: realOldPath,
        newPath: realOldPath,
        sourceRefId: matchedRoot.sourceRef.id,
        relativePath: oldRelPosix,
        isDirectory,
        rewrittenLinksCount: 0,
        rewrittenFiles: 0,
        skippedReadOnlyCount: 0,
        hiddenByGlob: visibility.hiddenByGlob,
        ...(visibility.warningMessage !== undefined
          ? { globWarning: visibility.warningMessage }
          : {}),
      };
    }

    const targetPath = join(parentDir, cleanNewName);
    const isCaseOnlySameItemRename =
      cleanNewName.toLowerCase() === oldBaseName.toLowerCase();
    if (!isCaseOnlySameItemRename && existsSync(targetPath)) {
      throw new IpcProtocolError(
        "FILE_EXISTS",
        `Target item already exists: ${targetPath}`,
        channel,
      );
    }

    const parentRelDir = relative(matchedRoot.canonicalRoot, parentDir)
      .replace(/\\/g, "/")
      .normalize("NFC");
    const newRelPosix =
      parentRelDir.length === 0 || parentRelDir === "."
        ? cleanNewName
        : `${parentRelDir}/${cleanNewName}`;

    if (existsSync(parentDir)) {
      const siblingEntries = readdirSync(parentDir)
        .filter((entry) => entry !== oldBaseName)
        .map((entry) =>
          parentRelDir.length === 0 || parentRelDir === "."
            ? entry
            : `${parentRelDir}/${entry}`,
        );
      const caseCollision = checkCaseOnlyPathCollision(
        newRelPosix,
        siblingEntries,
        matchedRoot.sourceRef.id,
      );
      if (caseCollision !== undefined) {
        throw new IpcProtocolError(
          "FILE_EXISTS",
          `Case-only filename collision in "${matchedRoot.sourceRef.id}": ${caseCollision.collidingPaths.join(" vs ")}`,
          channel,
        );
      }
    }

    const preCollectedRelPaths = collectConfinedRelPathsInTree(
      realOldPath,
      matchedRoot.canonicalRoot,
      isDirectory,
      channel,
    );
    const allFileMoves = preCollectedRelPaths.map((oldFileRel) => {
      const newFileRel = isDirectory
        ? `${newRelPosix}${oldFileRel.slice(oldRelPosix.length)}`
        : newRelPosix;
      return {
        oldSourceRefId: matchedRoot.sourceRef.id,
        oldRelativePath: oldFileRel,
        newSourceRefId: matchedRoot.sourceRef.id,
        newRelativePath: newFileRel,
      };
    });
    const markdownMoves = allFileMoves.filter(
      (m) =>
        /\.(md|markdown)$/i.test(m.oldRelativePath) ||
        /\.(md|markdown)$/i.test(m.newRelativePath),
    );
    const effectivePolicy =
      req.linkPolicy ?? getVaultLinkUpdatePolicy(manifest);

    if (
      req.linkPolicy === undefined &&
      effectivePolicy === "ask" &&
      markdownMoves.length > 0
    ) {
      const plan = planVaultLinkRewrites({
        manifest,
        moves: markdownMoves,
        vaultBaseDir,
        env,
      });
      if (plan.totalRewritesApplied > 0) {
        return {
          ok: false,
          requiresConfirmation: true,
          reason: "link_update_prompt",
          pendingFileCount: plan.updatedFiles.length,
          pendingLinkCount: plan.totalRewritesApplied,
          vaultId: manifest.id,
          oldPath: realOldPath,
          newPath: targetPath,
          sourceRefId: matchedRoot.sourceRef.id,
          relativePath: newRelPosix,
          isDirectory,
          rewrittenLinksCount: 0,
          rewrittenFiles: 0,
          skippedReadOnlyCount: plan.totalRewritesSkippedReadOnly,
        };
      }
    }

    renameSync(realOldPath, targetPath);
    const newCanonicalPath = realpathSync(targetPath);

    let rewrittenLinksCount = 0;
    let rewrittenFiles = 0;
    let skippedReadOnlyCount = 0;
    if (effectivePolicy !== "never" && markdownMoves.length > 0) {
      const rewriteRes = rewriteVaultIncomingLinks({
        manifest,
        moves: markdownMoves,
        vaultBaseDir,
        env,
      });
      rewrittenLinksCount = rewriteRes.totalRewritesApplied;
      rewrittenFiles = rewriteRes.updatedFiles.length;
      skippedReadOnlyCount = rewriteRes.totalRewritesSkippedReadOnly;
    }

    if (allFileMoves.length > 0) {
      await withVaultResources(
        manifest.id,
        env,
        nowIso,
        ({ database, ledger }) =>
          reconcileTargetedRenameOrMove({
            manifest,
            database,
            ledger,
            vaultBaseDir,
            env,
            nowIso,
            hints: allFileMoves,
            fallbackToFullReconcile: true,
          }),
      );
    } else {
      await reconcileActiveVault(manifest);
    }

    const visibility = checkCreatedPathGlobVisibility(
      matchedRoot.sourceRef,
      newRelPosix,
      { isDirectory },
    );

    return {
      ok: true,
      vaultId: manifest.id,
      oldPath: realOldPath,
      newPath: newCanonicalPath,
      sourceRefId: matchedRoot.sourceRef.id,
      relativePath: newRelPosix,
      isDirectory,
      rewrittenLinksCount,
      rewrittenFiles,
      skippedReadOnlyCount,
      hiddenByGlob: visibility.hiddenByGlob,
      ...(visibility.warningMessage !== undefined
        ? { globWarning: visibility.warningMessage }
        : {}),
    };
  };

  const invokeOsTrashItem = async (targetPath: string): Promise<void> => {
    if (trashItemProvider !== null) {
      await trashItemProvider(targetPath);
      return;
    }
    if (process.versions.electron !== undefined) {
      const mod = (await import(ELECTRON_SPECIFIER)) as ElectronModuleLike;
      if (mod.shell?.trashItem !== undefined) {
        await mod.shell.trashItem(targetPath);
        return;
      }
    }
    throw new Error("OS Trash is unavailable in this host environment.");
  };

  const handleVaultTrashItem = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultTrashItemResult> => {
    const channel = IPC_CHANNELS.vaultTrashItem;
    const req = validateVaultTrashItemRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const {
      canonicalPath: realTarget,
      isDirectory,
      matchedRoot,
    } = resolveExistingNonRootVaultItem(req.itemPath, roots, channel);

    try {
      assertSourceRefWritable(matchedRoot.sourceRef, "trash item");
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }

    const relPosix = relative(matchedRoot.canonicalRoot, realTarget)
      .replace(/\\/g, "/")
      .normalize("NFC");

    // Verify any subtree inside a directory is symlink-free before trashing or deleting.
    collectConfinedRelPathsInTree(
      realTarget,
      matchedRoot.canonicalRoot,
      isDirectory,
      channel,
    );

    if (isDirectory) {
      const entries = readdirSync(realTarget);
      if (entries.length > 0 && req.confirmedNonEmpty !== true) {
        return {
          ok: false,
          vaultId: manifest.id,
          itemPath: realTarget,
          sourceRefId: matchedRoot.sourceRef.id,
          relativePath: relPosix,
          isDirectory: true,
          trashed: false,
          permanentlyDeleted: false,
          requiresConfirmation: true,
          reason: "non_empty_folder",
          entryCount: entries.length,
        };
      }
    }

    try {
      await invokeOsTrashItem(realTarget);
      await reconcileActiveVault(manifest);
      return {
        ok: true,
        vaultId: manifest.id,
        itemPath: realTarget,
        sourceRefId: matchedRoot.sourceRef.id,
        relativePath: relPosix,
        isDirectory,
        trashed: true,
        permanentlyDeleted: false,
      };
    } catch (error: unknown) {
      if (req.allowPermanentDeleteFallback !== true) {
        return {
          ok: false,
          vaultId: manifest.id,
          itemPath: realTarget,
          sourceRefId: matchedRoot.sourceRef.id,
          relativePath: relPosix,
          isDirectory,
          trashed: false,
          permanentlyDeleted: false,
          requiresConfirmation: true,
          reason: "trash_unavailable",
          errorMessage: error instanceof Error ? error.message : String(error),
        };
      }
      rmSync(realTarget, { recursive: isDirectory, force: false });
      await reconcileActiveVault(manifest);
      return {
        ok: true,
        vaultId: manifest.id,
        itemPath: realTarget,
        sourceRefId: matchedRoot.sourceRef.id,
        relativePath: relPosix,
        isDirectory,
        trashed: false,
        permanentlyDeleted: true,
      };
    }
  };

  const handleVaultMoveItem = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultMoveItemResult> => {
    const channel = IPC_CHANNELS.vaultMoveItem;
    const req = validateVaultMoveItemRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const vaultBaseDir = resolveManifestBaseDir(manifest);
    const {
      canonicalPath: realOldPath,
      isDirectory,
      matchedRoot: originRoot,
    } = resolveExistingNonRootVaultItem(req.itemPath, roots, channel);

    if (req.mode === "move") {
      try {
        assertSourceRefWritable(originRoot.sourceRef, "move item");
      } catch (error: unknown) {
        throw mapVaultTargetErrorToIpc(error, channel);
      }
    }

    let destRoot: ScopedVaultRoot;
    let realTargetDir: string;
    if (req.targetDirPath !== undefined) {
      if (!existsSync(req.targetDirPath)) {
        throw new IpcProtocolError(
          "FILE_NOT_FOUND",
          `Target folder does not exist: ${req.targetDirPath}`,
          channel,
        );
      }
      const dirStat = lstatSync(req.targetDirPath);
      if (dirStat.isSymbolicLink()) {
        throw new IpcProtocolError(
          "VAULT_SCOPE_VIOLATION",
          `Target folder cannot be a symbolic link: ${req.targetDirPath}`,
          channel,
        );
      }
      if (!dirStat.isDirectory()) {
        throw new IpcProtocolError(
          "INVALID_PAYLOAD",
          `Target path is not a directory: ${req.targetDirPath}`,
          channel,
        );
      }
      const resolvedDest = resolveWritablePathInsideVault(
        req.targetDirPath,
        roots,
        channel,
        true,
      );
      destRoot = resolvedDest.root;
      realTargetDir = resolvedDest.canonicalPath;
      if (
        req.targetSourceRefId !== undefined &&
        destRoot.sourceRef.id !== req.targetSourceRefId
      ) {
        throw new IpcProtocolError(
          "VAULT_SCOPE_VIOLATION",
          `Target folder "${req.targetDirPath}" belongs to "${destRoot.sourceRef.id}", not "${req.targetSourceRefId}".`,
          channel,
        );
      }
    } else {
      const targetSourceId = req.targetSourceRefId!;
      const declared = manifest.sources.find(
        (src) => src.id === targetSourceId,
      );
      if (declared === undefined) {
        throw new IpcProtocolError(
          "SOURCE_NOT_FOUND",
          `SourceRef "${targetSourceId}" is not declared in Vault "${manifest.id}".`,
          channel,
        );
      }
      try {
        assertSourceRefWritable(declared, `${req.mode} item`);
      } catch (error: unknown) {
        throw mapVaultTargetErrorToIpc(error, channel);
      }
      const onlineDest = roots.find((r) => r.sourceRef.id === targetSourceId);
      if (onlineDest === undefined) {
        throw new IpcProtocolError(
          "SOURCE_NOT_FOUND",
          `Target SourceRef "${targetSourceId}" is offline or missing on disk.`,
          channel,
        );
      }
      destRoot = onlineDest;
      realTargetDir = onlineDest.canonicalRoot;
    }

    try {
      assertSourceRefWritable(destRoot.sourceRef, `${req.mode} item`);
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }

    if (
      isDirectory &&
      (realTargetDir === realOldPath ||
        realTargetDir.startsWith(`${realOldPath}${sep}`))
    ) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `Cannot ${req.mode} folder "${realOldPath}" into itself or one of its descendants.`,
        channel,
      );
    }

    const destBaseName = req.targetFileName ?? basename(realOldPath);
    const targetPath = join(realTargetDir, destBaseName);
    const oldRelPosix = relative(originRoot.canonicalRoot, realOldPath)
      .replace(/\\/g, "/")
      .normalize("NFC");
    const targetDirRel = relative(destRoot.canonicalRoot, realTargetDir)
      .replace(/\\/g, "/")
      .normalize("NFC");
    const newRelPosix =
      targetDirRel.length === 0 || targetDirRel === "."
        ? destBaseName
        : `${targetDirRel}/${destBaseName}`;

    if (req.mode === "move" && targetPath === realOldPath) {
      const visibility = checkCreatedPathGlobVisibility(
        destRoot.sourceRef,
        newRelPosix,
        { isDirectory },
      );
      return {
        ok: true,
        vaultId: manifest.id,
        mode: req.mode,
        oldPath: realOldPath,
        newPath: realOldPath,
        oldSourceRefId: originRoot.sourceRef.id,
        sourceRefId: destRoot.sourceRef.id,
        relativePath: newRelPosix,
        isDirectory,
        rewrittenFileCount: 0,
        rewrittenLinkCount: 0,
        skippedReadOnlyCount: 0,
        hiddenByGlob: visibility.hiddenByGlob,
        ...(visibility.warningMessage !== undefined
          ? { globWarning: visibility.warningMessage }
          : {}),
      };
    }

    if (existsSync(targetPath)) {
      throw new IpcProtocolError(
        "FILE_EXISTS",
        `Target item already exists: ${targetPath}`,
        channel,
      );
    }

    if (existsSync(realTargetDir)) {
      const siblingEntries = readdirSync(realTargetDir).map((entry) =>
        targetDirRel.length === 0 || targetDirRel === "."
          ? entry
          : `${targetDirRel}/${entry}`,
      );
      const caseCollision = checkCaseOnlyPathCollision(
        newRelPosix,
        siblingEntries,
        destRoot.sourceRef.id,
      );
      if (caseCollision !== undefined) {
        throw new IpcProtocolError(
          "FILE_EXISTS",
          `Case-only filename collision in "${destRoot.sourceRef.id}": ${caseCollision.collidingPaths.join(" vs ")}`,
          channel,
        );
      }
    }

    const preCollectedRelPaths = collectConfinedRelPathsInTree(
      realOldPath,
      originRoot.canonicalRoot,
      isDirectory,
      channel,
    );
    const allFileMoves = preCollectedRelPaths.map((oldFileRel) => {
      const newFileRel = isDirectory
        ? `${newRelPosix}${oldFileRel.slice(oldRelPosix.length)}`
        : newRelPosix;
      return {
        oldSourceRefId: originRoot.sourceRef.id,
        oldRelativePath: oldFileRel,
        newSourceRefId: destRoot.sourceRef.id,
        newRelativePath: newFileRel,
      };
    });
    const markdownMoves = allFileMoves.filter(
      (m) =>
        /\.(md|markdown)$/i.test(m.oldRelativePath) ||
        /\.(md|markdown)$/i.test(m.newRelativePath),
    );
    const effectivePolicy =
      req.linkPolicy ?? getVaultLinkUpdatePolicy(manifest);

    if (
      req.mode === "move" &&
      req.linkPolicy === undefined &&
      effectivePolicy === "ask" &&
      markdownMoves.length > 0
    ) {
      const plan = planVaultLinkRewrites({
        manifest,
        moves: markdownMoves,
        vaultBaseDir,
        env,
      });
      if (plan.totalRewritesApplied > 0) {
        return {
          ok: false,
          requiresConfirmation: true,
          reason: "link_update_prompt",
          pendingFileCount: plan.updatedFiles.length,
          pendingLinkCount: plan.totalRewritesApplied,
          vaultId: manifest.id,
          mode: req.mode,
          oldPath: realOldPath,
          newPath: targetPath,
          oldSourceRefId: originRoot.sourceRef.id,
          sourceRefId: destRoot.sourceRef.id,
          relativePath: newRelPosix,
          isDirectory,
          rewrittenFileCount: 0,
          rewrittenLinkCount: 0,
          skippedReadOnlyCount: plan.totalRewritesSkippedReadOnly,
        };
      }
    }

    if (req.mode === "move") {
      try {
        renameSync(realOldPath, targetPath);
      } catch (error: unknown) {
        const code =
          typeof error === "object" && error !== null && "code" in error
            ? String((error as { readonly code?: unknown }).code)
            : "";
        if (code === "EXDEV") {
          copyConfinedTree(realOldPath, targetPath, isDirectory);
          rmSync(realOldPath, { recursive: isDirectory, force: false });
        } else {
          throw error;
        }
      }
    } else {
      copyConfinedTree(realOldPath, targetPath, isDirectory);
    }

    const newCanonicalPath = realpathSync(targetPath);
    let rewrittenFileCount = 0;
    let rewrittenLinkCount = 0;
    let skippedReadOnlyCount = 0;

    if (req.mode === "move") {
      if (effectivePolicy !== "never" && markdownMoves.length > 0) {
        const rewriteRes = rewriteVaultIncomingLinks({
          manifest,
          moves: markdownMoves,
          vaultBaseDir,
          env,
        });
        rewrittenFileCount = rewriteRes.updatedFiles.length;
        rewrittenLinkCount = rewriteRes.totalRewritesApplied;
        skippedReadOnlyCount = rewriteRes.totalRewritesSkippedReadOnly;
      }

      if (allFileMoves.length > 0) {
        await withVaultResources(
          manifest.id,
          env,
          nowIso,
          ({ database, ledger }) =>
            reconcileTargetedRenameOrMove({
              manifest,
              database,
              ledger,
              vaultBaseDir,
              env,
              nowIso,
              hints: allFileMoves,
              fallbackToFullReconcile: true,
            }),
        );
      } else {
        await reconcileActiveVault(manifest);
      }
    } else {
      await reconcileActiveVault(manifest);
    }

    const visibility = checkCreatedPathGlobVisibility(
      destRoot.sourceRef,
      newRelPosix,
      { isDirectory },
    );

    return {
      ok: true,
      vaultId: manifest.id,
      mode: req.mode,
      oldPath: realOldPath,
      newPath: newCanonicalPath,
      oldSourceRefId: originRoot.sourceRef.id,
      sourceRefId: destRoot.sourceRef.id,
      relativePath: newRelPosix,
      isDirectory,
      rewrittenFileCount,
      rewrittenLinkCount,
      skippedReadOnlyCount,
      hiddenByGlob: visibility.hiddenByGlob,
      ...(visibility.warningMessage !== undefined
        ? { globWarning: visibility.warningMessage }
        : {}),
    };
  };

  const handleVaultSaveAttachment = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultSaveAttachmentResult> => {
    const channel = IPC_CHANNELS.vaultSaveAttachment;
    const req = validateVaultSaveAttachmentRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const vaultBaseDir = resolveManifestBaseDir(manifest);
    const bytes = new Uint8Array(Buffer.from(req.dataBase64, "base64"));

    let saved;
    try {
      saved = await withVaultResources(
        manifest.id,
        env,
        nowIso,
        ({ database }) =>
          saveVaultAttachment({
            manifest,
            vaultBaseDir,
            bytes,
            mimeType: req.mimeType,
            fileName: req.fileName,
            isClipboardPaste: req.isClipboardPaste,
            altText: req.altText,
            activeNotePath: req.activeNotePath,
            activeSourceRefId: req.activeSourceRefId,
            storageMode: req.storageMode,
            env,
            database,
            nowIso,
          }),
      );
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }

    watcherManager.recordSelfWrite(saved.filePath, saved.sha256);

    if (saved.manifestUpdated) {
      const targetManifestPath =
        activeVaultManifest !== null &&
        activeVaultManifest.id === saved.manifest.id &&
        activeVaultPath !== null
          ? activeVaultPath
          : store.resolveVaultManifestPath(saved.manifest.id);
      store.saveVaultManifest(saved.manifest, targetManifestPath);
      if (
        activeVaultManifest !== null &&
        activeVaultManifest.id === saved.manifest.id
      ) {
        setActiveVault(saved.manifest, targetManifestPath, true);
      }
    }

    return {
      vaultId: saved.vaultId,
      sourceRefId: saved.sourceRefId,
      relativePath: saved.relativePath,
      filePath: saved.filePath,
      fileName: saved.fileName,
      sha256: saved.sha256,
      byteSize: saved.byteSize,
      mimeType: saved.mimeType,
      linkTarget: saved.linkTarget,
      markdown: saved.markdown,
      mediaUrl: saved.mediaUrl,
      deduplicated: saved.deduplicated,
      fellBackToManagedHome: saved.fellBackToManagedHome,
      manifestUpdated: saved.manifestUpdated,
      ...(saved.manifestUpdated ? { manifest: saved.manifest } : {}),
      ...(saved.docId !== undefined ? { docId: saved.docId } : {}),
      registeredL0: saved.registeredL0,
    };
  };

  const handleVaultFindUnusedAttachments = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultFindUnusedAttachmentsResult => {
    const channel = IPC_CHANNELS.vaultFindUnusedAttachments;
    const req = validateVaultFindUnusedAttachmentsRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const vaultBaseDir = resolveManifestBaseDir(manifest);
    return findUnusedVaultAttachments({
      manifest,
      vaultBaseDir,
      env,
    });
  };

  const handleVaultUpdateAttachmentSettings = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultUpdateAttachmentSettingsResult => {
    const channel = IPC_CHANNELS.vaultUpdateAttachmentSettings;
    const req = validateVaultUpdateAttachmentSettingsRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const nextManifest: VaultManifest = {
      ...manifest,
      ...(req.attachmentStorageMode !== undefined
        ? { attachmentStorageMode: req.attachmentStorageMode }
        : {}),
      ...(req.compressOversizedImages !== undefined
        ? { compressOversizedImages: req.compressOversizedImages }
        : {}),
    };
    const validation = validateVaultManifest(nextManifest);
    if (!validation.valid) {
      throw new IpcProtocolError(
        "VAULT_MANIFEST_INVALID",
        validation.errors.join("; "),
        channel,
      );
    }
    const targetManifestPath =
      activeVaultManifest !== null &&
      activeVaultManifest.id === nextManifest.id &&
      activeVaultPath !== null
        ? activeVaultPath
        : store.resolveVaultManifestPath(nextManifest.id);
    const savedPath = store.saveVaultManifest(nextManifest, targetManifestPath);
    if (
      activeVaultManifest !== null &&
      activeVaultManifest.id === nextManifest.id
    ) {
      setActiveVault(nextManifest, savedPath, false);
    }
    return {
      manifest: nextManifest,
      manifestPath: savedPath,
    };
  };

  const handleVaultReadVisualDocument = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultReadVisualDocumentResult> => {
    const channel = IPC_CHANNELS.vaultReadVisualDocument;
    const req = validateVaultReadVisualDocumentRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const vaultBaseDir = resolveManifestBaseDirForVault(manifest);
    const annotationsDir = resolveAnnotationsDirForManifest(manifest);
    const mediaOptions = {
      manifests: [manifest],
      resolveVaultBaseDir: () => vaultBaseDir,
      env,
    };

    let canonicalFilePath: string | undefined;
    if (req.filePath !== undefined) {
      canonicalFilePath = assertExistingNoteInsideVault(
        req.filePath,
        roots,
        channel,
      ).canonicalPath;
    }

    const matchingRoot =
      canonicalFilePath !== undefined
        ? roots.find((root) =>
            isInsideCanonicalRoot(canonicalFilePath, root.canonicalRoot, false),
          )
        : undefined;
    const matchingRelativePath =
      matchingRoot !== undefined && canonicalFilePath !== undefined
        ? relative(matchingRoot.canonicalRoot, canonicalFilePath)
            .replace(/\\/g, "/")
            .normalize("NFC")
        : undefined;

    const findLocator = async (): Promise<DocLocatorRecord | undefined> => {
      const lookup = () =>
        withVaultResources(manifest.id, env, nowIso, ({ database }) => {
          if (req.docId !== undefined) {
            return database.getLocatorByDocId(req.docId);
          }
          if (
            matchingRoot === undefined ||
            matchingRelativePath === undefined
          ) {
            return undefined;
          }
          return database
            .listAllLocators()
            .find(
              (item) =>
                item.status !== "retracted" &&
                item.sourceRefId === matchingRoot.sourceRef.id &&
                item.relativePath === matchingRelativePath,
            );
        });
      let locator = await lookup();
      if (locator === undefined) {
        await reconcileActiveVault(manifest);
        locator = await lookup();
      }
      return locator;
    };

    const locator = await findLocator();
    if (locator === undefined || locator.status === "retracted") {
      throw new IpcProtocolError(
        "FILE_NOT_FOUND",
        "Visual document is not indexed in the active Vault.",
        channel,
      );
    }

    let sidecar: VisualAnnotationSidecar | undefined;
    try {
      sidecar = readAnnotationSidecar(annotationsDir, locator.docId);
    } catch (error: unknown) {
      throw mapAnnotationErrorToIpc(error, channel);
    }
    const annotations = sidecar?.annotations ?? [];
    const resolvedSidecar: VisualAnnotationSidecar = sidecar ?? {
      schemaVersion: 1,
      docId: locator.docId,
      annotations: [],
    };
    const fileName = basename(locator.relativePath);
    const dotIndex = fileName.lastIndexOf(".");
    const title = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
    const locatorRoot = roots.find(
      (root) => root.sourceRef.id === locator.sourceRefId,
    );
    const locatorFilePath =
      locatorRoot !== undefined
        ? join(locatorRoot.canonicalRoot, locator.relativePath)
        : locator.relativePath;
    const baseResult = {
      vaultId: manifest.id,
      docId: locator.docId,
      sourceRefId: locator.sourceRefId,
      relativePath: locator.relativePath,
      filePath: locatorFilePath,
      title,
      mediaKind: locator.mediaKind,
      annotations,
      sidecar: resolvedSidecar,
    } as const;

    if (getEbookFormatFromFileName(locator.relativePath) !== null) {
      let canonicalBookPath: string;
      try {
        canonicalBookPath = assertExistingNoteInsideVault(
          locatorFilePath,
          roots,
          channel,
        ).canonicalPath;
      } catch {
        return {
          ...baseResult,
          pages: [],
          errorMessage: "Ebook file is unavailable for this document.",
          ebookErrorCode: "CORRUPT_FILE",
        };
      }
      try {
        const fileStat = statSync(canonicalBookPath);
        if (fileStat.size > MAX_EBOOK_INPUT_BYTES) {
          throw new EbookParseError(
            "OVERSIZED_INPUT",
            `Ebook input exceeds the ${MAX_EBOOK_INPUT_BYTES}-byte limit.`,
          );
        }
        const bytes = new Uint8Array(readFileSync(canonicalBookPath));
        const book = await parseEbookDocument(bytes, { fileName });
        return {
          ...baseResult,
          pages: [],
          book,
        };
      } catch (error: unknown) {
        if (error instanceof EbookParseError) {
          return {
            ...baseResult,
            pages: [],
            errorMessage: error.message,
            ebookErrorCode: error.code,
          };
        }
        return {
          ...baseResult,
          pages: [],
          errorMessage: "Unable to parse this ebook document.",
          ebookErrorCode: "CORRUPT_FILE",
        };
      }
    }

    if (locator.mediaKind === "image") {
      try {
        const resolved = resolveMediaRegion(
          {
            vaultId: manifest.id,
            sourceId: locator.sourceRefId,
            relativePath: locator.relativePath,
            page: 1,
            bbox: [0, 0, 1, 1],
          },
          mediaOptions,
        );
        return {
          ...baseResult,
          pages: [
            {
              pageIndex: 0,
              label: fileName,
              mimeType: resolved.mimeType,
              src: resolved.url,
            },
          ],
        };
      } catch {
        return {
          ...baseResult,
          pages: [],
          errorMessage: "Visual media is unavailable for this document.",
        };
      }
    }

    if (locator.mediaKind === "comic") {
      try {
        const locatorRoot = roots.find(
          (root) => root.sourceRef.id === locator.sourceRefId,
        );
        const locatorFilePath =
          locatorRoot !== undefined
            ? join(locatorRoot.canonicalRoot, locator.relativePath)
            : locator.relativePath;
        const { canonicalPath } = assertExistingNoteInsideVault(
          locatorFilePath,
          roots,
          channel,
        );
        const bytes = readBoundedFileSync(
          canonicalPath,
          MAX_CBZ_INPUT_BYTES,
          channel,
          "Comic archive",
        ).bytes;
        const archive = await parseCbzArchive(new Uint8Array(bytes));
        return {
          ...baseResult,
          pages: archive.pages,
          ...(archive.readingDirectionHint !== undefined
            ? { readingDirection: archive.readingDirectionHint }
            : {}),
        };
      } catch (error: unknown) {
        return {
          ...baseResult,
          pages: [],
          errorMessage:
            error instanceof Error
              ? error.message
              : "Unable to decode this comic archive.",
        };
      }
    }

    if (locator.mediaKind === "pdf") {
      let resolved: ReturnType<typeof resolveMediaRegion>;
      try {
        resolved = resolveMediaRegion(
          {
            vaultId: manifest.id,
            sourceId: locator.sourceRefId,
            relativePath: locator.relativePath,
            page: 1,
            bbox: [0, 0, 1, 1],
          },
          mediaOptions,
        );
      } catch {
        return {
          ...baseResult,
          pages: [],
          errorMessage: "PDF media is unavailable for this document.",
        };
      }

      let canonicalPdfPath: string;
      try {
        const locatorRoot = roots.find(
          (root) => root.sourceRef.id === locator.sourceRefId,
        );
        const locatorFilePath =
          locatorRoot !== undefined
            ? join(locatorRoot.canonicalRoot, locator.relativePath)
            : locator.relativePath;
        canonicalPdfPath = assertExistingNoteInsideVault(
          locatorFilePath,
          roots,
          channel,
        ).canonicalPath;
      } catch {
        return {
          ...baseResult,
          pages: [],
          errorMessage: "PDF media is unavailable for this document.",
        };
      }

      let pdfBytes: Uint8Array;
      try {
        pdfBytes = new Uint8Array(
          readBoundedFileSync(
            canonicalPdfPath,
            MAX_PDF_INPUT_BYTES,
            channel,
            "PDF document",
          ).bytes,
        );
      } catch (error: unknown) {
        return {
          ...baseResult,
          pages: [],
          errorMessage:
            error instanceof IpcProtocolError
              ? error.message
              : "PDF media is unavailable for this document.",
        };
      }

      try {
        const actualPageCount = await readPdfPageCount(pdfBytes, {
          loadPdfJs: loadNodePdfJs,
        });
        const pageCount = clampPdfPageCount(actualPageCount);
        return {
          ...baseResult,
          pages: Array.from({ length: pageCount }, (_, pageIndex) => ({
            pageIndex,
            label: `${fileName} #${pageIndex + 1}`,
            mimeType: "application/pdf",
            src: resolved.url,
          })),
        };
      } catch {
        return {
          ...baseResult,
          pages: [],
          errorMessage: "Unable to parse this PDF document.",
        };
      }
    }

    return {
      ...baseResult,
      pages: [],
      errorMessage: "Document is not a supported visual media format.",
    };
  };

  const handleVaultReadAnnotations = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultReadAnnotationsResult => {
    const channel = IPC_CHANNELS.vaultReadAnnotations;
    const req = validateVaultReadAnnotationsRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const annotationsDir = resolveAnnotationsDirForManifest(manifest);
    try {
      const sidecar = readAnnotationSidecar(annotationsDir, req.docId);
      return {
        vaultId: manifest.id,
        docId: req.docId,
        exists: sidecar !== undefined,
        sidecar: sidecar ?? {
          schemaVersion: 1,
          docId: req.docId,
          annotations: [],
        },
        annotations: sidecar?.annotations ?? [],
      };
    } catch (error: unknown) {
      throw mapAnnotationErrorToIpc(error, channel);
    }
  };

  const handleVaultUpsertAnnotation = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultAnnotationMutationResult> => {
    const channel = IPC_CHANNELS.vaultUpsertAnnotation;
    const req = validateVaultUpsertAnnotationRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const annotationsDir = resolveAnnotationsDirForManifest(manifest);
    try {
      const sidecar = await withVaultResources(
        manifest.id,
        env,
        nowIso,
        ({ database }) =>
          upsertVisualAnnotation({
            annotationsDir,
            docId: req.docId,
            annotation: req.annotation,
            database,
            ...(nowIso !== undefined ? { nowIso } : {}),
          }),
      );
      return {
        vaultId: manifest.id,
        docId: req.docId,
        sidecar,
        annotations: sidecar.annotations,
      };
    } catch (error: unknown) {
      throw mapAnnotationErrorToIpc(error, channel);
    }
  };

  const handleVaultApplyUserOcrCorrection = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultAnnotationMutationResult> => {
    const channel = IPC_CHANNELS.vaultApplyUserOcrCorrection;
    const req = validateVaultApplyUserOcrCorrectionRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const annotationsDir = resolveAnnotationsDirForManifest(manifest);
    try {
      const sidecar = await withVaultResources(
        manifest.id,
        env,
        nowIso,
        ({ database }) =>
          applyUserOcrCorrectionToAnnotation({
            annotationsDir,
            docId: req.docId,
            anchorId: req.anchorId,
            userCorrectedText: req.userCorrectedText,
            database,
            ...(nowIso !== undefined ? { nowIso } : {}),
          }),
      );
      return {
        vaultId: manifest.id,
        docId: req.docId,
        sidecar,
        annotations: sidecar.annotations,
      };
    } catch (error: unknown) {
      throw mapAnnotationErrorToIpc(error, channel);
    }
  };

  const handleVaultApplyMachineOcr = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultAnnotationMutationResult> => {
    const channel = IPC_CHANNELS.vaultApplyMachineOcr;
    const req = validateVaultApplyMachineOcrRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const annotationsDir = resolveAnnotationsDirForManifest(manifest);
    try {
      const sidecar = await withVaultResources(
        manifest.id,
        env,
        nowIso,
        ({ database }) =>
          applyMachineOcrToAnnotation({
            annotationsDir,
            docId: req.docId,
            anchorId: req.anchorId,
            machineOcrText: req.machineOcrText,
            ...(req.cropSha256 !== undefined
              ? { cropSha256: req.cropSha256 }
              : {}),
            database,
            ...(nowIso !== undefined ? { nowIso } : {}),
          }),
      );
      return {
        vaultId: manifest.id,
        docId: req.docId,
        sidecar,
        annotations: sidecar.annotations,
      };
    } catch (error: unknown) {
      throw mapAnnotationErrorToIpc(error, channel);
    }
  };

  const handleVaultDeleteAnnotation = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultAnnotationMutationResult> => {
    const channel = IPC_CHANNELS.vaultDeleteAnnotation;
    const req = validateVaultDeleteAnnotationRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const annotationsDir = resolveAnnotationsDirForManifest(manifest);
    try {
      const sidecar = await withVaultResources(
        manifest.id,
        env,
        nowIso,
        ({ database }) =>
          deleteVisualAnnotation({
            annotationsDir,
            docId: req.docId,
            anchorId: req.anchorId,
            database,
          }),
      );
      const resolvedSidecar: VisualAnnotationSidecar = sidecar ?? {
        schemaVersion: 1,
        docId: req.docId,
        annotations: [],
      };
      return {
        vaultId: manifest.id,
        docId: req.docId,
        sidecar: resolvedSidecar,
        annotations: resolvedSidecar.annotations,
      };
    } catch (error: unknown) {
      throw mapAnnotationErrorToIpc(error, channel);
    }
  };

  const handleVaultExportCompanionNote = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultExportCompanionNoteResult> => {
    const channel = IPC_CHANNELS.vaultExportCompanionNote;
    const req = validateVaultExportCompanionNoteRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const vaultBaseDir = resolveManifestBaseDirForVault(manifest);
    const annotationsDir = resolveAnnotationsDirForManifest(manifest);

    let locator: DocLocatorRecord | undefined;
    try {
      locator = await withVaultResources(
        manifest.id,
        env,
        nowIso,
        ({ database }) => database.getLocatorByDocId(req.docId),
      );
    } catch {
      locator = undefined;
    }

    const portableSourcePath =
      locator?.relativePath ??
      (req.sourcePath !== undefined && !isAbsolute(req.sourcePath)
        ? req.sourcePath
        : undefined);
    const fileName = portableSourcePath?.split(/[\\/]/).pop();
    const fallbackTitle =
      fileName !== undefined && fileName.length > 0
        ? fileName.replace(/\.[^.]+$/, "")
        : undefined;
    const title = req.title ?? fallbackTitle;

    try {
      const result = exportAnnotationsAsCompanionNote({
        manifest,
        vaultBaseDir,
        docId: req.docId,
        annotationsDir,
        env,
        ...(title !== undefined ? { title } : {}),
        ...(portableSourcePath !== undefined
          ? { sourcePath: portableSourcePath }
          : {}),
        ...(req.fileName !== undefined ? { fileName: req.fileName } : {}),
        ...(req.activePath !== undefined ? { activePath: req.activePath } : {}),
        ...(req.activeSourceRefId !== undefined
          ? { activeSourceRefId: req.activeSourceRefId }
          : {}),
        ...(req.parentDir !== undefined ? { parentDir: req.parentDir } : {}),
        ...(req.sourceRefId !== undefined
          ? { sourceRefId: req.sourceRefId }
          : {}),
        ...(req.placement !== undefined ? { placement: req.placement } : {}),
        ...(req.overwrite !== undefined ? { overwrite: req.overwrite } : {}),
        ...(req.autoRenameOnCollision !== undefined
          ? { autoRenameOnCollision: req.autoRenameOnCollision }
          : {}),
        ...(req.includeMachineOcrWhenVerified !== undefined
          ? { includeMachineOcrWhenVerified: req.includeMachineOcrWhenVerified }
          : {}),
        ...(nowIso !== undefined ? { nowIso } : {}),
      });
      watcherManager.recordSelfWrite(result.filePath, result.sha256);
      await reconcileActiveVault(manifest);
      return {
        vaultId: result.vaultId,
        docId: result.docId,
        sourceRefId: result.sourceRefId,
        relativePath: result.relativePath,
        filePath: result.filePath,
        fileName: result.fileName,
        sha256: result.sha256,
        byteSize: result.byteSize,
        content: result.content,
        annotationCount: result.annotationCount,
        collided: result.collided,
        fellBackToDefault: result.fellBackToDefault,
        fallbackReason: result.fallbackReason,
        hiddenByGlob: result.hiddenByGlob,
        ...(result.globWarning !== undefined
          ? { globWarning: result.globWarning }
          : {}),
      };
    } catch (error: unknown) {
      throw mapVaultTargetErrorToIpc(error, channel);
    }
  };

  const handleVaultResolveAnchorPreview = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VisualAnchorPreview> => {
    const channel = IPC_CHANNELS.vaultResolveAnchorPreview;
    const req = validateVaultResolveAnchorPreviewRequest(payload);
    let parsed;
    try {
      parsed = parseKveriaAnchorUri(req.uri);
    } catch (error: unknown) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        error instanceof Error ? error.message : "Invalid anchor URI.",
        channel,
      );
    }
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const vaultBaseDir = resolveManifestBaseDirForVault(manifest);
    const annotationsDir = resolveAnnotationsDirForManifest(manifest);
    const mediaOptions = {
      manifests: [manifest],
      resolveVaultBaseDir: () => vaultBaseDir,
      env,
    };
    const pageIndex = parsePageOrEntryIndex(parsed.pageOrEntry);

    let annotations: readonly VisualAnnotationEntry[];
    try {
      annotations =
        readAnnotationSidecar(annotationsDir, parsed.docId)?.annotations ?? [];
    } catch {
      annotations = [];
    }
    const bboxesEqual = (
      a: VisualAnchorPreview["normalizedBbox"],
      b: VisualAnchorPreview["normalizedBbox"],
    ): boolean =>
      Math.abs(a.x - b.x) <= 1e-6 &&
      Math.abs(a.y - b.y) <= 1e-6 &&
      Math.abs(a.width - b.width) <= 1e-6 &&
      Math.abs(a.height - b.height) <= 1e-6;
    const matching =
      (parsed.anchorId !== undefined
        ? annotations.find((item) => item.anchorId === parsed.anchorId)
        : undefined) ??
      annotations.find(
        (item) =>
          item.pageOrEntry === parsed.pageOrEntry &&
          bboxesEqual(item.normalizedBbox, parsed.normalizedBbox),
      );
    const resolvedAnchorId = matching?.anchorId ?? parsed.anchorId;
    const uri = (() => {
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
        return req.uri.trim();
      }
    })();
    const ocrText =
      matching !== undefined ? getEffectiveOcrText(matching).trim() : "";
    const base: VisualAnchorPreview = {
      uri,
      docId: parsed.docId,
      pageOrEntry: parsed.pageOrEntry,
      pageIndex,
      normalizedBbox: parsed.normalizedBbox,
      ...(resolvedAnchorId !== undefined ? { anchorId: resolvedAnchorId } : {}),
      ...(matching?.marginNote.trim()
        ? { marginNote: matching.marginNote }
        : {}),
      ...(ocrText.length > 0 ? { ocrText } : {}),
      ...(matching !== undefined
        ? { ocrProvenance: matching.ocrProvenance }
        : {}),
      kind: "unavailable",
    };

    let locator: DocLocatorRecord | undefined;
    try {
      locator = await withVaultResources(
        manifest.id,
        env,
        nowIso,
        ({ database }) => database.getLocatorByDocId(parsed.docId),
      );
    } catch {
      locator = undefined;
    }
    if (locator === undefined || locator.status === "retracted") {
      return {
        ...base,
        reason: "Document is not indexed in the active Vault.",
      };
    }
    const sourceLabel = basename(locator.relativePath);
    const withSource: VisualAnchorPreview = {
      ...base,
      sourceLabel,
    };
    const bboxTuple: readonly [number, number, number, number] = [
      parsed.normalizedBbox.x,
      parsed.normalizedBbox.y,
      parsed.normalizedBbox.width,
      parsed.normalizedBbox.height,
    ];

    if (locator.mediaKind === "image") {
      try {
        const resolved = resolveMediaRegion(
          {
            vaultId: manifest.id,
            sourceId: locator.sourceRefId,
            relativePath: locator.relativePath,
            page: pageIndex + 1,
            bbox: bboxTuple,
          },
          mediaOptions,
        );
        return {
          ...withSource,
          kind: "image",
          mimeType: resolved.mimeType,
          mediaUrl: resolved.url,
        };
      } catch (error: unknown) {
        return {
          ...withSource,
          reason:
            error instanceof IpcProtocolError &&
            error.code === "SOURCE_NOT_FOUND"
              ? "Media file is missing or offline."
              : "Media preview is unavailable.",
        };
      }
    }

    if (locator.mediaKind === "pdf") {
      try {
        const resolved = resolveMediaRegion(
          {
            vaultId: manifest.id,
            sourceId: locator.sourceRefId,
            relativePath: locator.relativePath,
            page: pageIndex + 1,
            bbox: bboxTuple,
          },
          mediaOptions,
        );
        return {
          ...withSource,
          kind: "pdf",
          mimeType: resolved.mimeType,
          mediaUrl: resolved.url,
        };
      } catch (error: unknown) {
        return {
          ...withSource,
          reason:
            error instanceof IpcProtocolError &&
            error.code === "SOURCE_NOT_FOUND"
              ? "Media file is missing or offline."
              : "PDF preview is unavailable.",
        };
      }
    }

    if (locator.mediaKind === "comic") {
      try {
        const locatorRoot = roots.find(
          (root) => root.sourceRef.id === locator.sourceRefId,
        );
        const locatorFilePath =
          locatorRoot !== undefined
            ? join(locatorRoot.canonicalRoot, locator.relativePath)
            : locator.relativePath;
        const { canonicalPath } = assertExistingNoteInsideVault(
          locatorFilePath,
          roots,
          channel,
        );
        const bytes = readBoundedFileSync(
          canonicalPath,
          MAX_CBZ_INPUT_BYTES,
          channel,
          "Comic archive",
        ).bytes;
        const archive = await parseCbzArchive(new Uint8Array(bytes));
        const page =
          archive.pages.find(
            (item) => item.label.normalize("NFC") === parsed.pageOrEntry,
          ) ??
          archive.pages[pageIndex] ??
          archive.pages[0];
        if (page === undefined) {
          return {
            ...withSource,
            reason: "Comic page preview is unavailable.",
          };
        }
        const isSafeRaster =
          /^data:image\/(?:png|jpeg|jpg|webp|gif|avif|bmp);base64,[A-Za-z0-9+/=]+$/i.test(
            page.src,
          );
        if (!isSafeRaster) {
          return {
            ...withSource,
            reason: "Comic page preview is unavailable.",
          };
        }
        return {
          ...withSource,
          kind: "comic",
          mimeType: page.mimeType,
          previewDataUrl: page.src,
          ...(page.width !== undefined ? { imageWidth: page.width } : {}),
          ...(page.height !== undefined ? { imageHeight: page.height } : {}),
        };
      } catch {
        return {
          ...withSource,
          reason: "Comic archive preview is unavailable.",
        };
      }
    }

    return {
      ...withSource,
      reason: "Document is not a supported visual media format.",
    };
  };

  const handleVaultGrep = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultGrepResponse => {
    const channel = IPC_CHANNELS.vaultGrep;
    const req = validateVaultGrepRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    if (
      req.sourceId !== undefined &&
      !manifest.sources.some((src) => src.id === req.sourceId)
    ) {
      throw new IpcProtocolError(
        "SOURCE_NOT_FOUND",
        `SourceRef "${req.sourceId}" is not declared in Vault "${manifest.id}".`,
        channel,
      );
    }

    const mode = req.mode ?? "literal";
    const caseSensitive = req.caseSensitive ?? false;
    const vaultBaseDir =
      activeVaultPath !== null
        ? dirname(activeVaultPath)
        : dirname(store.resolveVaultManifestPath(manifest.id));
    const grepResult = grepVaultSources({
      manifest,
      pattern: req.pattern,
      mode,
      caseSensitive,
      wholeWord: req.wholeWord,
      sourceId: req.sourceId,
      includeGlobs: req.includeGlobs,
      excludeGlobs: req.excludeGlobs,
      maxMatches: req.maxMatches,
      offset: req.offset,
      contextLines: req.contextLines,
      env,
      vaultBaseDir,
    });

    return {
      vaultId: manifest.id,
      pattern: req.pattern,
      mode,
      caseSensitive,
      ...grepResult,
    };
  };

  const handleGraphProject = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<GraphProjectResponse> => {
    const channel = IPC_CHANNELS.graphProject;
    const req = validateGraphProjectRequest(payload);
    const { manifest } = resolveActiveVaultAndRoots(req.vaultId, channel);
    const layerMode: GraphLayerMode = req.layerMode ?? "l0_l1";
    const includeL0 = layerMode !== "l1_only";
    const includeL1 = layerMode !== "l0_only";
    const maxRevealOrdinal =
      req.horizon !== undefined ? req.horizon : req.maxRevealOrdinal;
    const focusNodeId =
      typeof req.focusNodeId === "string" && req.focusNodeId.trim().length > 0
        ? req.focusNodeId.trim()
        : null;

    return withVaultResources(
      manifest.id,
      env,
      nowIso,
      ({ database, ledger }) => {
        const sharedOptions = {
          ledger,
          vaultDb: database,
          includeL0,
          includeL1,
          includeInvalidated: req.includeInvalidated ?? false,
          includeNeedsReview: req.includeNeedsReview ?? true,
          includeIdentityLinks: req.includeIdentityLinks ?? true,
          includeGroundingEdges: req.includeGroundingEdges ?? false,
          ...(req.asOfCommitSeq !== undefined
            ? { asOfCommitSeq: req.asOfCommitSeq }
            : {}),
          ...(req.asOfTimestamp !== undefined
            ? { asOfTimestamp: req.asOfTimestamp }
            : {}),
          ...(maxRevealOrdinal !== undefined ? { maxRevealOrdinal } : {}),
          ...(req.maxCharEnd !== undefined
            ? { maxCharEnd: req.maxCharEnd }
            : {}),
          ...(req.scopeFilter !== undefined
            ? { scopeFilter: req.scopeFilter }
            : {}),
          ...(req.maxNodes !== undefined ? { maxNodes: req.maxNodes } : {}),
          ...(req.maxEdges !== undefined ? { maxEdges: req.maxEdges } : {}),
          ...(req.fileGroups !== undefined
            ? { fileGroups: req.fileGroups }
            : {}),
          autoWarmCache: req.autoWarmCache ?? true,
        };

        const projection =
          focusNodeId !== null
            ? projectLocalSubgraph(focusNodeId, {
                ...sharedOptions,
                hops: req.depth ?? 2,
              })
            : projectGlobalGraph(sharedOptions);

        const commits = ledger
          .listCommits()
          .slice(-100)
          .map((commit) => ({
            commitSeq: commit.commitSeq,
            commitId: commit.commitId,
            revealOrdinal: commit.revealOrdinal,
            stage: commit.stage,
            createdAt: commit.createdAt,
          }));

        return {
          vaultId: manifest.id,
          layerMode,
          projection,
          commits,
        };
      },
    );
  };

  const handleQcceQuery = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<QcceQueryResponse> => {
    const channel = IPC_CHANNELS.qcceQuery;
    const req = validateQcceQueryRequest(payload);
    resolveScopedVaultManifest(req.vaultId, channel);

    return withVaultResources(
      req.vaultId,
      env,
      nowIso,
      ({ database, ledger }) => {
        const maxCards = req.maxCards ?? 20;
        const qcce = runKvcsQcceQuery({
          ledger,
          database,
          question: req.question,
          maxRevealOrdinal: req.maxRevealOrdinal,
          asOf: req.asOf,
          maxCards,
          maxContextBytes: req.maxContextBytes,
          hops: req.hops,
          scopeFilter: req.scopeFilter,
          includeStructuralHubs: req.includeStructuralHubs,
          includeReviewFlagged: req.includeReviewFlagged,
          locale: req.locale,
        });
        const hasHorizonCap =
          (req.maxRevealOrdinal !== undefined &&
            req.maxRevealOrdinal !== null) ||
          (req.asOf !== undefined && req.asOf !== null);
        const requestedFtsLimit = req.ftsLimit ?? Math.max(20, maxCards);
        const rawFtsHits = database.searchChunksFts(
          req.question,
          hasHorizonCap
            ? Math.min(200, Math.max(50, requestedFtsLimit * 3))
            : requestedFtsLimit,
        );
        const headCommitSeq = ledger.getHeadCommitSeq();
        const asOfCommitSeq = resolveQcceAsOfCommitSeq({
          ledger,
          qcce,
          maxRevealOrdinal: req.maxRevealOrdinal,
          asOf: req.asOf,
        });
        const chunksCache = new Map<string, readonly SourceChunkRecord[]>();
        const ftsHits = hasHorizonCap
          ? rawFtsHits
              .filter((hit) => {
                let chunks = chunksCache.get(hit.docId);
                if (chunks === undefined) {
                  chunks = database.listDocChunks(hit.docId);
                  chunksCache.set(hit.docId, chunks);
                }
                const matchedChunk = chunks.find(
                  (c) => c.chunkId === hit.chunkId,
                );
                return matchedChunk === undefined
                  ? false
                  : matchedChunk.commitSeq <= asOfCommitSeq;
              })
              .slice(0, requestedFtsLimit)
          : rawFtsHits;
        const horizon =
          req.asOf ??
          (req.maxRevealOrdinal !== undefined && req.maxRevealOrdinal !== null
            ? req.maxRevealOrdinal
            : null);

        const evidenceCards = buildQcceRendererEvidenceCards({
          qcce,
          ftsHits,
          database,
          sha256Hex: (input) => ledger.core.sha256Hex(input),
          maxCards,
        });

        const coverageTier = qcce.coverage.tier;
        const degradedToL0KeywordOnly =
          coverageTier === "L0_INDEXED" ||
          (qcce.cards.length === 0 && ftsHits.length > 0);
        const l0FallbackNotice =
          degradedToL0KeywordOnly || qcce.coverage.includesUnextractedHits
            ? qcce.coverage.disclosure.message
            : null;
        const unextractedMatchedDocIds = [
          ...qcce.coverage.unextractedMatchedDocIds,
        ];
        let l1ExtractPlan = null;
        if (unextractedMatchedDocIds.length > 0) {
          try {
            const profile = readSafeProfileForPlugins("default");
            const resolvedProvider = resolveDesktopExtractionProvider(
              profile,
              undefined,
            );
            l1ExtractPlan = estimateL1ExtractionBatch({
              database,
              provider: resolvedProvider.provider,
              ledger,
              docIds: unextractedMatchedDocIds,
            });
          } catch {
            l1ExtractPlan = null;
          }
        }

        return {
          vaultId: req.vaultId,
          qcce,
          ftsHits,
          evidenceCards,
          coverageTier,
          degradedToL0KeywordOnly,
          l0FallbackNotice,
          localQueryCostUsd: 0,
          asOfCommitSeq,
          headCommitSeq,
          horizon,
          unextractedMatchedDocIds,
          l1ExtractPlan,
        };
      },
    );
  };

  const resolveExtractionVaultBaseDir = (manifest: VaultManifest): string =>
    activeVaultManifest !== null &&
    activeVaultManifest.id === manifest.id &&
    activeVaultPath !== null
      ? dirname(activeVaultPath)
      : dirname(store.resolveVaultManifestPath(manifest.id));

  const resolveExtractionProviderForRequest = (
    channel: string,
    requestProvider: AgentProviderConfig | undefined,
  ): {
    readonly provider: AgentProviderConfig;
    readonly providerConfigured: boolean;
    readonly airGapped: boolean;
  } => {
    const profile = readSafeProfileForPlugins("default");
    const resolved = resolveDesktopExtractionProvider(profile, requestProvider);
    const airGapped = resolveDesktopProviderAirGapped(profile);
    if (resolved.provider.pluginId !== undefined) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        "Plugin LLM providers are not supported for L1 extraction yet. Select a built-in or profile provider.",
        channel,
      );
    }
    assertDesktopProviderDestinationPolicy(
      resolved.provider,
      airGapped,
      channel,
    );
    refreshScopedNetworkAllow(resolved.provider);
    const providerWithCredentials = attachProviderCredentialHandle(
      resolved.provider,
      channel,
    );
    return {
      provider: providerWithCredentials ?? resolved.provider,
      providerConfigured: resolved.providerConfigured,
      airGapped,
    };
  };

  const validateExtractionScopeSources = (
    manifest: VaultManifest,
    scope: VaultExtractScope | undefined,
    channel: string,
  ): void => {
    if (
      scope?.sourceRefId !== undefined &&
      !manifest.sources.some((src) => src.id === scope.sourceRefId)
    ) {
      throw new IpcProtocolError(
        "SOURCE_NOT_FOUND",
        `SourceRef "${scope.sourceRefId}" is not declared in Vault "${manifest.id}".`,
        channel,
      );
    }
  };

  const handleVaultExtractPlan = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultExtractPlanResponse> => {
    const channel = IPC_CHANNELS.vaultExtractPlan;
    const airGapped = readSafeProfileForPlugins("default")?.airGapped === true;
    const req = validateVaultExtractPlanRequest(payload, { airGapped });
    const manifest = resolveScopedVaultManifest(req.vaultId, channel);
    validateExtractionScopeSources(manifest, req.scope, channel);
    const vaultBaseDir = resolveExtractionVaultBaseDir(manifest);
    const { provider, providerConfigured } =
      resolveExtractionProviderForRequest(channel, req.provider);
    const scopeOptions = buildExtractionScopeOptions(
      manifest,
      vaultBaseDir,
      env,
      req.scope,
    );
    return await withVaultResources(
      manifest.id,
      env,
      nowIso,
      ({ database, ledger }) => {
        const plan = estimateL1ExtractionBatch({
          database,
          provider,
          ledger,
          ...scopeOptions,
        });
        const autoExtractPolicy = evaluateAutoExtractPolicy(provider, {
          allowAutoExtractLocalOnly: true,
        });
        return {
          vaultId: manifest.id,
          plan,
          providerConfigured,
          autoExtractPolicy,
        };
      },
    );
  };

  const handleVaultExtractRun = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<VaultExtractRunResponse> => {
    const channel = IPC_CHANNELS.vaultExtractRun;
    const airGapped = readSafeProfileForPlugins("default")?.airGapped === true;
    const req = validateVaultExtractRunRequest(payload, { airGapped });
    const manifest = resolveScopedVaultManifest(req.vaultId, channel);
    validateExtractionScopeSources(manifest, req.scope, channel);
    const vaultBaseDir = resolveExtractionVaultBaseDir(manifest);
    const { provider } = resolveExtractionProviderForRequest(
      channel,
      req.provider,
    );
    const scopeOptions = buildExtractionScopeOptions(
      manifest,
      vaultBaseDir,
      env,
      req.scope,
    );
    return await withVaultResources(
      manifest.id,
      env,
      nowIso,
      async ({ database, ledger }) => {
        const extractor = createOpenAiL1DocumentExtractor({
          provider,
          fetchFn: credentialAwareFetch,
          ...(nowIso !== undefined ? { nowIso } : {}),
        });
        const queue = createL1ExtractionQueue({
          database,
          provider,
          ledger,
          extractor,
          ...(nowIso !== undefined ? { nowIso } : {}),
        });
        try {
          const job = await queue.enqueue({
            trigger: req.trigger ?? "batch",
            confirmed: req.confirmed === true,
            ...scopeOptions,
            ...(req.maxBudgetUsd !== undefined
              ? { maxBudgetUsd: req.maxBudgetUsd }
              : {}),
          });
          const result = await job.promise;
          return {
            vaultId: manifest.id,
            ...result,
          };
        } catch (error: unknown) {
          if (error instanceof AgentRuntimeError) {
            throw new IpcProtocolError(
              mapExtractionErrorCode(error.code),
              error.message,
              channel,
            );
          }
          const message =
            error instanceof Error ? error.message : String(error);
          throw new IpcProtocolError(
            "INTERNAL_ERROR",
            `L1 extraction failed: ${message}`,
            channel,
          );
        }
      },
    );
  };

  const handleDoctorRun = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<DoctorRunResponse> => {
    const channel = IPC_CHANNELS.doctorRun;
    const req = validateDoctorRunRequest(payload);
    resolveScopedVaultManifest(req.vaultId, channel);

    return withVaultResources(
      req.vaultId,
      env,
      nowIso,
      ({ database, ledger }) => {
        const sqliteIntegrity = database.checkIntegrity();
        const kvcsDoctor = ledger.runDoctor({
          checkHorizons: req.checkHorizons,
          checkCharCutoffs: req.checkCharCutoffs,
          sinceCommitId: req.sinceCommitId,
        });
        return {
          vaultId: req.vaultId,
          sqliteIntegrity,
          kvcsDoctor,
          ok: sqliteIntegrity.ok && kvcsDoctor.ok,
        };
      },
    );
  };

  const handlePluginInstallLocal = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<PluginInstallLocalResult> => {
    const channel = IPC_CHANNELS.pluginInstallLocal;
    const req = validatePluginInstallLocalRequest(payload);

    let bundleStat: ReturnType<typeof lstatSync>;
    try {
      bundleStat = lstatSync(req.bundlePath);
    } catch {
      throw new IpcProtocolError(
        "PLUGIN_BUNDLE_INVALID",
        `Plugin bundle file does not exist: ${req.bundlePath}`,
        channel,
      );
    }
    if (bundleStat.isSymbolicLink() || !bundleStat.isFile()) {
      throw new IpcProtocolError(
        "PLUGIN_BUNDLE_INVALID",
        `Plugin bundle path must be a regular non-symlink file: ${req.bundlePath}`,
        channel,
      );
    }
    if (bundleStat.size > SIDECAR_KVPKG_MAX_BYTES) {
      throw new IpcProtocolError(
        "PLUGIN_BUNDLE_INVALID",
        `Plugin bundle exceeds maximum size ceiling (${SIDECAR_KVPKG_MAX_BYTES} bytes): ${req.bundlePath}`,
        channel,
      );
    }

    const bundleBytes = new Uint8Array(readFileSync(req.bundlePath));

    try {
      const snapshot = await pluginManager.installOrUpgradeFromKvpkg({
        bundleBytes,
        expectedBundleSha256: req.expectedBundleSha256,
        overwrite: req.overwrite,
        validateManifest: validatePluginManifest,
      });
      const record = pluginManager
        .getRegistry()
        .getInstalledPlugin(snapshot.pluginId, snapshot.version);
      if (record === undefined) {
        throw new IpcProtocolError(
          "PLUGIN_INSTALL_FAILED",
          `Installed plugin record missing for "${snapshot.pluginId}".`,
          channel,
        );
      }
      return {
        lockRecord: record.lockRecord,
        installDir: record.installDir,
        lockFilePath: record.lockFilePath,
        lifecycle: buildPluginListItem(snapshot, record),
      };
    } catch (error: unknown) {
      if (error instanceof IpcProtocolError) {
        throw error;
      }
      if (error instanceof KvpkgError) {
        const errorCode =
          error.code === "TARGET_EXISTS"
            ? "PLUGIN_INSTALL_FAILED"
            : "PLUGIN_BUNDLE_INVALID";
        throw new IpcProtocolError(errorCode, error.message, channel);
      }
      throw error;
    }
  };

  const assertPluginVaultScope = (
    scope: "profile" | "vault" | undefined,
    requestedVaultId: string | undefined,
    channel: string,
  ): void => {
    if (scope !== "vault" && requestedVaultId === undefined) {
      return;
    }
    if (activeVaultManifest === null) {
      if (
        requestedVaultId !== undefined &&
        !existsSync(store.resolveVaultManifestPath(requestedVaultId))
      ) {
        throw new IpcProtocolError(
          "VAULT_NOT_FOUND",
          `Vault "${requestedVaultId}" does not exist.`,
          channel,
        );
      }
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        "No active Vault is open for Vault-scoped plugin operation.",
        channel,
      );
    }
    if (
      requestedVaultId !== undefined &&
      requestedVaultId !== activeVaultManifest.id
    ) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `Requested Vault "${requestedVaultId}" violates active Vault scope "${activeVaultManifest.id}".`,
        channel,
      );
    }
  };

  const handlePluginList = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<PluginListResult> => {
    const channel = IPC_CHANNELS.pluginList;
    const req = validatePluginListRequest(payload ?? {});
    assertPluginVaultScope(undefined, req.vaultId, channel);
    const profileId = req.profileId ?? "default";
    await ensurePluginsReconciled(profileId);

    const scan = pluginManager.getRegistry().scanInstalledPlugins();
    const recordById = new Map<string, InstalledPluginRecord>();
    for (const record of scan.installed) {
      recordById.set(record.pluginId, record);
    }

    const snapshots = pluginManager.listPluginStatuses();
    const plugins = snapshots.map((snapshot) =>
      buildPluginListItem(snapshot, recordById.get(snapshot.pluginId)),
    );
    const policy = pluginManager.getProfilePolicy();

    return {
      profileId,
      ...(activeVaultManifest !== null
        ? { vaultId: activeVaultManifest.id }
        : {}),
      globalPluginsEnabled: policy.globalPluginsEnabled,
      airGapped: policy.airGapped === true,
      plugins,
    };
  };

  const handlePluginEnable = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<PluginEnableResult> => {
    const channel = IPC_CHANNELS.pluginEnable;
    const req = validatePluginEnableRequest(payload);
    const profileId = req.profileId ?? "default";
    const scope = req.scope ?? "profile";
    assertPluginVaultScope(scope, req.vaultId, channel);
    await ensurePluginsReconciled(profileId);

    const snapshot = await pluginManager.enablePlugin(req.pluginId, scope);
    persistPluginPolicyToStore(profileId, scope === "vault");
    const record = pluginManager.getRegistry().getInstalledPlugin(req.pluginId);
    return buildPluginActionResult(snapshot, record);
  };

  const handlePluginDisable = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<PluginDisableResult> => {
    const channel = IPC_CHANNELS.pluginDisable;
    const req = validatePluginDisableRequest(payload);
    const profileId = req.profileId ?? "default";
    const scope = req.scope ?? "profile";
    assertPluginVaultScope(scope, req.vaultId, channel);
    await ensurePluginsReconciled(profileId);

    const snapshot = await pluginManager.disablePlugin(req.pluginId, scope);
    persistPluginPolicyToStore(profileId, scope === "vault");
    const record = pluginManager.getRegistry().getInstalledPlugin(req.pluginId);
    const item = buildPluginListItem(snapshot, record);
    return {
      pluginId: item.pluginId,
      status: item.status,
      runtimeHealth: item.runtimeHealth,
      plugin: item,
    };
  };

  const handlePluginGrantCapabilities = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<PluginGrantCapabilitiesResult> => {
    const channel = IPC_CHANNELS.pluginGrantCapabilities;
    const req = validatePluginGrantCapabilitiesRequest(payload);
    const profileId = req.profileId ?? "default";
    await ensurePluginsReconciled(profileId);

    if (
      req.allowedSourceRefIds !== undefined ||
      req.allowedVaultIds !== undefined
    ) {
      const currentPolicy = pluginManager.getProfilePolicy();
      const existingEntry = Object.hasOwn(currentPolicy.plugins, req.pluginId)
        ? currentPolicy.plugins[req.pluginId]
        : undefined;
      await pluginManager.updateProfilePolicy({
        ...currentPolicy,
        plugins: {
          ...currentPolicy.plugins,
          [req.pluginId]: {
            enabled: existingEntry?.enabled ?? true,
            grants: existingEntry?.grants ?? {},
            ...(existingEntry?.pinnedBundleSha256 !== undefined
              ? { pinnedBundleSha256: existingEntry.pinnedBundleSha256 }
              : {}),
            ...(existingEntry?.pinnedManifestSha256 !== undefined
              ? { pinnedManifestSha256: existingEntry.pinnedManifestSha256 }
              : {}),
            ...(existingEntry?.consent !== undefined
              ? { consent: existingEntry.consent }
              : {}),
            ...(req.allowedVaultIds !== undefined
              ? { allowedVaultIds: req.allowedVaultIds }
              : existingEntry?.allowedVaultIds !== undefined
                ? { allowedVaultIds: existingEntry.allowedVaultIds }
                : {}),
            ...(req.allowedSourceRefIds !== undefined
              ? { allowedSourceRefIds: req.allowedSourceRefIds }
              : existingEntry?.allowedSourceRefIds !== undefined
                ? { allowedSourceRefIds: existingEntry.allowedSourceRefIds }
                : {}),
          },
        },
      });
    }

    try {
      const snapshot = await pluginManager.approvePluginConsent(req.pluginId, {
        ...(req.capabilities !== undefined
          ? { capabilities: req.capabilities }
          : {}),
        ...(req.expectedManifestSha256 !== undefined
          ? { expectedManifestSha256: req.expectedManifestSha256 }
          : {}),
        ...(req.autoActivate !== undefined
          ? { autoActivate: req.autoActivate }
          : {}),
      });
      persistPluginPolicyToStore(profileId, false);
      const record = pluginManager
        .getRegistry()
        .getInstalledPlugin(req.pluginId);
      return buildPluginActionResult(snapshot, record);
    } catch (error: unknown) {
      if (error instanceof PluginHostError) {
        if (error.code === "PLUGIN_NOT_FOUND") {
          throw new IpcProtocolError(
            "PLUGIN_NOT_FOUND",
            error.message,
            channel,
          );
        }
        if (error.code === "CAPABILITY_DENIED") {
          throw new IpcProtocolError(
            "CAPABILITY_DENIED",
            error.message,
            channel,
          );
        }
      }
      throw error;
    }
  };

  const handlePluginRetry = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<PluginRetryResult> => {
    const req = validatePluginRetryRequest(payload);
    const profileId = req.profileId ?? "default";
    await ensurePluginsReconciled(profileId);

    const snapshot = await pluginManager.retryPlugin(req.pluginId);
    const record = pluginManager.getRegistry().getInstalledPlugin(req.pluginId);
    return buildPluginActionResult(snapshot, record);
  };

  const inferPluginFileMimeType = (extension: string): string => {
    switch (extension.toLowerCase()) {
      case ".excalidraw":
        return "application/vnd.excalidraw+json";
      case ".xmind":
        return "application/vnd.xmind.workbook";
      case ".docx":
        return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      case ".xlsx":
        return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      case ".pptx":
        return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
      case ".json":
        return "application/json";
      case ".svg":
        return "image/svg+xml";
      case ".xml":
        return "application/xml";
      default:
        return "application/octet-stream";
    }
  };

  const handlePluginGetContributions = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<PluginGetContributionsResult> => {
    const channel = IPC_CHANNELS.pluginGetContributions;
    const req = validatePluginGetContributionsRequest(payload);
    if (
      req.vaultId !== undefined &&
      activeVaultManifest !== null &&
      req.vaultId !== activeVaultManifest.id
    ) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `Requested Vault "${req.vaultId}" violates active Vault scope "${activeVaultManifest.id}".`,
        channel,
      );
    }
    await ensurePluginsReconciled("default");
    const rawCatalog = pluginManager.getActiveContributions();
    let catalog: typeof rawCatalog;
    try {
      catalog = validatePluginThemeCatalog(rawCatalog);
    } catch {
      // Fail closed: invalid theme descriptors are never exposed to renderer.
      catalog = { ...rawCatalog, themes: [] };
    }
    try {
      catalog = validatePluginCanvasNodeCatalog(catalog);
    } catch {
      // Fail closed: invalid Canvas node descriptors are never exposed.
      catalog = { ...catalog, canvasNodes: [] };
    }
    const viewerHints = pluginManager.findInstalledFileViewerHints(
      req.extension,
      req.sourceRefId !== undefined
        ? { sourceRefId: req.sourceRefId }
        : undefined,
    );
    const effectiveVaultId = req.vaultId ?? activeVaultManifest?.id;
    return {
      ...(effectiveVaultId !== undefined ? { vaultId: effectiveVaultId } : {}),
      catalog,
      viewerHints,
    };
  };

  const handlePluginRenderFileViewer = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<PluginRenderFileViewerResult> => {
    const channel = IPC_CHANNELS.pluginRenderFileViewer;
    const req = validatePluginRenderFileViewerRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const { canonicalPath, root } = assertExistingNoteInsideVault(
      req.filePath,
      roots,
      channel,
    );
    const resolvedSourceRefId = root.sourceRef.id;
    if (
      req.sourceRefId !== undefined &&
      req.sourceRefId !== resolvedSourceRefId
    ) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `SourceRef "${req.sourceRefId}" does not match file SourceRef "${resolvedSourceRefId}".`,
        channel,
      );
    }

    await ensurePluginsReconciled("default");
    const extension = extname(canonicalPath).toLowerCase();
    const rawBytes = readBoundedFileSync(
      canonicalPath,
      MAX_PLUGIN_VIEWER_FILE_BYTES,
      channel,
      "Plugin file viewer input",
    ).bytes;
    const contentText = rawBytes.toString("utf8");
    const contentBase64 = rawBytes.toString("base64");

    try {
      const renderPayload = await pluginManager.renderFileViewer(
        req.pluginId,
        req.viewerId,
        {
          filePath: canonicalPath,
          contentText,
          contentBase64,
          extension,
          mimeType: inferPluginFileMimeType(extension),
          vaultId: manifest.id,
          sourceRefId: resolvedSourceRefId,
          ...(req.timeoutMs !== undefined ? { timeoutMs: req.timeoutMs } : {}),
        },
      );
      const viewerEntry = pluginManager
        .getActiveContributions()
        .fileViewers.find(
          (entry) =>
            entry.pluginId === req.pluginId && entry.viewer.id === req.viewerId,
        );
      return {
        pluginId: req.pluginId,
        viewerId: req.viewerId,
        panelKind:
          viewerEntry?.viewer.panelKind === "file-viewer"
            ? "file-viewer"
            : "custom-panel",
        payload: renderPayload,
      };
    } catch (error: unknown) {
      if (error instanceof PluginHostError) {
        if (error.code === "PLUGIN_NOT_FOUND") {
          throw new IpcProtocolError(
            "PLUGIN_NOT_FOUND",
            error.message,
            channel,
          );
        }
        if (
          error.code === "CAPABILITY_DENIED" ||
          error.code === "CAPABILITY_APPROVAL_REQUIRED"
        ) {
          throw new IpcProtocolError(
            "CAPABILITY_DENIED",
            error.message,
            channel,
          );
        }
        if (error.code === "NETWORK_NOT_ALLOWED") {
          throw new IpcProtocolError("AIR_GAP_BLOCKED", error.message, channel);
        }
        throw new IpcProtocolError("INTERNAL_ERROR", error.message, channel);
      }
      throw error;
    }
  };

  const handlePluginProjectCanvas = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<PluginProjectCanvasResult> => {
    const channel = IPC_CHANNELS.pluginProjectCanvas;
    const req = validatePluginProjectCanvasRequest(payload);
    const { manifest, roots } = resolveActiveVaultAndRoots(
      req.vaultId,
      channel,
    );
    const { canonicalPath, root } = assertExistingNoteInsideVault(
      req.filePath,
      roots,
      channel,
    );
    const resolvedSourceRefId = root.sourceRef.id;
    if (
      req.sourceRefId !== undefined &&
      req.sourceRefId !== resolvedSourceRefId
    ) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `SourceRef "${req.sourceRefId}" does not match file SourceRef "${resolvedSourceRefId}".`,
        channel,
      );
    }
    const relativePath = relative(root.canonicalRoot, canonicalPath)
      .replace(/\\/g, "/")
      .normalize("NFC");
    if (!isSafeRelativeVaultPath(relativePath)) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        "Resolved source path is outside the Vault SourceRef root.",
        channel,
      );
    }
    await ensurePluginsReconciled("default");
    const extension = extname(canonicalPath).toLowerCase();
    const rawBytes = readBoundedFileSync(
      canonicalPath,
      CANVAS_LINKED_VIEW_LIMITS.maxSourceBytes,
      channel,
      "Plugin Canvas projection input",
    ).bytes;
    const sourceSha256 = createHash("sha256").update(rawBytes).digest("hex");
    try {
      const projection = await pluginManager.projectCanvasFileViewer(
        req.pluginId,
        req.viewerId,
        {
          filePath: relativePath,
          relativePath,
          extension,
          contentText: rawBytes.toString("utf8"),
          contentBase64: rawBytes.toString("base64"),
          mimeType: inferPluginFileMimeType(extension),
          sourceSha256,
          vaultId: manifest.id,
          sourceRefId: resolvedSourceRefId,
          ...(req.params !== undefined ? { params: req.params } : {}),
          ...(req.timeoutMs !== undefined ? { timeoutMs: req.timeoutMs } : {}),
        },
      );
      const viewerEntry = pluginManager
        .getActiveContributions()
        .fileViewers.find(
          (entry) =>
            entry.pluginId === req.pluginId && entry.viewer.id === req.viewerId,
        );
      const attached = attachLinkedCanvasView(projection.document, {
        mode: req.mode ?? "linked",
        binding: {
          pluginId: req.pluginId,
          viewerId: req.viewerId,
          sourceRefId: resolvedSourceRefId,
          relativePath,
          sourceSha256,
          params: (req.params ?? {}) as CanvasLinkedViewBinding["params"],
          ...(viewerEntry?.pluginVersion !== undefined
            ? { pluginVersion: viewerEntry.pluginVersion }
            : {}),
          ...(viewerEntry?.viewer.label !== undefined
            ? { label: viewerEntry.viewer.label }
            : {}),
        },
      });
      const decoded = decodeCanvasLinkedViewMetadata(attached);
      if (decoded.status !== "valid") {
        throw new IpcProtocolError(
          "INTERNAL_ERROR",
          "Projected canvas metadata failed validation.",
          channel,
        );
      }
      return validatePluginProjectCanvasResult({
        pluginId: req.pluginId,
        viewerId: req.viewerId,
        binding: decoded.metadata.binding,
        document: attached,
        ...(projection.warnings.length > 0
          ? { warnings: projection.warnings }
          : {}),
      });
    } catch (error: unknown) {
      if (error instanceof IpcProtocolError) {
        throw error;
      }
      if (error instanceof PluginHostError) {
        const mapCode = (code: PluginHostError["code"]): IpcErrorCode => {
          switch (code) {
            case "PLUGIN_NOT_FOUND":
              return "PLUGIN_NOT_FOUND";
            case "CAPABILITY_DENIED":
            case "CAPABILITY_APPROVAL_REQUIRED":
              return "CAPABILITY_DENIED";
            case "NETWORK_NOT_ALLOWED":
              return "AIR_GAP_BLOCKED";
            case "PAYLOAD_TOO_LARGE":
            case "LIMIT_EXCEEDED":
              return "LIMIT_EXCEEDED";
            case "RUNTIME_TIMEOUT":
              return "TIMEOUT";
            case "CANCELLED":
              return "CANCELLED";
            case "INVALID_PLUGIN_CONFIG":
              return "INVALID_PAYLOAD";
            default:
              return "INTERNAL_ERROR";
          }
        };
        throw new IpcProtocolError(mapCode(error.code), error.message, channel);
      }
      if (
        error instanceof Error &&
        "code" in error &&
        (error as { readonly code?: unknown }).code === "FILE_TOO_LARGE"
      ) {
        throw new IpcProtocolError("LIMIT_EXCEEDED", error.message, channel);
      }
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        error instanceof Error ? error.message : "Canvas projection failed.",
        channel,
      );
    }
  };

  const resolvePluginCanvasNodeRendererAssetContext = async (request: {
    readonly pluginId: string;
    readonly nodeType: string;
    readonly typeVersion: number;
  }): Promise<PluginCanvasNodeRendererAssetContext | null> => {
    await ensurePluginsReconciled("default");
    const activeEntry = pluginManager
      .getActiveContributions()
      .canvasNodes.find(
        (entry) =>
          entry.pluginId === request.pluginId &&
          entry.node.type === request.nodeType &&
          entry.node.typeVersion === request.typeVersion,
      );
    if (
      activeEntry === undefined ||
      activeEntry.node.renderer.tier !== "sandboxed" ||
      !activeEntry.grantedCapabilities.includes("ui:panel")
    ) {
      return null;
    }
    const renderer = activeEntry.node.renderer;
    if (
      !isSafeRelativeVaultPath(renderer.entry) ||
      !/\.html?$/i.test(renderer.entry)
    ) {
      throw new PluginAssetError(
        "UNSAFE_CONTENT",
        "Plugin Canvas node renderer entry must be a safe relative .html asset.",
      );
    }
    const record = pluginManager
      .getRegistry()
      .getInstalledPlugin(request.pluginId, activeEntry.pluginVersion);
    if (record === undefined) {
      throw new PluginAssetError(
        "NOT_FOUND",
        `Installed plugin record for "${request.pluginId}" was not found.`,
      );
    }
    return {
      pluginId: activeEntry.pluginId,
      pluginVersion: activeEntry.pluginVersion,
      nodeType: activeEntry.node.type,
      typeVersion: activeEntry.node.typeVersion,
      entry: renderer.entry,
      sha256: renderer.sha256.toLowerCase(),
      installDir: record.installDir,
      checksumsSha256: record.lockRecord.checksumsSha256.toLowerCase(),
    };
  };

  const handlePluginReadCanvasNodeRenderer = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<PluginReadCanvasNodeRendererResult> => {
    const channel = IPC_CHANNELS.pluginReadCanvasNodeRenderer;
    const req = validatePluginReadCanvasNodeRendererRequest(payload);
    let context: PluginCanvasNodeRendererAssetContext | null;
    try {
      context = await resolvePluginCanvasNodeRendererAssetContext(req);
    } catch (error: unknown) {
      if (error instanceof PluginAssetError) {
        throw mapPluginAssetErrorToIpc(error, channel);
      }
      throw error;
    }
    if (context === null) {
      throw new IpcProtocolError(
        "PLUGIN_NOT_FOUND",
        `Active sandboxed Canvas node renderer "${req.pluginId}/${req.nodeType}@${req.typeVersion}" was not found.`,
        channel,
      );
    }
    let verified: ReturnType<typeof verifyPluginCanvasNodeRendererAsset>;
    try {
      verified = verifyPluginCanvasNodeRendererAsset(context, context.entry);
    } catch (error: unknown) {
      if (error instanceof PluginAssetError) {
        throw mapPluginAssetErrorToIpc(error, channel);
      }
      throw error;
    }
    return {
      pluginId: req.pluginId,
      nodeType: req.nodeType,
      typeVersion: req.typeVersion,
      entry: context.entry,
      sha256: verified.sha256,
      html: new TextDecoder("utf-8").decode(verified.bytes),
      url: buildPluginCanvasNodeRendererAssetUrl(
        req.pluginId,
        req.nodeType,
        req.typeVersion,
        context.entry,
      ),
    };
  };

  const handlePluginInvokeMotionNode = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<PluginInvokeMotionNodeResult> => {
    const channel = IPC_CHANNELS.pluginInvokeMotionNode;
    const req = validatePluginInvokeMotionNodeRequest(payload);
    if (
      req.vaultId !== undefined &&
      activeVaultManifest !== null &&
      req.vaultId !== activeVaultManifest.id
    ) {
      throw new IpcProtocolError(
        "VAULT_SCOPE_VIOLATION",
        `Requested Vault "${req.vaultId}" violates active Vault scope "${activeVaultManifest.id}".`,
        channel,
      );
    }
    await ensurePluginsReconciled("default");
    const bridge = ensurePluginMotionBridge();
    try {
      const result = await bridge.execute({
        pluginId: req.pluginId,
        nodeType: req.nodeType,
        typeVersion: req.typeVersion,
        nodeId: req.nodeId,
        timeMs: req.timeMs,
        frame: req.frame,
        fps: req.fps,
        durationMs: req.durationMs,
        ...(req.mode !== undefined ? { mode: req.mode } : {}),
        ...(req.seed !== undefined ? { seed: req.seed } : {}),
        ...(req.config !== undefined ? { config: req.config } : {}),
        ...(req.dtMs !== undefined ? { dtMs: req.dtMs } : {}),
        ...(req.actor !== undefined ? { actor: req.actor } : {}),
        ...(req.world !== undefined ? { world: req.world } : {}),
        ...(req.events !== undefined ? { events: req.events } : {}),
        ...(req.vaultId !== undefined ? { vaultId: req.vaultId } : {}),
        ...(req.sessionId !== undefined ? { sessionId: req.sessionId } : {}),
        ...(req.sourceRefId !== undefined
          ? { sourceRefId: req.sourceRefId }
          : {}),
        ...(req.approvedCapabilities !== undefined
          ? { approvedCapabilities: req.approvedCapabilities }
          : {}),
        ...(req.timeoutMs !== undefined ? { timeoutMs: req.timeoutMs } : {}),
      });
      return validatePluginInvokeMotionNodeResult(result);
    } catch (error: unknown) {
      if (error instanceof PluginHostError) {
        const mapCode = (code: PluginHostError["code"]): IpcErrorCode => {
          switch (code) {
            case "PLUGIN_NOT_FOUND":
              return "PLUGIN_NOT_FOUND";
            case "CAPABILITY_DENIED":
            case "CAPABILITY_APPROVAL_REQUIRED":
              return "CAPABILITY_DENIED";
            case "NETWORK_NOT_ALLOWED":
              return "AIR_GAP_BLOCKED";
            case "PAYLOAD_TOO_LARGE":
            case "LIMIT_EXCEEDED":
              return "LIMIT_EXCEEDED";
            case "RUNTIME_TIMEOUT":
              return "TIMEOUT";
            case "CANCELLED":
              return "CANCELLED";
            case "INVALID_PLUGIN_CONFIG":
              return "INVALID_PAYLOAD";
            default:
              return "INTERNAL_ERROR";
          }
        };
        throw new IpcProtocolError(mapCode(error.code), error.message, channel);
      }
      throw error;
    }
  };

  const handleDialogOpenPath = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<DialogOpenPathResult> => {
    const channel = IPC_CHANNELS.dialogOpenPath;
    const req = validateDialogOpenPathRequest(payload);
    if (typeof dialogProvider?.showOpenDialog !== "function") {
      throw new IpcProtocolError(
        "DIALOG_UNAVAILABLE",
        "Native OS file dialog is unavailable in this host environment.",
        channel,
      );
    }

    const properties: string[] = [];
    let filters:
      | readonly {
          readonly name: string;
          readonly extensions: readonly string[];
        }[]
      | undefined;

    if (req.mode === "open-folder") {
      properties.push("openDirectory");
    } else {
      properties.push("openFile");
    }
    if (req.allowMultiple === true && req.mode !== "open-vault") {
      properties.push("multiSelections");
    }
    if (req.mode === "open-vault") {
      filters = [{ name: "Kveria Vault Manifest", extensions: ["jsonc"] }];
    } else if (req.mode === "open-kvpkg") {
      filters = [{ name: "Kveria Plugin Bundle", extensions: ["kvpkg"] }];
    }

    const result = await dialogProvider.showOpenDialog({
      ...(req.title !== undefined ? { title: req.title } : {}),
      ...(req.defaultPath !== undefined
        ? { defaultPath: req.defaultPath }
        : {}),
      properties,
      ...(filters !== undefined ? { filters } : {}),
    });

    return {
      canceled: Boolean(result.canceled),
      filePaths: [...(result.filePaths ?? [])],
    };
  };

  const handleProfileGet = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): ProfileGetResult => {
    const req = validateProfileGetRequest(payload);
    const profileId = req.profileId ?? "default";
    let profile = store.readProfile(profileId);
    const keybindings = store.readKeybindings(profileId);
    let vaultRestore: VaultRestoreResult | undefined;
    if (
      activeVaultManifest === null &&
      !activeVaultRestoreAttemptedProfiles.has(profileId)
    ) {
      activeVaultRestoreAttemptedProfiles.add(profileId);
      vaultRestore = restorePersistedActiveVault(profileId, profile);
      if (vaultRestore !== undefined) {
        try {
          const refreshedProfile = store.readProfile(profileId);
          if (refreshedProfile !== null) {
            profile = refreshedProfile;
          }
        } catch {
          // Preserve the original profile snapshot if re-reading fails.
        }
      }
    } else if (activeVaultManifest === null) {
      vaultRestore = vaultRestoreFailureByProfile.get(profileId);
    }
    const activeVault: VaultOpenResult | null =
      activeVaultManifest !== null
        ? (() => {
            const manifestPath =
              activeVaultPath ??
              store.resolveVaultManifestPath(activeVaultManifest.id);
            return {
              manifest: activeVaultManifest,
              manifestPath,
              mountReport: buildVaultMountStatusReport(
                activeVaultManifest,
                dirname(manifestPath),
              ),
            };
          })()
        : null;

    return {
      profile,
      keybindings,
      activeVault,
      ...(vaultRestore !== undefined ? { vaultRestore } : {}),
      paths: store.resolvePaths(),
      isFirstLaunch: store.isFirstLaunch(),
    };
  };

  const handleProfileUpdate = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<ProfileUpdateResult> => {
    const channel = IPC_CHANNELS.profileUpdate;
    const req = validateProfileUpdateRequest(payload);
    const profileId = req.profileId ?? "default";

    const existing = store.readProfile(profileId);
    const baseProfile =
      existing ??
      createDefaultProfile({
        locale: req.locale ?? "en",
        theme: req.theme ?? "system",
      });
    const normalizedBase = normalizeProfileConfig({
      ...baseProfile,
      id: profileId,
    });

    const nextKeymapOverrides =
      req.keymapOverrides !== undefined
        ? req.keymapOverrides
        : normalizedBase.keymapOverrides;
    const effectiveBindings = resolveKeybindings(nextKeymapOverrides);
    const conflicts = detectKeybindingConflicts(effectiveBindings);
    if (conflicts.length > 0) {
      throw new IpcProtocolError(
        "KEYBINDING_CONFLICT",
        `Keybinding conflict detected: ${conflicts
          .map(
            (c) =>
              `${c.normalizedChord} (${c.when}: ${c.primaryCommandId} vs ${c.conflictingCommandId})`,
          )
          .join("; ")}`,
        channel,
      );
    }

    const nextProviders: readonly LlmProviderBinding[] =
      req.providers !== undefined ? req.providers : normalizedBase.providers;
    const requestedActiveProviderId =
      req.activeProviderId !== undefined
        ? req.activeProviderId === null
          ? undefined
          : req.activeProviderId
        : normalizedBase.activeProviderId;
    const nextActiveProviderId =
      requestedActiveProviderId !== undefined &&
      nextProviders.some(
        (provider) => provider.id === requestedActiveProviderId,
      )
        ? requestedActiveProviderId
        : undefined;
    const effectiveAirGapped =
      req.airGapped ?? normalizedBase.airGapped ?? false;
    if (
      effectiveAirGapped &&
      (req.providers !== undefined || typeof req.activeProviderId === "string")
    ) {
      const previousById = new Map(
        normalizedBase.providers.map((provider) => [provider.id, provider]),
      );
      for (const provider of nextProviders) {
        const previous = previousById.get(provider.id);
        const isUnchangedExisting =
          previous !== undefined &&
          previous.kind === provider.kind &&
          previous.endpointUrl === provider.endpointUrl &&
          previous.modelId === provider.modelId &&
          previous.label === provider.label &&
          previous.credentialKeyRef === provider.credentialKeyRef;
        if (
          classifyProviderEndpointTier(provider.endpointUrl) === "cloud" &&
          (req.providers !== undefined
            ? !isUnchangedExisting || provider.id === req.activeProviderId
            : provider.id === req.activeProviderId)
        ) {
          throw new IpcProtocolError(
            "AIR_GAP_BLOCKED",
            `Cloud provider "${provider.id}" is blocked while Air-Gapped mode is active.`,
            channel,
          );
        }
      }
    }

    const nextProfile: ProfileConfig = normalizeProfileConfig({
      ...normalizedBase,
      id: profileId,
      ...(req.locale !== undefined ? { locale: req.locale } : {}),
      ...(req.theme !== undefined ? { theme: req.theme } : {}),
      ...(req.vimPreviewEnabled !== undefined
        ? { vimPreviewEnabled: req.vimPreviewEnabled }
        : {}),
      ...(req.appearance !== undefined
        ? {
            appearance: mergeProfileAppearancePatch(
              normalizedBase.appearance,
              req.appearance,
            ),
          }
        : {}),
      ...(req.editorBehavior !== undefined
        ? {
            editorBehavior: {
              ...normalizedBase.editorBehavior,
              ...req.editorBehavior,
            },
          }
        : {}),
      ...(req.workspaceWm !== undefined
        ? {
            workspaceWm: {
              ...normalizedBase.workspaceWm,
              ...req.workspaceWm,
            },
          }
        : {}),
      ...(req.avatar !== undefined ? { avatar: req.avatar } : {}),
      ...(req.itemCustomizations !== undefined
        ? { itemCustomizations: req.itemCustomizations }
        : {}),
      ...(req.fileGroups !== undefined ? { fileGroups: req.fileGroups } : {}),
      ...(req.explorerViewMode !== undefined
        ? { explorerViewMode: req.explorerViewMode }
        : {}),
      providers: nextProviders,
      ...(nextActiveProviderId !== undefined
        ? { activeProviderId: nextActiveProviderId }
        : {}),
      keymapOverrides: nextKeymapOverrides,
      ...(req.hardwareAcceleration !== undefined
        ? { hardwareAcceleration: req.hardwareAcceleration }
        : {}),
      ...(req.airGapped !== undefined ? { airGapped: req.airGapped } : {}),
      ...(req.globalPluginsEnabled !== undefined
        ? { globalPluginsEnabled: req.globalPluginsEnabled }
        : {}),
      ...(req.recentVaultIds !== undefined
        ? { recentVaultIds: req.recentVaultIds }
        : {}),
    });
    // Ensure a cleared or stale activeProviderId is never persisted.
    const persistedProfile: ProfileConfig = normalizeProfileConfig({
      ...nextProfile,
      activeProviderId: nextActiveProviderId,
    });

    const profileFile = store.saveProfile(persistedProfile);
    refreshScopedNetworkAllow();
    const keybindings: ProfileKeybindingsDocument = {
      schemaVersion: 1,
      overrides: persistedProfile.keymapOverrides,
      bindings:
        effectiveBindings.length > 0 ? effectiveBindings : DEFAULT_KEYBINDINGS,
    };
    const keybindingsFile = store.saveKeybindings(profileId, keybindings);

    if (
      req.airGapped !== undefined ||
      req.globalPluginsEnabled !== undefined ||
      req.providers !== undefined
    ) {
      pluginReconcileContextKey = null;
      try {
        await pluginManager.updateProfilePolicy(
          buildProfilePluginPolicy(profileId, persistedProfile),
        );
      } catch {
        // Per-plugin faults remain isolated inside PluginLifecycleManager.
      }
    }

    return {
      profile: persistedProfile,
      profileFile,
      keybindings,
      keybindingsFile,
    };
  };

  const handleCredentialStore = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): CredentialStoreResult => {
    const channel = IPC_CHANNELS.credentialStore;
    const req = validateCredentialStoreRequest(payload);
    try {
      const entry = credentialVault.storeCredential(req.keyRef, req.secret, {
        ...(req.profileId !== undefined ? { profileId: req.profileId } : {}),
        ...(req.providerId !== undefined ? { providerId: req.providerId } : {}),
        ...(req.label !== undefined ? { label: req.label } : {}),
        ...(req.headerName !== undefined ? { headerName: req.headerName } : {}),
        ...(req.scheme !== undefined ? { scheme: req.scheme } : {}),
      });
      return { entry };
    } catch (error: unknown) {
      mapCredentialVaultError(error, channel);
    }
  };

  const handleCredentialDelete = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): CredentialDeleteResult => {
    const channel = IPC_CHANNELS.credentialDelete;
    const req = validateCredentialDeleteRequest(payload);
    try {
      return {
        keyRef: req.keyRef,
        deleted: credentialVault.deleteCredential(req.keyRef),
      };
    } catch (error: unknown) {
      mapCredentialVaultError(error, channel);
    }
  };

  const handleCredentialList = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): CredentialListResult => {
    const channel = IPC_CHANNELS.credentialList;
    const req = validateCredentialListRequest(payload);
    try {
      return {
        entries: credentialVault.listCredentialRefs(req.profileId),
      };
    } catch (error: unknown) {
      mapCredentialVaultError(error, channel);
    }
  };

  const handlePtyOpen = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<PtyOpenResult> => {
    const req = validatePtyOpenRequest(payload);
    return await ptyManager.openSession(req);
  };

  const handlePtyWrite = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): void => {
    const req = validatePtyWriteRequest(payload);
    ptyManager.writeSession(req);
  };

  const handlePtyResize = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): void => {
    const req = validatePtyResizeRequest(payload);
    ptyManager.resizeSession(req);
  };

  const handlePtyClose = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): PtyCloseResult => {
    const req = validatePtyCloseRequest(payload);
    return {
      sessionId: req.sessionId,
      closed: ptyManager.closeSession(req.sessionId),
    };
  };

  const handlePtySetApproval = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): PtySetApprovalResult => {
    const req = validatePtySetApprovalRequest(payload);
    interactivePtyApproved = req.approved;
    return { approved: interactivePtyApproved };
  };

  const handleAppGetGpuStatus = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): GpuStatusSummary => {
    validateAppGetGpuStatusRequest(payload);
    if (gpuStatusProvider !== null) {
      return gpuStatusProvider();
    }
    const config = resolveGpuAccelerationConfig(env);
    return collectGpuStatusSummary(undefined, config, []);
  };

  const handleAppOpenExternal = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<AppOpenExternalResult> => {
    const req = validateAppOpenExternalRequest(payload);
    if (openExternalProvider === null) {
      throw new IpcProtocolError(
        "CAPABILITY_DENIED",
        "External link opening is unavailable in this host.",
        IPC_CHANNELS.appOpenExternal,
      );
    }
    await openExternalProvider(req.url);
    return { opened: true };
  };

  const handleWindowPopoutPanel = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WindowPopoutPanelResult> => {
    const req = validateWindowPopoutPanelRequest(payload);
    const windowId = `kveria-float-${nextFloatingWindowSeq}`;
    nextFloatingWindowSeq += 1;

    if (floatingWindowFactory === null) {
      return {
        windowId,
        nativeWindowed: false,
      };
    }

    await floatingWindowFactory({
      windowId,
      panel: req.panel,
      title: req.title,
      ...(req.notePath !== undefined ? { notePath: req.notePath } : {}),
      ...(req.agentSessionId !== undefined
        ? { agentSessionId: req.agentSessionId }
        : {}),
      width: req.width ?? 760,
      height: req.height ?? 560,
    });

    return {
      windowId,
      nativeWindowed: true,
    };
  };

  const handleWindowDockBackPanel = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): WindowDockBackPanelResult => {
    const req = validateWindowDockBackPanelRequest(payload);
    const eventPayload: WindowPanelDockedBackEvent = {
      windowId: req.windowId,
      panel: req.panel,
      title: req.title,
      ...(req.notePath !== undefined ? { notePath: req.notePath } : {}),
      ...(req.agentSessionId !== undefined
        ? { agentSessionId: req.agentSessionId }
        : {}),
      restoreToLayout: req.restoreToLayout ?? true,
    };
    pushToWebContents(IPC_EVENT_CHANNELS.windowPanelDockedBack, eventPayload);
    return {
      windowId: req.windowId,
      dockedBack: true,
    };
  };

  const handleWindowMinimize = (
    event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): WindowControlActionResult => {
    validateEmptyWindowControlPayload(payload, IPC_CHANNELS.windowMinimize);
    const target = windowControlResolver?.(event.sender) ?? null;
    if (target === null || typeof target.minimize !== "function") {
      return { ok: false };
    }
    target.minimize();
    return { ok: true };
  };

  const handleWindowToggleMaximize = (
    event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): WindowControlActionResult => {
    validateEmptyWindowControlPayload(
      payload,
      IPC_CHANNELS.windowToggleMaximize,
    );
    const target = windowControlResolver?.(event.sender) ?? null;
    if (target === null) {
      return { ok: false, maximized: false };
    }
    const currentlyMaximized = target.isMaximized?.() === true;
    if (currentlyMaximized) {
      target.unmaximize?.();
    } else {
      target.maximize?.();
    }
    const nextMaximized =
      typeof target.isMaximized === "function"
        ? target.isMaximized()
        : !currentlyMaximized;
    return { ok: true, maximized: nextMaximized };
  };

  const handleWindowClose = (
    event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): WindowControlActionResult => {
    validateEmptyWindowControlPayload(payload, IPC_CHANNELS.windowClose);
    const target = windowControlResolver?.(event.sender) ?? null;
    if (target === null || typeof target.close !== "function") {
      return { ok: false };
    }
    target.close();
    return { ok: true };
  };

  const handleWindowSetFullscreen = (
    event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): WindowControlActionResult => {
    const req = validateWindowSetFullscreenRequest(payload);
    const target = windowControlResolver?.(event.sender) ?? null;
    if (target === null || typeof target.setFullScreen !== "function") {
      return {
        ok: false,
        fullscreen: target?.isFullScreen?.() === true,
      };
    }
    target.setFullScreen(req.fullscreen);
    const nextFullscreen =
      typeof target.isFullScreen === "function"
        ? target.isFullScreen()
        : req.fullscreen;
    return { ok: true, fullscreen: nextFullscreen };
  };

  const handleWindowToggleFullscreen = (
    event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): WindowControlActionResult => {
    validateEmptyWindowControlPayload(
      payload,
      IPC_CHANNELS.windowToggleFullscreen,
    );
    const target = windowControlResolver?.(event.sender) ?? null;
    if (target === null || typeof target.setFullScreen !== "function") {
      return {
        ok: false,
        fullscreen: target?.isFullScreen?.() === true,
      };
    }
    const nextFullscreen = target.isFullScreen?.() !== true;
    target.setFullScreen(nextFullscreen);
    const appliedFullscreen =
      typeof target.isFullScreen === "function"
        ? target.isFullScreen()
        : nextFullscreen;
    return { ok: true, fullscreen: appliedFullscreen };
  };

  const handleWindowGetState = (
    event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): WindowStateResult => {
    validateEmptyWindowControlPayload(payload, IPC_CHANNELS.windowGetState);
    const target = windowControlResolver?.(event.sender) ?? null;
    return {
      maximized: target?.isMaximized?.() === true,
      frameless: true,
      fullscreen: target?.isFullScreen?.() === true,
    };
  };

  const handleAgentStartRun = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<AgentStartRunResult> => {
    const channel = IPC_CHANNELS.agentStartRun;
    const profile = readSafeProfileForPlugins("default");
    const airGapped = resolveDesktopProviderAirGapped(profile);
    const req = validateAgentStartRunRequest(payload, { airGapped });
    const profileProvider =
      req.provider === undefined && req.runtimeKind !== "acp"
        ? resolveDesktopExtractionProvider(profile, undefined)
        : undefined;
    const providerToValidate = req.provider ?? profileProvider?.provider;
    if (providerToValidate !== undefined) {
      assertDesktopProviderDestinationPolicy(
        providerToValidate,
        airGapped,
        channel,
      );
    }
    refreshScopedNetworkAllow(req.provider);
    const provider = attachProviderCredentialHandle(req.provider, channel);
    const enrichedReq =
      provider !== undefined && provider !== req.provider
        ? { ...req, provider }
        : req;
    await ensurePluginsReconciled("default");
    return await agentRunner.startRun(enrichedReq);
  };

  const handleAgentCancelRun = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<AgentCancelRunResult> => {
    const req = validateAgentCancelRunRequest(payload);
    return await agentRunner.cancelRun(req);
  };

  const handleAgentResolveApproval = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<AgentResolveApprovalResult> => {
    const req = validateAgentResolveApprovalRequest(payload);
    return await agentRunner.resolveApproval(req);
  };

  const handleAgentListSessions = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<AgentListSessionsResult> => {
    const req = validateAgentListSessionsRequest(payload);
    return await agentRunner.listSessions(req);
  };

  const handleAgentGetSessionHistory = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<AgentGetSessionHistoryResult> => {
    const req = validateAgentGetSessionHistoryRequest(payload);
    return await agentRunner.getSessionHistory(req);
  };

  const handleContextInspectSession = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<ContextInspectSessionResult> => {
    const req = validateContextInspectSessionRequest(payload);
    return await agentRunner.inspectContextSession(req);
  };

  const handleContextInspectSnapshot = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<ContextInspectSnapshotResult> => {
    const req = validateContextInspectSnapshotRequest(payload);
    return await agentRunner.inspectContextSnapshot(req);
  };

  const handleContextRollbackRevision = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<ContextRollbackRevisionResult> => {
    const req = validateContextRollbackRevisionRequest(payload);
    return await agentRunner.rollbackPromptRevision(req);
  };

  const handleMcpStatus = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<McpStatusResult> => {
    const req = validateMcpStatusRequest(payload);
    const profile = readSafeProfileForPlugins("default");
    const fallbackTimestamp = (): string =>
      nowIso?.() ?? new Date().toISOString();
    const defaults: McpStatusDefaults = {
      globalEnabled: profile?.globalPluginsEnabled ?? true,
      airGapped: profile?.airGapped === true,
      localServer: {
        status: "disabled",
        enabled: false,
        transport: "none",
        ...(activeVaultManifest !== null
          ? { vaultId: activeVaultManifest.id }
          : {}),
        readOnly: true,
        allowlistedCapabilities: [],
        allowlistedTools: [],
        recentErrors: [],
      },
    };
    let snapshot: unknown = {};
    if (mcpStatusProvider !== null) {
      try {
        snapshot = await mcpStatusProvider();
      } catch {
        const failedAt = fallbackTimestamp();
        snapshot = {
          localServer: {
            status: "error",
            enabled: false,
            transport: "none",
            ...(activeVaultManifest !== null
              ? { vaultId: activeVaultManifest.id }
              : {}),
            readOnly: true,
            allowlistedCapabilities: [],
            allowlistedTools: [],
            recentErrors: [
              {
                source: "local-mcp",
                code: "STATUS_PROVIDER_ERROR",
                summary: "MCP status provider failed.",
                occurredAt: failedAt,
              },
            ],
          },
          connections: [],
          recentErrors: [
            {
              source: "local-mcp",
              code: "STATUS_PROVIDER_ERROR",
              summary: "MCP status provider failed.",
              occurredAt: failedAt,
            },
          ],
        };
      }
    }
    const sanitized = sanitizeMcpStatusSnapshot(snapshot, {
      defaults,
      ...(req.serverId !== undefined ? { filterServerId: req.serverId } : {}),
      nowIso: fallbackTimestamp,
    });
    return validateMcpStatusResult(sanitized);
  };

  const handleWorkflowValidate = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowValidateResult> => {
    const channel = IPC_CHANNELS.workflowValidate;
    const req = validateWorkflowValidateRequest(payload);
    try {
      const runtime = await ensureWorkflowRuntime();
      return runtime.validate(req);
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowCreate = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowCreateResult> => {
    const channel = IPC_CHANNELS.workflowCreate;
    const req = validateWorkflowCreateRequest(payload);
    try {
      const runtime = await ensureWorkflowRuntime();
      return { document: runtime.create(req.document) };
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowRun = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowStartRunResult> => {
    const channel = IPC_CHANNELS.workflowRun;
    const req = validateWorkflowRunRequest(payload);
    try {
      const runtime = await ensureWorkflowRuntime();
      return await runtime.run(req);
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowCancelRun = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowCancelRunResult> => {
    const channel = IPC_CHANNELS.workflowCancelRun;
    const req = validateWorkflowCancelRunRequest(payload);
    try {
      const runtime = await ensureWorkflowRuntime();
      return await runtime.cancel(req.runId);
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowPauseRun = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowPauseRunResult> => {
    const channel = IPC_CHANNELS.workflowPauseRun;
    const req = validateWorkflowPauseRunRequest(payload);
    try {
      const runtime = await ensureWorkflowRuntime();
      return await runtime.pause(req.runId);
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowResumeRun = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowResumeRunResult> => {
    const channel = IPC_CHANNELS.workflowResumeRun;
    const req = validateWorkflowResumeRunRequest(payload);
    try {
      const runtime = await ensureWorkflowRuntime();
      return await runtime.resume(req.runId, {
        ...(req.fromFailedNode !== undefined
          ? { fromFailedNode: req.fromFailedNode }
          : {}),
        ...(req.invalidateNodeIds !== undefined
          ? { invalidateNodeIds: req.invalidateNodeIds }
          : {}),
        ...(req.document !== undefined ? { document: req.document } : {}),
      });
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowGetRun = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowGetRunResult> => {
    const channel = IPC_CHANNELS.workflowGetRun;
    const req = validateWorkflowGetRunRequest(payload);
    try {
      const runtime = await ensureWorkflowRuntime();
      const run = runtime.getRun(req.runId, {
        ...(req.logLimit !== undefined ? { logLimit: req.logLimit } : {}),
        ...(req.traceLimit !== undefined ? { traceLimit: req.traceLimit } : {}),
      });
      return { run };
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowListRuns = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowListRunsResult> => {
    const channel = IPC_CHANNELS.workflowListRuns;
    const req = validateWorkflowListRunsRequest(payload);
    try {
      const runtime = await ensureWorkflowRuntime();
      const runs = runtime.listRuns(req.limit ?? 100);
      return {
        runs:
          req.workflowId !== undefined
            ? runs.filter((run) => run.workflowId === req.workflowId)
            : runs,
      };
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowTriggerList = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowTriggerListResult> => {
    const channel = IPC_CHANNELS.workflowTriggerList;
    const req = validateWorkflowTriggerListRequest(payload);
    try {
      const runtime = await ensureWorkflowRuntime();
      return { triggers: runtime.triggers.list(req) };
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowTriggerCreate = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowTriggerCreateResult> => {
    const channel = IPC_CHANNELS.workflowTriggerCreate;
    const req = validateWorkflowTriggerCreateRequest(payload);
    try {
      const runtime = await ensureWorkflowRuntime();
      return await runtime.triggers.create(req);
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowTriggerPause = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowTriggerStateResult> => {
    const channel = IPC_CHANNELS.workflowTriggerPause;
    const req = validateWorkflowTriggerIdRequest(payload, channel);
    try {
      const runtime = await ensureWorkflowRuntime();
      return await runtime.triggers.pause(req.triggerId);
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowTriggerResume = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowTriggerStateResult> => {
    const channel = IPC_CHANNELS.workflowTriggerResume;
    const req = validateWorkflowTriggerIdRequest(payload, channel);
    try {
      const runtime = await ensureWorkflowRuntime();
      return await runtime.triggers.resume(req.triggerId);
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowTriggerDelete = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowTriggerDeleteResult> => {
    const channel = IPC_CHANNELS.workflowTriggerDelete;
    const req = validateWorkflowTriggerIdRequest(payload, channel);
    try {
      const runtime = await ensureWorkflowRuntime();
      return await runtime.triggers.delete(req.triggerId);
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowTriggerCancelRuns = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowTriggerCancelRunsResult> => {
    const channel = IPC_CHANNELS.workflowTriggerCancelRuns;
    const req = validateWorkflowTriggerIdRequest(payload, channel);
    try {
      const runtime = await ensureWorkflowRuntime();
      return await runtime.triggers.cancelRuns(req.triggerId);
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handleWorkflowTriggerListEvents = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<WorkflowTriggerListEventsResult> => {
    const channel = IPC_CHANNELS.workflowTriggerListEvents;
    const req = validateWorkflowTriggerListEventsRequest(payload);
    try {
      const runtime = await ensureWorkflowRuntime();
      return { events: runtime.triggers.listEvents(req) };
    } catch (error: unknown) {
      throw mapWorkflowErrorToIpc(error, channel);
    }
  };

  const handlers: Readonly<Record<IpcChannelName, IpcMainInvokeHandler>> = {
    [IPC_CHANNELS.pathsResolve]: handlePathsResolve,
    [IPC_CHANNELS.onboardingComplete]: handleOnboardingComplete,
    [IPC_CHANNELS.vaultOpen]: handleVaultOpen,
    [IPC_CHANNELS.vaultCreateQuickstart]: handleVaultCreateQuickstart,
    [IPC_CHANNELS.vaultCreateVault]: handleVaultCreateVault,
    [IPC_CHANNELS.vaultReconcile]: handleVaultReconcile,
    [IPC_CHANNELS.vaultRelocateSource]: handleVaultRelocateSource,
    [IPC_CHANNELS.vaultGetMountStatus]: handleVaultGetMountStatus,
    [IPC_CHANNELS.vaultSetMountOverride]: handleVaultSetMountOverride,
    [IPC_CHANNELS.vaultAttachSource]: handleVaultAttachSource,
    [IPC_CHANNELS.vaultImportDroppedItems]: handleVaultImportDroppedItems,
    [IPC_CHANNELS.vaultDetachSource]: handleVaultDetachSource,
    [IPC_CHANNELS.vaultUpdateSettings]: handleVaultUpdateSettings,
    [IPC_CHANNELS.vaultRenameItem]: handleVaultRenameItem,
    [IPC_CHANNELS.vaultTrashItem]: handleVaultTrashItem,
    [IPC_CHANNELS.vaultMoveItem]: handleVaultMoveItem,
    [IPC_CHANNELS.vaultScanTree]: handleVaultScanTree,
    [IPC_CHANNELS.vaultReadNote]: handleVaultReadNote,
    [IPC_CHANNELS.vaultSaveNote]: handleVaultSaveNote,
    [IPC_CHANNELS.vaultCreateNote]: handleVaultCreateNote,
    [IPC_CHANNELS.vaultReadCanvas]: handleVaultReadCanvas,
    [IPC_CHANNELS.vaultSaveCanvas]: handleVaultSaveCanvas,
    [IPC_CHANNELS.vaultCreateCanvas]: handleVaultCreateCanvas,
    [IPC_CHANNELS.vaultExportCanvas]: handleVaultExportCanvas,
    [IPC_CHANNELS.vaultImportCanvas]: handleVaultImportCanvas,
    [IPC_CHANNELS.vaultReadWorkflow]: handleVaultReadWorkflow,
    [IPC_CHANNELS.vaultSaveWorkflow]: handleVaultSaveWorkflow,
    [IPC_CHANNELS.vaultCreateWorkflow]: handleVaultCreateWorkflow,
    [IPC_CHANNELS.vaultCreateFolder]: handleVaultCreateFolder,
    [IPC_CHANNELS.vaultSaveAttachment]: handleVaultSaveAttachment,
    [IPC_CHANNELS.vaultFindUnusedAttachments]: handleVaultFindUnusedAttachments,
    [IPC_CHANNELS.vaultUpdateAttachmentSettings]:
      handleVaultUpdateAttachmentSettings,
    [IPC_CHANNELS.vaultReadVisualDocument]: handleVaultReadVisualDocument,
    [IPC_CHANNELS.vaultReadAnnotations]: handleVaultReadAnnotations,
    [IPC_CHANNELS.vaultUpsertAnnotation]: handleVaultUpsertAnnotation,
    [IPC_CHANNELS.vaultApplyUserOcrCorrection]:
      handleVaultApplyUserOcrCorrection,
    [IPC_CHANNELS.vaultApplyMachineOcr]: handleVaultApplyMachineOcr,
    [IPC_CHANNELS.vaultDeleteAnnotation]: handleVaultDeleteAnnotation,
    [IPC_CHANNELS.vaultExportCompanionNote]: handleVaultExportCompanionNote,
    [IPC_CHANNELS.vaultResolveAnchorPreview]: handleVaultResolveAnchorPreview,
    [IPC_CHANNELS.vaultGrep]: handleVaultGrep,
    [IPC_CHANNELS.vaultExtractPlan]: handleVaultExtractPlan,
    [IPC_CHANNELS.vaultExtractRun]: handleVaultExtractRun,
    [IPC_CHANNELS.graphProject]: handleGraphProject,
    [IPC_CHANNELS.qcceQuery]: handleQcceQuery,
    [IPC_CHANNELS.doctorRun]: handleDoctorRun,
    [IPC_CHANNELS.pluginInstallLocal]: handlePluginInstallLocal,
    [IPC_CHANNELS.pluginList]: handlePluginList,
    [IPC_CHANNELS.pluginEnable]: handlePluginEnable,
    [IPC_CHANNELS.pluginDisable]: handlePluginDisable,
    [IPC_CHANNELS.pluginGrantCapabilities]: handlePluginGrantCapabilities,
    [IPC_CHANNELS.pluginRetry]: handlePluginRetry,
    [IPC_CHANNELS.pluginGetContributions]: handlePluginGetContributions,
    [IPC_CHANNELS.pluginRenderFileViewer]: handlePluginRenderFileViewer,
    [IPC_CHANNELS.pluginProjectCanvas]: handlePluginProjectCanvas,
    [IPC_CHANNELS.pluginReadCanvasNodeRenderer]:
      handlePluginReadCanvasNodeRenderer,
    [IPC_CHANNELS.pluginInvokeMotionNode]: handlePluginInvokeMotionNode,
    [IPC_CHANNELS.dialogOpenPath]: handleDialogOpenPath,
    [IPC_CHANNELS.profileGet]: handleProfileGet,
    [IPC_CHANNELS.profileUpdate]: handleProfileUpdate,
    [IPC_CHANNELS.credentialStore]: handleCredentialStore,
    [IPC_CHANNELS.credentialDelete]: handleCredentialDelete,
    [IPC_CHANNELS.credentialList]: handleCredentialList,
    [IPC_CHANNELS.ptyOpen]: handlePtyOpen,
    [IPC_CHANNELS.ptyWrite]: handlePtyWrite,
    [IPC_CHANNELS.ptyResize]: handlePtyResize,
    [IPC_CHANNELS.ptyClose]: handlePtyClose,
    [IPC_CHANNELS.ptySetApproval]: handlePtySetApproval,
    [IPC_CHANNELS.appGetGpuStatus]: handleAppGetGpuStatus,
    [IPC_CHANNELS.appOpenExternal]: handleAppOpenExternal,
    [IPC_CHANNELS.windowPopoutPanel]: handleWindowPopoutPanel,
    [IPC_CHANNELS.windowDockBackPanel]: handleWindowDockBackPanel,
    [IPC_CHANNELS.windowMinimize]: handleWindowMinimize,
    [IPC_CHANNELS.windowToggleMaximize]: handleWindowToggleMaximize,
    [IPC_CHANNELS.windowClose]: handleWindowClose,
    [IPC_CHANNELS.windowGetState]: handleWindowGetState,
    [IPC_CHANNELS.windowSetFullscreen]: handleWindowSetFullscreen,
    [IPC_CHANNELS.windowToggleFullscreen]: handleWindowToggleFullscreen,
    [IPC_CHANNELS.agentStartRun]: handleAgentStartRun,
    [IPC_CHANNELS.agentCancelRun]: handleAgentCancelRun,
    [IPC_CHANNELS.agentResolveApproval]: handleAgentResolveApproval,
    [IPC_CHANNELS.agentListSessions]: handleAgentListSessions,
    [IPC_CHANNELS.agentGetSessionHistory]: handleAgentGetSessionHistory,
    [IPC_CHANNELS.contextInspectSession]: handleContextInspectSession,
    [IPC_CHANNELS.contextInspectSnapshot]: handleContextInspectSnapshot,
    [IPC_CHANNELS.contextRollbackRevision]: handleContextRollbackRevision,
    [IPC_CHANNELS.mcpStatus]: handleMcpStatus,
    [IPC_CHANNELS.workflowValidate]: handleWorkflowValidate,
    [IPC_CHANNELS.workflowCreate]: handleWorkflowCreate,
    [IPC_CHANNELS.workflowRun]: handleWorkflowRun,
    [IPC_CHANNELS.workflowCancelRun]: handleWorkflowCancelRun,
    [IPC_CHANNELS.workflowPauseRun]: handleWorkflowPauseRun,
    [IPC_CHANNELS.workflowResumeRun]: handleWorkflowResumeRun,
    [IPC_CHANNELS.workflowGetRun]: handleWorkflowGetRun,
    [IPC_CHANNELS.workflowListRuns]: handleWorkflowListRuns,
    [IPC_CHANNELS.workflowTriggerList]: handleWorkflowTriggerList,
    [IPC_CHANNELS.workflowTriggerCreate]: handleWorkflowTriggerCreate,
    [IPC_CHANNELS.workflowTriggerPause]: handleWorkflowTriggerPause,
    [IPC_CHANNELS.workflowTriggerResume]: handleWorkflowTriggerResume,
    [IPC_CHANNELS.workflowTriggerDelete]: handleWorkflowTriggerDelete,
    [IPC_CHANNELS.workflowTriggerListEvents]: handleWorkflowTriggerListEvents,
    [IPC_CHANNELS.workflowTriggerCancelRuns]: handleWorkflowTriggerCancelRuns,
  };

  return {
    get activeVaultManifest(): VaultManifest | null {
      return activeVaultManifest;
    },
    get activeVaultPath(): string | null {
      return activeVaultPath;
    },
    get interactivePtyApproved(): boolean {
      return interactivePtyApproved;
    },
    store,
    ptyManager,
    watcherManager,
    agentRunner,
    pluginManager,
    handlers,
    async invoke(channel: IpcChannelName, payload?: unknown): Promise<unknown> {
      const handler = handlers[channel];
      return await handler({}, payload);
    },
    resolvePluginCanvasNodeRendererAssetContext,
    setActiveVault,
    getWatcherStatuses: () => watcherManager.getStatuses(),
    setDialog,
    setTrashItemFn,
    setOpenExternalFn,
    setGpuStatusProvider,
    setMcpStatusProvider,
    setFloatingWindowFactory,
    setWindowControlResolver,
    attachWebContents,
    dispose,
  };
}

const FALLBACK_RENDERER_ENTRY_URL = "app://kveria/index.html";

function parseUrlSafely(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function matchesOriginToken(target: URL, token: string): boolean {
  const expected = parseUrlSafely(token);
  if (expected === null) {
    return false;
  }
  if (
    expected.protocol === "file:" ||
    expected.protocol === "http:" ||
    expected.protocol === "https:" ||
    expected.protocol === "app:"
  ) {
    if (target.protocol !== expected.protocol) {
      return false;
    }
    if (expected.protocol === "file:") {
      return target.pathname === expected.pathname;
    }
    if (expected.protocol === "http:" || expected.protocol === "https:") {
      return target.origin === expected.origin;
    }
    return target.host === expected.host;
  }
  return (
    target.protocol === expected.protocol &&
    target.host === expected.host &&
    target.port === expected.port
  );
}

/**
 * Derives an immutable renderer navigation and IPC sender-frame policy from
 * the configured Electron renderer entry URL or local HTML file path.
 *
 * @param options Configured renderer URL, local entry path, or explicit expected origin.
 * @returns Policy permitting only the configured renderer origin/path.
 */
export function createRendererSecurityPolicy(
  options: RendererSecurityPolicyOptions = {},
): RendererSecurityPolicy {
  const candidateUrl = options.expectedRendererUrl ?? options.rendererUrl;
  let entryUrl: URL | null = null;
  if (candidateUrl !== undefined && candidateUrl.trim().length > 0) {
    entryUrl = parseUrlSafely(candidateUrl.trim());
  } else if (
    options.rendererEntryPath !== undefined &&
    options.rendererEntryPath.trim().length > 0
  ) {
    try {
      entryUrl = pathToFileURL(options.rendererEntryPath);
    } catch {
      entryUrl = null;
    }
  }
  const expectedOriginToken = options.expectedRendererOrigin?.trim();
  const origin =
    entryUrl !== null && entryUrl.origin !== "null" ? entryUrl.origin : null;

  const isNavigationAllowed = (targetUrl: string): boolean => {
    if (entryUrl === null) {
      return false;
    }
    const target = parseUrlSafely(targetUrl.trim());
    if (
      target === null ||
      target.username.length > 0 ||
      target.password.length > 0
    ) {
      return false;
    }
    if (entryUrl.protocol === "file:") {
      return (
        target.protocol === "file:" && target.pathname === entryUrl.pathname
      );
    }
    if (entryUrl.protocol === "http:" || entryUrl.protocol === "https:") {
      return (
        target.origin === entryUrl.origin &&
        target.pathname === entryUrl.pathname
      );
    }
    return (
      target.protocol === entryUrl.protocol &&
      target.host === entryUrl.host &&
      target.pathname === entryUrl.pathname
    );
  };

  const isSenderFrameAllowed = (
    senderFrameUrl: string | undefined,
  ): boolean => {
    if (senderFrameUrl === undefined || senderFrameUrl.trim().length === 0) {
      return false;
    }
    const trimmed = senderFrameUrl.trim();
    if (expectedOriginToken !== undefined && expectedOriginToken.length > 0) {
      const target = parseUrlSafely(trimmed);
      if (
        target === null ||
        target.username.length > 0 ||
        target.password.length > 0
      ) {
        return false;
      }
      return matchesOriginToken(target, expectedOriginToken);
    }
    return isNavigationAllowed(trimmed);
  };

  return {
    entryUrl,
    origin,
    isNavigationAllowed,
    isSenderFrameAllowed,
  };
}

/**
 * Locks down an Electron window's `webContents` by denying all `window.open`
 * child windows and blocking top-level navigation outside the configured
 * renderer entry URL/path.
 *
 * @param window Electron `BrowserWindow` or mock exposing optional `webContents`.
 * @param policy Renderer security policy derived from launch options.
 */
export function attachRendererNavigationGuards(
  window: ElectronBrowserWindowLike,
  policy: RendererSecurityPolicy,
): void {
  const webContents = window.webContents;
  if (webContents === undefined) {
    return;
  }
  webContents.setWindowOpenHandler?.(() => ({ action: "deny" }));
  webContents.on?.("will-navigate", (event, navigationUrl) => {
    const targetUrl =
      typeof navigationUrl === "string"
        ? navigationUrl
        : typeof event.url === "string"
          ? event.url
          : "";
    if (!policy.isNavigationAllowed(targetUrl)) {
      event.preventDefault();
    }
  });
}

/**
 * Registers all schema-validated Kveria IPC handlers onto an Electron
 * `ipcMain`-compatible dispatcher, verifying each invoke event's `senderFrame`
 * against the expected renderer origin/URL, and returns a cleanup callback.
 *
 * @param ipcMain Electron `ipcMain` instance or in-memory test mock.
 * @param host Initialized `KveriaMainHost` instance.
 * @param options Optional expected renderer origin/URL policy.
 * @returns Cleanup callback removing all registered handlers.
 */
export function registerIpcHandlers(
  ipcMain: IpcMainLike,
  host: KveriaMainHost,
  options?: RegisterIpcHandlersOptions,
): () => void {
  const hasExplicitPolicy =
    options !== undefined &&
    (options.expectedRendererUrl !== undefined ||
      options.expectedRendererOrigin !== undefined ||
      options.rendererUrl !== undefined ||
      options.rendererEntryPath !== undefined);
  const policy = createRendererSecurityPolicy(
    hasExplicitPolicy ? options : { rendererUrl: FALLBACK_RENDERER_ENTRY_URL },
  );
  const channels = Object.values(IPC_CHANNELS) as IpcChannelName[];
  for (const channel of channels) {
    ipcMain.handle(channel, (event, payload) => {
      const senderFrameUrl = event.senderFrame?.url;
      if (senderFrameUrl === undefined) {
        if (hasExplicitPolicy) {
          throw new IpcProtocolError(
            "CAPABILITY_DENIED",
            `Rejected IPC "${channel}" from missing senderFrame URL.`,
            channel,
          );
        }
      } else if (!policy.isSenderFrameAllowed(senderFrameUrl)) {
        throw new IpcProtocolError(
          "CAPABILITY_DENIED",
          `Rejected IPC "${channel}" from untrusted senderFrame URL "${senderFrameUrl}" (expected renderer entry ${policy.entryUrl?.href ?? "unconfigured"}).`,
          channel,
        );
      }
      return host.handlers[channel](event, payload);
    });
  }
  return () => {
    if (typeof ipcMain.removeHandler === "function") {
      for (const channel of channels) {
        ipcMain.removeHandler(channel);
      }
    }
  };
}

function readPersistedHardwareAccelerationFlag(
  store: XdgPersistenceStore,
): boolean | undefined {
  try {
    const profile = store.readProfile("default");
    return profile?.hardwareAcceleration;
  } catch {
    return undefined;
  }
}

/**
 * Verifies renderer sandbox flags, applies hardware acceleration switches before
 * `app.whenReady()`, dynamically imports Electron without static bundler
 * coupling, attaches `DEFAULT_DESKTOP_CSP` headers, registers all IPC
 * handlers, and launches the primary sandboxed `BrowserWindow`.
 *
 * @param options Window dimensions, preload path, renderer entry, and optional mocks.
 * @returns Running host, created window handle, GPU config, and IPC unregister callback.
 * @throws {Error} If sandbox `webPreferences` are weakened or Electron import fails.
 */
export async function launchElectronApp(
  options: LaunchElectronAppOptions = {},
): Promise<LaunchedElectronApp> {
  const webPreferences: Record<string, unknown> = options.webPreferences ?? {
    ...ELECTRON_SANDBOX_WEB_PREFERENCES,
    ...(options.preloadPath !== undefined
      ? { preload: options.preloadPath }
      : {}),
  };

  assertSandboxWebPreferences(webPreferences);

  const importElectron =
    options.electronImporter ??
    (() => import(ELECTRON_SPECIFIER) as Promise<ElectronModuleLike>);
  const electron = await importElectron();

  const env = options.hostOptions?.env ?? process.env;
  const host =
    options.host ??
    createKveriaMainHost({
      ...options.hostOptions,
      ...(options.hostOptions?.safeStorage === undefined &&
      options.hostOptions?.credentialVault === undefined &&
      electron.safeStorage !== undefined
        ? { safeStorage: electron.safeStorage }
        : {}),
    });
  const gpuConfig =
    options.gpuConfig ??
    resolveGpuAccelerationConfig(
      env,
      readPersistedHardwareAccelerationFlag(host.store),
    );
  const switchesApplied =
    options.switchesApplied ??
    applyElectronHardwareAccelerationSwitches(electron.app, gpuConfig);
  const rendererPolicy = createRendererSecurityPolicy({
    ...(options.rendererUrl !== undefined
      ? { rendererUrl: options.rendererUrl }
      : {}),
    ...(options.rendererEntryPath !== undefined
      ? { rendererEntryPath: options.rendererEntryPath }
      : {}),
  });

  await electron.app.whenReady();

  // Remove default Chromium application menu bar (File / Edit / View / Window).
  electron.Menu?.setApplicationMenu(null);

  if (electron.dialog !== undefined) {
    host.setDialog(electron.dialog);
  }
  if (electron.shell?.trashItem !== undefined) {
    host.setTrashItemFn((targetPath) => electron.shell!.trashItem(targetPath));
  }
  if (electron.shell?.openExternal !== undefined) {
    host.setOpenExternalFn((url) => electron.shell!.openExternal!(url));
  }
  host.setGpuStatusProvider(() =>
    collectGpuStatusSummary(electron.app, gpuConfig, switchesApplied),
  );
  const titleBarStyle =
    process.platform === "darwin" ? "hiddenInset" : "hidden";
  host.setFloatingWindowFactory(async (input) => {
    const floatingWebPreferences: Record<string, unknown> = {
      ...ELECTRON_SANDBOX_WEB_PREFERENCES,
      ...(options.preloadPath !== undefined
        ? { preload: options.preloadPath }
        : {}),
    };
    assertSandboxWebPreferences(floatingWebPreferences);

    const popup = new electron.BrowserWindow({
      width: input.width,
      height: input.height,
      show: true,
      frame: false,
      autoHideMenuBar: true,
      titleBarStyle,
      webPreferences: floatingWebPreferences,
    });
    popup.setMenuBarVisibility?.(false);
    popup.removeMenu?.();
    attachRendererNavigationGuards(popup, rendererPolicy);

    const query = new URLSearchParams({
      floating: "1",
      windowId: input.windowId,
      panel: input.panel,
      title: input.title,
    });
    if (input.notePath !== undefined) {
      query.set("notePath", input.notePath);
    }
    if (input.agentSessionId !== undefined) {
      query.set("agentSessionId", input.agentSessionId);
    }

    if (options.rendererUrl !== undefined) {
      const sep = options.rendererUrl.includes("?") ? "&" : "?";
      await popup.loadURL(`${options.rendererUrl}${sep}${query.toString()}`);
    } else if (options.rendererEntryPath !== undefined) {
      const targetUrl = `${pathToFileURL(options.rendererEntryPath).toString()}?${query.toString()}`;
      await popup.loadURL(targetUrl);
    }
  });

  const expectedRendererUrl =
    options.rendererUrl ??
    (options.rendererEntryPath !== undefined
      ? pathToFileURL(options.rendererEntryPath).toString()
      : undefined);
  const rawUnregister = registerIpcHandlers(
    electron.ipcMain,
    host,
    expectedRendererUrl !== undefined ? { expectedRendererUrl } : undefined,
  );
  const unregisterMediaProtocol =
    electron.protocol !== undefined
      ? registerMediaProtocol(electron.protocol, {
          getActiveVault: () => host.activeVaultManifest,
          resolveVaultBaseDir: (vaultId) => {
            if (
              host.activeVaultManifest !== null &&
              host.activeVaultManifest.id === vaultId &&
              host.activeVaultPath !== null
            ) {
              return dirname(host.activeVaultPath);
            }
            try {
              return dirname(host.store.resolveVaultManifestPath(vaultId));
            } catch {
              return null;
            }
          },
          env,
        })
      : undefined;
  const unregisterPluginAssetProtocol =
    electron.protocol !== undefined
      ? registerPluginAssetProtocol(electron.protocol, {
          resolveRenderer: (request) =>
            host.resolvePluginCanvasNodeRendererAssetContext(request),
        })
      : undefined;
  let unregistered = false;
  const unregister = (): void => {
    if (unregistered) {
      return;
    }
    unregistered = true;
    try {
      unregisterPluginAssetProtocol?.();
    } finally {
      try {
        unregisterMediaProtocol?.();
      } finally {
        try {
          rawUnregister();
        } finally {
          host.dispose();
        }
      }
    }
  };

  electron.session?.defaultSession?.webRequest?.onHeadersReceived(
    (details, callback) => {
      if (
        typeof details.url === "string" &&
        details.url.toLowerCase().startsWith(`${KVERIA_PLUGIN_ASSET_SCHEME}://`)
      ) {
        callback({ responseHeaders: details.responseHeaders });
        return;
      }
      const nextHeaders: Record<string, string[]> = {};
      for (const [key, value] of Object.entries(
        details.responseHeaders ?? {},
      )) {
        if (key.toLowerCase() !== "content-security-policy") {
          nextHeaders[key] = value;
        }
      }
      nextHeaders["Content-Security-Policy"] = [DEFAULT_DESKTOP_CSP];
      callback({ responseHeaders: nextHeaders });
    },
  );

  const window = new electron.BrowserWindow({
    width: options.width ?? 1280,
    height: options.height ?? 840,
    show: true,
    frame: false,
    autoHideMenuBar: true,
    titleBarStyle,
    webPreferences,
  });
  window.setMenuBarVisibility?.(false);
  window.removeMenu?.();
  attachRendererNavigationGuards(window, rendererPolicy);

  host.setWindowControlResolver((sender) => {
    if (
      sender !== undefined &&
      typeof electron.BrowserWindow.fromWebContents === "function"
    ) {
      return electron.BrowserWindow.fromWebContents(sender);
    }
    return window;
  });

  if (window.webContents !== undefined) {
    host.attachWebContents(window.webContents);
    const sendMaximizeState = (maximized: boolean): void => {
      if (window.webContents?.isDestroyed?.() !== true) {
        window.webContents?.send(IPC_EVENT_CHANNELS.windowMaximizeChanged, {
          maximized,
        });
      }
    };
    window.on?.("maximize", () => sendMaximizeState(true));
    window.on?.("unmaximize", () => sendMaximizeState(false));
  }

  if (options.rendererUrl !== undefined) {
    await window.loadURL(options.rendererUrl);
  } else if (options.rendererEntryPath !== undefined) {
    await window.loadFile(options.rendererEntryPath);
  }

  if (typeof electron.app.once === "function") {
    electron.app.once("will-quit", unregister);
  } else {
    electron.app.on("will-quit", unregister);
  }

  electron.app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      unregister();
      electron.app.quit();
    }
  });

  return {
    host,
    window,
    gpuConfig,
    switchesApplied,
    unregister,
  };
}
