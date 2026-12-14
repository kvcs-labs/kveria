import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import {
  DEMO_READER_ANCHORS,
  DEMO_READER_PAGES,
  MultimodalReader,
  ReaderArchiveError,
  clampZoomPercent,
  computeOverlayCssRect,
  computeSpreadPageIndices,
  computeSpreadSlots,
  createPdfJsRenderAdapter,
  parseCbzArchive,
  parseSanitizedComicInfoXml,
  sanitizeReaderSvg,
  validateNormalizedBbox,
  type PdfJsModuleLike,
  type ReaderVisualAnchor,
} from "../../apps/desktop/src/reader/index.ts";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";

const TEXT_ENCODER = new TextEncoder();

interface ZipFixtureEntry {
  readonly name: string;
  readonly data: Uint8Array;
  readonly method?: 0 | 8;
  readonly overrideUncompressedSize?: number;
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

async function deflateRawBytes(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate-raw");
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  const writeDone = (async () => {
    await writer.write(copy);
    await writer.close();
  })();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  await writeDone;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function buildZipArchive(
  entries: readonly ZipFixtureEntry[],
): Promise<Uint8Array> {
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = TEXT_ENCODER.encode(entry.name);
    const method = entry.method ?? 0;
    const compressed =
      method === 8 ? await deflateRawBytes(entry.data) : entry.data;
    const crc = crc32(entry.data);
    const uncompressedSize =
      entry.overrideUncompressedSize ?? entry.data.byteLength;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, compressed.byteLength, true);
    lv.setUint32(22, uncompressedSize, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, compressed.byteLength, true);
    cv.setUint32(24, uncompressedSize, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    localParts.push(local, compressed);
    cdParts.push(cd);
    offset += local.byteLength + compressed.byteLength;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const part of cdParts) {
    cdSize += part.byteLength;
  }

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const totalLength = cdOffset + cdSize + eocd.byteLength;
  const archive = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of localParts) {
    archive.set(part, cursor);
    cursor += part.byteLength;
  }
  for (const part of cdParts) {
    archive.set(part, cursor);
    cursor += part.byteLength;
  }
  archive.set(eocd, cursor);
  return archive;
}

async function expectArchiveErrorCode(
  promise: Promise<unknown>,
  code: ReaderArchiveError["code"],
): Promise<void> {
  try {
    await promise;
    expect.unreachable(`Expected ReaderArchiveError(${code})`);
  } catch (err) {
    expect(err).toBeInstanceOf(ReaderArchiveError);
    expect((err as ReaderArchiveError).code).toBe(code);
  }
}

describe("L0 Multimodal Visual Reader", () => {
  test("1. parseCbzArchive decodes STORED + DEFLATE pages with natural sort and ComicInfo.xml RTL hint", async () => {
    const pngStub = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a]);
    const jpgStub = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const comicInfoXml = [
      '<?xml version="1.0" encoding="utf-8"?>',
      "<ComicInfo>",
      "  <Title>Kveria Manga Vol. 1</Title>",
      "  <Series>KVCS Chronicles</Series>",
      "  <Number>1</Number>",
      "  <Manga>YesAndRightToLeft</Manga>",
      "  <PageCount>2</PageCount>",
      "  <Summary>Visual evidence &amp; manga reader test.</Summary>",
      "</ComicInfo>",
    ].join("\n");

    const cbzBytes = await buildZipArchive([
      { name: "chapter-1/page10.png", data: pngStub, method: 8 },
      { name: "chapter-1/page2.jpg", data: jpgStub, method: 0 },
      {
        name: "ComicInfo.xml",
        data: TEXT_ENCODER.encode(comicInfoXml),
        method: 8,
      },
    ]);

    const parsed = await parseCbzArchive(cbzBytes);
    expect(parsed.format).toBe("cbz");
    expect(parsed.readingDirectionHint).toBe("rtl");
    expect(parsed.comicInfo?.title).toBe("Kveria Manga Vol. 1");
    expect(parsed.comicInfo?.series).toBe("KVCS Chronicles");
    expect(parsed.comicInfo?.pageCount).toBe(2);
    expect(parsed.pages).toHaveLength(2);
    expect(parsed.pages[0]?.label).toBe("chapter-1/page2.jpg");
    expect(parsed.pages[0]?.mimeType).toBe("image/jpeg");
    expect(parsed.pages[0]?.src.startsWith("data:image/jpeg;base64,")).toBe(
      true,
    );
    expect(parsed.pages[1]?.label).toBe("chapter-1/page10.png");
    expect(parsed.pages[1]?.mimeType).toBe("image/png");
    expect(parsed.pages[1]?.src.startsWith("data:image/png;base64,")).toBe(
      true,
    );
  });

  test("2. detects RAR (.cbr) magic bytes and throws UNSUPPORTED_CBR_NEEDS_PLUGIN", async () => {
    const rarBytes = new Uint8Array([
      0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00, 0x00, 0x00,
    ]);
    let caught: unknown;
    try {
      await parseCbzArchive(rarBytes);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ReaderArchiveError);
    expect((caught as ReaderArchiveError).code).toBe(
      "UNSUPPORTED_CBR_NEEDS_PLUGIN",
    );
    expect((caught as ReaderArchiveError).message).toContain("plugin");
    expect((caught as ReaderArchiveError).message).toContain(
      "DocumentIngestorPlugin",
    );
  });

  test("3. rejects Zip-Slip traversal paths, entry-limit abuse, and decompression bombs", async () => {
    const dummyPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

    for (const evilPath of [
      "../escape.png",
      "/etc/passwd.png",
      "dir\\page1.png",
      "C:page1.png",
    ]) {
      const zip = await buildZipArchive([{ name: evilPath, data: dummyPng }]);
      await expectArchiveErrorCode(parseCbzArchive(zip), "ZIP_SLIP_REJECTED");
    }

    const manyEntriesZip = await buildZipArchive([
      { name: "p1.png", data: dummyPng },
      { name: "p2.png", data: dummyPng },
      { name: "p3.png", data: dummyPng },
    ]);
    await expectArchiveErrorCode(
      parseCbzArchive(manyEntriesZip, { maxEntries: 2 }),
      "ENTRY_LIMIT_EXCEEDED",
    );

    const bombPayload = new Uint8Array(4096);
    const bombZip = await buildZipArchive([
      { name: "bomb.png", data: bombPayload, method: 8 },
    ]);
    await expectArchiveErrorCode(
      parseCbzArchive(bombZip, { maxTotalUncompressedBytes: 1024 }),
      "DECOMPRESSION_BOMB",
    );

    await expectArchiveErrorCode(
      parseCbzArchive(bombZip, { maxCompressionRatio: 5 }),
      "DECOMPRESSION_BOMB",
    );

    // Forged small uncompressedSize header concealing a larger stream is still caught.
    const streamBombZip = await buildZipArchive([
      {
        name: "forged.png",
        data: bombPayload,
        method: 8,
        overrideUncompressedSize: 64,
      },
    ]);
    await expectArchiveErrorCode(
      parseCbzArchive(streamBombZip, { maxTotalUncompressedBytes: 512 }),
      "DECOMPRESSION_BOMB",
    );
  });

  test("4. sanitizeReaderSvg strips script, foreignObject, event handlers, obfuscated URIs, DOCTYPE, and stylesheet PIs", () => {
    const maliciousSvg = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<?xml-stylesheet type="text/xsl" href="https://evil.example/xss.xsl"?>',
      '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)" viewBox="0 0 100 100">',
      "  <s:script>alert('ns')</s:script>",
      '  <foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><script>evil()</script></body></foreignObject>',
      '  <a href="&#0000106;ava&#x09;script:alert(2)"><rect width="100" height="100" onclick="steal()" style="fill:url(javascript:alert(3))"/></a>',
      '  <animate attributeName="href" to="data:text/html,<script>alert(4)</script>"/>',
      "  <style>@import url('https://evil.example/x.css');</style>",
      '  <circle cx="50" cy="50" r="20" fill="#2563eb"/>',
      "</svg>",
    ].join("\n");

    const clean = sanitizeReaderSvg(maliciousSvg);
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("s:script");
    expect(clean).not.toContain("foreignObject");
    expect(clean).not.toContain("onload");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("javascript:");
    expect(clean).not.toContain("&#0000106");
    expect(clean).not.toContain("xml-stylesheet");
    expect(clean).not.toContain("<!DOCTYPE");
    expect(clean).not.toContain("@import");
    expect(clean).not.toContain("animate");
    expect(clean).toContain("<circle");
    expect(clean).toContain('fill="#2563eb"');

    // Scheme allowlist/blocklist regression: block unsafe data: / vbscript: while keeping raster PNG data URI.
    const schemeSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      '  <a href="data:text/javascript,alert(1)">js-data</a>',
      '  <a href="data:application/javascript,alert(2)">app-js-data</a>',
      '  <a href="data:,raw">bare-data</a>',
      '  <image href="vbscript:msgbox(1)" />',
      '  <image href="data:image/png;base64,iVBORw0KGgo=" />',
      '  <rect style="background:url(data:text/javascript,alert(3))" />',
      "</svg>",
    ].join("\n");
    const cleanSchemes = sanitizeReaderSvg(schemeSvg);
    const lowerSchemes = cleanSchemes.toLowerCase();
    expect(lowerSchemes).not.toContain("data:text/javascript");
    expect(lowerSchemes).not.toContain("data:application/javascript");
    expect(lowerSchemes).not.toContain("data:,raw");
    expect(lowerSchemes).not.toContain("vbscript:");
    expect(cleanSchemes).toContain('href="data:image/png;base64,iVBORw0KGgo="');
  });

  test("5. parseCbzArchive sanitizes embedded SVG pages and parseSanitizedComicInfoXml strips injected tags", async () => {
    const dirtySvg =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="evil()"><script>boom()</script><rect width="10" height="10"/></svg>';
    const dirtyXml = [
      '<!DOCTYPE ComicInfo [<!ENTITY a "x">]>',
      "<ComicInfo>",
      "  <Title>Safe Title<script>alert(1)</script></Title>",
      "  <Summary>Line &lt;script&gt;evil()&lt;/script&gt; <b>ok</b> &amp; clean</Summary>",
      "  <Manga>Yes</Manga>",
      "</ComicInfo>",
    ].join("\n");

    const meta = parseSanitizedComicInfoXml(dirtyXml);
    expect(meta.title).toBe("Safe Title");
    expect(meta.summary).toBe("Line  ok & clean");
    expect(meta.readingDirection).toBe("rtl");

    const zip = await buildZipArchive([
      { name: "page1.svg", data: TEXT_ENCODER.encode(dirtySvg), method: 0 },
      { name: "ComicInfo.xml", data: TEXT_ENCODER.encode(dirtyXml), method: 0 },
    ]);
    const parsed = await parseCbzArchive(zip);
    expect(parsed.pages).toHaveLength(1);
    expect(parsed.pages[0]?.svgContent).not.toContain("<script");
    expect(parsed.pages[0]?.svgContent).not.toContain("onload");
    expect(
      parsed.pages[0]?.src.startsWith("data:image/svg+xml;charset=utf-8,"),
    ).toBe(true);
  });

  test("6. computeSpreadPageIndices & computeSpreadSlots handle rtl, ltr, vertical-scroll, and single-page", () => {
    expect(computeSpreadPageIndices(5, 0, "rtl", true)).toEqual([0, 1]);
    expect(computeSpreadPageIndices(5, 1, "rtl", true)).toEqual([0, 1]);
    expect(computeSpreadPageIndices(5, 2, "rtl", true)).toEqual([2, 3]);
    expect(computeSpreadPageIndices(5, 4, "rtl", true)).toEqual([4]);

    expect(computeSpreadSlots(4, 0, "rtl", true)).toEqual([
      { pageIndex: 0, spreadSide: "right" },
      { pageIndex: 1, spreadSide: "left" },
    ]);
    expect(computeSpreadSlots(4, 0, "ltr", true)).toEqual([
      { pageIndex: 0, spreadSide: "left" },
      { pageIndex: 1, spreadSide: "right" },
    ]);

    expect(computeSpreadPageIndices(4, 2, "ltr", false)).toEqual([2]);
    expect(computeSpreadPageIndices(4, 2, "vertical-scroll", true)).toEqual([
      0, 1, 2, 3,
    ]);
    expect(computeSpreadPageIndices(0, 0, "rtl", true)).toEqual([]);
  });

  test("7. validateNormalizedBbox, computeOverlayCssRect, and clampZoomPercent enforce bounds", () => {
    expect(validateNormalizedBbox([0.1, 0.2, 0.3, 0.4])).toBe(true);
    expect(validateNormalizedBbox([0, 0, 1, 1])).toBe(true);
    expect(validateNormalizedBbox([-0.1, 0.2, 0.3, 0.4])).toBe(false);
    expect(validateNormalizedBbox([0.6, 0.2, 0.5, 0.4])).toBe(false);
    expect(validateNormalizedBbox([0.1, 0.2, 0, 0.4])).toBe(false);
    expect(validateNormalizedBbox([Number.NaN, 0.2, 0.2, 0.2])).toBe(false);

    expect(computeOverlayCssRect([0.12, 0.25, 0.5, 0.375])).toEqual({
      left: "12%",
      top: "25%",
      width: "50%",
      height: "37.5%",
    });
    expect(() => computeOverlayCssRect([0.8, 0.1, 0.3, 0.2])).toThrow(
      RangeError,
    );

    expect(clampZoomPercent(25)).toBe(50);
    expect(clampZoomPercent(125)).toBe(125);
    expect(clampZoomPercent(450)).toBe(300);
    expect(clampZoomPercent(Number.NaN)).toBe(100);
  });

  test("8. createPdfJsRenderAdapter lazily invokes pdfjs-dist loader and renders canvas dimensions", async () => {
    let loaderInvocations = 0;
    const renderedCanvases: HTMLCanvasElement[] = [];
    const mockPdfJs: PdfJsModuleLike = {
      GlobalWorkerOptions: { workerSrc: "" },
      getDocument: () => ({
        promise: Promise.resolve({
          numPages: 3,
          getPage: () =>
            Promise.resolve({
              getViewport: ({ scale }) => ({
                width: 400 * scale,
                height: 600 * scale,
              }),
              render: ({ canvas }) => {
                renderedCanvases.push(canvas);
                return { promise: Promise.resolve() };
              },
            }),
        }),
      }),
    };

    const adapter = createPdfJsRenderAdapter({
      workerSrc: "/assets/pdf.worker.mjs",
      loadPdfJs: () => {
        loaderInvocations += 1;
        return Promise.resolve(mockPdfJs);
      },
    });

    expect(loaderInvocations).toBe(0);
    const doc = await adapter.loadDocument(new Uint8Array([0x25, 0x50, 0x44]));
    expect(loaderInvocations).toBe(1);
    expect(mockPdfJs.GlobalWorkerOptions?.workerSrc).toBe(
      "/assets/pdf.worker.mjs",
    );
    expect(doc.pageCount).toBe(3);

    const mockCanvas = { width: 0, height: 0 } as unknown as HTMLCanvasElement;
    const result = await doc.renderPage(2, mockCanvas, 1.5);
    expect(result).toEqual({
      pageNumber: 2,
      width: 600,
      height: 900,
      scale: 1.5,
    });
    expect(renderedCanvases).toEqual([mockCanvas]);
    expect(mockCanvas.width).toBe(600);
    expect(mockCanvas.height).toBe(900);
    let rangeErr: unknown;
    try {
      await doc.renderPage(4, mockCanvas, 1);
    } catch (err) {
      rangeErr = err;
    }
    expect(rangeErr).toBeInstanceOf(RangeError);
  });

  test("9. Visual bookmark lifecycle and reader state actions work in createWorkbenchStore", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().setReaderCurrentPage(1);
    store.getState().setReaderZoomPercent(175);
    store.getState().setReaderDirection("ltr");
    store.getState().setReaderTwoPageSpread(true);

    expect(store.getState().readerCurrentPage).toBe(1);
    expect(store.getState().readerZoomPercent).toBe(175);
    expect(store.getState().readerDirection).toBe("ltr");
    expect(store.getState().readerTwoPageSpread).toBe(true);

    const bm = store.getState().addVisualBookmark({
      id: "bm-test-1",
      pageIndex: 1,
      label: "Key Evidence Panel",
    });
    expect(store.getState().readerBookmarks).toHaveLength(1);
    expect(bm.id).toBe("bm-test-1");

    store.getState().setReaderCurrentPage(0);
    expect(store.getState().readerCurrentPage).toBe(0);

    store.getState().jumpToVisualBookmark("bm-test-1");
    expect(store.getState().readerCurrentPage).toBe(1);

    store.getState().removeVisualBookmark("bm-test-1");
    expect(store.getState().readerBookmarks).toHaveLength(0);
  });

  test("10. MultimodalReader SSR renders toolbar, epistemic badges, overlays, RTL spread, and zh-CN labels", () => {
    const anchors: readonly ReaderVisualAnchor[] = DEMO_READER_ANCHORS;
    const enHtml = renderToStaticMarkup(
      <MultimodalReader
        locale="en"
        pages={DEMO_READER_PAGES}
        anchors={anchors}
        currentPage={0}
        zoomPercent={150}
        readingDirection="rtl"
        twoPageSpread={true}
        activeVisualAnchorId="demo-anchor-ocr-1"
      />,
    );

    expect(enHtml).toContain('role="toolbar"');
    expect(enHtml).toContain("150%");
    expect(enHtml).toContain("Two-Page Spread");
    expect(enHtml).toContain('aria-pressed="true"');
    expect(enHtml).toContain("flex-row-reverse");
    expect(enHtml).toContain('data-spread-side="right"');
    expect(enHtml).toContain('data-spread-side="left"');
    expect(enHtml).toContain('data-testid="kveria-visual-anchor-overlay"');
    expect(enHtml).toContain('data-epistemic="ocr-verbatim"');
    expect(enHtml).toContain("OCR Verbatim");
    expect(enHtml).toContain("left:54%;top:8%;width:38%;height:16%");

    const vlmHtml = renderToStaticMarkup(
      <MultimodalReader
        locale="en"
        pages={DEMO_READER_PAGES}
        anchors={anchors}
        currentPage={0}
        activeVisualAnchorId="demo-anchor-vlm-2"
      />,
    );
    expect(vlmHtml).toContain('data-epistemic="vlm-caption"');
    expect(vlmHtml).toContain("AI Visual Description (Inferred)");

    const zhHtml = renderToStaticMarkup(
      <MultimodalReader
        locale="zh-CN"
        pages={DEMO_READER_PAGES}
        anchors={anchors}
        currentPage={0}
        activeVisualAnchorId="demo-anchor-vlm-2"
      />,
    );
    expect(zhHtml).toContain("上一页");
    expect(zhHtml).toContain("双页模式");
    expect(zhHtml).toContain("AI 视觉描述（推断）");
  });

  test("11. WorkbenchShell integrates MultimodalReader on the reader tab without breaking notes/empty UX", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().setActiveTab("reader");

    const html = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(html).toContain("Quickstart Vault");
    expect(html).toContain('data-testid="kveria-topbar-tab-tab-reader"');
    expect(html).toContain('data-testid="kveria-multimodal-reader"');
    expect(html).toContain("OCR Verbatim");
  });

  test("12. Enforces default DEFLATE streaming ratio cap, ComicInfo.xml budget, duplicate-entry rejection, full RAR4/RAR5 magic, and collision-free bookmark IDs", async () => {
    // 1. Default DEFLATE ratio ceiling (>200x above 64KB exempt threshold) triggers DECOMPRESSION_BOMB even without explicit maxCompressionRatio
    const largeZeros = new Uint8Array(128 * 1024);
    const ratioBombZip = await buildZipArchive([
      { name: "bomb.png", data: largeZeros, method: 8 },
    ]);
    await expectArchiveErrorCode(
      parseCbzArchive(ratioBombZip),
      "DECOMPRESSION_BOMB",
    );

    // 2. ComicInfo.xml uncompressed size counts toward maxTotalUncompressedBytes
    const bigXml = TEXT_ENCODER.encode(
      `<ComicInfo><Summary>${"x".repeat(400)}</Summary></ComicInfo>`,
    );
    const tinyImg = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const xmlBudgetZip = await buildZipArchive([
      { name: "ComicInfo.xml", data: bigXml, method: 0 },
      { name: "p1.png", data: tinyImg, method: 0 },
    ]);
    await expectArchiveErrorCode(
      parseCbzArchive(xmlBudgetZip, { maxTotalUncompressedBytes: 300 }),
      "DECOMPRESSION_BOMB",
    );

    // 3. Duplicate entry names fail cleanly
    const dupZip = await buildZipArchive([
      { name: "p1.png", data: tinyImg, method: 0 },
      { name: "p1.png", data: tinyImg, method: 0 },
    ]);
    await expectArchiveErrorCode(parseCbzArchive(dupZip), "INVALID_ARCHIVE");

    // 4. RAR4 & RAR5 signatures map to UNSUPPORTED_CBR_NEEDS_PLUGIN; truncated 4-byte Rar! does not
    await expectArchiveErrorCode(
      parseCbzArchive(
        new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]),
      ),
      "UNSUPPORTED_CBR_NEEDS_PLUGIN",
    );
    await expectArchiveErrorCode(
      parseCbzArchive(
        new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x00, 0x00, 0x00]),
      ),
      "INVALID_ARCHIVE",
    );

    // 5. Removing and re-adding bookmarks never collides IDs
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    const b1 = store.getState().addVisualBookmark({ label: "First" });
    const b2 = store.getState().addVisualBookmark({ label: "Second" });
    store.getState().removeVisualBookmark(b1.id);
    const b3 = store.getState().addVisualBookmark({ label: "Third" });
    expect(b3.id).not.toBe(b1.id);
    expect(b3.id).not.toBe(b2.id);
    expect(store.getState().readerBookmarks.map((b) => b.id)).toEqual([
      b2.id,
      b3.id,
    ]);
  });
});
