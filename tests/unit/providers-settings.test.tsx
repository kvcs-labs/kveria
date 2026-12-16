import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  classifyProviderEndpointTier,
  normalizeProfileConfig,
  validateProviderEndpointUrl,
  type LlmProviderBinding,
} from "@kveria/core";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import { AgentChatPanel } from "../../apps/desktop/src/workbench/AgentChatPanel.tsx";
import { resolveAgentProviderPresets } from "../../apps/desktop/src/workbench/agent-chat-helpers.ts";
import {
  getProviderPresetHint,
  getProviderPresetLabel,
  getWorkbenchTranslations,
} from "../../apps/desktop/src/workbench/i18n.ts";
import { resolveActiveExtractionProvider } from "../../apps/desktop/src/workbench/l1-extraction-helpers.ts";
import {
  LLM_PROVIDER_PRESETS,
  LLM_PROVIDER_PRESET_CATEGORIES,
  buildProviderPresetDraft,
  describePluginProviderVisibility,
  suggestUniqueProviderPresetId,
  validateProviderBindingDraft,
} from "../../apps/desktop/src/workbench/provider-helpers.ts";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  createTestKeyringAdapter,
  registerIpcHandlers,
  validateCredentialStoreRequest,
  validateProfileUpdateRequest,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";

const originalWindow = (globalThis as { window?: unknown }).window;
const tempDirs: string[] = [];
const activeServers: Array<{ stop(closeActiveConnections?: boolean): void }> =
  [];

function makeTempDir(prefix = "kveria-providers-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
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

function createInMemoryIpcPair(): {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
} {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  const ipcMain: IpcMainLike = {
    handle(channel, listener) {
      handlers.set(channel, listener);
    },
  };
  const ipcRenderer: IpcRendererLike = {
    async invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        throw new Error(`Missing IPC handler for ${channel}`);
      }
      return await handler({}, payload);
    },
  };
  return { ipcMain, ipcRenderer };
}

function startMockOpenAiServer(
  onRequest: (request: Request, bodyText: string) => Response,
): string {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const bodyText = await request.text();
      return onRequest(request, bodyText);
    },
  });
  activeServers.push(server);
  return `http://127.0.0.1:${server.port}/v1`;
}

async function expectRejectedWith(
  promise: Promise<unknown>,
  pattern: RegExp,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error: unknown) {
    caught = error;
  }
  expect(caught).toBeDefined();
  const message = caught instanceof Error ? caught.message : String(caught);
  expect(message).toMatch(pattern);
}

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  while (activeServers.length > 0) {
    activeServers.pop()?.stop(true);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("AI Providers settings, validation, credentials, and active provider selection", () => {
  test("1. provider endpoint tier classification and draft validation cover URLs, duplicates, and Air-Gap blocking", () => {
    expect(classifyProviderEndpointTier("http://127.0.0.1:11434/v1")).toBe(
      "local",
    );
    expect(classifyProviderEndpointTier("http://localhost:8000/v1")).toBe(
      "local",
    );
    expect(classifyProviderEndpointTier("http://10.0.0.12:8000/v1")).toBe(
      "intranet",
    );
    expect(classifyProviderEndpointTier("https://api.example.com/v1")).toBe(
      "cloud",
    );
    expect(classifyProviderEndpointTier("ftp://example.com")).toBe("cloud");

    const existing: readonly LlmProviderBinding[] = [
      {
        id: "local-ollama",
        kind: "builtin",
        label: "Local Ollama",
        modelId: "qwen2.5-coder",
        endpointUrl: "http://127.0.0.1:11434/v1",
        credentialKeyRef: "kveria.provider.default.local-ollama",
      },
    ];

    const duplicate = validateProviderBindingDraft(
      {
        id: "local-ollama",
        label: "Duplicate",
        kind: "builtin",
        modelId: "qwen2.5-coder",
        endpointUrl: "http://127.0.0.1:11434/v1",
        credentialKeyRef: "",
      },
      { existing, airGapped: false },
    );
    expect(duplicate.errors.id).toBe("id_duplicate");
    expect(duplicate.normalized).toBeUndefined();

    const editingSame = validateProviderBindingDraft(
      {
        id: "local-ollama",
        label: "Renamed Ollama",
        kind: "builtin",
        modelId: "qwen3:8b",
        endpointUrl: "http://127.0.0.1:11434/v1",
        credentialKeyRef: "kveria.provider.default.local-ollama",
      },
      { existing, editingId: "local-ollama", airGapped: false },
    );
    expect(editingSame.errors).toEqual({});
    expect(editingSame.tier).toBe("local");
    expect(editingSame.normalized?.label).toBe("Renamed Ollama");

    const invalidUrl = validateProviderBindingDraft(
      {
        id: "bad url",
        label: "",
        kind: "builtin",
        modelId: "",
        endpointUrl: "https://user:pass@api.example.com/v1",
        credentialKeyRef: "bad ref!",
      },
      { existing, airGapped: false },
    );
    expect(invalidUrl.errors.id).toBe("id_invalid");
    expect(invalidUrl.errors.modelId).toBe("model_required");
    expect(invalidUrl.errors.endpointUrl).toBe("embedded_credentials");
    expect(invalidUrl.errors.credentialKeyRef).toBe("credential_ref_invalid");

    const airGapBlocked = validateProviderBindingDraft(
      {
        id: "cloud-openai",
        label: "Cloud OpenAI",
        kind: "builtin",
        modelId: "gpt-4.1",
        endpointUrl: "https://api.example.com/v1",
        credentialKeyRef: "",
      },
      { existing, airGapped: true },
    );
    expect(airGapBlocked.tier).toBe("cloud");
    expect(airGapBlocked.errors.airGap).toBe("air_gap_blocked");
    expect(airGapBlocked.normalized).toBeUndefined();

    const localAllowed = validateProviderBindingDraft(
      {
        id: "intranet-vllm",
        label: "Intranet vLLM",
        kind: "plugin",
        modelId: "deepseek-v4-flash",
        endpointUrl: "http://10.0.0.5:8000/v1",
        credentialKeyRef: "",
      },
      { existing, airGapped: true },
    );
    expect(localAllowed.errors).toEqual({});
    expect(localAllowed.tier).toBe("intranet");
    expect(localAllowed.normalized).toEqual({
      id: "intranet-vllm",
      kind: "plugin",
      label: "Intranet vLLM",
      modelId: "deepseek-v4-flash",
      endpointUrl: "http://10.0.0.5:8000/v1",
    });

    const visibility = describePluginProviderVisibility(
      {
        llmProviders: [
          {
            pluginId: "org.kveria.local-llm",
            pluginName: "Local LLM Plugin",
            pluginVersion: "0.1.0",
            runtime: "js-utility",
            provider: {
              id: "plugin-ollama",
              label: "Plugin Ollama",
              kind: "local",
              baseUrl: "http://127.0.0.1:11500/v1",
              models: ["qwen3"],
            },
            offlineMode: true,
          },
        ],
        fileViewers: [],
        ingestors: [],
        tools: [],
      },
      [
        {
          id: "org.kveria.pending-llm",
          name: "Pending LLM Plugin",
          enabled: false,
          capabilities: ["llm:complete"],
          activationStatus: "consent_required",
        },
      ],
    );
    expect(visibility.activeProviders).toHaveLength(1);
    expect(visibility.activeProviders[0]?.pluginName).toBe("Local LLM Plugin");
    expect(visibility.pendingPlugins).toEqual([
      {
        pluginId: "org.kveria.pending-llm",
        pluginName: "Pending LLM Plugin",
        state: "consent_required",
      },
    ]);
  });

  test("2. profile normalization and IPC schema validation strip secret fields and reject bad bindings", () => {
    const normalized = normalizeProfileConfig({
      schemaVersion: 1,
      id: "default",
      locale: "en",
      theme: "light",
      vimPreviewEnabled: false,
      recentVaultIds: [],
      providers: [
        {
          id: "local-1",
          kind: "builtin",
          label: "Local One",
          modelId: "qwen2.5-coder",
          endpointUrl: "http://127.0.0.1:11434/v1",
          credentialKeyRef: "kveria.provider.default.local-1",
          apiKey: "raw-secret-should-strip",
        },
        {
          id: "local-1",
          kind: "builtin",
          modelId: "duplicate-id-dropped",
          endpointUrl: "http://127.0.0.1:11434/v1",
        },
        {
          id: "bad-url",
          kind: "builtin",
          modelId: "m",
          endpointUrl: "file:///tmp/model",
        },
      ],
      keymapOverrides: {},
    });
    expect(normalized.providers).toEqual([
      {
        id: "local-1",
        kind: "builtin",
        label: "Local One",
        modelId: "qwen2.5-coder",
        endpointUrl: "http://127.0.0.1:11434/v1",
        credentialKeyRef: "kveria.provider.default.local-1",
      },
    ]);
    expect(JSON.stringify(normalized)).not.toContain("raw-secret-should-strip");

    const validated = validateProfileUpdateRequest({
      providers: [
        {
          id: "intranet-1",
          kind: "plugin",
          label: "Intranet Gateway",
          modelId: "deepseek-v4-flash",
          endpointUrl: "http://10.0.0.8:8000/v1",
          credentialKeyRef: "",
        },
      ],
      activeProviderId: "intranet-1",
    });
    expect(validated.providers).toEqual([
      {
        id: "intranet-1",
        kind: "plugin",
        label: "Intranet Gateway",
        modelId: "deepseek-v4-flash",
        endpointUrl: "http://10.0.0.8:8000/v1",
      },
    ]);
    expect(validated.activeProviderId).toBe("intranet-1");

    expect(() =>
      validateProfileUpdateRequest({
        providers: [
          {
            id: "raw-secret",
            kind: "builtin",
            modelId: "m",
            endpointUrl: "http://127.0.0.1:11434/v1",
            apiKey: "dummy-secret-value",
          },
        ],
      }),
    ).toThrow(/raw secret field/);
    expect(() =>
      validateProfileUpdateRequest({
        providers: [
          {
            id: "dup",
            kind: "builtin",
            modelId: "m",
            endpointUrl: "http://127.0.0.1:11434/v1",
          },
          {
            id: "dup",
            kind: "builtin",
            modelId: "m2",
            endpointUrl: "http://127.0.0.1:11434/v1",
          },
        ],
      }),
    ).toThrow(/Duplicate providers id/);
    expect(() =>
      validateProfileUpdateRequest({
        providers: [
          {
            id: "bad-url",
            kind: "builtin",
            modelId: "m",
            endpointUrl: "https://user:pass@api.example.com/v1",
          },
        ],
      }),
    ).toThrow(/endpointUrl is invalid/);

    const credentialRequest = validateCredentialStoreRequest({
      keyRef: "kveria.provider.default.local",
      secret: "dummy-credential-value",
      providerId: "local",
      label: "Local Ollama",
      headerName: "Authorization",
      scheme: "Bearer",
    });
    expect(credentialRequest.keyRef).toBe("kveria.provider.default.local");
    expect(() =>
      validateCredentialStoreRequest({
        keyRef: "bad key!",
        secret: "dummy-credential-value",
      }),
    ).toThrow(/keyRef/);
    expect(() =>
      validateCredentialStoreRequest({
        keyRef: "kveria.provider.default.local",
        secret: "line1\nline2",
      }),
    ).toThrow(/single-line/);
  });

  test("3. store manages provider CRUD, active selection, Air-Gap errors, and credential references without retaining secrets", async () => {
    const profileUpdates: Array<Record<string, unknown>> = [];
    const storedCredentials = new Map<
      string,
      {
        readonly keyRef: string;
        readonly profileId: string;
        readonly providerId?: string;
        readonly headerName: string;
        readonly scheme: "Bearer" | "Raw";
        readonly label?: string;
        readonly createdAt: string;
        readonly updatedAt: string;
      }
    >();
    const secretSeenByBridge: string[] = [];
    const mockBridge = {
      updateProfile: (request: Record<string, unknown>) => {
        profileUpdates.push(request);
        return Promise.resolve({ profile: request });
      },
      storeCredential: (request: {
        readonly keyRef: string;
        readonly secret: string;
        readonly providerId?: string;
        readonly label?: string;
        readonly headerName?: string;
        readonly scheme?: "Bearer" | "Raw";
      }) => {
        secretSeenByBridge.push(request.secret);
        const entry = {
          keyRef: request.keyRef,
          profileId: "default",
          ...(request.providerId !== undefined
            ? { providerId: request.providerId }
            : {}),
          headerName: request.headerName ?? "Authorization",
          scheme: request.scheme ?? "Bearer",
          ...(request.label !== undefined ? { label: request.label } : {}),
          createdAt: "2026-12-16T00:00:00.000Z",
          updatedAt: "2026-12-16T00:00:00.000Z",
        };
        storedCredentials.set(request.keyRef, entry);
        return Promise.resolve({ entry });
      },
      deleteCredential: (request: { readonly keyRef: string }) => {
        const deleted = storedCredentials.delete(request.keyRef);
        return Promise.resolve({ keyRef: request.keyRef, deleted });
      },
      listCredentials: () =>
        Promise.resolve({ entries: [...storedCredentials.values()] }),
    };
    (globalThis as { window?: unknown }).window = { kveria: mockBridge };

    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    const localBinding: LlmProviderBinding = {
      id: "local-ollama",
      kind: "builtin",
      label: "Local Ollama",
      modelId: "qwen2.5-coder",
      endpointUrl: "http://127.0.0.1:11434/v1",
      credentialKeyRef: "kveria.provider.default.local-ollama",
    };
    const cloudBinding: LlmProviderBinding = {
      id: "cloud-openai",
      kind: "builtin",
      label: "Cloud OpenAI",
      modelId: "gpt-4.1",
      endpointUrl: "https://api.example.com/v1",
    };
    const secret = "dummy-credential-value-for-test";

    expect(
      await store.getState().saveProviderBinding(localBinding, {
        makeActive: true,
      }),
    ).toBe(true);
    expect(store.getState().profile?.providers).toEqual([localBinding]);
    expect(store.getState().profile?.activeProviderId).toBe("local-ollama");
    expect(store.getState().agentSelectedProviderId).toBe("local-ollama");
    expect(profileUpdates[0]).toEqual({
      providers: [localBinding],
      activeProviderId: "local-ollama",
    });
    expect(JSON.stringify(profileUpdates)).not.toContain(secret);

    const activeExtraction = resolveActiveExtractionProvider(
      store.getState().profile,
      store.getState().activePluginContributions,
      store.getState().agentSelectedProviderId,
      false,
    );
    expect(activeExtraction.provider.id).toBe("local-ollama");
    expect(activeExtraction.provider.model).toBe("qwen2.5-coder");
    expect(activeExtraction.provider.credentialKeyRef).toBe(
      "kveria.provider.default.local-ollama",
    );
    const presets = resolveAgentProviderPresets(
      store.getState().profile,
      store.getState().activePluginContributions,
    );
    expect(presets.find((preset) => preset.id === "local-ollama")?.label).toBe(
      "Local Ollama (qwen2.5-coder)",
    );

    expect(
      await store.getState().storeProviderCredential({
        keyRef: "kveria.provider.default.local-ollama",
        secret,
        providerId: "local-ollama",
        label: "Local Ollama",
      }),
    ).toBe(true);
    expect(secretSeenByBridge).toEqual([secret]);
    expect(store.getState().credentialRefs).toHaveLength(1);
    expect(store.getState().credentialRefs[0]?.keyRef).toBe(
      "kveria.provider.default.local-ollama",
    );
    expect("secret" in (store.getState().credentialRefs[0] ?? {})).toBe(false);
    expect(JSON.stringify(store.getState().credentialRefs)).not.toContain(
      secret,
    );
    expect(JSON.stringify(store.getState().profile)).not.toContain(secret);
    expect(JSON.stringify(store.getState().credentialRefs)).not.toContain(
      secret,
    );

    expect(
      await store.getState().saveProviderBinding(cloudBinding, {
        makeActive: true,
      }),
    ).toBe(true);
    expect(store.getState().profile?.activeProviderId).toBe("cloud-openai");
    expect(await store.getState().selectActiveProvider("local-ollama")).toBe(
      true,
    );
    expect(store.getState().profile?.activeProviderId).toBe("local-ollama");
    expect(store.getState().agentSelectedProviderId).toBe("local-ollama");

    store.getState().updatePrivacyCostSettings({ airGapped: true });
    expect(await store.getState().selectActiveProvider("cloud-openai")).toBe(
      false,
    );
    expect(store.getState().providerError).toContain("Air-Gapped");
    expect(store.getState().profile?.activeProviderId).toBe("local-ollama");

    expect(await store.getState().removeProviderBinding("local-ollama")).toBe(
      true,
    );
    // Cloud binding remains but is blocked under Air-Gap until it is removed.
    expect(store.getState().profile?.providers).toEqual([cloudBinding]);
    expect(await store.getState().removeProviderBinding("cloud-openai")).toBe(
      true,
    );
    expect(store.getState().profile?.providers).toEqual([]);
    expect(store.getState().profile?.activeProviderId).toBeUndefined();
    const lastUpdate = profileUpdates[profileUpdates.length - 1];
    expect(lastUpdate).toEqual({ providers: [], activeProviderId: null });

    expect(
      await store
        .getState()
        .deleteProviderCredential("kveria.provider.default.local-ollama"),
    ).toBe(true);
    expect(store.getState().credentialRefs).toEqual([]);
    expect(store.getState().providerNotice).not.toBeNull();
  });

  test("4. host credential IPC encrypts vault entries, validates inputs, and keeps secrets out of profile.json", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      safeStorage: createTestKeyringAdapter(),
      nowIso: () => "2026-12-16T00:00:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);
    const secret = "dummy-credential-value-for-vault";

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "light",
        createQuickstart: false,
      });
      const stored = await api.storeCredential({
        keyRef: "kveria.provider.default.local-ollama",
        secret,
        providerId: "local-ollama",
        label: "Local Ollama",
      });
      expect(stored.entry.keyRef).toBe("kveria.provider.default.local-ollama");
      expect(JSON.stringify(stored)).not.toContain(secret);

      const listed = await api.listCredentials();
      expect(listed.entries).toHaveLength(1);
      expect(JSON.stringify(listed)).not.toContain(secret);

      const vaultFile = join(
        host.store.resolvePaths().configHome,
        "credentials.vault.json",
      );
      expect(existsSync(vaultFile)).toBe(true);
      const vaultRaw = readFileSync(vaultFile, "utf8");
      expect(vaultRaw).not.toContain(secret);
      expect(vaultRaw).toContain("cipherTextBase64");

      await api.updateProfile({
        providers: [
          {
            id: "local-ollama",
            kind: "builtin",
            label: "Local Ollama",
            modelId: "qwen2.5-coder",
            endpointUrl: "http://127.0.0.1:11434/v1",
            credentialKeyRef: "kveria.provider.default.local-ollama",
          },
          {
            id: "cloud-openai",
            kind: "builtin",
            label: "Cloud OpenAI",
            modelId: "gpt-4.1",
            endpointUrl: "https://api.example.com/v1",
          },
          {
            id: "intranet-vllm",
            kind: "plugin",
            modelId: "deepseek-v4-flash",
            endpointUrl: "http://10.0.0.8:8000/v1",
          },
        ],
        activeProviderId: "local-ollama",
      });
      const profileFile = join(
        host.store.resolvePaths().configHome,
        "profiles",
        "default",
        "profile.json",
      );
      const profileRaw = readFileSync(profileFile, "utf8");
      expect(profileRaw).not.toContain(secret);
      const fetched = await api.getProfile();
      expect(fetched.profile?.providers).toHaveLength(3);
      expect(fetched.profile?.activeProviderId).toBe("local-ollama");

      // Removing the active provider without choosing a replacement clears it.
      const removed = await api.updateProfile({
        providers: [
          {
            id: "intranet-vllm",
            kind: "plugin",
            modelId: "deepseek-v4-flash",
            endpointUrl: "http://10.0.0.8:8000/v1",
          },
        ],
      });
      expect(removed.profile.activeProviderId).toBeUndefined();

      // Duplicate IDs, raw secret fields, malformed URLs, and Air-Gap cloud saves fail closed.
      await expectRejectedWith(
        api.updateProfile({
          providers: [
            {
              id: "dup",
              kind: "builtin",
              modelId: "m",
              endpointUrl: "http://127.0.0.1:11434/v1",
            },
            {
              id: "dup",
              kind: "builtin",
              modelId: "m2",
              endpointUrl: "http://127.0.0.1:11434/v1",
            },
          ],
        }),
        /Duplicate providers id/,
      );
      await expectRejectedWith(
        api.updateProfile({
          providers: [
            {
              id: "raw-secret",
              kind: "builtin",
              modelId: "m",
              endpointUrl: "http://127.0.0.1:11434/v1",
              apiKey: secret,
            } as unknown as LlmProviderBinding,
          ],
        }),
        /raw secret field/,
      );
      await expectRejectedWith(
        api.updateProfile({
          providers: [
            {
              id: "bad-url",
              kind: "builtin",
              modelId: "m",
              endpointUrl: "http://user:pass@10.0.0.8:8000/v1",
            },
          ],
        }),
        /endpointUrl is invalid/,
      );

      await api.updateProfile({
        providers: [
          {
            id: "local-ollama",
            kind: "builtin",
            modelId: "qwen2.5-coder",
            endpointUrl: "http://127.0.0.1:11434/v1",
            credentialKeyRef: "kveria.provider.default.local-ollama",
          },
          {
            id: "cloud-openai",
            kind: "builtin",
            modelId: "gpt-4.1",
            endpointUrl: "https://api.example.com/v1",
          },
        ],
        activeProviderId: "local-ollama",
      });
      await api.updateProfile({ airGapped: true });
      await expectRejectedWith(
        api.updateProfile({
          providers: [
            {
              id: "cloud-blocked",
              kind: "builtin",
              modelId: "gpt-4.1",
              endpointUrl: "https://api.example.com/v1",
            },
          ],
        }),
        /AIR_GAP_BLOCKED|blocked while Air-Gapped/,
      );
      await expectRejectedWith(
        api.updateProfile({ activeProviderId: "cloud-openai" }),
        /blocked while Air-Gapped/,
      );

      const deleted = await api.deleteCredential({
        keyRef: "kveria.provider.default.local-ollama",
      });
      expect(deleted).toEqual({
        keyRef: "kveria.provider.default.local-ollama",
        deleted: true,
      });
      expect((await api.listCredentials()).entries).toEqual([]);
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("5. host agent runner injects vault credentials for the selected profile provider endpoint", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const secret = "dummy-credential-value-for-agent";
    let capturedAuthorization: string | null = null;
    const serverUrl = startMockOpenAiServer((request) => {
      capturedAuthorization = request.headers.get("authorization");
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { content: "Authenticated local reply." },
          },
        ],
        usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 },
      });
    });
    const host = createKveriaMainHost({
      env,
      safeStorage: createTestKeyringAdapter(),
      nowIso: () => "2026-12-16T00:00:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "light",
        createQuickstart: true,
      });
      await api.createQuickstartVault({ name: "Providers Vault" });
      await api.storeCredential({
        keyRef: "kveria.provider.default.local-auth",
        secret,
        providerId: "local-auth",
      });
      const updated = await api.updateProfile({
        providers: [
          {
            id: "local-auth",
            kind: "builtin",
            label: "Local Auth",
            modelId: "qwen2.5-coder",
            endpointUrl: serverUrl,
            credentialKeyRef: "kveria.provider.default.local-auth",
          },
        ],
        activeProviderId: "local-auth",
      });
      const binding = updated.profile.providers[0];
      expect(binding?.id).toBe("local-auth");
      const started = await api.startAgentRun({
        sessionId: "sess-provider-auth",
        question: "Hello authenticated local model",
        provider: {
          id: binding!.id,
          kind: "local",
          baseUrl: binding!.endpointUrl,
          model: binding!.modelId,
          credentialKeyRef: binding!.credentialKeyRef,
          featureFlags: {
            toolCalling: false,
            structuredJson: false,
            vision: false,
            prefixCacheHint: true,
          },
        },
      });
      const result = await host.agentRunner.waitForRun(started.runId);
      expect(result?.answer).toBe("Authenticated local reply.");
      expect(capturedAuthorization as string | null).toBe(`Bearer ${secret}`);
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("6. Settings -> AI Providers renders EN/zh-CN labels, active controls, provider list, and plugin visibility", () => {
    const store = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
      settingsOpen: true,
      settingsSection: "providers",
    });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    // Persist provider bindings through the store without a bridge in SSR.
    void store.getState().saveProviderBinding(
      {
        id: "local-ollama",
        kind: "builtin",
        label: "Local Ollama",
        modelId: "qwen2.5-coder",
        endpointUrl: "http://127.0.0.1:11434/v1",
        credentialKeyRef: "kveria.provider.default.local-ollama",
      },
      { makeActive: true },
    );
    void store.getState().saveProviderBinding(
      {
        id: "cloud-openai",
        kind: "builtin",
        label: "Cloud OpenAI",
        modelId: "gpt-4.1",
        endpointUrl: "https://api.example.com/v1",
      },
      { makeActive: false },
    );

    const enHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(enHtml).toContain('data-testid="kveria-settings-nav-providers"');
    expect(enHtml).toContain('data-testid="kveria-settings-section-providers"');
    expect(enHtml).toContain("AI Providers");
    expect(enHtml).toContain("Add Provider");
    expect(enHtml).toContain("Active Provider");
    expect(enHtml).toContain('data-testid="kveria-active-provider-select"');
    expect(enHtml).toContain("Local Ollama");
    expect(enHtml).toContain("Cloud OpenAI");
    expect(enHtml).toContain("Local-only");
    expect(enHtml).toContain("Cloud");
    expect(enHtml).toContain('data-testid="kveria-provider-add-button"');
    expect(enHtml).toContain("Plugin-Provided LLM Providers");
    expect(enHtml).toContain("Local Ollama");

    const pluginStore = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
      settingsOpen: true,
      settingsSection: "providers",
      installedPlugins: [
        {
          id: "org.kveria.pending-llm",
          name: "Pending LLM Plugin",
          version: "0.1.0",
          runtime: "js-utility",
          license: "Apache-2.0",
          sha256: "a".repeat(64),
          capabilities: ["llm:complete"],
          faultStatus: "disabled",
          enabled: false,
          activationStatus: "consent_required",
        },
      ],
      activePluginContributions: {
        llmProviders: [
          {
            pluginId: "org.kveria.local-llm",
            pluginName: "Local LLM Plugin",
            pluginVersion: "0.1.0",
            runtime: "js-utility",
            provider: {
              id: "plugin-ollama",
              label: "Plugin Ollama",
              kind: "local",
              baseUrl: "http://127.0.0.1:11500/v1",
              models: ["qwen3"],
            },
            offlineMode: true,
          },
        ],
        fileViewers: [],
        ingestors: [],
        tools: [],
      },
    });
    pluginStore.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    const pluginHtml = renderToStaticMarkup(<KveriaApp store={pluginStore} />);
    expect(pluginHtml).toContain("Plugin Ollama");
    expect(pluginHtml).toContain("Local LLM Plugin");
    expect(pluginHtml).toContain("Add as Provider");
    expect(pluginHtml).toContain("Pending LLM Plugin");
    expect(pluginHtml).toContain("Needs Consent");
    expect(pluginHtml).toContain(
      "Enable the plugin and approve its permissions in Settings → Plugins before using its LLM provider.",
    );

    store.getState().selectLocale("zh-CN");
    const zhHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(zhHtml).toContain("AI 模型提供方");
    expect(zhHtml).toContain("添加提供方");
    expect(zhHtml).toContain("当前提供方");
    expect(zhHtml).toContain("已配置提供方");
    expect(zhHtml).toContain("插件提供的 LLM 模型提供方");
  });

  test("7. Settings -> AI Providers renders the add/edit form with password secret input and Air-Gap errors", () => {
    const store = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
      settingsOpen: true,
      settingsSection: "providers",
    });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    void store.getState().saveProviderBinding(
      {
        id: "cloud-openai",
        kind: "builtin",
        modelId: "gpt-4.1",
        endpointUrl: "https://api.example.com/v1",
      },
      { makeActive: true },
    );
    store.getState().updatePrivacyCostSettings({ airGapped: true });
    const html = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(html).toContain('data-testid="kveria-provider-entry-cloud-openai"');
    expect(html).toContain(
      'data-testid="kveria-provider-airgap-block-cloud-openai"',
    );
    expect(html).toContain('data-testid="kveria-providers-airgap-notice"');
    expect(html).toContain("Cloud providers are blocked");
  });

  test("8. hydration syncs the persisted active profile provider into the empty default Agent Chat session while preserving explicit session overrides", async () => {
    const localBinding: LlmProviderBinding = {
      id: "local-llama",
      kind: "builtin",
      label: "Local llama.cpp",
      modelId: "Qwen3-8B-Q4_K_M",
      endpointUrl: "http://127.0.0.1:18080/v1",
      credentialKeyRef: "kveria.provider.default.local-llama",
    };
    (globalThis as { window?: unknown }).window = {
      kveria: {
        getProfile: () =>
          Promise.resolve({
            isFirstLaunch: false,
            paths: { profilesDir: "/tmp/profiles" },
            profile: {
              schemaVersion: 1,
              id: "default",
              locale: "en",
              theme: "light",
              vimPreviewEnabled: false,
              recentVaultIds: [],
              providers: [localBinding],
              activeProviderId: "local-llama",
              keymapOverrides: {},
            },
            activeVault: null,
          }),
      },
    };

    const store = createWorkbenchStore({ isFirstLaunch: true, locale: "en" });
    await store.getState().hydrateFromBridge();
    expect(store.getState().profile?.activeProviderId).toBe("local-llama");
    expect(store.getState().agentSelectedProviderId).toBe("local-llama");
    expect(store.getState().privacyCostSettings.agentRuntime).toBe("built-in");
    const defaultSessionId = store.getState().activeAgentSessionId;
    expect(defaultSessionId).toBe("sess-main");
    const defaultSession =
      store.getState().agentSessionStatesById[defaultSessionId]!;
    expect(defaultSession.providerId).toBe("local-llama");
    expect(defaultSession.model).toBe("Qwen3-8B-Q4_K_M");
    expect(defaultSession.runtimeKind).toBe("built-in");
    expect(defaultSession.providerCustomized).not.toBe(true);

    const html = renderToStaticMarkup(
      <AgentChatPanel state={store.getState()} />,
    );
    expect(html).toContain('<option value="local-llama" selected=""');
    expect(html).toContain("Qwen3-8B-Q4_K_M");
    expect(html).toContain('data-billing-kind="builtin-free"');
    expect(html).toContain("$0.00 (Local / Intranet)");

    // Explicit Agent Chat selection stays intact when the profile active provider is set again.
    store.getState().selectAgentProvider("intranet-vllm", defaultSessionId);
    expect(
      store.getState().agentSessionStatesById[defaultSessionId]!.providerId,
    ).toBe("intranet-vllm");
    expect(await store.getState().selectActiveProvider("local-llama")).toBe(
      true,
    );
    expect(store.getState().agentSelectedProviderId).toBe("local-llama");
    expect(
      store.getState().agentSessionStatesById[defaultSessionId]!.providerId,
    ).toBe("intranet-vllm");
    expect(
      store.getState().agentSessionStatesById[defaultSessionId]!.model,
    ).toBe("deepseek-v4-flash");
  });

  test("9. built-in LLM provider preset catalog covers curated vendors, prefills valid drafts, avoids ID collisions, and localizes labels/hints", () => {
    const requiredEndpoints: Readonly<Record<string, string>> = {
      openai: "https://api.openai.com/v1",
      openrouter: "https://openrouter.ai/api/v1",
      "opencode-zen": "https://opencode.ai/zen/v1",
      "siliconflow-cn": "https://api.siliconflow.cn/v1",
      "siliconflow-global": "https://api.siliconflow.com/v1",
      dashscope: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      "moonshot-kimi": "https://api.moonshot.cn/v1",
      "zhipu-glm": "https://open.bigmodel.cn/api/paas/v4",
      deepseek: "https://api.deepseek.com/v1",
      groq: "https://api.groq.com/openai/v1",
      mistral: "https://api.mistral.ai/v1",
      xai: "https://api.x.ai/v1",
      "together-ai": "https://api.together.xyz/v1",
      "fireworks-ai": "https://api.fireworks.ai/inference/v1",
      cerebras: "https://api.cerebras.ai/v1",
      "nvidia-nim": "https://integrate.api.nvidia.com/v1",
      "ollama-cloud": "https://ollama.com/v1",
      "local-ollama": "http://127.0.0.1:11434/v1",
      "lm-studio": "http://127.0.0.1:1234/v1",
      "vllm-intranet": "http://127.0.0.1:8000/v1",
      "aws-bedrock":
        "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
      "google-vertex":
        "https://aiplatform.googleapis.com/v1/projects/YOUR_PROJECT/locations/global/endpoints/openapi",
      "azure-ai-foundry": "https://YOUR_RESOURCE.openai.azure.com/openai/v1",
    };

    const ids: readonly string[] = LLM_PROVIDER_PRESETS.map(
      (preset) => preset.id,
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(Object.keys(requiredEndpoints).sort());
    for (const [id, endpoint] of Object.entries(requiredEndpoints)) {
      expect(
        LLM_PROVIDER_PRESETS.find((preset) => preset.id === id)?.endpointUrl,
      ).toBe(endpoint);
    }
    for (const category of LLM_PROVIDER_PRESET_CATEGORIES) {
      expect(
        LLM_PROVIDER_PRESETS.some((preset) => preset.category === category),
      ).toBe(true);
    }

    const credentialRefs = LLM_PROVIDER_PRESETS.filter(
      (preset) => preset.credentialKeyRef.length > 0,
    ).map((preset) => preset.credentialKeyRef);
    expect(new Set(credentialRefs).size).toBe(credentialRefs.length);

    for (const preset of LLM_PROVIDER_PRESETS) {
      expect(preset.kind).toBe("builtin");
      expect(preset.label.trim().length).toBeGreaterThan(0);
      expect(preset.modelId.trim().length).toBeGreaterThan(0);
      if (preset.category === "local") {
        expect(preset.credentialKeyRef).toBe("");
      } else {
        expect(preset.credentialKeyRef).toBe(`kveria.provider.${preset.id}`);
      }

      const endpoint = validateProviderEndpointUrl(preset.endpointUrl);
      expect(endpoint.ok).toBe(true);
      if (endpoint.ok) {
        expect(endpoint.tier).toBe(
          preset.category === "local" ? "local" : "cloud",
        );
      }

      const draft = buildProviderPresetDraft(preset, []);
      expect(draft).toEqual({
        id: preset.id,
        label: preset.label,
        kind: "builtin",
        modelId: preset.modelId,
        endpointUrl: preset.endpointUrl,
        credentialKeyRef: preset.credentialKeyRef,
      });
      const validation = validateProviderBindingDraft(draft, {
        existing: [],
        airGapped: false,
      });
      expect(validation.errors).toEqual({});
      expect(validation.normalized).toBeDefined();
      expect(validation.tier).toBe(
        preset.category === "local" ? "local" : "cloud",
      );

      for (const locale of ["en", "zh-CN"] as const) {
        const translations = getWorkbenchTranslations(locale);
        expect(
          getProviderPresetLabel(preset.id, locale).length,
        ).toBeGreaterThan(0);
        expect(
          getProviderPresetHint(preset.hintKey, locale).length,
        ).toBeGreaterThan(0);
        expect(translations.settingsProviderPresetLabel.length).toBeGreaterThan(
          0,
        );
        expect(
          translations.settingsProviderPresetCustom.length,
        ).toBeGreaterThan(0);
      }
    }

    // Selecting a preset that collides with an existing provider id appends a numeric suffix.
    const openAiPreset = LLM_PROVIDER_PRESETS.find(
      (preset) => preset.id === "openai",
    )!;
    const existingBindings: readonly LlmProviderBinding[] = [
      {
        id: "openai",
        kind: "builtin",
        modelId: "gpt-4.1-mini",
        endpointUrl: "https://api.openai.com/v1",
      },
      {
        id: "openai-2",
        kind: "builtin",
        modelId: "gpt-4.1-mini",
        endpointUrl: "https://api.openai.com/v1",
      },
    ];
    const draftWithCollision = buildProviderPresetDraft(
      openAiPreset,
      existingBindings,
    );
    expect(draftWithCollision.id).toBe("openai-3");
    expect(
      validateProviderBindingDraft(draftWithCollision, {
        existing: existingBindings,
        airGapped: false,
      }).errors,
    ).toEqual({});
    const longBase = "a".repeat(64);
    const suffixedLongId = suggestUniqueProviderPresetId(longBase, [longBase]);
    expect(suffixedLongId.length).toBeLessThanOrEqual(64);
    expect(suffixedLongId.endsWith("-2")).toBe(true);

    // Air-Gap blocks cloud presets while keeping local presets usable.
    const cloudDraft = buildProviderPresetDraft(
      LLM_PROVIDER_PRESETS.find((preset) => preset.id === "openrouter")!,
      [],
    );
    expect(
      validateProviderBindingDraft(cloudDraft, {
        existing: [],
        airGapped: true,
      }).errors.airGap,
    ).toBe("air_gap_blocked");
    const localDraft = buildProviderPresetDraft(
      LLM_PROVIDER_PRESETS.find((preset) => preset.id === "local-ollama")!,
      [],
    );
    expect(
      validateProviderBindingDraft(localDraft, {
        existing: [],
        airGapped: true,
      }).errors,
    ).toEqual({});
  });
});
