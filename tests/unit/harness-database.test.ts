import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveHarnessStoragePaths } from "@kveria/core";
import {
  applyHarnessMigrations,
  collectUnreferencedBlobs,
  createVaultBlobStore,
  HARNESS_MIGRATIONS,
  HARNESS_SCHEMA_VERSION,
  openHarnessDatabase,
  openSqliteAdapter,
  openVaultDatabase,
} from "@kveria/storage";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-harness-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

async function expectRejects(
  promise: Promise<unknown>,
  pattern?: RegExp,
): Promise<void> {
  try {
    await promise;
    expect.unreachable("Expected promise to reject.");
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    if (pattern !== undefined) {
      expect(message).toMatch(pattern);
    }
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Vault Harness SQLite & Content-Addressed Blob Store", () => {
  test("resolveHarnessStoragePaths resolves XDG/KVERIA paths and validates vaultId", () => {
    const paths = resolveHarnessStoragePaths("  research_01  ", {
      XDG_DATA_HOME: "/xdg/data",
    });

    expect(paths.vaultId).toBe("research_01");
    expect(paths.dataDir).toBe("/xdg/data/kveria/vaults/research_01");
    expect(paths.harnessDatabaseFile).toBe(
      "/xdg/data/kveria/vaults/research_01/harness.sqlite",
    );
    expect(paths.blobsDir).toBe("/xdg/data/kveria/vaults/research_01/blobs");

    const overridden = resolveHarnessStoragePaths("starter", {
      KVERIA_DATA_PATH: "/override/data",
    });
    expect(overridden.harnessDatabaseFile).toBe(
      "/override/data/vaults/starter/harness.sqlite",
    );
    expect(overridden.blobsDir).toBe("/override/data/vaults/starter/blobs");

    for (const invalidId of [
      "",
      "   ",
      "../escape",
      "UpperCase",
      "-leading-dash",
      "a".repeat(65),
    ]) {
      expect(() => resolveHarnessStoragePaths(invalidId)).toThrow();
    }
  });

  test("opens WAL harness.sqlite with foreign_keys, idempotent migrations, and shutdown WAL truncation", async () => {
    const dir = makeTempDir();
    const dbFile = join(dir, "vaults", "alpha", "harness.sqlite");
    const walFile = `${dbFile}-wal`;

    const db = await openHarnessDatabase({ filename: dbFile });
    try {
      expect(db.driver).toBe("bun:sqlite");
      expect(db.filename).toBe(dbFile);
      expect(db.getJournalMode()).toBe("wal");
      expect(db.checkIntegrity()).toEqual({ ok: true, messages: ["ok"] });

      const fkRows = db.adapter.pragma<{ foreign_keys: number }>(
        "foreign_keys",
      );
      expect(fkRows[0]?.foreign_keys).toBe(1);

      expect(db.getAppliedMigrations()).toHaveLength(HARNESS_MIGRATIONS.length);
      expect(HARNESS_SCHEMA_VERSION).toBe(3);
      expect(db.getAppliedMigrations().at(-1)?.version).toBe(
        HARNESS_SCHEMA_VERSION,
      );

      // Re-applying migrations is idempotent.
      const secondRun = applyHarnessMigrations(db.adapter, HARNESS_MIGRATIONS);
      expect(secondRun).toHaveLength(0);

      // Foreign key constraint blocks referencing missing prompt revision.
      expect(() =>
        db.createSession({
          id: "sess-bad-fk",
          vaultId: "alpha",
          runtimeKind: "builtin",
          pinnedPromptRevisionSha256: "f".repeat(64),
        }),
      ).toThrow();

      db.createSession({
        id: "sess-persist",
        vaultId: "alpha",
        title: "Persisted session",
        runtimeKind: "builtin",
      });
      db.appendTurn({
        id: "turn-persist",
        sessionId: "sess-persist",
        role: "user",
        contentPreview: "Persist across WAL truncation",
      });
    } finally {
      db.close();
    }

    if (existsSync(walFile)) {
      expect(statSync(walFile).size).toBe(0);
    }

    const reader = await openHarnessDatabase({
      filename: dbFile,
      readonly: true,
    });
    try {
      expect(reader.getSession("sess-persist")?.headTurnId).toBe(
        "turn-persist",
      );
      expect(reader.getSessionLineage("sess-persist")).toHaveLength(1);
      expect(reader.checkIntegrity()).toEqual({ ok: true, messages: ["ok"] });
    } finally {
      reader.close();
    }
  });

  test("migrations roll back atomically on failure", async () => {
    const adapter = await openSqliteAdapter({ filename: ":memory:" });
    try {
      const applied = applyHarnessMigrations(adapter, HARNESS_MIGRATIONS);
      expect(applied).toHaveLength(HARNESS_MIGRATIONS.length);

      expect(() =>
        applyHarnessMigrations(adapter, [
          ...HARNESS_MIGRATIONS,
          {
            version: HARNESS_SCHEMA_VERSION + 1,
            name: "broken_harness_migration",
            upSql: [
              "CREATE TABLE partial_harness_table (id INTEGER PRIMARY KEY);",
              "INVALID SQL STATEMENT;",
            ],
          },
        ]),
      ).toThrow();

      const partialTable = adapter
        .prepare<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'partial_harness_table'",
        )
        .get();
      expect(partialTable).toBeUndefined();
    } finally {
      adapter.close();
    }
  });

  test("enforces append-only turns, zero-copy /fork, pointer-move /rewind, and safe session deletion", async () => {
    const db = await openHarnessDatabase({ filename: ":memory:" });
    try {
      const rev1 = sha256Hex("zone1a+zone1b-v1");
      db.createPromptRevision({
        sha256: rev1,
        zone1aBytes: 1024,
        zone1bBytes: 512,
        authorKind: "agent",
        rationale: "Initial policy snapshot",
      });
      expect(db.getPromptRevision(rev1)?.approvedBy).toBeNull();

      const approved = db.approvePromptRevision(rev1, "user:hiro");
      expect(approved.approvedBy).toBe("user:hiro");
      expect(() => db.approvePromptRevision(rev1, "user:other")).toThrow();

      const s1 = db.createSession({
        id: "s1",
        vaultId: "vault-main",
        title: "Primary Session",
        runtimeKind: "builtin",
        pinnedPromptRevisionSha256: rev1,
        createdAt: "2026-12-14T10:00:00.000Z",
      });
      expect(s1.headTurnId).toBeNull();

      db.appendTurn({
        id: "t1",
        sessionId: "s1",
        role: "user",
        contentPreview: "Summarize ADR-0011",
        promptRevisionSha256: rev1,
        createdAt: "2026-12-14T10:00:01.000Z",
      });
      db.appendTurn({
        id: "t2",
        sessionId: "s1",
        role: "assistant",
        contentPreview: "ADR-0011 defines Three-Zone prefix caching",
        zone2Snapshot: "active_note: adr-0011.md",
        producedCommits: ["commit-1"],
        touchedPaths: ["docs/adr-0011.md"],
        createdAt: "2026-12-14T10:00:02.000Z",
      });
      db.appendTurn({
        id: "t3",
        sessionId: "s1",
        role: "user",
        contentPreview: "Draft schema migration",
        createdAt: "2026-12-14T10:00:03.000Z",
      });

      expect(db.getSession("s1")?.headTurnId).toBe("t3");
      expect(db.getSessionLineage("s1").map((t) => t.id)).toEqual([
        "t1",
        "t2",
        "t3",
      ]);

      // Append-only trigger blocks direct SQL UPDATE on turns.
      expect(() =>
        db.adapter
          .prepare("UPDATE turns SET content_preview = ? WHERE id = ?")
          .run("tampered", "t2"),
      ).toThrow(/append-only/);

      // Zero-copy /fork at t2 creates s2 without copying turns.
      const s2 = db.forkSession({
        sourceSessionId: "s1",
        newSessionId: "s2",
        atTurnId: "t2",
        title: "Forked exploration",
        createdAt: "2026-12-14T10:00:04.000Z",
      });
      expect(s2.headTurnId).toBe("t2");
      expect(s2.forkedFromSessionId).toBe("s1");
      expect(s2.pinnedPromptRevisionSha256).toBe(rev1);

      const totalTurnsAfterFork = db.adapter
        .prepare<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM turns")
        .get();
      expect(totalTurnsAfterFork?.cnt).toBe(3);

      db.appendTurn({
        id: "t4",
        sessionId: "s2",
        role: "user",
        contentPreview: "Explore alternative FTS ranking",
        createdAt: "2026-12-14T10:00:05.000Z",
      });
      expect(db.getSessionLineage("s2").map((t) => t.id)).toEqual([
        "t1",
        "t2",
        "t4",
      ]);

      // Pointer-move /rewind moves s1 head back to t1 without deleting t2 or t3.
      const rewound = db.rewindSession({
        sessionId: "s1",
        targetTurnId: "t1",
        updatedAt: "2026-12-14T10:00:06.000Z",
      });
      expect(rewound.headTurnId).toBe("t1");
      expect(db.getSessionLineage("s1").map((t) => t.id)).toEqual(["t1"]);
      expect(db.getTurn("t2")?.id).toBe("t2");
      expect(db.getTurn("t3")?.id).toBe("t3");

      // Cannot rewind to a turn that is not an ancestor of current head.
      expect(() =>
        db.rewindSession({ sessionId: "s1", targetTurnId: "t4" }),
      ).toThrow();
      expect(() =>
        db.rewindSession({ sessionId: "s1", targetTurnId: "t2" }),
      ).toThrow();

      // Appending after rewind creates a new branch from t1.
      db.appendTurn({
        id: "t5",
        sessionId: "s1",
        role: "assistant",
        contentPreview: "Branched reply after rewind",
        createdAt: "2026-12-14T10:00:07.000Z",
      });
      expect(db.getSessionLineage("s1").map((t) => t.id)).toEqual(["t1", "t5"]);

      // FTS5 search finds indexed turns and sanitizes hostile syntax.
      expect(db.searchTurnsFts("Three-Zone").map((h) => h.id)).toEqual(["t2"]);
      expect(() => db.searchTurnsFts('foo:bar "unclosed (')).not.toThrow();

      // Deleting s1 preserves shared ancestors (t1, t2) used by s2, pruning t5 and t3.
      expect(db.deleteSession("s1")).toBe(true);
      expect(db.deleteSession("s1")).toBe(false);
      expect(db.getSession("s1")).toBeUndefined();
      expect(db.getTurn("t1")).toBeDefined();
      expect(db.getTurn("t2")).toBeDefined();
      expect(db.getTurn("t4")).toBeDefined();
      expect(db.getTurn("t3")).toBeUndefined();
      expect(db.getTurn("t5")).toBeUndefined();
      expect(db.getSessionLineage("s2").map((t) => t.id)).toEqual([
        "t1",
        "t2",
        "t4",
      ]);
    } finally {
      db.close();
    }
  });

  test("withReadOnlyVaultJoin executes safe cross-DB reads and blocks mixed-DB writes", async () => {
    const dir = makeTempDir();
    const vaultDbPath = join(dir, "vault.sqlite");
    const harnessDbPath = join(dir, "harness.sqlite");

    const vaultDb = await openVaultDatabase({ filename: vaultDbPath });
    vaultDb.upsertLocator({
      docId: "doc-adr-11",
      sourceRefId: "src-docs",
      relativePath: "docs/adr-0011.md",
      canonicalPath: "docs/adr-0011.md",
      contentSha256: "a".repeat(64),
      byteSize: 2048,
      mtimeMs: 1_700_000_000_000,
      osFileId: null,
      chunkHashes: [],
      status: "active",
      mediaKind: "text",
      updatedAt: "2026-12-14T10:00:00.000Z",
    });
    vaultDb.close();

    const harnessDb = await openHarnessDatabase({ filename: harnessDbPath });
    try {
      harnessDb.createSession({
        id: "s-join",
        vaultId: "vault-main",
        runtimeKind: "builtin",
      });
      harnessDb.appendTurn({
        id: "t-join",
        sessionId: "s-join",
        role: "assistant",
        contentPreview: "Referenced docs/adr-0011.md",
        touchedPaths: ["docs/adr-0011.md"],
      });

      const joined = harnessDb.withReadOnlyVaultJoin(vaultDbPath, (ctx) => {
        expect(ctx.alias).toBe("vault_ro");
        const rows = ctx.query<{
          turn_id: string;
          doc_id: string;
          canonical_path: string;
        }>(
          `SELECT t.id AS turn_id, v.doc_id, v.canonical_path
           FROM turns t
           JOIN vault_ro.doc_locators v
             ON EXISTS (
               SELECT 1 FROM json_each(t.touched_paths_json) p
               WHERE p.value = v.canonical_path
             )
           WHERE t.id = ?`,
          "t-join",
        );

        // Writes to either attached vault_ro or main harness DB are blocked.
        expect(() =>
          ctx.query(
            "INSERT INTO vault_ro.vault_meta (key, value, updated_at) VALUES ('bad', '1', 'now')",
          ),
        ).toThrow();
        expect(() =>
          ctx.query(
            "INSERT INTO sessions (id, vault_id, runtime_kind, created_at, updated_at) VALUES ('bad', 'v', 'builtin', 'now', 'now')",
          ),
        ).toThrow();

        return rows;
      });

      expect(joined).toEqual([
        {
          turn_id: "t-join",
          doc_id: "doc-adr-11",
          canonical_path: "docs/adr-0011.md",
        },
      ]);

      // After join completes, vault_ro is detached and harnessDb is writable again.
      expect(() =>
        harnessDb.adapter.prepare("SELECT * FROM vault_ro.doc_locators").all(),
      ).toThrow();
      harnessDb.appendTurn({
        id: "t-after-join",
        sessionId: "s-join",
        role: "user",
        contentPreview: "Writes resumed cleanly",
      });
      expect(harnessDb.getSession("s-join")?.headTurnId).toBe("t-after-join");

      // Validation rejects missing paths, :memory:, unsafe aliases, and async callbacks.
      expect(() =>
        harnessDb.withReadOnlyVaultJoin(":memory:", () => []),
      ).toThrow();
      expect(() =>
        harnessDb.withReadOnlyVaultJoin(join(dir, "missing.sqlite"), () => []),
      ).toThrow();
      expect(() =>
        harnessDb.withReadOnlyVaultJoin(vaultDbPath, () => [], {
          alias: "main",
        }),
      ).toThrow();
      expect(() =>
        harnessDb.withReadOnlyVaultJoin(vaultDbPath, () => [], {
          alias: "bad; DROP TABLE",
        }),
      ).toThrow();
      expect(() =>
        harnessDb.withReadOnlyVaultJoin(vaultDbPath, () =>
          Promise.resolve("async"),
        ),
      ).toThrow(/synchronous/);
    } finally {
      harnessDb.close();
    }
  });

  test("blob store supports deduplication, bounded/stream reads, integrity verification, and traversal rejection", async () => {
    const dir = makeTempDir();
    const blobsDir = join(dir, "blobs");
    const store = createVaultBlobStore({ blobsDir });

    const payload = "Tool output line\n".repeat(400);
    const first = await store.put(payload);
    expect(first.deduplicated).toBe(false);
    expect(first.sha256).toBe(sha256Hex(payload));
    expect(first.path).toBe(
      join(blobsDir, first.sha256.slice(0, 2), first.sha256),
    );

    const second = await store.put(payload);
    expect(second.deduplicated).toBe(true);
    expect(second.sha256).toBe(first.sha256);

    expect(await store.has(first.sha256)).toBe(true);
    expect(await store.getText(first.sha256)).toBe(payload);
    await expectRejects(
      store.get(first.sha256, { maxBytes: 128 }),
      /exceeds maxBytes/,
    );

    // Bounded read returns a prefix while verifying full-file SHA-256.
    const bounded = await store.readBounded(first.sha256, 32);
    expect(bounded.truncated).toBe(true);
    expect(bounded.totalBytes).toBe(first.byteLength);
    expect(Buffer.from(bounded.bytes).toString("utf8")).toBe(
      payload.slice(0, 32),
    );

    // Streaming read reassembles exact payload.
    const stream = await store.openReadStream(first.sha256, {
      chunkSize: 1024,
    });
    const chunks: Uint8Array[] = [];
    const reader = stream.getReader();
    while (true) {
      const next = await reader.read();
      if (next.done) {
        break;
      }
      chunks.push(next.value);
    }
    expect(Buffer.concat(chunks).toString("utf8")).toBe(payload);

    // Reject path traversal and malformed digests across all methods.
    for (const badHash of [
      "../secret",
      "../../etc/passwd",
      "ab/cd",
      "0".repeat(63),
      "g".repeat(64),
      ` ${"a".repeat(64)}`,
    ]) {
      expect(() => store.resolveBlobPath(badHash)).toThrow();
      await expectRejects(store.has(badHash));
      await expectRejects(store.get(badHash));
      await expectRejects(store.delete(badHash));
    }

    // Corrupting the tail of a blob is caught by get(), readBounded(), and openReadStream().
    const corruptedTail = `${payload.slice(0, -1)}X`;
    writeFileSync(first.path, corruptedTail, "utf8");
    await expectRejects(store.get(first.sha256), /integrity mismatch/);
    await expectRejects(
      store.readBounded(first.sha256, 32),
      /integrity mismatch/,
    );
    const badStream = await store.openReadStream(first.sha256, {
      chunkSize: 1024,
    });
    await expectRejects(new Response(badStream).text(), /integrity mismatch/);
  });

  test("collectUnreferencedBlobs preserves live turn, compaction, revision, and ContextRef pointers while enforcing GC/quota", async () => {
    const dir = makeTempDir();
    const db = await openHarnessDatabase({
      filename: join(dir, "harness.sqlite"),
    });
    let currentTimeMs = 1_700_000_000_000;
    const store = createVaultBlobStore({
      blobsDir: join(dir, "blobs"),
      nowMs: () => currentTimeMs,
    });

    try {
      const liveTurnBlob = await store.put("A".repeat(200));
      const compactionBlob = await store.put("B".repeat(200));
      const revisionBlob = await store.put("C".repeat(200));
      const contextRefDirectBlob = await store.put("D".repeat(200));
      const contextRefEmbeddedBlob = await store.put("E".repeat(200));
      const deadSessionBlob = await store.put("F".repeat(300));
      const orphanOldBlob = await store.put("G".repeat(400));
      const orphanRecentBlob = await store.put("H".repeat(250));

      // Make orphanOldBlob older than orphanRecentBlob for deterministic quota eviction.
      utimesSync(
        orphanOldBlob.path,
        new Date(1_699_999_000_000),
        new Date(1_699_999_000_000),
      );
      utimesSync(
        deadSessionBlob.path,
        new Date(1_699_999_500_000),
        new Date(1_699_999_500_000),
      );
      utimesSync(
        orphanRecentBlob.path,
        new Date(1_699_999_999_000),
        new Date(1_699_999_999_000),
      );

      db.createPromptRevision({
        sha256: sha256Hex("rev-gc"),
        zone1aBytes: 100,
        zone1bBytes: 50,
        rulesBlobSha256: revisionBlob.sha256,
      });

      db.createSession({
        id: "s-live",
        vaultId: "v1",
        runtimeKind: "builtin",
        pinnedPromptRevisionSha256: sha256Hex("rev-gc"),
      });
      db.appendTurn({
        id: "t-live-1",
        sessionId: "s-live",
        role: "tool",
        contentPreview: "Live tool output",
        contentBlobSha256: liveTurnBlob.sha256,
        contentByteLength: liveTurnBlob.byteLength,
      });
      db.recordContextRef({
        id: "cref-1",
        sessionId: "s-live",
        turnId: "t-live-1",
        kind: "compaction_summary",
        blobSha256: contextRefDirectBlob.sha256,
        refJson: JSON.stringify({
          keyBlobs: [contextRefEmbeddedBlob.sha256],
        }),
      });
      db.recordCompactionLog({
        id: "clog-1",
        sessionId: "s-live",
        turnId: "t-live-1",
        freedBytes: 1024,
        summaryBlobSha256: compactionBlob.sha256,
        zone1Bytes: 150,
        zone2Bytes: 80,
        zone3Bytes: 300,
        cachedTokens: 120,
      });

      // Create and delete a second session so its turn blob becomes unreferenced.
      db.createSession({
        id: "s-dead",
        vaultId: "v1",
        runtimeKind: "builtin",
      });
      db.appendTurn({
        id: "t-dead-1",
        sessionId: "s-dead",
        role: "tool",
        contentPreview: "Ephemeral session blob",
        contentBlobSha256: deadSessionBlob.sha256,
        contentByteLength: deadSessionBlob.byteLength,
      });
      db.deleteSession("s-dead");

      // Dry-run GC with quota 1500 bytes (total = 1000 live + 950 unreferenced = 1950).
      // Evicting orphanOldBlob (400) + deadSessionBlob (300) brings total to 1250 <= 1500.
      const dryRun = await collectUnreferencedBlobs(store, db, {
        dryRun: true,
        maxTotalBytes: 1500,
      });
      expect(dryRun.scannedCount).toBe(8);
      expect(dryRun.referencedCount).toBe(5);
      expect(dryRun.deletedHashes).toEqual([
        orphanOldBlob.sha256,
        deadSessionBlob.sha256,
      ]);
      expect(dryRun.retainedBytes).toBe(1250);
      expect(dryRun.quotaSatisfied).toBe(true);
      expect(await store.has(orphanOldBlob.sha256)).toBe(true);

      // minAgeMs prevents deleting very fresh unreferenced blobs.
      const ageProtected = await collectUnreferencedBlobs(store, db, {
        minAgeMs: 5_000,
      });
      expect(ageProtected.deletedHashes).toEqual([
        orphanOldBlob.sha256,
        deadSessionBlob.sha256,
      ]);
      expect(await store.has(orphanRecentBlob.sha256)).toBe(true);

      // Live blobs are never deleted even when maxTotalBytes is smaller than live bytes.
      currentTimeMs += 10_000;
      const tightQuota = await collectUnreferencedBlobs(store, db, {
        maxTotalBytes: 100,
      });
      expect(tightQuota.deletedHashes).toEqual([orphanRecentBlob.sha256]);
      expect(tightQuota.retainedBytes).toBe(1000);
      expect(tightQuota.quotaSatisfied).toBe(false);

      for (const liveHash of [
        liveTurnBlob.sha256,
        compactionBlob.sha256,
        revisionBlob.sha256,
        contextRefDirectBlob.sha256,
        contextRefEmbeddedBlob.sha256,
      ]) {
        expect(await store.has(liveHash)).toBe(true);
      }
    } finally {
      db.close();
    }
  });

  test("live node:sqlite subprocess runs harness pointer-tree and cross-DB read-only join", async () => {
    const dir = makeTempDir("kveria-harness-node-");
    const bundleDir = join(dir, "bundle");
    const harnessEntry = resolve(
      import.meta.dir,
      "../../packages/storage/src/harness/index.ts",
    );

    const buildResult = await Bun.build({
      entrypoints: [harnessEntry],
      outdir: bundleDir,
      target: "node",
      conditions: ["bun", "node", "default"],
      format: "esm",
      minify: false,
      external: ["bun:sqlite", "node:sqlite"],
    });
    expect(buildResult.success).toBe(true);

    const vaultDbFile = join(dir, "vault.sqlite");
    const harnessDbFile = join(dir, "harness.sqlite");
    const vaultDb = await openVaultDatabase({ filename: vaultDbFile });
    vaultDb.upsertLocator({
      docId: "node-doc",
      sourceRefId: "src-1",
      relativePath: "note.md",
      canonicalPath: "note.md",
      contentSha256: "b".repeat(64),
      byteSize: 42,
      mtimeMs: 1_700_000_000_000,
      osFileId: null,
      chunkHashes: [],
      status: "active",
      mediaKind: "text",
      updatedAt: "2026-12-14T10:00:00.000Z",
    });
    vaultDb.close();

    const runnerPath = join(dir, "run-node-harness.mjs");
    writeFileSync(
      runnerPath,
      `
import assert from "node:assert/strict";
import { openHarnessDatabase } from "./bundle/index.js";

const harnessFile = process.argv[2];
const vaultFile = process.argv[3];
const db = await openHarnessDatabase({ filename: harnessFile });
assert.equal(db.driver, "node:sqlite");
assert.equal(db.getJournalMode(), "wal");
assert.deepEqual(db.checkIntegrity(), { ok: true, messages: ["ok"] });

db.createSession({ id: "ns1", vaultId: "v-node", runtimeKind: "builtin" });
db.appendTurn({ id: "nt1", sessionId: "ns1", role: "user", contentPreview: "Node pointer tree" });
const forked = db.forkSession({ sourceSessionId: "ns1", newSessionId: "ns2" });
assert.equal(forked.headTurnId, "nt1");

const docs = db.withReadOnlyVaultJoin(vaultFile, (ctx) =>
  ctx.query("SELECT doc_id FROM vault_ro.doc_locators"),
);
assert.equal(docs.length, 1);
assert.equal(docs[0].doc_id, "node-doc");
db.close();

console.log(JSON.stringify({ driver: db.driver, docs: docs.length }));
`,
      "utf8",
    );

    const proc = Bun.spawnSync(
      ["node", runnerPath, harnessDbFile, vaultDbFile],
      {
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    const stdout = new TextDecoder().decode(proc.stdout).trim();
    const stderr = new TextDecoder().decode(proc.stderr).trim();
    expect(stderr).toBe("");
    expect(proc.exitCode).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ driver: "node:sqlite", docs: 1 });
  });

  test("supports renameSession and v3 session_goals CRUD with cascade cleanup", async () => {
    const db = await openHarnessDatabase({ filename: ":memory:" });
    try {
      expect(HARNESS_SCHEMA_VERSION).toBe(3);
      db.createSession({
        id: "s-goal",
        vaultId: "vault-goal",
        title: "Initial title",
        runtimeKind: "builtin",
        createdAt: "2026-12-14T10:00:00.000Z",
      });

      const renamed = db.renameSession(
        "s-goal",
        "Renamed goal session",
        "2026-12-14T10:01:00.000Z",
      );
      expect(renamed.title).toBe("Renamed goal session");
      expect(renamed.updatedAt).toBe("2026-12-14T10:01:00.000Z");
      expect(() => db.renameSession("s-goal", "   ")).toThrow();
      expect(() => db.renameSession("missing", "Title")).toThrow();

      expect(db.getSessionGoal("s-goal")).toBeUndefined();
      const goal = db.upsertSessionGoal({
        sessionId: "s-goal",
        objective: "Verify HARNESS_SCHEMA_VERSION = 3",
        checklist: [
          { id: "c1", label: "Create migration", done: true },
          { id: "c2", label: "Run tests", done: false },
        ],
        maxTurns: 5,
        maxCostUsd: 0.25,
        spentCostUsd: 0.05,
        turnsUsed: 1,
        status: "active",
        createdAt: "2026-12-14T10:02:00.000Z",
        updatedAt: "2026-12-14T10:02:00.000Z",
      });
      expect(goal.objective).toBe("Verify HARNESS_SCHEMA_VERSION = 3");
      expect(goal.checklist).toHaveLength(2);
      expect(goal.maxTurns).toBe(5);
      expect(goal.maxCostUsd).toBe(0.25);

      expect(() =>
        db.upsertSessionGoal({
          sessionId: "s-goal",
          objective: "Bad turns",
          maxTurns: 0,
        }),
      ).toThrow();
      expect(() =>
        db.upsertSessionGoal({
          sessionId: "s-goal",
          objective: "Bad checklist",
          checklist: [
            { id: "dup", label: "A", done: false },
            { id: "dup", label: "B", done: false },
          ],
        }),
      ).toThrow();

      expect(db.deleteSessionGoal("s-goal")).toBe(true);
      expect(db.deleteSessionGoal("s-goal")).toBe(false);

      // Re-insert and verify session deletion cascades to session_goals.
      db.upsertSessionGoal({
        sessionId: "s-goal",
        objective: "Cascade check",
      });
      expect(db.getSessionGoal("s-goal")?.objective).toBe("Cascade check");
      expect(db.deleteSession("s-goal")).toBe(true);
      expect(db.getSessionGoal("s-goal")).toBeUndefined();
    } finally {
      db.close();
    }
  });
});
