import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { PluginHostError } from "@kveria/plugin-host";
import {
  createCredentialVault,
  createHostScopedFetch,
  createKveriaMainHost,
  createKveriaPreloadApi,
  createScopedStandardFetch,
  createTestKeyringAdapter,
  registerIpcHandlers,
  type DnsLookupFn,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcProtocolError,
  type IpcRendererLike,
  type ScopedFetchTransport,
  type ScopedFetchTransportInit,
} from "../../apps/desktop/electron/index.ts";
import { validateAgentStartRunRequest } from "../../apps/desktop/electron/ipc-protocol.ts";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import { AgentChatPanel } from "../../apps/desktop/src/workbench/AgentChatPanel.tsx";
import {
  buildAgentProviderConfigFromPreset,
  isAgentProviderPresetBlockedByAirGap,
  resolveAgentProviderPresets,
} from "../../apps/desktop/src/workbench/agent-chat-helpers.ts";
import { L1ExtractionConsentDialog } from "../../apps/desktop/src/workbench/L1ExtractionConsentDialog.tsx";

const originalWindow = (globalThis as { window?: unknown }).window;
const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-airgap-ssrf-test-"): string {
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

async function expectIpcErrorCode(
  promise: Promise<unknown>,
  code: string,
): Promise<IpcProtocolError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toMatchObject({ code });
    return error as IpcProtocolError;
  }
  throw new Error(`Expected IPC rejection with code ${code}`);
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

async function expectPluginHostRejection(
  promise: Promise<unknown>,
): Promise<PluginHostError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(PluginHostError);
    return error as PluginHostError;
  }
  throw new Error("Expected PluginHostError rejection.");
}

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Desktop Air-Gapped provider enforcement and SSRF-safe provider transport (KVR-0081)", () => {
  test("1. never relabels cloud providers to local and surfaces localized blocked UI without outbound runs", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    await store.getState().saveProviderBinding(
      {
        id: "cloud-openai",
        kind: "builtin",
        label: "Cloud OpenAI",
        modelId: "gpt-4.1",
        endpointUrl: "https://api.example.test/v1",
      },
      { makeActive: true },
    );
    store.getState().selectAgentProvider("cloud-openai");
    store.getState().updatePrivacyCostSettings({ airGapped: true });

    const presets = resolveAgentProviderPresets(store.getState().profile);
    const cloudPreset = presets.find((preset) => preset.id === "cloud-openai");
    expect(cloudPreset?.kind).toBe("cloud");
    expect(cloudPreset).toBeDefined();
    expect(isAgentProviderPresetBlockedByAirGap(cloudPreset!, true)).toBe(true);
    const providerConfig = buildAgentProviderConfigFromPreset(
      cloudPreset!,
      true,
    );
    expect(providerConfig.kind).toBe("cloud");

    const chatHtml = renderToStaticMarkup(
      <AgentChatPanel state={store.getState()} />,
    );
    expect(chatHtml).toContain(
      'data-testid="kveria-agent-airgap-provider-blocked"',
    );
    expect(chatHtml).toContain("blocked while Air-Gapped");
    expect(chatHtml).toMatch(
      /data-testid="kveria-agent-send-button"[^>]*disabled=""/,
    );
    store.getState().selectLocale("zh-CN");
    const zhChatHtml = renderToStaticMarkup(
      <AgentChatPanel state={store.getState()} />,
    );
    expect(zhChatHtml).toContain("离线隔离模式已开启");
    expect(zhChatHtml).toContain("已被阻止");
    store.getState().selectLocale("en");

    const enDialogHtml = renderToStaticMarkup(
      <L1ExtractionConsentDialog
        open
        locale="en"
        scopeLabel="Entire Vault"
        plan={null}
        loading={false}
        error={null}
        airGapBlocked
        airGapBlockedProvider="Cloud OpenAI"
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(enDialogHtml).toContain(
      'data-testid="kveria-l1-extract-airgap-blocked"',
    );
    expect(enDialogHtml).toContain("blocked while Air-Gapped");
    expect(enDialogHtml).toMatch(
      /data-testid="kveria-l1-extract-confirm"[^>]*disabled=""/,
    );

    const zhDialogHtml = renderToStaticMarkup(
      <L1ExtractionConsentDialog
        open
        locale="zh-CN"
        scopeLabel="整个 Vault"
        plan={null}
        loading={false}
        error={null}
        airGapBlocked
        airGapBlockedProvider="Cloud OpenAI"
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(zhDialogHtml).toContain("离线隔离模式已开启");
    expect(zhDialogHtml).toContain("已被阻止");

    let runCalls = 0;
    let planCalls = 0;
    let runRequests = 0;
    (globalThis as { window?: unknown }).window = {
      kveria: {
        startAgentRun: () => {
          runCalls += 1;
          return Promise.resolve({
            runId: "run-1",
            sessionId: "sess-main",
            vaultId: "quickstart",
            status: "running",
            startedAt: "2026-12-16T00:00:00.000Z",
          });
        },
        vaultExtractPlan: () => {
          planCalls += 1;
          return Promise.reject(new Error("should not be called"));
        },
        vaultExtractRun: () => {
          runRequests += 1;
          return Promise.reject(new Error("should not be called"));
        },
      },
    };

    await store.getState().sendAgentPrompt("Hello blocked cloud");
    expect(runCalls).toBe(0);
    const session =
      store.getState().agentSessionStatesById[
        store.getState().activeAgentSessionId
      ];
    expect(session?.lastError).toContain("Air-Gapped");

    await store
      .getState()
      .openL1ExtractConsent({ kind: "vault", label: "Vault" });
    expect(planCalls).toBe(0);
    expect(store.getState().l1ExtractPlan).toBeNull();
    expect(await store.getState().confirmL1Extract()).toBe(false);
    expect(runRequests).toBe(0);
    expect(store.getState().l1ExtractError).toContain("Air-Gapped");
  });

  test("2. rejects cloud/private/link-local providers with AIR_GAP_BLOCKED before transport and validates provider URLs at config/start boundaries", async () => {
    expect(() =>
      validateAgentStartRunRequest({
        question: "Metadata SSRF",
        provider: {
          id: "meta",
          kind: "local",
          baseUrl: "http://169.254.169.254/latest/meta-data",
          model: "qwen",
          featureFlags: {
            toolCalling: false,
            structuredJson: false,
            vision: false,
            prefixCacheHint: false,
          },
        },
      }),
    ).toThrow(/link-local|metadata|restricted/);
    expect(() =>
      validateAgentStartRunRequest(
        {
          question: "Metadata SSRF air gap",
          provider: {
            id: "meta",
            kind: "local",
            baseUrl: "http://169.254.169.254/latest/meta-data",
            model: "qwen",
            featureFlags: {
              toolCalling: false,
              structuredJson: false,
              vision: false,
              prefixCacheHint: false,
            },
          },
        },
        { airGapped: true },
      ),
    ).toThrow(/Air-Gapped/);

    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    let transportCalls = 0;
    const transport: ScopedFetchTransport = () => {
      transportCalls += 1;
      return Promise.resolve(Response.json({ ok: true }));
    };
    const host = createKveriaMainHost({
      env,
      scopedFetchTransport: transport,
      dnsLookup: () => Promise.resolve(["93.184.216.34"]),
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "light",
        createQuickstart: true,
        vaultName: "Airgap SSRF Vault",
      });
      await expectRejectedWith(
        api.updateProfile({
          providers: [
            {
              id: "meta-provider",
              kind: "builtin",
              modelId: "qwen",
              endpointUrl: "http://169.254.169.254/v1",
            },
          ],
        }),
        /link-local|metadata|restricted/,
      );

      await api.updateProfile({ airGapped: true });
      const featureFlags = {
        toolCalling: false,
        structuredJson: false,
        vision: false,
        prefixCacheHint: true,
      };
      await expectIpcErrorCode(
        api.startAgentRun({
          question: "blocked cloud",
          provider: {
            id: "cloud-provider",
            kind: "cloud",
            baseUrl: "https://api.example.test/v1",
            model: "gpt-test",
            featureFlags,
          },
        }),
        "AIR_GAP_BLOCKED",
      );
      await expectIpcErrorCode(
        api.startAgentRun({
          question: "blocked private",
          provider: {
            id: "private-provider",
            kind: "intranet",
            baseUrl: "http://10.0.0.5:8000/v1",
            model: "qwen",
            featureFlags,
          },
        }),
        "AIR_GAP_BLOCKED",
      );
      await expectIpcErrorCode(
        api.startAgentRun({
          question: "blocked link-local",
          provider: {
            id: "link-local-provider",
            kind: "local",
            baseUrl: "http://169.254.169.254/v1",
            model: "qwen",
            featureFlags,
          },
        }),
        "AIR_GAP_BLOCKED",
      );
      const vaultId = "airgap-ssrf-vault";
      await expectIpcErrorCode(
        api.vaultExtractPlan({
          vaultId,
          provider: {
            id: "cloud-provider",
            kind: "cloud",
            baseUrl: "https://api.example.test/v1",
            model: "gpt-test",
            featureFlags,
          },
        }),
        "AIR_GAP_BLOCKED",
      );
      await expectIpcErrorCode(
        api.vaultExtractRun({
          vaultId,
          provider: {
            id: "cloud-provider",
            kind: "cloud",
            baseUrl: "https://api.example.test/v1",
            model: "gpt-test",
            featureFlags,
          },
          confirmed: true,
        }),
        "AIR_GAP_BLOCKED",
      );
      expect(transportCalls).toBe(0);
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("3. routes standard-fetch provider calls through policy wrapper and blocks metadata/loopback/private resolved IPs with zero transport calls", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const notesDir = join(baseDir, "notes");
    mkdirSync(notesDir, { recursive: true });
    writeFileSync(
      join(notesDir, "alpha.md"),
      "Apollo mission uses grounded knowledge assertions.",
      "utf8",
    );
    let transportCalls = 0;
    const transport: ScopedFetchTransport = () => {
      transportCalls += 1;
      return Promise.resolve(Response.json({ ok: true }));
    };
    const dnsMap = new Map<string, readonly string[]>([
      ["ssrf-meta.example", ["169.254.169.254"]],
      ["ssrf-loop.example", ["127.0.0.1"]],
      ["ssrf-private.example", ["10.20.30.40"]],
    ]);
    const dnsLookup: DnsLookupFn = (hostname) =>
      Promise.resolve(dnsMap.get(hostname) ?? ["93.184.216.34"]);
    const host = createKveriaMainHost({
      env,
      scopedFetchTransport: transport,
      dnsLookup,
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
        vaultName: "Extract SSRF Vault",
        vaultRootUri: notesDir,
      });
      const vaultId = "extract-ssrf-vault";
      const featureFlags = {
        toolCalling: false,
        structuredJson: false,
        vision: false,
        prefixCacheHint: true,
      };
      for (const hostName of [
        "ssrf-meta.example",
        "ssrf-loop.example",
        "ssrf-private.example",
      ]) {
        try {
          const res = await api.vaultExtractRun({
            vaultId,
            provider: {
              id: "local-ssrf",
              kind: "local",
              baseUrl: `http://${hostName}:11434/v1`,
              model: "qwen-local",
              featureFlags,
            },
            confirmed: true,
            trigger: "batch",
          });
          expect(res.status).toBe("completed");
          expect(res.processedDocIds).toEqual([]);
          expect(res.failedDocs.length).toBeGreaterThan(0);
        } catch (error: unknown) {
          expect(error).toBeDefined();
        }
        expect(transportCalls).toBe(0);
      }
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("4. credentialed transport injects dnsLookup before secret use and blocks restricted resolved IPs", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const vault = createCredentialVault({
      env,
      safeStorage: createTestKeyringAdapter(),
    });
    const secret = "dummy-airgap-ssrf-credential-value";
    vault.storeCredential("kveria.provider.test", secret);
    const creds = vault.createCredentialHandle("kveria.provider.test");
    let transportCalls = 0;
    let seenAuth: string | null = null;
    const scopedFetch = createHostScopedFetch({
      vault,
      networkAllow: ["api.example.test", "rebind.example.test"],
      dnsLookup: (hostname) =>
        Promise.resolve(
          hostname === "rebind.example.test"
            ? ["169.254.169.254"]
            : ["93.184.216.34"],
        ),
      transport: (_url, init: ScopedFetchTransportInit) => {
        transportCalls += 1;
        seenAuth = init.headers.get("authorization");
        return Promise.resolve(Response.json({ ok: true }));
      },
    });
    const okRes = await scopedFetch(creds, "https://api.example.test/v1/chat");
    expect(okRes.status).toBe(200);
    expect(seenAuth === `Bearer ${secret}`).toBe(true);
    expect(transportCalls).toBe(1);

    await expectPluginHostRejection(
      scopedFetch(creds, "https://rebind.example.test/v1/chat"),
    );
    expect(transportCalls).toBe(1);
  });

  test("5. standard policy wrapper validates redirect targets and strips sensitive headers cross-origin", async () => {
    const calls: Array<{
      readonly url: string;
      readonly auth: string | null;
    }> = [];
    const transport: ScopedFetchTransport = (url, init) => {
      calls.push({ url, auth: init.headers.get("authorization") });
      if (url === "https://allowed.example/start") {
        if (calls.length === 1) {
          return Promise.resolve(
            new Response(null, {
              status: 302,
              headers: { location: "https://evil.example/steal" },
            }),
          );
        }
      }
      if (url === "https://allowed.example/to-meta") {
        return Promise.resolve(
          new Response(null, {
            status: 302,
            headers: { location: "http://169.254.169.254/latest/meta-data" },
          }),
        );
      }
      if (url === "https://allowed.example/to-other") {
        return Promise.resolve(
          new Response(null, {
            status: 302,
            headers: { location: "https://other.example/next" },
          }),
        );
      }
      if (url === "https://other.example/next") {
        return Promise.resolve(Response.json({ ok: true }));
      }
      return Promise.resolve(new Response("unexpected", { status: 500 }));
    };
    const standardFetch = createScopedStandardFetch({
      networkAllow: ["allowed.example", "other.example"],
      dnsLookup: () => Promise.resolve(["93.184.216.34"]),
      transport,
    });

    await expectPluginHostRejection(
      standardFetch("https://allowed.example/start", {
        headers: { Authorization: "Bearer top-secret" },
      }),
    );
    expect(calls.map((entry) => entry.url)).toEqual([
      "https://allowed.example/start",
    ]);

    calls.length = 0;
    await expectPluginHostRejection(
      standardFetch("https://allowed.example/to-meta"),
    );
    expect(calls).toHaveLength(1);

    calls.length = 0;
    const ok = await standardFetch("https://allowed.example/to-other", {
      headers: { Authorization: "Bearer top-secret" },
    });
    expect(ok.status).toBe(200);
    expect(calls.map((entry) => entry.url)).toEqual([
      "https://allowed.example/to-other",
      "https://other.example/next",
    ]);
    expect(calls[0]?.auth).toBe("Bearer top-secret");
    expect(calls[1]?.auth).toBeNull();
  });
});
