import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CANVAS_DEFAULT_LAYER_IDS,
  createCanvasNode,
  createEmptyCanvasDocument,
  getCanvasTranslations,
  CanvasPanel,
  createCanvasLayers,
  CANVAS_PANEL_LAYER_IDS,
  CanvasRuntime,
  resolveCanvasBackgroundOptions,
  resolveCanvasPanelTheme,
  validateCanvasDocument,
} from "../../packages/canvas/src/index.ts";
import {
  resolveCanvasSurfaceConfig,
  resolveGraphCanvasConfig,
} from "@kveria/core";
import { classifyFileKind, FileTypeIcon } from "@kveria/workbench-ui";
import { inferExplorerKindFromName } from "@kveria/workbench-state";

function renderPanel(
  overrides: Partial<Parameters<typeof CanvasPanel>[0]> = {},
): string {
  const document =
    overrides.document ??
    createEmptyCanvasDocument({ id: "panel-test", title: "Panel" });
  return renderToStaticMarkup(
    createElement(CanvasPanel, {
      document,
      locale: "en",
      onChange: () => undefined,
      ...overrides,
    }),
  );
}

describe("CanvasPanel hybrid component", () => {
  test("renders hybrid VectoJS surface, React Flow host, toolbar tools, and layer controls", () => {
    const html = renderPanel();
    expect(html).toContain('data-testid="kveria-canvas-panel"');
    expect(html).toContain('data-canvas-status="ready"');
    expect(html).toContain('data-testid="kveria-canvas-vecto-surface"');
    expect(html).toContain("data-kveria-canvas-surface");
    expect(html).toContain('data-testid="kveria-canvas-flow"');
    expect(html).toContain('data-testid="kveria-canvas-surface-host"');
    expect(html).toContain('role="application"');
    expect(html).toContain('data-testid="kveria-canvas-announcer"');
    expect(html).toContain('aria-live="polite"');

    for (const tool of [
      "select",
      "pan",
      "pen",
      "highlighter",
      "eraser",
      "lasso",
    ]) {
      expect(html).toContain(`data-testid="kveria-canvas-tool-${tool}"`);
    }
    expect(html).toContain('data-testid="kveria-canvas-tool-pen"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain(
      'data-testid="kveria-canvas-tool-select" aria-pressed="true"',
    );
    expect(html).not.toContain('data-testid="kveria-canvas-ink-capture"');

    expect(html).toContain('data-testid="kveria-canvas-add-note"');
    expect(html).toContain('data-testid="kveria-canvas-add-vault-note"');
    expect(html).toContain('data-testid="kveria-canvas-add-file"');
    expect(html).toContain('data-testid="kveria-canvas-add-image"');
    expect(html).toContain('data-testid="kveria-canvas-add-visual-reference"');
    expect(html).toContain('data-testid="kveria-canvas-add-evidence"');
    expect(html).toContain('data-testid="kveria-canvas-add-group"');
    expect(html).toContain('data-testid="kveria-canvas-clear-ink"');
    expect(html).toContain('data-testid="kveria-canvas-zoom-indicator"');
    expect(html).toContain('data-testid="kveria-canvas-layers-panel"');
    for (const layerId of Object.values(CANVAS_DEFAULT_LAYER_IDS)) {
      expect(html).toContain(
        `data-testid="kveria-canvas-layer-visible-${layerId}"`,
      );
      expect(html).toContain(
        `data-testid="kveria-canvas-layer-locked-${layerId}"`,
      );
      expect(html).toContain(
        `data-testid="kveria-canvas-layer-opacity-${layerId}"`,
      );
      expect(html).toContain(
        `data-testid="kveria-canvas-layer-active-${layerId}"`,
      );
    }
    expect(html).toContain('data-testid="kveria-canvas-empty-hint"');
    expect(html).toContain('data-canvas-active-layer="layer-default"');
    expect(html).toContain('data-canvas-readonly="false"');
    expect(html).toContain('data-canvas-dirty="false"');
  });

  test("renders built-in and unknown node cards with interactive DOM controls and references", () => {
    const base = createEmptyCanvasDocument({ id: "panel-nodes" });
    const reference = {
      sourceRefId: "notes",
      path: "notes/demo.md",
      docId: "doc:demo",
      sha256: "a".repeat(64),
    };
    const document = validateCanvasDocument({
      ...base,
      nodes: [
        createCanvasNode("note", {
          id: "note-1",
          position: { x: 10, y: 10 },
          text: "Editable note",
          title: "My Note",
        }),
        createCanvasNode("vault-note", {
          id: "vault-1",
          position: { x: 150, y: 10 },
          reference,
          title: "Vault reference",
          excerpt: "Excerpt text",
        }),
        createCanvasNode("image", {
          id: "image-1",
          position: { x: 300, y: 10 },
          reference: { sourceRefId: "notes", path: "media/photo.png" },
        }),
        createCanvasNode("visual-reference", {
          id: "visual-1",
          position: { x: 10, y: 200 },
          reference: { sourceRefId: "notes", path: "media/book.pdf" },
          quote: "Quoted line",
          pageIndex: 2,
        }),
        createCanvasNode("evidence", {
          id: "evidence-1",
          position: { x: 150, y: 200 },
          text: "Evidence body",
          citation: "K-5 span",
        }),
        createCanvasNode("group", {
          id: "group-1",
          position: { x: 300, y: 200 },
          title: "Frame",
        }),
        {
          id: "unknown-1",
          type: "future-widget",
          typeVersion: 3,
          position: { x: 500, y: 10 },
          size: { width: 180, height: 100 },
          data: { payload: "opaque" },
          futureField: "preserved",
        },
      ],
    }).document!;
    const html = renderPanel({ document });
    expect(html).toContain('data-testid="kveria-canvas-node-note-1"');
    expect(html).toContain('data-testid="kveria-canvas-node-text-note-1"');
    expect(html).toContain("Editable note");
    expect(html).toContain('data-testid="kveria-canvas-node-vault-1"');
    expect(html).toContain("notes/demo.md");
    expect(html).toContain('data-testid="kveria-canvas-node-open-vault-1"');
    expect(html).toContain('data-testid="kveria-canvas-node-image-1"');
    expect(html).toContain('data-testid="kveria-canvas-node-visual-1"');
    expect(html).toContain("Quoted line");
    expect(html).toContain('data-testid="kveria-canvas-node-evidence-1"');
    expect(html).toContain("Evidence body");
    expect(html).toContain('data-testid="kveria-canvas-node-group-1"');
    expect(html).toContain(
      'data-testid="kveria-canvas-node-group-title-group-1"',
    );
    expect(html).toContain('data-testid="kveria-canvas-node-unknown-1"');
    expect(html).toContain("future-widget");
    expect(html).toContain("Preserved unknown node type");
    expect(html).toContain('data-testid="kveria-canvas-node-drag-note-1"');
  });

  test("renders localized zh-CN toolbar/layers and read-only, conflict, deleted, dirty, saving states", () => {
    const htmlZh = renderPanel({ locale: "zh-CN", dirty: true, saving: true });
    expect(htmlZh).toContain("钢笔");
    expect(htmlZh).toContain("荧光笔");
    expect(htmlZh).toContain("图层");
    expect(htmlZh).toContain('data-canvas-dirty="true"');
    expect(htmlZh).toContain('data-testid="kveria-canvas-dirty-badge"');
    expect(getCanvasTranslations("zh-CN").canvasToolPen).toBe("钢笔");

    const htmlReadOnly = renderPanel({
      readOnly: true,
      conflict: {
        detectedAt: "2026-12-19T00:00:00.000Z",
        source: "external-change",
        diskExists: true,
        diskSha256: "a".repeat(64),
      },
      deletedOnDisk: true,
      saveError: "Disk write failed",
      onChange: () => undefined,
    });
    expect(htmlReadOnly).toContain(
      'data-testid="kveria-canvas-readonly-banner"',
    );
    expect(htmlReadOnly).not.toContain(
      'data-testid="kveria-canvas-conflict-banner"',
    );
    expect(htmlReadOnly).not.toContain(
      'data-testid="kveria-canvas-deleted-banner"',
    );
    expect(htmlReadOnly).toContain('data-testid="kveria-canvas-save-error"');
    expect(htmlReadOnly).toContain('data-canvas-readonly="true"');

    const htmlConflict = renderPanel({
      conflict: {
        detectedAt: "2026-12-19T00:00:00.000Z",
        source: "save-conflict",
        diskExists: true,
        diskSha256: "b".repeat(64),
      },
      deletedOnDisk: true,
    });
    expect(htmlConflict).toContain(
      'data-testid="kveria-canvas-conflict-banner"',
    );
    expect(htmlConflict).toContain(
      'data-testid="kveria-canvas-conflict-reload"',
    );
    expect(htmlConflict).toContain(
      'data-testid="kveria-canvas-conflict-overwrite"',
    );
    expect(htmlConflict).toContain(
      'data-testid="kveria-canvas-conflict-save-copy"',
    );
    expect(htmlConflict).toContain(
      'data-testid="kveria-canvas-deleted-banner"',
    );
    expect(htmlConflict).toContain(
      'data-testid="kveria-canvas-deleted-save-back"',
    );
  });

  test("renders loading, unsupported/error fallback, and read-only fallback cards", () => {
    const loading = renderPanel({ status: "loading" });
    expect(loading).toContain('data-canvas-status="loading"');
    expect(loading).toContain('data-testid="kveria-canvas-loading"');

    const unsupported = renderPanel({
      status: "unsupported",
      statusMessage: "Unsupported schemaVersion 99",
    });
    expect(unsupported).toContain('data-canvas-status="unsupported"');
    expect(unsupported).toContain(
      'data-testid="kveria-canvas-unsupported-fallback"',
    );
    expect(unsupported).toContain("Unsupported schemaVersion 99");
    expect(unsupported).toContain('role="alert"');

    const errorHtml = renderPanel({
      status: "error",
      statusMessage: "File could not be read",
    });
    expect(errorHtml).toContain('data-canvas-status="error"');
    expect(errorHtml).toContain(
      'data-testid="kveria-canvas-unsupported-fallback"',
    );
  });

  test("resolves profile canvas/ink configuration and background defaults through core config", () => {
    const config = resolveCanvasSurfaceConfig({
      user: {
        gridSize: 40,
        showGrid: true,
        snapToGrid: false,
        defaultNodeSize: 64,
        defaultNodeColor: "#112233",
        background: "#223344",
        ink: {
          activeBrush: "highlighter",
          brushes: { pen: { color: "#445566", sizePx: 4, opacity: 1 } },
        },
      },
    });
    expect(config.gridSize).toBe(40);
    expect(config.ink.activeBrush).toBe("highlighter");
    expect(config.ink.brushes.pen.sizePx).toBe(4);
    const theme = resolveCanvasPanelTheme();
    const graph = resolveGraphCanvasConfig({});
    const background = resolveCanvasBackgroundOptions(
      config,
      graph.background,
      theme,
    );
    expect(background.gridSize).toBe(40);
    expect(background.showGrid).toBe(true);
  });

  test("classifies .kvcanvas files as diagram/canvas with the Explorer icon and kind", () => {
    expect(classifyFileKind("boards/plan.kvcanvas")).toBe("diagram");
    expect(inferExplorerKindFromName("boards/plan.kvcanvas")).toBe("canvas");
    const html = renderToStaticMarkup(
      createElement(FileTypeIcon, { filePath: "boards/plan.kvcanvas" }),
    );
    expect(html).toContain('data-file-kind="diagram"');
  });

  test("constructs per-panel Ink/HUD VectoJS layers without a global canvas", () => {
    const runtimeA = new CanvasRuntime({
      document: createEmptyCanvasDocument({ id: "panel-a" }),
    });
    const runtimeB = new CanvasRuntime({
      document: createEmptyCanvasDocument({ id: "panel-b" }),
    });
    const layersA = createCanvasLayers(runtimeA);
    const layersB = createCanvasLayers(runtimeB);
    expect(layersA.map((layer) => layer.id)).toEqual([
      CANVAS_PANEL_LAYER_IDS.pdfBackdrop,
      CANVAS_PANEL_LAYER_IDS.ink,
      CANVAS_PANEL_LAYER_IDS.hud,
    ]);
    expect(layersB[0]).not.toBe(layersA[0]);
    expect(layersA[0]?.interactive).toBe(false);
    runtimeA.dispose();
    runtimeB.dispose();
  });

  test("renders export/import toolbar entries and localized export dialog options", () => {
    const html = renderPanel({
      document: createEmptyCanvasDocument({
        id: "panel-export",
        title: "Board",
      }),
      exportDialogOpen: true,
    });
    expect(html).toContain('data-testid="kveria-canvas-export"');
    expect(html).toContain('data-testid="kveria-canvas-import"');
    expect(html).toContain('data-testid="kveria-canvas-import-input"');
    expect(html).toContain('data-testid="kveria-canvas-export-dialog"');
    expect(html).toContain('data-testid="kveria-canvas-export-format"');
    expect(html).toContain('data-testid="kveria-canvas-export-scope-canvas"');
    expect(html).toContain(
      'data-testid="kveria-canvas-export-scope-selection"',
    );
    expect(html).toContain(".kvcanvas (lossless)");
    expect(html).toContain("JSON Canvas (.canvas)");
    expect(html).toContain("Mermaid (.mmd)");
    expect(html).toContain("PNG snapshot (.png)");
    expect(html).toContain("Animated SVG (.svg)");
    expect(html).toContain("WebM video (.webm)");
    expect(html).toContain("PDF document (.pdf)");
    expect(html).toContain("HTML snapshot (.html)");
    expect(html).toContain("Excalidraw (.excalidraw)");
    expect(html).toContain("Draw.io diagram (.drawio)");
    expect(html).toContain("Fidelity warnings");

    const zh = renderPanel({
      document: createEmptyCanvasDocument({
        id: "panel-export-zh",
        title: "画板",
      }),
      locale: "zh-CN",
      exportDialogOpen: true,
    });
    expect(zh).toContain("导出");
    expect(zh).toContain("导入 .canvas");
    expect(zh).toContain("导出画布");
    expect(zh).toContain("保真度警告");
    expect(zh).toContain("整个画布");
    expect(zh).toContain("动画 SVG (.svg)");
    expect(zh).toContain("WebM 视频 (.webm)");
    expect(zh).toContain("PDF 文档 (.pdf)");
    expect(zh).toContain("HTML 快照 (.html)");
    expect(zh).toContain("Excalidraw (.excalidraw)");
    expect(zh).toContain("Draw.io 图表 (.drawio)");
  });
});
