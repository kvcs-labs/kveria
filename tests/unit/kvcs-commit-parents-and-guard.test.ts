import { afterEach, describe, expect, test } from "bun:test";
import { Database as BunSqliteDatabase } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyVaultMigrations,
  KvcsLedgerGuardError,
  openKvcsVaultLedger,
  openSqliteAdapter,
  openVaultDatabase,
  VAULT_MIGRATIONS,
  VAULT_SCHEMA_VERSION,
  type DocLocatorRecord,
  type KvcsWriterLease,
} from "@kveria/storage";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-dag-guard-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeLocator(
  docId: string,
  canonicalPath: string,
  status: DocLocatorRecord["status"] = "active",
): DocLocatorRecord {
  return {
    docId,
    sourceRefId: "src-main",
    relativePath: canonicalPath,
    canonicalPath,
    contentSha256: "a".repeat(64),
    byteSize: 128,
    mtimeMs: 1_700_000_000_000,
    osFileId: null,
    chunkHashes: [],
    status,
    mediaKind: "text",
    updatedAt: "2026-12-14T00:00:00.000Z",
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

describe("kvcs_commit_parents DAG Table & Single-Writer Ledger Guard", () => {
  test("v2 migration creates kvcs_commit_parents, indexes, cascades, and backfills v1 rows idempotently", async () => {
    const dir = makeTempDir();
    const dbFile = join(dir, "v1-upgrade.sqlite");

    // Seed a v1 database prior to v2 migration.
    const v1Migration = VAULT_MIGRATIONS[0]!;
    const v1Adapter = await openSqliteAdapter({ filename: dbFile });
    try {
      applyVaultMigrations(
        v1Adapter,
        [v1Migration],
        () => "2026-12-10T00:00:00.000Z",
      );

      const coreLedger = await openKvcsVaultLedger({ repoId: "upgrade-test" });
      try {
        const c1 = coreLedger.appendCommit({ commitId: "c:1", ops: [] });
        const c2 = coreLedger.appendCommit({
          commitId: "c:2",
          parentIds: ["c:1"],
          branchName: "feat-a",
          refName: "refs/heads/feat-a",
          ops: [],
        });
        const c3 = coreLedger.appendCommit({
          commitId: "c:3",
          parentIds: ["c:1"],
          branchName: "feat-b",
          refName: "refs/heads/feat-b",
          ops: [],
        });
        const c4 = coreLedger.appendCommit({
          commitId: "c:4",
          parentIds: ["c:3", "c:2"],
          branchName: "main",
          refName: "refs/heads/main",
          ops: [],
        });

        const insertV1 = v1Adapter.prepare(
          `INSERT INTO kvcs_commits (
             commit_seq, commit_id, parent_seq, author, payload_json, payload_sha256, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const env of [c1, c2, c3, c4]) {
          const json = JSON.stringify(env);
          insertV1.run(
            env.commitSeq,
            env.commitId,
            env.parentSeq,
            env.author,
            json,
            coreLedger.core.sha256Hex(json),
            env.createdAt,
          );
        }

        // Also add synthetic legacy rows using parent_commit_ids and parent_seq-only.
        insertV1.run(
          5,
          "legacy-arr",
          2,
          "legacy",
          JSON.stringify({ parent_commit_ids: ["c:2", "c:1"] }),
          "0".repeat(64),
          "2026-12-10T00:00:05.000Z",
        );
        insertV1.run(
          6,
          "legacy-seq",
          1,
          "legacy",
          "{}",
          "0".repeat(64),
          "2026-12-10T00:00:06.000Z",
        );
      } finally {
        coreLedger.close();
      }
    } finally {
      v1Adapter.close();
    }

    // Open with VaultDatabase to trigger migrations (v2 backfill + v3 HEAD projection cache + v4 visual anchors FTS5).
    const db = await openVaultDatabase({ filename: dbFile });
    try {
      expect(db.getAppliedMigrations().map((m) => m.version)).toEqual([
        1, 2, 3, 4,
      ]);
      expect(VAULT_SCHEMA_VERSION).toBe(4);

      // Verify index exists.
      const parentIndex = db.adapter
        .prepare<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_kvcs_commit_parents_parent'",
        )
        .get();
      expect(parentIndex?.name).toBe("idx_kvcs_commit_parents_parent");

      // Verify backfilled ordinals and parents.
      expect(db.getKvcsCommitParents("c:1")).toEqual([]);
      expect(
        db.getKvcsCommitParents("c:4").map((edge) => ({
          parentId: edge.parentId,
          ordinal: edge.ordinal,
        })),
      ).toEqual([
        { parentId: "c:3", ordinal: 0 },
        { parentId: "c:2", ordinal: 1 },
      ]);
      expect(
        db
          .getKvcsCommitParents("legacy-arr")
          .map((e) => [e.parentId, e.ordinal]),
      ).toEqual([
        ["c:2", 0],
        ["c:1", 1],
      ]);
      expect(
        db
          .getKvcsCommitParents("legacy-seq")
          .map((e) => [e.parentId, e.ordinal]),
      ).toEqual([["c:1", 0]]);

      // Idempotency check: re-running applyVaultMigrations applies nothing.
      const rawReopen = await openSqliteAdapter({ filename: dbFile });
      try {
        expect(applyVaultMigrations(rawReopen, VAULT_MIGRATIONS)).toEqual([]);
      } finally {
        rawReopen.close();
      }
    } finally {
      db.close();
    }

    // Remove synthetic invalid-sha rows offline so KvcsVaultLedger replays c:1..c:4 cleanly.
    const rawCleanup = new BunSqliteDatabase(dbFile);
    try {
      rawCleanup.exec("PRAGMA foreign_keys = ON;");
      rawCleanup.exec("DROP TRIGGER IF EXISTS trg_kvcs_commits_guard_delete;");
      rawCleanup.exec(
        "DROP TRIGGER IF EXISTS trg_kvcs_commit_parents_guard_delete;",
      );
      rawCleanup.exec(
        "DELETE FROM kvcs_commits WHERE commit_id IN ('legacy-arr', 'legacy-seq');",
      );
      // Verify ON DELETE CASCADE cleaned up kvcs_commit_parents for deleted commits.
      const orphaned = rawCleanup
        .prepare(
          "SELECT COUNT(*) AS cnt FROM kvcs_commit_parents WHERE commit_id IN ('legacy-arr', 'legacy-seq')",
        )
        .get() as { cnt: number };
      expect(orphaned.cnt).toBe(0);
    } finally {
      rawCleanup.close();
    }

    const dbReplay = await openVaultDatabase({ filename: dbFile });
    const ledgerReplay = await openKvcsVaultLedger({
      repoId: "upgrade-test",
      database: dbReplay,
    });
    try {
      expect(ledgerReplay.listCommits()).toHaveLength(4);
      expect(ledgerReplay.getCommitParents("c:4")).toEqual(["c:3", "c:2"]);
      expect(ledgerReplay.listMergeCommits()).toHaveLength(1);
    } finally {
      ledgerReplay.close();
      dbReplay.close();
    }
  });

  test("persists multi-parent merge commits with ordinals, executes bounded recursive CTEs, and resolves citation closure without JSON scans", async () => {
    const dir = makeTempDir();
    const dbFile = join(dir, "dag.sqlite");

    const db = await openVaultDatabase({ filename: dbFile });
    const ledger = await openKvcsVaultLedger({
      repoId: "dag-repo",
      database: db,
    });

    try {
      // Build a diamond + side-branch DAG:
      // c:root -> c:a1 -> c:a2
      //        -> c:b1
      //        -> c:unmerged (sibling branch, not merged into c:merge)
      // c:merge merges [c:b1, c:a2, c:root] in explicit ordinal order 0, 1, 2.
      const textRoot = "Root document introduces entity Alpha.";
      const textA = "Branch A extends Alpha with Beta.";
      const textB = "Branch B cites Alpha and Gamma.";
      const textUnmerged = "Unmerged speculative note Delta.";
      const textRetracted = "Retracted obsolete source Epsilon.";

      db.upsertLocator(makeLocator("doc-root", "notes/root.md"));
      db.upsertLocator(makeLocator("doc-a", "notes/a.md"));
      db.upsertLocator(makeLocator("doc-b", "notes/b.md"));
      db.upsertLocator(makeLocator("doc-unmerged", "notes/unmerged.md"));
      db.upsertLocator(
        makeLocator("doc-retracted", "notes/retracted.md", "retracted"),
      );

      const cRoot = ledger.appendCommit({
        commitId: "c:root",
        parentIds: [],
        ops: [
          {
            op_id: "op-root",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:alpha",
            payload: { entity_type: "concept" },
            evidence: {
              ...ledger.core.spanForSubstring({
                docId: "doc-root",
                blockId: "b-root",
                text: textRoot,
                needle: "Alpha",
              }),
            },
          },
        ],
      });
      db.replaceDocChunks("doc-root", [
        {
          chunkId: "chk-root-0",
          chunkIndex: 0,
          commitSeq: cRoot.commitSeq,
          startOffset: 0,
          endOffset: textRoot.length,
          quoteSha256: ledger.core.sha256Hex(textRoot),
          content: textRoot,
        },
      ]);

      const cA1 = ledger.appendCommit({
        commitId: "c:a1",
        parentIds: ["c:root"],
        branchName: "branch-a",
        refName: "refs/heads/branch-a",
        ops: [],
      });
      db.replaceDocChunks("doc-retracted", [
        {
          chunkId: "chk-ret-0",
          chunkIndex: 0,
          commitSeq: cA1.commitSeq,
          startOffset: 0,
          endOffset: textRetracted.length,
          quoteSha256: ledger.core.sha256Hex(textRetracted),
          content: textRetracted,
        },
      ]);

      const cA2 = ledger.appendCommit({
        commitId: "c:a2",
        parentIds: ["c:a1"],
        branchName: "branch-a",
        refName: "refs/heads/branch-a",
        ops: [],
      });
      db.replaceDocChunks("doc-a", [
        {
          chunkId: "chk-a-0",
          chunkIndex: 0,
          commitSeq: cA2.commitSeq,
          startOffset: 0,
          endOffset: textA.length,
          quoteSha256: ledger.core.sha256Hex(textA),
          content: textA,
        },
      ]);

      const cB1 = ledger.appendCommit({
        commitId: "c:b1",
        parentIds: ["c:root"],
        branchName: "branch-b",
        refName: "refs/heads/branch-b",
        ops: [],
      });
      db.replaceDocChunks("doc-b", [
        {
          chunkId: "chk-b-0",
          chunkIndex: 0,
          commitSeq: cB1.commitSeq,
          startOffset: 0,
          endOffset: textB.length,
          quoteSha256: ledger.core.sha256Hex(textB),
          content: textB,
        },
      ]);

      const cUnmerged = ledger.appendCommit({
        commitId: "c:unmerged",
        parentIds: ["c:root"],
        branchName: "branch-unmerged",
        refName: "refs/heads/branch-unmerged",
        ops: [],
      });
      db.replaceDocChunks("doc-unmerged", [
        {
          chunkId: "chk-unmerged-0",
          chunkIndex: 0,
          commitSeq: cUnmerged.commitSeq,
          startOffset: 0,
          endOffset: textUnmerged.length,
          quoteSha256: ledger.core.sha256Hex(textUnmerged),
          content: textUnmerged,
        },
      ]);

      const cMerge = ledger.appendCommit({
        commitId: "c:merge",
        parentIds: ["c:b1", "c:a2", "c:root"],
        branchName: "main",
        refName: "refs/heads/main",
        ops: [],
      });

      expect(cMerge.parentSeq).toBe(cB1.commitSeq);
      expect(ledger.getCommitParents("c:merge")).toEqual([
        "c:b1",
        "c:a2",
        "c:root",
      ]);

      // Reject duplicate parentIds or self-parent cleanly before touching WASM or SQLite.
      const countBefore = ledger.listCommits().length;
      expect(() =>
        ledger.appendCommit({
          commitId: "c:dup",
          parentIds: ["c:root", "c:root"],
          ops: [],
        }),
      ).toThrow(KvcsLedgerGuardError);
      expect(() =>
        ledger.appendCommit({
          commitId: "c:self",
          parentIds: ["c:self"],
          ops: [],
        }),
      ).toThrow(KvcsLedgerGuardError);
      expect(ledger.listCommits()).toHaveLength(countBefore);

      // Direct children of c:root.
      expect(
        db.getKvcsCommitChildren("c:root").map((edge) => edge.commitId),
      ).toEqual(["c:a1", "c:b1", "c:unmerged", "c:merge"]);

      // Multi-parent merge lookup.
      expect(db.listKvcsMergeCommits()).toEqual([
        {
          commitSeq: cMerge.commitSeq,
          commitId: "c:merge",
          parentCount: 3,
          parentIds: ["c:b1", "c:a2", "c:root"],
          author: "kveria",
          createdAt: cMerge.createdAt,
        },
      ]);

      // Bounded ancestor closure deduplicates c:root at shortest depth (1 via direct edge).
      const ancestorsAll = ledger.getCommitAncestors("c:merge");
      expect(ancestorsAll.map((n) => [n.commitId, n.depth])).toEqual([
        ["c:b1", 1],
        ["c:a2", 1],
        ["c:root", 1],
        ["c:a1", 2],
      ]);

      // Depth-0 with includeSelf: true.
      expect(
        ledger
          .getCommitAncestors("c:merge", { maxDepth: 0, includeSelf: true })
          .map((n) => [n.commitId, n.depth]),
      ).toEqual([["c:merge", 0]]);

      // Bounded descendant closure from c:root.
      expect(
        ledger
          .getCommitDescendants("c:root", { maxDepth: 1 })
          .map((n) => [n.commitId, n.depth]),
      ).toEqual([
        ["c:a1", 1],
        ["c:b1", 1],
        ["c:unmerged", 1],
        ["c:merge", 1],
      ]);

      // Citation closure excludes unmerged branch and retracted documents by default.
      const citationClosure = ledger.getCitationClosure({
        commitId: "c:merge",
      });
      expect(citationClosure.map((c) => c.docId)).toEqual([
        "doc-b",
        "doc-a",
        "doc-root",
      ]);

      // Including retracted surfaces doc-retracted from c:a1 at depth 2.
      const citationWithRetracted = ledger.getCitationClosure({
        commitId: "c:merge",
        includeRetracted: true,
      });
      expect(citationWithRetracted.map((c) => [c.docId, c.depth])).toEqual([
        ["doc-b", 1],
        ["doc-a", 1],
        ["doc-root", 1],
        ["doc-retracted", 2],
      ]);

      // Verify query plan uses indexes on source_chunks and doc_locators (no full-table scan on kvcs_commits).
      const planRows = db.adapter
        .prepare<{ detail: string }>(
          `EXPLAIN QUERY PLAN
           WITH RECURSIVE ancestor_closure(commit_id, depth, path) AS (
             SELECT c.commit_id, 0, char(31) || c.commit_id || char(31)
             FROM kvcs_commits AS c
             WHERE c.commit_id = ?
             UNION ALL
             SELECT p.parent_id, ac.depth + 1, ac.path || p.parent_id || char(31)
             FROM kvcs_commit_parents AS p
             JOIN ancestor_closure AS ac ON ac.commit_id = p.commit_id
             WHERE ac.depth < ?
               AND instr(ac.path, char(31) || p.parent_id || char(31)) = 0
           ),
           dedup_closure AS (
             SELECT commit_id, MIN(depth) AS depth
             FROM ancestor_closure
             GROUP BY commit_id
           )
           SELECT c.commit_seq, dl.doc_id, sc.chunk_id
           FROM dedup_closure AS dc
           JOIN kvcs_commits AS c ON c.commit_id = dc.commit_id
           JOIN source_chunks AS sc ON sc.commit_seq = c.commit_seq
           JOIN doc_locators AS dl ON dl.doc_id = sc.doc_id`,
        )
        .all("c:merge", 64);
      const planText = planRows.map((r) => r.detail).join("\n");
      expect(planText).not.toMatch(/SCAN (?:c|p|sc|dl)\b/);
      expect(planText).toMatch(/idx_source_chunks_commit_seq/);
    } finally {
      ledger.close();
      db.close();
    }

    // Reopen and verify parent DAG integrity check catches offline kvcs_commit_parents tamper.
    const rawTamper = new BunSqliteDatabase(dbFile);
    try {
      rawTamper.exec(
        "DROP TRIGGER IF EXISTS trg_kvcs_commit_parents_guard_update;",
      );
      rawTamper
        .prepare(
          "UPDATE kvcs_commit_parents SET ordinal = 9 WHERE commit_id = 'c:merge' AND parent_id = 'c:b1'",
        )
        .run();
    } finally {
      rawTamper.close();
    }

    const dbCorrupt = await openVaultDatabase({ filename: dbFile });
    try {
      let dagError: unknown;
      try {
        await openKvcsVaultLedger({
          repoId: "dag-repo",
          database: dbCorrupt,
        });
      } catch (error: unknown) {
        dagError = error;
      }
      expect(dagError).toBeInstanceOf(Error);
      expect((dagError as Error).message).toMatch(
        /parent DAG integrity check failed/i,
      );
    } finally {
      dbCorrupt.close();
    }
  });

  test("enforces single-writer lease exclusivity, blocks uncoordinated SQLite mutations, and permits readonly projections and ATTACH READONLY", async () => {
    const dir = makeTempDir();
    const dbFile = join(dir, "guarded.sqlite");

    const db1 = await openVaultDatabase({ filename: dbFile });
    const db2 = await openVaultDatabase({ filename: dbFile });
    const ledger1 = await openKvcsVaultLedger({
      repoId: "guarded-repo",
      database: db1,
    });

    try {
      expect(ledger1.readonly).toBe(false);
      const leaseInfo = ledger1.getWriterLeaseInfo();
      expect(leaseInfo).not.toBeNull();
      expect(leaseInfo?.repoId).toBe("guarded-repo");
      expect(db1.getKvcsWriterLease()).toEqual(leaseInfo);

      const c1 = ledger1.appendCommit({ commitId: "c:1", ops: [] });
      expect(c1.commitSeq).toBe(1);

      // Opening a second writable ledger on the same VaultDatabase or same path fails.
      let sameDbErr: unknown;
      try {
        await openKvcsVaultLedger({ repoId: "intruder-1", database: db1 });
      } catch (error: unknown) {
        sameDbErr = error;
      }
      expect(sameDbErr).toBeInstanceOf(KvcsLedgerGuardError);
      expect((sameDbErr as KvcsLedgerGuardError).code).toBe("WRITER_LOCKED");

      let secondDbErr: unknown;
      try {
        await openKvcsVaultLedger({ repoId: "intruder-2", database: db2 });
      } catch (error: unknown) {
        secondDbErr = error;
      }
      expect(secondDbErr).toBeInstanceOf(KvcsLedgerGuardError);
      expect((secondDbErr as KvcsLedgerGuardError).code).toBe("WRITER_LOCKED");

      // Direct VaultDatabase.adapter mutations against guarded tables are blocked.
      for (const blockedSql of [
        "INSERT INTO kvcs_commits (commit_seq, commit_id, parent_seq, author, payload_json, payload_sha256, created_at) VALUES (99, 'c:99', NULL, 'rogue', '{}', '0', '2026-12-14T00:00:00Z')",
        "UPDATE kvcs_commits SET author = 'rogue' WHERE commit_seq = 1",
        "DELETE FROM kvcs_commits WHERE commit_seq = 1",
        "INSERT INTO kvcs_commit_parents (commit_id, parent_id, ordinal) VALUES ('c:1', 'c:1', 0)",
        "UPDATE kvcs_commit_parents SET ordinal = 5",
        "DELETE FROM kvcs_commit_parents",
        "UPDATE kvcs_ledger_guard SET writer_token = 'forged' WHERE guard_id = 1",
        "DROP TRIGGER trg_kvcs_commits_guard_insert",
        "ALTER TABLE kvcs_commits ADD COLUMN extra TEXT",
        "WITH cte AS (SELECT 1) DELETE FROM kvcs_commits",
      ]) {
        expect(() => db1.adapter.prepare(blockedSql)).toThrow(
          KvcsLedgerGuardError,
        );
        expect(() => db1.adapter.exec(blockedSql)).toThrow(
          KvcsLedgerGuardError,
        );
      }

      expect(() => db1.adapter.pragma("writable_schema = ON")).toThrow(
        KvcsLedgerGuardError,
      );

      // Direct appendKvcsCommit with a forged lease is rejected cleanly.
      const forgedLease: KvcsWriterLease = {
        leaseId: "forged",
        repoId: "rogue",
        acquiredAt: "2026-12-14T00:00:00.000Z",
        isActive: () => true,
        release: () => {},
      };
      expect(() =>
        db1.appendKvcsCommit(
          {
            commitSeq: 2,
            commitId: "c:2",
            parentSeq: 1,
            parentIds: ["c:1"],
            author: "rogue",
            payloadJson: "{}",
            payloadSha256: "0".repeat(64),
            createdAt: "2026-12-14T00:00:00.000Z",
          },
          forgedLease,
        ),
      ).toThrow(KvcsLedgerGuardError);

      // Uncoordinated raw SQLite connection bypassing VaultDatabase is blocked by triggers.
      const rawConn = new BunSqliteDatabase(dbFile);
      try {
        expect(() =>
          rawConn
            .prepare(
              "INSERT INTO kvcs_commits (commit_seq, commit_id, parent_seq, author, payload_json, payload_sha256, created_at) VALUES (99, 'c:99', NULL, 'rogue', '{}', '0', '2026-12-14T00:00:00Z')",
            )
            .run(),
        ).toThrow(/KVCS_LEDGER_GUARD/);
        expect(() =>
          rawConn.prepare("UPDATE kvcs_commits SET author = 'rogue'").run(),
        ).toThrow(/KVCS_LEDGER_GUARD/);
        expect(() => rawConn.prepare("DELETE FROM kvcs_commits").run()).toThrow(
          /KVCS_LEDGER_GUARD/,
        );
        expect(() =>
          rawConn
            .prepare(
              "INSERT INTO kvcs_commit_parents (commit_id, parent_id, ordinal) VALUES ('c:1', 'c:1', 0)",
            )
            .run(),
        ).toThrow(/KVCS_LEDGER_GUARD/);
      } finally {
        rawConn.close();
      }

      // Concurrent read-only VaultDatabase + read-only KvcsVaultLedger succeed!
      const roDb = await openVaultDatabase({
        filename: dbFile,
        readonly: true,
      });
      const roLedger = await openKvcsVaultLedger({
        repoId: "guarded-repo",
        database: roDb,
      });
      try {
        expect(roLedger.readonly).toBe(true);
        expect(roLedger.getWriterLeaseInfo()).toBeNull();
        expect(roLedger.listCommits()).toHaveLength(1);
        expect(roLedger.projectSummary().applied_commit_ids).toEqual(["c:1"]);
        expect(() => roLedger.appendCommit({ ops: [] })).toThrow(
          KvcsLedgerGuardError,
        );
      } finally {
        roLedger.close();
        roDb.close();
      }

      // External SQLite DB (e.g. harness.sqlite) attaching vault.sqlite in read-only query mode works cleanly.
      const harnessDb = new BunSqliteDatabase(join(dir, "harness.sqlite"));
      try {
        harnessDb.exec(`ATTACH DATABASE '${dbFile}' AS vault_ro;`);
        harnessDb.exec("PRAGMA vault_ro.query_only = ON;");
        const attachedCommits = harnessDb
          .prepare(
            "SELECT commit_id FROM vault_ro.kvcs_commits ORDER BY commit_seq",
          )
          .all() as Array<{ commit_id: string }>;
        expect(attachedCommits).toEqual([{ commit_id: "c:1" }]);
        expect(() =>
          harnessDb.exec(
            "INSERT INTO vault_ro.kvcs_commits (commit_seq, commit_id, parent_seq, author, payload_json, payload_sha256, created_at) VALUES (2, 'c:2', 1, 'rogue', '{}', '0', '2026-12-14T00:00:00Z')",
          ),
        ).toThrow(/readonly/i);
        harnessDb.exec("DETACH DATABASE vault_ro;");
      } finally {
        harnessDb.close();
      }
    } finally {
      ledger1.close();
      db1.close();
      db2.close();
    }

    // After ledger1 closed, dbReopen can acquire the writer lease and append c:2.
    const dbReopen = await openVaultDatabase({ filename: dbFile });
    const ledger2 = await openKvcsVaultLedger({
      repoId: "guarded-repo",
      database: dbReopen,
    });
    try {
      expect(dbReopen.getKvcsWriterLease()).not.toBeNull();
      const c2 = ledger2.appendCommit({ commitId: "c:2", ops: [] });
      expect(c2.parentIds).toEqual(["c:1"]);
      expect(ledger2.getCommitParents("c:2")).toEqual(["c:1"]);
    } finally {
      ledger2.close();
      expect(dbReopen.getKvcsWriterLease()).toBeNull();
      dbReopen.close();
    }
  });

  test("supports in-memory KvcsVaultLedger DAG traversal without VaultDatabase", async () => {
    const ledger = await openKvcsVaultLedger({ repoId: "mem-dag" });
    try {
      ledger.appendCommit({ commitId: "c:1", parentIds: [], ops: [] });
      ledger.appendCommit({ commitId: "c:2", parentIds: ["c:1"], ops: [] });
      ledger.appendCommit({ commitId: "c:3", parentIds: ["c:1"], ops: [] });
      ledger.appendCommit({
        commitId: "c:4",
        parentIds: ["c:3", "c:2"],
        ops: [],
      });

      expect(ledger.getCommitParents("c:4")).toEqual(["c:3", "c:2"]);
      expect(ledger.listMergeCommits()).toHaveLength(1);
      expect(
        ledger.getCommitAncestors("c:4").map((n) => [n.commitId, n.depth]),
      ).toEqual([
        ["c:3", 1],
        ["c:2", 1],
        ["c:1", 2],
      ]);
      expect(
        ledger.getCommitDescendants("c:1").map((n) => [n.commitId, n.depth]),
      ).toEqual([
        ["c:2", 1],
        ["c:3", 1],
        ["c:4", 2],
      ]);
      expect(() => ledger.getCitationClosure({ commitId: "c:4" })).toThrow(
        /requires an attached VaultDatabase/i,
      );
    } finally {
      ledger.close();
    }
  });
});
