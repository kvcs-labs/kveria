import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CANVAS_DEFAULT_LAYER_IDS,
  CANVAS_SHAPE_KINDS,
  CanvasPanel,
  buildGeometricShape,
  computePersistedStrokeOutline,
  constrainBoxEndpoint,
  createEmptyCanvasDocument,
  exportCanvasDocumentSync,
  getCanvasTranslations,
  recognizeFreehandShape,
  snapLineEndpoint,
  type CanvasStrokePoint,
} from "../../packages/canvas/src/index.ts";

describe("Canvas geometric shape builders", () => {
  test("snaps line endpoints to 45-degree increments while preserving length", () => {
    const start = { x: 10, y: 20 };
    const horiz = snapLineEndpoint(start, { x: 110, y: 28 });
    expect(horiz.y).toBeCloseTo(20, 2);
    expect(horiz.x).toBeCloseTo(110.319, 1);

    const diag = snapLineEndpoint({ x: 0, y: 0 }, { x: 100, y: 88 });
    expect(Math.abs(diag.x - diag.y)).toBeLessThan(0.01);

    const vert = snapLineEndpoint({ x: 0, y: 0 }, { x: 6, y: 100 });
    expect(vert.x).toBeCloseTo(0, 2);
    expect(vert.y).toBeCloseTo(100.18, 1);

    const negDiag = snapLineEndpoint({ x: 0, y: 0 }, { x: -100, y: -90 });
    expect(Math.abs(negDiag.x - negDiag.y)).toBeLessThan(0.01);
    expect(negDiag.x).toBeLessThan(0);

    const zero = snapLineEndpoint(start, start);
    expect(zero).toEqual(start);
  });

  test("constrains box endpoints to 1:1 square across all quadrants", () => {
    expect(constrainBoxEndpoint({ x: 0, y: 0 }, { x: 120, y: 60 })).toEqual({
      x: 120,
      y: 120,
    });
    expect(constrainBoxEndpoint({ x: 0, y: 0 }, { x: -50, y: 90 })).toEqual({
      x: -90,
      y: 90,
    });
    expect(constrainBoxEndpoint({ x: 0, y: 0 }, { x: -80, y: -30 })).toEqual({
      x: -80,
      y: -80,
    });
    expect(constrainBoxEndpoint({ x: 0, y: 0 }, { x: 40, y: -100 })).toEqual({
      x: 100,
      y: -100,
    });
  });

  test("builds deterministic vector points for line, arrow, rectangle, and ellipse", () => {
    const line = buildGeometricShape(
      "line",
      { x: 0, y: 0 },
      { x: 100, y: 10 },
      { constrain: true },
    );
    expect(line.constrained).toBe(true);
    expect(line.end.y).toBeCloseTo(0, 2);
    expect(line.points.length).toBeGreaterThanOrEqual(3);

    const arrow = buildGeometricShape(
      "arrow",
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { strokeWidth: 4 },
    );
    expect(arrow.points.length).toBeGreaterThan(line.points.length);
    const arrowYs = arrow.points.map((p) => p[1]);
    expect(Math.max(...arrowYs)).toBeGreaterThan(4);
    expect(Math.min(...arrowYs)).toBeLessThan(-4);

    const rect = buildGeometricShape(
      "rectangle",
      { x: 10, y: 20 },
      { x: 130, y: 80 },
      { constrain: true },
    );
    const rectXs = rect.points.map((p) => p[0]);
    const rectYs = rect.points.map((p) => p[1]);
    expect(Math.max(...rectXs) - Math.min(...rectXs)).toBeCloseTo(
      Math.max(...rectYs) - Math.min(...rectYs),
      2,
    );

    const ellipse = buildGeometricShape(
      "ellipse",
      { x: 0, y: 0 },
      { x: 120, y: 60 },
    );
    expect(ellipse.points.length).toBeGreaterThan(24);
    const first = ellipse.points[0]!;
    const last = ellipse.points[ellipse.points.length - 1]!;
    expect(Math.hypot(last[0] - first[0], last[1] - first[1])).toBeLessThan(
      0.01,
    );

    // Every built shape produces a valid non-empty outline and exports to SVG.
    const doc = {
      ...createEmptyCanvasDocument({ id: "shapes-svg" }),
      strokes: [line, arrow, rect, ellipse].map((shape, index) => ({
        id: `shape-${index}`,
        layerId: CANVAS_DEFAULT_LAYER_IDS.default,
        tool: "pen" as const,
        points: shape.points,
        color: "#2563eb",
        width: 3,
        opacity: 1,
        extensions: {
          "kveria.brush": {
            simulatedPressure: false,
            thinning: 0,
            smoothing: 0,
            streamline: 0,
          },
          "kveria.shape": {
            kind: shape.kind,
            startX: shape.start.x,
            startY: shape.start.y,
            endX: shape.end.x,
            endY: shape.end.y,
            constrained: shape.constrained,
          },
        },
      })),
    };
    for (const stroke of doc.strokes) {
      expect(
        computePersistedStrokeOutline(stroke).outline.length,
      ).toBeGreaterThan(4);
    }
    const svg = exportCanvasDocumentSync(doc, { format: "svg" }).content;
    expect(svg).toContain("<path");
  });

  test("recognizes freehand lines, ellipses, and rectangles while rejecting squiggles", () => {
    const linePts: CanvasStrokePoint[] = Array.from({ length: 12 }, (_, i) => [
      i * 12,
      Math.sin(i) * 1.5,
    ]);
    expect(recognizeFreehandShape(linePts)?.kind).toBe("line");

    const circlePts: CanvasStrokePoint[] = Array.from(
      { length: 28 },
      (_, i) => {
        const angle = (i / 27) * Math.PI * 2;
        return [50 + Math.cos(angle) * 40, 50 + Math.sin(angle) * 40];
      },
    );
    expect(recognizeFreehandShape(circlePts)?.kind).toBe("ellipse");

    const rectPts: CanvasStrokePoint[] = [
      [0, 0],
      [40, 0],
      [80, 0],
      [80, 30],
      [80, 60],
      [40, 60],
      [0, 60],
      [0, 30],
      [0, 2],
    ];
    expect(recognizeFreehandShape(rectPts)?.kind).toBe("rectangle");

    const squiggle: CanvasStrokePoint[] = Array.from({ length: 16 }, (_, i) => [
      i * 10,
      i % 2 === 0 ? 0 : 40,
    ]);
    expect(recognizeFreehandShape(squiggle)).toBeNull();

    const tiny: CanvasStrokePoint[] = [
      [0, 0],
      [2, 0],
      [4, 0],
    ];
    expect(recognizeFreehandShape(tiny)).toBeNull();
  });

  test("renders Shape tool chip, shape kind selectors, and Pen Auto-snap toggle", () => {
    const doc = createEmptyCanvasDocument({ id: "shapes-panel" });
    const shapeHtml = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "en",
        defaultToolMode: "shape",
        onChange: () => undefined,
      }),
    );
    expect(shapeHtml).toContain('data-testid="kveria-canvas-tool-shape"');
    expect(shapeHtml).toContain('data-brush-tool="shape"');
    for (const kind of CANVAS_SHAPE_KINDS) {
      expect(shapeHtml).toContain(
        `data-testid="kveria-canvas-shape-kind-${kind}"`,
      );
    }
    expect(shapeHtml).toContain(
      'data-testid="kveria-canvas-brush-color-input"',
    );
    expect(shapeHtml).not.toContain(
      'data-testid="kveria-canvas-brush-streamline-slider"',
    );

    const zhShapeHtml = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "zh-CN",
        defaultToolMode: "shape",
        onChange: () => undefined,
      }),
    );
    expect(zhShapeHtml).toContain(
      getCanvasTranslations("zh-CN").canvasShapeArrow,
    );

    const penHtml = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "en",
        defaultToolMode: "pen",
        onChange: () => undefined,
      }),
    );
    expect(penHtml).toContain('data-testid="kveria-canvas-shape-autosnap"');
  });
});
