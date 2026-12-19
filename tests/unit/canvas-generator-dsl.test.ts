import { describe, expect, test } from "bun:test";
import {
  CANVAS_MOTION_DSL_LANGUAGE,
  CANVAS_MOTION_DSL_VERSION,
  CANVAS_MOTION_LIMITS,
  buildGeneratedCanvasId,
  createCanvasNode,
  createEmptyCanvasDocument,
  executeCanvasGeneratorProgram,
  normalizeCanvasGeneratorOutput,
  parseCanvasGeneratorProgram,
  runCanvasGeneratorNode,
  validateCanvasDocument,
  type CanvasGeneratorContext,
  type CanvasGeneratorExecutionOptions,
} from "../../packages/canvas/src/core.ts";

function context(
  overrides: Partial<CanvasGeneratorContext> = {},
): CanvasGeneratorContext {
  return {
    sourceNodeId: "gen",
    timeMs: 500,
    frame: 15,
    fps: 30,
    durationMs: 1000,
    seed: 7,
    ...overrides,
  };
}

function executeOrThrow(
  program: string,
  overrides: Partial<CanvasGeneratorContext> = {},
) {
  const result = executeCanvasGeneratorProgram(program, context(overrides));
  if (!result.ok) {
    throw new Error(
      result.diagnostics
        .map((item) => `${item.code}: ${item.message}`)
        .join("; "),
    );
  }
  return result;
}

function executeError(
  program: string,
  overrides: Partial<CanvasGeneratorContext> = {},
  options: CanvasGeneratorExecutionOptions = {},
): string {
  const result = executeCanvasGeneratorProgram(
    program,
    context(overrides),
    options,
  );
  expect(result.ok).toBe(false);
  return result.diagnostics
    .map((item) => `${item.code}: ${item.message}`)
    .join("\n");
}

describe("kveria-motion-dsl parser and interpreter", () => {
  test("exposes stable language constants and parses the supported syntax subset", () => {
    expect(CANVAS_MOTION_DSL_LANGUAGE).toBe("kveria-motion-dsl");
    expect(CANVAS_MOTION_DSL_VERSION).toBe(1);
    const program = `
      // comments and block comments are bounded syntax
      /* multi-line
         comment */
      let counter = 0;
      const limit = 3;
      let list = [1, 2, 3];
      let obj = { a: 1, "b": 2 };
      fn add(a, b) {
        if (a > b) {
          return a;
        } else if (a == b) {
          return 0;
        } else {
          return b;
        }
      }
      for (let i = 0; i < limit; i = i + 1) {
        if (i == 1) { continue; }
        counter += 1;
        list[i] = add(i, 1);
      }
      while (counter < 10) {
        counter = counter + 1;
        if (counter > 6) { break; }
      }
      obj.b += 1;
      let value = counter > 3 ? obj.a + obj["b"] : add(1, 2);
      let flag = !false && (true || false);
      emit.node({ x: 0, y: 0, data: { value: value, flag: flag, list: list } });
    `;
    const parsed = parseCanvasGeneratorProgram(program);
    expect(parsed.ok).toBe(true);
    expect(parsed.diagnostics).toEqual([]);
    const executed = executeOrThrow(program);
    const node = executed.output.nodes[0];
    expect(node?.data).toMatchObject({
      value: 4,
      text: "",
      flag: true,
      list: [1, 2, 2],
    });
  });

  test("reports structured syntax diagnostics for malformed programs", () => {
    const check = (program: string, code: string): void => {
      const result = parseCanvasGeneratorProgram(program);
      expect(result.ok).toBe(false);
      expect(result.diagnostics[0]?.code).toBe(code);
      expect(result.diagnostics[0]?.line).toBeGreaterThanOrEqual(1);
      expect(result.diagnostics[0]?.column).toBeGreaterThanOrEqual(1);
    };
    check("let x = 'unterminated;", "UNTERMINATED_STRING");
    check("/* unterminated", "UNTERMINATED_COMMENT");
    check("let x = 1e;", "INVALID_NUMBER");
    check("let x = 1abc;", "INVALID_NUMBER");
    check("let x = ;", "UNEXPECTED_TOKEN");
    check("const x;", "UNEXPECTED_TOKEN");
    check("fn f(a, a) { return a; }", "DUPLICATE_PARAMETER");
    check("let PI = 1;", "RESERVED_IDENTIFIER");
    check("let emit = 1;", "RESERVED_IDENTIFIER");
    check("let x = { __proto__: 1 };", "FORBIDDEN_KEY");
    check("let x = 1; let y = x.__proto__;", "FORBIDDEN_KEY");
    check("let x = 1; let y = x.constructor;", "FORBIDDEN_KEY");
    check("let x = @;", "UNEXPECTED_CHARACTER");
    check("let x = 1 let y = 2;", "UNEXPECTED_TOKEN");
    check(
      `let x = ${"(".repeat(CANVAS_MOTION_LIMITS.maxDepth + 2)}1${")".repeat(CANVAS_MOTION_LIMITS.maxDepth + 2)};`,
      "LIMIT_EXCEEDED",
    );
    check(
      "a".repeat(CANVAS_MOTION_LIMITS.maxProgramChars + 1),
      "LIMIT_EXCEEDED",
    );
    const badSource = parseCanvasGeneratorProgram(123 as unknown as string);
    expect(badSource.ok).toBe(false);
    expect(badSource.diagnostics[0]?.code).toBe("INVALID_PROGRAM");
  });

  test("evaluates pure builtins deterministically with seeded PRNG and colors", () => {
    const program = `
      let values = {
        abs: abs(-5),
        min: min(3, 1, 2),
        max: max(3, 1, 2),
        floor: floor(2.9),
        ceil: ceil(2.1),
        round: round(2.5),
        sqrt: sqrt(9),
        pow: pow(2, 3),
        sin: sin(0),
        cos: cos(0),
        tan: tan(0),
        asin: asin(0),
        acos: acos(1),
        atan: atan(1),
        atan2: atan2(0, 1),
        hypot: hypot(3, 4),
        clamp: clamp(10, 0, 5),
        lerp: lerp(0, 10, 0.25),
        mapRange: mapRange(5, 0, 10, 0, 100),
        smoothstep: smoothstep(0, 1, 0.5),
        step: step(1, 2),
        sign: sign(-3),
        mod: mod(-1, 5),
        fract: fract(1.75),
        rgba: rgba(1, 2, 3, 0.5),
        hsl: hsl(120, 100, 50),
        hex: hex(255, 0, 16),
        hexNumeric: hex(16711680),
        toString: toString(42),
        lengthStr: length("abc"),
        lengthArr: length([1, 2, 3]),
        lengthObj: length({ a: 1, b: 2 }),
        started: false
      };
      values.started = true;
      emit.node({ x: 0, y: 0, data: values });
    `;
    const first = executeOrThrow(program);
    const second = executeOrThrow(program);
    expect(first.output).toEqual(second.output);
    expect(first.usage.steps).toBeGreaterThan(0);
    expect(first.usage.operations).toBeGreaterThan(0);
    expect(first.output.nodes[0]?.data).toMatchObject({
      abs: 5,
      min: 1,
      max: 3,
      floor: 2,
      ceil: 3,
      round: 3,
      sqrt: 3,
      pow: 8,
      sin: 0,
      cos: 1,
      tan: 0,
      asin: 0,
      acos: 0,
      atan2: 0,
      hypot: 5,
      clamp: 5,
      lerp: 2.5,
      mapRange: 50,
      smoothstep: 0.5,
      step: 1,
      sign: -1,
      mod: 4,
      fract: 0.75,
      rgba: "rgba(1, 2, 3, 0.5)",
      hsl: "#00ff00",
      hex: "#ff0010",
      hexNumeric: "#ff0000",
      toString: "42",
      lengthStr: 3,
      lengthArr: 3,
      lengthObj: 2,
      started: true,
    });

    const randomProgram = `
      emit.node({
        x: 0,
        y: 0,
        data: {
          r1: random(),
          r2: random(),
          seeded: randomSeed(9, 2),
          noise: noise1(1.25)
        }
      });
    `;
    const randomA = executeOrThrow(randomProgram, { seed: 11 });
    const randomB = executeOrThrow(randomProgram, { seed: 11 });
    const randomC = executeOrThrow(randomProgram, { seed: 12 });
    expect(randomA.output).toEqual(randomB.output);
    expect(randomA.output.nodes[0]?.data.r1).not.toBe(
      randomC.output.nodes[0]?.data.r1,
    );
    expect(randomA.output.nodes[0]?.data.seeded).toBe(
      randomC.output.nodes[0]?.data.seeded,
    );
    const r1 = randomA.output.nodes[0]?.data.r1 as number;
    expect(r1).toBeGreaterThanOrEqual(0);
    expect(r1).toBeLessThan(1);
    const noise = randomA.output.nodes[0]?.data.noise as number;
    expect(noise).toBeGreaterThanOrEqual(0);
    expect(noise).toBeLessThanOrEqual(1);
  });

  test("supports functions, recursion, loops, arrays/objects and emits normalized default outputs", () => {
    const program = `
      fn fact(n) {
        if (n <= 1) { return 1; }
        return n * fact(n - 1);
      }
      let arr = [1, 2];
      arr[0] += 3;
      emit.node({ x: 10, y: 20 });
      emit.node({ x: 30, y: 40, title: "Hi", text: "Body", data: { fact: fact(5) } });
      emit.edge({ source: "n1", target: "n2" });
      emit.stroke({ points: [[0, 0], [5, 5]] });
      emit.track({
        targetKind: "node",
        target: "n1",
        property: "opacity",
        keyframes: [
          { timeMs: 0, value: 0 },
          { timeMs: 100, value: 1 }
        ]
      });
    `;
    const result = executeOrThrow(program);
    expect(result.output.nodes.map((item) => item.id)).toEqual([
      "gen:n1",
      "gen:n2",
    ]);
    expect(result.output.nodes[0]).toMatchObject({
      type: "note",
      typeVersion: 1,
      position: { x: 10, y: 20 },
      size: { width: 260, height: 168 },
      data: { text: "" },
    });
    expect(result.output.nodes[1]?.data).toEqual({
      fact: 120,
      title: "Hi",
      text: "Body",
    });
    expect(result.output.edges[0]).toMatchObject({
      id: "gen:e1",
      typeVersion: 1,
      source: "gen:n1",
      target: "gen:n2",
      type: "default",
    });
    expect(result.output.strokes[0]).toMatchObject({
      id: "gen:s1",
      layerId: "layer-default",
      tool: "pen",
      color: "#141820",
      width: 2,
      opacity: 1,
    });
    expect(result.output.tracks[0]).toMatchObject({
      id: "gen:t1",
      target: { kind: "node", id: "gen:n1" },
      property: "opacity",
    });
    expect(result.output.tracks[0]?.keyframes.map((item) => item.id)).toEqual([
      "gen:t1:k1",
      "gen:t1:k2",
    ]);
    expect(buildGeneratedCanvasId("gen", "n1")).toBe("gen:n1");
    const longId = buildGeneratedCanvasId("g".repeat(128), "l".repeat(128));
    expect(longId.length).toBeLessThanOrEqual(128);
    expect(longId).toMatch(/:gn[0-9a-f]{8}:/);

    const collisionProgram = `
      emit.node({ id: "n1", x: 0, y: 0 });
      emit.node({ x: 10, y: 10 });
    `;
    const collision = executeOrThrow(collisionProgram);
    expect(collision.output.nodes.map((item) => item.id)).toEqual([
      "gen:n1",
      "gen:n2",
    ]);
  });

  test("resolves edges and tracks against existing document node ids", () => {
    const program = `
      emit.node({ id: "a", x: 0, y: 0 });
      emit.edge({ source: "a", target: "existing" });
      emit.track({
        targetKind: "node",
        target: "existing",
        property: "fill",
        keyframes: [{ timeMs: 0, value: "#000000" }]
      });
    `;
    const result = executeOrThrow(program, { existingNodeIds: ["existing"] });
    expect(result.output.edges[0]).toMatchObject({
      source: "gen:a",
      target: "existing",
    });
    expect(result.output.tracks[0]?.target).toEqual({
      kind: "node",
      id: "existing",
    });
    const missing = executeError(
      'emit.node({ id: "a", x: 0, y: 0 }); emit.edge({ source: "a", target: "missing" });',
    );
    expect(missing).toContain("MISSING_REFERENCE");
  });

  test("rejects runtime errors, unsafe content, host access and forbidden keys", () => {
    expect(executeError("emit.node({ x: missing, y: 0 });")).toContain(
      "UNKNOWN_IDENTIFIER",
    );
    expect(executeError('eval("1");')).toContain("UNKNOWN_FUNCTION");
    expect(executeError("Math.abs(1);")).toContain("INVALID_CALL");
    expect(
      executeError("const x = 1; x = 2; emit.node({ x: 0, y: 0 });"),
    ).toContain("IMMUTABLE_BINDING");
    expect(executeError("let a = 1 / 0;")).toContain("DIVISION_BY_ZERO");
    expect(executeError("let a = sqrt(-1);")).toContain("INVALID_ARGUMENT");
    expect(executeError("let a = pow(10, 400);")).toContain("INVALID_ARGUMENT");
    expect(
      executeError(
        'let o = {}; o["__proto__"] = 1; emit.node({ x: 0, y: 0 });',
      ),
    ).toContain("FORBIDDEN_KEY");
    expect(
      executeError(
        'let o = {}; o["constructor"] = 1; emit.node({ x: 0, y: 0 });',
      ),
    ).toContain("FORBIDDEN_KEY");
    expect(
      executeError(
        "fn outer() { let secret = 1; fn inner() { return secret; } return inner(); } outer(); emit.node({ x: 0, y: 0 });",
      ),
    ).toContain("UNKNOWN_IDENTIFIER");
    expect(
      executeError(
        'emit.node({ x: 0, y: 0, text: "<script>alert(1)</script>" });',
      ),
    ).toContain("UNSAFE_CONTENT");
    expect(
      executeError(
        'emit.node({ x: 0, y: 0, style: { fill: "javascript:1" } });',
      ),
    ).toContain("INVALID_EMIT");
    expect(
      executeError("emit.node({ x: 0, y: 0, unknownField: 1 });"),
    ).toContain("does not accept field");
    expect(
      executeError(
        'emit.node({ x: 0, y: 0 }); emit.edge({ source: "n1", target: "n1", bad: 1 });',
      ),
    ).toContain("does not accept field");
    expect(executeError("emit.stroke({ points: [] });")).toContain(
      "INVALID_EMIT",
    );
    expect(
      executeError(
        'emit.track({ targetKind: "node", target: "missing", property: "opacity", keyframes: [{ timeMs: 0, value: 1 }] });',
      ),
    ).toContain("MISSING_REFERENCE");
    expect(
      executeError(
        'emit.node({ x: 0, y: 0 }); emit.track({ targetKind: "node", target: "n1", property: "opacity", keyframes: [{ timeMs: 10, value: 1 }, { timeMs: 0, value: 0 }] });',
      ),
    ).toContain("strictly ascending");
    expect(
      executeError(
        'emit.node({ x: 0, y: 0 }); emit.track({ targetKind: "node", target: "n1", property: "opacity", keyframes: [{ timeMs: 0, value: 2 }] });',
      ),
    ).toContain("invalid");
    expect(
      executeError(
        'emit.node({ id: "same", x: 0, y: 0 }); emit.node({ id: "same", x: 1, y: 1 });',
      ),
    ).toContain("DUPLICATE_ID");
    expect(executeError("return 1;")).toContain("INVALID_RETURN");
    expect(executeError("break;")).toContain("INVALID_LOOP_CONTROL");
    expect(executeError("let x = unknownVar;")).toContain("UNKNOWN_IDENTIFIER");
  });

  test("enforces step, loop, depth and output limits with structured diagnostics", () => {
    expect(
      executeError(
        "let x = 0; while (x < 10) { x = x + 1; } emit.node({ x: 0, y: 0 });",
        {},
        { maxSteps: 5 },
      ),
    ).toContain("LIMIT_EXCEEDED");
    expect(
      executeError(
        "let x = 0; while (x < 100) { x = x + 1; } emit.node({ x: 0, y: 0 });",
        {},
        { maxLoopIterations: 3 },
      ),
    ).toContain("LIMIT_EXCEEDED");
    expect(
      executeError(
        "fn f(n) { if (n <= 0) { return 0; } return f(n - 1); } let x = f(10);",
        {},
        { maxDepth: 3 },
      ),
    ).toContain("LIMIT_EXCEEDED");
    const nodesLimit = executeError(
      `let i = 0; while (i < ${CANVAS_MOTION_LIMITS.maxOutputNodes + 1}) { emit.node({ x: i, y: 0 }); i = i + 1; }`,
    );
    expect(nodesLimit).toContain("LIMIT_EXCEEDED");
    const duplicateEdge = executeError(
      'emit.node({ id: "a", x: 0, y: 0 }); emit.edge({ id: "e", source: "a", target: "a" }); emit.edge({ id: "e", source: "a", target: "a" });',
    );
    expect(duplicateEdge).toContain("DUPLICATE_ID");
    const trackKeyframes = executeError(`
      emit.node({ id: "a", x: 0, y: 0 });
      let kfs = [];
      let i = 0;
      while (i < 256) {
        kfs = kfs; // keep loop bounded
        i = i + 1;
      }
      let frames = [];
      for (let j = 0; j < 256; j = j + 1) {
        frames[j] = { timeMs: j, value: j % 2 };
      }
      for (let t = 0; t < 9; t = t + 1) {
        emit.track({
          targetKind: "node",
          target: "a",
          property: "opacity",
          keyframes: frames
        });
      }
    `);
    expect(trackKeyframes).toContain("LIMIT_EXCEEDED");
  });
});

describe("Canvas generator output normalization and node runner", () => {
  test("normalizes raw/plugin output shapes, prefixes identifiers and rejects collisions", () => {
    const base = createEmptyCanvasDocument({ id: "normalize-doc" });
    const existing = createCanvasNode("note", { id: "existing" });
    const existingPrefixed = createCanvasNode("note", { id: "gen:existing" });
    const doc = validateCanvasDocument({
      ...base,
      nodes: [existing, existingPrefixed],
      timeline: {
        schemaVersion: 1,
        fps: 30,
        durationMs: 2000,
        tracks: [
          {
            id: "base-track",
            target: { kind: "node", id: "existing" },
            property: "opacity",
            keyframes: [{ id: "base-kf", timeMs: 0, value: 1 }],
          },
        ],
      },
    }).document!;
    const result = normalizeCanvasGeneratorOutput(
      {
        nodes: [
          {
            id: "local",
            x: 10,
            y: 20,
            width: 120,
            height: 80,
            title: "Box",
            text: "Text",
            data: { extra: [1, 2, { ok: true }] },
            style: { fill: "#112233", opacity: 0.5 },
          },
        ],
        edges: [
          {
            source: "local",
            target: "existing",
            targetPort: "in",
          },
        ],
        strokes: [
          {
            tool: "highlighter",
            points: [
              [0, 0, 0.5],
              [10, 20],
            ],
            color: "rgba(1, 2, 3, 0.5)",
            width: 8,
            opacity: 0.4,
          },
        ],
        tracks: [
          {
            id: "t1",
            targetKind: "node",
            target: "local",
            property: "rotation",
            keyframes: [
              { timeMs: 0, value: 0 },
              { timeMs: 1000, value: 90, easing: { type: "linear" } },
            ],
          },
        ],
      },
      { sourceNodeId: "gen", document: doc },
    );
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.output.nodes[0]).toMatchObject({
      id: "gen:local",
      position: { x: 10, y: 20 },
      size: { width: 120, height: 80 },
      data: { title: "Box", text: "Text", extra: [1, 2, { ok: true }] },
      style: { fill: "#112233", opacity: 0.5 },
    });
    expect(result.output.edges[0]).toMatchObject({
      id: "gen:e1",
      source: "gen:local",
      target: "existing",
      targetPort: "in",
    });
    expect(result.output.strokes[0]).toMatchObject({
      id: "gen:s1",
      layerId: "layer-default",
      tool: "highlighter",
      width: 8,
      opacity: 0.4,
    });
    expect(result.output.tracks[0]).toMatchObject({
      id: "gen:t1",
      target: { kind: "node", id: "gen:local" },
      property: "rotation",
    });
    expect(result.output.tracks[0]?.keyframes.map((item) => item.id)).toEqual([
      "gen:t1:k1",
      "gen:t1:k2",
    ]);

    const invalidCases: readonly [unknown, string][] = [
      [null, "must be an object"],
      [{ unknown: [] }, "not a supported generator output field"],
      [{ nodes: "bad" }, "must be an array"],
      [{ nodes: [{ x: 0, y: 0, extra: 1 }] }, "not a supported node field"],
      [{ nodes: [{ x: Number.NaN, y: 0 }] }, "finite coordinate"],
      [
        { nodes: [{ id: "existing", x: 0, y: 0 }] },
        "collides with an existing document id",
      ],
      [
        {
          nodes: [
            { id: "a", x: 0, y: 0 },
            { id: "a", x: 1, y: 1 },
          ],
        },
        "duplicate local id",
      ],
      [{ edges: [{ source: "nope", target: "nope" }] }, "MISSING_REFERENCE"],
      [{ nodes: [{ x: 0, y: 0, data: { bad: "<script>" } }] }, "HTML/scripts"],
      [
        {
          nodes: [{ x: 0, y: 0 }],
          edges: [{ source: "n1", target: "n1", sourcePort: "in" }],
        },
        "sourcePort",
      ],
      [
        {
          nodes: [{ id: "a", x: 0, y: 0 }],
          tracks: [
            {
              targetKind: "node",
              target: "a",
              property: "opacity",
              keyframes: [{ timeMs: 3000, value: 1 }],
            },
          ],
        },
        "timeMs",
      ],
      [
        {
          nodes: [{ id: "existing", x: 0, y: 0 }],
          tracks: [
            {
              targetKind: "node",
              target: "external",
              property: "opacity",
              keyframes: [{ timeMs: 0, value: 1 }],
            },
          ],
        },
        "MISSING_REFERENCE",
      ],
      [
        {
          nodes: [{ id: "a", x: 0, y: 0 }],
          tracks: [
            {
              targetKind: "node",
              target: "a",
              property: "opacity",
              keyframes: [{ timeMs: 0, value: 1 }],
            },
            {
              targetKind: "node",
              target: "a",
              property: "opacity",
              keyframes: [{ timeMs: 0, value: 1 }],
            },
          ],
        },
        "duplicates animation track",
      ],
      [
        {
          nodes: [{ id: "b", x: 0, y: 0 }],
          tracks: [
            {
              targetKind: "node",
              target: "existing",
              property: "opacity",
              keyframes: [{ timeMs: 0, value: 1 }],
            },
          ],
        },
        "duplicates animation track",
      ],
      [
        {
          nodes: [{ id: "a", x: 0, y: 0 }],
          tracks: [
            {
              targetKind: "node",
              target: "a",
              property: "opacity",
              keyframes: [
                {
                  timeMs: 0,
                  value: 1,
                  easing: { type: "linear", bezier: [0, 0, 1, 1] },
                },
              ],
            },
          ],
        },
        "easing",
      ],
    ];
    for (const [input, expected] of invalidCases) {
      const invalid = normalizeCanvasGeneratorOutput(input, {
        sourceNodeId: "gen",
        document: doc,
      });
      expect(invalid.ok).toBe(false);
      expect(invalid.output).toEqual({
        nodes: [],
        edges: [],
        strokes: [],
        tracks: [],
      });
      expect(
        invalid.errors
          .map((item) => `${item.code}: ${item.message}`)
          .join("\n"),
      ).toContain(expected);
    }

    const tooLargeNodes = Array.from({ length: 25 }, (_, index) => ({
      id: `n${index}`,
      x: 0,
      y: 0,
      text: "a".repeat(100_000),
    }));
    const tooLarge = normalizeCanvasGeneratorOutput(
      { nodes: tooLargeNodes },
      { sourceNodeId: "gen" },
    );
    expect(tooLarge.ok).toBe(false);
    expect(tooLarge.errors[0]?.code).toBe("LIMIT_EXCEEDED");
  });

  test("runs DSL/plugin generator nodes once and returns deterministic bake commands", () => {
    const dslNode = createCanvasNode("generator", {
      id: "gen",
      generator: {
        engine: "dsl",
        mode: "live",
        seed: 4,
        program:
          'emit.node({ id: "a", x: 10, y: 20 }); emit.edge({ id: "e", source: "a", target: "a" });',
      },
    });
    const pluginNode = createCanvasNode("generator", {
      id: "plugin",
      generator: {
        engine: "plugin",
        mode: "live",
        seed: 3,
        pluginId: "org.foo",
        nodeType: "org.foo.node",
        typeVersion: 1,
        config: {},
      },
    });
    const ordinaryNote = createCanvasNode("note", { id: "note" });
    const base = createEmptyCanvasDocument({ id: "run-doc" });
    const doc = validateCanvasDocument({
      ...base,
      nodes: [dslNode, pluginNode, ordinaryNote],
      timeline: {
        schemaVersion: 1,
        fps: 10,
        durationMs: 1000,
        tracks: [],
      },
    }).document!;

    const dslRun = runCanvasGeneratorNode(doc, "gen", { timeMs: 250 });
    expect(dslRun.ok).toBe(true);
    expect(dslRun.command).toMatchObject({
      type: "generator/bake",
      sourceNodeId: "gen",
      provenance: { engine: "dsl", seed: 4, timeMs: 250, frame: 2 },
    });
    expect(dslRun.execution.timeMs).toBe(250);
    expect(dslRun.execution.frame).toBe(2);
    expect(dslRun.execution.usage.steps).toBeGreaterThan(0);
    const command = dslRun.command;
    if (command === undefined || command.type !== "generator/bake") {
      throw new Error("Expected bake command");
    }
    expect(command.output.nodes[0]).toMatchObject({
      id: "gen:a",
      position: { x: 10, y: 20 },
    });

    const pluginMissing = runCanvasGeneratorNode(doc, "plugin", {
      timeMs: 100,
    });
    expect(pluginMissing.ok).toBe(false);
    expect(pluginMissing.command).toBeUndefined();
    expect(pluginMissing.execution.diagnostics[0]?.code).toBe(
      "PLUGIN_OUTPUT_MISSING",
    );

    const pluginRun = runCanvasGeneratorNode(doc, "plugin", {
      timeMs: 9000,
      pluginOutput: {
        nodes: [{ id: "p", x: 1, y: 2, width: 10, height: 10 }],
      },
    });
    expect(pluginRun.ok).toBe(true);
    expect(pluginRun.execution.timeMs).toBe(1000);
    expect(pluginRun.execution.frame).toBe(10);
    expect(pluginRun.command).toMatchObject({
      type: "generator/bake",
      sourceNodeId: "plugin",
      provenance: { engine: "plugin", seed: 3, timeMs: 1000, frame: 10 },
    });

    expect(runCanvasGeneratorNode(doc, "missing").ok).toBe(false);
    expect(
      runCanvasGeneratorNode(doc, "missing").execution.diagnostics[0]?.code,
    ).toBe("MISSING_REFERENCE");
    expect(runCanvasGeneratorNode(doc, "note").ok).toBe(false);
    expect(
      runCanvasGeneratorNode(doc, "note").execution.diagnostics[0]?.code,
    ).toBe("INVALID_NODE");
  });
});
