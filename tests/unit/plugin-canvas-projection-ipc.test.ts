import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  attachLinkedCanvasView,
  createCanvasNode,
  createEmptyCanvasDocument,
  decodeCanvasLinkedViewMetadata,
} from "@kveria/canvas/core";
import type { EnvMap } from "@kveria/core";
import {
  packKvpkgFromEntries,
  type UtilityProcessFactory,
  type UtilityProcessLike,
} from "@kveria/plugin-host";
import {
  IPC_CHANNELS,
  validatePluginCanvasNodeCatalog,
  validatePluginProjectCanvasRequest,
  validatePluginProjectCanvasResult,
  validatePluginReadCanvasNodeRendererRequest,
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

const tempDirs: string[] = [];
const PROJECTION_PLUGIN_ID = "org.kveria.projection";

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-projection-ipc-"));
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

function createProjectionUtilityFactory(): {
  readonly factory: UtilityProcessFactory;
  readonly calls: Array<Record<string, unknown>>;
} {
  const calls: Array<Record<string, unknown>> = [];
  const factory: UtilityProcessFactory = async () => {
    const emitter = new EventEmitter();
    const handle: UtilityProcessLike = Object.assign(emitter, {
      postMessage(payload: unknown) {
        const msg = payload as {
          readonly id?: string;
          readonly method?: string;
          readonly params?: Record<string, unknown>;
        };
        calls.push(msg as unknown as Record<string, unknown>);
        const params = msg.params ?? {};
        const mode = (params.params as Record<string, unknown> | undefined)
          ?.mode;
        queueMicrotask(() => {
          if (msg.method !== "canvas.project") {
            emitter.emit("message", { id: msg.id, result: { ok: true } });
            return;
          }
          const source = (params.source ?? {}) as Record<string, unknown>;
          const doc = {
            ...createEmptyCanvasDocument({
              id: "projected-graph",
              title: "Projected",
            }),
            nodes: [
              createCanvasNode("note", {
                id: "n1",
                title: `Projected ${String(source.relativePath ?? "")}`,
                text: String(source.sourceSha256 ?? "").slice(0, 8),
              }),
            ],
          };
          if (mode === "invalid") {
            emitter.emit("message", {
              id: msg.id,
              result: { document: { format: "bad", schemaVersion: 1 } },
            });
            return;
          }
          if (mode === "html") {
            emitter.emit("message", {
              id: msg.id,
              result: {
                document: {
                  ...doc,
                  nodes: [
                    {
                      ...doc.nodes[0],
                      data: {
                        ...doc.nodes[0]!.data,
                        text: "<script>alert(1)</script>",
                      },
                    },
                  ],
                },
              },
            });
            return;
          }
          emitter.emit("message", {
            id: msg.id,
            result: { document: doc, warnings: ["Projected visible slice"] },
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

function buildProjectionPluginKvpkg(): Uint8Array {
  const manifest = {
    id: PROJECTION_PLUGIN_ID,
    name: "Projection Plugin",
    version: "0.1.0",
    kind: "workbench-panel",
    runtime: "js-utility",
    entryPoint: "dist/plugin.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["vault:read", "ui:panel"],
    networkAllow: [],
    contributes: {
      fileViewers: [
        {
          id: "node-graph",
          label: "Node Graph",
          extensions: [".json"],
          panelKind: "canvas-projection",
          readOnly: true,
          projection: {
            method: "canvas.project",
            timeoutMs: 2_000,
            maxPayloadBytes: 262_144,
          },
        },
      ],
    },
  };
  return packKvpkgFromEntries([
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
  ]).bundleBytes;
}

function buildCanvasNodePluginKvpkg(): {
  readonly bundleBytes: Uint8Array;
  readonly html: string;
  readonly sha256: string;
} {
  const html = "<!doctype html><html><body>sandbox node</body></html>";
  const sha256 = createHash("sha256").update(html).digest("hex");
  const manifest = {
    id: PROJECTION_PLUGIN_ID,
    name: "Projection Plugin",
    version: "0.1.0",
    kind: "workbench-panel",
    runtime: "js-utility",
    entryPoint: "dist/plugin.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["ui:panel"],
    networkAllow: [],
    contributes: {
      canvasNodes: [
        {
          type: "org.kveria.projection.widget",
          typeVersion: 1,
          label: "Projection Widget",
          description: "Sandboxed Canvas widget.",
          category: "plugins",
          icon: "widget",
          inputs: [],
          outputs: [],
          configSchema: { fields: [] },
          defaultData: {},
          renderer: {
            tier: "sandboxed",
            entry: "ui/renderer.html",
            sha256,
            capabilities: ["node.read"],
          },
          exportCapabilities: [],
          agentDescription: "Sandboxed projection widget node.",
        },
      ],
    },
  };
  const bundleBytes = packKvpkgFromEntries([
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
    {
      path: "ui/renderer.html",
      data: new TextEncoder().encode(html),
      mode: 0o644,
    },
  ]).bundleBytes;
  return { bundleBytes, html, sha256 };
}

describe("Plugin Canvas projection IPC protocol validation", () => {
  test("validates projectCanvas requests and rejects bad params/mode/bounds", () => {
    const base = {
      pluginId: "org.kveria.projection",
      viewerId: "node-graph",
      filePath: "/vault/graphs/data.json",
      vaultId: "vault-1",
      sourceRefId: "notes",
      params: { horizon: 2, scope: "main" },
      mode: "linked",
      timeoutMs: 1000,
    };
    const parsed = validatePluginProjectCanvasRequest(base);
    expect(parsed.mode).toBe("linked");
    expect(parsed.params).toEqual({ horizon: 2, scope: "main" });

    for (const bad of [
      { ...base, pluginId: "Bad/Id" },
      { ...base, viewerId: "bad viewer" },
      { ...base, filePath: "" },
      { ...base, mode: "snapshot2" },
      { ...base, timeoutMs: 50 },
      { ...base, timeoutMs: 30_001 },
      { ...base, params: { "bad key": 1 } },
      { ...base, params: { label: "<script>x</script>" } },
      { ...base, params: { text: "x".repeat(40_000) } },
      { ...base, params: JSON.parse('{"__proto__":{"x":1}}') },
    ]) {
      expect(() => validatePluginProjectCanvasRequest(bad)).toThrow();
    }
  });

  test("validates projected result binding/document consistency and warnings", () => {
    const binding = {
      pluginId: "org.kveria.projection",
      viewerId: "node-graph",
      sourceRefId: "notes",
      relativePath: "graphs/data.json",
      sourceSha256: "a".repeat(64),
      params: { horizon: 1 },
    };
    const document = attachLinkedCanvasView(
      createEmptyCanvasDocument({ id: "projected" }),
      { mode: "linked", binding },
    );
    const valid = validatePluginProjectCanvasResult({
      pluginId: "org.kveria.projection",
      viewerId: "node-graph",
      binding,
      document,
      warnings: ["Projected visible slice"],
    });
    expect(valid.document.format).toBe("kveria.canvas");

    expect(() =>
      validatePluginProjectCanvasResult({
        pluginId: "org.kveria.projection",
        viewerId: "node-graph",
        binding: { ...binding, sourceSha256: "b".repeat(64) },
        document,
      }),
    ).toThrow();
    expect(() =>
      validatePluginProjectCanvasResult({
        pluginId: "org.kveria.projection",
        viewerId: "node-graph",
        binding,
        document: createEmptyCanvasDocument({ id: "missing-meta" }),
      }),
    ).toThrow();
    expect(() =>
      validatePluginProjectCanvasResult({
        pluginId: "org.kveria.projection",
        viewerId: "node-graph",
        binding,
        document,
        warnings: ["<script>alert(1)</script>"],
      }),
    ).toThrow();
    expect(() =>
      validatePluginProjectCanvasResult({
        pluginId: "org.kveria.projection",
        viewerId: "node-graph",
        binding,
        document,
        leaked: true,
      }),
    ).toThrow();
  });
  test("validates readCanvasNodeRenderer requests and catalog descriptors", () => {
    expect(
      validatePluginReadCanvasNodeRendererRequest({
        pluginId: "org.kveria.projection",
        nodeType: "org.kveria.projection.widget",
        typeVersion: 1,
      }),
    ).toEqual({
      pluginId: "org.kveria.projection",
      nodeType: "org.kveria.projection.widget",
      typeVersion: 1,
    });
    for (const bad of [
      {
        pluginId: "Bad/Id",
        nodeType: "org.kveria.projection.widget",
        typeVersion: 1,
      },
      { pluginId: "org.kveria.projection", nodeType: "1bad", typeVersion: 1 },
      {
        pluginId: "org.kveria.projection",
        nodeType: "org.kveria.projection.widget",
        typeVersion: 0,
      },
    ]) {
      expect(() => validatePluginReadCanvasNodeRendererRequest(bad)).toThrow();
    }
    const { html, sha256 } = buildCanvasNodePluginKvpkg();
    expect(html.length).toBeGreaterThan(0);
    expect(sha256).toHaveLength(64);
    const catalog = validatePluginCanvasNodeCatalog({
      llmProviders: [],
      fileViewers: [],
      ingestors: [],
      tools: [],
      graphDefaults: [],
      workflowNodes: [],
      motionNodes: [],
      themes: [],
      canvasNodes: [
        {
          pluginId: "org.kveria.projection",
          pluginName: "Projection Plugin",
          pluginVersion: "0.1.0",
          runtime: "js-utility",
          grantedCapabilities: ["ui:panel"],
          node: {
            type: "org.kveria.projection.widget",
            typeVersion: 1,
            label: "Projection Widget",
            category: "plugins",
            icon: "widget",
            inputs: [],
            outputs: [],
            configSchema: { fields: [] },
            defaultData: {},
            renderer: {
              tier: "sandboxed",
              entry: "ui/renderer.html",
              sha256,
              capabilities: ["node.read"],
            },
            exportCapabilities: [],
            agentDescription: "Sandboxed projection widget node.",
          },
        },
      ],
    } as unknown as Parameters<typeof validatePluginCanvasNodeCatalog>[0]);
    expect(catalog.canvasNodes).toHaveLength(1);
  });
});

describe("Plugin Canvas projection Electron IPC wiring", () => {
  test("projects a Vault source file end-to-end with linked/snapshot metadata and errors", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const { factory, calls } = createProjectionUtilityFactory();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-20T12:00:00.000Z",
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
      const vaultRoot = join(root, "projection-vault");
      await api.createVault({
        name: "Projection Vault",
        rootPath: vaultRoot,
        initialNoteName: "welcome.md",
        initialNoteContent: "# Welcome\n",
        createdAt: "2026-12-20T12:00:00.000Z",
      });
      const sourcePath = join(vaultRoot, "graph.json");
      const sourceText = JSON.stringify({ nodes: [{ id: "a" }] });
      writeFileSync(sourcePath, sourceText, "utf8");
      const bundlePath = join(root, "projection.kvpkg");
      writeFileSync(bundlePath, buildProjectionPluginKvpkg());
      await api.installLocalPlugin({ bundlePath });
      await api.enablePlugin({
        pluginId: PROJECTION_PLUGIN_ID,
        scope: "profile",
      });
      await api.grantPluginCapabilities({
        pluginId: PROJECTION_PLUGIN_ID,
        capabilities: ["vault:read", "ui:panel"],
        autoActivate: true,
      });
      const contributions = await api.getActivePluginContributions();
      expect(contributions.catalog.fileViewers).toHaveLength(1);
      expect(contributions.catalog.fileViewers[0]?.viewer.panelKind).toBe(
        "canvas-projection",
      );

      const result = await api.projectPluginCanvas({
        pluginId: PROJECTION_PLUGIN_ID,
        viewerId: "node-graph",
        filePath: sourcePath,
        params: { horizon: 2 },
      });
      expect(result.pluginId).toBe(PROJECTION_PLUGIN_ID);
      expect(result.viewerId).toBe("node-graph");
      expect(result.binding.relativePath).toBe("graph.json");
      expect(result.binding.pluginVersion).toBe("0.1.0");
      expect(result.binding.label).toBe("Node Graph");
      expect(result.binding.params).toEqual({ horizon: 2 });
      expect(result.warnings).toEqual(["Projected visible slice"]);
      expect(result.document.nodes).toHaveLength(1);
      expect(result.document.nodes[0]?.data.title).toBe("Projected graph.json");
      const decoded = decodeCanvasLinkedViewMetadata(result.document);
      expect(decoded.status).toBe("valid");
      if (decoded.status === "valid") {
        expect(decoded.metadata.mode).toBe("linked");
        expect(decoded.metadata.binding.sourceSha256).toBe(
          result.binding.sourceSha256,
        );
        expect(decoded.metadata.binding.relativePath).toBe("graph.json");
      }
      const projectCall = calls.find(
        (call) => call.method === "canvas.project",
      );
      const rpcParams = projectCall?.params as {
        readonly source: Record<string, unknown>;
      };
      expect(rpcParams.source.relativePath).toBe("graph.json");
      expect(rpcParams.source.path).toBe("graph.json");
      expect(String(rpcParams.source.path)).not.toContain(root);

      const snapshot = await api.projectPluginCanvas({
        pluginId: PROJECTION_PLUGIN_ID,
        viewerId: "node-graph",
        filePath: sourcePath,
        mode: "snapshot",
        params: { horizon: 1 },
      });
      expect(snapshot.binding.sourceSha256).toBe(result.binding.sourceSha256);
      expect(
        (
          snapshot.document.extensions?.["kveria.linkedView"] as
            { readonly mode?: string } | undefined
        )?.mode,
      ).toBe("snapshot");

      await expectProtocolError(
        api.projectPluginCanvas({
          pluginId: PROJECTION_PLUGIN_ID,
          viewerId: "node-graph",
          filePath: sourcePath,
          sourceRefId: "wrong-source",
        }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.projectPluginCanvas({
          pluginId: PROJECTION_PLUGIN_ID,
          viewerId: "node-graph",
          filePath: join(root, "outside.json"),
        }),
        "FILE_NOT_FOUND",
      );
      await expectProtocolError(
        api.projectPluginCanvas({
          pluginId: PROJECTION_PLUGIN_ID,
          viewerId: "node-graph",
          filePath: sourcePath,
          params: { mode: "invalid" },
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.projectPluginCanvas({
          pluginId: PROJECTION_PLUGIN_ID,
          viewerId: "node-graph",
          filePath: sourcePath,
          params: { mode: "html" },
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.projectPluginCanvas({
          pluginId: PROJECTION_PLUGIN_ID,
          viewerId: "other-viewer",
          filePath: sourcePath,
        }),
        "PLUGIN_NOT_FOUND",
      );

      await api.disablePlugin({
        pluginId: PROJECTION_PLUGIN_ID,
        scope: "profile",
      });
      await expectProtocolError(
        api.projectPluginCanvas({
          pluginId: PROJECTION_PLUGIN_ID,
          viewerId: "node-graph",
          filePath: sourcePath,
        }),
        "CAPABILITY_DENIED",
      );
      expect(IPC_CHANNELS.pluginProjectCanvas).toBe(
        "kveria:plugin:projectCanvas",
      );
    } finally {
      await host.dispose();
    }
  });

  test("reads verified sandboxed Canvas node renderer HTML and fails closed on tamper or inactive plugin", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const { factory } = createProjectionUtilityFactory();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-20T12:00:00.000Z",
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
      const bundle = buildCanvasNodePluginKvpkg();
      const bundlePath = join(root, "canvas-node.kvpkg");
      writeFileSync(bundlePath, bundle.bundleBytes);
      const installed = (await api.installLocalPlugin({
        bundlePath,
      })) as unknown as { readonly installDir?: string };
      await api.enablePlugin({
        pluginId: PROJECTION_PLUGIN_ID,
        scope: "profile",
      });
      await api.grantPluginCapabilities({
        pluginId: PROJECTION_PLUGIN_ID,
        capabilities: ["ui:panel"],
        autoActivate: true,
      });
      const contributions = await api.getActivePluginContributions();
      const validatedCatalog = validatePluginCanvasNodeCatalog(
        contributions.catalog as unknown as Parameters<
          typeof validatePluginCanvasNodeCatalog
        >[0],
      );
      expect(validatedCatalog.canvasNodes).toHaveLength(1);
      expect(validatedCatalog.canvasNodes[0]?.node.type).toBe(
        "org.kveria.projection.widget",
      );
      const asset = await api.readPluginCanvasNodeRenderer({
        pluginId: PROJECTION_PLUGIN_ID,
        nodeType: "org.kveria.projection.widget",
        typeVersion: 1,
      });
      expect(asset.entry).toBe("ui/renderer.html");
      expect(asset.sha256).toBe(bundle.sha256);
      expect(asset.html).toBe(bundle.html);
      expect(asset.url).toBe(
        "kveria-plugin-asset://org.kveria.projection/org.kveria.projection.widget/1/ui/renderer.html",
      );
      await expectProtocolError(
        api.readPluginCanvasNodeRenderer({
          pluginId: PROJECTION_PLUGIN_ID,
          nodeType: "org.kveria.projection.unknown",
          typeVersion: 1,
        }),
        "PLUGIN_NOT_FOUND",
      );
      expect(typeof installed.installDir).toBe("string");
      if (typeof installed.installDir !== "string") {
        throw new Error("Expected installed plugin directory");
      }
      const rendererPath = join(installed.installDir, "ui", "renderer.html");
      unlinkSync(rendererPath);
      symlinkSync(
        join(installed.installDir, "dist", "plugin.js"),
        rendererPath,
      );
      await expectProtocolError(
        api.readPluginCanvasNodeRenderer({
          pluginId: PROJECTION_PLUGIN_ID,
          nodeType: "org.kveria.projection.widget",
          typeVersion: 1,
        }),
        "UNSAFE_CONTENT",
      );
      unlinkSync(rendererPath);
      writeFileSync(rendererPath, "x".repeat(512 * 1024 + 1), "utf8");
      await expectProtocolError(
        api.readPluginCanvasNodeRenderer({
          pluginId: PROJECTION_PLUGIN_ID,
          nodeType: "org.kveria.projection.widget",
          typeVersion: 1,
        }),
        "LIMIT_EXCEEDED",
      );
      writeFileSync(
        rendererPath,
        "<!doctype html><body>tampered</body>",
        "utf8",
      );
      await expectProtocolError(
        api.readPluginCanvasNodeRenderer({
          pluginId: PROJECTION_PLUGIN_ID,
          nodeType: "org.kveria.projection.widget",
          typeVersion: 1,
        }),
        "UNSAFE_CONTENT",
      );
      await api.disablePlugin({
        pluginId: PROJECTION_PLUGIN_ID,
        scope: "profile",
      });
      await expectProtocolError(
        api.readPluginCanvasNodeRenderer({
          pluginId: PROJECTION_PLUGIN_ID,
          nodeType: "org.kveria.projection.widget",
          typeVersion: 1,
        }),
        "PLUGIN_NOT_FOUND",
      );
      expect(IPC_CHANNELS.pluginReadCanvasNodeRenderer).toBe(
        "kveria:plugin:readCanvasNodeRenderer",
      );
    } finally {
      await host.dispose();
    }
  });
});
