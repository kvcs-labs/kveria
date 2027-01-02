import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as nodeFs from "node:fs";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDefaultProfile,
  createQuickstartVaultManifest,
  DEFAULT_PROFILE_APPEARANCE,
  DEFAULT_PROFILE_EDITOR_BEHAVIOR,
  normalizeProfileConfig,
  resolveVaultStoragePaths,
  validateVaultManifest,
  type VaultManifest,
} from "@kveria/core";
import { openKvcsVaultLedger, openVaultDatabase } from "@kveria/storage";
import {
  packKvpkgFromEntries,
  SIDECAR_KVPKG_MAX_BYTES,
} from "@kveria/plugin-host";
import { validatePluginManifest } from "@kveria/plugin-sdk";
import {
  applyElectronHardwareAccelerationSwitches,
  assertSandboxWebPreferences,
  createKveriaMainHost,
  createKveriaPreloadApi,
  createXdgPersistenceStore,
  DEFAULT_DESKTOP_CSP,
  ELECTRON_SANDBOX_WEB_PREFERENCES,
  exposeKveriaPreloadBridge,
  IPC_CHANNELS,
  IpcProtocolError,
  KVERIA_MEDIA_SCHEME,
  KVERIA_PLUGIN_ASSET_SCHEME,
  launchElectronApp,
  MAX_DROPPED_IMPORT_FILE_BYTES,
  MAX_NOTE_CONTENT_BYTES,
  MAX_PLUGIN_VIEWER_FILE_BYTES,
  parseJsoncContent,
  registerIpcHandlers,
  resolveGpuAccelerationConfig,
  validateVaultGrepRequest,
  writeFileAtomicallyWithBackup,
  type ContextBridgeLike,
  type ElectronModuleLike,
  type ElectronWillNavigateEventLike,
  type ElectronWindowOpenHandlerDetailsLike,
  type ElectronWindowOpenHandlerResultLike,
  type IpcErrorCode,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
  type KveriaPreloadApi,
  type WebUtilsLike,
} from "../../apps/desktop/electron/index.ts";

const TEXT_ENCODER = new TextEncoder();
const createdTempDirs: string[] = [];

function makeTempDir(prefix = "kveria-electron-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  createdTempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string) {
  return {
    HOME: join(baseDir, "home"),
    XDG_CONFIG_HOME: join(baseDir, "xdg-config"),
    XDG_DATA_HOME: join(baseDir, "xdg-data"),
    XDG_STATE_HOME: join(baseDir, "xdg-state"),
    XDG_CACHE_HOME: join(baseDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(baseDir, "kveria-config"),
    KVERIA_VAULT_PATH: join(baseDir, "kveria-vaults"),
    KVERIA_DATA_PATH: join(baseDir, "kveria-data"),
    KVERIA_STATE_PATH: join(baseDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(baseDir, "kveria-cache"),
  } as const;
}

function createInMemoryIpcPair(senderFrameUrl = "app://kveria/index.html"): {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
  readonly handlers: Map<string, IpcMainInvokeHandler>;
} {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  const ipcMain: IpcMainLike = {
    handle(channel, listener) {
      handlers.set(channel, listener);
    },
    removeHandler(channel) {
      handlers.delete(channel);
    },
  };
  const ipcRenderer: IpcRendererLike = {
    async invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        throw new Error(`No IPC handler registered for channel: ${channel}`);
      }
      return await handler({ senderFrame: { url: senderFrameUrl } }, payload);
    },
  };
  return { ipcMain, ipcRenderer, handlers };
}

async function expectProtocolError(
  promise: Promise<unknown>,
  expectedCode: IpcErrorCode,
): Promise<void> {
  try {
    await promise;
    throw new Error(`Expected IpcProtocolError(${expectedCode}) to be thrown.`);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(IpcProtocolError);
    if (error instanceof IpcProtocolError) {
      expect(error.code).toBe(expectedCode);
    }
  }
}

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Electron Security & Sandbox Enforcement", () => {
  test("accepts baseline ELECTRON_SANDBOX_WEB_PREFERENCES and optional preload", () => {
    expect(() =>
      assertSandboxWebPreferences(ELECTRON_SANDBOX_WEB_PREFERENCES),
    ).not.toThrow();
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        preload: "/app/preload.js",
      }),
    ).not.toThrow();
  });

  test("throws when any sandbox webPreference flag is weakened", () => {
    expect(() => assertSandboxWebPreferences(null)).toThrow();
    expect(() => assertSandboxWebPreferences([])).toThrow();
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        contextIsolation: false,
      }),
    ).toThrow(/contextIsolation/);
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        sandbox: false,
      }),
    ).toThrow(/sandbox/);
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        nodeIntegration: true,
      }),
    ).toThrow(/nodeIntegration/);
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        webSecurity: false,
      }),
    ).toThrow(/webSecurity/);
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        allowRunningInsecureContent: true,
      }),
    ).toThrow(/allowRunningInsecureContent/);
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        nodeIntegrationInWorker: true,
      }),
    ).toThrow(/nodeIntegrationInWorker/);
  });

  test("DEFAULT_DESKTOP_CSP blocks unsafe-inline scripts, object embeds, and base-uri hijacks", () => {
    expect(DEFAULT_DESKTOP_CSP).not.toContain("'unsafe-inline'");
    expect(DEFAULT_DESKTOP_CSP).not.toContain("'unsafe-eval'");
    expect(DEFAULT_DESKTOP_CSP).toContain("script-src 'self'");
    expect(DEFAULT_DESKTOP_CSP).toContain(
      "frame-src 'self' kveria-plugin-asset:",
    );
    expect(DEFAULT_DESKTOP_CSP).not.toContain("allow-same-origin");
    expect(DEFAULT_DESKTOP_CSP).toContain("object-src 'none'");
    expect(DEFAULT_DESKTOP_CSP).toContain("base-uri 'none'");
  });

  test("denies foreign window.open and navigation on main and floating windows and rejects foreign IPC senders", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const openedExternalUrls: string[] = [];
    const registeredHandlers = new Map<string, IpcMainInvokeHandler>();
    const createdWindows: GuardedWebContents[] = [];

    class GuardedWebContents {
      readonly windowOpenHandlers: Array<
        (
          details: ElectronWindowOpenHandlerDetailsLike,
        ) => ElectronWindowOpenHandlerResultLike
      > = [];
      readonly willNavigateListeners: Array<
        (event: ElectronWillNavigateEventLike) => void
      > = [];
      send(): void {}
      isDestroyed(): boolean {
        return false;
      }
      setWindowOpenHandler(
        handler: (
          details: ElectronWindowOpenHandlerDetailsLike,
        ) => ElectronWindowOpenHandlerResultLike,
      ): void {
        this.windowOpenHandlers.push(handler);
      }
      on(
        event: string,
        listener: (event: ElectronWillNavigateEventLike) => void,
      ): void {
        if (event === "will-navigate") {
          this.willNavigateListeners.push(listener);
        }
      }
      navigate(url: string): boolean {
        let prevented = false;
        for (const listener of this.willNavigateListeners) {
          listener({
            url,
            preventDefault() {
              prevented = true;
            },
          });
        }
        return prevented;
      }
      requestOpen(url: string): ElectronWindowOpenHandlerResultLike {
        const handler = this.windowOpenHandlers[0];
        if (handler === undefined) {
          throw new Error("Missing setWindowOpenHandler registration.");
        }
        return handler({ url });
      }
    }

    const mockElectron: ElectronModuleLike = {
      app: {
        whenReady: () => Promise.resolve(),
        on() {},
        quit() {},
      },
      BrowserWindow: class {
        readonly webContents = new GuardedWebContents();
        constructor() {
          createdWindows.push(this.webContents);
        }
        loadURL(): Promise<void> {
          return Promise.resolve();
        }
        loadFile(): Promise<void> {
          return Promise.resolve();
        }
      },
      ipcMain: {
        handle(channel, listener) {
          registeredHandlers.set(channel, listener);
        },
        removeHandler(channel) {
          registeredHandlers.delete(channel);
        },
      },
      shell: {
        trashItem() {
          return Promise.resolve();
        },
        openExternal(url: string) {
          openedExternalUrls.push(url);
          return Promise.resolve();
        },
      },
    };

    const launched = await launchElectronApp({
      hostOptions: { env },
      preloadPath: "/virtual/preload.js",
      rendererUrl: "http://127.0.0.1:4179/index.html",
      electronImporter: () => Promise.resolve(mockElectron),
    });

    expect(createdWindows).toHaveLength(1);
    const mainWebContents = createdWindows[0]!;
    expect(mainWebContents.windowOpenHandlers).toHaveLength(1);
    expect(mainWebContents.requestOpen("https://evil.example/popup")).toEqual({
      action: "deny",
    });
    expect(mainWebContents.navigate("https://evil.example/")).toBe(true);
    expect(mainWebContents.navigate("file:///etc/passwd")).toBe(true);
    expect(mainWebContents.navigate("http://127.0.0.1:4179/other.html")).toBe(
      true,
    );
    expect(
      mainWebContents.navigate("http://127.0.0.1:4179/index.html?panel=notes"),
    ).toBe(false);

    await launched.host.invoke(IPC_CHANNELS.windowPopoutPanel, {
      panel: "notes",
      title: "Detached Note",
    });
    expect(createdWindows).toHaveLength(2);
    const floatingWebContents = createdWindows[1]!;
    expect(floatingWebContents.windowOpenHandlers).toHaveLength(1);
    expect(floatingWebContents.requestOpen("about:blank")).toEqual({
      action: "deny",
    });
    expect(floatingWebContents.navigate("https://evil.example/")).toBe(true);
    expect(
      floatingWebContents.navigate(
        "http://127.0.0.1:4179/index.html?floating=1&panel=notes",
      ),
    ).toBe(false);

    const getGpuStatus = registeredHandlers.get(IPC_CHANNELS.appGetGpuStatus);
    expect(getGpuStatus).toBeDefined();
    let foreignError: unknown;
    try {
      await getGpuStatus!(
        { senderFrame: { url: "https://evil.example/" } },
        undefined,
      );
    } catch (error: unknown) {
      foreignError = error;
    }
    expect(foreignError).toBeInstanceOf(IpcProtocolError);
    if (foreignError instanceof IpcProtocolError) {
      expect(foreignError.code).toBe("CAPABILITY_DENIED");
      expect(foreignError.channel).toBe(IPC_CHANNELS.appGetGpuStatus);
    }
    await expectProtocolError(
      Promise.resolve().then(() =>
        getGpuStatus!({ senderFrame: undefined }, undefined),
      ),
      "CAPABILITY_DENIED",
    );
    const allowedGpuStatus = await getGpuStatus!(
      { senderFrame: { url: "http://127.0.0.1:4179/index.html" } },
      undefined,
    );
    expect(allowedGpuStatus).toMatchObject({
      hardwareAccelerationEnabled: true,
    });

    const openExternal = registeredHandlers.get(IPC_CHANNELS.appOpenExternal);
    expect(openExternal).toBeDefined();
    const opened = await openExternal!(
      { senderFrame: { url: "http://127.0.0.1:4179/index.html" } },
      { url: "https://example.com/docs" },
    );
    expect(opened).toEqual({ opened: true });
    expect(openedExternalUrls).toEqual(["https://example.com/docs"]);
    await expectProtocolError(
      Promise.resolve().then(() =>
        openExternal!(
          { senderFrame: { url: "http://127.0.0.1:4179/index.html" } },
          { url: "javascript:alert(1)" },
        ),
      ),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      Promise.resolve().then(() =>
        openExternal!(
          { senderFrame: { url: "http://127.0.0.1:4179/index.html" } },
          { url: "file:///etc/passwd" },
        ),
      ),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      Promise.resolve().then(() =>
        openExternal!(
          { senderFrame: { url: "http://127.0.0.1:4179/index.html" } },
          { url: "https://user:secret@example.com/" },
        ),
      ),
      "INVALID_PAYLOAD",
    );

    launched.unregister();
  });

  test("registerIpcHandlers rejects mismatched explicit senderFrame origins and missing external-open providers", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({ env });
    const handlers = new Map<string, IpcMainInvokeHandler>();
    const ipcMain: IpcMainLike = {
      handle(channel, listener) {
        handlers.set(channel, listener);
      },
      removeHandler(channel) {
        handlers.delete(channel);
      },
    };
    const unregister = registerIpcHandlers(ipcMain, host, {
      expectedRendererUrl: "file:///virtual/index.html",
    });
    const pathsResolve = handlers.get(IPC_CHANNELS.pathsResolve);
    expect(pathsResolve).toBeDefined();
    await expectProtocolError(
      Promise.resolve().then(() =>
        pathsResolve!(
          { senderFrame: { url: "file:///etc/passwd" } },
          undefined,
        ),
      ),
      "CAPABILITY_DENIED",
    );
    await expectProtocolError(
      Promise.resolve().then(() =>
        pathsResolve!(
          { senderFrame: { url: "https://evil.example/" } },
          undefined,
        ),
      ),
      "CAPABILITY_DENIED",
    );
    await expectProtocolError(
      Promise.resolve().then(() => pathsResolve!({}, undefined)),
      "CAPABILITY_DENIED",
    );
    const resolved = await pathsResolve!(
      { senderFrame: { url: "file:///virtual/index.html?floating=1" } },
      undefined,
    );
    expect(resolved).toMatchObject({ isFirstLaunch: true });
    unregister();

    const pair = createInMemoryIpcPair();
    const legacyUnregister = registerIpcHandlers(pair.ipcMain, host);
    const api = createKveriaPreloadApi(pair.ipcRenderer);
    await expectProtocolError(
      api.openExternalUrl({ url: "https://example.com" }),
      "CAPABILITY_DENIED",
    );
    await expectProtocolError(
      api.openExternalUrl({ url: "kveria://anchor/doc" }),
      "INVALID_PAYLOAD",
    );
    legacyUnregister();
    host.dispose();
  });

  test("window fullscreen IPC validates payloads, calls BrowserWindow.setFullScreen, and rejects foreign senders", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({ env });
    const fullscreenCalls: boolean[] = [];
    let fullscreenState = false;
    host.setWindowControlResolver(() => ({
      webContents: {
        send() {},
      },
      loadFile: () => Promise.resolve(),
      loadURL: () => Promise.resolve(),
      setFullScreen(value: boolean) {
        fullscreenCalls.push(value);
        fullscreenState = value;
      },
      isFullScreen() {
        return fullscreenState;
      },
    }));
    const handlers = new Map<string, IpcMainInvokeHandler>();
    const ipcMain: IpcMainLike = {
      handle(channel, listener) {
        handlers.set(channel, listener);
      },
      removeHandler(channel) {
        handlers.delete(channel);
      },
    };
    const unregister = registerIpcHandlers(ipcMain, host, {
      expectedRendererUrl: "file:///virtual/index.html",
    });
    const setFullscreen = handlers.get(IPC_CHANNELS.windowSetFullscreen);
    const toggleFullscreen = handlers.get(IPC_CHANNELS.windowToggleFullscreen);
    const getState = handlers.get(IPC_CHANNELS.windowGetState);
    expect(setFullscreen).toBeDefined();
    expect(toggleFullscreen).toBeDefined();
    expect(getState).toBeDefined();
    const allowedEvent = {
      senderFrame: { url: "file:///virtual/index.html" },
    };

    await expectProtocolError(
      Promise.resolve().then(() =>
        setFullscreen!(
          { senderFrame: { url: "https://evil.example/" } },
          { fullscreen: true },
        ),
      ),
      "CAPABILITY_DENIED",
    );
    await expectProtocolError(
      Promise.resolve().then(() =>
        toggleFullscreen!(
          { senderFrame: { url: "file:///etc/passwd" } },
          undefined,
        ),
      ),
      "CAPABILITY_DENIED",
    );
    expect(fullscreenCalls).toEqual([]);

    for (const invalidPayload of [
      undefined,
      "true",
      { fullscreen: "yes" },
      { fullscreen: 1 },
      { fullscreen: true, force: true },
    ]) {
      await expectProtocolError(
        Promise.resolve().then(() =>
          setFullscreen!(allowedEvent, invalidPayload),
        ),
        "INVALID_PAYLOAD",
      );
    }
    await expectProtocolError(
      Promise.resolve().then(() =>
        toggleFullscreen!(allowedEvent, { force: true }),
      ),
      "INVALID_PAYLOAD",
    );
    expect(fullscreenCalls).toEqual([]);

    expect(await setFullscreen!(allowedEvent, { fullscreen: true })).toEqual({
      ok: true,
      fullscreen: true,
    });
    expect(fullscreenCalls).toEqual([true]);
    expect(await getState!(allowedEvent, undefined)).toEqual({
      maximized: false,
      frameless: true,
      fullscreen: true,
    });
    expect(await toggleFullscreen!(allowedEvent, undefined)).toEqual({
      ok: true,
      fullscreen: false,
    });
    expect(fullscreenCalls).toEqual([true, false]);
    expect(await setFullscreen!(allowedEvent, { fullscreen: false })).toEqual({
      ok: true,
      fullscreen: false,
    });

    host.setWindowControlResolver(() => ({
      loadFile: () => Promise.resolve(),
      loadURL: () => Promise.resolve(),
    }));
    expect(await setFullscreen!(allowedEvent, { fullscreen: true })).toEqual({
      ok: false,
      fullscreen: false,
    });
    expect(await toggleFullscreen!(allowedEvent, undefined)).toEqual({
      ok: false,
      fullscreen: false,
    });

    unregister();
    host.dispose();
  });
});

describe("Atomic XDG Store & JSONC Persistence", () => {
  test("resolvePaths and isFirstLaunch never create $KVERIA_CONFIG_PATH prior to onboarding", () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const store = createXdgPersistenceStore(env);

    const paths = store.resolvePaths();
    expect(paths.configHome).toBe(env.KVERIA_CONFIG_PATH);
    expect(paths.defaultVaultsDir).toBe(env.KVERIA_VAULT_PATH);
    expect(store.isFirstLaunch()).toBe(true);
    expect(existsSync(paths.configHome)).toBe(false);
    expect(existsSync(paths.defaultVaultsDir)).toBe(false);
    expect(existsSync(paths.dataHome)).toBe(false);
  });

  test("writeFileAtomicallyWithBackup preserves .bak on overwrite with zero .tmp-* leftovers", () => {
    const tempDir = makeTempDir();
    const targetFile = join(tempDir, "nested", "manifest.vault.jsonc");

    writeFileAtomicallyWithBackup(targetFile, '{"version":1}\n');
    expect(readFileSync(targetFile, "utf8")).toBe('{"version":1}\n');
    expect(existsSync(`${targetFile}.bak`)).toBe(false);

    writeFileAtomicallyWithBackup(targetFile, '{"version":2}\n');
    expect(readFileSync(targetFile, "utf8")).toBe('{"version":2}\n');
    expect(readFileSync(`${targetFile}.bak`, "utf8")).toBe('{"version":1}\n');

    const entries = readdirSync(join(tempDir, "nested"));
    expect(entries.some((name) => name.includes(".tmp-"))).toBe(false);
  });

  test("parseJsoncContent strips comments and trailing commas while preserving URLs inside strings", () => {
    const raw = `
      // Leading Vault comment
      {
        "url": "https://example.com/path//not-a-comment",
        "blockText": "/* keep inside string */",
        /* Block comment
           across lines */
        "items": [1, 2,],
      }
    `;
    const parsed = parseJsoncContent(raw) as {
      url: string;
      blockText: string;
      items: number[];
    };
    expect(parsed.url).toBe("https://example.com/path//not-a-comment");
    expect(parsed.blockText).toBe("/* keep inside string */");
    expect(parsed.items).toEqual([1, 2]);
  });
});

describe("Preload Bridge & Main IPC Host Integration", () => {
  test("round-trips all 9 IPC channels through frozen preload API", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-09T12:00:00.000Z",
    });

    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);

    let exposedKey = "";
    let exposedApi: KveriaPreloadApi | undefined;
    const contextBridge: ContextBridgeLike = {
      exposeInMainWorld(apiKey, api) {
        exposedKey = apiKey;
        exposedApi = api as KveriaPreloadApi;
      },
    };

    const api = exposeKveriaPreloadBridge(contextBridge, ipcRenderer);
    expect(exposedKey).toBe("kveria");
    expect(exposedApi).toBe(api);

    // 1. Preload isolation: frozen object with strict typed IPC methods and zero Node/Electron globals.
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.keys(api).sort()).toEqual([
      "applyMachineOcr",
      "applyUserOcrCorrection",
      "attachVaultSource",
      "cancelAgentRun",
      "cancelWorkflowRun",
      "cancelWorkflowTriggerRuns",
      "closePty",
      "closeWindow",
      "completeOnboarding",
      "createCanvas",
      "createFolder",
      "createNote",
      "createQuickstartVault",
      "createVault",
      "createWorkflow",
      "createWorkflowDocument",
      "createWorkflowTrigger",
      "deleteAnnotation",
      "deleteCredential",
      "deleteWorkflowTrigger",
      "detachVaultSource",
      "disablePlugin",
      "dockBackPanel",
      "enablePlugin",
      "exportCanvas",
      "exportCompanionNote",
      "findUnusedAttachments",
      "getActivePluginContributions",
      "getAgentSessionHistory",
      "getGpuStatus",
      "getMcpStatus",
      "getPathForFile",
      "getProfile",
      "getVaultMountStatus",
      "getWindowState",
      "getWorkflowRun",
      "grantPluginCapabilities",
      "importCanvas",
      "importVaultDroppedItems",
      "inspectContextSession",
      "inspectContextSnapshot",
      "installLocalPlugin",
      "invokePluginMotionNode",
      "listAgentSessions",
      "listCredentials",
      "listPlugins",
      "listWorkflowRuns",
      "listWorkflowTriggerEvents",
      "listWorkflowTriggers",
      "minimizeWindow",
      "moveVaultItem",
      "onAgentEvent",
      "onPanelDockedBack",
      "onPtyData",
      "onPtyExit",
      "onVaultExternalChange",
      "onVaultWatcherStatus",
      "onWindowMaximizeChanged",
      "onWorkflowEvent",
      "openDialogPath",
      "openExternalUrl",
      "openPty",
      "openVault",
      "pauseWorkflowRun",
      "pauseWorkflowTrigger",
      "popoutPanel",
      "projectGraph",
      "projectPluginCanvas",
      "queryQcce",
      "readAnnotations",
      "readCanvas",
      "readNote",
      "readPluginCanvasNodeRenderer",
      "readVisualDocument",
      "readWorkflow",
      "reconcileVault",
      "relocateVaultSource",
      "renameVaultItem",
      "renderPluginFileViewer",
      "resizePty",
      "resolveAgentApproval",
      "resolveAnchorPreview",
      "resolvePaths",
      "resumeWorkflowRun",
      "resumeWorkflowTrigger",
      "retryPlugin",
      "rollbackPromptRevision",
      "runDoctor",
      "runWorkflow",
      "saveAttachment",
      "saveCanvas",
      "saveNote",
      "saveWorkflow",
      "scanVaultTree",
      "setPtyApproval",
      "setVaultMountOverride",
      "setWindowFullscreen",
      "startAgentRun",
      "storeCredential",
      "toggleMaximizeWindow",
      "toggleWindowFullscreen",
      "trashVaultItem",
      "updateProfile",
      "updateVaultAttachmentSettings",
      "updateVaultSettings",
      "upsertAnnotation",
      "validateWorkflow",
      "vaultExtractPlan",
      "vaultExtractRun",
      "vaultGrep",
      "writePty",
    ]);
    const rawApiRecord = api as unknown as Record<string, unknown>;
    expect(rawApiRecord.ipcRenderer).toBeUndefined();
    expect(rawApiRecord.fs).toBeUndefined();
    expect(rawApiRecord.child_process).toBeUndefined();
    expect(rawApiRecord.require).toBeUndefined();
    expect(rawApiRecord.process).toBeUndefined();

    // 2. kveria:paths:resolve before onboarding does not mutate filesystem.
    const initialPaths = await api.resolvePaths();
    expect(initialPaths.isFirstLaunch).toBe(true);
    expect(existsSync(initialPaths.paths.configHome)).toBe(false);

    // 3. kveria:onboarding:complete writes profile, keybindings, and permissions.
    const onboarding = await api.completeOnboarding({
      locale: "en",
      theme: "dark",
      createQuickstart: false,
      createdAt: "2026-12-09T12:00:00.000Z",
    });
    expect(onboarding.profile.id).toBe("default");
    expect(onboarding.profile.locale).toBe("en");
    expect(onboarding.profile.theme).toBe("dark");
    expect(onboarding.quickstartVault).toBeNull();
    expect(existsSync(onboarding.profileFile)).toBe(true);
    expect(existsSync(onboarding.keybindingsFile)).toBe(true);
    expect(existsSync(onboarding.permissionsFile)).toBe(true);

    const postOnboardingPaths = await api.resolvePaths();
    expect(postOnboardingPaths.isFirstLaunch).toBe(false);

    // 4. kveria:vault:createQuickstart & kveria:vault:open
    const createdVault = await api.createQuickstartVault({
      name: "Quickstart Vault",
      rootUri: "$KVERIA_VAULT_PATH/quickstart",
      createdAt: "2026-12-09T12:00:00.000Z",
    });
    expect(createdVault.manifest.id).toBe("quickstart-vault");
    expect(existsSync(createdVault.manifestPath)).toBe(true);
    expect(host.activeVaultManifest?.id).toBe("quickstart-vault");

    const openedVault = await api.openVault({
      vaultIdOrPath: "quickstart-vault",
    });
    expect(openedVault.manifest.id).toBe("quickstart-vault");

    // 5. Write markdown note into $KVERIA_VAULT_PATH/quickstart and run kveria:vault:reconcile.
    const notesDir = join(initialPaths.paths.defaultVaultsDir, "quickstart");
    mkdirSync(notesDir, { recursive: true });
    const noteText =
      "# Quantum Ledger\n\nKveria grounds every assertion via exact SHA-256 character spans.\n";
    writeFileSync(join(notesDir, "quantum-ledger.md"), noteText, "utf8");

    const reconcileResult = await api.reconcileVault({
      vaultId: "quickstart-vault",
    });
    expect(reconcileResult.vaultId).toBe("quickstart-vault");
    expect(reconcileResult.summary.addedCount).toBe(1);
    expect(reconcileResult.summary.kvcsCommitsAppended).toBe(1);
    const addedDocId = reconcileResult.changes[0]?.docId;
    expect(addedDocId).toBeDefined();

    // Also insert a grounded KVCS assertion for that docId to verify full QCCE card retrieval.
    const storagePaths = resolveVaultStoragePaths("quickstart-vault", env);
    const db = await openVaultDatabase({ filename: storagePaths.databaseFile });
    const ledger = await openKvcsVaultLedger({
      repoId: "quickstart-vault",
      database: db,
      nowIso: () => "2026-12-09T12:00:00.000Z",
    });
    try {
      const quote = "Quantum Ledger";
      const charStart = noteText.indexOf(quote);
      const charEnd = charStart + quote.length;
      ledger.appendCommit({
        ops: [
          {
            op_id: "op:ent:kveria",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:kveria",
            payload: { entity_id: "ent:kveria", entity_type: "system" },
            op_order: 0,
          },
          {
            op_id: "op:name:kveria",
            op_kind: "ADD_NAME",
            scope_id: "scope:main",
            target_id: "name:kveria",
            payload: {
              name_id: "name:kveria",
              entity_id: "ent:kveria",
              display_text: "Quantum Ledger",
              name_kind: "canonical",
            },
            evidence: {
              doc_id: addedDocId!,
              char_start: charStart,
              char_end: charEnd,
              quote,
              quote_sha256: ledger.core.sha256Hex(quote),
            },
            op_order: 1,
          },
          {
            op_id: "op:assert:kveria",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "ast:kveria-grounds",
            payload: {
              assertion_id: "ast:kveria-grounds",
              subject_id: "ent:kveria",
              predicate: "documents",
              object_ref: "SHA-256",
              epistemic_status: "asserted",
            },
            evidence: {
              doc_id: addedDocId!,
              char_start: charStart,
              char_end: charEnd,
              quote,
              quote_sha256: ledger.core.sha256Hex(quote),
            },
            op_order: 2,
          },
        ],
      });
    } finally {
      ledger.close();
      db.close();
    }

    // 6. kveria:qcce:query
    const qcceResponse = await api.queryQcce({
      vaultId: "quickstart-vault",
      question: "Quantum Ledger",
      maxCards: 4,
    });
    expect(qcceResponse.vaultId).toBe("quickstart-vault");
    expect(qcceResponse.ftsHits.length).toBeGreaterThanOrEqual(1);
    expect(qcceResponse.qcce.ftsMatchedDocIds).toContain(addedDocId!);
    expect(qcceResponse.qcce.cards.length).toBe(1);
    expect(qcceResponse.qcce.cards[0]?.quote).toBe("Quantum Ledger");

    // 7. kveria:doctor:run
    const doctorResponse = await api.runDoctor({
      vaultId: "quickstart-vault",
      checkHorizons: true,
      checkCharCutoffs: true,
    });
    expect(doctorResponse.ok).toBe(true);
    expect(doctorResponse.sqliteIntegrity.ok).toBe(true);
    expect(doctorResponse.kvcsDoctor.ok).toBe(true);

    // 8. kveria:vault:relocateSource preserves .bak backup of previous manifest.
    const nextNotesDir = join(tempDir, "relocated-notes");
    mkdirSync(nextNotesDir, { recursive: true });
    const relocated = await api.relocateVaultSource({
      vaultIdOrPath: "quickstart-vault",
      sourceRefId: "primary-notes",
      nextRootUri: nextNotesDir,
    });
    expect(relocated.manifest.sources[0]?.rootUri).toBe(nextNotesDir);
    expect(existsSync(relocated.backupPath)).toBe(true);
    const backupManifest = JSON.parse(
      readFileSync(relocated.backupPath, "utf8"),
    ) as { sources: Array<{ rootUri: string }> };
    expect(backupManifest.sources[0]?.rootUri).toBe(
      "$KVERIA_VAULT_PATH/quickstart",
    );

    // 9. kveria:plugin:installLocal packs and installs a real .kvpkg bundle.
    const pluginManifestJson = JSON.stringify({
      id: "org.kveria.test-plugin",
      name: "Test Desktop Plugin",
      version: "0.1.0",
      kind: "ingestor",
      runtime: "js-utility",
      entryPoint: "dist/index.js",
      minKveriaVersion: "0.0.1",
      license: "Apache-2.0",
      capabilities: ["vault:read"],
    });
    const packed = packKvpkgFromEntries(
      [
        {
          path: "manifest.json",
          data: TEXT_ENCODER.encode(pluginManifestJson),
        },
        {
          path: "dist/index.js",
          data: TEXT_ENCODER.encode("export const pluginReady = true;\n"),
        },
      ],
      { validateManifest: validatePluginManifest },
    );

    const bundleFile = join(tempDir, "test-plugin.kvpkg");
    writeFileSync(bundleFile, packed.bundleBytes);

    const installed = await api.installLocalPlugin({
      bundlePath: bundleFile,
      expectedBundleSha256: packed.bundleSha256,
    });
    expect(installed.lockRecord.id).toBe("org.kveria.test-plugin");
    expect(installed.lockRecord.version).toBe("0.1.0");
    expect(installed.lockRecord.bundleSha256).toBe(packed.bundleSha256);
    expect(existsSync(installed.lockFilePath)).toBe(true);
    expect(existsSync(join(installed.installDir, "dist", "index.js"))).toBe(
      true,
    );

    unregister();
    host.dispose();
  });

  test("rejects malformed payloads, prototype pollution, vault scope violations, and corrupt bundles without staging leftovers", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({ env });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    // Prototype pollution payloads via JSON.parse("__proto__") and literal __proto__ mutation.
    const pollutedJsonPayload = JSON.parse(
      '{"__proto__":{"polluted":true},"vaultId":"quickstart-vault","question":"hello"}',
    ) as unknown;
    await expectProtocolError(
      ipcRenderer.invoke(IPC_CHANNELS.qcceQuery, pollutedJsonPayload),
      "PROTOTYPE_POLLUTION_REJECTED",
    );

    await expectProtocolError(
      ipcRenderer.invoke(IPC_CHANNELS.pathsResolve, {
        constructor: { prototype: { pwned: true } },
      }),
      "PROTOTYPE_POLLUTION_REJECTED",
    );

    const literalProtoMutated = { ["__proto__"]: { polluted: true } };
    await expectProtocolError(
      ipcRenderer.invoke(IPC_CHANNELS.vaultOpen, literalProtoMutated),
      "PROTOTYPE_POLLUTION_REJECTED",
    );

    // Schema validation failures across channels.
    await expectProtocolError(
      api.queryQcce({
        vaultId: "quickstart-vault",
        question: "   ",
      }),
      "INVALID_PAYLOAD",
    );

    await expectProtocolError(
      api.queryQcce({
        vaultId: "quickstart-vault",
        question: "valid",
        maxRevealOrdinal: -1,
      }),
      "INVALID_PAYLOAD",
    );

    await expectProtocolError(
      api.queryQcce({
        vaultId: "quickstart-vault",
        question: "valid",
        maxCards: 0,
      }),
      "INVALID_PAYLOAD",
    );

    await expectProtocolError(
      api.reconcileVault({ vaultId: "../escape" }),
      "INVALID_IDENTIFIER",
    );

    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: join(tempDir, "not-kvpkg.zip") }),
      "INVALID_PAYLOAD",
    );

    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: `${tempDir}/evil.kvpkg\0` }),
      "INVALID_PAYLOAD",
    );

    // VAULT_NOT_FOUND when no active vault is open and vault manifest is missing.
    await expectProtocolError(
      api.reconcileVault({ vaultId: "missing-vault" }),
      "VAULT_NOT_FOUND",
    );

    // Create two vaults, open vault-a, and verify vault-b triggers VAULT_SCOPE_VIOLATION.
    const vaultB = createQuickstartVaultManifest(
      "Vault Beta",
      join(tempDir, "beta-notes"),
      "2026-12-09T12:00:00.000Z",
    );
    host.store.saveVaultManifest(vaultB);

    await api.createQuickstartVault({
      name: "Vault Alpha",
      rootUri: join(tempDir, "alpha-notes"),
      createdAt: "2026-12-09T12:00:00.000Z",
    });
    expect(host.activeVaultManifest?.id).toBe("vault-alpha");

    await expectProtocolError(
      api.reconcileVault({ vaultId: "vault-beta" }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.queryQcce({ vaultId: "vault-beta", question: "test" }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.runDoctor({ vaultId: "vault-beta" }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.relocateVaultSource({
        vaultIdOrPath: "vault-beta",
        sourceRefId: "primary-notes",
        nextRootUri: join(tempDir, "elsewhere"),
      }),
      "VAULT_SCOPE_VIOLATION",
    );

    // Corrupt .kvpkg bundle leaves zero staging directories in pluginsDir.
    const corruptBundle = join(tempDir, "corrupt.kvpkg");
    writeFileSync(
      corruptBundle,
      new Uint8Array([0x1f, 0x8b, 0x00, 0xff, 0xaa]),
    );
    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: corruptBundle }),
      "PLUGIN_BUNDLE_INVALID",
    );

    const pluginsDir = host.store.resolvePaths().pluginsDir;
    if (existsSync(pluginsDir)) {
      const leftover = readdirSync(pluginsDir).filter((name) =>
        name.startsWith(".staging-"),
      );
      expect(leftover).toEqual([]);
    }

    // Forged external manifest carrying activeVaultManifest.id must be rejected on relocateSource.
    const forgedManifestPath = join(tempDir, "forged-alpha.vault.jsonc");
    const forgedManifest = createQuickstartVaultManifest(
      "Vault Alpha",
      join(tempDir, "forged-notes"),
      "2026-12-09T12:00:00.000Z",
    );
    host.store.saveVaultManifest(forgedManifest, forgedManifestPath);
    await expectProtocolError(
      api.relocateVaultSource({
        vaultIdOrPath: forgedManifestPath,
        sourceRefId: "primary-notes",
        nextRootUri: join(tempDir, "hijacked"),
      }),
      "VAULT_SCOPE_VIOLATION",
    );

    // Relative, non-jsonc, and '..' traversal rejections on vaultIdOrPath and bundlePath.
    await expectProtocolError(
      api.openVault({ vaultIdOrPath: "../secret.vault.jsonc" }),
      "INVALID_IDENTIFIER",
    );
    await expectProtocolError(
      api.openVault({ vaultIdOrPath: "relative/vault.vault.jsonc" }),
      "INVALID_IDENTIFIER",
    );
    await expectProtocolError(
      api.openVault({ vaultIdOrPath: join(tempDir, "not-manifest.txt") }),
      "INVALID_IDENTIFIER",
    );
    await expectProtocolError(
      api.relocateVaultSource({
        vaultIdOrPath: `${tempDir}/../evil.vault.jsonc`,
        sourceRefId: "primary-notes",
        nextRootUri: join(tempDir, "elsewhere"),
      }),
      "INVALID_IDENTIFIER",
    );
    expect(() =>
      host.store.resolveVaultManifestPath("../secret.vault.jsonc"),
    ).toThrow();
    expect(() =>
      host.store.resolveVaultManifestPath(`${tempDir}/../a.vault.jsonc`),
    ).toThrow();

    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: "relative/plugin.kvpkg" }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: "../plugin.kvpkg" }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.installLocalPlugin({
        bundlePath: `${tempDir}/../traversal.kvpkg`,
      }),
      "INVALID_PAYLOAD",
    );

    // Symlink and oversized .kvpkg rejection before reading into memory.
    const symlinkBundle = join(tempDir, "symlink.kvpkg");
    symlinkSync(corruptBundle, symlinkBundle);
    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: symlinkBundle }),
      "PLUGIN_BUNDLE_INVALID",
    );

    const oversizedBundle = join(tempDir, "oversized.kvpkg");
    writeFileSync(oversizedBundle, new Uint8Array([0x1f, 0x8b]));
    truncateSync(oversizedBundle, SIDECAR_KVPKG_MAX_BYTES + 1);
    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: oversizedBundle }),
      "PLUGIN_BUNDLE_INVALID",
    );

    // Cyclic object graph rejection without infinite recursion.
    const cyclicPayload: Record<string, unknown> = {
      vaultId: "vault-alpha",
      question: "cyclic",
    };
    cyclicPayload.self = cyclicPayload;
    await expectProtocolError(
      ipcRenderer.invoke(IPC_CHANNELS.qcceQuery, cyclicPayload),
      "INVALID_PAYLOAD",
    );

    host.dispose();
  });

  test("launchElectronApp enforces sandbox flags, attaches CSP headers, and registers IPC via dynamic importer", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const registeredChannels: string[] = [];
    const unregisteredChannels: string[] = [];
    let loadedFile = "";
    let capturedResponseHeaders: Record<string, string[]> | undefined;
    let willQuitListener: (() => void) | undefined;

    class MockBrowserWindow {
      readonly options: { readonly webPreferences: Record<string, unknown> };
      constructor(opts: { readonly webPreferences: Record<string, unknown> }) {
        this.options = opts;
      }
      loadFile(filePath: string): Promise<void> {
        loadedFile = filePath;
        return Promise.resolve();
      }
      loadURL(): Promise<void> {
        return Promise.resolve();
      }
    }

    const mockElectron: ElectronModuleLike = {
      app: {
        whenReady: () => Promise.resolve(),
        on() {},
        once(event, listener) {
          if (event === "will-quit") {
            willQuitListener = listener;
          }
        },
        quit() {},
      },
      BrowserWindow: MockBrowserWindow,
      ipcMain: {
        handle(channel) {
          registeredChannels.push(channel);
        },
        removeHandler(channel) {
          unregisteredChannels.push(channel);
        },
      },
      session: {
        defaultSession: {
          webRequest: {
            onHeadersReceived(listener) {
              listener(
                {
                  responseHeaders: {
                    "content-security-policy": [
                      "default-src * 'unsafe-inline'",
                    ],
                    "X-Custom": ["1"],
                  },
                },
                (res) => {
                  capturedResponseHeaders = res.responseHeaders;
                },
              );
            },
          },
        },
      },
    };

    let sandboxError: unknown;
    try {
      await launchElectronApp({
        hostOptions: { env },
        webPreferences: {
          ...ELECTRON_SANDBOX_WEB_PREFERENCES,
          nodeIntegration: true,
        },
        electronImporter: () => Promise.resolve(mockElectron),
      });
    } catch (error: unknown) {
      sandboxError = error;
    }
    expect(sandboxError).toBeInstanceOf(Error);
    expect((sandboxError as Error).message).toMatch(/nodeIntegration/);

    const launched = await launchElectronApp({
      hostOptions: { env },
      preloadPath: "/virtual/preload.js",
      rendererEntryPath: "/virtual/index.html",
      electronImporter: () => Promise.resolve(mockElectron),
    });

    expect(registeredChannels.sort()).toEqual(
      Object.values(IPC_CHANNELS).sort(),
    );
    expect(loadedFile).toBe("/virtual/index.html");
    expect(
      capturedResponseHeaders?.["content-security-policy"],
    ).toBeUndefined();
    expect(capturedResponseHeaders?.["Content-Security-Policy"]).toEqual([
      DEFAULT_DESKTOP_CSP,
    ]);
    expect(capturedResponseHeaders?.["X-Custom"]).toEqual(["1"]);
    expect(launched.host.store.isFirstLaunch()).toBe(true);

    willQuitListener?.();
    expect(unregisteredChannels.sort()).toEqual(
      Object.values(IPC_CHANNELS).sort(),
    );
    launched.unregister();
  });

  test("launchElectronApp registers the plugin asset scheme and preserves its scheme-specific CSP headers", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const handledProtocols: string[] = [];
    const unhandledProtocols: string[] = [];
    let headersListener:
      | ((
          details: {
            readonly responseHeaders?: Record<string, string[]>;
            readonly url?: string;
          },
          callback: (response: {
            readonly responseHeaders?: Record<string, string[]>;
          }) => void,
        ) => void)
      | undefined;

    class MockBrowserWindow {
      loadFile(): Promise<void> {
        return Promise.resolve();
      }
      loadURL(): Promise<void> {
        return Promise.resolve();
      }
    }

    const mockElectron: ElectronModuleLike = {
      app: {
        whenReady: () => Promise.resolve(),
        on() {},
        once() {},
        quit() {},
      },
      BrowserWindow: MockBrowserWindow,
      ipcMain: {
        handle() {},
        removeHandler() {},
      },
      protocol: {
        handle(scheme) {
          handledProtocols.push(scheme);
        },
        unhandle(scheme) {
          unhandledProtocols.push(scheme);
        },
        registerSchemesAsPrivileged() {},
      },
      session: {
        defaultSession: {
          webRequest: {
            onHeadersReceived(listener) {
              headersListener = listener;
            },
          },
        },
      },
    };

    const launched = await launchElectronApp({
      hostOptions: { env },
      rendererEntryPath: "/virtual/index.html",
      electronImporter: () => Promise.resolve(mockElectron),
    });
    expect(handledProtocols.sort()).toEqual(
      [KVERIA_MEDIA_SCHEME, KVERIA_PLUGIN_ASSET_SCHEME].sort(),
    );

    const pluginAssetCsp =
      "default-src 'none'; script-src kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/1/";
    let pluginAssetResult: Record<string, string[]> | undefined;
    headersListener?.(
      {
        url: "kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/1/ui/renderer.html",
        responseHeaders: {
          "content-security-policy": [pluginAssetCsp],
          "Content-Type": ["text/html; charset=utf-8"],
        },
      },
      (response) => {
        pluginAssetResult = response.responseHeaders;
      },
    );
    expect(pluginAssetResult?.["content-security-policy"]).toEqual([
      pluginAssetCsp,
    ]);
    expect(pluginAssetResult?.["Content-Type"]).toEqual([
      "text/html; charset=utf-8",
    ]);

    let appResult: Record<string, string[]> | undefined;
    headersListener?.(
      {
        url: "app://kveria/index.html",
        responseHeaders: {
          "content-security-policy": ["default-src * 'unsafe-inline'"],
        },
      },
      (response) => {
        appResult = response.responseHeaders;
      },
    );
    expect(appResult?.["Content-Security-Policy"]).toEqual([
      DEFAULT_DESKTOP_CSP,
    ]);

    launched.unregister();
    expect(unhandledProtocols.sort()).toEqual(
      [KVERIA_MEDIA_SCHEME, KVERIA_PLUGIN_ASSET_SCHEME].sort(),
    );
  });

  test("reconcileVault performs single-pass rootUri env expansion without partial prefix or nested re-expansion", async () => {
    const tempDir = makeTempDir();
    const literalHomeDir = join(tempDir, "$HOME");
    const env = {
      ...makeIsolatedEnv(tempDir),
      KVERIA_VAULT_PATH: literalHomeDir,
    };
    const host = createKveriaMainHost({ env });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    const vaultDir = join(literalHomeDir, "notes");
    mkdirSync(vaultDir, { recursive: true });
    writeFileSync(join(vaultDir, "safe.md"), "# Safe Expansion\n", "utf8");

    const customManifest = {
      ...createQuickstartVaultManifest(
        "Token Vault",
        "$KVERIA_VAULT_PATH/notes",
        "2026-12-09T12:00:00.000Z",
      ),
      sources: [
        {
          id: "primary-notes",
          label: "Primary",
          rootUri: "$KVERIA_VAULT_PATH/notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
        {
          id: "extra-token",
          label: "Unexpanded Extra Token",
          rootUri: "$KVERIA_VAULT_PATH_EXTRA/notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ],
    };
    host.store.saveVaultManifest(customManifest);
    await api.openVault({ vaultIdOrPath: customManifest.id });

    const result = await api.reconcileVault({ vaultId: customManifest.id });
    expect(result.summary.addedCount).toBe(1);
    expect(result.offlineSourceIds).toEqual(["extra-token"]);

    host.dispose();
  });

  test("profile schema customization, normalization, and conflict-checked profile:get / profile:update", async () => {
    const legacy = normalizeProfileConfig({
      schemaVersion: 1,
      id: "default",
      locale: "zh-CN",
      theme: "light",
      vimPreviewEnabled: true,
      recentVaultIds: ["v1"],
      providers: [],
      keymapOverrides: {},
    });
    expect(legacy.appearance).toEqual(DEFAULT_PROFILE_APPEARANCE);
    expect(legacy.editorBehavior).toEqual(DEFAULT_PROFILE_EDITOR_BEHAVIOR);
    expect(legacy.hardwareAcceleration).toBe(true);
    expect(legacy.airGapped).toBe(false);

    const defProfile = createDefaultProfile({ locale: "en", theme: "dark" });
    expect(defProfile.appearance?.accentSeed).toBe("indigo");
    expect(defProfile.hardwareAcceleration).toBe(true);

    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({ env });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    const beforeOnboarding = await api.getProfile();
    expect(beforeOnboarding.isFirstLaunch).toBe(true);
    expect(beforeOnboarding.profile).toBeNull();

    await api.completeOnboarding({
      locale: "en",
      theme: "dark",
      createQuickstart: false,
    });

    const updated = await api.updateProfile({
      appearance: {
        accentSeed: "emerald",
        uiFontFamily: "IBM Plex Sans, sans-serif",
        uiFontSizePx: 15,
        editorFontSizePx: 16,
        editorLineHeight: 1.75,
        density: "compact",
        readableLineWidth: "wide",
        cornerStyle: "pill",
        graph: {
          styles: {
            roles: { "node.document": "#123456" },
            node: { l0Size: 16 },
          },
          physics: { preset: "compact" },
        },
        canvas: {
          gridSize: 32,
          ink: { brushes: { pen: { sizePx: 3 } } },
        },
      },
      editorBehavior: {
        showLineNumbers: true,
        tabSize: 4,
        defaultViewMode: "source",
      },
      hardwareAcceleration: false,
      airGapped: true,
      keymapOverrides: {
        "workbench.quickOpen": "Mod+O",
      },
    });

    expect(updated.profile.appearance?.accentSeed).toBe("emerald");
    expect(updated.profile.appearance?.density).toBe("compact");
    expect(
      updated.profile.appearance?.graph?.styles?.roles?.["node.document"],
    ).toBe("#123456");
    expect(updated.profile.appearance?.graph?.physics?.preset).toBe("compact");
    expect(updated.profile.appearance?.canvas?.gridSize).toBe(32);
    expect(updated.profile.appearance?.canvas?.ink?.brushes?.pen?.sizePx).toBe(
      3,
    );
    expect(updated.profile.editorBehavior?.tabSize).toBe(4);
    expect(updated.profile.hardwareAcceleration).toBe(false);
    expect(updated.profile.airGapped).toBe(true);
    expect(updated.profile.keymapOverrides["workbench.quickOpen"]).toBe(
      "Mod+O",
    );

    // Sparse graph/canvas updates merge deeply and persist across profile:get.
    const mergedUpdate = await api.updateProfile({
      appearance: {
        graph: {
          styles: { roles: { "node.tag": "#abcdef" } },
          background: { pattern: "grid", showAstrolabe: true },
        },
        canvas: { defaultNodeSize: 64 },
      },
    });
    expect(
      mergedUpdate.profile.appearance?.graph?.styles?.roles?.["node.document"],
    ).toBe("#123456");
    expect(
      mergedUpdate.profile.appearance?.graph?.styles?.roles?.["node.tag"],
    ).toBe("#abcdef");
    expect(mergedUpdate.profile.appearance?.graph?.styles?.node?.l0Size).toBe(
      16,
    );
    expect(mergedUpdate.profile.appearance?.graph?.physics?.preset).toBe(
      "compact",
    );
    expect(mergedUpdate.profile.appearance?.graph?.background?.pattern).toBe(
      "grid",
    );
    expect(mergedUpdate.profile.appearance?.canvas?.gridSize).toBe(32);
    expect(mergedUpdate.profile.appearance?.canvas?.defaultNodeSize).toBe(64);

    // Unsafe CSS/expressions and out-of-range values fail closed at IPC.
    await expectProtocolError(
      api.updateProfile({
        appearance: {
          graph: {
            styles: { roles: { "node.document": "url(https://evil.test)" } },
          },
        },
      }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.updateProfile({
        appearance: { graph: { physics: { repulsion: 999999 } } },
      }),
      "INVALID_PAYLOAD",
    );

    const fetched = await api.getProfile();
    expect(fetched.profile?.appearance?.accentSeed).toBe("emerald");
    expect(
      fetched.profile?.appearance?.graph?.styles?.roles?.["node.document"],
    ).toBe("#123456");
    expect(fetched.profile?.appearance?.graph?.background?.showAstrolabe).toBe(
      true,
    );
    expect(fetched.profile?.appearance?.canvas?.defaultNodeSize).toBe(64);
    expect(fetched.keybindings?.overrides["workbench.quickOpen"]).toBe("Mod+O");

    // Colliding keybinding override must be rejected without corrupting saved keybindings.
    await expectProtocolError(
      api.updateProfile({
        keymapOverrides: {
          "workbench.quickOpen": "Mod+Shift+P",
        },
      }),
      "KEYBINDING_CONFLICT",
    );
    const afterReject = await api.getProfile();
    expect(afterReject.profile?.keymapOverrides["workbench.quickOpen"]).toBe(
      "Mod+O",
    );
  });

  test("GPU acceleration is enabled by default with Linux/Wayland switches and explicit opt-out", async () => {
    const linuxWaylandCfg = resolveGpuAccelerationConfig(
      { WAYLAND_DISPLAY: "wayland-0" },
      undefined,
      "linux",
    );
    expect(linuxWaylandCfg.hardwareAccelerationEnabled).toBe(true);
    expect(linuxWaylandCfg.optOutReason).toBe("none");
    expect(linuxWaylandCfg.waylandDetected).toBe(true);
    expect(linuxWaylandCfg.switches).toEqual([
      { name: "enable-gpu-rasterization" },
      { name: "enable-zero-copy" },
      { name: "ozone-platform-hint", value: "auto" },
      {
        name: "enable-features",
        value: "UseOzonePlatform,WaylandWindowDecorations",
      },
    ]);

    const envDisabled = resolveGpuAccelerationConfig(
      {
        KVERIA_DISABLE_HARDWARE_ACCELERATION: "1",
        WAYLAND_DISPLAY: "wayland-0",
      },
      true,
      "linux",
    );
    expect(envDisabled.hardwareAccelerationEnabled).toBe(false);
    expect(envDisabled.optOutReason).toBe("env");
    expect(envDisabled.switches).toEqual([]);

    const profileDisabled = resolveGpuAccelerationConfig({}, false, "linux");
    expect(profileDisabled.hardwareAccelerationEnabled).toBe(false);
    expect(profileDisabled.optOutReason).toBe("profile");

    const callOrder: string[] = [];
    const appended: Array<[string, string | undefined]> = [];
    let disableCalled = false;

    const switchesApplied = applyElectronHardwareAccelerationSwitches(
      {
        commandLine: {
          appendSwitch(name, value) {
            callOrder.push(`switch:${name}`);
            appended.push([name, value]);
          },
        },
        disableHardwareAcceleration() {
          disableCalled = true;
        },
      },
      linuxWaylandCfg,
    );
    expect(disableCalled).toBe(false);
    expect(appended).toHaveLength(4);
    expect(switchesApplied).toContain("enable-gpu-rasterization");

    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const mockElectron: ElectronModuleLike = {
      app: {
        commandLine: {
          appendSwitch(name, value) {
            callOrder.push(`launch-switch:${name}=${value ?? ""}`);
          },
        },
        disableHardwareAcceleration() {
          disableCalled = true;
        },
        getGPUFeatureStatus() {
          return {
            gpu_compositing: "enabled",
            webgl: "enabled",
            video_decode: "enabled",
            vulkan: "disabled_off",
          };
        },
        whenReady() {
          callOrder.push("whenReady");
          return Promise.resolve();
        },
        on() {},
        quit() {},
      },
      BrowserWindow: class {
        loadFile() {
          return Promise.resolve();
        }
        loadURL() {
          return Promise.resolve();
        }
      },
      ipcMain,
    };

    const launched = await launchElectronApp({
      hostOptions: { env },
      gpuConfig: linuxWaylandCfg,
      electronImporter: () => Promise.resolve(mockElectron),
    });
    expect(disableCalled).toBe(false);
    const firstSwitchIdx = callOrder.findIndex((item) =>
      item.startsWith("launch-switch:"),
    );
    const readyIdx = callOrder.indexOf("whenReady");
    expect(firstSwitchIdx).toBeGreaterThanOrEqual(0);
    expect(firstSwitchIdx).toBeLessThan(readyIdx);

    const api = createKveriaPreloadApi(ipcRenderer);
    const gpuStatus = await api.getGpuStatus();
    expect(gpuStatus.hardwareAccelerationEnabled).toBe(true);
    expect(gpuStatus.compositing).toBe("enabled");
    expect(gpuStatus.webgl).toBe("enabled");
    expect(gpuStatus.switchesApplied).toContain("enable-gpu-rasterization");
    launched.unregister();
  });

  test("dialog:openPath handles unavailable dialog and forwards open modes cleanly", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const headlessHost = createKveriaMainHost({ env });
    const headlessPair = createInMemoryIpcPair();
    registerIpcHandlers(headlessPair.ipcMain, headlessHost);
    const headlessApi = createKveriaPreloadApi(headlessPair.ipcRenderer);

    await expectProtocolError(
      headlessApi.openDialogPath({ mode: "open-folder" }),
      "DIALOG_UNAVAILABLE",
    );

    const capturedOptions: Array<Record<string, unknown>> = [];
    const dialogHost = createKveriaMainHost({
      env,
      dialog: {
        showOpenDialog(options) {
          capturedOptions.push({ ...options });
          return Promise.resolve({
            canceled: false,
            filePaths: [join(tempDir, "picked-vault.vault.jsonc")],
          });
        },
      },
    });
    const dialogPair = createInMemoryIpcPair();
    registerIpcHandlers(dialogPair.ipcMain, dialogHost);
    const dialogApi = createKveriaPreloadApi(dialogPair.ipcRenderer);

    const res = await dialogApi.openDialogPath({
      mode: "open-vault",
      title: "Select Vault Manifest",
      defaultPath: tempDir,
    });
    expect(res.canceled).toBe(false);
    expect(res.filePaths).toEqual([join(tempDir, "picked-vault.vault.jsonc")]);
    expect(capturedOptions[0]?.properties).toEqual(["openFile"]);
    expect(capturedOptions[0]?.filters).toEqual([
      { name: "Kveria Vault Manifest", extensions: ["jsonc"] },
    ]);

    await expectProtocolError(
      dialogApi.openDialogPath({
        mode: "open-folder",
        defaultPath: `${tempDir}/../escape`,
      }),
      "INVALID_PAYLOAD",
    );
  });

  test("quickstart disk seeding, createVault, scanTree, note CRUD, and Vault confinement guards", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-10T08:00:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    // 1. completeOnboarding({ createQuickstart: true }) seeds starter notes & reconciles immediately.
    const onboarding = await api.completeOnboarding({
      locale: "en",
      theme: "dark",
      createQuickstart: true,
      createdAt: "2026-12-10T08:00:00.000Z",
    });
    expect(onboarding.quickstartVault?.id).toBe("quickstart-vault");
    const quickstartRoot = join(
      onboarding.paths.defaultVaultsDir,
      "quickstart",
    );
    expect(
      existsSync(join(quickstartRoot, "notes", "quickstart-note.md")),
    ).toBe(true);
    expect(
      existsSync(join(quickstartRoot, "notes", "k5-offsets-spec.md")),
    ).toBe(true);

    const doctorOk = await api.runDoctor({
      vaultId: "quickstart-vault",
      checkHorizons: true,
      checkCharCutoffs: true,
    });
    expect(doctorOk.ok).toBe(true);

    const quickstartQuery = await api.queryQcce({
      vaultId: "quickstart-vault",
      question: "quoteSha256",
    });
    expect(quickstartQuery.ftsHits.length).toBeGreaterThanOrEqual(1);

    // 2. createVault creates a new local vault + welcome note + ignores .git/symlinks in scanTree.
    const customVaultDir = join(tempDir, "research-vault-dir");
    const created = await api.createVault({
      name: "Research Vault",
      rootPath: customVaultDir,
      initialNoteName: "index",
      initialNoteContent: "# Research Index\n\nInitial note.\n",
      createdAt: "2026-12-10T08:00:00.000Z",
    });
    expect(created.manifest.id).toBe("research-vault");
    expect(existsSync(created.initialNotePath)).toBe(true);
    expect(created.reconcile.summary.addedCount).toBe(1);

    mkdirSync(join(customVaultDir, ".git"), { recursive: true });
    writeFileSync(join(customVaultDir, ".git", "HEAD"), "ref: main\n", "utf8");
    const outsideSecret = join(tempDir, "outside-secret.md");
    writeFileSync(outsideSecret, "# Secret Outside Vault\n", "utf8");
    symlinkSync(outsideSecret, join(customVaultDir, "escape-link.md"));

    const folderRes = await api.createFolder({
      folderName: "papers",
    });
    expect(folderRes.relativePath).toBe("papers");

    const noteRes = await api.createNote({
      parentDir: folderRes.folderPath,
      fileName: "doyle-tms",
      content: "# Doyle TMS\n\nNon-monotonic justifications.\n",
    });
    expect(noteRes.relativePath).toBe("papers/doyle-tms.md");

    // Refuses overwrite unless overwrite: true.
    await expectProtocolError(
      api.createNote({
        parentDir: folderRes.folderPath,
        fileName: "doyle-tms.md",
        content: "overwrite attempt",
      }),
      "FILE_EXISTS",
    );

    const tree = await api.scanVaultTree();
    expect(tree.vaultId).toBe("research-vault");
    const rootChildren = tree.nodes[0]?.children ?? [];
    expect(rootChildren.some((n) => n.name === ".git")).toBe(false);
    expect(rootChildren.some((n) => n.name === "escape-link.md")).toBe(false);
    expect(rootChildren.some((n) => n.name === "papers")).toBe(true);

    const readBack = await api.readNote({ filePath: noteRes.filePath });
    expect(readBack.content).toContain("Non-monotonic justifications");

    const saved = await api.saveNote({
      filePath: noteRes.filePath,
      content: "# Doyle TMS\n\nUpdated with grounded K-5 offsets.\n",
    });
    expect(saved.reconciled).toBe(true);
    // Zero .bak or .tmp clutter inside user Markdown folder.
    const papersEntries = readdirSync(folderRes.folderPath);
    expect(papersEntries).toEqual(["doyle-tms.md"]);

    const updatedRead = await api.readNote({ filePath: noteRes.filePath });
    expect(updatedRead.content).toContain("Updated with grounded K-5 offsets");

    // 3. Vault scope violations on out-of-vault files, symlinks, and '..' traversal.
    await expectProtocolError(
      api.readNote({ filePath: outsideSecret }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.readNote({ filePath: join(customVaultDir, "escape-link.md") }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.readNote({ filePath: `${customVaultDir}/../outside-secret.md` }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.saveNote({ filePath: outsideSecret, content: "pwned" }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.createNote({ parentDir: tempDir, fileName: "escape.md" }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.createFolder({ parentDir: tempDir, folderName: "escape-dir" }),
      "VAULT_SCOPE_VIOLATION",
    );

    host.dispose();
  });

  test("bounds note reads and plugin viewer input with FILE_TOO_LARGE before reading bytes", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T12:00:00.000Z",
      watcherOptions: { enabled: false },
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    const created = await api.createVault({
      name: "Bounded Reads Vault",
      createdAt: "2026-12-14T12:00:00.000Z",
    });
    await api.openVault({ vaultIdOrPath: created.manifest.id });

    // Normal note reads remain intact.
    const normalNotePath = join(created.rootDir, "normal.md");
    writeFileSync(
      normalNotePath,
      "# Normal\n\nBounded read baseline.\n",
      "utf8",
    );
    const normalRead = await api.readNote({ filePath: normalNotePath });
    expect(normalRead.content).toContain("Bounded read baseline.");

    // Oversized note rejects with typed FILE_TOO_LARGE without calling fs read APIs.
    const oversizedNotePath = join(created.rootDir, "oversized.md");
    writeFileSync(oversizedNotePath, "# Oversized note\n", "utf8");
    truncateSync(oversizedNotePath, MAX_NOTE_CONTENT_BYTES + 1);
    const readFileSpy = spyOn(nodeFs, "readFileSync");
    const readSyncSpy = spyOn(nodeFs, "readSync");
    try {
      await expectProtocolError(
        api.readNote({ filePath: oversizedNotePath }),
        "FILE_TOO_LARGE",
      );
      expect(readFileSpy).not.toHaveBeenCalled();
      expect(readSyncSpy).not.toHaveBeenCalled();
    } finally {
      readFileSpy.mockRestore();
      readSyncSpy.mockRestore();
    }

    // Oversized plugin viewer input rejects before reading or base64 encoding bytes.
    const oversizedViewerPath = join(created.rootDir, "oversized.excalidraw");
    writeFileSync(oversizedViewerPath, "{}", "utf8");
    truncateSync(oversizedViewerPath, MAX_PLUGIN_VIEWER_FILE_BYTES + 1);
    const viewerReadSyncSpy = spyOn(nodeFs, "readSync");
    const viewerReadFileSpy = spyOn(nodeFs, "readFileSync");
    try {
      await expectProtocolError(
        api.renderPluginFileViewer({
          pluginId: "org.kveria.oversized-test",
          viewerId: "viewer",
          filePath: oversizedViewerPath,
        }),
        "FILE_TOO_LARGE",
      );
      expect(viewerReadSyncSpy).not.toHaveBeenCalled();
    } finally {
      viewerReadSyncSpy.mockRestore();
      viewerReadFileSpy.mockRestore();
    }

    host.dispose();
  });

  test("kveria:pty:setApproval fails closed at startup and unlocks/locks pty:open interactively", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const writes: string[] = [];
    const host = createKveriaMainHost({
      env,
      ptyOptions: {
        defaultCwd: tempDir,
        allowedCwds: [tempDir],
        ptyFactory(_command, _args, opts) {
          return {
            pid: 99123,
            cols: opts.cols,
            rows: opts.rows,
            onData() {},
            onExit() {},
            write(data) {
              writes.push(data);
            },
            resize() {},
            kill() {},
          };
        },
      },
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    expect(host.interactivePtyApproved).toBe(false);
    await expectProtocolError(
      api.openPty({ command: "sh", cwd: tempDir }),
      "PTY_CAPABILITY_DENIED",
    );

    const granted = await api.setPtyApproval({ approved: true });
    expect(granted.approved).toBe(true);
    expect(host.interactivePtyApproved).toBe(true);

    const session = await api.openPty({ command: "sh", cwd: tempDir });
    expect(session.pid).toBe(99123);
    await api.writePty({ sessionId: session.sessionId, data: "pwd\n" });
    expect(writes).toEqual(["pwd\n"]);

    const revoked = await api.setPtyApproval({ approved: false });
    expect(revoked.approved).toBe(false);
    await expectProtocolError(
      api.openPty({ command: "sh", cwd: tempDir }),
      "PTY_CAPABILITY_DENIED",
    );

    await api.closePty({ sessionId: session.sessionId });
    host.dispose();
  });

  test("kveria:window:popoutPanel spawns sandboxed floating BrowserWindow and profile:update validates workspaceWm", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);

    // 1. Headless host without floatingWindowFactory falls back gracefully to nativeWindowed: false.
    const headlessHost = createKveriaMainHost({ env });
    const headlessPair = createInMemoryIpcPair();
    registerIpcHandlers(headlessPair.ipcMain, headlessHost);
    const headlessApi = createKveriaPreloadApi(headlessPair.ipcRenderer);

    const headlessPopout = await headlessApi.popoutPanel({
      panel: "notes",
      title: "Detached Note",
      notePath: "notes/quickstart-note.md",
    });
    expect(headlessPopout.nativeWindowed).toBe(false);
    expect(headlessPopout.windowId).toMatch(/^kveria-float-/);

    // Rejects unsupported panel kinds, traversal notePaths, C0 control chars, and out-of-range dimensions.
    await expectProtocolError(
      headlessApi.popoutPanel({
        panel: "invalid" as unknown as "notes",
        title: "Bad",
      }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      headlessApi.popoutPanel({
        panel: "notes",
        title: "Bad\x07Title",
      }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      headlessApi.popoutPanel({
        panel: "notes",
        title: "Bad\nNewline",
      }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      headlessApi.popoutPanel({
        panel: "notes",
        title: "Traversal",
        notePath: "../../etc/passwd",
      }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      headlessApi.popoutPanel({
        panel: "notes",
        title: "Tiny",
        width: 120,
      }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      headlessApi.dockBackPanel({
        windowId: "../bad",
        panel: "notes",
        title: "Bad Id",
      }),
      "INVALID_IDENTIFIER",
    );

    // Profile update persists workspaceWm and rejects invalid modKey.
    const updatedProfile = await headlessApi.updateProfile({
      workspaceWm: { modKey: "Meta", enableDragToDock: false },
    });
    expect(updatedProfile.profile.workspaceWm).toEqual({
      modKey: "Meta",
      enableDragToDock: false,
    });
    await expectProtocolError(
      headlessApi.updateProfile({
        workspaceWm: {
          modKey: "Ctrl" as unknown as "Alt",
        },
      }),
      "INVALID_PAYLOAD",
    );

    // 2. Real launchElectronApp host spawns a sandboxed floating BrowserWindow with ?floating=1&panel=...
    const spawnedWindows: Array<{
      readonly options: {
        readonly width?: number;
        readonly height?: number;
        readonly show?: boolean;
        readonly webPreferences: Record<string, unknown>;
      };
      readonly loadedUrls: string[];
    }> = [];
    const pushedEvents: Array<{
      readonly channel: string;
      readonly payload: unknown;
    }> = [];
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair(
      "http://127.0.0.1:4179/index.html",
    );
    const mockElectron: ElectronModuleLike = {
      app: {
        whenReady: () => Promise.resolve(),
        on() {},
        quit() {},
      },
      BrowserWindow: class {
        readonly loadedUrls: string[] = [];
        readonly webContents = {
          send(channel: string, payload?: unknown) {
            pushedEvents.push({ channel, payload });
          },
          isDestroyed: () => false,
        };
        constructor(options: {
          readonly width?: number;
          readonly height?: number;
          readonly show?: boolean;
          readonly webPreferences: Record<string, unknown>;
        }) {
          spawnedWindows.push({
            options,
            loadedUrls: this.loadedUrls,
          });
        }
        loadFile() {
          return Promise.resolve();
        }
        loadURL(url: string) {
          this.loadedUrls.push(url);
          return Promise.resolve();
        }
      },
      ipcMain,
    };

    const launched = await launchElectronApp({
      hostOptions: { env },
      preloadPath: join(tempDir, "preload.cjs"),
      rendererUrl: "http://127.0.0.1:4179/index.html",
      electronImporter: () => Promise.resolve(mockElectron),
    });

    const nativeApi = createKveriaPreloadApi(ipcRenderer);
    const nativePopout = await nativeApi.popoutPanel({
      panel: "evidence",
      title: "QCCE Evidence",
      notePath: "notes/k5-offsets-spec.md",
      width: 820,
      height: 600,
    });
    expect(nativePopout.nativeWindowed).toBe(true);
    expect(spawnedWindows).toHaveLength(2);
    const popupWindow = spawnedWindows[1]!;
    const popupWebPrefs = popupWindow.options.webPreferences;
    expect(popupWebPrefs.contextIsolation).toBe(true);
    expect(popupWebPrefs.sandbox).toBe(true);
    expect(popupWebPrefs.nodeIntegration).toBe(false);
    expect(popupWebPrefs.preload).toBe(join(tempDir, "preload.cjs"));
    expect(popupWindow.loadedUrls[0]).toContain("floating=1");
    expect(popupWindow.loadedUrls[0]).toContain(
      `windowId=${nativePopout.windowId}`,
    );
    expect(popupWindow.loadedUrls[0]).toContain("panel=evidence");
    expect(popupWindow.loadedUrls[0]).toContain("title=QCCE+Evidence");
    expect(popupWindow.loadedUrls[0]).toContain(
      "notePath=notes%2Fk5-offsets-spec.md",
    );

    // Dock-back IPC forwards structured restore event to main window's webContents.
    const dockBackRes = await nativeApi.dockBackPanel({
      windowId: nativePopout.windowId,
      panel: "evidence",
      title: "QCCE Evidence",
      notePath: "notes/k5-offsets-spec.md",
      restoreToLayout: true,
    });
    expect(dockBackRes).toEqual({
      windowId: nativePopout.windowId,
      dockedBack: true,
    });
    expect(pushedEvents).toContainEqual({
      channel: "kveria:window:panelDockedBack",
      payload: {
        windowId: nativePopout.windowId,
        panel: "evidence",
        title: "QCCE Evidence",
        notePath: "notes/k5-offsets-spec.md",
        restoreToLayout: true,
      },
    });

    const closeOnlyRes = await nativeApi.dockBackPanel({
      windowId: nativePopout.windowId,
      panel: "evidence",
      title: "QCCE Evidence",
      restoreToLayout: false,
    });
    expect(closeOnlyRes.dockedBack).toBe(true);
    expect(pushedEvents).toContainEqual({
      channel: "kveria:window:panelDockedBack",
      payload: {
        windowId: nativePopout.windowId,
        panel: "evidence",
        title: "QCCE Evidence",
        restoreToLayout: false,
      },
    });

    launched.unregister();
    headlessHost.dispose();
  });

  test("kveria:vault:grep validates protocol payloads, blocks ReDoS/traversal, and returns confined matches", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T10:00:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    // 1. Direct protocol validation guards
    expect(() => validateVaultGrepRequest({})).toThrow(IpcProtocolError);
    expect(() => validateVaultGrepRequest({ pattern: "" })).toThrow(
      IpcProtocolError,
    );
    expect(() =>
      validateVaultGrepRequest({ pattern: "a".repeat(513) }),
    ).toThrow(IpcProtocolError);
    expect(() => validateVaultGrepRequest({ pattern: "bad\u0000pat" })).toThrow(
      IpcProtocolError,
    );
    expect(() =>
      validateVaultGrepRequest({ pattern: "abc", mode: { bad: 1 } }),
    ).toThrow(IpcProtocolError);
    expect(() =>
      validateVaultGrepRequest({ pattern: "(a+)+", mode: "regex" }),
    ).toThrow(IpcProtocolError);
    expect(() =>
      validateVaultGrepRequest({ pattern: "abc", maxMatches: 2001 }),
    ).toThrow(IpcProtocolError);

    const validated = validateVaultGrepRequest({
      vaultId: "alpha-vault",
      pattern: "KVCS\\s+K-5",
      mode: "regex",
      caseSensitive: true,
      sourceId: "primary",
      maxMatches: 25,
    });
    expect(validated).toEqual({
      vaultId: "alpha-vault",
      pattern: "KVCS\\s+K-5",
      mode: "regex",
      caseSensitive: true,
      sourceId: "primary",
      maxMatches: 25,
    });

    // 2. Fails closed when no active vault is open
    await expectProtocolError(
      api.vaultGrep({ pattern: "Kveria" }),
      "VAULT_SCOPE_VIOLATION",
    );

    // 3. Create vault + note + symlink escape + sensitive .env
    const vaultRoot = join(tempDir, "grep-vault-dir");
    const created = await api.createVault({
      name: "Grep IPC Vault",
      rootPath: vaultRoot,
      initialNoteName: "welcome",
      initialNoteContent:
        "# Welcome\n中文前缀 K-5 UTF-8 grounding check.\nSecond LINE.\n",
      createdAt: "2026-12-14T10:00:00.000Z",
    });

    const outsideFile = join(tempDir, "outside-secret.md");
    writeFileSync(outsideFile, "K-5 secret outside vault\n", "utf8");
    symlinkSync(outsideFile, join(vaultRoot, "escape-link.md"));
    writeFileSync(join(vaultRoot, ".env"), "K-5_TOKEN=hidden\n", "utf8");

    // Literal case-insensitive grep
    const literalRes = await api.vaultGrep({
      vaultId: created.manifest.id,
      pattern: "k-5",
      mode: "literal",
      caseSensitive: false,
    });
    expect(literalRes.vaultId).toBe(created.manifest.id);
    expect(literalRes.searchedFiles).toBe(1);
    expect(literalRes.matches).toHaveLength(1);
    expect(literalRes.matches[0]?.relativePath).toBe("welcome.md");
    expect(literalRes.matches[0]?.line).toBe(2);
    expect(literalRes.matches[0]?.utf8ByteOffset).toBe(
      Buffer.byteLength("# Welcome\n中文前缀 ", "utf8"),
    );

    // Case-sensitive regex grep
    const regexRes = await api.vaultGrep({
      pattern: "\\bLINE\\.",
      mode: "regex",
      caseSensitive: true,
    });
    expect(regexRes.matches).toHaveLength(1);
    expect(regexRes.matches[0]?.line).toBe(3);

    // Unknown sourceId fails with SOURCE_NOT_FOUND
    await expectProtocolError(
      api.vaultGrep({ pattern: "K-5", sourceId: "nonexistent-src" }),
      "SOURCE_NOT_FOUND",
    );

    // Cross-vault scope violation fails closed
    await expectProtocolError(
      api.vaultGrep({ vaultId: "other-vault", pattern: "K-5" }),
      "VAULT_SCOPE_VIOLATION",
    );

    host.dispose();
  });

  test("Managed Vault Home ./notes, read-only SourceRef guards, context-first fallback, auto-increment, and glob warnings over IPC", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T12:00:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    // 1. Default createVault (without rootPath) provisions Managed Vault Home ./notes under $KVERIA_VAULT_PATH/<id>/notes.
    const created = await api.createVault({
      name: "Managed Home Vault",
      createdAt: "2026-12-14T12:00:00.000Z",
    });
    expect(created.manifest.id).toBe("managed-home-vault");
    expect(created.manifest.defaultTargetSourceId).toBe("notes");
    expect(created.manifest.newFilePlacement).toBe("active-folder");
    expect(created.manifest.sources[0]?.rootUri).toBe("./notes");
    expect(created.manifest.sources[0]?.access).toBe("read-write");
    const vaultsDir = host.store.resolvePaths().defaultVaultsDir;
    const expectedNotesDir = join(vaultsDir, "managed-home-vault", "notes");
    expect(created.manifestPath).toBe(
      join(vaultsDir, "managed-home-vault", "managed-home-vault.vault.jsonc"),
    );
    expect(created.rootDir).toBe(expectedNotesDir);
    expect(existsSync(join(expectedNotesDir, "welcome.md"))).toBe(true);

    // 2. Attach a read-only external library and a second writable project folder to the manifest.
    const roLibraryDir = join(tempDir, "ref-library");
    const roSubDir = join(roLibraryDir, "specs");
    const existingRoNote = join(roSubDir, "spec.md");
    const writableProjDir = join(tempDir, "project-src");
    const writableProjSub = join(writableProjDir, "chapters");
    mkdirSync(roSubDir, { recursive: true });
    mkdirSync(writableProjSub, { recursive: true });
    writeFileSync(existingRoNote, "# Immutable Spec\n", "utf8");

    const updatedManifest: VaultManifest = {
      ...created.manifest,
      sources: [
        ...created.manifest.sources,
        {
          id: "ref-library",
          label: "Reference Library",
          rootUri: roLibraryDir,
          includeGlobs: ["**/*"],
          excludeGlobs: [],
          access: "read-only",
        },
        {
          id: "project",
          label: "Project",
          rootUri: writableProjDir,
          includeGlobs: ["**/*.md"],
          excludeGlobs: ["**/private/**"],
          access: "read-write",
        },
      ],
    };
    host.store.saveVaultManifest(updatedManifest, created.manifestPath);
    await api.openVault({ vaultIdOrPath: "managed-home-vault" });

    const tree = await api.scanVaultTree();
    expect(
      tree.nodes.find((n) => n.sourceRefId === "ref-library")?.access,
    ).toBe("read-only");
    expect(tree.nodes.find((n) => n.sourceRefId === "notes")?.access).toBe(
      "read-write",
    );

    // 3. Explicit writes into read-only SourceRef fail closed with SOURCE_READ_ONLY.
    await expectProtocolError(
      api.createNote({
        sourceRefId: "ref-library",
        fileName: "blocked",
      }),
      "SOURCE_READ_ONLY",
    );
    await expectProtocolError(
      api.createNote({
        parentDir: roSubDir,
        fileName: "blocked",
      }),
      "SOURCE_READ_ONLY",
    );
    await expectProtocolError(
      api.createFolder({
        sourceRefId: "ref-library",
        folderName: "blocked-dir",
      }),
      "SOURCE_READ_ONLY",
    );
    await expectProtocolError(
      api.saveNote({
        filePath: existingRoNote,
        content: "# Tampered\n",
      }),
      "SOURCE_READ_ONLY",
    );

    // 4. Context-first activePath inside read-only source cleanly falls back to defaultTarget ./notes.
    const roFallbackNote = await api.createNote({
      activePath: existingRoNote,
      fileName: "reading-notes",
    });
    expect(roFallbackNote.sourceRefId).toBe("notes");
    expect(roFallbackNote.fellBackToDefault).toBe(true);
    expect(roFallbackNote.relativePath).toBe("reading-notes.md");

    // 5. Context-first activePath in writable folder lands there, while virtual views & always-default fall back to ./notes.
    const activeProjectNote = await api.createNote({
      activePath: writableProjSub,
      fileName: "ch1",
    });
    expect(activeProjectNote.sourceRefId).toBe("project");
    expect(activeProjectNote.relativePath).toBe("chapters/ch1.md");
    expect(activeProjectNote.fellBackToDefault).toBeUndefined();

    const clusterNote = await api.createNote({
      activePath: writableProjSub,
      viewKind: "clusters",
      fileName: "cluster-idea",
    });
    expect(clusterNote.sourceRefId).toBe("notes");
    expect(clusterNote.fellBackToDefault).toBe(true);

    const alwaysDefaultNote = await api.createNote({
      activePath: writableProjSub,
      placement: "always-default",
      fileName: "inbox-note",
    });
    expect(alwaysDefaultNote.sourceRefId).toBe("notes");
    expect(alwaysDefaultNote.fellBackToDefault).toBe(true);

    // 6. Generic file creation (.excalidraw) preserves extension and reports glob visibility warning.
    const genericCanvas = await api.createNote({
      fileName: "architecture.excalidraw",
      genericFile: true,
      content: '{"type":"excalidraw"}',
    });
    expect(genericCanvas.relativePath).toBe("architecture.excalidraw");
    expect(genericCanvas.hiddenByGlob).toBe(true);
    expect(genericCanvas.globWarning).toContain("includeGlobs");

    // 7. Auto-increment collision handling (Untitled.md -> Untitled 1.md -> Untitled 2.md) + case-collision guard.
    const u0 = await api.createNote({
      fileName: "Untitled.md",
      autoRenameOnCollision: true,
    });
    const u1 = await api.createNote({
      fileName: "Untitled.md",
      autoRenameOnCollision: true,
    });
    const u2 = await api.createNote({
      fileName: "Untitled.md",
      autoRenameOnCollision: true,
    });
    expect(u0.relativePath).toBe("Untitled.md");
    expect(u1.relativePath).toBe("Untitled 1.md");
    expect(u2.relativePath).toBe("Untitled 2.md");

    await expectProtocolError(
      api.createNote({
        fileName: "untitled.md",
      }),
      "FILE_EXISTS",
    );

    // 8. Folder collision auto-increment (Untitled -> Untitled 1) + renameVaultItem + link rewrite.
    const f0 = await api.createFolder({
      folderName: "Untitled",
      autoRenameOnCollision: true,
    });
    const f1 = await api.createFolder({
      folderName: "Untitled",
      autoRenameOnCollision: true,
    });
    expect(f0.relativePath).toBe("Untitled");
    expect(f1.relativePath).toBe("Untitled 1");

    const renamed = await api.renameVaultItem({
      itemPath: u1.filePath,
      newName: "Renamed Guide.md",
    });
    expect(renamed.relativePath).toBe("Renamed Guide.md");
    expect(existsSync(renamed.newPath)).toBe(true);
    expect(existsSync(u1.filePath)).toBe(false);

    // 9. Attach external folder with Read-Only vs Read & Write access + updateVaultSettings persistence.
    const extraRoDir = join(tempDir, "attached-ro-docs");
    mkdirSync(extraRoDir, { recursive: true });
    writeFileSync(join(extraRoDir, "spec.md"), "# Spec\n", "utf8");
    const attached = await api.attachVaultSource({
      rootUri: extraRoDir,
      access: "read-only",
      label: "Spec Library",
    });
    expect(attached.source.access).toBe("read-only");
    expect(
      attached.manifest.sources.some(
        (s) => s.id === attached.source.id && s.access === "read-only",
      ),
    ).toBe(true);

    const updatedSettings = await api.updateVaultSettings({
      newFilePlacement: "always-default",
    });
    expect(updatedSettings.manifest.newFilePlacement).toBe("always-default");

    host.dispose();
  });

  test("KVR-0088 dropped item import copies binary files collision-safely, attaches folders, rejects unsafe paths/limits, and guards sender origin", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-17T10:00:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const pathByFile = new Map<File, string>();
    const webUtils: WebUtilsLike = {
      getPathForFile(file: File): string {
        const resolved = pathByFile.get(file);
        if (resolved === undefined) {
          throw new Error("Synthetic file has no host path.");
        }
        return resolved;
      },
    };
    const api = createKveriaPreloadApi(ipcRenderer, webUtils);
    expect(api.getPathForFile({} as File)).toBeNull();
    expect(
      createKveriaPreloadApi(ipcRenderer).getPathForFile({} as File),
    ).toBeNull();

    await api.completeOnboarding({
      locale: "en",
      theme: "dark",
      createQuickstart: false,
      createdAt: "2026-12-17T10:00:00.000Z",
    });
    const vaultDir = join(tempDir, "import-vault");
    await api.createVault({
      name: "Import Vault",
      rootPath: vaultDir,
      initialNoteName: "index",
      initialNoteContent: "# Index\n",
      createdAt: "2026-12-17T10:00:00.000Z",
    });

    const sourceDir = join(tempDir, "incoming");
    mkdirSync(sourceDir, { recursive: true });
    const binaryBytes = Buffer.from([
      0x00, 0xff, 0x10, 0x42, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const binarySource = join(sourceDir, "photo.png");
    writeFileSync(binarySource, binaryBytes);
    const noteSource = join(sourceDir, "meeting-notes.md");
    writeFileSync(noteSource, "# Notes\n\nImported from drop.\n", "utf8");
    const folderSource = join(sourceDir, "reading-list");
    mkdirSync(folderSource);
    writeFileSync(join(folderSource, "book.md"), "# Book\n", "utf8");

    const fakeFile = { name: "meeting-notes.md" } as unknown as File;
    pathByFile.set(fakeFile, noteSource);
    expect(api.getPathForFile(fakeFile)).toBe(noteSource);

    // Binary bytes are preserved, target SourceRef is writable, and watcher self-write is recorded.
    const binaryRes = await api.importVaultDroppedItems({
      items: [{ path: binarySource, name: "photo.png" }],
    });
    expect(binaryRes.errors).toEqual([]);
    expect(binaryRes.imported).toHaveLength(1);
    const importedBinary = binaryRes.imported[0]!;
    expect(readFileSync(importedBinary.filePath).equals(binaryBytes)).toBe(
      true,
    );
    expect(importedBinary.byteSize).toBe(binaryBytes.byteLength);
    expect(typeof importedBinary.hiddenByGlob).toBe("boolean");
    expect(
      host.watcherManager.hasSelfWrite(
        importedBinary.filePath,
        importedBinary.sha256,
      ),
    ).toBe(true);

    // Same filename collides safely with an auto-incremented filename and never overwrites.
    const noteRes1 = await api.importVaultDroppedItems({
      items: [{ path: noteSource }],
    });
    const noteRes2 = await api.importVaultDroppedItems({
      items: [{ path: noteSource }],
    });
    expect(noteRes1.imported[0]?.fileName).toBe("meeting-notes.md");
    expect(noteRes2.imported[0]?.fileName).toBe("meeting-notes 1.md");
    expect(noteRes2.imported[0]?.collided).toBe(true);
    expect(readFileSync(noteRes1.imported[0]!.filePath, "utf8")).toContain(
      "Imported from drop.",
    );
    expect(readFileSync(noteRes2.imported[0]!.filePath, "utf8")).toContain(
      "Imported from drop.",
    );

    // Dropped folders are attached in place as external SourceRefs with default read-write access.
    const folderRes = await api.importVaultDroppedItems({
      items: [{ path: folderSource }],
    });
    expect(folderRes.errors).toEqual([]);
    expect(folderRes.attached).toHaveLength(1);
    expect(folderRes.attached[0]?.source.label).toBe("reading-list");
    expect(folderRes.attached[0]?.source.access).toBe("read-write");
    expect(folderRes.attached[0]?.source.rootUri).toBe(folderSource);
    expect(
      folderRes.manifest.sources.some(
        (src) => src.id === folderRes.attached[0]?.source.id,
      ),
    ).toBe(true);
    expect(existsSync(join(folderSource, "book.md"))).toBe(true);
    const duplicateFolderRes = await api.importVaultDroppedItems({
      items: [{ path: folderSource }],
      folderAccess: "read-only",
    });
    expect(duplicateFolderRes.attached[0]?.source.id).not.toBe(
      folderRes.attached[0]?.source.id,
    );
    expect(duplicateFolderRes.attached[0]?.source.access).toBe("read-only");

    // Explicit read-only SourceRef target fails closed.
    const roDir = join(tempDir, "read-only-folder");
    mkdirSync(roDir);
    writeFileSync(join(roDir, "spec.md"), "# Spec\n", "utf8");
    const roAttached = await api.attachVaultSource({
      rootUri: roDir,
      access: "read-only",
      label: "Read Only",
    });
    await expectProtocolError(
      api.importVaultDroppedItems({
        items: [{ path: noteSource }],
        sourceRefId: roAttached.source.id,
      }),
      "SOURCE_READ_ONLY",
    );

    // Invalid payloads, traversal, relative paths, NUL bytes, and batch-count limits fail closed.
    await expectProtocolError(
      api.importVaultDroppedItems({ items: [] }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.importVaultDroppedItems({ items: [{ path: "relative.md" }] }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.importVaultDroppedItems({
        items: [{ path: `${tempDir}/../escape.md` }],
      }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.importVaultDroppedItems({ items: [{ path: `${noteSource}\0` }] }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.importVaultDroppedItems({
        items: Array.from({ length: 65 }, (_, index) => ({
          path: join(sourceDir, `batch-${index}.md`),
        })),
      }),
      "INVALID_PAYLOAD",
    );

    // Symlinks and special files are rejected per-item without copying.
    const linkPath = join(sourceDir, "escape-link.md");
    symlinkSync(noteSource, linkPath);
    const linkRes = await api.importVaultDroppedItems({
      items: [{ path: linkPath }],
    });
    expect(linkRes.imported).toHaveLength(0);
    expect(linkRes.errors[0]?.code).toBe("UNSUPPORTED_TYPE");
    const fifoPath = join(sourceDir, "pipe.fifo");
    const mkfifo = spawnSync("mkfifo", [fifoPath]);
    if (mkfifo.status === 0) {
      const fifoRes = await api.importVaultDroppedItems({
        items: [{ path: fifoPath }],
      });
      expect(fifoRes.imported).toHaveLength(0);
      expect(fifoRes.errors[0]?.code).toBe("UNSUPPORTED_TYPE");
    }

    // Per-file and aggregate byte limits are enforced before copying.
    const hugePath = join(sourceDir, "huge.bin");
    writeFileSync(hugePath, "");
    truncateSync(hugePath, MAX_DROPPED_IMPORT_FILE_BYTES + 1);
    const hugeRes = await api.importVaultDroppedItems({
      items: [{ path: hugePath }],
    });
    expect(hugeRes.imported).toHaveLength(0);
    expect(hugeRes.errors[0]?.code).toBe("FILE_TOO_LARGE");

    const bulkPaths = [1, 2, 3].map((index) => {
      const bulkPath = join(sourceDir, `bulk-${index}.bin`);
      writeFileSync(bulkPath, "");
      truncateSync(bulkPath, MAX_DROPPED_IMPORT_FILE_BYTES);
      return bulkPath;
    });
    const bulkRes = await api.importVaultDroppedItems({
      items: bulkPaths.map((path) => ({ path })),
    });
    expect(bulkRes.imported).toHaveLength(0);
    expect(bulkRes.errors).toHaveLength(3);
    expect(
      bulkRes.errors.every((entry) => entry.code === "LIMIT_EXCEEDED"),
    ).toBe(true);

    // Sender-origin policy rejects the same new channel from foreign frames.
    const evilPair = createInMemoryIpcPair("https://evil.example/");
    const unregisterGuard = registerIpcHandlers(evilPair.ipcMain, host, {
      expectedRendererUrl: "app://kveria/index.html",
    });
    const evilApi = createKveriaPreloadApi(evilPair.ipcRenderer);
    await expectProtocolError(
      evilApi.importVaultDroppedItems({ items: [{ path: noteSource }] }),
      "CAPABILITY_DENIED",
    );
    unregisterGuard();
    host.dispose();
  });

  test("frameless BrowserWindow removes Chromium menu bar and validates window control IPC", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair(
      "http://127.0.0.1:4179/index.html",
    );
    const menuCalls: Array<null> = [];
    const windowActions: string[] = [];
    const pushedEvents: Array<{
      readonly channel: string;
      readonly payload: unknown;
    }> = [];
    const createdOptions: Array<Record<string, unknown>> = [];
    let maximizedState = false;
    let fullscreenState = false;
    let maximizeListener: (() => void) | undefined;
    let unmaximizeListener: (() => void) | undefined;

    class MockFramelessWindow {
      readonly webContents = {
        send(channel: string, payload?: unknown) {
          pushedEvents.push({ channel, payload });
        },
        isDestroyed: () => false,
      };
      constructor(options: Record<string, unknown>) {
        createdOptions.push(options);
      }
      loadFile() {
        return Promise.resolve();
      }
      loadURL() {
        return Promise.resolve();
      }
      on(event: string, listener: () => void) {
        if (event === "maximize") {
          maximizeListener = listener;
        } else if (event === "unmaximize") {
          unmaximizeListener = listener;
        }
      }
      setMenuBarVisibility(visible: boolean) {
        windowActions.push(`menuBar:${visible}`);
      }
      removeMenu() {
        windowActions.push("removeMenu");
      }
      minimize() {
        windowActions.push("minimize");
      }
      maximize() {
        maximizedState = true;
        windowActions.push("maximize");
      }
      unmaximize() {
        maximizedState = false;
        windowActions.push("unmaximize");
      }
      isMaximized() {
        return maximizedState;
      }
      setFullScreen(fullscreen: boolean) {
        fullscreenState = fullscreen;
        windowActions.push(`fullscreen:${fullscreen}`);
      }
      isFullScreen() {
        return fullscreenState;
      }
      close() {
        windowActions.push("close");
      }
    }

    const launched = await launchElectronApp({
      hostOptions: { env },
      preloadPath: join(tempDir, "preload.cjs"),
      rendererUrl: "http://127.0.0.1:4179/index.html",
      electronImporter: () =>
        Promise.resolve({
          app: {
            whenReady: () => Promise.resolve(),
            on() {},
            quit() {},
          },
          Menu: {
            setApplicationMenu(menu) {
              menuCalls.push(menu);
            },
          },
          BrowserWindow: MockFramelessWindow,
          ipcMain,
        }),
    });

    expect(menuCalls).toEqual([null]);
    expect(createdOptions[0]?.frame).toBe(false);
    expect(createdOptions[0]?.autoHideMenuBar).toBe(true);
    expect(windowActions).toContain("menuBar:false");
    expect(windowActions).toContain("removeMenu");

    const api = createKveriaPreloadApi(ipcRenderer);
    expect(await api.getWindowState()).toEqual({
      maximized: false,
      frameless: true,
      fullscreen: false,
    });
    expect(await api.toggleMaximizeWindow()).toEqual({
      ok: true,
      maximized: true,
    });
    expect(await api.toggleMaximizeWindow()).toEqual({
      ok: true,
      maximized: false,
    });
    expect(await api.setWindowFullscreen(true)).toEqual({
      ok: true,
      fullscreen: true,
    });
    expect(await api.getWindowState()).toEqual({
      maximized: false,
      frameless: true,
      fullscreen: true,
    });
    expect(await api.toggleWindowFullscreen()).toEqual({
      ok: true,
      fullscreen: false,
    });
    expect(await api.minimizeWindow()).toEqual({ ok: true });
    expect(await api.closeWindow()).toEqual({ ok: true });
    expect(windowActions).toContain("maximize");
    expect(windowActions).toContain("unmaximize");
    expect(windowActions).toContain("fullscreen:true");
    expect(windowActions).toContain("fullscreen:false");
    expect(windowActions).toContain("minimize");
    expect(windowActions).toContain("close");

    // Host events push windowMaximizeChanged cleanly.
    maximizeListener?.();
    unmaximizeListener?.();
    expect(pushedEvents).toContainEqual({
      channel: "kveria:window:maximizeChanged",
      payload: { maximized: true },
    });
    expect(pushedEvents).toContainEqual({
      channel: "kveria:window:maximizeChanged",
      payload: { maximized: false },
    });

    // Rejects unexpected payload keys on window control IPC channels.
    await expectProtocolError(
      launched.host.invoke("kveria:window:minimize", { force: true }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      launched.host.invoke("kveria:window:close", "bad"),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      launched.host.invoke("kveria:window:setFullscreen", {
        fullscreen: "true",
      }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      launched.host.invoke("kveria:window:setFullscreen", {
        fullscreen: true,
        extra: 1,
      }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      launched.host.invoke("kveria:window:toggleFullscreen", { force: true }),
      "INVALID_PAYLOAD",
    );

    // Supports popping out the new "graph" panel kind into a frameless floating BrowserWindow.
    const graphPopout = await api.popoutPanel({
      panel: "graph",
      title: "2D Knowledge Graph",
    });
    expect(graphPopout.nativeWindowed).toBe(true);
    expect(createdOptions[1]?.frame).toBe(false);

    launched.unregister();
  });

  test("saveNote enforces expectedSha256 optimistic concurrency without overwriting external edits or deletes", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T15:00:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    const vaultRoot = join(tempDir, "conflict-vault");
    const created = await api.createVault({
      name: "Conflict Guard Vault",
      rootPath: vaultRoot,
      initialNoteName: "shared",
      initialNoteContent: "# Shared\nVersion 1.\n",
      createdAt: "2026-12-14T15:00:00.000Z",
    });
    const notePath = created.initialNotePath;

    const read1 = await api.readNote({ filePath: notePath });
    expect(read1.sha256).toMatch(/^[0-9a-f]{64}$/);

    // Invalid expectedSha256 fails schema validation cleanly.
    await expectProtocolError(
      api.saveNote({
        filePath: notePath,
        content: "bad",
        expectedSha256: "not-a-sha256",
      }),
      "INVALID_PAYLOAD",
    );

    // Matching expectedSha256 succeeds and returns updated sha256.
    const savedV2 = await api.saveNote({
      filePath: notePath,
      content: "# Shared\nVersion 2.\n",
      expectedSha256: read1.sha256,
    });
    expect(savedV2.ok).toBe(true);
    expect(savedV2.conflict).toBe(false);
    expect(savedV2.reconciled).toBe(true);
    expect(readFileSync(notePath, "utf8")).toBe("# Shared\nVersion 2.\n");

    // External modification on disk causes SAVE_CONFLICT without overwriting.
    const externalContent = "# Shared\nExternal edit on disk.\n";
    writeFileSync(notePath, externalContent, "utf8");
    const externalSha256 = createHash("sha256")
      .update(externalContent, "utf8")
      .digest("hex");

    const conflictHash = await api.saveNote({
      filePath: notePath,
      content: "# Shared\nStale client write.\n",
      expectedSha256: savedV2.ok ? savedV2.sha256 : "",
    });
    expect(conflictHash).toEqual({
      ok: false,
      conflict: true,
      code: "SAVE_CONFLICT",
      reason: "hash_mismatch",
      vaultId: created.manifest.id,
      filePath: notePath,
      currentSha256: externalSha256,
      diskExists: true,
      reconciled: false,
    });
    expect(readFileSync(notePath, "utf8")).toBe(externalContent);

    // External delete on disk causes SAVE_CONFLICT (file_missing) without recreating file.
    rmSync(notePath);
    const conflictMissing = await api.saveNote({
      filePath: notePath,
      content: "# Shared\nShould not resurrect deleted file.\n",
      expectedSha256: externalSha256,
    });
    expect(conflictMissing).toEqual({
      ok: false,
      conflict: true,
      code: "SAVE_CONFLICT",
      reason: "file_missing",
      vaultId: created.manifest.id,
      filePath: notePath,
      currentSha256: null,
      diskExists: false,
      reconciled: false,
    });
    expect(existsSync(notePath)).toBe(false);

    // Omitting expectedSha256 remains backwards-compatible for unconditional writes.
    const unconditional = await api.saveNote({
      filePath: notePath,
      content: "# Shared\nRecreate unconditionally.\n",
    });
    expect(unconditional.ok).toBe(true);
    expect(readFileSync(notePath, "utf8")).toBe(
      "# Shared\nRecreate unconditionally.\n",
    );

    host.dispose();
  });

  test("kveria:graph:project projects L0+L1 layers, honest TMS statuses, SQLite HEAD cache hits, as-of WASM fallback, and local BFS without folder nodes", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T18:00:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    const vaultRoot = join(tempDir, "graph-ipc-vault");
    const created = await api.createVault({
      name: "Graph IPC Vault",
      rootPath: vaultRoot,
      initialNoteName: "alpha",
      initialNoteContent:
        "# Alpha\n\nPrimary claim holds true. Soft claim references primary. See [[beta]].\n",
      createdAt: "2026-12-14T18:00:00.000Z",
    });

    const betaRes = await api.createNote({
      fileName: "beta.md",
      content: "# Beta\n\nIndependent claim stands alone.\n",
    });

    const reconcileRes = await api.reconcileVault({
      vaultId: created.manifest.id,
    });
    expect(reconcileRes.vaultId).toBe(created.manifest.id);

    const storagePaths = resolveVaultStoragePaths(created.manifest.id, env);
    const db = await openVaultDatabase({ filename: storagePaths.databaseFile });
    const ledger = await openKvcsVaultLedger({
      repoId: created.manifest.id,
      database: db,
      nowIso: () => "2026-12-14T18:00:00.000Z",
    });

    try {
      const locators = db.listAllLocators();
      const alphaLoc = locators.find((l) =>
        l.canonicalPath.endsWith("alpha.md"),
      );
      const betaLoc = locators.find((l) => l.canonicalPath.endsWith("beta.md"));
      expect(alphaLoc).toBeDefined();
      expect(betaLoc).toBeDefined();
      expect(betaRes.relativePath).toBe("beta.md");

      const alphaText =
        "# Alpha\n\nPrimary claim holds true. Soft claim references primary. See [[beta]].\n";
      const betaText = "# Beta\n\nIndependent claim stands alone.\n";
      const spanPrimary = ledger.core.spanForSubstring({
        docId: alphaLoc!.docId,
        blockId: "b1",
        text: alphaText,
        needle: "Primary claim holds true.",
      });
      const spanSoft = ledger.core.spanForSubstring({
        docId: alphaLoc!.docId,
        blockId: "b1",
        text: alphaText,
        needle: "Soft claim references primary.",
      });
      const spanIndep = ledger.core.spanForSubstring({
        docId: betaLoc!.docId,
        blockId: "b2",
        text: betaText,
        needle: "Independent claim stands alone.",
      });

      ledger.appendCommit({
        commitId: "c:graph-1",
        createdAt: "2026-12-10T10:00:00.000Z",
        ops: [
          {
            op_id: "op-g-e1",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:primary",
            payload: { entity_type: "claim" },
            evidence: { ...spanPrimary },
          },
          {
            op_id: "op-g-n1",
            op_kind: "ADD_NAME",
            scope_id: "scope:main",
            target_id: "name:primary",
            payload: { entity_id: "ent:primary", display_text: "Primary" },
            evidence: { ...spanPrimary },
          },
          {
            op_id: "op-g-e2",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:target",
            payload: { entity_type: "concept" },
            evidence: { ...spanPrimary },
          },
          {
            op_id: "op-g-a-root",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:root",
            payload: {
              subject_id: "ent:primary",
              predicate: "asserts",
              object_ref: "ent:target",
              epistemic_status: "OBSERVED",
            },
            evidence: { ...spanPrimary },
          },
          {
            op_id: "op-g-a-soft",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:soft",
            payload: {
              subject_id: "ent:primary",
              predicate: "relates_to",
              object_ref: "ent:soft",
              epistemic_status: "INFERRED",
            },
            evidence: { ...spanSoft },
            premise_refs: [
              {
                premise_kind: "assertion",
                premise_id: "asrt:root",
                relation: "supports",
              },
            ],
          },
          {
            op_id: "op-g-a-valid",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:valid",
            payload: {
              subject_id: "ent:indep",
              predicate: "verified_by",
              object_ref: "ent:evidence",
              epistemic_status: "OBSERVED",
            },
            evidence: { ...spanIndep },
          },
        ],
      });

      ledger.appendCommit({
        commitId: "c:graph-2",
        createdAt: "2026-12-12T10:00:00.000Z",
        ops: [
          {
            op_id: "op-g-retract",
            op_kind: "TRANSITION_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:root",
            payload: {
              assertion_id: "asrt:root",
              to_status: "RETRACTED",
              reason: "retracted in audit",
            },
            evidence: { ...spanPrimary },
          },
        ],
      });
    } finally {
      ledger.close();
      db.close();
    }

    // Rejects invalid payloads, prototype pollution, invalid timestamps, and cross-vault scope violations.
    await expectProtocolError(
      ipcRenderer.invoke(
        IPC_CHANNELS.graphProject,
        JSON.parse('{"__proto__":{"polluted":true}}'),
      ),
      "PROTOTYPE_POLLUTION_REJECTED",
    );
    await expectProtocolError(
      api.projectGraph({ layerMode: "l2_invalid" as unknown as "l0_only" }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.projectGraph({ asOfTimestamp: "not-a-date" }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.projectGraph({ depth: -1 }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.projectGraph({ vaultId: "other-vault" }),
      "VAULT_SCOPE_VIOLATION",
    );

    // 1. First HEAD query warms kvcs_head_projection_* SQLite cache ("miss"), second hits cache ("hit").
    const first = await api.projectGraph({ layerMode: "l0_l1" });
    expect(first.vaultId).toBe(created.manifest.id);
    expect(first.layerMode).toBe("l0_l1");
    expect(first.projection.fromCache).toBe(false);
    expect(first.projection.cacheStatus).toBe("miss");
    expect(first.commits.length).toBeGreaterThanOrEqual(2);
    expect(
      first.projection.nodes.every(
        (n) => n.kind === "document" || n.kind === "entity",
      ),
    ).toBe(true);
    expect(first.projection.counts.hiddenInvalidatedCount).toBe(1);
    expect(
      first.projection.edges.some(
        (e) => e.layer === "L0" && e.kind === "doc_link",
      ),
    ).toBe(true);
    expect(
      first.projection.edges.some(
        (e) => e.id === "l1:assertion:asrt:valid" && e.tmsStatus === "VALID",
      ),
    ).toBe(true);
    expect(
      first.projection.edges.some(
        (e) =>
          e.id === "l1:assertion:asrt:soft" && e.tmsStatus === "NEEDS_REVIEW",
      ),
    ).toBe(true);
    expect(
      first.projection.edges.some((e) => e.tmsStatus === "INVALIDATED"),
    ).toBe(false);

    const second = await api.projectGraph({ layerMode: "l0_l1" });
    expect(second.projection.fromCache).toBe(true);
    expect(second.projection.cacheStatus).toBe("hit");

    // 2. Audit toggle exposes INVALIDATED assertions with K-5 evidence provenance.
    const audit = await api.projectGraph({
      layerMode: "l0_l1",
      includeInvalidated: true,
    });
    expect(audit.projection.counts.hiddenInvalidatedCount).toBe(0);
    const retractedEdge = audit.projection.edges.find(
      (e) => e.id === "l1:assertion:asrt:root",
    );
    expect(retractedEdge?.tmsStatus).toBe("INVALIDATED");
    expect(retractedEdge?.evidence?.quote).toBe("Primary claim holds true.");

    // 3. Layer modes: l0_only and l1_only.
    const l0Only = await api.projectGraph({ layerMode: "l0_only" });
    expect(l0Only.projection.nodes.every((n) => n.layer === "L0")).toBe(true);
    expect(l0Only.projection.edges.every((e) => e.layer === "L0")).toBe(true);

    const l1Only = await api.projectGraph({ layerMode: "l1_only" });
    expect(l1Only.projection.fromCache).toBe(true);
    expect(l1Only.projection.nodes.every((n) => n.layer === "L1")).toBe(true);
    expect(l1Only.projection.edges.every((e) => e.layer === "L1")).toBe(true);

    // 4. Local N-hop BFS subgraph around ent:primary.
    const local = await api.projectGraph({
      focusNodeId: "ent:primary",
      depth: 1,
    });
    expect(local.projection.centerNodeId).toBe("ent:primary");
    expect(local.projection.hops).toBe(1);
    expect(local.projection.nodes.map((n) => n.id)).toContain("ent:soft");
    expect(local.projection.nodes.map((n) => n.id)).not.toContain("ent:indep");

    // 5. Historical as-of commit sequence bypasses SQLite cache via WASM project() before retraction.
    const headSeq = first.projection.headCommitSeq;
    const preRetract = await api.projectGraph({
      asOfCommitSeq: headSeq - 1,
    });
    expect(preRetract.projection.fromCache).toBe(false);
    expect(preRetract.projection.cacheStatus).toBe("bypassed");
    const preRetractRoot = preRetract.projection.edges.find(
      (e) => e.id === "l1:assertion:asrt:root",
    );
    expect(preRetractRoot?.tmsStatus).toBe("VALID");

    host.dispose();
  });

  test("main host wires SourceRef watchers, suppresses saveNote echoes, pushes externalChange, and degrades on tree_too_large", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);

    type WatchListener = (
      eventType: "rename" | "change",
      filename: string | Buffer | null,
    ) => void;
    const listenersByDir = new Map<string, WatchListener>();
    const closedDirs: string[] = [];

    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T15:30:00.000Z",
      watcherOptions: {
        debounceMs: 25,
        maxBatchMs: 120,
        maxWatchedFiles: 5,
        fsWatchFactory(rootDir, _options, listener) {
          listenersByDir.set(rootDir, listener);
          return {
            close() {
              closedDirs.push(rootDir);
            },
          };
        },
      },
    });

    const pushedEvents: Array<{
      readonly channel: string;
      readonly payload: unknown;
    }> = [];
    const channelListeners = new Map<
      string,
      Set<(event: unknown, payload: unknown) => void>
    >();

    host.attachWebContents({
      send(channel, payload) {
        pushedEvents.push({ channel, payload });
        const listeners = channelListeners.get(channel);
        if (listeners !== undefined) {
          for (const listener of listeners) {
            listener({}, payload);
          }
        }
      },
      isDestroyed: () => false,
    });

    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const ipcRendererWithEvents: IpcRendererLike = {
      invoke: (channel, payload) => ipcRenderer.invoke(channel, payload),
      on(channel, listener) {
        let set = channelListeners.get(channel);
        if (set === undefined) {
          set = new Set();
          channelListeners.set(channel, set);
        }
        set.add(listener);
      },
      removeListener(channel, listener) {
        channelListeners.get(channel)?.delete(listener);
      },
    };
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRendererWithEvents);

    const externalEvents: Array<{
      readonly vaultId: string;
      readonly affectedSourceRefIds: readonly string[];
    }> = [];
    const statusEvents: Array<{
      readonly vaultId: string;
      readonly statuses: readonly {
        readonly sourceRefId: string;
        readonly state: string;
        readonly reason?: string;
      }[];
    }> = [];
    const unsubExt = api.onVaultExternalChange((ev) => {
      externalEvents.push(ev);
    });
    const unsubStatus = api.onVaultWatcherStatus((ev) => {
      statusEvents.push(ev);
    });

    const vaultRoot = join(tempDir, "watched-vault");
    const created = await api.createVault({
      name: "Watched Vault",
      rootPath: vaultRoot,
      initialNoteName: "alpha",
      initialNoteContent: "# Alpha\nInitial content.\n",
      createdAt: "2026-12-14T15:30:00.000Z",
    });

    expect(statusEvents.length).toBeGreaterThanOrEqual(1);
    expect(statusEvents[statusEvents.length - 1]?.statuses[0]?.state).toBe(
      "watching",
    );

    const watchListener = listenersByDir.get(created.rootDir);
    expect(watchListener).toBeDefined();

    // 1. Self-write via saveNote is suppressed by (canonicalPath, sha256) echo registry.
    await api.saveNote({
      filePath: created.initialNotePath,
      content: "# Alpha\nSaved by Kveria.\n",
    });
    watchListener?.("change", "alpha.md");
    watchListener?.("rename", "alpha.md");
    await new Promise((r) => setTimeout(r, 60));
    expect(externalEvents).toHaveLength(0);

    // 2. Ignored directory / .gitignore event does not trigger externalChange.
    writeFileSync(join(created.rootDir, ".gitignore"), "ignored.md\n", "utf8");
    writeFileSync(join(created.rootDir, "ignored.md"), "# Ignored\n", "utf8");
    watchListener?.("rename", ".gitignore");
    watchListener?.("rename", "ignored.md");
    watchListener?.("rename", "node_modules/pkg/readme.md");
    await new Promise((r) => setTimeout(r, 60));
    expect(externalEvents).toHaveLength(0);

    // 3. External edit on disk with new content triggers reconcile + vaultExternalChange push event.
    writeFileSync(
      created.initialNotePath,
      "# Alpha\nModified externally by git pull.\n",
      "utf8",
    );
    watchListener?.("change", "alpha.md");
    await new Promise((r) => setTimeout(r, 70));
    expect(externalEvents).toHaveLength(1);
    expect(externalEvents[0]?.vaultId).toBe(created.manifest.id);
    expect(externalEvents[0]?.affectedSourceRefIds).toEqual(["notes"]);

    // 4. Heavy-tree guard: adding > maxWatchedFiles (5) and reloading degrades cleanly without attaching watcher.
    for (let i = 0; i < 6; i += 1) {
      writeFileSync(
        join(created.rootDir, `bulk-${i}.md`),
        `# Bulk ${i}\n`,
        "utf8",
      );
    }
    await api.openVault({ vaultIdOrPath: created.manifest.id });
    const latestStatuses = host.getWatcherStatuses();
    expect(latestStatuses).toHaveLength(1);
    expect(latestStatuses[0]?.state).toBe("degraded");
    expect(latestStatuses[0]?.reason).toBe("tree_too_large");
    expect(closedDirs).toContain(created.rootDir);

    unsubExt();
    unsubStatus();
    host.dispose();
  });

  test("validates kveria:agent:* IPC schemas, prototype pollution, secret rejection, and frozen preload round-trips", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const pushedEvents: Array<{
      readonly channel: string;
      readonly payload: unknown;
    }> = [];

    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T15:00:00.000Z",
      agentRunnerOptions: {
        fetchFn: () =>
          Promise.resolve(
            Response.json({
              choices: [
                {
                  finish_reason: "stop",
                  message: { content: "Grounded answer from IPC host." },
                },
              ],
              usage: {
                prompt_tokens: 12,
                completion_tokens: 6,
                total_tokens: 18,
              },
            }),
          ),
      },
    });

    const unregister = registerIpcHandlers(ipcMain, host);
    const listeners = new Map<
      string,
      Set<(event: unknown, payload: unknown) => void>
    >();
    const streamingRenderer: IpcRendererLike = {
      invoke: (channel, payload) => ipcRenderer.invoke(channel, payload),
      on(channel, listener) {
        let set = listeners.get(channel);
        if (set === undefined) {
          set = new Set();
          listeners.set(channel, set);
        }
        set.add(listener);
      },
      removeListener(channel, listener) {
        listeners.get(channel)?.delete(listener);
      },
    };
    host.attachWebContents({
      send(channel, payload) {
        pushedEvents.push({ channel, payload });
        for (const fn of listeners.get(channel) ?? []) {
          fn({}, payload);
        }
      },
      isDestroyed: () => false,
    });

    const api = createKveriaPreloadApi(streamingRenderer);

    try {
      // Fail closed when no Vault is open.
      await expectProtocolError(
        api.startAgentRun({
          question: "Hello",
          provider: {
            id: "local-test",
            kind: "local",
            baseUrl: "http://127.0.0.1:11434/v1",
            model: "qwen2.5",
            featureFlags: {
              toolCalling: true,
              structuredJson: false,
              vision: false,
              prefixCacheHint: true,
            },
          },
        }),
        "VAULT_SCOPE_VIOLATION",
      );

      // Prototype-pollution & schema guards on all kveria:agent:* channels.
      const polluted = JSON.parse(
        '{"question":"Hi","__proto__":{"polluted":true}}',
      ) as unknown;
      await expectProtocolError(
        host.invoke(IPC_CHANNELS.agentStartRun, polluted),
        "PROTOTYPE_POLLUTION_REJECTED",
      );
      await expectProtocolError(
        host.invoke(IPC_CHANNELS.agentStartRun, {
          question: "Test raw key rejection",
          provider: {
            id: "bad-prov",
            kind: "cloud",
            baseUrl: "https://api.example.test/v1",
            model: "gpt-test",
            apiKey: "sk-secret-raw-forbidden",
            featureFlags: {
              toolCalling: false,
              structuredJson: false,
              vision: false,
              prefixCacheHint: false,
            },
          },
        }),
        "INVALID_PAYLOAD",
      );
      for (const secretField of ["api-key", "access_token", "clientSecret"]) {
        await expectProtocolError(
          host.invoke(IPC_CHANNELS.agentStartRun, {
            question: "Test case-insensitive raw key rejection",
            provider: {
              id: "bad-prov-2",
              kind: "cloud",
              baseUrl: "https://api.example.test/v1",
              model: "gpt-test",
              [secretField]: "raw-forbidden-value",
              featureFlags: {
                toolCalling: false,
                structuredJson: false,
                vision: false,
                prefixCacheHint: false,
              },
            },
          }),
          "INVALID_PAYLOAD",
        );
      }
      await expectProtocolError(
        host.invoke(IPC_CHANNELS.agentStartRun, {
          question: "Test userinfo URL rejection",
          provider: {
            id: "bad-url",
            kind: "cloud",
            baseUrl: "https://user:pass@api.example.test/v1",
            model: "gpt-test",
            featureFlags: {
              toolCalling: false,
              structuredJson: false,
              vision: false,
              prefixCacheHint: false,
            },
          },
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        host.invoke(IPC_CHANNELS.agentResolveApproval, {
          runId: "run-1",
          approvalId: "apr-1",
          decision: "allow_forever",
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        host.invoke(IPC_CHANNELS.agentCancelRun, { runId: "../bad" }),
        "INVALID_IDENTIFIER",
      );
      await expectProtocolError(
        host.invoke(IPC_CHANNELS.agentGetSessionHistory, {
          sessionId: "sess/bad",
        }),
        "INVALID_IDENTIFIER",
      );

      // Open a Quickstart vault and round-trip agent run + streaming + session listing + history.
      await api.createQuickstartVault({ name: "Agent IPC Vault" });
      const receivedEvents: string[] = [];
      const unsubscribe = api.onAgentEvent((evt) => {
        receivedEvents.push(evt.type);
      });

      const started = await api.startAgentRun({
        sessionId: "sess-ipc-1",
        question: "Summarize quickstart vault",
        provider: {
          id: "local-test",
          kind: "local",
          baseUrl: "http://127.0.0.1:11434/v1",
          model: "qwen2.5",
          featureFlags: {
            toolCalling: true,
            structuredJson: false,
            vision: false,
            prefixCacheHint: true,
          },
        },
      });
      expect(started.status).toBe("running");
      expect(started.sessionId).toBe("sess-ipc-1");

      await host.agentRunner.waitForRun(started.runId);
      unsubscribe();

      expect(receivedEvents).toContain("turn_start");
      expect(receivedEvents).toContain("cost_estimate");
      expect(receivedEvents).toContain("text_delta");
      expect(receivedEvents).toContain("usage_actual");
      expect(receivedEvents).toContain("turn_end");

      const sessions = await api.listAgentSessions();
      expect(sessions.sessions.some((s) => s.id === "sess-ipc-1")).toBe(true);

      const history = await api.getAgentSessionHistory({
        sessionId: "sess-ipc-1",
      });
      expect(history.turns.length).toBeGreaterThanOrEqual(2);

      const cancelResult = await api.cancelAgentRun({ runId: started.runId });
      expect(cancelResult).toEqual({
        runId: started.runId,
        cancelled: false,
      });
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("plugin lifecycle IPC: list, enable consent gate, grantCapabilities persistence, disable teardown, upgrade capability-escalation, retry fault isolation, and prototype guards", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);

    const validWasmBytes = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x07, 0x01, 0x60,
      0x02, 0x7f, 0x7f, 0x01, 0x7f, 0x03, 0x02, 0x01, 0x00, 0x07, 0x07, 0x01,
      0x03, 0x61, 0x64, 0x64, 0x00, 0x00, 0x0a, 0x09, 0x01, 0x07, 0x00, 0x20,
      0x00, 0x20, 0x01, 0x6a, 0x0b,
    ]);

    let failFlakyHandshake = true;
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T18:00:00.000Z",
      watcherOptions: { enabled: false },
      pluginOptions: {
        startupTimeoutMs: 80,
        onHandshake: async (pluginId) => {
          if (pluginId === "org.kveria.flaky" && failFlakyHandshake) {
            await new Promise((resolve) => setTimeout(resolve, 140));
          }
        },
      },
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    await api.completeOnboarding({
      locale: "en",
      theme: "light",
      createQuickstart: true,
      vaultName: "Plugin Vault",
      createdAt: "2026-12-14T18:00:00.000Z",
    });

    // Install v1.0.0 WASM plugin requesting vault:read.
    const v1Manifest = {
      id: "org.kveria.reader-ext",
      name: "Reader Extension",
      version: "1.0.0",
      kind: "ingestor",
      runtime: "wasm",
      entryPoint: "dist/plugin.wasm",
      minKveriaVersion: "0.0.1",
      license: "Apache-2.0",
      capabilities: ["vault:read"],
    };
    const v1Packed = packKvpkgFromEntries(
      [
        {
          path: "manifest.json",
          data: TEXT_ENCODER.encode(JSON.stringify(v1Manifest)),
        },
        { path: "dist/plugin.wasm", data: validWasmBytes },
      ],
      { validateManifest: validatePluginManifest },
    );
    const v1BundlePath = join(tempDir, "reader-ext-1.0.0.kvpkg");
    writeFileSync(v1BundlePath, v1Packed.bundleBytes);
    await api.installLocalPlugin({ bundlePath: v1BundlePath });

    // Install flaky plugin that times out during initial handshake.
    const flakyManifest = {
      id: "org.kveria.flaky",
      name: "Flaky Plugin",
      version: "1.0.0",
      kind: "ingestor",
      runtime: "wasm",
      entryPoint: "dist/plugin.wasm",
      minKveriaVersion: "0.0.1",
      license: "MIT",
      capabilities: ["vault:read"],
    };
    const flakyPacked = packKvpkgFromEntries(
      [
        {
          path: "manifest.json",
          data: TEXT_ENCODER.encode(JSON.stringify(flakyManifest)),
        },
        { path: "dist/plugin.wasm", data: validWasmBytes },
      ],
      { validateManifest: validatePluginManifest },
    );
    const flakyBundlePath = join(tempDir, "flaky-1.0.0.kvpkg");
    writeFileSync(flakyBundlePath, flakyPacked.bundleBytes);
    await api.installLocalPlugin({ bundlePath: flakyBundlePath });

    // 1. kveria:plugin:list shows both installed plugins in disabled state with plain-language summary.
    const initialList = await api.listPlugins();
    expect(initialList.plugins).toHaveLength(2);
    const readerItem = initialList.plugins.find(
      (p) => p.pluginId === "org.kveria.reader-ext",
    );
    expect(readerItem?.status).toBe("disabled");
    expect(readerItem?.consentSummary[0]?.description).toContain("Vault");

    // 2. kveria:plugin:enable returns consent_required without bypassing consent or starting runtime.
    const enablePending = await api.enablePlugin({
      pluginId: "org.kveria.reader-ext",
    });
    expect(enablePending.status).toBe("consent_required");
    expect(enablePending.capabilityDiff?.reason).toBe("initial-consent");
    expect(enablePending.capabilityDiff?.newCapabilities).toEqual([
      "vault:read",
    ]);
    expect(enablePending.plugin.runtimeHealth).toBe("unregistered");

    // Calling enable again must NOT bypass consent.
    const enableAgain = await api.enablePlugin({
      pluginId: "org.kveria.reader-ext",
    });
    expect(enableAgain.status).toBe("consent_required");

    // 3. kveria:plugin:grantCapabilities records consent to ProfileConfig and activates plugin cleanly.
    const granted = await api.grantPluginCapabilities({
      pluginId: "org.kveria.reader-ext",
      capabilities: ["vault:read"],
    });
    expect(granted.status).toBe("active");
    expect(granted.plugin.enabled).toBe(true);
    expect(granted.plugin.grantedCapabilities).toEqual(["vault:read"]);
    expect(granted.plugin.runtimeHealth).toBe("running");

    const savedProfile = host.store.readProfile("default");
    expect(
      savedProfile?.plugins?.["org.kveria.reader-ext"]?.consent
        ?.approvedCapabilities,
    ).toEqual(["vault:read"]);
    expect(
      savedProfile?.plugins?.["org.kveria.reader-ext"]?.grants["vault:read"],
    ).toBe("allow");

    // 4. Vault-scoped disable persists pluginOverrides to VaultManifest and tears down runtime.
    const vaultDisabled = await api.disablePlugin({
      pluginId: "org.kveria.reader-ext",
      scope: "vault",
    });
    expect(vaultDisabled.status).toBe("disabled");
    expect(vaultDisabled.runtimeHealth).toBe("unregistered");
    expect(
      host.activeVaultManifest?.pluginOverrides?.["org.kveria.reader-ext"]
        ?.enabled,
    ).toBe(false);

    // Re-enable in vault scope -> immediately active again (already consented!).
    const vaultReEnabled = await api.enablePlugin({
      pluginId: "org.kveria.reader-ext",
      scope: "vault",
    });
    expect(vaultReEnabled.status).toBe("active");

    // 5. Upgrade to v2.0.0 requesting vault:write + network:outbound triggers capability-escalation pause!
    const v2Manifest = {
      id: "org.kveria.reader-ext",
      name: "Reader Extension",
      version: "2.0.0",
      kind: "ingestor",
      runtime: "wasm",
      entryPoint: "dist/plugin.wasm",
      minKveriaVersion: "0.0.1",
      license: "Apache-2.0",
      capabilities: ["vault:read", "vault:write", "network:outbound"],
      networkAllow: ["api.example.com"],
    };
    const v2Packed = packKvpkgFromEntries(
      [
        {
          path: "manifest.json",
          data: TEXT_ENCODER.encode(JSON.stringify(v2Manifest)),
        },
        { path: "dist/plugin.wasm", data: validWasmBytes },
      ],
      { validateManifest: validatePluginManifest },
    );
    const v2BundlePath = join(tempDir, "reader-ext-2.0.0.kvpkg");
    writeFileSync(v2BundlePath, v2Packed.bundleBytes);
    const upgraded = await api.installLocalPlugin({ bundlePath: v2BundlePath });
    expect(upgraded.lifecycle?.status).toBe("escalation_paused");
    expect(upgraded.lifecycle?.runtimeHealth).toBe("unregistered");
    expect(upgraded.lifecycle?.capabilityDiff?.reason).toBe(
      "capability-escalation",
    );
    expect(upgraded.lifecycle?.capabilityDiff?.newCapabilities).toEqual([
      "vault:write",
      "network:outbound",
    ]);
    expect(
      upgraded.lifecycle?.consentSummary.find(
        (item) => item.capability === "network:outbound",
      )?.description,
    ).toContain("api.example.com");

    // Enabling while escalation_paused must NOT bypass consent!
    const enableEscalated = await api.enablePlugin({
      pluginId: "org.kveria.reader-ext",
    });
    expect(enableEscalated.status).toBe("escalation_paused");

    // Approve upgraded capabilities -> activates v2.0.0 cleanly.
    const approvedUpgrade = await api.grantPluginCapabilities({
      pluginId: "org.kveria.reader-ext",
      capabilities: ["vault:read", "vault:write", "network:outbound"],
    });
    expect(approvedUpgrade.status).toBe("active");
    expect(approvedUpgrade.plugin.version).toBe("2.0.0");

    // 6. Profile-scoped disable tears down active runtime immediately.
    const disabled = await api.disablePlugin({
      pluginId: "org.kveria.reader-ext",
      scope: "profile",
    });
    expect(disabled.status).toBe("disabled");
    expect(disabled.runtimeHealth).toBe("unregistered");

    // 7. Fault isolation & kveria:plugin:retry: flaky plugin timeout isolates into error without affecting reader-ext or host.
    await api.enablePlugin({ pluginId: "org.kveria.flaky" });
    const flakyGranted = await api.grantPluginCapabilities({
      pluginId: "org.kveria.flaky",
      capabilities: ["vault:read"],
    });
    expect(flakyGranted.status).toBe("error");
    expect(flakyGranted.error?.code).toBe("RUNTIME_TIMEOUT");

    // Clear fault and retry -> activates cleanly!
    failFlakyHandshake = false;
    const retried = await api.retryPlugin({ pluginId: "org.kveria.flaky" });
    expect(retried.status).toBe("active");

    // 8. Reject undeclared capability pre-seeding & expectedManifestSha256 mismatch.
    await expectProtocolError(
      api.grantPluginCapabilities({
        pluginId: "org.kveria.flaky",
        capabilities: ["vault:read", "vault:write"],
      }),
      "CAPABILITY_DENIED",
    );
    await expectProtocolError(
      api.grantPluginCapabilities({
        pluginId: "org.kveria.flaky",
        capabilities: ["vault:read"],
        expectedManifestSha256: "0".repeat(64),
      }),
      "CAPABILITY_DENIED",
    );

    // 9. kveria:profile:update persists globalPluginsEnabled: false and pauses active plugins immediately.
    const killSwitchOff = await api.updateProfile({
      globalPluginsEnabled: false,
    });
    expect(killSwitchOff.profile.globalPluginsEnabled).toBe(false);
    expect(host.store.readProfile("default")?.globalPluginsEnabled).toBe(false);
    const listAfterKill = await api.listPlugins();
    expect(listAfterKill.globalPluginsEnabled).toBe(false);
    expect(
      listAfterKill.plugins.find((p) => p.pluginId === "org.kveria.flaky")
        ?.status,
    ).toBe("disabled");

    const killSwitchOn = await api.updateProfile({
      globalPluginsEnabled: true,
    });
    expect(killSwitchOn.profile.globalPluginsEnabled).toBe(true);
    const listAfterRestore = await api.listPlugins();
    expect(
      listAfterRestore.plugins.find((p) => p.pluginId === "org.kveria.flaky")
        ?.status,
    ).toBe("active");

    // 10. Fail closed on vaultId / scope: "vault" mismatches and absent active Vault.
    await expectProtocolError(
      api.listPlugins({ vaultId: "other-vault" }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.enablePlugin({
        pluginId: "org.kveria.flaky",
        scope: "vault",
        vaultId: "other-vault",
      }),
      "VAULT_SCOPE_VIOLATION",
    );
    host.setActiveVault(null, null);
    await expectProtocolError(
      api.disablePlugin({
        pluginId: "org.kveria.flaky",
        scope: "vault",
      }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.listPlugins({ vaultId: "missing-vault" }),
      "VAULT_NOT_FOUND",
    );

    // 11. Prototype pollution and invalid identifier guards on new plugin IPC channels.
    const pollutedEnable = JSON.parse(
      '{"__proto__":{"polluted":true},"pluginId":"org.kveria.flaky"}',
    ) as unknown;
    await expectProtocolError(
      ipcRenderer.invoke(IPC_CHANNELS.pluginEnable, pollutedEnable),
      "PROTOTYPE_POLLUTION_REJECTED",
    );
    await expectProtocolError(
      api.disablePlugin({ pluginId: "../evil" }),
      "INVALID_IDENTIFIER",
    );
    await expectProtocolError(
      api.grantPluginCapabilities({
        pluginId: "org.kveria.unknown",
      }),
      "PLUGIN_NOT_FOUND",
    );

    // 12. VaultManifest & ProfileConfig normalization reject prototype pollution and unsafe allowedSourceRefIds.
    const pollutedProfile = normalizeProfileConfig(
      JSON.parse(
        '{"schemaVersion":1,"id":"default","locale":"en","theme":"light","plugins":{"__proto__":{"enabled":true},"org.kveria.ok":{"enabled":true,"grants":{"vault:read":"allow"}}}}',
      ),
    );
    expect(Object.hasOwn(pollutedProfile.plugins ?? {}, "__proto__")).toBe(
      false,
    );
    expect(
      pollutedProfile.plugins?.["org.kveria.ok"]?.grants["vault:read"],
    ).toBe("allow");

    const invalidManifestValidation = validateVaultManifest({
      ...createQuickstartVaultManifest("V", "$KVERIA_VAULT_PATH/v"),
      pluginOverrides: JSON.parse(
        '{"__proto__":{"enabled":false}}',
      ) as VaultManifest["pluginOverrides"],
    });
    expect(invalidManifestValidation.valid).toBe(false);

    const traversalSourceRefValidation = validateVaultManifest({
      ...createQuickstartVaultManifest("V", "$KVERIA_VAULT_PATH/v"),
      pluginOverrides: {
        "org.kveria.ok": {
          allowedSourceRefIds: ["../escape"],
        },
      },
    });
    expect(traversalSourceRefValidation.valid).toBe(false);

    host.dispose();
  });

  test("enforces fail-closed guards and machine-local persistence on vault mount override IPC channels", async () => {
    const tempDir = makeTempDir("kveria-mount-ipc-");
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T18:00:00.000Z",
    });

    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    const vaultBaseDir = join(env.KVERIA_VAULT_PATH, "portable-media");
    const notesDir = join(vaultBaseDir, "notes");
    const mappedMediaDir = join(tempDir, "local-media-drive");
    const missingDir = join(tempDir, "does-not-exist-on-disk");
    const outsideTargetDir = join(tempDir, "real-outside-dir");
    const symlinkDir = join(tempDir, "symlink-media-dir");
    mkdirSync(notesDir, { recursive: true });
    mkdirSync(mappedMediaDir, { recursive: true });
    mkdirSync(outsideTargetDir, { recursive: true });
    symlinkSync(outsideTargetDir, symlinkDir, "dir");

    writeFileSync(
      join(notesDir, "synced-note.md"),
      "# Synced Note\n\nReadable even when heavy media stays offline.\n",
      "utf8",
    );
    writeFileSync(
      join(mappedMediaDir, "chapter-01.cbz"),
      "synthetic cbz archive payload",
      "utf8",
    );

    const manifestPath = join(vaultBaseDir, "portable-media.vault.jsonc");
    const originalManifest: VaultManifest = {
      schemaVersion: 1,
      id: "portable-media",
      name: "Portable Media Vault",
      createdAt: "2026-12-14T18:00:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      sources: [
        {
          id: "notes",
          label: "Synced Notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-write",
        },
        {
          id: "media-archive",
          label: "Manga Archive",
          rootUri: "D:\\NAS\\MangaArchive",
          includeGlobs: ["**/*"],
          excludeGlobs: [],
          access: "read-only",
        },
        {
          id: "ext-refs",
          label: "External PDFs",
          rootUri: "ext://nas-pdfs",
          includeGlobs: ["**/*.pdf"],
          excludeGlobs: [],
          access: "read-only",
        },
      ],
    };
    writeFileSync(
      manifestPath,
      `${JSON.stringify(originalManifest, null, 2)}\n`,
      "utf8",
    );
    const initialManifestRaw = readFileSync(manifestPath, "utf8");

    // 1. vault:open returns structured unresolvedSources & offlineSources.
    const opened = await api.openVault({ vaultIdOrPath: manifestPath });
    expect(opened.mountReport).toBeDefined();
    expect(opened.mountReport?.resolvedCount).toBe(1);
    expect(opened.mountReport?.unresolvedCount).toBe(2);
    expect(opened.mountReport?.offlineOnDeviceCount).toBe(0);
    expect(
      opened.mountReport?.unresolvedSources.map((s) => s.sourceRefId).sort(),
    ).toEqual(["ext-refs", "media-archive"]);

    // 2. Fail-closed guards: path traversal, missing dir, symlink dir, unknown sourceRef, scope mismatch.
    await expectProtocolError(
      api.setVaultMountOverride({
        vaultId: "portable-media",
        sourceRefId: "media-archive",
        localRootUriOrPath: `${tempDir}/../escape`,
      }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.setVaultMountOverride({
        vaultId: "portable-media",
        sourceRefId: "media-archive",
        localRootUriOrPath: missingDir,
      }),
      "SOURCE_NOT_FOUND",
    );
    await expectProtocolError(
      api.setVaultMountOverride({
        vaultId: "portable-media",
        sourceRefId: "media-archive",
        localRootUriOrPath: symlinkDir,
      }),
      "VAULT_SCOPE_VIOLATION",
    );
    const danglingSymlinkDir = join(tempDir, "dangling-symlink-dir");
    symlinkSync(join(tempDir, "never-created-target"), danglingSymlinkDir);
    const regularFilePath = join(notesDir, "synced-note.md");

    await expectProtocolError(
      api.setVaultMountOverride({
        vaultId: "portable-media",
        sourceRefId: "media-archive",
        localRootUriOrPath: `file://${tempDir}/%2e%2e/escape`,
      }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.setVaultMountOverride({
        vaultId: "portable-media",
        sourceRefId: "media-archive",
        localRootUriOrPath: danglingSymlinkDir,
      }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.setVaultMountOverride({
        vaultId: "portable-media",
        sourceRefId: "media-archive",
        localRootUriOrPath: regularFilePath,
      }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.setVaultMountOverride({
        vaultId: "portable-media",
        sourceRefId: "media-archive",
        localRootUriOrPath: "ext://another-machine/Archive",
      }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.setVaultMountOverride({
        vaultId: "portable-media",
        sourceRefId: "media-archive",
        offlineOnDevice: false,
      }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.setVaultMountOverride({
        vaultId: "portable-media",
        sourceRefId: "media-archive",
        localRootUriOrPath: mappedMediaDir,
        offlineOnDevice: true,
      }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.setVaultMountOverride({
        vaultId: "portable-media",
        sourceRefId: "non-existent-source",
        offlineOnDevice: true,
      }),
      "SOURCE_NOT_FOUND",
    );
    await expectProtocolError(
      api.setVaultMountOverride({
        vaultId: "other-vault",
        sourceRefId: "media-archive",
        offlineOnDevice: true,
      }),
      "VAULT_SCOPE_VIOLATION",
    );

    // 3. Keep one source offline on device -> writes vault-mounts.json, preserves shared *.vault.jsonc.
    const offlineRes = await api.setVaultMountOverride({
      vaultId: "portable-media",
      sourceRefId: "ext-refs",
      offlineOnDevice: true,
    });
    expect(offlineRes.mountReport.offlineOnDeviceCount).toBe(1);
    expect(offlineRes.mountReport.unresolvedCount).toBe(1);
    expect(offlineRes.override?.offlineOnDevice).toBe(true);
    expect(readFileSync(manifestPath, "utf8")).toBe(initialManifestRaw);

    // 4. Locate local folder for media-archive -> resolves immediately in scanVaultTree.
    const mapRes = await api.setVaultMountOverride({
      vaultId: "portable-media",
      sourceRefId: "media-archive",
      localRootUriOrPath: mappedMediaDir,
    });
    expect(mapRes.mountReport.resolvedCount).toBe(2);
    expect(mapRes.mountReport.unresolvedCount).toBe(0);
    expect(mapRes.mountReport.offlineOnDeviceCount).toBe(1);
    expect(readFileSync(manifestPath, "utf8")).toBe(initialManifestRaw);

    const tree = await api.scanVaultTree({ vaultId: "portable-media" });
    const notesNode = tree.nodes.find((n) => n.sourceRefId === "notes");
    const mediaNode = tree.nodes.find((n) => n.sourceRefId === "media-archive");
    const extNode = tree.nodes.find((n) => n.sourceRefId === "ext-refs");
    expect(notesNode?.status).toBe("synced");
    expect(mediaNode?.status).toBe("synced");
    expect(mediaNode?.children?.some((c) => c.name === "chapter-01.cbz")).toBe(
      true,
    );
    expect(extNode?.status).toBe("offline");

    // 5. Reopening vault skips unresolved count and retains synced notes + graph projection.
    const reopened = await api.openVault({ vaultIdOrPath: manifestPath });
    expect(reopened.mountReport?.unresolvedCount).toBe(0);
    expect(reopened.mountReport?.offlineOnDeviceCount).toBe(1);

    const noteContent = await api.readNote({
      vaultId: "portable-media",
      filePath: join(notesDir, "synced-note.md"),
    });
    expect(noteContent.content).toContain(
      "Readable even when heavy media stays offline",
    );

    const graph = await api.projectGraph({ vaultId: "portable-media" });
    expect(graph.vaultId).toBe("portable-media");

    // 6. Clear override reverts source back to unmapped.
    const cleared = await api.setVaultMountOverride({
      vaultId: "portable-media",
      sourceRefId: "ext-refs",
      clearOverride: true,
    });
    expect(cleared.cleared).toBe(true);
    expect(cleared.mountReport.unresolvedCount).toBe(1);
    const statusCheck = await api.getVaultMountStatus({
      vaultId: "portable-media",
    });
    expect(statusCheck.unresolvedCount).toBe(1);

    unregister();
    host.dispose();
  });
});
