import { useEffect, useRef, useState } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import {
  defaultHighlightStyle,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import {
  Annotation,
  Compartment,
  EditorState,
  type Extension,
} from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import type { LocaleId } from "@kveria/core";
import {
  extractAttachmentFilesFromDataTransfer,
  processEditorAttachmentTransfer,
  type EditorImageUrlResolver,
  type EditorPasteOrDropAttachmentHandler,
} from "./attachments.ts";
import type { AnchorPreviewResolver } from "./AnchorLinkPreview.tsx";
import { getEditorTranslations } from "./i18n.ts";
import { utf16OffsetToUtf8, type K5CitationSpan } from "./k5-offsets.ts";
import {
  jumpToK5CitationSpan,
  k5CitationHighlightExtension,
  markdownLivePreviewExtension,
  setK5CitationHighlights,
  type SelectionInterval,
} from "./live-preview.ts";
import {
  createInitialVimState,
  createVimPreviewExtension,
  type VimPreviewState,
} from "./vim-mode.ts";

/** Supported mouse/touch toolbar Markdown formatting actions. */
export type MarkdownFormatAction =
  "heading" | "bold" | "italic" | "code" | "quote" | "link" | "checklist";

/** Minimal CodeMirror-compatible document mutation produced by a toolbar action. */
export interface MarkdownFormatTransaction {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
  readonly selection: { readonly anchor: number; readonly head: number };
  readonly text: string;
}

/** Props accepted by `MarkdownEditor`. */
export interface MarkdownEditorProps {
  readonly value: string;
  readonly documentKey?: string | null;
  readonly locale: LocaleId;
  readonly livePreviewEnabled?: boolean;
  readonly vimEnabled?: boolean;
  readonly showLineNumbers?: boolean;
  readonly spellcheck?: boolean;
  readonly autoPairBrackets?: boolean;
  readonly tabSize?: number;
  readonly showInlineTitle?: boolean;
  readonly noteTitle?: string;
  readonly jumpToRequest?: {
    readonly offset: number;
    readonly length?: number;
    readonly seq: number;
  } | null;
  readonly activeCitation?: K5CitationSpan | null;
  readonly compressOversizedImages?: boolean;
  readonly imageCompressionThresholdBytes?: number;
  readonly onChange?: (nextValue: string) => void;
  readonly onToggleLivePreview?: (nextEnabled: boolean) => void;
  readonly onToggleVim?: (nextEnabled: boolean) => void;
  readonly onCursorUtf8OffsetChange?: (byteOffset: number) => void;
  readonly onVimStatusChange?: (status: VimPreviewState) => void;
  readonly onViewReady?: (view: EditorView | null) => void;
  readonly onPasteOrDropAttachment?: EditorPasteOrDropAttachmentHandler;
  readonly resolveImageUrl?: EditorImageUrlResolver;
  readonly resolveAnchorPreview?: AnchorPreviewResolver;
  readonly onJumpToAnchor?: (uri: string) => void;
}

const externalSyncAnnotation = Annotation.define<boolean>();

function computeMinimalTextChange(
  previousText: string,
  nextText: string,
): { readonly from: number; readonly to: number; readonly insert: string } {
  const prevLen = previousText.length;
  const nextLen = nextText.length;
  const minLen = Math.min(prevLen, nextLen);
  let prefix = 0;
  while (
    prefix < minLen &&
    previousText.charCodeAt(prefix) === nextText.charCodeAt(prefix)
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    previousText.charCodeAt(prevLen - 1 - suffix) ===
      nextText.charCodeAt(nextLen - 1 - suffix)
  ) {
    suffix += 1;
  }

  return {
    from: prefix,
    to: prevLen - suffix,
    insert: nextText.slice(prefix, nextLen - suffix),
  };
}

const AUTO_PAIR_MAP: Readonly<Record<string, string>> = {
  "(": ")",
  "[": "]",
  "{": "}",
  '"': '"',
  "'": "'",
  "`": "`",
};

function createAutoPairExtension(enabled: boolean): Extension {
  if (!enabled) {
    return [];
  }
  return EditorView.inputHandler.of((view, from, to, text) => {
    const close = AUTO_PAIR_MAP[text];
    if (close === undefined) {
      return false;
    }
    const selected = view.state.sliceDoc(from, to);
    view.dispatch({
      changes: { from, to, insert: `${text}${selected}${close}` },
      selection:
        from === to
          ? { anchor: from + 1, head: from + 1 }
          : { anchor: from + 1, head: from + 1 + selected.length },
    });
    return true;
  });
}

const KVERIA_CODEMIRROR_THEME = EditorView.theme({
  "&": {
    backgroundColor: "transparent",
    color: "var(--text-primary)",
    fontSize: "var(--kveria-font-editor-size, 0.9375rem)",
    lineHeight: "var(--kveria-editor-line-height, 1.65)",
    minHeight: "16rem",
  },
  "&.cm-focused": {
    outline: "2px solid var(--accent-primary)",
    outlineOffset: "2px",
  },
  ".cm-scroller": {
    fontFamily:
      "var(--kveria-font-editor, ui-sans-serif, system-ui, -apple-system, sans-serif)",
  },
  ".cm-content": {
    caretColor: "var(--accent-primary)",
    maxWidth: "var(--kveria-editor-max-width, 56rem)",
    marginInline: "auto",
  },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--text-muted)",
    borderRight: "1px solid var(--border-subtle)",
    fontFamily:
      "var(--kveria-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
    fontSize: "var(--kveria-font-mono-size, 12px)",
  },
  ".cm-widgetBuffer": {
    display: "inline",
    verticalAlign: "baseline",
    height: "1em",
    width: "0",
  },
  ".cm-kv-heading-1, .cm-kv-heading-2, .cm-kv-heading-3, .cm-kv-heading-4, .cm-kv-heading-5, .cm-kv-heading-6":
    {
      fontWeight: "700",
      color: "var(--text-primary)",
      letterSpacing: "-0.01em",
    },
  ".cm-kv-heading-1": { fontSize: "1.5rem", lineHeight: "1.3" },
  ".cm-kv-heading-2": { fontSize: "1.3rem", lineHeight: "1.35" },
  ".cm-kv-heading-3": { fontSize: "1.15rem" },
  ".cm-kv-heading-4, .cm-kv-heading-5, .cm-kv-heading-6": { fontSize: "1rem" },
  ".cm-kv-strong": { fontWeight: "700" },
  ".cm-kv-emphasis": { fontStyle: "italic" },
  ".cm-kv-code": {
    fontFamily:
      "var(--kveria-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
    fontSize: "0.875em",
    backgroundColor: "var(--surface-code)",
    borderRadius: "0.25rem",
    padding: "0.1em 0.3em",
  },
  ".cm-kv-link": {
    color: "var(--accent-primary)",
    textDecoration: "underline",
    textUnderlineOffset: "2px",
  },
  ".cm-kv-quote": {
    borderLeft: "3px solid var(--accent-primary)",
    paddingLeft: "0.75rem",
    color: "var(--text-muted)",
  },
  ".cm-kv-task-preview::before": {
    content: '"\\2610 "',
    color: "var(--accent-primary)",
    fontWeight: "600",
  },
  ".cm-kv-task-done.cm-kv-task-preview::before": {
    content: '"\\2611 "',
  },
  ".cm-kv-task-done": {
    color: "var(--text-muted)",
    textDecoration: "line-through",
  },
  ".cm-kv-k5-highlight": {
    backgroundColor: "var(--surface-k5-highlight)",
    borderBottom: "2px solid var(--border-k5-highlight)",
    borderRadius: "0.2rem",
  },
  ".cm-kv-image-preview": {
    display: "inline-block",
    marginBlock: "0.35rem",
    maxWidth: "100%",
    borderRadius: "0.5rem",
    overflow: "hidden",
    border: "1px solid var(--border-subtle)",
    backgroundColor: "var(--surface-panel)",
  },
  ".cm-kv-image-el": {
    display: "block",
    maxWidth: "100%",
    maxHeight: "24rem",
    objectFit: "contain",
  },
  ".cm-kv-image-blocked": {
    display: "inline-block",
    padding: "0.15rem 0.45rem",
    borderRadius: "0.25rem",
    fontSize: "0.85em",
    color: "var(--text-muted)",
    border: "1px dashed var(--border-subtle)",
  },
});

function getLineBoundsAt(
  docText: string,
  pos: number,
): { readonly from: number; readonly to: number } {
  const safePos = Math.max(0, Math.min(pos, docText.length));
  const prevNl = docText.lastIndexOf("\n", safePos - 1);
  const from = prevNl === -1 ? 0 : prevNl + 1;
  const nextNl = docText.indexOf("\n", safePos);
  const to = nextNl === -1 ? docText.length : nextNl;
  return { from, to };
}

function computeWrappedFormat(
  docText: string,
  from: number,
  to: number,
  openDelim: string,
  closeDelim: string,
  placeholder: string,
): MarkdownFormatTransaction {
  const selected = docText.slice(from, to);
  if (from === to) {
    const insert = `${openDelim}${placeholder}${closeDelim}`;
    const anchor = from + openDelim.length;
    const head = anchor + placeholder.length;
    return {
      from,
      to,
      insert,
      selection: { anchor, head },
      text: `${docText.slice(0, from)}${insert}${docText.slice(to)}`,
    };
  }

  const wrappedInside =
    selected.startsWith(openDelim) &&
    selected.endsWith(closeDelim) &&
    selected.length >= openDelim.length + closeDelim.length;

  if (wrappedInside) {
    const inner = selected.slice(
      openDelim.length,
      selected.length - closeDelim.length,
    );
    return {
      from,
      to,
      insert: inner,
      selection: { anchor: from, head: from + inner.length },
      text: `${docText.slice(0, from)}${inner}${docText.slice(to)}`,
    };
  }

  const hasOuterOpen =
    from >= openDelim.length &&
    docText.slice(from - openDelim.length, from) === openDelim;
  const hasOuterClose =
    docText.slice(to, to + closeDelim.length) === closeDelim;

  if (hasOuterOpen && hasOuterClose) {
    const outerFrom = from - openDelim.length;
    const outerTo = to + closeDelim.length;
    return {
      from: outerFrom,
      to: outerTo,
      insert: selected,
      selection: { anchor: outerFrom, head: outerFrom + selected.length },
      text: `${docText.slice(0, outerFrom)}${selected}${docText.slice(outerTo)}`,
    };
  }

  const insert = `${openDelim}${selected}${closeDelim}`;
  const anchor = from + openDelim.length;
  const head = anchor + selected.length;
  return {
    from,
    to,
    insert,
    selection: { anchor, head },
    text: `${docText.slice(0, from)}${insert}${docText.slice(to)}`,
  };
}

function computeLinePrefixFormat(
  docText: string,
  from: number,
  to: number,
  action: "heading" | "quote" | "checklist",
): MarkdownFormatTransaction {
  const startBounds = getLineBoundsAt(docText, from);
  const endBounds = getLineBoundsAt(docText, to);
  const blockFrom = startBounds.from;
  const blockTo = endBounds.to;
  const blockText = docText.slice(blockFrom, blockTo);
  const lines = blockText.split("\n");

  let transformedLines: string[];
  if (action === "heading") {
    transformedLines = lines.map((line) => {
      const match = /^(#{1,6})([ \t]+)(.*)$/.exec(line);
      if (match === null) {
        return `# ${line}`;
      }
      const hashes = match[1] ?? "#";
      const rest = match[3] ?? "";
      if (hashes.length >= 6) {
        return rest;
      }
      return `${hashes}# ${rest}`;
    });
  } else if (action === "quote") {
    const allQuoted = lines.every((line) => /^>[ \t]?/.test(line));
    transformedLines = lines.map((line) =>
      allQuoted
        ? line.replace(/^>[ \t]?/, "")
        : /^>[ \t]?/.test(line)
          ? line
          : `> ${line}`,
    );
  } else {
    transformedLines = lines.map((line) => {
      if (/^[-*+][ \t]+\[ \][ \t]?/.test(line)) {
        return line.replace(/^[-*+][ \t]+\[ \][ \t]?/, "- [x] ");
      }
      if (/^[-*+][ \t]+\[[xX]\][ \t]?/.test(line)) {
        return line.replace(/^[-*+][ \t]+\[[xX]\][ \t]?/, "");
      }
      return `- [ ] ${line}`;
    });
  }

  const insert = transformedLines.join("\n");
  const nextEnd = blockFrom + insert.length;
  return {
    from: blockFrom,
    to: blockTo,
    insert,
    selection: { anchor: nextEnd, head: nextEnd },
    text: `${docText.slice(0, blockFrom)}${insert}${docText.slice(blockTo)}`,
  };
}

/**
 * Pure Markdown formatting helper computing minimal CodeMirror change ranges
 * and updated UTF-16 selection bounds for mouse/touch toolbar actions.
 *
 * @param docText Current UTF-16 Markdown text.
 * @param selection Current selection interval `{ from, to }`.
 * @param action Toolbar formatting command.
 * @returns Computed `MarkdownFormatTransaction`.
 */
export function computeMarkdownFormatTransaction(
  docText: string,
  selection: SelectionInterval,
  action: MarkdownFormatAction,
): MarkdownFormatTransaction {
  const from = Math.max(
    0,
    Math.min(selection.from, selection.to, docText.length),
  );
  const to = Math.max(
    from,
    Math.min(Math.max(selection.from, selection.to), docText.length),
  );

  switch (action) {
    case "bold":
      return computeWrappedFormat(docText, from, to, "**", "**", "bold");
    case "italic":
      return computeWrappedFormat(docText, from, to, "*", "*", "italic");
    case "code":
      return computeWrappedFormat(docText, from, to, "`", "`", "code");
    case "link": {
      const selected = docText.slice(from, to);
      if (from === to) {
        const insert = "[link](https://kveria.com)";
        return {
          from,
          to,
          insert,
          selection: { anchor: from + 1, head: from + 5 },
          text: `${docText.slice(0, from)}${insert}${docText.slice(to)}`,
        };
      }
      const insert = `[${selected}](https://kveria.com)`;
      const urlStart = from + selected.length + 3;
      return {
        from,
        to,
        insert,
        selection: {
          anchor: urlStart,
          head: urlStart + "https://kveria.com".length,
        },
        text: `${docText.slice(0, from)}${insert}${docText.slice(to)}`,
      };
    }
    case "heading":
    case "quote":
    case "checklist":
      return computeLinePrefixFormat(docText, from, to, action);
  }
}

/**
 * Dispatches a Markdown toolbar formatting transaction onto a live CodeMirror `EditorView`.
 *
 * @param view Live CodeMirror `EditorView`.
 * @param action Toolbar formatting action.
 * @returns Resulting `MarkdownFormatTransaction`.
 */
export function dispatchMarkdownFormat(
  view: EditorView,
  action: MarkdownFormatAction,
): MarkdownFormatTransaction {
  const main = view.state.selection.main;
  const tx = computeMarkdownFormatTransaction(
    view.state.doc.toString(),
    { from: main.from, to: main.to },
    action,
  );
  view.dispatch({
    changes: { from: tx.from, to: tx.to, insert: tx.insert },
    selection: tx.selection,
  });
  view.focus();
  return tx;
}

/**
 * Accessible borderless React 19 Markdown editor powered by CodeMirror 6 with
 * Live Preview delimiter hiding, `/` slash formatting menu, exact KVCS K-5
 * UTF-8 byte offset tracking, dynamic Obsidian-style font/width/gutter/spellcheck
 * settings, and opt-in Vim modal preview (disabled by default).
 *
 * @param props Component properties.
 * @returns Borderless editor viewport with contextual slash menu.
 */
export function MarkdownEditor({
  value,
  documentKey,
  locale,
  livePreviewEnabled = true,
  vimEnabled = false,
  showLineNumbers = false,
  spellcheck = false,
  autoPairBrackets = true,
  tabSize = 2,
  showInlineTitle = false,
  noteTitle,
  jumpToRequest = null,
  activeCitation = null,
  compressOversizedImages = false,
  imageCompressionThresholdBytes,
  onChange,
  onToggleLivePreview,
  onToggleVim,
  onCursorUtf8OffsetChange,
  onVimStatusChange,
  onViewReady,
  onPasteOrDropAttachment,
  resolveImageUrl,
  resolveAnchorPreview,
  onJumpToAnchor,
}: MarkdownEditorProps) {
  const t = getEditorTranslations(locale);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const livePreviewCompartmentRef = useRef(new Compartment());
  const vimCompartmentRef = useRef(new Compartment());
  const ariaCompartmentRef = useRef(new Compartment());
  const lineNumbersCompartmentRef = useRef(new Compartment());
  const tabSizeCompartmentRef = useRef(new Compartment());
  const autoPairCompartmentRef = useRef(new Compartment());

  const callbacksRef = useRef({
    onChange,
    onToggleVim,
    onCursorUtf8OffsetChange,
    onVimStatusChange,
    onViewReady,
    onPasteOrDropAttachment,
    resolveImageUrl,
    resolveAnchorPreview,
    onJumpToAnchor,
    locale,
    compressOversizedImages,
    imageCompressionThresholdBytes,
  });
  callbacksRef.current = {
    onChange,
    onToggleVim,
    onCursorUtf8OffsetChange,
    onVimStatusChange,
    onViewReady,
    onPasteOrDropAttachment,
    resolveImageUrl,
    resolveAnchorPreview,
    onJumpToAnchor,
    locale,
    compressOversizedImages,
    imageCompressionThresholdBytes,
  };

  const [localLivePreview, setLocalLivePreview] = useState(livePreviewEnabled);
  const effectiveLivePreview =
    onToggleLivePreview !== undefined ? livePreviewEnabled : localLivePreview;
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const slashTriggerPosRef = useRef<number | null>(null);
  const prevDocumentKeyRef = useRef<string | null | undefined>(documentKey);
  const initialMountConfigRef = useRef({
    value,
    livePreview: effectiveLivePreview,
    vimEnabled,
    ariaLabel: t.editorAriaLabel,
    showLineNumbers,
    spellcheck,
    autoPairBrackets,
    tabSize,
  });

  useEffect(() => {
    const nextStatus = createInitialVimState(vimEnabled);
    callbacksRef.current.onVimStatusChange?.(nextStatus);
  }, [vimEnabled]);

  useEffect(() => {
    if (typeof window === "undefined" || hostRef.current === null) {
      return;
    }
    const host = hostRef.current;
    const livePreviewCompartment = livePreviewCompartmentRef.current;
    const vimCompartment = vimCompartmentRef.current;
    const ariaCompartment = ariaCompartmentRef.current;
    const lineNumbersCompartment = lineNumbersCompartmentRef.current;
    const tabSizeCompartment = tabSizeCompartmentRef.current;
    const autoPairCompartment = autoPairCompartmentRef.current;
    const initialConfig = initialMountConfigRef.current;

    const state = EditorState.create({
      doc: initialConfig.value,
      extensions: [
        history(),
        search(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        markdown(),
        EditorView.lineWrapping,
        KVERIA_CODEMIRROR_THEME,
        lineNumbersCompartment.of(
          initialConfig.showLineNumbers ? lineNumbers() : [],
        ),
        tabSizeCompartment.of([
          EditorState.tabSize.of(initialConfig.tabSize),
          indentUnit.of(" ".repeat(initialConfig.tabSize)),
        ]),
        autoPairCompartment.of(
          createAutoPairExtension(initialConfig.autoPairBrackets),
        ),
        ariaCompartment.of(
          EditorView.contentAttributes.of({
            "aria-label": initialConfig.ariaLabel,
            spellcheck: initialConfig.spellcheck ? "true" : "false",
          }),
        ),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        EditorView.domEventHandlers({
          keydown: (event) => {
            if (event.key === "Escape" && slashTriggerPosRef.current !== null) {
              slashTriggerPosRef.current = null;
              setSlashMenuOpen(false);
              event.stopPropagation();
              return true;
            }
            return false;
          },
          paste: (event, view) => {
            const handler = callbacksRef.current.onPasteOrDropAttachment;
            if (handler === undefined) {
              return false;
            }
            const files = extractAttachmentFilesFromDataTransfer(
              event.clipboardData,
            );
            if (files.length === 0) {
              return false;
            }
            event.preventDefault();
            void processEditorAttachmentTransfer({
              view,
              dataTransfer: event.clipboardData,
              isClipboardPaste: true,
              compressOversizedImages:
                callbacksRef.current.compressOversizedImages,
              compressionThresholdBytes:
                callbacksRef.current.imageCompressionThresholdBytes,
              onSaveAttachment: handler,
            });
            return true;
          },
          dragenter: (event) => {
            if (callbacksRef.current.onPasteOrDropAttachment === undefined) {
              return false;
            }
            const files = extractAttachmentFilesFromDataTransfer(
              event.dataTransfer,
            );
            if (files.length === 0) {
              return false;
            }
            event.preventDefault();
            event.stopPropagation();
            return true;
          },
          dragover: (event) => {
            if (callbacksRef.current.onPasteOrDropAttachment === undefined) {
              return false;
            }
            const files = extractAttachmentFilesFromDataTransfer(
              event.dataTransfer,
            );
            if (files.length > 0) {
              event.preventDefault();
              event.stopPropagation();
              return true;
            }
            return false;
          },
          drop: (event, view) => {
            const handler = callbacksRef.current.onPasteOrDropAttachment;
            if (handler === undefined) {
              return false;
            }
            const files = extractAttachmentFilesFromDataTransfer(
              event.dataTransfer,
            );
            if (files.length === 0) {
              return false;
            }
            event.preventDefault();
            event.stopPropagation();
            const dropPos =
              view.posAtCoords({ x: event.clientX, y: event.clientY }) ??
              undefined;
            void processEditorAttachmentTransfer({
              view,
              dataTransfer: event.dataTransfer,
              isClipboardPaste: false,
              targetPos: dropPos,
              compressOversizedImages:
                callbacksRef.current.compressOversizedImages,
              compressionThresholdBytes:
                callbacksRef.current.imageCompressionThresholdBytes,
              onSaveAttachment: handler,
            });
            return true;
          },
        }),
        livePreviewCompartment.of(
          markdownLivePreviewExtension({
            enabled: initialConfig.livePreview,
            locale: callbacksRef.current.locale,
            resolveImageUrl: (rawSrc) =>
              callbacksRef.current.resolveImageUrl !== undefined
                ? callbacksRef.current.resolveImageUrl(rawSrc)
                : rawSrc,
            resolveAnchorPreview: (uri) =>
              callbacksRef.current.resolveAnchorPreview !== undefined
                ? callbacksRef.current.resolveAnchorPreview(uri)
                : null,
            onJumpToAnchor: (uri) => {
              callbacksRef.current.onJumpToAnchor?.(uri);
            },
          }),
        ),
        k5CitationHighlightExtension,
        vimCompartment.of(
          createVimPreviewExtension({
            enabled: initialConfig.vimEnabled,
            onStatusChange: (nextStatus) => {
              callbacksRef.current.onVimStatusChange?.(nextStatus);
            },
            onToggleVim: (nextEnabled) => {
              callbacksRef.current.onToggleVim?.(nextEnabled);
            },
          }),
        ),
        EditorView.updateListener.of((update) => {
          const isExternalSync = update.transactions.some(
            (tr) => tr.annotation(externalSyncAnnotation) === true,
          );
          if (update.docChanged && !isExternalSync) {
            const nextDoc = update.state.doc.toString();
            callbacksRef.current.onChange?.(nextDoc);
            const head = update.state.selection.main.head;
            if (head > 0 && nextDoc[head - 1] === "/") {
              const prevChar = head > 1 ? nextDoc[head - 2] : "\n";
              if (prevChar === "\n" || prevChar === " " || prevChar === "\t") {
                slashTriggerPosRef.current = head - 1;
                setSlashMenuOpen(true);
              }
            } else {
              slashTriggerPosRef.current = null;
              setSlashMenuOpen(false);
            }
          }
          if (update.selectionSet || update.docChanged) {
            const docText = update.state.doc.toString();
            const head = update.state.selection.main.head;
            const byteOffset = utf16OffsetToUtf8(docText, head);
            callbacksRef.current.onCursorUtf8OffsetChange?.(byteOffset);
          }
        }),
      ],
    });

    const shadowRoot =
      typeof host.attachShadow === "function"
        ? (host.shadowRoot ?? host.attachShadow({ mode: "open" }))
        : null;
    const view =
      shadowRoot !== null
        ? new EditorView({ state, parent: shadowRoot, root: shadowRoot })
        : new EditorView({ state, parent: host });
    viewRef.current = view;
    callbacksRef.current.onViewReady?.(view);

    return () => {
      callbacksRef.current.onViewReady?.(null);
      viewRef.current = null;
      view.destroy();
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null) {
      return;
    }
    const isSameDocument = prevDocumentKeyRef.current === documentKey;
    prevDocumentKeyRef.current = documentKey;

    const currentDoc = view.state.doc.toString();
    if (value === currentDoc) {
      return;
    }

    if (!isSameDocument) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        selection: { anchor: 0, head: 0 },
        annotations: externalSyncAnnotation.of(true),
      });
      view.scrollDOM.scrollTop = 0;
      view.scrollDOM.scrollLeft = 0;
      return;
    }

    const prevSelection = view.state.selection.main;
    const prevScrollTop = view.scrollDOM.scrollTop;
    const prevScrollLeft = view.scrollDOM.scrollLeft;
    const ancestorScrolls: Array<{
      readonly el: HTMLElement;
      readonly top: number;
      readonly left: number;
    }> = [];
    let cursorEl: HTMLElement | null = hostRef.current?.parentElement ?? null;
    while (cursorEl !== null) {
      if (
        cursorEl.scrollHeight > cursorEl.clientHeight ||
        cursorEl.scrollTop > 0 ||
        cursorEl.scrollLeft > 0
      ) {
        ancestorScrolls.push({
          el: cursorEl,
          top: cursorEl.scrollTop,
          left: cursorEl.scrollLeft,
        });
      }
      cursorEl = cursorEl.parentElement;
    }

    const diff = computeMinimalTextChange(currentDoc, value);
    const nextLength = value.length;
    const clampedAnchor = Math.max(
      0,
      Math.min(nextLength, prevSelection.anchor),
    );
    const clampedHead = Math.max(0, Math.min(nextLength, prevSelection.head));

    view.dispatch({
      changes: diff,
      selection: { anchor: clampedAnchor, head: clampedHead },
      scrollIntoView: false,
      annotations: externalSyncAnnotation.of(true),
    });

    const restoreScroll = (): void => {
      view.scrollDOM.scrollTop = prevScrollTop;
      view.scrollDOM.scrollLeft = prevScrollLeft;
      for (const snap of ancestorScrolls) {
        snap.el.scrollTop = snap.top;
        snap.el.scrollLeft = snap.left;
      }
    };
    const scheduledKey = documentKey;
    restoreScroll();
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (
          viewRef.current === view &&
          prevDocumentKeyRef.current === scheduledKey
        ) {
          restoreScroll();
        }
      });
    }
  }, [value, documentKey]);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null) {
      return;
    }
    view.dispatch({
      effects: livePreviewCompartmentRef.current.reconfigure(
        markdownLivePreviewExtension({
          enabled: effectiveLivePreview,
          locale: callbacksRef.current.locale,
          resolveImageUrl: (rawSrc) =>
            callbacksRef.current.resolveImageUrl !== undefined
              ? callbacksRef.current.resolveImageUrl(rawSrc)
              : rawSrc,
          resolveAnchorPreview: (uri) =>
            callbacksRef.current.resolveAnchorPreview !== undefined
              ? callbacksRef.current.resolveAnchorPreview(uri)
              : null,
          onJumpToAnchor: (uri) => {
            callbacksRef.current.onJumpToAnchor?.(uri);
          },
        }),
      ),
    });
  }, [effectiveLivePreview, resolveImageUrl, locale]);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null) {
      return;
    }
    view.dispatch({
      effects: vimCompartmentRef.current.reconfigure(
        createVimPreviewExtension({
          enabled: vimEnabled,
          onStatusChange: (nextStatus) => {
            callbacksRef.current.onVimStatusChange?.(nextStatus);
          },
          onToggleVim: (nextEnabled) => {
            callbacksRef.current.onToggleVim?.(nextEnabled);
          },
        }),
      ),
    });
  }, [vimEnabled]);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null) {
      return;
    }
    view.dispatch({
      effects: [
        lineNumbersCompartmentRef.current.reconfigure(
          showLineNumbers ? lineNumbers() : [],
        ),
        tabSizeCompartmentRef.current.reconfigure([
          EditorState.tabSize.of(tabSize),
          indentUnit.of(" ".repeat(Math.max(1, Math.min(8, tabSize)))),
        ]),
        autoPairCompartmentRef.current.reconfigure(
          createAutoPairExtension(autoPairBrackets),
        ),
        ariaCompartmentRef.current.reconfigure(
          EditorView.contentAttributes.of({
            "aria-label": t.editorAriaLabel,
            spellcheck: spellcheck ? "true" : "false",
          }),
        ),
      ],
    });
  }, [
    showLineNumbers,
    tabSize,
    autoPairBrackets,
    spellcheck,
    t.editorAriaLabel,
  ]);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null) {
      return;
    }
    if (activeCitation === null || activeCitation === undefined) {
      view.dispatch({
        effects: setK5CitationHighlights.of([]),
      });
      return;
    }
    jumpToK5CitationSpan(view, activeCitation);
  }, [activeCitation]);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null || jumpToRequest === null) {
      return;
    }
    const clamped = Math.max(
      0,
      Math.min(view.state.doc.length, jumpToRequest.offset),
    );
    const spanLen =
      jumpToRequest.length !== undefined && jumpToRequest.length > 0
        ? jumpToRequest.length
        : 0;
    const head = Math.max(
      clamped,
      Math.min(view.state.doc.length, clamped + spanLen),
    );
    view.dispatch({
      selection: { anchor: clamped, head },
      effects: EditorView.scrollIntoView(clamped, { y: "start" }),
    });
    view.focus();
  }, [jumpToRequest]);

  const handleSlashAction = (action: MarkdownFormatAction): void => {
    const view = viewRef.current;
    const triggerPos = slashTriggerPosRef.current;
    slashTriggerPosRef.current = null;
    setSlashMenuOpen(false);

    if (view !== null) {
      if (
        triggerPos !== null &&
        triggerPos >= 0 &&
        triggerPos < view.state.doc.length &&
        view.state.sliceDoc(triggerPos, triggerPos + 1) === "/"
      ) {
        view.dispatch({
          changes: { from: triggerPos, to: triggerPos + 1, insert: "" },
          selection: { anchor: triggerPos, head: triggerPos },
        });
      }
      dispatchMarkdownFormat(view, action);
      return;
    }
    const tx = computeMarkdownFormatTransaction(
      value,
      { from: value.length, to: value.length },
      action,
    );
    onChange?.(tx.text);
  };

  const handleToggleLivePreview = (): void => {
    const next = !effectiveLivePreview;
    if (onToggleLivePreview !== undefined) {
      onToggleLivePreview(next);
    } else {
      setLocalLivePreview(next);
    }
    setSlashMenuOpen(false);
  };

  const slashMenuButtons: readonly {
    readonly action: MarkdownFormatAction;
    readonly label: string;
  }[] = [
    { action: "heading", label: t.actionHeading },
    { action: "bold", label: t.actionBold },
    { action: "italic", label: t.actionItalic },
    { action: "code", label: t.actionCode },
    { action: "quote", label: t.actionQuote },
    { action: "link", label: t.actionLink },
    { action: "checklist", label: t.actionChecklist },
  ];

  return (
    <div
      data-testid="kveria-editor-borderless"
      className="kveria-editor-shell relative flex min-h-0 flex-1 flex-col"
      style={{ color: "var(--text-primary)" }}
      onKeyDown={(event) => {
        if (slashMenuOpen && event.key === "Escape") {
          event.stopPropagation();
          slashTriggerPosRef.current = null;
          setSlashMenuOpen(false);
          viewRef.current?.focus();
        }
      }}
    >
      {showInlineTitle && noteTitle !== undefined && noteTitle.length > 0 && (
        <h1
          data-testid="kveria-editor-inline-title"
          className="px-4 pt-2 text-lg font-bold tracking-tight"
          style={{ color: "var(--text-primary)" }}
        >
          {noteTitle}
        </h1>
      )}

      <div
        ref={hostRef}
        className="kveria-editor-viewport min-h-48 flex-1 px-4 py-2"
      >
        {typeof window === "undefined" && (
          <pre
            data-testid="kveria-editor-ssr"
            aria-label={t.editorAriaLabel}
            className="whitespace-pre-wrap font-mono text-sm"
          >
            {value}
          </pre>
        )}
      </div>

      {slashMenuOpen && (
        <div
          role="menu"
          aria-label={t.toolbarAriaLabel}
          data-testid="kveria-editor-slash-menu"
          className="kveria-slash-menu mx-4 mb-2 flex flex-wrap items-center gap-1 text-xs"
        >
          {slashMenuButtons.map((btn) => (
            <button
              key={btn.action}
              type="button"
              role="menuitem"
              data-testid={`kveria-slash-${btn.action}`}
              onClick={() => handleSlashAction(btn.action)}
              className="kveria-btn px-2 py-1 font-medium"
            >
              {btn.label}
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            aria-pressed={effectiveLivePreview}
            onClick={handleToggleLivePreview}
            className="kveria-btn ml-auto px-2.5 py-1 font-semibold"
          >
            {t.actionLivePreview}
          </button>
        </div>
      )}
    </div>
  );
}
