/**
 * Native vector PDF Ink export merger using PDF 1.7 Incremental Updates.
 *
 * Separate from `export-pdf.ts` (which generates a canvas-only PDF snapshot).
 * Preserves the original source PDF bytes verbatim and appends overlay content
 * streams containing vector Ink outline polygons and `/ExtGState` opacity
 * entries. Supports delegating complex/encrypted/XRef-stream PDFs to an
 * optional {@link CanvasPdfMergePluginAdapter}.
 */
import {
  computePdfBackdropPageRects,
  readCanvasPdfBackdropConfig,
  resolveStrokePdfPage,
  type CanvasPdfPageRect,
} from "./pdf-backdrop.ts";
import { computePersistedStrokeOutline } from "./stroke-outline.ts";
import {
  CanvasDocumentError,
  type CanvasDocument,
  type CanvasStroke,
} from "./types.ts";

/** Request passed to an optional PDF merge plugin adapter. */
export interface CanvasPdfInkMergeRequest {
  readonly sourcePdf: Uint8Array;
  readonly document: CanvasDocument;
  readonly includeHiddenLayers?: boolean;
}

/** Optional plugin boundary for heavy PDF manipulation (encrypted/compressed PDFs). */
export interface CanvasPdfMergePluginAdapter {
  mergeInkIntoPdf(request: CanvasPdfInkMergeRequest): Promise<Uint8Array>;
}

/** Options accepted by {@link mergeCanvasInkIntoPdf}. */
export interface CanvasPdfInkMergeOptions {
  /** Include strokes placed on hidden layers (defaults to `false`). */
  readonly includeHiddenLayers?: boolean;
  /** Optional plugin adapter invoked by {@link mergeCanvasInkIntoPdfWithPlugin}. */
  readonly pluginAdapter?: CanvasPdfMergePluginAdapter;
}

/** Output returned by {@link mergeCanvasInkIntoPdf}. */
export interface CanvasPdfInkMergeResult {
  /** Final PDF bytes with original bytes intact followed by incremental update. */
  readonly bytes: Uint8Array;
  /** Sorted 1-indexed page numbers that received at least one Ink overlay. */
  readonly annotatedPages: readonly number[];
  /** Total number of Ink strokes merged onto the source PDF. */
  readonly mergedStrokeCount: number;
  /** Non-fatal warnings recorded during merge. */
  readonly warnings: readonly string[];
}

interface ParsedPdfObject {
  readonly id: number;
  readonly dict: string;
}

interface ParsedPdfPage {
  readonly pageNumber: number;
  readonly objId: number;
  readonly dict: string;
  readonly mediaWidth: number;
  readonly mediaHeight: number;
  readonly contentRefs: readonly string[];
}

const latin1Encoder = new TextEncoder();

function decodeLatin1(bytes: Uint8Array): string {
  let out = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    out += String.fromCharCode(...slice);
  }
  return out;
}

function encodeAscii(text: string): Uint8Array {
  return latin1Encoder.encode(text);
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function fmtNum(value: number): string {
  if (!Number.isFinite(value)) {
    return "0";
  }
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function parseRgb(color: string): readonly [number, number, number] {
  const trimmed = color.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(trimmed);
  if (hex !== null) {
    const digits = hex[1] ?? "";
    const expand = (pair: string): number => {
      const parsed = Number.parseInt(pair, 16);
      return Number.isFinite(parsed) ? parsed / 255 : 0;
    };
    if (digits.length === 3 || digits.length === 4) {
      return [
        expand(`${digits[0] ?? "0"}${digits[0] ?? "0"}`),
        expand(`${digits[1] ?? "0"}${digits[1] ?? "0"}`),
        expand(`${digits[2] ?? "0"}${digits[2] ?? "0"}`),
      ];
    }
    if (digits.length === 6 || digits.length === 8) {
      return [
        expand(digits.slice(0, 2)),
        expand(digits.slice(2, 4)),
        expand(digits.slice(4, 6)),
      ];
    }
  }
  const rgb =
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.exec(
      trimmed,
    );
  if (rgb !== null) {
    const ch = (raw: string | undefined): number => {
      const v = Number(raw ?? "0");
      return Number.isFinite(v) ? Math.max(0, Math.min(1, v / 255)) : 0;
    };
    return [ch(rgb[1]), ch(rgb[2]), ch(rgb[3])];
  }
  return [0, 0, 0];
}

function isAsciiDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function isPdfWhitespace(code: number): boolean {
  return (
    code === 0x20 ||
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0d ||
    code === 0x0c ||
    code === 0x00
  );
}

function isPdfDelimiterOrWs(code: number): boolean {
  return (
    isPdfWhitespace(code) ||
    code === 0x2f || // /
    code === 0x3c || // <
    code === 0x3e || // >
    code === 0x5b || // [
    code === 0x5d || // ]
    code === 0x28 || // (
    code === 0x29 // )
  );
}

function parseIndirectObjects(pdfText: string): Map<number, ParsedPdfObject> {
  const map = new Map<number, ParsedPdfObject>();
  const len = pdfText.length;
  let searchFrom = 0;
  while (searchFrom < len) {
    const markerIdx = pdfText.indexOf("obj", searchFrom);
    if (markerIdx < 0) {
      break;
    }
    searchFrom = markerIdx + 3;
    // Require word boundary after "obj".
    if (
      markerIdx + 3 < len &&
      !isPdfDelimiterOrWs(pdfText.charCodeAt(markerIdx + 3))
    ) {
      continue;
    }
    // Walk backward across whitespace to parse generation "0", then whitespace, then object id digits.
    let cursor = markerIdx - 1;
    while (cursor >= 0 && isPdfWhitespace(pdfText.charCodeAt(cursor))) {
      cursor -= 1;
    }
    if (cursor < 0 || pdfText.charCodeAt(cursor) !== 0x30) {
      continue;
    }
    const genStart = cursor;
    cursor -= 1;
    if (genStart === 0 || !isPdfWhitespace(pdfText.charCodeAt(cursor))) {
      continue;
    }
    while (cursor >= 0 && isPdfWhitespace(pdfText.charCodeAt(cursor))) {
      cursor -= 1;
    }
    const idEnd = cursor + 1;
    while (cursor >= 0 && isAsciiDigit(pdfText.charCodeAt(cursor))) {
      cursor -= 1;
    }
    const idStart = cursor + 1;
    if (idStart >= idEnd) {
      continue;
    }
    if (idStart > 0 && !isPdfDelimiterOrWs(pdfText.charCodeAt(idStart - 1))) {
      continue;
    }
    const id = Number.parseInt(pdfText.slice(idStart, idEnd), 10);
    if (!Number.isFinite(id)) {
      continue;
    }
    const bodyStart = markerIdx + 3;
    const endIdx = pdfText.indexOf("endobj", bodyStart);
    if (endIdx < 0) {
      continue;
    }
    const body = pdfText.slice(bodyStart, endIdx);
    const streamIdx = body.indexOf("stream");
    const dictPart = (streamIdx >= 0 ? body.slice(0, streamIdx) : body).trim();
    map.set(id, { id, dict: dictPart });
    searchFrom = endIdx + 6;
  }
  return map;
}

function extractLastTrailerDict(pdfText: string): string | undefined {
  let searchEnd = pdfText.length;
  while (searchEnd > 0) {
    const idx = pdfText.lastIndexOf("trailer", searchEnd);
    if (idx < 0) {
      return undefined;
    }
    let cursor = idx + 7;
    while (
      cursor < pdfText.length &&
      isPdfWhitespace(pdfText.charCodeAt(cursor))
    ) {
      cursor += 1;
    }
    if (pdfText.startsWith("<<", cursor)) {
      const dictStart = cursor;
      let depth = 0;
      while (cursor + 1 < pdfText.length) {
        const pair = pdfText.slice(cursor, cursor + 2);
        if (pair === "<<") {
          depth += 1;
          cursor += 2;
          continue;
        }
        if (pair === ">>") {
          depth -= 1;
          cursor += 2;
          if (depth === 0) {
            return pdfText.slice(dictStart, cursor);
          }
          continue;
        }
        cursor += 1;
      }
    }
    searchEnd = idx - 1;
  }
  return undefined;
}

function parseMediaBox(
  dict: string,
): { readonly width: number; readonly height: number } | null {
  const match =
    /\/MediaBox\s*\[\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\]/.exec(
      dict,
    );
  if (match === null) {
    return null;
  }
  const x1 = Number.parseFloat(match[1] ?? "0");
  const y1 = Number.parseFloat(match[2] ?? "0");
  const x2 = Number.parseFloat(match[3] ?? "595");
  const y2 = Number.parseFloat(match[4] ?? "842");
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return { width, height };
}

function parseContentRefs(dict: string): string[] {
  const arrayMatch = /\/Contents\s*\[([^\]]*)\]/.exec(dict);
  if (arrayMatch !== null) {
    const refs: string[] = [];
    const inner = arrayMatch[1] ?? "";
    const refRegex = /(\d+\s+\d+\s+R)/g;
    let rm: RegExpExecArray | null;
    while ((rm = refRegex.exec(inner)) !== null) {
      if (rm[1] !== undefined) {
        refs.push(rm[1]);
      }
    }
    return refs;
  }
  const singleMatch = /\/Contents\s+(\d+\s+\d+\s+R)/.exec(dict);
  if (singleMatch !== null && singleMatch[1] !== undefined) {
    return [singleMatch[1]];
  }
  return [];
}

function collectPages(
  objects: ReadonlyMap<number, ParsedPdfObject>,
  pagesObjId: number,
  inheritedMediaBox: { readonly width: number; readonly height: number },
  out: ParsedPdfPage[],
  visited: Set<number>,
): void {
  if (visited.has(pagesObjId)) {
    return;
  }
  visited.add(pagesObjId);
  const obj = objects.get(pagesObjId);
  if (obj === undefined) {
    return;
  }
  const mediaBox = parseMediaBox(obj.dict) ?? inheritedMediaBox;
  const kidsMatch = /\/Kids\s*\[([^\]]*)\]/.exec(obj.dict);
  if (kidsMatch !== null) {
    const inner = kidsMatch[1] ?? "";
    const refRegex = /(\d+)\s+0\s+R/g;
    let km: RegExpExecArray | null;
    while ((km = refRegex.exec(inner)) !== null) {
      const childId = Number.parseInt(km[1] ?? "", 10);
      if (!Number.isFinite(childId)) {
        continue;
      }
      const child = objects.get(childId);
      if (child === undefined) {
        continue;
      }
      if (/\/Type\s*\/Pages\b/.test(child.dict)) {
        collectPages(objects, childId, mediaBox, out, visited);
      } else if (/\/Type\s*\/Page\b/.test(child.dict)) {
        const pageBox = parseMediaBox(child.dict) ?? mediaBox;
        out.push({
          pageNumber: out.length + 1,
          objId: childId,
          dict: child.dict,
          mediaWidth: pageBox.width,
          mediaHeight: pageBox.height,
          contentRefs: parseContentRefs(child.dict),
        });
      }
    }
    return;
  }
  if (/\/Type\s*\/Page\b/.test(obj.dict)) {
    out.push({
      pageNumber: out.length + 1,
      objId: pagesObjId,
      dict: obj.dict,
      mediaWidth: mediaBox.width,
      mediaHeight: mediaBox.height,
      contentRefs: parseContentRefs(obj.dict),
    });
  }
}

function updatePageDictWithOverlay(
  originalDict: string,
  contentRefs: readonly string[],
  overlayContentRef: string,
  extGStateEntries: readonly { readonly name: string; readonly ref: string }[],
): string {
  const newContentsArray = `/Contents [${[...contentRefs, overlayContentRef].join(" ")}]`;
  let next = originalDict;
  if (/\/Contents\s*\[[^\]]*\]/.test(next)) {
    next = next.replace(/\/Contents\s*\[[^\]]*\]/, newContentsArray);
  } else if (/\/Contents\s+\d+\s+\d+\s+R/.test(next)) {
    next = next.replace(/\/Contents\s+\d+\s+\d+\s+R/, newContentsArray);
  } else {
    const closeIdx = next.lastIndexOf(">>");
    next =
      closeIdx >= 0
        ? `${next.slice(0, closeIdx)} ${newContentsArray} >>`
        : `${next} ${newContentsArray}`;
  }

  if (extGStateEntries.length > 0) {
    const gsFragment = extGStateEntries
      .map((entry) => `/${entry.name} ${entry.ref}`)
      .join(" ");
    if (/\/ExtGState\s*<</.test(next)) {
      next = next.replace(/\/ExtGState\s*<</, `/ExtGState << ${gsFragment} `);
    } else if (/\/Resources\s*<</.test(next)) {
      next = next.replace(
        /\/Resources\s*<</,
        `/Resources << /ExtGState << ${gsFragment} >> `,
      );
    } else {
      const closeIdx = next.lastIndexOf(">>");
      const resFragment = `/Resources << /ExtGState << ${gsFragment} >> >>`;
      next =
        closeIdx >= 0
          ? `${next.slice(0, closeIdx)} ${resFragment} >>`
          : `${next} ${resFragment}`;
    }
  }
  return next;
}

/**
 * Deterministically merges Canvas vector Ink strokes onto a classic xref
 * PDF 1.4–1.7 document using a lossless PDF Incremental Update.
 *
 * Time complexity: `O(B + S * P)` for source size `B`, stroke count `S`, and
 * average points per stroke `P`. Space complexity: `O(B + S * P)`.
 *
 * @param sourcePdf Source PDF bytes (or ASCII/Latin-1 string).
 * @param document Canvas document carrying Ink strokes and optional `kveria.pdfBackdrop`.
 * @param options Merge options.
 * @returns Merged PDF bytes and annotation summary.
 * @throws {CanvasDocumentError} With `INVALID_IMPORT_DATA` when the source PDF is encrypted or uses unsupported xref streams.
 */
export function mergeCanvasInkIntoPdf(
  sourcePdf: Uint8Array | string,
  document: CanvasDocument,
  options: CanvasPdfInkMergeOptions = {},
): CanvasPdfInkMergeResult {
  const sourceBytes =
    typeof sourcePdf === "string" ? encodeAscii(sourcePdf) : sourcePdf;
  if (sourceBytes.length < 16) {
    throw new CanvasDocumentError(
      "INVALID_IMPORT_DATA",
      "Source PDF is empty or truncated.",
    );
  }
  const pdfText = decodeLatin1(sourceBytes);
  if (!pdfText.startsWith("%PDF-")) {
    throw new CanvasDocumentError(
      "INVALID_IMPORT_DATA",
      "Source bytes do not start with a valid %PDF- header.",
    );
  }
  if (/\/Encrypt\b/.test(pdfText)) {
    throw new CanvasDocumentError(
      "INVALID_IMPORT_DATA",
      "Encrypted PDFs require an optional PDF merge plugin adapter.",
    );
  }

  const startXrefMatch = /startxref\s+(\d+)\s*%%EOF\s*$/.exec(pdfText);
  if (startXrefMatch === null || startXrefMatch[1] === undefined) {
    throw new CanvasDocumentError(
      "INVALID_IMPORT_DATA",
      "Source PDF is missing a valid startxref trailer.",
    );
  }
  const prevStartXref = Number.parseInt(startXrefMatch[1], 10);
  if (!Number.isFinite(prevStartXref) || prevStartXref < 0) {
    throw new CanvasDocumentError(
      "INVALID_IMPORT_DATA",
      "Source PDF has an invalid startxref offset.",
    );
  }

  // Extract the latest trailer dictionary (supports PDFs with prior incremental updates).
  const lastTrailer = extractLastTrailerDict(pdfText);
  if (lastTrailer === undefined) {
    throw new CanvasDocumentError(
      "INVALID_IMPORT_DATA",
      "Source PDF uses cross-reference streams; supply a PDF merge plugin adapter.",
    );
  }
  const sizeMatch = /\/Size\s+(\d+)/.exec(lastTrailer);
  const rootMatch = /\/Root\s+(\d+)\s+0\s+R/.exec(lastTrailer);
  if (sizeMatch === null || rootMatch === null) {
    throw new CanvasDocumentError(
      "INVALID_IMPORT_DATA",
      "Source PDF trailer is missing /Size or /Root.",
    );
  }
  const originalSize = Number.parseInt(sizeMatch[1] ?? "0", 10);
  const rootObjId = Number.parseInt(rootMatch[1] ?? "0", 10);

  const objects = parseIndirectObjects(pdfText);
  const catalog = objects.get(rootObjId);
  const pagesRefMatch =
    catalog !== undefined ? /\/Pages\s+(\d+)\s+0\s+R/.exec(catalog.dict) : null;
  if (pagesRefMatch === null || pagesRefMatch[1] === undefined) {
    throw new CanvasDocumentError(
      "INVALID_IMPORT_DATA",
      "Source PDF catalog is missing /Pages reference.",
    );
  }
  const pagesObjId = Number.parseInt(pagesRefMatch[1], 10);
  const pages: ParsedPdfPage[] = [];
  collectPages(
    objects,
    pagesObjId,
    { width: 595, height: 842 },
    pages,
    new Set(),
  );
  if (pages.length === 0) {
    throw new CanvasDocumentError(
      "INVALID_IMPORT_DATA",
      "Source PDF contains no readable /Page objects.",
    );
  }

  const layerById = new Map(
    document.layers.map((layer) => [layer.id, layer] as const),
  );
  const backdrop = readCanvasPdfBackdropConfig(document.extensions);
  const backdropRects: readonly CanvasPdfPageRect[] =
    backdrop !== null
      ? computePdfBackdropPageRects(backdrop)
      : pages.map((page, index) => ({
          pageNumber: page.pageNumber,
          x: 0,
          y: index * (page.mediaHeight / 0.75 + 48),
          width: page.mediaWidth / 0.75,
          height: page.mediaHeight / 0.75,
        }));

  const warnings: string[] = [];
  const strokesByPage = new Map<
    number,
    { stroke: CanvasStroke; rect: CanvasPdfPageRect }[]
  >();
  const includeHidden = options.includeHiddenLayers === true;
  let mergedStrokeCount = 0;

  for (const stroke of document.strokes) {
    const layer = layerById.get(stroke.layerId);
    if (!includeHidden && layer?.visible === false) {
      continue;
    }
    const anchorPage = stroke.anchor?.resource?.visualAnchor?.pageOrEntry;
    let targetPageNumber: number | null = null;
    if (
      typeof anchorPage === "number" &&
      Number.isInteger(anchorPage) &&
      anchorPage >= 1 &&
      anchorPage <= pages.length
    ) {
      targetPageNumber = anchorPage;
    } else {
      const matched = resolveStrokePdfPage(stroke, backdropRects);
      if (matched !== null && matched.pageNumber <= pages.length) {
        targetPageNumber = matched.pageNumber;
      }
    }
    if (targetPageNumber === null) {
      warnings.push(
        `Skipped stroke "${stroke.id}" because it does not map to any PDF page.`,
      );
      continue;
    }
    const rect = backdropRects[targetPageNumber - 1] ?? backdropRects[0]!;
    const bucket = strokesByPage.get(targetPageNumber) ?? [];
    bucket.push({ stroke, rect });
    strokesByPage.set(targetPageNumber, bucket);
    mergedStrokeCount += 1;
  }

  const annotatedPages = [...strokesByPage.keys()].sort((a, b) => a - b);
  if (annotatedPages.length === 0) {
    return {
      bytes: new Uint8Array(sourceBytes),
      annotatedPages: [],
      mergedStrokeCount: 0,
      warnings,
    };
  }

  const newObjects: { readonly id: number; readonly body: string }[] = [];
  let nextObjId = originalSize;
  const allocateObjId = (): number => {
    const id = nextObjId;
    nextObjId += 1;
    return id;
  };

  for (const pageNumber of annotatedPages) {
    const page = pages[pageNumber - 1];
    const items = strokesByPage.get(pageNumber);
    if (page === undefined || items === undefined || items.length === 0) {
      continue;
    }
    const gsEntries: { readonly name: string; readonly ref: string }[] = [];
    const ops: string[] = ["q"];
    let gsCounter = 0;

    for (const { stroke, rect } of items) {
      const computed = computePersistedStrokeOutline(stroke);
      if (computed.outline.length === 0) {
        continue;
      }
      const scaleX = page.mediaWidth / Math.max(1, rect.width);
      const scaleY = page.mediaHeight / Math.max(1, rect.height);
      const toX = (x: number): number => (x - rect.x) * scaleX;
      const toY = (y: number): number =>
        page.mediaHeight - (y - rect.y) * scaleY;
      const layerOpacity = layerById.get(stroke.layerId)?.opacity ?? 1;
      const alpha = Math.max(0, Math.min(1, stroke.opacity * layerOpacity));
      if (alpha <= 0) {
        continue;
      }
      const [r, g, b] = parseRgb(stroke.color);
      ops.push("q");
      if (alpha < 0.999) {
        gsCounter += 1;
        const gsName = `GS${gsCounter}`;
        const gsId = allocateObjId();
        newObjects.push({
          id: gsId,
          body: `<< /Type /ExtGState /ca ${fmtNum(alpha)} /CA ${fmtNum(alpha)} >>`,
        });
        gsEntries.push({ name: gsName, ref: `${gsId} 0 R` });
        ops.push(`/${gsName} gs`);
      }
      ops.push(`${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} rg`);
      const first = computed.outline[0]!;
      const pathParts = [`${fmtNum(toX(first[0]))} ${fmtNum(toY(first[1]))} m`];
      for (let i = 1; i < computed.outline.length; i += 1) {
        const pt = computed.outline[i];
        if (pt !== undefined) {
          pathParts.push(`${fmtNum(toX(pt[0]))} ${fmtNum(toY(pt[1]))} l`);
        }
      }
      pathParts.push("h f");
      ops.push(pathParts.join(" "));
      ops.push("Q");
    }
    ops.push("Q");

    const streamContent = `${ops.join("\n")}\n`;
    const streamObjId = allocateObjId();
    newObjects.push({
      id: streamObjId,
      body: `<< /Length ${streamContent.length} >>\nstream\n${streamContent}endstream`,
    });

    const updatedDict = updatePageDictWithOverlay(
      page.dict,
      page.contentRefs,
      `${streamObjId} 0 R`,
      gsEntries,
    );
    newObjects.push({
      id: page.objId,
      body: updatedDict,
    });
  }

  // Assemble incremental update with exact byte offsets.
  const chunks: Uint8Array[] = [sourceBytes];
  let cursor = sourceBytes.length;
  const endsWithNewline =
    sourceBytes[sourceBytes.length - 1] === 0x0a ||
    sourceBytes[sourceBytes.length - 1] === 0x0d;
  if (!endsWithNewline) {
    const nl = encodeAscii("\n");
    chunks.push(nl);
    cursor += nl.length;
  }

  const offsetById = new Map<number, number>();
  for (const obj of newObjects) {
    offsetById.set(obj.id, cursor);
    const encoded = encodeAscii(`${obj.id} 0 obj\n${obj.body}\nendobj\n`);
    chunks.push(encoded);
    cursor += encoded.length;
  }

  const xrefStart = cursor;
  const sortedIds = [...offsetById.keys()].sort((a, b) => a - b);
  let xrefText = "xref\n";
  let idx = 0;
  while (idx < sortedIds.length) {
    const startId = sortedIds[idx]!;
    let endIdx = idx;
    while (
      endIdx + 1 < sortedIds.length &&
      sortedIds[endIdx + 1] === sortedIds[endIdx]! + 1
    ) {
      endIdx += 1;
    }
    const count = endIdx - idx + 1;
    xrefText += `${startId} ${count}\n`;
    for (let k = idx; k <= endIdx; k += 1) {
      const id = sortedIds[k]!;
      const offset = offsetById.get(id) ?? 0;
      xrefText += `${String(offset).padStart(10, "0")} 00000 n \n`;
    }
    idx = endIdx + 1;
  }

  const trailerText = `${xrefText}trailer\n<< /Size ${nextObjId} /Root ${rootObjId} 0 R /Prev ${prevStartXref} >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(encodeAscii(trailerText));

  return {
    bytes: concatBytes(chunks),
    annotatedPages,
    mergedStrokeCount,
    warnings,
  };
}

/**
 * Merges Canvas Ink annotations onto a source PDF, delegating to an optional
 * {@link CanvasPdfMergePluginAdapter} when supplied and falling back to the
 * built-in PDF 1.7 incremental update merger otherwise.
 *
 * @param sourcePdf Source PDF bytes.
 * @param document Canvas document carrying Ink strokes.
 * @param options Optional plugin adapter and layer options.
 * @returns Merged PDF bytes and annotation summary.
 */
export async function mergeCanvasInkIntoPdfWithPlugin(
  sourcePdf: Uint8Array,
  document: CanvasDocument,
  options: CanvasPdfInkMergeOptions = {},
): Promise<CanvasPdfInkMergeResult> {
  if (options.pluginAdapter !== undefined) {
    const mergedBytes = await options.pluginAdapter.mergeInkIntoPdf({
      sourcePdf,
      document,
      ...(options.includeHiddenLayers !== undefined
        ? { includeHiddenLayers: options.includeHiddenLayers }
        : {}),
    });
    return {
      bytes: mergedBytes,
      annotatedPages: [],
      mergedStrokeCount: document.strokes.length,
      warnings: [],
    };
  }
  return mergeCanvasInkIntoPdf(sourcePdf, document, options);
}
