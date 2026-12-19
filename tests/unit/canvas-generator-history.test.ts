import { describe, expect, test } from "bun:test";
import {
  CANVAS_GENERATED_EXTENSION_KEY,
  CANVAS_MOTION_FRAME_EXTENSION_KEY,
  CanvasCommandHistory,
  CanvasDocumentError,
  applyCanvasCommand,
  createCanvasEdge,
  createCanvasNode,
  createCanvasTimeline,
  createEmptyCanvasDocument,
  evaluateCanvasMotion,
  executeCanvasGeneratorProgram,
  isCanvasGeneratedBy,
  parseCanvasDocument,
  readCanvasGeneratedProvenance,
  runCanvasGeneratorNode,
  serializeCanvasDocument,
  validateCanvasDocument,
  type CanvasDocument,
  type CanvasGeneratorOutput,
} from "../../packages/canvas/src/core.ts";

function makeDocument(overrides: Partial<CanvasDocument> = {}): CanvasDocument {
  const base = createEmptyCanvasDocument({ id: "history-doc" });
  const result = validateCanvasDocument({ ...base, ...overrides });
  if (!result.valid || result.document === null) {
    throw new Error(result.errors.join("\n"));
  }
  return result.document;
}

const SIMPLE_PROGRAM = `
  emit.node({ id: "a", x: 100, y: 120, width: 120, height: 80, title: "A", text: "gen" });
  emit.edge({ id: "e", source: "a", target: "a", label: "loop" });
  emit.stroke({ id: "s", points: [[0, 0], [20, 20]], color: "#112233" });
  emit.track({
    id: "t",
    targetKind: "node",
    target: "a",
    property: "opacity",
    keyframes: [
      { timeMs: 0, value: 0 },
      { timeMs: 1200, value: 1 }
    ]
  });
`;

function generatorNode(program = SIMPLE_PROGRAM, id = "gen") {
  return createCanvasNode("generator", {
    id,
    generator: {
      engine: "dsl",
      mode: "live",
      seed: 5,
      program,
    },
  });
}

describe("timeline/replace command", () => {
  test("replaces, removes, validates and undoes timelines", () => {
    const note = createCanvasNode("note", { id: "note-1" });
    const base = makeDocument({ nodes: [note] });
    const history = new CanvasCommandHistory(base);
    const timeline = createCanvasTimeline({
      fps: 24,
      durationMs: 3000,
      loop: true,
      tracks: [
        {
          id: "t1",
          target: { kind: "node", id: "note-1" },
          property: "opacity",
          keyframes: [
            { id: "k1", timeMs: 0, value: 1 },
            { id: "k2", timeMs: 1000, value: 0.25 },
          ],
        },
      ],
    });
    const next = history.execute({ type: "timeline/replace", timeline });
    expect(next.timeline).toEqual(timeline);
    expect(history.canUndo()).toBe(true);
    expect(history.undo()?.timeline).toBeUndefined();
    expect(history.canRedo()).toBe(true);
    expect(history.redo()?.timeline?.fps).toBe(24);
    const cleared = history.execute({
      type: "timeline/replace",
      timeline: null,
    });
    expect(cleared.timeline).toBeUndefined();
    expect(history.undo()?.timeline?.fps).toBe(24);
    expect(
      validateCanvasDocument({
        ...base,
        timeline: {
          schemaVersion: 1,
          fps: 30,
          durationMs: 1000,
          tracks: [
            {
              id: "bad",
              target: { kind: "node", id: "missing" },
              property: "opacity",
              keyframes: [{ id: "k", timeMs: 0, value: 1 }],
            },
          ],
        },
      }).valid,
    ).toBe(false);
    expect(() =>
      applyCanvasCommand(base, {
        type: "timeline/replace",
        timeline: {
          schemaVersion: 1,
          fps: 30,
          durationMs: 1000,
          tracks: [
            {
              id: "bad",
              target: { kind: "node", id: "missing" },
              property: "opacity",
              keyframes: [{ id: "k", timeMs: 0, value: 1 }],
            },
          ],
        },
      }),
    ).toThrow(CanvasDocumentError);
  });
});

describe("generator/bake and generator/clear commands", () => {
  test("bakes normalized outputs with provenance, creates deterministic timeline and skips live execution", () => {
    const note = createCanvasNode("note", { id: "note-1" });
    const gen = generatorNode();
    const doc = makeDocument({ nodes: [gen, note] });
    const execution = executeCanvasGeneratorProgram(SIMPLE_PROGRAM, {
      sourceNodeId: "gen",
      timeMs: 600,
      frame: 18,
      fps: 30,
      durationMs: 0,
      seed: 5,
      existingNodeIds: ["gen", "note-1"],
    });
    expect(execution.ok).toBe(true);
    const baked = applyCanvasCommand(doc, {
      type: "generator/bake",
      sourceNodeId: "gen",
      output: execution.output,
      provenance: { engine: "dsl", seed: 5, timeMs: 600, frame: 18 },
    });
    expect(baked.nodes.map((node) => node.id)).toEqual([
      "gen",
      "note-1",
      "gen:a",
    ]);
    expect(baked.edges.map((edge) => edge.id)).toEqual(["gen:e"]);
    expect(baked.strokes.map((stroke) => stroke.id)).toEqual(["gen:s"]);
    expect(baked.timeline).toMatchObject({
      schemaVersion: 1,
      fps: 30,
      durationMs: 5000,
      loop: false,
    });
    expect(baked.timeline?.tracks.map((track) => track.id)).toEqual(["gen:t"]);
    const bakedNode = baked.nodes.find((node) => node.id === "gen:a");
    expect(bakedNode?.extensions?.[CANVAS_GENERATED_EXTENSION_KEY]).toEqual({
      generatorNodeId: "gen",
      engine: "dsl",
      mode: "bake",
      seed: 5,
      timeMs: 600,
      frame: 18,
    });
    expect(readCanvasGeneratedProvenance(bakedNode?.extensions)).toMatchObject({
      generatorNodeId: "gen",
      mode: "bake",
    });
    expect(isCanvasGeneratedBy(bakedNode?.extensions, "gen")).toBe(true);
    expect(
      isCanvasGeneratedBy(baked.timeline?.tracks[0]?.extensions, "gen"),
    ).toBe(true);
    const bakedSource = baked.nodes.find((node) => node.id === "gen");
    expect(bakedSource?.data.mode).toBe("bake");
    expect(bakedSource?.data.program).toBe(SIMPLE_PROGRAM);
    expect(validateCanvasDocument(baked).valid).toBe(true);

    const frame = evaluateCanvasMotion(baked, 600);
    expect(frame.generatorErrors).toEqual([]);
    expect(frame.warnings).toEqual([]);
    expect(frame.document.nodes.map((node) => node.id)).toEqual([
      "gen",
      "note-1",
      "gen:a",
    ]);
    expect(
      frame.document.nodes.find((node) => node.id === "gen:a")?.style?.opacity,
    ).toBe(0.5);

    const serialized = serializeCanvasDocument(baked);
    const reparsed = parseCanvasDocument(serialized);
    expect(reparsed.valid).toBe(true);
    expect(reparsed.document?.timeline?.tracks[0]?.target).toEqual({
      kind: "node",
      id: "gen:a",
    });
  });

  test("re-bake replaces prior outputs, cleans dangling edges/tracks and preserves other generators and timelines", () => {
    const otherProgram = `
      emit.node({ id: "b", x: 400, y: 100 });
      emit.edge({ id: "eb", source: "b", target: "b" });
    `;
    const gen = generatorNode();
    const otherGen = generatorNode(otherProgram, "gen-other");
    const manualNode = createCanvasNode("note", { id: "manual" });
    const base = makeDocument({
      nodes: [gen, otherGen, manualNode],
      timeline: {
        schemaVersion: 1,
        fps: 24,
        durationMs: 2000,
        loop: true,
        tracks: [
          {
            id: "manual-track",
            target: { kind: "node", id: "manual" },
            property: "opacity",
            keyframes: [
              { id: "manual-k1", timeMs: 0, value: 1 },
              { id: "manual-k2", timeMs: 1000, value: 0.5 },
            ],
          },
        ],
      },
    });
    const firstOutput = executeCanvasGeneratorProgram(SIMPLE_PROGRAM, {
      sourceNodeId: "gen",
      timeMs: 0,
      frame: 0,
      fps: 24,
      durationMs: 2000,
      seed: 5,
    }).output;
    const otherOutput = executeCanvasGeneratorProgram(otherProgram, {
      sourceNodeId: "gen-other",
      timeMs: 0,
      frame: 0,
      fps: 24,
      durationMs: 2000,
      seed: 5,
    }).output;
    const withOther = applyCanvasCommand(base, {
      type: "generator/bake",
      sourceNodeId: "gen-other",
      output: otherOutput,
      provenance: { engine: "dsl", seed: 5, timeMs: 0, frame: 0 },
    });
    const firstBaked = applyCanvasCommand(withOther, {
      type: "generator/bake",
      sourceNodeId: "gen",
      output: firstOutput,
      provenance: { engine: "dsl", seed: 5, timeMs: 0, frame: 0 },
    });
    expect(firstBaked.timeline?.durationMs).toBe(2000);
    expect(firstBaked.timeline?.tracks.map((track) => track.id)).toEqual([
      "manual-track",
      "gen:t",
    ]);
    const edgeToGenerated = createCanvasEdge("manual", "gen:a", {
      id: "manual-edge",
    });
    const withManualEdge = applyCanvasCommand(firstBaked, {
      type: "edge/add",
      edge: edgeToGenerated,
    });
    const withManualTrack = applyCanvasCommand(withManualEdge, {
      type: "timeline/replace",
      timeline: {
        ...firstBaked.timeline!,
        tracks: [
          ...(firstBaked.timeline?.tracks ?? []),
          {
            id: "manual-generated-track",
            target: { kind: "node", id: "gen:a" },
            property: "width",
            keyframes: [
              { id: "manual-generated-k1", timeMs: 0, value: 120 },
              { id: "manual-generated-k2", timeMs: 1000, value: 200 },
            ],
          },
        ],
      },
    });

    const newProgram = `
      emit.node({ id: "a", x: 200, y: 220, width: 140, height: 90, title: "A2", text: "v2" });
      emit.track({
        id: "t",
        targetKind: "node",
        target: "a",
        property: "opacity",
        keyframes: [
          { timeMs: 0, value: 1 },
          { timeMs: 1500, value: 0.2 }
        ]
      });
    `;
    const secondOutput = executeCanvasGeneratorProgram(newProgram, {
      sourceNodeId: "gen",
      timeMs: 0,
      frame: 0,
      fps: 24,
      durationMs: 2000,
      seed: 5,
    }).output;
    const rebaked = applyCanvasCommand(withManualTrack, {
      type: "generator/bake",
      sourceNodeId: "gen",
      output: secondOutput,
      provenance: { engine: "dsl", seed: 5, timeMs: 100, frame: 2 },
    });
    expect(rebaked.nodes.map((node) => node.id)).toEqual([
      "gen",
      "gen-other",
      "manual",
      "gen-other:b",
      "gen:a",
    ]);
    expect(rebaked.edges.map((edge) => edge.id)).toEqual(["gen-other:eb"]);
    expect(rebaked.strokes).toEqual([]);
    expect(rebaked.timeline?.tracks.map((track) => track.id)).toEqual([
      "manual-track",
      "gen:t",
    ]);
    expect(rebaked.timeline?.durationMs).toBe(2000);
    expect(rebaked.timeline?.loop).toBe(true);
    expect(
      rebaked.nodes.find((node) => node.id === "gen:a")?.data,
    ).toMatchObject({ title: "A2", text: "v2" });
    const rebakedTrack = rebaked.timeline?.tracks.find(
      (track) => track.id === "gen:t",
    );
    expect(rebakedTrack?.keyframes.map((item) => item.id)).toEqual([
      "gen:t:k1",
      "gen:t:k2",
    ]);
    expect(validateCanvasDocument(rebaked).valid).toBe(true);
  });

  test("bake extends existing timeline duration filtering and validates provenance", () => {
    const gen = generatorNode();
    const base = makeDocument({
      nodes: [gen],
      timeline: {
        schemaVersion: 1,
        fps: 30,
        durationMs: 2500,
        tracks: [],
      },
    });
    const program = `
      emit.node({ id: "a", x: 0, y: 0 });
      emit.track({
        id: "t",
        targetKind: "node",
        target: "a",
        property: "opacity",
        keyframes: [{ timeMs: 2000, value: 1 }]
      });
    `;
    const output = executeCanvasGeneratorProgram(program, {
      sourceNodeId: "gen",
      timeMs: 0,
      frame: 0,
      fps: 30,
      durationMs: 2500,
      seed: 5,
    }).output;
    const baked = applyCanvasCommand(base, {
      type: "generator/bake",
      sourceNodeId: "gen",
      output,
      provenance: { engine: "dsl", seed: 5, timeMs: 0 },
    });
    expect(baked.timeline?.durationMs).toBe(2500);
    expect(baked.timeline?.tracks).toHaveLength(1);

    const tooLate = executeCanvasGeneratorProgram(
      `
        emit.node({ id: "a", x: 0, y: 0 });
        emit.track({
          id: "t",
          targetKind: "node",
          target: "a",
          property: "opacity",
          keyframes: [{ timeMs: 3000, value: 1 }]
        });
      `,
      {
        sourceNodeId: "gen",
        timeMs: 0,
        frame: 0,
        fps: 30,
        durationMs: 2500,
        seed: 5,
      },
    ).output;
    expect(() =>
      applyCanvasCommand(base, {
        type: "generator/bake",
        sourceNodeId: "gen",
        output: tooLate,
      }),
    ).toThrow(CanvasDocumentError);

    expect(() =>
      applyCanvasCommand(base, {
        type: "generator/bake",
        sourceNodeId: "missing",
        output,
      }),
    ).toThrow(CanvasDocumentError);
    const note = createCanvasNode("note", { id: "note" });
    const withNote = makeDocument({ nodes: [note] });
    expect(() =>
      applyCanvasCommand(withNote, {
        type: "generator/bake",
        sourceNodeId: "note",
        output,
      }),
    ).toThrow(CanvasDocumentError);
    expect(() =>
      applyCanvasCommand(base, {
        type: "generator/bake",
        sourceNodeId: "gen",
        output,
        provenance: { engine: "plugin", seed: 5 },
      }),
    ).toThrow("must match node engine");
    expect(() =>
      applyCanvasCommand(base, {
        type: "generator/bake",
        sourceNodeId: "gen",
        output,
        provenance: { engine: "dsl", seed: 6 },
      }),
    ).toThrow("seed must match");
    expect(() =>
      applyCanvasCommand(base, {
        type: "generator/bake",
        sourceNodeId: "gen",
        output,
        provenance: { engine: "dsl", seed: 5, timeMs: -1 },
      }),
    ).toThrow("timeMs");
    expect(() =>
      applyCanvasCommand(base, {
        type: "generator/bake",
        sourceNodeId: "gen",
        output,
        provenance: { engine: "dsl", seed: 5, frame: 1.5 },
      }),
    ).toThrow("frame");
    expect(() =>
      applyCanvasCommand(base, {
        type: "generator/bake",
        sourceNodeId: "gen",
        output: {
          nodes: [{ id: "bad", x: Number.NaN, y: 0 }],
        } as unknown as CanvasGeneratorOutput,
      }),
    ).toThrow(CanvasDocumentError);
  });

  test("clear removes generated outputs/tracks only and history undo/redo restores state", () => {
    const gen = generatorNode();
    const manual = createCanvasNode("note", { id: "manual" });
    const base = makeDocument({
      nodes: [gen, manual],
      timeline: {
        schemaVersion: 1,
        fps: 30,
        durationMs: 5000,
        tracks: [
          {
            id: "manual-track",
            target: { kind: "node", id: "manual" },
            property: "opacity",
            keyframes: [{ id: "manual-kf", timeMs: 0, value: 1 }],
          },
        ],
      },
    });
    const run = runCanvasGeneratorNode(base, "gen", { timeMs: 0 });
    expect(run.ok).toBe(true);
    if (run.command === undefined) {
      throw new Error("Expected bake command");
    }
    const history = new CanvasCommandHistory(base);
    const baked = history.execute(run.command, "Bake generator");
    expect(baked.nodes.some((node) => node.id === "gen:a")).toBe(true);
    expect(baked.timeline?.tracks.map((track) => track.id)).toEqual([
      "manual-track",
      "gen:t",
    ]);
    expect(baked.nodes.find((node) => node.id === "gen")?.data.mode).toBe(
      "bake",
    );
    const cleared = history.execute(
      { type: "generator/clear", sourceNodeId: "gen" },
      "Clear generator",
    );
    expect(cleared.nodes.map((node) => node.id)).toEqual(["gen", "manual"]);
    expect(cleared.edges).toEqual([]);
    expect(cleared.strokes).toEqual([]);
    expect(cleared.timeline?.tracks.map((track) => track.id)).toEqual([
      "manual-track",
    ]);
    expect(cleared.nodes.find((node) => node.id === "gen")?.data.mode).toBe(
      "bake",
    );
    expect(history.canUndo()).toBe(true);
    const undone = history.undo();
    expect(undone?.nodes.some((node) => node.id === "gen:a")).toBe(true);
    expect(undone?.timeline?.tracks.map((track) => track.id)).toEqual([
      "manual-track",
      "gen:t",
    ]);
    expect(history.redo()?.nodes.some((node) => node.id === "gen:a")).toBe(
      false,
    );
    expect(() =>
      applyCanvasCommand(cleared, {
        type: "generator/clear",
        sourceNodeId: "missing",
      }),
    ).toThrow(CanvasDocumentError);
    expect(() =>
      applyCanvasCommand(cleared, {
        type: "generator/clear",
        sourceNodeId: "manual",
      }),
    ).toThrow(CanvasDocumentError);

    const other = createCanvasNode("note", { id: "other" });
    const genOther = generatorNode(
      'emit.node({ id: "z", x: 0, y: 0 });',
      "gen-other",
    );
    const two = makeDocument({ nodes: [gen, genOther, other] });
    const outputA = executeCanvasGeneratorProgram(SIMPLE_PROGRAM, {
      sourceNodeId: "gen",
      timeMs: 0,
      frame: 0,
      fps: 30,
      durationMs: 0,
      seed: 5,
    }).output;
    const outputB = executeCanvasGeneratorProgram(
      'emit.node({ id: "z", x: 0, y: 0 });',
      {
        sourceNodeId: "gen-other",
        timeMs: 0,
        frame: 0,
        fps: 30,
        durationMs: 0,
        seed: 5,
      },
    ).output;
    const both = applyCanvasCommand(
      applyCanvasCommand(two, {
        type: "generator/bake",
        sourceNodeId: "gen",
        output: outputA,
      }),
      {
        type: "generator/bake",
        sourceNodeId: "gen-other",
        output: outputB,
      },
    );
    expect(both.nodes.some((node) => node.id === "gen-other:z")).toBe(true);
    const clearedOnly = applyCanvasCommand(both, {
      type: "generator/clear",
      sourceNodeId: "gen",
    });
    expect(clearedOnly.nodes.some((node) => node.id === "gen-other:z")).toBe(
      true,
    );
    expect(clearedOnly.nodes.some((node) => node.id === "gen:a")).toBe(false);
    expect(clearedOnly.nodes.find((node) => node.id === "gen")?.data.mode).toBe(
      "bake",
    );
  });

  test("baking an output from normalizeCanvasGeneratorOutput is idempotent", () => {
    const gen = generatorNode();
    const base = makeDocument({ nodes: [gen] });
    const program = 'emit.node({ id: "a", x: 10, y: 20 });';
    const result = executeCanvasGeneratorProgram(program, {
      sourceNodeId: "gen",
      timeMs: 0,
      frame: 0,
      fps: 30,
      durationMs: 0,
      seed: 5,
    });
    expect(result.ok).toBe(true);
    const baked = applyCanvasCommand(base, {
      type: "generator/bake",
      sourceNodeId: "gen",
      output: result.output,
    });
    expect(baked.nodes.map((node) => node.id)).toEqual(["gen", "gen:a"]);
    const frame = evaluateCanvasMotion(baked, 0);
    expect(
      frame.document.nodes.find((node) => node.id === "gen:a")?.extensions?.[
        CANVAS_MOTION_FRAME_EXTENSION_KEY
      ],
    ).toBeUndefined();
  });
});
