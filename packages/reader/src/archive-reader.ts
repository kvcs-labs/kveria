import {
  parseSanitizedComicInfoXml,
  sanitizeReaderSvg,
  svgToSafeDataUrl,
} from "./media-sanitizer.ts";
import {
  ReaderArchiveError,
  type ComicInfoMetadata,
  type ParsedComicArchive,
  type ReaderPageItem,
} from "./types.ts";

/** Default maximum ZIP directory entry count allowed per CBZ archive. */
export const DEFAULT_MAX_ARCHIVE_ENTRIES = 2048;

/** Default maximum cumulative uncompressed payload allowed per CBZ archive (250 MB). */
export const DEFAULT_MAX_UNCOMPRESSED_BYTES = 250 * 1024 * 1024;

/** Maximum raw CBZ archive input byte size accepted by host read paths (256 MiB). */
export const MAX_CBZ_INPUT_BYTES = 256 * 1024 * 1024;

/** Default maximum DEFLATE expansion ratio applied above small-entry threshold. */
export const DEFAULT_MAX_COMPRESSION_RATIO = 200;

const SMALL_ENTRY_RATIO_EXEMPT_BYTES = 64 * 1024;

const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CD_SIGNATURE = 0x02014b50;
const ZIP_LOCAL_SIGNATURE = 0x04034b50;
const ZIP_METHOD_STORED = 0;
const ZIP_METHOD_DEFLATE = 8;

const TEXT_DECODER = new TextDecoder("utf-8", { fatal: false });

const IMAGE_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
};

/** Options controlling security bounds when parsing a CBZ archive. */
export interface ParseCbzOptions {
  readonly maxEntries?: number;
  readonly maxTotalUncompressedBytes?: number;
  readonly maxCompressionRatio?: number;
}

interface CentralDirectoryEntry {
  readonly entryPath: string;
  readonly compressionMethod: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
  readonly isEncrypted: boolean;
}

function isRarMagic(bytes: Uint8Array): boolean {
  const hasPrefix =
    bytes.length >= 7 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x72 &&
    bytes[3] === 0x21 &&
    bytes[4] === 0x1a &&
    bytes[5] === 0x07;
  if (!hasPrefix) {
    return false;
  }
  // RAR4 (`52 61 72 21 1a 07 00`) or RAR5 (`52 61 72 21 1a 07 01 00`)
  return (
    bytes[6] === 0x00 ||
    (bytes.length >= 8 && bytes[6] === 0x01 && bytes[7] === 0x00)
  );
}

function validateSafeArchiveEntryPath(rawPath: string): void {
  if (rawPath.length === 0 || rawPath.includes("\0")) {
    throw new ReaderArchiveError(
      "ZIP_SLIP_REJECTED",
      `Rejected unsafe archive entry path: "${rawPath}".`,
    );
  }
  if (rawPath.startsWith("/") || rawPath.includes("\\")) {
    throw new ReaderArchiveError(
      "ZIP_SLIP_REJECTED",
      `Rejected Zip-Slip path with leading slash or backslash: "${rawPath}".`,
    );
  }
  if (/^[A-Za-z]:/.test(rawPath)) {
    throw new ReaderArchiveError(
      "ZIP_SLIP_REJECTED",
      `Rejected Zip-Slip path with Windows drive letter: "${rawPath}".`,
    );
  }
  const segments = rawPath.split("/");
  for (const segment of segments) {
    if (segment === "..") {
      throw new ReaderArchiveError(
        "ZIP_SLIP_REJECTED",
        `Rejected Zip-Slip path traversal segment "..": "${rawPath}".`,
      );
    }
  }
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.length - 22 - 65535);
  for (let pos = bytes.length - 22; pos >= minOffset; pos -= 1) {
    if (view.getUint32(pos, true) === ZIP_EOCD_SIGNATURE) {
      const commentLen = view.getUint16(pos + 20, true);
      if (pos + 22 + commentLen === bytes.length) {
        return pos;
      }
    }
  }
  return -1;
}

function getFileExtension(entryPath: string): string {
  const slashIdx = entryPath.lastIndexOf("/");
  const baseName = slashIdx === -1 ? entryPath : entryPath.slice(slashIdx + 1);
  const dotIdx = baseName.lastIndexOf(".");
  if (dotIdx <= 0) {
    return "";
  }
  return baseName.slice(dotIdx).toLowerCase();
}

function getBaseName(entryPath: string): string {
  const slashIdx = entryPath.lastIndexOf("/");
  return slashIdx === -1 ? entryPath : entryPath.slice(slashIdx + 1);
}

function isDigitChar(code: number): boolean {
  return code >= 48 && code <= 57;
}

/**
 * Deterministic natural comparator ensuring `"page2.png"` orders before `"page10.png"`.
 */
function compareNaturalPaths(a: string, b: string): number {
  const lowerA = a.toLowerCase();
  const lowerB = b.toLowerCase();
  let ia = 0;
  let ib = 0;

  while (ia < lowerA.length && ib < lowerB.length) {
    const ca = lowerA.charCodeAt(ia);
    const cb = lowerB.charCodeAt(ib);

    if (isDigitChar(ca) && isDigitChar(cb)) {
      let endA = ia;
      while (endA < lowerA.length && isDigitChar(lowerA.charCodeAt(endA))) {
        endA += 1;
      }
      let endB = ib;
      while (endB < lowerB.length && isDigitChar(lowerB.charCodeAt(endB))) {
        endB += 1;
      }

      const numA = BigInt(lowerA.slice(ia, endA));
      const numB = BigInt(lowerB.slice(ib, endB));
      if (numA !== numB) {
        return numA < numB ? -1 : 1;
      }

      const lenA = endA - ia;
      const lenB = endB - ib;
      if (lenA !== lenB) {
        return lenA - lenB;
      }
      ia = endA;
      ib = endB;
      continue;
    }

    if (ca !== cb) {
      return ca - cb;
    }
    ia += 1;
    ib += 1;
  }

  return lowerA.length - lowerB.length || (a < b ? -1 : a > b ? 1 : 0);
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    const slice = bytes.subarray(
      offset,
      Math.min(offset + CHUNK_SIZE, bytes.length),
    );
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

async function inflateDeflateRaw(
  compressed: Uint8Array,
  maxEntryBytes: number,
): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "function") {
    throw new ReaderArchiveError(
      "UNSUPPORTED_COMPRESSION",
      "DecompressionStream('deflate-raw') is unavailable in this runtime.",
    );
  }

  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();

  const writePromise = (async () => {
    try {
      const copy = new Uint8Array(compressed.byteLength);
      copy.set(compressed);
      await writer.write(copy);
      await writer.close();
    } catch {
      // Ignore write failures when the reader aborts early due to size bounds.
    }
  })();

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxEntryBytes) {
        await reader
          .cancel("Decompression bomb ceiling exceeded")
          .catch(() => {});
        throw new ReaderArchiveError(
          "DECOMPRESSION_BOMB",
          `Decompressed archive entry exceeded ceiling of ${maxEntryBytes} bytes.`,
        );
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof ReaderArchiveError) {
      throw err;
    }
    throw new ReaderArchiveError(
      "INVALID_ARCHIVE",
      `Failed to inflate DEFLATE entry: ${err instanceof Error ? err.message : String(err)}.`,
    );
  } finally {
    await writePromise;
  }

  const output = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

function checkBombConstraints(
  compressedSize: number,
  uncompressedSize: number,
  cumulativeAfterEntry: number,
  maxTotalBytes: number,
  maxRatio: number,
  explicitRatioLimit: boolean,
): void {
  if (
    uncompressedSize > maxTotalBytes ||
    cumulativeAfterEntry > maxTotalBytes
  ) {
    throw new ReaderArchiveError(
      "DECOMPRESSION_BOMB",
      `Archive uncompressed payload exceeds ceiling of ${maxTotalBytes} bytes.`,
    );
  }
  const shouldCheckRatio =
    explicitRatioLimit || uncompressedSize > SMALL_ENTRY_RATIO_EXEMPT_BYTES;
  if (shouldCheckRatio) {
    if (compressedSize === 0 && uncompressedSize > 0) {
      throw new ReaderArchiveError(
        "DECOMPRESSION_BOMB",
        "Rejected suspicious DEFLATE entry with zero compressed size.",
      );
    }
    if (compressedSize > 0 && uncompressedSize / compressedSize > maxRatio) {
      throw new ReaderArchiveError(
        "DECOMPRESSION_BOMB",
        `Rejected decompression bomb: compression ratio ${(uncompressedSize / compressedSize).toFixed(1)}x exceeds ${maxRatio}x.`,
      );
    }
  }
}

async function extractEntryBytes(
  archiveBytes: Uint8Array,
  view: DataView,
  cdOffset: number,
  entry: CentralDirectoryEntry,
  remainingBudget: number,
  maxRatio: number,
  explicitRatioLimit: boolean,
): Promise<Uint8Array> {
  if (entry.localHeaderOffset + 30 > cdOffset) {
    throw new ReaderArchiveError(
      "INVALID_ARCHIVE",
      `Local header offset out of bounds for "${entry.entryPath}".`,
    );
  }
  if (view.getUint32(entry.localHeaderOffset, true) !== ZIP_LOCAL_SIGNATURE) {
    throw new ReaderArchiveError(
      "INVALID_ARCHIVE",
      `Invalid ZIP local file header signature for "${entry.entryPath}".`,
    );
  }
  const localNameLen = view.getUint16(entry.localHeaderOffset + 26, true);
  const localExtraLen = view.getUint16(entry.localHeaderOffset + 28, true);
  const dataStart = entry.localHeaderOffset + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > cdOffset || dataEnd > archiveBytes.length) {
    throw new ReaderArchiveError(
      "INVALID_ARCHIVE",
      `Compressed data extends beyond central directory for "${entry.entryPath}".`,
    );
  }

  const payload = archiveBytes.subarray(dataStart, dataEnd);
  if (entry.compressionMethod === ZIP_METHOD_STORED) {
    if (entry.compressedSize !== entry.uncompressedSize) {
      throw new ReaderArchiveError(
        "INVALID_ARCHIVE",
        `STORED entry size mismatch for "${entry.entryPath}".`,
      );
    }
    return payload;
  }

  if (entry.compressionMethod === ZIP_METHOD_DEFLATE) {
    const ratioCeiling = explicitRatioLimit
      ? Math.max(0, Math.floor(entry.compressedSize * maxRatio))
      : Math.max(
          SMALL_ENTRY_RATIO_EXEMPT_BYTES,
          Math.floor(entry.compressedSize * maxRatio),
        );
    const maxEntryAllowed = Math.min(remainingBudget, ratioCeiling);
    const inflated = await inflateDeflateRaw(payload, maxEntryAllowed);
    checkBombConstraints(
      entry.compressedSize,
      inflated.byteLength,
      inflated.byteLength,
      remainingBudget,
      maxRatio,
      explicitRatioLimit,
    );
    return inflated;
  }

  throw new ReaderArchiveError(
    "UNSUPPORTED_COMPRESSION",
    `Unsupported ZIP compression method ${entry.compressionMethod} for "${entry.entryPath}".`,
  );
}

/**
 * Parses a `.cbz` (ZIP) comic/manga archive in pure browser/Bun TypeScript with
 * zero native dependencies.
 *
 * Security & format invariants:
 * - Detects RAR magic bytes (`52 61 72 21`, `.cbr`) and throws `ReaderArchiveError("UNSUPPORTED_CBR_NEEDS_PLUGIN")`.
 * - Rejects Zip-Slip paths (`..`, leading `/`, backslashes, Windows drive letters).
 * - Enforces entry-count caps (default `2048`) and decompression-bomb ceilings (default `250 MB`).
 * - Supports `STORED (0)` and async `DEFLATE (8)` via `DecompressionStream("deflate-raw")`.
 * - Naturally sorts pages (`page2.png` before `page10.png`), sanitizes SVG pages via
 *   `sanitizeReaderSvg`, and parses `ComicInfo.xml` via `parseSanitizedComicInfoXml`.
 *
 * @param bytes Raw archive bytes.
 * @param options Optional security ceilings (`maxEntries`, `maxTotalUncompressedBytes`, `maxCompressionRatio`).
 * @returns Parsed `ParsedComicArchive` containing safe `data:` page URLs and optional `ComicInfoMetadata`.
 * @throws {ReaderArchiveError} On RAR/CBR input, corrupt ZIP headers, Zip-Slip, or resource cap violations.
 */
export async function parseCbzArchive(
  bytes: Uint8Array,
  options: ParseCbzOptions = {},
): Promise<ParsedComicArchive> {
  if (isRarMagic(bytes)) {
    throw new ReaderArchiveError(
      "UNSUPPORTED_CBR_NEEDS_PLUGIN",
      "RAR/CBR archives (.cbr) require an optional sandboxed plugin (DocumentIngestorPlugin); native unrar decoders are not bundled in core.",
    );
  }

  if (bytes.byteLength < 22) {
    throw new ReaderArchiveError(
      "INVALID_ARCHIVE",
      "Archive is smaller than minimum ZIP End of Central Directory size.",
    );
  }

  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ARCHIVE_ENTRIES;
  const maxTotalBytes =
    options.maxTotalUncompressedBytes ?? DEFAULT_MAX_UNCOMPRESSED_BYTES;
  const explicitRatioLimit = options.maxCompressionRatio !== undefined;
  const maxRatio = options.maxCompressionRatio ?? DEFAULT_MAX_COMPRESSION_RATIO;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(bytes, view);
  if (eocdOffset === -1) {
    throw new ReaderArchiveError(
      "INVALID_ARCHIVE",
      "Missing or corrupt ZIP End of Central Directory record.",
    );
  }

  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const cdStartDisk = view.getUint16(eocdOffset + 6, true);
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new ReaderArchiveError(
      "INVALID_ARCHIVE",
      "Multi-disk ZIP archives are not supported.",
    );
  }
  if (totalEntries > maxEntries) {
    throw new ReaderArchiveError(
      "ENTRY_LIMIT_EXCEEDED",
      `Archive entry count (${totalEntries}) exceeds limit of ${maxEntries}.`,
    );
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new ReaderArchiveError(
      "INVALID_ARCHIVE",
      "ZIP Central Directory extends beyond EOCD boundary.",
    );
  }

  const entries: CentralDirectoryEntry[] = [];
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;
  let declaredTotalUncompressed = 0;

  while (cursor < cdEnd) {
    if (cursor + 46 > cdEnd) {
      throw new ReaderArchiveError(
        "INVALID_ARCHIVE",
        "Truncated ZIP Central Directory header.",
      );
    }
    if (view.getUint32(cursor, true) !== ZIP_CD_SIGNATURE) {
      throw new ReaderArchiveError(
        "INVALID_ARCHIVE",
        "Invalid ZIP Central Directory signature.",
      );
    }

    const flags = view.getUint16(cursor + 8, true);
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const fileNameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const recordEnd =
      cursor + 46 + fileNameLength + extraLength + commentLength;
    if (recordEnd > cdEnd) {
      throw new ReaderArchiveError(
        "INVALID_ARCHIVE",
        "Truncated ZIP Central Directory variable-length fields.",
      );
    }

    const entryPath = TEXT_DECODER.decode(
      bytes.subarray(cursor + 46, cursor + 46 + fileNameLength),
    );
    validateSafeArchiveEntryPath(entryPath);

    if (entries.length >= maxEntries) {
      throw new ReaderArchiveError(
        "ENTRY_LIMIT_EXCEEDED",
        `Archive entry count exceeds limit of ${maxEntries}.`,
      );
    }

    declaredTotalUncompressed += uncompressedSize;
    checkBombConstraints(
      compressedSize,
      uncompressedSize,
      declaredTotalUncompressed,
      maxTotalBytes,
      maxRatio,
      explicitRatioLimit,
    );

    entries.push({
      entryPath,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      isEncrypted: (flags & 0x01) !== 0,
    });

    cursor = recordEnd;
  }

  let comicInfo: ComicInfoMetadata | undefined;
  let totalUncompressedBytes = 0;
  const seenEntryPaths = new Set<string>();
  const imageCandidates: Array<{
    readonly entry: CentralDirectoryEntry;
    readonly mimeType: string;
  }> = [];

  for (const entry of entries) {
    if (entry.entryPath.endsWith("/")) {
      continue;
    }
    if (seenEntryPaths.has(entry.entryPath)) {
      throw new ReaderArchiveError(
        "INVALID_ARCHIVE",
        `Duplicate archive entry path rejected: "${entry.entryPath}".`,
      );
    }
    seenEntryPaths.add(entry.entryPath);

    const baseName = getBaseName(entry.entryPath).toLowerCase();
    if (baseName === "comicinfo.xml" && comicInfo === undefined) {
      if (entry.isEncrypted) {
        throw new ReaderArchiveError(
          "UNSUPPORTED_COMPRESSION",
          "Encrypted ZIP entries are not supported.",
        );
      }
      const xmlBytes = await extractEntryBytes(
        bytes,
        view,
        cdOffset,
        entry,
        maxTotalBytes - totalUncompressedBytes,
        maxRatio,
        explicitRatioLimit,
      );
      totalUncompressedBytes += xmlBytes.byteLength;
      if (totalUncompressedBytes > maxTotalBytes) {
        throw new ReaderArchiveError(
          "DECOMPRESSION_BOMB",
          `Cumulative decompressed archive size exceeded ${maxTotalBytes} bytes.`,
        );
      }
      comicInfo = parseSanitizedComicInfoXml(TEXT_DECODER.decode(xmlBytes));
      continue;
    }

    const ext = getFileExtension(entry.entryPath);
    const mimeType = IMAGE_MIME_BY_EXTENSION[ext];
    if (mimeType !== undefined) {
      if (entry.isEncrypted) {
        throw new ReaderArchiveError(
          "UNSUPPORTED_COMPRESSION",
          `Encrypted ZIP entry "${entry.entryPath}" is not supported.`,
        );
      }
      imageCandidates.push({ entry, mimeType });
    }
  }

  imageCandidates.sort((a, b) =>
    compareNaturalPaths(a.entry.entryPath, b.entry.entryPath),
  );

  if (imageCandidates.length === 0) {
    throw new ReaderArchiveError(
      "EMPTY_ARCHIVE",
      "CBZ archive contains no supported image pages.",
    );
  }

  const pages: ReaderPageItem[] = [];

  for (let idx = 0; idx < imageCandidates.length; idx += 1) {
    const candidate = imageCandidates[idx]!;
    const remainingBudget = maxTotalBytes - totalUncompressedBytes;
    const rawImageBytes = await extractEntryBytes(
      bytes,
      view,
      cdOffset,
      candidate.entry,
      remainingBudget,
      maxRatio,
      explicitRatioLimit,
    );
    totalUncompressedBytes += rawImageBytes.byteLength;
    if (totalUncompressedBytes > maxTotalBytes) {
      throw new ReaderArchiveError(
        "DECOMPRESSION_BOMB",
        `Cumulative decompressed archive size exceeded ${maxTotalBytes} bytes.`,
      );
    }

    if (candidate.mimeType === "image/svg+xml") {
      const sanitizedSvg = sanitizeReaderSvg(
        TEXT_DECODER.decode(rawImageBytes),
      );
      pages.push({
        pageIndex: idx,
        label: candidate.entry.entryPath,
        mimeType: candidate.mimeType,
        src: svgToSafeDataUrl(sanitizedSvg),
        svgContent: sanitizedSvg,
      });
    } else {
      const base64 = encodeBytesToBase64(rawImageBytes);
      pages.push({
        pageIndex: idx,
        label: candidate.entry.entryPath,
        mimeType: candidate.mimeType,
        src: `data:${candidate.mimeType};base64,${base64}`,
      });
    }
  }

  return {
    format: "cbz",
    pages,
    ...(comicInfo !== undefined ? { comicInfo } : {}),
    ...(comicInfo?.readingDirection !== undefined
      ? { readingDirectionHint: comicInfo.readingDirection }
      : {}),
    entryCount: entries.length,
    totalUncompressedBytes,
  };
}
