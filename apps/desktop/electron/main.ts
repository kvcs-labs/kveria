import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createQuickstartVaultManifest,
  KvpkgError,
  openKvcsVaultLedger,
  openVaultDatabase,
  reconcileVault,
  resolveVaultStoragePaths,
  runKvcsQcceQuery,
  SIDECAR_KVPKG_MAX_BYTES,
  validateVaultManifest,
  type EnvMap,
  type KvcsVaultLedger,
  type KveriaPaths,
  type VaultDatabase,
  type VaultManifest,
} from "@kveria/core";
import { validatePluginManifest } from "@kveria/plugin-sdk";
import {
  IPC_CHANNELS,
  IPC_EVENT_CHANNELS,
  IpcProtocolError,
  validateDoctorRunRequest,
  validateOnboardingCompleteRequest,
  validatePathsResolveRequest,
  validatePluginInstallLocalRequest,
  validatePtyCloseRequest,
  validatePtyOpenRequest,
  validatePtyResizeRequest,
  validatePtyWriteRequest,
  validateQcceQueryRequest,
  validateQuickstartVaultRequest,
  validateVaultOpenRequest,
  validateVaultReconcileRequest,
  validateVaultRelocateSourceRequest,
  type CompleteOnboardingDiskResult,
  type DoctorRunResponse,
  type IpcChannelName,
  type PathsResolveResult,
  type PluginInstallLocalResult,
  type PtyCloseResult,
  type PtyOpenResult,
  type QcceQueryResponse,
  type ReconcileVaultResult,
  type RelocateVaultSourceResult,
  type VaultOpenResult,
} from "./ipc-protocol.ts";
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
  createXdgPersistenceStore,
  type XdgPersistenceStore,
} from "./xdg-store.ts";

const ELECTRON_SPECIFIER: string = "electron";

/** Minimal Electron IPC invoke event shape decoupled from Electron types. */
export interface IpcMainInvokeEventLike {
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

/** Minimal Electron `WebContents` push surface used for PTY event streaming. */
export interface ElectronWebContentsLike {
  send(channel: string, payload?: unknown): void;
  isDestroyed?(): boolean;
}

/** Minimal Electron `BrowserWindow` instance surface. */
export interface ElectronBrowserWindowLike {
  readonly webContents?: ElectronWebContentsLike;
  loadFile(filePath: string): Promise<void>;
  loadURL(url: string): Promise<void>;
  on?(event: string, listener: () => void): void;
}

/** Minimal Electron `BrowserWindow` constructor surface. */
export type ElectronBrowserWindowConstructor = new (options: {
  readonly width?: number;
  readonly height?: number;
  readonly show?: boolean;
  readonly webPreferences: Record<string, unknown>;
}) => ElectronBrowserWindowLike;

/** Minimal Electron `app` surface. */
export interface ElectronAppLike {
  whenReady(): Promise<void>;
  on(event: string, listener: () => void): void;
  once?(event: string, listener: () => void): void;
  quit(): void;
}

/** Minimal Electron module shape resolved dynamically at runtime. */
export interface ElectronModuleLike {
  readonly app: ElectronAppLike;
  readonly BrowserWindow: ElectronBrowserWindowConstructor;
  readonly ipcMain: IpcMainLike;
  readonly session?: {
    readonly defaultSession?: {
      readonly webRequest?: {
        onHeadersReceived(
          listener: (
            details: { readonly responseHeaders?: Record<string, string[]> },
            callback: (response: {
              readonly responseHeaders?: Record<string, string[]>;
            }) => void,
          ) => void,
        ): void;
      };
    };
  };
}

/** Configuration options accepted by `createKveriaMainHost`. */
export interface KveriaMainHostOptions {
  readonly env?: EnvMap;
  readonly store?: XdgPersistenceStore;
  readonly nowIso?: () => string;
  readonly ptyManager?: PtySessionManager;
  readonly ptyOptions?: PtyManagerOptions;
}

/** Stateful Electron main-process host orchestrating IPC, Vault scope, and XDG persistence. */
export interface KveriaMainHost {
  readonly activeVaultManifest: VaultManifest | null;
  readonly activeVaultPath: string | null;
  readonly store: XdgPersistenceStore;
  readonly ptyManager: PtySessionManager;
  readonly handlers: Readonly<Record<IpcChannelName, IpcMainInvokeHandler>>;
  invoke(channel: IpcChannelName, payload?: unknown): Promise<unknown>;
  setActiveVault(
    manifest: VaultManifest | null,
    manifestPath?: string | null,
  ): void;
  attachWebContents(webContents: ElectronWebContentsLike | null): void;
  dispose(): void;
}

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
  readonly electronImporter?: () => Promise<ElectronModuleLike>;
}

/** Handle returned after `launchElectronApp` creates the main `BrowserWindow`. */
export interface LaunchedElectronApp {
  readonly host: KveriaMainHost;
  readonly window: ElectronBrowserWindowLike;
  readonly unregister: () => void;
}

function canonicalizeManifestPath(targetPath: string): string {
  const absolute = resolve(targetPath);
  return existsSync(absolute) ? realpathSync(absolute) : absolute;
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

/**
 * Instantiates the Kveria Electron main-process host tracking active Vault
 * confinement and providing schema-validated handlers for all IPC channels.
 *
 * @param options Optional environment, store, PTY manager, and clock overrides.
 * @returns Stateful `KveriaMainHost` controller.
 */
export function createKveriaMainHost(
  options: KveriaMainHostOptions = {},
): KveriaMainHost {
  const env = options.env ?? process.env;
  const store = options.store ?? createXdgPersistenceStore(env);
  const nowIso = options.nowIso;
  const ptyManager =
    options.ptyManager ??
    createPtySessionManager({
      env,
      nowIso,
      ...options.ptyOptions,
    });

  let activeVaultManifest: VaultManifest | null = null;
  let activeVaultPath: string | null = null;
  let attachedWebContents: ElectronWebContentsLike | null = null;

  const pushToWebContents = (channel: string, payload: unknown): void => {
    if (
      attachedWebContents === null ||
      attachedWebContents.isDestroyed?.() === true
    ) {
      return;
    }
    attachedWebContents.send(channel, payload);
  };

  const unsubscribePty = ptyManager.subscribe({
    onData: (event) => {
      pushToWebContents(IPC_EVENT_CHANNELS.ptyData, event);
    },
    onExit: (event) => {
      pushToWebContents(IPC_EVENT_CHANNELS.ptyExit, event);
    },
  });

  const attachWebContents = (
    webContents: ElectronWebContentsLike | null,
  ): void => {
    attachedWebContents = webContents;
  };

  const dispose = (): void => {
    attachedWebContents = null;
    unsubscribePty();
    ptyManager.disposeAll();
  };

  const setActiveVault = (
    manifest: VaultManifest | null,
    manifestPath: string | null = null,
  ): void => {
    activeVaultManifest = manifest;
    activeVaultPath = manifestPath;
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

  const handleOnboardingComplete = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): CompleteOnboardingDiskResult => {
    const req = validateOnboardingCompleteRequest(payload);
    const result = store.completeOnboarding(req);
    if (result.quickstartVault !== null) {
      setActiveVault(result.quickstartVault, result.quickstartVaultFile);
    }
    return result;
  };

  const handleVaultOpen = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultOpenResult => {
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

    try {
      const opened = store.openVaultManifest(manifestPath);
      setActiveVault(opened.manifest, opened.manifestPath);
      return opened;
    } catch (error: unknown) {
      if (error instanceof IpcProtocolError) {
        throw error;
      }
      const msg = error instanceof Error ? error.message : String(error);
      throw new IpcProtocolError("VAULT_MANIFEST_INVALID", msg, channel);
    }
  };

  const handleVaultCreateQuickstart = (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): VaultOpenResult => {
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
    setActiveVault(manifest, manifestPath);
    return {
      manifest,
      manifestPath,
    };
  };

  const handleVaultReconcile = async (
    _event: IpcMainInvokeEventLike,
    payload?: unknown,
  ): Promise<ReconcileVaultResult> => {
    const channel = IPC_CHANNELS.vaultReconcile;
    const req = validateVaultReconcileRequest(payload);
    const manifest = resolveScopedVaultManifest(req.vaultId, channel);
    const paths = store.resolvePaths();

    return withVaultResources(
      req.vaultId,
      env,
      nowIso,
      ({ database, ledger }) =>
        reconcileVault({
          manifest,
          database,
          ledger,
          rootResolver: (uri) => resolveVaultRootUri(uri, env, paths),
          dryRun: req.dryRun,
          confirmMissing: req.confirmMissing,
          nowIso,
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
        const qcce = runKvcsQcceQuery({
          ledger,
          database,
          question: req.question,
          maxRevealOrdinal: req.maxRevealOrdinal,
          maxCards: req.maxCards,
          maxContextBytes: req.maxContextBytes,
          hops: req.hops,
          scopeFilter: req.scopeFilter,
          includeStructuralHubs: req.includeStructuralHubs,
          includeReviewFlagged: req.includeReviewFlagged,
        });
        const ftsHits = database.searchChunksFts(
          req.question,
          req.ftsLimit ?? 20,
        );
        return {
          vaultId: req.vaultId,
          qcce,
          ftsHits,
        };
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
    const paths = store.resolvePaths();
    const { installKvpkgAtomically } = await import("@kveria/core");

    try {
      const installed = await installKvpkgAtomically({
        bundleBytes,
        pluginsDir: paths.pluginsDir,
        expectedBundleSha256: req.expectedBundleSha256,
        overwrite: req.overwrite,
        validateManifest: validatePluginManifest,
      });
      return {
        lockRecord: installed.lockRecord,
        installDir: installed.installDir,
        lockFilePath: installed.lockFilePath,
      };
    } catch (error: unknown) {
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

  const handlers: Readonly<Record<IpcChannelName, IpcMainInvokeHandler>> = {
    [IPC_CHANNELS.pathsResolve]: handlePathsResolve,
    [IPC_CHANNELS.onboardingComplete]: handleOnboardingComplete,
    [IPC_CHANNELS.vaultOpen]: handleVaultOpen,
    [IPC_CHANNELS.vaultCreateQuickstart]: handleVaultCreateQuickstart,
    [IPC_CHANNELS.vaultReconcile]: handleVaultReconcile,
    [IPC_CHANNELS.vaultRelocateSource]: handleVaultRelocateSource,
    [IPC_CHANNELS.qcceQuery]: handleQcceQuery,
    [IPC_CHANNELS.doctorRun]: handleDoctorRun,
    [IPC_CHANNELS.pluginInstallLocal]: handlePluginInstallLocal,
    [IPC_CHANNELS.ptyOpen]: handlePtyOpen,
    [IPC_CHANNELS.ptyWrite]: handlePtyWrite,
    [IPC_CHANNELS.ptyResize]: handlePtyResize,
    [IPC_CHANNELS.ptyClose]: handlePtyClose,
  };

  return {
    get activeVaultManifest(): VaultManifest | null {
      return activeVaultManifest;
    },
    get activeVaultPath(): string | null {
      return activeVaultPath;
    },
    store,
    ptyManager,
    handlers,
    async invoke(channel: IpcChannelName, payload?: unknown): Promise<unknown> {
      const handler = handlers[channel];
      return await handler({}, payload);
    },
    setActiveVault,
    attachWebContents,
    dispose,
  };
}

/**
 * Registers all 13 schema-validated Kveria IPC handlers onto an Electron
 * `ipcMain`-compatible dispatcher and returns a cleanup callback.
 *
 * @param ipcMain Electron `ipcMain` instance or in-memory test mock.
 * @param host Initialized `KveriaMainHost` instance.
 * @returns Cleanup callback removing all registered handlers.
 */
export function registerIpcHandlers(
  ipcMain: IpcMainLike,
  host: KveriaMainHost,
): () => void {
  const channels = Object.values(IPC_CHANNELS) as IpcChannelName[];
  for (const channel of channels) {
    ipcMain.handle(channel, host.handlers[channel]);
  }
  return () => {
    if (typeof ipcMain.removeHandler === "function") {
      for (const channel of channels) {
        ipcMain.removeHandler(channel);
      }
    }
  };
}

/**
 * Verifies renderer sandbox flags, dynamically imports Electron without static
 * bundler coupling, attaches `DEFAULT_DESKTOP_CSP` headers, registers all 13 IPC
 * handlers, and launches the primary sandboxed `BrowserWindow`.
 *
 * @param options Window dimensions, preload path, renderer entry, and optional mocks.
 * @returns Running host, created window handle, and IPC unregister callback.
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

  await electron.app.whenReady();

  const host = options.host ?? createKveriaMainHost(options.hostOptions);
  const rawUnregister = registerIpcHandlers(electron.ipcMain, host);
  let unregistered = false;
  const unregister = (): void => {
    if (unregistered) {
      return;
    }
    unregistered = true;
    try {
      rawUnregister();
    } finally {
      host.dispose();
    }
  };

  electron.session?.defaultSession?.webRequest?.onHeadersReceived(
    (details, callback) => {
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
    webPreferences,
  });

  if (window.webContents !== undefined) {
    host.attachWebContents(window.webContents);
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
    unregister,
  };
}
