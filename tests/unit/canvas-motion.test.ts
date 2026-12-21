import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CanvasPanel } from "../../packages/canvas/src/index.ts";
import {
  CANVAS_GENERATED_EXTENSION_KEY,
  CANVAS_LIMITS,
  CANVAS_MOTION_FRAME_EXTENSION_KEY,
  CANVAS_MOTION_LIMITS,
  CANVAS_NODE_DEFINITIONS,
  CanvasDocumentError,
  createCanvasEdge,
  createCanvasGeneratorData,
  createCanvasNode,
  createCanvasStroke,
  createCanvasTimeline,
  createDefaultCanvasNodeRegistry,
  createEmptyCanvasDocument,
  evaluateCanvasMotion,
  evaluateCanvasMotionTrack,
  exportCanvasDocument,
  getDefaultCanvasNodeRegistry,
  interpolateCanvasMotionValue,
  isCanvasGeneratedBy,
  isValidCanvasMotionEasing,
  isValidCanvasMotionPropertyValue,
  parseCanvasDocument,
  readCanvasGeneratedProvenance,
  resolveCanvasEasing,
  serializeCanvasDocument,
  validateCanvasDocument,
  validateCanvasNodeDefinition,
  type CanvasDocument,
  type CanvasMotionTrack,
  type CanvasNode,
  type CanvasTimeline,
} from "../../packages/canvas/src/core.ts";

function makeDocument(overrides: Partial<CanvasDocument> = {}): CanvasDocument {
  const base = createEmptyCanvasDocument({ id: "motion-doc" });
  const result = validateCanvasDocument({ ...base, ...overrides });
  if (!result.valid || result.document === null) {
    throw new Error(result.errors.join("\n"));
  }
  return result.document;
}

function kf(
  id: string,
  timeMs: number,
  value: number | string | boolean,
  easing?: CanvasMotionTrack["keyframes"][number]["easing"],
): CanvasMotionTrack["keyframes"][number] {
  return { id, timeMs, value, ...(easing !== undefined ? { easing } : {}) };
}

function track(
  id: string,
  kind: "node" | "edge" | "stroke" | "layer" | "camera",
  targetId: string | undefined,
  property: CanvasMotionTrack["property"],
  keyframes: readonly CanvasMotionTrack["keyframes"][number][],
): CanvasMotionTrack {
  return {
    id,
    target: { kind, ...(targetId !== undefined ? { id: targetId } : {}) },
    property,
    keyframes,
  };
}

function makeMotionFixture(): {
  document: CanvasDocument;
  timeline: CanvasTimeline;
} {
  const node = createCanvasNode("note", {
    id: "note-1",
    position: { x: 10, y: 20 },
    width: 100,
    height: 80,
    title: "Animated",
    text: "Hello",
    style: {
      fill: "#000000",
      stroke: "#000000",
      textColor: "#000000",
      opacity: 1,
      strokeWidth: 2,
      fontSize: 12,
    },
  });
  const target = createCanvasNode("note", { id: "note-2" });
  const edge = createCanvasEdge("note-1", "note-2", {
    id: "edge-1",
    style: { opacity: 1, stroke: "#000000", strokeWidth: 1 },
  });
  const stroke = createCanvasStroke(
    [
      [0, 0],
      [20, 20],
    ],
    {
      id: "stroke-1",
      color: "#112233",
      width: 2,
      opacity: 1,
    },
  );
  const tracks: CanvasMotionTrack[] = [
    track("t-posx", "node", "note-1", "position.x", [
      kf("k-posx-1", 0, 10),
      kf("k-posx-2", 1000, 110),
    ]),
    track("t-posy", "node", "note-1", "position.y", [
      kf("k-posy-1", 0, 20),
      kf("k-posy-2", 1000, 120),
    ]),
    track("t-w", "node", "note-1", "width", [
      kf("k-w-1", 0, 100),
      kf("k-w-2", 1000, 200),
    ]),
    track("t-h", "node", "note-1", "height", [
      kf("k-h-1", 0, 80),
      kf("k-h-2", 1000, 160),
    ]),
    track("t-rot", "node", "note-1", "rotation", [
      kf("k-rot-1", 0, 0),
      kf("k-rot-2", 1000, 90),
    ]),
    track("t-scale", "node", "note-1", "scale", [
      kf("k-scale-1", 0, 1),
      kf("k-scale-2", 1000, 2),
    ]),
    track("t-op", "node", "note-1", "opacity", [
      kf("k-op-1", 0, 1),
      kf("k-op-2", 1000, 0),
    ]),
    track("t-fill", "node", "note-1", "fill", [
      kf("k-fill-1", 0, "#000000"),
      kf("k-fill-2", 1000, "#ffffff"),
    ]),
    track("t-stroke", "node", "note-1", "stroke", [
      kf("k-stroke-1", 0, "#000000"),
      kf("k-stroke-2", 1000, "#ff0000"),
    ]),
    track("t-text", "node", "note-1", "textColor", [
      kf("k-text-1", 0, "#000000"),
      kf("k-text-2", 1000, "#00ff00"),
    ]),
    track("t-font", "node", "note-1", "fontSize", [
      kf("k-font-1", 0, 12),
      kf("k-font-2", 1000, 24),
    ]),
    track("t-vis", "node", "note-1", "visible", [
      kf("k-vis-1", 0, true),
      kf("k-vis-2", 1000, false),
    ]),
    track("t-eop", "edge", "edge-1", "opacity", [
      kf("k-eop-1", 0, 1),
      kf("k-eop-2", 1000, 0),
    ]),
    track("t-ecolor", "edge", "edge-1", "stroke", [
      kf("k-ecolor-1", 0, "#000000"),
      kf("k-ecolor-2", 1000, "#00ff00"),
    ]),
    track("t-ewidth", "edge", "edge-1", "strokeWidth", [
      kf("k-ewidth-1", 0, 1),
      kf("k-ewidth-2", 1000, 4),
    ]),
    track("t-edraw", "edge", "edge-1", "drawProgress", [
      kf("k-edraw-1", 0, 0),
      kf("k-edraw-2", 1000, 1),
    ]),
    track("t-sop", "stroke", "stroke-1", "opacity", [
      kf("k-sop-1", 0, 1),
      kf("k-sop-2", 1000, 0),
    ]),
    track("t-sdraw", "stroke", "stroke-1", "drawProgress", [
      kf("k-sdraw-1", 0, 0),
      kf("k-sdraw-2", 1000, 1),
    ]),
    track("t-swidth", "stroke", "stroke-1", "width", [
      kf("k-swidth-1", 0, 2),
      kf("k-swidth-2", 1000, 8),
    ]),
    track("t-lop", "layer", "layer-default", "opacity", [
      kf("k-lop-1", 0, 1),
      kf("k-lop-2", 1000, 0.5),
    ]),
    track("t-lvis", "layer", "layer-default", "visible", [
      kf("k-lvis-1", 0, true),
      kf("k-lvis-2", 1000, false),
    ]),
    track("t-camx", "camera", undefined, "panX", [
      kf("k-camx-1", 0, 0),
      kf("k-camx-2", 1000, 100),
    ]),
    track("t-camy", "camera", undefined, "panY", [
      kf("k-camy-1", 0, 0),
      kf("k-camy-2", 1000, -50),
    ]),
    track("t-zoom", "camera", undefined, "zoom", [
      kf("k-zoom-1", 0, 1),
      kf("k-zoom-2", 1000, 2),
    ]),
  ];
  const timeline: CanvasTimeline = {
    schemaVersion: 1,
    fps: 10,
    durationMs: 1000,
    loop: true,
    width: 320,
    height: 240,
    background: "transparent",
    markers: [{ id: "marker-1", timeMs: 500, label: "Half" }],
    tracks,
  };
  const document = makeDocument({
    nodes: [node, target],
    edges: [edge],
    strokes: [stroke],
    timeline,
  });
  return { document, timeline };
}

describe("Canvas schema v2 and timeline validation", () => {
  test("migrates legacy v1 documents to v2 preserving fields and rejects future versions", () => {
    const v1 = {
      format: "kveria.canvas",
      schemaVersion: 1,
      id: "legacy-v1",
      title: "Legacy v1",
      nodes: [],
      edges: [],
      layers: [
        {
          id: "layer-default",
          name: "Default",
          order: 0,
          visible: true,
          locked: false,
          opacity: 1,
        },
      ],
      resources: [],
      strokes: [],
      extensions: { kept: true },
      futureField: { hello: "world" },
    };
    const parsed = parseCanvasDocument(JSON.stringify(v1));
    expect(parsed.valid).toBe(true);
    expect(parsed.migrated).toBe(true);
    expect(parsed.document?.schemaVersion).toBe(2);
    expect(parsed.document?.extensions).toEqual({ kept: true });
    expect((parsed.document as Record<string, unknown>).futureField).toEqual({
      hello: "world",
    });

    const directV1 = validateCanvasDocument(v1);
    expect(directV1.valid).toBe(false);
    expect(directV1.errors.join("\n")).toContain("unsupported schemaVersion");

    const future = parseCanvasDocument(
      JSON.stringify({ ...v1, schemaVersion: 3 }),
    );
    expect(future.valid).toBe(false);
    expect(future.errors.join("\n")).toContain("future schema version");

    const empty = createEmptyCanvasDocument({ id: "v2" });
    expect(empty.schemaVersion).toBe(2);
    const roundTrip = parseCanvasDocument(serializeCanvasDocument(empty));
    expect(roundTrip.valid).toBe(true);
    expect(roundTrip.document).toEqual(empty);
  });

  test("validates all timeline targets/properties including edge drawProgress and preserves unknown fields", () => {
    const { document } = makeMotionFixture();
    expect(document.timeline?.tracks.length).toBeGreaterThan(20);
    expect(document.timeline?.background).toBe("transparent");
    expect(document.timeline?.markers?.[0]?.label).toBe("Half");
    expect(CANVAS_MOTION_LIMITS.maxTracks).toBe(512);
    expect(CANVAS_MOTION_LIMITS.maxKeyframesPerTrack).toBe(256);
    expect(CANVAS_MOTION_LIMITS.maxMarkers).toBe(128);
    expect(CANVAS_MOTION_LIMITS.maxGenerators).toBe(64);
    expect(CANVAS_MOTION_LIMITS.maxProgramChars).toBe(32768);
    expect(CANVAS_MOTION_LIMITS.maxSteps).toBe(100000);
    expect(CANVAS_MOTION_LIMITS.maxDepth).toBe(32);
    expect(CANVAS_MOTION_LIMITS.maxLoopIterations).toBe(20000);
    expect(CANVAS_MOTION_LIMITS.maxOutputNodes).toBe(256);
    expect(CANVAS_MOTION_LIMITS.maxOutputEdges).toBe(512);
    expect(CANVAS_MOTION_LIMITS.maxOutputStrokes).toBe(128);
    expect(CANVAS_MOTION_LIMITS.maxOutputTracks).toBe(256);
    expect(CANVAS_MOTION_LIMITS.maxOutputKeyframes).toBe(2048);
    expect(CANVAS_MOTION_LIMITS.maxOutputBytes).toBe(2 * 1024 * 1024);

    const base = createEmptyCanvasDocument({ id: "timeline-extra" });
    const node = createCanvasNode("note", { id: "n1" });
    const raw = {
      ...base,
      nodes: [node],
      timeline: {
        schemaVersion: 1,
        fps: 30,
        durationMs: 5000,
        loop: false,
        background: "rgba(1, 2, 3, 0.5)",
        width: 640,
        height: 360,
        tracks: [
          {
            id: "t1",
            target: { kind: "node", id: "n1" },
            property: "opacity",
            keyframes: [
              {
                id: "k1",
                timeMs: 0,
                value: 1,
                easing: { type: "cubicBezier", bezier: [0.25, 0.1, 0.25, 1] },
                customKeyframeField: { kept: true },
              },
            ],
            customTrackField: "kept",
            extensions: { "vendor.motion": { info: 1 } },
          },
        ],
        customTimelineField: [1, 2, 3],
        markers: [{ id: "m1", timeMs: 1000, label: "Cue", customMarker: true }],
        extensions: { "vendor.timeline": "keep" },
      },
    };
    const result = validateCanvasDocument(raw);
    expect(result.valid).toBe(true);
    const timeline = result.document?.timeline as unknown as Record<
      string,
      unknown
    >;
    expect(timeline.customTimelineField).toEqual([1, 2, 3]);
    expect(timeline.extensions).toEqual({ "vendor.timeline": "keep" });
    const trackRaw = result.document?.timeline?.tracks[0] as unknown as Record<
      string,
      unknown
    >;
    expect(trackRaw.customTrackField).toBe("kept");
    expect(trackRaw.extensions).toEqual({ "vendor.motion": { info: 1 } });
    expect(
      Object.keys(result.document?.timeline?.tracks[0]?.keyframes[0] ?? {}),
    ).toContain("customKeyframeField");
    expect(
      (
        result.document?.timeline?.markers?.[0] as unknown as Record<
          string,
          unknown
        >
      ).customMarker,
    ).toBe(true);

    expect(isValidCanvasMotionPropertyValue("edge", "drawProgress", 0.5)).toBe(
      true,
    );
    expect(isValidCanvasMotionPropertyValue("edge", "drawProgress", 1.5)).toBe(
      false,
    );
    expect(isValidCanvasMotionPropertyValue("edge", "drawProgress", true)).toBe(
      false,
    );
    expect(isValidCanvasMotionPropertyValue("node", "width", 0)).toBe(false);
    expect(isValidCanvasMotionPropertyValue("node", "scale", 0)).toBe(false);
    expect(isValidCanvasMotionPropertyValue("camera", "zoom", 0.05)).toBe(true);
    expect(isValidCanvasMotionPropertyValue("camera", "zoom", 8.1)).toBe(false);
  });

  test("rejects invalid timeline limits, targets, properties, keyframes, easings and values", () => {
    const base = createEmptyCanvasDocument({ id: "invalid-timeline" });
    const node = createCanvasNode("note", { id: "n1" });
    const edge = createCanvasEdge("n1", "n1", { id: "e1" });
    const validTrack = {
      id: "t1",
      target: { kind: "node", id: "n1" },
      property: "opacity",
      keyframes: [{ id: "k1", timeMs: 0, value: 1 }],
    };
    const run = (timeline: unknown): string => {
      const result = validateCanvasDocument({
        ...base,
        nodes: [node],
        edges: [edge],
        timeline,
      });
      expect(result.valid).toBe(false);
      return result.errors.join("\n");
    };
    expect(run(null)).toContain("document.timeline");
    expect(
      run({ schemaVersion: 2, fps: 30, durationMs: 1000, tracks: [] }),
    ).toContain("schemaVersion");
    expect(
      run({ schemaVersion: 1, fps: 0, durationMs: 1000, tracks: [] }),
    ).toContain("fps");
    expect(
      run({ schemaVersion: 1, fps: 121, durationMs: 1000, tracks: [] }),
    ).toContain("fps");
    expect(
      run({ schemaVersion: 1, fps: 30, durationMs: 0, tracks: [] }),
    ).toContain("durationMs");
    expect(
      run({ schemaVersion: 1, fps: 30, durationMs: 3_600_001, tracks: [] }),
    ).toContain("durationMs");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        width: 0,
        tracks: [],
      }),
    ).toContain("width");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        background: "url(javascript:alert(1))",
        tracks: [],
      }),
    ).toContain("background");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        loop: "yes",
        tracks: [],
      }),
    ).toContain("loop");

    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [
          {
            ...validTrack,
            target: { kind: "node", id: "missing" },
          },
        ],
      }),
    ).toContain("missing node");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [
          {
            ...validTrack,
            target: { kind: "node", id: "n1", extra: true },
            property: "zoom",
          },
        ],
      }),
    ).toContain("animatable node property");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [
          {
            ...validTrack,
            target: { kind: "camera", id: "n1" },
            property: "zoom",
          },
        ],
      }),
    ).toContain("camera");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [
          { ...validTrack, property: "position.x" },
          {
            ...validTrack,
            id: "t2",
            property: "position.x",
            keyframes: [{ id: "k2", timeMs: 0, value: 1 }],
          },
        ],
      }),
    ).toContain("duplicates animation track");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [
          validTrack,
          {
            id: "t2",
            target: { kind: "edge", id: "e1" },
            property: "opacity",
            keyframes: [{ id: "k1", timeMs: 0, value: 1 }],
          },
        ],
      }),
    ).toContain("duplicate keyframe id");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [
          {
            ...validTrack,
            keyframes: [
              { id: "k1", timeMs: 500, value: 1 },
              { id: "k2", timeMs: 500, value: 0 },
            ],
          },
        ],
      }),
    ).toContain("strictly ascending");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [
          {
            ...validTrack,
            keyframes: [{ id: "k1", timeMs: 1500, value: 1 }],
          },
        ],
      }),
    ).toContain("timeMs");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [{ ...validTrack, keyframes: [] }],
      }),
    ).toContain("at least one keyframe");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [
          {
            ...validTrack,
            keyframes: [{ id: "k1", timeMs: 0, value: 2 }],
          },
        ],
      }),
    ).toContain("not a valid value");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [
          {
            ...validTrack,
            keyframes: [
              {
                id: "k1",
                timeMs: 0,
                value: 1,
                easing: { type: "cubicBezier" },
              },
            ],
          },
        ],
      }),
    ).toContain("bezier");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [
          {
            ...validTrack,
            keyframes: [
              {
                id: "k1",
                timeMs: 0,
                value: 1,
                easing: {
                  type: "cubicBezier",
                  bezier: [1.5, 0, 0.5, 1],
                },
              },
            ],
          },
        ],
      }),
    ).toContain("bezier[0]");
    expect(
      run({
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [
          {
            ...validTrack,
            keyframes: [
              {
                id: "k1",
                timeMs: 0,
                value: 1,
                easing: { type: "linear", bezier: [0, 0, 1, 1] },
              },
            ],
          },
        ],
      }),
    ).toContain("only valid for cubicBezier");

    const markerError = run({
      schemaVersion: 1,
      fps: 30,
      durationMs: 1000,
      tracks: [],
      markers: [
        { id: "m1", timeMs: 0, label: "ok" },
        { id: "m1", timeMs: 2000 },
      ],
    });
    expect(markerError).toContain("duplicate marker");
    expect(markerError).toContain("timeMs");

    expect(isValidCanvasMotionEasing({ type: "linear" })).toBe(true);
    expect(
      isValidCanvasMotionEasing({
        type: "cubicBezier",
        bezier: [0, -10, 1, 10],
      }),
    ).toBe(true);
    expect(isValidCanvasMotionEasing({ type: "bounce" })).toBe(false);
    expect(
      isValidCanvasMotionEasing({ type: "cubicBezier", bezier: [0, 0, 1] }),
    ).toBe(false);
  });

  test("validates generator node data, limits, builders and default definition metadata", () => {
    const base = createEmptyCanvasDocument({ id: "generator-def" });
    const dslNode = createCanvasNode("generator", {
      id: "gen-1",
      title: "Particles",
      generator: {
        title: "Particles",
        engine: "dsl",
        program: "emit.node({ x: 0, y: 0 });",
        mode: "live",
        seed: 7,
      },
    });
    const valid = validateCanvasDocument({ ...base, nodes: [dslNode] });
    expect(valid.valid).toBe(true);
    expect(dslNode.data).toMatchObject({
      title: "Particles",
      engine: "dsl",
      language: "kveria-motion-dsl",
      program: "emit.node({ x: 0, y: 0 });",
      mode: "live",
      seed: 7,
    });
    expect(CANVAS_NODE_DEFINITIONS.generator).toMatchObject({
      type: "generator",
      typeVersion: 1,
      defaultWidth: 300,
      defaultHeight: 200,
      acceptsInput: true,
      acceptsOutput: true,
    });
    const registry = getDefaultCanvasNodeRegistry();
    const definition = registry.resolve("generator", 1);
    expect(definition?.renderer).toEqual({
      tier: "trusted",
      componentId: "builtin:generator",
      bundled: true,
    });
    expect(validateCanvasNodeDefinition(definition).valid).toBe(true);
    expect(definition?.exportCapabilities.map((item) => item.format)).toEqual([
      "markdown",
      "svg",
      "html",
      "png",
      "pdf",
      "excalidraw",
      "drawio",
    ]);
    expect(definition?.agentDescription).toContain("title");
    expect(definition?.agentDescription).toContain("bake");
    expect(definition?.agentReadableFields).toContain("program");
    expect(definition?.agentReadableFields).toContain("mode");
    expect(definition?.agentReadableFields).toContain("engine");

    const pluginData = createCanvasGeneratorData({
      title: "Plugin Gen",
      engine: "plugin",
      mode: "bake",
      seed: 3,
      pluginId: "org.kveria.motion",
      nodeType: "org.kveria.motion.waves",
      typeVersion: 2,
      config: { amplitude: 5 },
    });
    expect(pluginData).toMatchObject({
      engine: "plugin",
      pluginId: "org.kveria.motion",
      nodeType: "org.kveria.motion.waves",
      typeVersion: 2,
      config: { amplitude: 5 },
    });
    expect(
      validateCanvasDocument({
        ...base,
        nodes: [
          createCanvasNode("generator", {
            id: "gen-plugin",
            generator: {
              engine: "plugin",
              mode: "live",
              seed: 2,
              pluginId: "org.kveria.motion",
              nodeType: "org.kveria.motion.waves",
              typeVersion: 1,
              config: { amplitude: 5 },
            },
          }),
        ],
      }).valid,
    ).toBe(true);

    const invalidData = (data: Record<string, unknown>): string => {
      const result = validateCanvasDocument({
        ...base,
        nodes: [
          {
            id: "gen-bad",
            type: "generator",
            typeVersion: 1,
            position: { x: 0, y: 0 },
            size: { width: 300, height: 200 },
            data,
          },
        ],
      });
      expect(result.valid).toBe(false);
      return result.errors.join("\n");
    };
    expect(invalidData({ title: "x", engine: "dsl", mode: "live" })).toContain(
      "program",
    );
    expect(
      invalidData({
        title: "x",
        engine: "dsl",
        mode: "live",
        program: "let x = 1;",
        pluginId: "org.foo",
      }),
    ).toContain("pluginId");
    expect(
      invalidData({ title: "x", engine: "plugin", mode: "live" }),
    ).toContain("pluginId");
    expect(
      invalidData({
        title: "x",
        engine: "plugin",
        mode: "live",
        pluginId: "bad id!",
        nodeType: "org.foo",
        typeVersion: 1,
        config: {},
      }),
    ).toContain("pluginId");
    expect(
      invalidData({
        title: "x",
        engine: "plugin",
        mode: "live",
        pluginId: "org.foo",
        nodeType: "org.foo",
        typeVersion: 0,
        config: {},
      }),
    ).toContain("typeVersion");
    expect(
      invalidData({
        title: "x",
        engine: "plugin",
        mode: "live",
        pluginId: "org.foo",
        nodeType: "org.foo",
        typeVersion: 1,
        config: [],
      }),
    ).toContain("config");
    expect(
      invalidData({
        title: "x",
        engine: "dsl",
        mode: "invalid",
        program: "",
      }),
    ).toContain("mode");
    expect(
      invalidData({
        title: "x",
        engine: "dsl",
        mode: "live",
        seed: 1.5,
        program: "",
      }),
    ).toContain("seed");
    expect(
      invalidData({
        title: "x",
        engine: "dsl",
        mode: "live",
        program: "emit.node({ x: 0, y: 0 }); </script>",
      }),
    ).toContain("HTML/scripts");
    expect(
      invalidData({
        title: "x",
        engine: "dsl",
        mode: "live",
        program: "a".repeat(CANVAS_MOTION_LIMITS.maxProgramChars + 1),
      }),
    ).toContain("exceed");
    expect(
      invalidData({
        title: "x",
        engine: "plugin",
        mode: "live",
        pluginId: "org.foo",
        nodeType: "org.foo",
        typeVersion: 1,
        config: JSON.parse('{"__proto__":{"polluted":true}}') as unknown,
      }),
    ).toContain("forbidden key");

    const sixtyFive = Array.from({ length: 65 }, (_, index) =>
      createCanvasNode("generator", {
        id: `gen-${index}`,
        generator: { program: "", mode: "live" },
      }),
    );
    const tooManyGenerators = validateCanvasDocument({
      ...base,
      nodes: sixtyFive,
    });
    expect(tooManyGenerators.valid).toBe(false);
    expect(tooManyGenerators.errors.join("\n")).toContain(
      `must not exceed ${CANVAS_MOTION_LIMITS.maxGenerators} generator nodes`,
    );

    const timeline = createCanvasTimeline({
      markers: [{ id: "m1", timeMs: 10 }],
    });
    expect(timeline).toMatchObject({
      schemaVersion: 1,
      fps: 30,
      durationMs: 5000,
      loop: false,
      tracks: [],
    });
    expect(timeline.markers).toHaveLength(1);

    const rendered = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: valid.document as CanvasDocument,
        locale: "en",
        nodeRegistry: createDefaultCanvasNodeRegistry(),
        onChange: () => undefined,
      }),
    );
    expect(rendered).toContain(
      'data-testid="kveria-canvas-generator-card-gen-1"',
    );
    expect(rendered).toContain("Particles");
    expect(rendered).toContain("dsl");
    expect(rendered).toContain("emit.node({ x: 0, y: 0 });");
  });

  test("exports generator markdown summary with engine, mode and program summary", async () => {
    const node = createCanvasNode("generator", {
      id: "gen-1",
      title: "Flow",
      generator: {
        title: "Flow",
        engine: "dsl",
        mode: "live",
        program:
          'emit.node({ x: 0, y: 0 });\nemit.edge({ source: "n1", target: "n1" });',
      },
    });
    const doc = makeDocument({ nodes: [node] });
    const exported = await exportCanvasDocument(doc, { format: "markdown" });
    expect(exported.content).toContain("## Flow");
    expect(exported.content).toContain("- Engine: dsl");
    expect(exported.content).toContain("- Mode: live");
    expect(exported.content).toContain("- Program summary:");
    expect(exported.content).toContain("emit.node");
  });
});

describe("Canvas motion easing, interpolation and evaluator", () => {
  test("resolves easing curves and interpolates numbers, colors and booleans", () => {
    expect(resolveCanvasEasing(undefined, 0.25)).toBe(0.25);
    expect(resolveCanvasEasing({ type: "linear" }, 0.5)).toBe(0.5);
    expect(resolveCanvasEasing({ type: "easeIn" }, 0.5)).toBeCloseTo(0.25);
    expect(resolveCanvasEasing({ type: "easeOut" }, 0.5)).toBeCloseTo(0.75);
    expect(resolveCanvasEasing({ type: "easeInOut" }, 0.25)).toBeCloseTo(0.125);
    expect(resolveCanvasEasing({ type: "easeOut" }, 0.25)).toBeCloseTo(0.4375);
    expect(resolveCanvasEasing({ type: "hold" }, 0.9)).toBe(0);
    expect(
      resolveCanvasEasing({ type: "cubicBezier", bezier: [0, 0, 1, 1] }, 0.5),
    ).toBeCloseTo(0.5, 3);
    expect(
      resolveCanvasEasing(
        { type: "cubicBezier", bezier: [0.42, 0, 0.58, 1] },
        0.25,
      ),
    ).toBeCloseTo(0.129, 2);
    expect(
      resolveCanvasEasing(
        { type: "cubicBezier", bezier: [0.5, -1, 0.5, 2] },
        0.5,
      ),
    ).toBeCloseTo(0.5, 2);
    expect(
      resolveCanvasEasing(
        { type: "cubicBezier", bezier: [0.5, 2, 0.5, 2] },
        0.25,
      ),
    ).toBeGreaterThan(0.25);

    expect(interpolateCanvasMotionValue(0, 100, 0.5)).toBe(50);
    expect(interpolateCanvasMotionValue(0, 100, 0.5, { type: "hold" })).toBe(0);
    expect(interpolateCanvasMotionValue(0, 100, 1)).toBe(100);
    expect(interpolateCanvasMotionValue(true, false, 0.99)).toBe(true);
    expect(interpolateCanvasMotionValue(true, false, 1)).toBe(false);
    expect(interpolateCanvasMotionValue("#000000", "#ffffff", 0.5)).toBe(
      "rgba(128, 128, 128, 1)",
    );
    expect(
      interpolateCanvasMotionValue(
        "rgba(0, 0, 0, 1)",
        "rgba(100, 200, 50, 0)",
        0.5,
      ),
    ).toBe("rgba(50, 100, 25, 0.5)");
    expect(interpolateCanvasMotionValue("#0000", "#ffff", 1)).toBe("#ffff");
    expect(
      interpolateCanvasMotionValue("token:accent", "token:muted", 0.5),
    ).toBe("token:accent");
    expect(interpolateCanvasMotionValue("token:accent", "token:muted", 1)).toBe(
      "token:muted",
    );

    const trackValue: CanvasMotionTrack = {
      id: "t",
      target: { kind: "node", id: "n1" },
      property: "opacity",
      keyframes: [
        { id: "k1", timeMs: 100, value: 0 },
        { id: "k2", timeMs: 200, value: 1, easing: { type: "hold" } },
        { id: "k3", timeMs: 300, value: 0.5 },
      ],
    };
    expect(evaluateCanvasMotionTrack(trackValue, 50)).toBe(0);
    expect(evaluateCanvasMotionTrack(trackValue, 100)).toBe(0);
    expect(evaluateCanvasMotionTrack(trackValue, 150)).toBe(0.5);
    expect(evaluateCanvasMotionTrack(trackValue, 200)).toBe(1);
    expect(evaluateCanvasMotionTrack(trackValue, 300)).toBe(0.5);
    expect(evaluateCanvasMotionTrack(trackValue, 999)).toBe(0.5);
  });

  test("evaluates all baseline tracks on derived copies without mutating canonical document", () => {
    const { document } = makeMotionFixture();
    const canonicalBefore = JSON.stringify(document);

    const mid = evaluateCanvasMotion(document, 500);
    expect(mid.timeMs).toBe(500);
    expect(mid.frame).toBe(5);
    expect(mid.fps).toBe(10);
    expect(mid.durationMs).toBe(1000);
    expect(mid.loop).toBe(true);
    expect(mid.generatorErrors).toEqual([]);
    expect(mid.warnings).toEqual([]);
    expect(mid.camera).toEqual({ panX: 50, panY: -25, zoom: 1.5 });

    const node = mid.document.nodes.find(
      (item) => item.id === "note-1",
    ) as CanvasNode;
    expect(node.position).toEqual({ x: 60, y: 70 });
    expect(node.size).toEqual({ width: 150, height: 120 });
    expect(node.style?.opacity).toBe(0.5);
    expect(node.style?.fill).toBe("rgba(128, 128, 128, 1)");
    expect(node.style?.stroke).toBe("rgba(128, 0, 0, 1)");
    expect(node.style?.textColor).toBe("rgba(0, 128, 0, 1)");
    expect(node.style?.fontSize).toBe(18);
    expect(node.extensions?.[CANVAS_MOTION_FRAME_EXTENSION_KEY]).toEqual({
      rotation: 45,
      scale: 1.5,
    });

    const edge = mid.document.edges.find((item) => item.id === "edge-1");
    expect(edge?.style).toEqual({
      opacity: 0.5,
      stroke: "rgba(0, 128, 0, 1)",
      strokeWidth: 2.5,
    });
    expect(edge?.extensions?.[CANVAS_MOTION_FRAME_EXTENSION_KEY]).toEqual({
      drawProgress: 0.5,
    });

    const stroke = mid.document.strokes.find((item) => item.id === "stroke-1");
    expect(stroke?.opacity).toBe(0.5);
    expect(stroke?.width).toBe(5);
    expect(stroke?.extensions?.[CANVAS_MOTION_FRAME_EXTENSION_KEY]).toEqual({
      drawProgress: 0.5,
    });

    const layer = mid.document.layers.find(
      (item) => item.id === "layer-default",
    );
    expect(layer?.opacity).toBe(0.75);
    expect(layer?.visible).toBe(true);

    const end = evaluateCanvasMotion(document, 1000);
    const endNode = end.document.nodes.find((item) => item.id === "note-1");
    expect(end.timeMs).toBe(1000);
    expect(end.frame).toBe(10);
    expect(endNode?.extensions?.[CANVAS_MOTION_FRAME_EXTENSION_KEY]).toEqual({
      rotation: 90,
      scale: 2,
      hidden: true,
    });
    expect(
      end.document.edges.find((item) => item.id === "edge-1")?.extensions?.[
        CANVAS_MOTION_FRAME_EXTENSION_KEY
      ],
    ).toEqual({ drawProgress: 1 });
    expect(
      end.document.strokes.find((item) => item.id === "stroke-1")?.opacity,
    ).toBe(0);
    expect(
      end.document.layers.find((item) => item.id === "layer-default")?.visible,
    ).toBe(false);

    const negative = evaluateCanvasMotion(document, -50);
    expect(negative.timeMs).toBe(0);
    expect(negative.frame).toBe(0);
    const beyond = evaluateCanvasMotion(document, 999999);
    expect(beyond.timeMs).toBe(1000);
    expect(beyond.frame).toBe(10);
    expect(mid.document).not.toBe(document);
    expect(JSON.stringify(document)).toBe(canonicalBefore);
    expect(validateCanvasDocument(mid.document).valid).toBe(true);
    expect(validateCanvasDocument(end.document).valid).toBe(true);
    expect(
      (mid.document.nodes[0] as CanvasNode | undefined)?.extensions?.[
        CANVAS_MOTION_FRAME_EXTENSION_KEY
      ],
    ).not.toBeUndefined();
  });

  test("evaluates generated tracks and live DSL/plugin generator outputs deterministically", () => {
    const program = `
      // deterministic procedural frame
      let count = 2;
      for (let i = 0; i < count; i = i + 1) {
        emit.node({
          id: "n" + toString(i),
          x: 100 + i * 40,
          y: 120,
          width: 80,
          height: 40,
          title: "Particle " + toString(i),
          text: "seed " + toString(seed),
          style: { opacity: 1, fill: rgba(255, 0, 0, 1) }
        });
      }
      emit.edge({ id: "e1", source: "n0", target: "n1", label: "link" });
      emit.stroke({ id: "s1", points: [[0, 0], [10, 10]], color: hex(0, 128, 0) });
      emit.track({
        id: "t1",
        targetKind: "node",
        target: "n0",
        property: "opacity",
        keyframes: [
          { timeMs: 0, value: 0 },
          { timeMs: 1000, value: 1, easing: { type: "hold" } }
        ]
      });
    `;
    const generator = createCanvasNode("generator", {
      id: "gen-live",
      title: "Live",
      generator: {
        title: "Live",
        engine: "dsl",
        program,
        mode: "live",
        seed: 9,
      },
    });
    const pluginGenerator = createCanvasNode("generator", {
      id: "gen-plugin",
      generator: {
        title: "Plugin",
        engine: "plugin",
        mode: "live",
        seed: 3,
        pluginId: "org.kveria.motion",
        nodeType: "org.kveria.motion.blob",
        typeVersion: 1,
        config: {},
      },
    });
    const doc = makeDocument({
      nodes: [generator, pluginGenerator],
      timeline: {
        schemaVersion: 1,
        fps: 10,
        durationMs: 1000,
        loop: false,
        tracks: [],
      },
    });

    const pluginOutput = {
      nodes: [
        {
          id: "pn",
          x: 500,
          y: 200,
          width: 60,
          height: 60,
          title: "Plugin Node",
          text: "from plugin",
        },
      ],
      edges: [],
      strokes: [],
      tracks: [],
    };
    const first = evaluateCanvasMotion(doc, 500, {
      pluginOutputs: { "gen-plugin": pluginOutput },
    });
    const second = evaluateCanvasMotion(doc, 500, {
      pluginOutputs: { "gen-plugin": pluginOutput },
    });
    expect(first.generatorErrors).toEqual([]);
    expect(first.warnings).toEqual([]);
    expect(first.timeMs).toBe(500);
    expect(first.frame).toBe(5);
    expect(JSON.stringify(first.document)).toBe(
      JSON.stringify(second.document),
    );
    expect(first.document.nodes.map((node) => node.id)).toEqual([
      "gen-live",
      "gen-plugin",
      "gen-live:n0",
      "gen-live:n1",
      "gen-plugin:pn",
    ]);
    const generatedNode = first.document.nodes.find(
      (node) => node.id === "gen-live:n0",
    );
    expect(generatedNode?.data).toMatchObject({
      title: "Particle 0",
      text: "seed 9",
    });
    expect(generatedNode?.extensions).toEqual({
      [CANVAS_GENERATED_EXTENSION_KEY]: {
        generatorNodeId: "gen-live",
        engine: "dsl",
        mode: "live",
        seed: 9,
        timeMs: 500,
        frame: 5,
      },
    });
    expect(generatedNode?.style?.opacity).toBe(0.5);
    expect(first.document.edges.map((edge) => edge.id)).toEqual([
      "gen-live:e1",
    ]);
    expect(first.document.edges[0]?.extensions).toEqual({
      [CANVAS_GENERATED_EXTENSION_KEY]: {
        generatorNodeId: "gen-live",
        engine: "dsl",
        mode: "live",
        seed: 9,
        timeMs: 500,
        frame: 5,
      },
    });
    const stroke = first.document.strokes[0];
    expect(stroke?.id).toBe("gen-live:s1");
    expect(stroke?.layerId).toBe("layer-default");
    expect(stroke?.color).toBe("#008000");
    expect(readCanvasGeneratedProvenance(stroke?.extensions)).toMatchObject({
      generatorNodeId: "gen-live",
      mode: "live",
    });
    expect(isCanvasGeneratedBy(stroke?.extensions, "gen-live")).toBe(true);
    expect(isCanvasGeneratedBy(stroke?.extensions, "other")).toBe(false);
    const pluginNode = first.document.nodes.find(
      (node) => node.id === "gen-plugin:pn",
    );
    expect(pluginNode?.extensions?.[CANVAS_GENERATED_EXTENSION_KEY]).toEqual({
      generatorNodeId: "gen-plugin",
      engine: "plugin",
      mode: "live",
      seed: 3,
      timeMs: 500,
      frame: 5,
    });
    expect(validateCanvasDocument(first.document).valid).toBe(true);

    const missingPlugin = evaluateCanvasMotion(doc, 500);
    expect(missingPlugin.warnings.length).toBeGreaterThan(0);
    expect(missingPlugin.generatorErrors).toEqual([]);
    expect(
      missingPlugin.document.nodes.some((node) => node.id === "gen-plugin:pn"),
    ).toBe(false);

    const invalidPlugin = evaluateCanvasMotion(doc, 500, {
      pluginOutputs: {
        "gen-plugin": {
          nodes: [{ id: "bad", x: Number.NaN, y: 0 }],
        },
      },
    });
    expect(invalidPlugin.generatorErrors.length).toBeGreaterThan(0);
    expect(invalidPlugin.generatorErrors[0]?.nodeId).toBe("gen-plugin");
    expect(
      invalidPlugin.document.nodes.some((node) => node.id === "gen-plugin:bad"),
    ).toBe(false);

    const brokenProgram = createCanvasNode("generator", {
      id: "gen-broken",
      generator: {
        engine: "dsl",
        program: "emit.node({ x: 0, y: 0 }",
        mode: "live",
      },
    });
    const brokenDoc = makeDocument({ nodes: [brokenProgram, generator] });
    const brokenFrame = evaluateCanvasMotion(brokenDoc, 250, {
      pluginOutputs: { "gen-plugin": pluginOutput },
    });
    expect(brokenFrame.generatorErrors[0]).toMatchObject({
      nodeId: "gen-broken",
      code: "UNEXPECTED_TOKEN",
    });
    expect(
      brokenFrame.document.nodes.some((node) =>
        node.id.startsWith("gen-broken:"),
      ),
    ).toBe(false);
    expect(
      brokenFrame.document.nodes.some((node) => node.id === "gen-live:n0"),
    ).toBe(true);

    const baked = createCanvasNode("generator", {
      id: "gen-baked",
      generator: { engine: "dsl", program, mode: "bake" },
    });
    const bakedDoc = makeDocument({ nodes: [baked] });
    const bakedFrame = evaluateCanvasMotion(bakedDoc, 500);
    expect(bakedFrame.document.nodes.map((node) => node.id)).toEqual([
      "gen-baked",
    ]);
    expect(bakedFrame.generatorErrors).toEqual([]);

    const noTimeline = makeDocument({ nodes: [generator] });
    const defaultFrame = evaluateCanvasMotion(noTimeline, 900);
    expect(defaultFrame.timeMs).toBe(0);
    expect(defaultFrame.frame).toBe(0);
    expect(defaultFrame.fps).toBe(30);
    expect(defaultFrame.durationMs).toBe(0);
    expect(defaultFrame.loop).toBe(false);
    expect(defaultFrame.camera).toBeUndefined();
    expect(validateCanvasDocument(defaultFrame.document).valid).toBe(true);
  });

  test("fails closed on invalid generator outputs and duplicate generated ids", () => {
    const generatorA = createCanvasNode("generator", {
      id: "gen-a",
      generator: {
        engine: "dsl",
        mode: "live",
        program:
          'emit.node({ id: "shared", x: 0, y: 0 }); emit.edge({ source: "missing", target: "shared" });',
      },
    });
    const doc = makeDocument({ nodes: [generatorA] });
    const frame = evaluateCanvasMotion(doc, 100);
    expect(frame.generatorErrors.length).toBeGreaterThan(0);
    expect(frame.generatorErrors[0]?.code).toBe("MISSING_REFERENCE");
    expect(frame.document.nodes.map((node) => node.id)).toEqual(["gen-a"]);

    const pluginGen = createCanvasNode("generator", {
      id: "gen-p",
      generator: {
        engine: "plugin",
        mode: "live",
        pluginId: "org.foo",
        nodeType: "org.foo.node",
        typeVersion: 1,
        config: {},
      },
    });
    const pluginDoc = makeDocument({
      nodes: [pluginGen],
      timeline: {
        schemaVersion: 1,
        fps: 30,
        durationMs: 1000,
        tracks: [
          {
            id: "track-existing",
            target: { kind: "node", id: "gen-p" },
            property: "opacity",
            keyframes: [{ id: "kf-existing", timeMs: 0, value: 1 }],
          },
        ],
      },
    });
    const collision = evaluateCanvasMotion(pluginDoc, 100, {
      pluginOutputs: {
        "gen-p": {
          nodes: [
            {
              id: "x",
              x: 0,
              y: 0,
            },
          ],
          tracks: [
            {
              id: "t-p",
              target: { kind: "node", id: "x" },
              property: "opacity",
              keyframes: [{ id: "kf-p", timeMs: 0, value: 1 }],
            },
          ],
        },
      },
    });
    expect(collision.generatorErrors).toEqual([]);
    expect(collision.document.nodes.some((node) => node.id === "gen-p:x")).toBe(
      true,
    );

    const duplicate = evaluateCanvasMotion(pluginDoc, 100, {
      pluginOutputs: {
        "gen-p": {
          nodes: [
            { id: "dup", x: 0, y: 0 },
            { id: "dup", x: 20, y: 0 },
          ],
        },
      },
    });
    expect(duplicate.generatorErrors.length).toBeGreaterThan(0);
    expect(duplicate.generatorErrors[0]?.code).toBe("DUPLICATE_ID");
  });
});

describe("Canvas generated provenance helpers and command errors", () => {
  test("reads valid provenance only and rejects malformed provenance bags", () => {
    expect(readCanvasGeneratedProvenance(undefined)).toBeNull();
    expect(readCanvasGeneratedProvenance({})).toBeNull();
    expect(
      readCanvasGeneratedProvenance({
        [CANVAS_GENERATED_EXTENSION_KEY]: {
          generatorNodeId: "gen",
          engine: "dsl",
          mode: "bake",
          seed: 1,
          timeMs: 0,
        },
      }),
    ).toEqual({
      generatorNodeId: "gen",
      engine: "dsl",
      mode: "bake",
      seed: 1,
      timeMs: 0,
    });
    expect(
      readCanvasGeneratedProvenance({
        [CANVAS_GENERATED_EXTENSION_KEY]: {
          generatorNodeId: "gen",
          engine: "dsl",
          mode: "other",
          seed: 1,
          timeMs: 0,
        },
      }),
    ).toBeNull();
    expect(CANVAS_LIMITS.maxHistoryEntries).toBe(100);
  });

  test("constructed generated documents reject unsafe or invalid timeline changes", () => {
    const doc = makeDocument({});
    expect(() =>
      validateCanvasDocument({
        ...doc,
        schemaVersion: 1,
      }),
    ).not.toThrow();
    expect(validateCanvasDocument({ ...doc, schemaVersion: 1 }).valid).toBe(
      false,
    );
    expect(
      validateCanvasDocument({
        ...doc,
        nodes: [
          createCanvasNode("generator", {
            id: "gen-unsafe",
            generator: { engine: "dsl", mode: "live", program: "<script>" },
          }),
        ],
      }).valid,
    ).toBe(false);
    const error = new CanvasDocumentError("INVALID_DOCUMENT", "bad", ["x"]);
    expect(error.code).toBe("INVALID_DOCUMENT");
  });
});
