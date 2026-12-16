import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  EbookParseError,
  EbookReader,
  isSafeEbookImageDataUrl,
  type EbookDocument,
  type EbookParseErrorCode,
} from "@kveria/reader";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  getEbookFormatFromFileName,
  isEbookFileName,
  parseEbookDocument,
} from "../../apps/desktop/electron/ebook-parser.ts";

const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

const TEXT_ENCODER = new TextEncoder();

const PNG_BYTES = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  ),
);
const PNG_BASE64 = Buffer.from(PNG_BYTES).toString("base64");

interface ZipFixtureEntry {
  readonly name: string;
  readonly data: Uint8Array;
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

function buildStoredZip(entries: readonly ZipFixtureEntry[]): Uint8Array {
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

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

const CHAPTER_ONE_XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter One</title><link rel="stylesheet" href="../styles/book.css"/></head>
<body>
  <h1>第一章 起点</h1>
  <p>Hello ebook 世界。</p>
  <ul><li>项目一</li><li>项目二</li></ul>
  <blockquote>引用文字</blockquote>
  <pre>line one
line two</pre>
  <table>
    <thead><tr><th>名称</th><th>数值</th></tr></thead>
    <tbody><tr><td>甲</td><td>1</td></tr></tbody>
  </table>
  <figure><img src="../images/pic.png" alt="插图"/></figure>
</body>
</html>`;

const CHAPTER_TWO_XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter Two</title></head>
<body>
  <h1>第二章 结尾</h1>
  <p>Second chapter 日本語のテキスト。</p>
  <figure><img src="../images/vector.svg" alt="Vector"/></figure>
</body>
</html>`;

const VECTOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">
<script>alert(1)</script>
<rect width="10" height="10" fill="red" onclick="alert(2)"/>
</svg>`;

function buildEpubFixture(
  options: {
    readonly version?: "2" | "3";
    readonly encryptionXml?: string;
    readonly rightsXml?: string;
    readonly emptySpine?: boolean;
  } = {},
): Uint8Array {
  const version = options.version ?? "3";
  const manifestItems = [
    `<item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>`,
    `<item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>`,
    `<item id="css" href="styles/book.css" media-type="text/css"/>`,
    `<item id="pic" href="images/pic.png" media-type="image/png"/>`,
    `<item id="svg" href="images/vector.svg" media-type="image/svg+xml"/>`,
    version === "3"
      ? `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`
      : `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
  ].join("\n    ");
  const spineItems = options.emptySpine
    ? ""
    : `<itemref idref="ch1"/><itemref idref="ch2"/>`;
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="${version === "3" ? "3.0" : "2.0"}" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:test-book-1</dc:identifier>
    <dc:title>测试之书</dc:title>
    <dc:creator>Author One</dc:creator>
    <dc:creator>Author Two</dc:creator>
    <dc:language>zh-CN</dc:language>
    <dc:publisher>Kveria Press</dc:publisher>
    <dc:description>A &lt;safe&gt; &amp; test description.</dc:description>
  </metadata>
  <manifest>
    ${manifestItems}
  </manifest>
  <spine${version === "2" ? ' toc="ncx"' : ""}>
    ${spineItems}
  </spine>
</package>`;
  const nav = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Navigation</title></head>
<body>
  <nav epub:type="toc">
    <ol>
      <li><a href="text/ch1.xhtml">第一章</a>
        <ol><li><a href="text/ch1.xhtml#start">第一节</a></li></ol>
      </li>
      <li><a href="text/ch2.xhtml">第二章</a></li>
    </ol>
  </nav>
</body>
</html>`;
  const ncx = `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:test-book-1"/></head>
  <docTitle><text>测试之书</text></docTitle>
  <navMap>
    <navPoint id="navPoint-1" playOrder="1">
      <navLabel><text>第一章</text></navLabel>
      <content src="text/ch1.xhtml"/>
    </navPoint>
    <navPoint id="navPoint-2" playOrder="2">
      <navLabel><text>第二章</text></navLabel>
      <content src="text/ch2.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`;
  const entries: ZipFixtureEntry[] = [
    {
      name: "mimetype",
      data: TEXT_ENCODER.encode("application/epub+zip"),
    },
    {
      name: "META-INF/container.xml",
      data: TEXT_ENCODER.encode(CONTAINER_XML),
    },
    { name: "OEBPS/content.opf", data: TEXT_ENCODER.encode(opf) },
    {
      name: "OEBPS/text/ch1.xhtml",
      data: TEXT_ENCODER.encode(CHAPTER_ONE_XHTML),
    },
    {
      name: "OEBPS/text/ch2.xhtml",
      data: TEXT_ENCODER.encode(CHAPTER_TWO_XHTML),
    },
    {
      name: "OEBPS/styles/book.css",
      data: TEXT_ENCODER.encode("body { font-family: serif; }"),
    },
    { name: "OEBPS/images/pic.png", data: PNG_BYTES },
    { name: "OEBPS/images/vector.svg", data: TEXT_ENCODER.encode(VECTOR_SVG) },
  ];
  if (version === "3") {
    entries.push({
      name: "OEBPS/nav.xhtml",
      data: TEXT_ENCODER.encode(nav),
    });
  } else {
    entries.push({ name: "OEBPS/toc.ncx", data: TEXT_ENCODER.encode(ncx) });
  }
  if (options.encryptionXml !== undefined) {
    entries.push({
      name: "META-INF/encryption.xml",
      data: TEXT_ENCODER.encode(options.encryptionXml),
    });
  }
  if (options.rightsXml !== undefined) {
    entries.push({
      name: "META-INF/rights.xml",
      data: TEXT_ENCODER.encode(options.rightsXml),
    });
  }
  return buildStoredZip(entries);
}

function buildMobi6Fixture(
  options: {
    readonly title?: string;
    readonly html?: string;
    readonly encryption?: number;
  } = {},
): Uint8Array {
  const title = options.title ?? "MOBI Fixture Book";
  const html =
    options.html ??
    `<html><body><h1>Chapter One</h1><p>Hello from MOBI 世界。</p><mbp:pagebreak/><h2>Chapter Two</h2><p>Second MOBI chapter.</p></body></html>`;
  const textBytes = TEXT_ENCODER.encode(html);
  const titleBytes = TEXT_ENCODER.encode(title);

  const exthRecords: Uint8Array[] = [];
  const encoder = TEXT_ENCODER;
  const makeExthRecord = (type: number, value: string): Uint8Array => {
    const valueBytes = encoder.encode(value);
    const record = new Uint8Array(8 + valueBytes.byteLength);
    const view = new DataView(record.buffer);
    view.setUint32(0, type, false);
    view.setUint32(4, 8 + valueBytes.byteLength, false);
    record.set(valueBytes, 8);
    return record;
  };
  exthRecords.push(makeExthRecord(100, "MOBI Author"));
  exthRecords.push(makeExthRecord(524, "en"));
  let exthBodyLength = 0;
  for (const rec of exthRecords) {
    exthBodyLength += rec.byteLength;
  }
  const exth = new Uint8Array(12 + exthBodyLength);
  exth.set(TEXT_ENCODER.encode("EXTH"), 0);
  const exthView = new DataView(exth.buffer);
  exthView.setUint32(4, exth.byteLength, false);
  exthView.setUint32(8, exthRecords.length, false);
  let exthCursor = 12;
  for (const rec of exthRecords) {
    exth.set(rec, exthCursor);
    exthCursor += rec.byteLength;
  }

  const titleOffset = 248 + exth.byteLength;
  const record0 = new Uint8Array(titleOffset + titleBytes.byteLength);
  const r0 = new DataView(record0.buffer);
  r0.setUint16(0, 1, false);
  r0.setUint32(4, textBytes.byteLength, false);
  r0.setUint16(8, 1, false);
  r0.setUint16(10, 4096, false);
  r0.setUint16(12, options.encryption ?? 0, false);
  record0.set(TEXT_ENCODER.encode("MOBI"), 16);
  r0.setUint32(20, 232, false);
  r0.setUint32(24, 2, false);
  r0.setUint32(28, 65001, false);
  r0.setUint32(32, 12345, false);
  r0.setUint32(36, 6, false);
  r0.setUint32(84, titleOffset, false);
  r0.setUint32(88, titleBytes.byteLength, false);
  record0[94] = 0;
  record0[95] = 9;
  r0.setUint32(108, 2, false);
  r0.setUint32(112, 0, false);
  r0.setUint32(116, 0, false);
  r0.setUint32(128, 64, false);
  r0.setUint32(240, 0, false);
  r0.setUint32(244, 0xffffffff, false);
  record0.set(exth, 248);
  record0.set(titleBytes, titleOffset);

  const record0Offset = 78 + 2 * 8;
  const record1Offset = record0Offset + record0.byteLength;
  const file = new Uint8Array(record1Offset + textBytes.byteLength);
  file.set(TEXT_ENCODER.encode("BOOK"), 60);
  file.set(TEXT_ENCODER.encode("MOBI"), 64);
  const fileView = new DataView(file.buffer);
  fileView.setUint16(76, 2, false);
  fileView.setUint32(78, record0Offset, false);
  fileView.setUint32(86, record1Offset, false);
  file.set(record0, record0Offset);
  file.set(textBytes, record1Offset);
  return file;
}

async function expectEbookError(
  promise: Promise<unknown>,
  code: EbookParseErrorCode,
): Promise<EbookParseError> {
  try {
    await promise;
    expect.unreachable(`Expected EbookParseError(${code})`);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(EbookParseError);
    const typed = error as EbookParseError;
    expect(typed.code).toBe(code);
    return typed;
  }
}

const SAMPLE_BOOK: EbookDocument = {
  format: "epub",
  metadata: {
    title: "Sample Book",
    authors: ["Ada Lovelace", "Li Wei"],
    language: "zh-CN",
    publisher: "Kveria Press",
    description: "Line one\nLine two",
  },
  chapters: [
    {
      id: "chapter-0",
      title: "Chapter One",
      blocks: [
        { id: "h1", kind: "heading", depth: 1, text: "Chapter One" },
        {
          id: "p1",
          kind: "paragraph",
          text: "Hello <script>alert(1)</script> world.",
        },
        { id: "li1", kind: "list-item", depth: 0, text: "• Item A" },
        { id: "li2", kind: "list-item", depth: 1, text: "• Item B" },
        { id: "q1", kind: "blockquote", text: "Quoted wisdom" },
        { id: "c1", kind: "code", text: "const a = 1;\nconsole.log(a);" },
        {
          id: "img1",
          kind: "image",
          image: {
            src: `data:image/png;base64,${PNG_BASE64}`,
            alt: "Diagram",
            width: 16,
            height: 16,
          },
        },
        {
          id: "tbl1",
          kind: "table",
          table: {
            rows: [
              {
                cells: [
                  { text: "Name", header: true },
                  { text: "Value", header: true },
                ],
              },
              { cells: [{ text: "Alpha" }, { text: "1" }] },
            ],
          },
        },
        { id: "sep1", kind: "separator" },
      ],
    },
    {
      id: "chapter-1",
      title: "Chapter Two",
      blocks: [
        { id: "h2", kind: "heading", depth: 1, text: "Chapter Two" },
        { id: "p2", kind: "paragraph", text: "Second chapter body." },
        {
          id: "badimg",
          kind: "image",
          image: { src: "javascript:alert(1)" },
        },
        {
          id: "svgimg",
          kind: "image",
          image: {
            src: "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Crect%2F%3E%3C%2Fsvg%3E",
          },
        },
      ],
    },
  ],
  toc: [
    {
      id: "toc-0",
      label: "Chapter One",
      href: "text/ch1.xhtml",
      chapterIndex: 0,
      children: [
        {
          id: "toc-1",
          label: "Section 1.1",
          href: "text/ch1.xhtml#start",
          chapterIndex: 0,
        },
      ],
    },
    {
      id: "toc-2",
      label: "Chapter Two",
      href: "text/ch2.xhtml",
      chapterIndex: 1,
    },
  ],
  tocFlat: [
    { id: "toc-0", label: "Chapter One", chapterIndex: 0, depth: 0 },
    { id: "toc-1", label: "Section 1.1", chapterIndex: 0, depth: 1 },
    { id: "toc-2", label: "Chapter Two", chapterIndex: 1, depth: 0 },
  ],
};

describe("Ebook parser (EPUB / MOBI / AZW3)", () => {
  test("1. parses EPUB 3 metadata, nested TOC, structured blocks, images, and sanitized SVG", async () => {
    const bytes = buildEpubFixture({ version: "3" });
    const book = await parseEbookDocument(bytes, { fileName: "sample.epub" });

    expect(book.format).toBe("epub");
    expect(book.metadata).toMatchObject({
      title: "测试之书",
      authors: ["Author One", "Author Two"],
      language: "zh-CN",
      publisher: "Kveria Press",
      description: "A <safe> & test description.",
    });
    expect(book.chapters).toHaveLength(2);
    expect(book.chapters[0]?.title).toBe("第一章 起点");
    expect(book.chapters[1]?.title).toBe("第二章 结尾");
    expect(book.toc).toHaveLength(2);
    expect(book.toc[0]?.children).toHaveLength(1);
    expect(
      book.tocFlat.map((entry) => [
        entry.label,
        entry.chapterIndex,
        entry.depth,
      ]),
    ).toEqual([
      ["第一章", 0, 0],
      ["第一节", 0, 1],
      ["第二章", 1, 0],
    ]);

    const firstBlocks = book.chapters[0]?.blocks ?? [];
    const kinds = new Set(firstBlocks.map((block) => block.kind));
    expect(kinds).toContain("heading");
    expect(kinds).toContain("paragraph");
    expect(kinds).toContain("list-item");
    expect(kinds).toContain("blockquote");
    expect(kinds).toContain("code");
    expect(kinds).toContain("table");
    expect(kinds).toContain("image");

    const text = firstBlocks
      .filter((block) => block.text !== undefined)
      .map((block) => block.text)
      .join("\n");
    expect(text).toContain("Hello ebook 世界。");
    expect(text).toContain("项目一");
    expect(text).toContain("引用文字");
    expect(text).toContain("line one\nline two");

    const table = firstBlocks.find((block) => block.kind === "table");
    expect(table?.table?.rows.length).toBeGreaterThanOrEqual(2);
    expect(
      table?.table?.rows.flatMap((row) => row.cells.map((cell) => cell.text)),
    ).toContain("名称");

    const images = book.chapters
      .flatMap((chapter) => chapter.blocks)
      .filter((block) => block.kind === "image");
    const pngImage = images.find((block) =>
      block.image?.src.startsWith("data:image/png;base64,"),
    );
    expect(pngImage?.image?.src.startsWith("data:image/png;base64,")).toBe(
      true,
    );
    expect(pngImage?.image?.alt).toBe("插图");
    expect(isSafeEbookImageDataUrl(pngImage!.image!.src)).toBe(true);
    const svgImage = images.find((block) =>
      block.image?.src.startsWith("data:image/svg+xml;charset=utf-8,"),
    );
    expect(svgImage).toBeDefined();
    {
      const decoded = decodeURIComponent(
        svgImage!.image!.src.slice("data:image/svg+xml;charset=utf-8,".length),
      );
      expect(decoded).not.toContain("<script");
      expect(decoded).not.toContain("onclick");
      expect(decoded).toContain("<rect");
    }
  });

  test("2. parses EPUB 2 NCX table of contents and allows font-only obfuscation manifests", async () => {
    const bytes = buildEpubFixture({
      version: "2",
      encryptionXml: `<?xml version="1.0"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/>
    <enc:CipherData><enc:CipherReference URI="OEBPS/fonts/sample.otf"/></enc:CipherData>
  </enc:EncryptedData>
</encryption>`,
    });
    const book = await parseEbookDocument(bytes, { fileName: "epub2.epub" });
    expect(book.metadata.title).toBe("测试之书");
    expect(book.chapters).toHaveLength(2);
    expect(
      book.tocFlat.map((entry) => [entry.label, entry.chapterIndex]),
    ).toEqual([
      ["第一章", 0],
      ["第二章", 1],
    ]);
  });

  test("3. parses minimal MOBI6 fixture with metadata, pagebreak chapters, CJK text, and format aliases", async () => {
    const bytes = buildMobi6Fixture();
    expect(isEbookFileName("novel.mobi")).toBe(true);
    expect(isEbookFileName("novel.azw3")).toBe(true);
    expect(isEbookFileName("novel.epub")).toBe(true);
    expect(getEbookFormatFromFileName("novel.azw")).toBe("azw");
    expect(isEbookFileName("novel.txt")).toBe(false);

    const book = await parseEbookDocument(bytes, { fileName: "novel.mobi" });
    expect(book.format).toBe("mobi");
    expect(book.metadata.title).toBe("MOBI Fixture Book");
    expect(book.metadata.authors).toEqual(["MOBI Author"]);
    expect(book.metadata.language).toBe("en");
    expect(book.chapters).toHaveLength(2);
    expect(book.chapters[0]?.title).toBe("Chapter One");
    expect(book.chapters[1]?.title).toBe("Chapter Two");
    const text = book.chapters
      .flatMap((chapter) => chapter.blocks)
      .map((block) => block.text ?? "")
      .join("\n");
    expect(text).toContain("Hello from MOBI 世界。");
    expect(text).toContain("Second MOBI chapter.");

    const azw3Book = await parseEbookDocument(bytes, {
      fileName: "novel.azw3",
    });
    expect(azw3Book.format).toBe("azw3");
  });

  test("4. fails closed with typed errors for DRM, corruption, unsupported, empty, and limit violations", async () => {
    const aesDrmEpub = buildEpubFixture({
      encryptionXml: `<?xml version="1.0"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
    <enc:CipherData><enc:CipherReference URI="OEBPS/text/ch1.xhtml"/></enc:CipherData>
  </enc:EncryptedData>
</encryption>`,
    });
    const drmError = await expectEbookError(
      parseEbookDocument(aesDrmEpub, { fileName: "drm.epub" }),
      "ENCRYPTED_DRM",
    );
    expect(drmError.message).toContain("DRM");

    const rightsEpub = buildEpubFixture({
      rightsXml: "<rights><license token='x'/></rights>",
    });
    await expectEbookError(
      parseEbookDocument(rightsEpub, { fileName: "rights.epub" }),
      "ENCRYPTED_DRM",
    );

    await expectEbookError(
      parseEbookDocument(buildMobi6Fixture({ encryption: 2 }), {
        fileName: "drm.mobi",
      }),
      "ENCRYPTED_DRM",
    );

    await expectEbookError(
      parseEbookDocument(TEXT_ENCODER.encode("PK\u0003\u0004broken"), {
        fileName: "broken.epub",
      }),
      "CORRUPT_FILE",
    );
    await expectEbookError(
      parseEbookDocument(TEXT_ENCODER.encode("not a mobi file at all"), {
        fileName: "broken.azw3",
      }),
      "CORRUPT_FILE",
    );
    await expectEbookError(
      parseEbookDocument(TEXT_ENCODER.encode("plain text"), {
        fileName: "book.txt",
      }),
      "UNSUPPORTED_FORMAT",
    );
    await expectEbookError(
      parseEbookDocument(TEXT_ENCODER.encode("not a zip"), {
        fileName: "book.epub",
      }),
      "CORRUPT_FILE",
    );
    await expectEbookError(
      parseEbookDocument(buildEpubFixture({ emptySpine: true }), {
        fileName: "empty.epub",
      }),
      "EMPTY_BOOK",
    );

    const validEpub = buildEpubFixture();
    await expectEbookError(
      parseEbookDocument(validEpub, {
        fileName: "big.epub",
        maxInputBytes: 16,
      }),
      "OVERSIZED_INPUT",
    );
    await expectEbookError(
      parseEbookDocument(validEpub, {
        fileName: "chapters.epub",
        maxChapters: 1,
      }),
      "LIMIT_EXCEEDED",
    );
    await expectEbookError(
      parseEbookDocument(validEpub, { fileName: "blocks.epub", maxBlocks: 2 }),
      "LIMIT_EXCEEDED",
    );
    await expectEbookError(
      parseEbookDocument(validEpub, { fileName: "text.epub", maxTextChars: 5 }),
      "LIMIT_EXCEEDED",
    );
    await expectEbookError(
      parseEbookDocument(validEpub, { fileName: "images.epub", maxImages: 0 }),
      "LIMIT_EXCEEDED",
    );
    await expectEbookError(
      parseEbookDocument(validEpub, {
        fileName: "image-size.epub",
        maxImageBytes: 8,
      }),
      "LIMIT_EXCEEDED",
    );
    await expectEbookError(
      parseEbookDocument(validEpub, { fileName: "toc.epub", maxTocEntries: 1 }),
      "LIMIT_EXCEEDED",
    );
    await expectEbookError(
      parseEbookDocument(validEpub, {
        fileName: "entries.epub",
        maxZipEntries: 2,
      }),
      "LIMIT_EXCEEDED",
    );
    await expectEbookError(
      parseEbookDocument(buildMobi6Fixture(), {
        fileName: "mobi.azw3",
        maxChapters: 1,
      }),
      "LIMIT_EXCEEDED",
    );
  });
});

describe("EbookReader UI and store integration", () => {
  test("1. EbookReader SSR renders metadata, TOC, structured blocks, safe images, and escapes untrusted text", () => {
    const html = renderToStaticMarkup(
      <EbookReader locale="en" book={SAMPLE_BOOK} chapterIndex={0} />,
    );
    expect(html).toContain('data-testid="kveria-ebook-reader"');
    expect(html).toContain('data-format="epub"');
    expect(html).toContain('data-testid="kveria-ebook-title"');
    expect(html).toContain("Sample Book");
    expect(html).toContain("Ada Lovelace, Li Wei");
    expect(html).toContain("Kveria Press");
    expect(html).toContain('data-testid="kveria-ebook-toc"');
    expect(html).toContain("Chapter One");
    expect(html).toContain("Section 1.1");
    expect(html).toContain("Chapter Two");
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('data-testid="kveria-ebook-heading"');
    expect(html).toContain('data-testid="kveria-ebook-paragraph"');
    expect(html).toContain('data-testid="kveria-ebook-list-item"');
    expect(html).toContain('data-testid="kveria-ebook-blockquote"');
    expect(html).toContain('data-testid="kveria-ebook-code-block"');
    expect(html).toContain('data-testid="kveria-ebook-table"');
    expect(html).toContain('data-testid="kveria-ebook-image"');
    expect(html).toContain(`data:image/png;base64,${PNG_BASE64}`);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("javascript:alert(1)");
    expect(html).not.toContain("<style");
    expect(html).toContain("Previous Chapter");
    expect(html).toContain("Next Chapter");
    expect(html).toContain('tabindex="0"');
  });

  test("2. EbookReader SSR supports chapter selection, zh-CN localization, safe SVG images, and empty/error states", () => {
    const secondHtml = renderToStaticMarkup(
      <EbookReader locale="zh-CN" book={SAMPLE_BOOK} chapterIndex={1} />,
    );
    expect(secondHtml).toContain("上一章");
    expect(secondHtml).toContain("下一章");
    expect(secondHtml).toContain("书籍信息");
    expect(secondHtml).toContain("目录");
    expect(secondHtml).toContain("Second chapter body.");
    expect(secondHtml).toContain(
      "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns",
    );
    expect(secondHtml).not.toContain("javascript:alert(1)");
    expect(secondHtml).toContain('data-testid="kveria-ebook-next-chapter"');

    const errorHtml = renderToStaticMarkup(
      <EbookReader
        locale="en"
        book={null}
        errorMessage="This ebook is encrypted or DRM-protected and cannot be opened."
      />,
    );
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain('data-testid="kveria-ebook-error"');
    expect(errorHtml).toContain("DRM-protected");

    const emptyHtml = renderToStaticMarkup(
      <EbookReader locale="en" book={null} />,
    );
    expect(emptyHtml).toContain('data-testid="kveria-ebook-empty"');
    expect(emptyHtml).toContain("No readable chapters");
  });

  test("3. isSafeEbookImageDataUrl accepts bounded raster and sanitized SVG data URLs only", () => {
    expect(isSafeEbookImageDataUrl(`data:image/png;base64,${PNG_BASE64}`)).toBe(
      true,
    );
    expect(
      isSafeEbookImageDataUrl(
        "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Crect%2F%3E%3C%2Fsvg%3E",
      ),
    ).toBe(true);
    expect(isSafeEbookImageDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(
      false,
    );
    expect(isSafeEbookImageDataUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeEbookImageDataUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeEbookImageDataUrl("blob:https://example.test/1")).toBe(false);
    expect(isSafeEbookImageDataUrl("data:image/png;base64,***")).toBe(false);
  });

  test("4. store keeps readerBook state, clamps chapter navigation, clears on non-book media, and localizes parser errors", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    (globalThis as { window?: unknown }).window = {
      kveria: {
        readVisualDocument: async (request: { readonly docId?: string }) => {
          if (request.docId === "doc:book") {
            return Promise.resolve({
              vaultId: "quickstart-vault",
              docId: "doc:book",
              sourceRefId: "visual-media",
              relativePath: "media/book.epub",
              filePath: "/virtual/media/book.epub",
              title: "book",
              mediaKind: "ebook",
              annotations: [],
              sidecar: {
                schemaVersion: 1,
                docId: "doc:book",
                annotations: [],
              },
              pages: [],
              book: SAMPLE_BOOK,
            });
          }
          if (request.docId === "doc:drm") {
            return Promise.resolve({
              vaultId: "quickstart-vault",
              docId: "doc:drm",
              sourceRefId: "visual-media",
              relativePath: "media/drm.epub",
              filePath: "/virtual/media/drm.epub",
              title: "drm",
              mediaKind: "ebook",
              annotations: [],
              sidecar: {
                schemaVersion: 1,
                docId: "doc:drm",
                annotations: [],
              },
              pages: [],
              errorMessage: "Encrypted EPUB DRM is not supported.",
              ebookErrorCode: "ENCRYPTED_DRM",
            });
          }
          return Promise.resolve({
            vaultId: "quickstart-vault",
            docId: "doc:image",
            sourceRefId: "visual-media",
            relativePath: "media/scan.png",
            filePath: "/virtual/media/scan.png",
            title: "scan",
            mediaKind: "image",
            annotations: [],
            sidecar: {
              schemaVersion: 1,
              docId: "doc:image",
              annotations: [],
            },
            pages: [
              {
                pageIndex: 0,
                label: "scan.png",
                mimeType: "image/png",
                src: "kveria-media://quickstart-vault/media/scan.png",
              },
            ],
          });
        },
      },
    };

    expect(
      await store.getState().openReaderVisualDocument({ docId: "doc:book" }),
    ).toBe(true);
    expect(store.getState().activeTabId).toBe("reader");
    expect(store.getState().readerBook).toEqual(SAMPLE_BOOK);
    expect(store.getState().readerBookChapterIndex).toBe(0);
    expect(store.getState().readerEbookErrorCode).toBeNull();
    expect(store.getState().readerErrorMessage).toBeNull();

    store.getState().setReaderBookChapterIndex(1);
    expect(store.getState().readerBookChapterIndex).toBe(1);
    store.getState().setReaderBookChapterIndex(99);
    expect(store.getState().readerBookChapterIndex).toBe(1);
    store.getState().setReaderBookChapterIndex(-5);
    expect(store.getState().readerBookChapterIndex).toBe(0);
    store.getState().setReaderBookChapterIndex(1);

    const bookHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(bookHtml).toContain('data-testid="kveria-ebook-reader"');
    expect(bookHtml).toContain("Second chapter body.");
    expect(bookHtml).not.toContain('data-testid="kveria-multimodal-reader"');

    expect(
      await store.getState().openReaderVisualDocument({ docId: "doc:image" }),
    ).toBe(true);
    expect(store.getState().readerBook).toBeNull();
    expect(store.getState().readerBookChapterIndex).toBe(0);
    expect(store.getState().readerEbookErrorCode).toBeNull();
    expect(store.getState().readerPages).toHaveLength(1);

    expect(
      await store.getState().openReaderVisualDocument({ docId: "doc:drm" }),
    ).toBe(true);
    expect(store.getState().readerBook).toBeNull();
    expect(store.getState().readerEbookErrorCode).toBe("ENCRYPTED_DRM");
    expect(store.getState().readerErrorMessage).toContain("DRM-protected");
    const errorHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(errorHtml).toContain('data-testid="kveria-ebook-reader"');
    expect(errorHtml).toContain('data-testid="kveria-ebook-error"');
    expect(errorHtml).toContain("DRM-protected");

    store.getState().selectLocale("zh-CN");
    expect(
      await store.getState().openReaderVisualDocument({ docId: "doc:drm" }),
    ).toBe(true);
    expect(store.getState().readerErrorMessage).toContain("DRM 保护");
    const localizedHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(localizedHtml).toContain("此电子书已加密或受 DRM 保护，无法打开。");
  });
});
