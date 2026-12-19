import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CANVAS_MOTION_FRAME_EXTENSION_KEY,
  CANVAS_MOTION_PLAYER_MAX_SPEED,
  CANVAS_MOTION_PLAYER_MIN_SPEED,
  CanvasMotionPlayer,
  createCanvasEdge,
  createCanvasNode,
  createCanvasStroke,
  createCanvasTimeline,
  createEmptyCanvasDocument as createEmptyDoc,
  deleteCanvasMotionKeyframe,
  deleteCanvasMotionTrack,
  evaluateCanvasMotion,
  findCanvasMotionTrack,
  formatCanvasMotionValueForInput,
  getCanvasMotionPropertiesForTarget,
  getDefaultCanvasMotionProperty,
  getDefaultCanvasMotionValue,
  parseCanvasMotionValueInput,
  readCanvasMotionFrameExtension,
  readCanvasMotionPropertyValue,
  sliceCanvasStrokePoints,
  computePartialStrokeOutline,
  updateCanvasMotionTimeline,
  upsertCanvasMotionKeyframe,
  validateCanvasDocument,
  type CanvasDocument,
  type CanvasTimeline,
} from "../../packages/canvas/src/core.ts";
import {
  CanvasPanel,
  getCanvasTranslations,
} from "../../packages/canvas/src/index.ts";
import { CanvasRuntime } from "../../packages/canvas/src/runtime.ts";
import { computePersistedStrokeOutline } from "../../packages/canvas/src/stroke-outline.ts";

function makeDocument(overrides: Partial<CanvasDocument> = {}): CanvasDocument {
  const base = createEmptyDoc({ id: "motion-ui-doc" });
  const result = validateCanvasDocument({ ...base, ...overrides });
  if (!result.valid || result.document === null) {
    throw new Error(result.errors.join("\n"));
  }
  return result.document;
}

function makeBaseDocument(): CanvasDocument {
  const node = createCanvasNode("note", {
    id: "node-1",
    position: { x: 10, y: 20 },
    width: 100,
    height: 80,
    text: "Hello",
    title: "Node 1",
    style: { fill: "#112233", opacity: 0.8 },
  });
  const edge = createCanvasEdge("node-1", "node-1", {
    id: "edge-1",
    style: { opacity: 0.9, stroke: "#445566", strokeWidth: 2 },
  });
  const stroke = createCanvasStroke(
    [
      [0, 0],
      [40, 0],
      [40, 40],
    ],
    { id: "stroke-1", width: 3, opacity: 0.7, color: "#778899" },
  );
  return makeDocument({ nodes: [node], edges: [edge], strokes: [stroke] });
}

describe("CanvasMotionPlayer", () => {
  test("plays, ticks deterministically, pauses at the end and restarts on play", () => {
    const player = new CanvasMotionPlayer({ durationMs: 1000, fps: 30 });
    expect(player.getState()).toEqual({
      timeMs: 0,
      playing: false,
      speed: 1,
      loop: false,
      durationMs: 1000,
      fps: 30,
      frame: 0,
    });
    player.tick(100);
    expect(player.getState().timeMs).toBe(0);

    player.play();
    expect(player.getState().playing).toBe(true);
    player.tick(500);
    const half = player.getState();
    expect(half.timeMs).toBe(500);
    expect(half.frame).toBe(15);
    expect(half.playing).toBe(true);

    player.tick(2000);
    expect(player.getState()).toMatchObject({
      timeMs: 1000,
      frame: 30,
      playing: false,
    });
    player.tick(200);
    expect(player.getState().timeMs).toBe(1000);

    player.play();
    expect(player.getState()).toMatchObject({
      timeMs: 0,
      playing: true,
      frame: 0,
    });
  });

  test("wraps modulo duration while looping and clamps seek/speed bounds", () => {
    const player = new CanvasMotionPlayer({
      durationMs: 500,
      fps: 10,
      loop: true,
    });
    player.seek(400);
    expect(player.getState().frame).toBe(4);
    player.seek(-50);
    expect(player.getState().timeMs).toBe(0);
    player.seek(9999);
    expect(player.getState().timeMs).toBe(500);
    player.seek(Number.NaN);
    expect(player.getState().timeMs).toBe(500);

    player.seek(400);
    player.play();
    player.tick(250);
    expect(player.getState()).toMatchObject({
      timeMs: 650 % 500,
      playing: true,
    });
    player.setSpeed(2);
    player.seek(0);
    player.tick(100);
    expect(player.getState().timeMs).toBe(200);
    player.setSpeed(999);
    expect(player.getState().speed).toBe(CANVAS_MOTION_PLAYER_MAX_SPEED);
    player.setSpeed(-5);
    expect(player.getState().speed).toBe(CANVAS_MOTION_PLAYER_MIN_SPEED);
    player.setSpeed(Number.NaN);
    expect(player.getState().speed).toBe(CANVAS_MOTION_PLAYER_MIN_SPEED);
    player.setLoop(false);
    player.seek(450);
    player.setSpeed(1);
    player.play();
    player.tick(100);
    expect(player.getState()).toMatchObject({
      timeMs: 500,
      playing: false,
    });
  });

  test("synchronizes from document timelines and clamps/pauses as needed", () => {
    const player = new CanvasMotionPlayer();
    const empty = makeDocument();
    player.syncFromDocument(empty);
    expect(player.getState()).toMatchObject({
      durationMs: 0,
      fps: 30,
      loop: false,
      timeMs: 0,
      playing: false,
    });
    player.play();
    expect(player.getState().playing).toBe(false);

    const withTimeline = makeDocument({
      timeline: createCanvasTimeline({ fps: 24, durationMs: 2000, loop: true }),
    });
    player.syncFromDocument(withTimeline);
    expect(player.getState()).toMatchObject({
      durationMs: 2000,
      fps: 24,
      loop: true,
    });
    player.seek(1500);
    player.play();
    expect(player.getState().playing).toBe(true);
    const shorter = makeDocument({
      timeline: createCanvasTimeline({
        fps: 24,
        durationMs: 1000,
        loop: false,
      }),
    });
    player.syncFromDocument(shorter);
    expect(player.getState()).toMatchObject({
      timeMs: 1000,
      durationMs: 1000,
      loop: false,
      playing: false,
    });
    player.syncFromDocument(empty);
    expect(player.getState()).toMatchObject({
      timeMs: 0,
      durationMs: 0,
      playing: false,
    });
  });

  test("notifies subscribers, stops after dispose and ignores mutations", () => {
    const player = new CanvasMotionPlayer({ durationMs: 100 });
    const seen: number[] = [];
    const unsubscribe = player.subscribe((state) => seen.push(state.timeMs));
    player.play();
    player.tick(10);
    expect(seen).toEqual([0, 10]);
    unsubscribe();
    player.tick(10);
    expect(seen).toEqual([0, 10]);
    player.subscribe((state) => seen.push(state.timeMs));
    player.dispose();
    player.play();
    player.seek(50);
    player.tick(10);
    player.setSpeed(2);
    player.setLoop(true);
    expect(player.getState()).toMatchObject({ playing: false });
    expect(seen).toEqual([0, 10]);
    expect(player.subscribe(() => undefined)).toBeInstanceOf(Function);
  });
});

describe("motion timeline editing helpers", () => {
  test("reads current property values and defaults for every target kind", () => {
    const document = makeBaseDocument();
    expect(getCanvasMotionPropertiesForTarget("node")).toContain("position.x");
    expect(getCanvasMotionPropertiesForTarget("camera")).toEqual([
      "panX",
      "panY",
      "zoom",
    ]);
    expect(getDefaultCanvasMotionProperty("edge")).toBe("drawProgress");
    expect(getDefaultCanvasMotionValue("layer", "visible")).toBe(true);
    expect(
      readCanvasMotionPropertyValue(
        document,
        { kind: "node", id: "node-1" },
        "position.x",
      ),
    ).toBe(10);
    expect(
      readCanvasMotionPropertyValue(
        document,
        { kind: "node", id: "node-1" },
        "width",
      ),
    ).toBe(100);
    expect(
      readCanvasMotionPropertyValue(
        document,
        { kind: "node", id: "node-1" },
        "opacity",
      ),
    ).toBe(0.8);
    expect(
      readCanvasMotionPropertyValue(
        document,
        { kind: "node", id: "node-1" },
        "fill",
      ),
    ).toBe("#112233");
    expect(
      readCanvasMotionPropertyValue(
        document,
        { kind: "node", id: "node-1" },
        "rotation",
      ),
    ).toBe(0);
    expect(
      readCanvasMotionPropertyValue(
        document,
        { kind: "edge", id: "edge-1" },
        "strokeWidth",
      ),
    ).toBe(2);
    expect(
      readCanvasMotionPropertyValue(
        document,
        { kind: "stroke", id: "stroke-1" },
        "width",
      ),
    ).toBe(3);
    expect(
      readCanvasMotionPropertyValue(
        document,
        { kind: "layer", id: "layer-default" },
        "visible",
      ),
    ).toBe(true);
    expect(
      readCanvasMotionPropertyValue(document, { kind: "camera" }, "zoom"),
    ).toBe(1);
    expect(
      readCanvasMotionPropertyValue(
        document,
        { kind: "node", id: "missing" },
        "opacity",
      ),
    ).toBeUndefined();
  });

  test("parses numeric, color and boolean motion value inputs", () => {
    expect(parseCanvasMotionValueInput("node", "position.x", "42.5")).toEqual({
      ok: true,
      value: 42.5,
    });
    expect(parseCanvasMotionValueInput("node", "opacity", "1.5").ok).toBe(
      false,
    );
    expect(parseCanvasMotionValueInput("node", "opacity", "abc").ok).toBe(
      false,
    );
    expect(parseCanvasMotionValueInput("node", "fill", "#ff0000")).toEqual({
      ok: true,
      value: "#ff0000",
    });
    expect(
      parseCanvasMotionValueInput("node", "fill", "javascript:alert(1)").ok,
    ).toBe(false);
    expect(parseCanvasMotionValueInput("layer", "visible", "false")).toEqual({
      ok: true,
      value: false,
    });
    expect(parseCanvasMotionValueInput("layer", "visible", "true")).toEqual({
      ok: true,
      value: true,
    });
    expect(parseCanvasMotionValueInput("layer", "visible", "maybe").ok).toBe(
      false,
    );
    const invalidZoom = parseCanvasMotionValueInput("camera", "zoom", "0");
    expect(invalidZoom.ok).toBe(false);
    if (!invalidZoom.ok) {
      expect(invalidZoom.code).toBe("INVALID_VALUE");
      expect(invalidZoom.message.length).toBeGreaterThan(0);
    }
    expect(formatCanvasMotionValueForInput(true)).toBe("true");
    expect(formatCanvasMotionValueForInput(12.5)).toBe("12.5");
  });

  test("upserts sorted keyframes with unique ids and supports updates/deletes", () => {
    const timeline = createCanvasTimeline({ durationMs: 2000 });
    const target = { kind: "node" as const, id: "node-1" };
    const first = upsertCanvasMotionKeyframe(timeline, {
      target,
      property: "opacity",
      timeMs: 1000,
      value: 1,
      easing: { type: "easeIn" },
    });
    expect(first.ok).toBe(true);
    if (!first.ok) {
      return;
    }
    const second = upsertCanvasMotionKeyframe(first.timeline, {
      target,
      property: "opacity",
      timeMs: 0,
      value: 0.2,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) {
      return;
    }
    const third = upsertCanvasMotionKeyframe(second.timeline, {
      target,
      property: "opacity",
      timeMs: 500,
      value: 0.5,
      easing: { type: "hold" },
    });
    expect(third.ok).toBe(true);
    if (!third.ok) {
      return;
    }
    expect(third.trackId).toBe(first.trackId);
    const track = findCanvasMotionTrack(third.timeline, target, "opacity");
    expect(track?.keyframes.map((keyframe) => keyframe.timeMs)).toEqual([
      0, 500, 1000,
    ]);
    expect(new Set(track?.keyframes.map((keyframe) => keyframe.id)).size).toBe(
      3,
    );
    expect(third.timeline.tracks).toHaveLength(1);

    const updated = upsertCanvasMotionKeyframe(third.timeline, {
      target,
      property: "opacity",
      timeMs: 500,
      value: 0.75,
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) {
      return;
    }
    expect(updated.updated).toBe(true);
    const updatedTrack = findCanvasMotionTrack(
      updated.timeline,
      target,
      "opacity",
    );
    expect(updatedTrack?.keyframes[1]).toMatchObject({
      id: track?.keyframes[1]?.id,
      timeMs: 500,
      value: 0.75,
    });
    expect(updatedTrack?.keyframes[1]?.easing).toBeUndefined();

    const deleted = deleteCanvasMotionKeyframe(
      updated.timeline,
      first.trackId,
      track!.keyframes[1]!.id,
    );
    expect(
      findCanvasMotionTrack(deleted, target, "opacity")?.keyframes.map(
        (keyframe) => keyframe.timeMs,
      ),
    ).toEqual([0, 1000]);

    const removedTrack = deleteCanvasMotionKeyframe(
      third.timeline,
      first.trackId,
      track!.keyframes[0]!.id,
    );
    expect(removedTrack.tracks).toHaveLength(1);
    const lastTwo = deleteCanvasMotionKeyframe(
      removedTrack,
      first.trackId,
      track!.keyframes[1]!.id,
    );
    expect(lastTwo.tracks).toHaveLength(1);
    const lastOne = deleteCanvasMotionKeyframe(
      lastTwo,
      first.trackId,
      track!.keyframes[2]!.id,
    );
    expect(lastOne.tracks).toHaveLength(0);
    expect(
      deleteCanvasMotionTrack(third.timeline, first.trackId).tracks,
    ).toHaveLength(0);
    expect(deleteCanvasMotionTrack(third.timeline, "unknown")).toBe(
      third.timeline,
    );
  });

  test("rejects invalid keyframe edits and enforces track/keyframe limits", () => {
    const timeline = createCanvasTimeline({ durationMs: 1000 });
    const target = { kind: "node" as const, id: "node-1" };
    const badTime = upsertCanvasMotionKeyframe(timeline, {
      target,
      property: "opacity",
      timeMs: 1500,
      value: 1,
    });
    expect(badTime.ok).toBe(false);
    if (!badTime.ok) {
      expect(badTime.code).toBe("INVALID_KEYFRAME_TIME");
    }
    const badValue = upsertCanvasMotionKeyframe(timeline, {
      target,
      property: "opacity",
      timeMs: 0,
      value: 2,
    });
    expect(badValue.ok).toBe(false);
    const missing = upsertCanvasMotionKeyframe(timeline, {
      target: { kind: "node" },
      property: "opacity",
      timeMs: 0,
      value: 1,
    });
    expect(missing.ok).toBe(false);
    const badProperty = upsertCanvasMotionKeyframe(timeline, {
      target: { kind: "layer", id: "layer-default" },
      property: "position.x",
      timeMs: 0,
      value: 1,
    });
    expect(badProperty.ok).toBe(false);

    const fullTracks: CanvasTimeline = {
      ...timeline,
      tracks: Array.from({ length: 512 }, (_, index) => ({
        id: `track-${index}`,
        target: { kind: "node" as const, id: `node-${index}` },
        property: "opacity" as const,
        keyframes: [{ id: `kf-${index}`, timeMs: 0, value: 1 }],
      })),
    };
    const trackLimit = upsertCanvasMotionKeyframe(fullTracks, {
      target: { kind: "node", id: "node-new" },
      property: "opacity",
      timeMs: 0,
      value: 1,
    });
    expect(trackLimit.ok).toBe(false);
    if (!trackLimit.ok) {
      expect(trackLimit.code).toBe("TRACK_LIMIT");
    }
    const fullTrack: CanvasTimeline = {
      ...timeline,
      tracks: [
        {
          id: "track-full",
          target,
          property: "opacity",
          keyframes: Array.from({ length: 256 }, (_, index) => ({
            id: `kf-${index}`,
            timeMs: index * 3,
            value: 1,
          })),
        },
      ],
    };
    const keyframeLimit = upsertCanvasMotionKeyframe(fullTrack, {
      target,
      property: "opacity",
      timeMs: 900,
      value: 1,
    });
    expect(keyframeLimit.ok).toBe(false);
    if (!keyframeLimit.ok) {
      expect(keyframeLimit.code).toBe("KEYFRAME_LIMIT");
    }
  });

  test("updates timeline settings and trims keyframes/markers on shrink", () => {
    const timeline: CanvasTimeline = {
      ...createCanvasTimeline({
        fps: 30,
        durationMs: 2000,
        loop: false,
        markers: [
          { id: "m1", timeMs: 500 },
          { id: "m2", timeMs: 1800 },
        ],
      }),
      tracks: [
        {
          id: "t1",
          target: { kind: "node", id: "n1" },
          property: "opacity",
          keyframes: [
            { id: "k1", timeMs: 0, value: 1 },
            { id: "k2", timeMs: 1500, value: 0 },
          ],
        },
        {
          id: "t2",
          target: { kind: "node", id: "n2" },
          property: "opacity",
          keyframes: [{ id: "k3", timeMs: 1800, value: 1 }],
        },
      ],
    };
    const unchanged = updateCanvasMotionTimeline(timeline, { fps: 30 });
    expect(unchanged.ok).toBe(true);
    if (unchanged.ok) {
      expect(unchanged.timeline).toBe(timeline);
    }
    const shrunk = updateCanvasMotionTimeline(timeline, {
      durationMs: 1000,
      fps: 24,
      loop: true,
    });
    expect(shrunk.ok).toBe(true);
    if (shrunk.ok) {
      expect(shrunk.timeline).toMatchObject({
        fps: 24,
        durationMs: 1000,
        loop: true,
      });
      expect(shrunk.timeline.tracks.map((track) => track.id)).toEqual(["t1"]);
      expect(
        shrunk.timeline.tracks[0]?.keyframes.map((keyframe) => keyframe.id),
      ).toEqual(["k1"]);
      expect(shrunk.timeline.markers?.map((marker) => marker.id)).toEqual([
        "m1",
      ]);
    }
    const badFps = updateCanvasMotionTimeline(timeline, { fps: 0 });
    expect(badFps.ok).toBe(false);
    if (!badFps.ok) {
      expect(badFps.code).toBe("INVALID_FPS");
    }
    const badDuration = updateCanvasMotionTimeline(timeline, {
      durationMs: 0,
    });
    expect(badDuration.ok).toBe(false);
    if (!badDuration.ok) {
      expect(badDuration.code).toBe("INVALID_DURATION");
    }
  });
});

describe("motion rendering helpers and runtime transient overlay", () => {
  test("slices raw stroke points deterministically including pressure interpolation", () => {
    const line = [
      [0, 0],
      [10, 0],
      [10, 10],
    ] as const;
    expect(sliceCanvasStrokePoints(line, 0)).toEqual([]);
    expect(sliceCanvasStrokePoints(line, 1)).toEqual([...line]);
    expect(sliceCanvasStrokePoints(line, 0.25)).toEqual([
      [0, 0],
      [5, 0],
    ]);
    expect(sliceCanvasStrokePoints(line, 0.5)).toEqual([
      [0, 0],
      [10, 0],
    ]);
    expect(sliceCanvasStrokePoints(line, 0.75)).toEqual([
      [0, 0],
      [10, 0],
      [10, 5],
    ]);
    expect(
      sliceCanvasStrokePoints(
        [
          [0, 0, 0],
          [10, 10, 1],
        ],
        0.5,
      ),
    ).toEqual([
      [0, 0, 0],
      [5, 5, 0.5],
    ]);
    expect(sliceCanvasStrokePoints([], 0.5)).toEqual([]);
  });

  test("computes partial Ink outlines and reads motion frame extensions safely", () => {
    const points = [
      [0, 0],
      [100, 0],
      [100, 100],
    ] as const;
    const stroke = { points, width: 8, tool: "pen" as const };
    expect(computePartialStrokeOutline(stroke, 0).outline).toEqual([]);
    const full = computePersistedStrokeOutline(stroke);
    expect(computePartialStrokeOutline(stroke, 1).outline).toEqual(
      full.outline,
    );
    const half = computePartialStrokeOutline(stroke, 0.5);
    const halfAgain = computePartialStrokeOutline(stroke, 0.5);
    expect(half.outline.length).toBeGreaterThan(0);
    expect(halfAgain.outline).toEqual(half.outline);
    expect(half.bounds.maxX).toBeLessThan(full.bounds.maxX);
    expect(computePartialStrokeOutline(stroke, Number.NaN).outline).toEqual([]);

    expect(
      readCanvasMotionFrameExtension({
        [CANVAS_MOTION_FRAME_EXTENSION_KEY]: {
          rotation: 45,
          scale: 2,
          hidden: false,
          drawProgress: 0.25,
        },
      }),
    ).toEqual({
      rotation: 45,
      scale: 2,
      hidden: false,
      drawProgress: 0.25,
    });
    expect(readCanvasMotionFrameExtension(undefined)).toBeNull();
    expect(
      readCanvasMotionFrameExtension({
        [CANVAS_MOTION_FRAME_EXTENSION_KEY]: { rotation: "bad" },
      }),
    ).toBeNull();
  });

  test("runtime motion overlay never mutates canonical document or dirty state", () => {
    const stroke = createCanvasStroke(
      [
        [0, 0],
        [50, 0],
      ],
      { id: "stroke-1", width: 4 },
    );
    const generator = createCanvasNode("generator", {
      id: "gen-1",
      generator: {
        engine: "dsl",
        mode: "live",
        seed: 1,
        program: `emit.stroke({ id: "live-stroke", points: [[0, 0], [20, 20]] });`,
      },
    });
    const node = createCanvasNode("note", { id: "node-1" });
    const base = makeDocument({
      nodes: [node, generator],
      strokes: [stroke],
      timeline: createCanvasTimeline({
        durationMs: 1000,
        tracks: [
          {
            id: "t-node-opacity",
            target: { kind: "node", id: "node-1" },
            property: "opacity",
            keyframes: [
              { id: "k1", timeMs: 0, value: 0.2 },
              { id: "k2", timeMs: 1000, value: 1 },
            ],
          },
          {
            id: "t-stroke-progress",
            target: { kind: "stroke", id: "stroke-1" },
            property: "drawProgress",
            keyframes: [
              { id: "k3", timeMs: 0, value: 0 },
              { id: "k4", timeMs: 1000, value: 1 },
            ],
          },
        ],
      }),
    });
    const runtime = new CanvasRuntime({
      document: base,
      onDocumentChange: () => undefined,
    });
    const frame = evaluateCanvasMotion(base, 500);
    runtime.setMotionFrame(frame);
    expect(runtime.isDirty()).toBe(false);
    expect(runtime.canUndo()).toBe(false);
    expect(
      runtime.getDocument().nodes.find((item) => item.id === "node-1")?.style
        ?.opacity,
    ).toBeUndefined();
    const renderable = runtime.getRenderableDocument();
    expect(
      renderable.nodes.find((item) => item.id === "node-1")?.style?.opacity,
    ).toBeCloseTo(0.6);
    expect(
      readCanvasMotionFrameExtension(
        renderable.strokes.find((item) => item.id === "stroke-1")?.extensions,
      )?.drawProgress,
    ).toBeCloseTo(0.5);
    expect(
      renderable.strokes.some((item) => item.id === "gen-1:live-stroke"),
    ).toBe(true);
    expect(
      runtime.getRenderableStrokes().map((entry) => entry.stroke.id),
    ).toContain("gen-1:live-stroke");
    expect(
      runtime.getEditableStrokesTopmostFirst().map((item) => item.id),
    ).toEqual(["stroke-1"]);
    const snapshot = runtime.getTestSnapshot();
    expect(snapshot.motion?.timeMs).toBe(500);
    expect(snapshot.motion?.frame).toBe(15);
    expect(
      snapshot.renderableDocument.nodes.find((item) => item.id === "node-1")
        ?.style?.opacity,
    ).toBeCloseTo(0.6);
    const canonical = runtime.getDocument();
    runtime.setMotionFrame(null);
    expect(runtime.getRenderableDocument()).toBe(canonical);
    runtime.dispose();
  });
});

describe("CanvasPanel timeline and generator UI markup", () => {
  test("renders timeline init button without timeline and full dock controls with timeline", () => {
    const withoutTimeline = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: makeBaseDocument(),
        locale: "en",
        onChange: () => undefined,
      }),
    );
    expect(withoutTimeline).toContain(
      'data-testid="kveria-canvas-timeline-dock"',
    );
    expect(withoutTimeline).toContain(
      'data-testid="kveria-canvas-timeline-init"',
    );
    expect(withoutTimeline).toContain(
      'data-testid="kveria-canvas-add-generator"',
    );
    expect(withoutTimeline).not.toContain(
      'data-testid="kveria-canvas-timeline-play"',
    );

    const document = makeDocument({
      ...makeBaseDocument(),
      timeline: createCanvasTimeline({
        fps: 24,
        durationMs: 2500,
        loop: true,
        tracks: [
          {
            id: "track-1",
            target: { kind: "node", id: "node-1" },
            property: "opacity",
            keyframes: [{ id: "kf-1", timeMs: 0, value: 1 }],
          },
        ],
      }),
    });
    const html = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document,
        locale: "en",
        onChange: () => undefined,
      }),
    );
    for (const testId of [
      "kveria-canvas-timeline-dock",
      "kveria-canvas-timeline-play",
      "kveria-canvas-timeline-scrub",
      "kveria-canvas-timeline-time",
      "kveria-canvas-timeline-fps",
      "kveria-canvas-timeline-duration",
      "kveria-canvas-timeline-loop",
      "kveria-canvas-timeline-speed",
      "kveria-canvas-timeline-property",
      "kveria-canvas-timeline-value",
      "kveria-canvas-timeline-keyframe-add",
      "kveria-canvas-timeline-tracks",
    ]) {
      expect(html).toContain(`data-testid="${testId}"`);
    }
    expect(html).toContain('data-testid="kveria-canvas-timeline-track-delete"');
    expect(html).toContain(
      'data-testid="kveria-canvas-timeline-keyframe-seek"',
    );
    expect(html).toContain(
      'data-testid="kveria-canvas-timeline-keyframe-delete"',
    );
    expect(html).toContain('data-testid="kveria-canvas-add-generator"');
    expect(html).toContain("track-1");
    expect(html).toContain("0.00s");
  });

  test("provides complete EN and zh-CN strings for timeline/generator controls", () => {
    const en = getCanvasTranslations("en");
    const zh = getCanvasTranslations("zh-CN");
    expect(en.canvasTimelineDockLabel).toBe("Motion timeline");
    expect(zh.canvasTimelineDockLabel).toBe("动效时间轴");
    expect(zh.canvasTimelineKeyframeAdd).toBe("添加关键帧");
    expect(zh.canvasGeneratorBake).toBe("运行并烘焙");
    expect(zh.canvasNodeGeneratedLive).toContain("实时");
    expect(zh.canvasGeneratorPluginUnavailable).toContain("插件");
    expect(en.canvasMotionPropertyDrawProgress).toBe("Draw progress");
    expect(zh.canvasMotionPropertyDrawProgress).toBe("绘制进度");
  });

  test("renders generator card and inspector-ready metadata without raw HTML", () => {
    const generator = createCanvasNode("generator", {
      id: "gen-1",
      title: "Particles",
      generator: {
        title: "Particles",
        engine: "dsl",
        mode: "live",
        seed: 7,
        program: "emit.node({ x: 0, y: 0 });",
      },
    });
    const document = makeDocument({ nodes: [generator] });
    const html = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document,
        locale: "en",
        onChange: () => undefined,
      }),
    );
    expect(html).toContain('data-testid="kveria-canvas-generator-card-gen-1"');
    expect(html).toContain("Particles");
    expect(html).toContain("Live output");
    expect(html).toContain("emit.node({ x: 0, y: 0 });");
    expect(html).not.toContain("dangerouslySetInnerHTML");
  });
});
