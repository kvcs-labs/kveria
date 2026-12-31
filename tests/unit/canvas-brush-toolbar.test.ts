import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveCanvasSurfaceConfig } from "@kveria/core";
import {
  CANVAS_HIGHLIGHTER_COLOR_SWATCHES,
  CANVAS_PEN_COLOR_SWATCHES,
  CanvasPanel,
  clampBrushOpacity,
  clampBrushSizePx,
  clampUnitBrushParam,
  computePartialStrokeOutline,
  computePersistedStrokeOutline,
  createEmptyCanvasDocument,
  createInitialBrushState,
  cssColorToHexInput,
  getCanvasTranslations,
  normalizeBrushHexColor,
  readCanvasBrushExtension,
} from "../../packages/canvas/src/index.ts";

describe("Canvas brush presets and helpers", () => {
  test("clamps brush size, opacity, and unit stabilizer params safely", () => {
    expect(clampBrushSizePx(0.1, "pen")).toBe(1);
    expect(clampBrushSizePx(2.3, "pen")).toBe(2.5);
    expect(clampBrushSizePx(100, "pen")).toBe(32);
    expect(clampBrushSizePx(Number.NaN, "pen")).toBe(2);

    expect(clampBrushSizePx(2, "highlighter")).toBe(4);
    expect(clampBrushSizePx(14.6, "highlighter")).toBe(15);
    expect(clampBrushSizePx(120, "highlighter")).toBe(64);
    expect(clampBrushSizePx(Number.POSITIVE_INFINITY, "eraser")).toBe(18);
    expect(clampBrushSizePx(200, "eraser")).toBe(96);

    expect(clampBrushOpacity(0)).toBe(0.05);
    expect(clampBrushOpacity(0.354)).toBe(0.35);
    expect(clampBrushOpacity(2)).toBe(1);
    expect(clampBrushOpacity(Number.NaN)).toBe(1);

    expect(clampUnitBrushParam(-0.5, 0.5)).toBe(0);
    expect(clampUnitBrushParam(0.754, 0.5)).toBe(0.75);
    expect(clampUnitBrushParam(1.5, 0.5)).toBe(1);
    expect(clampUnitBrushParam(Number.NaN, 0.4)).toBe(0.4);
  });

  test("normalizes hex and rgb colors for custom color picker", () => {
    expect(normalizeBrushHexColor("#AbC")).toBe("#aabbcc");
    expect(normalizeBrushHexColor(" #1234EF ")).toBe("#1234ef");
    expect(normalizeBrushHexColor("red")).toBeNull();
    expect(normalizeBrushHexColor("#12345")).toBeNull();

    expect(cssColorToHexInput("#f0a")).toBe("#ff00aa");
    expect(cssColorToHexInput("rgb(220, 38, 38)")).toBe("#dc2626");
    expect(cssColorToHexInput("oklch(0.6 0.2 20)", "#abcdef")).toBe("#abcdef");
  });

  test("hydrates initial brush state from resolved surface config", () => {
    const config = resolveCanvasSurfaceConfig({
      user: {
        ink: {
          brushes: {
            pen: { color: "#112233", sizePx: 4, opacity: 0.8 },
            highlighter: { color: "#facc15", sizePx: 20, opacity: 0.4 },
            eraser: { color: "#ffffff", sizePx: 24, opacity: 1 },
          },
        },
      },
    });
    const state = createInitialBrushState(config);
    expect(state.pen).toEqual({
      color: "#112233",
      sizePx: 4,
      opacity: 0.8,
      thinning: 0.5,
      smoothing: 0.5,
      streamline: 0.5,
    });
    expect(state.highlighter).toEqual({
      color: "#facc15",
      sizePx: 20,
      opacity: 0.4,
      thinning: 0,
      smoothing: 0.5,
      streamline: 0.5,
    });
    expect(state.eraserSizePx).toBe(24);
  });

  test("reads kveria.brush stabilizer extensions safely and honors them in outlines", () => {
    expect(readCanvasBrushExtension(undefined)).toEqual({});
    expect(readCanvasBrushExtension({ "kveria.brush": "invalid" })).toEqual({});
    expect(readCanvasBrushExtension({ "kveria.brush": [] })).toEqual({});
    expect(
      readCanvasBrushExtension({
        "kveria.brush": {
          thinning: 1.4,
          smoothing: 0.8,
          streamline: -0.2,
        },
      }),
    ).toEqual({
      thinning: 1,
      smoothing: 0.8,
      streamline: 0,
    });

    const baseStroke = {
      tool: "pen" as const,
      width: 6,
      points: [
        [0, 0, 0.2],
        [25, 18, 0.8],
        [50, 4, 0.3],
        [80, 22, 0.9],
        [120, 8, 0.5],
      ] as const,
    };
    const defaultOutline = computePersistedStrokeOutline(baseStroke);
    const customOutline = computePersistedStrokeOutline({
      ...baseStroke,
      extensions: {
        "kveria.brush": {
          thinning: 0.95,
          smoothing: 0.95,
          streamline: 0.95,
        },
      },
    });
    expect(customOutline.outline).not.toEqual(defaultOutline.outline);

    const partialOutline = computePartialStrokeOutline(
      {
        ...baseStroke,
        extensions: {
          "kveria.brush": {
            thinning: 0.9,
            smoothing: 0.9,
            streamline: 0.9,
          },
        },
      },
      0.6,
    );
    expect(partialOutline.outline.length).toBeGreaterThan(4);

    // Explicit options override extension values.
    const overridden = computePersistedStrokeOutline(
      {
        ...baseStroke,
        extensions: {
          "kveria.brush": { thinning: 0.95, smoothing: 0.95, streamline: 0.95 },
        },
      },
      { thinning: 0.5, smoothing: 0.5, streamline: 0.5 },
    );
    expect(overridden.outline).toEqual(defaultOutline.outline);
  });

  test("renders inline brush toolbar contextually per tool mode and locale", () => {
    const doc = createEmptyCanvasDocument({ id: "brush-toolbar-panel" });

    const selectHtml = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "en",
        onChange: () => undefined,
      }),
    );
    expect(selectHtml).not.toContain('data-testid="kveria-canvas-brush-bar"');

    const penHtml = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "en",
        defaultToolMode: "pen",
        onChange: () => undefined,
      }),
    );
    expect(penHtml).toContain('data-testid="kveria-canvas-brush-bar"');
    expect(penHtml).toContain('data-brush-tool="pen"');
    for (const swatch of CANVAS_PEN_COLOR_SWATCHES) {
      expect(penHtml).toContain(
        `data-testid="kveria-canvas-brush-swatch-${swatch.id}"`,
      );
    }
    expect(penHtml).toContain('data-testid="kveria-canvas-brush-color-input"');
    expect(penHtml).toContain('data-testid="kveria-canvas-brush-width-slider"');
    expect(penHtml).toContain(
      'data-testid="kveria-canvas-brush-opacity-slider"',
    );
    expect(penHtml).toContain(
      'data-testid="kveria-canvas-brush-streamline-slider"',
    );
    expect(penHtml).toContain(
      'data-testid="kveria-canvas-brush-smoothing-slider"',
    );
    expect(penHtml).toContain(
      'data-testid="kveria-canvas-brush-thinning-slider"',
    );
    expect(penHtml).toContain('data-testid="kveria-canvas-brush-reset"');

    const zhHighlighterHtml = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "zh-CN",
        defaultToolMode: "highlighter",
        onChange: () => undefined,
      }),
    );
    expect(zhHighlighterHtml).toContain('data-brush-tool="highlighter"');
    for (const swatch of CANVAS_HIGHLIGHTER_COLOR_SWATCHES) {
      expect(zhHighlighterHtml).toContain(
        `data-testid="kveria-canvas-brush-swatch-${swatch.id}"`,
      );
    }
    expect(zhHighlighterHtml).toContain(
      getCanvasTranslations("zh-CN").canvasBrushStreamlineLabel,
    );

    const eraserHtml = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "en",
        defaultToolMode: "eraser",
        onChange: () => undefined,
      }),
    );
    expect(eraserHtml).toContain('data-brush-tool="eraser"');
    expect(eraserHtml).toContain(
      'data-testid="kveria-canvas-brush-width-slider"',
    );
    expect(eraserHtml).not.toContain(
      'data-testid="kveria-canvas-brush-color-input"',
    );
  });
});
