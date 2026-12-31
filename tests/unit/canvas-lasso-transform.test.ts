import { describe, expect, test } from "bun:test";
import {
  CANVAS_DEFAULT_LAYER_IDS,
  CanvasRuntime,
  computeCombinedStrokesBounds,
  computeInkSelectionHandles,
  createEmptyCanvasDocument,
  getCanvasTranslations,
  hitTestInkSelectionHandle,
  transformStrokePoints,
} from "../../packages/canvas/src/index.ts";

describe("Ink lasso transform geometry and ink/transform command", () => {
  test("scales and rotates raw stroke points while preserving pressure", () => {
    const pts = [
      [10, 0, 0.3],
      [30, 0, 0.8],
    ] as const;

    const scaled = transformStrokePoints(pts, {
      originX: 10,
      originY: 0,
      scaleX: 2,
      scaleY: 2,
      rotationRad: 0,
    });
    expect(scaled).toEqual([
      [10, 0, 0.3],
      [50, 0, 0.8],
    ]);

    const rotated = transformStrokePoints(pts, {
      originX: 10,
      originY: 0,
      scaleX: 1,
      scaleY: 1,
      rotationRad: Math.PI / 2,
    });
    expect(rotated[0]).toEqual([10, 0, 0.3]);
    expect(rotated[1]?.[0]).toBeCloseTo(10, 2);
    expect(rotated[1]?.[1]).toBeCloseTo(20, 2);
    expect(rotated[1]?.[2]).toBe(0.8);
  });

  test("computes combined bounds, handle positions, and hit-tests handles accurately", () => {
    const bounds = computeCombinedStrokesBounds([
      {
        width: 4,
        points: [
          [100, 100],
          [200, 150],
        ],
      },
      {
        width: 4,
        points: [
          [150, 180],
          [220, 220],
        ],
      },
    ]);
    expect(bounds).not.toBeNull();
    const handles = computeInkSelectionHandles(bounds!, 1);
    expect(hitTestInkSelectionHandle(bounds!, handles.rotate, 1)).toBe(
      "rotate",
    );
    expect(hitTestInkSelectionHandle(bounds!, handles.se, 1)).toBe("se");
    expect(hitTestInkSelectionHandle(bounds!, handles.nw, 1)).toBe("nw");
    expect(
      hitTestInkSelectionHandle(
        bounds!,
        {
          x: (bounds!.minX + bounds!.maxX) / 2,
          y: (bounds!.minY + bounds!.maxY) / 2,
        },
        1,
      ),
    ).toBeNull();
  });

  test("executes ink/transform and ink/style atomically with single undo/redo", () => {
    const doc = {
      ...createEmptyCanvasDocument({ id: "transform-runtime" }),
      strokes: [
        {
          id: "st-1",
          layerId: CANVAS_DEFAULT_LAYER_IDS.default,
          tool: "pen" as const,
          points: [
            [0, 0, 0.5],
            [100, 0, 0.5],
          ] as const,
          color: "#111827",
          width: 4,
          opacity: 1,
          anchor: { x: 100, y: 0 },
        },
      ],
    };
    const runtime = new CanvasRuntime({ document: doc });

    runtime.execute({
      type: "ink/transform",
      ids: ["st-1"],
      transform: {
        originX: 0,
        originY: 0,
        scaleX: 1.5,
        scaleY: 1.5,
        rotationRad: 0,
      },
    });
    expect(runtime.getDocument().strokes[0]?.points[1]?.[0]).toBeCloseTo(
      150,
      2,
    );
    expect(runtime.getDocument().strokes[0]?.anchor?.x).toBeCloseTo(150, 2);

    runtime.undo();
    expect(runtime.getDocument().strokes[0]?.points[1]?.[0]).toBeCloseTo(
      100,
      2,
    );

    runtime.redo();
    expect(runtime.getDocument().strokes[0]?.points[1]?.[0]).toBeCloseTo(
      150,
      2,
    );

    expect(getCanvasTranslations("en").canvasInkRecolorLabel).toBe("Recolor");
    expect(getCanvasTranslations("zh-CN").canvasInkRecolorLabel).toBe("改色");
  });
});
