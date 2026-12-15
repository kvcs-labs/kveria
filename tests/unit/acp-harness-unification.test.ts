import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDefaultCommandCatalog,
  prepareRuntimeSwitchHandoff,
  resolveVaultScopedAcpCwd,
  type AcpRegistryEntry,
  type CoreCommandContext,
  type ForkCommandResult,
  type RewindCommandResult,
  type SessionCommandResult,
} from "@kveria/agent";
import {
  buildRuntimeHandoffContextRef,
  MAX_CONTEXT_REF_BYTES,
  resolveHarnessStoragePaths,
  resolveVaultStoragePaths,
  type AgentProviderConfig,
  type ContextRef,
  type VaultManifest,
} from "@kveria/core";
import {
  collectUnreferencedBlobs,
  createEpisodicMemoryStore,
  createVaultBlobStore,
  openHarnessDatabase,
  openKvcsVaultLedger,
  openVaultDatabase,
  reconcileVault,
} from "@kveria/storage";
import {
  AGENT_METHODS,
  CLIENT_METHODS,
  PROTOCOL_VERSION,
  agent,
  ndJsonStream,
  type Stream,
} from "../../packages/agent/node_modules/@agentclientprotocol/sdk/dist/v1/stable/acp.js";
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

function makeTempDir(prefix = "kveria-acp-unify-"): string {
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

function makeLocalProvider(baseUrl: string): AgentProviderConfig {
  return {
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
}

function makeMeteredCloudProvider(baseUrl: string): AgentProviderConfig {
  return {
    id: "builtin-cloud",
    kind: "cloud",
    baseUrl,
    model: "gpt-4o-mini",
    featureFlags: {
      toolCalling: false,
      structuredJson: false,
      vision: false,
      prefixCacheHint: true,
    },
    pricing: {
      inputUsdPerMillion: 0.15,
      outputUsdPerMillion: 0.6,
    },
  };
}

describe("ACP Harness Unification, Bounded ContextRef Handoff, CWD Confinement, and Turn-End Reconcile (KVR-0050)", () => {
  test("unifies Built-in and ACP turns in harness.sqlite with honest billingMode, producedCommits[], tool summaries, /fork, /rewind, and /session", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const leakedSecret = ["sk", "acp", "handoff", "secret999"].join("-");
    const capturedOpenAiBodies: Array<{
      readonly messages: ReadonlyArray<{
        readonly role: string;
        readonly content: string | null;
      }>;
    }> = [];
    let openAiPhase = 0;

    const serverUrl = startMockOpenAiServer((_req, bodyText) => {
      openAiPhase += 1;
      const parsed = JSON.parse(bodyText) as {
        readonly messages: ReadonlyArray<{
          readonly role: string;
          readonly content: string | null;
        }>;
      };
      capturedOpenAiBodies.push(parsed);

      if (openAiPhase === 1) {
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: `Built-in turn 1 analyzed Vault notes. Sensitive token check: ${leakedSecret}`,
              },
            },
          ],
          usage: {
            prompt_tokens: 120,
            completion_tokens: 22,
            total_tokens: 142,
          },
        });
      }

      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content:
                "Built-in turn 3 continued seamlessly after ACP handoff.",
            },
          },
        ],
        usage: {
          prompt_tokens: 180,
          completion_tokens: 18,
          total_tokens: 198,
        },
      });
    });

    const receivedAcpPrompts: string[] = [];
    const acpAgentConns: Array<{ close(): void }> = [];

    const { ipcMain, ipcRenderer, makeWebContents } =
      createStreamingIpcHarness();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T06:40:00.000Z",
      agentRunnerOptions: {
        knownSecrets: [leakedSecret],
        capabilityPolicy: {
          vaultRead: "allow",
          vaultWrite: "allow",
          processSpawn: "allow",
          networkOutbound: "allow",
        },
        acpStreamFactory: ({ cwd }) => {
          const pairs = createPairedNdJsonStreams();
          const mockApp = agent({ name: "acp-unify-agent" });

          mockApp.onRequest(AGENT_METHODS.initialize, () => ({
            protocolVersion: PROTOCOL_VERSION,
            agentInfo: { name: "acp-unify-agent", version: "1.0.0" },
          }));

          mockApp.onRequest(AGENT_METHODS.session_new, () => ({
            sessionId: "acp-ext-sess-1",
          }));

          mockApp.onRequest(AGENT_METHODS.session_prompt, async (ctx) => {
            const promptText = ctx.params.prompt
              .map((b) => (b.type === "text" ? b.text : ""))
              .join("");
            receivedAcpPrompts.push(promptText);

            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "agent_thought_chunk",
                content: {
                  type: "text",
                  text: "EPHEMERAL_ACP_THOUGHT_MUST_NOT_PERSIST",
                },
              },
            });

            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "tool_call",
                toolCallId: "acp-tc-1",
                title: "Write ACP summary note",
                name: "edit_note",
                kind: "edit",
                status: "in_progress",
                locations: [{ path: join(cwd, "acp-created-note.md") }],
                rawInput: {
                  path: "acp-created-note.md",
                  token: leakedSecret,
                },
              },
            });

            writeFileSync(
              join(cwd, "acp-created-note.md"),
              "# ACP Grounded Note\n\nCreated during external ACP turn with quantum_reconcile_marker.\n",
              "utf8",
            );

            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "tool_call_update",
                toolCallId: "acp-tc-1",
                status: "completed",
                rawOutput: {
                  wrote: "acp-created-note.md",
                  authHeader: `Bearer ${leakedSecret}`,
                },
              },
            });

            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "agent_message_chunk",
                content: {
                  type: "text",
                  text: "ACP turn 2 created acp-created-note.md with verified synthesis.",
                },
              },
            });

            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "usage_update",
                used: 312,
                size: 200_000,
              },
            });

            return { stopReason: "end_turn" };
          });

          acpAgentConns.push(mockApp.connect(pairs.agentStream));
          return pairs.clientStream;
        },
      },
    });

    const sink: Array<{ channel: string; payload: unknown }> = [];
    host.attachWebContents(makeWebContents(sink));
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    const events: AgentRunnerStreamEvent[] = [];
    const unsubscribe = api.onAgentEvent((ev) => events.push(ev));

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "dark",
        createQuickstart: false,
      });
      const vault = await api.createVault({
        name: "Unified Agent Vault",
        id: "unified-vault",
      });

      const sessionId = "sess-mixed-1";

      // Turn 1: Built-in metered cloud provider ("api" billingMode).
      const run1 = await api.startAgentRun({
        vaultId: vault.manifest.id,
        sessionId,
        title: "Mixed Runtime Session",
        question: "Summarize initial vault notes",
        runtimeKind: "builtin",
        provider: makeMeteredCloudProvider(serverUrl),
      });
      const res1 = await host.agentRunner.waitForRun(run1.runId);
      expect(res1?.answer).toContain("Built-in turn 1");

      // Turn 2: Mid-session switch builtin -> acp (cloud-subscription adapter -> NEVER fake $0.00!).
      const run2 = await api.startAgentRun({
        vaultId: vault.manifest.id,
        sessionId,
        question: "Create acp-created-note.md with summary",
        runtimeKind: "acp",
        acp: {
          adapterId: "claude-code",
        },
      });
      const res2 = await host.agentRunner.waitForRun(run2.runId);
      expect(res2?.runtimeKind).toBe("acp");
      expect(res2?.billingMode).toBe("acp-reported");
      expect(res2?.costEstimate.displayBadge).toContain("Subscription Quota");
      expect(res2?.costEstimate.displayBadge).not.toContain("$0");
      expect(res2?.producedCommits?.length).toBeGreaterThanOrEqual(1);
      expect(res2?.reconcile?.summary.addedCount).toBe(1);

      // Verify builtin -> acp handoff was passed into ACP prompt bounded <= 12 KiB and K-10 redacted.
      expect(receivedAcpPrompts).toHaveLength(1);
      expect(receivedAcpPrompts[0]).toContain("[Kveria ContextRef Handoff");
      expect(receivedAcpPrompts[0]).toContain('"kind":"runtime-handoff"');
      expect(receivedAcpPrompts[0]).not.toContain(leakedSecret);

      // Verify immediate zero-lag searchability right after ACP turn_end!
      const grepRes = await api.vaultGrep({
        vaultId: vault.manifest.id,
        pattern: "quantum_reconcile_marker",
        mode: "literal",
      });
      expect(grepRes.matches.length).toBeGreaterThanOrEqual(1);

      const qcceRes = await api.queryQcce({
        vaultId: vault.manifest.id,
        question: "quantum_reconcile_marker",
      });
      expect(qcceRes.ftsHits.length).toBeGreaterThanOrEqual(1);
      expect(
        sink.some((e) => e.channel === IPC_EVENT_CHANNELS.vaultExternalChange),
      ).toBe(true);

      // Turn 3: Mid-session switch acp -> builtin!
      const run3 = await api.startAgentRun({
        vaultId: vault.manifest.id,
        sessionId,
        question: "Continue with built-in synthesis",
        runtimeKind: "builtin",
        provider: makeLocalProvider(serverUrl),
      });
      const res3 = await host.agentRunner.waitForRun(run3.runId);
      expect(res3?.answer).toContain("Built-in turn 3");

      // Verify acp -> builtin handoff injected [ContextRef] into OpenAI wire messages.
      const turn3Messages = capturedOpenAiBodies.at(-1)?.messages ?? [];
      const handoffMsg = turn3Messages.find(
        (m) => m.role === "user" && (m.content ?? "").includes("[ContextRef]"),
      );
      expect(handoffMsg).toBeDefined();
      expect(handoffMsg?.content).toContain('"kind":"runtime-handoff"');
      expect(handoffMsg?.content).not.toContain(leakedSecret);
      expect(handoffMsg?.content).not.toContain(
        "EPHEMERAL_ACP_THOUGHT_MUST_NOT_PERSIST",
      );

      // Inspect unified listSessions & getSessionHistory.
      const listed = await api.listAgentSessions({
        vaultId: vault.manifest.id,
      });
      const summary = listed.sessions.find((s) => s.id === sessionId);
      expect(summary).toBeDefined();
      expect(summary?.runtimeKinds).toEqual(["builtin", "acp"]);
      expect(summary?.turnCount).toBe(6);

      const history = await api.getAgentSessionHistory({
        vaultId: vault.manifest.id,
        sessionId,
      });
      expect(history.turns).toHaveLength(6);
      expect(history.turns.map((t) => t.runtimeKind)).toEqual([
        "builtin",
        "builtin",
        "acp",
        "acp",
        "builtin",
        "builtin",
      ]);

      const acpAssistantTurn = history.turns[3]!;
      expect(acpAssistantTurn.runtimeKind).toBe("acp");
      expect(acpAssistantTurn.adapterId).toBe("claude-code");
      expect(acpAssistantTurn.billingMode).toBe("acp-reported");
      expect(acpAssistantTurn.producedCommits).toEqual(
        res2?.producedCommits ?? [],
      );
      expect(acpAssistantTurn.usage.displayBadge).toContain(
        "Subscription Quota",
      );
      expect(String(acpAssistantTurn.usage.displayBadge)).not.toContain("$0");
      expect(acpAssistantTurn.usage.estimatedActualUsd).toBeUndefined();

      expect(history.toolCalls).toHaveLength(1);
      expect(history.toolCalls[0]?.toolName).toBe("edit_note");
      expect(history.toolCalls[0]?.status).toBe("success");
      expect(history.toolCalls[0]?.runtimeKind).toBe("acp");
      expect(history.toolCalls[0]?.producedCommits).toEqual(
        res2?.producedCommits ?? [],
      );
      expect(JSON.stringify(history)).not.toContain(leakedSecret);
      expect(JSON.stringify(history)).not.toContain(
        "EPHEMERAL_ACP_THOUGHT_MUST_NOT_PERSIST",
      );
      expect(JSON.stringify(events)).not.toContain(leakedSecret);

      // Verify ContextRef records are <= 12 KiB.
      expect(history.contextRefs?.length).toBe(2);
      for (const cref of history.contextRefs ?? []) {
        expect(cref.kind).toBe("runtime-handoff");
        expect(Buffer.byteLength(cref.refJson, "utf8")).toBeLessThanOrEqual(
          MAX_CONTEXT_REF_BYTES,
        );
      }

      // Verify /session, /fork, and /rewind operate seamlessly over the mixed Built-in + ACP session tree.
      const harnessPaths = resolveHarnessStoragePaths(vault.manifest.id, env);
      const harnessDb = await openHarnessDatabase({
        filename: harnessPaths.harnessDatabaseFile,
      });
      try {
        let activeId: string | null = sessionId;
        const cmdCtx: CoreCommandContext = {
          vaultId: vault.manifest.id,
          harnessDatabase: harnessDb,
          activeSessionId: sessionId,
          getActiveSessionId: () => activeId,
          onSelectSession: (id) => {
            activeId = id;
          },
          nowIso: () => "2026-12-15T06:45:00.000Z",
        };
        const catalog = createDefaultCommandCatalog();

        const listCmd = await catalog.execute("/session list", cmdCtx, "chat");
        expect(listCmd.ok).toBe(true);
        if (listCmd.ok) {
          const res = listCmd.result as SessionCommandResult;
          expect(
            res.sessions?.find((s) => s.session.id === sessionId)?.turnCount,
          ).toBe(6);
        }

        // /fork at turn 4 (ACP assistant turn)
        const forkCmd = await catalog.execute(
          `/fork 4 --title "ACP Branch"`,
          cmdCtx,
          "chat",
        );
        expect(forkCmd.ok).toBe(true);
        if (forkCmd.ok) {
          const forkRes = forkCmd.result as ForkCommandResult;
          expect(forkRes.zeroCopy).toBe(true);
          expect(forkRes.forkedAtTurnId).toBe(acpAssistantTurn.id);
          const forkedLineage = harnessDb.getSessionLineage(forkRes.session.id);
          expect(forkedLineage).toHaveLength(4);
          expect(forkedLineage.map((t) => t.runtimeKind)).toEqual([
            "builtin",
            "builtin",
            "acp",
            "acp",
          ]);
        }

        // /rewind primary session back to turn 2 (built-in assistant turn)
        const rewindCmd = await catalog.execute(
          `/rewind 2 --session ${sessionId}`,
          cmdCtx,
          "chat",
        );
        expect(rewindCmd.ok).toBe(true);
        if (rewindCmd.ok) {
          const rewindRes = rewindCmd.result as RewindCommandResult;
          expect(rewindRes.scope).toBe("dialogue_context_only");
          expect(harnessDb.getSessionLineage(sessionId)).toHaveLength(2);
        }
      } finally {
        harnessDb.close();
      }
    } finally {
      unsubscribe();
      unregister();
      for (const conn of acpAgentConns) {
        conn.close();
      }
      host.dispose();
    }
  });

  test("enforces <= 12 KiB ContextRef handoff, spills overflow to VaultBlobStore with GC protection, and redacts K-10 secrets", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const harnessPaths = resolveHarnessStoragePaths("handoff-vault", env);
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
      nowIso: () => "2026-12-15T07:00:00.000Z",
    });
    const blobStore = createVaultBlobStore({ blobsDir: harnessPaths.blobsDir });
    const secretVal = ["sk", "overflow", "secret", "xyz12345"].join("-");

    try {
      const episodic = createEpisodicMemoryStore(harnessDb, {
        redactOnWrite: true,
        redactOnQuery: true,
        redaction: {
          redactSecrets: true,
          redactPaths: true,
          knownSecrets: [secretVal],
        },
        nowIso: () => "2026-12-15T07:00:00.000Z",
      });

      harnessDb.createSession({
        id: "sess-spill",
        vaultId: "handoff-vault",
        title: "Large Overflow Session",
        runtimeKind: "builtin",
      });

      for (let i = 1; i <= 40; i += 1) {
        const userTurn = episodic.recordTurn({
          id: `sess-spill:turn-${i}-user`,
          sessionId: "sess-spill",
          role: "user",
          runtimeKind: "builtin",
          adapterId: "builtin-local",
          billingMode: "local-free",
          contentPreview: `Turn ${i} prompt exploring quantum lattice ${"x".repeat(420)} token=${secretVal} path=${baseDir}/secret.md`,
        });
        episodic.recordToolCall({
          sessionId: "sess-spill",
          turnId: userTurn.id,
          toolName: `vault_tool_${i}`,
          callId: `call-${i}`,
          status: "success",
          outputPreview: `Tool ${i} output ${"y".repeat(320)} Bearer ${secretVal}`,
          touchedPaths: [`notes/doc-${i}.md`],
          producedCommits: [`c-${i}`],
        });
        episodic.recordDecision({
          sessionId: "sess-spill",
          turnId: userTurn.id,
          title: `Decision ${i}`,
          rationale: `Keep evidence ${i} grounded; ignore ${secretVal}`,
          status: "accepted",
        });
        episodic.recordTurn({
          id: `sess-spill:turn-${i}-assistant`,
          sessionId: "sess-spill",
          role: "assistant",
          runtimeKind: "builtin",
          adapterId: "builtin-local",
          billingMode: "local-free",
          contentPreview: `<think>PRIVATE_THOUGHT_${i}</think>Answer ${i}: ${"z".repeat(420)}`,
          producedCommits: [`commit-${i}`],
          touchedPaths: [`notes/doc-${i}.md`],
          metadata: { docIds: [`doc:${i}`] },
        });
      }

      const handoff = await prepareRuntimeSwitchHandoff({
        harnessDb,
        episodic,
        blobStore,
        sessionId: "sess-spill",
        fromRuntime: "builtin",
        toRuntime: "acp",
        knownSecrets: [secretVal],
        nowIso: () => "2026-12-15T07:05:00.000Z",
      });

      expect(handoff).toBeDefined();
      const ref = handoff!.contextRef;
      expect(ref.kind).toBe("runtime-handoff");
      expect(Buffer.byteLength(ref.refJson, "utf8")).toBeLessThanOrEqual(
        12 * 1024,
      );
      expect(ref.byteLength).toBe(Buffer.byteLength(ref.refJson, "utf8"));
      expect(ref.overflowBlob).toBeDefined();
      expect(ref.overflowBlob?.blobId).toBe(ref.overflowBlob?.sha256);
      expect(ref.overflowBlob?.byteSize).toBeGreaterThan(12 * 1024);
      expect(ref.blobSha256s).toContain(ref.overflowBlob!.sha256);
      expect(handoff!.contextRefRecord.blobSha256).toBe(
        ref.overflowBlob!.sha256,
      );

      // Verify full redacted overflow payload in VaultBlobStore and GC protection.
      const blobText = await blobStore.getText(ref.overflowBlob!.sha256);
      expect(blobText).toContain("[Kveria Runtime Handoff]");
      expect(blobText).not.toContain(secretVal);
      expect(blobText).not.toContain("PRIVATE_THOUGHT_");
      expect(blobText).not.toContain(baseDir);

      expect(ref.refJson).not.toContain(secretVal);
      expect(ref.refJson).not.toContain("PRIVATE_THOUGHT_");
      expect(ref.refJson).not.toContain(baseDir);

      const gcReport = await collectUnreferencedBlobs(blobStore, harnessDb);
      expect(gcReport.deletedCount).toBe(0);
      expect(await blobStore.has(ref.overflowBlob!.sha256)).toBe(true);

      // Direct core helper also strictly respects <= 12 KiB and scrubs secrets.
      const directRef: ContextRef = buildRuntimeHandoffContextRef({
        sessionId: "sess-direct",
        fromRuntime: "acp",
        toRuntime: "builtin",
        entries: [
          {
            id: "t1",
            role: "assistant",
            content: `<thinking>hidden</thinking>Bearer ${secretVal} ${"a".repeat(20_000)}`,
          },
        ],
        commitIds: ["commit-a", "commit-b"],
        docIds: ["doc:1"],
      });
      expect(Buffer.byteLength(directRef.refJson, "utf8")).toBeLessThanOrEqual(
        12 * 1024,
      );
      expect(directRef.refJson).not.toContain(secretVal);
      expect(directRef.refJson).not.toContain("hidden");
    } finally {
      harnessDb.close();
    }
  });

  test("resolveVaultScopedAcpCwd confines ACP cwd to writable Vault roots/baseDir and rejects traversal, symlinks, read-only roots, external paths, and missing dirs", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const vaultBaseDir = join(baseDir, "vault-home");
    const writableRoot = join(vaultBaseDir, "notes");
    const writableSubdir = join(writableRoot, "sub");
    const nestedReadOnlyRoot = join(writableRoot, "nested-ro");
    const readOnlyRoot = join(baseDir, "readonly-archive");
    const externalDir = join(baseDir, "outside");

    mkdirSync(writableSubdir, { recursive: true });
    mkdirSync(nestedReadOnlyRoot, { recursive: true });
    mkdirSync(readOnlyRoot, { recursive: true });
    mkdirSync(externalDir, { recursive: true });

    const symlinkTarget = join(writableRoot, "sym-escape");
    symlinkSync(externalDir, symlinkTarget);
    const nestedThroughSymlink = join(symlinkTarget, "deep");
    mkdirSync(externalDir + "/deep", { recursive: true });

    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "cwd-vault",
      name: "CWD Guard Vault",
      createdAt: "2026-12-15T07:00:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      newFilePlacement: "active-folder",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: writableRoot,
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-write",
        },
        {
          id: "nested-archive",
          label: "Nested Archive",
          rootUri: nestedReadOnlyRoot,
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-only",
        },
        {
          id: "archive",
          label: "Archive",
          rootUri: readOnlyRoot,
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-only",
        },
      ],
    };

    // Valid default resolves to primary writable root.
    const defaultResolved = resolveVaultScopedAcpCwd({
      manifest,
      vaultBaseDir,
      env,
    });
    expect(defaultResolved.sourceRefId).toBe("notes");

    // Valid relative & absolute subdirectories inside writable root.
    const subResolved = resolveVaultScopedAcpCwd({
      manifest,
      vaultBaseDir,
      requestedCwd: "sub",
      env,
    });
    expect(subResolved.relativePath).toBe("sub");

    const baseResolved = resolveVaultScopedAcpCwd({
      manifest,
      vaultBaseDir,
      requestedCwd: vaultBaseDir,
      env,
    });
    expect(baseResolved.sourceRefId).toBeNull();

    // Rejects '..' traversal, direct symlink, intermediate symlink, external path, read-only roots (absolute & relative nested), missing dir.
    for (const badCwd of [
      "../outside",
      join(writableRoot, "..", "outside"),
      symlinkTarget,
      nestedThroughSymlink,
      externalDir,
      readOnlyRoot,
      "nested-ro",
      join(writableRoot, "does-not-exist"),
      "bad\0cwd",
    ]) {
      expect(() =>
        resolveVaultScopedAcpCwd({
          manifest,
          vaultBaseDir,
          requestedCwd: badCwd,
          env,
        }),
      ).toThrow();
    }

    // Also verify AgentSessionRunner fails closed on startRun with out-of-vault or symlink cwd.
    const { ipcMain, ipcRenderer } = createStreamingIpcHarness();
    const host = createKveriaMainHost({
      env,
      agentRunnerOptions: {
        capabilityPolicy: {
          vaultRead: "allow",
          processSpawn: "allow",
        },
      },
    });
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "dark",
        createQuickstart: false,
      });
      const vault = await api.createVault({
        name: "Runner CWD Vault",
        id: "runner-cwd-vault",
      });

      const assertRejectsIpc = async (
        promise: Promise<unknown>,
      ): Promise<void> => {
        try {
          await promise;
          expect.unreachable("Expected IpcProtocolError");
        } catch (err: unknown) {
          expect(err).toBeInstanceOf(IpcProtocolError);
        }
      };

      await assertRejectsIpc(
        api.startAgentRun({
          vaultId: vault.manifest.id,
          question: "Should fail",
          runtimeKind: "acp",
          acp: {
            adapterId: "opencode",
            cwd: externalDir,
          },
        }),
      );

      await assertRejectsIpc(
        api.startAgentRun({
          vaultId: vault.manifest.id,
          question: "Should reject traversal",
          runtimeKind: "acp",
          acp: {
            adapterId: "opencode",
            cwd: "../outside",
          },
        }),
      );

      await assertRejectsIpc(
        api.startAgentRun({
          vaultId: vault.manifest.id,
          question: "Should reject invalid calendar date",
          runtimeKind: "acp",
          acp: {
            adapterId: "opencode",
            asOf: "2026-02-31",
          },
        }),
      );

      await assertRejectsIpc(
        api.startAgentRun({
          vaultId: vault.manifest.id,
          question: "Should reject oversized env allowlist",
          runtimeKind: "acp",
          acp: {
            adapterId: "opencode",
            allowedEnvKeys: Array.from({ length: 257 }, (_, i) => `ENV_${i}`),
          },
        }),
      );
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("spawns live ACP subprocess with scrubbed env and runs targeted incremental reconcile on turn_end", async () => {
    const baseDir = makeTempDir();
    const env = {
      ...makeIsolatedEnv(baseDir),
      PATH: process.env.PATH ?? "",
      OPENAI_API_KEY: "sk-must-be-scrubbed-before-acp-spawn",
      ANTHROPIC_API_KEY: "sk-ant-must-be-scrubbed-before-acp-spawn",
    };

    const sdkEntryPath = join(
      process.cwd(),
      "packages/agent/node_modules/@agentclientprotocol/sdk/dist/v1/stable/acp.js",
    );
    const scriptPath = join(baseDir, "live-acp-writer.ts");
    const scriptContent = `import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import {
  AGENT_METHODS,
  CLIENT_METHODS,
  PROTOCOL_VERSION,
  agent,
  ndJsonStream,
} from ${JSON.stringify(sdkEntryPath)};

const app = agent({ name: "live-acp-writer" });
let sessionCwd = process.cwd();

app.onRequest(AGENT_METHODS.initialize, () => ({
  protocolVersion: PROTOCOL_VERSION,
  agentInfo: { name: "live-acp-writer", version: "1.0.0" },
}));

app.onRequest(AGENT_METHODS.session_new, (ctx) => {
  sessionCwd = ctx.params.cwd;
  return { sessionId: "live-acp-sess-1" };
});

app.onRequest(AGENT_METHODS.session_prompt, async (ctx) => {
  const secretLeak = process.env.OPENAI_API_KEY ?? "ABSENT";
  const antLeak = process.env.ANTHROPIC_API_KEY ?? "ABSENT";
  writeFileSync(
    join(sessionCwd, "subproc-acp-note.md"),
    "# Subprocess ACP Note\\n\\nIndexed with live_acp_fts_token.\\n",
    "utf8",
  );
  await ctx.client.notify(CLIENT_METHODS.session_update, {
    sessionId: ctx.params.sessionId,
    update: {
      sessionUpdate: "agent_message_chunk",
      content: {
        type: "text",
        text: \`wrote_note;openai=\${secretLeak};anthropic=\${antLeak}\`,
      },
    },
  });
  return { stopReason: "end_turn" };
});

const stream = ndJsonStream(
  Writable.toWeb(process.stdout),
  Readable.toWeb(process.stdin),
);
const connection = app.connect(stream);
await connection.closed;
`;
    writeFileSync(scriptPath, scriptContent, "utf8");

    const customAdapter: AcpRegistryEntry = {
      id: "live-writer-acp",
      displayName: "Live Writer ACP",
      command: process.execPath,
      args: ["run", scriptPath],
      deployment: "local-only",
      authMode: "none",
    };

    // Also attach a separate read-only directory to confirm targeted reconcile preserves it cleanly.
    const readOnlyDir = join(baseDir, "readonly-docs");
    mkdirSync(readOnlyDir, { recursive: true });
    writeFileSync(join(readOnlyDir, "ref.md"), "# ReadOnly Ref\n", "utf8");

    const { ipcMain, ipcRenderer } = createStreamingIpcHarness();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T07:30:00.000Z",
      agentRunnerOptions: {
        acpRegistry: [customAdapter],
        capabilityPolicy: {
          vaultRead: "allow",
          vaultWrite: "allow",
          processSpawn: "allow",
        },
      },
    });
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "dark",
        createQuickstart: false,
      });
      const vault = await api.createVault({
        name: "Live ACP Subprocess Vault",
        id: "live-acp-vault",
      });
      await api.attachVaultSource({
        vaultId: vault.manifest.id,
        rootUri: readOnlyDir,
        sourceRefId: "ro-ref",
        access: "read-only",
      });
      // Create an unindexed file in read-only source; targeted ACP turn_end reconcile should only reconcile writable roots.
      writeFileSync(
        join(readOnlyDir, "ro-unindexed.md"),
        "# Should Not Be Scanned By ACP Turn Reconcile\n",
        "utf8",
      );

      const started = await api.startAgentRun({
        vaultId: vault.manifest.id,
        sessionId: "sess-live-subproc",
        question: "Write subproc-acp-note.md",
        runtimeKind: "acp",
        acp: {
          adapterId: customAdapter.id,
        },
      });
      const result = await host.agentRunner.waitForRun(started.runId);
      expect(result?.answer).toBe("wrote_note;openai=ABSENT;anthropic=ABSENT");
      expect(result?.billingMode).toBe("local-free");
      expect(result?.producedCommits?.length).toBeGreaterThanOrEqual(1);

      // Verify newly created file is immediately searchable in vault.sqlite FTS5.
      const vaultPaths = resolveVaultStoragePaths(vault.manifest.id, env);
      const vaultDb = await openVaultDatabase({
        filename: vaultPaths.databaseFile,
        readonly: true,
      });
      try {
        const hits = vaultDb.searchChunksFts("live_acp_fts_token");
        expect(hits).toHaveLength(1);
        const locator = vaultDb.getLocatorByDocId(hits[0]!.docId);
        expect(locator?.relativePath).toBe("subproc-acp-note.md");
        // Targeted reconcile preserved existing ro-ref locator without scanning read-only source.
        const roLocators = vaultDb.listLocatorsBySource("ro-ref");
        expect(roLocators).toHaveLength(1);
        expect(roLocators[0]?.relativePath).toBe("ref.md");
        expect(roLocators[0]?.status).toBe("active");
      } finally {
        vaultDb.close();
      }
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("isolates incremental reconcile errors on ACP turn_end without failing waitForRun() or losing harness.sqlite records", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const leakedSecret = ["sk", "reconcile", "fail", "secret42"].join("-");

    const { ipcMain, ipcRenderer } = createStreamingIpcHarness();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T07:45:00.000Z",
      agentRunnerOptions: {
        capabilityPolicy: {
          vaultRead: "allow",
          vaultWrite: "allow",
          processSpawn: "allow",
        },
        reconcileVaultForAgent: () =>
          Promise.reject(
            new Error(`SQLITE_BUSY: database is locked Bearer ${leakedSecret}`),
          ),
        acpStreamFactory: () => {
          const pairs = createPairedNdJsonStreams();
          const mockApp = agent({ name: "mock-reconcile-err" });
          mockApp.onRequest(AGENT_METHODS.initialize, () => ({
            protocolVersion: PROTOCOL_VERSION,
            agentInfo: { name: "mock-reconcile-err", version: "1.0.0" },
          }));
          mockApp.onRequest(AGENT_METHODS.session_new, () => ({
            sessionId: "acp-reconcile-err-1",
          }));
          mockApp.onRequest(AGENT_METHODS.session_prompt, async (ctx) => {
            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "tool_call",
                toolCallId: "tc-err-1",
                title: "Edit file",
                name: "edit_note",
                kind: "edit",
                status: "completed",
                locations: [{ path: "draft.md" }],
                rawInput: { path: "draft.md" },
                rawOutput: { ok: true },
              },
            });
            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "agent_message_chunk",
                content: {
                  type: "text",
                  text: "Completed edit despite transient SQLITE_BUSY.",
                },
              },
            });
            return { stopReason: "end_turn" };
          });
          mockApp.connect(pairs.agentStream);
          return pairs.clientStream;
        },
      },
    });
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "dark",
        createQuickstart: false,
      });
      const vault = await api.createVault({
        name: "Reconcile Error Isolation Vault",
        id: "reconcile-iso-vault",
      });

      const started = await api.startAgentRun({
        vaultId: vault.manifest.id,
        sessionId: "sess-reconcile-err",
        question: "Run ACP tool call with failing reconcile",
        runtimeKind: "acp",
        acp: { adapterId: "opencode" },
      });
      const result = await host.agentRunner.waitForRun(started.runId);
      expect(result).toBeDefined();
      expect(result?.answer).toBe(
        "Completed edit despite transient SQLITE_BUSY.",
      );
      expect(result?.producedCommits ?? []).toEqual([]);

      const harnessPaths = resolveHarnessStoragePaths(vault.manifest.id, env);
      const harnessDb = await openHarnessDatabase({
        filename: harnessPaths.harnessDatabaseFile,
        readonly: true,
      });
      try {
        const lineage = harnessDb.getSessionLineage("sess-reconcile-err");
        expect(lineage).toHaveLength(2);
        expect(lineage[0]?.role).toBe("user");
        expect(lineage[0]?.runtimeKind).toBe("acp");
        expect(lineage[1]?.role).toBe("assistant");
        expect(lineage[1]?.runtimeKind).toBe("acp");
        expect(lineage[1]?.producedCommits).toEqual([]);

        const episodic = createEpisodicMemoryStore(harnessDb);
        const toolCalls = episodic.listToolCalls({
          sessionId: "sess-reconcile-err",
        });
        expect(toolCalls).toHaveLength(1);
        expect(toolCalls[0]?.callId).toBe("tc-err-1");
        expect(toolCalls[0]?.runtimeKind).toBe("acp");

        const decisions = episodic.listDecisions({
          sessionId: "sess-reconcile-err",
        });
        const warningDecision = decisions.find(
          (d) => d.title === "ACP turn_end incremental reconcile failed",
        );
        expect(warningDecision).toBeDefined();
        expect(warningDecision?.rationale).toContain("SQLITE_BUSY");
        expect(warningDecision?.rationale).not.toContain(leakedSecret);
        expect(warningDecision?.metadata).toMatchObject({
          warning: true,
          phase: "acp_turn_end_reconcile",
        });
      } finally {
        harnessDb.close();
      }
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("collects multi-source ACP toolCalls locations for turn_end reconcile and triggers ContextRef handoff when cwd changes on the same adapter", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const secondWritableDir = join(baseDir, "vault-extra-notes");
    mkdirSync(secondWritableDir, { recursive: true });

    const observedTouchedSourceIds: string[][] = [];
    const receivedAcpPrompts: string[] = [];
    const receivedSessionCwds: string[] = [];
    let promptCount = 0;

    const { ipcMain, ipcRenderer } = createStreamingIpcHarness();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T07:50:00.000Z",
      agentRunnerOptions: {
        capabilityPolicy: {
          vaultRead: "allow",
          vaultWrite: "allow",
          processSpawn: "allow",
        },
        reconcileVaultForAgent: async ({
          vault,
          targetedManifest,
          touchedSourceRefIds,
        }) => {
          observedTouchedSourceIds.push([...touchedSourceRefIds]);
          const storagePaths = resolveVaultStoragePaths(vault.manifest.id, env);
          const vaultBaseDir = join(env.KVERIA_VAULT_PATH, vault.manifest.id);
          const db = await openVaultDatabase({
            filename: storagePaths.databaseFile,
          });
          try {
            const ledger = await openKvcsVaultLedger({
              repoId: vault.manifest.id,
              database: db,
            });
            try {
              return reconcileVault({
                manifest: targetedManifest,
                database: db,
                ledger,
                vaultBaseDir,
                env,
              });
            } finally {
              ledger.close();
            }
          } finally {
            db.close();
          }
        },
        acpStreamFactory: ({ cwd }) => {
          receivedSessionCwds.push(cwd);
          const pairs = createPairedNdJsonStreams();
          const mockApp = agent({ name: "mock-multi-root" });
          mockApp.onRequest(AGENT_METHODS.initialize, () => ({
            protocolVersion: PROTOCOL_VERSION,
            agentInfo: { name: "mock-multi-root", version: "1.0.0" },
          }));
          mockApp.onRequest(AGENT_METHODS.session_new, () => ({
            sessionId: `acp-multi-${receivedSessionCwds.length}`,
          }));
          mockApp.onRequest(AGENT_METHODS.session_prompt, async (ctx) => {
            promptCount += 1;
            receivedAcpPrompts.push(
              ctx.params.prompt
                .map((b) => (b.type === "text" ? b.text : ""))
                .join(""),
            );
            if (promptCount === 1) {
              const extraFile = join(secondWritableDir, "cross-source-note.md");
              writeFileSync(
                extraFile,
                "# Cross Source\n\nIndexed via multi_source_acp_marker.\n",
                "utf8",
              );
              await ctx.client.notify(CLIENT_METHODS.session_update, {
                sessionId: ctx.params.sessionId,
                update: {
                  sessionUpdate: "tool_call",
                  toolCallId: "tc-multi-1",
                  title: "Write cross-source note",
                  name: "edit_note",
                  kind: "edit",
                  status: "completed",
                  locations: [{ path: extraFile }],
                },
              });
            }
            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "agent_message_chunk",
                content: {
                  type: "text",
                  text: `ACP cwd turn ${promptCount} completed.`,
                },
              },
            });
            return { stopReason: "end_turn" };
          });
          mockApp.connect(pairs.agentStream);
          return pairs.clientStream;
        },
      },
    });
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "dark",
        createQuickstart: false,
      });
      const vault = await api.createVault({
        name: "Multi Source ACP Vault",
        id: "multi-src-acp-vault",
      });
      await api.attachVaultSource({
        vaultId: vault.manifest.id,
        rootUri: secondWritableDir,
        sourceRefId: "extra-notes",
        access: "read-write",
      });

      // Turn 1 runs in default source, but toolCalls location writes into "extra-notes".
      const run1 = await api.startAgentRun({
        vaultId: vault.manifest.id,
        sessionId: "sess-multi-cwd",
        question: "Write note into extra-notes source",
        runtimeKind: "acp",
        acp: { adapterId: "opencode" },
      });
      const res1 = await host.agentRunner.waitForRun(run1.runId);
      expect(res1?.answer).toBe("ACP cwd turn 1 completed.");
      expect(observedTouchedSourceIds[0]).toContain("extra-notes");

      const vaultPaths = resolveVaultStoragePaths(vault.manifest.id, env);
      const vaultDb = await openVaultDatabase({
        filename: vaultPaths.databaseFile,
        readonly: true,
      });
      try {
        const hits = vaultDb.searchChunksFts("multi_source_acp_marker");
        expect(hits).toHaveLength(1);
        const locator = vaultDb.getLocatorByDocId(hits[0]!.docId);
        expect(locator?.sourceRefId).toBe("extra-notes");
        expect(locator?.relativePath).toBe("cross-source-note.md");
      } finally {
        vaultDb.close();
      }

      // Turn 2 uses the SAME adapterId ("opencode") and sessionId, but switches cwd to secondWritableDir.
      const run2 = await api.startAgentRun({
        vaultId: vault.manifest.id,
        sessionId: "sess-multi-cwd",
        question: "Continue inside extra-notes directory",
        runtimeKind: "acp",
        acp: {
          adapterId: "opencode",
          cwd: secondWritableDir,
        },
      });
      const res2 = await host.agentRunner.waitForRun(run2.runId);
      expect(res2?.answer).toBe("ACP cwd turn 2 completed.");
      expect(receivedSessionCwds).toHaveLength(2);
      expect(receivedAcpPrompts).toHaveLength(2);
      expect(receivedAcpPrompts[1]).toContain("[Kveria ContextRef Handoff");
      expect(receivedAcpPrompts[1]).toContain('"kind":"runtime-handoff"');
    } finally {
      unregister();
      host.dispose();
    }
  });
});
