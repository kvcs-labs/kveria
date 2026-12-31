import { describe, expect, test } from "bun:test";
import {
  CANVAS_DEFAULT_LAYER_IDS,
  CANVAS_LIMITS,
  CanvasInkTileCache,
  CanvasSpatialIndex,
  computeStrokeBounds,
  createEmptyCanvasDocument,
  type CanvasStroke,
  type InkTileCanvasLike,
  type InkTileContextLike,
} from "../../packages/canvas/src/core.ts";
import { CanvasRuntime } from "../../packages/canvas/src/runtime.ts";

function makeStroke(
  id: string,
  x: number,
  y: number,
  dx = 24,
  dy = 12,
  width = 3,
): CanvasStroke {
  return {
    id,
    layerId: CANVAS_DEFAULT_LAYER_IDS.default,
    tool: "pen",
    color: "#111827",
    width,
    opacity: 1,
    points: [
      [x, y, 0.5],
      [x + dx, y + dy, 0.7],
    ],
  };
}

function createFakeCanvasFactory(): {
  factory: (w: number, h: number) => InkTileCanvasLike;
  createdCount: () => number;
} {
  let count = 0;
  const noop = (): void => {};
  const ctx: InkTileContextLike = {
    clearRect: noop,
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    fill: noop,
    globalAlpha: 1,
    fillStyle: "#000000",
  };
  return {
    factory: (width: number, height: number): InkTileCanvasLike => {
      count += 1;
      return {
        width,
        height,
        getContext: (id: "2d") => (id === "2d" ? ctx : null),
      };
    },
    createdCount: () => count,
  };
}

describe("CanvasSpatialIndex", () => {
  test("matches linear scan exactly after rebuild, insert, and remove", () => {
    const index = new CanvasSpatialIndex<CanvasStroke>({ maxEntries: 8 });
    const strokes: CanvasStroke[] = [];
    for (let i = 0; i < 1200; i += 1) {
      const col = i % 40;
      const row = Math.floor(i / 40);
      strokes.push(makeStroke(`s-${i}`, col * 50, row * 40, 20, 14, 2));
    }

    index.rebuild(
      strokes.map((stroke) => {
        const b = computeStrokeBounds(stroke.points, stroke.width / 2 + 2);
        return {
          id: stroke.id,
          bounds: { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY },
          value: stroke,
        };
      }),
    );
    expect(index.size).toBe(1200);

    // Incremental inserts.
    for (let i = 1200; i < 1260; i += 1) {
      const stroke = makeStroke(`s-${i}`, (i - 1200) * 15, 220, 18, 18, 4);
      strokes.push(stroke);
      const b = computeStrokeBounds(stroke.points, stroke.width / 2 + 2);
      index.insert(
        stroke.id,
        { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY },
        stroke,
      );
    }
    expect(index.size).toBe(1260);

    // Incremental removes.
    const removedIds = new Set<string>();
    for (let i = 0; i < 1260; i += 5) {
      const id = `s-${i}`;
      expect(index.remove(id)).toBe(true);
      removedIds.add(id);
    }
    expect(index.remove("missing-id")).toBe(false);
    const activeStrokes = strokes.filter((s) => !removedIds.has(s.id));
    expect(index.size).toBe(activeStrokes.length);

    const queries = [
      { x: -10, y: -10, width: 220, height: 180 },
      { x: 300, y: 180, width: 450, height: 260 },
      { x: 1400, y: 800, width: 600, height: 400 },
      { x: 5000, y: 5000, width: 100, height: 100 },
    ];
    for (const q of queries) {
      const actualIds = index
        .query(q)
        .map((s) => s.id)
        .sort();
      const expectedIds = activeStrokes
        .filter((s) => {
          const b = computeStrokeBounds(s.points, s.width / 2 + 2);
          return (
            b.minX <= q.x + q.width &&
            b.maxX >= q.x &&
            b.minY <= q.y + q.height &&
            b.maxY >= q.y
          );
        })
        .map((s) => s.id)
        .sort();
      expect(actualIds).toEqual(expectedIds);
    }

    // Point query parity.
    const point = { x: 155, y: 205 };
    const margin = 18;
    const actualPointIds = index
      .queryPoint(point, margin)
      .map((s) => s.id)
      .sort();
    const expectedPointIds = activeStrokes
      .filter((s) => {
        const b = computeStrokeBounds(s.points, s.width / 2 + 2);
        return (
          b.minX <= point.x + margin &&
          b.maxX >= point.x - margin &&
          b.minY <= point.y + margin &&
          b.maxY >= point.y - margin
        );
      })
      .map((s) => s.id)
      .sort();
    expect(actualPointIds).toEqual(expectedPointIds);
  });
});

describe("CanvasInkTileCache", () => {
  test("tracks hits, misses, revision invalidation, and LRU eviction", () => {
    const fake = createFakeCanvasFactory();
    const cache = new CanvasInkTileCache({
      tileSizePx: 256,
      maxTiles: 4,
      createCanvas: fake.factory,
    });

    let renders = 0;
    const renderFn = (): void => {
      renders += 1;
    };

    const t1 = cache.getOrRenderTile(
      { tileX: 0, tileY: 0, zoomKey: "1.00", revisionKey: "1" },
      renderFn,
    );
    const t1Again = cache.getOrRenderTile(
      { tileX: 0, tileY: 0, zoomKey: "1.00", revisionKey: "1" },
      renderFn,
    );
    expect(t1).not.toBeNull();
    expect(t1Again).toBe(t1);
    expect(renders).toBe(1);

    // Fill past capacity (4) to trigger LRU eviction of oldest tile (1,0).
    for (let x = 1; x <= 4; x += 1) {
      cache.getOrRenderTile(
        { tileX: x, tileY: 0, zoomKey: "1.00", revisionKey: "1" },
        renderFn,
      );
    }
    const afterEvict = cache.getStats();
    expect(afterEvict.size).toBe(4);
    expect(afterEvict.evictions).toBe(1);
    expect(afterEvict.hits).toBe(1);
    expect(afterEvict.misses).toBe(5);

    // Keep revision "2" invalidates all revision "1" entries.
    cache.getOrRenderTile(
      { tileX: 0, tileY: 0, zoomKey: "1.00", revisionKey: "2" },
      renderFn,
    );
    cache.invalidate("2");
    expect(cache.getStats().size).toBe(1);

    cache.dispose();
    expect(
      cache.getOrRenderTile(
        { tileX: 0, tileY: 0, zoomKey: "1.00", revisionKey: "2" },
        renderFn,
      ),
    ).toBeNull();
  });

  test("returns null gracefully when offscreen canvas is unavailable", () => {
    const cache = new CanvasInkTileCache({
      createCanvas: () => null,
    });
    expect(
      cache.getOrRenderTile(
        { tileX: 0, tileY: 0, zoomKey: "1.00", revisionKey: "0" },
        () => {},
      ),
    ).toBeNull();
    expect(cache.getStats().size).toBe(0);
  });
});

describe("CanvasRuntime 12k-stroke spatial performance", () => {
  test("queries 12,000 strokes accurately in under 5ms average", () => {
    expect(CANVAS_LIMITS.maxStrokes).toBeGreaterThanOrEqual(12000);
    const total = 12000;
    const strokes: CanvasStroke[] = [];
    for (let i = 0; i < total; i += 1) {
      const col = i % 120;
      const row = Math.floor(i / 120);
      strokes.push(makeStroke(`k-${i}`, col * 40, row * 40, 18, 12, 2));
    }
    const base = createEmptyCanvasDocument({
      id: "perf-12k",
      title: "12k Stress",
    });
    const runtime = new CanvasRuntime({
      document: { ...base, strokes },
    });

    // Warm index build.
    const viewportRect = { x: 1000, y: 1000, width: 800, height: 600 };
    const initial = runtime.queryRenderableStrokes(viewportRect);
    const expectedIds = strokes
      .filter((stroke) => {
        const b = computeStrokeBounds(
          stroke.points,
          Math.max(1, stroke.width / 2 + 2),
        );
        return (
          b.minX <= viewportRect.x + viewportRect.width &&
          b.maxX >= viewportRect.x &&
          b.minY <= viewportRect.y + viewportRect.height &&
          b.maxY >= viewportRect.y
        );
      })
      .map((stroke) => stroke.id);
    expect(initial.map((entry) => entry.stroke.id)).toEqual(expectedIds);

    const iterations = 50;
    const startRender = performance.now();
    for (let i = 0; i < iterations; i += 1) {
      runtime.queryRenderableStrokes({
        x: (i * 73) % 3600,
        y: (i * 59) % 3000,
        width: 640,
        height: 480,
      });
    }
    const avgRenderMs = (performance.now() - startRender) / iterations;
    expect(avgRenderMs).toBeLessThan(5);

    const startPoint = performance.now();
    for (let i = 0; i < iterations; i += 1) {
      runtime.queryEditableStrokesAtPoint(
        { x: (i * 83) % 4400, y: (i * 67) % 3600 },
        12,
      );
    }
    const avgPointMs = (performance.now() - startPoint) / iterations;
    expect(avgPointMs).toBeLessThan(5);

    // Incremental mutation updates revision and keeps spatial query exact.
    const revBefore = runtime.getInkRevision();
    const added = makeStroke("k-added", 1020, 1020, 10, 10, 3);
    runtime.execute({ type: "ink/add", stroke: added }, "Add Ink");
    expect(runtime.getInkRevision()).toBeGreaterThan(revBefore);
    const pointHits = runtime.queryEditableStrokesAtPoint(
      { x: 1025, y: 1025 },
      6,
    );
    expect(pointHits.some((stroke) => stroke.id === "k-added")).toBe(true);

    runtime.execute({ type: "ink/delete", ids: ["k-added"] }, "Delete Ink");
    const afterDelete = runtime.queryEditableStrokesAtPoint(
      { x: 1025, y: 1025 },
      6,
    );
    expect(afterDelete.some((stroke) => stroke.id === "k-added")).toBe(false);

    runtime.dispose();
  });
});
