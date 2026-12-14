import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveVaultStoragePaths } from "@kveria/core";
import {
  applyVaultMigrations,
  buildSafeFtsQuery,
  createNodeSqliteAdapterFromDatabaseSync,
  openSqliteAdapter,
  openVaultDatabase,
  VAULT_MIGRATIONS,
  VAULT_SCHEMA_VERSION,
  type DocLocatorRecord,
  type NodeDatabaseSyncLike,
  type SqliteValue,
} from "@kveria/storage";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-sqlite-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeLocator(
  overrides: Partial<DocLocatorRecord> = {},
): DocLocatorRecord {
  return {
    docId: "doc-1",
    sourceRefId: "src-notes",
    relativePath: "notes/intro.md",
    canonicalPath: "notes/intro.md",
    contentSha256: "a".repeat(64),
    byteSize: 128,
    mtimeMs: 1_700_000_000_000,
    osFileId: "dev1:inode42",
    chunkHashes: ["hash-0"],
    status: "active",
    mediaKind: "text",
    updatedAt: "2026-12-09T00:00:00.000Z",
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("SQLite Adapter & Vault Storage Ledger", () => {
  test("resolveVaultStoragePaths resolves XDG/KVERIA paths and validates vaultId", () => {
    const paths = resolveVaultStoragePaths("  research_01  ", {
      XDG_DATA_HOME: "/xdg/data",
      XDG_CACHE_HOME: "/xdg/cache",
    });

    expect(paths.vaultId).toBe("research_01");
    expect(paths.dataDir).toBe("/xdg/data/kveria/vaults/research_01");
    expect(paths.databaseFile).toBe(
      "/xdg/data/kveria/vaults/research_01/vault.sqlite",
    );
    expect(paths.cacheDir).toBe("/xdg/cache/kveria/vaults/research_01");

    const overridden = resolveVaultStoragePaths("starter", {
      KVERIA_DATA_PATH: "/override/data",
      KVERIA_CACHE_PATH: "/override/cache",
    });
    expect(overridden.dataDir).toBe("/override/data/vaults/starter");
    expect(overridden.databaseFile).toBe(
      "/override/data/vaults/starter/vault.sqlite",
    );
    expect(overridden.cacheDir).toBe("/override/cache/vaults/starter");

    for (const invalidId of [
      "",
      "   ",
      "../escape",
      "UpperCase",
      "-leading-dash",
      "a".repeat(65),
    ]) {
      expect(() => resolveVaultStoragePaths(invalidId)).toThrow();
    }
  });

  test("opens file-backed WAL database with foreign_keys and integrity_check", async () => {
    const dir = makeTempDir();
    const dbFile = join(dir, "nested", "vault.sqlite");

    const vaultDb = await openVaultDatabase({ filename: dbFile });
    try {
      expect(vaultDb.driver).toBe("bun:sqlite");
      expect(vaultDb.filename).toBe(dbFile);
      expect(vaultDb.getJournalMode()).toBe("wal");
      expect(vaultDb.checkIntegrity()).toEqual({ ok: true, messages: ["ok"] });

      const fkRows = vaultDb.adapter.pragma<{ foreign_keys: number }>(
        "foreign_keys",
      );
      expect(fkRows[0]?.foreign_keys).toBe(1);

      expect(vaultDb.getAppliedMigrations()).toHaveLength(
        VAULT_MIGRATIONS.length,
      );
      expect(vaultDb.getAppliedMigrations().at(-1)?.version).toBe(
        VAULT_SCHEMA_VERSION,
      );

      expect(() =>
        vaultDb.adapter
          .prepare(
            `INSERT INTO visual_anchors (
               anchor_id, doc_id, page_index, x, y, width, height, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            "anchor-1",
            "missing-doc",
            0,
            0.1,
            0.2,
            0.3,
            0.4,
            "2026-12-09T00:00:00.000Z",
          ),
      ).toThrow();
    } finally {
      vaultDb.close();
    }
  });

  test("migrations are idempotent and roll back atomically on failure", async () => {
    const adapter = await openSqliteAdapter({ filename: ":memory:" });
    try {
      const first = applyVaultMigrations(
        adapter,
        VAULT_MIGRATIONS,
        () => "2026-12-09T00:00:00.000Z",
      );
      expect(first).toHaveLength(VAULT_MIGRATIONS.length);

      const second = applyVaultMigrations(
        adapter,
        VAULT_MIGRATIONS,
        () => "2026-12-09T00:01:00.000Z",
      );
      expect(second).toHaveLength(0);

      expect(() =>
        applyVaultMigrations(adapter, [
          ...VAULT_MIGRATIONS,
          {
            version: VAULT_SCHEMA_VERSION + 1,
            name: "broken_migration",
            upSql: [
              "CREATE TABLE partial_should_rollback (id INTEGER PRIMARY KEY);",
              "THIS IS NOT VALID SQL;",
            ],
          },
        ]),
      ).toThrow();

      const partialTable = adapter
        .prepare<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'partial_should_rollback'",
        )
        .get();
      expect(partialTable).toBeUndefined();

      const recorded = adapter
        .prepare<{ version: number }>(
          "SELECT version FROM schema_migrations ORDER BY version ASC",
        )
        .all();
      expect(recorded).toEqual(
        VAULT_MIGRATIONS.map((migration) => ({ version: migration.version })),
      );

      expect(() =>
        applyVaultMigrations(adapter, [
          VAULT_MIGRATIONS[0]!,
          { version: 1, name: "duplicate_version", upSql: ["SELECT 1;"] },
        ]),
      ).toThrow();
    } finally {
      adapter.close();
    }
  });

  test("supports nested transaction savepoints with inner rollback", async () => {
    const adapter = await openSqliteAdapter({ filename: ":memory:" });
    try {
      adapter.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT);");

      adapter.transaction(() => {
        adapter
          .prepare("INSERT INTO items (id, label) VALUES (?, ?)")
          .run(1, "outer-before");

        expect(() =>
          adapter.transaction(() => {
            adapter
              .prepare("INSERT INTO items (id, label) VALUES (?, ?)")
              .run(2, "inner-rolled-back");
            throw new Error("boom");
          }),
        ).toThrow("boom");

        adapter.transaction(() => {
          adapter
            .prepare("INSERT INTO items (id, label) VALUES (?, ?)")
            .run(3, "inner-committed");
        });
      });

      const rows = adapter
        .prepare<{ id: number; label: string }>(
          "SELECT id, label FROM items ORDER BY id ASC",
        )
        .all();
      expect(rows).toEqual([
        { id: 1, label: "outer-before" },
        { id: 3, label: "inner-committed" },
      ]);
    } finally {
      adapter.close();
    }
  });

  test("enforces locator CRUD, NFC canonical_path uniqueness, and cascade delete", async () => {
    const vaultDb = await openVaultDatabase({ filename: ":memory:" });
    try {
      const nfdPath = "notes/cafe\u0301.md";
      const nfcPath = "notes/caf\u00e9.md";

      vaultDb.upsertLocator(
        makeLocator({
          docId: "doc-nfc",
          relativePath: nfdPath,
          canonicalPath: nfdPath,
        }),
      );

      const loaded = vaultDb.getLocatorByDocId("doc-nfc");
      expect(loaded?.canonicalPath).toBe(nfcPath);
      expect(vaultDb.listLocatorsBySource("src-notes")).toHaveLength(1);

      expect(() =>
        vaultDb.upsertLocator(
          makeLocator({
            docId: "doc-duplicate",
            relativePath: nfcPath,
            canonicalPath: nfcPath,
          }),
        ),
      ).toThrow();

      vaultDb.upsertLocator(
        makeLocator({
          docId: "doc-nfc",
          relativePath: nfcPath,
          canonicalPath: nfcPath,
          status: "retracted",
        }),
      );

      vaultDb.upsertLocator(
        makeLocator({
          docId: "doc-replacement",
          relativePath: nfcPath,
          canonicalPath: nfcPath,
          status: "active",
        }),
      );
      expect(vaultDb.listLocatorsBySource("src-notes")).toHaveLength(2);

      vaultDb.replaceDocChunks("doc-replacement", [
        {
          chunkId: "chunk-1",
          chunkIndex: 0,
          startOffset: 0,
          endOffset: 24,
          quoteSha256: "b".repeat(64),
          content: "Doyle truth maintenance notes",
          tags: ["tms", "kvcs"],
        },
      ]);
      vaultDb.adapter
        .prepare(
          `INSERT INTO visual_anchors (
             anchor_id, doc_id, page_index, x, y, width, height, label, note, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          "anchor-1",
          "doc-replacement",
          1,
          0.1,
          0.1,
          0.4,
          0.2,
          "Figure 1",
          "Key diagram",
          "2026-12-09T00:00:00.000Z",
        );

      expect(vaultDb.searchChunksFts("truth maintenance")).toHaveLength(1);

      vaultDb.adapter
        .prepare("DELETE FROM doc_locators WHERE doc_id = ?")
        .run("doc-replacement");

      expect(vaultDb.searchChunksFts("truth maintenance")).toHaveLength(0);
      const remainingAnchors = vaultDb.adapter
        .prepare<{ anchor_id: string }>(
          "SELECT anchor_id FROM visual_anchors WHERE doc_id = ?",
        )
        .all("doc-replacement");
      expect(remainingAnchors).toHaveLength(0);
    } finally {
      vaultDb.close();
    }
  });

  test("replaceDocChunks synchronizes FTS5 and buildSafeFtsQuery prevents syntax injection", async () => {
    expect(buildSafeFtsQuery("")).toBe("");
    expect(buildSafeFtsQuery('*** ??? "" () : ^ - +')).toBe("");
    expect(buildSafeFtsQuery('foo:bar "baz"* (qux)^2 -bad')).toBe(
      '"foo"* "bar"* "baz"* "qux"* "2"* "bad"*',
    );
    expect(buildSafeFtsQuery("AND OR NOT NEAR")).toBe(
      '"AND"* "OR"* "NOT"* "NEAR"*',
    );

    const vaultDb = await openVaultDatabase({ filename: ":memory:" });
    try {
      vaultDb.upsertLocator(makeLocator({ docId: "doc-fts" }));
      vaultDb.replaceDocChunks("doc-fts", [
        {
          chunkId: "c-0",
          chunkIndex: 0,
          startOffset: 0,
          endOffset: 30,
          quoteSha256: "c".repeat(64),
          content: "Legacy alpha paragraph content",
          tags: ["alpha"],
        },
      ]);

      expect(vaultDb.searchChunksFts("legacy")).toHaveLength(1);

      vaultDb.replaceDocChunks("doc-fts", [
        {
          chunkId: "c-1",
          chunkIndex: 0,
          startOffset: 0,
          endOffset: 42,
          quoteSha256: "d".repeat(64),
          content: "Kveria closure engine retrieves evidence",
          tags: ["qcce", "retrieval"],
        },
        {
          chunkId: "c-2",
          chunkIndex: 1,
          startOffset: 43,
          endOffset: 80,
          quoteSha256: "e".repeat(64),
          content:
            "Supporting citation graph with Unicode \u4e2d\u6587\u68c0\u7d22",
          tags: ["unicode"],
        },
      ]);

      expect(vaultDb.searchChunksFts("legacy")).toHaveLength(0);
      const hits = vaultDb.searchChunksFts("closure evidence");
      expect(hits).toHaveLength(1);
      expect(hits[0]?.chunkId).toBe("c-1");
      expect(hits[0]?.tags).toEqual(["qcce", "retrieval"]);

      const unicodeHits = vaultDb.searchChunksFts("\u4e2d\u6587\u68c0\u7d22");
      expect(unicodeHits).toHaveLength(1);
      expect(unicodeHits[0]?.chunkId).toBe("c-2");

      for (const hostileQuery of [
        "",
        '*** ??? "" () : ^ - +',
        'foo:bar "unclosed',
        "closure AND",
        "NOT",
        "NEAR(a, b",
      ]) {
        expect(() => vaultDb.searchChunksFts(hostileQuery)).not.toThrow();
      }
    } finally {
      vaultDb.close();
    }
  });

  test("truncates WAL cleanly on shutdown and persists across reopen", async () => {
    const dir = makeTempDir();
    const dbFile = join(dir, "vault.sqlite");
    const walFile = `${dbFile}-wal`;

    const writer = await openVaultDatabase({ filename: dbFile });
    writer.setMeta("vault.name", "Knowledge Base");
    writer.upsertLocator(makeLocator({ docId: "doc-persist" }));
    writer.replaceDocChunks("doc-persist", [
      {
        chunkId: "chunk-persist",
        chunkIndex: 0,
        startOffset: 0,
        endOffset: 32,
        quoteSha256: "f".repeat(64),
        content: "Persistent knowledge chunk text",
      },
    ]);
    writer.checkpointWal("TRUNCATE");
    writer.close();

    if (existsSync(walFile)) {
      expect(statSync(walFile).size).toBe(0);
    }

    const reader = await openVaultDatabase({
      filename: dbFile,
      readonly: true,
    });
    try {
      expect(reader.getMeta("vault.name")).toBe("Knowledge Base");
      expect(reader.getLocatorByDocId("doc-persist")?.docId).toBe(
        "doc-persist",
      );
      expect(reader.searchChunksFts("persistent")).toHaveLength(1);
      expect(reader.checkIntegrity()).toEqual({ ok: true, messages: ["ok"] });
    } finally {
      reader.close();
    }
  });

  test("createNodeSqliteAdapterFromDatabaseSync normalizes rows, missing get(), changes, and SAVEPOINTs", () => {
    const executedSql: string[] = [];
    let shouldFailInner = true;

    const fakeRow = Object.assign(
      Object.create(null) as Record<string, SqliteValue>,
      {
        id: 7,
        title: "node-row",
      },
    );

    const mockDb: NodeDatabaseSyncLike = {
      exec(sql: string): void {
        executedSql.push(sql);
      },
      prepare(_sql: string) {
        return {
          get(param?: SqliteValue) {
            return param === 7 ? fakeRow : undefined;
          },
          all() {
            return [fakeRow];
          },
          run() {
            return { changes: 1n, lastInsertRowid: 7n };
          },
        };
      },
      close(): void {
        executedSql.push("CLOSE");
      },
    };

    const adapter = createNodeSqliteAdapterFromDatabaseSync(mockDb, ":memory:");
    expect(adapter.driver).toBe("node:sqlite");

    const stmt = adapter.prepare<{ id: number; title: string }>(
      "SELECT id, title FROM docs WHERE id = ?",
    );
    const hit = stmt.get(7);
    expect(hit).toEqual({ id: 7, title: "node-row" });
    expect(Object.getPrototypeOf(hit)).toBe(Object.prototype);
    expect(stmt.get(999)).toBeUndefined();

    const allRows = stmt.all();
    expect(allRows).toEqual([{ id: 7, title: "node-row" }]);
    expect(Object.getPrototypeOf(allRows[0])).toBe(Object.prototype);

    const runRes = stmt.run(7);
    expect(runRes.changes).toBe(1);
    expect(typeof runRes.changes).toBe("number");
    expect(runRes.lastInsertRowid).toBe(7n);

    adapter.transaction(() => {
      try {
        adapter.transaction(() => {
          if (shouldFailInner) {
            shouldFailInner = false;
            throw new Error("inner-abort");
          }
        });
      } catch {
        // Expected rollback of savepoint 1.
      }
      adapter.transaction(() => "ok");
    });

    expect(executedSql).toEqual([
      "BEGIN IMMEDIATE",
      "SAVEPOINT kveria_sp_1",
      "ROLLBACK TO SAVEPOINT kveria_sp_1; RELEASE SAVEPOINT kveria_sp_1;",
      "SAVEPOINT kveria_sp_1",
      "RELEASE SAVEPOINT kveria_sp_1",
      "COMMIT",
    ]);

    adapter.close();
    expect(executedSql.at(-1)).toBe("CLOSE");
  });

  test("live node:sqlite subprocess opens WAL VaultDatabase, indexes chunks, and queries FTS5", async () => {
    const dir = makeTempDir("kveria-node-sqlite-");
    const bundleDir = join(dir, "bundle");
    const storageEntry = resolve(
      import.meta.dir,
      "../../packages/storage/src/storage/index.ts",
    );

    const buildResult = await Bun.build({
      entrypoints: [storageEntry],
      outdir: bundleDir,
      target: "node",
      conditions: ["bun", "node", "default"],
      format: "esm",
      minify: false,
      external: ["bun:sqlite", "node:sqlite"],
    });
    expect(buildResult.success).toBe(true);

    const dbFile = join(dir, "node-vault", "vault.sqlite");
    const runnerPath = join(dir, "run-node-sqlite.mjs");
    writeFileSync(
      runnerPath,
      `
import assert from "node:assert/strict";
import { openVaultDatabase } from "./bundle/index.js";

const dbFile = process.argv[2];
const db = await openVaultDatabase({ filename: dbFile });
assert.equal(db.driver, "node:sqlite");
assert.equal(db.getJournalMode(), "wal");
assert.deepEqual(db.checkIntegrity(), { ok: true, messages: ["ok"] });

db.setMeta("runtime", "node");
db.upsertLocator({
  docId: "node-doc-1",
  sourceRefId: "src-node",
  relativePath: "guide.md",
  canonicalPath: "guide.md",
  contentSha256: "1".repeat(64),
  byteSize: 64,
  mtimeMs: 1700000000000,
  osFileId: null,
  chunkHashes: ["h1"],
  status: "active",
  mediaKind: "text",
  updatedAt: "2026-12-09T00:00:00.000Z",
});
db.replaceDocChunks("node-doc-1", [
  {
    chunkId: "node-chunk-1",
    chunkIndex: 0,
    startOffset: 0,
    endOffset: 34,
    quoteSha256: "2".repeat(64),
    content: "Node built-in sqlite FTS5 verification",
    tags: ["node", "fts5"],
  },
]);

const hits = db.searchChunksFts("verification");
assert.equal(hits.length, 1);
assert.equal(hits[0].chunkId, "node-chunk-1");
db.close();

const reopened = await openVaultDatabase({ filename: dbFile, readonly: true });
assert.equal(reopened.getMeta("runtime"), "node");
assert.equal(reopened.searchChunksFts("sqlite").length, 1);
reopened.close();

console.log(JSON.stringify({ driver: db.driver, hits: hits.length }));
`,
      "utf8",
    );

    const proc = Bun.spawnSync(["node", runnerPath, dbFile], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });

    const stdout = new TextDecoder().decode(proc.stdout).trim();
    const stderr = new TextDecoder().decode(proc.stderr).trim();
    expect(stderr).toBe("");
    expect(proc.exitCode).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ driver: "node:sqlite", hits: 1 });
  });
});
