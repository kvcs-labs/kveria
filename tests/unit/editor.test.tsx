import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import {
  EditorState,
  EditorView,
  MarkdownEditor,
  computeLivePreviewDecorations,
  computeMarkdownFormatTransaction,
  computeUtf8Sha256Hex,
  createInitialVimState,
  dispatchMarkdownFormat,
  executeVimExCommand,
  jumpToK5CitationSpan,
  k5CitationHighlightExtension,
  k5CitationHighlightField,
  mapK5SpanToEditorRange,
  markdownLivePreviewExtension,
  reduceVimKey,
  setK5CitationHighlights,
  sliceUtf8Span,
  utf16OffsetToUtf8,
  utf8ByteLength,
  utf8OffsetToUtf16,
  verifyK5CitationSpan,
  type K5CitationSpan,
  type VimPreviewState,
} from "../../apps/desktop/src/editor/index.ts";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";

function createHeadlessEditorHarness(initialDoc: string): {
  getState: () => EditorState;
  view: EditorView;
} {
  let state = EditorState.create({
    doc: initialDoc,
    extensions: [k5CitationHighlightExtension],
  });
  const view = {
    get state() {
      return state;
    },
    dispatch(spec: Parameters<EditorState["update"]>[0]) {
      state = state.update(spec).state;
    },
    focus() {},
  } as unknown as EditorView;
  return {
    getState: () => state,
    view,
  };
}

describe("CodeMirror 6 Markdown Editor, K-5 Offsets, Live Preview & Vim", () => {
  test("1. UTF-8 <-> UTF-16 K-5 offset round-trips across ASCII, CJK, and 4-byte emoji", () => {
    const doc = "Hi 你好 🚀 world!";
    // Bytes: "Hi " (3) + "你好" (6) + " " (1) + "🚀" (4) + " world!" (7) = 21
    expect(utf8ByteLength(doc)).toBe(21);
    expect(doc.length).toBe(15); // 🚀 takes 2 UTF-16 code units

    for (let utf16 = 0; utf16 <= doc.length; utf16 += 1) {
      // Skip the mid-surrogate position of 🚀 (index 7; pair occupies [6, 8)).
      if (utf16 === 7) {
        expect(utf16OffsetToUtf8(doc, 7)).toBe(10);
        continue;
      }
      const utf8 = utf16OffsetToUtf8(doc, utf16);
      expect(utf8OffsetToUtf16(doc, utf8)).toBe(utf16);
    }

    // Mid-codepoint UTF-8 offsets snap cleanly back to character boundary.
    expect(utf8OffsetToUtf16(doc, 4)).toBe(3); // inside '你' [3..6)
    expect(utf8OffsetToUtf16(doc, 12)).toBe(6); // inside '🚀' [10..14)
    expect(utf8OffsetToUtf16(doc, -5)).toBe(0);
    expect(utf8OffsetToUtf16(doc, 999)).toBe(doc.length);

    // Slice exact K-5 span covering "🚀 world".
    expect(sliceUtf8Span(doc, 10, 20)).toBe("🚀 world");
    expect(sliceUtf8Span(doc, 3, 9)).toBe("你好");
    expect(sliceUtf8Span(doc, -1, 5)).toBe("");
    expect(sliceUtf8Span(doc, 99, 105)).toBe("");
  });

  test("2. pure TypeScript SHA-256 matches node:crypto across multi-block Unicode payloads", () => {
    const samples = [
      "",
      "abc",
      "Kveria KVCS K-5 知识图谱 🚀",
      "A".repeat(55),
      "B".repeat(56),
      "C".repeat(64),
      "中文🚀BoundaryTest".repeat(16),
    ];
    for (const sample of samples) {
      const expected = createHash("sha256")
        .update(sample, "utf8")
        .digest("hex");
      expect(computeUtf8Sha256Hex(sample)).toBe(expected);
    }
  });

  test("3. verifyK5CitationSpan enforces bounds, exact quote, and quoteSha256 integrity", () => {
    const doc = "Header 🚀\n核心证据: Doyle TMS tracks justifications.";
    const quote = "Doyle TMS tracks justifications.";
    const charStart = utf16OffsetToUtf8(doc, doc.indexOf(quote));
    const charEnd = charStart + utf8ByteLength(quote);
    const validSpan: K5CitationSpan = {
      charStart,
      charEnd,
      quote,
      quoteSha256: computeUtf8Sha256Hex(quote),
    };

    const ok = verifyK5CitationSpan(doc, validSpan);
    expect(ok.valid).toBe(true);
    expect(ok.reason).toBe("ok");
    expect(ok.range).toEqual({
      from: doc.indexOf(quote),
      to: doc.indexOf(quote) + quote.length,
    });

    // Tampered hash fails with hash-mismatch.
    const badHash = verifyK5CitationSpan(doc, {
      ...validSpan,
      quoteSha256: "0".repeat(64),
    });
    expect(badHash.valid).toBe(false);
    expect(badHash.reason).toBe("hash-mismatch");

    // Edited document fails with quote-mismatch.
    const editedDoc = doc.replace("Doyle TMS", "Other TMS");
    const editedCheck = verifyK5CitationSpan(editedDoc, validSpan);
    expect(editedCheck.valid).toBe(false);
    expect(editedCheck.reason).toBe("quote-mismatch");

    // Out-of-bounds or mid-codepoint span returns null from mapK5SpanToEditorRange.
    expect(
      mapK5SpanToEditorRange(doc, { charStart: 8, charEnd: 15 }),
    ).toBeNull();
    expect(
      mapK5SpanToEditorRange(doc, { charStart: 0, charEnd: 9999 }),
    ).toBeNull();
    expect(
      verifyK5CitationSpan(doc, { ...validSpan, charEnd: 9999 }).reason,
    ).toBe("invalid-span-bounds");
  });

  test("4. jumpToK5CitationSpan selects exact UTF-8 span and live edits shift K-5 highlight StateField", () => {
    const doc = "Prefix 🚀\nCited: 证据文本";
    const quote = "证据文本";
    const charStart = utf16OffsetToUtf8(doc, doc.indexOf(quote));
    const charEnd = charStart + utf8ByteLength(quote);
    const span: K5CitationSpan = {
      charStart,
      charEnd,
      quote,
      quoteSha256: computeUtf8Sha256Hex(quote),
    };

    const { getState, view } = createHeadlessEditorHarness(doc);
    const result = jumpToK5CitationSpan(view, span);
    expect(result.valid).toBe(true);
    expect(getState().selection.main.from).toBe(doc.indexOf(quote));
    expect(getState().selection.main.to).toBe(
      doc.indexOf(quote) + quote.length,
    );

    let activeRanges: Array<{ from: number; to: number }> = [];
    getState()
      .field(k5CitationHighlightField)
      .between(0, getState().doc.length, (from, to) => {
        activeRanges.push({ from, to });
      });
    expect(activeRanges).toEqual([
      { from: doc.indexOf(quote), to: doc.indexOf(quote) + quote.length },
    ]);

    // Insert 5 ASCII chars at document start -> highlight range shifts +5 cleanly.
    view.dispatch({ changes: { from: 0, to: 0, insert: "Note " } });
    activeRanges = [];
    getState()
      .field(k5CitationHighlightField)
      .between(0, getState().doc.length, (from, to) => {
        activeRanges.push({ from, to });
      });
    expect(activeRanges).toEqual([
      {
        from: doc.indexOf(quote) + 5,
        to: doc.indexOf(quote) + quote.length + 5,
      },
    ]);

    // Clearing highlights works via setK5CitationHighlights.
    view.dispatch({ effects: setK5CitationHighlights.of([]) });
    activeRanges = [];
    getState()
      .field(k5CitationHighlightField)
      .between(0, getState().doc.length, (from, to) => {
        activeRanges.push({ from, to });
      });
    expect(activeRanges).toEqual([]);
  });

  test("5. Live Preview hides Markdown delimiters when cursor is outside and reveals when inside", () => {
    const doc = [
      "# Heading One",
      "Text with **bold**, *italic*, `code`, and [link](https://kveria.com).",
      "> Quoted line",
      "- [ ] Open task",
      "- [x] Done task",
      "```ts",
      "# Not a heading inside fenced code",
      "```",
    ].join("\n");

    // Cursor on last line (outside all constructs above) -> all syntax delimiters hidden.
    const cursorAtEnd = [{ from: doc.length, to: doc.length }];
    const hiddenSpecs = computeLivePreviewDecorations(doc, cursorAtEnd);

    const hiddenClasses = hiddenSpecs
      .filter((s) => s.kind !== "replace")
      .map((s) => s.className);
    expect(hiddenClasses).toContain("cm-kv-heading-1");
    expect(hiddenClasses).toContain("cm-kv-strong");
    expect(hiddenClasses).toContain("cm-kv-emphasis");
    expect(hiddenClasses).toContain("cm-kv-code");
    expect(hiddenClasses).toContain("cm-kv-link");
    expect(hiddenClasses).toContain("cm-kv-quote");
    expect(hiddenClasses).toContain("cm-kv-task cm-kv-task-preview");
    expect(hiddenClasses).toContain(
      "cm-kv-task cm-kv-task-done cm-kv-task-preview",
    );

    const replacedSlices = hiddenSpecs
      .filter((s) => s.kind === "replace")
      .map((s) => doc.slice(s.from, s.to));
    expect(replacedSlices).toContain("# ");
    expect(replacedSlices).toContain("**");
    expect(replacedSlices).toContain("*");
    expect(replacedSlices).toContain("`");
    expect(replacedSlices).toContain("[");
    expect(replacedSlices).toContain("](https://kveria.com)");
    expect(replacedSlices).toContain("> ");
    expect(replacedSlices).toContain("- [ ] ");
    expect(replacedSlices).toContain("- [x] ");

    // Fenced code comment '# Not a heading...' must NOT produce heading-1.
    const headingLines = hiddenSpecs.filter(
      (s) => s.kind === "line" && s.className === "cm-kv-heading-1",
    );
    expect(headingLines).toHaveLength(1);

    // Move cursor inside **bold** -> ** delimiters are revealed while *italic* stays hidden.
    const boldWordPos = doc.indexOf("bold") + 1;
    const activeBoldSpecs = computeLivePreviewDecorations(doc, [
      { from: boldWordPos, to: boldWordPos },
    ]);
    const activeBoldReplaced = activeBoldSpecs
      .filter((s) => s.kind === "replace")
      .map((s) => doc.slice(s.from, s.to));
    expect(activeBoldReplaced).not.toContain("**");
    expect(activeBoldReplaced).toContain("*");
  });

  test("6. Live Preview CodeMirror extension preserves UTF-8 offsets untouched", () => {
    const doc = "## 标题 🚀\n内容 **强调**";
    const state = EditorState.create({
      doc,
      extensions: [markdownLivePreviewExtension(true)],
    });
    expect(state.doc.toString()).toBe(doc);
    expect(utf8ByteLength(state.doc.toString())).toBe(utf8ByteLength(doc));
  });

  test("7. Mouse/touch toolbar formatting commands transform Markdown and toggle cleanly", () => {
    const base = "Kveria Note";
    const boldTx = computeMarkdownFormatTransaction(
      base,
      { from: 0, to: 6 },
      "bold",
    );
    expect(boldTx.text).toBe("**Kveria** Note");

    // Toggling bold off on inner selection removes **.
    const unboldTx = computeMarkdownFormatTransaction(
      boldTx.text,
      { from: boldTx.selection.anchor, to: boldTx.selection.head },
      "bold",
    );
    expect(unboldTx.text).toBe("Kveria Note");

    expect(
      computeMarkdownFormatTransaction(base, { from: 0, to: 6 }, "italic").text,
    ).toBe("*Kveria* Note");
    expect(
      computeMarkdownFormatTransaction(base, { from: 0, to: 6 }, "code").text,
    ).toBe("`Kveria` Note");
    expect(
      computeMarkdownFormatTransaction(base, { from: 0, to: 6 }, "link").text,
    ).toBe("[Kveria](https://kveria.com) Note");
    expect(
      computeMarkdownFormatTransaction(base, { from: 2, to: 2 }, "heading")
        .text,
    ).toBe("# Kveria Note");
    expect(
      computeMarkdownFormatTransaction(base, { from: 2, to: 2 }, "quote").text,
    ).toBe("> Kveria Note");

    const { getState, view } = createHeadlessEditorHarness(base);
    dispatchMarkdownFormat(view, "checklist");
    expect(getState().doc.toString()).toBe("- [ ] Kveria Note");
    dispatchMarkdownFormat(view, "checklist");
    expect(getState().doc.toString()).toBe("- [x] Kveria Note");
  });

  test("8. Vim preview is strictly disabled by default and never hijacks standard typing", () => {
    const initial = createInitialVimState();
    expect(initial.enabled).toBe(false);
    expect(initial.mode).toBe("disabled");

    const state = EditorState.create({ doc: "hello" });
    for (const key of ["i", "h", "j", "k", "l", "x", "d", ":"]) {
      const step = reduceVimKey(initial, key, state.doc, 0);
      expect(step.handled).toBe(false);
      expect(step.state.enabled).toBe(false);
    }

    // Invalid ex-commands are rejected; valid :vim on / :set novim toggle cleanly.
    const rejected = executeVimExCommand(initial, "vim");
    expect(rejected.state.enabled).toBe(false);
    expect(rejected.state.lastError).toBe("vim");

    const enabled = executeVimExCommand(initial, " :vim  on ");
    expect(enabled.state.enabled).toBe(true);
    expect(enabled.state.mode).toBe("normal");
    expect(enabled.toggledEnabled).toBe(true);

    const disabled = executeVimExCommand(enabled.state, ":set novim");
    expect(disabled.state.enabled).toBe(false);
    expect(disabled.state.mode).toBe("disabled");
    expect(disabled.toggledEnabled).toBe(false);
  });

  test("9. Vim normal/insert/command motions (h/j/k/l/w/b/0/$) and edits (i/a/o/Esc/x/dd)", () => {
    let cmState = EditorState.create({ doc: "alpha beta\ngamma delta" });
    let vim: VimPreviewState = createInitialVimState(true);

    const sendKey = (key: string) => {
      const step = reduceVimKey(
        vim,
        key,
        cmState.doc,
        cmState.selection.main.head,
      );
      vim = step.state;
      if (step.transaction !== undefined) {
        cmState = cmState.update(step.transaction).state;
      }
      return step;
    };

    // w, b, $, 0, l, h, j, k motions
    sendKey("w");
    expect(cmState.selection.main.head).toBe(6); // "beta"
    sendKey("b");
    expect(cmState.selection.main.head).toBe(0); // "alpha"
    sendKey("$");
    expect(cmState.selection.main.head).toBe(10);
    sendKey("0");
    expect(cmState.selection.main.head).toBe(0);
    sendKey("l");
    sendKey("l");
    expect(cmState.selection.main.head).toBe(2);
    sendKey("h");
    expect(cmState.selection.main.head).toBe(1);
    sendKey("j");
    expect(cmState.selection.main.head).toBe(12); // row 2, col 1
    sendKey("k");
    expect(cmState.selection.main.head).toBe(1);

    // x deletes char under cursor
    sendKey("x");
    expect(cmState.doc.toString()).toBe("apha beta\ngamma delta");

    // dd deletes entire line
    sendKey("d");
    expect(vim.pendingOperator).toBe("d");
    sendKey("d");
    expect(cmState.doc.toString()).toBe("gamma delta");

    // i -> insert -> Escape -> normal; a -> insert; o -> newline + insert
    sendKey("i");
    expect(vim.mode).toBe("insert");
    expect(sendKey("z").handled).toBe(false); // insert typing passes to CodeMirror
    sendKey("Escape");
    expect(vim.mode).toBe("normal");

    sendKey("a");
    expect(vim.mode).toBe("insert");
    expect(cmState.selection.main.head).toBe(1);
    sendKey("Escape");

    sendKey("o");
    expect(vim.mode).toBe("insert");
    expect(cmState.doc.toString()).toBe("gamma delta\n");

    // :vim off via command mode disables Vim
    sendKey("Escape");
    sendKey(":");
    for (const ch of "vim off") {
      sendKey(ch);
    }
    expect(vim.mode).toBe("command");
    expect(vim.commandBuffer).toBe(":vim off");
    sendKey("Enter");
    expect(vim.enabled).toBe(false);
    expect(vim.mode).toBe("disabled");
  });

  test("10. MarkdownEditor SSR renders semantic <pre>, toolbar buttons, K-5 badge, and zh-CN labels", () => {
    const doc = "# Hello 🚀\nGrounded span here.";
    const quote = "Grounded span here.";
    const span: K5CitationSpan = {
      charStart: utf16OffsetToUtf8(doc, doc.indexOf(quote)),
      charEnd:
        utf16OffsetToUtf8(doc, doc.indexOf(quote)) + utf8ByteLength(quote),
      quote,
      quoteSha256: computeUtf8Sha256Hex(quote),
    };

    const enHtml = renderToStaticMarkup(
      <MarkdownEditor
        value={doc}
        locale="en"
        livePreviewEnabled={true}
        vimEnabled={false}
        activeCitation={span}
      />,
    );
    expect(enHtml).toContain('data-testid="kveria-editor-ssr"');
    expect(enHtml).toContain('role="toolbar"');
    expect(enHtml).toContain('aria-pressed="true"');
    expect(enHtml).toContain("Heading");
    expect(enHtml).toContain("Bold");
    expect(enHtml).toContain("Checklist");
    expect(enHtml).toContain("K-5 Byte Offset: 0");
    expect(enHtml).toContain("Verified K-5");
    expect(enHtml).toContain("Standard");

    const zhHtml = renderToStaticMarkup(
      <MarkdownEditor
        value={doc}
        locale="zh-CN"
        livePreviewEnabled={false}
        vimEnabled={true}
        activeCitation={{ ...span, quoteSha256: "f".repeat(64) }}
      />,
    );
    expect(zhHtml).toContain("标题");
    expect(zhHtml).toContain("粗体");
    expect(zhHtml).toContain("实时预览");
    expect(zhHtml).toContain('aria-pressed="false"');
    expect(zhHtml).toContain("K-5 字节偏移: 0");
    expect(zhHtml).toContain("哈希不匹配");
    expect(zhHtml).toContain("VIM 普通模式");
  });

  test("11. WorkbenchShell integrates MarkdownEditor when Vault is active without breaking baseline UX", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    const html = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(html).toContain("Quickstart Vault");
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('data-testid="kveria-editor-ssr"');
    expect(html).toContain("Quickstart Knowledge Note");
  });

  test("12. Handles 4-backtick fences, nested/backtick-shielded inline spans, CRLF tasks, and surrogate-safe j/k", () => {
    const fencedAndNested = [
      "````md",
      "```ts",
      "**not-bold**",
      "```",
      "````",
      "**outer `**` and `code` inside**",
      "- [ ]\r",
      "- [x]",
    ].join("\n");

    const specs = computeLivePreviewDecorations(fencedAndNested, [
      { from: 0, to: 0 },
    ]);
    expect(
      specs.some(
        (s) =>
          s.kind === "mark" &&
          s.className === "cm-kv-strong" &&
          fencedAndNested.slice(s.from, s.to) ===
            "outer `**` and `code` inside",
      ),
    ).toBe(true);
    expect(
      specs.some(
        (s) =>
          s.kind === "mark" &&
          s.className === "cm-kv-code" &&
          fencedAndNested.slice(s.from, s.to) === "code",
      ),
    ).toBe(true);
    expect(
      specs.filter(
        (s) => s.kind === "line" && s.className?.includes("cm-kv-task"),
      ),
    ).toHaveLength(2);
    expect(
      specs.some(
        (s) =>
          s.kind === "mark" &&
          fencedAndNested.slice(s.from, s.to) === "not-bold",
      ),
    ).toBe(false);

    // Surrogate-safe vertical Vim j/k across emoji line
    let vimState = EditorState.create({
      doc: "abc\n😀🚀\nxyz",
      selection: { anchor: 1 },
    });
    const vimMode = createInitialVimState(true);
    const downStep = reduceVimKey(vimMode, "j", vimState.doc, 1);
    expect(downStep.transaction).toBeDefined();
    vimState = vimState.update(downStep.transaction!).state;
    const headOnEmojiLine = vimState.selection.main.head;
    const emojiCharCode = vimState.doc.toString().charCodeAt(headOnEmojiLine);
    // Must not land on a UTF-16 low surrogate (0xdc00..0xdfff)
    expect(emojiCharCode < 0xdc00 || emojiCharCode > 0xdfff).toBe(true);
  });
});
