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
