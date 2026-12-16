import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildKveriaAnchorUri,
  resolveVaultStoragePaths,
  type EnvMap,
} from "@kveria/core";
import {
  AnchorLinkPreview,
  EDITOR_I18N_DICTIONARY,
  computeAnchorCropLayout,
  computeLivePreviewDecorations,
  parseSafeAnchorHref,
} from "@kveria/editor";
import {
  DEMO_READER_ANCHORS,
  DEMO_READER_PAGES,
  MultimodalReader,
  READER_I18N_DICTIONARY,
  buildReaderAnchorFromAnnotation,
  computeNormalizedSelectionBbox,
  getAnnotationDisplayExcerpt,
  mergeAnnotationsIntoReaderAnchors,
  normalizeBboxToTuple,
  resolveReaderPageIndex,
} from "@kveria/reader";
import {
  openVaultDatabase,
  readAnnotationSidecar,
  resolveAnnotationSidecarPath,
  resolveVaultAnnotationsDir,
} from "@kveria/storage";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  IpcProtocolError,
  registerIpcHandlers,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";

const originalWindow = (globalThis as { window?: unknown }).window;
const tempDirs: string[] = [];
const TEXT_ENCODER = new TextEncoder();

function makeTempDir(prefix = "kveria-reader-annotations-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string): EnvMap {
  return {
    HOME: join(baseDir, "home"),
    XDG_CONFIG_HOME: join(baseDir, "xdg-config"),
    XDG_DATA_HOME: join(baseDir, "xdg-data"),
    XDG_STATE_HOME: join(baseDir, "xdg-state"),
    XDG_CACHE_HOME: join(baseDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(baseDir, "config"),
    KVERIA_VAULT_PATH: join(baseDir, "vaults"),
    KVERIA_DATA_PATH: join(baseDir, "data"),
    KVERIA_STATE_PATH: join(baseDir, "state"),
    KVERIA_CACHE_PATH: join(baseDir, "cache"),
  };
}

function createInMemoryIpcPair(): {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
} {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  const ipcMain: IpcMainLike = {
    handle(channel, listener) {
      handlers.set(channel, listener);
    },
    removeHandler(channel) {
      handlers.delete(channel);
    },
  };
  const ipcRenderer: IpcRendererLike = {
    async invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        throw new Error(`No IPC handler registered for channel: ${channel}`);
      }
      return await handler({}, payload);
    },
  };
  return { ipcMain, ipcRenderer };
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface StoredZipEntry {
  readonly name: string;
  readonly data: Uint8Array;
}

function buildStoredZip(entries: readonly StoredZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = TEXT_ENCODER.encode(entry.name);
    const crc = crc32(entry.data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, entry.data.byteLength, true);
    lv.setUint32(22, entry.data.byteLength, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, entry.data.byteLength, true);
    cv.setUint32(24, entry.data.byteLength, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localParts.push(local, entry.data);
    centralParts.push(central);
    offset += local.byteLength + entry.data.byteLength;
  }
  const centralOffset = offset;
  let centralSize = 0;
  for (const part of centralParts) {
    centralSize += part.byteLength;
  }
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralOffset, true);

  const out = new Uint8Array(centralOffset + centralSize + eocd.byteLength);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return out;
}

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]);

function buildMinimalEpub(): Uint8Array {
  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="id">urn:uuid:ipc-ebook</dc:identifier>
    <dc:title>IPC Ebook</dc:title>
    <dc:creator>Test Author</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
  const nav = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Nav</title></head><body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">First Chapter</a></li></ol></nav></body>
</html>`;
  const chapter = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title></head>
<body><h1>First Chapter</h1><p>IPC ebook CJK 内容检查。</p></body></html>`;
  return buildStoredZip([
    {
      name: "mimetype",
      data: TEXT_ENCODER.encode("application/epub+zip"),
    },
    { name: "META-INF/container.xml", data: TEXT_ENCODER.encode(container) },
    { name: "OEBPS/content.opf", data: TEXT_ENCODER.encode(opf) },
    { name: "OEBPS/nav.xhtml", data: TEXT_ENCODER.encode(nav) },
    { name: "OEBPS/ch1.xhtml", data: TEXT_ENCODER.encode(chapter) },
  ]);
}

interface Fixture {
  readonly env: EnvMap;
  readonly baseDir: string;
  readonly mediaDir: string;
  readonly imagePath: string;
  readonly pdfPath: string;
  readonly brokenPdfPath: string;
  readonly cbzPath: string;
  readonly epubPath: string;
  readonly brokenEpubPath: string;
  readonly api: ReturnType<typeof createKveriaPreloadApi>;
  readonly host: ReturnType<typeof createKveriaMainHost>;
  readonly vaultId: string;
  readonly sourceRefId: string;
  readonly imageDocId: string;
  readonly pdfDocId: string;
  readonly brokenPdfDocId: string;
  readonly cbzDocId: string;
  readonly epubDocId: string;
  readonly brokenEpubDocId: string;
  readonly dispose: () => void;
}

async function createFixture(): Promise<Fixture> {
  const baseDir = makeTempDir();
  const env = makeIsolatedEnv(baseDir);
  const mediaDir = join(baseDir, "media-readonly");
  mkdirSync(mediaDir, { recursive: true });
  const imagePath = join(mediaDir, "scan.png");
  const pdfPath = join(mediaDir, "paper.pdf");
  const brokenPdfPath = join(mediaDir, "broken.pdf");
  const cbzPath = join(mediaDir, "chapter-01.cbz");
  const epubPath = join(mediaDir, "novel.epub");
  const brokenEpubPath = join(mediaDir, "broken.epub");
  writeFileSync(imagePath, PNG_BYTES);
  writeFileSync(
    pdfPath,
    readFileSync(new URL("../fixtures/sample-3-page.pdf", import.meta.url)),
  );
  writeFileSync(brokenPdfPath, "%PDF-1.4\nnot a valid document\n", "utf8");
  writeFileSync(epubPath, buildMinimalEpub());
  writeFileSync(brokenEpubPath, "not a zip archive", "utf8");
  const comicInfo = [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<ComicInfo><Title>Chapter One</Title><Manga>YesAndRightToLeft</Manga></ComicInfo>",
  ].join("\n");
  writeFileSync(
    cbzPath,
    buildStoredZip([
      { name: "page-01.png", data: PNG_BYTES },
      { name: "ComicInfo.xml", data: TEXT_ENCODER.encode(comicInfo) },
    ]),
  );

  const host = createKveriaMainHost({
    env,
    nowIso: () => "2026-12-16T08:00:00.000Z",
    watcherOptions: { enabled: false },
  });
  const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
  const unregister = registerIpcHandlers(ipcMain, host);
  const api = createKveriaPreloadApi(ipcRenderer);
  const dispose = () => {
    unregister();
    host.dispose();
  };
  try {
    (globalThis as { window?: unknown }).window = { kveria: api };

    await api.completeOnboarding({
      locale: "en",
      theme: "light",
      createQuickstart: false,
    });
    const created = await api.createVault({
      name: "Annotation Test Vault",
      id: "annot-vault",
      initialNoteName: "index.md",
    });
    await api.attachVaultSource({
      vaultId: created.manifest.id,
      rootUri: mediaDir,
      label: "Read-Only Media",
      sourceRefId: "media",
      access: "read-only",
      includeGlobs: ["**/*"],
      excludeGlobs: [],
    });
    const tree = await api.scanVaultTree({ vaultId: created.manifest.id });
    const mediaNode = tree.nodes.find((n) => n.sourceRefId === "media");
    const findDocId = (name: string): string => {
      const node = mediaNode?.children?.find((c) => c.name === name);
      if (node?.docId === undefined) {
        throw new Error(`Expected docId for media node ${name}`);
      }
      return node.docId;
    };

    return {
      env,
      baseDir,
      mediaDir,
      imagePath,
      pdfPath,
      brokenPdfPath,
      cbzPath,
      epubPath,
      brokenEpubPath,
      api,
      host,
      vaultId: created.manifest.id,
      sourceRefId: "media",
      imageDocId: findDocId("scan.png"),
      pdfDocId: findDocId("paper.pdf"),
      brokenPdfDocId: findDocId("broken.pdf"),
      cbzDocId: findDocId("chapter-01.cbz"),
      epubDocId: findDocId("novel.epub"),
      brokenEpubDocId: findDocId("broken.epub"),
      dispose,
    };
  } catch (error: unknown) {
    dispose();
    throw error;
  }
}

async function freshMissingPdfRead(
  fx: Fixture,
): Promise<Awaited<ReturnType<typeof fx.api.readVisualDocument>>> {
  rmSync(fx.pdfPath, { force: true });
  return fx.api.readVisualDocument({
    vaultId: fx.vaultId,
    docId: fx.pdfDocId,
  });
}

async function expectIpcCode(
  promise: Promise<unknown>,
  code: IpcProtocolError["code"],
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error: unknown) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(IpcProtocolError);
  expect((caught as IpcProtocolError).code).toBe(code);
}

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Reader Sidecar Annotations, Companion Export & Anchor Links", () => {
  test("1. IPC round-trip persists highlights, margin notes, and layered OCR without clobbering machine text and keeps vault.sqlite rebuildable", async () => {
    const fx = await createFixture();
    try {
      const initial = await fx.api.readAnnotations({
        vaultId: fx.vaultId,
        docId: fx.imageDocId,
      });
      expect(initial.exists).toBe(false);
      expect(initial.annotations).toEqual([]);

      const annotationInput = {
        anchorId: "anc-img-1",
        pageOrEntry: "scan.png",
        normalizedBbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.25 },
        color: "#5b5bd6",
        marginNote: "Opening speech bubble",
        machineOcrText: "He11o W0rld",
      };
      const created = await fx.api.upsertAnnotation({
        vaultId: fx.vaultId,
        docId: fx.imageDocId,
        annotation: annotationInput,
      });
      expect(created.annotations).toHaveLength(1);
      expect(created.annotations[0]).toMatchObject({
        anchorId: "anc-img-1",
        marginNote: "Opening speech bubble",
        machineOcrText: "He11o W0rld",
        userCorrectedText: "",
        ocrProvenance: "machine-ocr",
      });

      // Margin-only upsert preserves existing machine OCR output.
      const marginUpdated = await fx.api.upsertAnnotation({
        vaultId: fx.vaultId,
        docId: fx.imageDocId,
        annotation: {
          anchorId: "anc-img-1",
          pageOrEntry: "scan.png",
          normalizedBbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.25 },
          marginNote: "Updated margin note",
        },
      });
      expect(marginUpdated.annotations[0]?.marginNote).toBe(
        "Updated margin note",
      );
      expect(marginUpdated.annotations[0]?.machineOcrText).toBe("He11o W0rld");

      // Manual correction layers userCorrectedText on top with honest provenance.
      const corrected = await fx.api.applyUserOcrCorrection({
        vaultId: fx.vaultId,
        docId: fx.imageDocId,
        anchorId: "anc-img-1",
        userCorrectedText: "Hello World!",
      });
      expect(corrected.annotations[0]).toMatchObject({
        machineOcrText: "He11o W0rld",
        userCorrectedText: "Hello World!",
        ocrProvenance: "user-verified-ocr",
      });

      // Re-running machine OCR never clobbers manual user verification.
      const rerun = await fx.api.applyMachineOcr({
        vaultId: fx.vaultId,
        docId: fx.imageDocId,
        anchorId: "anc-img-1",
        machineOcrText: "HeIIo World v2",
        cropSha256: "a".repeat(64),
      });
      expect(rerun.annotations[0]).toMatchObject({
        machineOcrText: "HeIIo World v2",
        userCorrectedText: "Hello World!",
        ocrProvenance: "user-verified-ocr",
        cropSha256: "a".repeat(64),
      });

      // Sidecar is portable JSONC inside the Vault annotations/ dir; read-only media dir untouched.
      const annotationsDir = resolveVaultAnnotationsDir({
        vaultId: fx.vaultId,
        env: fx.env,
      });
      const sidecarPath = resolveAnnotationSidecarPath(
        annotationsDir,
        fx.imageDocId,
      );
      expect(existsSync(sidecarPath)).toBe(true);
      const rawSidecar = readFileSync(sidecarPath, "utf8");
      expect(rawSidecar).toContain('"userCorrectedText": "Hello World!"');
      expect(rawSidecar).toContain('"machineOcrText": "HeIIo World v2"');
      expect(rawSidecar).not.toContain(fx.mediaDir);
      expect([...readdirSync(fx.mediaDir)].sort()).toEqual([
        "broken.epub",
        "broken.pdf",
        "chapter-01.cbz",
        "novel.epub",
        "paper.pdf",
        "scan.png",
      ]);
      expect(
        readAnnotationSidecar(annotationsDir, fx.imageDocId)?.annotations[0]
          ?.ocrProvenance,
      ).toBe("user-verified-ocr");

      // vault.sqlite visual_anchors index mirrors sidecar state and is rebuildable.
      const storagePaths = resolveVaultStoragePaths(fx.vaultId, fx.env);
      const db = await openVaultDatabase({
        filename: storagePaths.databaseFile,
      });
      try {
        const indexed = db.listDocVisualAnchors(fx.imageDocId);
        expect(indexed).toHaveLength(1);
        expect(indexed[0]).toMatchObject({
          anchorId: "anc-img-1",
          machineOcrText: "HeIIo World v2",
          userCorrectedText: "Hello World!",
          ocrProvenance: "user-verified-ocr",
        });
        expect(db.searchVisualAnchorsFts("Hello World")).toHaveLength(1);
      } finally {
        db.close();
      }

      // Invalid identifiers / bounds fail closed with typed IPC errors.
      await expectIpcCode(
        fx.api.readAnnotations({ vaultId: fx.vaultId, docId: "../escape" }),
        "INVALID_IDENTIFIER",
      );
      await expectIpcCode(
        fx.api.upsertAnnotation({
          vaultId: fx.vaultId,
          docId: fx.imageDocId,
          annotation: {
            anchorId: "anc-bad",
            pageOrEntry: "scan.png",
            normalizedBbox: { x: 0.8, y: 0.2, width: 0.5, height: 0.2 },
          },
        }),
        "INVALID_PAYLOAD",
      );

      const deleted = await fx.api.deleteAnnotation({
        vaultId: fx.vaultId,
        docId: fx.imageDocId,
        anchorId: "anc-img-1",
      });
      expect(deleted.annotations).toEqual([]);
      const afterDelete = await fx.api.readAnnotations({
        vaultId: fx.vaultId,
        docId: fx.imageDocId,
      });
      expect(afterDelete.annotations).toEqual([]);
    } finally {
      fx.dispose();
    }
  });

  test("2. Companion Markdown Note export writes to writable Vault target with collision handling and portable kveria://anchor links", async () => {
    const fx = await createFixture();
    try {
      await fx.api.upsertAnnotation({
        vaultId: fx.vaultId,
        docId: fx.imageDocId,
        annotation: {
          anchorId: "anc-export-1",
          pageOrEntry: "scan.png",
          normalizedBbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.25 },
          marginNote: "Important scan region",
          machineOcrText: "Machine raw",
          userCorrectedText: "Verified line",
        },
      });
      const exported = await fx.api.exportCompanionNote({
        vaultId: fx.vaultId,
        docId: fx.imageDocId,
        title: "Scan / Notes",
        // Read-only media path should fall back to writable default target.
        activePath: fx.imagePath,
        autoRenameOnCollision: true,
      });
      expect(exported.sourceRefId).toBe("notes");
      expect(exported.fellBackToDefault).toBe(true);
      expect(exported.fallbackReason).toBe("read-only-context");
      expect(exported.collided).toBe(false);
      expect(exported.fileName.endsWith(".md")).toBe(true);
      expect(exported.fileName).not.toContain("/");
      expect(existsSync(exported.filePath)).toBe(true);
      expect(readFileSync(exported.filePath, "utf8")).toBe(exported.content);
      expect(exported.content).toContain("# Scan / Notes");
      expect(exported.content).toContain("Important scan region");
      expect(exported.content).toContain(
        "### Verified OCR Text\n\nVerified line",
      );
      expect(exported.content).toContain("scan.png");
      expect(exported.content).not.toContain(fx.baseDir);
      const expectedCitation = buildKveriaAnchorUri({
        docId: fx.imageDocId,
        pageOrEntry: "scan.png",
        normalizedBbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.25 },
        anchorId: "anc-export-1",
      });
      expect(exported.content).toContain(expectedCitation);

      const second = await fx.api.exportCompanionNote({
        vaultId: fx.vaultId,
        docId: fx.imageDocId,
        title: "Scan / Notes",
        autoRenameOnCollision: true,
      });
      expect(second.collided).toBe(true);
      expect(second.relativePath).not.toBe(exported.relativePath);
      expect(existsSync(second.filePath)).toBe(true);

      // Read-only media directory still contains only original media files.
      expect([...readdirSync(fx.mediaDir)].sort()).toEqual([
        "broken.epub",
        "broken.pdf",
        "chapter-01.cbz",
        "novel.epub",
        "paper.pdf",
        "scan.png",
      ]);
    } finally {
      fx.dispose();
    }
  });

  test("3. Anchor preview resolution safely handles image, PDF, CBZ, unavailable docs, and XSS-shaped inputs", async () => {
    const fx = await createFixture();
    try {
      await fx.api.upsertAnnotation({
        vaultId: fx.vaultId,
        docId: fx.imageDocId,
        annotation: {
          anchorId: "anc-preview-1",
          pageOrEntry: "scan.png",
          normalizedBbox: { x: 0.2, y: 0.1, width: 0.4, height: 0.3 },
          marginNote: "Preview note",
          machineOcrText: "Raw OCR",
          userCorrectedText: "Corrected OCR",
        },
      });
      const imageUri = buildKveriaAnchorUri({
        docId: fx.imageDocId,
        pageOrEntry: "scan.png",
        normalizedBbox: { x: 0.2, y: 0.1, width: 0.4, height: 0.3 },
        anchorId: "anc-preview-1",
      });
      const imagePreview = await fx.api.resolveAnchorPreview({
        vaultId: fx.vaultId,
        uri: imageUri,
      });
      expect(imagePreview.kind).toBe("image");
      expect(imagePreview.mediaUrl).toBe(
        `kveria-media://${fx.vaultId}/media/scan.png`,
      );
      expect(imagePreview.marginNote).toBe("Preview note");
      expect(imagePreview.ocrText).toBe("Corrected OCR");
      expect(imagePreview.ocrProvenance).toBe("user-verified-ocr");
      expect(JSON.stringify(imagePreview)).not.toContain(fx.baseDir);

      const pdfUri = buildKveriaAnchorUri({
        docId: fx.pdfDocId,
        pageOrEntry: "3",
        normalizedBbox: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
      });
      const pdfPreview = await fx.api.resolveAnchorPreview({
        vaultId: fx.vaultId,
        uri: pdfUri,
      });
      expect(pdfPreview.kind).toBe("pdf");
      expect(pdfPreview.pageIndex).toBe(2);
      expect(pdfPreview.mediaUrl).toBe(
        `kveria-media://${fx.vaultId}/media/paper.pdf`,
      );

      const cbzUri = buildKveriaAnchorUri({
        docId: fx.cbzDocId,
        pageOrEntry: "page-01.png",
        normalizedBbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
      });
      const cbzPreview = await fx.api.resolveAnchorPreview({
        vaultId: fx.vaultId,
        uri: cbzUri,
      });
      expect(cbzPreview.kind).toBe("comic");
      expect(
        cbzPreview.previewDataUrl?.startsWith("data:image/png;base64,"),
      ).toBe(true);
      expect(cbzPreview.mimeType).toBe("image/png");

      const unknownUri = buildKveriaAnchorUri({
        docId: "doc:missing:document",
        pageOrEntry: "1",
        normalizedBbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
      });
      const unknownPreview = await fx.api.resolveAnchorPreview({
        vaultId: fx.vaultId,
        uri: unknownUri,
      });
      expect(unknownPreview.kind).toBe("unavailable");
      expect(unknownPreview.reason).toContain("not indexed");

      await expectIpcCode(
        fx.api.resolveAnchorPreview({
          vaultId: fx.vaultId,
          uri: "https://evil.example/anchor?page=1&bbox=0.1,0.1,0.2,0.2",
        }),
        "INVALID_PAYLOAD",
      );
      await expectIpcCode(
        fx.api.resolveAnchorPreview({
          vaultId: fx.vaultId,
          uri: "kveria://anchor/../escape?page=1&bbox=0.1,0.1,0.2,0.2",
        }),
        "INVALID_PAYLOAD",
      );
    } finally {
      fx.dispose();
    }
  });

  test("4. readVisualDocument loads image/CBZ pages and sidecar annotations through the preload bridge", async () => {
    const fx = await createFixture();
    try {
      await fx.api.upsertAnnotation({
        vaultId: fx.vaultId,
        docId: fx.cbzDocId,
        annotation: {
          anchorId: "anc-cbz-1",
          pageOrEntry: "page-01.png",
          normalizedBbox: { x: 0.15, y: 0.25, width: 0.35, height: 0.2 },
          marginNote: "Manga bubble",
          machineOcrText: "Raw manga text",
        },
      });

      const imageDoc = await fx.api.readVisualDocument({
        vaultId: fx.vaultId,
        filePath: fx.imagePath,
      });
      expect(imageDoc.docId).toBe(fx.imageDocId);
      expect(imageDoc.mediaKind).toBe("image");
      expect(imageDoc.pages).toHaveLength(1);
      expect(imageDoc.pages[0]?.src).toBe(
        `kveria-media://${fx.vaultId}/media/scan.png`,
      );

      const comicDoc = await fx.api.readVisualDocument({
        vaultId: fx.vaultId,
        filePath: fx.cbzPath,
      });
      expect(comicDoc.docId).toBe(fx.cbzDocId);
      expect(comicDoc.mediaKind).toBe("comic");
      expect(comicDoc.readingDirection).toBe("rtl");
      expect(comicDoc.pages).toHaveLength(1);
      expect(comicDoc.pages[0]?.label).toBe("page-01.png");
      expect(comicDoc.annotations).toHaveLength(1);
      expect(comicDoc.annotations[0]?.anchorId).toBe("anc-cbz-1");

      // PDF page count comes from the actual PDF document, not annotations.
      await fx.api.upsertAnnotation({
        vaultId: fx.vaultId,
        docId: fx.pdfDocId,
        annotation: {
          anchorId: "anc-pdf-out-of-range",
          pageOrEntry: "9",
          normalizedBbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
          marginNote: "Beyond last page",
        },
      });
      const pdfDoc = await fx.api.readVisualDocument({
        vaultId: fx.vaultId,
        docId: fx.pdfDocId,
      });
      expect(pdfDoc.mediaKind).toBe("pdf");
      expect(pdfDoc.pages).toHaveLength(3);
      expect(pdfDoc.pages.map((page) => page.label)).toEqual([
        "paper.pdf #1",
        "paper.pdf #2",
        "paper.pdf #3",
      ]);
      expect(pdfDoc.pages[0]?.mimeType).toBe("application/pdf");
      expect(pdfDoc.pages[0]?.src).toBe(
        `kveria-media://${fx.vaultId}/media/paper.pdf`,
      );
      expect(pdfDoc.annotations).toHaveLength(1);
    } finally {
      fx.dispose();
    }
  });

  test("4b. readVisualDocument degrades gracefully for corrupt or moved PDF files", async () => {
    const fx = await createFixture();
    try {
      const corrupt = await fx.api.readVisualDocument({
        vaultId: fx.vaultId,
        docId: fx.brokenPdfDocId,
      });
      expect(corrupt.mediaKind).toBe("pdf");
      expect(corrupt.pages).toEqual([]);
      expect(corrupt.errorMessage).toContain("Unable to parse");

      const missing = await freshMissingPdfRead(fx);
      expect(missing.mediaKind).toBe("pdf");
      expect(missing.pages).toEqual([]);
      expect(missing.errorMessage).toContain("unavailable");
    } finally {
      fx.dispose();
    }
  });

  test("4c. readVisualDocument parses EPUB into normalized EbookDocument and fails closed for corrupt ebooks", async () => {
    const fx = await createFixture();
    try {
      const ebook = await fx.api.readVisualDocument({
        vaultId: fx.vaultId,
        filePath: fx.epubPath,
      });
      expect(ebook.docId).toBe(fx.epubDocId);
      expect(ebook.mediaKind).toBe("other");
      expect(ebook.pages).toEqual([]);
      expect(ebook.ebookErrorCode).toBeUndefined();
      expect(ebook.errorMessage).toBeUndefined();
      expect(ebook.book?.format).toBe("epub");
      expect(ebook.book?.metadata.title).toBe("IPC Ebook");
      expect(ebook.book?.metadata.authors).toEqual(["Test Author"]);
      expect(ebook.book?.chapters).toHaveLength(1);
      expect(ebook.book?.tocFlat[0]?.label).toBe("First Chapter");
      expect(ebook.book?.tocFlat[0]?.chapterIndex).toBe(0);
      const blockText = ebook.book?.chapters[0]?.blocks
        ?.map((block) => block.text ?? "")
        .join("\n");
      expect(blockText).toContain("IPC ebook CJK 内容检查。");

      const corrupt = await fx.api.readVisualDocument({
        vaultId: fx.vaultId,
        filePath: fx.brokenEpubPath,
      });
      expect(corrupt.docId).toBe(fx.brokenEpubDocId);
      expect(corrupt.mediaKind).toBe("other");
      expect(corrupt.pages).toEqual([]);
      expect(corrupt.book).toBeUndefined();
      expect(corrupt.ebookErrorCode).toBe("CORRUPT_FILE");
      expect(corrupt.errorMessage).toContain("ZIP header");
    } finally {
      fx.dispose();
    }
  });

  test("5. Workbench store actions round-trip annotations, export, preview, and click-to-jump reader state through IPC", async () => {
    const fx = await createFixture();
    try {
      const store = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
      });
      await store.getState().hydrateFromBridge();
      expect(store.getState().activeVault?.id).toBe(fx.vaultId);

      const opened = await store
        .getState()
        .openReaderVisualDocument({ filePath: fx.imagePath });
      expect(opened).toBe(true);
      expect(store.getState().readerDocId).toBe(fx.imageDocId);
      expect(store.getState().readerPages).toHaveLength(1);
      expect(store.getState().readerSourcePath).toBe("scan.png");

      const saved = await store.getState().saveReaderAnnotation({
        anchorId: "anc-store-1",
        pageOrEntry: "scan.png",
        normalizedBbox: { x: 0.2, y: 0.2, width: 0.4, height: 0.3 },
        marginNote: "Store margin note",
        machineOcrText: "Store raw OCR",
      });
      expect(saved).toBe(true);
      expect(store.getState().readerAnnotations).toHaveLength(1);
      expect(
        await store
          .getState()
          .applyReaderUserOcrCorrection("anc-store-1", "Store verified OCR"),
      ).toBe(true);
      expect(
        await store
          .getState()
          .applyReaderMachineOcr("anc-store-1", "Store raw OCR v2"),
      ).toBe(true);

      const persisted = await fx.api.readAnnotations({
        vaultId: fx.vaultId,
        docId: fx.imageDocId,
      });
      expect(persisted.annotations[0]).toMatchObject({
        anchorId: "anc-store-1",
        marginNote: "Store margin note",
        machineOcrText: "Store raw OCR v2",
        userCorrectedText: "Store verified OCR",
        ocrProvenance: "user-verified-ocr",
      });

      const exp = await store
        .getState()
        .exportReaderCompanionNote({ title: "Store Companion" });
      expect(exp).not.toBeNull();
      expect(existsSync(exp!.filePath)).toBe(true);
      expect(store.getState().readerNotice).toContain(exp!.relativePath);

      const uri = buildKveriaAnchorUri({
        docId: fx.imageDocId,
        pageOrEntry: "scan.png",
        normalizedBbox: { x: 0.2, y: 0.2, width: 0.4, height: 0.3 },
        anchorId: "anc-store-1",
      });
      const preview = await store.getState().resolveAnchorPreview(uri);
      expect(preview?.kind).toBe("image");
      expect(preview?.mediaUrl).toBe(
        `kveria-media://${fx.vaultId}/media/scan.png`,
      );

      const jumped = await store.getState().jumpToVisualAnchorUri(uri);
      expect(jumped).toBe(true);
      expect(store.getState().activeTabId).toBe("reader");
      expect(store.getState().readerDocId).toBe(fx.imageDocId);
      expect(store.getState().readerCurrentPage).toBe(0);
      expect(store.getState().activeVisualAnchorId).toBe("anc-store-1");
      expect(store.getState().readerPendingHighlight).toEqual({
        pageIndex: 0,
        bbox: [0.2, 0.2, 0.4, 0.3],
      });

      const html = renderToStaticMarkup(<KveriaApp store={store} />);
      expect(html).toContain('data-testid="kveria-reader-pending-highlight"');
      expect(html).toContain('data-testid="kveria-reader-annotation-editor"');
      expect(html).toContain('data-testid="kveria-reader-machine-ocr"');
      expect(html).toContain("Store raw OCR v2");
      expect(html).toContain("Store verified OCR");
      expect(html).toContain('data-provenance="user-verified-ocr"');
      expect(html).toContain('data-testid="kveria-reader-export-companion"');

      // Deleting from store removes the sidecar annotation too.
      expect(await store.getState().deleteReaderAnnotation("anc-store-1")).toBe(
        true,
      );
      expect(store.getState().readerAnnotations).toEqual([]);
    } finally {
      fx.dispose();
    }
  });

  test("6. Browser fallback store preserves layered OCR, supports anchor jump/highlight rendering, and MultimodalReader SSR renders annotation controls + i18n parity", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    const uri = buildKveriaAnchorUri({
      docId: "doc:demo:kvcs-chronicles-ch1",
      pageOrEntry: "sample-page-02.svg",
      normalizedBbox: { x: 0.12, y: 0.14, width: 0.76, height: 0.18 },
      anchorId: "demo-anchor-ocr-3",
    });
    expect(await store.getState().jumpToVisualAnchorUri(uri)).toBe(true);
    expect(store.getState().activeTabId).toBe("reader");
    expect(store.getState().readerCurrentPage).toBe(1);
    expect(store.getState().activeVisualAnchorId).toBe("demo-anchor-ocr-3");
    expect(store.getState().readerPendingHighlight).toEqual({
      pageIndex: 1,
      bbox: [0.12, 0.14, 0.76, 0.18],
    });

    expect(
      await store.getState().saveReaderAnnotation({
        anchorId: "anc-demo-1",
        pageOrEntry: "sample-page-01.svg",
        normalizedBbox: { x: 0.1, y: 0.1, width: 0.3, height: 0.2 },
        machineOcrText: "Demo raw",
      }),
    ).toBe(true);
    expect(
      await store
        .getState()
        .applyReaderUserOcrCorrection("anc-demo-1", "Demo verified"),
    ).toBe(true);
    expect(
      await store.getState().applyReaderMachineOcr("anc-demo-1", "Demo raw v2"),
    ).toBe(true);
    const entry = store
      .getState()
      .readerAnnotations.find((a) => a.anchorId === "anc-demo-1");
    expect(entry).toMatchObject({
      machineOcrText: "Demo raw v2",
      userCorrectedText: "Demo verified",
      ocrProvenance: "user-verified-ocr",
    });

    const readerHtml = renderToStaticMarkup(
      <MultimodalReader
        locale="zh-CN"
        docId="doc:demo:kvcs-chronicles-ch1"
        pages={DEMO_READER_PAGES}
        anchors={DEMO_READER_ANCHORS}
        annotations={store.getState().readerAnnotations}
        activeVisualAnchorId="anc-demo-1"
        pendingHighlight={{ pageIndex: 0, bbox: [0.1, 0.1, 0.3, 0.2] }}
        notice="已导出"
        onSaveAnnotation={() => {}}
        onDeleteAnnotation={() => {}}
        onExportCompanionNote={() => {}}
        onCopyAnchorLink={() => {}}
      />,
    );
    expect(readerHtml).toContain('data-testid="kveria-reader-toggle-draw"');
    expect(readerHtml).toContain(
      'data-testid="kveria-reader-export-companion"',
    );
    expect(readerHtml).toContain(
      'data-testid="kveria-reader-annotation-editor"',
    );
    expect(readerHtml).toContain('data-testid="kveria-reader-machine-ocr"');
    expect(readerHtml).toContain('data-provenance="user-verified-ocr"');
    expect(readerHtml).toContain(
      'data-testid="kveria-reader-pending-highlight"',
    );
    expect(readerHtml).toContain("已校验 OCR 文本");
    expect(readerHtml).toContain("导出伴随笔记");

    const enReaderKeys = Object.keys(READER_I18N_DICTIONARY.en).sort();
    const zhReaderKeys = Object.keys(READER_I18N_DICTIONARY["zh-CN"]).sort();
    expect(zhReaderKeys).toEqual(enReaderKeys);
    const enEditorKeys = Object.keys(EDITOR_I18N_DICTIONARY.en).sort();
    const zhEditorKeys = Object.keys(EDITOR_I18N_DICTIONARY["zh-CN"]).sort();
    expect(zhEditorKeys).toEqual(enEditorKeys);
  });

  test("7. Markdown Live Preview detects kveria://anchor specs and AnchorLinkPreview renders safe cropped thumbnails/PDF badges without XSS", () => {
    const uri = buildKveriaAnchorUri({
      docId: "doc:paper-1",
      pageOrEntry: "3",
      normalizedBbox: { x: 0.1, y: 0.2, width: 0.4, height: 0.3 },
      anchorId: "anc-1",
    });
    const markdown = [
      "# Citations",
      `See [Speech bubble](${uri}) and [bad](javascript:alert(1)).`,
    ].join("\n");
    const specs = computeLivePreviewDecorations(markdown, [
      { from: markdown.length, to: markdown.length },
    ]);
    const anchorSpecs = specs.filter((s) => s.kind === "anchor");
    expect(anchorSpecs).toHaveLength(1);
    expect(anchorSpecs[0]).toMatchObject({
      anchorUri: uri,
      anchorLabel: "Speech bubble",
    });
    expect(
      specs.some((s) => s.kind === "anchor" && s.anchorUri?.includes("%2e%2e")),
    ).toBe(false);

    const malformed = computeLivePreviewDecorations(
      "Bad [link](kveria://anchor/../escape?page=1&bbox=0.1,0.1,0.2,0.2)",
      [{ from: 0, to: 0 }],
    );
    expect(malformed.some((s) => s.kind === "anchor")).toBe(false);
    expect(parseSafeAnchorHref(uri)).toBe(uri);
    expect(parseSafeAnchorHref("javascript:alert(1)")).toBeNull();
    expect(
      parseSafeAnchorHref("kveria://anchor/doc?page=1&bbox=0.9,0.1,0.5,0.2"),
    ).toBeNull();

    const safePreview = {
      uri,
      docId: "doc:paper-1",
      pageOrEntry: "3",
      pageIndex: 2,
      normalizedBbox: { x: 0.1, y: 0.2, width: 0.4, height: 0.3 },
      kind: "image" as const,
      mimeType: "image/png",
      mediaUrl: "kveria-media://paper-vault/docs/page-3.png",
      imageWidth: 1000,
      imageHeight: 1200,
    };
    const crop = computeAnchorCropLayout(safePreview);
    expect(crop?.imageSrc).toBe(safePreview.mediaUrl);
    expect(crop?.imageStyle.left).toBe("-25%");
    expect(
      computeAnchorCropLayout({
        ...safePreview,
        mediaUrl: "javascript:alert(1)",
      }),
    ).toBeNull();
    expect(
      computeAnchorCropLayout({
        ...safePreview,
        mediaUrl: "data:image/svg+xml;base64,PHN2Zz4=",
      }),
    ).toBeNull();

    const imageHtml = renderToStaticMarkup(
      <AnchorLinkPreview locale="en" uri={uri} preview={safePreview}>
        Speech bubble
      </AnchorLinkPreview>,
    );
    expect(imageHtml).toContain('data-testid="kveria-anchor-thumbnail"');
    expect(imageHtml).toContain("kveria-media://paper-vault/docs/page-3.png");
    expect(imageHtml).toContain('data-testid="kveria-anchor-link"');

    const pdfHtml = renderToStaticMarkup(
      <AnchorLinkPreview
        locale="zh-CN"
        uri={uri}
        preview={{
          uri,
          docId: "doc:paper-1",
          pageOrEntry: "3",
          pageIndex: 2,
          normalizedBbox: { x: 0.1, y: 0.2, width: 0.4, height: 0.3 },
          kind: "pdf",
          mimeType: "application/pdf",
          mediaUrl: "kveria-media://paper-vault/docs/paper.pdf",
        }}
      >
        Paper page
      </AnchorLinkPreview>,
    );
    expect(pdfHtml).toContain('data-testid="kveria-anchor-pdf-badge"');
    expect(pdfHtml).toContain("PDF 第 3 页");
    expect(pdfHtml).not.toContain("<img");

    const invalidHtml = renderToStaticMarkup(
      <AnchorLinkPreview
        locale="en"
        uri="javascript:alert(1)"
        preview={safePreview}
      >
        Bad link
      </AnchorLinkPreview>,
    );
    expect(invalidHtml).toContain('data-testid="kveria-anchor-invalid"');
    expect(invalidHtml).not.toContain("<a");
  });

  test("8. reader annotation helpers normalize drawn highlight bboxes, merge sidecar anchors, and resolve page descriptors", () => {
    const bbox = computeNormalizedSelectionBbox(80, 60, 40, 30, 100, 100);
    expect(bbox).toEqual({
      x: 0.4,
      y: 0.3,
      width: 0.4,
      height: 0.3,
    });
    expect(
      computeNormalizedSelectionBbox(1, 1, 1.05, 1.05, 100, 100),
    ).toBeNull();
    expect(computeNormalizedSelectionBbox(0, 0, 10, 10, 0, 100)).toBeNull();

    const entry = {
      anchorId: "anc-helper-1",
      pageOrEntry: "sample-page-02.svg",
      normalizedBbox: bbox!,
      marginNote: "Helper note",
      machineOcrText: "Raw OCR",
      userCorrectedText: "Verified OCR",
      ocrProvenance: "user-verified-ocr" as const,
      createdAt: "2026-12-16T00:00:00.000Z",
      updatedAt: "2026-12-16T00:00:00.000Z",
    };
    expect(normalizeBboxToTuple(entry.normalizedBbox)).toEqual([
      0.4, 0.3, 0.4, 0.3,
    ]);
    expect(
      resolveReaderPageIndex(DEMO_READER_PAGES, "sample-page-02.svg"),
    ).toBe(1);
    expect(resolveReaderPageIndex(DEMO_READER_PAGES, "2")).toBe(1);
    expect(getAnnotationDisplayExcerpt(entry)).toBe("Verified OCR");
    expect(
      getAnnotationDisplayExcerpt({
        ...entry,
        userCorrectedText: "",
        machineOcrText: "",
      }),
    ).toBe("Helper note");

    const derived = buildReaderAnchorFromAnnotation(DEMO_READER_PAGES, entry);
    expect(derived).toMatchObject({
      id: "anc-helper-1",
      pageIndex: 1,
      bbox: [0.4, 0.3, 0.4, 0.3],
      epistemicKind: "ocr-verbatim",
      transcriptExcerpt: "Verified OCR",
    });
    const merged = mergeAnnotationsIntoReaderAnchors(
      DEMO_READER_PAGES,
      DEMO_READER_ANCHORS,
      [entry],
    );
    expect(merged).toHaveLength(DEMO_READER_ANCHORS.length + 1);
    expect(merged.some((anchor) => anchor.id === "anc-helper-1")).toBe(true);
    expect(
      mergeAnnotationsIntoReaderAnchors(DEMO_READER_PAGES, merged, [
        { ...entry, marginNote: "Updated", userCorrectedText: "" },
      ]).find((anchor) => anchor.id === "anc-helper-1"),
    ).toMatchObject({
      transcriptExcerpt: "Raw OCR",
      epistemicKind: "ocr-verbatim",
    });
  });
});
