import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type VaultFileGroup } from "@kveria/core";
import {
  checkHeadProjectionCache,
  clearHeadProjectionCache,
  extractMarkdownAndWikiLinks,
  isHeadProjectionCacheValid,
  KvcsLedgerGuardError,
  openKvcsVaultLedger,
  openVaultDatabase,
  projectGlobalGraph,
  projectLocalSubgraph,
  rebuildHeadProjectionCache,
  VAULT_SCHEMA_VERSION,
  type DocLocatorRecord,
  type KvcsVaultLedger,
  type SourceSpan,
  type VaultDatabase,
} from "@kveria/storage";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-kvcs-proj-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeLocator(
  docId: string,
  canonicalPath: string,
  contentSha256: string,
  status: DocLocatorRecord["status"] = "active",
): DocLocatorRecord {
  return {
    docId,
    sourceRefId: "src-main",
    relativePath: canonicalPath,
    canonicalPath,
    contentSha256,
    byteSize: 256,
    mtimeMs: 1_700_000_000_000,
    osFileId: null,
    chunkHashes: [],
    status,
    mediaKind: "text",
    updatedAt: "2026-12-14T00:00:00.000Z",
  };
}

function registerDocWithText(
  db: VaultDatabase,
  ledger: KvcsVaultLedger,
  docId: string,
  canonicalPath: string,
  text: string,
  commitSeq = 0,
): void {
  db.upsertLocator(
    makeLocator(docId, canonicalPath, ledger.core.sha256Hex(text)),
  );
  const chunks = ledger.core.chunkText({
    docId,
    text,
    prefix: `blk-${docId}`,
    maxChars: 1000,
    overlapChars: 0,
  });
  db.replaceDocChunks(
    docId,
    chunks.map((chunk) => ({
      chunkId: `${docId}#${chunk.chunk_index}`,
      chunkIndex: chunk.chunk_index,
      commitSeq,
      startOffset: chunk.char_start,
      endOffset: chunk.char_end,
      quoteSha256: chunk.quote_sha256,
      content: chunk.text ?? "",
      tags: [],
    })),
  );
}

function makeSpan(
  ledger: KvcsVaultLedger,
  docId: string,
  blockId: string,
  text: string,
  needle: string,
): SourceSpan {
  const span = ledger.core.spanForSubstring({
    docId,
    blockId,
    text,
    needle,
  });
  return { ...span };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("KVCS Typed Semantic Projection API & Rebuildable HEAD Cache", () => {
  test("extracts Wiki and Markdown links deterministically without fake folder nodes and preserves cluster metadata", async () => {
    const sampleMd = [
      "# Overview",
      "",
      "See [[apollo]] and [[sub/telemetry#sensors|Telemetry Note]].",
      "Also check [Archive](../archive/legacy.md#part1) and [External](https://example.com).",
      "Ignore `#inline-code` and `[[code-wikilink]]` and [anchor](#overview).",
      "```md",
      "[[fenced-wikilink]] and [fenced](../archive/ignored.md)",
      "```",
    ].join("\n");

    const extracted = extractMarkdownAndWikiLinks(sampleMd);
    expect(extracted).toEqual([
      { syntax: "wikilink", rawTarget: "apollo", label: null },
      {
        syntax: "wikilink",
        rawTarget: "sub/telemetry",
        label: "Telemetry Note",
      },
      {
        syntax: "markdown",
        rawTarget: "../archive/legacy.md",
        label: "Archive",
      },
    ]);

    const dir = makeTempDir();
    const db = await openVaultDatabase({
      filename: join(dir, "l0-only.sqlite"),
    });
    const ledger = await openKvcsVaultLedger({
      repoId: "l0-only-vault",
      database: db,
    });

    try {
      expect(VAULT_SCHEMA_VERSION).toBe(4);

      registerDocWithText(
        db,
        ledger,
        "doc-overview",
        "notes/overview.md",
        sampleMd,
      );
      registerDocWithText(
        db,
        ledger,
        "doc-apollo",
        "notes/apollo.md",
        "# Apollo\nLinked back to [[overview]].",
      );
      registerDocWithText(
        db,
        ledger,
        "doc-telemetry",
        "notes/sub/telemetry.md",
        "# Telemetry\nSensor log.",
      );
      registerDocWithText(
        db,
        ledger,
        "doc-legacy",
        "archive/legacy.md",
        "# Legacy\nArchived notes.",
      );
      db.upsertLocator(
        makeLocator(
          "doc-retracted",
          "archive/deleted.md",
          "f".repeat(64),
          "retracted",
        ),
      );

      const fileGroups: readonly VaultFileGroup[] = [
        {
          id: "mission",
          name: "Mission Core",
          colorToken: "teal",
          iconEmoji: "🚀",
          memberPaths: ["notes/overview.md", "notes/apollo.md"],
        },
      ];

      const projection = projectGlobalGraph({
        vaultDb: db,
        ledger,
        fileGroups,
      });

      // L0-only vault with 0 KVCS commits returns degraded L0 coverage cleanly.
      expect(projection.degraded).toBe(true);
      expect(projection.l0Only).toBe(true);
      expect(projection.coverage).toBe("L0_ONLY");
      expect(projection.headCommitSeq).toBe(0);

      // Zero fake OS folder nodes! Only document nodes in L0.
      expect(
        projection.nodes.every(
          (node) => node.kind === "document" || node.kind === "entity",
        ),
      ).toBe(true);
      expect(projection.nodes).toHaveLength(4);
      expect(
        projection.nodes.some((node) => node.docId === "doc-retracted"),
      ).toBe(false);

      // Clusters carry File Group and folder hull metadata without creating folder nodes.
      const overviewNode = projection.nodes.find(
        (n) => n.docId === "doc-overview",
      );
      expect(overviewNode?.clusterId).toBe("group:mission");
      expect(overviewNode?.clusterIds).toEqual([
        "group:mission",
        "folder:notes",
      ]);
      expect(projection.clusters.map((c) => c.clusterId)).toEqual([
        "folder:archive",
        "folder:notes",
        "folder:notes/sub",
        "group:mission",
      ]);
      const missionCluster = projection.clusters.find(
        (c) => c.clusterId === "group:mission",
      );
      expect(missionCluster).toEqual({
        clusterId: "group:mission",
        kind: "file_group",
        label: "🚀 Mission Core",
        colorToken: "teal",
        memberNodeIds: ["doc:doc-apollo", "doc:doc-overview"],
      });

      // Deterministic L0 doc_link edges.
      expect(
        projection.edges.every(
          (e) => e.layer === "L0" && e.kind === "doc_link",
        ),
      ).toBe(true);
      expect(
        projection.edges.map((e) => `${e.sourceId}->${e.targetId}`),
      ).toEqual([
        "doc:doc-apollo->doc:doc-overview",
        "doc:doc-overview->doc:doc-apollo",
        "doc:doc-overview->doc:doc-legacy",
        "doc:doc-overview->doc:doc-telemetry",
      ]);
    } finally {
      ledger.close();
      db.close();
    }
  });

  test("projects L0+L1 layers, honest TMS statuses (VALID/NEEDS_REVIEW/INVALIDATED), and provenance", async () => {
    const ledger = await openKvcsVaultLedger({ repoId: "tms-projection-test" });

    try {
      const text =
        "Primary claim holds true. Derived claim relies on primary. Soft claim references primary. Independent claim stands alone.";
      const span1 = makeSpan(
        ledger,
        "doc-1",
        "b1",
        text,
        "Primary claim holds true.",
      );
      const span2 = makeSpan(
        ledger,
        "doc-1",
        "b1",
        text,
        "Derived claim relies on primary.",
      );
      const span3 = makeSpan(
        ledger,
        "doc-1",
        "b1",
        text,
        "Soft claim references primary.",
      );
      const span4 = makeSpan(
        ledger,
        "doc-2",
        "b2",
        text,
        "Independent claim stands alone.",
      );

      ledger.appendCommit({
        commitId: "c:1",
        ops: [
          {
            op_id: "op-doc-1",
            op_kind: "REGISTER_DOCUMENT",
            scope_id: "scope:main",
            target_id: "doc-1",
            payload: {
              doc_id: "doc-1",
              version: "v1",
              authority: "published",
              metadata: { canonical_path: "notes/doc-1.md" },
            },
          },
          {
            op_id: "op-doc-2",
            op_kind: "REGISTER_DOCUMENT",
            scope_id: "scope:main",
            target_id: "doc-2",
            payload: {
              doc_id: "doc-2",
              version: "v1",
              authority: "published",
              metadata: { canonical_path: "notes/doc-2.md" },
            },
          },
          {
            op_id: "op-e-claim",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:claim",
            payload: { entity_type: "concept" },
            evidence: span1,
          },
          {
            op_id: "op-n-claim",
            op_kind: "ADD_NAME",
            scope_id: "scope:main",
            target_id: "name:claim",
            payload: {
              entity_id: "ent:claim",
              display_text: "Primary Claim",
              name_kind: "canonical",
            },
            evidence: span1,
          },
          {
            op_id: "op-e-ind",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:independent",
            payload: { entity_type: "concept" },
            evidence: span4,
          },
          {
            op_id: "op-a-root",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:root",
            payload: {
              subject_id: "ent:claim",
              predicate: "has_status",
              object_ref: "ent:true",
              epistemic_status: "OBSERVED",
            },
            evidence: span1,
          },
          {
            op_id: "op-a-hard",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:hard-dep",
            payload: {
              subject_id: "ent:claim",
              predicate: "implies",
              object_ref: "ent:derived",
              epistemic_status: "INFERRED",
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
            op_id: "op-a-soft",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:soft-sup",
            payload: {
              subject_id: "ent:claim",
              predicate: "corroborates",
              object_ref: "ent:soft",
              epistemic_status: "INFERRED",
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
          {
            op_id: "op-a-valid",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:valid",
            payload: {
              subject_id: "ent:independent",
              predicate: "verified_by",
              object_ref: "ent:evidence",
              epistemic_status: "OBSERVED",
            },
            evidence: span4,
          },
        ],
      });

      // Retract root assertion in commit 2 to trigger Doyle TMS cascade.
      ledger.appendCommit({
        commitId: "c:2",
        ops: [
          {
            op_id: "op-retract-root",
            op_kind: "TRANSITION_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:root",
            payload: {
              assertion_id: "asrt:root",
              to_status: "RETRACTED",
              reason: "refuted by audit",
            },
            evidence: span1,
          },
        ],
      });

      // Default view: includeL1=true, includeInvalidated=false.
      const defaultView = projectGlobalGraph({ ledger });
      expect(defaultView.degraded).toBe(false);
      expect(defaultView.l0Only).toBe(false);
      expect(defaultView.coverage).toBe("L1_COMPLETE");
      expect(defaultView.counts.hiddenInvalidatedCount).toBe(2);
      expect(defaultView.counts.validAssertions).toBe(1);
      expect(defaultView.counts.needsReviewAssertions).toBe(1);
      expect(defaultView.counts.invalidatedAssertions).toBe(0);

      const claimNode = defaultView.nodes.find((n) => n.id === "ent:claim");
      expect(claimNode?.label).toBe("Primary Claim");
      expect(claimNode?.docId).toBe("doc-1");

      const visibleEdgeIds = defaultView.edges.map((e) => e.id);
      expect(visibleEdgeIds).toEqual([
        "l1:assertion:asrt:soft-sup",
        "l1:assertion:asrt:valid",
      ]);

      const softEdge = defaultView.edges.find(
        (e) => e.id === "l1:assertion:asrt:soft-sup",
      );
      expect(softEdge?.tmsStatus).toBe("NEEDS_REVIEW");
      expect(softEdge?.commitId).toBe("c:1");
      expect(softEdge?.docId).toBe("doc-1");
      expect(softEdge?.evidence?.quote).toBe("Soft claim references primary.");

      const validEdge = defaultView.edges.find(
        (e) => e.id === "l1:assertion:asrt:valid",
      );
      expect(validEdge?.tmsStatus).toBe("VALID");
      expect(validEdge?.docId).toBe("doc-2");

      // Audit toggle: includeInvalidated=true exposes invalidated edges with provenance.
      const auditView = projectGlobalGraph({
        ledger,
        includeInvalidated: true,
      });
      expect(auditView.counts.hiddenInvalidatedCount).toBe(0);
      expect(auditView.counts.invalidatedAssertions).toBe(2);
      expect(
        auditView.edges
          .filter((e) => e.tmsStatus === "INVALIDATED")
          .map((e) => e.id),
      ).toEqual(["l1:assertion:asrt:hard-dep", "l1:assertion:asrt:root"]);

      // L0-only toggle: includeL1=false hides L1 entities/assertions while keeping L0 documents.
      const l0View = projectGlobalGraph({ ledger, includeL1: false });
      expect(l0View.nodes.every((n) => n.layer === "L0")).toBe(true);
      expect(l0View.edges.every((e) => e.layer === "L0")).toBe(true);
      expect(l0View.counts.l0DocumentNodes).toBe(2);
      expect(l0View.counts.l1EntityNodes).toBe(0);

      // L1-only toggle: includeL0=false hides L0 documents while keeping L1 entities/assertions.
      const l1View = projectGlobalGraph({ ledger, includeL0: false });
      expect(l1View.nodes.every((n) => n.layer === "L1")).toBe(true);
      expect(l1View.edges.every((e) => e.layer === "L1")).toBe(true);
      expect(l1View.counts.l0DocumentNodes).toBe(0);
      expect(l1View.counts.l1EntityNodes).toBeGreaterThan(0);
    } finally {
      ledger.close();
    }
  });

  test("enforces top-degree global bounding and N-hop BFS local subgraph extraction", async () => {
    const ledger = await openKvcsVaultLedger({ repoId: "bounding-bfs-test" });

    try {
      const text = "Chain A -> B -> C -> D -> E plus Hub spoke links.";
      const s = makeSpan(ledger, "doc-chain", "b1", text, text);

      // Build chain ent:a - ent:b - ent:c - ent:d - ent:e and extra hub links on ent:b.
      ledger.appendCommit({
        ops: [
          ...[
            "ent:a",
            "ent:b",
            "ent:c",
            "ent:d",
            "ent:e",
            "ent:x1",
            "ent:x2",
            "ent:isolated",
          ].map((id, idx) => ({
            op_id: `op-ent-${idx}`,
            op_kind: "ADD_ENTITY" as const,
            scope_id: "scope:main",
            target_id: id,
            payload: { entity_type: "node" },
            evidence: s,
          })),
          {
            op_id: "op-ab",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:ab",
            payload: {
              subject_id: "ent:a",
              predicate: "next",
              object_ref: "ent:b",
            },
            evidence: s,
          },
          {
            op_id: "op-bc",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:bc",
            payload: {
              subject_id: "ent:b",
              predicate: "next",
              object_ref: "ent:c",
            },
            evidence: s,
          },
          {
            op_id: "op-cd",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:cd",
            payload: {
              subject_id: "ent:c",
              predicate: "next",
              object_ref: "ent:d",
            },
            evidence: s,
          },
          {
            op_id: "op-de",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:de",
            payload: {
              subject_id: "ent:d",
              predicate: "next",
              object_ref: "ent:e",
            },
            evidence: s,
          },
          {
            op_id: "op-bx1",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:bx1",
            payload: {
              subject_id: "ent:b",
              predicate: "spoke",
              object_ref: "ent:x1",
            },
            evidence: s,
          },
          {
            op_id: "op-bx2",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:bx2",
            payload: {
              subject_id: "ent:b",
              predicate: "spoke",
              object_ref: "ent:x2",
            },
            evidence: s,
          },
        ],
      });

      // Top-degree bounding to 3 nodes keeps ent:b (deg 4), ent:c (deg 2), ent:d (deg 2).
      const bounded = projectGlobalGraph({ ledger, maxNodes: 3 });
      expect(bounded.truncated).toBe(true);
      expect(bounded.counts.totalNodes).toBe(8);
      expect(bounded.counts.returnedNodes).toBe(3);
      expect(bounded.nodes.map((n) => n.id)).toEqual([
        "ent:b",
        "ent:c",
        "ent:d",
      ]);

      // Max edges bounding.
      const edgeBounded = projectGlobalGraph({ ledger, maxEdges: 2 });
      expect(edgeBounded.truncated).toBe(true);
      expect(edgeBounded.edges).toHaveLength(2);

      // 0-hop local subgraph.
      const hop0 = projectLocalSubgraph("ent:a", { ledger, hops: 0 });
      expect(hop0.nodes.map((n) => n.id)).toEqual(["ent:a"]);
      expect(hop0.nodes[0]?.hopDistance).toBe(0);
      expect(hop0.edges).toHaveLength(0);

      // 2-hop BFS from ent:a reaches ent:a (0), ent:b (1), ent:c (2), ent:x1 (2), ent:x2 (2).
      const hop2 = projectLocalSubgraph("ent:a", { ledger, hops: 2 });
      expect(hop2.truncated).toBe(false);
      expect(hop2.centerNodeId).toBe("ent:a");
      expect(hop2.hops).toBe(2);
      expect(hop2.nodes.map((n) => [n.id, n.hopDistance])).toEqual([
        ["ent:a", 0],
        ["ent:b", 1],
        ["ent:c", 2],
        ["ent:x1", 2],
        ["ent:x2", 2],
      ]);
      expect(hop2.nodes.some((n) => n.id === "ent:d")).toBe(false);
      expect(hop2.nodes.some((n) => n.id === "ent:isolated")).toBe(false);

      // Bounded BFS truncation.
      const hop4Trunc = projectLocalSubgraph("ent:a", {
        ledger,
        hops: 4,
        maxNodes: 3,
      });
      expect(hop4Trunc.truncated).toBe(true);
      expect(hop4Trunc.nodes).toHaveLength(3);

      // Unknown center returns empty cleanly.
      const missing = projectLocalSubgraph("ent:nonexistent", {
        ledger,
        hops: 2,
      });
      expect(missing.nodes).toEqual([]);
      expect(missing.edges).toEqual([]);
      expect(missing.truncated).toBe(false);
    } finally {
      ledger.close();
    }
  });

  test("uses materialized HEAD SQLite cache on hit, invalidates on commit, rebuilds cleanly, and falls back to WASM for as-of", async () => {
    const dir = makeTempDir();
    const dbFile = join(dir, "cache-projection.sqlite");
    const db = await openVaultDatabase({ filename: dbFile });
    const ledger = await openKvcsVaultLedger({
      repoId: "cache-test-vault",
      database: db,
    });

    try {
      const doc1Text = "Helios uses [[doc-2]].";
      const doc2Text = "Future claim in 2027.";
      registerDocWithText(db, ledger, "doc-1", "notes/doc-1.md", doc1Text, 1);

      const s1 = makeSpan(
        ledger,
        "doc-1",
        "blk-doc-1",
        doc1Text,
        "Helios uses [[doc-2]].",
      );
      const s2 = makeSpan(
        ledger,
        "doc-2",
        "blk-doc-2",
        doc2Text,
        "Future claim in 2027.",
      );

      ledger.appendCommit({
        commitId: "c:1",
        createdAt: "2026-01-10T00:00:00.000Z",
        ops: [
          {
            op_id: "op-e1",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:helios",
            payload: { entity_type: "system" },
            evidence: s1,
          },
          {
            op_id: "op-a1",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:v1",
            payload: {
              subject_id: "ent:helios",
              predicate: "runs_on",
              object_ref: "ent:kvcs",
              epistemic_status: "OBSERVED",
              effective_from: "2026-01-01",
            },
            evidence: s1,
          },
        ],
      });

      // Cold cache initially.
      expect(checkHeadProjectionCache(db, ledger)).toMatchObject({
        valid: false,
        reason: "cold",
        cachedHeadCommitSeq: null,
        ledgerHeadCommitSeq: 1,
      });
      expect(isHeadProjectionCacheValid(db, ledger)).toBe(false);

      const coldResult = projectGlobalGraph({ vaultDb: db, ledger });
      expect(coldResult.fromCache).toBe(false);
      expect(coldResult.cacheStatus).toBe("miss");
      expect(coldResult.coverage).toBe("L1_COMPLETE");

      // Rebuild materialized HEAD SQLite cache.
      const meta = rebuildHeadProjectionCache(db, ledger);
      expect(meta.headCommitSeq).toBe(1);
      expect(meta.headCommitId).toBe("c:1");
      expect(isHeadProjectionCacheValid(db, ledger)).toBe(true);

      // Spy on ledger.project to prove HEAD cache hits bypass WASM project().
      const originalProject = ledger.project.bind(ledger);
      let wasmProjectCalls = 0;
      const spiedLedger: KvcsVaultLedger = {
        ...ledger,
        project(opts) {
          wasmProjectCalls += 1;
          return originalProject(opts);
        },
      };

      const hitGlobal = projectGlobalGraph({
        vaultDb: db,
        ledger: spiedLedger,
      });
      expect(hitGlobal.fromCache).toBe(true);
      expect(hitGlobal.cacheStatus).toBe("hit");
      expect(hitGlobal.stateHash).toBe(coldResult.stateHash);
      expect(hitGlobal.nodes.map((n) => n.id)).toEqual(
        coldResult.nodes.map((n) => n.id),
      );
      expect(hitGlobal.edges.map((e) => e.id)).toEqual(
        coldResult.edges.map((e) => e.id),
      );

      const hitLocal = projectLocalSubgraph("ent:helios", {
        vaultDb: db,
        ledger: spiedLedger,
        hops: 1,
      });
      expect(hitLocal.fromCache).toBe(true);
      expect(hitLocal.cacheStatus).toBe("hit");
      expect(hitLocal.nodes.map((n) => n.id)).toEqual([
        "ent:helios",
        "ent:kvcs",
      ]);
      expect(wasmProjectCalls).toBe(0);

      // Appending commit 2 invalidates HEAD cache automatically via headCommitSeq mismatch.
      registerDocWithText(db, ledger, "doc-2", "notes/doc-2.md", doc2Text, 2);
      ledger.appendCommit({
        commitId: "c:2",
        createdAt: "2026-08-01T00:00:00.000Z",
        ops: [
          {
            op_id: "op-a2",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:v2-future",
            payload: {
              subject_id: "ent:helios",
              predicate: "ships_in",
              object_ref: "ent:y2027",
              epistemic_status: "OBSERVED",
              effective_from: "2027-05-01",
            },
            evidence: s2,
          },
        ],
      });

      expect(checkHeadProjectionCache(db, ledger)).toMatchObject({
        valid: false,
        reason: "head_commit_mismatch",
        cachedHeadCommitSeq: 1,
        ledgerHeadCommitSeq: 2,
      });

      // Stale fallback calls WASM project() transparently.
      const staleFallback = projectGlobalGraph({
        vaultDb: db,
        ledger: spiedLedger,
      });
      expect(staleFallback.fromCache).toBe(false);
      expect(staleFallback.cacheStatus).toBe("stale");
      expect(wasmProjectCalls).toBe(1);
      expect(
        staleFallback.edges.some((e) => e.id === "l1:assertion:asrt:v2-future"),
      ).toBe(true);

      // Historical as-of queries bypass HEAD SQLite cache and use WASM project().
      const asOfSeq1 = projectGlobalGraph({
        vaultDb: db,
        ledger: spiedLedger,
        asOfCommitSeq: 1,
      });
      expect(asOfSeq1.fromCache).toBe(false);
      expect(asOfSeq1.cacheStatus).toBe("bypassed");
      expect(asOfSeq1.asOfCommitSeq).toBe(1);
      expect(asOfSeq1.headCommitSeq).toBe(2);
      expect(
        asOfSeq1.edges.some((e) => e.id === "l1:assertion:asrt:v2-future"),
      ).toBe(false);
      expect(asOfSeq1.edges.some((e) => e.id === "l1:assertion:asrt:v1")).toBe(
        true,
      );
      expect(wasmProjectCalls).toBe(2);

      // Valid-time asOfTimestamp filters out 2027-05-01 claim.
      const asOfDate = projectGlobalGraph({
        vaultDb: db,
        ledger: spiedLedger,
        asOfTimestamp: "2026-06-01",
      });
      expect(asOfDate.fromCache).toBe(false);
      expect(asOfDate.cacheStatus).toBe("bypassed");
      expect(asOfDate.asOfTimestamp).toBe("2026-06-01");
      expect(
        asOfDate.edges.some((e) => e.id === "l1:assertion:asrt:v2-future"),
      ).toBe(false);
      expect(asOfDate.edges.some((e) => e.id === "l1:assertion:asrt:v1")).toBe(
        true,
      );

      // autoWarmCache=true refreshes HEAD SQLite cache on stale/miss.
      const warmed = projectGlobalGraph({
        vaultDb: db,
        ledger: spiedLedger,
        autoWarmCache: true,
      });
      expect(warmed.cacheStatus).toBe("stale");
      expect(isHeadProjectionCacheValid(db, ledger)).toBe(true);

      const postWarmHit = projectGlobalGraph({
        vaultDb: db,
        ledger: spiedLedger,
      });
      expect(postWarmHit.fromCache).toBe(true);
      expect(postWarmHit.cacheStatus).toBe("hit");

      // clearHeadProjectionCache drops disposable tables cleanly.
      clearHeadProjectionCache(db);
      expect(checkHeadProjectionCache(db, ledger).reason).toBe("cold");

      // Read-only database refuses cache writes while allowing read-only projections.
      const roDb = await openVaultDatabase({
        filename: dbFile,
        readonly: true,
      });
      try {
        expect(() => rebuildHeadProjectionCache(roDb, ledger)).toThrow(
          KvcsLedgerGuardError,
        );
        expect(() => clearHeadProjectionCache(roDb)).toThrow(
          KvcsLedgerGuardError,
        );
        const roProj = projectGlobalGraph({ vaultDb: roDb, ledger });
        expect(roProj.fromCache).toBe(false);
        expect(
          roProj.edges.some((e) => e.id === "l1:assertion:asrt:v2-future"),
        ).toBe(true);
      } finally {
        roDb.close();
      }
    } finally {
      ledger.close();
      db.close();
    }
  });

  test("tracks L1_PARTIAL coverage, identity links, grounding edges, bare docId BFS lookup, and L0 digest invalidation", async () => {
    const dir = makeTempDir();
    const db = await openVaultDatabase({
      filename: join(dir, "partial-coverage.sqlite"),
    });
    const ledger = await openKvcsVaultLedger({
      repoId: "partial-coverage-vault",
      database: db,
    });

    try {
      const docAText = "Alice met Bob. See [[doc-b]].";
      const docBText = "Unextracted note B.";
      registerDocWithText(db, ledger, "doc-a", "notes/a.md", docAText, 1);
      registerDocWithText(db, ledger, "doc-b", "notes/b.md", docBText, 0);

      const spanA = makeSpan(
        ledger,
        "doc-a",
        "blk-doc-a",
        docAText,
        "Alice met Bob.",
      );
      ledger.appendCommit({
        ops: [
          {
            op_id: "op-ea",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:alice",
            payload: { entity_type: "person" },
            evidence: spanA,
          },
          {
            op_id: "op-na",
            op_kind: "ADD_NAME",
            scope_id: "scope:main",
            target_id: "name:alice",
            payload: { entity_id: "ent:alice", display_text: "Alice" },
            evidence: spanA,
          },
          {
            op_id: "op-eb",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:bob",
            payload: { entity_type: "person" },
            evidence: spanA,
          },
          {
            op_id: "op-id-link",
            op_kind: "LINK_IDENTITY",
            scope_id: "scope:main",
            target_id: "idlink:1",
            payload: {
              left_id: "ent:alice",
              right_id: "ent:bob",
              relation: "DISTINCT",
              epistemic_status: "OBSERVED",
            },
          },
        ],
      });

      const partial = projectGlobalGraph({
        vaultDb: db,
        ledger,
        includeGroundingEdges: true,
      });
      expect(partial.coverage).toBe("L1_PARTIAL");
      expect(partial.degraded).toBe(false);
      expect(
        partial.edges.some(
          (e) => e.kind === "identity_link" && e.predicate === "DISTINCT",
        ),
      ).toBe(true);
      expect(
        partial.edges.some(
          (e) =>
            e.kind === "citation" &&
            e.predicate === "grounded_in" &&
            e.targetId === "doc:doc-a",
        ),
      ).toBe(true);

      // Local subgraph by bare docId resolves to "doc:doc-a" and traverses L0 + grounding edges.
      const localDoc = projectLocalSubgraph("doc-a", {
        vaultDb: db,
        ledger,
        hops: 1,
        includeGroundingEdges: true,
      });
      expect(localDoc.centerNodeId).toBe("doc:doc-a");
      expect(localDoc.nodes.map((n) => n.id)).toContain("doc:doc-b");
      expect(localDoc.nodes.map((n) => n.id)).toContain("ent:alice");

      // Rebuild cache, then mutate only L0 doc_locators without a KVCS commit.
      rebuildHeadProjectionCache(db, ledger);
      expect(isHeadProjectionCacheValid(db, ledger)).toBe(true);
      registerDocWithText(db, ledger, "doc-c", "notes/c.md", "New L0 note.", 0);
      expect(checkHeadProjectionCache(db, ledger)).toMatchObject({
        valid: false,
        reason: "l0_digest_mismatch",
      });
    } finally {
      ledger.close();
      db.close();
    }
  });

  test("preserves SQLite HEAD cache hit and attaches live fileGroups cluster metadata", async () => {
    const db = await openVaultDatabase({ filename: ":memory:" });
    const ledger = await openKvcsVaultLedger({
      repoId: "cached-groups-vault",
      database: db,
    });

    try {
      registerDocWithText(
        db,
        ledger,
        "doc-a",
        "notes/a.md",
        "Alpha note linking [[b]].",
        0,
      );
      registerDocWithText(
        db,
        ledger,
        "doc-b",
        "research/b.md",
        "Beta note.",
        0,
      );

      rebuildHeadProjectionCache(db, ledger);
      expect(isHeadProjectionCacheValid(db, ledger)).toBe(true);

      let wasmProjectCalls = 0;
      const spiedLedger = Object.create(ledger) as KvcsVaultLedger;
      spiedLedger.project = (opts) => {
        wasmProjectCalls += 1;
        return ledger.project(opts);
      };

      const fileGroups = [
        {
          id: "cross-study",
          name: "Cross Study",
          iconEmoji: "🧪",
          colorToken: "teal" as const,
          memberPaths: ["notes/a.md", "research/b.md"],
        },
      ];

      const cachedGlobal = projectGlobalGraph({
        vaultDb: db,
        ledger: spiedLedger,
        fileGroups,
      });
      expect(cachedGlobal.fromCache).toBe(true);
      expect(cachedGlobal.cacheStatus).toBe("hit");
      expect(wasmProjectCalls).toBe(0);
      expect(
        cachedGlobal.clusters.find((c) => c.clusterId === "group:cross-study"),
      ).toMatchObject({
        clusterId: "group:cross-study",
        kind: "file_group",
        label: "🧪 Cross Study",
        colorToken: "teal",
        memberNodeIds: ["doc:doc-a", "doc:doc-b"],
      });
      expect(
        cachedGlobal.nodes.every(
          (n) => n.kind === "document" || n.kind === "entity",
        ),
      ).toBe(true);

      const cachedLocal = projectLocalSubgraph("doc-a", {
        vaultDb: db,
        ledger: spiedLedger,
        hops: 1,
        fileGroups,
      });
      expect(cachedLocal.fromCache).toBe(true);
      expect(cachedLocal.cacheStatus).toBe("hit");
      expect(wasmProjectCalls).toBe(0);
      expect(
        cachedLocal.clusters.some((c) => c.clusterId === "group:cross-study"),
      ).toBe(true);
    } finally {
      ledger.close();
      db.close();
    }
  });
});
