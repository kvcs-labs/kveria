import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEMO_READER_ANCHORS,
  DEMO_READER_PAGES,
  EbookReader,
  MultimodalReader,
  type EbookDocument,
} from "@kveria/reader";
import { findLeafById } from "@kveria/panel-wm";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import { getWorkbenchTranslations } from "../../apps/desktop/src/workbench/i18n.ts";

const FULLSCREEN_BOOK: EbookDocument = {
  format: "epub",
  metadata: {
    title: "Fullscreen Book",
    authors: ["Ada Lovelace"],
    language: "en",
    publisher: "Kveria Press",
  },
  chapters: [
    {
      id: "chapter-0",
      title: "Chapter One",
      blocks: [{ id: "p1", kind: "paragraph", text: "First chapter text." }],
    },
    {
      id: "chapter-1",
      title: "Chapter Two",
      blocks: [{ id: "p2", kind: "paragraph", text: "Second chapter text." }],
    },
  ],
  toc: [],
  tocFlat: [
    { id: "toc-0", label: "Chapter One", chapterIndex: 0, depth: 0 },
    { id: "toc-1", label: "Chapter Two", chapterIndex: 1, depth: 0 },
  ],
};

describe("Reader fullscreen mode UI", () => {
  test("EbookReader exposes accessible fullscreen toggle and hides metadata/TOC aside in fullscreen", () => {
    const normalHtml = renderToStaticMarkup(
      <EbookReader locale="en" book={FULLSCREEN_BOOK} chapterIndex={0} />,
    );
    expect(normalHtml).toContain(
      'data-testid="kveria-ebook-toggle-fullscreen"',
    );
    expect(normalHtml).toContain('aria-pressed="false"');
    expect(normalHtml).toContain('aria-label="Enter fullscreen reading"');
    expect(normalHtml).toContain('title="Enter fullscreen reading"');
    expect(normalHtml).toContain('data-fullscreen="false"');
    expect(normalHtml).toContain('data-testid="kveria-ebook-metadata"');
    expect(normalHtml).toContain('data-testid="kveria-ebook-toc"');

    const fullscreenHtml = renderToStaticMarkup(
      <EbookReader
        locale="en"
        book={FULLSCREEN_BOOK}
        chapterIndex={1}
        isFullscreen={true}
        onToggleFullscreen={() => {}}
      />,
    );
    expect(fullscreenHtml).toContain('data-fullscreen="true"');
    expect(fullscreenHtml).toContain('aria-pressed="true"');
    expect(fullscreenHtml).toContain('aria-label="Exit fullscreen reading"');
    expect(fullscreenHtml).toContain('title="Exit fullscreen reading"');
    expect(fullscreenHtml).toContain('data-testid="kveria-ebook-prev-chapter"');
    expect(fullscreenHtml).toContain('data-testid="kveria-ebook-next-chapter"');
    expect(fullscreenHtml).toContain(
      'data-testid="kveria-ebook-chapter-indicator"',
    );
    expect(fullscreenHtml).toContain('data-testid="kveria-ebook-title"');
    expect(fullscreenHtml).toContain('data-testid="kveria-ebook-content"');
    expect(fullscreenHtml).toContain("Second chapter text.");
    expect(fullscreenHtml).not.toContain('data-testid="kveria-ebook-metadata"');
    expect(fullscreenHtml).not.toContain('data-testid="kveria-ebook-toc"');

    const zhHtml = renderToStaticMarkup(
      <EbookReader
        locale="zh-CN"
        book={FULLSCREEN_BOOK}
        chapterIndex={0}
        isFullscreen={true}
      />,
    );
    expect(zhHtml).toContain('aria-label="退出全屏阅读"');
    expect(zhHtml).toContain('title="退出全屏阅读"');
    expect(zhHtml).toContain("上一章");
    expect(zhHtml).toContain("下一章");
  });

  test("MultimodalReader exposes accessible fullscreen toggle and hides inspector aside in fullscreen", () => {
    const normalHtml = renderToStaticMarkup(
      <MultimodalReader
        locale="en"
        pages={DEMO_READER_PAGES}
        anchors={DEMO_READER_ANCHORS}
        currentPage={0}
        activeVisualAnchorId="demo-anchor-ocr-1"
      />,
    );
    expect(normalHtml).toContain(
      'data-testid="kveria-reader-toggle-fullscreen"',
    );
    expect(normalHtml).toContain('aria-pressed="false"');
    expect(normalHtml).toContain('aria-label="Enter fullscreen reading"');
    expect(normalHtml).toContain('data-fullscreen="false"');
    expect(normalHtml).toContain('data-testid="kveria-reader-inspector"');

    const fullscreenHtml = renderToStaticMarkup(
      <MultimodalReader
        locale="en"
        pages={DEMO_READER_PAGES}
        anchors={DEMO_READER_ANCHORS}
        currentPage={0}
        zoomPercent={125}
        activeVisualAnchorId="demo-anchor-ocr-1"
        isFullscreen={true}
        onToggleFullscreen={() => {}}
      />,
    );
    expect(fullscreenHtml).toContain('data-fullscreen="true"');
    expect(fullscreenHtml).toContain('aria-pressed="true"');
    expect(fullscreenHtml).toContain('aria-label="Exit fullscreen reading"');
    expect(fullscreenHtml).toContain('title="Exit fullscreen reading"');
    expect(fullscreenHtml).toContain('data-testid="kveria-reader-stage"');
    expect(fullscreenHtml).toContain(
      'data-testid="kveria-reader-page-indicator"',
    );
    expect(fullscreenHtml).toContain("125%");
    expect(fullscreenHtml).toContain("Previous Page");
    expect(fullscreenHtml).toContain("Next Page");
    expect(fullscreenHtml).toContain("Two-Page Spread");
    expect(fullscreenHtml).toContain('data-testid="kveria-reader-toggle-draw"');
    expect(fullscreenHtml).not.toContain(
      'data-testid="kveria-reader-inspector"',
    );

    const zhHtml = renderToStaticMarkup(
      <MultimodalReader
        locale="zh-CN"
        pages={DEMO_READER_PAGES}
        anchors={DEMO_READER_ANCHORS}
        currentPage={0}
      />,
    );
    expect(zhHtml).toContain('aria-label="进入全屏阅读"');
    expect(zhHtml).toContain('title="进入全屏阅读"');
  });

  test("workbench store guards reader fullscreen entry, exits on tab switch or close, and preserves chrome state", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    // Entry is rejected on non-reader tabs.
    expect(store.getState().enterReaderFullscreen()).toBe(false);
    expect(store.getState().toggleReaderFullscreen()).toBe(false);
    expect(store.getState().readerFullscreen).toBe(false);

    store.getState().setActiveTab("reader");
    store.getState().toggleAgentTerminal();
    store.getState().toggleWorkspaceScratchpad(true);
    expect(store.getState().sidebarOpen).toBe(true);
    expect(store.getState().inspectorOpen).toBe(true);
    expect(store.getState().agentTerminalOpen).toBe(true);
    expect(store.getState().workspaceLayout.scratchpadOpen).toBe(true);

    expect(store.getState().enterReaderFullscreen()).toBe(true);
    expect(store.getState().readerFullscreen).toBe(true);

    const fullscreenHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(fullscreenHtml).toContain('data-reader-fullscreen="true"');
    expect(fullscreenHtml).toContain(
      'data-testid="kveria-reader-fullscreen-surface"',
    );
    expect(fullscreenHtml).toContain('data-testid="kveria-multimodal-reader"');
    expect(fullscreenHtml).toContain('data-fullscreen="true"');
    expect(fullscreenHtml).not.toContain(
      'data-testid="kveria-frameless-titlebar"',
    );
    expect(fullscreenHtml).not.toContain('data-testid="kveria-left-ribbon"');
    expect(fullscreenHtml).not.toContain('data-testid="kveria-vault-explorer"');
    expect(fullscreenHtml).not.toContain(
      'data-testid="kveria-document-inspector"',
    );
    expect(fullscreenHtml).not.toContain('data-testid="kveria-status-bar"');
    expect(fullscreenHtml).not.toContain(
      'data-testid="kveria-agent-terminal-drawer"',
    );
    expect(fullscreenHtml).not.toContain(
      'data-testid="kveria-scratchpad-drawer"',
    );
    expect(fullscreenHtml).not.toContain(
      'data-testid="kveria-reader-inspector"',
    );

    store.getState().exitReaderFullscreen();
    expect(store.getState().readerFullscreen).toBe(false);
    expect(store.getState().sidebarOpen).toBe(true);
    expect(store.getState().inspectorOpen).toBe(true);
    expect(store.getState().agentTerminalOpen).toBe(true);
    expect(store.getState().workspaceLayout.scratchpadOpen).toBe(true);

    const restoredHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(restoredHtml).toContain('data-reader-fullscreen="false"');
    expect(restoredHtml).toContain('data-testid="kveria-frameless-titlebar"');
    expect(restoredHtml).toContain('data-testid="kveria-left-ribbon"');
    expect(restoredHtml).toContain('data-testid="kveria-vault-explorer"');
    expect(restoredHtml).toContain('data-testid="kveria-document-inspector"');
    expect(restoredHtml).toContain('data-testid="kveria-status-bar"');
    expect(restoredHtml).toContain(
      'data-testid="kveria-agent-terminal-drawer"',
    );
    expect(restoredHtml).toContain('data-testid="kveria-scratchpad-drawer"');

    // Switching away from the reader tab exits fullscreen.
    expect(store.getState().enterReaderFullscreen()).toBe(true);
    store.getState().setActiveTab("notes");
    expect(store.getState().readerFullscreen).toBe(false);

    // Closing the active reader tab exits fullscreen safely.
    store.getState().setActiveTab("reader");
    expect(store.getState().enterReaderFullscreen()).toBe(true);
    const focusedLeaf =
      findLeafById(
        store.getState().workspaceLayout.root,
        store.getState().workspaceLayout.focusedLeafId,
      ) ??
      (store.getState().workspaceLayout.root.type === "leaf"
        ? store.getState().workspaceLayout.root
        : null);
    expect(focusedLeaf).not.toBeNull();
    store.getState().closeWorkspaceTabOrLeaf(focusedLeaf!.id, "tab-reader");
    expect(store.getState().readerFullscreen).toBe(false);
  });

  test("workbench translations include localized Toggle Fullscreen Reading command label", () => {
    expect(
      getWorkbenchTranslations("en").commandCmdToggleReaderFullscreen,
    ).toBe("Toggle Fullscreen Reading");
    expect(
      getWorkbenchTranslations("zh-CN").commandCmdToggleReaderFullscreen,
    ).toBe("切换全屏阅读");
  });
});
