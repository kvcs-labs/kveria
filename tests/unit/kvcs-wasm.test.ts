import { afterEach, describe, expect, test } from "bun:test";
import { Database as BunSqliteDatabase } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  openKvcsVaultLedger,
  openVaultDatabase,
  type DocLocatorRecord,
  type GraphOp,
  type KvcsVaultLedger,
  type SourceSpan,
  type TextSpan,
  type VaultDatabase,
} from "@kveria/storage";
import { runKvcsQcceQuery, STRUCTURAL_HUB_PREDICATES } from "@kveria/retrieval";

function span(
  ledger: KvcsVaultLedger,
  docId: string,
  blockId: string,
  text: string,
  needle: string,
): SourceSpan {
  const s: TextSpan = ledger.core.spanForSubstring({
    docId,
    blockId,
    text,
    needle,
  });
  return { ...s };
}

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-kvcs-wasm-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeLocator(
  docId: string,
  relativePath: string,
  contentSha256: string,
): DocLocatorRecord {
  return {
    docId,
    sourceRefId: "src-vault",
    relativePath,
    canonicalPath: relativePath,
    contentSha256,
    byteSize: 256,
    mtimeMs: 1_700_000_000_000,
    osFileId: null,
    chunkHashes: [],
    status: "active",
    mediaKind: "text",
    updatedAt: "2026-12-09T00:00:00.000Z",
  };
}

function registerDocAndChunks(
  db: VaultDatabase,
  ledger: KvcsVaultLedger,
  docId: string,
  blockId: string,
  text: string,
): void {
  const chunks = ledger.core.chunkText({
    docId,
    text,
    prefix: blockId,
    maxChars: 500,
    overlapChars: 0,
  });
  db.upsertLocator(
    makeLocator(docId, `notes/${docId}.md`, ledger.core.sha256Hex(text)),
  );
  db.replaceDocChunks(
    docId,
    chunks.map((chunk) => ({
      chunkId: `${docId}#${chunk.chunk_index}`,
      chunkIndex: chunk.chunk_index,
      commitSeq: ledger.getHeadCommitSeq() + 1,
      startOffset: chunk.char_start,
      endOffset: chunk.char_end,
      quoteSha256: chunk.quote_sha256,
      content: chunk.text ?? "",
      tags: ["kvcs", docId],
    })),
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("@kvcs/core WASM Ledger & Hub-Free QCCE Pipeline", () => {
  test("persists commits in SQLite, replays byte-identical state_hash on reopen, and detects tamper", async () => {
    const dir = makeTempDir();
    const dbFile = join(dir, "vault.sqlite");

    const text = "Alice founded Helios Labs in Zurich.";
    let expectedStateHash: string;

    const db1 = await openVaultDatabase({ filename: dbFile });
    const ledger1 = await openKvcsVaultLedger({
      repoId: "vault-persist-test",
      database: db1,
    });

    try {
      const s = span(ledger1, "doc-1", "b1", text, text);

      const commit1 = ledger1.appendCommit({
        author: "tester",
        ops: [
          {
            op_id: "op-ent-alice",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:alice",
            payload: { entity_type: "person" },
            evidence: s,
          },
          {
            op_id: "op-name-alice",
            op_kind: "ADD_NAME",
            scope_id: "scope:main",
            target_id: "name:alice",
            payload: { entity_id: "ent:alice", display_text: "Alice" },
            evidence: s,
          },
          {
            op_id: "op-asrt-1",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:founded",
            payload: {
              subject_id: "ent:alice",
              predicate: "founded",
              object_ref: "ent:helios",
              epistemic_status: "asserted",
              effective_from: "2026-01-10",
            },
            evidence: s,
          },
        ],
      });

      expect(commit1.commitSeq).toBe(1);
      expect(commit1.commitId).toBe("c:1");
      expect(commit1.parentSeq).toBeNull();
      expect(ledger1.getHeadCommitSeq()).toBe(1);
      expect(ledger1.getHeadCommitId()).toBe("c:1");
      expect(ledger1.listCommits()).toHaveLength(1);

      // Invalid commit (duplicate commitId) must fail in WASM without polluting SQLite.
      expect(() =>
        ledger1.appendCommit({
          commitId: "c:1",
          ops: [],
        }),
      ).toThrow();
      expect(ledger1.listCommits()).toHaveLength(1);

      expectedStateHash = ledger1.projectSummary().state_hash;
      const doctor = ledger1.runDoctor({
        checkHorizons: true,
        checkCharCutoffs: true,
        blockTexts: { b1: text },
      });
      expect(doctor.ok).toBe(true);
      expect(doctor.violations).toHaveLength(0);
    } finally {
      ledger1.close();
      ledger1.close(); // Idempotent close check.
      db1.close();
    }

    // Reopen from disk and assert byte-identical state_hash.
    const db2 = await openVaultDatabase({ filename: dbFile });
    const ledger2 = await openKvcsVaultLedger({
      repoId: "vault-persist-test",
      database: db2,
    });
    try {
      expect(ledger2.getHeadCommitSeq()).toBe(1);
      expect(ledger2.getHeadCommitId()).toBe("c:1");
      expect(ledger2.projectSummary().state_hash).toBe(expectedStateHash);
    } finally {
      ledger2.close();
      db2.close();
    }

    // Direct SQLite mutation is blocked by the single-writer guard; simulate
    // offline file tampering via raw SQLite and verify openKvcsVaultLedger rejects it.
    const db3 = await openVaultDatabase({ filename: dbFile });
    try {
      expect(() =>
        db3.adapter
          .prepare(
            "UPDATE kvcs_commits SET payload_sha256 = ? WHERE commit_seq = 1",
          )
          .run("f".repeat(64)),
      ).toThrow(/KVCS|direct SQLite mutations/i);

      const rawDb = new BunSqliteDatabase(dbFile);
      try {
        rawDb.exec("DROP TRIGGER IF EXISTS trg_kvcs_commits_guard_update;");
        rawDb
          .prepare(
            "UPDATE kvcs_commits SET payload_sha256 = ? WHERE commit_seq = 1",
          )
          .run("f".repeat(64));
      } finally {
        rawDb.close();
      }

      let tamperError: unknown;
      try {
        await openKvcsVaultLedger({
          repoId: "vault-persist-test",
          database: db3,
        });
      } catch (error: unknown) {
        tamperError = error;
      }
      expect(tamperError).toBeInstanceOf(Error);
      expect((tamperError as Error).message).toMatch(/integrity check failed/i);
    } finally {
      db3.close();
    }
  });

  test("evaluates Doyle TMS tiered impact and filters invalidated/retracted/review assertions", async () => {
    const ledger = await openKvcsVaultLedger({ repoId: "vault-tms-test" });

    try {
      const text =
        "Primary claim holds true. Derived claim relies on primary. Soft claim references primary.";
      const span1 = span(
        ledger,
        "doc-tms",
        "b-tms",
        text,
        "Primary claim holds true.",
      );
      const span2 = span(
        ledger,
        "doc-tms",
        "b-tms",
        text,
        "Derived claim relies on primary.",
      );
      const span3 = span(
        ledger,
        "doc-tms",
        "b-tms",
        text,
        "Soft claim references primary.",
      );

      ledger.appendCommit({
        ops: [
          {
            op_id: "op-e1",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:claim",
            payload: { entity_type: "concept" },
            evidence: span1,
          },
          {
            op_id: "op-n1",
            op_kind: "ADD_NAME",
            scope_id: "scope:main",
            target_id: "name:claim",
            payload: { entity_id: "ent:claim", display_text: "Primary" },
            evidence: span1,
          },
          {
            op_id: "op-a1",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:root",
            payload: {
              subject_id: "ent:claim",
              predicate: "has_status",
              object_ref: "ent:true",
              epistemic_status: "asserted",
            },
            evidence: span1,
          },
          {
            op_id: "op-a2",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:hard-dep",
            payload: {
              subject_id: "ent:claim",
              predicate: "implies",
              object_ref: "ent:derived",
              epistemic_status: "asserted",
            },
            evidence: span2,
            premise_refs: [
              {
                premise_kind: "assertion",
                premise_id: "asrt:root",
                relation: "depends_on",
              },
            ],
          },
          {
            op_id: "op-a3",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:soft-sup",
            payload: {
              subject_id: "ent:claim",
              predicate: "corroborates",
              object_ref: "ent:soft",
              epistemic_status: "asserted",
            },
            evidence: span3,
            premise_refs: [
              {
                premise_kind: "assertion",
                premise_id: "asrt:root",
                relation: "supports",
              },
            ],
          },
        ],
      });

      const impact = ledger.tmsImpact({
        premiseKind: "assertion",
        premiseId: "asrt:root",
        policy: "tiered",
      });
      expect(impact.invalidated_assertion_ids).toContain("asrt:hard-dep");
      expect(impact.needs_review_assertion_ids).toContain("asrt:soft-sup");

      // Retract root assertion in commit 2.
      ledger.appendCommit({
        ops: [
          {
            op_id: "op-retract",
            op_kind: "TRANSITION_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:root",
            payload: {
              assertion_id: "asrt:root",
              to_status: "retracted",
              reason: "superseded evidence",
            },
            evidence: span1,
          },
        ],
      });

      const filtered = runKvcsQcceQuery({
        ledger,
        question: "Primary",
        invalidatedAssertionIds: impact.invalidated_assertion_ids,
        needsReviewAssertionIds: impact.needs_review_assertion_ids,
        includeReviewFlagged: false,
      });
      expect(filtered.cards).toHaveLength(0);
      expect(filtered.rejectedInvalidatedCount).toBe(3);

      const withReview = runKvcsQcceQuery({
        ledger,
        question: "Primary",
        invalidatedAssertionIds: impact.invalidated_assertion_ids,
        needsReviewAssertionIds: impact.needs_review_assertion_ids,
        includeReviewFlagged: true,
      });
      expect(withReview.cards.map((c) => c.assertionId)).toEqual([
        "asrt:soft-sup",
      ]);
      expect(withReview.cards[0]?.needsReview).toBe(true);
      expect(withReview.rejectedInvalidatedCount).toBe(2);
    } finally {
      ledger.close();
    }
  });

  test("enforces K-5 grounding, K-6/K-12 horizons, hub pruning, ACLs, FTS seeds, and D-RR diversity", async () => {
    const dir = makeTempDir();
    const dbFile = join(dir, "hybrid-qcce.sqlite");
    const db = await openVaultDatabase({ filename: dbFile });
    const ledger = await openKvcsVaultLedger({
      repoId: "vault-qcce-test",
      database: db,
    });

    try {
      const doc1Text =
        "Apollo mission launched in 1969. Apollo carried telemetry sensors. Apollo had lunar module.";
      const doc2Text =
        "Apollo telemetry fed ground control. Secret Apollo override key.";
      const doc3Text = "Future Apollo 2027 archive entry released later.";

      registerDocAndChunks(db, ledger, "doc-1", "b1", doc1Text);
      registerDocAndChunks(db, ledger, "doc-2", "b2", doc2Text);
      registerDocAndChunks(db, ledger, "doc-3", "b3", doc3Text);

      const s1a = span(
        ledger,
        "doc-1",
        "b1",
        doc1Text,
        "Apollo mission launched in 1969.",
      );
      const s1b = span(
        ledger,
        "doc-1",
        "b1",
        doc1Text,
        "Apollo carried telemetry sensors.",
      );
      const s1c = span(
        ledger,
        "doc-1",
        "b1",
        doc1Text,
        "Apollo had lunar module.",
      );
      const s2a = span(
        ledger,
        "doc-2",
        "b2",
        doc2Text,
        "Apollo telemetry fed ground control.",
      );
      const s2Secret = span(
        ledger,
        "doc-secret",
        "b-sec",
        doc2Text,
        "Secret Apollo override key.",
      );
      const s3Future = span(
        ledger,
        "doc-3",
        "b3",
        doc3Text,
        "Future Apollo 2027 archive entry released later.",
      );

      const commit1Ops: GraphOp[] = [
        {
          op_id: "op-ent-apollo",
          op_kind: "ADD_ENTITY",
          scope_id: "scope:main",
          target_id: "ent:apollo",
          payload: { entity_type: "program" },
          evidence: s1a,
        },
        {
          op_id: "op-name-apollo",
          op_kind: "ADD_NAME",
          scope_id: "scope:main",
          target_id: "name:apollo",
          payload: { entity_id: "ent:apollo", display_text: "Apollo" },
          evidence: s1a,
        },
        {
          op_id: "op-a1",
          op_kind: "ADD_ASSERTION",
          scope_id: "scope:main",
          target_id: "asrt:d1-1",
          payload: {
            subject_id: "ent:apollo",
            predicate: "launched_in",
            object_ref: "ent:1969",
            epistemic_status: "asserted",
            effective_from: "2026-01-01",
          },
          evidence: s1a,
        },
        {
          op_id: "op-a2",
          op_kind: "ADD_ASSERTION",
          scope_id: "scope:main",
          target_id: "asrt:d1-2",
          payload: {
            subject_id: "ent:apollo",
            predicate: "carried",
            object_ref: "ent:sensors",
            epistemic_status: "asserted",
            effective_from: "2026-01-01",
          },
          evidence: s1b,
        },
        {
          op_id: "op-a3",
          op_kind: "ADD_ASSERTION",
          scope_id: "scope:main",
          target_id: "asrt:d1-3",
          payload: {
            subject_id: "ent:apollo",
            predicate: "included",
            object_ref: "ent:lm",
            epistemic_status: "asserted",
            effective_from: "2026-01-01",
          },
          evidence: s1c,
        },
        {
          op_id: "op-a4",
          op_kind: "ADD_ASSERTION",
          scope_id: "scope:main",
          target_id: "asrt:d2-1",
          payload: {
            subject_id: "ent:apollo",
            predicate: "fed",
            object_ref: "ent:ground",
            epistemic_status: "asserted",
            effective_from: "2026-01-01",
          },
          evidence: s2a,
        },
        {
          op_id: "op-hub-topic",
          op_kind: "ADD_ASSERTION",
          scope_id: "scope:main",
          target_id: "asrt:hub-topic",
          payload: {
            subject_id: "ent:apollo",
            predicate: STRUCTURAL_HUB_PREDICATES[0]!,
            object_ref: "ent:space",
            epistemic_status: "asserted",
            effective_from: "2026-01-01",
          },
          evidence: s1a,
        },
        {
          op_id: "op-hub-section",
          op_kind: "ADD_ASSERTION",
          scope_id: "scope:main",
          target_id: "asrt:hub-section",
          payload: {
            subject_id: "ent:apollo",
            predicate: STRUCTURAL_HUB_PREDICATES[1]!,
            object_ref: "ent:overview",
            epistemic_status: "asserted",
            effective_from: "2026-01-01",
          },
          evidence: s1b,
        },
        {
          op_id: "op-ungrounded",
          op_kind: "ADD_ASSERTION",
          scope_id: "scope:main",
          target_id: "asrt:bad-hash",
          payload: {
            subject_id: "ent:apollo",
            predicate: "corrupted_fact",
            object_ref: "ent:noise",
            epistemic_status: "asserted",
            effective_from: "2026-01-01",
          },
          evidence: {
            ...s1a,
            quote_sha256: "0".repeat(64),
          },
        },
        {
          op_id: "op-secret",
          op_kind: "ADD_ASSERTION",
          scope_id: "scope:main",
          target_id: "asrt:secret",
          payload: {
            subject_id: "ent:apollo",
            predicate: "has_key",
            object_ref: "ent:key",
            epistemic_status: "asserted",
            effective_from: "2026-01-01",
          },
          evidence: s2Secret,
        },
      ];

      ledger.appendCommit({
        revealOrdinal: 1,
        ops: commit1Ops,
      });

      // Commit 2 introduces a future assertion at revealOrdinal 2 / effective_from 2027-05-01.
      ledger.appendCommit({
        revealOrdinal: 2,
        ops: [
          {
            op_id: "op-future",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:future",
            payload: {
              subject_id: "ent:apollo",
              predicate: "archived_in",
              object_ref: "ent:archive-2027",
              epistemic_status: "asserted",
              effective_from: "2027-05-01",
            },
            evidence: s3Future,
          },
        ],
      });

      // Query bounded by maxRevealOrdinal=1 and ACL allowedDocIds=["doc-1", "doc-2"],
      // using a query term ("telemetry") present in FTS chunks rather than entity_names.
      const boundedResult = runKvcsQcceQuery({
        ledger,
        database: db,
        question: "telemetry",
        maxRevealOrdinal: 1,
        allowedDocIds: ["doc-1", "doc-2"],
        maxCards: 2,
      });

      expect(boundedResult.ftsMatchedDocIds).toEqual(["doc-1", "doc-2"]);
      expect(boundedResult.rejectedUngroundedCount).toBe(1);
      expect(boundedResult.rejectedHubCount).toBe(2);
      expect(boundedResult.rejectedAclCount).toBe(1);
      expect(boundedResult.rejectedOutOfHorizonCount).toBe(1);

      // D-RR round-robin with maxCards=2 must pick 1 card from doc-1 and 1 from doc-2,
      // rather than exhausting all doc-1 cards first.
      expect(boundedResult.cards).toHaveLength(2);
      expect(new Set(boundedResult.cards.map((c) => c.docId))).toEqual(
        new Set(["doc-1", "doc-2"]),
      );
      expect(boundedResult.cards.every((c) => c.viaFtsSeed)).toBe(true);

      // Query bounded by asOf="2026-06-01" also excludes the 2027 assertion explicitly.
      const asOfResult = runKvcsQcceQuery({
        ledger,
        database: db,
        question: "Apollo",
        asOf: "2026-06-01",
        allowedDocIds: ["doc-1", "doc-2", "doc-3"],
        includeStructuralHubs: true,
        maxCards: 10,
      });
      expect(asOfResult.rejectedOutOfHorizonCount).toBe(1);
      expect(asOfResult.rejectedHubCount).toBe(0);
      expect(
        asOfResult.cards.some((c) => c.assertionId === "asrt:future"),
      ).toBe(false);

      // Doctor detects the tampered quote_sha256 on op-ungrounded while all other spans pass.
      const dirtyDoctorReport = ledger.runDoctor({
        checkHorizons: true,
        checkCharCutoffs: true,
        blockTexts: {
          b1: doc1Text,
          b2: doc2Text,
          b3: doc3Text,
          "b-sec": doc2Text,
        },
      });
      expect(dirtyDoctorReport.ok).toBe(false);
      expect(
        dirtyDoctorReport.violations.some((v) => v.op_id === "op-ungrounded"),
      ).toBe(true);
    } finally {
      ledger.close();
      db.close();
    }
  });

  test("runDoctor passes across multi-commit grounded spans and horizons", async () => {
    const ledger = await openKvcsVaultLedger({ repoId: "vault-doctor-test" });
    try {
      const docAText = "Kveria uses KVCS WASM for deterministic projection.";
      const docBText = "QCCE filters mega-hub predicates safely.";
      const spanA = span(ledger, "doc-a", "blk-a", docAText, docAText);
      const spanB = span(ledger, "doc-b", "blk-b", docBText, docBText);

      ledger.appendCommit({
        revealOrdinal: 1,
        ops: [
          {
            op_id: "op-doc-a-ent",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:kveria",
            payload: { entity_type: "system" },
            evidence: spanA,
          },
          {
            op_id: "op-doc-a-asrt",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:kveria-kvcs",
            payload: {
              subject_id: "ent:kveria",
              predicate: "uses",
              object_ref: "ent:kvcs",
              epistemic_status: "asserted",
            },
            evidence: spanA,
          },
        ],
      });

      ledger.appendCommit({
        revealOrdinal: 2,
        ops: [
          {
            op_id: "op-doc-b-ent",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:qcce",
            payload: { entity_type: "system" },
            evidence: spanB,
          },
          {
            op_id: "op-doc-b-asrt",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:qcce-hub",
            payload: {
              subject_id: "ent:qcce",
              predicate: "filters",
              object_ref: "ent:hubs",
              epistemic_status: "asserted",
            },
            evidence: spanB,
          },
        ],
      });

      const report = ledger.runDoctor({
        checkHorizons: true,
        checkCharCutoffs: true,
        blockTexts: {
          "blk-a": docAText,
          "blk-b": docBText,
        },
      });
      expect(report.ok).toBe(true);
      expect(report.violations).toHaveLength(0);
      expect(report.checked_commits).toBe(2);
    } finally {
      ledger.close();
    }
  });
});
