import { afterEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnvMap } from "@kveria/core";
import {
  packKvpkgFromEntries,
  type UtilityProcessFactory,
  type UtilityProcessLike,
} from "@kveria/plugin-host";
import {
  validatePluginInvokeMotionNodeRequest,
  validatePluginInvokeMotionNodeResult,
} from "@kveria/desktop-ipc";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  IpcProtocolError,
  registerIpcHandlers,
  type IpcErrorCode,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";
import {
  EXAMPLE_GENERATOR_MOTION_NODE,
  EXAMPLE_MOTION_PLUGIN_ID,
  runExampleMotionNode,
} from "../fixtures/plugin-motion-example.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-motion-ipc-"));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string): EnvMap {
  return {
    HOME: join(baseDir, "home"),
    XDG_CONFIG_HOME: join(baseDir, "xdg-config"),
    XDG_DATA_HOME: join(baseDir, "xdg-data"),
    XDG_STATE_HOME: join(baseDir, "xdg-state"),
    XDG_CACHE_HOME: join(baseDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(baseDir, "kveria-config"),
    KVERIA_DATA_PATH: join(baseDir, "kveria-data"),
    KVERIA_VAULT_PATH: join(baseDir, "kveria-vaults"),
    KVERIA_STATE_PATH: join(baseDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(baseDir, "kveria-cache"),
  };
}

function createInMemoryIpcPair(): {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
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
      return await handler(
        { senderFrame: { url: "app://kveria/index.html" } },
        payload,
      );
    },
  };
  return { ipcMain, ipcRenderer };
}

async function expectProtocolError(
  promise: Promise<unknown>,
  code: IpcErrorCode,
): Promise<void> {
  try {
    await promise;
    throw new Error(`Expected IpcProtocolError(${code}).`);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(IpcProtocolError);
    if (error instanceof IpcProtocolError) {
      expect(error.code).toBe(code);
    }
  }
}

function createMotionUtilityFactory(): {
  readonly factory: UtilityProcessFactory;
  readonly calls: Array<Record<string, unknown>>;
} {
  const calls: Array<Record<string, unknown>> = [];
  const factory: UtilityProcessFactory = (_entry, _args, opts) => {
    const emitter = new EventEmitter();
    const pluginId = opts?.env?.KVERIA_PLUGIN_ID ?? "unknown.plugin";
    const handle: UtilityProcessLike = Object.assign(emitter, {
      postMessage(payload: unknown) {
        const msg = payload as {
          readonly id?: string;
          readonly method?: string;
          readonly params?: Record<string, unknown>;
        };
        const method = msg.method ?? "unknown";
        const params = msg.params ?? {};
        calls.push({ pluginId, method, params });
        queueMicrotask(() => {
          if (method !== "motion.node.execute") {
            emitter.emit("message", { id: msg.id, result: { ok: true } });
            return;
          }
          const request = {
            nodeType: String(params.nodeType ?? ""),
            typeVersion: Number(params.typeVersion ?? 1),
            mode:
              params.mode === "behavior"
                ? ("behavior" as const)
                : ("generator" as const),
            nodeId: String(params.nodeId ?? ""),
            timeMs: Number(params.timeMs ?? 0),
            frame: Number(params.frame ?? 0),
            fps: Number(params.fps ?? 30),
            durationMs: Number(params.durationMs ?? 0),
            seed: Number(params.seed ?? 1),
            config:
              typeof params.config === "object" && params.config !== null
                ? (params.config as Record<string, unknown>)
                : {},
            ...(typeof params.actor === "object" && params.actor !== null
              ? { actor: params.actor as Record<string, unknown> }
              : {}),
          };
          emitter.emit("message", {
            id: msg.id,
            result: runExampleMotionNode(request),
          });
        });
      },
      kill() {
        return true;
      },
      terminate() {
        return Promise.resolve(0);
      },
    });
    return handle;
  };
  return { factory, calls };
}

function buildMotionPluginKvpkg(): {
  readonly bytes: Uint8Array;
  readonly manifest: Record<string, unknown>;
} {
  const manifest: Record<string, unknown> = {
    id: EXAMPLE_MOTION_PLUGIN_ID,
    name: "Example Motion Plugin",
    version: "0.1.0",
    kind: "workbench-panel",
    runtime: "js-utility",
    entryPoint: "dist/plugin.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["vault:read"],
    contributes: {
      motionNodes: [EXAMPLE_GENERATOR_MOTION_NODE],
    },
  };
  const packed = packKvpkgFromEntries([
    {
      path: "manifest.json",
      data: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`),
      mode: 0o644,
    },
    {
      path: "dist/plugin.js",
      data: new TextEncoder().encode("// stub utility entry\n"),
      mode: 0o644,
    },
  ]);
  return { bytes: packed.bundleBytes, manifest };
}

describe("Plugin motion node IPC validation", () => {
  test("validates request bounds, safe config JSON, and response envelopes", () => {
    const base = {
      pluginId: "com.example.motion",
      nodeType: "com.example.motion.particles",
      typeVersion: 1,
      nodeId: "gen-1",
      timeMs: 100,
      frame: 3,
      fps: 30,
      durationMs: 1000,
      config: { count: 4 },
    };
    const parsed = validatePluginInvokeMotionNodeRequest(base);
    expect(parsed.mode).toBeUndefined();
    expect(
      validatePluginInvokeMotionNodeRequest({ ...base, mode: "behavior" }).mode,
    ).toBe("behavior");
    expect(() =>
      validatePluginInvokeMotionNodeRequest({ ...base, mode: "other" }),
    ).toThrow();
    expect(() =>
      validatePluginInvokeMotionNodeRequest({ ...base, pluginId: "Bad/Id" }),
    ).toThrow();
    expect(() =>
      validatePluginInvokeMotionNodeRequest({ ...base, fps: 0 }),
    ).toThrow();
    expect(() =>
      validatePluginInvokeMotionNodeRequest({ ...base, cpu: 1 }),
    ).not.toThrow();
    expect(() =>
      validatePluginInvokeMotionNodeRequest({
        ...base,
        config: { label: "bad\u0000value" },
      }),
    ).toThrow();
    expect(() =>
      validatePluginInvokeMotionNodeRequest({
        ...base,
        config: JSON.parse('{"__proto__":{"polluted":true}}'),
      }),
    ).toThrow();
    expect(() =>
      validatePluginInvokeMotionNodeRequest({
        ...base,
        config: { label: "x".repeat(300_000) },
      }),
    ).toThrow();
    expect(
      validatePluginInvokeMotionNodeResult({
        output: { nodes: [], edges: [], strokes: [], tracks: [] },
        usage: { steps: 1 },
      }),
    ).toEqual({
      output: { nodes: [], edges: [], strokes: [], tracks: [] },
      usage: { steps: 1 },
    });
    expect(() =>
      validatePluginInvokeMotionNodeResult({
        output: { nodes: [], edges: [], strokes: [] },
        leaked: "secret",
      }),
    ).toThrow();
    expect(() =>
      validatePluginInvokeMotionNodeResult({
        output: { nodes: "bad", edges: [], strokes: [] },
      }),
    ).toThrow();
    expect(() =>
      validatePluginInvokeMotionNodeResult({
        events: [{ name: "bad name" }],
      }),
    ).toThrow();
  });
});

describe("Plugin motion node Electron IPC wiring", () => {
  test("exposes active motion descriptors and invokes sandboxed runtime through validated IPC", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const { factory, calls } = createMotionUtilityFactory();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-19T12:00:00.000Z",
      watcherOptions: { enabled: false },
      pluginOptions: {
        offlineMode: false,
        dispatcherOptions: { utilityProcessFactory: factory },
      },
    });
    try {
      const pair = createInMemoryIpcPair();
      registerIpcHandlers(pair.ipcMain, host);
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      await api.createVault({
        name: "Motion Vault",
        rootPath: join(root, "motion-vault"),
        initialNoteName: "welcome.md",
        initialNoteContent: "# Welcome\n",
        createdAt: "2026-12-19T12:00:00.000Z",
      });
      const { bytes } = buildMotionPluginKvpkg();
      const bundlePath = join(root, "motion.kvpkg");
      writeFileSync(bundlePath, bytes);
      await api.installLocalPlugin({ bundlePath });
      await api.enablePlugin({
        pluginId: EXAMPLE_MOTION_PLUGIN_ID,
        scope: "profile",
      });
      await api.grantPluginCapabilities({
        pluginId: EXAMPLE_MOTION_PLUGIN_ID,
        capabilities: ["vault:read"],
        autoActivate: true,
      });
      const active = await api.getActivePluginContributions();
      expect(active.catalog.motionNodes).toHaveLength(1);
      expect(active.catalog.motionNodes?.[0]?.node.type).toBe(
        "com.example.motion.particles",
      );
      expect(active.catalog.motionNodes?.[0]?.node.role).toBe("generator");

      const result = await api.invokePluginMotionNode({
        pluginId: EXAMPLE_MOTION_PLUGIN_ID,
        nodeType: "com.example.motion.particles",
        typeVersion: 1,
        mode: "generator",
        nodeId: "plugin-gen",
        timeMs: 100,
        frame: 3,
        fps: 30,
        durationMs: 1000,
        seed: 3,
        config: { count: 2, label: "Dot" },
      });
      expect(result.output?.nodes).toHaveLength(2);
      expect(
        (result.output?.nodes[0] as { readonly title?: string }).title,
      ).toBe("Dot 1");
      expect(calls.some((call) => call.method === "motion.node.execute")).toBe(
        true,
      );
      // Validates nested response and clean error mapping for invalid payload.
      await expectProtocolError(
        api.invokePluginMotionNode({
          pluginId: EXAMPLE_MOTION_PLUGIN_ID,
          nodeType: "bad type",
          typeVersion: 1,
          nodeId: "plugin-gen",
          timeMs: 0,
          frame: 0,
          fps: 30,
          durationMs: 0,
        }),
        "INVALID_IDENTIFIER",
      );

      await api.disablePlugin({
        pluginId: EXAMPLE_MOTION_PLUGIN_ID,
        scope: "profile",
      });
      const afterDisable = await api.getActivePluginContributions();
      expect(afterDisable.catalog.motionNodes).toHaveLength(0);
      await expectProtocolError(
        api.invokePluginMotionNode({
          pluginId: EXAMPLE_MOTION_PLUGIN_ID,
          nodeType: "com.example.motion.particles",
          typeVersion: 1,
          nodeId: "plugin-gen",
          timeMs: 0,
          frame: 0,
          fps: 30,
          durationMs: 0,
        }),
        "PLUGIN_NOT_FOUND",
      );
    } finally {
      await host.dispose();
    }
  });
});
