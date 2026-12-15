import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyHarnessMigrations,
  collectUnreferencedBlobs,
  createEpisodicMemoryStore,
  createVaultBlobStore,
  HARNESS_MIGRATIONS,
  HARNESS_SCHEMA_VERSION,
  openHarnessDatabase,
  openKvcsVaultLedger,
  openVaultDatabase,
  redactSecretsAndPaths,
} from "@kveria/storage";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-episodic-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Episodic Memory Store (KVR-0038)", () => {
  test("v2 migration is idempotent and backfills v1 turn links and episodic_fts", async () => {
    const dir = makeTempDir();
    const dbFile = join(dir, "v1-upgrade-harness.sqlite");

    // Seed a v1-only harness database before applying v2 migration.
    const v1Only = HARNESS_MIGRATIONS.slice(0, 1);
    const v1Db = await openHarnessDatabase({
      filename: dbFile,
      migrations: v1Only,
    });
    try {
      expect(v1Db.getAppliedMigrations()).toHaveLength(1);
      v1Db.createSession({
        id: "s-v1",
        vaultId: "vault-upgrade",
        title: "Legacy v1 session",
        runtimeKind: "builtin",
        createdAt: "2026-12-10T10:00:00.000Z",
      });
      v1Db.appendTurn({
        id: "t-v1",
        sessionId: "s-v1",
        role: "assistant",
        contentPreview: "Indexed legacy synthesis note",
        producedCommits: ["commit-v1", "42"],
        touchedPaths: ["notes/legacy.md"],
        createdAt: "2026-12-10T10:01:00.000Z",
      });
    } finally {
      v1Db.close();
    }

    // Re-open with full current migrations (v2 episodic backfill + v3 session_goals + v4 acp + v5 context_snapshots).
    const v2Db = await openHarnessDatabase({ filename: dbFile });
    try {
      expect(HARNESS_SCHEMA_VERSION).toBe(5);
      const migrations = v2Db.getAppliedMigrations();
      expect(migrations.map((m) => m.version)).toEqual([1, 2, 3, 4, 5]);
      expect(v2Db.checkIntegrity()).toEqual({ ok: true, messages: ["ok"] });

      // Idempotency check: re-running migrations applies nothing.
      expect(applyHarnessMigrations(v2Db.adapter, HARNESS_MIGRATIONS)).toEqual(
        [],
      );

      // Re-running v2 SQL statements directly remains safe/idempotent.
      const v2Migration = HARNESS_MIGRATIONS[1]!;
      for (const sql of v2Migration.upSql) {
        v2Db.adapter.exec(sql);
      }

      const store = createEpisodicMemoryStore(v2Db);
      const byCommit = store.queryEpisodes({ producedCommitId: "commit-v1" });
      expect(byCommit).toHaveLength(1);
      expect(byCommit[0]?.id).toBe("t-v1");

      const bySeq = store.queryEpisodes({ producedCommitId: "42" });
      expect(bySeq).toHaveLength(1);
      expect(bySeq[0]?.id).toBe("t-v1");

      const byPath = store.queryEpisodes({ touchedPath: "notes/legacy.md" });
      expect(byPath).toHaveLength(1);

      const ftsHits = store.searchFts("legacy synthesis");
      expect(ftsHits).toHaveLength(1);
      expect(ftsHits[0]?.id).toBe("t-v1");
      expect(ftsHits[0]?.producedCommits).toEqual(["commit-v1", "42"]);
      expect(ftsHits[0]?.touchedPaths).toEqual(["notes/legacy.md"]);
    } finally {
      v2Db.close();
    }
  });

  test("records immutable Decision and ToolCall rows, enforces append-only, and protects referenced blobs from GC", async () => {
    const dir = makeTempDir();
    const db = await openHarnessDatabase({
      filename: join(dir, "harness.sqlite"),
    });
    const blobStore = createVaultBlobStore({ blobsDir: join(dir, "blobs") });

    try {
      const store = createEpisodicMemoryStore(db);
      const decisionBlob = await blobStore.put("Full decision rationale blob");
      const toolBlob = await blobStore.put("Large tool output blob payload");

      db.createSession({
        id: "s-main",
        vaultId: "vault-1",
        title: "Architecture session",
        runtimeKind: "builtin",
        createdAt: "2026-12-14T08:00:00.000Z",
      });

      const t1 = store.recordTurn({
        id: "t-1",
        sessionId: "s-main",
        role: "user",
        contentPreview: "Investigate episodic store layout",
        createdAt: "2026-12-14T08:01:00.000Z",
      });

      const d1 = store.recordDecision({
        id: "dec-1",
        sessionId: "s-main",
        turnId: t1.id,
        agentId: "worker-core",
        title: "Keep episodic logs strictly in harness.sqlite",
        rationale: "Upholds ADR-0011 three-store separation and K-9 privacy",
        status: "accepted",
        blobSha256: decisionBlob.sha256,
        producedCommits: ["commit-101"],
        touchedPaths: ["docs/adr-0011.md"],
        metadata: { issue: 84 },
        createdAt: "2026-12-14T08:02:00.000Z",
      });

      const tc1 = store.recordToolCall({
        id: "tc-1",
        sessionId: "s-main",
        turnId: t1.id,
        agentId: "worker-core",
        toolName: "read_file",
        callId: "call-001",
        status: "success",
        durationMs: 14,
        inputPreview: "path=docs/adr-0011.md",
        outputPreview: "Read 60 lines from ADR-0011",
        blobSha256: toolBlob.sha256,
        producedCommits: ["commit-101", "101"],
        touchedPaths: [
          "docs/adr-0011.md",
          "packages/core/src/harness/schema.ts",
        ],
        createdAt: "2026-12-14T08:03:00.000Z",
      });

      expect(d1.status).toBe("accepted");
      expect(d1.blobSha256).toBe(decisionBlob.sha256);
      expect(d1.producedCommits).toEqual(["commit-101"]);
      expect(d1.touchedPaths).toEqual(["docs/adr-0011.md"]);

      expect(tc1.toolName).toBe("read_file");
      expect(tc1.callId).toBe("call-001");
      expect(tc1.durationMs).toBe(14);
      expect(tc1.blobSha256).toBe(toolBlob.sha256);
      expect(tc1.errorCode).toBeNull();
      expect(tc1.producedCommits).toEqual(["commit-101", "101"]);
      expect(tc1.touchedPaths).toEqual([
        "docs/adr-0011.md",
        "packages/core/src/harness/schema.ts",
      ]);

      // Direct SQL UPDATE is forbidden by append-only triggers.
      expect(() =>
        db.adapter
          .prepare("UPDATE decisions SET title = ? WHERE id = ?")
          .run("tampered", "dec-1"),
      ).toThrow(/append-only/);
      expect(() =>
        db.adapter
          .prepare("UPDATE tool_calls SET status = ? WHERE id = ?")
          .run("error", "tc-1"),
      ).toThrow(/append-only/);

      // Blob GC preserves blobs referenced by decisions and tool_calls.
      const gcReport = await collectUnreferencedBlobs(blobStore, db);
      expect(gcReport.referencedCount).toBe(2);
      expect(gcReport.deletedCount).toBe(0);
      expect(await blobStore.has(decisionBlob.sha256)).toBe(true);
      expect(await blobStore.has(toolBlob.sha256)).toBe(true);

      // Mismatched session/turn linkage is rejected.
      db.createSession({
        id: "s-other",
        vaultId: "vault-1",
        runtimeKind: "builtin",
      });
      expect(() =>
        store.recordDecision({
          sessionId: "s-other",
          turnId: "t-1",
          title: "Invalid cross-session decision",
        }),
      ).toThrow(/does not belong to session/);

      // Forked session inherits ancestor turn lineage and can attach episodes to it.
      const forked = db.forkSession({
        sourceSessionId: "s-main",
        newSessionId: "s-fork",
        atTurnId: "t-1",
      });
      expect(forked.headTurnId).toBe("t-1");
      const forkDecision = store.recordDecision({
        id: "dec-fork",
        sessionId: "s-fork",
        turnId: "t-1",
        agentId: "worker-fork",
        title: "Forked branch decision",
        createdAt: "2026-12-14T08:04:00.000Z",
      });
      expect(forkDecision.sessionId).toBe("s-fork");

      // Session timeline assembles chronological turns, decisions, and tool calls.
      const timeline = store.getSessionTimeline("s-main");
      expect(timeline.turns.map((t) => t.id)).toEqual(["t-1"]);
      expect(timeline.decisions.map((d) => d.id)).toEqual([
        "dec-1",
        "dec-fork",
      ]);
      expect(timeline.toolCalls.map((tc) => tc.id)).toEqual(["tc-1"]);
      expect(timeline.entries.map((e) => e.id)).toEqual([
        "t-1",
        "dec-1",
        "tc-1",
        "dec-fork",
      ]);

      // Deleting the forked child session cleans its own decisions on shared
      // ancestor turn t-1 while keeping t-1 and s-main's dec-1 intact.
      expect(db.deleteSession("s-fork")).toBe(true);
      expect(store.getDecision("dec-fork")).toBeUndefined();
      expect(store.getDecision("dec-1")?.id).toBe("dec-1");
      expect(store.searchFts("Forked branch decision")).toEqual([]);
    } finally {
      db.close();
    }
  });

  test("supports structured filters, FTS5 search, hostile FTS query escaping, and cascade cleanup", async () => {
    const db = await openHarnessDatabase({ filename: ":memory:" });
    try {
      const store = createEpisodicMemoryStore(db);
      db.createSession({
        id: "s-query",
        vaultId: "vault-q",
        runtimeKind: "acp",
        createdAt: "2026-12-14T09:00:00.000Z",
      });

      store.recordTurn({
        id: "t-q1",
        sessionId: "s-query",
        role: "user",
        contentPreview: "Check QCCE closure performance",
        producedCommits: ["commit-alpha"],
        touchedPaths: ["packages/core/src/retrieval/qcce-pipeline.ts"],
        createdAt: "2026-12-14T09:01:00.000Z",
      });
      store.recordTurn({
        id: "t-q2",
        sessionId: "s-query",
        role: "assistant",
        contentPreview: "Prepared FTS5 index migration",
        producedCommits: ["commit-beta"],
        touchedPaths: ["packages/core/src/harness/schema.ts"],
        createdAt: "2026-12-14T09:05:00.000Z",
      });

      store.recordDecision({
        id: "d-q1",
        sessionId: "s-query",
        turnId: "t-q1",
        agentId: "planner",
        title: "Use unicode61 tokenizer for episodic_fts",
        rationale: "Matches vault_database.ts FTS5 semantics",
        status: "accepted",
        producedCommits: ["commit-beta"],
        touchedPaths: ["packages/core/src/harness/schema.ts"],
        createdAt: "2026-12-14T09:06:00.000Z",
      });

      store.recordToolCall({
        id: "tc-q1",
        sessionId: "s-query",
        turnId: "t-q2",
        agentId: "executor",
        toolName: "run_command",
        callId: "c-run-1",
        status: "error",
        durationMs: 250,
        inputPreview: "just test",
        outputPreview: "Timeout waiting for FTS fixture",
        errorCode: "ETIMEDOUT",
        producedCommits: ["commit-gamma"],
        touchedPaths: ["tests/unit/episodic-memory.test.ts"],
        createdAt: "2026-12-14T09:08:00.000Z",
      });

      // Filter by agentId, toolName, producedCommitId, touchedPath, sinceIso, limit.
      expect(
        store.queryEpisodes({ agentId: "planner" }).map((e) => e.id),
      ).toEqual(["d-q1"]);
      expect(
        store.queryEpisodes({ toolName: "run_command" }).map((e) => e.id),
      ).toEqual(["tc-q1"]);
      expect(
        store
          .queryEpisodes({ producedCommitId: "commit-beta" })
          .map((e) => e.id),
      ).toEqual(["t-q2", "d-q1"]);
      expect(
        store
          .queryEpisodes({ touchedPath: "packages/core/src/harness/schema.ts" })
          .map((e) => e.id),
      ).toEqual(["t-q2", "d-q1"]);
      expect(
        store
          .queryEpisodes({ sinceIso: "2026-12-14T09:06:00.000Z", limit: 1 })
          .map((e) => e.id),
      ).toEqual(["d-q1"]);
      expect(
        store
          .queryEpisodes({
            sinceIso: "2026-12-14T09:06:00.000Z",
            order: "desc",
            limit: 1,
          })
          .map((e) => e.id),
      ).toEqual(["tc-q1"]);

      // FTS5 search combined with structured filters.
      const ftsMigration = store.searchFts("unicode61");
      expect(ftsMigration.map((h) => h.id)).toEqual(["d-q1"]);

      const ftsByCommit = store.searchFts("FTS5", {
        producedCommitId: "commit-beta",
      });
      expect(ftsByCommit.map((h) => h.id).sort()).toEqual(["d-q1", "t-q2"]);

      const ftsByTool = store.searchFts("ETIMEDOUT", {
        toolName: "run_command",
      });
      expect(ftsByTool.map((h) => h.id)).toEqual(["tc-q1"]);

      // Hostile/malformed FTS5 operator queries never crash.
      for (const hostile of [
        "",
        "   ",
        '*** ??? "" () : ^ - +',
        'foo:bar "unclosed (',
        "AND OR NOT NEAR",
        "episodic_fts; DROP TABLE decisions;--",
      ]) {
        expect(() => store.searchFts(hostile)).not.toThrow();
      }
      expect(store.searchFts('*** ??? "" () : ^ - +')).toEqual([]);

      // Deleting the session cascades and clears FTS entries cleanly.
      expect(db.deleteSession("s-query")).toBe(true);
      expect(store.searchFts("unicode61")).toEqual([]);
      expect(store.queryEpisodes({ sessionId: "s-query" })).toEqual([]);
    } finally {
      db.close();
    }
  });

  test("enforces KVCS K-10 secret and host-path redaction on write and query", async () => {
    const db = await openHarnessDatabase({ filename: ":memory:" });
    try {
      const apiKey = ["sk", "proj", "AlphaSecretKey987654"].join("-");
      const ghToken = ["ghp", "1234567890abcdefghij"].join("_");
      const knownPass = ["vault", "passphrase", "xyz987"].join("-");
      const jwt = [
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
        "eyJzdWIiOiJ1c2VyLTEyMyJ9",
        "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
      ].join(".");
      const pem = [
        ["-----BEGIN", "RSA", "PRIVATE", "KEY-----"].join(" "),
        "MIIBOgIBAAJBALeFakeKeyMaterialLineOne",
        ["-----END", "RSA", "PRIVATE", "KEY-----"].join(" "),
      ].join("\n");

      const sampleRaw = [
        `Authorization: Bearer ${apiKey}`,
        `proxy=https://alice:topsecret@proxy.internal:8080`,
        `token=${ghToken}`,
        `jwt=${jwt}`,
        `secret_b64=${Buffer.from(knownPass, "utf8").toString("base64")}`,
        `pem=${pem}`,
        `unix=/home/alice/.ssh/id_rsa`,
        `win=C:\\Users\\alice\\secrets.txt`,
        `url=file:///Users/alice/private/note.md`,
        `vault=docs/adr-0011.md`,
      ].join(" | ");

      const cleaned = redactSecretsAndPaths(sampleRaw, {
        knownSecrets: [knownPass],
      });
      expect(cleaned).not.toContain(apiKey);
      expect(cleaned).not.toContain(ghToken);
      expect(cleaned).not.toContain(knownPass);
      expect(cleaned).not.toContain("topsecret");
      expect(cleaned).not.toContain(jwt);
      expect(cleaned).not.toContain("MIIBOgIBAAJBALeFakeKeyMaterialLineOne");
      expect(cleaned).not.toContain("/home/alice/.ssh/id_rsa");
      expect(cleaned).not.toContain("C:\\Users\\alice\\secrets.txt");
      expect(cleaned).not.toContain("file:///Users/alice/private/note.md");
      expect(cleaned).toContain("docs/adr-0011.md");
      expect(cleaned).toContain("[REDACTED]");
      expect(cleaned).toContain("[REDACTED_PATH]");
      expect(cleaned).toContain("[REDACTED_PRIVATE_KEY]");

      // Path '@' is preserved and repetitive strings without '://' execute linearly.
      expect(
        redactSecretsAndPaths("https://example.com/notes/@team-mention"),
      ).toBe("https://example.com/notes/@team-mention");
      expect(redactSecretsAndPaths("A".repeat(20_000))).toHaveLength(20_000);

      const store = createEpisodicMemoryStore(db, {
        redaction: { knownSecrets: [knownPass] },
      });
      db.createSession({
        id: "s-k10",
        vaultId: "vault-k10",
        runtimeKind: "builtin",
      });

      const turn = store.recordTurn({
        id: "t-k10",
        sessionId: "s-k10",
        role: "assistant",
        contentPreview: `Checked docs/adr-0011.md with Bearer ${apiKey} at /home/alice/.env`,
        touchedPaths: ["docs/adr-0011.md", "/home/alice/.env"],
        metadata: {
          authHeader: "opaque-session-value",
          nested: { apiKey: "plain-string-value", safeLabel: "ok" },
        },
      });
      expect(turn.contentPreview).not.toContain(apiKey);
      expect(turn.contentPreview).not.toContain("/home/alice/.env");
      expect(turn.contentPreview).toContain("docs/adr-0011.md");
      expect(turn.touchedPaths).toEqual([
        "docs/adr-0011.md",
        "[REDACTED_PATH]",
      ]);
      expect(turn.metadata).toEqual({
        authHeader: "[REDACTED]",
        nested: { apiKey: "[REDACTED]", safeLabel: "ok" },
      });

      const tc = store.recordToolCall({
        id: "tc-k10",
        sessionId: "s-k10",
        turnId: "t-k10",
        toolName: "http_fetch",
        callId: "call-k10",
        status: "error",
        inputPreview: `x-api-key=${ghToken}`,
        outputPreview: `Rejected https://user:secretpass@api.example.com/v1 with ${knownPass}`,
        errorCode: `ERR_AUTH_${apiKey}`,
      });
      expect(tc.inputPreview).not.toContain(ghToken);
      expect(tc.outputPreview).not.toContain("secretpass");
      expect(tc.outputPreview).not.toContain(knownPass);
      expect(tc.errorCode).not.toContain(apiKey);

      // Secret tokens must NOT be searchable in FTS5 because they were scrubbed pre-index.
      expect(store.searchFts(apiKey)).toEqual([]);
      expect(store.searchFts(ghToken)).toEqual([]);
      expect(store.searchFts("secretpass")).toEqual([]);
      // Non-secret Vault path remains searchable.
      expect(store.searchFts("adr-0011").map((h) => h.id)).toEqual(["t-k10"]);

      // Defense-in-depth: even if a raw row bypassed write redaction, query-time redaction scrubs it.
      db.appendTurn({
        id: "t-raw-bypass",
        sessionId: "s-k10",
        role: "tool",
        contentPreview: `Direct raw write leaked ${apiKey} and /srv/private/key.pem`,
      });
      const hits = store.searchFts("Direct raw write");
      expect(hits).toHaveLength(1);
      expect(hits[0]?.summary).not.toContain(apiKey);
      expect(hits[0]?.summary).not.toContain("/srv/private/key.pem");
      expect(hits[0]?.summary).toContain("[REDACTED]");
      expect(hits[0]?.summary).toContain("[REDACTED_PATH]");
    } finally {
      db.close();
    }
  });

  test("enforces strict Three-Store Separation and read-only cross-DB commit join against vault.sqlite", async () => {
    const dir = makeTempDir();
    const vaultDbPath = join(dir, "vault.sqlite");
    const harnessDbPath = join(dir, "harness.sqlite");

    // Populate vault.sqlite with one real KVCS commit via the sanctioned ledger writer.
    const vaultDb = await openVaultDatabase({ filename: vaultDbPath });
    const ledger = await openKvcsVaultLedger({
      database: vaultDb,
      repoId: "episodic-sep-test",
    });
    const realCommit = ledger.appendCommit({
      commitId: "kvcs:commit-real-1",
      author: "hiro",
      ops: [],
      createdAt: "2026-12-14T07:00:00.000Z",
    });
    const storedRealCommit = vaultDb.getKvcsCommitById(realCommit.commitId)!;
    const initialCommitCount = vaultDb.listKvcsCommits().length;
    expect(initialCommitCount).toBe(1);
    ledger.close();
    vaultDb.close();

    const harnessDb = await openHarnessDatabase({ filename: harnessDbPath });
    try {
      // harness.sqlite must not contain KVCS semantic tables.
      const harnessTables = harnessDb.adapter
        .prepare<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table'",
        )
        .all()
        .map((r) => String(r.name));
      expect(harnessTables).not.toContain("kvcs_commits");
      expect(harnessTables).not.toContain("kvcs_commit_parents");
      expect(harnessTables).not.toContain("doc_locators");
      expect(harnessTables).not.toContain("source_chunks");

      const store = createEpisodicMemoryStore(harnessDb);
      harnessDb.createSession({
        id: "s-sep",
        vaultId: "vault-sep",
        runtimeKind: "builtin",
      });
      const turn = store.recordTurn({
        id: "t-sep",
        sessionId: "s-sep",
        role: "assistant",
        contentPreview: "Linked grounded commit",
        producedCommits: [realCommit.commitId],
      });
      const dec = store.recordDecision({
        id: "d-sep",
        sessionId: "s-sep",
        turnId: turn.id,
        title: "Reference commit by sequence and missing commit",
        producedCommits: [String(realCommit.commitSeq), "kvcs:ungrounded-999"],
        blobSha256: sha256Hex("decision-sep"),
      });
      expect(dec.producedCommits).toEqual([
        String(realCommit.commitSeq),
        "kvcs:ungrounded-999",
      ]);

      // Cross-DB read-only join verifies linked commits without mutating vault.sqlite.
      const joined = store.describeLinkedCommitsWithVault(vaultDbPath, {
        sessionId: "s-sep",
      });
      expect(joined).toHaveLength(3);

      const byCommitId = joined.find(
        (j) => j.episodeId === "t-sep" && j.commitId === realCommit.commitId,
      );
      expect(byCommitId?.existsInVault).toBe(true);
      expect(byCommitId?.vaultCommitSeq).toBe(realCommit.commitSeq);
      expect(byCommitId?.vaultAuthor).toBe("hiro");
      expect(byCommitId?.vaultPayloadSha256).toBe(
        storedRealCommit.payloadSha256,
      );

      const byCommitSeq = joined.find(
        (j) =>
          j.episodeId === "d-sep" &&
          j.commitId === String(realCommit.commitSeq),
      );
      expect(byCommitSeq?.existsInVault).toBe(true);
      expect(byCommitSeq?.vaultCommitSeq).toBe(realCommit.commitSeq);

      const missing = joined.find((j) => j.commitId === "kvcs:ungrounded-999");
      expect(missing?.existsInVault).toBe(false);
      expect(missing?.vaultCommitSeq).toBeNull();
      expect(missing?.vaultAuthor).toBeNull();
    } finally {
      harnessDb.close();
    }

    // Verify vault.sqlite has zero extra commits or episodic pollution.
    const verifyVault = await openVaultDatabase({
      filename: vaultDbPath,
      readonly: true,
    });
    try {
      expect(verifyVault.listKvcsCommits()).toHaveLength(initialCommitCount);
      const vaultTables = verifyVault.adapter
        .prepare<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table'",
        )
        .all()
        .map((r) => String(r.name));
      expect(vaultTables).not.toContain("decisions");
      expect(vaultTables).not.toContain("tool_calls");
      expect(vaultTables).not.toContain("episodic_fts");
    } finally {
      verifyVault.close();
    }
  });

  test("works cleanly on node:sqlite driver", async () => {
    const dir = makeTempDir("kveria-episodic-node-");
    const db = await openHarnessDatabase({
      filename: join(dir, "node-harness.sqlite"),
      driver: "node:sqlite",
    });
    try {
      expect(db.driver).toBe("node:sqlite");
      const store = createEpisodicMemoryStore(db);
      db.createSession({
        id: "s-node",
        vaultId: "vault-node",
        runtimeKind: "builtin",
      });
      const turn = store.recordTurn({
        id: "t-node",
        sessionId: "s-node",
        role: "user",
        contentPreview: "Node SQLite episodic test",
      });
      store.recordToolCall({
        id: "tc-node",
        sessionId: "s-node",
        turnId: turn.id,
        toolName: "search_notes",
        callId: "call-node-1",
        status: "success",
        durationMs: 7,
        outputPreview: "Found 3 matching notes",
        producedCommits: ["c-node-1"],
      });
      expect(store.searchFts("matching notes").map((h) => h.id)).toEqual([
        "tc-node",
      ]);
      expect(
        store.queryEpisodes({ producedCommitId: "c-node-1" }).map((e) => e.id),
      ).toEqual(["tc-node"]);
    } finally {
      db.close();
    }
  });
});
