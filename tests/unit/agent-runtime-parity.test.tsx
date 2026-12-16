import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { BUILTIN_ACP_REGISTRY, validateAcpRegistryEntry } from "@kveria/agent";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  registerIpcHandlers,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererEventListener,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  AgentChatPanel,
  DEFAULT_AGENT_PROVIDER_PRESETS,
  deriveAgentApprovalTrustBoundary,
  deriveAgentBillingBadge,
  estimateComposerCost,
  getAgentApprovalTrustBadgeLabel,
  getAgentCommandRuntimeSupport,
  isAgentSlashCommandSupported,
  normalizeAgentRuntimeKind,
  resolveAgentProviderPresets,
} from "../../apps/desktop/src/workbench/index.ts";
import {
  AGENT_METHODS,
  CLIENT_METHODS,
  PROTOCOL_VERSION,
  agent,
  ndJsonStream,
  type Stream,
} from "../../packages/agent/node_modules/@agentclientprotocol/sdk/dist/v1/stable/acp.js";

const originalWindow = (globalThis as { window?: unknown }).window;
const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-agent-parity-"): string {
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

function createPairedNdJsonStreams(): {
  readonly clientStream: Stream;
  readonly agentStream: Stream;
} {
  const clientToAgent = new TransformStream<Uint8Array, Uint8Array>();
  const agentToClient = new TransformStream<Uint8Array, Uint8Array>();
  return {
    clientStream: ndJsonStream(clientToAgent.writable, agentToClient.readable),
    agentStream: ndJsonStream(agentToClient.writable, clientToAgent.readable),
  };
}

function createStreamingIpcHarness() {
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
        throw new Error(`Missing handler for ${channel}`);
      }
      return await handler({}, payload);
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

  const webContents = {
    send(channel: string, payload?: unknown) {
      for (const fn of listeners.get(channel) ?? []) {
        fn({}, payload);
      }
    },
    isDestroyed: () => false,
  };

  return { ipcMain, ipcRenderer, webContents };
}

async function waitForSessionStatus(
  store: ReturnType<typeof createWorkbenchStore>,
  sessionId: string,
  status: "idle" | "awaiting_approval" | "error",
): Promise<void> {
  for (let i = 0; i < 80; i += 1) {
    const session = store.getState().agentSessionStatesById[sessionId];
    if (session?.status === status) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error(
    `Timed out waiting for session ${sessionId} to reach ${status}.`,
  );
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

describe("Agent Runtime Parity, Trust Badges, Billing Honesty & Command Matrix (KVR-0064)", () => {
  test("normalizes runtimes, enforces the command matrix, and derives honest two-tier trust/billing badges", () => {
    expect(normalizeAgentRuntimeKind("builtin")).toBe("built-in");
    expect(normalizeAgentRuntimeKind("built-in")).toBe("built-in");
    expect(normalizeAgentRuntimeKind("acp")).toBe("external-acp");
    expect(normalizeAgentRuntimeKind("external-acp")).toBe("external-acp");

    expect(isAgentSlashCommandSupported("session", "external-acp")).toBe(true);
    expect(isAgentSlashCommandSupported("fork", "external-acp")).toBe(true);
    expect(isAgentSlashCommandSupported("rewind", "external-acp")).toBe(true);
    expect(isAgentSlashCommandSupported("goal", "external-acp")).toBe(true);
    expect(isAgentSlashCommandSupported("skills", "external-acp")).toBe(true);
    expect(isAgentSlashCommandSupported("compact", "built-in")).toBe(true);
    expect(isAgentSlashCommandSupported("compact", "external-acp")).toBe(false);
    expect(isAgentSlashCommandSupported("unknown-cmd", "built-in")).toBe(false);

    const acpCompact = getAgentCommandRuntimeSupport("compact", "acp");
    expect(acpCompact.builtIn).toBe(true);
    expect(acpCompact.externalAcp).toBe(false);
    expect(acpCompact.reasonEn).toContain("Byte-level /compact");
    expect(acpCompact.reasonZh).toContain("Layer-2");
    expect(getAgentCommandRuntimeSupport("session", "acp").reasonEn).toBe(
      undefined,
    );

    expect(
      deriveAgentApprovalTrustBoundary({
        trustBoundary: "external-agent-host-access",
        operationKind: "vault_write",
        capability: "vault:write",
        toolName: "vault_write_note",
      }),
    ).toBe("external-agent-host-access");
    expect(
      deriveAgentApprovalTrustBoundary({
        operationKind: "vault_write",
        capability: "vault:write",
        toolName: "vault_write_note",
      }),
    ).toBe("vault-confined-mcp");
    expect(
      deriveAgentApprovalTrustBoundary({
        operationKind: "process_spawn",
        capability: "process:spawn",
        toolName: "bash",
      }),
    ).toBe("external-agent-host-access");
    expect(getAgentApprovalTrustBadgeLabel("vault-confined-mcp", "en")).toBe(
      "[Vault-Confined MCP Tool]",
    );
    expect(
      getAgentApprovalTrustBadgeLabel("external-agent-host-access", "en"),
    ).toBe("[External Agent Host Access]");
    expect(getAgentApprovalTrustBadgeLabel("vault-confined-mcp", "zh-CN")).toBe(
      "[Vault 受控 MCP 工具]",
    );

    const acpPreset = DEFAULT_AGENT_PROVIDER_PRESETS.find(
      (preset) => preset.runtime === "external-acp",
    )!;
    const acpComposer = estimateComposerCost(
      "Summarize vault",
      null,
      acpPreset,
      false,
      "en",
    );
    expect(acpComposer.displayBadge).toBe(
      "[External Subscription / ACP Managed]",
    );
    expect(acpComposer.displayBadge).not.toMatch(/\$0\.00(?!\d)/);
    expect(acpComposer.billingMode).toBe("subscription");

    const builtInPreset = DEFAULT_AGENT_PROVIDER_PRESETS[0]!;
    const builtInComposer = estimateComposerCost(
      "Summarize vault",
      null,
      builtInPreset,
      false,
      "en",
    );
    expect(builtInComposer.tier).toBe("local-free");
    expect(builtInComposer.displayBadge).toContain("$0.00");

    const builtInExact = deriveAgentBillingBadge({
      runtimeKind: "built-in",
      billingMode: "api",
      costEstimate: {
        tier: "inline-badge",
        billingMode: "api",
        displayBadge: "~$0.0010–$0.0154",
        estimatedInputTokens: 1000,
        estimatedOutputTokens: 200,
        estimatedMinUsd: 0.001,
        estimatedWorstCaseUsd: 0.0154,
      },
      usageActual: {
        promptTokens: 1000,
        completionTokens: 200,
        totalTokens: 1200,
        cachedTokens: 320,
        estimatedActualUsd: 0.0032,
        cumulativeSessionUsd: 0.0032,
        billingMode: "api",
      },
      locale: "en",
    });
    expect(builtInExact.kind).toBe("builtin-exact");
    expect(builtInExact.label).toBe("~$0.0010–$0.0154");
    expect(builtInExact.detail).toContain("$0.0032");
    expect(builtInExact.detail).toContain("cached_tokens: 320");

    const builtInFree = deriveAgentBillingBadge({
      runtimeKind: "built-in",
      billingMode: "local-free",
      costEstimate: {
        tier: "local-free",
        displayBadge: "$0.00 (Local / Intranet)",
        estimatedInputTokens: 500,
        estimatedOutputTokens: 100,
        estimatedMinUsd: 0,
        estimatedWorstCaseUsd: 0,
      },
      locale: "en",
    });
    expect(builtInFree.kind).toBe("builtin-free");
    expect(builtInFree.label).toContain("$0.00");

    const acpReported = deriveAgentBillingBadge({
      runtimeKind: "external-acp",
      billingMode: "acp-reported",
      quotaSummary: {
        mode: "subscription-quota",
        displayBadge: "Subscription Quota (~420 tokens)",
        estimatedContextTokens: 420,
        agentReportedUsedTokens: 420,
        agentReportedCachedTokens: 120,
        agentReportedCostUsd: 0.0042,
      },
      locale: "en",
    });
    expect(acpReported.kind).toBe("acp-reported");
    expect(acpReported.label).toBe("ACP Reported Usage");
    expect(acpReported.detail).toContain("420 tokens");
    expect(acpReported.detail).toContain("cached_tokens: 120");
    expect(acpReported.detail).toContain("$0.0042");
    expect(acpReported.label).not.toMatch(/\$0\.00(?!\d)/);

    const acpReportedTokensOnly = deriveAgentBillingBadge({
      runtimeKind: "acp",
      billingMode: "acp-reported",
      usageActual: {
        totalTokens: 256,
        cachedTokens: 64,
        billingMode: "acp-reported",
      },
      locale: "en",
    });
    expect(acpReportedTokensOnly.kind).toBe("acp-reported");
    expect(acpReportedTokensOnly.detail).toContain("256 tokens");
    expect(acpReportedTokensOnly.detail).toContain("cached_tokens: 64");
    expect(acpReportedTokensOnly.detail ?? "").not.toContain("$");

    const acpManaged = deriveAgentBillingBadge({
      runtimeKind: "external-acp",
      billingMode: "subscription",
      quotaSummary: {
        mode: "subscription-quota",
        displayBadge: "Subscription Quota (~500 tokens)",
        estimatedContextTokens: 500,
      },
      locale: "en",
    });
    expect(acpManaged.kind).toBe("acp-managed");
    expect(acpManaged.label).toBe("[External Subscription / ACP Managed]");
    expect(acpManaged.label).not.toMatch(/\$0\.00(?!\d)/);
    expect(acpManaged.detail ?? "").not.toMatch(/\$0\.00(?!\d)/);

    const acpLocalFree = deriveAgentBillingBadge({
      runtimeKind: "external-acp",
      billingMode: "local-free",
      quotaSummary: {
        mode: "local-free",
        displayBadge: "$0 (Local, ~100 tokens)",
        estimatedContextTokens: 100,
      },
      locale: "en",
    });
    expect(acpLocalFree.kind).toBe("acp-free");
    expect(acpLocalFree.label).toBe("$0 (Local, ~100 tokens)");
  });

  test("switches runtime/provider parity through store + bridge and renders honest ACP composer/billing badges", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().setActiveTab("agents");
    const sessionId = store.getState().activeAgentSessionId;

    const startRequests: Array<Record<string, unknown>> = [];
    (globalThis as { window?: unknown }).window = {
      kveria: {
        startAgentRun: (request: Record<string, unknown>) => {
          startRequests.push(request);
          return Promise.resolve({
            runId: `run-${startRequests.length}`,
            sessionId:
              typeof request.sessionId === "string"
                ? request.sessionId
                : sessionId,
            vaultId: "quickstart",
            status: "running" as const,
            startedAt: "2026-12-15T07:00:00.000Z",
          });
        },
      },
    };

    store.getState().selectAgentRuntime("external-acp", sessionId);
    const acpSession = store.getState().agentSessionStatesById[sessionId]!;
    expect(acpSession.runtimeKind).toBe("external-acp");
    expect(acpSession.providerId).toBe("external-acp-opencode");
    expect(store.getState().privacyCostSettings.agentRuntime).toBe(
      "external-acp",
    );

    const acpHtml = renderToStaticMarkup(
      <AgentChatPanel state={store.getState()} />,
    );
    expect(acpHtml).toContain('data-testid="kveria-agent-runtime-select"');
    expect(acpHtml).toContain('<option value="external-acp" selected=""');
    expect(acpHtml).toContain('data-testid="kveria-agent-provider-select"');
    expect(acpHtml).toContain("Claude Code (ACP)");
    expect(acpHtml).toContain("[External Subscription / ACP Managed]");
    expect(acpHtml).not.toMatch(/\$0\.00(?!\d)/);
    expect(acpHtml).toMatch(
      /data-testid="kveria-agent-empty-state"[\s\S]*\/compact[\s\S]*disabled=""/,
    );

    await store.getState().sendAgentPrompt("Hello ACP agent");
    expect(startRequests[0]?.runtimeKind).toBe("acp");
    expect(startRequests[0]?.acp).toEqual({ adapterId: "opencode" });
    expect(startRequests[0]?.provider).toBeUndefined();

    store.getState().handleAgentStreamEvent({
      type: "turn_end",
      runId: "run-1",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      answer: "ACP answer",
      degradedToL0Fts5: false,
      toolLoopSteps: 0,
      zone1Sha256: "acp-zone",
      zone1CacheHit: false,
      runtimeKind: "acp",
      adapterId: "opencode",
      billingMode: "subscription",
      timestamp: "2026-12-15T07:00:01.000Z",
    });

    // /compact must be explained and rejected on external ACP instead of silently failing.
    await store.getState().sendAgentPrompt("/compact", { sessionId });
    const afterCompact = store.getState().agentSessionStatesById[sessionId]!;
    expect(afterCompact.compactedNotice).toBeUndefined();
    expect(afterCompact.messages.at(-1)?.role).toBe("system");
    expect(afterCompact.messages.at(-1)?.content).toContain(
      "Byte-level /compact",
    );

    // Switch back to Built-in via provider/runtime selector parity.
    store.getState().selectAgentProvider("external-acp-claude-code", sessionId);
    expect(store.getState().agentSessionStatesById[sessionId]!.providerId).toBe(
      "external-acp-claude-code",
    );
    expect(
      store.getState().agentSessionStatesById[sessionId]!.runtimeKind,
    ).toBe("external-acp");

    store.getState().selectAgentRuntime("built-in", sessionId);
    expect(
      store.getState().agentSessionStatesById[sessionId]!.runtimeKind,
    ).toBe("built-in");
    expect(store.getState().agentSessionStatesById[sessionId]!.providerId).toBe(
      "builtin-local",
    );
    expect(store.getState().privacyCostSettings.agentRuntime).toBe("built-in");

    await store.getState().sendAgentPrompt("Hello built-in agent", {
      sessionId,
    });
    expect(startRequests[1]?.runtimeKind).toBe("builtin");
    expect(startRequests[1]?.acp).toBeUndefined();
    expect(
      (startRequests[1]?.provider as { id?: string } | undefined)?.id,
    ).toBe("builtin-local");

    // Settings runtime toggle keeps the provider selector in sync.
    store
      .getState()
      .updatePrivacyCostSettings({ agentRuntime: "external-acp" });
    expect(
      store.getState().agentSessionStatesById[sessionId]!.runtimeKind,
    ).toBe("external-acp");
    expect(store.getState().agentSessionStatesById[sessionId]!.providerId).toBe(
      "external-acp-opencode",
    );
    store.getState().updatePrivacyCostSettings({ agentRuntime: "built-in" });
    expect(
      store.getState().agentSessionStatesById[sessionId]!.runtimeKind,
    ).toBe("built-in");
  });

  test("renders unified approval cards with Vault-MCP vs External Host Access trust badges and honest turn billing", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().setActiveTab("agents");
    const sessionId = store.getState().activeAgentSessionId;

    store.getState().handleAgentStreamEvent({
      type: "turn_start",
      runId: "run-builtin-1",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      questionPreview: "Write a vault note",
      providerId: "builtin-local",
      model: "qwen2.5-coder",
      runtimeKind: "builtin",
      timestamp: "2026-12-15T07:05:00.000Z",
    });
    store.getState().handleAgentStreamEvent({
      type: "cost_estimate",
      runId: "run-builtin-1",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      costEstimate: {
        tier: "inline-badge",
        displayBadge: "~$0.0010–$0.0154",
        estimatedInputTokens: 420,
        estimatedOutputTokens: 200,
        estimatedMinUsd: 0.001,
        estimatedWorstCaseUsd: 0.0154,
      },
      timestamp: "2026-12-15T07:05:00.100Z",
    });
    store.getState().handleAgentStreamEvent({
      type: "approval_required",
      runId: "run-builtin-1",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      approval: {
        approvalId: "appr-vault-1",
        turnId: 1,
        operationKind: "vault_write",
        capability: "vault:write",
        toolName: "vault_write_note",
        summary: "Approve vault:write for tool vault_write_note",
        target: "agent-output.md",
      },
      timestamp: "2026-12-15T07:05:00.200Z",
    });
    store.getState().handleAgentStreamEvent({
      type: "usage_actual",
      runId: "run-builtin-1",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      usage: {
        promptTokens: 300,
        completionTokens: 100,
        totalTokens: 400,
      },
      cachedTokens: 128,
      estimatedActualUsd: 0.0042,
      cumulativeSessionUsd: 0.0042,
      timestamp: "2026-12-15T07:05:00.300Z",
    });

    const builtInHtml = renderToStaticMarkup(
      <AgentChatPanel state={store.getState()} />,
    );
    expect(builtInHtml).toContain('data-trust-boundary="vault-confined-mcp"');
    expect(builtInHtml).toContain("[Vault-Confined MCP Tool]");
    expect(builtInHtml).toContain(
      'data-testid="kveria-agent-approval-appr-vault-1"',
    );
    expect(builtInHtml).toContain(
      "kveria-agent-approval-approve-once-appr-vault-1",
    );
    expect(builtInHtml).toContain(
      "kveria-agent-approval-allow-session-appr-vault-1",
    );
    expect(builtInHtml).toContain("kveria-agent-approval-deny-appr-vault-1");
    expect(builtInHtml).toContain("cached_tokens: 128");
    expect(builtInHtml).toContain("$0.0042");
    expect(builtInHtml).toContain(
      'data-testid="kveria-agent-turn-usage-actual"',
    );

    // External ACP approval with reported usage.
    const acpStore = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
    });
    acpStore.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    acpStore.getState().setActiveTab("agents");
    const acpSessionId = acpStore.getState().activeAgentSessionId;
    acpStore.getState().selectAgentRuntime("external-acp", acpSessionId);

    acpStore.getState().handleAgentStreamEvent({
      type: "turn_start",
      runId: "run-acp-1",
      vaultId: "quickstart",
      sessionId: acpSessionId,
      turnId: 1,
      questionPreview: "Run host shell",
      providerId: "claude-code",
      model: "Claude Code",
      runtimeKind: "acp",
      timestamp: "2026-12-15T07:06:00.000Z",
    });
    acpStore.getState().handleAgentStreamEvent({
      type: "approval_required",
      runId: "run-acp-1",
      vaultId: "quickstart",
      sessionId: acpSessionId,
      turnId: 1,
      approval: {
        approvalId: "appr-host-1",
        turnId: 1,
        operationKind: "process_spawn",
        capability: "process:spawn",
        trustBoundary: "external-agent-host-access",
        toolName: "bash",
        summary: "ACP permission (shell-exec): Run bash script",
        target: "/bin/bash",
      },
      timestamp: "2026-12-15T07:06:00.100Z",
    });
    acpStore.getState().handleAgentStreamEvent({
      type: "usage_actual",
      runId: "run-acp-1",
      vaultId: "quickstart",
      sessionId: acpSessionId,
      turnId: 1,
      usage: {
        totalTokens: 420,
        promptTokens: 320,
        completionTokens: 100,
        cachedPromptTokens: 120,
      },
      cachedTokens: 120,
      billingMode: "acp-reported",
      quotaSummary: {
        mode: "subscription-quota",
        displayBadge: "Subscription Quota (~420 tokens)",
        estimatedContextTokens: 420,
        agentReportedUsedTokens: 420,
        agentReportedCachedTokens: 120,
        agentReportedCostUsd: 0.0042,
      },
      timestamp: "2026-12-15T07:06:00.200Z",
    });
    acpStore.getState().handleAgentStreamEvent({
      type: "turn_end",
      runId: "run-acp-1",
      vaultId: "quickstart",
      sessionId: acpSessionId,
      turnId: 1,
      answer: "ACP host action complete.",
      degradedToL0Fts5: false,
      toolLoopSteps: 1,
      zone1Sha256: "acp-zone",
      zone1CacheHit: false,
      runtimeKind: "acp",
      adapterId: "claude-code",
      billingMode: "acp-reported",
      timestamp: "2026-12-15T07:06:00.300Z",
    });

    const acpHtml = renderToStaticMarkup(
      <AgentChatPanel state={acpStore.getState()} />,
    );
    expect(acpHtml).toContain(
      'data-trust-boundary="external-agent-host-access"',
    );
    expect(acpHtml).toContain("[External Agent Host Access]");
    expect(acpHtml).toContain(
      'data-testid="kveria-agent-approval-appr-host-1"',
    );
    expect(acpHtml).toContain("ACP Reported Usage");
    expect(acpHtml).toContain("cached_tokens: 120");
    expect(acpHtml).toContain("$0.0042");
    expect(acpHtml).not.toMatch(/\$0\.00(?!\d)/);
    expect(acpHtml).not.toContain(
      'data-testid="kveria-agent-turn-cost-estimate"',
    );

    // Subscription-managed ACP without reported usage must never fabricate $0.00.
    const managedStore = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
    });
    managedStore
      .getState()
      .openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    managedStore.getState().setActiveTab("agents");
    const managedSessionId = managedStore.getState().activeAgentSessionId;
    managedStore
      .getState()
      .selectAgentProvider("external-acp-codex", managedSessionId);
    managedStore.getState().handleAgentStreamEvent({
      type: "turn_start",
      runId: "run-acp-managed",
      vaultId: "quickstart",
      sessionId: managedSessionId,
      turnId: 1,
      questionPreview: "Managed turn",
      providerId: "codex",
      model: "Codex CLI",
      runtimeKind: "acp",
      timestamp: "2026-12-15T07:07:00.000Z",
    });
    managedStore.getState().handleAgentStreamEvent({
      type: "usage_actual",
      runId: "run-acp-managed",
      vaultId: "quickstart",
      sessionId: managedSessionId,
      turnId: 1,
      billingMode: "subscription",
      quotaSummary: {
        mode: "subscription-quota",
        displayBadge: "Subscription Quota (~300 tokens)",
        estimatedContextTokens: 300,
      },
      timestamp: "2026-12-15T07:07:00.100Z",
    });
    managedStore.getState().handleAgentStreamEvent({
      type: "turn_end",
      runId: "run-acp-managed",
      vaultId: "quickstart",
      sessionId: managedSessionId,
      turnId: 1,
      answer: "Managed ACP answer.",
      degradedToL0Fts5: false,
      toolLoopSteps: 0,
      zone1Sha256: "acp-managed-zone",
      zone1CacheHit: false,
      runtimeKind: "acp",
      adapterId: "codex",
      billingMode: "subscription",
      timestamp: "2026-12-15T07:07:00.200Z",
    });
    const managedHtml = renderToStaticMarkup(
      <AgentChatPanel state={managedStore.getState()} />,
    );
    expect(managedHtml).toContain("[External Subscription / ACP Managed]");
    expect(managedHtml).not.toMatch(/\$0\.00(?!\d)/);
    expect(managedHtml).toContain(
      'data-testid="kveria-agent-turn-billing-badge"',
    );
  });

  test("routes ACP session/request_permission into the inline approval UI, preserving approved and denied outcomes", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const notesDir = join(baseDir, "notes");
    mkdirSync(notesDir, { recursive: true });
    writeFileSync(
      join(notesDir, "quickstart-note.md"),
      "# Quickstart\n\nACP permission test note.\n",
      "utf8",
    );

    const outcomes: string[] = [];
    const acpAgentConns: Array<{ close(): void }> = [];
    const { ipcMain, ipcRenderer, webContents } = createStreamingIpcHarness();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T07:10:00.000Z",
      agentRunnerOptions: {
        capabilityPolicy: {
          vaultRead: "allow",
          vaultWrite: "prompt",
          processSpawn: "allow",
        },
        acpStreamFactory: ({ cwd }) => {
          const pairs = createPairedNdJsonStreams();
          const mockApp = agent({ name: "acp-permission-agent" });

          mockApp.onRequest(AGENT_METHODS.initialize, () => ({
            protocolVersion: PROTOCOL_VERSION,
            agentInfo: { name: "acp-permission-agent", version: "1.0.0" },
          }));
          mockApp.onRequest(AGENT_METHODS.session_new, () => ({
            sessionId: "acp-permission-session-1",
          }));
          mockApp.onRequest(AGENT_METHODS.session_prompt, async (ctx) => {
            const first = await ctx.client.request(
              CLIENT_METHODS.session_request_permission,
              {
                sessionId: ctx.params.sessionId,
                toolCall: {
                  toolCallId: "perm-host-1",
                  kind: "edit",
                  title: "Edit host note",
                  name: "write_host_file",
                  locations: [{ path: join(cwd, "host-note.md") }],
                },
                options: [
                  {
                    optionId: "allow-host-1",
                    name: "Allow",
                    kind: "allow_once",
                  },
                  {
                    optionId: "deny-host-1",
                    name: "Deny",
                    kind: "reject_once",
                  },
                ],
              },
            );
            outcomes.push(
              first.outcome.outcome === "selected"
                ? first.outcome.optionId
                : first.outcome.outcome,
            );

            const second = await ctx.client.request(
              CLIENT_METHODS.session_request_permission,
              {
                sessionId: ctx.params.sessionId,
                toolCall: {
                  toolCallId: "perm-host-2",
                  kind: "edit",
                  title: "Edit second host note",
                  name: "write_host_file",
                  locations: [{ path: join(cwd, "host-note-2.md") }],
                },
                options: [
                  {
                    optionId: "allow-host-2",
                    name: "Allow",
                    kind: "allow_once",
                  },
                  {
                    optionId: "deny-host-2",
                    name: "Deny",
                    kind: "reject_once",
                  },
                ],
              },
            );
            outcomes.push(
              second.outcome.outcome === "selected"
                ? second.outcome.optionId
                : second.outcome.outcome,
            );

            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "agent_message_chunk",
                content: {
                  type: "text",
                  text: "ACP permission flow completed.",
                },
              },
            });
            return { stopReason: "end_turn" };
          });

          acpAgentConns.push(mockApp.connect(pairs.agentStream));
          return pairs.clientStream;
        },
      },
    });

    try {
      const unregister = registerIpcHandlers(ipcMain, host);
      host.attachWebContents(webContents);
      const api = createKveriaPreloadApi(ipcRenderer);
      (globalThis as { window?: unknown }).window = { kveria: api };

      await api.completeOnboarding({
        locale: "en",
        theme: "light",
        createQuickstart: true,
        vaultName: "ACP Permission Vault",
        vaultRootUri: notesDir,
      });

      const store = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
      });
      await store.getState().hydrateFromBridge();
      const unsub = api.onAgentEvent((evt) => {
        store
          .getState()
          .handleAgentStreamEvent(
            evt as Parameters<
              ReturnType<typeof store.getState>["handleAgentStreamEvent"]
            >[0],
          );
      });

      try {
        const sessionId = store.getState().activeAgentSessionId;
        store
          .getState()
          .selectAgentProvider("external-acp-claude-code", sessionId);
        await store.getState().sendAgentPrompt("Run ACP permission workflow");

        await waitForSessionStatus(store, sessionId, "awaiting_approval");
        let session = store.getState().agentSessionStatesById[sessionId]!;
        let assistant = session.messages.find((m) => m.role === "assistant")!;
        expect(assistant.approvals.length).toBe(1);
        const approval = assistant.approvals[0]!;
        expect(approval.trustBoundary).toBe("external-agent-host-access");
        expect(approval.capability).toBe("vault:write");
        expect(approval.operationKind).toBe("vault_write");

        const firstHtml = renderToStaticMarkup(
          <AgentChatPanel state={store.getState()} />,
        );
        expect(firstHtml).toContain("[External Agent Host Access]");
        expect(firstHtml).toContain(
          `data-testid="kveria-agent-approval-${approval.approvalId}"`,
        );
        expect(firstHtml).toContain(
          `kveria-agent-approval-approve-once-${approval.approvalId}`,
        );

        await store
          .getState()
          .resolveAgentApproval(
            sessionId,
            approval.runId,
            approval.approvalId,
            "approve_once",
          );

        await waitForSessionStatus(store, sessionId, "awaiting_approval");
        session = store.getState().agentSessionStatesById[sessionId]!;
        assistant = session.messages.find((m) => m.role === "assistant")!;
        expect(assistant.approvals.length).toBe(2);
        const secondApproval = assistant.approvals.find(
          (item) => item.status === "pending",
        )!;
        expect(secondApproval.approvalId).not.toBe(approval.approvalId);
        expect(secondApproval.trustBoundary).toBe("external-agent-host-access");

        await store
          .getState()
          .resolveAgentApproval(
            sessionId,
            secondApproval.runId,
            secondApproval.approvalId,
            "deny",
          );

        await waitForSessionStatus(store, sessionId, "idle");
        session = store.getState().agentSessionStatesById[sessionId]!;
        assistant = session.messages.find((m) => m.role === "assistant")!;
        expect(assistant.content).toContain("ACP permission flow completed.");
        expect(outcomes).toEqual(["allow-host-1", "deny-host-2"]);
        expect(assistant.approvals.map((item) => item.decision)).toEqual([
          "approve_once",
          "deny",
        ]);
        expect(assistant.approvals[0]?.trustBoundary).toBe(
          "external-agent-host-access",
        );
        expect(assistant.approvals[1]?.trustBoundary).toBe(
          "external-agent-host-access",
        );

        const finalHtml = renderToStaticMarkup(
          <AgentChatPanel state={store.getState()} />,
        );
        expect(finalHtml).toContain("[External Agent Host Access]");
        expect(finalHtml).toContain("[External Subscription / ACP Managed]");
        expect(finalHtml).not.toMatch(/\$0\.00(?!\d)/);
      } finally {
        unsub();
        unregister();
        for (const conn of acpAgentConns) {
          conn.close();
        }
      }
    } finally {
      host.dispose();
    }
  });

  test("keeps built-in and ACP preset lists aligned between helpers and provider UI", () => {
    const presets = resolveAgentProviderPresets(null);
    expect(presets.some((p) => p.runtime === "built-in")).toBe(true);
    const acpPresets = presets.filter((p) => p.runtime === "external-acp");
    const adapterIds = acpPresets.map((preset) => preset.acpAdapterId);
    const expectedIds = [
      "opencode",
      "cursor",
      "claude-code",
      "codex",
      "gemini-cli",
      "qwen-code",
      "kimi-code",
      "github-copilot-cli",
      "cline",
      "kilo",
      "goose",
      "kiro",
      "junie",
      "mistral-vibe",
      "qoder",
      "devin",
      "factory-droid",
      "auggie",
      "grok-build",
    ];
    for (const expectedId of expectedIds) {
      expect(adapterIds).toContain(expectedId);
    }
    expect(new Set(adapterIds).size).toBe(adapterIds.length);
    expect(new Set(presets.map((preset) => preset.id)).size).toBe(
      presets.length,
    );
    for (const preset of acpPresets) {
      expect(preset.acpAdapterId).toBeDefined();
      expect(preset.acpDeployment).toBeDefined();
      expect(preset.acpAuthMode).toBeDefined();
      expect(preset.kind).toBe(
        preset.acpDeployment === "cloud-subscription" ? "cloud" : "local",
      );
      if (preset.acpDeployment === "cloud-subscription") {
        expect(preset.baseUrl).toBe(`acp://${preset.acpAdapterId}`);
      }
    }

    const registryIds = BUILTIN_ACP_REGISTRY.map((entry) => entry.id);
    expect(new Set(registryIds).size).toBe(registryIds.length);
    for (const entry of BUILTIN_ACP_REGISTRY) {
      expect(() => validateAcpRegistryEntry(entry)).not.toThrow();
      const preset = acpPresets.find(
        (candidate) => candidate.acpAdapterId === entry.id,
      );
      expect(preset).toBeDefined();
      expect(preset?.acpDeployment).toBe(entry.deployment);
      expect(preset?.acpAuthMode).toBe(entry.authMode);
    }
    expect(adapterIds.sort()).toEqual([...registryIds].sort());
  });
});
