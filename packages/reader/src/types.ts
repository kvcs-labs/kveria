/**
 * Domain types for Kveria's L0 multimodal visual reader (images, CBZ/CBR
 * archives, PDF pages, spatial VisualRegionAnchor overlays, and bookmarks).
 */

/** Reading order hint matching `SourceRef.readingDirection` and ComicInfo metadata. */
export type ReadingDirection = "rtl" | "ltr" | "vertical-scroll";

/** Epistemic provenance badge distinguishing observed OCR text from inferred VLM captions. */
export type VisualEpistemicKind = "ocr-verbatim" | "vlm-caption";

/** Semantic visual region classification defined by the multimodal specification. */
export type VisualRegionKind =
  | "speech-bubble"
  | "narration"
  | "sfx"
  | "caption"
  | "handwriting"
  | "table"
  | "diagram"
  | "visual-scene";

/** Normalized `[x, y, width, height]` bounding box in `[0.0, 1.0]` page coordinates. */
export type NormalizedBbox = readonly [number, number, number, number];

/** Single visual page item rendered in the multimodal stage. */
export interface ReaderPageItem {
  readonly pageIndex: number;
  readonly label: string;
  readonly mimeType: string;
  readonly src: string;
  readonly width?: number;
  readonly height?: number;
  readonly svgContent?: string;
}

/** Spatial evidence anchor paired with virtual transcript excerpts for overlay rendering. */
export interface ReaderVisualAnchor {
  readonly id: string;
  readonly pageIndex: number;
  readonly spreadSide?: "left" | "right" | "full";
  readonly bbox: NormalizedBbox;
  readonly regionKind: VisualRegionKind;
  readonly epistemicKind: VisualEpistemicKind;
  readonly transcriptExcerpt: string;
  readonly extractorId: string;
  readonly extractorVersion?: string;
}

/** User-created visual bookmark pinned to a page and optional normalized region. */
export interface VisualBookmark {
  readonly id: string;
  readonly pageIndex: number;
  readonly label: string;
  readonly createdAt: string;
  readonly bbox?: NormalizedBbox;
}

/** Sanitized metadata extracted from an embedded `ComicInfo.xml` manifest. */
export interface ComicInfoMetadata {
  readonly title?: string;
  readonly series?: string;
  readonly number?: string;
  readonly summary?: string;
  readonly manga?: string;
  readonly readingDirection?: ReadingDirection;
  readonly pageCount?: number;
}

/** Result returned by `parseCbzArchive` after security checks and natural sorting. */
export interface ParsedComicArchive {
  readonly format: "cbz";
  readonly pages: readonly ReaderPageItem[];
  readonly comicInfo?: ComicInfoMetadata;
  readonly readingDirectionHint?: ReadingDirection;
  readonly entryCount: number;
  readonly totalUncompressedBytes: number;
}

/** Machine-readable error codes emitted by the L0 comic archive reader. */
export type ReaderArchiveErrorCode =
  | "UNSUPPORTED_CBR_NEEDS_PLUGIN"
  | "INVALID_ARCHIVE"
  | "ZIP_SLIP_REJECTED"
  | "UNSUPPORTED_COMPRESSION"
  | "ENTRY_LIMIT_EXCEEDED"
  | "DECOMPRESSION_BOMB"
  | "EMPTY_ARCHIVE";

/** Typed error thrown when parsing or validating a CBZ/CBR archive fails. */
export class ReaderArchiveError extends Error {
  readonly code: ReaderArchiveErrorCode;

  /**
   * Constructs a `ReaderArchiveError` with a structured error code.
   *
   * @param code Machine-readable failure reason.
   * @param message Human-readable diagnostic explanation.
   */
  constructor(code: ReaderArchiveErrorCode, message: string) {
    super(message);
    this.name = "ReaderArchiveError";
    this.code = code;
  }
}
