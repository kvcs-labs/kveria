import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type SourceRef, type VaultManifest } from "@kveria/core";
import {
  classifyMediaKind,
  coalesceFilesystemEvents,
  computeChunkJaccardSimilarity,
  computePathEditDistance,
  openKvcsVaultLedger,
  openVaultDatabase,
  reconcileTargetedRenameOrMove,
  reconcileVault,
  scanVaultSourceRoot,
  type ScannedFileEntry,
  type SourceScanResult,
} from "@kveria/storage";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-reconciler-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeManifest(
  sources: readonly SourceRef[],
  id = "reconcile-vault",
): VaultManifest {
  return {
    schemaVersion: 1,
    id,
    name: "Reconcile Test Vault",
    createdAt: "2026-12-09T00:00:00.000Z",
    relocationHint: "prompt",
    sources,
  };
}

function makeDeterministicClock(startMs = 1_765_000_000_000): () => string {
  let tick = 0;
  return () => {
    const iso = new Date(startMs + tick * 1000).toISOString();
    tick += 1;
    return iso;
  };
}

function makeDeterministicIdGen(prefix = "doc:test:"): () => string {
  let seq = 0;
  return () => {
    seq += 1;
    return `${prefix}${seq}`;
  };
}

function buildMultiChunkText(paragraphs: readonly string[]): string {
  // Pad each paragraph so deterministic ~1000-char chunking puts each in its own chunk.
  return paragraphs
    .map((p, idx) => {
      const tag = `[SECTION-${idx}] ${p} `;
      return tag.padEnd(950, ".");
    })
    .join("\n\n");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Vault File Reconciler & Zero-LLM Relocation", () => {
  test("pure helpers classify media kinds, Jaccard similarity, and Levenshtein edit distance", () => {
    expect(classifyMediaKind("notes/guide.MD")).toBe("text");
    expect(classifyMediaKind("src/main.ts")).toBe("text");
    expect(classifyMediaKind("assets/diagram.PNG")).toBe("image");
    expect(classifyMediaKind("papers/kvcs.pdf")).toBe("pdf");
    expect(classifyMediaKind("archive/issue01.cbz")).toBe("comic");
    expect(classifyMediaKind("bin/noext")).toBe("other");

    expect(computeChunkJaccardSimilarity([], [])).toBe(0);
    expect(
      computeChunkJaccardSimilarity(["h1", "h2", "h3"], ["h1", "h2", "h4"]),
    ).toBeCloseTo(2 / 4, 6);
    expect(computeChunkJaccardSimilarity(["a"], ["b"])).toBe(0);

    expect(computePathEditDistance("notes/a.md", "notes/a.md")).toBe(0);
    expect(computePathEditDistance("notes/a.md", "notes/b.md")).toBe(1);
    expect(computePathEditDistance("", "abc")).toBe(3);
    expect(computePathEditDistance("kitten", "sitting")).toBe(3);
  });

  test("pure rename and cross-folder move preserve docId at $0 LLM cost with valid KVCS commits", async () => {
    const dir = makeTempDir();
    const rootA = join(dir, "source-a");
    const rootB = join(dir, "source-b");
    mkdirSync(join(rootA, "inbox"), { recursive: true });
    mkdirSync(join(rootA, "archive"), { recursive: true });
    mkdirSync(rootB, { recursive: true });

    const noteContent = "Kveria reconciliation preserves document identity.";
    const notePath = join(rootA, "inbox", "alpha.md");
    writeFileSync(notePath, noteContent, "utf8");

    const db = await openVaultDatabase({ filename: join(dir, "vault.sqlite") });
    const ledger = await openKvcsVaultLedger({
      repoId: "vault-reloc-test",
      database: db,
    });

    try {
      const manifest = makeManifest([
        {
          id: "src-a",
          label: "Primary",
          rootUri: rootA,
          includeGlobs: ["**/*.md"],
          excludeGlobs: ["**/.git/**"],
        },
        {
          id: "src-b",
          label: "Archive",
          rootUri: rootB,
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ]);
      const nowIso = makeDeterministicClock();
      const idGen = makeDeterministicIdGen();

      const initial = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      expect(initial.summary.addedCount).toBe(1);
      expect(initial.summary.kvcsCommitsAppended).toBe(1);
      const docId = initial.changes[0]!.docId;

      // Move inside same SourceRef across folders (inbox -> archive).
      const movedSameSourcePath = join(rootA, "archive", "alpha-renamed.md");
      renameSync(notePath, movedSameSourcePath);

      const relocatedSame = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      expect(relocatedSame.summary.relocatedCount).toBe(1);
      expect(relocatedSame.summary.llmCallsSavedByRelocation).toBe(1);
      expect(relocatedSame.summary.kvcsCommitsAppended).toBe(1);
      expect(relocatedSame.changes[0]).toMatchObject({
        action: "relocated",
        docId,
        sourceRefId: "src-a",
        relativePath: "archive/alpha-renamed.md",
        previousSourceRefId: "src-a",
        previousRelativePath: "inbox/alpha.md",
        llmExtractionNeeded: false,
      });

      // Move across SourceRefs (src-a -> src-b).
      renameSync(movedSameSourcePath, join(rootB, "final-alpha.md"));
      const relocatedCross = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      expect(relocatedCross.summary.relocatedCount).toBe(1);
      expect(relocatedCross.changes[0]).toMatchObject({
        action: "relocated",
        docId,
        sourceRefId: "src-b",
        relativePath: "final-alpha.md",
        previousSourceRefId: "src-a",
        previousRelativePath: "archive/alpha-renamed.md",
        llmExtractionNeeded: false,
      });

      // FTS5 remains intact and queryable under the original docId.
      const ftsHits = db.searchChunksFts("reconciliation");
      expect(ftsHits).toHaveLength(1);
      expect(ftsHits[0]?.docId).toBe(docId);

      // KVCS state tracks supersession + alias name + clean doctor check.
      const projected = ledger.project();
      expect(
        projected.document_supersessions.some(
          (sup) => sup.doc_id === docId && sup.reason === "relocated",
        ),
      ).toBe(true);
      expect(Object.keys(projected.entity_names).length).toBeGreaterThanOrEqual(
        2,
      );

      const doctor = ledger.runDoctor({
        checkHorizons: true,
        checkCharCutoffs: true,
        blockTexts: {
          [`${docId}#0`]: noteContent,
        },
      });
      expect(doctor.ok).toBe(true);
      expect(doctor.violations).toHaveLength(0);
    } finally {
      ledger.close();
      db.close();
    }
  });

  test("move + content edit matches via osFileId and Jaccard >= 0.55, rejecting Jaccard < 0.55", async () => {
    const dir = makeTempDir();
    const root = join(dir, "vault");
    mkdirSync(join(root, "drafts"), { recursive: true });
    mkdirSync(join(root, "published"), { recursive: true });

    const originalText = buildMultiChunkText([
      "Alpha paragraph discusses deterministic chunk hashes.",
      "Beta paragraph discusses Doyle truth maintenance.",
      "Gamma paragraph discusses vault storage design.",
      "Delta paragraph discusses initial summary.",
    ]);
    const fileA = join(root, "drafts", "multi.md");
    writeFileSync(fileA, originalText, "utf8");

    const db = await openVaultDatabase({ filename: ":memory:" });
    const ledger = await openKvcsVaultLedger({
      repoId: "vault-move-edit-test",
      database: db,
    });

    try {
      const source: SourceRef = {
        id: "src-main",
        label: "Main",
        rootUri: root,
        includeGlobs: ["**/*.md"],
        excludeGlobs: [],
      };
      const manifest = makeManifest([source]);
      const nowIso = makeDeterministicClock();
      const idGen = makeDeterministicIdGen();

      const initRes = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      const docId = initRes.changes[0]!.docId;

      // 1. Move + edit on real filesystem (preserves osFileId AND high Jaccard).
      const movedFile = join(root, "published", "multi-v2.md");
      const editedText = buildMultiChunkText([
        "Alpha paragraph discusses deterministic chunk hashes.",
        "Beta paragraph discusses Doyle truth maintenance.",
        "Gamma paragraph discusses vault storage design.",
        "Delta paragraph was revised with new conclusions.",
      ]);
      renameSync(fileA, movedFile);
      writeFileSync(movedFile, editedText, "utf8");

      const moveEditByFs = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      expect(moveEditByFs.summary.movedAndEditedCount).toBe(1);
      expect(moveEditByFs.changes[0]).toMatchObject({
        action: "moved-and-edited",
        docId,
        relativePath: "published/multi-v2.md",
        previousRelativePath: "drafts/multi.md",
        changedChunkIndices: [3],
        skippedChunkCount: 3,
        llmExtractionNeeded: true,
      });

      // 2. Match purely by Jaccard >= 0.55 when osFileId changes (e.g. copy/rewrite).
      const prevScan = scanVaultSourceRoot(source, root);
      const prevFile = prevScan.files[0]!;
      const rewrittenText = buildMultiChunkText([
        "Alpha paragraph discusses deterministic chunk hashes.",
        "Beta paragraph discusses Doyle truth maintenance.",
        "Gamma paragraph discusses vault storage design.",
        "Delta paragraph updated via clean copy with new inode.",
      ]);
      const rewrittenPath = join(root, "published", "multi-v3.md");
      unlinkSync(movedFile);
      writeFileSync(rewrittenPath, rewrittenText, "utf8");
      const currentScan = scanVaultSourceRoot(source, root);
      const nextFile = currentScan.files[0]!;

      // Force distinct osFileId to guarantee Jaccard path is exercised.
      const syntheticHighJaccard: Record<string, SourceScanResult> = {
        "src-main": {
          sourceRefId: "src-main",
          rootDir: root,
          online: true,
          files: [
            {
              ...nextFile,
              osFileId: `${prevFile.osFileId ?? "0:0"}-different`,
            },
          ],
        },
      };

      const jaccardMatch = reconcileVault({
        manifest,
        database: db,
        ledger,
        scannedSources: syntheticHighJaccard,
        nowIso,
        idGenerator: idGen,
      });
      expect(jaccardMatch.summary.movedAndEditedCount).toBe(1);
      expect(jaccardMatch.changes[0]).toMatchObject({
        action: "moved-and-edited",
        docId,
        relativePath: "published/multi-v3.md",
        skippedChunkCount: 3,
        changedChunkIndices: [3],
      });

      // 3. Reject move+edit when osFileId differs AND Jaccard < 0.55 (3 of 4 chunks replaced => 1/7 < 0.55).
      const lowSimilarityText = buildMultiChunkText([
        "Alpha paragraph discusses deterministic chunk hashes.",
        "Completely unrelated topic one.",
        "Completely unrelated topic two.",
        "Completely unrelated topic three.",
      ]);
      unlinkSync(rewrittenPath);
      writeFileSync(
        join(root, "published", "unrelated.md"),
        lowSimilarityText,
        "utf8",
      );
      const lowScan = scanVaultSourceRoot(source, root);
      const lowEntry: ScannedFileEntry = {
        ...lowScan.files[0]!,
        osFileId: "9999:9999",
      };

      const rejectedMove = reconcileVault({
        manifest,
        database: db,
        ledger,
        scannedSources: {
          "src-main": {
            sourceRefId: "src-main",
            rootDir: root,
            online: true,
            files: [lowEntry],
          },
        },
        nowIso,
        idGenerator: idGen,
      });
      expect(rejectedMove.summary.movedAndEditedCount).toBe(0);
      expect(rejectedMove.summary.addedCount).toBe(1);
      expect(rejectedMove.summary.missingPendingCount).toBe(1);
      expect(
        rejectedMove.changes.find((c) => c.action === "added")?.docId,
      ).not.toBe(docId);

      expect(ledger.runDoctor({ checkHorizons: true }).ok).toBe(true);
    } finally {
      ledger.close();
      db.close();
    }
  });

  test("duplicate-content 4-tier tie-breaker uses osFileId, parent dir locality, edit distance, and mtimeMs", async () => {
    const db = await openVaultDatabase({ filename: ":memory:" });
    try {
      const dupHash = "d".repeat(64);
      const now = "2026-12-09T00:00:00.000Z";
      const manifest = makeManifest([
        {
          id: "src-1",
          label: "S1",
          rootUri: "/virtual/s1",
          includeGlobs: [],
          excludeGlobs: [],
        },
        {
          id: "src-2",
          label: "S2",
          rootUri: "/virtual/s2",
          includeGlobs: [],
          excludeGlobs: [],
        },
      ]);

      // Seed 4 locators with identical contentSha256:
      // - doc-inode: in src-2, matches moved file by osFileId despite cross-source
      // - doc-dir: in src-1/folder-a/note.md, shares parent dir with src-1/folder-a/note-copy.md
      // - doc-dist-close: in src-1/folder-b/alpha.md
      // - doc-dist-far: in src-1/folder-c/zzzzzzzz.md
      // Plus two identical-distance candidates for mtimeMs tie-break.
      const seeded = [
        {
          docId: "doc-inode",
          sourceRefId: "src-2",
          relativePath: "remote/orig.md",
          canonicalPath: "remote/orig.md",
          contentSha256: dupHash,
          byteSize: 40,
          mtimeMs: 1000,
          osFileId: "1:101",
          chunkHashes: ["c1"],
          status: "active" as const,
          mediaKind: "text" as const,
          updatedAt: now,
        },
        {
          docId: "doc-dir",
          sourceRefId: "src-1",
          relativePath: "folder-a/original.md",
          canonicalPath: "folder-a/original.md",
          contentSha256: dupHash,
          byteSize: 40,
          mtimeMs: 1000,
          osFileId: "1:201",
          chunkHashes: ["c1"],
          status: "active" as const,
          mediaKind: "text" as const,
          updatedAt: now,
        },
        {
          docId: "doc-dist-close",
          sourceRefId: "src-1",
          relativePath: "folder-b/report-1.md",
          canonicalPath: "folder-b/report-1.md",
          contentSha256: dupHash,
          byteSize: 40,
          mtimeMs: 1000,
          osFileId: "1:301",
          chunkHashes: ["c1"],
          status: "active" as const,
          mediaKind: "text" as const,
          updatedAt: now,
        },
        {
          docId: "doc-mtime-old",
          sourceRefId: "src-1",
          relativePath: "folder-c/item-a.md",
          canonicalPath: "folder-c/item-a.md",
          contentSha256: dupHash,
          byteSize: 40,
          mtimeMs: 1000,
          osFileId: "1:401",
          chunkHashes: ["c1"],
          status: "active" as const,
          mediaKind: "text" as const,
          updatedAt: now,
        },
        {
          docId: "doc-mtime-new",
          sourceRefId: "src-1",
          relativePath: "folder-c/item-b.md",
          canonicalPath: "folder-c/item-b.md",
          contentSha256: dupHash,
          byteSize: 40,
          mtimeMs: 9000,
          osFileId: "1:402",
          chunkHashes: ["c1"],
          status: "active" as const,
          mediaKind: "text" as const,
          updatedAt: now,
        },
      ];
      for (const rec of seeded) {
        db.upsertLocator(rec);
      }

      const scannedSources: Record<string, SourceScanResult> = {
        "src-1": {
          sourceRefId: "src-1",
          rootDir: "/virtual/s1",
          online: true,
          files: [
            // Tier 1 winner: matches doc-inode via osFileId even though in src-1!
            {
              sourceRefId: "src-1",
              relativePath: "moved-by-inode.md",
              contentSha256: dupHash,
              byteSize: 40,
              mtimeMs: 5000,
              osFileId: "1:101",
              mediaKind: "text",
              chunkHashes: ["c1"],
            },
            // Tier 2 winner: same parent dir "folder-a" matches doc-dir.
            {
              sourceRefId: "src-1",
              relativePath: "folder-a/renamed-inside.md",
              contentSha256: dupHash,
              byteSize: 40,
              mtimeMs: 5000,
              osFileId: "1:901",
              mediaKind: "text",
              chunkHashes: ["c1"],
            },
            // Tier 3 winner: closest edit distance to folder-b/report-1.md.
            {
              sourceRefId: "src-1",
              relativePath: "archive/report-1.md",
              contentSha256: dupHash,
              byteSize: 40,
              mtimeMs: 5000,
              osFileId: "1:902",
              mediaKind: "text",
              chunkHashes: ["c1"],
            },
            // Tier 4 winner: equal edit distance (1 char) to item-a/item-b, closest mtimeMs (9000 vs 8950) picks doc-mtime-new.
            {
              sourceRefId: "src-1",
              relativePath: "folder-c/item-x.md",
              contentSha256: dupHash,
              byteSize: 40,
              mtimeMs: 8950,
              osFileId: "1:903",
              mediaKind: "text",
              chunkHashes: ["c1"],
            },
          ],
        },
        "src-2": {
          sourceRefId: "src-2",
          rootDir: "/virtual/s2",
          online: true,
          files: [],
        },
      };

      const res = reconcileVault({
        manifest,
        database: db,
        scannedSources,
        nowIso: makeDeterministicClock(),
      });

      const byPath = new Map(
        res.changes.map((c) => [c.relativePath, c] as const),
      );
      expect(byPath.get("moved-by-inode.md")?.docId).toBe("doc-inode");
      expect(byPath.get("folder-a/renamed-inside.md")?.docId).toBe("doc-dir");
      expect(byPath.get("archive/report-1.md")?.docId).toBe("doc-dist-close");
      expect(byPath.get("folder-c/item-x.md")?.docId).toBe("doc-mtime-new");
      expect(res.summary.relocatedCount).toBe(4);
      expect(res.summary.missingPendingCount).toBe(1);
    } finally {
      db.close();
    }
  });

  test("case-only rename (caseInsensitive: true) and Unicode NFD/NFC preserve docId", async () => {
    const db = await openVaultDatabase({ filename: ":memory:" });
    try {
      const manifest = makeManifest([
        {
          id: "src-unicode",
          label: "Unicode",
          rootUri: "/virtual/unicode",
          includeGlobs: [],
          excludeGlobs: [],
        },
      ]);

      const caseHash = "a".repeat(64);
      const nfdHash = "b".repeat(64);

      db.upsertLocator({
        docId: "doc-case",
        sourceRefId: "src-unicode",
        relativePath: "Notes.md",
        canonicalPath: "Notes.md",
        contentSha256: caseHash,
        byteSize: 10,
        mtimeMs: 1000,
        osFileId: null,
        chunkHashes: ["h1"],
        status: "active",
        mediaKind: "text",
        updatedAt: "2026-12-09T00:00:00.000Z",
      });
      db.upsertLocator({
        docId: "doc-nfc",
        sourceRefId: "src-unicode",
        relativePath: "cafe\u0301.md",
        canonicalPath: "cafe\u0301.md",
        contentSha256: nfdHash,
        byteSize: 10,
        mtimeMs: 1000,
        osFileId: null,
        chunkHashes: ["h2"],
        status: "active",
        mediaKind: "text",
        updatedAt: "2026-12-09T00:00:00.000Z",
      });

      const res = reconcileVault({
        manifest,
        database: db,
        caseInsensitive: true,
        scannedSources: {
          "src-unicode": {
            sourceRefId: "src-unicode",
            rootDir: "/virtual/unicode",
            online: true,
            files: [
              {
                sourceRefId: "src-unicode",
                relativePath: "notes.md",
                contentSha256: caseHash,
                byteSize: 10,
                mtimeMs: 2000,
                osFileId: null,
                mediaKind: "text",
                chunkHashes: ["h1"],
              },
              {
                sourceRefId: "src-unicode",
                relativePath: "caf\u00e9.md",
                contentSha256: nfdHash,
                byteSize: 10,
                mtimeMs: 2000,
                osFileId: null,
                mediaKind: "text",
                chunkHashes: ["h2"],
              },
            ],
          },
        },
        nowIso: makeDeterministicClock(),
      });

      expect(res.summary.unchangedCount).toBe(2);
      expect(res.summary.addedCount).toBe(0);
      expect(res.summary.missingPendingCount).toBe(0);
      expect(db.getLocatorByDocId("doc-case")?.relativePath).toBe("notes.md");
      expect(db.getLocatorByDocId("doc-nfc")?.relativePath).toBe(
        "caf\u00e9.md",
      );
      expect(db.getLocatorByDocId("doc-nfc")?.canonicalPath).toBe(
        "caf\u00e9.md",
      );
    } finally {
      db.close();
    }
  });

  test("offline SourceRef marks locators offline with zero retractions, keeps FTS5 queryable, and restores on remount", async () => {
    const dir = makeTempDir();
    const externalRoot = join(dir, "external-drive");
    mkdirSync(externalRoot, { recursive: true });
    writeFileSync(
      join(externalRoot, "mount-note.md"),
      "Mounted external drive knowledge survives unmounts.",
      "utf8",
    );

    const db = await openVaultDatabase({ filename: ":memory:" });
    const ledger = await openKvcsVaultLedger({
      repoId: "vault-offline-test",
      database: db,
    });

    try {
      let currentMountPath = externalRoot;
      const manifest = makeManifest([
        {
          id: "src-ext",
          label: "External",
          rootUri: "ext://drive",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ]);
      const nowIso = makeDeterministicClock();
      const idGen = makeDeterministicIdGen();

      const first = reconcileVault({
        manifest,
        database: db,
        ledger,
        rootResolver: () => currentMountPath,
        nowIso,
        idGenerator: idGen,
      });
      const docId = first.changes[0]!.docId;
      expect(first.summary.addedCount).toBe(1);
      const commitsBeforeUnmount = ledger.getHeadCommitSeq();

      // Unmount external drive by pointing rootResolver to a missing directory.
      currentMountPath = join(dir, "missing-unmounted-drive");
      const unmounted = reconcileVault({
        manifest,
        database: db,
        ledger,
        rootResolver: () => currentMountPath,
        nowIso,
        idGenerator: idGen,
      });
      expect(unmounted.offlineSourceIds).toEqual(["src-ext"]);
      expect(unmounted.summary.sourceOfflineCount).toBe(1);
      expect(unmounted.summary.retractedCount).toBe(0);
      expect(unmounted.summary.missingPendingCount).toBe(0);
      expect(unmounted.summary.kvcsCommitsAppended).toBe(0);
      expect(ledger.getHeadCommitSeq()).toBe(commitsBeforeUnmount);
      expect(db.getLocatorByDocId(docId)?.status).toBe("offline");

      // FTS5 remains queryable while source is offline.
      expect(db.searchChunksFts("unmounts")).toHaveLength(1);

      // Remount external drive: locator returns to active cleanly.
      currentMountPath = externalRoot;
      const remounted = reconcileVault({
        manifest,
        database: db,
        ledger,
        rootResolver: () => currentMountPath,
        nowIso,
        idGenerator: idGen,
      });
      expect(remounted.offlineSourceIds).toEqual([]);
      expect(remounted.summary.unchangedCount).toBe(1);
      expect(remounted.changes[0]).toMatchObject({
        action: "unchanged",
        docId,
      });
      expect(db.getLocatorByDocId(docId)?.status).toBe("active");
    } finally {
      ledger.close();
      db.close();
    }
  });

  test("two-phase missing-pending -> retracted deletion and trash restore revive original docId", async () => {
    const dir = makeTempDir();
    const root = join(dir, "vault");
    mkdirSync(root, { recursive: true });

    const noteFile = join(root, "ephemeral.md");
    const noteBody = "Restoring from trash revives the exact original docId.";
    writeFileSync(noteFile, noteBody, "utf8");

    const confirmFile = join(root, "immediate.md");
    writeFileSync(confirmFile, "Immediate confirmMissing target.", "utf8");

    const db = await openVaultDatabase({ filename: ":memory:" });
    const ledger = await openKvcsVaultLedger({
      repoId: "vault-delete-restore-test",
      database: db,
    });

    try {
      const manifest = makeManifest([
        {
          id: "src-local",
          label: "Local",
          rootUri: root,
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ]);
      const nowIso = makeDeterministicClock();
      const idGen = makeDeterministicIdGen();

      const initRes = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      const ephemeralDocId = initRes.changes.find(
        (c) => c.relativePath === "ephemeral.md",
      )!.docId;
      const immediateDocId = initRes.changes.find(
        (c) => c.relativePath === "immediate.md",
      )!.docId;

      // Delete both files from disk.
      unlinkSync(noteFile);
      unlinkSync(confirmFile);

      // Phase 1 (confirmMissing=false): ephemeral stays active->missing-pending without KVCS retraction.
      // Let's keep immediate.md present first so we isolate two-phase behavior cleanly.
      writeFileSync(confirmFile, "Immediate confirmMissing target.", "utf8");
      const phase1 = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      expect(phase1.summary.missingPendingCount).toBe(1);
      expect(phase1.summary.retractedCount).toBe(0);
      expect(phase1.summary.kvcsCommitsAppended).toBe(0);
      expect(db.getLocatorByDocId(ephemeralDocId)?.status).toBe(
        "missing-pending",
      );
      expect(Object.keys(ledger.project().document_retractions)).toHaveLength(
        0,
      );

      // Phase 2: still missing => transitions to retracted and emits RETRACT_DOCUMENT.
      const phase2 = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      expect(phase2.summary.retractedCount).toBe(1);
      expect(phase2.summary.kvcsCommitsAppended).toBe(1);
      expect(db.getLocatorByDocId(ephemeralDocId)?.status).toBe("retracted");
      expect(db.searchChunksFts("revives")).toHaveLength(0);

      const retractions = Object.values(ledger.project().document_retractions);
      expect(retractions).toHaveLength(1);
      expect(retractions[0]).toMatchObject({
        doc_id: ephemeralDocId,
        reason: "file_deleted",
        content_removed: false,
      });

      // Trash / git checkout restore: writing same content revives original docId.
      writeFileSync(noteFile, noteBody, "utf8");
      const restored = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      expect(restored.summary.restoredCount).toBe(1);
      expect(restored.changes.find((c) => c.action === "restored")?.docId).toBe(
        ephemeralDocId,
      );
      expect(db.getLocatorByDocId(ephemeralDocId)?.status).toBe("active");
      expect(db.searchChunksFts("revives")).toHaveLength(1);

      // confirmMissing: true retracts an active file in one pass.
      unlinkSync(confirmFile);
      const immediateRetract = reconcileVault({
        manifest,
        database: db,
        ledger,
        confirmMissing: true,
        nowIso,
        idGenerator: idGen,
      });
      expect(immediateRetract.summary.retractedCount).toBe(1);
      expect(db.getLocatorByDocId(immediateDocId)?.status).toBe("retracted");

      expect(ledger.runDoctor({ checkHorizons: true }).ok).toBe(true);
    } finally {
      ledger.close();
      db.close();
    }
  });

  test("symlink loop cycle safety, glob filtering, path swap, and dryRun zero-mutation verification", async () => {
    const dir = makeTempDir();
    const root = join(dir, "vault");
    const sub = join(root, "sub");
    const ignored = join(root, ".git");
    mkdirSync(sub, { recursive: true });
    mkdirSync(ignored, { recursive: true });

    writeFileSync(join(root, "a.md"), "Document alpha content.", "utf8");
    writeFileSync(join(sub, "b.md"), "Document beta content.", "utf8");
    writeFileSync(join(ignored, "HEAD"), "ref: refs/heads/main\n", "utf8");
    writeFileSync(join(root, "skip.bin"), "binary", "utf8");

    // Create mutual symlink cycle inside scanned root.
    symlinkSync(root, join(sub, "loop-to-root"));

    const source: SourceRef = {
      id: "src-cycle",
      label: "Cycle",
      rootUri: root,
      includeGlobs: ["**/*.md"],
      excludeGlobs: ["**/.git/**"],
    };
    const scan = scanVaultSourceRoot(source, root);
    expect(scan.online).toBe(true);
    expect(scan.files.map((f) => f.relativePath)).toEqual(["a.md", "sub/b.md"]);

    const db = await openVaultDatabase({ filename: ":memory:" });
    const ledger = await openKvcsVaultLedger({
      repoId: "vault-dryrun-test",
      database: db,
    });

    try {
      const manifest = makeManifest([source]);
      const nowIso = makeDeterministicClock();
      const idGen = makeDeterministicIdGen();

      // Dry-run initial scan mutates neither SQLite nor KVCS ledger.
      const dryInitial = reconcileVault({
        manifest,
        database: db,
        ledger,
        dryRun: true,
        nowIso,
        idGenerator: idGen,
      });
      expect(dryInitial.dryRun).toBe(true);
      expect(dryInitial.summary.addedCount).toBe(2);
      expect(dryInitial.summary.kvcsCommitsAppended).toBe(0);
      expect(db.listLocatorsBySource("src-cycle")).toHaveLength(0);
      expect(ledger.getHeadCommitSeq()).toBe(0);

      // Commit real initial scan.
      const realInitial = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      expect(realInitial.summary.addedCount).toBe(2);
      expect(realInitial.summary.kvcsCommitsAppended).toBe(1);

      const docAId = realInitial.changes.find(
        (c) => c.relativePath === "a.md",
      )!.docId;
      const docBId = realInitial.changes.find(
        (c) => c.relativePath === "sub/b.md",
      )!.docId;

      // Move both files into a new directory in a single reconcile batch.
      mkdirSync(join(root, "moved"), { recursive: true });
      renameSync(join(root, "a.md"), join(root, "moved", "a.md"));
      renameSync(join(sub, "b.md"), join(root, "moved", "b.md"));

      const relocatedBatch = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      expect(relocatedBatch.summary.relocatedCount).toBe(2);
      expect(db.getLocatorByDocId(docAId)?.relativePath).toBe("moved/a.md");
      expect(db.getLocatorByDocId(docBId)?.relativePath).toBe("moved/b.md");
      expect(db.listLocatorsBySource("src-cycle")).toHaveLength(2);
      expect(ledger.runDoctor({ checkHorizons: true }).ok).toBe(true);
    } finally {
      ledger.close();
      db.close();
    }
  });

  test("coalesceFilesystemEvents merges atomic editor unlink+add/rename bursts within 400ms", () => {
    const coalesced = coalesceFilesystemEvents(
      [
        {
          sourceRefId: "src-1",
          relativePath: "notes/atomic.md",
          kind: "unlink",
          timestampMs: 1000,
          osFileId: "1:10",
        },
        {
          sourceRefId: "src-1",
          relativePath: "notes/atomic.md",
          kind: "add",
          timestampMs: 1120,
          osFileId: "1:11",
        },
        {
          sourceRefId: "src-1",
          relativePath: "notes/renamed-burst.md",
          kind: "unlink",
          timestampMs: 1050,
          osFileId: "1:20",
        },
        {
          sourceRefId: "src-1",
          relativePath: "notes/renamed-burst-new.md",
          kind: "rename",
          timestampMs: 1250,
          osFileId: "1:20",
        },
        {
          sourceRefId: "src-1",
          relativePath: "notes/fresh.md",
          kind: "add",
          timestampMs: 1300,
          osFileId: "1:30",
        },
        {
          sourceRefId: "src-1",
          relativePath: "notes/fresh.md",
          kind: "change",
          timestampMs: 1450,
          osFileId: "1:30",
        },
        // Separate window > 400ms later becomes a distinct removal event.
        {
          sourceRefId: "src-1",
          relativePath: "notes/atomic.md",
          kind: "unlink",
          timestampMs: 2000,
          osFileId: "1:11",
        },
      ],
      400,
    );

    expect(coalesced).toEqual([
      {
        sourceRefId: "src-1",
        canonicalPath: "notes/atomic.md",
        action: "modified",
        osFileId: "1:11",
        firstTimestampMs: 1000,
        lastTimestampMs: 1120,
      },
      {
        sourceRefId: "src-1",
        canonicalPath: "notes/renamed-burst-new.md",
        action: "modified",
        osFileId: "1:20",
        firstTimestampMs: 1050,
        lastTimestampMs: 1250,
      },
      {
        sourceRefId: "src-1",
        canonicalPath: "notes/fresh.md",
        action: "added",
        osFileId: "1:30",
        firstTimestampMs: 1300,
        lastTimestampMs: 1450,
      },
      {
        sourceRefId: "src-1",
        canonicalPath: "notes/atomic.md",
        action: "removed",
        osFileId: "1:11",
        firstTimestampMs: 2000,
        lastTimestampMs: 2000,
      },
    ]);
  });
});

describe("FileReconciler O(1) Targeted Rename/Move Hints", () => {
  test("reconcileTargetedRenameOrMove and reconcileVault(renameMoveHints) relocate across dirs and SourceRefs without scanning sibling files", async () => {
    const dir = makeTempDir("kveria-o1-hints-");
    const rootA = join(dir, "src-a");
    const rootB = join(dir, "src-b");
    const lockedSiblingDir = join(rootA, "unreadable-sibling-dir");
    mkdirSync(join(rootA, "inbox"), { recursive: true });
    mkdirSync(join(rootA, "archive"), { recursive: true });
    mkdirSync(lockedSiblingDir, { recursive: true });
    mkdirSync(rootB, { recursive: true });

    const noteContent =
      "Targeted hint reconciliation preserves docId and K-5 chunk anchors.\nSecond line for FTS.";
    const notePath = join(rootA, "inbox", "target.md");
    const siblingPath = join(rootA, "inbox", "sibling-indexed.md");
    writeFileSync(notePath, noteContent, "utf8");
    writeFileSync(siblingPath, "Sibling indexed document.", "utf8");
    writeFileSync(
      join(lockedSiblingDir, "secret.md"),
      "Locked sibling note.",
      "utf8",
    );

    const db = await openVaultDatabase({ filename: join(dir, "vault.sqlite") });
    const ledger = await openKvcsVaultLedger({
      repoId: "targeted-hints-vault",
      database: db,
    });

    try {
      const manifest = makeManifest([
        {
          id: "src-a",
          label: "Source A",
          rootUri: rootA,
          includeGlobs: ["**/*.md"],
          excludeGlobs: ["**/unreadable-sibling-dir/**"],
        },
        {
          id: "src-b",
          label: "Source B",
          rootUri: rootB,
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ]);
      const nowIso = makeDeterministicClock();
      const idGen = makeDeterministicIdGen();

      const initial = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      expect(initial.summary.addedCount).toBe(2);

      const targetDoc = db.getActiveLocatorByPath("src-a", "inbox/target.md");
      expect(targetDoc).toBeDefined();
      const docId = targetDoc!.docId;
      const chunksBefore = db.listDocChunks(docId);
      expect(chunksBefore).toHaveLength(1);

      // Add a grounded K-5 assertion citing this doc's chunk before moving.
      const chunkSpan = {
        doc_id: docId,
        block_id: chunksBefore[0]!.chunkId,
        char_start: 0,
        char_end: 20,
        quote_sha256: ledger.core.sha256Hex(noteContent.slice(0, 20)),
        quote: noteContent.slice(0, 20),
      };
      ledger.appendCommit({
        createdAt: nowIso(),
        ops: [
          {
            op_id: "op:c2:ent:1",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:note",
            payload: {
              entity_type: "Note",
            },
            evidence: chunkSpan,
            op_order: 0,
          },
          {
            op_id: "op:c2:ent:2",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:reloc",
            payload: {
              entity_type: "Concept",
            },
            evidence: chunkSpan,
            op_order: 1,
          },
          {
            op_id: "op:c2:assert:1",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "asrt:1",
            payload: {
              subject_id: "ent:note",
              predicate: "documents",
              object_ref: "ent:reloc",
              epistemic_status: "OBSERVED",
            },
            evidence: chunkSpan,
            op_order: 2,
          },
        ],
      });

      // Drop an unindexed sibling file and lock an unrelated sibling directory (0o000) to prove O(1) skips directory scans.
      writeFileSync(
        join(rootA, "inbox", "unindexed-sibling.md"),
        "Must not be scanned by O(1) hint path.",
        "utf8",
      );
      chmodSync(lockedSiblingDir, 0o000);

      // 1. Cross-directory move via reconcileTargetedRenameOrMove.
      const movedSameSource = join(rootA, "archive", "target-moved.md");
      renameSync(notePath, movedSameSource);

      const targetedRes = reconcileTargetedRenameOrMove({
        manifest,
        database: db,
        ledger,
        hints: [
          {
            oldSourceRefId: "src-a",
            oldRelativePath: "inbox/target.md",
            newSourceRefId: "src-a",
            newRelativePath: "archive/target-moved.md",
          },
        ],
        nowIso,
      });

      expect(targetedRes.targeted).toBe(true);
      expect(targetedRes.targetedFastPathUsed).toBe(true);
      expect(targetedRes.hintsApplied).toBe(1);
      expect(targetedRes.hintsFallbackCount).toBe(0);
      expect(targetedRes.summary.relocatedCount).toBe(1);
      expect(targetedRes.summary.addedCount).toBe(0);
      expect(targetedRes.summary.kvcsCommitsAppended).toBe(1);
      expect(targetedRes.changes[0]).toMatchObject({
        action: "relocated",
        docId,
        sourceRefId: "src-a",
        relativePath: "archive/target-moved.md",
        previousSourceRefId: "src-a",
        previousRelativePath: "inbox/target.md",
        llmExtractionNeeded: false,
      });
      // Unindexed sibling file was NOT scanned or added.
      expect(
        db.getActiveLocatorByPath("src-a", "inbox/unindexed-sibling.md"),
      ).toBeUndefined();
      // K-5 chunks remain identical and FTS5 stays intact.
      expect(db.listDocChunks(docId)).toEqual(chunksBefore);
      expect(db.searchChunksFts("FTS")[0]?.docId).toBe(docId);

      // 2. Cross-SourceRef move via reconcileVault({ renameMoveHints }).
      const movedCrossSource = join(rootB, "sub", "target-final.md");
      mkdirSync(join(rootB, "sub"), { recursive: true });
      renameSync(movedSameSource, movedCrossSource);

      const fastVaultRes = reconcileVault({
        manifest,
        database: db,
        ledger,
        renameMoveHints: [
          {
            oldSourceRefId: "src-a",
            oldRelativePath: "archive/target-moved.md",
            newSourceRefId: "src-b",
            newRelativePath: "sub/target-final.md",
          },
        ],
        nowIso,
        idGenerator: idGen,
      });

      expect(fastVaultRes.targetedFastPathUsed).toBe(true);
      expect(fastVaultRes.summary.relocatedCount).toBe(1);
      expect(fastVaultRes.summary.addedCount).toBe(0);
      expect(
        db.getActiveLocatorByPath("src-b", "sub/target-final.md")?.docId,
      ).toBe(docId);
      expect(
        db.getActiveLocatorByPath("src-a", "archive/target-moved.md"),
      ).toBeUndefined();

      const doctor = ledger.runDoctor({
        checkHorizons: true,
        checkCharCutoffs: true,
        blockTexts: {
          [chunksBefore[0]!.chunkId]: noteContent,
        },
      });
      expect(doctor.ok).toBe(true);
      expect(doctor.violations).toHaveLength(0);
    } finally {
      chmodSync(lockedSiblingDir, 0o755);
      ledger.close();
      db.close();
    }
  });

  test("falls back cleanly on contentSha256 mismatch, missing targets, symlinks, conflicts, and handles path swaps", async () => {
    const dir = makeTempDir("kveria-o1-fallback-");
    const root = join(dir, "vault");
    const outside = join(dir, "outside");
    mkdirSync(root, { recursive: true });
    mkdirSync(outside, { recursive: true });

    const alphaText = buildMultiChunkText([
      "Chunk zero stays unchanged for Jaccard fallback.",
      "Chunk one stays unchanged for Jaccard fallback.",
      "Chunk two stays unchanged for Jaccard fallback.",
      "Chunk three will be edited after move.",
    ]);
    const betaText = "Beta unique file content.";
    writeFileSync(join(root, "alpha.md"), alphaText, "utf8");
    writeFileSync(join(root, "beta.md"), betaText, "utf8");

    const db = await openVaultDatabase({ filename: ":memory:" });
    const ledger = await openKvcsVaultLedger({
      repoId: "targeted-fallback-vault",
      database: db,
    });

    try {
      const manifest = makeManifest([
        {
          id: "src-main",
          label: "Main",
          rootUri: root,
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ]);
      const nowIso = makeDeterministicClock();
      const idGen = makeDeterministicIdGen();

      reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });

      const alphaDocId = db.getActiveLocatorByPath(
        "src-main",
        "alpha.md",
      )!.docId;
      const betaDocId = db.getActiveLocatorByPath("src-main", "beta.md")!.docId;

      // 1. Move + edit alpha.md -> alpha-edited.md (contentSha256 diverges!).
      const editedAlphaText = buildMultiChunkText([
        "Chunk zero stays unchanged for Jaccard fallback.",
        "Chunk one stays unchanged for Jaccard fallback.",
        "Chunk two stays unchanged for Jaccard fallback.",
        "Chunk three was rewritten completely.",
      ]);
      renameSync(join(root, "alpha.md"), join(root, "alpha-edited.md"));
      writeFileSync(join(root, "alpha-edited.md"), editedAlphaText, "utf8");

      const targetedMismatch = reconcileTargetedRenameOrMove({
        manifest,
        database: db,
        ledger,
        hints: [
          {
            oldSourceRefId: "src-main",
            oldRelativePath: "alpha.md",
            newSourceRefId: "src-main",
            newRelativePath: "alpha-edited.md",
          },
          {
            oldSourceRefId: "src-main",
            oldRelativePath: "beta.md",
            newSourceRefId: "src-main",
            newRelativePath: "does-not-exist.md",
          },
        ],
        nowIso,
      });

      expect(targetedMismatch.fallbackTriggered).toBe(true);
      expect(targetedMismatch.hintsApplied).toBe(0);
      expect(targetedMismatch.hintsFallbackCount).toBe(2);
      expect(targetedMismatch.hintOutcomes[0]).toMatchObject({
        status: "fallback",
        docId: alphaDocId,
        fallbackReason: "content-sha256-mismatch",
      });
      expect(targetedMismatch.hintOutcomes[1]).toMatchObject({
        status: "fallback",
        docId: betaDocId,
        fallbackReason: "target-missing",
      });

      // Full reconcileVault with mismatched hint falls back cleanly to Case 3 move+edit!
      const autoFallbackRes = reconcileVault({
        manifest,
        database: db,
        ledger,
        renameMoveHints: [
          {
            oldSourceRefId: "src-main",
            oldRelativePath: "alpha.md",
            newSourceRefId: "src-main",
            newRelativePath: "alpha-edited.md",
          },
        ],
        nowIso,
        idGenerator: idGen,
      });
      expect(autoFallbackRes.targetedFastPathUsed).toBe(false);
      expect(autoFallbackRes.summary.movedAndEditedCount).toBe(1);
      expect(
        db.getActiveLocatorByPath("src-main", "alpha-edited.md")?.docId,
      ).toBe(alphaDocId);

      // 2. Rejects symlink targets and path conflicts cleanly.
      writeFileSync(join(outside, "evil.md"), betaText, "utf8");
      symlinkSync(join(outside, "evil.md"), join(root, "symlink-target.md"));
      const symlinkCheck = reconcileTargetedRenameOrMove({
        manifest,
        database: db,
        hints: [
          {
            oldSourceRefId: "src-main",
            oldRelativePath: "beta.md",
            newSourceRefId: "src-main",
            newRelativePath: "symlink-target.md",
          },
          {
            oldSourceRefId: "src-main",
            oldRelativePath: "missing-old.md",
            newSourceRefId: "src-main",
            newRelativePath: "beta.md",
          },
        ],
        nowIso,
      });
      expect(symlinkCheck.hintOutcomes[0]?.fallbackReason).toBe(
        "symlink-rejected",
      );
      expect(symlinkCheck.hintOutcomes[1]?.fallbackReason).toBe(
        "locator-not-found",
      );

      // 3. Atomic path swap in a single targeted hint batch (alpha-edited.md <-> beta.md).
      const tempSwap = join(root, "swap.tmp");
      renameSync(join(root, "alpha-edited.md"), tempSwap);
      renameSync(join(root, "beta.md"), join(root, "alpha-edited.md"));
      renameSync(tempSwap, join(root, "beta.md"));

      const swapRes = reconcileTargetedRenameOrMove({
        manifest,
        database: db,
        ledger,
        hints: [
          {
            oldSourceRefId: "src-main",
            oldRelativePath: "alpha-edited.md",
            newSourceRefId: "src-main",
            newRelativePath: "beta.md",
          },
          {
            oldSourceRefId: "src-main",
            oldRelativePath: "beta.md",
            newSourceRefId: "src-main",
            newRelativePath: "alpha-edited.md",
          },
        ],
        nowIso,
      });
      expect(swapRes.hintsApplied).toBe(2);
      expect(swapRes.hintsFallbackCount).toBe(0);
      expect(db.getActiveLocatorByPath("src-main", "beta.md")?.docId).toBe(
        alphaDocId,
      );
      expect(
        db.getActiveLocatorByPath("src-main", "alpha-edited.md")?.docId,
      ).toBe(betaDocId);

      // 4. Multi-hop chain B -> C -> D where D is occupied by unmoved E: iterative pruning avoids SQLITE_CONSTRAINT_UNIQUE.
      writeFileSync(join(root, "node-b.md"), "Node B content.", "utf8");
      writeFileSync(join(root, "node-c.md"), "Node C content.", "utf8");
      writeFileSync(join(root, "node-d.md"), "Node D occupied.", "utf8");
      reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso,
        idGenerator: idGen,
      });
      const nodeBDocId = db.getActiveLocatorByPath(
        "src-main",
        "node-b.md",
      )!.docId;
      const nodeCDocId = db.getActiveLocatorByPath(
        "src-main",
        "node-c.md",
      )!.docId;
      const nodeDDocId = db.getActiveLocatorByPath(
        "src-main",
        "node-d.md",
      )!.docId;

      // Simulate disk state matching B -> C, C -> D (divergent/occupied at D).
      writeFileSync(join(root, "node-c.md"), "Node B content.", "utf8");
      writeFileSync(join(root, "node-d.md"), "Node C content.", "utf8");

      const chainRes = reconcileTargetedRenameOrMove({
        manifest,
        database: db,
        ledger,
        hints: [
          {
            oldSourceRefId: "src-main",
            oldRelativePath: "node-b.md",
            newSourceRefId: "src-main",
            newRelativePath: "node-c.md",
          },
          {
            oldSourceRefId: "src-main",
            oldRelativePath: "node-c.md",
            newSourceRefId: "src-main",
            newRelativePath: "node-d.md",
          },
        ],
        nowIso,
      });

      expect(chainRes.hintsApplied).toBe(0);
      expect(chainRes.hintsFallbackCount).toBe(2);
      expect(chainRes.hintOutcomes[0]).toMatchObject({
        status: "fallback",
        docId: nodeBDocId,
        fallbackReason: "path-conflict",
      });
      expect(chainRes.hintOutcomes[1]).toMatchObject({
        status: "fallback",
        docId: nodeCDocId,
        fallbackReason: "path-conflict",
      });
      expect(db.getActiveLocatorByPath("src-main", "node-b.md")?.docId).toBe(
        nodeBDocId,
      );
      expect(db.getActiveLocatorByPath("src-main", "node-c.md")?.docId).toBe(
        nodeCDocId,
      );
      expect(db.getActiveLocatorByPath("src-main", "node-d.md")?.docId).toBe(
        nodeDDocId,
      );
    } finally {
      ledger.close();
      db.close();
    }
  });
});
