import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CANVAS_DEFAULT_LAYER_IDS,
  CanvasPanel,
  CanvasRuntime,
  createEmptyCanvasDocument,
  getCanvasTranslations,
  sampleEraserPath,
  splitCanvasStrokeByCircle,
  splitStrokePointsByCircle,
  type CanvasStroke,
} from "../../packages/canvas/src/index.ts";

function makeStroke(
  id: string,
  points: CanvasStroke["points"],
  overrides: Partial<CanvasStroke> = {},
): CanvasStroke {
  return {
    id,
    layerId: CANVAS_DEFAULT_LAYER_IDS.default,
    tool: "pen",
    points,
    color: "#dc2626",
    width: 4,
    opacity: 0.9,
    ...overrides,
  };
}

describe("Stroke-split eraser geometry", () => {
  test("returns hit: false when eraser misses the stroke bounds and segments", () => {
    const result = splitStrokePointsByCircle(
      [
        [0, 0],
        [100, 0],
      ],
      4,
      { x: 50, y: 40 },
      8,
    );
    expect(result.hit).toBe(false);
    expect(result.fragments.length).toBe(1);
  });

  test("splits a straight pressure stroke in the middle and interpolates pressure", () => {
    const result = splitStrokePointsByCircle(
      [
        [0, 0, 0.2],
        [100, 0, 0.8],
      ],
      4,
      { x: 50, y: 0 },
      8,
    );
    // Effective radius = 8 + 4/2 = 10 -> cut interval [40, 60]
    expect(result.hit).toBe(true);
    expect(result.fragments.length).toBe(2);
    const left = result.fragments[0]!;
    const right = result.fragments[1]!;
    expect(left[0]).toEqual([0, 0, 0.2]);
    expect(left[left.length - 1]?.[0]).toBeCloseTo(40, 2);
    expect(left[left.length - 1]?.[2]).toBeCloseTo(0.44, 2);
    expect(right[0]?.[0]).toBeCloseTo(60, 2);
    expect(right[0]?.[2]).toBeCloseTo(0.56, 2);
    expect(right[right.length - 1]).toEqual([100, 0, 0.8]);
  });

  test("splits a multi-segment polyline cleanly and trims stroke ends", () => {
    const multi = splitStrokePointsByCircle(
      [
        [0, 0],
        [40, 0],
        [80, 0],
        [120, 0],
      ],
      4,
      { x: 60, y: 0 },
      8,
    );
    expect(multi.hit).toBe(true);
    expect(multi.fragments.length).toBe(2);
    expect(multi.fragments[0]![multi.fragments[0]!.length - 1]![0]).toBeCloseTo(
      50,
      2,
    );
    expect(multi.fragments[1]![0]![0]).toBeCloseTo(70, 2);

    const endTrim = splitStrokePointsByCircle(
      [
        [0, 0],
        [100, 0],
      ],
      4,
      { x: 0, y: 0 },
      8,
    );
    expect(endTrim.hit).toBe(true);
    expect(endTrim.fragments.length).toBe(1);
    expect(endTrim.fragments[0]![0]![0]).toBeCloseTo(10, 2);
  });

  test("erases completely covered strokes and single-point dots", () => {
    const covered = splitStrokePointsByCircle(
      [
        [10, 10],
        [16, 10],
      ],
      4,
      { x: 13, y: 10 },
      20,
    );
    expect(covered.hit).toBe(true);
    expect(covered.fragments).toEqual([]);

    const dot = splitStrokePointsByCircle([[5, 5, 0.5]], 4, { x: 5, y: 5 }, 6);
    expect(dot.hit).toBe(true);
    expect(dot.fragments).toEqual([]);
  });

  test("splits a U-shaped stroke in two places into three fragments", () => {
    const uShape = splitStrokePointsByCircle(
      [
        [0, 0],
        [100, 0],
        [100, 30],
        [0, 30],
      ],
      2,
      { x: 50, y: 15 },
      20,
    );
    expect(uShape.hit).toBe(true);
    expect(uShape.fragments.length).toBe(3);
  });

  test("preserves stroke style, metadata, and extensions across split fragments", () => {
    let counter = 0;
    const stroke = makeStroke(
      "orig",
      [
        [0, 0, 0.3],
        [100, 0, 0.9],
      ],
      {
        target: { kind: "node", id: "node-1" },
        anchor: { x: 0, y: 0 },
        extensions: {
          "kveria.brush": {
            simulatedPressure: false,
            streamline: 0.8,
            smoothing: 0.7,
            thinning: 0.4,
          },
        },
      },
    );
    const split = splitCanvasStrokeByCircle(stroke, { x: 50, y: 0 }, 8, () => {
      counter += 1;
      return `frag-${counter}`;
    });
    expect(split.hit).toBe(true);
    expect(split.replacements.length).toBe(2);
    expect(split.replacements[0]?.id).toBe("frag-1");
    expect(split.replacements[1]?.id).toBe("frag-2");
    for (const frag of split.replacements) {
      expect(frag.layerId).toBe(stroke.layerId);
      expect(frag.tool).toBe(stroke.tool);
      expect(frag.color).toBe(stroke.color);
      expect(frag.width).toBe(stroke.width);
      expect(frag.opacity).toBe(stroke.opacity);
      expect(frag.target).toEqual(stroke.target);
      expect(frag.anchor).toEqual(stroke.anchor);
      expect(frag.extensions).toEqual(stroke.extensions);
    }
  });

  test("samples eraser path along fast swipes and respects maxSteps", () => {
    expect(sampleEraserPath(null, { x: 10, y: 20 }, 5)).toEqual([
      { x: 10, y: 20 },
    ]);
    expect(sampleEraserPath({ x: 0, y: 0 }, { x: 3, y: 4 }, 10)).toEqual([
      { x: 3, y: 4 },
    ]);
    const sampled = sampleEraserPath({ x: 0, y: 0 }, { x: 100, y: 0 }, 20);
    expect(sampled.length).toBe(5);
    expect(sampled[sampled.length - 1]).toEqual({ x: 100, y: 0 });

    const capped = sampleEraserPath({ x: 0, y: 0 }, { x: 1000, y: 0 }, 1, 8);
    expect(capped.length).toBe(8);
    expect(capped[capped.length - 1]).toEqual({ x: 1000, y: 0 });
  });
});

describe("ink/replace command and split preview in CanvasRuntime", () => {
  test("preserves draw order, supports single undo/redo, and previews split fragments", () => {
    const s1 = makeStroke("s1", [
      [0, 0],
      [100, 0],
    ]);
    const s2 = makeStroke(
      "s2",
      [
        [0, 50],
        [100, 50],
      ],
      { color: "#2563eb" },
    );
    const doc = {
      ...createEmptyCanvasDocument({ id: "split-runtime" }),
      strokes: [s1, s2],
    };
    const runtime = new CanvasRuntime({ document: doc });

    const f1 = makeStroke("s1-a", [
      [0, 0],
      [40, 0],
    ]);
    const f2 = makeStroke("s1-b", [
      [60, 0],
      [100, 0],
    ]);

    // Preview hides s1 and shows f1, f2 without mutating canonical document.
    runtime.setSplitErasePreview(["s1"], [f1, f2]);
    expect(runtime.getDocument().strokes.map((s) => s.id)).toEqual([
      "s1",
      "s2",
    ]);
    const previewIds = runtime.getRenderableStrokes().map((e) => e.stroke.id);
    expect(previewIds).toContain("f1".replace("f1", "s1-a"));
    expect(previewIds).toContain("s1-b");
    expect(previewIds).not.toContain("s1");
    runtime.clearErasedPreviewIds();
    expect(runtime.getRenderableStrokes().map((e) => e.stroke.id)).toEqual([
      "s1",
      "s2",
    ]);

    // Commit atomic ink/replace preserving s1's slot before s2.
    runtime.execute({
      type: "ink/replace",
      replacements: [{ removeId: "s1", addStrokes: [f1, f2] }],
    });
    expect(runtime.getDocument().strokes.map((s) => s.id)).toEqual([
      "s1-a",
      "s1-b",
      "s2",
    ]);

    // Single undo restores the original unsplit stroke.
    expect(runtime.undo()).not.toBeNull();
    expect(runtime.getDocument().strokes.map((s) => s.id)).toEqual([
      "s1",
      "s2",
    ]);

    // Redo re-applies the split.
    expect(runtime.redo()).not.toBeNull();
    expect(runtime.getDocument().strokes.map((s) => s.id)).toEqual([
      "s1-a",
      "s1-b",
      "s2",
    ]);
  });

  test("renders eraser mode toggle in both en and zh-CN", () => {
    const doc = createEmptyCanvasDocument({ id: "split-panel" });
    const htmlEn = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "en",
        defaultToolMode: "eraser",
        onChange: () => undefined,
      }),
    );
    expect(htmlEn).toContain('data-eraser-mode="object"');
    expect(htmlEn).toContain('data-testid="kveria-canvas-eraser-mode-object"');
    expect(htmlEn).toContain('data-testid="kveria-canvas-eraser-mode-split"');
    expect(htmlEn).toContain(getCanvasTranslations("en").canvasEraserModeSplit);

    const htmlZhSplit = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "zh-CN",
        defaultToolMode: "eraser",
        defaultEraserMode: "split",
        onChange: () => undefined,
      }),
    );
    expect(htmlZhSplit).toContain('data-eraser-mode="split"');
    expect(htmlZhSplit).toContain(
      getCanvasTranslations("zh-CN").canvasEraserModeSplit,
    );
  });
});
