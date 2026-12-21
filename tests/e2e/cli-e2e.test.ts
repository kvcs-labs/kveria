import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  resolveHarnessStoragePaths,
  resolveKveriaPaths,
  resolveVaultStoragePaths,
  type EnvMap,
} from "@kveria/core";
import {
  openKvcsVaultLedger,
  openVaultDatabase,
  type SourceSpan,
} from "@kveria/storage";
import { type KvpkgManifestData } from "@kveria/plugin-host";

const CLI_ENTRY = resolve(import.meta.dir, "../../packages/cli/src/index.ts");
const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-cli-e2e-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

interface IsolatedCliEnv {
  readonly rootDir: string;
  readonly configDir: string;
  readonly dataDir: string;
  readonly stateDir: string;
  readonly cacheDir: string;
  readonly vaultsDir: string;
  readonly notesDir: string;
  readonly env: EnvMap;
  readonly spawnEnv: Record<string, string>;
}

function createIsolatedCliEnv(vaultId: string): IsolatedCliEnv {
  const rootDir = makeTempDir();
  const configDir = join(rootDir, "config");
  const dataDir = join(rootDir, "data");
  const stateDir = join(rootDir, "state");
  const cacheDir = join(rootDir, "cache");
  const vaultsDir = join(rootDir, "vaults");
  const notesDir = join(vaultsDir, vaultId, "notes");

  mkdirSync(configDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(notesDir, { recursive: true });

  const env: EnvMap = {
    HOME: rootDir,
    XDG_CONFIG_HOME: configDir,
    XDG_DATA_HOME: dataDir,
    XDG_STATE_HOME: stateDir,
    XDG_CACHE_HOME: cacheDir,
    KVERIA_CONFIG_PATH: configDir,
    KVERIA_DATA_PATH: dataDir,
    KVERIA_STATE_PATH: stateDir,
    KVERIA_CACHE_PATH: cacheDir,
    KVERIA_VAULT_PATH: vaultsDir,
  };

  const spawnEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) {
      spawnEnv[key] = value;
    }
  }
  if (process.env.PATH !== undefined) {
    spawnEnv.PATH = process.env.PATH;
  }

  return {
    rootDir,
    configDir,
    dataDir,
    stateDir,
    cacheDir,
    vaultsDir,
    notesDir,
    env,
    spawnEnv,
  };
}

function writeVaultManifest(vaultsDir: string, vaultId: string): string {
  const manifestPath = join(vaultsDir, `${vaultId}.vault.jsonc`);
  const content = [
    "{",
    '  "schemaVersion": 1,',
    `  "id": "${vaultId}",`,
    `  "name": "E2E Vault ${vaultId}",`,
    '  "createdAt": "2026-12-09T00:00:00.000Z",',
    '  "relocationHint": "prompt",',
    '  "sources": [',
    "    {",
    '      "id": "primary",',
    '      "label": "Primary Notes",',
    `      "rootUri": "$KVERIA_VAULT_PATH/${vaultId}/notes",`,
    '      "includeGlobs": ["**/*.md", "**/*.txt"],',
    '      "excludeGlobs": ["**/.git/**"]',
    "    }",
    "  ]",
    "}",
  ].join("\n");
  writeFileSync(manifestPath, content, "utf8");
  return manifestPath;
}

function runLiveCli(
  args: readonly string[],
  spawnEnv: Record<string, string>,
  cwd: string,
): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  const proc = Bun.spawnSync(["bun", CLI_ENTRY, ...args], {
    cwd,
    env: spawnEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: proc.exitCode ?? 1,
    stdout: new TextDecoder().decode(proc.stdout),
    stderr: new TextDecoder().decode(proc.stderr),
  };
}

async function runLiveCliAsync(
  args: readonly string[],
  spawnEnv: Record<string, string>,
  cwd: string,
  stdinText?: string,
): Promise<{
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}> {
  const proc = Bun.spawn(["bun", CLI_ENTRY, ...args], {
    cwd,
    env: spawnEnv,
    stdin: stdinText !== undefined ? Buffer.from(stdinText, "utf8") : undefined,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("@kveria/cli Subprocess E2E", () => {
  test("vault reconcile detects additions and tracks file renames/moves at $0 LLM cost", async () => {
    const { rootDir, vaultsDir, notesDir, env, spawnEnv } =
      createIsolatedCliEnv("reconcile-e2e");
    writeVaultManifest(vaultsDir, "reconcile-e2e");

    const inboxDir = join(notesDir, "inbox");
    const archiveDir = join(notesDir, "archive");
    mkdirSync(inboxDir, { recursive: true });
    mkdirSync(archiveDir, { recursive: true });

    const notePath = join(inboxDir, "grounding.md");
    writeFileSync(
      notePath,
      "# Grounding\nKveria tracks file moves via content hashes at zero LLM cost.\n",
      "utf8",
    );

    const addRes = runLiveCli(
      ["vault", "reconcile", "reconcile-e2e", "--json"],
      spawnEnv,
      rootDir,
    );
    expect(addRes.exitCode).toBe(0);
    expect(addRes.stderr).toBe("");
    const addPayload = JSON.parse(addRes.stdout) as {
      readonly vaultId: string;
      readonly changes: readonly {
        readonly action: string;
        readonly docId: string;
      }[];
      readonly summary: {
        readonly addedCount: number;
        readonly kvcsCommitsAppended: number;
      };
    };
    expect(addPayload.vaultId).toBe("reconcile-e2e");
    expect(addPayload.summary.addedCount).toBe(1);
    expect(addPayload.summary.kvcsCommitsAppended).toBe(1);
    const trackedDocId = addPayload.changes[0]!.docId;

    const movedPath = join(archiveDir, "grounding-moved.md");
    renameSync(notePath, movedPath);

    const moveRes = runLiveCli(
      ["vault", "reconcile", "reconcile-e2e", "--json"],
      spawnEnv,
      rootDir,
    );
    expect(moveRes.exitCode).toBe(0);
    const movePayload = JSON.parse(moveRes.stdout) as {
      readonly changes: readonly {
        readonly action: string;
        readonly docId: string;
        readonly relativePath: string;
      }[];
      readonly summary: {
        readonly relocatedCount: number;
        readonly llmCallsSavedByRelocation: number;
      };
    };
    expect(movePayload.summary.relocatedCount).toBe(1);
    expect(movePayload.summary.llmCallsSavedByRelocation).toBe(1);
    expect(movePayload.changes[0]?.docId).toBe(trackedDocId);
    expect(movePayload.changes[0]?.relativePath).toBe(
      "archive/grounding-moved.md",
    );

    const storagePaths = resolveVaultStoragePaths("reconcile-e2e", env);
    const db = await openVaultDatabase({
      filename: storagePaths.databaseFile,
      readonly: true,
    });
    try {
      const locator = db.getLocatorByDocId(trackedDocId);
      expect(locator?.relativePath).toBe("archive/grounding-moved.md");
      expect(locator?.status).toBe("active");
    } finally {
      db.close();
    }
  });

  test("query --horizon enforces KVCS commit reveal ceilings and returns grounded cards", async () => {
    const { rootDir, vaultsDir, notesDir, env, spawnEnv } =
      createIsolatedCliEnv("query-e2e");
    writeVaultManifest(vaultsDir, "query-e2e");

    const noteContent =
      "Hermes ledger maintains strict commit horizon boundaries across turns.";
    writeFileSync(join(notesDir, "hermes.md"), noteContent, "utf8");

    const reconcileRes = runLiveCli(
      ["vault", "reconcile", "query-e2e", "--json"],
      spawnEnv,
      rootDir,
    );
    expect(reconcileRes.exitCode).toBe(0);
    const reconcileJson = JSON.parse(reconcileRes.stdout) as {
      readonly changes: readonly { readonly docId: string }[];
    };
    const docId = reconcileJson.changes[0]!.docId;
    const chunkId = `${docId}#0`;

    const storagePaths = resolveVaultStoragePaths("query-e2e", env);
    const db = await openVaultDatabase({ filename: storagePaths.databaseFile });
    const ledger = await openKvcsVaultLedger({
      repoId: "query-e2e",
      database: db,
    });
    try {
      const span: SourceSpan = {
        ...ledger.core.spanForSubstring({
          docId,
          blockId: chunkId,
          text: noteContent,
          needle: "Hermes ledger",
        }),
      };
      ledger.appendCommit({
        commitId: "c:horizon-1",
        revealOrdinal: 1,
        ops: [
          {
            op_id: "op-ent-hermes",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:hermes",
            payload: { entity_type: "ledger" },
            evidence: span,
          },
          {
            op_id: "op-name-hermes",
            op_kind: "ADD_NAME",
            scope_id: "scope:main",
            target_id: "name:hermes",
            payload: {
              name_id: "name:hermes",
              entity_id: "ent:hermes",
              display_text: "Hermes",
              name_kind: "canonical",
            },
            evidence: span,
          },
          {
            op_id: "op-asrt-h1",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:hermes-boundary",
            payload: {
              subject_id: "ent:hermes",
              predicate: "enforces",
              object_ref: "ent:horizon",
              epistemic_status: "asserted",
              effective_from: "2026-02-01",
            },
            evidence: span,
          },
        ],
      });

      ledger.appendCommit({
        commitId: "c:horizon-5",
        revealOrdinal: 5,
        ops: [
          {
            op_id: "op-asrt-h5",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:hermes-future",
            payload: {
              subject_id: "ent:hermes",
              predicate: "reveals_at",
              object_ref: "ent:turn-5",
              epistemic_status: "asserted",
              effective_from: "2026-03-01",
            },
            evidence: span,
          },
        ],
      });
    } finally {
      ledger.close();
      db.close();
    }

    const queryRes = runLiveCli(
      ["query", "query-e2e", "Hermes", "--horizon", "2", "--json"],
      spawnEnv,
      rootDir,
    );
    expect(queryRes.exitCode).toBe(0);
    const queryJson = JSON.parse(queryRes.stdout) as {
      readonly horizon: number | null;
      readonly cards: readonly { readonly assertionId: string }[];
      readonly rejected: { readonly outOfHorizon: number };
      readonly ftsHits: readonly { readonly docId: string }[];
    };
    expect(queryJson.horizon).toBe(2);
    expect(queryJson.cards.map((c) => c.assertionId)).toEqual([
      "asrt:hermes-boundary",
    ]);
    expect(queryJson.rejected.outOfHorizon).toBe(1);
    expect(queryJson.ftsHits.some((hit) => hit.docId === docId)).toBe(true);
  });

  test("doctor --vault exits 0 on healthy ledger and exits 2 when span SHA-256 is tampered", async () => {
    const { rootDir, vaultsDir, notesDir, env, spawnEnv } =
      createIsolatedCliEnv("doctor-e2e");
    writeVaultManifest(vaultsDir, "doctor-e2e");

    writeFileSync(
      join(notesDir, "audit.md"),
      "Doctor verifies every K-5 SHA-256 span.",
      "utf8",
    );

    const reconcileRes = runLiveCli(
      ["vault", "reconcile", "doctor-e2e", "--json"],
      spawnEnv,
      rootDir,
    );
    expect(reconcileRes.exitCode).toBe(0);
    const reconcileJson = JSON.parse(reconcileRes.stdout) as {
      readonly changes: readonly { readonly docId: string }[];
    };
    const docId = reconcileJson.changes[0]!.docId;

    const cleanDoctor = runLiveCli(
      ["doctor", "--vault", "doctor-e2e", "--json"],
      spawnEnv,
      rootDir,
    );
    expect(cleanDoctor.exitCode).toBe(0);
    const cleanJson = JSON.parse(cleanDoctor.stdout) as {
      readonly ok: boolean;
      readonly sqlite: { readonly ok: boolean };
      readonly kvcs: { readonly ok: boolean };
    };
    expect(cleanJson.ok).toBe(true);
    expect(cleanJson.sqlite.ok).toBe(true);
    expect(cleanJson.kvcs.ok).toBe(true);

    const storagePaths = resolveVaultStoragePaths("doctor-e2e", env);
    const db = await openVaultDatabase({ filename: storagePaths.databaseFile });
    const ledger = await openKvcsVaultLedger({
      repoId: "doctor-e2e",
      database: db,
    });
    try {
      ledger.appendCommit({
        commitId: "c:tamper-e2e",
        ops: [
          {
            op_id: "op-tamper-e2e",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:tamper",
            payload: { entity_type: "note" },
            evidence: {
              doc_id: docId,
              block_id: `${docId}#0`,
              char_start: 0,
              char_end: 6,
              quote: "Doctor",
              quote_sha256: "f".repeat(64),
            },
          },
        ],
      });
    } finally {
      ledger.close();
      db.close();
    }

    const tamperedDoctor = runLiveCli(
      ["doctor", "--vault", "doctor-e2e", "--json"],
      spawnEnv,
      rootDir,
    );
    expect(tamperedDoctor.exitCode).toBe(2);
    const tamperedJson = JSON.parse(tamperedDoctor.stdout) as {
      readonly ok: boolean;
      readonly kvcs: {
        readonly ok: boolean;
        readonly violations: readonly { readonly op_id?: string }[];
      };
    };
    expect(tamperedJson.ok).toBe(false);
    expect(tamperedJson.kvcs.ok).toBe(false);
    expect(
      tamperedJson.kvcs.violations.some((v) => v.op_id === "op-tamper-e2e"),
    ).toBe(true);
  });

  test("plugin pack, plugin verify, and plugin install execute .kvpkg lifecycle end-to-end", () => {
    const { rootDir, env, spawnEnv } = createIsolatedCliEnv("plugin-e2e");
    const pluginSrcDir = join(rootDir, "plugin-src");
    mkdirSync(join(pluginSrcDir, "dist"), { recursive: true });
    mkdirSync(join(pluginSrcDir, "bin"), { recursive: true });

    const manifest: KvpkgManifestData = {
      id: "org.kveria.e2e-addon",
      name: "E2E Addon",
      version: "0.1.0",
      kind: "ingestor",
      runtime: "sidecar",
      entryPoint: "dist/index.js",
      minKveriaVersion: "0.0.1",
      license: "Apache-2.0",
      capabilities: ["vault:read", "process:spawn"],
      platforms: ["linux-x64"],
    };

    writeFileSync(
      join(pluginSrcDir, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );
    writeFileSync(
      join(pluginSrcDir, "dist", "index.js"),
      "export const ready = true;\n",
      "utf8",
    );
    const workerBin = join(pluginSrcDir, "bin", "worker.sh");
    writeFileSync(workerBin, "#!/usr/bin/env sh\necho e2e\n", "utf8");
    chmodSync(workerBin, 0o755);

    const bundlePath = join(rootDir, "e2e-addon.kvpkg");
    const packRes = runLiveCli(
      ["plugin", "pack", pluginSrcDir, "-o", bundlePath, "--json"],
      spawnEnv,
      rootDir,
    );
    expect(packRes.exitCode).toBe(0);
    const packJson = JSON.parse(packRes.stdout) as {
      readonly ok: boolean;
      readonly bundleSha256: string;
    };
    expect(packJson.ok).toBe(true);
    expect(existsSync(bundlePath)).toBe(true);

    const verifyRes = runLiveCli(
      [
        "plugin",
        "verify",
        bundlePath,
        "--expected-sha256",
        packJson.bundleSha256,
        "--json",
      ],
      spawnEnv,
      rootDir,
    );
    expect(verifyRes.exitCode).toBe(0);
    const verifyJson = JSON.parse(verifyRes.stdout) as {
      readonly ok: boolean;
      readonly bundleSha256: string;
      readonly manifest: { readonly id: string; readonly version: string };
    };
    expect(verifyJson.ok).toBe(true);
    expect(verifyJson.bundleSha256).toBe(packJson.bundleSha256);
    expect(verifyJson.manifest.id).toBe(manifest.id);

    const installRes = runLiveCli(
      [
        "plugin",
        "install",
        bundlePath,
        "--expected-sha256",
        packJson.bundleSha256,
        "--json",
      ],
      spawnEnv,
      rootDir,
    );
    expect(installRes.exitCode).toBe(0);
    const installJson = JSON.parse(installRes.stdout) as {
      readonly ok: boolean;
      readonly installDir: string;
      readonly lockFilePath: string;
    };
    expect(installJson.ok).toBe(true);
    expect(installJson.installDir).toBe(
      join(resolveKveriaPaths(env).pluginsDir, manifest.id, manifest.version),
    );
    expect(existsSync(installJson.lockFilePath)).toBe(true);
    expect(
      statSync(join(installJson.installDir, "bin", "worker.sh")).mode & 0o777,
    ).toBe(0o755);
  });

  test("mcp serve --check --json validates Vault readiness, horizon, and read-only ACL", () => {
    const { rootDir, vaultsDir, notesDir, spawnEnv } =
      createIsolatedCliEnv("mcp-e2e");
    writeVaultManifest(vaultsDir, "mcp-e2e");

    writeFileSync(
      join(notesDir, "mcp-note.md"),
      "Local MCP Server exposes read-only scoped closure access.",
      "utf8",
    );

    const reconcileRes = runLiveCli(
      ["vault", "reconcile", "mcp-e2e", "--json"],
      spawnEnv,
      rootDir,
    );
    expect(reconcileRes.exitCode).toBe(0);

    const checkRes = runLiveCli(
      [
        "mcp",
        "serve",
        "--vault",
        "mcp-e2e",
        "--horizon",
        "3",
        "--read-only",
        "--check",
        "--json",
      ],
      spawnEnv,
      rootDir,
    );
    expect(checkRes.exitCode).toBe(0);
    expect(checkRes.stderr).toBe("");
    const report = JSON.parse(checkRes.stdout) as {
      readonly ok: boolean;
      readonly action: string;
      readonly vaultId: string;
      readonly readOnly: boolean;
      readonly allowProposals: boolean;
      readonly maxRevealOrdinal: number | null;
      readonly tools: readonly string[];
    };
    expect(report.ok).toBe(true);
    expect(report.action).toBe("mcp-serve-check");
    expect(report.vaultId).toBe("mcp-e2e");
    expect(report.readOnly).toBe(true);
    expect(report.allowProposals).toBe(false);
    expect(report.maxRevealOrdinal).toBe(3);
    expect(report.tools).toEqual([
      "kvcs_query_closure",
      "kvcs_get_evidence",
      "kvcs_propose_assertion",
      "vault_read_span",
      "vault_grep",
      "vault_fuzzy_find",
      "canvas_get",
      "canvas_get_summary",
      "canvas_list_nodes",
      "canvas_get_selection",
      "canvas_get_node_details",
      "canvas_find_path",
      "canvas_get_timeline",
      "canvas_add_nodes",
      "canvas_update_node",
      "canvas_add_edges",
      "canvas_remove_nodes",
      "canvas_remove_edges",
      "canvas_group_nodes",
      "canvas_auto_layout",
      "canvas_from_evidence",
      "canvas_export",
      "canvas_annotate",
      "canvas_add_strokes",
      "canvas_add_keyframe",
      "canvas_bake_generator",
      "workflow_list",
      "workflow_validate",
      "workflow_run",
      "workflow_get_run",
      "workflow_cancel",
      "workflow_trigger_list",
      "workflow_trigger_events",
      "workflow_trigger_create",
      "workflow_trigger_pause",
      "workflow_trigger_resume",
      "workflow_trigger_delete",
      "workflow_trigger_cancel_runs",
    ]);
  });

  test("ask --json and piped chat execute end-to-end against shared harness.sqlite", async () => {
    const { rootDir, vaultsDir, notesDir, env, spawnEnv } =
      createIsolatedCliEnv("agent-e2e");
    writeVaultManifest(vaultsDir, "agent-e2e");

    writeFileSync(
      join(notesDir, "e2e-agent.md"),
      "Kveria CLI ask and chat share harness.sqlite with Desktop.",
      "utf8",
    );

    const reconcileRes = runLiveCli(
      ["vault", "reconcile", "agent-e2e", "--json"],
      spawnEnv,
      rootDir,
    );
    expect(reconcileRes.exitCode).toBe(0);

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: "E2E grounded answer from local mock server.",
              },
            },
          ],
          usage: {
            prompt_tokens: 64,
            completion_tokens: 12,
            total_tokens: 76,
          },
        });
      },
    });

    try {
      const baseUrl = `http://127.0.0.1:${server.port}/v1`;
      const askRes = await runLiveCliAsync(
        [
          "ask",
          "agent-e2e",
          "harness",
          "--session",
          "sess-e2e-cli",
          "--base-url",
          baseUrl,
          "--model",
          "local-e2e",
          "--json",
        ],
        spawnEnv,
        rootDir,
      );
      expect(askRes.exitCode).toBe(0);
      const askJson = JSON.parse(askRes.stdout) as {
        readonly ok: boolean;
        readonly vaultId: string;
        readonly sessionId: string;
        readonly answer: string;
        readonly citations: readonly { readonly quote: string }[];
      };
      expect(askJson.ok).toBe(true);
      expect(askJson.vaultId).toBe("agent-e2e");
      expect(askJson.sessionId).toBe("sess-e2e-cli");
      expect(askJson.answer).toBe(
        "E2E grounded answer from local mock server.",
      );
      expect(askJson.citations.length).toBeGreaterThanOrEqual(1);

      const chatProc = await runLiveCliAsync(
        [
          "chat",
          "agent-e2e",
          "--session",
          "sess-e2e-cli",
          "--base-url",
          baseUrl,
          "--model",
          "local-e2e",
        ],
        spawnEnv,
        rootDir,
        '/session list\n/goal set "Verify E2E" --max-turns 3\nFollow up question\n/exit\n',
      );
      const chatStdout = chatProc.stdout;
      const chatStderr = chatProc.stderr;
      expect(chatProc.exitCode).toBe(0);
      expect(chatStdout).toContain("sess-e2e-cli");
      expect(chatStdout).toContain(
        "Set active goal for session 'sess-e2e-cli'",
      );
      expect(chatStdout).toContain(
        "E2E grounded answer from local mock server.",
      );
      expect(chatStdout).toContain("Goodbye.");
      expect(chatStderr).toContain("[usage]");
    } finally {
      await server.stop(true);
    }

    const harnessPaths = resolveHarnessStoragePaths("agent-e2e", env);
    const { openHarnessDatabase } = await import("@kveria/storage");
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
      readonly: true,
    });
    try {
      const turns = harnessDb.getSessionLineage("sess-e2e-cli");
      expect(turns.length).toBe(4);
      const goal = harnessDb.getSessionGoal("sess-e2e-cli");
      expect(goal?.objective).toBe("Verify E2E");
    } finally {
      harnessDb.close();
    }
  });
});
