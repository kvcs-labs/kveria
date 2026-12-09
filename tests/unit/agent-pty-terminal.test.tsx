import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  IPC_CHANNELS,
  IPC_EVENT_CHANNELS,
  IpcProtocolError,
  createKveriaMainHost,
  createKveriaPreloadApi,
  createPtySessionManager,
  registerIpcHandlers,
  type IpcErrorCode,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererEventListener,
  type IpcRendererLike,
  type NodePtyExitEvent,
  type NodePtyModuleLike,
  type NodePtyProcessLike,
  type NodePtySpawnOptions,
  type PtyDataEvent,
  type PtyExitEvent,
} from "../../apps/desktop/electron/index.ts";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  AgentTerminalDrawer,
  TERMINAL_I18N_DICTIONARY,
  createCspSafeXtermDocument,
  getTerminalTranslations,
} from "../../apps/desktop/src/terminal/index.ts";

const createdTempDirs: string[] = [];
const originalWindow = (globalThis as { window?: unknown }).window;
const originalCssStyleSheet = (globalThis as { CSSStyleSheet?: unknown })
  .CSSStyleSheet;

function makeTempDir(prefix = "kveria-pty-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  createdTempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string) {
  return {
    HOME: join(baseDir, "home"),
    PATH: "/usr/bin:/bin",
    LANG: "en_US.UTF-8",
    LC_ALL: "en_US.UTF-8",
    XDG_CONFIG_HOME: join(baseDir, "xdg-config"),
    XDG_DATA_HOME: join(baseDir, "xdg-data"),
    XDG_STATE_HOME: join(baseDir, "xdg-state"),
    XDG_CACHE_HOME: join(baseDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(baseDir, "kveria-config"),
    KVERIA_VAULT_PATH: join(baseDir, "kveria-vaults"),
    KVERIA_DATA_PATH: join(baseDir, "kveria-data"),
    KVERIA_STATE_PATH: join(baseDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(baseDir, "kveria-cache"),
    OPENAI_API_KEY: ["sk", "synthetic", "openai", "0001"].join("-"),
    ANTHROPIC_API_KEY: ["sk", "ant", "synthetic", "0002"].join("-"),
    OPENCODE_GO_API_KEY: ["oc", "synthetic", "0003"].join("-"),
  } as const;
}

interface MockPtyRecord {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: NodePtySpawnOptions;
  readonly writes: string[];
  readonly resizes: Array<{ readonly cols: number; readonly rows: number }>;
  killed: boolean;
  emitData: (chunk: string) => void;
  emitExit: (exitCode: number, signal?: number) => void;
}

function createMockNodePtyHarness(): {
  readonly nodePtyModule: NodePtyModuleLike;
  readonly spawned: MockPtyRecord[];
} {
  let nextPid = 4100;
  const spawned: MockPtyRecord[] = [];

  const nodePtyModule: NodePtyModuleLike = {
    spawn(command, args, options) {
      nextPid += 1;
      let dataListener: ((data: string) => void) | null = null;
      let exitListener: ((event: NodePtyExitEvent) => void) | null = null;

      const record: MockPtyRecord = {
        command,
        args: [...args],
        options,
        writes: [],
        resizes: [],
        killed: false,
        emitData(chunk) {
          dataListener?.(chunk);
        },
        emitExit(exitCode, signal) {
          exitListener?.({
            exitCode,
            ...(signal !== undefined ? { signal } : {}),
          });
        },
      };
      spawned.push(record);

      const proc: NodePtyProcessLike = {
        pid: nextPid,
        cols: options.cols,
        rows: options.rows,
        onData(listener) {
          dataListener = listener;
          return {
            dispose() {
              if (dataListener === listener) {
                dataListener = null;
              }
            },
          };
        },
        onExit(listener) {
          exitListener = listener;
          return {
            dispose() {
              if (exitListener === listener) {
                exitListener = null;
              }
            },
          };
        },
        write(data) {
          record.writes.push(data);
        },
        resize(cols, rows) {
          record.resizes.push({ cols, rows });
        },
        kill() {
          record.killed = true;
        },
      };
      return proc;
    },
  };

  return { nodePtyModule, spawned };
}

function createEventAwareIpcPair(): {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
  readonly emitToRenderer: (channel: string, payload?: unknown) => void;
} {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  const listeners = new Map<string, Set<IpcRendererEventListener>>();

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
        throw new Error(`No IPC handler registered for ${channel}`);
      }
      return await handler(
        { senderFrame: { url: "app://kveria/index.html" } },
        payload,
      );
    },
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

  const emitToRenderer = (channel: string, payload?: unknown): void => {
    const channelListeners = listeners.get(channel);
    if (channelListeners === undefined) {
      return;
    }
    for (const listener of channelListeners) {
      listener({}, payload);
    }
  };

  return { ipcMain, ipcRenderer, emitToRenderer };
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
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Agent PTY Host & 6-Layer Capability Lattice", () => {
  test("fails closed by default and enforces all 6 layers before spawning node-pty", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const { nodePtyModule, spawned } = createMockNodePtyHarness();

    // Default manager has profileGrantMode: "deny" -> PTY_CAPABILITY_DENIED.
    const defaultDenied = createPtySessionManager({
      env,
      defaultCwd: tempDir,
      ptyFactory: (cmd, args, opts) =>
        nodePtyModule.spawn(cmd, [...args], opts),
    });
    await expectProtocolError(
      defaultDenied.openSession({ command: "sh" }),
      "PTY_CAPABILITY_DENIED",
    );
    expect(spawned).toHaveLength(0);

    // Prompt mode without approval -> PTY_APPROVAL_REQUIRED.
    const promptUnapproved = createPtySessionManager({
      env,
      defaultCwd: tempDir,
      profileGrantMode: "prompt",
      ptyFactory: (cmd, args, opts) =>
        nodePtyModule.spawn(cmd, [...args], opts),
    });
    await expectProtocolError(
      promptUnapproved.openSession({ command: "sh" }),
      "PTY_APPROVAL_REQUIRED",
    );
    expect(spawned).toHaveLength(0);

    // Layer 1, 2, 3, 5, 6 lattice failures all fail closed.
    const layerCases = [
      { manifestCapabilities: [] },
      {
        expectedManifestSha256: "a".repeat(64),
        actualManifestSha256: "b".repeat(64),
      },
      { globalPluginsEnabled: false },
      { allowedVaultIds: ["vault-a"], activeVaultId: "vault-b" },
      { runtimeSandboxPassed: false },
    ] as const;

    for (const overrideCtx of layerCases) {
      const blocked = createPtySessionManager({
        env,
        defaultCwd: tempDir,
        profileGrantMode: "allow",
        capabilityContext: {
          profileGrantMode: "allow",
          ...overrideCtx,
        },
        ptyFactory: (cmd, args, opts) =>
          nodePtyModule.spawn(cmd, [...args], opts),
      });
      await expectProtocolError(
        blocked.openSession({ command: "sh" }),
        "PTY_CAPABILITY_DENIED",
      );
    }
    expect(spawned).toHaveLength(0);

    // Prompt with explicit approvalHandler returning true succeeds.
    const promptApproved = createPtySessionManager({
      env,
      defaultCwd: tempDir,
      profileGrantMode: "prompt",
      approvalHandler: () => true,
      ptyFactory: (cmd, args, opts) =>
        nodePtyModule.spawn(cmd, [...args], opts),
    });
    const session = await promptApproved.openSession({ command: "sh" });
    expect(session.command).toBe("sh");
    expect(spawned).toHaveLength(1);
    promptApproved.disposeAll();
  });

  test("surfaces PTY_UNAVAILABLE when node-pty cannot be loaded and no ptyFactory is injected", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const manager = createPtySessionManager({
      env,
      defaultCwd: tempDir,
      profileGrantMode: "allow",
      nodePtyImporter: () =>
        Promise.reject(new Error("Cannot find module 'node-pty'")),
    });

    await expectProtocolError(
      manager.openSession({ command: "sh" }),
      "PTY_UNAVAILABLE",
    );
  });

  test("rejects prototype pollution, unsafe commands, ephemeral runners, out-of-bounds dimensions, cwd escape, and >8 sessions", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const allowedDir = join(tempDir, "workspace");
    const outsideDir = join(tempDir, "outside");
    const { nodePtyModule } = createMockNodePtyHarness();

    const host = createKveriaMainHost({
      env,
      ptyOptions: {
        defaultCwd: allowedDir,
        allowedCwds: [allowedDir],
        profileGrantMode: "allow",
        ptyFactory: (cmd, args, opts) =>
          nodePtyModule.spawn(cmd, [...args], opts),
      },
    });
    const { ipcMain, ipcRenderer } = createEventAwareIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    // Prototype pollution payloads.
    const pollutedOpen = JSON.parse(
      '{"__proto__":{"pwned":true},"command":"sh"}',
    ) as unknown;
    await expectProtocolError(
      ipcRenderer.invoke(IPC_CHANNELS.ptyOpen, pollutedOpen),
      "PROTOTYPE_POLLUTION_REJECTED",
    );

    // Unsafe commands & ephemeral runners.
    for (const badCmd of [
      "",
      "   ",
      "sh\0",
      "sh; whoami",
      "sh && id",
      "$(whoami)",
      "npx",
      "npx.cmd",
      "/usr/local/bin/bunx",
      "C:\\tools\\bunx.exe",
    ]) {
      await expectProtocolError(
        api.openPty({ command: badCmd }),
        "INVALID_PAYLOAD",
      );
    }

    // Shell metacharacters inside args.
    await expectProtocolError(
      api.openPty({ command: "sh", args: ["-c", "echo hi; rm -rf /"] }),
      "INVALID_PAYLOAD",
    );

    // Out-of-bounds cols/rows.
    await expectProtocolError(
      api.openPty({ command: "sh", cols: 19, rows: 24 }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.openPty({ command: "sh", cols: 401, rows: 24 }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.openPty({ command: "sh", cols: 80, rows: 4 }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.openPty({ command: "sh", cols: 80, rows: 121 }),
      "INVALID_PAYLOAD",
    );

    // Outside allowedCwds confinement.
    await expectProtocolError(
      api.openPty({ command: "sh", cwd: outsideDir }),
      "PTY_CAPABILITY_DENIED",
    );

    // Bounded concurrent sessions (max 8).
    const sessionIds: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const opened = await api.openPty({ command: "sh" });
      sessionIds.push(opened.sessionId);
    }
    expect(sessionIds).toHaveLength(8);
    await expectProtocolError(
      api.openPty({ command: "sh" }),
      "PTY_LIMIT_EXCEEDED",
    );

    host.dispose();
  });

  test("round-trips openPty -> writePty -> redacted data -> resizePty -> closePty -> exit with env scrubbing", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const { nodePtyModule, spawned } = createMockNodePtyHarness();

    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-09T18:10:00.000Z",
      ptyOptions: {
        defaultCwd: tempDir,
        profileGrantMode: "allow",
        nodePtyImporter: () => Promise.resolve(nodePtyModule),
      },
    });

    const { ipcMain, ipcRenderer, emitToRenderer } = createEventAwareIpcPair();
    registerIpcHandlers(ipcMain, host);
    host.attachWebContents({
      send(channel, payload) {
        emitToRenderer(channel, payload);
      },
    });

    const api = createKveriaPreloadApi(ipcRenderer);
    const receivedData: PtyDataEvent[] = [];
    const receivedExits: PtyExitEvent[] = [];
    const unsubData = api.onPtyData((event) => {
      receivedData.push(event);
    });
    const unsubExit = api.onPtyExit((event) => {
      receivedExits.push(event);
    });

    const opened = await api.openPty({
      command: "sh",
      args: ["-l"],
      cols: 100,
      rows: 32,
    });
    expect(opened.command).toBe("sh");
    expect(opened.cols).toBe(100);
    expect(opened.rows).toBe(32);
    expect(opened.createdAt).toBe("2026-12-09T18:10:00.000Z");

    // Verify environment allowlisting & K-10 secret scrubbing.
    const spawnEnv = spawned[0]!.options.env;
    expect(spawnEnv.TERM).toBe("xterm-256color");
    expect(spawnEnv.KVERIA_CONFIG_PATH).toBe(env.KVERIA_CONFIG_PATH);
    expect(spawnEnv.XDG_CONFIG_HOME).toBe(env.XDG_CONFIG_HOME);
    expect(spawnEnv.PATH).toBe(env.PATH);
    expect(spawnEnv.HOME).toBe(env.HOME);
    expect(spawnEnv.LANG).toBe(env.LANG);
    expect(spawnEnv.LC_ALL).toBe(env.LC_ALL);
    expect(spawnEnv.OPENAI_API_KEY).toBeUndefined();
    expect(spawnEnv.ANTHROPIC_API_KEY).toBeUndefined();
    expect(spawnEnv.OPENCODE_GO_API_KEY).toBeUndefined();

    // Write & resize.
    await api.writePty({ sessionId: opened.sessionId, data: "echo hello\r" });
    await api.resizePty({ sessionId: opened.sessionId, cols: 120, rows: 40 });
    expect(spawned[0]!.writes).toEqual(["echo hello\r"]);
    expect(spawned[0]!.resizes).toEqual([{ cols: 120, rows: 40 }]);

    // K-10 redaction on outbound PTY data chunks (synthetic strings constructed dynamically).
    const syntheticOpenAi = ["sk", "proj", "synthetic00000042"].join("-");
    const syntheticBearer = ["Bearer", "tok_synthetic_00000042"].join(" ");
    const syntheticGh = ["ghp", "synthetic00000042"].join("_");
    spawned[0]!.emitData(
      `ok auth=${syntheticBearer} key=${syntheticOpenAi} gh=${syntheticGh}\n`,
    );

    expect(receivedData).toHaveLength(1);
    const chunk = receivedData[0]!.data;
    expect(chunk).not.toContain(syntheticOpenAi);
    expect(chunk).not.toContain("tok_synthetic_00000042");
    expect(chunk).not.toContain(syntheticGh);
    expect(chunk).toContain("[REDACTED]");

    // Emit exit on a second session to verify kveria:pty:exit push channel.
    const second = await api.openPty({ command: "sh" });
    spawned[1]!.emitExit(0);
    expect(receivedExits).toEqual([
      { sessionId: second.sessionId, exitCode: 0 },
    ]);

    // Idempotent closePty.
    const firstClose = await api.closePty({ sessionId: opened.sessionId });
    const secondClose = await api.closePty({ sessionId: opened.sessionId });
    expect(firstClose).toEqual({ sessionId: opened.sessionId, closed: true });
    expect(secondClose).toEqual({ sessionId: opened.sessionId, closed: false });
    expect(spawned[0]!.killed).toBe(true);

    unsubData();
    unsubExit();
    host.dispose();
    expect(IPC_EVENT_CHANNELS.ptyData).toBe("kveria:pty:data");
    expect(IPC_EVENT_CHANNELS.ptyExit).toBe("kveria:pty:exit");
  });
});

describe("Agent Terminal Drawer UI, Store & Bilingual i18n", () => {
  test("enforces 100% en and zh-CN TERMINAL_I18N_DICTIONARY key parity", () => {
    const enKeys = Object.keys(TERMINAL_I18N_DICTIONARY.en).sort();
    const zhKeys = Object.keys(TERMINAL_I18N_DICTIONARY["zh-CN"]).sort();
    expect(zhKeys).toEqual(enKeys);

    const en = getTerminalTranslations("en");
    const zh = getTerminalTranslations("zh-CN");
    for (const key of enKeys) {
      const typedKey = key as keyof typeof en;
      expect(en[typedKey].trim().length).toBeGreaterThan(0);
      expect(zh[typedKey].trim().length).toBeGreaterThan(0);
    }
  });

  test("store collapses drawer by default, gates PTY spawn behind approval, and handles session lifecycle", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    expect(store.getState().agentTerminalOpen).toBe(false);
    expect(store.getState().ptyCapabilityApproved).toBe(false);

    // First-launch / normal Layer-0 rendering does not expose terminal drawer.
    const defaultHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(defaultHtml).not.toContain(
      'data-testid="kveria-agent-terminal-drawer"',
    );

    // Attempt to open session while unapproved fails closed.
    const blockedResult = await store
      .getState()
      .openPtySession({ command: "sh" });
    expect(blockedResult).toBeNull();
    expect(store.getState().ptyError).toBe(
      getTerminalTranslations("en").errorApprovalRequired,
    );

    // Wire mocked window.kveria bridge and approve pty:spawn.
    const closedIds: string[] = [];
    const writes: Array<{ readonly sessionId: string; readonly data: string }> =
      [];
    const mockWindow = {
      kveria: {
        openPty(req: {
          readonly command: string;
          readonly cols?: number;
          readonly rows?: number;
        }) {
          return Promise.resolve({
            sessionId: "pty-mock-1",
            pid: 9001,
            command: req.command,
            cwd: "/workspace",
            cols: req.cols ?? 80,
            rows: req.rows ?? 24,
            createdAt: "2026-12-09T18:10:00.000Z",
          });
        },
        writePty(req: { readonly sessionId: string; readonly data: string }) {
          writes.push(req);
          return Promise.resolve();
        },
        resizePty() {
          return Promise.resolve();
        },
        closePty(req: { readonly sessionId: string }) {
          closedIds.push(req.sessionId);
          return Promise.resolve({ sessionId: req.sessionId, closed: true });
        },
      },
    };
    (globalThis as { window?: unknown }).window = mockWindow;

    store.getState().setPtyCapabilityApproved(true);
    const created = await store.getState().openPtySession({ command: "sh" });
    expect(created).not.toBeNull();
    expect(created?.sessionId).toBe("pty-mock-1");
    expect(store.getState().ptySessions).toHaveLength(1);

    await store.getState().writePtySession("pty-mock-1", "pwd\r");
    expect(writes).toEqual([{ sessionId: "pty-mock-1", data: "pwd\r" }]);

    store.getState().appendPtySessionOutput("pty-mock-1", "/workspace\r\n");
    expect(store.getState().ptySessions[0]?.outputBuffer).toBe(
      "/workspace\r\n",
    );

    store.getState().toggleAgentTerminal();
    delete (globalThis as { window?: unknown }).window;
    const openEnHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(openEnHtml).toContain("Agent Terminal Multiplexer");
    expect(openEnHtml).toContain("Unlocked (pty:spawn)");
    expect(openEnHtml).toContain("/workspace");
    expect(openEnHtml).not.toContain("<style");

    store.getState().selectLocale("zh-CN");
    const openZhHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(openZhHtml).toContain("Agent 多路终端");
    expect(openZhHtml).toContain("已解锁 (pty:spawn)");

    (globalThis as { window?: unknown }).window = mockWindow;
    store.getState().clearPtySessionOutput("pty-mock-1");
    expect(store.getState().ptySessions[0]?.outputBuffer).toBe("");

    store.getState().markPtySessionExited("pty-mock-1", 0);
    expect(store.getState().ptySessions[0]?.status).toBe("exited");

    await store.getState().closePtySession("pty-mock-1");
    expect(closedIds).toEqual(["pty-mock-1"]);
    expect(store.getState().ptySessions).toHaveLength(0);
  });

  test("AgentTerminalDrawer SSR renders locked posture and empty state cleanly in en and zh-CN", () => {
    const noop = () => {};
    const enHtml = renderToStaticMarkup(
      <AgentTerminalDrawer
        locale="en"
        theme="dark"
        capabilityApproved={false}
        sessions={[]}
        activeSessionId={null}
        notice={null}
        error={null}
        onToggleCapabilityApproval={noop}
        onStartSession={noop}
        onSelectSession={noop}
        onWriteSession={noop}
        onResizeSession={noop}
        onClearOutput={noop}
        onCloseSession={noop}
        onHideDrawer={noop}
        onDismissBanner={noop}
      />,
    );
    expect(enHtml).toContain("Agent Terminal Multiplexer");
    expect(enHtml).toContain("Locked — Explicit Approval Required");
    expect(enHtml).toContain("Approve pty:spawn");
    expect(enHtml).toContain("Hide Drawer");
    expect(enHtml).not.toContain("<style");

    const zhHtml = renderToStaticMarkup(
      <AgentTerminalDrawer
        locale="zh-CN"
        theme="light"
        capabilityApproved={false}
        sessions={[]}
        activeSessionId={null}
        notice={null}
        error={null}
        onToggleCapabilityApproval={noop}
        onStartSession={noop}
        onSelectSession={noop}
        onWriteSession={noop}
        onResizeSession={noop}
        onClearOutput={noop}
        onCloseSession={noop}
        onHideDrawer={noop}
        onDismissBanner={noop}
      />,
    );
    expect(zhHtml).toContain("Agent 多路终端");
    expect(zhHtml).toContain("已锁定 — 需显式授权 pty:spawn");
    expect(zhHtml).toContain("隐藏面板");
  });

  test("createCspSafeXtermDocument routes <style> to adoptedStyleSheets and style attributes to CSSOM", () => {
    const syncedTexts: string[] = [];
    class MockStyleSheet {
      replaceSync(text: string): void {
        syncedTexts.push(text);
      }
    }
    (globalThis as { CSSStyleSheet?: unknown }).CSSStyleSheet = MockStyleSheet;

    try {
      const styleCalls: { prop: string; value: string; priority?: string }[] =
        [];
      const removedProps: string[] = [];
      const attrs = new Map<string, string>();
      const makeElement = () => ({
        hidden: false,
        style: {
          setProperty(prop: string, value: string, priority?: string): void {
            styleCalls.push({ prop, value, priority });
          },
          removeProperty(prop: string): string {
            removedProps.push(prop);
            return "";
          },
        },
        setAttribute(name: string, val: string): void {
          attrs.set(name, val);
        },
        getAttribute(name: string): string | null {
          return attrs.get(name) ?? null;
        },
        removeAttribute(name: string): void {
          attrs.delete(name);
        },
        remove(): void {},
      });

      const createdTags: string[] = [];
      const mockCreateElement = (tag: string) => {
        createdTags.push(tag);
        return makeElement();
      };
      const mockDoc = {
        createElement: mockCreateElement,
      } as unknown as Document;

      const mockShadow = {
        adoptedStyleSheets: [] as unknown[],
      } as unknown as ShadowRoot;

      const handle = createCspSafeXtermDocument(mockDoc, mockShadow);
      const styleNode = handle.documentProxy.createElement("style");
      expect(createdTags[0]).toBe("span");
      expect(mockShadow.adoptedStyleSheets).toHaveLength(1);

      styleNode.textContent = ".xterm-rows { color: red; }";
      expect(syncedTexts).toEqual([".xterm-rows { color: red; }"]);

      const divNode = handle.documentProxy.createElement("div");
      divNode.setAttribute(
        "style",
        "background-color: #112233 !important; top: 12px",
      );
      expect(attrs.has("style")).toBe(false);
      expect(divNode.getAttribute("style")).toContain("background-color");
      expect(styleCalls).toEqual([
        {
          prop: "background-color",
          value: "#112233",
          priority: "important",
        },
        { prop: "top", value: "12px", priority: "" },
      ]);

      divNode.removeAttribute("style");
      expect(removedProps).toEqual(["background-color", "top"]);
      expect(divNode.getAttribute("style")).toBeNull();

      styleNode.remove();
      expect(mockShadow.adoptedStyleSheets).toHaveLength(0);

      // Scoped override catches direct doc.createElement("style") calls (e.g. CoreBrowserService.mainDocument)
      // and restores original doc.createElement even if the callback throws.
      const scopedResult = handle.runWithScopedCreateElement(() => {
        const innerStyle = mockDoc.createElement("style");
        innerStyle.textContent = ".xterm-viewport::-webkit-scrollbar { }";
        return syncedTexts.length;
      });
      expect(scopedResult).toBe(2);
      expect(mockShadow.adoptedStyleSheets).toHaveLength(1);
      expect(
        Object.getOwnPropertyDescriptor(mockDoc, "createElement")?.value,
      ).toBe(mockCreateElement);

      expect(() =>
        handle.runWithScopedCreateElement(() => {
          throw new Error("boom");
        }),
      ).toThrow("boom");
      expect(
        Object.getOwnPropertyDescriptor(mockDoc, "createElement")?.value,
      ).toBe(mockCreateElement);

      handle.dispose();
      expect(mockShadow.adoptedStyleSheets).toHaveLength(0);
    } finally {
      if (originalCssStyleSheet === undefined) {
        delete (globalThis as { CSSStyleSheet?: unknown }).CSSStyleSheet;
      } else {
        (globalThis as { CSSStyleSheet?: unknown }).CSSStyleSheet =
          originalCssStyleSheet;
      }
    }
  });
});
