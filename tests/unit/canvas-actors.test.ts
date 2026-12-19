import { describe, expect, test } from "bun:test";
import {
  CANVAS_ACTOR_EXTENSION_KEY,
  CANVAS_ACTOR_LIMITS,
  CANVAS_ACTOR_WORLD_EXTENSION_KEY,
  CANVAS_BEHAVIOR_DSL_LANGUAGE,
  CANVAS_MOTION_FRAME_EXTENSION_KEY,
  CANVAS_SANDBOX_CHANNEL,
  CanvasActorWorld,
  CanvasCommandHistory,
  CanvasDocumentError,
  CanvasSandboxBridge,
  applyCanvasCommand,
  createCanvasActorConfig,
  createCanvasActorControl,
  createCanvasActorDslBehavior,
  createCanvasActorPluginBehavior,
  createCanvasActorWorldConfig,
  createCanvasEdge,
  createCanvasNode,
  createCanvasTimeline,
  createEmptyCanvasDocument,
  createCanvasActorWorld,
  createCanvasFrameEvaluator,
  hasCanvasActorConfiguration,
  exportCanvasDocument,
  exportCanvasDocumentSync,
  executeCanvasBehaviorProgram,
  normalizeCanvasActorAction,
  normalizeCanvasBehaviorResult,
  parseCanvasBehaviorProgram,
  parseCanvasDocument,
  serializeCanvasDocument,
  validateCanvasActorAction,
  validateCanvasActorConfig,
  validateCanvasActorWorldConfig,
  validateCanvasDocument,
  type CanvasActorAction,
  type CanvasBehaviorContext,
  type CanvasBehaviorSelfSnapshot,
  type CanvasDocument,
  type CanvasSandboxFrameTarget,
  type CanvasSandboxBridgePolicy,
  type CanvasSandboxCapability,
} from "../../packages/canvas/src/core.ts";

function selfSnapshot(
  overrides: Partial<CanvasBehaviorSelfSnapshot> = {},
): CanvasBehaviorSelfSnapshot {
  return {
    id: "actor-1",
    type: "note",
    typeVersion: 1,
    x: 10,
    y: 20,
    width: 120,
    height: 80,
    data: { title: "Actor" },
    state: { count: 0 },
    tags: ["hero"],
    ...overrides,
  };
}

function behaviorContext(
  overrides: Partial<CanvasBehaviorContext> = {},
): CanvasBehaviorContext {
  const state = overrides.state ?? { count: 0 };
  const self = overrides.self ?? selfSnapshot({ state });
  return {
    sourceNodeId: "actor-1",
    self,
    state,
    world: { score: 0, light: false },
    events: [],
    timeMs: 100,
    frame: 3,
    fps: 30,
    durationMs: 1000,
    dtMs: 100,
    seed: 7,
    ...overrides,
  };
}

function makeDocument(config: {
  readonly nodes: readonly ReturnType<typeof createCanvasNode>[];
  readonly edges?: ReturnType<typeof createCanvasEdge>[];
  readonly world?: unknown;
  readonly timeline?: ReturnType<typeof createCanvasTimeline>;
}): CanvasDocument {
  const base = createEmptyCanvasDocument({ id: "actor-doc" });
  const result = validateCanvasDocument({
    ...base,
    nodes: config.nodes,
    edges: config.edges ?? [],
    ...(config.timeline !== undefined ? { timeline: config.timeline } : {}),
    ...(config.world !== undefined
      ? {
          extensions: {
            [CANVAS_ACTOR_WORLD_EXTENSION_KEY]: config.world,
          },
        }
      : {}),
  });
  if (!result.valid || result.document === null) {
    throw new Error(result.errors.join("\n"));
  }
  return result.document;
}

function withActor(
  node: ReturnType<typeof createCanvasNode>,
  actor: unknown,
): ReturnType<typeof createCanvasNode> {
  return {
    ...node,
    extensions: { [CANVAS_ACTOR_EXTENSION_KEY]: actor },
  } as ReturnType<typeof createCanvasNode>;
}

function makeSandboxHarness(
  handlers: {
    readonly dispatchAction?: (action: CanvasActorAction) => unknown;
  },
  capabilities: readonly CanvasSandboxCapability[] = ["action.dispatch"],
) {
  const posted: Record<string, unknown>[] = [];
  const frame: CanvasSandboxFrameTarget = {
    postMessage(message: unknown) {
      posted.push(message as Record<string, unknown>);
    },
  };
  const bridge = new CanvasSandboxBridge({
    frame,
    policy: {
      nodeId: "node-1",
      capabilities: [...capabilities],
      timeoutMs: 50,
    } satisfies CanvasSandboxBridgePolicy,
    handlers: {
      ...(handlers.dispatchAction !== undefined
        ? { dispatchAction: handlers.dispatchAction }
        : {}),
    },
  });
  const session = bridge.getSessionId();
  const send = (data: Record<string, unknown>) =>
    bridge.handleMessage({
      data: {
        channel: CANVAS_SANDBOX_CHANNEL,
        session,
        ...data,
      },
      origin: "null",
      source: frame,
    });
  const waitResponse = async (id: string): Promise<Record<string, unknown>> => {
    const deadline = Date.now() + 500;
    while (Date.now() < deadline) {
      const found = posted.find(
        (item) => item.kind === "response" && item.id === id,
      );
      if (found !== undefined) {
        return found;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`Timed out waiting for response ${id}`);
  };
  return { bridge, posted, send, waitResponse };
}

describe("Canvas actor extension contracts and validation", () => {
  test("exposes actor limits and preserves documents without actor extensions", () => {
    expect(CANVAS_ACTOR_LIMITS.maxControlsPerNode).toBe(32);
    expect(CANVAS_ACTOR_LIMITS.maxBehaviorProgramChars).toBe(32768);
    expect(CANVAS_ACTOR_LIMITS.maxStateBytes).toBe(64 * 1024);
    expect(CANVAS_ACTOR_LIMITS.maxWorldBytes).toBe(256 * 1024);
    expect(CANVAS_ACTOR_LIMITS.maxEventPayloadBytes).toBe(16 * 1024);
    expect(CANVAS_ACTOR_LIMITS.maxActionLogEntries).toBe(1024);
    expect(CANVAS_ACTOR_LIMITS.maxSimulationTicks).toBe(18000);
    const base = createEmptyCanvasDocument({ id: "plain-doc" });
    const validated = validateCanvasDocument(base);
    expect(validated.valid).toBe(true);
    expect(validated.document).toEqual(base);
  });

  test("validates and preserves world/actor configs, unknown fields and references", () => {
    const actor = withActor(
      createCanvasNode("note", { id: "n1", title: "Actor" }),
      {
        schemaVersion: 1,
        enabled: true,
        tags: ["hero", "unit"],
        state: { count: 0, nested: { ok: true, list: [1, 2] } },
        lifecycle: { spawnAtMs: 100, despawnAtMs: 900 },
        behavior: {
          engine: "dsl",
          language: CANVAS_BEHAVIOR_DSL_LANGUAGE,
          program: "state.count = state.count + 1;",
          seed: 3,
          customBehaviorField: { kept: true },
        },
        controls: [
          {
            id: "btn-toggle",
            label: "Toggle target",
            kind: "toggle",
            action: { type: "node.toggle", target: "n1" },
            stateVariable: "light",
            customControlField: "kept",
          },
        ],
        customActorField: { kept: "yes" },
      },
    );
    const target = createCanvasNode("note", { id: "n2", title: "Target" });
    const group = createCanvasNode("group", { id: "g1", title: "Group" });
    const generator = createCanvasNode("generator", {
      id: "gen1",
      generator: { program: "let x = 1;" },
    });
    const doc = makeDocument({
      nodes: [actor, target, group, generator],
      world: {
        schemaVersion: 1,
        tickRate: 20,
        variables: { score: 0, light: false, nested: { a: [1, 2] } },
        maxActionsPerTick: 16,
        maxEventsPerTick: 12,
        customWorldField: "kept",
      },
    });
    const actorConfig = doc.nodes[0]?.extensions?.[
      CANVAS_ACTOR_EXTENSION_KEY
    ] as Record<string, unknown> | undefined;
    expect(actorConfig).toMatchObject({
      schemaVersion: 1,
      enabled: true,
      customActorField: { kept: "yes" },
    });
    expect(
      (actorConfig?.behavior as Record<string, unknown>).customBehaviorField,
    ).toEqual({ kept: true });
    expect(
      (actorConfig?.controls as Record<string, unknown>[])[0],
    ).toMatchObject({ customControlField: "kept" });
    const worldConfig = doc.extensions?.[
      CANVAS_ACTOR_WORLD_EXTENSION_KEY
    ] as Record<string, unknown>;
    expect(worldConfig).toMatchObject({
      tickRate: 20,
      customWorldField: "kept",
    });
    const roundTrip = parseCanvasDocument(serializeCanvasDocument(doc));
    expect(roundTrip.valid).toBe(true);
    expect(roundTrip.document).toEqual(doc);
  });

  test("rejects invalid world and actor configs with bounds and reference checks", () => {
    const base = createEmptyCanvasDocument({ id: "invalid-actor" });
    const target = createCanvasNode("note", { id: "n2" });
    const invalidWorlds: unknown[] = [
      null,
      { schemaVersion: 2 },
      { schemaVersion: 1, tickRate: 0 },
      { schemaVersion: 1, tickRate: 61 },
      { schemaVersion: 1, tickRate: 1.5 },
      { schemaVersion: 1, variables: { "bad-key": 1 } },
      { schemaVersion: 1, variables: { constructor: 1 } },
      { schemaVersion: 1, maxActionsPerTick: 129 },
      { schemaVersion: 1, maxEventsPerTick: 0 },
      { schemaVersion: 1, variables: { huge: "x".repeat(300 * 1024) } },
    ];
    for (const world of invalidWorlds) {
      const result = validateCanvasDocument({
        ...base,
        nodes: [target],
        extensions: { [CANVAS_ACTOR_WORLD_EXTENSION_KEY]: world },
      });
      expect(result.valid).toBe(false);
    }

    const node = withActor(createCanvasNode("note", { id: "n1" }), {
      schemaVersion: 1,
      controls: [
        {
          id: "ctrl",
          label: "Bad ref",
          action: { type: "node.hide", target: "missing" },
        },
      ],
    });
    const missingRef = validateCanvasDocument({
      ...base,
      nodes: [node, target],
    });
    expect(missingRef.valid).toBe(false);
    expect(missingRef.errors.join("\n")).toContain('missing node "missing"');

    const groupRef = validateCanvasDocument({
      ...base,
      nodes: [
        withActor(createCanvasNode("note", { id: "n1" }), {
          schemaVersion: 1,
          controls: [
            {
              id: "ctrl",
              label: "Group",
              action: { type: "group.collapse", target: "n2" },
            },
          ],
        }),
        target,
      ],
    });
    expect(groupRef.valid).toBe(false);
    expect(groupRef.errors.join("\n")).toContain("not a group node");

    const badActors: unknown[] = [
      null,
      { schemaVersion: 2 },
      { schemaVersion: 1, enabled: "yes" },
      { schemaVersion: 1, tags: ["bad tag"] },
      { schemaVersion: 1, tags: Array.from({ length: 17 }, (_, i) => `t${i}`) },
      {
        schemaVersion: 1,
        state: JSON.parse('{"__proto__":{"polluted":true}}') as unknown,
      },
      { schemaVersion: 1, state: { bad: "x".repeat(70 * 1024) } },
      { schemaVersion: 1, lifecycle: { spawnAtMs: 500, despawnAtMs: 500 } },
      { schemaVersion: 1, lifecycle: { spawnAtMs: -1 } },
      {
        schemaVersion: 1,
        behavior: { engine: "dsl", language: "wrong", program: "" },
      },
      {
        schemaVersion: 1,
        behavior: {
          engine: "dsl",
          program: "x".repeat(CANVAS_ACTOR_LIMITS.maxBehaviorProgramChars + 1),
        },
      },
      { schemaVersion: 1, behavior: { engine: "plugin", pluginId: "p" } },
      { schemaVersion: 1, behavior: { engine: "bad" } },
      {
        schemaVersion: 1,
        controls: [
          {
            id: "dup",
            label: "A",
            action: { type: "node.hide", target: "n1" },
          },
          {
            id: "dup",
            label: "B",
            action: { type: "node.show", target: "n1" },
          },
        ],
      },
      {
        schemaVersion: 1,
        controls: [
          {
            id: "bad label",
            label: "<script>alert(1)</script>",
            action: { type: "node.hide", target: "n1" },
          },
        ],
      },
      {
        schemaVersion: 1,
        controls: [
          {
            id: "c1",
            label: "Bad action",
            action: {
              type: "node.setProperty",
              target: "n1",
              property: "opacity",
              value: 2,
            },
          },
        ],
      },
    ];
    for (const actor of badActors) {
      const result = validateCanvasActorConfig(actor, {
        nodeIds: ["n1", "n2"],
      });
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    }
    const goodWorld = validateCanvasActorWorldConfig({
      schemaVersion: 1,
      tickRate: 30,
      variables: { score: 1 },
    });
    expect(goodWorld.valid).toBe(true);
    expect(
      validateCanvasActorWorldConfig({ schemaVersion: 1, tickRate: 30 }).valid,
    ).toBe(true);
  });

  test("validates all closed declarative actions, bounds, sequences and references", () => {
    const options = {
      nodeIds: ["n1", "n2"],
      groupIds: ["g1"],
      generatorIds: ["gen1"],
    };
    const validActions: CanvasActorAction[] = [
      { type: "node.show", target: "self" },
      { type: "node.hide", target: "n2" },
      { type: "node.toggle", target: "n1" },
      {
        type: "node.setProperty",
        target: "n2",
        property: "position.x",
        value: 42,
      },
      {
        type: "node.setProperty",
        target: "n2",
        property: "fill",
        value: "#112233",
      },
      {
        type: "node.setProperty",
        target: "n2",
        property: "visible",
        value: false,
      },
      {
        type: "node.setData",
        target: "n2",
        patch: { title: "Patch", meta: { ok: true } },
      },
      { type: "node.clearOverride", target: "n2" },
      { type: "group.expand", target: "g1" },
      { type: "group.collapse", target: "g1" },
      { type: "group.toggle", target: "self" },
      { type: "timeline.play" },
      { type: "timeline.pause" },
      { type: "timeline.toggle" },
      { type: "timeline.seek", timeMs: 500 },
      { type: "timeline.gotoFrame", frame: 15 },
      { type: "world.set", name: "score", value: 3 },
      { type: "world.set", name: "data", value: { nested: [1, true, null] } },
      { type: "world.toggle", name: "light" },
      { type: "world.increment", name: "score", delta: -2 },
      { type: "event.emit", name: "ping", payload: { at: 1 } },
      { type: "generator.rerun", target: "gen1" },
      { type: "camera.focus", target: "n2", zoom: 2, durationMs: 250 },
      {
        type: "sequence",
        actions: [
          { type: "node.show", target: "n1" },
          {
            type: "sequence",
            actions: [{ type: "world.toggle", name: "light" }],
          },
        ],
      },
    ];
    for (const action of validActions) {
      const result = validateCanvasActorAction(action, options);
      expect(result.valid).toBe(true);
      expect(result.action).toEqual(action);
    }
    expect(
      normalizeCanvasActorAction(
        { type: "node.hide", target: "self" },
        options,
      ),
    ).toEqual({ type: "node.hide", target: "self" });

    const invalidActions: unknown[] = [
      null,
      { type: "node.hide" },
      { type: "node.hide", target: "missing" },
      { type: "node.hide", target: "n1", extra: true },
      {
        type: "node.setProperty",
        target: "n1",
        property: "strokeWidth",
        value: 2,
      },
      { type: "node.setProperty", target: "n1", property: "opacity", value: 2 },
      {
        type: "node.setProperty",
        target: "n1",
        property: "fill",
        value: "javascript:alert(1)",
      },
      { type: "node.setData", target: "n1", patch: [] },
      {
        type: "node.setData",
        target: "n1",
        patch: JSON.parse('{"__proto__":{"x":1}}') as unknown,
      },
      { type: "group.toggle", target: "n2" },
      { type: "timeline.seek", timeMs: -1 },
      {
        type: "timeline.seek",
        timeMs: CANVAS_ACTOR_LIMITS.maxTimelineSeekMs + 1,
      },
      { type: "timeline.gotoFrame", frame: 1.5 },
      { type: "world.set", name: "__proto__", value: 1 },
      { type: "world.set", name: "bad-name", value: 1 },
      { type: "world.set", name: "score" },
      { type: "world.increment", name: "score", delta: Number.NaN },
      { type: "event.emit", name: "bad name" },
      { type: "event.emit", name: "huge", payload: "x".repeat(17 * 1024) },
      { type: "generator.rerun", target: "n1" },
      { type: "camera.focus", target: "n1", zoom: 9 },
      { type: "camera.focus", target: "n1", durationMs: -5 },
      { type: "bogus" },
      {
        type: "sequence",
        actions: Array.from({ length: 17 }, () => ({
          type: "world.toggle",
          name: "light",
        })),
      },
      {
        type: "sequence",
        actions: [
          {
            type: "sequence",
            actions: [
              {
                type: "sequence",
                actions: [
                  {
                    type: "sequence",
                    actions: [
                      {
                        type: "sequence",
                        actions: [{ type: "world.toggle", name: "light" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ];
    for (const action of invalidActions) {
      const result = validateCanvasActorAction(action, options);
      expect(result.valid).toBe(false);
      expect(result.action).toBeNull();
      expect(result.errors.length).toBeGreaterThan(0);
    }
    expect(() =>
      normalizeCanvasActorAction(
        { type: "node.hide", target: "missing" },
        options,
      ),
    ).toThrow(CanvasDocumentError);
    expect(
      validateCanvasActorAction(
        { type: "node.hide", target: "self" },
        { ...options, allowSelf: false },
      ).valid,
    ).toBe(false);
  });
});

describe("kveria-behavior-dsl v1", () => {
  test("parses programs with structured actor diagnostics and bounds", () => {
    expect(
      parseCanvasBehaviorProgram("state.count = state.count + 1;"),
    ).toEqual({
      ok: true,
      diagnostics: [],
    });
    const bad = parseCanvasBehaviorProgram("let x = ;");
    expect(bad.ok).toBe(false);
    expect(bad.diagnostics[0]?.code).toBe("ACTOR_SYNTAX_ERROR");
    expect(bad.diagnostics[0]?.line).toBeGreaterThanOrEqual(1);
    expect(parseCanvasBehaviorProgram("let __proto__ = 1;").ok).toBe(false);
    const tooLong = parseCanvasBehaviorProgram(
      "a".repeat(CANVAS_ACTOR_LIMITS.maxBehaviorProgramChars + 1),
    );
    expect(tooLong.ok).toBe(false);
    expect(tooLong.diagnostics[0]?.code).toBe("ACTOR_LIMIT_EXCEEDED");
    expect(parseCanvasBehaviorProgram("let self = 1;").ok).toBe(false);
    expect(parseCanvasBehaviorProgram("let world = 1;").ok).toBe(false);
  });

  test("executes deterministic state mutation, read-only snapshots, actions and events", () => {
    const program = `
      state.count = state.count + 1;
      state.nested = { last: self.id, worldScore: world.score, eventCount: length(events) };
      if (self.tags.length > 0) {
        emit.action({ type: "node.setProperty", target: "self", property: "opacity", value: 0.5 });
        emit.action({ type: "world.increment", name: "score", delta: 2 });
      }
      emit.event("tick", { count: state.count, r: random(), noise: noise1(frame, seed) });
    `;
    const context = behaviorContext({
      events: [{ name: "init", payload: { ok: true }, sourceNodeId: "n0" }],
    });
    const result = executeCanvasBehaviorProgram(program, context);
    expect(result.ok).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(result.state).toEqual({
      count: 1,
      nested: { last: "actor-1", worldScore: 0, eventCount: 1 },
    });
    expect(result.actions).toEqual([
      {
        type: "node.setProperty",
        target: "self",
        property: "opacity",
        value: 0.5,
      },
      { type: "world.increment", name: "score", delta: 2 },
    ]);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]?.name).toBe("tick");
    expect(result.events[0]?.payload).toMatchObject({ count: 1 });
    expect(result.usage.steps).toBeGreaterThan(0);
    const repeat = executeCanvasBehaviorProgram(program, context);
    expect(repeat.state).toEqual(result.state);
    expect(repeat.events).toEqual(result.events);
    expect(repeat.actions).toEqual(result.actions);
  });

  test("enforces read-only snapshots, action validation, state bounds and limits", () => {
    const mutations = [
      "self.x = 1;",
      "self.data.x = 1;",
      "world.score = 1;",
      'events[0] = { name: "x" };',
      "state = { count: 1 };",
    ];
    for (const program of mutations) {
      const result = executeCanvasBehaviorProgram(
        program,
        behaviorContext({
          events: [{ name: "init" }],
        }),
      );
      expect(result.ok).toBe(false);
      expect(result.state).toEqual({ count: 0 });
      expect(result.diagnostics[0]?.code).toBe("ACTOR_RUNTIME_ERROR");
    }
    const invalidAction = executeCanvasBehaviorProgram(
      'state.count = 5; emit.action({ type: "node.hide", target: "missing" });',
      behaviorContext(),
      { actionValidationOptions: { nodeIds: ["actor-1"] } },
    );
    expect(invalidAction.ok).toBe(false);
    expect(invalidAction.state).toEqual({ count: 0 });
    expect(invalidAction.actions).toEqual([]);
    expect(invalidAction.diagnostics[0]?.code).toBe("ACTOR_INVALID_ACTION");

    const invalidEvent = executeCanvasBehaviorProgram(
      'emit.event("bad name", 1);',
      behaviorContext(),
    );
    expect(invalidEvent.ok).toBe(false);
    expect(invalidEvent.diagnostics[0]?.code).toBe("ACTOR_INVALID_EVENT");

    const oversizedState = executeCanvasBehaviorProgram(
      'state.blob = toString("x"); state.blob = state.blob + state.blob; let i = 0; while (i < 25) { state.blob = state.blob + state.blob; i = i + 1; }',
      behaviorContext(),
    );
    // String limit triggers before state bytes limit.
    expect(oversizedState.ok).toBe(false);
    expect(oversizedState.state).toEqual({ count: 0 });

    const stateBytes = executeCanvasBehaviorProgram(
      `let s = ""; for (let i = 0; i < 60000; i = i + 1) { s = s + "x"; } state.blob = s;`,
      behaviorContext(),
      { maxSteps: 200000 },
    );
    expect(stateBytes.ok).toBe(false);
    expect(stateBytes.state).toEqual({ count: 0 });
    expect(stateBytes.diagnostics[0]?.code).toBe("ACTOR_LIMIT_EXCEEDED");

    const tooManySteps = executeCanvasBehaviorProgram(
      "let i = 0; while (i < 20) { i = i + 1; }",
      behaviorContext(),
      { maxSteps: 4 },
    );
    expect(tooManySteps.ok).toBe(false);
    expect(tooManySteps.diagnostics[0]?.code).toBe("ACTOR_LIMIT_EXCEEDED");
    const tooManyActions = executeCanvasBehaviorProgram(
      'for (let i = 0; i < 3; i = i + 1) { emit.action({ type: "world.toggle", name: "light" }); }',
      behaviorContext(),
      { maxActions: 2 },
    );
    expect(tooManyActions.ok).toBe(false);
    expect(tooManyActions.diagnostics[0]?.code).toBe("ACTOR_LIMIT_EXCEEDED");
    const readEval = executeCanvasBehaviorProgram(
      "let x = eval;",
      behaviorContext(),
    );
    expect(readEval.ok).toBe(false);
  });

  test("normalizes plugin behavior outputs with fail-closed validation", () => {
    const valid = normalizeCanvasBehaviorResult(
      {
        state: { count: 2 },
        action: { type: "node.show", target: "self" },
        actions: [{ type: "timeline.play" }],
        events: [{ name: "done", payload: { ok: true } }],
      },
      {
        sourceNodeId: "actor-1",
        previousState: { count: 0 },
        actionValidationOptions: { nodeIds: ["actor-1"] },
      },
    );
    expect(valid.ok).toBe(true);
    expect(valid.state).toEqual({ count: 2 });
    expect(valid.actions).toEqual([
      { type: "node.show", target: "self" },
      { type: "timeline.play" },
    ]);
    expect(valid.events).toEqual([
      { name: "done", payload: { ok: true }, sourceNodeId: "actor-1" },
    ]);

    const invalidCases: unknown[] = [
      null,
      { unknown: true },
      { state: [] },
      { state: { bad: "x".repeat(70 * 1024) } },
      { action: { type: "node.hide", target: "missing" } },
      { action: { type: "node.hide", target: "actor-1", extra: 1 } },
      { actions: "bad" },
      {
        actions: Array.from({ length: 65 }, () => ({ type: "timeline.play" })),
      },
      { events: [{ name: "bad name" }] },
      { events: [{ name: "ok", payload: "x".repeat(17 * 1024) }] },
      { events: [{ name: "ok", extra: true }] },
    ];
    for (const raw of invalidCases) {
      const result = normalizeCanvasBehaviorResult(raw, {
        sourceNodeId: "actor-1",
        previousState: { count: 9 },
        actionValidationOptions: { nodeIds: ["actor-1"] },
      });
      expect(result.ok).toBe(false);
      expect(result.state).toEqual({ count: 9 });
      expect(result.actions).toEqual([]);
      expect(result.events).toEqual([]);
      expect(result.diagnostics.length).toBeGreaterThan(0);
    }
  });
});

describe("deterministic CanvasActorWorld runtime", () => {
  const timeline = createCanvasTimeline({ fps: 10, durationMs: 1000 });

  function runtimeFixture(): CanvasDocument {
    const actorA = withActor(
      createCanvasNode("note", {
        id: "a",
        title: "A",
        style: { opacity: 1 },
      }),
      {
        schemaVersion: 1,
        state: { count: 0 },
        tags: ["hero"],
        behavior: createCanvasActorDslBehavior(`
          state.count = state.count + 1;
          emit.action({ type: "node.setProperty", target: "self", property: "position.x", value: state.count * 10 });
          emit.action({ type: "world.increment", name: "score", delta: 1 });
          emit.action({ type: "event.emit", name: "tick", payload: { from: "a", count: state.count, seen: events.length } });
        `),
      },
    );
    const actorB = withActor(
      createCanvasNode("note", { id: "b", title: "B" }),
      {
        schemaVersion: 1,
        state: { seen: [] as unknown },
        behavior: createCanvasActorDslBehavior(`
          emit.action({ type: "node.hide", target: "target" });
          emit.action({ type: "timeline.play" });
        `),
      },
    );
    const target = createCanvasNode("note", { id: "target" });
    const group = createCanvasNode("group", { id: "group-1" });
    const generator = createCanvasNode("generator", {
      id: "gen-1",
      generator: { program: "let x = 1;" },
    });
    const actorC = withActor(
      createCanvasNode("note", { id: "c", title: "C" }),
      {
        schemaVersion: 1,
        state: { seen: 0 },
        behavior: createCanvasActorDslBehavior(`
          state.seen = events.length;
          if (events.length > 0) {
            emit.action({ type: "camera.focus", target: "target", zoom: 2, durationMs: 200 });
            emit.action({ type: "generator.rerun", target: "gen-1" });
          }
        `),
      },
    );
    return makeDocument({
      nodes: [actorA, actorB, target, group, generator, actorC],
      timeline,
      world: {
        schemaVersion: 1,
        tickRate: 10,
        variables: { score: 0, light: false },
      },
    });
  }

  test("runs fixed ticks in sorted actor order with events next tick and effects queued", () => {
    const doc = runtimeFixture();
    const canonicalSnapshot = serializeCanvasDocument(doc);
    const world = createCanvasActorWorld(doc);
    expect(world.tickRate).toBe(10);
    expect(world.dtMs).toBe(100);
    expect(world.getStateSnapshot().initialized).toBe(false);

    const frame0 = world.evaluateFrame();
    expect(frame0.actorTick).toBe(0);
    expect(frame0.actorTimeMs).toBe(0);
    const snapshot0 = world.getStateSnapshot();
    expect(snapshot0.tick).toBe(0);
    expect(snapshot0.states.a).toEqual({ count: 1 });
    expect(snapshot0.states.b?.seen).toEqual([]);
    expect(snapshot0.states.c?.seen).toBe(0);
    expect(snapshot0.world.score).toBe(1);
    // Action order is actor id sorted: a's actions then b's actions.
    const effects0 = world.drainEffects();
    expect(effects0.map((effect) => effect.kind)).toEqual(["timeline"]);
    const nodeA0 = frame0.document.nodes.find((node) => node.id === "a");
    expect(nodeA0?.position.x).toBe(10);
    const target0 = frame0.document.nodes.find((node) => node.id === "target");
    expect(
      (
        target0?.extensions?.[CANVAS_MOTION_FRAME_EXTENSION_KEY] as Record<
          string,
          unknown
        >
      )?.hidden,
    ).toBe(true);
    expect(snapshot0.pendingEvents).toEqual([
      {
        name: "tick",
        payload: { from: "a", count: 1, seen: 0 },
        sourceNodeId: "a",
      },
    ]);

    const snapshot1 = world.step();
    expect(snapshot1.tick).toBe(1);
    expect(snapshot1.timeMs).toBe(100);
    expect(snapshot1.states.a).toEqual({ count: 2 });
    expect(snapshot1.states.c?.seen).toBe(1);
    expect(snapshot1.world.score).toBe(2);
    const effects1 = world.drainEffects();
    expect(effects1.map((effect) => effect.kind)).toEqual([
      "timeline",
      "camera",
      "generator.rerun",
    ]);
    const frame1 = world.evaluateFrame();
    const nodeA1 = frame1.document.nodes.find((node) => node.id === "a");
    expect(nodeA1?.position.x).toBe(20);
    expect(frame1.actorEffects).toEqual([]);
    expect(serializeCanvasDocument(doc)).toBe(canonicalSnapshot);
  });

  test("gates lifecycle/enabled actors, applies all runtime overrides and clears overrides", () => {
    const note = withActor(createCanvasNode("note", { id: "n1" }), {
      schemaVersion: 1,
      lifecycle: { spawnAtMs: 200, despawnAtMs: 500 },
      behavior: createCanvasActorDslBehavior(
        'emit.action({ type: "event.emit", name: "alive" });',
      ),
    });
    const disabled = withActor(createCanvasNode("note", { id: "disabled" }), {
      schemaVersion: 1,
      enabled: false,
      behavior: createCanvasActorDslBehavior(
        'emit.action({ type: "event.emit", name: "never" });',
      ),
    });
    const group = createCanvasNode("group", { id: "g1", title: "G" });
    const generator = createCanvasNode("generator", {
      id: "gen1",
      generator: { program: "let x = 1;" },
    });
    const doc = makeDocument({
      nodes: [note, disabled, group, generator],
      timeline: createCanvasTimeline({ fps: 10, durationMs: 1000 }),
      world: { schemaVersion: 1, tickRate: 10 },
    });
    const world = new CanvasActorWorld(doc);

    const hiddenAt0 = (timeMs: number) => {
      const frame = world.evaluateFrame();
      const n1 = frame.document.nodes.find((node) => node.id === "n1");
      const d = frame.document.nodes.find((node) => node.id === "disabled");
      return {
        timeMs,
        n1Hidden:
          (
            n1?.extensions?.[CANVAS_MOTION_FRAME_EXTENSION_KEY] as Record<
              string,
              unknown
            >
          )?.hidden === true,
        disabledHidden:
          (
            d?.extensions?.[CANVAS_MOTION_FRAME_EXTENSION_KEY] as Record<
              string,
              unknown
            >
          )?.hidden === true,
      };
    };
    expect(hiddenAt0(0)).toMatchObject({
      n1Hidden: true,
      disabledHidden: true,
    });
    expect(world.getStateSnapshot().pendingEvents).toEqual([]);
    world.advanceTo(100);
    expect(world.getStateSnapshot().pendingEvents).toEqual([]);
    world.advanceTo(200);
    expect(world.getStateSnapshot().pendingEvents).toEqual([
      { name: "alive", sourceNodeId: "n1" },
    ]);
    expect(hiddenAt0(200)).toMatchObject({ n1Hidden: false });
    world.advanceTo(500);
    const frame500 = world.evaluateFrame();
    const n1 = frame500.document.nodes.find((node) => node.id === "n1");
    expect(
      (
        n1?.extensions?.[CANVAS_MOTION_FRAME_EXTENSION_KEY] as Record<
          string,
          unknown
        >
      )?.hidden,
    ).toBe(true);

    const actions: CanvasActorAction[] = [
      { type: "node.show", target: "n1" },
      {
        type: "node.setProperty",
        target: "n1",
        property: "position.x",
        value: 44,
      },
      {
        type: "node.setProperty",
        target: "n1",
        property: "position.y",
        value: 55,
      },
      { type: "node.setProperty", target: "n1", property: "width", value: 200 },
      {
        type: "node.setProperty",
        target: "n1",
        property: "height",
        value: 150,
      },
      {
        type: "node.setProperty",
        target: "n1",
        property: "opacity",
        value: 0.4,
      },
      {
        type: "node.setProperty",
        target: "n1",
        property: "fill",
        value: "#010203",
      },
      {
        type: "node.setProperty",
        target: "n1",
        property: "stroke",
        value: "#040506",
      },
      {
        type: "node.setProperty",
        target: "n1",
        property: "textColor",
        value: "#070809",
      },
      {
        type: "node.setProperty",
        target: "n1",
        property: "fontSize",
        value: 22,
      },
      {
        type: "node.setProperty",
        target: "n1",
        property: "rotation",
        value: 45,
      },
      { type: "node.setProperty", target: "n1", property: "scale", value: 1.5 },
      {
        type: "node.setProperty",
        target: "n1",
        property: "visible",
        value: true,
      },
      {
        type: "node.setData",
        target: "n1",
        patch: { title: "Updated", nested: { a: 1 } },
      },
      { type: "node.setData", target: "n1", patch: { extra: true } },
      { type: "group.collapse", target: "g1" },
    ];
    // n1 is lifecycle-inactive at tick 5, so controls are gated.
    expect(
      world.dispatchAction(
        { type: "node.show", target: "n1" },
        { sourceNodeId: "n1" },
      ).error?.code,
    ).toBe("ACTOR_INACTIVE");
    world.advanceTo(300);
    for (const action of actions) {
      const result = world.dispatchAction(action, { sourceNodeId: "n1" });
      expect(result.ok).toBe(true);
    }
    const frame = world.evaluateFrame();
    const derived = frame.document.nodes.find((node) => node.id === "n1");
    expect(derived?.position).toEqual({ x: 44, y: 55 });
    expect(derived?.size).toEqual({ width: 200, height: 150 });
    expect(derived?.style).toMatchObject({
      opacity: 0.4,
      fill: "#010203",
      stroke: "#040506",
      textColor: "#070809",
      fontSize: 22,
    });
    expect(derived?.data).toMatchObject({
      title: "Updated",
      nested: { a: 1 },
      extra: true,
    });
    expect(
      derived?.extensions?.[CANVAS_MOTION_FRAME_EXTENSION_KEY],
    ).toMatchObject({
      rotation: 45,
      scale: 1.5,
    });
    const derivedGroup = frame.document.nodes.find((node) => node.id === "g1");
    expect(derivedGroup?.data.collapsed).toBe(true);

    const toggleGroup = world.dispatchAction(
      { type: "group.toggle", target: "g1" },
      { sourceNodeId: "n1" },
    );
    expect(toggleGroup.ok).toBe(true);
    expect(
      world.evaluateFrame().document.nodes.find((node) => node.id === "g1")
        ?.data.collapsed,
    ).toBe(false);
    const hide = world.dispatchAction(
      { type: "node.hide", target: "n1" },
      { sourceNodeId: "n1" },
    );
    expect(hide.ok).toBe(true);
    expect(
      (
        world.evaluateFrame().document.nodes.find((node) => node.id === "n1")
          ?.extensions?.[CANVAS_MOTION_FRAME_EXTENSION_KEY] as Record<
          string,
          unknown
        >
      ).hidden,
    ).toBe(true);
    const toggleVisible = world.dispatchAction(
      { type: "node.toggle", target: "n1" },
      { sourceNodeId: "n1" },
    );
    expect(toggleVisible.ok).toBe(true);
    const toggledFrame = world
      .evaluateFrame()
      .document.nodes.find((node) => node.id === "n1")?.extensions?.[
      CANVAS_MOTION_FRAME_EXTENSION_KEY
    ] as Record<string, unknown> | undefined;
    expect(toggledFrame?.hidden).not.toBe(true);
    const cleared = world.dispatchAction(
      { type: "node.clearOverride", target: "n1" },
      { sourceNodeId: "n1" },
    );
    expect(cleared.ok).toBe(true);
    expect(
      world.getStateSnapshot().overrides.find((o) => o.nodeId === "n1"),
    ).toBeUndefined();

    // Inactive controls are gated with a structured error.
    world.advanceTo(600);
    const inactive = world.dispatchAction(
      { type: "event.emit", name: "blocked" },
      { sourceNodeId: "n1" },
    );
    expect(inactive.ok).toBe(false);
    expect(inactive.error?.code).toBe("ACTOR_INACTIVE");
  });

  test("applies world actions, sequences atomic dispatch, self resolution and effects", () => {
    const segment = withActor(createCanvasNode("note", { id: "s1" }), {
      schemaVersion: 1,
      state: { count: 0 },
    });
    const doc = makeDocument({
      nodes: [segment],
      timeline: createCanvasTimeline({ fps: 10, durationMs: 1000 }),
      world: {
        schemaVersion: 1,
        tickRate: 10,
        variables: { score: 1, light: false },
      },
    });
    const world = createCanvasActorWorld(doc);
    expect(
      world.dispatchAction({ type: "world.set", name: "score", value: 5 }),
    ).toMatchObject({ ok: true, applied: true, appliedCount: 1 });
    expect(
      world.dispatchAction({
        type: "world.increment",
        name: "score",
        delta: 2,
      }),
    ).toMatchObject({ ok: true, appliedCount: 1 });
    expect(world.getStateSnapshot().world).toMatchObject({
      score: 7,
      light: false,
    });
    expect(
      world.dispatchAction({ type: "world.toggle", name: "light" }),
    ).toMatchObject({ ok: true });
    expect(world.getStateSnapshot().world.light).toBe(true);
    expect(
      world.dispatchAction({
        type: "world.increment",
        name: "light",
        delta: 1,
      }),
    ).toMatchObject({ ok: false });
    expect(world.getStateSnapshot().world.light).toBe(true);

    const selfResult = world.dispatchAction(
      {
        type: "node.setProperty",
        target: "self",
        property: "opacity",
        value: 0.25,
      },
      { sourceNodeId: "s1" },
    );
    expect(selfResult.ok).toBe(true);
    expect(world.evaluateFrame().document.nodes[0]?.style?.opacity).toBe(0.25);
    expect(
      world.dispatchAction({ type: "node.hide", target: "self" }).error?.code,
    ).toBe("ACTOR_INVALID_ACTION");

    const sequence = world.dispatchAction(
      {
        type: "sequence",
        actions: [
          { type: "world.set", name: "seq", value: "text" },
          { type: "world.increment", name: "seq", delta: 1 },
        ],
      },
      { source: "host" },
    );
    expect(sequence.ok).toBe(false);
    expect(sequence.applied).toBe(false);
    expect(sequence.appliedCount).toBe(0);
    expect(world.getStateSnapshot().world.seq).toBeUndefined();

    const atomic = world.dispatchAction(
      {
        type: "sequence",
        actions: [
          { type: "node.hide", target: "s1" },
          { type: "timeline.seek", timeMs: 500 },
          { type: "timeline.gotoFrame", frame: 5 },
          { type: "camera.focus", target: "s1", zoom: 2 },
          { type: "event.emit", name: "seq-done", payload: { ok: true } },
        ],
      },
      { source: "host" },
    );
    expect(atomic.ok).toBe(true);
    expect(atomic.appliedCount).toBe(5);
    expect(atomic.effects.map((effect) => effect.kind)).toEqual([
      "timeline",
      "timeline",
      "camera",
    ]);
    expect(world.drainEffects()).toEqual(atomic.effects);
    expect(world.drainEffects()).toEqual([]);
    expect(world.getStateSnapshot().pendingEvents).toEqual([
      { name: "seq-done", payload: { ok: true } },
    ]);
    const log = world.getStateSnapshot().actionLog;
    expect(log).toHaveLength(5);
    expect(log[log.length - 1]).toMatchObject({
      tick: 0,
      source: "host",
      action: { type: "sequence" },
    });

    // Action log capacity and per-tick action caps return structured limits.
    const cappedWorld = createCanvasActorWorld(
      makeDocument({
        nodes: [segment],
        timeline: createCanvasTimeline({ fps: 10, durationMs: 1000 }),
        world: { schemaVersion: 1, tickRate: 10, maxActionsPerTick: 2 },
      }),
    );
    const overCap = cappedWorld.dispatchAction({
      type: "sequence",
      actions: [
        { type: "world.toggle", name: "light" },
        { type: "world.toggle", name: "light" },
        { type: "world.toggle", name: "light" },
      ],
    });
    expect(overCap.ok).toBe(false);
    expect(overCap.error?.code).toBe("ACTOR_LIMIT_EXCEEDED");
    expect(cappedWorld.getStateSnapshot().world).toEqual({});
  });

  test("replays backward deterministically with logged external actions and resets cleanly", () => {
    const actor = withActor(createCanvasNode("note", { id: "n1" }), {
      schemaVersion: 1,
      state: { count: 0 },
      behavior: createCanvasActorDslBehavior(
        'state.count = state.count + 1; emit.action({ type: "world.increment", name: "score", delta: 1 });',
      ),
    });
    const doc = makeDocument({
      nodes: [actor],
      timeline: createCanvasTimeline({ fps: 10, durationMs: 1000 }),
      world: { schemaVersion: 1, tickRate: 10, variables: { score: 0 } },
    });
    const world = createCanvasActorWorld(doc);
    const at100 = world.advanceTo(100);
    const states100 = at100.states;
    const world100 = at100.world;

    const external = world.dispatchAction(
      { type: "world.set", name: "flag", value: true },
      { atTimeMs: 200, source: "test" },
    );
    expect(external.ok).toBe(true);
    world.dispatchAction(
      {
        type: "node.setProperty",
        target: "n1",
        property: "opacity",
        value: 0.3,
      },
      { atTimeMs: 300 },
    );
    const at300 = world.advanceTo(300);
    const snapshot300 = {
      states: at300.states,
      world: at300.world,
      overrides: at300.overrides,
    };
    const at500 = world.advanceTo(500);
    expect(at500.world.score).toBe(6);
    expect(at500.world.flag).toBe(true);

    const backward = world.advanceTo(100);
    expect(backward.states).toEqual(states100);
    expect(backward.world).toEqual(world100);
    expect(backward.overrides).toEqual([]);
    const forwardAgain = world.advanceTo(300);
    expect({
      states: forwardAgain.states,
      world: forwardAgain.world,
      overrides: forwardAgain.overrides,
    }).toEqual(snapshot300);

    world.reset();
    const reset = world.getStateSnapshot();
    expect(reset.tick).toBe(-1);
    expect(reset.initialized).toBe(false);
    expect(reset.actionLog).toEqual([]);
    expect(reset.states.n1).toEqual({ count: 0 });
    expect(reset.world).toEqual({ score: 0 });
    const fresh = world.advanceTo(100);
    expect(fresh.states).toEqual(states100);
    expect(fresh.world).toEqual(world100);
  });

  test("supports plugin behavior outputs, fail-closed diagnostics and deterministic frame copies", () => {
    const pluginActor = withActor(createCanvasNode("note", { id: "p1" }), {
      schemaVersion: 1,
      state: { count: 0 },
      behavior: createCanvasActorPluginBehavior({
        pluginId: "com.example.motion",
        nodeType: "behavior.counter",
        typeVersion: 1,
      }),
    });
    const missingActor = withActor(createCanvasNode("note", { id: "p2" }), {
      schemaVersion: 1,
      state: { alive: true },
      behavior: createCanvasActorPluginBehavior({
        pluginId: "com.example.motion",
        nodeType: "behavior.missing",
        typeVersion: 1,
      }),
    });
    const failingActor = withActor(createCanvasNode("note", { id: "f1" }), {
      schemaVersion: 1,
      state: { count: 0 },
      behavior: createCanvasActorDslBehavior(
        'state.count = state.count + 1; if (world.breakIt) { emit.action({ type: "node.hide", target: "missing" }); }',
      ),
    });
    const doc = makeDocument({
      nodes: [pluginActor, missingActor, failingActor],
      timeline: createCanvasTimeline({ fps: 10, durationMs: 1000 }),
      world: { schemaVersion: 1, tickRate: 10, variables: {} },
    });
    const world = createCanvasActorWorld(doc, {
      pluginBehaviorOutputs: {
        p1: {
          state: { count: 4 },
          action: { type: "node.show", target: "self" },
          actions: [{ type: "timeline.play" }],
          events: [{ name: "plugin-event", payload: { n: 4 } }],
        },
      },
    });
    const snap0 = world.advanceTo(0);
    expect(snap0.states.p1).toEqual({ count: 4 });
    expect(snap0.states.p2).toEqual({ alive: true });
    expect(snap0.states.f1).toEqual({ count: 1 });
    expect(snap0.pendingEvents).toEqual([
      { name: "plugin-event", payload: { n: 4 }, sourceNodeId: "p1" },
    ]);
    expect(
      snap0.diagnostics.some(
        (item) =>
          item.code === "ACTOR_PLUGIN_OUTPUT_MISSING" && item.nodeId === "p2",
      ),
    ).toBe(true);
    expect(world.drainEffects().map((effect) => effect.kind)).toEqual([
      "timeline",
    ]);

    world.dispatchAction({ type: "world.set", name: "breakIt", value: true });
    const snap1 = world.step();
    expect(snap1.states.f1).toEqual({ count: 1 });
    expect(
      snap1.diagnostics.some(
        (item) => item.code === "ACTOR_INVALID_ACTION" && item.nodeId === "f1",
      ),
    ).toBe(true);
    expect(snap1.pendingEvents).toEqual([
      { name: "plugin-event", payload: { n: 4 }, sourceNodeId: "p1" },
    ]);
  });

  test("bounds the external action log, fails closed on invalid plugin outputs and matches across worlds", () => {
    const simple = withActor(createCanvasNode("note", { id: "n1" }), {
      schemaVersion: 1,
      state: { count: 1 },
    });
    const logDoc = makeDocument({
      nodes: [simple],
      timeline: createCanvasTimeline({ fps: 10, durationMs: 5000 }),
      world: { schemaVersion: 1, tickRate: 10, maxActionsPerTick: 128 },
    });
    const logWorld = createCanvasActorWorld(logDoc);
    logWorld.advanceTo(0);
    for (let tick = 0; tick < 8; tick += 1) {
      if (tick > 0) {
        logWorld.step();
      }
      for (let i = 0; i < 127; i += 1) {
        expect(
          logWorld.dispatchAction({ type: "world.toggle", name: "light" }).ok,
        ).toBe(true);
      }
    }
    logWorld.step();
    for (let i = 0; i < 8; i += 1) {
      expect(
        logWorld.dispatchAction({ type: "world.toggle", name: "light" }).ok,
      ).toBe(true);
    }
    expect(logWorld.getStateSnapshot().actionLogCount).toBe(1024);
    const overflow = logWorld.dispatchAction({
      type: "world.toggle",
      name: "light",
    });
    expect(overflow).toMatchObject({
      ok: false,
      applied: false,
      error: { code: "ACTOR_LIMIT_EXCEEDED" },
    });
    expect(logWorld.getStateSnapshot().actionLogCount).toBe(1024);

    const pluginActor = withActor(createCanvasNode("note", { id: "p1" }), {
      schemaVersion: 1,
      state: { count: 1 },
      behavior: createCanvasActorPluginBehavior({
        pluginId: "com.example.plugin",
        nodeType: "behavior.counter",
        typeVersion: 1,
      }),
    });
    const pluginDoc = makeDocument({
      nodes: [pluginActor],
      timeline: createCanvasTimeline({ fps: 10, durationMs: 1000 }),
      world: { schemaVersion: 1, tickRate: 10 },
    });
    const invalidWorld = createCanvasActorWorld(pluginDoc, {
      pluginBehaviorOutputs: {
        p1: {
          state: { count: 9 },
          action: { type: "node.hide", target: "missing" },
        },
      },
    });
    const invalidSnap = invalidWorld.advanceTo(0);
    expect(invalidSnap.states.p1).toEqual({ count: 1 });
    expect(invalidSnap.world).toEqual({});
    expect(
      invalidSnap.diagnostics.some(
        (item) => item.code === "ACTOR_INVALID_ACTION" && item.nodeId === "p1",
      ),
    ).toBe(true);
    expect(invalidWorld.drainEffects()).toEqual([]);

    const actor = withActor(createCanvasNode("note", { id: "d1" }), {
      schemaVersion: 1,
      state: { count: 0 },
      behavior: createCanvasActorDslBehavior(
        'state.count = state.count + 1; emit.action({ type: "world.increment", name: "score", delta: 1 });',
      ),
    });
    const detDoc = makeDocument({
      nodes: [actor],
      timeline: createCanvasTimeline({ fps: 10, durationMs: 1000 }),
      world: { schemaVersion: 1, tickRate: 10, variables: { score: 0 } },
    });
    const w1 = createCanvasActorWorld(detDoc);
    const w2 = createCanvasActorWorld(detDoc);
    w1.dispatchAction({ type: "world.set", name: "flag", value: true });
    w2.dispatchAction({ type: "world.set", name: "flag", value: true });
    expect(w1.advanceTo(300)).toEqual(w2.advanceTo(300));
    expect(w1.evaluateFrame()).toEqual(w2.evaluateFrame());
  });

  test("clamps tick rate, enforces maxSimulationTicks, subscribes and disposes", () => {
    const actor = withActor(createCanvasNode("note", { id: "n1" }), {
      schemaVersion: 1,
      state: { count: 0 },
      behavior: createCanvasActorDslBehavior("state.count = state.count + 1;"),
    });
    const highFpsDoc = makeDocument({
      nodes: [actor],
      timeline: createCanvasTimeline({ fps: 120, durationMs: 600000 }),
    });
    const world = createCanvasActorWorld(highFpsDoc);
    expect(world.tickRate).toBe(60);
    expect(world.dtMs).toBeCloseTo(1000 / 60, 8);

    const limitedDoc = makeDocument({
      nodes: [actor],
      timeline: createCanvasTimeline({ fps: 60, durationMs: 600000 }),
    });
    const limited = createCanvasActorWorld(limitedDoc);
    expect(() => limited.advanceTo(600000)).toThrow(CanvasDocumentError);

    const doc = makeDocument({
      nodes: [actor],
      timeline: createCanvasTimeline({ fps: 10, durationMs: 1000 }),
    });
    const subscribed = createCanvasActorWorld(doc);
    const updates: number[] = [];
    const unsubscribe = subscribed.subscribe((snapshot) =>
      updates.push(snapshot.tick),
    );
    subscribed.step();
    subscribed.advanceTo(200);
    subscribed.dispatchAction({ type: "world.toggle", name: "light" });
    unsubscribe();
    subscribed.step();
    expect(updates).toEqual([0, 2, 2]);
    subscribed.dispose();
    expect(() => subscribed.step()).toThrow(CanvasDocumentError);
    expect(subscribed.dispatchAction({ type: "timeline.play" })).toMatchObject({
      ok: false,
      error: { code: "ACTOR_DISPOSED" },
    });
    expect(subscribed.getStateSnapshot().disposed).toBe(true);
    expect(subscribed.drainEffects()).toEqual([]);
  });
});

describe("actor commands, builders and sandbox bridge", () => {
  test("applies actor/set and actor-world/set through undoable history with validation", () => {
    const node = createCanvasNode("note", { id: "n1" });
    const group = createCanvasNode("group", { id: "g1" });
    const doc = makeDocument({ nodes: [node, group] });
    const history = new CanvasCommandHistory(doc);
    const actor = createCanvasActorConfig({
      tags: ["hero"],
      state: { count: 0 },
      behavior: createCanvasActorDslBehavior("state.count = state.count + 1;"),
      controls: [
        createCanvasActorControl({
          id: "toggle",
          label: "Hide",
          kind: "toggle",
          action: { type: "node.toggle", target: "self" },
          stateVariable: "light",
        }),
      ],
    });
    const withActorDoc = history.execute({
      type: "actor/set",
      nodeId: "n1",
      actor,
    });
    expect(
      withActorDoc.nodes.find((item) => item.id === "n1")?.extensions?.[
        CANVAS_ACTOR_EXTENSION_KEY
      ],
    ).toMatchObject({ schemaVersion: 1, tags: ["hero"] });
    expect(history.peekUndo()?.diff.changes).toEqual([
      { kind: "node", id: "n1", action: "updated" },
    ]);

    const worldConfig = createCanvasActorWorldConfig({
      tickRate: 20,
      variables: { score: 0 },
    });
    const withWorldDoc = history.execute({
      type: "actor-world/set",
      config: worldConfig,
    });
    expect(
      withWorldDoc.extensions?.[CANVAS_ACTOR_WORLD_EXTENSION_KEY],
    ).toMatchObject({
      schemaVersion: 1,
      tickRate: 20,
      variables: { score: 0 },
    });
    expect(history.peekUndo()?.diff.unchanged).toBe(false);

    history.undo();
    expect(
      history.getDocument().extensions?.[CANVAS_ACTOR_WORLD_EXTENSION_KEY],
    ).toBeUndefined();
    history.redo();
    expect(
      history.getDocument().extensions?.[CANVAS_ACTOR_WORLD_EXTENSION_KEY],
    ).toMatchObject({ schemaVersion: 1, tickRate: 20 });

    history.execute({ type: "actor/set", nodeId: "n1", actor: null });
    expect(
      history.getDocument().nodes.find((item) => item.id === "n1")?.extensions,
    ).toBeUndefined();
    history.execute({ type: "actor-world/set", config: null });
    expect(
      history.getDocument().extensions?.[CANVAS_ACTOR_WORLD_EXTENSION_KEY],
    ).toBeUndefined();

    expect(() =>
      applyCanvasCommand(doc, {
        type: "actor/set",
        nodeId: "missing",
        actor,
      }),
    ).toThrow(CanvasDocumentError);
    expect(() =>
      applyCanvasCommand(doc, {
        type: "actor/set",
        nodeId: "n1",
        actor: { schemaVersion: 2 } as never,
      }),
    ).toThrow(CanvasDocumentError);
    expect(() =>
      applyCanvasCommand(doc, {
        type: "actor-world/set",
        config: { schemaVersion: 1, tickRate: 99 },
      }),
    ).toThrow(CanvasDocumentError);
    expect(
      createCanvasActorPluginBehavior({ pluginId: "p", nodeType: "t" }),
    ).toEqual({
      engine: "plugin",
      pluginId: "p",
      nodeType: "t",
      typeVersion: 1,
    });
    const isolated = applyCanvasCommand(doc, {
      type: "actor/set",
      nodeId: "g1",
      actor: createCanvasActorConfig({
        controls: [
          createCanvasActorControl({
            id: "collapse",
            label: "Collapse",
            action: { type: "group.toggle", target: "self" },
          }),
        ],
      }),
    });
    expect(isolated.nodes[1]?.extensions).toBeDefined();
  });

  test("sandbox bridge exposes capability-gated action.dispatch with bounded summaries", async () => {
    const received: CanvasActorAction[] = [];
    const harness = makeSandboxHarness({
      dispatchAction: (action) => {
        received.push(action);
        return {
          ok: true,
          applied: true,
          appliedCount: 1,
          effects: [{ kind: "camera", target: "n1" }],
        };
      },
    });
    harness.bridge.start();
    expect(harness.posted[0]).toMatchObject({
      kind: "event",
      event: "init",
      payload: { capabilities: ["action.dispatch"] },
    });
    const accepted = harness.send({
      kind: "request",
      id: "r1",
      method: "action.dispatch",
      params: { action: { type: "node.hide", target: "self" } },
    });
    expect(accepted).toMatchObject({
      accepted: true,
      method: "action.dispatch",
    });
    const response = await harness.waitResponse("r1");
    expect(response.ok).toBe(true);
    expect(response.result).toEqual({
      ok: true,
      applied: true,
      appliedCount: 1,
      effects: [{ kind: "camera", target: "n1" }],
    });
    expect(received).toEqual([{ type: "node.hide", target: "self" }]);

    expect(
      harness.send({
        kind: "request",
        id: "r2",
        method: "action.dispatch",
        params: {
          action: { type: "node.hide", target: "self" },
          extra: true,
        },
      }).accepted,
    ).toBe(true);
    expect((await harness.waitResponse("r2")).error).toMatchObject({
      code: "INVALID_PARAMS",
    });
    expect(
      harness.send({
        kind: "request",
        id: "r3",
        method: "action.dispatch",
        params: { action: { type: "node.hide", target: "bad target" } },
      }).accepted,
    ).toBe(true);
    expect((await harness.waitResponse("r3")).error).toMatchObject({
      code: "INVALID_PARAMS",
    });
    expect(received).toHaveLength(1);

    const rejecting = makeSandboxHarness({
      dispatchAction: () => ({ ok: false, error: "inactive actor" }),
    });
    rejecting.bridge.start();
    rejecting.send({
      kind: "request",
      id: "rej",
      method: "action.dispatch",
      params: { action: { type: "timeline.play" } },
    });
    expect((await rejecting.waitResponse("rej")).error).toMatchObject({
      code: "HANDLER_ERROR",
    });

    const oversized = makeSandboxHarness({
      dispatchAction: () => ({
        ok: true,
        effects: [{ data: "x".repeat(20 * 1024) }],
      }),
    });
    oversized.bridge.start();
    oversized.send({
      kind: "request",
      id: "big",
      method: "action.dispatch",
      params: { action: { type: "timeline.play" } },
    });
    expect((await oversized.waitResponse("big")).error).toMatchObject({
      code: "HANDLER_ERROR",
    });

    const denied = makeSandboxHarness(
      { dispatchAction: () => ({ ok: true }) },
      [],
    );
    denied.bridge.start();
    expect(
      denied.send({
        kind: "request",
        id: "deny",
        method: "action.dispatch",
        params: { action: { type: "timeline.play" } },
      }).code,
    ).toBe("CAPABILITY_DENIED");
    expect((await denied.waitResponse("deny")).error).toMatchObject({
      code: "CAPABILITY_DENIED",
    });

    const unavailable = makeSandboxHarness({});
    unavailable.bridge.start();
    unavailable.send({
      kind: "request",
      id: "unavailable",
      method: "action.dispatch",
      params: { action: { type: "timeline.play" } },
    });
    expect((await unavailable.waitResponse("unavailable")).error).toMatchObject(
      {
        code: "METHOD_UNAVAILABLE",
      },
    );
  });
});

describe("KVR-0110 actor controls, dynamic plugin behavior and export simulation", () => {
  test("creates built-in control nodes with actor extensions and markdown export", () => {
    const control = createCanvasNode("control", {
      id: "ctrl-1",
      title: "Panel",
      text: "Click the controls",
      actor: createCanvasActorConfig({
        enabled: true,
        controls: [
          createCanvasActorControl({
            id: "emit",
            label: "Emit",
            kind: "button",
            action: { type: "event.emit", name: "control.click" },
          }),
        ],
      }),
    });
    const doc = makeDocument({
      nodes: [control],
      timeline: createCanvasTimeline({ fps: 10, durationMs: 1000 }),
    });
    expect(hasCanvasActorConfiguration(doc)).toBe(true);
    expect(hasCanvasActorConfiguration(makeDocument({ nodes: [] }))).toBe(
      false,
    );
    expect(
      doc.nodes[0]?.extensions?.[CANVAS_ACTOR_EXTENSION_KEY],
    ).toMatchObject({
      schemaVersion: 1,
      controls: [{ id: "emit", action: { type: "event.emit" } }],
    });
    const exported = exportCanvasDocumentSync(doc, { format: "markdown" });
    expect(exported.content).toContain("Panel");
    expect(exported.content).toContain("Click the controls");
    expect(exported.warnings).toEqual([]);
  });

  test("supports dynamic per-tick plugin behavior resolver contexts", () => {
    const actor = withActor(createCanvasNode("note", { id: "dyn-1" }), {
      schemaVersion: 1,
      state: { count: 0 },
      behavior: createCanvasActorPluginBehavior({
        pluginId: "com.example.motion",
        nodeType: "behavior.counter",
        typeVersion: 1,
        config: { step: 2 },
      }),
    });
    const doc = makeDocument({
      nodes: [actor],
      timeline: createCanvasTimeline({ fps: 10, durationMs: 1000 }),
      world: { schemaVersion: 1, tickRate: 10, variables: { score: 0 } },
    });
    const contexts: Array<{ readonly tick: number; readonly state: unknown }> =
      [];
    const world = createCanvasActorWorld(doc, {
      pluginBehaviorResolver: (context) => {
        contexts.push({
          tick: context.tick,
          state: context.self.state,
        });
        const previous = context.self.state.count;
        const count =
          typeof previous === "number" && Number.isFinite(previous)
            ? previous
            : 0;
        return {
          state: { count: count + 2 },
          actions: [{ type: "world.increment", name: "score", delta: 1 }],
        };
      },
    });
    const snap = world.advanceTo(200);
    expect(contexts.map((item) => item.tick)).toEqual([0, 1, 2]);
    expect(contexts[0]?.state).toEqual({ count: 0 });
    expect(contexts[1]?.state).toEqual({ count: 2 });
    expect(contexts[2]?.state).toEqual({ count: 4 });
    expect(snap.states["dyn-1"]).toEqual({ count: 6 });
    expect(snap.world.score).toBe(3);
    // Backward seek replays with the same deterministic resolver outputs.
    expect(world.advanceTo(100).states["dyn-1"]).toEqual({ count: 4 });
  });

  test("replay preserves external action log while reset clears it", () => {
    const note = createCanvasNode("note", { id: "r1" });
    const doc = makeDocument({
      nodes: [note],
      timeline: createCanvasTimeline({ fps: 10, durationMs: 1000 }),
      world: { schemaVersion: 1, tickRate: 10, variables: { light: false } },
    });
    const world = createCanvasActorWorld(doc);
    world.advanceTo(0);
    expect(
      world.dispatchAction({ type: "world.toggle", name: "light" }).ok,
    ).toBe(true);
    expect(world.getStateSnapshot().world.light).toBe(true);
    world.replay();
    expect(world.getStateSnapshot().actionLogCount).toBe(1);
    expect(world.advanceTo(0).world.light).toBe(true);
    world.reset();
    expect(world.getStateSnapshot().actionLogCount).toBe(0);
    expect(world.advanceTo(0).world.light).toBe(false);
  });

  test("evaluates deterministic actor frames and static/animated SVG exports", async () => {
    const actor = withActor(
      createCanvasNode("note", {
        id: "runner",
        title: "Runner",
        text: "Runner text",
      }),
      {
        schemaVersion: 1,
        state: { count: 0 },
        tags: ["hero"],
        behavior: createCanvasActorDslBehavior(`
          state.count = state.count + 1;
          emit.action({ type: "node.setProperty", target: "self", property: "position.x", value: 10 + state.count * 4 });
          if (state.count >= 3) { emit.action({ type: "node.hide", target: "victim" }); }
        `),
      },
    );
    const victim = createCanvasNode("note", {
      id: "victim",
      title: "Victim",
      text: "Victim text",
    });
    const doc = makeDocument({
      nodes: [actor, victim],
      timeline: createCanvasTimeline({ fps: 10, durationMs: 500 }),
      world: { schemaVersion: 1, tickRate: 10, variables: { score: 0 } },
    });
    const canonical = serializeCanvasDocument(doc);
    expect(hasCanvasActorConfiguration(doc)).toBe(true);
    const evaluator = createCanvasFrameEvaluator(doc);
    const at0 = evaluator.evaluate(0);
    expect(
      at0.document.nodes.find((node) => node.id === "runner")?.position.x,
    ).toBe(14);
    expect(at0.document.nodes.some((node) => node.id === "victim")).toBe(true);
    const at200 = evaluator.evaluate(200);
    expect(
      at200.document.nodes.find((node) => node.id === "runner")?.position.x,
    ).toBe(22);
    expect(at200.document.nodes.some((node) => node.id === "victim")).toBe(
      true,
    );
    const at300 = evaluator.evaluate(300);
    expect(
      at300.document.nodes.find((node) => node.id === "runner")?.position.x,
    ).toBe(26);
    expect(
      (
        at300.document.nodes.find((node) => node.id === "victim")?.extensions?.[
          CANVAS_MOTION_FRAME_EXTENSION_KEY
        ] as { readonly hidden?: boolean } | undefined
      )?.hidden,
    ).toBe(true);
    evaluator.dispose();
    expect(serializeCanvasDocument(doc)).toBe(canonical);

    const svg0 = exportCanvasDocumentSync(doc, {
      format: "svg",
      timeMs: 0,
    });
    const svg300 = exportCanvasDocumentSync(doc, {
      format: "svg",
      timeMs: 300,
    });
    expect(svg0.content).toContain("Victim text");
    expect(svg0.content).not.toBe(svg300.content);
    // Hidden victim frame omits victim text.
    expect(svg300.content).not.toContain("Victim text");
    const animated = exportCanvasDocumentSync(doc, {
      format: "animated-svg",
      frameRate: 10,
    });
    expect(animated.content).toContain('data-export-animated="true"');
    expect(animated.content).toContain('data-export-frames="5"');
    expect(animated.warnings).toEqual([]);
    expect(serializeCanvasDocument(doc)).toBe(canonical);

    const asyncResult = await exportCanvasDocument(doc, {
      format: "svg",
      timeMs: 300,
    });
    expect(asyncResult.content).not.toContain("Victim text");
  });
});
