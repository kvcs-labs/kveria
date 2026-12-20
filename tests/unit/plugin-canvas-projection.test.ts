import { afterEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  attachLinkedCanvasView,
  createCanvasNode,
  createEmptyCanvasDocument,
  decodeCanvasLinkedViewMetadata,
  type CanvasDocument,
} from "@kveria/canvas/core";
import type { EnvMap } from "@kveria/core";
import {
  PLUGIN_CANVAS_PROJECTION_DEFAULT_METHOD,
  PLUGIN_CANVAS_PROJECTION_MAX_PAYLOAD_BYTES,
  PLUGIN_CANVAS_PROJECTION_MAX_TIMEOUT_MS,
  resolvePluginContributes,
  validatePluginManifest,
  type PluginManifest,
} from "@kveria/plugin-sdk";
import {
  createPluginHostDispatcher,
  createPluginLifecycleManager,
  packKvpkgFromEntries,
  parsePluginContributesField,
  PluginHostError,
  type PluginHostManifest,
  type PluginLifecycleManager,
  type UtilityProcessFactory,
  type UtilityProcessLike,
} from "@kveria/plugin-host";

const tempDirs: string[] = [];
const managers: PluginLifecycleManager[] = [];

afterEach(async () => {
  while (managers.length > 0) {
    const manager = managers.pop();
    if (manager !== undefined) {
      await manager.dispose().catch(() => {});
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-plugin-projection-"));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(root: string): EnvMap {
  return {
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "xdg-config"),
    XDG_DATA_HOME: join(root, "xdg-data"),
    XDG_STATE_HOME: join(root, "xdg-state"),
    XDG_CACHE_HOME: join(root, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(root, "kveria-config"),
    KVERIA_DATA_PATH: join(root, "kveria-data"),
    KVERIA_VAULT_PATH: join(root, "kveria-vaults"),
    KVERIA_STATE_PATH: join(root, "kveria-state"),
    KVERIA_CACHE_PATH: join(root, "kveria-cache"),
  };
}

const PROJECTION_PLUGIN_ID = "org.kveria.projection";
const VALID_SHA =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function sdkViewer(overrides: Record<string, unknown> = {}) {
  return {
    id: "node-graph",
    label: "Node Graph",
    extensions: [".json"],
    panelKind: "canvas-projection" as const,
    readOnly: true,
    projection: {
      method: PLUGIN_CANVAS_PROJECTION_DEFAULT_METHOD,
      timeoutMs: 2_000,
      maxPayloadBytes: 65_536,
    },
    ...overrides,
  };
}

function makeSdkManifest(
  overrides: Partial<PluginManifest> = {},
): PluginManifest {
  return {
    id: "org.kveria.projection",
    name: "Projection Plugin",
    version: "0.1.0",
    kind: "workbench-panel",
    runtime: "js-utility",
    entryPoint: "dist/index.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["ui:panel", "vault:read"],
    contributes: { fileViewers: [sdkViewer()] },
    ...overrides,
  };
}

function makeHostManifest(
  overrides: Partial<PluginHostManifest> = {},
): PluginHostManifest {
  return {
    id: PROJECTION_PLUGIN_ID,
    name: "Projection Plugin",
    version: "0.1.0",
    kind: "workbench-panel",
    runtime: "js-utility",
    entryPoint: "dist/index.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["ui:panel", "vault:read"],
    contributes: {
      fileViewers: [
        sdkViewer({
          projection: {
            method: "canvas.project",
            timeoutMs: 1_000,
            maxPayloadBytes: 65_536,
          },
        }) as unknown as NonNullable<
          PluginHostManifest["contributes"]
        >["fileViewers"] extends readonly (infer T)[] | undefined
          ? T
          : never,
      ],
    },
    ...overrides,
  };
}

function packPluginManifest(manifest: PluginHostManifest): Uint8Array {
  const manifestBytes = new TextEncoder().encode(
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return packKvpkgFromEntries([
    { path: "manifest.json", data: manifestBytes, mode: 0o644 },
    {
      path: "dist/index.js",
      data: new TextEncoder().encode("export const ok = true;\n"),
      mode: 0o644,
    },
  ]).bundleBytes;
}

function buildProjectedDocument(label = "Projected"): CanvasDocument {
  const base = createEmptyCanvasDocument({
    id: "projected-graph",
    title: label,
  });
  return {
    ...base,
    nodes: [
      createCanvasNode("note", {
        id: "n1",
        title: "Projected Node",
        text: "Projection output",
      }),
    ],
  };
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
        if (mode === "timeout") {
          return;
        }
        queueMicrotask(() => {
          if (msg.method !== "canvas.project") {
            emitter.emit("message", { id: msg.id, result: { ok: true } });
            return;
          }
          if (mode === "spoof") {
            const doc = buildProjectedDocument();
            emitter.emit("message", {
              id: msg.id,
              result: {
                document: {
                  ...doc,
                  extensions: {
                    "kveria.linkedView": {
                      schemaVersion: 1,
                      mode: "linked",
                      binding: {},
                    },
                  },
                },
              },
            });
            return;
          }
          if (mode === "leak") {
            emitter.emit("message", {
              id: msg.id,
              result: {
                document: buildProjectedDocument(),
                leaked: "secret",
              },
            });
            return;
          }
          if (mode === "html") {
            const doc = buildProjectedDocument();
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
                        text: "<script>x</script>",
                      },
                    },
                  ],
                },
              },
            });
            return;
          }
          if (mode === "invalid") {
            emitter.emit("message", {
              id: msg.id,
              result: { document: { format: "bad", schemaVersion: 99 } },
            });
            return;
          }
          if (mode === "big") {
            const doc = buildProjectedDocument();
            emitter.emit("message", {
              id: msg.id,
              result: {
                document: {
                  ...doc,
                  nodes: [
                    {
                      ...doc.nodes[0],
                      data: { text: "x".repeat(90_000) },
                    },
                  ],
                },
              },
            });
            return;
          }
          if (mode === "warnings") {
            emitter.emit("message", {
              id: msg.id,
              result: {
                document: buildProjectedDocument("Warned"),
                warnings: ["Visible slice projected"],
              },
            });
            return;
          }
          const source = params.source as Record<string, unknown> | undefined;
          const projected = buildProjectedDocument(
            `Projected ${String(source?.path ?? "")}`,
          );
          emitter.emit("message", {
            id: msg.id,
            result: {
              document: projected,
              warnings: ["Projection ready"],
            },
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

async function expectHostError(
  promise: Promise<unknown>,
  code: PluginHostError["code"],
): Promise<PluginHostError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(PluginHostError);
    expect((error as PluginHostError).code).toBe(code);
    return error as PluginHostError;
  }
  throw new Error(`Expected PluginHostError(${code}).`);
}

describe("Plugin Canvas projection manifest validation and parity", () => {
  test("SDK accepts canvas-projection viewers with bounded projection descriptors", () => {
    const manifest = makeSdkManifest();
    expect(validatePluginManifest(manifest)).toEqual({
      valid: true,
      errors: [],
    });
    const resolved = resolvePluginContributes(manifest);
    expect(resolved.fileViewers?.[0]?.panelKind).toBe("canvas-projection");
    expect(resolved.fileViewers?.[0]?.projection?.method).toBe(
      "canvas.project",
    );

    const minimal = validatePluginManifest(
      makeSdkManifest({
        contributes: {
          fileViewers: [
            sdkViewer({
              projection: undefined,
            }),
          ],
        },
      }),
    );
    expect(minimal.valid).toBe(true);

    for (const bad of [
      { panelKind: "unknown" },
      { projection: { method: "bad method" } },
      { projection: { timeoutMs: 99 } },
      {
        projection: { timeoutMs: PLUGIN_CANVAS_PROJECTION_MAX_TIMEOUT_MS + 1 },
      },
      { projection: { maxPayloadBytes: 1023 } },
      {
        projection: {
          maxPayloadBytes: PLUGIN_CANVAS_PROJECTION_MAX_PAYLOAD_BYTES + 1,
        },
      },
      { projection: { extra: true } },
      { projection: "not-object" },
    ]) {
      const report = validatePluginManifest(
        makeSdkManifest({
          contributes: {
            fileViewers: [sdkViewer(bad)],
          },
        }),
      );
      expect(report.valid).toBe(false);
      expect(report.errors.length).toBeGreaterThan(0);
    }
  });

  test("plugin-host kvpkg parser mirrors projection descriptor bounds", () => {
    const manifest = makeHostManifest();
    const parsed = parsePluginContributesField(
      manifest.contributes,
      "contributes",
      { declaredCapabilities: manifest.capabilities },
    );
    expect(parsed?.fileViewers?.[0]?.panelKind).toBe("canvas-projection");
    expect(parsed?.fileViewers?.[0]?.projection).toEqual({
      method: "canvas.project",
      timeoutMs: 1_000,
      maxPayloadBytes: 65_536,
    });

    for (const bad of [
      { panelKind: "weird" },
      { projection: { method: "not valid" } },
      { projection: { timeoutMs: 10 } },
      { projection: { timeoutMs: 30_001 } },
      { projection: { maxPayloadBytes: 10 } },
      { projection: { maxPayloadBytes: 16 * 1024 * 1024 + 1 } },
      { projection: { unknown: true } },
      { projection: [] },
    ]) {
      expect(() =>
        parsePluginContributesField(
          {
            fileViewers: [sdkViewer(bad)],
          },
          "contributes",
          { declaredCapabilities: manifest.capabilities },
        ),
      ).toThrow();
    }
    expect(packPluginManifest(manifest).byteLength).toBeGreaterThan(0);
  });
});

describe("Plugin Canvas projection lifecycle RPC", () => {
  test("projects a validated document, returns warnings, and rejects unsafe or unlimited output", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const fake = createProjectionUtilityFactory();
    const manifest = makeHostManifest();
    const manager = createPluginLifecycleManager({
      env,
      dispatcher: createPluginHostDispatcher({
        utilityProcessFactory: fake.factory,
      }),
      profilePolicy: {
        profileId: "default",
        globalPluginsEnabled: true,
        plugins: {
          [PROJECTION_PLUGIN_ID]: {
            enabled: true,
            grants: { "vault:read": "allow", "ui:panel": "allow" },
          },
        },
      },
      vaultPolicy: { vaultId: "vault-main", overrides: {} },
    });
    managers.push(manager);
    let snapshot = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: packPluginManifest(manifest),
    });
    if (snapshot.state === "pending-consent") {
      snapshot = await manager.approvePluginConsent(PROJECTION_PLUGIN_ID);
    }
    expect(snapshot.state).toBe("active");
    expect(
      manager.getActiveContributions().fileViewers[0]?.viewer.projection
        ?.timeoutMs,
    ).toBe(1_000);

    const result = await manager.projectCanvasFileViewer(
      PROJECTION_PLUGIN_ID,
      "node-graph",
      {
        filePath: "graphs/sample.json",
        relativePath: "graphs/sample.json",
        extension: ".json",
        contentText: '{"nodes":[]}',
        contentBase64: Buffer.from('{"nodes":[]}').toString("base64"),
        mimeType: "application/json",
        sourceSha256: VALID_SHA,
        params: { horizon: 2 },
        sourceRefId: "notes",
        vaultId: "vault-main",
      },
    );
    expect(result.document.nodes).toHaveLength(1);
    expect(result.warnings).toEqual(["Projection ready"]);
    expect(result.document.extensions?.["kveria.linkedView"]).toBeUndefined();
    const lastCall = fake.calls.find(
      (call) => call.method === "canvas.project",
    );
    const sentParams = lastCall?.params as {
      readonly viewerId: string;
      readonly source: Record<string, unknown>;
      readonly params: Record<string, unknown>;
    };
    expect(sentParams.viewerId).toBe("node-graph");
    expect(sentParams.source.path).toBe("graphs/sample.json");
    expect(sentParams.source.sourceSha256).toBe(VALID_SHA);
    expect(sentParams.params).toEqual({ horizon: 2 });

    const attached = attachLinkedCanvasView(result.document, {
      mode: "linked",
      binding: {
        pluginId: PROJECTION_PLUGIN_ID,
        viewerId: "node-graph",
        sourceRefId: "notes",
        relativePath: "graphs/sample.json",
        sourceSha256: VALID_SHA,
        params: { horizon: 2 },
        pluginVersion: "0.1.0",
      },
    });
    const decoded = decodeCanvasLinkedViewMetadata(attached);
    expect(decoded.status).toBe("valid");
    if (decoded.status === "valid") {
      expect(decoded.metadata.mode).toBe("linked");
    }
    expect(
      (
        await manager.projectCanvasFileViewer(
          PROJECTION_PLUGIN_ID,
          "node-graph",
          {
            filePath: "graphs/sample.json",
            extension: ".json",
            contentText: "{}",
            params: { mode: "warnings" },
          },
        )
      ).warnings,
    ).toEqual(["Visible slice projected"]);

    for (const mode of ["spoof", "leak", "html", "invalid"]) {
      await expectHostError(
        manager.projectCanvasFileViewer(PROJECTION_PLUGIN_ID, "node-graph", {
          filePath: "graphs/sample.json",
          extension: ".json",
          contentText: "{}",
          params: { mode },
        }),
        "INVALID_PLUGIN_CONFIG",
      );
    }
    await expectHostError(
      manager.projectCanvasFileViewer(PROJECTION_PLUGIN_ID, "node-graph", {
        filePath: "graphs/sample.json",
        extension: ".json",
        contentText: "{}",
        params: { mode: "big" },
      }),
      "PAYLOAD_TOO_LARGE",
    );
    await expectHostError(
      manager.projectCanvasFileViewer(PROJECTION_PLUGIN_ID, "node-graph", {
        filePath: "graphs/sample.json",
        extension: ".json",
        contentText: "{}",
        params: { mode: "timeout" },
        timeoutMs: 100,
      }),
      "RUNTIME_TIMEOUT",
    );
    await expectHostError(
      manager.projectCanvasFileViewer(PROJECTION_PLUGIN_ID, "node-graph", {
        filePath: "graphs/sample.json",
        extension: ".json",
        contentText: "{}",
        params: { "bad key": 1 },
      }),
      "INVALID_PLUGIN_CONFIG",
    );
    await expectHostError(
      manager.projectCanvasFileViewer(PROJECTION_PLUGIN_ID, "node-graph", {
        filePath: "graphs/sample.json",
        extension: ".yaml",
        contentText: "{}",
      }),
      "INVALID_PLUGIN_CONFIG",
    );
    await expectHostError(
      manager.projectCanvasFileViewer(PROJECTION_PLUGIN_ID, "node-graph", {
        filePath: "graphs/sample.json",
        extension: ".json",
      }),
      "INVALID_PLUGIN_CONFIG",
    );
    await expectHostError(
      manager.projectCanvasFileViewer(PROJECTION_PLUGIN_ID, "node-graph", {
        filePath: "graphs/sample.json",
        extension: ".json",
        contentText: "{}",
        params: {},
        sourceSha256: "not-sha",
      }),
      "INVALID_PLUGIN_CONFIG",
    );

    await manager.disablePlugin(PROJECTION_PLUGIN_ID, "profile");
    await expectHostError(
      manager.projectCanvasFileViewer(PROJECTION_PLUGIN_ID, "node-graph", {
        filePath: "graphs/sample.json",
        extension: ".json",
        contentText: "{}",
      }),
      "CAPABILITY_DENIED",
    );
  });

  test("enforces source confinement and rejected non-projection viewers", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const fake = createProjectionUtilityFactory();
    const manifest = makeHostManifest({
      id: "org.kveria.projection.confined",
      contributes: {
        fileViewers: [
          sdkViewer() as unknown as NonNullable<
            PluginHostManifest["contributes"]
          >["fileViewers"] extends readonly (infer T)[] | undefined
            ? T
            : never,
          {
            id: "markdown-viewer",
            label: "Markdown Viewer",
            extensions: [".json"],
            panelKind: "custom-panel",
            method: "viewer.render",
          },
        ],
      },
    });
    const manager = createPluginLifecycleManager({
      env,
      dispatcher: createPluginHostDispatcher({
        utilityProcessFactory: fake.factory,
      }),
      profilePolicy: {
        profileId: "default",
        globalPluginsEnabled: true,
        plugins: {
          "org.kveria.projection.confined": {
            enabled: true,
            grants: { "vault:read": "allow", "ui:panel": "allow" },
            allowedSourceRefIds: ["notes"],
          },
        },
      },
      vaultPolicy: { vaultId: "vault-main", overrides: {} },
    });
    managers.push(manager);
    let snapshot = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: packPluginManifest(manifest),
    });
    if (snapshot.state === "pending-consent") {
      snapshot = await manager.approvePluginConsent(
        "org.kveria.projection.confined",
      );
    }
    expect(snapshot.state).toBe("active");

    await expectHostError(
      manager.projectCanvasFileViewer(
        "org.kveria.projection.confined",
        "node-graph",
        {
          filePath: "graphs/sample.json",
          extension: ".json",
          contentText: "{}",
        },
      ),
      "CAPABILITY_DENIED",
    );
    await expectHostError(
      manager.projectCanvasFileViewer(
        "org.kveria.projection.confined",
        "node-graph",
        {
          filePath: "graphs/sample.json",
          extension: ".json",
          contentText: "{}",
          sourceRefId: "restricted",
        },
      ),
      "CAPABILITY_DENIED",
    );
    await expectHostError(
      manager.projectCanvasFileViewer(
        "org.kveria.projection.confined",
        "markdown-viewer",
        {
          filePath: "graphs/sample.json",
          extension: ".json",
          contentText: "{}",
          sourceRefId: "notes",
        },
      ),
      "INVALID_PLUGIN_CONFIG",
    );
  });
});
