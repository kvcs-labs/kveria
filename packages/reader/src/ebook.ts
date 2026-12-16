/**
 * Shared browser-safe normalized ebook model for DRM-free EPUB, MOBI, and
 * AZW3 previews inside the Kveria Reader.
 */

/** Canonical ebook source formats normalized into `EbookDocument`. */
export type EbookFormat = "epub" | "mobi" | "azw3" | "azw";

/** Default maximum ebook input byte size accepted by the main-process parser (64 MiB). */
export const MAX_EBOOK_INPUT_BYTES = 64 * 1024 * 1024;

/** Default maximum number of chapters accepted per ebook. */
export const MAX_EBOOK_CHAPTERS = 2048;

/** Default maximum number of normalized reading blocks accepted per ebook. */
export const MAX_EBOOK_BLOCKS = 100_000;

/** Default maximum cumulative text characters accepted per ebook. */
export const MAX_EBOOK_TEXT_CHARS = 10_000_000;

/** Default maximum number of embedded images accepted per ebook. */
export const MAX_EBOOK_IMAGES = 1024;

/** Default maximum decoded byte size for a single embedded ebook image (8 MiB). */
export const MAX_EBOOK_IMAGE_BYTES = 8 * 1024 * 1024;

/** Default maximum cumulative decoded byte size for embedded ebook images (48 MiB). */
export const MAX_EBOOK_TOTAL_IMAGE_BYTES = 48 * 1024 * 1024;

/** Default maximum number of flattened table-of-contents entries. */
export const MAX_EBOOK_TOC_ENTRIES = 8192;

/** Default maximum number of ZIP entries inspected in an EPUB container. */
export const MAX_EBOOK_ZIP_ENTRIES = 8192;

/** Default maximum cumulative declared uncompressed size for EPUB entries (256 MiB). */
export const MAX_EBOOK_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;

/** Normalized book metadata displayed by the Reader metadata panel. */
export interface EbookMetadata {
  readonly title: string;
  readonly authors: readonly string[];
  readonly language?: string;
  readonly description?: string;
  readonly publisher?: string;
  readonly identifier?: string;
  readonly subjects?: readonly string[];
}

/** Structured block kinds rendered by `EbookReader`. */
export type EbookBlockKind =
  | "heading"
  | "paragraph"
  | "list-item"
  | "blockquote"
  | "code"
  | "image"
  | "table"
  | "separator"
  | "break";

/** Bounded, CSP-safe embedded image payload attached to an image block. */
export interface EbookImage {
  readonly src: string;
  readonly alt?: string;
  readonly width?: number;
  readonly height?: number;
}

/** Single normalized table cell. */
export interface EbookTableCell {
  readonly text: string;
  readonly header?: boolean;
  readonly colSpan?: number;
  readonly rowSpan?: number;
}

/** Normalized table row. */
export interface EbookTableRow {
  readonly cells: readonly EbookTableCell[];
}

/** Normalized table payload rendered with semantic HTML table elements. */
export interface EbookTable {
  readonly rows: readonly EbookTableRow[];
}

/** One normalized reading block inside an `EbookChapter`. */
export interface EbookBlock {
  readonly id: string;
  readonly kind: EbookBlockKind;
  readonly depth?: number;
  readonly text?: string;
  readonly image?: EbookImage;
  readonly table?: EbookTable;
}

/** Ordered chapter containing normalized reading blocks. */
export interface EbookChapter {
  readonly id: string;
  readonly title: string;
  readonly href?: string;
  readonly blocks: readonly EbookBlock[];
}

/** Nested table-of-contents item resolved to an optional chapter index. */
export interface EbookTocItem {
  readonly id: string;
  readonly label: string;
  readonly href?: string;
  readonly chapterIndex: number | null;
  readonly children?: readonly EbookTocItem[];
}

/** Flattened table-of-contents entry preserving nesting depth. */
export interface EbookTocEntry {
  readonly id: string;
  readonly label: string;
  readonly href?: string;
  readonly chapterIndex: number | null;
  readonly depth: number;
}

/** Normalized ebook document returned by main-process parsing and rendered by `EbookReader`. */
export interface EbookDocument {
  readonly format: EbookFormat;
  readonly metadata: EbookMetadata;
  readonly chapters: readonly EbookChapter[];
  readonly toc: readonly EbookTocItem[];
  readonly tocFlat: readonly EbookTocEntry[];
  readonly direction?: "ltr" | "rtl";
}

/** Machine-readable error codes emitted by the ebook parser. */
export type EbookParseErrorCode =
  | "UNSUPPORTED_FORMAT"
  | "ENCRYPTED_DRM"
  | "CORRUPT_FILE"
  | "OVERSIZED_INPUT"
  | "LIMIT_EXCEEDED"
  | "EMPTY_BOOK";

/** Typed error thrown when parsing or validating an ebook fails closed. */
export class EbookParseError extends Error {
  readonly code: EbookParseErrorCode;

  /**
   * Constructs an `EbookParseError` with a structured failure code.
   *
   * @param code Machine-readable failure reason.
   * @param message Human-readable diagnostic explanation.
   */
  constructor(code: EbookParseErrorCode, message: string) {
    super(message);
    this.name = "EbookParseError";
    this.code = code;
  }
}

const SAFE_EBOOK_RASTER_PREFIXES: readonly string[] = [
  "data:image/png;base64,",
  "data:image/jpeg;base64,",
  "data:image/gif;base64,",
  "data:image/webp;base64,",
  "data:image/bmp;base64,",
  "data:image/avif;base64,",
  "data:image/x-icon;base64,",
];

const SAFE_EBOOK_SVG_PREFIX = "data:image/svg+xml;charset=utf-8,";

function isBase64Payload(value: string): boolean {
  if (value.length === 0 || value.length % 4 !== 0) {
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    const isAlpha = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    const isDigit = code >= 48 && code <= 57;
    const isExtra = code === 43 || code === 47 || code === 61;
    if (!isAlpha && !isDigit && !isExtra) {
      return false;
    }
  }
  return true;
}

function isPercentEncodedSvgPayload(value: string): boolean {
  if (value.length === 0) {
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    const isAlpha = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    const isDigit = code >= 48 && code <= 57;
    const isSafePunctuation =
      code === 37 ||
      code === 45 ||
      code === 46 ||
      code === 95 ||
      code === 126 ||
      code === 33 ||
      code === 42 ||
      code === 39 ||
      code === 40 ||
      code === 41;
    if (!isAlpha && !isDigit && !isSafePunctuation) {
      return false;
    }
  }
  return true;
}

/**
 * Validates that an ebook image source is a bounded CSP-safe image data URL.
 *
 * @param src Candidate image source from a normalized `EbookImage`.
 * @returns `true` for supported base64 raster data URLs and percent-encoded sanitized SVG URLs.
 */
export function isSafeEbookImageDataUrl(src: string): boolean {
  if (src.startsWith(SAFE_EBOOK_SVG_PREFIX)) {
    return isPercentEncodedSvgPayload(src.slice(SAFE_EBOOK_SVG_PREFIX.length));
  }
  for (const prefix of SAFE_EBOOK_RASTER_PREFIXES) {
    if (src.startsWith(prefix)) {
      return isBase64Payload(src.slice(prefix.length));
    }
  }
  return false;
}
