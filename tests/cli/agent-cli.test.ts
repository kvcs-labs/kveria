import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { type AcpRegistryEntry } from "@kveria/agent";
import {
  resolveHarnessStoragePaths,
  resolveVaultStoragePaths,
  type EnvMap,
} from "@kveria/core";
import {
  createEpisodicMemoryStore,
  openHarnessDatabase,
  openKvcsVaultLedger,
  openVaultDatabase,
  type SourceSpan,
} from "@kveria/storage";
import {
  AGENT_METHODS,
  CLIENT_METHODS,
  PROTOCOL_VERSION,
  agent,
  ndJsonStream,
  type Stream,
} from "../../packages/agent/node_modules/@agentclientprotocol/sdk/dist/v1/stable/acp.js";
import { createAgentSessionRunner } from "../../apps/desktop/electron/agent-session-runner.ts";
import {
  loadValidatedVaultManifestWithPath,
  runCli,
  runCliAsync,
  type AskCliJsonReport,
} from "../../packages/cli/src/index.ts";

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

function makeTempDir(prefix = "kveria-agent-cli-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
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
    KVERIA_VAULT_PATH: join(baseDir, "kveria-vaults"),
    KVERIA_DATA_PATH: join(baseDir, "kveria-data"),
    KVERIA_STATE_PATH: join(baseDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(baseDir, "kveria-cache"),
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

function createReadableLines(lines: readonly string[]): PassThrough {
  const stream = new PassThrough();
  for (const line of lines) {
    stream.write(`${line}\n`);
  }
  stream.end();
  return stream;
}

describe("@kveria/cli kveria ask & kveria chat (KVR-0062)", () => {
  test("runCli documents ask/chat in --help and rejects them in synchronous mode", () => {
    const help = runCli(["--help"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("kveria ask");
    expect(help.stdout).toContain("kveria chat");

    const syncAsk = runCli(["ask", "demo", "hello"]);
    expect(syncAsk.exitCode).toBe(1);
    expect(syncAsk.stderr).toContain("asynchronous");

    const syncChat = runCli(["chat", "demo"]);
    expect(syncChat.exitCode).toBe(1);
    expect(syncChat.stderr).toContain("asynchronous");
  });

  test("kveria ask executes grounded turns with read-only Vault tools, K-5 citations, harness.sqlite persistence, and --json output", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);

    const createRes = await runCliAsync(
      ["vault", "create", "Agent Ask Vault", "--id", "ask-vault", "--json"],
      env,
    );
    expect(createRes.exitCode).toBe(0);

    const noteContent =
      "Kveria QCCE grounds every research claim with SHA-256 K-5 spans.\n";
    const noteRes = await runCliAsync(
      [
        "vault",
        "create-note",
        "ask-vault",
        "grounding.md",
        "--content",
        noteContent,
        "--json",
      ],
      env,
    );
    expect(noteRes.exitCode).toBe(0);

    const reconcileRes = await runCliAsync(
      ["vault", "reconcile", "ask-vault", "--json"],
      env,
    );
    expect(reconcileRes.exitCode).toBe(0);
    const reconcileJson = JSON.parse(reconcileRes.stdout) as {
      readonly changes: readonly { readonly docId: string }[];
    };
    const docId = reconcileJson.changes[0]!.docId;

    // Seed a real KVCS L1 assertion with K-5 span so citations resolve end-to-end.
    const vaultPaths = resolveVaultStoragePaths("ask-vault", env);
    const vaultDb = await openVaultDatabase({
      filename: vaultPaths.databaseFile,
    });
    const ledger = await openKvcsVaultLedger({
      repoId: "ask-vault",
      database: vaultDb,
    });
    try {
      const span: SourceSpan = {
        ...ledger.core.spanForSubstring({
          docId,
          blockId: `${docId}#0`,
          text: noteContent,
          needle: "Kveria QCCE",
        }),
      };
      ledger.appendCommit({
        commitId: "c:ask-1",
        revealOrdinal: 1,
        ops: [
          {
            op_id: "op-ent-qcce",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:qcce",
            payload: { entity_type: "engine" },
            evidence: span,
          },
          {
            op_id: "op-name-qcce",
            op_kind: "ADD_NAME",
            scope_id: "scope:main",
            target_id: "name:qcce",
            payload: {
              name_id: "name:qcce",
              entity_id: "ent:qcce",
              display_text: "Kveria QCCE",
              name_kind: "canonical",
            },
            evidence: span,
          },
          {
            op_id: "op-asrt-qcce",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:qcce-k5",
            payload: {
              subject_id: "ent:qcce",
              predicate: "enforces",
              object_ref: "ent:k5-spans",
              epistemic_status: "asserted",
              effective_from: "2026-12-01",
            },
            evidence: span,
          },
        ],
      });
    } finally {
      ledger.close();
      vaultDb.close();
    }

    let step = 0;
    const serverUrl = startMockOpenAiServer(() => {
      step += 1;
      if (step === 1) {
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                content: "<think>EPHEMERAL_ASK_THINKING</think>",
                tool_calls: [
                  {
                    id: "call_search",
                    type: "function",
                    function: {
                      name: "vault_search",
                      arguments: JSON.stringify({ query: "Kveria QCCE" }),
                    },
                  },
                  {
                    id: "call_read",
                    type: "function",
                    function: {
                      name: "vault_read_note",
                      arguments: JSON.stringify({
                        relativePath: "grounding.md",
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: {
            prompt_tokens: 120,
            completion_tokens: 30,
            total_tokens: 150,
          },
        });
      }
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content:
                "Kveria QCCE enforces SHA-256 K-5 spans across every grounded note.",
            },
          },
        ],
        usage: { prompt_tokens: 180, completion_tokens: 24, total_tokens: 204 },
      });
    });

    const askRes = await runCliAsync(
      [
        "ask",
        "ask-vault",
        "Kveria QCCE",
        "--session",
        "sess-ask-1",
        "--base-url",
        serverUrl,
        "--model",
        "local-qwen",
        "--json",
      ],
      env,
    );
    expect(askRes.exitCode).toBe(0);
    expect(askRes.stderr).toBe("");
    const report = JSON.parse(askRes.stdout) as AskCliJsonReport;
    expect(report.ok).toBe(true);
    expect(report.vaultId).toBe("ask-vault");
    expect(report.sessionId).toBe("sess-ask-1");
    expect(report.answer).toContain("Kveria QCCE enforces SHA-256 K-5 spans");
    expect(report.answer).not.toContain("EPHEMERAL_ASK_THINKING");
    expect(report.billingMode).toBe("local-free");
    expect(report.toolCalls?.map((t) => t.name)).toEqual([
      "vault_search",
      "vault_read_note",
    ]);
    expect(report.citations.length).toBeGreaterThanOrEqual(1);
    expect(report.citations[0]?.quote).toContain("Kveria QCCE");
    expect(report.citations[0]?.quoteSha256).toMatch(/^[0-9a-f]{64}$/);

    // Verify harness.sqlite rows (sessions, turns, context_snapshots).
    const harnessPaths = resolveHarnessStoragePaths("ask-vault", env);
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
      readonly: true,
    });
    try {
      const sess = harnessDb.getSession("sess-ask-1");
      expect(sess).toBeDefined();
      expect(sess?.vaultId).toBe("ask-vault");
      const turns = harnessDb.getSessionLineage("sess-ask-1");
      expect(turns.length).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(turns)).not.toContain("EPHEMERAL_ASK_THINKING");
      const snaps = harnessDb.listContextSnapshots("sess-ask-1");
      expect(snaps.length).toBe(1);
      expect(snaps[0]?.status).toBe("completed");
    } finally {
      harnessDb.close();
    }
  });

  test("kveria ask fails closed on vault_write_note without --approve-writes and succeeds with --approve-writes", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);

    await runCliAsync(
      ["vault", "create", "Approval Vault", "--id", "approval-vault", "--json"],
      env,
    );

    let phase = 0;
    const serverUrl = startMockOpenAiServer(() => {
      phase += 1;
      if (phase % 2 === 1) {
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                content: null,
                tool_calls: [
                  {
                    id: `call_write_${phase}`,
                    type: "function",
                    function: {
                      name: "vault_write_note",
                      arguments: JSON.stringify({
                        relativePath: "created-by-cli.md",
                        content: "# Created via CLI\n",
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
            message: { content: "Write attempt finished." },
          },
        ],
      });
    });

    // 1. Without --approve-writes or --yes: must fail closed and NOT write file.
    const deniedRes = await runCliAsync(
      [
        "ask",
        "approval-vault",
        "Write a note",
        "--session",
        "sess-deny",
        "--base-url",
        serverUrl,
        "--model",
        "local-qwen",
        "--json",
      ],
      env,
    );
    expect(deniedRes.exitCode).toBe(1);
    const deniedJson = JSON.parse(deniedRes.stdout) as AskCliJsonReport;
    expect(deniedJson.ok).toBe(false);
    expect(deniedJson.error?.code).toBe("AGENT_APPROVAL_REQUIRED");
    expect(deniedJson.deniedApprovals?.[0]?.capability).toBe("vault:write");

    const targetNote = join(
      env.KVERIA_VAULT_PATH!,
      "approval-vault",
      "notes",
      "created-by-cli.md",
    );
    expect(existsSync(targetNote)).toBe(false);

    const harnessPaths = resolveHarnessStoragePaths("approval-vault", env);
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
      readonly: true,
    });
    try {
      const episodic = createEpisodicMemoryStore(harnessDb, {
        redactOnQuery: true,
      });
      const decisions = episodic.listDecisions({ sessionId: "sess-deny" });
      expect(decisions.some((d) => d.status === "rejected")).toBe(true);
    } finally {
      harnessDb.close();
    }

    // 2. With --approve-writes: succeeds and writes note inside Managed Vault Home.
    const allowedRes = await runCliAsync(
      [
        "ask",
        "approval-vault",
        "Write a note",
        "--session",
        "sess-allow",
        "--base-url",
        serverUrl,
        "--model",
        "local-qwen",
        "--approve-writes",
        "--json",
      ],
      env,
    );
    expect(allowedRes.exitCode).toBe(0);
    const allowedJson = JSON.parse(allowedRes.stdout) as AskCliJsonReport;
    expect(allowedJson.ok).toBe(true);
    expect(existsSync(targetNote)).toBe(true);
    expect(readFileSync(targetNote, "utf8")).toBe("# Created via CLI\n");
  });

  test("kveria ask enforces --air-gapped lockout on cloud endpoints and supports ACP runtime", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);

    await runCliAsync(
      ["vault", "create", "Policy Vault", "--id", "policy-vault", "--json"],
      env,
    );

    // 1. Air-gapped blocks non-local cloud URL upfront.
    let fetchCalled = false;
    const airGapRes = await runCliAsync(
      [
        "ask",
        "policy-vault",
        "Should be blocked",
        "--base-url",
        "https://cloud-api/v1",
        "--model",
        "gpt-test",
        "--air-gapped",
        "--json",
      ],
      env,
      baseDir,
      {
        fetchFn: () => {
          fetchCalled = true;
          return Promise.resolve(Response.json({}));
        },
      },
    );
    expect(airGapRes.exitCode).toBe(1);
    expect(fetchCalled).toBe(false);
    const airGapJson = JSON.parse(airGapRes.stdout) as AskCliJsonReport;
    expect(airGapJson.ok).toBe(false);
    expect(airGapJson.error?.code).toBe("AIR_GAP_BLOCKED");

    // 2. ACP runtime executes via mock ACP stream and persists into harness.sqlite.
    const mockAdapter: AcpRegistryEntry = {
      id: "mock-local-acp",
      displayName: "Mock Local ACP",
      command: "mock-acp-bin",
      args: [],
      deployment: "local-only",
      authMode: "none",
      official: false,
      description: "Test ACP adapter",
    };

    const acpRes = await runCliAsync(
      [
        "ask",
        "policy-vault",
        "Summarize via ACP",
        "--session",
        "sess-cli-acp",
        "--runtime",
        "acp",
        "--adapter",
        "mock-local-acp",
        "--yes",
        "--json",
      ],
      env,
      baseDir,
      {
        acpRegistry: [mockAdapter],
        acpStreamFactory: () => {
          const { clientStream, agentStream } = createPairedNdJsonStreams();
          const mockApp = agent({ name: "mock-local-acp" });

          mockApp.onRequest(AGENT_METHODS.initialize, () => ({
            protocolVersion: PROTOCOL_VERSION,
            agentInfo: { name: "mock-local-acp", version: "1.0.0" },
          }));

          mockApp.onRequest(AGENT_METHODS.session_new, () => ({
            sessionId: "acp-sess-1",
          }));

          mockApp.onRequest(AGENT_METHODS.session_prompt, async (ctx) => {
            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "agent_message_chunk",
                content: {
                  type: "text",
                  text: "ACP grounded response from CLI.",
                },
              },
            });
            return { stopReason: "end_turn" };
          });

          mockApp.onNotification(AGENT_METHODS.session_cancel, () => {});
          mockApp.connect(agentStream);
          return clientStream;
        },
      },
    );
    expect(acpRes.exitCode).toBe(0);
    const acpJson = JSON.parse(acpRes.stdout) as AskCliJsonReport;
    expect(acpJson.ok).toBe(true);
    expect(acpJson.runtimeKind).toBe("acp");
    expect(acpJson.answer).toBe("ACP grounded response from CLI.");
    expect(acpJson.billingMode).toBe("local-free");

    const harnessPaths = resolveHarnessStoragePaths("policy-vault", env);
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
      readonly: true,
    });
    try {
      const sess = harnessDb.getSession("sess-cli-acp");
      expect(sess?.runtimeKind).toBe("acp");
      const snaps = harnessDb.listContextSnapshots("sess-cli-acp");
      expect(snaps.length).toBe(1);
      expect(snaps[0]?.runtimeKind).toBe("acp");
    } finally {
      harnessDb.close();
    }
  });

  test("kveria chat executes piped REPL slash commands, natural-language turns, and shares harness.sqlite with Desktop runner", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);

    await runCliAsync(
      ["vault", "create", "Chat REPL Vault", "--id", "chat-vault", "--json"],
      env,
    );

    // Seed a declarative SKILL.md inside the Vault for `/skills list`.
    const skillDir = join(
      env.KVERIA_VAULT_PATH!,
      "chat-vault",
      ".kveria",
      "skills",
      "vault-audit",
    );
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(
      join(skillDir, "SKILL.md"),
      [
        "---",
        "name: vault-audit",
        "description: Audit vault citations and K-5 spans.",
        "triggers:",
        "  - audit",
        "---",
        "Always check K-5 quote hashes.",
      ].join("\n"),
      "utf8",
    );

    const serverUrl = startMockOpenAiServer(() =>
      Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content:
                "<think>CHAT_EPHEMERAL_THOUGHT</think>REPL grounded answer.",
            },
          },
        ],
        usage: { prompt_tokens: 90, completion_tokens: 18, total_tokens: 108 },
      }),
    );

    const pipedStdin = createReadableLines([
      "/session list",
      '/goal set "Audit REPL" --item "Check sessions" --max-turns 4',
      "/compact",
      "/skills list",
      "/mcp status",
      "Hello from piped kveria chat",
      '/fork --title "Branch from CLI"',
      "/rewind 0",
      "/exit",
    ]);

    const chatRes = await runCliAsync(
      [
        "chat",
        "chat-vault",
        "--session",
        "sess-repl-main",
        "--base-url",
        serverUrl,
        "--model",
        "local-qwen",
      ],
      env,
      baseDir,
      {
        stdin: pipedStdin,
        isTty: false,
      },
    );

    expect(chatRes.exitCode).toBe(0);
    expect(chatRes.stderr).not.toContain("CHAT_EPHEMERAL_THOUGHT");
    expect(chatRes.stdout).toContain("sess-repl-main");
    expect(chatRes.stdout).toContain(
      "Set active goal for session 'sess-repl-main'",
    );
    expect(chatRes.stdout).toContain("Zone bytes for 'sess-repl-main'");
    expect(chatRes.stdout).toContain("vault-audit");
    expect(chatRes.stdout).toContain("MCP status:");
    expect(chatRes.stdout).toContain("REPL grounded answer.");
    expect(chatRes.stdout).toContain("Forked session 'sess-repl-main'");
    expect(chatRes.stdout).toContain("Rewound dialogue context");
    expect(chatRes.stdout).toContain("Goodbye.");

    // Verify Desktop's createAgentSessionRunner reads the exact same harness.sqlite!
    const loadedVault = loadValidatedVaultManifestWithPath("chat-vault", env);
    const desktopRunner = createAgentSessionRunner({
      env,
      getActiveVault: () => ({
        manifest: loadedVault.manifest,
        manifestPath: loadedVault.manifestPath,
      }),
    });
    try {
      const sessions = await desktopRunner.listSessions({
        vaultId: "chat-vault",
      });
      expect(sessions.sessions.some((s) => s.id === "sess-repl-main")).toBe(
        true,
      );
      const forked = sessions.sessions.find(
        (s) => s.forkedFromSessionId === "sess-repl-main",
      );
      expect(forked).toBeDefined();
      expect(forked?.title).toBe("Branch from CLI");
      expect(forked?.headTurnId).toBeNull(); // rewound to 0

      const history = await desktopRunner.getSessionHistory({
        vaultId: "chat-vault",
        sessionId: "sess-repl-main",
      });
      expect(history.turns.length).toBe(2);
      expect(JSON.stringify(history.turns)).not.toContain(
        "CHAT_EPHEMERAL_THOUGHT",
      );
    } finally {
      await desktopRunner.disposeAll();
    }
  });

  test("kveria ask supports slash commands and interactive [y/N/session] approval prompts", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);

    await runCliAsync(
      [
        "vault",
        "create",
        "Interactive Vault",
        "--id",
        "interactive-vault",
        "--json",
      ],
      env,
    );

    let step = 0;
    const serverUrl = startMockOpenAiServer(() => {
      step += 1;
      if (step === 1) {
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                content: "<think>HIDDEN_THINKING</think>",
                tool_calls: [
                  {
                    id: "call_w",
                    type: "function",
                    function: {
                      name: "vault_write_note",
                      arguments: JSON.stringify({
                        relativePath: "interactive-note.md",
                        content: "# Approved interactively\n",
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
            message: { content: "Interactive approval completed." },
          },
        ],
      });
    });

    const prompts: string[] = [];
    const interactiveRes = await runCliAsync(
      [
        "ask",
        "interactive-vault",
        "Create interactive-note.md",
        "--session",
        "sess-int-1",
        "--base-url",
        serverUrl,
        "--model",
        "local-qwen",
      ],
      env,
      baseDir,
      {
        isTty: true,
        promptConfirm: (promptText) => {
          prompts.push(promptText);
          return "y";
        },
      },
    );

    expect(interactiveRes.exitCode).toBe(0);
    expect(prompts.length).toBe(1);
    expect(prompts[0]).toContain("vault:write");
    expect(interactiveRes.stdout).toContain("Interactive approval completed.");
    expect(interactiveRes.stderr).not.toContain("HIDDEN_THINKING");
    expect(
      readFileSync(
        join(
          env.KVERIA_VAULT_PATH!,
          "interactive-vault",
          "notes",
          "interactive-note.md",
        ),
        "utf8",
      ),
    ).toBe("# Approved interactively\n");

    const slashRes = await runCliAsync(
      ["ask", "interactive-vault", "/session list", "--json"],
      env,
    );
    expect(slashRes.exitCode).toBe(0);
    const slashJson = JSON.parse(slashRes.stdout) as {
      readonly ok: boolean;
      readonly outcome: {
        readonly ok: boolean;
        readonly result: {
          readonly sessions: readonly {
            readonly session: { readonly id: string };
          }[];
        };
      };
    };
    expect(slashJson.ok).toBe(true);
    expect(
      slashJson.outcome.result.sessions.some(
        (item) => item.session.id === "sess-int-1",
      ),
    ).toBe(true);

    const badSlash = await runCliAsync(
      ["ask", "interactive-vault", "/fork --bogus-flag", "--json"],
      env,
    );
    expect(badSlash.exitCode).toBe(1);
    const badJson = JSON.parse(badSlash.stdout) as {
      readonly ok: boolean;
      readonly error: { readonly code: string };
    };
    expect(badJson.ok).toBe(false);
    expect(badJson.error.code).toBe("UNKNOWN_FLAG");
  });

  test("7. validates URL userinfo, blank --session, fail-fast chat overrides, isolated external_fetch, and ACP touchedPaths redaction", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const created = await runCliAsync(
      ["vault", "create", "hardening-vault"],
      env,
    );
    expect(created.exitCode).toBe(0);

    // 1) Reject embedded userinfo in --base-url cleanly.
    const userinfoRes = await runCliAsync(
      [
        "ask",
        "hardening-vault",
        "hello",
        "--base-url",
        "https://user:secret@example.com/v1",
        "--model",
        "m",
        "--json",
      ],
      env,
    );
    expect(userinfoRes.exitCode).toBe(1);
    expect(userinfoRes.stdout).toContain("userinfo");

    // 2) Reject whitespace-only --session in both ask and chat.
    const blankAskSession = await runCliAsync(
      ["ask", "hardening-vault", "hi", "--session", "   ", "--json"],
      env,
    );
    expect(blankAskSession.exitCode).toBe(1);

    const blankChatSession = await runCliAsync(
      ["chat", "hardening-vault", "--session", "   "],
      env,
    );
    expect(blankChatSession.exitCode).toBe(1);
    expect(blankChatSession.stderr).toContain("non-empty session identifier");

    // 3) kveria chat fails fast when explicit --provider or --air-gapped cloud --base-url fails validation.
    const chatAirGap = await runCliAsync(
      [
        "chat",
        "hardening-vault",
        "--air-gapped",
        "--base-url",
        "https://cloud-api/v1",
        "--model",
        "gpt-4o",
      ],
      env,
    );
    expect(chatAirGap.exitCode).toBe(1);
    expect(chatAirGap.stderr).toContain("AIR_GAP_BLOCKED");

    const chatMissingExplicitProvider = await runCliAsync(
      ["chat", "hardening-vault", "--provider", "nonexistent-provider"],
      env,
    );
    expect(chatMissingExplicitProvider.exitCode).toBe(1);

    // 4) external_fetch never inherits the LLM provider's Bearer-authenticated fetchFn.
    const seenUrls: string[] = [];
    const fetchMock = ((input: RequestInfo | URL, init?: RequestInit) => {
      seenUrls.push(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      const bodyStr = typeof init?.body === "string" ? init.body : "";
      const parsed = JSON.parse(bodyStr) as {
        readonly messages?: readonly { readonly role: string }[];
      };
      const hasToolMsg =
        parsed.messages?.some((m) => m.role === "tool") === true;
      if (!hasToolMsg) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: "",
                    tool_calls: [
                      {
                        id: "call-ext-1",
                        type: "function",
                        function: {
                          name: "external_fetch",
                          arguments: JSON.stringify({
                            url: "http://127.0.0.1:41999/v1/echo",
                            method: "GET",
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "External fetch guarded." } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }) as typeof fetch;

    const extAsk = await runCliAsync(
      [
        "ask",
        "hardening-vault",
        "Call external_fetch cleanly",
        "--base-url",
        "http://127.0.0.1:41999/v1",
        "--model",
        "local-model",
        "--yes",
        "--json",
      ],
      { ...env, OPENAI_API_KEY: "sk-cli-bearer-secret-999" },
      process.cwd(),
      { fetchFn: fetchMock },
    );
    expect(extAsk.exitCode).toBe(0);
    // LLM chat/completions calls used fetchMock, while external_fetch never called the Bearer-wrapped fetchFn.
    expect(seenUrls.every((u) => u.endsWith("/chat/completions"))).toBe(true);
    expect(seenUrls.some((u) => u.includes("/echo"))).toBe(false);
    const extReport = JSON.parse(extAsk.stdout) as {
      readonly ok: boolean;
      readonly answer: string;
      readonly toolCalls: readonly {
        readonly name: string;
        readonly status: string;
      }[];
    };
    expect(extReport.ok).toBe(true);
    expect(extReport.toolCalls[0]?.name).toBe("external_fetch");
    expect(extReport.toolCalls[0]?.status).toBe("error");

    // 5) ACP touchedPaths scrub knownSecrets / K-10 hygiene.
    const mockAdapter: AcpRegistryEntry = {
      id: "mock-k10-acp",
      displayName: "Mock K10 ACP",
      command: "mock-k10-acp",
      args: [],
      deployment: "local-only",
      authMode: "none",
      official: false,
      description: "Test K10 ACP adapter",
    };
    const acpRes = await runCliAsync(
      [
        "ask",
        "hardening-vault",
        "Run ACP tool",
        "--runtime",
        "acp",
        "--adapter",
        "mock-k10-acp",
        "--yes",
        "--json",
      ],
      { ...env, OPENAI_API_KEY: "sk-acp-leak-7777" },
      baseDir,
      {
        acpRegistry: [mockAdapter],
        acpStreamFactory: () => {
          const { clientStream, agentStream } = createPairedNdJsonStreams();
          const mockApp = agent({ name: "mock-k10-acp" });
          mockApp.onRequest(AGENT_METHODS.initialize, () => ({
            protocolVersion: PROTOCOL_VERSION,
            agentInfo: { name: "mock-k10-acp", version: "1.0.0" },
          }));
          mockApp.onRequest(AGENT_METHODS.session_new, () => ({
            sessionId: "acp-k10-1",
          }));
          mockApp.onRequest(AGENT_METHODS.session_prompt, async (ctx) => {
            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "tool_call_update",
                toolCallId: "tc-1",
                status: "completed",
                locations: [{ path: "notes/secret-sk-acp-leak-7777.md" }],
              },
            });
            await ctx.client.notify(CLIENT_METHODS.session_update, {
              sessionId: ctx.params.sessionId,
              update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "Done cleanly." },
              },
            });
            return { stopReason: "end_turn" };
          });
          mockApp.connect(agentStream);
          return clientStream;
        },
      },
    );
    expect(acpRes.exitCode).toBe(0);
    expect(acpRes.stdout).not.toContain("sk-acp-leak-7777");
  });
});
