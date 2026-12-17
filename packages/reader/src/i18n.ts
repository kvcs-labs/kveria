import type { LocaleId } from "@kveria/core";

/** Bilingual UI string catalog dedicated to the L0 multimodal visual reader. */
export interface ReaderTranslationCatalog {
  readonly tabLabel: string;
  readonly readerAriaLabel: string;
  readonly toolbarAriaLabel: string;
  readonly prevPage: string;
  readonly nextPage: string;
  readonly pageLabel: string;
  readonly zoomOut: string;
  readonly zoomReset: string;
  readonly zoomIn: string;
  readonly directionGroupLabel: string;
  readonly directionRtl: string;
  readonly directionLtr: string;
  readonly directionVertical: string;
  readonly twoPageSpread: string;
  readonly addBookmark: string;
  readonly fullscreenEnter: string;
  readonly fullscreenExit: string;
  readonly inspectorAriaLabel: string;
  readonly inspectorTitle: string;
  readonly anchorsHeading: string;
  readonly bookmarksHeading: string;
  readonly noActiveAnchor: string;
  readonly noBookmarks: string;
  readonly jumpToBookmark: string;
  readonly deleteBookmark: string;
  readonly epistemicOcrVerbatim: string;
  readonly epistemicVlmCaption: string;
  readonly extractorLabel: string;
  readonly regionLabel: string;
  readonly cbrPluginNotice: string;
  readonly emptyReader: string;
  readonly pdfUnavailable: string;
  readonly drawHighlight: string;
  readonly cancelDraw: string;
  readonly drawHint: string;
  readonly exportCompanionNote: string;
  readonly annotationEditorHeading: string;
  readonly marginNoteLabel: string;
  readonly marginNotePlaceholder: string;
  readonly machineOcrLabel: string;
  readonly reapplyMachineOcr: string;
  readonly userOcrLabel: string;
  readonly userOcrPlaceholder: string;
  readonly saveAnnotation: string;
  readonly saveOcrCorrection: string;
  readonly clearOcrCorrection: string;
  readonly deleteAnnotation: string;
  readonly copyAnchorLink: string;
  readonly copyAnchorLinkSuccess: string;
  readonly ocrProvenanceLabel: string;
  readonly provenanceUserVerified: string;
  readonly provenanceMachine: string;
  readonly provenanceNone: string;
  readonly pendingRegionLabel: string;
  readonly ebookReaderAriaLabel: string;
  readonly ebookMetadataHeading: string;
  readonly ebookTocHeading: string;
  readonly ebookPrevChapter: string;
  readonly ebookNextChapter: string;
  readonly ebookChapterLabel: string;
  readonly ebookAuthorLabel: string;
  readonly ebookPublisherLabel: string;
  readonly ebookLanguageLabel: string;
  readonly ebookDescriptionLabel: string;
  readonly ebookEmpty: string;
  readonly ebookImageAlt: string;
  readonly ebookUntitled: string;
}

/** Explicit `en` / `zh-CN` dictionary for the multimodal visual reader surface. */
export const READER_I18N_DICTIONARY: Readonly<
  Record<LocaleId, ReaderTranslationCatalog>
> = {
  en: {
    tabLabel: "Reader",
    readerAriaLabel: "Kveria Multimodal Reader",
    toolbarAriaLabel: "Reader navigation and view controls",
    prevPage: "Previous Page",
    nextPage: "Next Page",
    pageLabel: "Page",
    zoomOut: "Zoom Out",
    zoomReset: "100%",
    zoomIn: "Zoom In",
    directionGroupLabel: "Reading Direction",
    directionRtl: "RTL",
    directionLtr: "LTR",
    directionVertical: "Vertical",
    twoPageSpread: "Two-Page Spread",
    addBookmark: "Add Visual Bookmark",
    fullscreenEnter: "Enter fullscreen reading",
    fullscreenExit: "Exit fullscreen reading",
    inspectorAriaLabel: "Visual evidence and bookmarks inspector",
    inspectorTitle: "Visual Evidence Inspector",
    anchorsHeading: "Visual Anchors",
    bookmarksHeading: "Visual Bookmarks",
    noActiveAnchor:
      "Select a highlighted region on the page to inspect its transcript and epistemic badge.",
    noBookmarks: "No visual bookmarks yet.",
    jumpToBookmark: "Jump",
    deleteBookmark: "Delete",
    epistemicOcrVerbatim: "OCR Verbatim",
    epistemicVlmCaption: "AI Visual Description (Inferred)",
    extractorLabel: "Extractor",
    regionLabel: "Region",
    cbrPluginNotice:
      ".cbr (RAR) archives require an optional sandboxed plugin; native unrar decoders are not bundled in core.",
    emptyReader: "No visual pages loaded.",
    pdfUnavailable: "PDF preview unavailable.",
    drawHighlight: "Highlight Region",
    cancelDraw: "Cancel Highlight",
    drawHint: "Drag on the page to draw a highlight region.",
    exportCompanionNote: "Export Companion Note",
    annotationEditorHeading: "Portable Annotation",
    marginNoteLabel: "Margin Note",
    marginNotePlaceholder: "Add a margin note for this region...",
    machineOcrLabel: "Machine OCR (raw, preserved)",
    reapplyMachineOcr: "Re-apply Machine OCR",
    userOcrLabel: "Verified OCR Text",
    userOcrPlaceholder: "Correct or verify OCR text...",
    saveAnnotation: "Save Note",
    saveOcrCorrection: "Save OCR Correction",
    clearOcrCorrection: "Clear Correction",
    deleteAnnotation: "Delete Annotation",
    copyAnchorLink: "Copy Anchor Link",
    copyAnchorLinkSuccess: "Anchor link copied.",
    ocrProvenanceLabel: "OCR Provenance",
    provenanceUserVerified: "User-Verified OCR",
    provenanceMachine: "Machine OCR",
    provenanceNone: "No OCR Text",
    pendingRegionLabel: "Jumped Anchor Region",
    ebookReaderAriaLabel: "Kveria Ebook Reader",
    ebookMetadataHeading: "Book Details",
    ebookTocHeading: "Table of Contents",
    ebookPrevChapter: "Previous Chapter",
    ebookNextChapter: "Next Chapter",
    ebookChapterLabel: "Chapter",
    ebookAuthorLabel: "Author",
    ebookPublisherLabel: "Publisher",
    ebookLanguageLabel: "Language",
    ebookDescriptionLabel: "Description",
    ebookEmpty: "No readable chapters were found in this ebook.",
    ebookImageAlt: "Embedded illustration",
    ebookUntitled: "Untitled Book",
  },
  "zh-CN": {
    tabLabel: "阅读器",
    readerAriaLabel: "Kveria 多模态阅读器",
    toolbarAriaLabel: "阅读器导航与视图控制",
    prevPage: "上一页",
    nextPage: "下一页",
    pageLabel: "页码",
    zoomOut: "缩小",
    zoomReset: "100%",
    zoomIn: "放大",
    directionGroupLabel: "阅读方向",
    directionRtl: "从右到左 (RTL)",
    directionLtr: "从左到右 (LTR)",
    directionVertical: "纵向滚动",
    twoPageSpread: "双页模式",
    addBookmark: "添加视觉书签",
    fullscreenEnter: "进入全屏阅读",
    fullscreenExit: "退出全屏阅读",
    inspectorAriaLabel: "视觉证据与书签检查器",
    inspectorTitle: "视觉证据检查器",
    anchorsHeading: "视觉空间锚点",
    bookmarksHeading: "视觉书签",
    noActiveAnchor: "点击页面上的高亮区域即可查看对应转录文本与认知标签。",
    noBookmarks: "暂无视觉书签。",
    jumpToBookmark: "跳转",
    deleteBookmark: "删除",
    epistemicOcrVerbatim: "OCR 原文转录",
    epistemicVlmCaption: "AI 视觉描述（推断）",
    extractorLabel: "提取器",
    regionLabel: "区域类型",
    cbrPluginNotice:
      ".cbr (RAR) 归档需要可选沙箱插件解码；核心包不包含原生 unrar 解码器。",
    emptyReader: "暂无已加载的视觉页面。",
    pdfUnavailable: "PDF 预览不可用。",
    drawHighlight: "框选高亮区域",
    cancelDraw: "取消框选",
    drawHint: "在页面上拖动即可创建高亮区域。",
    exportCompanionNote: "导出伴随笔记",
    annotationEditorHeading: "可移植标注",
    marginNoteLabel: "边注",
    marginNotePlaceholder: "为此区域添加边注...",
    machineOcrLabel: "机器 OCR（原始保留）",
    reapplyMachineOcr: "重新记录机器 OCR",
    userOcrLabel: "已校验 OCR 文本",
    userOcrPlaceholder: "校正或校验 OCR 文本...",
    saveAnnotation: "保存边注",
    saveOcrCorrection: "保存 OCR 校正",
    clearOcrCorrection: "清除校正",
    deleteAnnotation: "删除标注",
    copyAnchorLink: "复制定位链接",
    copyAnchorLinkSuccess: "已复制定位链接。",
    ocrProvenanceLabel: "OCR 来源",
    provenanceUserVerified: "用户已校验 OCR",
    provenanceMachine: "机器 OCR",
    provenanceNone: "无 OCR 文本",
    pendingRegionLabel: "跳转定位区域",
    ebookReaderAriaLabel: "Kveria 电子书阅读器",
    ebookMetadataHeading: "书籍信息",
    ebookTocHeading: "目录",
    ebookPrevChapter: "上一章",
    ebookNextChapter: "下一章",
    ebookChapterLabel: "章节",
    ebookAuthorLabel: "作者",
    ebookPublisherLabel: "出版社",
    ebookLanguageLabel: "语言",
    ebookDescriptionLabel: "简介",
    ebookEmpty: "该电子书中未找到可阅读的章节。",
    ebookImageAlt: "内嵌插图",
    ebookUntitled: "未命名书籍",
  },
};

/**
 * Resolves the localized translation catalog for `MultimodalReader`.
 *
 * @param locale Active UI locale identifier.
 * @returns Localized `ReaderTranslationCatalog`.
 */
export function getReaderTranslations(
  locale: LocaleId,
): ReaderTranslationCatalog {
  return READER_I18N_DICTIONARY[locale] ?? READER_I18N_DICTIONARY.en;
}
