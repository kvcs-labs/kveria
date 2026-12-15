import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentProviderConfig } from "@kveria/core";
import { collectLeaves } from "@kveria/panel-wm";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  registerIpcHandlers,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererEventListener,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { parseFloatingWindowQuery } from "../../apps/desktop/src/layout/WorkspaceCompositor.tsx";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  AGENT_SLASH_COMMANDS,
  AgentChatPanel,
  buildK5SpanFromQuote,
  estimateComposerCost,
  filterAgentSlashCommands,
  parseAgentSlashCommand,
  resolveAgentProviderPresets,
} from "../../apps/desktop/src/workbench/index.ts";

const originalWindow = (globalThis as { window?: unknown }).window;
const activeServers: Array<{ stop(closeActiveConnections?: boolean): void }> =
  [];
const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-agent-chat-test-"): string {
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

function startMockOpenAiServer(
  handler: (request: Request, bodyText: string) => Response | Promise<Response>,
): string {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const bodyText = await request.text();
      return handler(request, bodyText);
    },
  });
  activeServers.push(server);
  return `http://127.0.0.1:${server.port}/v1`;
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

describe("Panel-WM Agent Chat Panel, Streaming TeX, Citations, Slash Menu & Approvals", () => {
  test("1. streams text_delta, thinking_delta, tool_call, cost_estimate, citations, and usage_actual into StreamdownMathView and jumps to K-5 citation", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().setActiveTab("agents");

    const activePath =
      store.getState().activeNotePath ??
      "$KVERIA_VAULT_PATH/quickstart/notes/quickstart-note.md";
    const docText = store.getState().activeDocumentText;
    const span = buildK5SpanFromQuote(docText, "exact UTF-8 offsets");

    const sessionId = store.getState().activeAgentSessionId;
    const runId = "run-stream-1";

    store.getState().handleAgentStreamEvent({
      type: "turn_start",
      runId,
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      questionPreview: "Explain K-5 offsets and energy formula",
      providerId: "builtin-local",
      model: "qwen2.5-coder",
      timestamp: "2026-12-15T06:00:00.000Z",
    });

    store.getState().handleAgentStreamEvent({
      type: "cost_estimate",
      runId,
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      costEstimate: {
        tier: "local-free",
        displayBadge: "$0.00 (Local / Intranet)",
        estimatedInputTokens: 312,
        estimatedOutputTokens: 1024,
        estimatedMinUsd: 0,
        estimatedWorstCaseUsd: 0,
      },
      timestamp: "2026-12-15T06:00:00.100Z",
    });

    store.getState().handleAgentStreamEvent({
      type: "thinking_delta",
      runId,
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      delta: "Inspecting quickstart-note.md for K-5 offsets.",
      ephemeral: true,
      timestamp: "2026-12-15T06:00:00.200Z",
    });

    store.getState().handleAgentStreamEvent({
      type: "tool_call",
      runId,
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      toolCall: {
        id: "tc-search-1",
        name: "vault_search",
        argumentsJson: '{"query":"UTF-8 offsets"}',
      },
      step: 1,
      timestamp: "2026-12-15T06:00:00.300Z",
    });

    store.getState().handleAgentStreamEvent({
      type: "tool_result",
      runId,
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      toolCallId: "tc-search-1",
      toolName: "vault_search",
      status: "ok",
      outputPreview: "Found 1 grounded match in quickstart-note.md",
      durationMs: 4,
      timestamp: "2026-12-15T06:00:00.350Z",
    });

    store.getState().handleAgentStreamEvent({
      type: "text_delta",
      runId,
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      delta:
        "Kveria verifies $E = mc^2$ and tracks UTF-8 spans:\n\n$$\\int_0^1 x^2 \\, dx = \\frac{1}{3}$$\n",
      timestamp: "2026-12-15T06:00:00.400Z",
    });

    store.getState().handleAgentStreamEvent({
      type: "citations",
      runId,
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      evidenceCards: [
        {
          id: "cit-k5-1",
          sourceId: activePath,
          commitSeq: 1,
          startOffset: span.charStart,
          endOffset: span.charEnd,
          quoteHash: span.quoteSha256,
          excerpt: span.quote,
          score: 1,
          viaNeighborExpansion: false,
        },
      ],
      timestamp: "2026-12-15T06:00:00.500Z",
    });

    store.getState().handleAgentStreamEvent({
      type: "usage_actual",
      runId,
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      usage: {
        promptTokens: 280,
        completionTokens: 64,
        totalTokens: 344,
      },
      estimatedActualUsd: 0,
      cumulativeSessionUsd: 0,
      timestamp: "2026-12-15T06:00:00.600Z",
    });

    // Render while still streaming -> streaming badge & TeX SVGs appear.
    const streamingHtml = renderToStaticMarkup(
      <AgentChatPanel state={store.getState()} />,
    );
    expect(streamingHtml).toContain('data-testid="kveria-agents-panel"');
    expect(streamingHtml).toContain(
      'data-testid="kveria-agent-streaming-indicator"',
    );
    expect(streamingHtml).toContain('data-testid="kveria-agent-thinking"');
    expect(streamingHtml).toContain(
      "Inspecting quickstart-note.md for K-5 offsets.",
    );
    expect(streamingHtml).toContain(
      'data-testid="kveria-agent-tool-call-tc-search-1"',
    );
    expect(streamingHtml).toContain("vault_search");
    expect(streamingHtml).toContain('data-testid="kveria-tex-inline-img"');
    expect(streamingHtml).toContain('data-testid="kveria-tex-block-img"');
    expect(streamingHtml).toContain("data:image/svg+xml;charset=utf-8,");
    expect(streamingHtml).toContain(
      'data-testid="kveria-agent-citation-cit-k5-1"',
    );
    expect(streamingHtml).toContain(
      'data-testid="kveria-agent-turn-cost-estimate"',
    );
    expect(streamingHtml).toContain(
      'data-testid="kveria-agent-turn-usage-actual"',
    );

    // Complete turn.
    store.getState().handleAgentStreamEvent({
      type: "turn_end",
      runId,
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      answer: "Final answer",
      degradedToL0Fts5: false,
      toolLoopSteps: 1,
      zone1Sha256: "abc",
      zone1CacheHit: true,
      timestamp: "2026-12-15T06:00:00.700Z",
    });

    const settledHtml = renderToStaticMarkup(
      <AgentChatPanel state={store.getState()} />,
    );
    expect(settledHtml).not.toContain(
      'data-testid="kveria-agent-streaming-indicator"',
    );

    // Clicking a citation jumps to notes tab + exact K-5 offset!
    const citation =
      store.getState().agentSessionStatesById[sessionId]!.messages[0]!
        .citations[0]!;
    store.getState().jumpToAgentCitation(citation);
    expect(store.getState().activeTabId).toBe("notes");
    expect(store.getState().activeCitationSpan?.quote).toBe(
      "exact UTF-8 offsets",
    );
    expect(store.getState().activeCitationSpan?.charStart).toBe(span.charStart);

    // Direct citation without a pre-existing EvidenceCard also sets pendingJumpLocation & cursorUtf8Offset.
    const directSpan = buildK5SpanFromQuote(docText, "KVCS K-5");
    store.getState().jumpToAgentCitation({
      id: "cit-direct-k5",
      title: "quickstart-note.md",
      sourcePath: activePath,
      quote: directSpan.quote,
      quoteSha256: directSpan.quoteSha256,
      charStart: directSpan.charStart,
      charEnd: directSpan.charEnd,
    });
    expect(store.getState().activeCitationSpan?.quote).toBe("KVCS K-5");
    expect(store.getState().cursorUtf8Offset).toBe(directSpan.charStart);
    expect(store.getState().pendingJumpLocation?.utf8ByteOffset).toBe(
      directSpan.charStart,
    );
  });

  test("2. wires inline approval_required cards (Approve Once / Allow Session / Deny) end-to-end with live Main AgentSessionRunner", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const notesDir = join(tempDir, "notes");
    mkdirSync(notesDir, { recursive: true });
    writeFileSync(
      join(notesDir, "quickstart-note.md"),
      "# Quickstart\n\nInitial text.\n",
      "utf8",
    );

    let step = 0;
    const baseUrl = startMockOpenAiServer((_req, _body) => {
      step += 1;
      if (step === 1) {
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                content: null,
                tool_calls: [
                  {
                    id: "call_write_note",
                    type: "function",
                    function: {
                      name: "vault_write_note",
                      arguments: JSON.stringify({
                        relativePath: "agent-output.md",
                        content:
                          "# Approved Note\nCreated after Approve Once.\n",
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: "Created `agent-output.md` after explicit approval.",
            },
          },
        ],
      });
    });

    const localProvider: AgentProviderConfig = {
      id: "builtin-local",
      kind: "local",
      baseUrl,
      model: "qwen2.5-coder",
      featureFlags: {
        toolCalling: true,
        structuredJson: false,
        vision: false,
        prefixCacheHint: true,
      },
    };

    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T06:15:00.000Z",
      agentRunnerOptions: {
        defaultProvider: localProvider,
        capabilityPolicy: {
          vaultRead: "allow",
          vaultWrite: "prompt",
        },
      },
    });

    try {
      const { ipcMain, ipcRenderer, webContents } = createStreamingIpcHarness();
      registerIpcHandlers(ipcMain, host);
      host.attachWebContents(webContents);
      const api = createKveriaPreloadApi(ipcRenderer);
      (globalThis as { window?: unknown }).window = { kveria: api };

      await api.completeOnboarding({
        locale: "en",
        theme: "light",
        createQuickstart: true,
        vaultName: "Agent Approval Vault",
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
        await store
          .getState()
          .sendAgentPrompt("Write a short summary to agent-output.md");

        // Wait for approval_required event to surface in store.
        for (let i = 0; i < 40; i += 1) {
          const cur = store.getState().agentSessionStatesById[sessionId];
          if (cur?.status === "awaiting_approval") {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 15));
        }

        const awaitingSession =
          store.getState().agentSessionStatesById[sessionId]!;
        expect(awaitingSession.status).toBe("awaiting_approval");
        const assistantMsg = awaitingSession.messages.find(
          (m) => m.role === "assistant",
        )!;
        expect(assistantMsg.approvals.length).toBe(1);
        const approval = assistantMsg.approvals[0]!;
        expect(approval.status).toBe("pending");
        expect(approval.capability).toBe("vault:write");

        const approvalHtml = renderToStaticMarkup(
          <AgentChatPanel state={store.getState()} />,
        );
        expect(approvalHtml).toContain(
          `data-testid="kveria-agent-approval-${approval.approvalId}"`,
        );
        expect(approvalHtml).toContain(
          `data-testid="kveria-agent-approval-approve-once-${approval.approvalId}"`,
        );
        expect(approvalHtml).toContain(
          `data-testid="kveria-agent-approval-allow-session-${approval.approvalId}"`,
        );
        expect(approvalHtml).toContain(
          `data-testid="kveria-agent-approval-deny-${approval.approvalId}"`,
        );

        // Resolve via Approve Once -> run finishes cleanly!
        await store
          .getState()
          .resolveAgentApproval(
            sessionId,
            approval.runId,
            approval.approvalId,
            "approve_once",
          );

        for (let i = 0; i < 40; i += 1) {
          const cur = store.getState().agentSessionStatesById[sessionId];
          if (cur?.status === "idle") {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 15));
        }

        const finished = store.getState().agentSessionStatesById[sessionId]!;
        expect(finished.status).toBe("idle");
        const finalAssistant = finished.messages.find(
          (m) => m.role === "assistant",
        )!;
        expect(finalAssistant.content).toContain("Created `agent-output.md`");
        expect(finalAssistant.approvals[0]?.status).toBe("resolved");
        expect(finalAssistant.approvals[0]?.decision).toBe("approve_once");
        expect(finalAssistant.toolCalls[0]?.status).toBe("ok");
      } finally {
        unsub();
      }
    } finally {
      host.dispose();
    }
  });

  test("3. supports Slash Command filtering/parsing and /fork side-by-side Panel-WM multi-panel branching", async () => {
    expect(AGENT_SLASH_COMMANDS.map((c) => c.name)).toEqual([
      "session",
      "fork",
      "rewind",
      "compact",
      "skills",
      "goal",
      "mcp",
    ]);
    expect(filterAgentSlashCommands("/").length).toBe(7);
    expect(filterAgentSlashCommands("/fo").map((c) => c.name)).toEqual([
      "fork",
    ]);
    expect(filterAgentSlashCommands("plain text")).toEqual([]);

    const parsedFork = parseAgentSlashCommand('/fork 1 --title "Alt Branch"');
    expect(parsedFork?.command).toBe("fork");
    expect(parsedFork?.positional).toEqual(["1"]);
    expect(parsedFork?.flags.title).toBe("Alt Branch");

    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().setActiveTab("agents");

    const mainSessionId = store.getState().activeAgentSessionId;
    await store.getState().sendAgentPrompt("First turn question");
    expect(
      store.getState().agentSessionStatesById[mainSessionId]!.messages.length,
    ).toBe(2);

    // Execute /fork via sendAgentPrompt -> forks session AND splits Panel-WM leaf!
    await store.getState().sendAgentPrompt('/fork --title "Side Branch"');

    const forkedId = store.getState().activeAgentSessionId;
    expect(forkedId).not.toBe(mainSessionId);
    const forkedSession = store.getState().agentSessionStatesById[forkedId]!;
    expect(forkedSession.title).toBe("Side Branch");
    expect(forkedSession.parentSessionId).toBe(mainSessionId);
    // Inherited 2 messages + 1 system fork notice = 3 messages
    expect(forkedSession.messages.length).toBe(3);

    const leaves = collectLeaves(store.getState().workspaceLayout.root);
    expect(leaves.length).toBe(2);
    expect(
      leaves.some((leaf) =>
        leaf.tabs.some(
          (tab) => tab.kind === "agents" && tab.agentSessionId === forkedId,
        ),
      ),
    ).toBe(true);

    // /goal, /skills, /rewind, and /compact update session cleanly without touching files.
    await store.getState().sendAgentPrompt('/goal set "Verify K-5 spans"');
    expect(store.getState().agentSessionStatesById[forkedId]!.activeGoal).toBe(
      "Verify K-5 spans",
    );

    await store.getState().sendAgentPrompt("/skills use kvcs-audit");
    expect(
      store.getState().agentSessionStatesById[forkedId]!.activeSkills,
    ).toEqual(["kvcs-audit"]);

    await store.getState().sendAgentPrompt("/rewind 1");
    expect(
      store.getState().agentSessionStatesById[forkedId]!.messages.at(-1)
        ?.content,
    ).toContain("No files on disk or KVCS commits were modified");

    await store.getState().sendAgentPrompt("/compact");
    expect(
      store.getState().agentSessionStatesById[forkedId]!.compactedNotice,
    ).toBeTruthy();
  });

  test("4. renders QCCE pendingSynthesisContext chips + upfront cost estimate and clears on submit", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    const handoff = store.getState().handoffEvidenceToAgentSynthesis();
    expect(handoff).not.toBeNull();
    expect(store.getState().activeTabId).toBe("agents");

    const htmlWithHandoff = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(htmlWithHandoff).toContain('data-testid="kveria-agents-panel"');
    expect(htmlWithHandoff).toContain(
      'data-testid="kveria-agents-synthesis-queue"',
    );
    expect(htmlWithHandoff).toContain("Prepared Evidence Synthesis Prompt");
    expect(htmlWithHandoff).toContain(
      'data-testid="kveria-agent-composer-cost"',
    );
    for (const card of handoff!.cards) {
      expect(htmlWithHandoff).toContain(
        `data-testid="kveria-agent-synthesis-chip-${card.id}"`,
      );
    }

    const presets = resolveAgentProviderPresets(store.getState().profile);
    const localCost = estimateComposerCost(
      "Summarize these cards",
      handoff,
      presets[0]!,
      false,
      "en",
    );
    expect(localCost.tier).toBe("local-free");
    expect(localCost.estimatedInputTokens).toBeGreaterThan(200);

    // Submitting clears pendingSynthesisContext and produces grounded response.
    await store.getState().sendAgentPrompt("Synthesize these citations");
    expect(store.getState().pendingSynthesisContext).toBeNull();
    const session =
      store.getState().agentSessionStatesById[
        store.getState().activeAgentSessionId
      ]!;
    expect(session.messages.length).toBe(2);
    expect(session.messages[1]!.citations.length).toBeGreaterThan(0);
  });

  test("5. preserves active session across Panel-WM popout and detached ?floating=1&panel=agents window in en & zh-CN", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().setActiveTab("agents");

    const sessionId = store.getState().activeAgentSessionId;
    store.getState().handleAgentStreamEvent({
      type: "text_delta",
      runId: "run-popout",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      delta: "Persisted across popout **Markdown** and $a^2+b^2=c^2$.",
      timestamp: "2026-12-15T06:20:00.000Z",
    });

    // Detached floating window renders full AgentChatPanel with live transcript.
    const floatingEnHtml = renderToStaticMarkup(
      <KveriaApp
        store={store}
        locationSearch="?floating=1&panel=agents&title=Agent%20Chat&windowId=win-1"
      />,
    );
    expect(floatingEnHtml).toContain(
      'data-testid="kveria-detached-floating-shell"',
    );
    expect(floatingEnHtml).toContain('data-testid="kveria-agents-panel"');
    expect(floatingEnHtml).toContain("Persisted across popout");
    expect(floatingEnHtml).toContain('data-testid="kveria-tex-inline-img"');

    // Bilingual zh-CN parity check.
    store.getState().selectLocale("zh-CN");
    const zhHtml = renderToStaticMarkup(
      <AgentChatPanel state={store.getState()} />,
    );
    expect(zhHtml).toContain("Agent 对话");
    expect(zhHtml).toContain("新建会话");
    expect(zhHtml).toContain("分支分屏");
    expect(zhHtml).toContain("预计");
  });

  test("6. rebinds pinned tab.agentSessionId on create/select/slash-session and keeps per-session providers isolated", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().setActiveTab("agents");

    const mainSessionId = store.getState().activeAgentSessionId;
    await store.getState().sendAgentPrompt("Turn 1 in primary");

    // Fork into a side-by-side Panel-WM split -> creates a pinned agents tab.
    const forkedId = store
      .getState()
      .forkAgentSession(mainSessionId, { openSplit: true });
    if (forkedId === null) {
      throw new Error("Expected forkAgentSession to return an ID");
    }

    const leavesAfterFork = collectLeaves(
      store.getState().workspaceLayout.root,
    );
    const forkedLeaf = leavesAfterFork.find((leaf) =>
      leaf.tabs.some(
        (t) => t.kind === "agents" && t.agentSessionId === forkedId,
      ),
    )!;
    expect(forkedLeaf).toBeDefined();

    // Changing provider on forked session does NOT overwrite primary session's provider.
    store.getState().selectAgentProvider("intranet-vllm", mainSessionId);
    store.getState().selectAgentProvider("external-acp-opencode", forkedId);
    expect(
      store.getState().agentSessionStatesById[mainSessionId]!.providerId,
    ).toBe("intranet-vllm");
    expect(store.getState().agentSessionStatesById[forkedId]!.providerId).toBe(
      "external-acp-opencode",
    );

    const mainHtml = renderToStaticMarkup(
      <AgentChatPanel state={store.getState()} sessionId={mainSessionId} />,
    );
    const forkedHtml = renderToStaticMarkup(
      <AgentChatPanel
        state={store.getState()}
        sessionId={forkedId}
        leafId={forkedLeaf.id}
      />,
    );
    expect(mainHtml).toContain('<option value="intranet-vllm" selected=""');
    expect(forkedHtml).toContain(
      '<option value="external-acp-opencode" selected=""',
    );

    // Creating a new session targeting the pinned forked leaf rebinds tab.agentSessionId.
    const createdId = store
      .getState()
      .createNewAgentSession({ targetLeafId: forkedLeaf.id });
    const leafAfterCreate = collectLeaves(
      store.getState().workspaceLayout.root,
    ).find((l) => l.id === forkedLeaf.id)!;
    expect(
      leafAfterCreate.tabs.find((t) => t.kind === "agents")?.agentSessionId,
    ).toBe(createdId);

    // Switching via selectAgentSession(..., { targetLeafId }) rebinds the pinned tab again.
    await store
      .getState()
      .selectAgentSession(mainSessionId, { targetLeafId: forkedLeaf.id });
    const leafAfterSelect = collectLeaves(
      store.getState().workspaceLayout.root,
    ).find((l) => l.id === forkedLeaf.id)!;
    expect(
      leafAfterSelect.tabs.find((t) => t.kind === "agents")?.agentSessionId,
    ).toBe(mainSessionId);

    // /session switch targeting that leaf rebinds it cleanly too.
    await store.getState().sendAgentPrompt(`/session switch ${forkedId}`, {
      sessionId: mainSessionId,
      targetLeafId: forkedLeaf.id,
    });
    const leafAfterSlash = collectLeaves(
      store.getState().workspaceLayout.root,
    ).find((l) => l.id === forkedLeaf.id)!;
    expect(
      leafAfterSlash.tabs.find((t) => t.kind === "agents")?.agentSessionId,
    ).toBe(forkedId);
  });

  test("7. correlates handleAgentStreamEvent by runId + turnId and drops stale superseded/cancelled events", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().setActiveTab("agents");

    const sessionId = store.getState().activeAgentSessionId;

    // Historical run-1 turnId=1 completes cleanly.
    store.getState().handleAgentStreamEvent({
      type: "turn_start",
      runId: "run-hist-1",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      questionPreview: "Historical question",
      providerId: "builtin-local",
      model: "local-test",
      timestamp: "2026-12-15T06:00:00.000Z",
    });
    store.getState().handleAgentStreamEvent({
      type: "text_delta",
      runId: "run-hist-1",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      delta: "Historical turn 1 answer.",
      timestamp: "2026-12-15T06:00:01.000Z",
    });
    store.getState().handleAgentStreamEvent({
      type: "turn_end",
      runId: "run-hist-1",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      answer: "Historical turn 1 answer.",
      degradedToL0Fts5: false,
      toolLoopSteps: 0,
      zone1Sha256: "hist-1",
      zone1CacheHit: true,
      timestamp: "2026-12-15T06:00:02.000Z",
    });

    // Second run run-2 ALSO starts with turnId=1 -> must create a new assistant turn without mutating run-hist-1!
    store.getState().handleAgentStreamEvent({
      type: "turn_start",
      runId: "run-next-2",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      questionPreview: "Next question",
      providerId: "builtin-local",
      model: "local-test",
      timestamp: "2026-12-15T06:01:00.000Z",
    });
    store.getState().handleAgentStreamEvent({
      type: "text_delta",
      runId: "run-next-2",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      delta: "Fresh run-next-2 answer.",
      timestamp: "2026-12-15T06:01:01.000Z",
    });

    // Stale event from superseded run-stale with turnId=1 must be ignored while run-next-2 is active.
    store.getState().handleAgentStreamEvent({
      type: "text_delta",
      runId: "run-stale-99",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      delta: "STALE_SHOULD_NOT_APPEAR",
      timestamp: "2026-12-15T06:01:02.000Z",
    });

    // Cancel active run -> subsequent deltas for cancelled run-next-2 are dropped.
    await store.getState().cancelAgentRun(sessionId);
    store.getState().handleAgentStreamEvent({
      type: "text_delta",
      runId: "run-next-2",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      delta: "CANCELLED_TAIL_DROPPED",
      timestamp: "2026-12-15T06:01:03.000Z",
    });

    const messages =
      store.getState().agentSessionStatesById[sessionId]!.messages;
    expect(messages.length).toBe(2);
    expect(messages[0]!.runId).toBe("run-hist-1");
    expect(messages[0]!.content).toBe("Historical turn 1 answer.");
    expect(messages[1]!.runId).toBe("run-next-2");
    expect(messages[1]!.content).toBe("Fresh run-next-2 answer.");
    expect(messages.map((m) => m.content).join("\n")).not.toContain(
      "STALE_SHOULD_NOT_APPEAR",
    );
    expect(messages.map((m) => m.content).join("\n")).not.toContain(
      "CANCELLED_TAIL_DROPPED",
    );
  });

  test("8. preserves pendingSynthesisContext while active run is streaming, falls back cleanly on non-tree fork, and localizes zh-CN slash copy", async () => {
    const store = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "zh-CN",
    });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    const sessionId = store.getState().activeAgentSessionId;
    expect(store.getState().agentSessionStatesById[sessionId]!.title).toBe(
      "主会话",
    );

    // Queue QCCE synthesis context while an active run is streaming.
    const handoff = store.getState().handoffEvidenceToAgentSynthesis();
    expect(handoff).not.toBeNull();
    store.getState().handleAgentStreamEvent({
      type: "turn_start",
      runId: "run-busy",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      questionPreview: "Busy run",
      providerId: "builtin-local",
      model: "local-test",
      timestamp: "2026-12-15T06:02:00.000Z",
    });

    // Disabled state in rendered markup & pendingSynthesisContext preserved in store!
    const busyHtml = renderToStaticMarkup(
      <AgentChatPanel state={store.getState()} />,
    );
    expect(busyHtml).toMatch(
      /data-testid="kveria-agent-synthesis-send"[^>]*disabled=""/,
    );
    await store.getState().sendAgentPrompt("Should wait until idle", {
      sessionId,
      includeSynthesisContext: true,
    });
    expect(store.getState().pendingSynthesisContext).not.toBeNull();

    // Finish run -> localized slash commands work cleanly, and non-tree targetLeafId falls back to focusedLeafId.
    store.getState().handleAgentStreamEvent({
      type: "turn_end",
      runId: "run-busy",
      vaultId: "quickstart",
      sessionId,
      turnId: 1,
      answer: "Done",
      degradedToL0Fts5: false,
      toolLoopSteps: 0,
      zone1Sha256: "busy-1",
      zone1CacheHit: true,
      timestamp: "2026-12-15T06:02:02.000Z",
    });
    await store.getState().sendAgentPrompt("/skills", { sessionId });
    expect(
      store.getState().agentSessionStatesById[sessionId]!.messages.at(-1)
        ?.content,
    ).toContain("当前未绑定技能");

    const leafCountBefore = collectLeaves(
      store.getState().workspaceLayout.root,
    ).length;
    const forkedFromFloating = store.getState().forkAgentSession(sessionId, {
      openSplit: true,
      targetLeafId: "floating-non-tree-host",
    });
    expect(forkedFromFloating).not.toBeNull();
    expect(collectLeaves(store.getState().workspaceLayout.root).length).toBe(
      leafCountBefore + 1,
    );
  });

  test("9. propagates agentSessionId through popOutWorkspaceTab, floating URL query, and FloatingWindowShell", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().setActiveTab("agents");

    const mainSessionId = store.getState().activeAgentSessionId;
    const forkedId = store
      .getState()
      .forkAgentSession(mainSessionId, { openSplit: true });
    if (forkedId === null) {
      throw new Error("Expected forkedId");
    }
    store.getState().handleAgentStreamEvent({
      type: "text_delta",
      runId: "run-fork-popout",
      vaultId: "quickstart",
      sessionId: forkedId,
      turnId: 1,
      delta: "Forked floating window transcript body.",
      timestamp: "2026-12-15T06:25:00.000Z",
    });

    const poppedCalls: Array<{
      panel: string;
      agentSessionId?: string;
    }> = [];
    (globalThis as { window?: unknown }).window = {
      kveria: {
        popoutPanel: (req: { panel: string; agentSessionId?: string }) => {
          poppedCalls.push({
            panel: req.panel,
            agentSessionId: req.agentSessionId,
          });
          return Promise.resolve({
            windowId: "win-fork-1",
            nativeWindowed: true,
          });
        },
      },
    };

    const forkedLeaf = collectLeaves(
      store.getState().workspaceLayout.root,
    ).find((leaf) =>
      leaf.tabs.some(
        (t) => t.kind === "agents" && t.agentSessionId === forkedId,
      ),
    )!;
    const forkedTab = forkedLeaf.tabs.find(
      (t) => t.kind === "agents" && t.agentSessionId === forkedId,
    )!;

    await store.getState().popOutWorkspaceTab(forkedLeaf.id, forkedTab.key);
    expect(poppedCalls).toEqual([
      { panel: "agents", agentSessionId: forkedId },
    ]);

    const parsed = parseFloatingWindowQuery(
      `?floating=1&panel=agents&title=Agent&windowId=win-fork-1&agentSessionId=${encodeURIComponent(forkedId)}`,
    );
    expect(parsed?.agentSessionId).toBe(forkedId);

    const floatingHtml = renderToStaticMarkup(
      <KveriaApp
        store={store}
        locationSearch={`?floating=1&panel=agents&title=Agent&windowId=win-fork-1&agentSessionId=${encodeURIComponent(forkedId)}`}
      />,
    );
    expect(floatingHtml).toContain("Forked floating window transcript body.");
  });
});
