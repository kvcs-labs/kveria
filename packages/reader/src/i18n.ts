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
