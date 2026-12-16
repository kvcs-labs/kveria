export {
  EbookParseError,
  MAX_EBOOK_BLOCKS,
  MAX_EBOOK_CHAPTERS,
  MAX_EBOOK_IMAGE_BYTES,
  MAX_EBOOK_IMAGES,
  MAX_EBOOK_INPUT_BYTES,
  MAX_EBOOK_TEXT_CHARS,
  MAX_EBOOK_TOC_ENTRIES,
  MAX_EBOOK_TOTAL_IMAGE_BYTES,
  MAX_EBOOK_UNCOMPRESSED_BYTES,
  MAX_EBOOK_ZIP_ENTRIES,
  isSafeEbookImageDataUrl,
  type EbookBlock,
  type EbookBlockKind,
  type EbookChapter,
  type EbookDocument,
  type EbookFormat,
  type EbookImage,
  type EbookMetadata,
  type EbookParseErrorCode,
  type EbookTable,
  type EbookTableCell,
  type EbookTableRow,
  type EbookTocEntry,
  type EbookTocItem,
} from "./ebook.ts";
export { EbookReader, type EbookReaderProps } from "./EbookReader.tsx";
export { DEMO_READER_ANCHORS, DEMO_READER_PAGES } from "./demo-sample.ts";
export {
  buildReaderAnchorFromAnnotation,
  computeNormalizedSelectionBbox,
  getAnnotationDisplayExcerpt,
  mergeAnnotationsIntoReaderAnchors,
  normalizeBboxToTuple,
  resolveReaderPageIndex,
} from "./annotations.ts";
export {
  DEFAULT_MAX_ARCHIVE_ENTRIES,
  DEFAULT_MAX_COMPRESSION_RATIO,
  DEFAULT_MAX_UNCOMPRESSED_BYTES,
  MAX_CBZ_INPUT_BYTES,
  parseCbzArchive,
  type ParseCbzOptions,
} from "./archive-reader.ts";
export {
  READER_I18N_DICTIONARY,
  getReaderTranslations,
  type ReaderTranslationCatalog,
} from "./i18n.ts";
export {
  parseSanitizedComicInfoXml,
  sanitizeReaderSvg,
  svgToSafeDataUrl,
} from "./media-sanitizer.ts";
export {
  MultimodalReader,
  type MultimodalReaderProps,
} from "./MultimodalReader.tsx";
export {
  MAX_READER_ZOOM_PERCENT,
  MIN_READER_ZOOM_PERCENT,
  clampZoomPercent,
  computeOverlayCssRect,
  computeSpreadPageIndices,
  computeSpreadSlots,
  validateNormalizedBbox,
  type OverlayCssRect,
  type SpreadPageSlot,
} from "./overlay-geometry.ts";
export {
  MAX_PDF_INPUT_BYTES,
  MAX_PDF_PAGE_COUNT,
  clampPdfPageCount,
  createPdfJsRenderAdapter,
  readPdfPageCount,
  type PdfDocumentHandle,
  type PdfJsAdapterOptions,
  type PdfJsModuleLike,
  type PdfPageRenderResult,
  type PdfRenderAdapter,
} from "./pdf-adapter.ts";
export {
  ReaderArchiveError,
  type ComicInfoMetadata,
  type NormalizedBbox,
  type ParsedComicArchive,
  type ReaderArchiveErrorCode,
  type ReaderPageItem,
  type ReaderVisualAnchor,
  type ReadingDirection,
  type VisualBookmark,
  type VisualEpistemicKind,
  type VisualRegionKind,
} from "./types.ts";
