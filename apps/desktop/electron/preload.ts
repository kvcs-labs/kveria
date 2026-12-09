import {
  IPC_CHANNELS,
  IPC_EVENT_CHANNELS,
  type CompleteOnboardingDiskInput,
  type CompleteOnboardingDiskResult,
  type DoctorRunRequest,
  type DoctorRunResponse,
  type PathsResolveResult,
  type PluginInstallLocalRequest,
  type PluginInstallLocalResult,
  type PtyCloseRequest,
  type PtyCloseResult,
  type PtyDataEvent,
  type PtyExitEvent,
  type PtyOpenRequest,
  type PtyOpenResult,
  type PtyResizeRequest,
  type PtyWriteRequest,
  type QcceQueryRequest,
  type QcceQueryResponse,
  type QuickstartVaultRequest,
  type ReconcileVaultResult,
  type RelocateVaultSourceResult,
  type VaultOpenRequest,
  type VaultOpenResult,
  type VaultReconcileRequest,
  type VaultRelocateSourceRequest,
} from "./ipc-protocol.ts";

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
  reconcileVault(request: VaultReconcileRequest): Promise<ReconcileVaultResult>;
  relocateVaultSource(
    request: VaultRelocateSourceRequest,
  ): Promise<RelocateVaultSourceResult>;
  queryQcce(request: QcceQueryRequest): Promise<QcceQueryResponse>;
  runDoctor(request: DoctorRunRequest): Promise<DoctorRunResponse>;
  installLocalPlugin(
    request: PluginInstallLocalRequest,
  ): Promise<PluginInstallLocalResult>;
  openPty(request: PtyOpenRequest): Promise<PtyOpenResult>;
  writePty(request: PtyWriteRequest): Promise<void>;
  resizePty(request: PtyResizeRequest): Promise<void>;
  closePty(request: PtyCloseRequest): Promise<PtyCloseResult>;
  onPtyData(listener: (event: PtyDataEvent) => void): () => void;
  onPtyExit(listener: (event: PtyExitEvent) => void): () => void;
}

const VALID_GLOBAL_KEY_RE = /^[a-zA-Z_$][a-zA-Z0-9_$]{0,63}$/;

/**
 * Creates a frozen, narrow preload bridge API exposing ONLY the 13 typed async
 * invoke methods and 2 PTY stream event subscribers with zero raw `ipcRenderer`,
 * `fs`, `child_process`, or `require` capabilities leaked to the renderer world.
 *
 * @param ipcRenderer Sandboxed Electron `ipcRenderer` instance or test stub.
 * @returns Deep-frozen `KveriaPreloadApi` object.
 * @throws {Error} If `ipcRenderer.invoke` is missing or not a function.
 */
export function createKveriaPreloadApi(
  ipcRenderer: IpcRendererLike,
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
    reconcileVault: (request) =>
      invokeChannel<ReconcileVaultResult>(IPC_CHANNELS.vaultReconcile, request),
    relocateVaultSource: (request) =>
      invokeChannel<RelocateVaultSourceResult>(
        IPC_CHANNELS.vaultRelocateSource,
        request,
      ),
    queryQcce: (request) =>
      invokeChannel<QcceQueryResponse>(IPC_CHANNELS.qcceQuery, request),
    runDoctor: (request) =>
      invokeChannel<DoctorRunResponse>(IPC_CHANNELS.doctorRun, request),
    installLocalPlugin: (request) =>
      invokeChannel<PluginInstallLocalResult>(
        IPC_CHANNELS.pluginInstallLocal,
        request,
      ),
    openPty: (request) =>
      invokeChannel<PtyOpenResult>(IPC_CHANNELS.ptyOpen, request),
    writePty: (request) => invokeChannel<void>(IPC_CHANNELS.ptyWrite, request),
    resizePty: (request) =>
      invokeChannel<void>(IPC_CHANNELS.ptyResize, request),
    closePty: (request) =>
      invokeChannel<PtyCloseResult>(IPC_CHANNELS.ptyClose, request),
    onPtyData: (listener) =>
      subscribeChannel<PtyDataEvent>(IPC_EVENT_CHANNELS.ptyData, listener),
    onPtyExit: (listener) =>
      subscribeChannel<PtyExitEvent>(IPC_EVENT_CHANNELS.ptyExit, listener),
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
 * @returns The frozen `KveriaPreloadApi` object exposed to the main world.
 * @throws {Error} If `contextBridge.exposeInMainWorld` is missing or `globalKey` is invalid.
 */
export function exposeKveriaPreloadBridge(
  contextBridge: ContextBridgeLike,
  ipcRenderer: IpcRendererLike,
  globalKey = "kveria",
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

  const api = createKveriaPreloadApi(ipcRenderer);
  contextBridge.exposeInMainWorld(globalKey, api);
  return api;
}
