export { EditorState } from "@codemirror/state";
export { EditorView } from "@codemirror/view";
export {
  EDITOR_I18N_DICTIONARY,
  getEditorTranslations,
  type EditorTranslationCatalog,
} from "./i18n.ts";
export {
  computeUtf8Sha256Hex,
  mapK5SpanToEditorRange,
  sliceUtf8Span,
  utf16OffsetToUtf8,
  utf8ByteLength,
  utf8OffsetToUtf16,
  verifyK5CitationSpan,
  type EditorRange,
  type K5CitationSpan,
  type K5SpanVerificationResult,
} from "./k5-offsets.ts";
export {
  DEFAULT_IMAGE_COMPRESSION_THRESHOLD_BYTES,
  DEFAULT_WEBP_COMPRESSION_QUALITY,
  compressOversizedBitmapToWebp,
  extractAttachmentFilesFromDataTransfer,
  insertMarkdownAttachmentsInView,
  prepareEditorAttachmentInput,
  processEditorAttachmentTransfer,
  type EditorAttachmentInput,
  type EditorAttachmentSaveResult,
  type EditorDataTransferLike,
  type EditorImageUrlResolver,
  type EditorPasteOrDropAttachmentHandler,
  type EditorTransferFileLike,
  type WebpCompressionOptions,
  type WebpCompressionResult,
} from "./attachments.ts";
export {
  AnchorLinkPreview,
  computeAnchorCropLayout,
  parseSafeAnchorHref,
  type AnchorCropLayout,
  type AnchorLinkPreviewProps,
  type AnchorPreviewResolver,
} from "./AnchorLinkPreview.tsx";
export {
  computeLivePreviewDecorations,
  jumpToK5CitationSpan,
  k5CitationHighlightExtension,
  k5CitationHighlightField,
  markdownLivePreviewExtension,
  setK5CitationHighlights,
  type LivePreviewDecorationSpec,
  type MarkdownLivePreviewOptions,
  type SelectionInterval,
} from "./live-preview.ts";
export {
  MarkdownEditor,
  computeMarkdownFormatTransaction,
  dispatchMarkdownFormat,
  type MarkdownEditorProps,
  type MarkdownFormatAction,
  type MarkdownFormatTransaction,
} from "./MarkdownEditor.tsx";
export {
  StreamdownMathView,
  renderTexToSvgDataUrl,
  type StreamdownMathViewProps,
  type TexRenderResult,
} from "./StreamdownMathView.tsx";
export {
  createInitialVimState,
  createVimPreviewExtension,
  executeVimExCommand,
  reduceVimKey,
  type VimMode,
  type VimPreviewExtensionOptions,
  type VimPreviewState,
  type VimStepResult,
} from "./vim-mode.ts";
