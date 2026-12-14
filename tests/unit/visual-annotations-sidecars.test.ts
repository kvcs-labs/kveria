import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyMachineOcrResult,
  applyUserOcrCorrection,
  buildKveriaAnchorUri,
  clampVisualAnnotationBbox,
  formatAnnotationsAsCompanionMarkdown,
  formatVisualAnnotationSidecarJsonc,
  getEffectiveOcrText,
  parseKveriaAnchorUri,
  parseVisualAnnotationSidecarJsonc,
  resolveOcrProvenance,
  validateSafeAnnotationDocId,
  validateVisualAnnotationBbox,
  type VaultManifest,
  type VisualAnnotationSidecar,
} from "@kveria/core";
import {
  applyMachineOcrToAnnotation,
  applyUserOcrCorrectionToAnnotation,
  applyVaultMigrations,
  deleteVisualAnnotation,
  discoverAnnotationSidecars,
  openSqliteAdapter,
  openVaultDatabase,
  readAnnotationSidecar,
  reconcileVault,
  resolveAnnotationSidecarPath,
  resolveVaultAnnotationsDir,
  upsertVisualAnnotation,
  VAULT_MIGRATIONS,
  VAULT_SCHEMA_VERSION,
  writeAnnotationSidecar,
} from "@kveria/storage";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-annotations-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeManifest(
  vaultId: string,
  mediaRoot: string,
  access: "read-only" | "read-write" = "read-only",
): VaultManifest {
  return {
    schemaVersion: 1,
    id: vaultId,
    name: "Visual Annotations Test Vault",
    createdAt: "2026-12-14T00:00:00.000Z",
    relocationHint: "prompt",
    sources: [
      {
        id: "media-src",
        label: "Comics & Scans",
        rootUri: mediaRoot,
        includeGlobs: ["**/*.png", "**/*.pdf", "**/*.cbz"],
        excludeGlobs: ["**/.git/**"],
        access,
      },
    ],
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

describe("Portable Visual Annotations & OCR Sidecars (Option 1A)", () => {
  test("clamps and validates normalizedBbox in [0..1] and rejects invalid boxes", () => {
    expect(
      clampVisualAnnotationBbox({ x: -0.05, y: 0.25, width: 0.3, height: 0.9 }),
    ).toEqual({
      x: 0,
      y: 0.25,
      width: 0.25,
      height: 0.75,
    });

    expect(
      validateVisualAnnotationBbox({ x: 0.1, y: 0.2, width: 0.4, height: 0.5 }),
    ).toBe(true);
    expect(
      validateVisualAnnotationBbox({ x: 0.8, y: 0.2, width: 0.3, height: 0.5 }),
    ).toBe(false);
    expect(
      validateVisualAnnotationBbox({ x: 0.1, y: 0.2, width: 0, height: 0.5 }),
    ).toBe(false);
    expect(() =>
      clampVisualAnnotationBbox({
        x: 1.2,
        y: 0.1,
        width: 0.2,
        height: 0.2,
      }),
    ).toThrow(RangeError);
    expect(() =>
      clampVisualAnnotationBbox({
        x: Number.NaN,
        y: 0.1,
        width: 0.2,
        height: 0.2,
      }),
    ).toThrow(RangeError);
  });

  test("round-trips kveria://anchor/<doc_id>?page=...&bbox=... URIs and rejects malformed inputs", () => {
    const uri = buildKveriaAnchorUri({
      docId: "doc:test:comic-1",
      pageOrEntry: "pages/003.png",
      normalizedBbox: { x: 0.125, y: 0.25, width: 0.5, height: 0.375 },
      anchorId: "anc-speech-1",
    });

    expect(uri).toBe(
      "kveria://anchor/doc%3Atest%3Acomic-1?page=pages%2F003.png&bbox=0.125,0.25,0.5,0.375&anchor=anc-speech-1",
    );

    expect(parseKveriaAnchorUri(uri)).toEqual({
      docId: "doc:test:comic-1",
      pageOrEntry: "pages/003.png",
      normalizedBbox: { x: 0.125, y: 0.25, width: 0.5, height: 0.375 },
      anchorId: "anc-speech-1",
    });

    // Supports unencoded docId and numeric pages too.
    const simple = parseKveriaAnchorUri(
      "kveria://anchor/doc-pdf-9?page=4&bbox=0.1,0.2,0.3,0.4",
    );
    expect(simple).toEqual({
      docId: "doc-pdf-9",
      pageOrEntry: "4",
      normalizedBbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
    });

    expect(() =>
      parseKveriaAnchorUri(
        "https://example.com/doc?page=1&bbox=0.1,0.1,0.2,0.2",
      ),
    ).toThrow();
    expect(() =>
      parseKveriaAnchorUri(
        "kveria://anchor/../escape?page=1&bbox=0.1,0.1,0.2,0.2",
      ),
    ).toThrow();
    expect(() =>
      parseKveriaAnchorUri("kveria://anchor/doc-1?page=1&bbox=0.8,0.1,0.5,0.2"),
    ).toThrow();
    expect(() =>
      parseKveriaAnchorUri(
        "kveria://anchor/doc-1?page=1&bbox=0.1,0.1,0.2,0.2#frag",
      ),
    ).toThrow();
    expect(() =>
      parseKveriaAnchorUri(
        "kveria://anchor/doc-1?page=1&page=2&bbox=0.1,0.1,0.2,0.2",
      ),
    ).toThrow(/duplicate "page"/);
    expect(() =>
      parseKveriaAnchorUri(
        "kveria://anchor/doc-1?page=1&bbox=0.1,0.1,0.2,0.2&bbox=0.2,0.2,0.2,0.2",
      ),
    ).toThrow(/duplicate "bbox"/);
    expect(() =>
      parseKveriaAnchorUri(
        "kveria://anchor/doc-1?page=1&bbox=0.1,0.1,0.2,0.2&anchor=a1&anchor=a2",
      ),
    ).toThrow(/duplicate "anchor"/);
  });

  test("serializes deterministic line-diffable JSONC, enforces honest provenance, and exports Companion Markdown", () => {
    const sidecar: VisualAnnotationSidecar = {
      schemaVersion: 1,
      docId: "doc:paper-1",
      annotations: [
        {
          anchorId: "anc-p2",
          pageOrEntry: "2",
          normalizedBbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.1 },
          marginNote: "Key equation",
          machineOcrText: "E = mc^2",
          userCorrectedText: "",
          ocrProvenance: "user-verified-ocr", // Deliberately dishonest input gets corrected.
          createdAt: "2026-12-14T10:00:00.000Z",
          updatedAt: "2026-12-14T10:00:00.000Z",
        },
        {
          anchorId: "anc-p1",
          pageOrEntry: "1",
          normalizedBbox: { x: 0.2, y: 0.1, width: 0.4, height: 0.2 },
          color: "#5b5bd6",
          marginNote: "Title banner",
          machineOcrText: "Kveria Sys",
          userCorrectedText: "Kveria System",
          ocrProvenance: "machine-ocr", // Honest normalization upgrades to user-verified-ocr.
          createdAt: "2026-12-14T09:00:00.000Z",
          updatedAt: "2026-12-14T09:05:00.000Z",
        },
      ],
    };

    const jsonc = formatVisualAnnotationSidecarJsonc(sidecar);
    expect(
      jsonc.startsWith("// Kveria portable visual annotations sidecar"),
    ).toBe(true);

    const withExtraComments = `${jsonc.trimEnd().replace(/\}\n\]/, "},\n  // trailing comment\n]")}\n`;
    const reparsed = parseVisualAnnotationSidecarJsonc(withExtraComments);

    // Deterministic ordering puts page 1 before page 2 and derives honest provenance.
    expect(reparsed.annotations.map((a) => a.anchorId)).toEqual([
      "anc-p1",
      "anc-p2",
    ]);
    expect(reparsed.annotations[0]?.ocrProvenance).toBe("user-verified-ocr");
    expect(reparsed.annotations[1]?.ocrProvenance).toBe("machine-ocr");
    expect(resolveOcrProvenance("", "")).toBe("none");
    expect(getEffectiveOcrText(reparsed.annotations[0]!)).toBe("Kveria System");
    expect(getEffectiveOcrText(reparsed.annotations[1]!)).toBe("E = mc^2");

    // Re-formatting yields byte-for-byte identical line-diffable JSONC.
    expect(formatVisualAnnotationSidecarJsonc(reparsed)).toBe(jsonc);

    const md = formatAnnotationsAsCompanionMarkdown(reparsed, {
      title: "Paper 1 Notes",
      sourcePath: "papers/paper-1.pdf",
      includeMachineOcrWhenVerified: true,
    });
    expect(md).toContain("# Paper 1 Notes");
    expect(md).toContain(
      "kveria://anchor/doc%3Apaper-1?page=1&bbox=0.2,0.1,0.4,0.2&anchor=anc-p1",
    );
    expect(md).toContain("### Verified OCR Text\n\nKveria System");
    expect(md).toContain("### Machine OCR Text (Raw)\n\nKveria Sys");
    expect(md).toContain("### Machine OCR Text\n\nE = mc^2");
  });

  test("persists Vault-local JSONC sidecars atomically without touching read-only SourceRefs and never clobbers userCorrectedText", () => {
    const dir = makeTempDir();
    const vaultDir = join(dir, "vaults", "comic-vault");
    const mediaDir = join(dir, "external-readonly-comics");
    mkdirSync(vaultDir, { recursive: true });
    mkdirSync(mediaDir, { recursive: true });
    const pageFile = join(mediaDir, "page-01.png");
    writeFileSync(pageFile, "png-bytes", "utf8");

    // Lock external media folder read-only to prove sidecars never write into SourceRef dirs.
    chmodSync(mediaDir, 0o555);
    try {
      const annotationsDir = resolveVaultAnnotationsDir({
        vaultId: "comic-vault",
        env: { KVERIA_VAULT_PATH: join(dir, "vaults") },
      });
      expect(annotationsDir).toBe(join(vaultDir, "annotations"));

      const docId = "doc:comic:1";
      const created = upsertVisualAnnotation({
        annotationsDir,
        docId,
        nowIso: () => "2026-12-14T11:00:00.000Z",
        annotation: {
          anchorId: "bubble-1",
          pageOrEntry: "001.png",
          normalizedBbox: { x: 0.15, y: 0.2, width: 0.3, height: 0.15 },
          cropSha256: "a".repeat(64),
          marginNote: "Opening speech bubble",
          machineOcrText: "He11o Wor1d",
        },
      });

      expect(created.annotations[0]?.ocrProvenance).toBe("machine-ocr");
      expect(readdirSync(mediaDir)).toEqual(["page-01.png"]);

      // User corrects OCR output.
      const corrected = applyUserOcrCorrectionToAnnotation({
        annotationsDir,
        docId,
        anchorId: "bubble-1",
        userCorrectedText: "Hello World!",
        nowIso: () => "2026-12-14T11:05:00.000Z",
      });
      expect(corrected.annotations[0]?.ocrProvenance).toBe("user-verified-ocr");
      expect(corrected.annotations[0]?.machineOcrText).toBe("He11o Wor1d");

      // Re-running machine OCR updates ONLY machineOcrText and NEVER clobbers userCorrectedText.
      const rerun = applyMachineOcrToAnnotation({
        annotationsDir,
        docId,
        anchorId: "bubble-1",
        machineOcrText: "HeIIo World (v2)",
        cropSha256: "b".repeat(64),
        nowIso: () => "2026-12-14T11:10:00.000Z",
      });

      expect(rerun.annotations[0]?.machineOcrText).toBe("HeIIo World (v2)");
      expect(rerun.annotations[0]?.userCorrectedText).toBe("Hello World!");
      expect(rerun.annotations[0]?.ocrProvenance).toBe("user-verified-ocr");
      expect(rerun.annotations[0]?.cropSha256).toBe("b".repeat(64));

      // Upsert with omitted userCorrectedText also preserves existing userCorrectedText.
      const noteUpdated = upsertVisualAnnotation({
        annotationsDir,
        docId,
        nowIso: () => "2026-12-14T11:15:00.000Z",
        annotation: {
          anchorId: "bubble-1",
          pageOrEntry: "001.png",
          normalizedBbox: { x: 0.15, y: 0.2, width: 0.3, height: 0.15 },
          marginNote: "Updated note",
          machineOcrText: "HeIIo World (v3)",
        },
      });
      expect(noteUpdated.annotations[0]?.userCorrectedText).toBe(
        "Hello World!",
      );
      expect(noteUpdated.annotations[0]?.machineOcrText).toBe(
        "HeIIo World (v3)",
      );
      expect(noteUpdated.annotations[0]?.marginNote).toBe("Updated note");

      // Pure helper non-clobbering check as well.
      const pureUpdated = applyMachineOcrResult(noteUpdated.annotations[0]!, {
        machineOcrText: "Raw v4",
      });
      expect(pureUpdated.userCorrectedText).toBe("Hello World!");
      expect(pureUpdated.ocrProvenance).toBe("user-verified-ocr");

      const pureCleared = applyUserOcrCorrection(pureUpdated, {
        userCorrectedText: "",
      });
      expect(pureCleared.ocrProvenance).toBe("machine-ocr");

      // Sidecar file exists only in Vault-local annotationsDir.
      const sidecarFile = resolveAnnotationSidecarPath(annotationsDir, docId);
      expect(existsSync(sidecarFile)).toBe(true);
      expect(readFileSync(sidecarFile, "utf8")).toContain(
        '"userCorrectedText": "Hello World!"',
      );
      expect(
        readAnnotationSidecar(annotationsDir, docId)?.annotations,
      ).toHaveLength(1);
    } finally {
      chmodSync(mediaDir, 0o755);
    }
  });

  test("rejects traversal docIds and safely skips symlinks or mismatched sidecars during discovery", () => {
    const dir = makeTempDir();
    const annotationsDir = join(dir, "annotations");
    mkdirSync(annotationsDir, { recursive: true });

    expect(() => validateSafeAnnotationDocId("../etc/passwd")).toThrow();
    expect(() => validateSafeAnnotationDocId("a/b")).toThrow();
    expect(() => validateSafeAnnotationDocId("a\\b")).toThrow();
    expect(() => validateSafeAnnotationDocId(".hidden")).toThrow();
    expect(() =>
      resolveAnnotationSidecarPath(annotationsDir, "../escape"),
    ).toThrow();

    // Valid sidecar.
    writeAnnotationSidecar(annotationsDir, {
      schemaVersion: 1,
      docId: "doc-valid",
      annotations: [],
    });

    // Mismatched docId file.
    writeFileSync(
      join(annotationsDir, "doc-spoof.annotations.jsonc"),
      JSON.stringify({
        schemaVersion: 1,
        docId: "doc-other",
        annotations: [],
      }),
      "utf8",
    );

    // Malformed JSONC file.
    writeFileSync(
      join(annotationsDir, "doc-corrupt.annotations.jsonc"),
      "{ invalid jsonc",
      "utf8",
    );

    // Symlink sidecar pointing outside annotationsDir.
    const outsideFile = join(dir, "outside.annotations.jsonc");
    writeFileSync(
      outsideFile,
      JSON.stringify({
        schemaVersion: 1,
        docId: "doc-symlink",
        annotations: [],
      }),
      "utf8",
    );
    symlinkSync(
      outsideFile,
      join(annotationsDir, "doc-symlink.annotations.jsonc"),
    );

    const discovered = discoverAnnotationSidecars(annotationsDir);
    expect(discovered.exists).toBe(true);
    expect(discovered.sidecars.map((s) => s.docId)).toEqual(["doc-valid"]);
    expect(discovered.skippedFiles.map((s) => s.fileName)).toEqual([
      "doc-corrupt.annotations.jsonc",
      "doc-spoof.annotations.jsonc",
      "doc-symlink.annotations.jsonc",
    ]);
  });

  test("migrates v3 -> v4 idempotently, preserves legacy rows, and syncs visual_anchors_fts + ON DELETE CASCADE", async () => {
    const dir = makeTempDir();
    const dbFile = join(dir, "upgrade-v3-to-v4.sqlite");

    // Create a v3 database and insert a legacy v1-style visual_anchors row.
    const v3Adapter = await openSqliteAdapter({ filename: dbFile });
    try {
      applyVaultMigrations(
        v3Adapter,
        VAULT_MIGRATIONS.slice(0, 3),
        () => "2026-12-10T00:00:00.000Z",
      );
      v3Adapter
        .prepare(
          `INSERT INTO doc_locators (
             doc_id, source_ref_id, relative_path, canonical_path, content_sha256,
             byte_size, mtime_ms, status, media_kind, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          "doc-legacy",
          "src-1",
          "scans/page1.png",
          "scans/page1.png",
          "c".repeat(64),
          100,
          1000,
          "active",
          "image",
          "2026-12-10T00:00:00.000Z",
        );
      v3Adapter
        .prepare(
          `INSERT INTO visual_anchors (
             anchor_id, doc_id, page_index, x, y, width, height, label, note, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          "legacy-anc-1",
          "doc-legacy",
          2,
          0.1,
          0.2,
          0.3,
          0.4,
          "Diagram",
          "Doyle TMS figure",
          "2026-12-10T00:00:00.000Z",
        );
    } finally {
      v3Adapter.close();
    }

    const db = await openVaultDatabase({ filename: dbFile });
    try {
      expect(VAULT_SCHEMA_VERSION).toBe(4);
      expect(db.getAppliedMigrations().map((m) => m.version)).toEqual([
        1, 2, 3, 4,
      ]);

      // Idempotency: re-running applyVaultMigrations is a no-op.
      expect(applyVaultMigrations(db.adapter)).toHaveLength(0);

      // Legacy row backfilled and searchable via FTS5.
      const legacyAnchors = db.listDocVisualAnchors("doc-legacy");
      expect(legacyAnchors).toHaveLength(1);
      expect(legacyAnchors[0]).toMatchObject({
        anchorId: "legacy-anc-1",
        pageOrEntry: "2",
        normalizedBbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
        marginNote: "Doyle TMS figure",
        ocrProvenance: "none",
      });
      expect(db.searchVisualAnchorsFts("Doyle TMS")).toHaveLength(1);

      // Deleting the parent locator cascades and removes FTS5 entries.
      db.adapter
        .prepare("DELETE FROM doc_locators WHERE doc_id = ?")
        .run("doc-legacy");
      expect(db.listDocVisualAnchors("doc-legacy")).toHaveLength(0);
      expect(db.searchVisualAnchorsFts("Doyle TMS")).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  test("wiping vault.sqlite and running reconcileVault fully rebuilds visual_anchors and FTS5 from JSONC sidecars", async () => {
    const dir = makeTempDir();
    const vaultBaseDir = join(dir, "vaults", "manga-vault");
    const mediaRoot = join(dir, "readonly-manga");
    const dbFile = join(dir, "data", "vault.sqlite");
    mkdirSync(vaultBaseDir, { recursive: true });
    mkdirSync(mediaRoot, { recursive: true });
    writeFileSync(
      join(mediaRoot, "chapter-01.cbz"),
      "cbz-archive-bytes",
      "utf8",
    );

    const manifest = makeManifest("manga-vault", mediaRoot, "read-only");
    const annotationsDir = resolveVaultAnnotationsDir({
      vaultId: manifest.id,
      vaultBaseDir,
    });
    const fixedDocId = "doc:manga:ch01";

    const db1 = await openVaultDatabase({ filename: dbFile });
    try {
      reconcileVault({
        manifest,
        database: db1,
        vaultBaseDir,
        idGenerator: () => fixedDocId,
        nowIso: () => "2026-12-14T12:00:00.000Z",
      });

      upsertVisualAnnotation({
        annotationsDir,
        docId: fixedDocId,
        database: db1,
        nowIso: () => "2026-12-14T12:01:00.000Z",
        annotation: {
          anchorId: "anc-1",
          pageOrEntry: "004.png",
          normalizedBbox: { x: 0.2, y: 0.1, width: 0.35, height: 0.2 },
          pageSha256: "d".repeat(64),
          cropSha256: "e".repeat(64),
          color: "#0e8d8d",
          marginNote: "Villain monologue",
          machineOcrText: "Quantum relay online",
          userCorrectedText: "Quantum relay offline!",
        },
      });

      upsertVisualAnnotation({
        annotationsDir,
        docId: fixedDocId,
        database: db1,
        nowIso: () => "2026-12-14T12:02:00.000Z",
        annotation: {
          anchorId: "anc-2",
          pageOrEntry: "007.png",
          normalizedBbox: { x: 0.5, y: 0.6, width: 0.25, height: 0.25 },
          marginNote: "Map inset",
          machineOcrText: "Sector Seven Harbor",
        },
      });

      expect(db1.listDocVisualAnchors(fixedDocId)).toHaveLength(2);
      expect(db1.searchVisualAnchorsFts("Quantum offline")).toHaveLength(1);
      expect(db1.searchVisualAnchorsFts("Harbor")).toHaveLength(1);
    } finally {
      db1.close();
    }

    // Completely wipe vault.sqlite (+ WAL/SHM if present) to prove disposability.
    rmSync(dbFile, { force: true });
    rmSync(`${dbFile}-wal`, { force: true });
    rmSync(`${dbFile}-shm`, { force: true });
    expect(existsSync(dbFile)).toBe(false);

    const db2 = await openVaultDatabase({ filename: dbFile });
    try {
      const rebuilt = reconcileVault({
        manifest,
        database: db2,
        vaultBaseDir,
        idGenerator: () => fixedDocId,
        nowIso: () => "2026-12-14T13:00:00.000Z",
      });

      expect(rebuilt.annotations).toEqual({
        annotationsDir,
        sidecarsDiscovered: 1,
        anchorsIndexed: 2,
        skippedFiles: [],
      });

      const anchors = db2.listDocVisualAnchors(fixedDocId);
      expect(anchors).toHaveLength(2);
      expect(anchors[0]).toMatchObject({
        anchorId: "anc-1",
        docId: fixedDocId,
        pageOrEntry: "004.png",
        normalizedBbox: { x: 0.2, y: 0.1, width: 0.35, height: 0.2 },
        pageSha256: "d".repeat(64),
        cropSha256: "e".repeat(64),
        color: "#0e8d8d",
        marginNote: "Villain monologue",
        machineOcrText: "Quantum relay online",
        userCorrectedText: "Quantum relay offline!",
        ocrProvenance: "user-verified-ocr",
      });
      expect(anchors[1]?.ocrProvenance).toBe("machine-ocr");

      const ftsHits = db2.searchVisualAnchorsFts("Quantum offline");
      expect(ftsHits).toHaveLength(1);
      expect(ftsHits[0]?.anchorId).toBe("anc-1");
      expect(db2.searchVisualAnchorsFts("Villain")).toHaveLength(1);
      expect(db2.searchVisualAnchorsFts("Harbor")).toHaveLength(1);

      // Deleting an anchor from the sidecar and re-reconciling removes it from SQLite + FTS5.
      deleteVisualAnnotation({
        annotationsDir,
        docId: fixedDocId,
        anchorId: "anc-2",
      });
      const reconciledAfterDelete = reconcileVault({
        manifest,
        database: db2,
        vaultBaseDir,
        nowIso: () => "2026-12-14T13:05:00.000Z",
      });
      expect(reconciledAfterDelete.annotations?.anchorsIndexed).toBe(1);
      expect(db2.listDocVisualAnchors(fixedDocId)).toHaveLength(1);
      expect(db2.searchVisualAnchorsFts("Harbor")).toHaveLength(0);
    } finally {
      db2.close();
    }
  });

  test("replaceDocVisualAnchors enforces unified core validation, dangling symlinks fail closed, and explicit vaultBaseDir tolerates empty env", async () => {
    const dir = makeTempDir();
    const vaultBaseDir = join(dir, "explicit-vault");
    mkdirSync(vaultBaseDir, { recursive: true });

    // Minimal env lacking HOME works cleanly when vaultBaseDir is supplied.
    const resolvedDir = resolveVaultAnnotationsDir({
      vaultId: "explicit-vault",
      vaultBaseDir,
      env: {},
    });
    expect(resolvedDir).toBe(join(vaultBaseDir, "annotations"));

    // Dangling symlinks are caught for both annotationsDir and sidecar files.
    mkdirSync(resolvedDir, { recursive: true });
    symlinkSync(
      join(dir, "nonexistent-target.jsonc"),
      join(resolvedDir, "doc-dangling.annotations.jsonc"),
    );
    expect(() =>
      resolveAnnotationSidecarPath(resolvedDir, "doc-dangling"),
    ).toThrow(/Symbolic link/);
    expect(() => readAnnotationSidecar(resolvedDir, "doc-dangling")).toThrow(
      /Symbolic link/,
    );

    const danglingDir = join(dir, "dangling-dir");
    symlinkSync(join(dir, "nonexistent-dir"), danglingDir);
    expect(() =>
      resolveVaultAnnotationsDir({
        vaultId: "explicit-vault",
        annotationsDir: danglingDir,
      }),
    ).toThrow(/non-symlink directory/);

    // VaultDatabase.replaceDocVisualAnchors enforces core validation (SHA-256, anchorId, color, NUL).
    const db = await openVaultDatabase({ filename: ":memory:" });
    try {
      db.upsertLocator({
        docId: "doc-validate",
        sourceRefId: "src-1",
        relativePath: "scan.png",
        canonicalPath: "scan.png",
        contentSha256: "a".repeat(64),
        byteSize: 128,
        mtimeMs: 1_700_000_000_000,
        osFileId: null,
        chunkHashes: [],
        status: "active",
        mediaKind: "image",
        updatedAt: "2026-12-14T00:00:00.000Z",
      });

      expect(() =>
        db.replaceDocVisualAnchors("doc-validate", [
          {
            anchorId: "anc-bad-sha",
            pageOrEntry: "0",
            normalizedBbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
            pageSha256: "not-a-valid-sha256",
          },
        ]),
      ).toThrow(/SHA-256/);

      expect(() =>
        db.replaceDocVisualAnchors("doc-validate", [
          {
            anchorId: "__proto__",
            pageOrEntry: "0",
            normalizedBbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
          },
        ]),
      ).toThrow(/Invalid visual anchorId/);

      expect(() =>
        db.replaceDocVisualAnchors("doc-validate", [
          {
            anchorId: "anc-bad-color",
            pageOrEntry: "0",
            normalizedBbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
            color: "<svg>",
          },
        ]),
      ).toThrow(/Invalid annotation color/);

      expect(() =>
        db.replaceDocVisualAnchors("doc-validate", [
          {
            anchorId: "anc-nul",
            pageOrEntry: "0",
            normalizedBbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
            marginNote: "bad\0note",
          },
        ]),
      ).toThrow(/NUL/);
    } finally {
      db.close();
    }
  });
});
