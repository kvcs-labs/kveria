import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BackgroundEntity,
  CanvasViewport,
  getCanvasPageRects,
} from "@kveria/canvas-surface";
import {
  CANVAS_PAPER_TEMPLATES,
  CanvasPanel,
  CanvasRuntime,
  clampCanvasPaperConfig,
  createEmptyCanvasDocument,
  exportCanvasDocumentSync,
  getCanvasTranslations,
  readCanvasPaperConfig,
  shouldAutoAppendCanvasPage,
} from "../../packages/canvas/src/index.ts";

function createMock2dFactory() {
  const ops: string[] = [];
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    setTransform: () => undefined,
    scale: () => undefined,
    clearRect: () => undefined,
    save: () => undefined,
    restore: () => undefined,
    beginPath: () => ops.push("beginPath"),
    moveTo: () => undefined,
    lineTo: () => undefined,
    rect: () => ops.push("rect"),
    clip: () => ops.push("clip"),
    fillRect: () => ops.push("fillRect"),
    strokeRect: () => ops.push("strokeRect"),
    stroke: () => ops.push("stroke"),
    arc: () => undefined,
  } as unknown as CanvasRenderingContext2D;
  const factory = () => ({
    width: 1,
    height: 1,
    getContext: () => ctx,
  });
  return { factory, ops };
}

describe("Canvas paper templates and paged layout", () => {
  test("computes page rects and auto-append threshold deterministically", () => {
    expect(getCanvasPageRects({ mode: "infinite", pageCount: 3 })).toEqual([]);
    const a4Pages = getCanvasPageRects({ mode: "a4", pageCount: 2 });
    expect(a4Pages.length).toBe(2);
    expect(a4Pages[0]).toEqual({
      index: 0,
      x: 0,
      y: 0,
      width: 794,
      height: 1123,
    });
    expect(a4Pages[1]?.y).toBe(1123 + 48);

    expect(
      clampCanvasPaperConfig({
        template: "dot-grid",
        layout: "letter",
        pageCount: 999,
      }),
    ).toEqual({ template: "dot-grid", layout: "letter", pageCount: 200 });
    expect(readCanvasPaperConfig(undefined)).toEqual({
      template: "grid",
      layout: "infinite",
      pageCount: 1,
    });
    expect(
      readCanvasPaperConfig({
        "kveria.paper": { template: "cornell", layout: "a4", pageCount: 3 },
      }),
    ).toEqual({ template: "cornell", layout: "a4", pageCount: 3 });

    expect(
      shouldAutoAppendCanvasPage(
        { template: "grid", layout: "infinite", pageCount: 1 },
        5000,
      ),
    ).toBe(false);
    expect(
      shouldAutoAppendCanvasPage(
        { template: "grid", layout: "a4", pageCount: 1 },
        900,
      ),
    ).toBe(false);
    expect(
      shouldAutoAppendCanvasPage(
        { template: "grid", layout: "a4", pageCount: 1 },
        1050,
      ),
    ).toBe(true);
  });

  test("BackgroundEntity renders all paper templates and paged frames with cache invalidation", () => {
    const viewport = new CanvasViewport({ width: 900, height: 700 });
    const { factory, ops } = createMock2dFactory();
    const bg = new BackgroundEntity({
      viewport,
      createOffscreenCanvas: factory,
      showParticles: false,
    });
    const noopRenderer = {
      drawImage: () => undefined,
      flush: () => undefined,
    } as unknown as Parameters<BackgroundEntity["render"]>[0];

    for (const template of CANVAS_PAPER_TEMPLATES) {
      bg.setPattern({ paperTemplate: template });
      bg.render(noopRenderer);
    }
    const afterTemplates = bg.getRenderStats().cacheMisses;
    expect(afterTemplates).toBeGreaterThanOrEqual(
      CANVAS_PAPER_TEMPLATES.length,
    );

    bg.setPattern({
      paperTemplate: "cornell",
      pageLayout: { mode: "a4", pageCount: 2 },
    });
    ops.length = 0;
    bg.render(noopRenderer);
    expect(ops).toContain("clip");
    expect(ops).toContain("strokeRect");
    expect(bg.getRenderStats().cacheMisses).toBeGreaterThan(afterTemplates);

    bg.dispose();
    viewport.dispose();
  });

  test("paper/set command persists cleanly with undo/redo and exports multi-page PDF", () => {
    const runtime = new CanvasRuntime({
      document: {
        ...createEmptyCanvasDocument({ id: "paper-pdf" }),
        nodes: [
          {
            id: "n-page-1",
            type: "note",
            typeVersion: 1,
            position: { x: 40, y: 40 },
            size: { width: 200, height: 80 },
            data: { text: "Page 1" },
          },
        ],
      },
    });
    runtime.execute({
      type: "paper/set",
      paper: { template: "ruled", layout: "a4", pageCount: 2 },
    });
    expect(readCanvasPaperConfig(runtime.getDocument().extensions)).toEqual({
      template: "ruled",
      layout: "a4",
      pageCount: 2,
    });

    const a4Pdf = exportCanvasDocumentSync(runtime.getDocument(), {
      format: "pdf",
    }).content;
    expect(a4Pdf).toContain("/Count 2");
    expect(a4Pdf).toContain("/MediaBox [0 0 596 842]");

    runtime.execute({
      type: "paper/set",
      paper: { template: "dot-grid", layout: "letter", pageCount: 1 },
    });
    const letterPdf = exportCanvasDocumentSync(runtime.getDocument(), {
      format: "pdf",
    }).content;
    expect(letterPdf).toContain("/Count 1");
    expect(letterPdf).toContain("/MediaBox [0 0 612 792]");

    runtime.undo();
    expect(readCanvasPaperConfig(runtime.getDocument().extensions).layout).toBe(
      "a4",
    );
    runtime.undo();
    expect(readCanvasPaperConfig(runtime.getDocument().extensions).layout).toBe(
      "infinite",
    );
  });

  test("renders Paper toolbar toggle and localized data attributes", () => {
    const doc = {
      ...createEmptyCanvasDocument({ id: "paper-ui" }),
      extensions: {
        "kveria.paper": { template: "cornell", layout: "a4", pageCount: 2 },
      },
    };
    const html = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "zh-CN",
        onChange: () => undefined,
      }),
    );
    expect(html).toContain('data-testid="kveria-canvas-paper-toggle"');
    expect(html).toContain('data-paper-template="cornell"');
    expect(html).toContain('data-paper-layout="a4"');
    expect(html).toContain('data-paper-pages="2"');
    expect(html).toContain(
      getCanvasTranslations("zh-CN").canvasPaperToggleLabel,
    );
  });
});
