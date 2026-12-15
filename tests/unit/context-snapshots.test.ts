import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createBuiltInAgentRuntime,
  createPromptRevisionManager,
  type AgentStreamEvent,
} from "@kveria/agent";
import {
  resolveHarnessStoragePaths,
  type AgentBudgetPolicy,
  type AgentProviderConfig,
} from "@kveria/core";
import {
  applyHarnessMigrations,
  collectUnreferencedBlobs,
  createVaultBlobStore,
  HARNESS_MIGRATIONS,
  HARNESS_SCHEMA_VERSION,
  openHarnessDatabase,
  redactContextSnapshotForTransport,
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
  IpcProtocolError,
  registerIpcHandlers,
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

function makeTempDir(prefix = "kveria-ctx-snap-"): string {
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

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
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

  const makeWebContents = () => ({
    send(channel: string, payload?: unknown) {
      for (const fn of listeners.get(channel) ?? []) {
        fn({}, payload);
      }
    },
    isDestroyed: () => false,
  });

  return { ipcMain, ipcRenderer, makeWebContents };
}

async function expectProtocolError(
  promise: Promise<unknown>,
  expectedCode: IpcProtocolError["code"],
): Promise<void> {
  try {
    await promise;
    expect.unreachable(`Expected IpcProtocolError(${expectedCode}).`);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(IpcProtocolError);
    expect((error as IpcProtocolError).code).toBe(expectedCode);
  }
}

describe("Context Snapshots (HARNESS_SCHEMA_VERSION = 5), Telemetry, and Server-Side Redacted IPC (KVR-0049)", () => {
  test("HARNESS_SCHEMA_VERSION = 5 migration is idempotent, rolls back atomically on failure, and protects snapshot blobs from GC", async () => {
    const baseDir = makeTempDir();
    const harnessPaths = resolveHarnessStoragePaths("vault-v5-gc", {
      KVERIA_DATA_PATH: baseDir,
    });
    const blobStore = createVaultBlobStore({ blobsDir: harnessPaths.blobsDir });

    // 1. Open v4 database first, then upgrade to v5 cleanly.
    const v4Db = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
      migrations: HARNESS_MIGRATIONS.slice(0, 4),
    });
    try {
      expect(v4Db.getAppliedMigrations().map((m) => m.version)).toEqual([
        1, 2, 3, 4,
      ]);
      v4Db.createSession({
        id: "sess-v4-upgrade",
        vaultId: "vault-v5-gc",
        runtimeKind: "builtin",
      });
      v4Db.appendTurn({
        id: "turn-v4-1",
        sessionId: "sess-v4-upgrade",
        role: "user",
        contentPreview: "Legacy turn",
      });
      v4Db.recordCompactionLog({
        id: "clog-v4-1",
        sessionId: "sess-v4-upgrade",
        turnId: "turn-v4-1",
        freedBytes: 256,
        zone1Bytes: 100,
        zone2Bytes: 50,
        zone3Bytes: 120,
      });
    } finally {
      v4Db.close();
    }

    // 2. Atomic rollback test: failing synthetic v6 leaves v5 intact.
    expect(() =>
      openHarnessDatabase({
        filename: harnessPaths.harnessDatabaseFile,
        migrations: [
          ...HARNESS_MIGRATIONS,
          {
            version: HARNESS_SCHEMA_VERSION + 1,
            name: "failing_v6",
            upSql: [
              "CREATE TABLE partial_should_rollback (id TEXT PRIMARY KEY);",
              "INVALID SQL STATEMENT FOR ROLLBACK TEST;",
            ],
          },
        ],
      }),
    ).toThrow();

    const db = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
    });
    try {
      expect(HARNESS_SCHEMA_VERSION).toBe(5);
      expect(db.getAppliedMigrations().map((m) => m.version)).toEqual([
        1, 2, 3, 4, 5,
      ]);
      expect(applyHarnessMigrations(db.adapter, HARNESS_MIGRATIONS)).toEqual(
        [],
      );
      expect(
        db.adapter
          .prepare<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='partial_should_rollback'",
          )
          .get(),
      ).toBeUndefined();

      const legacyLogs = db.listCompactionLogs("sess-v4-upgrade");
      expect(legacyLogs).toHaveLength(1);
      expect(legacyLogs[0]?.compactionAction).toBe("compact");

      const previewBlob = await blobStore.put(
        JSON.stringify({
          zone1aText: "System rule",
          zone1bText: "Policy rule",
          zone2Text: "Fact: alpha",
          zone3Text: "[user] Inspect",
        }),
      );
      const spillBlob = await blobStore.put(
        "Spilled oversized output ".repeat(20),
      );
      const orphanBlob = await blobStore.put("Orphan unreferenced payload");

      db.createSession({
        id: "sess-live-v5",
        vaultId: "vault-v5-gc",
        runtimeKind: "builtin",
      });
      db.appendTurn({
        id: "turn-live-1",
        sessionId: "sess-live-v5",
        role: "user",
        contentPreview: "Inspect Zone 1/2/3",
      });
      const startedSnap = db.recordContextSnapshotStart({
        sessionId: "sess-live-v5",
        turnId: "turn-live-1",
        zone1aBytes: 120,
        zone1bBytes: 80,
        zone1Bytes: 200,
        zone2Bytes: 90,
        zone3Bytes: 400,
        zone1BudgetBytes: 16384,
        zone2BudgetBytes: 16384,
        zone3BudgetBytes: 32768,
        zone1Sha256: sha256Hex("zone1"),
        citedSpans: [
          {
            docId: "doc-1",
            title: "notes/guide.md",
            charStart: 10,
            charEnd: 45,
            sha256: sha256Hex("excerpt"),
          },
        ],
        spilledBlobCount: 1,
        spilledBlobHashes: [spillBlob.sha256],
        compactionAction: "spill",
        bytesBefore: 1200,
        bytesAfter: 690,
        previewBlobSha256: previewBlob.sha256,
        estimatedInputTokens: 210,
        estimatedCostUsd: 0.002,
        billingMode: "api",
      });
      expect(startedSnap.status).toBe("running");

      const liveRefs = db.collectReferencedBlobHashes();
      expect(liveRefs.has(previewBlob.sha256)).toBe(true);
      expect(liveRefs.has(spillBlob.sha256)).toBe(true);
      expect(liveRefs.has(orphanBlob.sha256)).toBe(false);

      const gcBeforeDelete = await collectUnreferencedBlobs(blobStore, db, {
        dryRun: false,
      });
      expect(gcBeforeDelete.deletedHashes).toEqual([orphanBlob.sha256]);
      expect(await blobStore.has(previewBlob.sha256)).toBe(true);
      expect(await blobStore.has(spillBlob.sha256)).toBe(true);

      // Deleting the session cascades to context_snapshots and frees the blobs for GC.
      expect(db.deleteSession("sess-live-v5")).toBe(true);
      expect(db.getContextSnapshot("turn-live-1")).toBeUndefined();

      const gcAfterDelete = await collectUnreferencedBlobs(blobStore, db, {
        dryRun: false,
      });
      expect(gcAfterDelete.deletedHashes).toContain(previewBlob.sha256);
      expect(gcAfterDelete.deletedHashes).toContain(spillBlob.sha256);
    } finally {
      db.close();
    }
  });

  test("BuiltInAgentRuntime captures turn_start Zone telemetry, preview blob, compaction audit row, and turn_end cached_tokens & cacheHitSavingsUsd", async () => {
    const baseDir = makeTempDir();
    const harnessPaths = resolveHarnessStoragePaths("vault-builtin-snap", {
      KVERIA_DATA_PATH: baseDir,
    });
    const blobStore = createVaultBlobStore({ blobsDir: harnessPaths.blobsDir });
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
    });

    try {
      const revisionManager = createPromptRevisionManager({
        harnessDatabase: harnessDb,
        vaultId: "vault-builtin-snap",
      });
      const baseRev = revisionManager.createApprovedRevision({
        rules: ["Prefer grounded Vault citations.", "Stay concise."],
        rationale: "Baseline policy",
        approvedBy: "reviewer-1",
      });

      const serverUrl = startMockOpenAiServer((_req, bodyText) => {
        const parsed = JSON.parse(bodyText) as {
          readonly messages: ReadonlyArray<{ readonly role: string }>;
        };
        const turnIdx = parsed.messages.length;
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: `Response for message count ${turnIdx}.`,
              },
            },
          ],
          usage: {
            prompt_tokens: 1000,
            completion_tokens: 100,
            total_tokens: 1100,
            prompt_tokens_details: {
              cached_tokens: 600,
            },
          },
        });
      });

      const provider: AgentProviderConfig = {
        id: "cloud-pricing-test",
        kind: "cloud",
        baseUrl: serverUrl,
        model: "gpt-4o-test",
        featureFlags: {
          toolCalling: true,
          structuredJson: false,
          vision: false,
          prefixCacheHint: true,
        },
        pricing: {
          inputUsdPerMillion: 10.0,
          cachedInputUsdPerMillion: 2.5,
          outputUsdPerMillion: 30.0,
        },
      };
      const budgetPolicy: AgentBudgetPolicy = {
        confirmationThresholdUsd: 5.0,
        perTurnUsdCap: 5.0,
        perSessionUsdCap: 20.0,
        maxToolLoopSteps: 4,
        maxOutputTokens: 256,
        dialogueBudgetBytes: 380,
        zone1BudgetBytes: 4096,
        zone2BudgetBytes: 2048,
      };

      const events: AgentStreamEvent[] = [];
      const runtime = createBuiltInAgentRuntime({
        provider,
        budgetPolicy,
        zone1aProtocolRules: ["You are Kveria core assistant."],
        promptRevisionManager: revisionManager,
        harnessDatabase: harnessDb,
        blobStore,
        sessionId: "sess-builtin-snap-1",
        vaultId: "vault-builtin-snap",
        persistUserTurnEarly: true,
        onEvent: (evt) => {
          events.push(evt);
        },
      });

      // Turn 1: fills dialogue without compaction.
      const res1 = await runtime.runTurn({
        question: `Turn 1 prompt: ${"a".repeat(220)}`,
        semiStaticFacts: [{ key: "active_note", value: "notes/plan.md" }],
      });
      expect(res1.contextSnapshotTurnId).toBeDefined();

      // Turn 2: exceeds dialogueBudgetBytes (380B) -> triggers head-truncation compaction.
      const res2 = await runtime.runTurn({
        question: `Turn 2 compaction trigger: ${"b".repeat(220)}`,
        semiStaticFacts: [{ key: "active_note", value: "notes/plan.md" }],
      });
      expect(res2.contextSnapshotTurnId).toBeDefined();

      const turnStartEvents = events.filter(
        (e): e is Extract<AgentStreamEvent, { type: "turn_start" }> =>
          e.type === "turn_start",
      );
      const turnEndEvents = events.filter(
        (e): e is Extract<AgentStreamEvent, { type: "turn_end" }> =>
          e.type === "turn_end",
      );
      expect(turnStartEvents).toHaveLength(2);
      expect(turnEndEvents).toHaveLength(2);
      expect(turnStartEvents[0]?.contextTelemetry?.pinnedRevisionId).toBe(
        baseRev.sha256,
      );
      expect(turnEndEvents[0]?.cachedTokens).toBe(600);
      // Expected actual cost: (400 * 10 + 600 * 2.5 + 100 * 30) / 1e6 = 0.0085
      // Expected cache savings: (600 * (10 - 2.5)) / 1e6 = 0.0045
      expect(turnEndEvents[0]?.actualCostUsd).toBe(0.0085);
      expect(turnEndEvents[0]?.cacheHitSavingsUsd).toBe(0.0045);

      const snapshots = harnessDb.listContextSnapshots("sess-builtin-snap-1");
      expect(snapshots).toHaveLength(2);

      const snap1 = snapshots[0]!;
      expect(snap1.zone1aBytes).toBeGreaterThan(0);
      expect(snap1.zone1bBytes).toBeGreaterThan(0);
      expect(snap1.zone1Bytes).toBe(snap1.zone1aBytes + snap1.zone1bBytes + 1);
      expect(snap1.zone2Bytes).toBeGreaterThan(0);
      expect(snap1.zone3Bytes).toBeGreaterThan(0);
      expect(snap1.zone1BudgetBytes).toBe(4096);
      expect(snap1.zone2BudgetBytes).toBe(2048);
      expect(snap1.zone3BudgetBytes).toBe(380);
      expect(snap1.pinnedRevisionId).toBe(baseRev.sha256);
      expect(snap1.previewBlobSha256).not.toBeNull();
      expect(snap1.status).toBe("completed");
      expect(snap1.inputTokens).toBe(1000);
      expect(snap1.outputTokens).toBe(100);
      expect(snap1.cachedTokens).toBe(600);
      expect(snap1.actualCostUsd).toBe(0.0085);
      expect(snap1.cacheHitSavingsUsd).toBe(0.0045);

      const snap2 = snapshots[1]!;
      expect(snap2.compactionAction).toBe("truncate");
      expect(snap2.bytesBefore).toBeGreaterThan(snap2.bytesAfter);
      expect(snap2.contextRefId).not.toBeNull();

      const compactionLogs = harnessDb.listCompactionLogs(
        "sess-builtin-snap-1",
      );
      expect(compactionLogs).toHaveLength(1);
      expect(compactionLogs[0]?.compactionAction).toBe("truncate");
      expect(compactionLogs[0]?.bytesBefore).toBeGreaterThan(
        compactionLogs[0]!.bytesAfter,
      );

      // Verify server-side redaction formatter strips preview unless redactContent === false.
      const previewText = await blobStore.getText(snap1.previewBlobSha256!);
      const parsedPreview = JSON.parse(previewText) as {
        readonly zone1aText: string;
        readonly zone1bText: string;
        readonly zone2Text: string;
        readonly zone3Text: string;
      };
      const redactedTransport = redactContextSnapshotForTransport(snap1, {
        redactContent: true,
        rawPreview: parsedPreview,
      });
      expect(redactedTransport.contentRedacted).toBe(true);
      expect(redactedTransport.rawPreview).toBeUndefined();

      const unredactedTransport = redactContextSnapshotForTransport(snap1, {
        redactContent: false,
        rawPreview: parsedPreview,
      });
      expect(unredactedTransport.contentRedacted).toBe(false);
      expect(unredactedTransport.rawPreview?.zone3Text).toContain(
        "Turn 1 prompt",
      );
    } finally {
      harnessDb.close();
    }
  });

  test("records Layer-1 ACP context_snapshots with usage_update cachedTokens and cited spans without faking $0.00 for subscription", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const { ipcMain, ipcRenderer, makeWebContents } =
      createStreamingIpcHarness();
    const acpConns: Array<{ close(): void }> = [];

    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T08:00:00.000Z",
      agentRunnerOptions: {
        capabilityPolicy: {
          vaultRead: "allow",
          vaultWrite: "allow",
          processSpawn: "allow",
          networkOutbound: "allow",
        },
        acpStreamFactory: ({ cwd }) => {
          const pairs = createPairedNdJsonStreams();
          const mockApp = agent({ name: "acp-snap-agent" });

          mockApp.onRequest(AGENT_METHODS.initialize, () => ({
            protocolVersion: PROTOCOL_VERSION,
            agentInfo: { name: "acp-snap-agent", version: "1.0.0" },
          }));
          mockApp.onRequest(AGENT_METHODS.session_new, () => ({
            sessionId: "acp-snap-sess-1",
          }));
          mockApp.onRequest(AGENT_METHODS.session_prompt, async (ctx) => {
            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "tool_call",
                toolCallId: "tc-acp-snap-1",
                title: "Write ACP note",
                name: "write_note",
                kind: "edit",
                status: "completed",
                locations: [{ path: join(cwd, "acp-snap-note.md") }],
              },
            });
            writeFileSync(
              join(cwd, "acp-snap-note.md"),
              "# ACP Snapshot Note\n\nIndexed via turn_end reconcile.\n",
              "utf8",
            );
            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "usage_update",
                used: 420,
                size: 200000,
                _meta: {
                  cachedTokens: 310,
                  inputTokens: 350,
                  outputTokens: 70,
                },
              },
            });
            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "ACP snapshot turn completed." },
              },
            });
            return { stopReason: "end_turn" };
          });

          const conn = mockApp.connect(pairs.agentStream);
          acpConns.push(conn);
          return pairs.clientStream;
        },
      },
    });
    const unregister = registerIpcHandlers(ipcMain, host);
    host.attachWebContents(makeWebContents());
    const api = createKveriaPreloadApi(ipcRenderer);

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "dark",
        createQuickstart: false,
      });
      const opened = await api.createVault({
        name: "ACP Snapshot Vault",
        id: "acp-snap-vault",
      });
      const vaultId = opened.manifest.id;

      const started = await api.startAgentRun({
        vaultId,
        sessionId: "sess-acp-snap",
        runtimeKind: "acp",
        question: "Create an ACP snapshot note.",
        acp: {
          adapter: {
            id: "acp-sub-mock",
            displayName: "ACP Subscription Mock",
            command: "mock-acp",
            args: [],
            deployment: "cloud-subscription",
            authMode: "external-subscription",
          },
        },
      });
      await host.agentRunner.waitForRun(started.runId);

      const inspected = await api.inspectContextSession({
        vaultId,
        sessionId: "sess-acp-snap",
      });
      expect(inspected.contentRedacted).toBe(true);
      expect(inspected.snapshots).toHaveLength(1);
      const acpSnap = inspected.snapshots[0]!;
      expect(acpSnap.runtimeKind).toBe("acp");
      expect(acpSnap.adapterId).toBe("acp-sub-mock");
      expect(acpSnap.billingMode).toBe("acp-reported");
      // Honest billing: subscription NEVER fakes $0.00!
      expect(acpSnap.estimatedCostUsd).toBeNull();
      expect(acpSnap.actualCostUsd).toBeNull();
      expect(acpSnap.cachedTokens).toBe(310);
      expect(acpSnap.inputTokens).toBe(350);
      expect(acpSnap.outputTokens).toBe(70);
      expect(
        acpSnap.citedSpans.some((s) => s.title.includes("acp-snap-note.md")),
      ).toBe(true);
    } finally {
      for (const conn of acpConns) {
        conn.close();
      }
      unregister();
      await host.agentRunner.disposeAll();
      host.dispose();
    }
  });

  test("enforces server-side redactContent: true vs false over live Context IPC and validates rollbackPromptRevision confinement", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const secretToken = ["sk", "live", "ipc", "secret9876"].join("-");
    const secretPromptText = `CONFIDENTIAL_CROSS_DOC_TEXT token=${secretToken}`;
    const secretRuleLine = `Always protect secret=${secretToken} from leaks.`;

    const serverUrl = startMockOpenAiServer(() =>
      Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: `Analyzed confidential prompt cleanly.`,
            },
          },
        ],
        usage: {
          prompt_tokens: 240,
          completion_tokens: 30,
          total_tokens: 270,
          prompt_tokens_details: {
            cached_tokens: 120,
          },
        },
      }),
    );

    const { ipcMain, ipcRenderer, makeWebContents } =
      createStreamingIpcHarness();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T08:15:00.000Z",
      agentRunnerOptions: {
        knownSecrets: [secretToken],
        capabilityPolicy: {
          vaultRead: "allow",
          vaultWrite: "allow",
          promptPropose: "allow",
          networkOutbound: "allow",
        },
      },
    });
    const unregister = registerIpcHandlers(ipcMain, host);
    host.attachWebContents(makeWebContents());
    const exposedApi = createKveriaPreloadApi(ipcRenderer);

    try {
      const opened = await exposedApi.createQuickstartVault({
        name: "Context IPC Vault",
      });
      const vaultId = opened.manifest.id;
      const harnessPaths = resolveHarnessStoragePaths(vaultId, env);

      // Seed two approved revisions and one pending proposal in harness.sqlite.
      const seedDb = await openHarnessDatabase({
        filename: harnessPaths.harnessDatabaseFile,
      });
      let rev1Sha = "";
      let rev2Sha = "";
      let pendingRevSha = "";
      try {
        const revMgr = createPromptRevisionManager({
          harnessDatabase: seedDb,
          vaultId,
        });
        const r1 = revMgr.createApprovedRevision({
          rules: ["Rule alpha baseline."],
          rationale: "Initial baseline",
          approvedBy: "human-1",
          activate: true,
        });
        rev1Sha = r1.sha256;
        const r2 = revMgr.createApprovedRevision({
          rules: ["Rule alpha baseline.", secretRuleLine],
          parentRevisionSha256: r1.sha256,
          rationale: `Updated policy containing ${secretToken}`,
          approvedBy: "human-1",
          activate: true,
        });
        rev2Sha = r2.sha256;
        const pending = revMgr.proposeRevision({
          rules: ["Rule alpha baseline.", "Pending unapproved rule."],
          parentRevisionSha256: r2.sha256,
          rationale: "Unapproved proposal",
        });
        pendingRevSha = pending.revision.sha256;
      } finally {
        seedDb.close();
      }

      const started = await exposedApi.startAgentRun({
        vaultId,
        sessionId: "sess-ipc-redact",
        question: secretPromptText,
        provider: {
          id: "local-ctx-test",
          kind: "local",
          baseUrl: serverUrl,
          model: "qwen2.5",
          featureFlags: {
            toolCalling: true,
            structuredJson: false,
            vision: false,
            prefixCacheHint: true,
          },
        },
      });
      await host.agentRunner.waitForRun(started.runId);

      // 1. Default (omitted redactContent -> true) and explicit redactContent: true MUST NOT leak raw prompt or secret!
      const sessionRedacted = await exposedApi.inspectContextSession({
        vaultId,
        sessionId: "sess-ipc-redact",
      });
      expect(sessionRedacted.contentRedacted).toBe(true);
      expect(sessionRedacted.snapshots).toHaveLength(1);
      expect(sessionRedacted.promptRevisions.length).toBeGreaterThanOrEqual(3);
      const serializedSessionRedacted = JSON.stringify(sessionRedacted);
      expect(serializedSessionRedacted).not.toContain(
        "CONFIDENTIAL_CROSS_DOC_TEXT",
      );
      expect(serializedSessionRedacted).not.toContain(secretToken);
      expect(serializedSessionRedacted).not.toContain("Rule alpha baseline.");
      expect(
        sessionRedacted.promptRevisions.every((r) =>
          r.rules.every((line) => line === "[REDACTED]"),
        ),
      ).toBe(true);

      const turnId = sessionRedacted.snapshots[0]!.turnId;
      const snapRedacted = await exposedApi.inspectContextSnapshot({
        vaultId,
        turnId,
        redactContent: true,
      });
      expect(snapRedacted.contentRedacted).toBe(true);
      expect(snapRedacted.snapshot.rawPreview).toBeUndefined();
      const serializedSnapRedacted = JSON.stringify(snapRedacted);
      expect(serializedSnapRedacted).not.toContain(
        "CONFIDENTIAL_CROSS_DOC_TEXT",
      );
      expect(serializedSnapRedacted).not.toContain(secretToken);

      // 2. Explicit redactContent: false reveals prompt preview & rules, while STILL scrubbing K-10 secrets!
      const sessionUnredacted = await exposedApi.inspectContextSession({
        vaultId,
        sessionId: "sess-ipc-redact",
        redactContent: false,
      });
      expect(sessionUnredacted.contentRedacted).toBe(false);
      expect(JSON.stringify(sessionUnredacted)).toContain(
        "Rule alpha baseline.",
      );
      expect(JSON.stringify(sessionUnredacted)).not.toContain(secretToken);

      const snapUnredacted = await exposedApi.inspectContextSnapshot({
        vaultId,
        turnId,
        redactContent: false,
      });
      expect(snapUnredacted.contentRedacted).toBe(false);
      expect(snapUnredacted.snapshot.rawPreview).toBeDefined();
      expect(snapUnredacted.snapshot.rawPreview?.zone3Text).toContain(
        "CONFIDENTIAL_CROSS_DOC_TEXT",
      );
      expect(snapUnredacted.snapshot.rawPreview?.zone3Text).toContain(
        "[REDACTED]",
      );
      expect(JSON.stringify(snapUnredacted)).not.toContain(secretToken);

      // 3. Rollback round-trip & fail-closed guards.
      const rollbackRes = await exposedApi.rollbackPromptRevision({
        vaultId,
        revisionId: rev1Sha,
        sessionId: "sess-ipc-redact",
        reason: "Restore baseline policy",
      });
      expect(rollbackRes.revisionId).toBe(rev1Sha);
      expect(rollbackRes.activeRevisionSha256).toBe(rev1Sha);
      expect(rollbackRes.appliedImmediately).toBe(true);

      const afterRollback = await exposedApi.inspectContextSession({
        vaultId,
        sessionId: "sess-ipc-redact",
      });
      expect(afterRollback.activePromptRevisionSha256).toBe(rev1Sha);
      expect(afterRollback.pinnedPromptRevisionSha256).toBe(rev1Sha);

      // Fail closed on unapproved revision, unknown revision, invalid SHA-256, and cross-vault access!
      await expectProtocolError(
        exposedApi.rollbackPromptRevision({
          vaultId,
          revisionId: pendingRevSha,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        exposedApi.rollbackPromptRevision({
          vaultId,
          revisionId: "a".repeat(64),
        }),
        "FILE_NOT_FOUND",
      );
      await expectProtocolError(
        exposedApi.rollbackPromptRevision({
          vaultId,
          revisionId: "not-a-sha256",
        }),
        "INVALID_IDENTIFIER",
      );
      await expectProtocolError(
        exposedApi.rollbackPromptRevision({
          vaultId: "other-vault",
          revisionId: rev2Sha,
        }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        exposedApi.inspectContextSession({
          vaultId: "other-vault",
          sessionId: "sess-ipc-redact",
        }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        exposedApi.inspectContextSnapshot({
          vaultId: "other-vault",
          turnId,
        }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        exposedApi.inspectContextSnapshot({
          vaultId,
          turnId: "../invalid-turn",
        }),
        "INVALID_IDENTIFIER",
      );
    } finally {
      unregister();
      await host.agentRunner.disposeAll();
      host.dispose();
    }
  });
});
