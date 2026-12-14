import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resolveHarnessStoragePaths,
  resolveVaultMountsFilePath,
  resolveVaultStoragePaths,
  type EnvMap,
} from "@kveria/core";
import {
  createEpisodicMemoryStore,
  createVaultBlobStore,
  openHarnessDatabase,
  openKvcsVaultLedger,
  openVaultDatabase,
  promoteEpisodeToMarkdownNote,
  type SourceSpan,
} from "@kveria/storage";
import {
  parseJsonc,
  resolveSourceRootUri,
  resolveVaultManifestPath,
  runCli,
  runCliAsync,
} from "../../packages/cli/src/index.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-cli-vault-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

interface TestVaultEnv {
  readonly rootDir: string;
  readonly configDir: string;
  readonly dataDir: string;
  readonly stateDir: string;
  readonly vaultsDir: string;
  readonly notesDir: string;
  readonly env: EnvMap;
}

function createIsolatedEnv(vaultId = "alpha"): TestVaultEnv {
  const rootDir = makeTempDir();
  const configDir = join(rootDir, "config");
  const dataDir = join(rootDir, "data");
  const stateDir = join(rootDir, "state");
  const vaultsDir = join(rootDir, "vaults");
  const notesDir = join(vaultsDir, vaultId, "notes");

  mkdirSync(configDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(notesDir, { recursive: true });

  const env: EnvMap = {
    HOME: rootDir,
    KVERIA_CONFIG_PATH: configDir,
    KVERIA_DATA_PATH: dataDir,
    KVERIA_STATE_PATH: stateDir,
    KVERIA_VAULT_PATH: vaultsDir,
  };

  return {
    rootDir,
    configDir,
    dataDir,
    stateDir,
    vaultsDir,
    notesDir,
    env,
  };
}

function writeJsoncManifest(
  vaultsDir: string,
  vaultId: string,
  rootUri = `$KVERIA_VAULT_PATH/${vaultId}/notes`,
): string {
  const manifestPath = join(vaultsDir, `${vaultId}.vault.jsonc`);
  const content = [
    "// Vault manifest with JSONC comments and trailing commas",
    "{",
    '  "schemaVersion": 1,',
    `  "id": "${vaultId}",`,
    `  "name": "Vault ${vaultId}",`,
    '  "createdAt": "2026-12-09T00:00:00.000Z",',
    '  "relocationHint": "prompt",',
    "  /* Sources aggregated without copying files */",
    '  "sources": [',
    "    {",
    '      "id": "primary",',
    '      "label": "Primary Notes",',
    `      "rootUri": "${rootUri}",`,
    '      "includeGlobs": ["**/*.md", "**/*.txt",],',
    '      "excludeGlobs": ["**/.git/**",],',
    "    },",
    "  ],",
    "}",
  ].join("\n");
  writeFileSync(manifestPath, content, "utf8");
  return manifestPath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("@kveria/cli Vault & KVCS Commands", () => {
  test("parseJsonc strips comments, BOM, and trailing commas while preserving quoted strings", () => {
    const raw = [
      "\uFEFF// Leading comment",
      "{",
      '  "url": "https://example.com//path/*not-comment*/",',
      '  "escaped": "value \\" // still inside string",',
      '  "escapedSlash": "value \\\\", // trailing comment after escaped backslash',
      "  /* Multi-line",
      "     block comment */",
      '  "nested": {',
      '    "ok": true,',
      "  },",
      '  "items": [1, 2, 3,],',
      "}",
    ].join("\n");

    const parsed = parseJsonc(raw) as {
      url: string;
      escaped: string;
      escapedSlash: string;
      nested: { ok: boolean };
      items: number[];
    };
    expect(parsed.url).toBe("https://example.com//path/*not-comment*/");
    expect(parsed.escaped).toBe('value " // still inside string');
    expect(parsed.escapedSlash).toBe("value \\");
    expect(parsed.nested.ok).toBe(true);
    expect(parsed.items).toEqual([1, 2, 3]);

    expect(() => parseJsonc('{"a": 1 /* unclosed')).toThrow(
      "Unterminated block comment",
    );
  });

  test("resolves manifest paths and source root URIs from env and rejects missing HOME", () => {
    const { rootDir, configDir, dataDir, vaultsDir, env } = createIsolatedEnv();

    expect(resolveVaultManifestPath("alpha", env)).toBe(
      join(vaultsDir, "alpha.vault.jsonc"),
    );
    expect(resolveVaultManifestPath("./custom.vault.jsonc", env)).toContain(
      "custom.vault.jsonc",
    );
    expect(resolveSourceRootUri("$KVERIA_VAULT_PATH/notes", env)).toBe(
      join(vaultsDir, "notes"),
    );
    expect(resolveSourceRootUri("$KVERIA_CONFIG_PATH/extra", env)).toBe(
      join(configDir, "extra"),
    );
    expect(resolveSourceRootUri("$KVERIA_DATA_PATH/blobs", env)).toBe(
      join(dataDir, "blobs"),
    );
    expect(resolveSourceRootUri("$HOME/docs", env)).toBe(join(rootDir, "docs"));
    expect(() => resolveSourceRootUri("$HOME/docs", {})).toThrow(
      "neither HOME nor USERPROFILE is set",
    );
  });

  test("vault reconcile supports --dry-run without mutating DB and relocates at $0 LLM cost", async () => {
    const { vaultsDir, notesDir, env } = createIsolatedEnv("alpha");
    writeJsoncManifest(vaultsDir, "alpha");

    mkdirSync(join(notesDir, "inbox"), { recursive: true });
    mkdirSync(join(notesDir, "archive"), { recursive: true });
    const noteBody =
      "Kveria vault reconciliation tracks file identity across renames cleanly.";
    const originalFile = join(notesDir, "inbox", "overview.md");
    writeFileSync(originalFile, noteBody, "utf8");

    const storagePaths = resolveVaultStoragePaths("alpha", env);

    // Dry-run before any DB exists must not create SQLite on disk.
    const initialDryRun = await runCliAsync(
      ["vault", "reconcile", "alpha", "--dry-run", "--json"],
      env,
    );
    expect(initialDryRun.exitCode).toBe(0);
    expect(existsSync(storagePaths.databaseFile)).toBe(false);
    const dryPayload = JSON.parse(initialDryRun.stdout) as {
      vaultId: string;
      dryRun: boolean;
      summary: { addedCount: number; kvcsCommitsAppended: number };
    };
    expect(dryPayload.vaultId).toBe("alpha");
    expect(dryPayload.dryRun).toBe(true);
    expect(dryPayload.summary.addedCount).toBe(1);
    expect(dryPayload.summary.kvcsCommitsAppended).toBe(0);

    // Real reconcile writes locators, chunks, and KVCS commit.
    const realReconcile = await runCliAsync(
      ["vault", "reconcile", "alpha", "--json"],
      env,
    );
    expect(realReconcile.exitCode).toBe(0);
    expect(existsSync(storagePaths.databaseFile)).toBe(true);
    const realPayload = JSON.parse(realReconcile.stdout) as {
      changes: Array<{ action: string; docId: string; relativePath: string }>;
      summary: { addedCount: number; kvcsCommitsAppended: number };
    };
    expect(realPayload.summary.addedCount).toBe(1);
    expect(realPayload.summary.kvcsCommitsAppended).toBe(1);
    const trackedDocId = realPayload.changes[0]!.docId;

    // Rename the file on disk.
    const renamedFile = join(notesDir, "archive", "overview-renamed.md");
    renameSync(originalFile, renamedFile);

    // Dry-run after rename must leave the persisted locator and DB untouched.
    const mtimeBeforeDryRun = statSync(storagePaths.databaseFile).mtimeMs;
    const postRenameDryRun = await runCliAsync(
      ["vault", "reconcile", "alpha", "--dry-run", "--json"],
      env,
    );
    expect(postRenameDryRun.exitCode).toBe(0);
    const postRenameDryPayload = JSON.parse(postRenameDryRun.stdout) as {
      summary: { relocatedCount: number; llmCallsSavedByRelocation: number };
    };
    expect(postRenameDryPayload.summary.relocatedCount).toBe(1);
    expect(postRenameDryPayload.summary.llmCallsSavedByRelocation).toBe(1);
    expect(statSync(storagePaths.databaseFile).mtimeMs).toBe(mtimeBeforeDryRun);

    // Real reconcile persists relocation with zero LLM cost and preserves docId.
    const relocateRes = await runCliAsync(["vault", "reconcile", "alpha"], env);
    expect(relocateRes.exitCode).toBe(0);
    expect(relocateRes.stdout).toContain("Vault Reconcile: alpha");
    expect(relocateRes.stdout).toContain("Relocated: 1");
    expect(relocateRes.stdout).toContain("LLM Calls Saved By Relocation: 1");

    const dbCheck = await openVaultDatabase({
      filename: storagePaths.databaseFile,
      readonly: true,
    });
    try {
      const loc = dbCheck.getLocatorByDocId(trackedDocId);
      expect(loc?.relativePath).toBe("archive/overview-renamed.md");
      expect(loc?.status).toBe("active");
    } finally {
      dbCheck.close();
    }

    // Delete file + reconcile with --confirm-missing retracts it cleanly.
    unlinkSync(renamedFile);
    const retractRes = await runCliAsync(
      ["vault", "reconcile", "alpha", "--confirm-missing", "--json"],
      env,
    );
    expect(retractRes.exitCode).toBe(0);
    const retractPayload = JSON.parse(retractRes.stdout) as {
      summary: { retractedCount: number };
    };
    expect(retractPayload.summary.retractedCount).toBe(1);
  });

  test("query enforces --as-of and --horizon while returning grounded QCCE cards and FTS hits", async () => {
    const { vaultsDir, notesDir, env } = createIsolatedEnv("beta");
    writeJsoncManifest(vaultsDir, "beta");

    const noteContent =
      "Apollo kernel architecture enforces deterministic grounding.";
    writeFileSync(join(notesDir, "apollo.md"), noteContent, "utf8");

    const reconcileRes = await runCliAsync(
      ["vault", "reconcile", "beta", "--json"],
      env,
    );
    expect(reconcileRes.exitCode).toBe(0);
    const reconcilePayload = JSON.parse(reconcileRes.stdout) as {
      changes: Array<{ docId: string }>;
    };
    const docId = reconcilePayload.changes[0]!.docId;
    const chunkId = `${docId}#0`;

    // Seed two KVCS assertion commits at distinct reveal ordinals and effective_from dates.
    const storagePaths = resolveVaultStoragePaths("beta", env);
    const db = await openVaultDatabase({ filename: storagePaths.databaseFile });
    const ledger = await openKvcsVaultLedger({ repoId: "beta", database: db });
    try {
      const span: SourceSpan = {
        ...ledger.core.spanForSubstring({
          docId,
          blockId: chunkId,
          text: noteContent,
          needle: "Apollo kernel architecture",
        }),
      };
      ledger.appendCommit({
        commitId: "c:early",
        revealOrdinal: 2,
        ops: [
          {
            op_id: "op-ent-apollo",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:apollo",
            payload: { entity_type: "system" },
            evidence: span,
          },
          {
            op_id: "op-name-apollo",
            op_kind: "ADD_NAME",
            scope_id: "scope:main",
            target_id: "name:apollo",
            payload: {
              name_id: "name:apollo",
              entity_id: "ent:apollo",
              display_text: "Apollo",
              name_kind: "canonical",
            },
            evidence: span,
          },
          {
            op_id: "op-asrt-early",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:apollo-grounding",
            payload: {
              subject_id: "ent:apollo",
              predicate: "enforces",
              object_ref: "ent:grounding",
              epistemic_status: "asserted",
              effective_from: "2026-01-15",
            },
            evidence: span,
          },
        ],
      });

      ledger.appendCommit({
        commitId: "c:future",
        revealOrdinal: 5,
        ops: [
          {
            op_id: "op-asrt-future",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:apollo-future",
            payload: {
              subject_id: "ent:apollo",
              predicate: "ships_in",
              object_ref: "ent:v2",
              epistemic_status: "asserted",
              effective_from: "2026-11-01",
            },
            evidence: span,
          },
        ],
      });
    } finally {
      ledger.close();
      db.close();
    }

    // Horizon 3 + as-of 2026-06-01 must include early assertion and hide future assertion.
    const boundedRes = await runCliAsync(
      [
        "query",
        "beta",
        "Apollo",
        "--as-of",
        "2026-06-01",
        "--horizon",
        "3",
        "--max-cards",
        "5",
        "--json",
      ],
      env,
    );
    expect(boundedRes.exitCode).toBe(0);
    const boundedPayload = JSON.parse(boundedRes.stdout) as {
      vaultId: string;
      question: string;
      asOf: string | null;
      horizon: number | null;
      stateHash: string;
      cards: Array<{ assertionId: string; quote: string }>;
      ftsHits: Array<{ chunkId: string; docId: string }>;
      rejected: { outOfHorizon: number };
    };
    expect(boundedPayload.vaultId).toBe("beta");
    expect(boundedPayload.asOf).toBe("2026-06-01");
    expect(boundedPayload.horizon).toBe(3);
    expect(boundedPayload.stateHash.length).toBeGreaterThan(0);
    expect(boundedPayload.cards.map((card) => card.assertionId)).toEqual([
      "asrt:apollo-grounding",
    ]);
    expect(boundedPayload.rejected.outOfHorizon).toBe(1);
    expect(boundedPayload.ftsHits.length).toBeGreaterThanOrEqual(1);
    expect(boundedPayload.ftsHits[0]?.docId).toBe(docId);

    // Human-readable output without --json.
    const humanRes = await runCliAsync(["query", "beta", "Apollo"], env);
    expect(humanRes.exitCode).toBe(0);
    expect(humanRes.stdout).toContain("Vault Query: beta");
    expect(humanRes.stdout).toContain("Grounded Evidence Cards: 2");
    expect(humanRes.stdout).toContain("FTS5 Chunk Hits: 1");
    expect(humanRes.stdout).toContain("Apollo kernel architecture");

    // Validation errors on invalid flags or missing arguments return exit code 1.
    expect((await runCliAsync(["query", "beta"], env)).exitCode).toBe(1);
    expect(
      (await runCliAsync(["query", "beta", "Apollo", "--horizon", "-1"], env))
        .exitCode,
    ).toBe(1);
    expect(
      (await runCliAsync(["query", "beta", "Apollo", "--max-cards", "0"], env))
        .exitCode,
    ).toBe(1);
    expect(
      (
        await runCliAsync(
          ["query", "beta", "Apollo", "--as-of", "2026-02-30"],
          env,
        )
      ).exitCode,
    ).toBe(1);

    // Query must preserve existing reconciled DB mtime (read-only posture).
    const mtimeBeforeQuery = statSync(storagePaths.databaseFile).mtimeMs;
    const roQueryRes = await runCliAsync(
      ["query", "beta", "Apollo", "--json"],
      env,
    );
    expect(roQueryRes.exitCode).toBe(0);
    expect(statSync(storagePaths.databaseFile).mtimeMs).toBe(mtimeBeforeQuery);
  });

  test("doctor --vault verifies SQLite + KVCS spans, supports --since, and exits 2 on tamper", async () => {
    const { vaultsDir, notesDir, env } = createIsolatedEnv("gamma");
    const manifestPath = writeJsoncManifest(vaultsDir, "gamma");

    const noteContent = "Doctor checks grounded spans and commit horizons.";
    writeFileSync(join(notesDir, "doctor.md"), noteContent, "utf8");

    const reconcileRes = await runCliAsync(
      ["vault", "reconcile", manifestPath, "--json"],
      env,
    );
    expect(reconcileRes.exitCode).toBe(0);
    const reconcilePayload = JSON.parse(reconcileRes.stdout) as {
      changes: Array<{ docId: string; kvcsCommitId?: string }>;
    };
    const docId = reconcilePayload.changes[0]!.docId;
    const baseCommitId = reconcilePayload.changes[0]!.kvcsCommitId!;
    const chunkId = `${docId}#0`;

    // Healthy vault passes with exit code 0 and preserves DB mtime (read-only posture).
    const storagePaths = resolveVaultStoragePaths("gamma", env);
    const mtimeBeforeDoctor = statSync(storagePaths.databaseFile).mtimeMs;
    const cleanDoctor = await runCliAsync(
      ["doctor", "--vault", "gamma", "--json"],
      env,
    );
    expect(cleanDoctor.exitCode).toBe(0);
    expect(statSync(storagePaths.databaseFile).mtimeMs).toBe(mtimeBeforeDoctor);
    const cleanPayload = JSON.parse(cleanDoctor.stdout) as {
      vaultId: string;
      ok: boolean;
      sqlite: { ok: boolean };
      kvcs: { ok: boolean; violations: unknown[]; checked_commits: number };
    };
    expect(cleanPayload.ok).toBe(true);
    expect(cleanPayload.sqlite.ok).toBe(true);
    expect(cleanPayload.kvcs.ok).toBe(true);
    expect(cleanPayload.kvcs.checked_commits).toBe(1);

    // --since <baseCommitId> passes with 0 subsequent commits checked.
    const sinceDoctor = await runCliAsync(
      ["doctor", "--vault", manifestPath, "--since", baseCommitId, "--json"],
      env,
    );
    expect(sinceDoctor.exitCode).toBe(0);
    const sincePayload = JSON.parse(sinceDoctor.stdout) as {
      ok: boolean;
      kvcs: { checked_commits: number };
    };
    expect(sincePayload.ok).toBe(true);
    expect(sincePayload.kvcs.checked_commits).toBe(0);

    // Append a commit with a tampered quote_sha256 span; doctor must exit 2.
    const db = await openVaultDatabase({ filename: storagePaths.databaseFile });
    const ledger = await openKvcsVaultLedger({ repoId: "gamma", database: db });
    try {
      ledger.appendCommit({
        commitId: "c:tampered",
        ops: [
          {
            op_id: "op-tampered-span",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:tampered",
            payload: { entity_type: "note" },
            evidence: {
              doc_id: docId,
              block_id: chunkId,
              char_start: 0,
              char_end: 13,
              quote: "Doctor checks",
              quote_sha256: "0".repeat(64),
            },
          },
        ],
      });
    } finally {
      ledger.close();
      db.close();
    }

    const tamperedDoctor = await runCliAsync(
      ["doctor", "--vault", "gamma", "--json"],
      env,
    );
    expect(tamperedDoctor.exitCode).toBe(2);
    const tamperedPayload = JSON.parse(tamperedDoctor.stdout) as {
      ok: boolean;
      kvcs: { ok: boolean; violations: Array<{ op_id?: string }> };
    };
    expect(tamperedPayload.ok).toBe(false);
    expect(tamperedPayload.kvcs.ok).toBe(false);
    expect(
      tamperedPayload.kvcs.violations.some(
        (v) => v.op_id === "op-tampered-span",
      ),
    ).toBe(true);

    // Invalid doctor --vault arguments return exit code 1.
    expect((await runCliAsync(["doctor", "--vault"], env)).exitCode).toBe(1);
    expect(
      (await runCliAsync(["doctor", "--since", "c:1"], env)).exitCode,
    ).toBe(1);
    expect(
      (await runCliAsync(["doctor", "--vault", "missing-vault"], env)).exitCode,
    ).toBe(1);
    expect(
      (await runCliAsync(["doctor", "--vault", "gamma", "--bogus"], env))
        .exitCode,
    ).toBe(1);

    // Missing/corrupted source_chunks table still returns structured exitCode 2 report.
    const corruptDb = await openVaultDatabase({
      filename: storagePaths.databaseFile,
    });
    try {
      corruptDb.adapter.exec("DROP TABLE source_chunks");
    } finally {
      corruptDb.close();
    }
    const missingTableDoctor = await runCliAsync(
      ["doctor", "--vault", "gamma", "--json"],
      env,
    );
    expect(missingTableDoctor.exitCode).toBe(2);
    const missingTablePayload = JSON.parse(missingTableDoctor.stdout) as {
      ok: boolean;
      sqlite: { ok: boolean };
      kvcs: { ok: boolean; violations: Array<{ code?: string }> };
    };
    expect(missingTablePayload.ok).toBe(false);
    expect(missingTablePayload.sqlite.ok).toBe(true);
    expect(missingTablePayload.kvcs.ok).toBe(false);
    expect(missingTablePayload.kvcs.violations[0]?.code).toBe(
      "KVCS_LEDGER_AUDIT_ERROR",
    );
  });

  test("unreconciled vault query and doctor --vault exit 1 without creating vault.sqlite", async () => {
    const { vaultsDir, env } = createIsolatedEnv("unreconciled");
    writeJsoncManifest(vaultsDir, "unreconciled");
    const storagePaths = resolveVaultStoragePaths("unreconciled", env);
    expect(existsSync(storagePaths.databaseFile)).toBe(false);

    const queryRes = await runCliAsync(
      ["query", "unreconciled", "anything", "--json"],
      env,
    );
    expect(queryRes.exitCode).toBe(1);
    expect(queryRes.stderr).toContain("Vault database not found");
    expect(existsSync(storagePaths.databaseFile)).toBe(false);

    const doctorRes = await runCliAsync(
      ["doctor", "--vault", "unreconciled", "--json"],
      env,
    );
    expect(doctorRes.exitCode).toBe(1);
    expect(doctorRes.stderr).toContain("Vault database not found");
    expect(existsSync(storagePaths.databaseFile)).toBe(false);
  });

  test("preserves zero-config doctor --json and rejects async commands in sync runCli", async () => {
    const { env } = createIsolatedEnv("zero");

    const syncRes = runCli(["doctor", "--json"], env);
    const asyncRes = await runCliAsync(["doctor", "--json"], env);

    expect(syncRes.exitCode).toBe(0);
    expect(asyncRes.exitCode).toBe(0);
    expect(asyncRes.stdout).toBe(syncRes.stdout);

    const parsed = JSON.parse(syncRes.stdout) as {
      zeroConfigFirstLaunch: boolean;
      supportedLocales: string[];
    };
    expect(parsed.zeroConfigFirstLaunch).toBe(true);
    expect(parsed.supportedLocales).toContain("en");

    expect(runCli(["vault", "reconcile", "zero"], env).exitCode).toBe(1);
    expect(runCli(["query", "zero", "test"], env).exitCode).toBe(1);
    expect(runCli(["doctor", "--vault", "zero"], env).exitCode).toBe(1);

    const helpRes = runCli(["--help"]);
    expect(helpRes.exitCode).toBe(0);
    expect(helpRes.stdout).toContain("vault reconcile");
    expect(helpRes.stdout).toContain("vault grep");
    expect(helpRes.stdout).toContain("vault mounts");
    expect(helpRes.stdout).toContain("kveria query");
    expect(helpRes.stdout).toContain("doctor --vault");
  });

  test("kveria vault grep searches files deterministically with --regex, --case-sensitive, --source-id, --max, and --json", async () => {
    const { vaultsDir, notesDir, env } = createIsolatedEnv("delta");
    writeJsoncManifest(vaultsDir, "delta");

    mkdirSync(join(notesDir, "sub"), { recursive: true });
    writeFileSync(
      join(notesDir, "a.md"),
      "First line\n中文 K-5 token here\n",
      "utf8",
    );
    writeFileSync(
      join(notesDir, "sub", "b.md"),
      "k-5 lowercase\nK-5 uppercase\n",
      "utf8",
    );

    // Sync runCli rejects vault grep
    expect(runCli(["vault", "grep", "delta", "K-5"], env).exitCode).toBe(1);

    // JSON literal case-insensitive search
    const jsonRes = await runCliAsync(
      ["vault", "grep", "delta", "k-5", "--json"],
      env,
    );
    expect(jsonRes.exitCode).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout) as {
      vaultId: string;
      mode: string;
      caseSensitive: boolean;
      totalMatches: number;
      truncated: boolean;
      matches: Array<{
        relativePath: string;
        line: number;
        utf8ByteOffset: number;
      }>;
    };
    expect(parsed.vaultId).toBe("delta");
    expect(parsed.mode).toBe("literal");
    expect(parsed.caseSensitive).toBe(false);
    expect(parsed.totalMatches).toBe(3);
    expect(parsed.truncated).toBe(false);
    expect(parsed.matches[0]?.relativePath).toBe("a.md");
    expect(parsed.matches[0]?.line).toBe(2);
    expect(parsed.matches[0]?.utf8ByteOffset).toBe(
      Buffer.byteLength("First line\n中文 ", "utf8"),
    );

    // --regex + --case-sensitive + --max=1
    const regexRes = await runCliAsync(
      [
        "vault",
        "grep",
        "delta",
        "^K-5\\s+upper",
        "--regex",
        "--case-sensitive",
        "--source-id",
        "primary",
        "--max",
        "1",
        "--json",
      ],
      env,
    );
    expect(regexRes.exitCode).toBe(0);
    const regexParsed = JSON.parse(regexRes.stdout) as {
      mode: string;
      caseSensitive: boolean;
      matches: Array<{ relativePath: string; line: number }>;
    };
    expect(regexParsed.mode).toBe("regex");
    expect(regexParsed.caseSensitive).toBe(true);
    expect(regexParsed.matches).toHaveLength(1);
    expect(regexParsed.matches[0]?.relativePath).toBe("sub/b.md");
    expect(regexParsed.matches[0]?.line).toBe(2);

    // Human output with 0 matches still exits 0
    const noHitHuman = await runCliAsync(
      ["vault", "grep", "delta", "nonexistent-needle"],
      env,
    );
    expect(noHitHuman.exitCode).toBe(0);
    expect(noHitHuman.stdout).toContain("Vault Grep: delta");
    expect(noHitHuman.stdout).toContain("Matches: 0");

    // Invalid invocations exit 1
    expect((await runCliAsync(["vault", "grep", "delta"], env)).exitCode).toBe(
      1,
    );
    expect(
      (await runCliAsync(["vault", "grep", "delta", "(a+)+", "--regex"], env))
        .exitCode,
    ).toBe(1);
    expect(
      (
        await runCliAsync(
          ["vault", "grep", "delta", "K-5", "--source-id", "bogus"],
          env,
        )
      ).exitCode,
    ).toBe(1);
    expect(
      (await runCliAsync(["vault", "grep", "delta", "K-5", "--max", "0"], env))
        .exitCode,
    ).toBe(1);
  });

  test("vault mounts manages non-synced overrides and doctor --vault flags unmapped, missing, and case-collision paths", async () => {
    const { rootDir, vaultsDir, env } = createIsolatedEnv("portable-cli");
    const vaultBaseDir = join(vaultsDir, "portable-cli");
    const relativeNotesDir = join(vaultBaseDir, "notes");
    const localExternalDir = join(rootDir, "external-library");
    mkdirSync(relativeNotesDir, { recursive: true });
    mkdirSync(localExternalDir, { recursive: true });

    writeFileSync(
      join(relativeNotesDir, "Note.md"),
      "Portable relative note.",
      "utf8",
    );
    writeFileSync(
      join(localExternalDir, "guide.md"),
      "External reference guide.",
      "utf8",
    );

    const manifestPath = join(vaultBaseDir, "portable-cli.vault.jsonc");
    const initialManifest = [
      "{",
      '  "schemaVersion": 1,',
      '  "id": "portable-cli",',
      '  "name": "Portable CLI Vault",',
      '  "createdAt": "2026-12-14T00:00:00.000Z",',
      '  "relocationHint": "prompt",',
      '  "sources": [',
      "    {",
      '      "id": "notes",',
      '      "label": "Notes",',
      '      "rootUri": "./notes",',
      '      "includeGlobs": ["**/*.md"],',
      '      "excludeGlobs": ["**/.git/**"]',
      "    },",
      "    {",
      '      "id": "external-win",',
      '      "label": "External Library",',
      '      "rootUri": "D:\\\\SharedDocs",',
      '      "includeGlobs": ["**/*.md"],',
      '      "excludeGlobs": []',
      "    },",
      "    {",
      '      "id": "missing-assets",',
      '      "label": "Missing Assets",',
      '      "rootUri": "./assets",',
      '      "includeGlobs": ["**/*"],',
      '      "excludeGlobs": []',
      "    }",
      "  ]",
      "}",
      "",
    ].join("\n");
    writeFileSync(manifestPath, initialManifest, "utf8");

    // 1. Inspect initial mount resolution states via `kveria vault mounts`.
    const initialMountsRes = await runCliAsync(
      ["vault", "mounts", manifestPath, "--json"],
      env,
    );
    expect(initialMountsRes.exitCode).toBe(0);
    const initialMountsPayload = JSON.parse(initialMountsRes.stdout) as {
      resolvedCount: number;
      unmappedCount: number;
      missingOnDiskCount: number;
      offlineOnDeviceCount: number;
      needsMapping: boolean;
    };
    expect(initialMountsPayload.resolvedCount).toBe(1);
    expect(initialMountsPayload.unmappedCount).toBe(1);
    expect(initialMountsPayload.missingOnDiskCount).toBe(1);
    expect(initialMountsPayload.offlineOnDeviceCount).toBe(0);
    expect(initialMountsPayload.needsMapping).toBe(true);

    // 2. Reconcile resolves ./notes relative to manifestPath directory.
    const reconcileRes = await runCliAsync(
      ["vault", "reconcile", manifestPath, "--json"],
      env,
    );
    expect(reconcileRes.exitCode).toBe(0);
    const reconcilePayload = JSON.parse(reconcileRes.stdout) as {
      offlineSourceIds: string[];
      summary: { addedCount: number };
    };
    expect(reconcilePayload.summary.addedCount).toBe(1);
    expect(reconcilePayload.offlineSourceIds).toEqual([
      "external-win",
      "missing-assets",
    ]);

    // 3. Create a case-only collision on disk if the host filesystem is case-sensitive.
    writeFileSync(
      join(relativeNotesDir, "note.md"),
      "Colliding lowercase note.",
      "utf8",
    );
    const entriesAfterCaseWrite = readdirSync(relativeNotesDir);
    const fsSupportsCaseCollision =
      entriesAfterCaseWrite.includes("Note.md") &&
      entriesAfterCaseWrite.includes("note.md");

    // 4. Doctor surfaces mount warnings and case-only collisions without mutating DB.
    const storagePaths = resolveVaultStoragePaths("portable-cli", env);
    const dbMtimeBefore = statSync(storagePaths.databaseFile).mtimeMs;
    const doctorWarnRes = await runCliAsync(
      ["doctor", "--vault", manifestPath, "--json"],
      env,
    );
    expect(doctorWarnRes.exitCode).toBe(0);
    expect(statSync(storagePaths.databaseFile).mtimeMs).toBe(dbMtimeBefore);
    const doctorWarnPayload = JSON.parse(doctorWarnRes.stdout) as {
      ok: boolean;
      mounts: {
        resolvedCount: number;
        unmappedCount: number;
        missingOnDiskCount: number;
      };
      caseCollisions: Array<{
        sourceRefId: string;
        collidingPaths: string[];
      }>;
      warnings: Array<{ code: string; sourceRefId: string; message: string }>;
    };
    expect(doctorWarnPayload.ok).toBe(true);
    expect(doctorWarnPayload.mounts.resolvedCount).toBe(1);
    expect(doctorWarnPayload.mounts.unmappedCount).toBe(1);
    expect(doctorWarnPayload.mounts.missingOnDiskCount).toBe(1);
    expect(
      doctorWarnPayload.warnings.some(
        (w) => w.code === "SOURCE_UNMAPPED" && w.sourceRefId === "external-win",
      ),
    ).toBe(true);
    expect(
      doctorWarnPayload.warnings.some(
        (w) =>
          w.code === "SOURCE_MISSING_ON_DISK" &&
          w.sourceRefId === "missing-assets",
      ),
    ).toBe(true);
    if (fsSupportsCaseCollision) {
      expect(doctorWarnPayload.caseCollisions).toHaveLength(1);
      expect(doctorWarnPayload.caseCollisions[0]?.collidingPaths).toEqual([
        "Note.md",
        "note.md",
      ]);
      expect(
        doctorWarnPayload.warnings.some(
          (w) => w.code === "CASE_ONLY_PATH_COLLISION",
        ),
      ).toBe(true);
    }

    // 5. Map external-win locally and mark missing-assets offline_on_device without mutating manifest.
    const mapRes = await runCliAsync(
      [
        "vault",
        "mounts",
        "set",
        manifestPath,
        "--source",
        "external-win",
        "--path",
        localExternalDir,
        "--json",
      ],
      env,
    );
    expect(mapRes.exitCode).toBe(0);
    expect(existsSync(resolveVaultMountsFilePath(env))).toBe(true);
    expect(readFileSync(manifestPath, "utf8")).toBe(initialManifest);

    const offlineRes = await runCliAsync(
      [
        "vault",
        "mounts",
        "set",
        manifestPath,
        "--source",
        "missing-assets",
        "--offline",
        "--json",
      ],
      env,
    );
    expect(offlineRes.exitCode).toBe(0);
    expect(readFileSync(manifestPath, "utf8")).toBe(initialManifest);

    // Human doctor output shows clean mount counts and zero mount warnings when resolved/offline.
    if (fsSupportsCaseCollision) {
      unlinkSync(join(relativeNotesDir, "note.md"));
    }
    const cleanHumanDoctor = await runCliAsync(
      ["doctor", "--vault", manifestPath],
      env,
    );
    expect(cleanHumanDoctor.exitCode).toBe(0);
    expect(cleanHumanDoctor.stdout).toContain(
      "Mounts: resolved=2, unmapped=0, offline_on_device=1, missing_on_disk=0",
    );
    expect(cleanHumanDoctor.stdout).toContain("Case Collisions: 0");

    // 6. Verify `kveria vault grep` resolves ./notes and local overrides while skipping offline sources.
    const grepInitial = await runCliAsync(
      ["vault", "grep", manifestPath, "reference", "--json"],
      env,
    );
    expect(grepInitial.exitCode).toBe(0);
    const grepInitialPayload = JSON.parse(grepInitial.stdout) as {
      matches: Array<{ sourceRefId: string; relativePath: string }>;
      skippedUnavailableSources?: string[];
    };
    expect(grepInitialPayload.matches.map((m) => m.sourceRefId)).toEqual([
      "external-win",
    ]);
    expect(grepInitialPayload.skippedUnavailableSources).toEqual([]);

    // Reject whitespace-only --path and --path --offline flag collision cleanly.
    expect(
      (
        await runCliAsync(
          [
            "vault",
            "mounts",
            "set",
            manifestPath,
            "--source",
            "external-win",
            "--path",
            "   ",
          ],
          env,
        )
      ).exitCode,
    ).toBe(1);
    expect(
      (
        await runCliAsync(
          [
            "vault",
            "mounts",
            "set",
            manifestPath,
            "--source",
            "external-win",
            "--path",
            "--offline",
          ],
          env,
        )
      ).exitCode,
    ).toBe(1);

    // 7. Explicit --update-manifest updates *.vault.jsonc when intended.
    const optInRes = await runCliAsync(
      [
        "vault",
        "mounts",
        "set",
        manifestPath,
        "--source",
        "external-win",
        "--path",
        localExternalDir,
        "--update-manifest",
        "--json",
      ],
      env,
    );
    expect(optInRes.exitCode).toBe(0);
    const optInPayload = JSON.parse(optInRes.stdout) as {
      manifestUpdated: boolean;
    };
    expect(optInPayload.manifestUpdated).toBe(true);
    expect(readFileSync(manifestPath, "utf8")).toContain(localExternalDir);

    // 8. Corrupt vault-mounts.json surfaces VAULT_MOUNTS_INVALID and marks caseCollisionStatus partial/unavailable.
    writeFileSync(resolveVaultMountsFilePath(env), "{corrupt-json", "utf8");
    const corruptMountsDoctor = await runCliAsync(
      ["doctor", "--vault", manifestPath, "--json"],
      env,
    );
    expect(corruptMountsDoctor.exitCode).toBe(0);
    const corruptMountsPayload = JSON.parse(corruptMountsDoctor.stdout) as {
      caseCollisionStatus: string;
      warnings: Array<{ code: string; message: string }>;
    };
    expect(corruptMountsPayload.caseCollisionStatus).toBe("partial");
    expect(
      corruptMountsPayload.warnings.some(
        (w) => w.code === "VAULT_MOUNTS_INVALID",
      ),
    ).toBe(true);
  });

  test("vault create provisions Managed Vault Home ./notes and vault create-note enforces read-only policy and glob warnings", async () => {
    const { rootDir, vaultsDir, env } = createIsolatedEnv("cli-create-base");

    // 1. kveria vault create provisions $KVERIA_VAULT_PATH/<id>/notes with defaultTargetSourceId: "notes".
    const createRes = await runCliAsync(
      ["vault", "create", "Research Notes", "--json"],
      env,
    );
    expect(createRes.exitCode).toBe(0);
    expect(createRes.stderr).toBe("");
    const createPayload = JSON.parse(createRes.stdout) as {
      ok: boolean;
      vaultId: string;
      manifestPath: string;
      defaultTargetSourceId: string;
      notesDir: string;
      manifest: {
        defaultTargetSourceId?: string;
        newFilePlacement?: string;
        sources: Array<{ id: string; rootUri: string; access?: string }>;
      };
    };
    expect(createPayload.ok).toBe(true);
    expect(createPayload.vaultId).toBe("research-notes");
    expect(createPayload.defaultTargetSourceId).toBe("notes");
    expect(createPayload.manifestPath).toBe(
      join(vaultsDir, "research-notes", "research-notes.vault.jsonc"),
    );
    expect(createPayload.notesDir).toBe(
      join(vaultsDir, "research-notes", "notes"),
    );
    expect(existsSync(createPayload.notesDir)).toBe(true);
    expect(createPayload.manifest.sources[0]).toMatchObject({
      id: "notes",
      rootUri: "./notes",
      access: "read-write",
    });

    // Duplicate vault create fails closed.
    const dupRes = await runCliAsync(
      ["vault", "create", "Research Notes"],
      env,
    );
    expect(dupRes.exitCode).toBe(1);
    expect(dupRes.stderr).toContain("already exists");

    // 2. Attach a read-only reference library and verify CLI create-note behavior.
    const roLibDir = join(rootDir, "ro-lib");
    mkdirSync(roLibDir, { recursive: true });
    const manifestJson = JSON.parse(
      readFileSync(createPayload.manifestPath, "utf8"),
    ) as Record<string, unknown>;
    const updatedManifest = {
      ...manifestJson,
      sources: [
        ...(manifestJson.sources as unknown[]),
        {
          id: "ro-lib",
          label: "Read-Only Library",
          rootUri: roLibDir,
          includeGlobs: ["**/*"],
          excludeGlobs: [],
          access: "read-only",
        },
      ],
    };
    writeFileSync(
      createPayload.manifestPath,
      `${JSON.stringify(updatedManifest, null, 2)}\n`,
      "utf8",
    );

    // Explicit --source-id on read-only source fails closed with SOURCE_READ_ONLY.
    const roFail = await runCliAsync(
      [
        "vault",
        "create-note",
        "research-notes",
        "forbidden",
        "--source-id",
        "ro-lib",
      ],
      env,
    );
    expect(roFail.exitCode).toBe(1);
    expect(roFail.stderr).toContain("SOURCE_READ_ONLY");

    // Unselected create-note lands in Managed Vault Home ./notes and reconciles cleanly.
    const okNote = await runCliAsync(
      [
        "vault",
        "create-note",
        "research-notes",
        "Untitled.md",
        "--auto-rename",
        "--json",
      ],
      env,
    );
    expect(okNote.exitCode).toBe(0);
    const notePayload = JSON.parse(okNote.stdout) as {
      sourceRefId: string;
      relativePath: string;
      hiddenByGlob: boolean;
    };
    expect(notePayload.sourceRefId).toBe("notes");
    expect(notePayload.relativePath).toBe("Untitled.md");
    expect(notePayload.hiddenByGlob).toBe(false);

    const autoIncNote = await runCliAsync(
      [
        "vault",
        "create-note",
        "research-notes",
        "Untitled.md",
        "--auto-rename",
        "--json",
      ],
      env,
    );
    expect(autoIncNote.exitCode).toBe(0);
    expect(
      (JSON.parse(autoIncNote.stdout) as { relativePath: string }).relativePath,
    ).toBe("Untitled 1.md");

    // Generic file outside includeGlobs reports hiddenByGlob warning.
    const genericNote = await runCliAsync(
      [
        "vault",
        "create-note",
        "research-notes",
        "board.excalidraw",
        "--generic",
        "--json",
      ],
      env,
    );
    expect(genericNote.exitCode).toBe(0);
    const genericPayload = JSON.parse(genericNote.stdout) as {
      relativePath: string;
      hiddenByGlob: boolean;
      globWarning?: string;
    };
    expect(genericPayload.relativePath).toBe("board.excalidraw");
    expect(genericPayload.hiddenByGlob).toBe(true);
    expect(genericPayload.globWarning).toContain("includeGlobs");

    // doctor --vault works cleanly on the newly created nested Vault.
    const doctorRes = await runCliAsync(
      ["doctor", "--vault", "research-notes", "--json"],
      env,
    );
    expect(doctorRes.exitCode).toBe(0);
    expect((JSON.parse(doctorRes.stdout) as { ok: boolean }).ok).toBe(true);
  });

  test("vault export --publication enforces K-9 exclusion while exporting promoted Markdown notes", async () => {
    const { rootDir, env } = createIsolatedEnv("pub-cli");

    const createRes = await runCliAsync(
      ["vault", "create", "Pub Vault", "--id", "pub-cli", "--json"],
      env,
    );
    expect(createRes.exitCode).toBe(0);
    const created = JSON.parse(createRes.stdout) as {
      vaultBaseDir: string;
      notesDir: string;
      manifest: Parameters<typeof promoteEpisodeToMarkdownNote>[0]["manifest"];
    };

    const noteRes = await runCliAsync(
      [
        "vault",
        "create-note",
        "pub-cli",
        "manual-note.md",
        "--content",
        "# Manual Note\n\nPublic text.\n",
      ],
      env,
    );
    expect(noteRes.exitCode).toBe(0);

    // Seed harness.sqlite, -wal, -shm, blobs/, and an unpromoted session/turn,
    // plus one explicitly promoted Markdown note.
    const harnessPaths = resolveHarnessStoragePaths("pub-cli", env);
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
    });
    const blobStore = createVaultBlobStore({ blobsDir: harnessPaths.blobsDir });
    try {
      const store = createEpisodicMemoryStore(harnessDb);
      const blob = await blobStore.put("Machine-private blob data");
      harnessDb.createSession({
        id: "s-cli-pub",
        vaultId: "pub-cli",
        runtimeKind: "builtin",
      });
      const t = store.recordTurn({
        id: "t-cli-pub",
        sessionId: "s-cli-pub",
        role: "assistant",
        contentPreview: "UNPROMOTED_CLI_TURN_SECRET",
        contentBlobSha256: blob.sha256,
      });
      const d = store.recordDecision({
        id: "d-cli-pub",
        sessionId: "s-cli-pub",
        turnId: t.id,
        title: "Promoted CLI Decision",
        rationale: "Safe to include in publication export.",
        status: "accepted",
      });

      promoteEpisodeToMarkdownNote({
        approved: true,
        title: "CLI Promoted Summary",
        sessionId: "s-cli-pub",
        episodicStore: store,
        decisionIds: [d.id],
        manifest: created.manifest,
        vaultBaseDir: created.vaultBaseDir,
        env,
      });
    } finally {
      harnessDb.close();
    }

    writeFileSync(`${harnessPaths.harnessDatabaseFile}-wal`, "wal", "utf8");
    writeFileSync(`${harnessPaths.harnessDatabaseFile}-shm`, "shm", "utf8");

    // Missing --publication fails closed.
    const noPubRes = await runCliAsync(
      ["vault", "export", "pub-cli", "--dry-run"],
      env,
    );
    expect(noPubRes.exitCode).toBe(1);
    expect(noPubRes.stderr).toContain("--publication");

    // Dry-run reports K-9 exclusions and unpromoted episodic counts.
    const dryRes = await runCliAsync(
      ["vault", "export", "pub-cli", "--publication", "--dry-run", "--json"],
      env,
    );
    expect(dryRes.exitCode).toBe(0);
    const dryReport = JSON.parse(dryRes.stdout) as {
      dryRun: boolean;
      excludedPaths: string[];
      includedEntries: Array<{ exportRelativePath: string }>;
      audit: {
        unpromotedEpisodicCounts: {
          sessions: number;
          turns: number;
          decisions: number;
          toolCalls: number;
        };
      };
    };
    expect(dryReport.dryRun).toBe(true);
    expect(dryReport.excludedPaths).toContain("harness.sqlite");
    expect(dryReport.excludedPaths).toContain("harness.sqlite-wal");
    expect(dryReport.excludedPaths).toContain("harness.sqlite-shm");
    expect(dryReport.excludedPaths).toContain("blobs/");
    expect(dryReport.excludedPaths).toContain("episodic-logs (unpromoted)");
    expect(dryReport.audit.unpromotedEpisodicCounts).toEqual({
      sessions: 1,
      turns: 1,
      decisions: 1,
      toolCalls: 0,
    });
    expect(
      dryReport.includedEntries.map((item) => item.exportRelativePath),
    ).toEqual([
      "sources/notes/CLI Promoted Summary.md",
      "sources/notes/manual-note.md",
    ]);

    // Real export writes only safe Vault files and audit report, never harness/blobs.
    const outDir = join(rootDir, "cli-export-out");
    const exportRes = await runCliAsync(
      [
        "vault",
        "export",
        "pub-cli",
        "--publication",
        "--output",
        outDir,
        "--audit",
        "--json",
      ],
      env,
    );
    expect(exportRes.exitCode).toBe(0);
    expect(existsSync(join(outDir, "sources/notes/manual-note.md"))).toBe(true);
    expect(
      existsSync(join(outDir, "sources/notes/CLI Promoted Summary.md")),
    ).toBe(true);
    expect(existsSync(join(outDir, "publication-audit.json"))).toBe(true);
    expect(existsSync(join(outDir, "pub-cli.vault.jsonc"))).toBe(true);
    expect(existsSync(join(outDir, "harness.sqlite"))).toBe(false);
    expect(existsSync(join(outDir, "blobs"))).toBe(false);

    const exportedNote = readFileSync(
      join(outDir, "sources/notes/CLI Promoted Summary.md"),
      "utf8",
    );
    expect(exportedNote).toContain("Promoted CLI Decision");
    expect(exportedNote).not.toContain("UNPROMOTED_CLI_TURN_SECRET");
  });
});
