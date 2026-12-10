import { useEffect, useMemo, useRef, useState } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import {
  defaultHighlightStyle,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import type { LocaleId } from "@kveria/core";
import { getEditorTranslations } from "./i18n.ts";
import {
  utf16OffsetToUtf8,
  verifyK5CitationSpan,
  type K5CitationSpan,
} from "./k5-offsets.ts";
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
    readonly seq: number;
  } | null;
  readonly activeCitation?: K5CitationSpan | null;
  readonly onChange?: (nextValue: string) => void;
  readonly onToggleLivePreview?: (nextEnabled: boolean) => void;
  readonly onToggleVim?: (nextEnabled: boolean) => void;
  readonly onCursorUtf8OffsetChange?: (byteOffset: number) => void;
  readonly onViewReady?: (view: EditorView | null) => void;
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
 * Accessible React 19 Markdown editor powered by CodeMirror 6 with Live Preview
 * delimiter hiding, exact KVCS K-5 UTF-8 byte offset tracking, citation span
 * verification, dynamic Obsidian-style font/width/gutter/spellcheck settings,
 * and opt-in Vim modal preview (disabled by default).
 *
 * @param props Component properties.
 * @returns Accessible toolbar, editor viewport, and K-5/Vim status bar.
 */
export function MarkdownEditor({
  value,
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
  onChange,
  onToggleLivePreview,
  onToggleVim,
  onCursorUtf8OffsetChange,
  onViewReady,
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
    onViewReady,
  });
  callbacksRef.current = {
    onChange,
    onToggleVim,
    onCursorUtf8OffsetChange,
    onViewReady,
  };

  const [localLivePreview, setLocalLivePreview] = useState(livePreviewEnabled);
  const effectiveLivePreview =
    onToggleLivePreview !== undefined ? livePreviewEnabled : localLivePreview;
  const [cursorUtf8Offset, setCursorUtf8Offset] = useState(0);
  const [vimStatus, setVimStatus] = useState<VimPreviewState>(() =>
    createInitialVimState(vimEnabled),
  );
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

  const citationVerification = useMemo(() => {
    if (activeCitation === null || activeCitation === undefined) {
      return null;
    }
    return verifyK5CitationSpan(value, activeCitation);
  }, [activeCitation, value]);

  useEffect(() => {
    setVimStatus(createInitialVimState(vimEnabled));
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
        livePreviewCompartment.of(
          markdownLivePreviewExtension(initialConfig.livePreview),
        ),
        k5CitationHighlightExtension,
        vimCompartment.of(
          createVimPreviewExtension({
            enabled: initialConfig.vimEnabled,
            onStatusChange: (nextStatus) => {
              setVimStatus(nextStatus);
            },
            onToggleVim: (nextEnabled) => {
              callbacksRef.current.onToggleVim?.(nextEnabled);
            },
          }),
        ),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const nextDoc = update.state.doc.toString();
            callbacksRef.current.onChange?.(nextDoc);
          }
          if (update.selectionSet || update.docChanged) {
            const docText = update.state.doc.toString();
            const head = update.state.selection.main.head;
            const byteOffset = utf16OffsetToUtf8(docText, head);
            setCursorUtf8Offset(byteOffset);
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
    if (value !== view.state.doc.toString()) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null) {
      return;
    }
    view.dispatch({
      effects: livePreviewCompartmentRef.current.reconfigure(
        markdownLivePreviewExtension(effectiveLivePreview),
      ),
    });
  }, [effectiveLivePreview]);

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
            setVimStatus(nextStatus);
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
    view.dispatch({
      selection: { anchor: clamped, head: clamped },
      effects: EditorView.scrollIntoView(clamped, { y: "start" }),
    });
    view.focus();
  }, [jumpToRequest]);

  const handleToolbarAction = (action: MarkdownFormatAction): void => {
    if (viewRef.current !== null) {
      dispatchMarkdownFormat(viewRef.current, action);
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
  };

  const toolbarButtons: readonly {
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

  const vimBadgeText =
    !vimStatus.enabled || vimStatus.mode === "disabled"
      ? t.vimModeStandard
      : vimStatus.mode === "insert"
        ? t.vimModeInsert
        : vimStatus.mode === "command"
          ? `${t.vimModeCommand} ${vimStatus.commandBuffer}`
          : t.vimModeNormal;

  return (
    <div
      className="kveria-editor-shell kveria-card overflow-hidden"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <div
        role="toolbar"
        aria-label={t.toolbarAriaLabel}
        className="kveria-editor-toolbar flex flex-wrap items-center gap-1.5 border-b px-3 py-2 text-xs"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {toolbarButtons.map((btn) => (
          <button
            key={btn.action}
            type="button"
            onClick={() => handleToolbarAction(btn.action)}
            className="kveria-btn px-2 py-1 font-medium"
          >
            {btn.label}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={effectiveLivePreview}
          onClick={handleToggleLivePreview}
          className="kveria-btn ml-auto px-2.5 py-1 font-semibold"
        >
          {t.actionLivePreview}
        </button>
      </div>

      {showInlineTitle && noteTitle !== undefined && noteTitle.length > 0 && (
        <div
          data-testid="kveria-editor-inline-title"
          className="border-b px-4 py-2 text-sm font-semibold"
          style={{
            borderColor: "var(--border-subtle)",
            color: "var(--text-muted)",
          }}
        >
          {noteTitle}
        </div>
      )}

      <div ref={hostRef} className="kveria-editor-viewport min-h-48 px-3 py-2">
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

      <footer
        className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-1.5 text-xs"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-muted)",
        }}
      >
        <div className="flex items-center gap-3">
          <span data-testid="kveria-k5-offset">
            {t.k5ByteOffsetLabel}: {cursorUtf8Offset}
          </span>
          {citationVerification === null ? (
            <span data-testid="kveria-k5-badge" data-status="none">
              {t.k5NoCitationBadge}
            </span>
          ) : citationVerification.valid ? (
            <span
              data-testid="kveria-k5-badge"
              data-status="verified"
              className="font-semibold"
              style={{ color: "var(--accent-primary)" }}
            >
              {t.k5VerifiedBadge}
            </span>
          ) : (
            <span
              data-testid="kveria-k5-badge"
              data-status="mismatch"
              className="font-semibold"
              style={{ color: "var(--status-danger)" }}
            >
              {t.k5MismatchBadge}
            </span>
          )}
        </div>
        <span data-testid="kveria-vim-badge">{vimBadgeText}</span>
      </footer>
    </div>
  );
}
