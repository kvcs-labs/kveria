import { describe, expect, test } from "bun:test";
import {
  BackgroundEntity,
  CANVAS_SURFACE_TEST_REGISTRY_KEY,
  CanvasAnnouncer,
  CanvasBackgroundLayer,
  CanvasLayerRegistry,
  CanvasSceneHost,
  CanvasSemanticProjection,
  CanvasSnapshotError,
  CanvasSnapshotRegistry,
  CanvasTestRegistry,
  CanvasViewport,
  DEFAULT_VIEWPORT_MAX_ZOOM,
  DEFAULT_VIEWPORT_MIN_ZOOM,
  ForceLayoutRunner,
  ThemeAdapter,
  announcementToLiveRegion,
  clampViewportZoom,
  convertOklchToCss,
  easeOutCubic,
  getCanvasTestRegistry,
  navigateSemanticFocus,
  resolveCanvasColor,
  resolveCanvasTheme,
  resolveLightDarkColor,
  semanticNodeToAriaAttributes,
  type CanvasLayer,
  type CanvasResizeObserverEntryLike,
  type CanvasSceneFactory,
  type CanvasSceneHandle,
  type CanvasTheme,
  type OffscreenCanvasLike,
  type CanvasMatchMediaFactory,
  type CanvasMediaQueryListLike,
  type CanvasSnapshotScene,
  type CanvasSurfaceTestSnapshot,
} from "../../packages/canvas-surface/src/index.ts";

type CoreRenderer = Parameters<BackgroundEntity["render"]>[0];
type CoreScene = Parameters<NonNullable<CanvasLayer["mount"]>>[0];
type SceneOptions = Parameters<CanvasSceneFactory>[1];

function createMockRenderer(): {
  readonly renderer: CoreRenderer;
  readonly calls: {
    readonly fills: string[];
    readonly strokes: Array<{ color: string; width: number }>;
    readonly circles: Array<{
      cx: number;
      cy: number;
      radius: number;
      color: string;
      alpha: number;
    }>;
    readonly drawImages: Array<{
      dx: number;
      dy: number;
      dw: number;
      dh: number;
    }>;
    flushes: number;
  };
} {
  const calls = {
    fills: [] as string[],
    strokes: [] as Array<{ color: string; width: number }>,
    circles: [] as Array<{
      cx: number;
      cy: number;
      radius: number;
      color: string;
      alpha: number;
    }>,
    drawImages: [] as Array<{
      dx: number;
      dy: number;
      dw: number;
      dh: number;
    }>,
    flushes: 0,
  };
  const renderer = {
    kind: "canvas2d",
    clear() {},
    save() {},
    restore() {},
    translate() {},
    scale() {},
    rotate() {},
    setGlobalAlpha() {},
    clip() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    bezierCurveTo() {},
    closePath() {},
    arc() {},
    roundRect() {},
    drawImage(
      _source: unknown,
      dx: number,
      dy: number,
      dw: number,
      dh: number,
    ) {
      calls.drawImages.push({ dx, dy, dw, dh });
    },
    fill(color: string) {
      calls.fills.push(String(color));
    },
    stroke(color: string, lineWidth = 1) {
      calls.strokes.push({ color: String(color), width: lineWidth });
    },
    fillText() {},
    fillCircle(
      cx: number,
      cy: number,
      radius: number,
      color: string,
      alpha = 1,
    ) {
      calls.circles.push({ cx, cy, radius, color, alpha });
    },
    flush() {
      calls.flushes++;
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
  };
  return { renderer, calls };
}

function createMockOffscreenCanvas(): {
  readonly canvas: OffscreenCanvasLike;
  readonly calls: {
    readonly transforms: number[][];
    readonly fillRects: Array<[number, number, number, number]>;
    readonly fillStyles: string[];
    readonly strokes: Array<{ style: string; width: number; segments: number }>;
  };
} {
  const calls = {
    transforms: [] as number[][],
    fillRects: [] as Array<[number, number, number, number]>,
    fillStyles: [] as string[],
    strokes: [] as Array<{ style: string; width: number; segments: number }>,
  };
  let segments = 0;
  const context = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    setTransform(...args: number[]) {
      calls.transforms.push(args);
    },
    scale() {},
    clearRect() {},
    fillRect(x: number, y: number, width: number, height: number) {
      calls.fillRects.push([x, y, width, height]);
      calls.fillStyles.push(String(context.fillStyle));
    },
    beginPath() {
      segments = 0;
    },
    moveTo() {
      segments++;
    },
    lineTo() {
      segments++;
    },
    stroke() {
      calls.strokes.push({
        style: String(context.strokeStyle),
        width: context.lineWidth,
        segments,
      });
    },
  };
  const canvas: OffscreenCanvasLike = {
    width: 0,
    height: 0,
    getContext(contextId: "2d") {
      return contextId === "2d"
        ? (context as unknown as CanvasRenderingContext2D)
        : null;
    },
  };
  return { canvas, calls };
}

describe("CanvasViewport", () => {
  test("world/screen transforms, fit, focus and bounds stay bounded", () => {
    const viewport = new CanvasViewport({
      width: 800,
      height: 600,
      panX: 10,
      panY: -20,
      zoom: 2,
      minZoom: 0.5,
      maxZoom: 4,
    });
    expect(viewport.worldToScreen(30, 40)).toEqual({ x: 70, y: 60 });
    expect(viewport.screenToWorld(70, 60)).toEqual({ x: 30, y: 40 });
    expect(viewport.getTranslation()).toEqual({ x: 10, y: -20, zoom: 2 });
    expect(viewport.getVisibleWorldBounds()).toEqual({
      x: -5,
      y: 10,
      width: 400,
      height: 300,
    });

    const fitted = viewport.fitBounds(
      { x: -100, y: -50, width: 200, height: 100 },
      { padding: 20 },
    );
    // Available area: 760x560; limiting scale is 760/200 = 3.8.
    expect(fitted.zoom).toBeCloseTo(3.8, 6);
    expect(fitted.panX).toBeCloseTo(400, 6);
    expect(fitted.panY).toBeCloseTo(300, 6);
    expect(viewport.worldToScreen(0, 0).x).toBeCloseTo(400, 6);
    expect(viewport.worldToScreen(0, 0).y).toBeCloseTo(300, 6);

    const focused = viewport.focusPoint(50, -20, { zoom: 2 });
    expect(focused.zoom).toBe(2);
    expect(viewport.worldToScreen(50, -20)).toEqual({ x: 400, y: 300 });
    expect(clampViewportZoom(100, 0.5, 4)).toBe(4);
    expect(clampViewportZoom(0, 0.5, 4)).toBe(0.5);
    expect(clampViewportZoom(Number.NaN, 0.5, 4)).toBe(1);
  });

  test("zoom anchors, translation contract, change notifications and resize", () => {
    const viewport = new CanvasViewport({
      width: 800,
      height: 600,
      minZoom: DEFAULT_VIEWPORT_MIN_ZOOM,
      maxZoom: DEFAULT_VIEWPORT_MAX_ZOOM,
    });
    const events: string[] = [];
    const unsubscribe = viewport.subscribe((change) => {
      events.push(`${change.reason}:${change.translation.zoom}`);
    });
    const anchor = { x: 200, y: 150 };
    const worldBefore = viewport.screenToWorld(anchor.x, anchor.y);
    expect(viewport.zoomAt(2, anchor)).toBe(2);
    const screenAfter = viewport.worldToScreen(worldBefore.x, worldBefore.y);
    expect(screenAfter.x).toBeCloseTo(anchor.x, 6);
    expect(screenAfter.y).toBeCloseTo(anchor.y, 6);
    expect(viewport.zoomAt(100, anchor)).toBe(DEFAULT_VIEWPORT_MAX_ZOOM);
    expect(viewport.zoomAt(0.0001, anchor)).toBe(DEFAULT_VIEWPORT_MIN_ZOOM);

    viewport.setTranslation({ x: 40, y: 50, zoom: 1.5 });
    expect(viewport.getTranslation()).toEqual({ x: 40, y: 50, zoom: 1.5 });
    expect(viewport.worldToScreen(10, 20)).toEqual({ x: 55, y: 80 });
    viewport.panBy(-10, 5);
    expect(viewport.getTranslation().x).toBe(30);
    expect(viewport.getTranslation().y).toBe(55);
    viewport.setViewportSize(1024, 768);
    expect(viewport.width).toBe(1024);
    expect(viewport.height).toBe(768);
    expect(events).toEqual([
      "zoom:2",
      "zoom:4",
      "zoom:0.25",
      "translation:1.5",
      "pan:1.5",
      "resize:1.5",
    ]);
    unsubscribe();
    viewport.reset();
    expect(viewport.getTranslation()).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(events).toHaveLength(6);
  });

  test("animated easing and inertial panning advance deterministically", () => {
    const viewport = new CanvasViewport({ width: 800, height: 600 });
    const reasons: string[] = [];
    viewport.subscribe((change) => reasons.push(change.reason));
    viewport.animateTo(
      { panX: 120, panY: -60, zoom: 2 },
      { durationMs: 100, easing: easeOutCubic },
    );
    expect(viewport.isAnimating).toBe(true);
    expect(viewport.step(50)).toBe(true);
    expect(viewport.panX).toBeGreaterThan(0);
    expect(viewport.panX).toBeLessThan(120);
    expect(viewport.step(50)).toBe(false);
    expect(viewport.getTranslation()).toEqual({ x: 120, y: -60, zoom: 2 });
    expect(reasons).toContain("animate");

    viewport.setTranslation({ x: 0, y: 0, zoom: 1 });
    reasons.length = 0;
    viewport.fling(600, -300, { friction: 0.5, minVelocity: 1 });
    expect(viewport.isAnimating).toBe(true);
    viewport.step(1000 / 60);
    expect(viewport.panX).toBeGreaterThan(0);
    expect(viewport.panY).toBeLessThan(0);
    let guard = 0;
    while (viewport.isAnimating && guard < 200) {
      viewport.step(1000 / 60);
      guard++;
    }
    expect(viewport.isAnimating).toBe(false);
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons.every((reason) => reason === "inertia")).toBe(true);
    expect(Number.isFinite(viewport.panX)).toBe(true);
    expect(Number.isFinite(viewport.panY)).toBe(true);
  });
});

describe("ThemeAdapter and token resolution", () => {
  test("resolves OKLCH, light-dark, calc and CSS variable chains", () => {
    expect(convertOklchToCss("oklch(0% 0 0)")).toBe("#000000");
    expect(convertOklchToCss("oklch(100% 0 0)")).toBe("#ffffff");
    expect(convertOklchToCss("oklch(50% 0.1 180 / 50%)")).toMatch(
      /^rgba\(\d+, \d+, \d+, 0\.5\)$/,
    );
    expect(convertOklchToCss("oklch(50% calc(0.05 * 2) 180)")).not.toBeNull();
    expect(convertOklchToCss("not-a-color")).toBeNull();
    expect(resolveLightDarkColor("light-dark(#111111, #222222)", "light")).toBe(
      "#111111",
    );
    expect(resolveLightDarkColor("light-dark(#111111, #222222)", "dark")).toBe(
      "#222222",
    );
    expect(
      resolveLightDarkColor(
        "light-dark(light-dark(#111111, #222222), #333333)",
        "dark",
      ),
    ).toBe("#333333");
    expect(resolveCanvasColor("oklch(100% 0 0)", "light")).toBe("#ffffff");

    const theme = resolveCanvasTheme({
      mode: "dark",
      dpr: 2,
      variables: {
        "--md-surface": "oklch(14.5% 0.018 262)",
        "--surface-canvas": "var(--md-surface)",
        "--md-primary":
          "light-dark(oklch(47% 0.17 262), oklch(76% calc(0.17 * 0.92) 262))",
        "--accent-primary": "var(--md-primary)",
        "--text-primary": "#f0f0f0",
        "--kveria-font-ui": "Test Sans",
        "--kveria-font-ui-size": "16px",
        "--kveria-motion-scale": "0.5",
      },
    });
    expect(theme.mode).toBe("dark");
    expect(theme.dpr).toBe(2);
    expect(theme.paint.background).toMatch(/^#[0-9a-f]{6}$/);
    expect(theme.paint.accent).toMatch(/^#[0-9a-f]{6}$/);
    expect(theme.paint.background).not.toContain("oklch");
    expect(theme.paint.background).not.toContain("var(");
    expect(theme.paint.text).toBe("#f0f0f0");
    expect(theme.fonts.uiFamily).toBe("Test Sans");
    expect(theme.fonts.uiSizePx).toBe(16);
    expect(theme.fonts.uiFont).toBe("16px Test Sans");
    expect(theme.motionScale).toBe(0.5);
    expect(theme.tokenKey).toContain("mode=dark");
    expect(theme.paint.gridLine).not.toBe(theme.paint.background);

    const cyclic = resolveCanvasTheme({
      mode: "light",
      variables: {
        "--a": "var(--b)",
        "--b": "var(--a)",
        "--surface-canvas": "var(--a, #123456)",
      },
    });
    expect(cyclic.paint.background).toBe("#123456");
  });

  test("adapter palette overrides, light/dark defaults, DPR and notifications", () => {
    const light = resolveCanvasTheme({ mode: "light", maxDpr: 1.5, dpr: 3 });
    const dark = resolveCanvasTheme({ mode: "dark", dpr: 3 });
    expect(light.dpr).toBe(1.5);
    expect(light.paint.background).not.toBe(dark.paint.background);
    expect(light.paint.text).not.toBe(dark.paint.text);

    let onChangeCalls = 0;
    const adapter = new ThemeAdapter({
      mode: "light",
      palette: {
        background: "#101010",
        accent: "oklch(62.8% 0.2577 29.23)",
        gridLine: "#202020",
      },
      onChange: () => {
        onChangeCalls++;
      },
    });
    const events: CanvasTheme[] = [];
    adapter.subscribe((theme) => events.push(theme));
    expect(adapter.resolve("background")).toBe("#101010");
    expect(adapter.resolve("gridLine")).toBe("#202020");
    expect(adapter.resolve("accent")).toMatch(/^#[0-9a-f]{6}$/);

    adapter.setMode("dark");
    expect(adapter.theme.mode).toBe("dark");
    expect(events).toHaveLength(1);
    expect(onChangeCalls).toBe(1);
    adapter.setDpr(2);
    expect(adapter.theme.dpr).toBe(2);
    expect(events).toHaveLength(2);
    adapter.setReducedMotion(true);
    expect(adapter.theme.reducedMotion).toBe(true);
    expect(adapter.theme.motionScale).toBe(0);
    expect(events).toHaveLength(3);
    adapter.setFonts({ monoFamily: "Mono Test", monoSizePx: 11 });
    expect(adapter.theme.fonts.monoFont).toBe("11px Mono Test");
    adapter.setTokens({ "--text-primary": "#abcdef" });
    expect(adapter.theme.paint.text).toBe("#abcdef");
    adapter.setPalette(null);
    expect(adapter.theme.paint.background).not.toBe("#101010");
    adapter.dispose();
    const countAfterDispose = events.length;
    adapter.setMode("light");
    expect(events).toHaveLength(countAfterDispose);
  });
});

describe("Canvas background layer", () => {
  const baseTheme = resolveCanvasTheme({
    mode: "light",
    dpr: 2,
    palette: {
      background: "#101010",
      accent: "#222222",
      border: "#333333",
      gridLine: "#202020",
      gridMajorLine: "#303030",
      particle: "#404040",
      particleHighlight: "#505050",
    },
  });

  test("renders cached offscreen background and invalidates on viewport/theme changes", () => {
    const viewport = new CanvasViewport({ width: 400, height: 300 });
    const offscreen = createMockOffscreenCanvas();
    let factoryCalls = 0;
    const layer = new CanvasBackgroundLayer({
      viewport,
      theme: baseTheme,
      gridSize: 50,
      majorGridEvery: 2,
      particleCount: 4,
      seed: 7,
      createOffscreenCanvas: () => {
        factoryCalls++;
        return offscreen.canvas;
      },
    });
    const entity = layer.entity;
    expect(layer.interactive).toBe(false);
    expect(layer.order).toBe(-1000);
    expect(layer.hitTestPriority).toBe(-1000);
    expect(layer.getWorldBounds()).toBeNull();
    expect(entity.interactive).toBe(false);
    expect(entity.a11yProjection).toBe("never");
    expect(entity.a11yHidden).toBe(true);

    const mock = createMockRenderer();
    entity.render(mock.renderer);
    expect(factoryCalls).toBe(1);
    expect(offscreen.calls.transforms[0]).toEqual([2, 0, 0, 2, 0, 0]);
    expect(offscreen.calls.fillRects).toHaveLength(1);
    expect(offscreen.calls.fillStyles[0]).toBe("#101010");
    expect(offscreen.calls.strokes.length).toBeGreaterThanOrEqual(2);
    expect(mock.calls.drawImages).toEqual([{ dx: 0, dy: 0, dw: 400, dh: 300 }]);
    expect(mock.calls.circles).toHaveLength(4);
    expect(mock.calls.flushes).toBe(1);
    expect(entity.getRenderStats()).toEqual({
      renders: 1,
      cacheHits: 0,
      cacheMisses: 1,
      pointer: null,
    });

    entity.render(mock.renderer);
    expect(factoryCalls).toBe(1);
    expect(mock.calls.drawImages).toHaveLength(2);
    expect(entity.getRenderStats().cacheHits).toBe(1);
    expect(entity.getRenderStats().cacheMisses).toBe(1);

    viewport.setPan(10, 0);
    entity.render(mock.renderer);
    expect(factoryCalls).toBe(2);
    expect(offscreen.calls.fillRects).toHaveLength(2);
    expect(entity.getRenderStats().cacheMisses).toBe(2);

    const nextTheme = resolveCanvasTheme({
      mode: "dark",
      dpr: 2,
      palette: { ...baseTheme.paint, background: "#050505" },
    });
    entity.setTheme(nextTheme);
    entity.render(mock.renderer);
    expect(factoryCalls).toBe(3);
    expect(offscreen.calls.fillRects).toHaveLength(3);
    expect(offscreen.calls.fillStyles.at(-1)).toBe("#050505");
  });

  test("falls back to direct IRenderer paths and guards pointer/reduced motion", () => {
    const viewport = new CanvasViewport({ width: 400, height: 300 });
    const entity = new BackgroundEntity({
      viewport,
      theme: baseTheme,
      gridSize: 50,
      particleCount: 3,
      seed: 2,
      createOffscreenCanvas: () => null,
    });
    const mock = createMockRenderer();
    entity.render(mock.renderer);
    expect(mock.calls.drawImages).toHaveLength(0);
    expect(mock.calls.fills).toContain("#101010");
    expect(mock.calls.strokes.some((s) => s.color === "#202020")).toBe(true);
    expect(mock.calls.strokes.some((s) => s.color === "#303030")).toBe(true);
    expect(mock.calls.circles).toHaveLength(3);
    expect(entity.getRenderStats().cacheMisses).toBe(1);

    const interactive = new BackgroundEntity({
      viewport,
      theme: baseTheme,
      particleCount: 12,
      seed: 3,
      animateParticles: true,
      pointerRepulsion: true,
      pointerRadius: 1000,
      pointerStrength: 30,
      createOffscreenCanvas: () => null,
    });
    const before = createMockRenderer();
    interactive.render(before.renderer);
    const positionsBefore = before.calls.circles.map((c) => ({
      x: c.cx,
      y: c.cy,
    }));
    expect(interactive.advance(100)).toBe(true);
    interactive.updatePointer(200, 150);
    const after = createMockRenderer();
    interactive.render(after.renderer);
    const positionsAfter = after.calls.circles.map((c) => ({
      x: c.cx,
      y: c.cy,
    }));
    expect(positionsAfter).not.toEqual(positionsBefore);
    expect(interactive.getRenderStats().pointer).toEqual({ x: 200, y: 150 });
    interactive.clearPointer();
    expect(interactive.getRenderStats().pointer).toBeNull();

    interactive.setPattern({ reducedMotion: true });
    expect(interactive.advance(100)).toBe(false);
    interactive.updatePointer(10, 10);
    expect(interactive.getRenderStats().pointer).toBeNull();
    const frozen1 = createMockRenderer();
    interactive.render(frozen1.renderer);
    const frozenPositions = frozen1.calls.circles.map((c) => ({
      x: c.cx,
      y: c.cy,
    }));
    const frozen2 = createMockRenderer();
    interactive.render(frozen2.renderer);
    expect(frozen2.calls.circles.map((c) => ({ x: c.cx, y: c.cy }))).toEqual(
      frozenPositions,
    );
  });

  test("layer layer contract mounts/unmounts through the scene", () => {
    const viewport = new CanvasViewport({ width: 200, height: 100 });
    const layer = new CanvasBackgroundLayer({
      viewport,
      theme: baseTheme,
      createOffscreenCanvas: () => null,
    });
    const added: unknown[] = [];
    const removed: unknown[] = [];
    const scene = {
      add(entity: unknown) {
        added.push(entity);
        return scene;
      },
      remove(entity: unknown) {
        removed.push(entity);
        return scene;
      },
    } as unknown as CoreScene;
    layer.mount(scene, { viewport, theme: baseTheme });
    expect(added).toEqual([layer.entity]);
    layer.mount(scene, { viewport, theme: baseTheme });
    expect(added).toHaveLength(1);
    layer.unmount(scene);
    expect(removed).toEqual([layer.entity]);
    layer.dispose();
  });
});

describe("CanvasLayerRegistry", () => {
  test("orders layers, prioritizes hit testing and culls by viewport bounds", () => {
    const registry = new CanvasLayerRegistry();
    const mountOrder: string[] = [];
    const unmountOrder: string[] = [];
    const makeLayer = (
      id: string,
      order: number,
      priority: number,
      interactive: boolean,
      bounds: { x: number; y: number; width: number; height: number } | null,
      visible = true,
    ): CanvasLayer => ({
      id,
      order,
      hitTestPriority: priority,
      interactive,
      visible,
      getWorldBounds: () => bounds,
      mount() {
        mountOrder.push(id);
      },
      unmount() {
        unmountOrder.push(id);
      },
      updateTheme() {},
      updateViewport() {},
      dispose() {},
    });
    const background = makeLayer("background", -1000, -100, false, null);
    const overlay = makeLayer(
      "overlay",
      100,
      50,
      true,
      { x: 100, y: 100, width: 100, height: 100 },
      true,
    );
    const offscreen = makeLayer(
      "far",
      20,
      10,
      true,
      { x: 2000, y: 2000, width: 10, height: 10 },
      true,
    );
    const hidden = makeLayer(
      "hidden",
      10,
      999,
      true,
      { x: 0, y: 0, width: 50, height: 50 },
      false,
    );
    registry.register(offscreen);
    registry.register(overlay);
    registry.register(background);
    registry.register(hidden);
    expect(() => registry.register(overlay)).toThrow(/duplicate layer id/);
    expect(registry.listIds()).toEqual([
      "background",
      "hidden",
      "far",
      "overlay",
    ]);
    expect(registry.hitTestOrder().map((layer) => layer.id)).toEqual([
      "overlay",
      "far",
    ]);
    const viewport = new CanvasViewport({ width: 800, height: 600 });
    expect(registry.visibleLayers(viewport).map((layer) => layer.id)).toEqual(
      ["background", "far", "overlay"].filter((id) => id !== "far"),
    );
    const scene = {} as CoreScene;
    registry.mount(scene, {
      viewport,
      theme: resolveCanvasTheme({ mode: "light" }),
    });
    expect(mountOrder).toEqual(["background", "hidden", "far", "overlay"]);
    registry.unmount(scene);
    expect(unmountOrder).toEqual(["overlay", "far", "hidden", "background"]);
    expect(registry.unregister("hidden", { dispose: true })).toBe(true);
    expect(registry.unregister("hidden")).toBe(false);
    registry.dispose();
    expect(registry.listIds()).toEqual([]);
  });
});

describe("ForceLayoutRunner", () => {
  const graph = {
    nodes: [{ id: "a" }, { id: "b" }, { id: "c" }],
    links: [
      { source: "a", target: "b" },
      { source: "b", target: "c" },
    ],
  } as const;

  test("is deterministic with a seeded runner and enforces the step budget", () => {
    const updates: number[] = [];
    const runnerA = new ForceLayoutRunner({
      seed: 42,
      stepBudget: 1,
      onUpdate: (snapshot) => updates.push(snapshot.frame),
    });
    const runnerB = new ForceLayoutRunner({ seed: 42, stepBudget: 2 });
    runnerA.setGraph(graph);
    runnerB.setGraph(graph);
    runnerA.step(5);
    runnerA.step(5);
    runnerB.step(10);
    expect(runnerA.getSnapshot().frame).toBe(2);
    expect(runnerB.getSnapshot().frame).toBe(1);
    expect(runnerA.getPositions()).toEqual(runnerB.getPositions());
    expect(updates.length).toBeGreaterThan(0);

    const runnerC = new ForceLayoutRunner({ seed: 42, stepBudget: 10 });
    const runnerD = new ForceLayoutRunner({ seed: 42, stepBudget: 10 });
    runnerC.setGraph(graph);
    runnerD.setGraph(graph);
    for (let i = 0; i < 8; i++) {
      runnerC.step();
      runnerD.step();
    }
    expect(runnerC.getPositions()).toEqual(runnerD.getPositions());
    expect(runnerC.getLivePositions().length).toBe(graph.nodes.length * 2);
    expect(runnerC.getNodePosition("b")).toEqual(
      runnerC.getPositions()[1] ?? null,
    );
    expect(runnerC.getNodePosition("missing")).toBeNull();
  });

  test("supports incremental graph updates, pins, drag helpers and reheat", () => {
    const runner = new ForceLayoutRunner({ seed: 7, stepBudget: 1000 });
    runner.setGraph({
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 10, y: 0 },
      ],
      links: [{ source: "a", target: "b" }],
    });
    runner.step();
    const beforeA = runner.getNodePosition("a");
    runner.appendGraph({
      nodes: [{ id: "c" }, { id: "a", x: 999, y: 999 }],
      links: [{ source: "b", target: "c" }],
    });
    expect(runner.getNodeIds()).toEqual(["a", "b", "c"]);
    expect(runner.getNodePosition("a")).toEqual(beforeA);

    runner.pinNode("a", 50, 60);
    expect(runner.getNodePosition("a")).toEqual({ id: "a", x: 50, y: 60 });
    runner.removeNodes(["b"]);
    expect(runner.getNodeIds()).toEqual(["a", "c"]);
    expect(runner.getNodePosition("a")).toEqual({ id: "a", x: 50, y: 60 });
    runner.step();
    expect(runner.getNodePosition("a")).toEqual({ id: "a", x: 50, y: 60 });
    runner.unpinNode("a");
    runner.setNodePin("a", { x: 12 });
    runner.clearNodePin("a", { y: true });
    expect(runner.getNodePosition("a")?.x).toBe(12);

    runner.step(5000);
    while (runner.isActive) {
      runner.step();
    }
    expect(runner.isActive).toBe(false);
    runner.beginDrag("c", 70, 80);
    expect(Boolean(runner.isActive)).toBe(true);
    expect(runner.getNodePosition("c")).toEqual({ id: "c", x: 70, y: 80 });
    runner.dragTo("c", 75, 85);
    expect(runner.getNodePosition("c")).toEqual({ id: "c", x: 75, y: 85 });
    runner.step();
    expect(runner.getNodePosition("c")).toEqual({ id: "c", x: 75, y: 85 });
    runner.endDrag("c");
    runner.reheat(0.8);
    expect(Boolean(runner.isActive)).toBe(true);
    runner.step();
    expect(runner.getNodePosition("c")).not.toEqual({
      id: "c",
      x: 75,
      y: 85,
    });

    runner.dispose();
    expect(runner.isDisposed).toBe(true);
    expect(runner.getPositions()).toEqual([]);
    expect(() => runner.step()).toThrow();
  });
});

describe("Accessibility and automation contracts", () => {
  test("announcer history, listeners and live-region projection", () => {
    const announcer = new CanvasAnnouncer({ maxHistory: 2 });
    const received: string[] = [];
    const unsubscribe = announcer.subscribe((item) => {
      received.push(item.message);
    });
    expect(announcer.announce("   ")).toBeNull();
    const first = announcer.announce("Node focused");
    expect(first?.politeness).toBe("polite");
    announcer.announce("Warning", { politeness: "assertive" });
    announcer.announce("Third");
    expect(announcer.getMessages().map((item) => item.message)).toEqual([
      "Warning",
      "Third",
    ]);
    expect(announcer.getLatest()?.message).toBe("Third");
    expect(received).toEqual(["Node focused", "Warning", "Third"]);
    const live = announcementToLiveRegion({
      id: 1,
      message: "Alert",
      politeness: "assertive",
    });
    expect(live).toEqual({
      role: "alert",
      "aria-live": "assertive",
      "aria-atomic": true,
      text: "Alert",
    });
    unsubscribe();
    announcer.clear();
    expect(announcer.getMessages()).toEqual([]);
    announcer.dispose();
    expect(announcer.announce("ignored")).toBeNull();
  });

  test("semantic projection focus navigation, activation and aria attributes", () => {
    const announcer = new CanvasAnnouncer();
    const projection = new CanvasSemanticProjection({
      announcer,
      nodes: [
        { id: "one", role: "button", label: "One" },
        { id: "two", role: "button", label: "Two", disabled: true },
        {
          id: "three",
          role: "option",
          label: "Three",
          value: "3",
          selected: true,
        },
      ],
    });
    const snapshots: number[] = [];
    projection.subscribe((snapshot) => snapshots.push(snapshot.nodes.length));
    expect(projection.focus("missing")).toBe(false);
    expect(projection.focus("one", { announce: true })).toBe(true);
    expect(announcer.getLatest()?.message).toBe("One");
    expect(projection.handleKey("ArrowDown")).toEqual({
      handled: true,
      focusedId: "three",
      activated: null,
    });
    expect(projection.handleKey("ArrowDown")).toEqual({
      handled: true,
      focusedId: "one",
      activated: null,
    });
    expect(projection.handleKey("End")).toEqual({
      handled: true,
      focusedId: "three",
      activated: null,
    });
    expect(projection.handleKey("Home")).toEqual({
      handled: true,
      focusedId: "one",
      activated: null,
    });
    expect(projection.handleKey("Enter").activated?.id).toBe("one");
    expect(projection.handleKey("x")).toEqual({
      handled: false,
      focusedId: "one",
      activated: null,
    });
    expect(projection.moveFocus("previous", { wrap: false })).toBeNull();
    expect(
      navigateSemanticFocus(projection.getNodes(), "one", "next", {
        wrap: false,
      }),
    ).toBe("three");
    expect(
      navigateSemanticFocus(projection.getNodes(), "three", "next", {
        wrap: false,
      }),
    ).toBeNull();
    expect(projection.getSnapshot().activeDescendantId).toBe("one");

    projection.upsertNode({ id: "four", role: "button", label: "Four" });
    projection.removeNode("four");
    projection.removeNode("one");
    expect(projection.getFocusedId()).toBeNull();
    expect(projection.getSnapshot().focusedId).toBeNull();
    projection.blur();
    expect(snapshots.length).toBeGreaterThan(0);

    const attributes = semanticNodeToAriaAttributes({
      id: "three",
      role: "option",
      label: "Three",
      description: "Third item",
      value: "3",
      selected: true,
      disabled: false,
      expanded: true,
    });
    expect(attributes).toEqual({
      role: "option",
      "aria-label": "Three",
      "aria-description": "Third item",
      "aria-valuetext": "3",
      "aria-selected": true,
      "aria-disabled": false,
      "aria-expanded": true,
    });
    projection.dispose();
  });

  test("stable test registry supports snapshots and scoped unregister", () => {
    const registry = new CanvasTestRegistry();
    const snapshot = {
      surfaceId: "surface",
      disposed: false,
      paused: false,
      running: true,
      width: 100,
      height: 80,
      dpr: 1,
      renderMode: "onDemand",
      themeMode: "light",
      themeKey: "key",
      viewport: {
        panX: 0,
        panY: 0,
        zoom: 1,
        width: 100,
        height: 80,
        translation: { x: 0, y: 0, zoom: 1 },
      },
      layerIds: [],
      renderRequests: 0,
      announcements: [],
      semanticNodes: [],
      focusedSemanticId: null,
    } satisfies CanvasSurfaceTestSnapshot;
    const first = { getSnapshot: () => snapshot };
    const second = { getSnapshot: () => ({ ...snapshot, renderRequests: 2 }) };
    const unregisterFirst = registry.register("surface", first);
    registry.register("surface", second);
    unregisterFirst();
    expect(registry.has("surface")).toBe(true);
    expect(registry.snapshot("surface")?.renderRequests).toBe(2);
    expect(registry.listIds()).toEqual(["surface"]);
    const globalRegistry = getCanvasTestRegistry();
    expect(getCanvasTestRegistry()).toBe(globalRegistry);
    expect(
      (globalThis as unknown as Record<string, unknown>)[
        CANVAS_SURFACE_TEST_REGISTRY_KEY
      ],
    ).toBe(globalRegistry);
    registry.clear();
    expect(registry.listIds()).toEqual([]);
  });
});

describe("Snapshot contracts", () => {
  test("SVG readiness/capture metadata and structured errors", () => {
    const scene: CanvasSnapshotScene = {
      width: 320,
      height: 240,
      renderMode: "onDemand",
      structureVersion: 3,
      toSVG: () => '<svg width="320" height="240"></svg>',
      getRoot: () => ({ children: [1, 2, 3] }),
    };
    const registry = new CanvasSnapshotRegistry();
    expect(registry.getReadiness(scene)).toEqual({
      ready: true,
      format: "svg",
      width: 320,
      height: 240,
    });
    const result = registry.capture(scene, {
      dpr: 2,
      themeMode: "dark",
    });
    expect(result.format).toBe("svg");
    expect(result.mimeType).toBe("image/svg+xml");
    expect(result.data).toContain("<svg");
    expect(result.width).toBe(320);
    expect(result.height).toBe(240);
    expect(result.metadata).toEqual({
      sceneWidth: 320,
      sceneHeight: 240,
      dpr: 2,
      renderMode: "onDemand",
      structureVersion: 3,
      entityCount: 3,
      themeMode: "dark",
      ready: true,
    });
    expect(registry.getReadiness(scene, { format: "png" })).toMatchObject({
      ready: false,
      format: "png",
    });
    try {
      registry.capture(scene, { format: "png" });
      throw new Error("expected snapshot error");
    } catch (error) {
      expect(error).toBeInstanceOf(CanvasSnapshotError);
      expect((error as CanvasSnapshotError).code).toBe("NO_ADAPTER");
    }
    expect(() =>
      registry.capture({ ...scene, width: 0 }, { format: "svg" }),
    ).toThrow(/finite and positive/);
    expect(() =>
      registry.capture(
        {
          ...scene,
          toSVG: () => {
            throw new Error("boom");
          },
        },
        { format: "svg" },
      ),
    ).toThrow(/SVG snapshot failed: boom/);
    expect(() =>
      registry.register(new CanvasSnapshotRegistry().list()[0]!),
    ).toThrow(/duplicate adapter id/);
    registry.dispose();
    expect(registry.list()).toEqual([]);
  });
});

describe("CanvasSceneHost lifecycle", () => {
  function createFakeScene(): {
    readonly scene: CanvasSceneHandle;
    readonly state: {
      width: number;
      height: number;
      renderMode: "always" | "onDemand";
      maxDPR: number | undefined;
      respectReducedMotion: boolean | undefined;
      readonly dirty: Array<{ reason: string; entity?: string } | undefined>;
      readonly resizes: Array<[number, number]>;
      readonly added: unknown[];
      readonly removed: unknown[];
      starts: number;
      stops: number;
      destroys: number;
      steps: number;
    };
  } {
    const state = {
      width: 0,
      height: 0,
      renderMode: "onDemand" as "always" | "onDemand",
      maxDPR: undefined as number | undefined,
      respectReducedMotion: undefined as boolean | undefined,
      dirty: [] as Array<{ reason: string; entity?: string } | undefined>,
      resizes: [] as Array<[number, number]>,
      added: [] as unknown[],
      removed: [] as unknown[],
      starts: 0,
      stops: 0,
      destroys: 0,
      steps: 0,
    };
    const scene: CanvasSceneHandle = {
      get width() {
        return state.width;
      },
      set width(value: number) {
        state.width = value;
      },
      get height() {
        return state.height;
      },
      set height(value: number) {
        state.height = value;
      },
      get renderMode() {
        return state.renderMode;
      },
      set renderMode(value: "always" | "onDemand") {
        state.renderMode = value;
      },
      get maxDPR() {
        return state.maxDPR;
      },
      set maxDPR(value: number | undefined) {
        state.maxDPR = value;
      },
      get respectReducedMotion() {
        return state.respectReducedMotion;
      },
      set respectReducedMotion(value: boolean | undefined) {
        state.respectReducedMotion = value;
      },
      markDirty(source) {
        state.dirty.push(
          source === undefined
            ? undefined
            : {
                reason: source.reason,
                ...(source.entity !== undefined
                  ? { entity: source.entity }
                  : {}),
              },
        );
      },
      resize(width: number, height: number) {
        state.width = width;
        state.height = height;
        state.resizes.push([width, height]);
      },
      add(entity: unknown) {
        state.added.push(entity);
      },
      remove(entity: unknown) {
        const index = state.added.indexOf(entity);
        if (index !== -1) {
          state.added.splice(index, 1);
        }
        state.removed.push(entity);
      },
      start() {
        state.starts++;
      },
      stop() {
        state.stops++;
      },
      destroy() {
        state.destroys++;
      },
      step() {
        state.steps++;
      },
      toSVG() {
        return "<svg></svg>";
      },
      get structureVersion() {
        return 5;
      },
      getRoot() {
        return {
          children: state.added as never[],
        };
      },
    };
    return { scene, state };
  }

  function createCanvas(width = 800, height = 600): HTMLCanvasElement {
    return {
      width: 0,
      height: 0,
      clientWidth: width,
      clientHeight: height,
      style: {},
      getBoundingClientRect: () => ({ width, height }),
      addEventListener() {},
      removeEventListener() {},
      getContext: () => null,
    } as unknown as HTMLCanvasElement;
  }

  test("mounts one scene/layer, resizes, switches theme/DPR/visibility and disposes", () => {
    const canvas = createCanvas();
    const harness = createFakeScene();
    const sceneFactoryCalls: Array<{
      canvas: unknown;
      options: SceneOptions;
    }> = [];
    const sceneFactory = (target: HTMLCanvasElement, options: SceneOptions) => {
      sceneFactoryCalls.push({ canvas: target, options });
      return harness.scene;
    };

    const resizeObserved: unknown[] = [];
    let resizeCallback: (
      entry: CanvasResizeObserverEntryLike | null,
    ) => void = () => {};
    let resizeDisconnected = 0;
    const resizeObserverFactory = (
      callback: (entry: CanvasResizeObserverEntryLike | null) => void,
    ) => {
      resizeCallback = callback;
      return {
        observe(target: unknown) {
          resizeObserved.push(target);
        },
        disconnect() {
          resizeDisconnected++;
        },
      };
    };

    let currentDpr = 2;
    interface QueryMock extends CanvasMediaQueryListLike {
      readonly listeners: Set<() => void>;
      matches: boolean;
    }
    const reducedQuery: QueryMock = {
      matches: false,
      listeners: new Set<() => void>(),
      addEventListener(_type, listener) {
        reducedQuery.listeners.add(listener);
      },
      removeEventListener(_type, listener) {
        reducedQuery.listeners.delete(listener);
      },
    };
    const resolutionQueries = new Map<string, QueryMock>();
    const matchMedia: CanvasMatchMediaFactory = (query) => {
      if (query.includes("prefers-reduced-motion")) {
        return reducedQuery;
      }
      const existing = resolutionQueries.get(query);
      if (existing !== undefined) {
        return existing;
      }
      const queryMock: QueryMock = {
        matches: true,
        listeners: new Set<() => void>(),
        addEventListener(_type, listener) {
          queryMock.listeners.add(listener);
        },
        removeEventListener(_type, listener) {
          queryMock.listeners.delete(listener);
        },
      };
      resolutionQueries.set(query, queryMock);
      return queryMock;
    };

    const visibilityListeners = new Set<() => void>();
    const visibility = {
      hidden: false,
      visibilityState: "visible",
      addEventListener(_type: string, listener: () => void) {
        visibilityListeners.add(listener);
      },
      removeEventListener(_type: string, listener: () => void) {
        visibilityListeners.delete(listener);
      },
    };

    const viewport = new CanvasViewport();
    const adapter = new ThemeAdapter({
      mode: "light",
      palette: { background: "#111111", accent: "#222222" },
    });
    const announcer = new CanvasAnnouncer();
    const projection = new CanvasSemanticProjection({ announcer });
    const testRegistry = new CanvasTestRegistry();
    const readyHosts: CanvasSceneHost[] = [];
    const disposedHosts: CanvasSceneHost[] = [];

    const host = new CanvasSceneHost({
      canvas,
      surfaceId: "graph-surface",
      viewport,
      theme: adapter,
      maxDPR: undefined,
      autoStart: true,
      sceneFactory,
      resizeObserverFactory,
      matchMedia,
      visibilitySource: visibility,
      getDevicePixelRatio: () => currentDpr,
      announcer,
      semanticProjection: projection,
      testRegistry,
      onReady: (value) => readyHosts.push(value),
      onDispose: (value) => disposedHosts.push(value),
    });

    expect(sceneFactoryCalls).toHaveLength(1);
    expect(sceneFactoryCalls[0]?.canvas).toBe(canvas);
    expect(sceneFactoryCalls[0]?.options).toMatchObject({
      disableWindowResize: true,
      renderMode: "onDemand",
      respectReducedMotion: true,
      contentProjection: false,
      autoThrottle: true,
    });
    expect(readyHosts).toEqual([host]);
    expect(host.width).toBe(800);
    expect(host.height).toBe(600);
    expect(host.theme.dpr).toBe(2);
    expect(host.running).toBe(true);
    expect(host.paused).toBe(false);
    expect(harness.state.starts).toBe(1);
    expect(harness.state.added).toHaveLength(1);
    expect(harness.state.added[0]).toBe(host.backgroundLayer?.entity);
    expect(harness.state.resizes.at(-1)).toEqual([800, 600]);
    expect(resizeObserved).toEqual([canvas]);
    expect(viewboxEqual(viewport.getSnapshot(), 800, 600)).toBe(true);
    expect(testRegistry.has("graph-surface")).toBe(true);
    const hooks = testRegistry.get("graph-surface");
    expect(hooks?.getSnapshot()).toEqual(host.getTestSnapshot());
    expect(hooks?.getSnapshot().layerIds).toEqual(["background"]);
    expect(hooks?.getSnapshot().themeMode).toBe("light");

    // ResizeObserver drives logical size and scene resize.
    resizeCallback({ width: 1024, height: 768 });
    expect(host.width).toBe(1024);
    expect(host.height).toBe(768);
    expect(harness.state.resizes.at(-1)).toEqual([1024, 768]);
    expect(host.backgroundLayer?.entity.width).toBe(1024);
    expect(host.backgroundLayer?.entity.height).toBe(768);
    expect(
      harness.state.dirty.some((entry) => entry?.reason === "resize"),
    ).toBe(true);

    // Theme change invalidates background and marks the on-demand scene dirty.
    adapter.setMode("dark");
    expect(host.theme.mode).toBe("dark");
    expect(host.backgroundLayer?.entity.theme.mode).toBe("dark");
    expect(harness.state.dirty.some((entry) => entry?.reason === "theme")).toBe(
      true,
    );
    expect(host.getTestSnapshot().themeMode).toBe("dark");

    // Reduced-motion media query updates theme/background without leaking state.
    reducedQuery.matches = true;
    for (const listener of [...reducedQuery.listeners]) {
      listener();
    }
    expect(host.theme.reducedMotion).toBe(true);
    expect(host.backgroundLayer?.entity.reducedMotion).toBe(true);

    // DPR media query change re-arms for the next ratio and rescales the scene.
    currentDpr = 3;
    const resolution2 = resolutionQueries.get("(resolution: 2dppx)");
    expect(resolution2).toBeDefined();
    for (const listener of [...(resolution2?.listeners ?? [])]) {
      listener();
    }
    expect(host.theme.dpr).toBe(3);
    expect(harness.state.resizes.at(-1)).toEqual([1024, 768]);
    expect(resolutionQueries.has("(resolution: 3dppx)")).toBe(true);
    expect(harness.state.dirty.some((entry) => entry?.reason === "dpr")).toBe(
      true,
    );

    // Visibility pause/resume stops and restarts the scene loop.
    const stopsBefore = harness.state.stops;
    visibility.hidden = true;
    visibility.visibilityState = "hidden";
    for (const listener of [...visibilityListeners]) {
      listener();
    }
    expect(host.paused).toBe(true);
    expect(host.running).toBe(false);
    expect(harness.state.stops).toBe(stopsBefore + 1);
    visibility.hidden = false;
    visibility.visibilityState = "visible";
    for (const listener of [...visibilityListeners]) {
      listener();
    }
    expect(host.paused).toBe(false);
    expect(host.running).toBe(true);
    expect(
      harness.state.dirty.some((entry) => entry?.reason === "visibility"),
    ).toBe(true);

    // Manual pause/resume and render mode updates.
    host.pause();
    expect(host.paused).toBe(true);
    host.resume();
    expect(host.paused).toBe(false);
    host.setRenderMode("always");
    expect(harness.scene.renderMode).toBe("always");
    host.setRenderMode("onDemand");
    expect(harness.scene.renderMode).toBe("onDemand");

    // Layer add/remove spans the reusable layer contract.
    const layerEvents: string[] = [];
    const customLayer: CanvasLayer = {
      id: "overlay",
      order: 10,
      hitTestPriority: 20,
      interactive: true,
      visible: true,
      mount() {
        layerEvents.push("mount");
      },
      unmount() {
        layerEvents.push("unmount");
      },
      updateTheme() {
        layerEvents.push("theme");
      },
      updateViewport() {
        layerEvents.push("viewport");
      },
      dispose() {
        layerEvents.push("dispose");
      },
    };
    host.addLayer(customLayer);
    expect(layerEvents).toContain("mount");
    expect(host.getTestSnapshot().layerIds).toEqual(["background", "overlay"]);
    expect(host.removeLayer("overlay")).toBe(true);
    expect(layerEvents).toContain("unmount");
    expect(host.removeLayer("overlay")).toBe(false);

    // Semantic hooks and snapshot readiness/capture are wired.
    expect(hooks?.focusSemanticNode?.("node-1")).toBe(false);
    projection.upsertNode({ id: "node-1", role: "button", label: "Node 1" });
    expect(hooks?.focusSemanticNode?.("node-1")).toBe(true);
    expect(host.getTestSnapshot().focusedSemanticId).toBe("node-1");
    expect(host.announce("Ready")?.message).toBe("Ready");
    expect(host.getTestSnapshot().announcements.at(-1)?.message).toBe("Ready");
    expect(host.getSnapshotReadiness().ready).toBe(true);
    const snapshot = host.captureSnapshot({ dpr: 2, themeMode: "dark" });
    expect(snapshot.data).toBe("<svg></svg>");
    expect(snapshot.metadata.sceneWidth).toBe(1024);
    expect(snapshot.metadata.entityCount).toBe(1);
    expect(snapshot.metadata.themeMode).toBe("dark");
    expect(() => host.captureSnapshot({ format: "png" })).toThrow(
      CanvasSnapshotError,
    );

    host.renderNow();
    expect(harness.state.steps).toBe(1);
    expect(harness.state.destroys).toBe(0);

    // Dispose tears everything down once and unsubscribes external sources.
    host.dispose();
    expect(host.disposed).toBe(true);
    expect(harness.state.destroys).toBe(1);
    expect(harness.state.added).toEqual([]);
    expect(disposedHosts).toEqual([host]);
    expect(resizeDisconnected).toBe(1);
    expect(visibilityListeners.size).toBe(0);
    expect(reducedQuery.listeners.size).toBe(0);
    for (const query of resolutionQueries.values()) {
      expect(query.listeners.size).toBe(0);
    }
    expect(testRegistry.has("graph-surface")).toBe(false);
    const dirtyAfterDispose = harness.state.dirty.length;
    adapter.setMode("light");
    expect(harness.state.dirty.length).toBe(dirtyAfterDispose);
    host.dispose();
    expect(harness.state.destroys).toBe(1);
  });

  test("supports background opt-out, deferred start and stop", () => {
    const canvas = createCanvas(320, 200);
    const harness = createFakeScene();
    const viewport = new CanvasViewport({ width: 320, height: 200 });
    const host = new CanvasSceneHost({
      canvas,
      viewport,
      background: false,
      autoStart: false,
      visibilitySource: null,
      testRegistry: new CanvasTestRegistry(),
      sceneFactory: () => harness.scene,
    });
    expect(harness.state.added).toEqual([]);
    expect(harness.state.starts).toBe(0);
    expect(host.running).toBe(false);
    expect(host.backgroundLayer).toBeNull();
    host.start();
    expect(host.running).toBe(true);
    expect(harness.state.starts).toBe(1);
    expect(harness.state.dirty.some((entry) => entry?.reason === "start")).toBe(
      true,
    );
    host.stop();
    expect(host.running).toBe(false);
    expect(harness.state.stops).toBe(1);
    host.dispose();
    expect(harness.state.destroys).toBe(1);
  });
});

function viewboxEqual(
  snapshot: { readonly width: number; readonly height: number },
  width: number,
  height: number,
): boolean {
  return snapshot.width === width && snapshot.height === height;
}
