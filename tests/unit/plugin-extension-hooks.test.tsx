import { afterEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  computeQuoteHash,
  normalizeProfileConfig,
  type AgentProviderConfig,
  type EnvMap,
  type VaultManifest,
} from "@kveria/core";
import {
  createAgentSessionRunner,
  type AgentRunnerStreamEvent,
} from "@kveria/agent";
import {
  createPluginLifecycleManager,
  packKvpkgFromEntries,
  PluginHostError,
  type PluginLifecycleManager,
  type ProfilePluginPolicyConfig,
  type UtilityProcessFactory,
  type UtilityProcessLike,
} from "@kveria/plugin-host";
import {
  resolvePluginContributes,
  validatePluginManifest,
  type PluginManifest,
} from "@kveria/plugin-sdk";
import {
  openKvcsVaultLedger,
  openVaultDatabase,
  reconcileVaultWithPlugins,
} from "@kveria/storage";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  createXdgPersistenceStore,
  registerIpcHandlers,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";
import { validateAgentStartRunRequest } from "@kveria/desktop-ipc";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  AgentChatPanel,
  PluginCustomPanelViewer,
  SettingsDialog,
  WORKBENCH_I18N_DICTIONARY,
  buildAgentProviderConfigFromPreset,
  resolveAgentProviderPresets,
  resolvePluginViewerTarget,
} from "../../apps/desktop/src/workbench/index.ts";

const tempDirs: string[] = [];
const managers: PluginLifecycleManager[] = [];
const hosts: Array<{ dispose(): void | Promise<void> }> = [];

function makeTempDir(prefix = "kveria-ext-hooks-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(rootDir: string): EnvMap {
  return {
    HOME: join(rootDir, "home"),
    XDG_CONFIG_HOME: join(rootDir, "xdg-config"),
    XDG_DATA_HOME: join(rootDir, "xdg-data"),
    XDG_STATE_HOME: join(rootDir, "xdg-state"),
    XDG_CACHE_HOME: join(rootDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(rootDir, "kveria-config"),
    KVERIA_DATA_PATH: join(rootDir, "kveria-data"),
    KVERIA_VAULT_PATH: join(rootDir, "kveria-vaults"),
    KVERIA_STATE_PATH: join(rootDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(rootDir, "kveria-cache"),
  };
}

function trackManager(mgr: PluginLifecycleManager): PluginLifecycleManager {
  managers.push(mgr);
  return mgr;
}

function packBundleWithManifest(manifest: Record<string, unknown>) {
  const manifestBytes = new TextEncoder().encode(
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  const entryPoint =
    typeof manifest.entryPoint === "string"
      ? manifest.entryPoint
      : "dist/plugin.js";
  return packKvpkgFromEntries([
    { path: "manifest.json", data: manifestBytes, mode: 0o644 },
    {
      path: entryPoint,
      data: new TextEncoder().encode("// stub utility entry\n"),
      mode: 0o644,
    },
  ]);
}

type RpcResponder = (
  pluginId: string,
  method: string,
  params: Record<string, unknown>,
) => unknown;

function createUtilityFactoryResponder(responder: RpcResponder): {
  readonly factory: UtilityProcessFactory;
  readonly calls: Array<{
    readonly pluginId: string;
    readonly method: string;
    readonly params: Record<string, unknown>;
  }>;
} {
  const calls: Array<{
    readonly pluginId: string;
    readonly method: string;
    readonly params: Record<string, unknown>;
  }> = [];

  const factory: UtilityProcessFactory = (_entryPath, _args, spawnOpts) => {
    const emitter = new EventEmitter();
    const pluginId = spawnOpts?.env?.KVERIA_PLUGIN_ID ?? "unknown.plugin";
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
          void (async () => {
            try {
              const result =
                method === "handshake"
                  ? { ok: true, pluginId }
                  : await Promise.resolve(responder(pluginId, method, params));
              emitter.emit("message", { id: msg.id, result });
            } catch (error: unknown) {
              emitter.emit("message", {
                id: msg.id,
                error: {
                  code: "PLUGIN_EXEC_ERROR",
                  message:
                    error instanceof Error ? error.message : String(error),
                },
              });
            }
          })();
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
    invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        return Promise.reject(
          new Error(`No IPC handler registered for ${channel}`),
        );
      }
      try {
        return Promise.resolve(handler({}, payload));
      } catch (err: unknown) {
        return Promise.reject(
          err instanceof Error ? err : new Error(String(err)),
        );
      }
    },
    on() {
      return () => {};
    },
  };
  return { ipcMain, ipcRenderer };
}

async function expectRejectsWithError(
  promise: Promise<unknown>,
  pattern?: RegExp,
): Promise<Error> {
  try {
    await promise;
  } catch (err: unknown) {
    const error = err instanceof Error ? err : new Error(String(err));
    if (pattern !== undefined) {
      expect(error.message).toMatch(pattern);
    }
    return error;
  }
  throw new Error("Expected promise to reject but it resolved.");
}

async function waitForTerminalStreamEvent(
  events: readonly AgentRunnerStreamEvent[],
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (events.some((ev) => ev.type === "turn_end" || ev.type === "error")) {
      return;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("Timed out waiting for AgentRunnerStreamEvent completion.");
}

afterEach(async () => {
  while (hosts.length > 0) {
    const h = hosts.pop();
    if (h !== undefined) {
      await h.dispose();
    }
  }
  while (managers.length > 0) {
    const mgr = managers.pop();
    if (mgr !== undefined) {
      await mgr.dispose();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

const SAMPLE_EXCALIDRAW_CONTENT = JSON.stringify({
  type: "excalidraw",
  version: 2,
  elements: [{ id: "rect-1", type: "rectangle", text: "KVCS TMS Layer" }],
});

const SAMPLE_XMIND_CONTENT =
  "Root Node\n  Child Concept A\n  Child Concept B\n";

function buildFullExtensionManifest(
  id = "org.kveria.suite",
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    name: "Kveria Format & Model Suite",
    version: "0.1.0",
    kind: "workbench-panel",
    runtime: "js-utility",
    entryPoint: "dist/plugin.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["llm:complete", "ui:panel", "vault:read", "vault:write"],
    contributes: {
      llmProviders: [
        {
          id: "local-mlx-bridge",
          label: "MLX Local Plugin",
          kind: "local",
          baseUrl: "http://127.0.0.1:11499/v1",
          models: ["qwen3-plugin-4b"],
          featureFlags: {
            toolCalling: true,
            structuredJson: true,
            vision: false,
            prefixCacheHint: true,
          },
          method: "llm.complete",
        },
      ],
      fileViewers: [
        {
          id: "excalidraw-viewer",
          label: "Excalidraw Canvas",
          extensions: [".excalidraw"],
          panelKind: "file-viewer",
          readOnly: true,
          method: "viewer.render",
        },
        {
          id: "xmind-viewer",
          label: "XMind Outliner",
          extensions: [".xmind"],
          panelKind: "custom-panel",
          readOnly: true,
          method: "viewer.render",
        },
      ],
      ingestors: [
        {
          id: "diagram-ingestor",
          label: "Diagram & Mindmap Ingestor",
          extensions: [".excalidraw", ".xmind"],
          mediaTypes: [
            "application/vnd.excalidraw+json",
            "application/vnd.xmind.workbook",
          ],
          method: "ingestor.extract",
        },
      ],
      canvasNodes: [
        {
          type: "org.kveria.ext.board",
          typeVersion: 1,
          label: "Extension Board",
          category: "plugins",
          icon: "board",
          inputs: [{ id: "in", dataType: "any" }],
          outputs: [{ id: "out", dataType: "any" }],
          configSchema: {
            fields: [
              {
                key: "title",
                type: "text",
                label: "Title",
                defaultValue: "Board",
              },
            ],
          },
          defaultData: { title: "Board" },
          renderer: { tier: "declarative", view: "form" },
          exportCapabilities: [{ format: "markdown", kind: "semantic" }],
          agentDescription: "Declarative extension board node.",
        },
      ],
      tools: [
        {
          name: "plugin_diagram_export",
          description: "Exports diagram metadata into the active vault.",
          requiredCapabilities: ["vault:read", "vault:write"],
          operation: "vault_write",
          inputSchema: {
            type: "object",
            properties: {
              targetPath: { type: "string" },
            },
            required: ["targetPath"],
          },
          method: "tool.execute",
        },
      ],
    },
    ...overrides,
  };
}

describe("KVR-0052 v0.1.0 Plugin Extension Points", () => {
  test("1. @kveria/plugin-sdk validates contributes & extensions and rejects malformed entries", () => {
    const manifestObj =
      buildFullExtensionManifest() as unknown as PluginManifest;
    const valid = validatePluginManifest(manifestObj);
    expect(valid.valid).toBe(true);
    const contributes = resolvePluginContributes(manifestObj);
    expect(contributes.llmProviders?.length).toBe(1);
    expect(contributes.fileViewers?.length).toBe(2);
    expect(contributes.ingestors?.length).toBe(1);
    expect(contributes.tools?.length).toBe(1);
    expect(contributes.canvasNodes?.length).toBe(1);

    const legacyManifest = buildFullExtensionManifest("org.kveria.legacy-ext", {
      contributes: undefined,
      extensions: {
        fileViewers: [
          {
            id: "docx-viewer",
            label: "DOCX Viewer",
            extensions: [".docx"],
            panelKind: "file-viewer",
          },
        ],
      },
    }) as unknown as PluginManifest;
    const legacyAliases = validatePluginManifest(legacyManifest);
    expect(legacyAliases.valid).toBe(true);
    expect(
      resolvePluginContributes(legacyManifest).fileViewers?.[0]?.extensions,
    ).toEqual([".docx"]);

    const invalidMissingDot = validatePluginManifest(
      buildFullExtensionManifest("org.kveria.bad-ext", {
        contributes: {
          fileViewers: [
            {
              id: "bad-viewer",
              label: "Bad Viewer",
              extensions: ["excalidraw"],
              panelKind: "file-viewer",
            },
          ],
        },
      }) as unknown as PluginManifest,
    );
    expect(invalidMissingDot.valid).toBe(false);
    expect(invalidMissingDot.errors.join(" ")).toContain(
      "invalid file extension",
    );
  });

  test("2. Hot teardown on disable, capability revocation, Vault switch, and uninstall immediately removes all 4 contributions", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const manifest = buildFullExtensionManifest("org.kveria.hot");
    const packed = packBundleWithManifest(manifest);
    const bundlePath = join(root, "hot.kvpkg");
    writeFileSync(bundlePath, packed.bundleBytes);

    const { factory } = createUtilityFactoryResponder((_pid, method) => {
      if (method === "llm.complete") {
        return {
          modelId: "qwen3-plugin-4b",
          content: "ok",
          finishReason: "stop",
        };
      }
      if (method === "viewer.render") {
        return { kind: "text", text: "ok" };
      }
      if (method === "ingestor.extract") {
        return [];
      }
      return { ok: true };
    });

    const allCaps = ["llm:complete", "ui:panel", "vault:read", "vault:write"];
    const profilePolicy: ProfilePluginPolicyConfig = {
      profileId: "default",
      globalPluginsEnabled: true,
      airGapped: false,
      plugins: {
        "org.kveria.hot": {
          enabled: true,
          pinnedManifestSha256: packed.manifestSha256,
          grants: {
            "llm:complete": "allow",
            "ui:panel": "allow",
            "vault:read": "allow",
            "vault:write": "allow",
          },
          consent: {
            approvedManifestSha256: packed.manifestSha256,
            approvedCapabilities: allCaps,
            consentedAt: "2026-12-15T12:00:00.000Z",
          },
          allowedVaultIds: ["vault-a"],
        },
      },
    };

    const vaultAPolicy = {
      vaultId: "vault-a",
      availableSourceRefIds: ["notes"],
      sourceRefAccess: { notes: "read-write" as const },
      overrides: {},
    };

    const mgr = trackManager(
      createPluginLifecycleManager({
        env,
        profilePolicy,
        vaultPolicy: vaultAPolicy,
        offlineMode: true,
        dispatcherOptions: { utilityProcessFactory: factory },
      }),
    );

    await mgr.getRegistry().installFromKvpkg({
      bundleBytes: packed.bundleBytes,
      expectedBundleSha256: packed.bundleSha256,
    });
    await mgr.activateForVault(vaultAPolicy);
    let catalog = mgr.getActiveContributions();
    expect(catalog.llmProviders.length).toBe(1);
    expect(catalog.fileViewers.length).toBe(2);
    expect(catalog.ingestors.length).toBe(1);
    expect(catalog.tools.length).toBe(1);
    expect(catalog.canvasNodes.length).toBe(1);

    // Hot disable tears down all 4 contribution indexes immediately.
    await mgr.disablePlugin("org.kveria.hot", "profile");
    catalog = mgr.getActiveContributions();
    expect(catalog.llmProviders.length).toBe(0);
    expect(catalog.fileViewers.length).toBe(0);
    expect(catalog.ingestors.length).toBe(0);
    expect(catalog.tools.length).toBe(0);
    expect(catalog.canvasNodes.length).toBe(0);
    const rejectedCall = await expectRejectsWithError(
      mgr.invokeLlmProvider("org.kveria.hot", "local-mlx-bridge", {
        modelId: "qwen3-plugin-4b",
        messages: [{ role: "user", content: "hi" }],
      }),
    );
    expect(rejectedCall).toBeInstanceOf(PluginHostError);

    // Re-enable, then hot Vault switch to unauthorized vault-b unregisters contributions.
    await mgr.enablePlugin("org.kveria.hot", "profile");
    expect(mgr.getActiveContributions().tools.length).toBe(1);
    expect(mgr.getActiveContributions().canvasNodes.length).toBe(1);
    await mgr.switchVault({
      vaultId: "vault-b",
      availableSourceRefIds: ["notes"],
      sourceRefAccess: { notes: "read-write" },
      overrides: {},
    });
    expect(mgr.getActiveContributions().llmProviders.length).toBe(0);

    // Switch back, re-activate, then revoke capability -> paused/torn down.
    await mgr.switchVault({
      vaultId: "vault-a",
      availableSourceRefIds: ["notes"],
      sourceRefAccess: { notes: "read-write" },
      overrides: {},
    });
    await mgr.enablePlugin("org.kveria.hot");
    expect(mgr.getActiveContributions().fileViewers.length).toBe(2);
    await mgr.revokeCapability("org.kveria.hot", "ui:panel");
    expect(mgr.getActiveContributions().llmProviders.length).toBe(0);
    expect(mgr.getActiveContributions().fileViewers.length).toBe(0);

    // Re-grant & uninstall completely removes contributions.
    await mgr.approvePluginConsent("org.kveria.hot", {
      capabilities: allCaps,
      autoActivate: true,
    });
    expect(mgr.getActiveContributions().ingestors.length).toBe(1);
    await mgr.uninstallPlugin("org.kveria.hot");
    expect(mgr.getActiveContributions().ingestors.length).toBe(0);
  });

  test("3. Point 1 (LlmProvider) feeds AgentSessionRunner with streaming events, zero OS credential exposure, air-gap lockout, and crash recovery", async () => {
    const root = makeTempDir();
    const env: EnvMap = {
      ...makeIsolatedEnv(root),
      OPENAI_API_KEY: "sk-secret-do-not-expose",
    };
    const store = createXdgPersistenceStore(env);
    const onboarding = store.completeOnboarding({
      locale: "en",
      theme: "dark",
      createQuickstart: true,
    });
    const vault = store.openVaultManifest(onboarding.quickstartVaultFile!);

    const localManifest = buildFullExtensionManifest("org.kveria.local-llm", {
      capabilities: ["llm:complete"],
      contributes: {
        llmProviders: [
          {
            id: "local-mlx-bridge",
            label: "MLX Local Plugin",
            kind: "local",
            baseUrl: "http://127.0.0.1:11499/v1",
            models: ["qwen3-plugin-4b"],
            method: "llm.complete",
          },
        ],
      },
    });
    const cloudManifest = buildFullExtensionManifest("org.kveria.cloud-llm", {
      capabilities: ["llm:complete", "network:outbound"],
      networkAllow: ["api.example.com"],
      contributes: {
        llmProviders: [
          {
            id: "cloud-plugin",
            label: "Cloud Plugin Model",
            kind: "cloud",
            baseUrl: "https://api.example.com/v1",
            models: ["cloud-pro"],
            method: "llm.complete",
          },
        ],
      },
    });

    const localPacked = packBundleWithManifest(localManifest);
    const cloudPacked = packBundleWithManifest(cloudManifest);
    const localBundle = join(root, "local-llm.kvpkg");
    const cloudBundle = join(root, "cloud-llm.kvpkg");
    writeFileSync(localBundle, localPacked.bundleBytes);
    writeFileSync(cloudBundle, cloudPacked.bundleBytes);

    let shouldCrashNextTurn = false;
    const { factory, calls } = createUtilityFactoryResponder(
      (pluginId, method) => {
        if (method === "llm.complete") {
          if (shouldCrashNextTurn) {
            throw new Error(
              "Simulated plugin model crash with sk-secret-do-not-expose",
            );
          }
          return {
            modelId:
              pluginId === "org.kveria.local-llm"
                ? "qwen3-plugin-4b"
                : "cloud-pro",
            content: "Synthesized via sandboxed plugin provider.",
            chunks: ["Synthesized via ", "sandboxed plugin provider."],
            finishReason: "stop",
            inputTokens: 120,
            outputTokens: 32,
            cachedTokens: 16,
          };
        }
        return { ok: true };
      },
    );

    const mgr = trackManager(
      createPluginLifecycleManager({
        env,
        profilePolicy: {
          profileId: "default",
          globalPluginsEnabled: true,
          airGapped: false,
          plugins: {
            "org.kveria.local-llm": {
              enabled: true,
              pinnedManifestSha256: localPacked.manifestSha256,
              grants: { "llm:complete": "allow" },
              consent: {
                approvedManifestSha256: localPacked.manifestSha256,
                approvedCapabilities: ["llm:complete"],
                consentedAt: "2026-12-15T12:00:00.000Z",
              },
            },
            "org.kveria.cloud-llm": {
              enabled: true,
              pinnedManifestSha256: cloudPacked.manifestSha256,
              grants: { "llm:complete": "allow", "network:outbound": "allow" },
              consent: {
                approvedManifestSha256: cloudPacked.manifestSha256,
                approvedCapabilities: ["llm:complete", "network:outbound"],
                consentedAt: "2026-12-15T12:00:00.000Z",
              },
            },
          },
        },
        vaultPolicy: {
          vaultId: vault.manifest.id,
          availableSourceRefIds: vault.manifest.sources.map((s) => s.id),
          sourceRefAccess: { notes: "read-write" },
          overrides: {},
        },
        offlineMode: false,
        dispatcherOptions: { utilityProcessFactory: factory },
      }),
    );

    await mgr.getRegistry().installFromKvpkg({
      bundleBytes: localPacked.bundleBytes,
      expectedBundleSha256: localPacked.bundleSha256,
    });
    await mgr.getRegistry().installFromKvpkg({
      bundleBytes: cloudPacked.bundleBytes,
      expectedBundleSha256: cloudPacked.bundleSha256,
    });
    await mgr.activateForVault({
      vaultId: vault.manifest.id,
      availableSourceRefIds: vault.manifest.sources.map((s) => s.id),
      sourceRefAccess: { notes: "read-write" },
      overrides: {},
    });

    const streamEvents: AgentRunnerStreamEvent[] = [];
    const runner = createAgentSessionRunner({
      env,
      store,
      pluginManager: mgr,
      getActiveVault: () => vault,
      getActiveProfile: () => store.readProfile("default"),
    });
    const unsubscribe = runner.subscribe((ev) => streamEvents.push(ev));

    // Verify AgentChat presets & config conversion preserve pluginId/pluginProviderId.
    const catalog = mgr.getActiveContributions();
    const presets = resolveAgentProviderPresets(store.readProfile("default"), {
      llmProviders: catalog.llmProviders.map((item) => ({ ...item })),
      fileViewers: [],
      ingestors: [],
      tools: [],
    });
    const pluginPreset = presets.find(
      (p) => p.pluginId === "org.kveria.local-llm",
    );
    expect(pluginPreset).toBeDefined();
    const providerCfg: AgentProviderConfig = buildAgentProviderConfigFromPreset(
      pluginPreset!,
      false,
    );
    expect(providerCfg.pluginId).toBe("org.kveria.local-llm");
    expect(providerCfg.pluginProviderId).toBe("local-mlx-bridge");

    await runner.startRun({
      question: "Summarize quickstart",
      provider: providerCfg,
      stream: true,
    });
    await waitForTerminalStreamEvent(streamEvents);

    const types = streamEvents.map((e) => e.type);
    expect(types).toContain("cost_estimate");
    expect(types).toContain("text_delta");
    expect(types).toContain("usage_actual");
    expect(types).toContain("turn_end");
    const llmCall = calls.find((c) => c.method === "llm.complete");
    expect(llmCall).toBeDefined();
    expect(JSON.stringify(llmCall!.params)).not.toContain(
      "sk-secret-do-not-expose",
    );

    // Crash inside plugin emits K-10 sanitized error cleanly.
    streamEvents.length = 0;
    shouldCrashNextTurn = true;
    await runner.startRun({
      question: "Trigger plugin fault",
      provider: providerCfg,
      stream: false,
    });
    await waitForTerminalStreamEvent(streamEvents);
    const errEvent = streamEvents.find((e) => e.type === "error");
    expect(errEvent).toBeDefined();
    if (errEvent?.type === "error") {
      expect(errEvent.message).not.toContain("sk-secret-do-not-expose");
    }

    // Air-gap lockout rejects cloud plugin provider.
    const airGappedProfile = normalizeProfileConfig({
      ...store.readProfile("default")!,
      airGapped: true,
    });
    store.saveProfile(airGappedProfile);
    await expectRejectsWithError(
      runner.startRun({
        question: "Blocked cloud call",
        provider: {
          id: "cloud-plugin",
          kind: "cloud",
          baseUrl: "https://api.example.com/v1",
          model: "cloud-pro",
          featureFlags: {
            toolCalling: true,
            structuredJson: true,
            vision: false,
            prefixCacheHint: false,
          },
          pluginId: "org.kveria.cloud-llm",
          pluginProviderId: "cloud-plugin",
        },
      }),
      /Air-Gapped|cloud/i,
    );

    unsubscribe();
    await runner.disposeAll();
  });

  test("4. Point 2 (FileViewer / CustomPanel) bridges IPC, enforces SourceRef confinement, sanitizes XSS, and renders UI & fallback cards", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const store = createXdgPersistenceStore(env);
    const onboarding = store.completeOnboarding({
      locale: "en",
      theme: "light",
      createQuickstart: true,
    });

    const extraDir = join(root, "restricted-source");
    mkdirSync(extraDir, { recursive: true });
    const vaultPath = onboarding.quickstartVaultFile!;
    const baseManifest = store.openVaultManifest(vaultPath).manifest;
    const notesDir = join(env.KVERIA_VAULT_PATH!, "quickstart");
    mkdirSync(notesDir, { recursive: true });
    const excalidrawPath = join(notesDir, "architecture.excalidraw");
    const restrictedPath = join(extraDir, "secret.excalidraw");
    writeFileSync(excalidrawPath, SAMPLE_EXCALIDRAW_CONTENT, "utf8");
    writeFileSync(restrictedPath, SAMPLE_EXCALIDRAW_CONTENT, "utf8");

    const updatedVault: VaultManifest = {
      ...baseManifest,
      sources: [
        ...baseManifest.sources,
        {
          id: "restricted",
          label: "Restricted",
          rootUri: extraDir,
          access: "read-only",
          includeGlobs: ["**/*"],
          excludeGlobs: [],
        },
      ],
    };
    store.saveVaultManifest(updatedVault, vaultPath);

    const manifest = buildFullExtensionManifest("org.kveria.viewer", {
      capabilities: ["ui:panel", "vault:read"],
      contributes: {
        llmProviders: [
          {
            id: "local-mlx-bridge",
            label: "MLX Local Plugin",
            kind: "local",
            baseUrl: "http://127.0.0.1:11499/v1",
            models: ["qwen3-plugin-4b"],
            method: "llm.complete",
          },
        ],
        fileViewers: [
          {
            id: "excalidraw-viewer",
            label: "Excalidraw Canvas",
            extensions: [".excalidraw"],
            panelKind: "file-viewer",
            readOnly: true,
            method: "viewer.render",
          },
          {
            id: "xmind-viewer",
            label: "XMind Outliner",
            extensions: [".xmind"],
            panelKind: "custom-panel",
            readOnly: true,
            method: "viewer.render",
          },
        ],
      },
    });
    const packed = packBundleWithManifest(manifest);
    const bundlePath = join(root, "viewer.kvpkg");
    writeFileSync(bundlePath, packed.bundleBytes);

    const { factory } = createUtilityFactoryResponder(
      (_pid, method, params) => {
        if (method === "viewer.render") {
          const ext =
            typeof params.extension === "string" ? params.extension : "";
          if (ext === ".excalidraw") {
            return {
              kind: "svg-scene",
              title: "Architecture Canvas",
              width: 400,
              height: 240,
              svg: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240"><script>alert(1)</script><rect onload="alert(2)" width="100" height="50"/></svg>',
              summary: "1 rectangle element",
            };
          }
          return {
            kind: "structured-tree",
            title: "Mindmap Root",
            root: {
              id: "n0",
              label: "Root Topic",
              children: [{ id: "n1", label: "Branch A", detail: "K-5 note" }],
            },
          };
        }
        return { ok: true };
      },
    );

    const host = createKveriaMainHost({
      env,
      store,
      watcherOptions: { enabled: false },
      pluginOptions: {
        offlineMode: true,
        dispatcherOptions: { utilityProcessFactory: factory },
      },
    });
    hosts.push(host);
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    const primarySourceId = baseManifest.sources[0]!.id;
    await api.openVault({ vaultIdOrPath: baseManifest.id });
    await api.installLocalPlugin({ bundlePath });
    await api.enablePlugin({ pluginId: "org.kveria.viewer", scope: "profile" });
    await api.grantPluginCapabilities({
      pluginId: "org.kveria.viewer",
      allowedSourceRefIds: [primarySourceId],
      autoActivate: true,
    });

    const contribs = await api.getActivePluginContributions({
      vaultId: baseManifest.id,
    });
    expect(contribs.catalog.fileViewers.length).toBe(2);

    // Allowed SourceRef ("notes") succeeds and strips XSS <script> & onload= from SVG!
    const rendered = await api.renderPluginFileViewer({
      pluginId: "org.kveria.viewer",
      viewerId: "excalidraw-viewer",
      filePath: excalidrawPath,
      vaultId: baseManifest.id,
    });
    expect(rendered.payload.kind).toBe("svg-scene");
    if (rendered.payload.kind === "svg-scene") {
      expect(rendered.payload.svg.toLowerCase()).not.toContain("<script");
      expect(rendered.payload.svg.toLowerCase()).not.toContain("onload");
      expect(rendered.payload.svg).toContain("<rect");
    }

    // Disallowed SourceRef ("restricted") rejects with CAPABILITY_DENIED.
    await expectRejectsWithError(
      api.renderPluginFileViewer({
        pluginId: "org.kveria.viewer",
        viewerId: "excalidraw-viewer",
        filePath: restrictedPath,
        vaultId: baseManifest.id,
      }),
    );

    // Resolution & UI Fallback Card check:
    const activeResolution = resolvePluginViewerTarget(
      excalidrawPath,
      contribs.catalog,
      contribs.viewerHints,
      primarySourceId,
    );
    expect(activeResolution.mode).toBe("plugin-viewer");

    const confinedResolution = resolvePluginViewerTarget(
      restrictedPath,
      contribs.catalog,
      contribs.viewerHints,
      "restricted",
    );
    expect(confinedResolution.mode).toBe("unsupported-fallback");
    if (confinedResolution.mode === "unsupported-fallback") {
      expect(confinedResolution.hint?.reason).toBe("source-confined");
    }

    const fallbackHtml = renderToStaticMarkup(
      <PluginCustomPanelViewer
        filePath={restrictedPath}
        vaultId={baseManifest.id}
        sourceRefId="restricted"
        locale="en"
        theme="light"
        resolution={
          confinedResolution as Exclude<
            typeof confinedResolution,
            { mode: "core-note" }
          >
        }
        onOpenPluginManager={() => {}}
      />,
    );
    expect(fallbackHtml).toContain("kveria-unsupported-format-card");
    expect(fallbackHtml).toContain("kveria-unsupported-plugin-hint");
    expect(fallbackHtml).toContain("kveria-open-plugin-manager-btn");

    // Disable viewer -> viewerHints reports disabled plugin and contributions empty out.
    await api.disablePlugin({
      pluginId: "org.kveria.viewer",
      scope: "profile",
    });
    const afterDisable = await api.getActivePluginContributions({
      vaultId: baseManifest.id,
    });
    expect(afterDisable.catalog.fileViewers.length).toBe(0);
    expect(afterDisable.viewerHints.some((h) => h.reason === "disabled")).toBe(
      true,
    );

    // SettingsDialog & AgentChatPanel contribution badges render cleanly.
    const wbStore = createWorkbenchStore({
      activePluginContributions: contribs.catalog,
    });
    const chatHtml = renderToStaticMarkup(
      <AgentChatPanel state={wbStore.getState()} />,
    );
    expect(chatHtml).toContain("[Plugin]");
    const settingsHtml = renderToStaticMarkup(
      <SettingsDialog
        open
        activeSection="plugins"
        locale="en"
        theme="light"
        appearance={wbStore.getState().appearance}
        editorBehavior={wbStore.getState().editorBehavior}
        vimPreviewEnabled={false}
        keymapOverrides={{}}
        hardwareAcceleration
        hardwareAccelerationRestartRequired={false}
        gpuStatus={null}
        privacyCost={wbStore.getState().privacyCostSettings}
        plugins={[
          {
            id: "org.kveria.viewer",
            name: "Kveria Format & Model Suite",
            version: "0.1.0",
            runtime: "js-utility",
            license: "Apache-2.0",
            sha256: packed.bundleSha256,
            capabilities: ["ui:panel", "vault:read"],
            faultStatus: "healthy",
            enabled: true,
            activationStatus: "active",
          },
        ]}
        activeContributions={contribs.catalog}
        pluginNotice={null}
        pluginError={null}
        onClose={() => {}}
        onSelectSection={() => {}}
        onSelectLocale={() => {}}
        onSelectTheme={() => {}}
        onUpdateAppearance={() => {}}
        onUpdateEditorBehavior={() => {}}
        onToggleVimPreview={() => {}}
        onUpdateKeymapOverrides={() => {}}
        onToggleHardwareAcceleration={() => {}}
        onRunVaultDoctor={() => {}}
        onUpdatePrivacyCost={() => {}}
        onTogglePlugin={() => {}}
        onImportKvpkg={() => {}}
        onDismissPluginBanner={() => {}}
      />,
    );
    expect(settingsHtml).toContain("FileViewer");
    expect(settingsHtml).toContain(".excalidraw");

    host.dispose();
  });

  test("5. Point 3 (Ingestor & Tool) enforces K-5 validation, SourceRef confinement, and Option 3A tool approval", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const store = createXdgPersistenceStore(env);
    const onboarding = store.completeOnboarding({
      locale: "en",
      theme: "dark",
      createQuickstart: true,
    });

    const notesDir = join(env.KVERIA_VAULT_PATH!, "quickstart");
    const restrictedDir = join(root, "restricted-docs");
    mkdirSync(notesDir, { recursive: true });
    mkdirSync(restrictedDir, { recursive: true });
    const excalidrawPath = join(notesDir, "board.excalidraw");
    const restrictedXmindPath = join(restrictedDir, "private.xmind");
    writeFileSync(excalidrawPath, SAMPLE_EXCALIDRAW_CONTENT, "utf8");
    writeFileSync(restrictedXmindPath, SAMPLE_XMIND_CONTENT, "utf8");

    const vaultPath = onboarding.quickstartVaultFile!;
    const baseManifest = store.openVaultManifest(vaultPath).manifest;
    const vaultManifest: VaultManifest = {
      ...baseManifest,
      defaultTargetSourceId: "notes",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: notesDir,
          access: "read-write",
          includeGlobs: ["**/*"],
          excludeGlobs: [],
        },
        {
          id: "restricted",
          label: "Restricted",
          rootUri: restrictedDir,
          access: "read-only",
          includeGlobs: ["**/*"],
          excludeGlobs: [],
        },
      ],
    };
    store.saveVaultManifest(vaultManifest, vaultPath);
    const vault = store.openVaultManifest(vaultPath);

    const manifest = buildFullExtensionManifest("org.kveria.ingestor-tool");
    const packed = packBundleWithManifest(manifest);
    const bundlePath = join(root, "ingestor-tool.kvpkg");
    writeFileSync(bundlePath, packed.bundleBytes);

    let emitForgedHash = false;
    const toolExecutions: Array<Record<string, unknown>> = [];

    const { factory } = createUtilityFactoryResponder(
      (_pid, method, params) => {
        if (method === "llm.complete") {
          const msgs = (params.messages as Array<{ role: string }>) ?? [];
          const hasToolResult = msgs.some((m) => m.role === "tool");
          if (!hasToolResult) {
            return {
              modelId: "qwen3-plugin-4b",
              content: "",
              finishReason: "tool_calls",
              toolCalls: [
                {
                  id: "call-plugin-1",
                  name: "plugin_diagram_export",
                  argumentsJson: JSON.stringify({
                    targetPath: excalidrawPath,
                  }),
                },
              ],
            };
          }
          return {
            modelId: "qwen3-plugin-4b",
            content: "Exported diagram metadata safely after approval.",
            finishReason: "stop",
          };
        }
        if (method === "ingestor.extract") {
          const excerpt = "KVCS TMS Layer";
          const content =
            typeof params.content === "string"
              ? params.content
              : SAMPLE_EXCALIDRAW_CONTENT;
          const startOffset = Math.max(0, content.indexOf(excerpt));
          return [
            {
              sourceId:
                typeof params.sourceId === "string" ? params.sourceId : "doc",
              startOffset,
              endOffset: startOffset + excerpt.length,
              quoteHash: emitForgedHash
                ? "0".repeat(64)
                : computeQuoteHash(excerpt),
              excerpt,
              tags: ["diagram", "kvcs"],
            },
          ];
        }
        if (method === "tool.execute") {
          toolExecutions.push(params);
          return {
            exported: true,
            targetPath: (params.args as { targetPath?: string })?.targetPath,
          };
        }
        return { ok: true };
      },
    );

    const allCaps = ["llm:complete", "ui:panel", "vault:read", "vault:write"];
    const mgr = trackManager(
      createPluginLifecycleManager({
        env,
        profilePolicy: {
          profileId: "default",
          globalPluginsEnabled: true,
          airGapped: false,
          plugins: {
            "org.kveria.ingestor-tool": {
              enabled: true,
              pinnedManifestSha256: packed.manifestSha256,
              grants: {
                "llm:complete": "allow",
                "ui:panel": "allow",
                "vault:read": "allow",
                "vault:write": "allow",
              },
              consent: {
                approvedManifestSha256: packed.manifestSha256,
                approvedCapabilities: allCaps,
                consentedAt: "2026-12-15T12:00:00.000Z",
              },
              allowedSourceRefIds: ["notes"],
            },
          },
        },
        vaultPolicy: {
          vaultId: vaultManifest.id,
          availableSourceRefIds: ["notes", "restricted"],
          sourceRefAccess: { notes: "read-write", restricted: "read-only" },
          overrides: {},
        },
        offlineMode: true,
        dispatcherOptions: { utilityProcessFactory: factory },
      }),
    );

    await mgr.getRegistry().installFromKvpkg({
      bundleBytes: packed.bundleBytes,
      expectedBundleSha256: packed.bundleSha256,
    });
    await mgr.activateForVault({
      vaultId: vaultManifest.id,
      availableSourceRefIds: ["notes", "restricted"],
      sourceRefAccess: { notes: "read-write", restricted: "read-only" },
      overrides: {},
    });

    // 5a) K-5 Ingestor rejection on forged quoteHash:
    emitForgedHash = true;
    const forgedRejection = await expectRejectsWithError(
      mgr.runIngestor("org.kveria.ingestor-tool", {
        sourceId: "notes:board.excalidraw",
        mediaType: "application/vnd.excalidraw+json",
        content: SAMPLE_EXCALIDRAW_CONTENT,
        vaultId: vaultManifest.id,
        sourceRefId: "notes",
      }),
    );
    expect(forgedRejection).toBeInstanceOf(PluginHostError);

    // 5b) reconcileVaultWithPlugins indexes allowed "notes" K-5 spans and skips "restricted":
    emitForgedHash = false;
    const db = await openVaultDatabase({
      filename: join(root, "vault-reconcile.sqlite"),
    });
    const ledger = await openKvcsVaultLedger({
      repoId: vaultManifest.id,
      database: db,
    });
    const ingestCalls: string[] = [];
    await reconcileVaultWithPlugins({
      manifest: vaultManifest,
      database: db,
      ledger,
      vaultBaseDir: root,
      env,
      pluginIngestor: async ({
        sourceRefId,
        relativePath,
        extension,
        mediaType,
        rawBytes,
        textContent,
      }) => {
        const matches = mgr.findIngestorsForFile(
          { extension, mediaType },
          { sourceRefId },
        );
        if (matches.length === 0) {
          return [];
        }
        ingestCalls.push(`${sourceRefId}:${relativePath}`);
        return mgr.runIngestor(matches[0]!.pluginId, {
          sourceId: `${sourceRefId}:${relativePath}`,
          mediaType,
          content: textContent ?? Buffer.from(rawBytes).toString("utf8"),
          vaultId: vaultManifest.id,
          sourceRefId,
          ingestorId: matches[0]!.ingestor.id,
        });
      },
    });

    expect(ingestCalls).toEqual(["notes:board.excalidraw"]);
    const ftsHits = db.searchChunksFts("KVCS", 10);
    expect(ftsHits.length).toBe(1);
    expect(ftsHits[0]!.content).toContain("KVCS");
    db.close();

    // 5c) AgentSessionRunner Option 3A interactive approval for plugin Tool:
    const events: AgentRunnerStreamEvent[] = [];
    const runner = createAgentSessionRunner({
      env,
      store,
      pluginManager: mgr,
      getActiveVault: () => vault,
      getActiveProfile: () => store.readProfile("default"),
    });
    const unsub = runner.subscribe((ev) => events.push(ev));

    const run = await runner.startRun({
      question: "Export board.excalidraw",
      provider: {
        id: "plugin-local",
        kind: "local",
        baseUrl: "http://127.0.0.1:11499/v1",
        model: "qwen3-plugin-4b",
        featureFlags: {
          toolCalling: true,
          structuredJson: false,
          vision: false,
          prefixCacheHint: false,
        },
        pluginId: "org.kveria.ingestor-tool",
        pluginProviderId: "local-mlx-bridge",
      },
      stream: false,
    });

    const approvalDeadline = Date.now() + 3000;
    let approvalId: string | undefined;
    while (Date.now() < approvalDeadline) {
      const approvalEv = events.find((e) => e.type === "approval_required");
      if (approvalEv?.type === "approval_required") {
        approvalId = approvalEv.approval.approvalId;
        break;
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(approvalId).toBeDefined();
    expect(toolExecutions.length).toBe(0);

    await runner.resolveApproval({
      runId: run.runId,
      approvalId: approvalId!,
      decision: "approve_once",
    });

    await waitForTerminalStreamEvent(events);
    expect(toolExecutions.length).toBe(1);
    const toolResult = events.find((e) => e.type === "tool_result");
    expect(toolResult).toBeDefined();
    if (toolResult?.type === "tool_result") {
      expect(toolResult.status).toBe("ok");
    }

    unsub();
    await runner.disposeAll();
  });

  test("6. en and zh-CN workbench i18n dictionaries preserve 100% key parity", () => {
    const enKeys = Object.keys(WORKBENCH_I18N_DICTIONARY.en).sort();
    const zhKeys = Object.keys(WORKBENCH_I18N_DICTIONARY["zh-CN"]).sort();
    expect(enKeys).toEqual(zhKeys);
  });

  test("7. hardens nested manifest depth, duplicate contributes/extensions, paired plugin provider IPC, and confined renderFileViewer", () => {
    let deepNode: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 14; i += 1) {
      deepNode = { nested: deepNode };
    }
    const deepReport = validatePluginManifest({
      id: "org.kveria.deep",
      name: "Deep Plugin",
      version: "1.0.0",
      kind: "workbench-panel",
      entryPoint: "dist/index.js",
      minKveriaVersion: "0.0.1",
      license: "MIT",
      capabilities: ["ui:panel"],
      contributes: {
        tools: [
          {
            name: "deep_tool",
            description: "Deep schema tool",
            inputSchema: deepNode,
            requiredCapabilities: [],
          },
        ],
      },
    });
    expect(deepReport.valid).toBe(false);

    const dupeAcrossSections = validatePluginManifest({
      id: "org.kveria.dupe",
      name: "Dupe Plugin",
      version: "1.0.0",
      kind: "workbench-panel",
      entryPoint: "dist/index.js",
      minKveriaVersion: "0.0.1",
      license: "MIT",
      capabilities: ["ui:panel"],
      contributes: {
        fileViewers: [
          {
            id: "v1",
            label: "V1",
            panelKind: "file-viewer",
            extensions: [".excalidraw"],
          },
        ],
      },
      extensions: {
        fileViewers: [
          {
            id: "v1",
            label: "V1 Dup",
            panelKind: "file-viewer",
            extensions: [".xmind"],
          },
        ],
      },
    });
    expect(dupeAcrossSections.valid).toBe(false);
    expect(
      dupeAcrossSections.errors.some((e) =>
        e.includes("across contributes and extensions"),
      ),
    ).toBe(true);

    expect(() =>
      validateAgentStartRunRequest({
        question: "test",
        provider: {
          id: "p1",
          kind: "local",
          baseUrl: "http://127.0.0.1:11434/v1",
          model: "m1",
          featureFlags: {
            toolCalling: true,
            structuredJson: false,
            vision: false,
            prefixCacheHint: false,
          },
          pluginId: "org.kveria.llm",
        },
      }),
    ).toThrow("pluginProviderId must be provided together");
  });
});
