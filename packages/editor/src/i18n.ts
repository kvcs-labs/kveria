import type { LocaleId } from "@kveria/core";

/** Bilingual UI string catalog dedicated to the Kveria Markdown editor. */
export interface EditorTranslationCatalog {
  readonly editorAriaLabel: string;
  readonly toolbarAriaLabel: string;
  readonly actionHeading: string;
  readonly actionBold: string;
  readonly actionItalic: string;
  readonly actionCode: string;
  readonly actionQuote: string;
  readonly actionLink: string;
  readonly actionChecklist: string;
  readonly actionLivePreview: string;
  readonly k5ByteOffsetLabel: string;
  readonly k5VerifiedBadge: string;
  readonly k5MismatchBadge: string;
  readonly k5NoCitationBadge: string;
  readonly vimModeStandard: string;
  readonly vimModeNormal: string;
  readonly vimModeInsert: string;
  readonly vimModeCommand: string;
  readonly editorReadingModeEmpty: string;
  readonly editorMathRenderError: string;
  readonly anchorLinkLabel: string;
  readonly anchorPreviewLoading: string;
  readonly anchorPreviewUnavailable: string;
  readonly anchorPdfBadge: string;
  readonly anchorOpenReader: string;
}

/** Explicit `en` / `zh-CN` dictionary for the Kveria Markdown editor surface. */
export const EDITOR_I18N_DICTIONARY: Readonly<
  Record<LocaleId, EditorTranslationCatalog>
> = {
  en: {
    editorAriaLabel: "Kveria Markdown Editor",
    toolbarAriaLabel: "Markdown formatting toolbar",
    actionHeading: "Heading",
    actionBold: "Bold",
    actionItalic: "Italic",
    actionCode: "Code",
    actionQuote: "Quote",
    actionLink: "Link",
    actionChecklist: "Checklist",
    actionLivePreview: "Live Preview",
    k5ByteOffsetLabel: "K-5 Byte Offset",
    k5VerifiedBadge: "Verified K-5",
    k5MismatchBadge: "Hash Mismatch",
    k5NoCitationBadge: "No Active Citation",
    vimModeStandard: "Standard",
    vimModeNormal: "VIM NORMAL",
    vimModeInsert: "VIM INSERT",
    vimModeCommand: "VIM COMMAND",
    editorReadingModeEmpty: "This note is empty.",
    editorMathRenderError: "TeX formula fallback",
    anchorLinkLabel: "Visual anchor",
    anchorPreviewLoading: "Loading preview...",
    anchorPreviewUnavailable: "Preview unavailable",
    anchorPdfBadge: "PDF page {page}",
    anchorOpenReader: "Open in Reader",
  },
  "zh-CN": {
    editorAriaLabel: "Kveria Markdown 编辑器",
    toolbarAriaLabel: "Markdown 格式工具栏",
    actionHeading: "标题",
    actionBold: "粗体",
    actionItalic: "斜体",
    actionCode: "行内代码",
    actionQuote: "引用",
    actionLink: "链接",
    actionChecklist: "待办清单",
    actionLivePreview: "实时预览",
    k5ByteOffsetLabel: "K-5 字节偏移",
    k5VerifiedBadge: "K-5 已校验",
    k5MismatchBadge: "哈希不匹配",
    k5NoCitationBadge: "无当前引用",
    vimModeStandard: "标准模式",
    vimModeNormal: "VIM 普通模式",
    vimModeInsert: "VIM 插入模式",
    vimModeCommand: "VIM 命令模式",
    editorReadingModeEmpty: "当前笔记为空。",
    editorMathRenderError: "TeX 公式降级显示",
    anchorLinkLabel: "视觉定位锚点",
    anchorPreviewLoading: "正在加载预览...",
    anchorPreviewUnavailable: "预览不可用",
    anchorPdfBadge: "PDF 第 {page} 页",
    anchorOpenReader: "在阅读器中打开",
  },
};

/**
 * Resolves the localized dictionary for `MarkdownEditor`.
 *
 * @param locale Active UI locale identifier.
 * @returns Localized `EditorTranslationCatalog`.
 */
export function getEditorTranslations(
  locale: LocaleId,
): EditorTranslationCatalog {
  return EDITOR_I18N_DICTIONARY[locale] ?? EDITOR_I18N_DICTIONARY.en;
}
