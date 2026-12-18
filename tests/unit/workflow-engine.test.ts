import { describe, expect, test } from "bun:test";
import {
  assertValidWorkflowDocument,
  BUILTIN_WORKFLOW_REGISTRY,
  createSeededRandom,
  executeWorkflow,
  mergeWorkflowNodeTypeRegistries,
  sha256HexText,
  WorkflowError,
  WORKFLOW_ENGINE_VERSION,
  WORKFLOW_FORMAT,
  WORKFLOW_SCHEMA_VERSION,
  type WorkflowArtifactStoreLike,
  type WorkflowCacheEntryInput,
  type WorkflowDocument,
  type WorkflowNodeExecutor,
  type WorkflowNodeTypeRegistration,
  type WorkflowRuntimeEvent,
} from "@kveria/workflow/core";

function node(
  id: string,
  type: string,
  config: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    type,
    typeVersion: 1,
    position: { x: 0, y: 0 },
    config,
    ...extra,
  };
}

function edge(
  id: string,
  source: string,
  target: string,
  sourcePort = "out",
  targetPort = "in",
  kind: "data" | "control" | "approval" = "data",
): Record<string, unknown> {
  return { id, source, target, kind, sourcePort, targetPort };
}

function rawDoc(
  nodes: readonly Record<string, unknown>[],
  edges: readonly Record<string, unknown>[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    format: WORKFLOW_FORMAT,
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    engineVersion: WORKFLOW_ENGINE_VERSION,
    id: "engine-test",
    name: "Engine Test",
    variables: [],
    runPolicy: {},
    nodes,
    edges,
    ...extra,
  };
}

function registryWith(
  ...registrations: readonly WorkflowNodeTypeRegistration[]
) {
  return mergeWorkflowNodeTypeRegistries(
    BUILTIN_WORKFLOW_REGISTRY,
    registrations,
  );
}

function buildDoc(
  raw: Record<string, unknown>,
  registry = BUILTIN_WORKFLOW_REGISTRY,
): WorkflowDocument {
  const result = assertValidWorkflowDocument(raw, {
    registry,
    requireRegisteredNodeTypes: true,
  });
  return result;
}

const passRegistration = (
  type: string,
  execute: WorkflowNodeExecutor,
  extra: Partial<WorkflowNodeTypeRegistration> = {},
): WorkflowNodeTypeRegistration => ({
  type,
  typeVersion: 1,
  ports: [
    { id: "in", direction: "input", dataType: "any" },
    { id: "out", direction: "output", dataType: "any" },
  ],
  execute,
  ...extra,
});

describe("headless workflow engine", () => {
  test("executes a topological DAG with bounded parallel fan-out, join, and deterministic ordering", async () => {
    let active = 0;
    let maxActive = 0;
    const timed: WorkflowNodeExecutor = async (context) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 20));
      active -= 1;
      return { outputs: { out: context.config.id ?? "x" } };
    };
    const registry = registryWith(passRegistration("test.timed", timed));
    const doc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "root" }),
          node("a", "test.timed", { id: "a" }),
          node("b", "test.timed", { id: "b" }),
          node("c", "test.timed", { id: "c" }),
          node("join", "core.join"),
          node("end", "core.end"),
        ],
        [
          edge("e1", "start", "a"),
          edge("e2", "start", "b"),
          edge("e3", "start", "c"),
          edge("e4", "a", "join"),
          edge("e5", "b", "join"),
          edge("e6", "c", "join"),
          edge("e7", "join", "end"),
        ],
        { runPolicy: { maxParallelNodes: 2 } },
      ),
      registry,
    );
    const events: WorkflowRuntimeEvent[] = [];
    const result = await executeWorkflow({
      document: doc,
      runId: "run-concurrency",
      registry,
      emit: (event) => events.push(event),
    });
    expect(result.status).toBe("completed");
    expect(result.output).toEqual(["a", "b", "c"]);
    expect(maxActive).toBe(2);
    expect(events.some((event) => event.type === "node_started")).toBe(true);
    expect(
      events.filter((event) => event.type === "node_completed"),
    ).toHaveLength(6);
    expect(result.nodeTraces.map((trace) => trace.nodeId)).toContain("join");
  });

  test("evaluates conditions and skips untaken branch nodes and end nodes", async () => {
    const doc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "Kveria" }),
          node("cond", "core.condition", {
            operator: "equals",
            value: "Kveria",
          }),
          node("upper", "core.transform", { operation: "uppercase" }),
          node("lower", "core.transform", { operation: "lowercase" }),
          node("endTrue", "core.end"),
          node("endFalse", "core.end"),
        ],
        [
          edge("e1", "start", "cond"),
          edge("e2", "cond", "upper", "true", "in"),
          edge("e3", "cond", "lower", "false", "in"),
          edge("e4", "upper", "endTrue"),
          edge("e5", "lower", "endFalse"),
        ],
      ),
    );
    const events: WorkflowRuntimeEvent[] = [];
    const result = await executeWorkflow({
      document: doc,
      runId: "run-condition",
      emit: (event) => events.push(event),
    });
    expect(result.status).toBe("completed");
    expect(result.output).toBe("KVERIA");
    const skipped = result.nodeTraces.filter(
      (trace) => trace.status === "skipped",
    );
    expect(skipped.map((trace) => trace.nodeId).sort()).toEqual([
      "endFalse",
      "lower",
    ]);
    expect(
      events
        .filter((event) => event.type === "node_skipped")
        .map((event) => (event.type === "node_skipped" ? event.reason : "")),
    ).toEqual(["inactive_inputs", "inactive_inputs"]);
  });

  test("executes foreach, loop, map, fanout, join, merge, and subflow primitives", async () => {
    const foreachDoc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: ["a", "b", "c"] }),
          node("each", "core.foreach", {
            body: {
              nodes: [
                node("bs", "core.start", { source: "item" }),
                node("bt", "core.transform", {
                  operation: "concat",
                  prefix: "item:",
                }),
                node("be", "core.end"),
              ],
              edges: [edge("be1", "bs", "bt"), edge("be2", "bt", "be")],
            },
          }),
          node("end", "core.end"),
        ],
        [
          edge("e1", "start", "each", "out", "items"),
          edge("e2", "each", "end"),
        ],
      ),
    );
    const foreachResult = await executeWorkflow({
      document: foreachDoc,
      runId: "run-foreach",
    });
    expect(foreachResult.status).toBe("completed");
    expect(foreachResult.output).toEqual(["item:a", "item:b", "item:c"]);
    expect(
      foreachResult.nodeTraces.some((trace) => trace.nodeId === "each/bt"),
    ).toBe(true);

    const loopDoc = buildDoc(
      rawDoc(
        [
          node("loop", "core.loop", {
            maxIterations: 3,
            collect: true,
            initial: "a",
            body: {
              nodes: [
                node("ls", "core.start", { source: "accumulator" }),
                node("lt", "core.transform", {
                  operation: "concat",
                  suffix: "x",
                }),
                node("le", "core.end"),
              ],
              edges: [edge("le1", "ls", "lt"), edge("le2", "lt", "le")],
            },
          }),
          node("end", "core.end"),
        ],
        [edge("e1", "loop", "end")],
      ),
    );
    const loopResult = await executeWorkflow({
      document: loopDoc,
      runId: "run-loop",
    });
    expect(loopResult.status).toBe("completed");
    expect(loopResult.output).toEqual(["ax", "axx", "axxx"]);

    let mapActive = 0;
    let mapMaxActive = 0;
    const mapBody: WorkflowNodeExecutor = async (context) => {
      mapActive += 1;
      mapMaxActive = Math.max(mapMaxActive, mapActive);
      await new Promise((resolve) => setTimeout(resolve, 15));
      mapActive -= 1;
      return { output: context.inputs.in ?? null };
    };
    const mapRegistry = registryWith(passRegistration("test.mapBody", mapBody));
    const mapDoc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: ["a", "b", "c", "d"] }),
          node("map", "core.map", {
            concurrency: 2,
            body: {
              nodes: [
                node("ms", "core.start", { source: "item" }),
                node("mb", "test.mapBody"),
                node("me", "core.end"),
              ],
              edges: [edge("me1", "ms", "mb"), edge("me2", "mb", "me")],
            },
          }),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "map", "out", "items"), edge("e2", "map", "end")],
      ),
      mapRegistry,
    );
    const mapResult = await executeWorkflow({
      document: mapDoc,
      runId: "run-map",
      registry: mapRegistry,
    });
    expect(mapResult.status).toBe("completed");
    expect(mapResult.output).toEqual(["a", "b", "c", "d"]);
    expect(mapMaxActive).toBe(2);

    const fanoutDoc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "v" }),
          node("fan", "core.fanout", {
            branches: [
              {
                nodes: [
                  node("bs1", "core.start", { source: "subgraphInput" }),
                  node("bt1", "core.transform", {
                    operation: "concat",
                    prefix: "a:",
                  }),
                  node("be1", "core.end"),
                ],
                edges: [edge("b1a", "bs1", "bt1"), edge("b1b", "bt1", "be1")],
              },
              {
                nodes: [
                  node("bs2", "core.start", { source: "subgraphInput" }),
                  node("bt2", "core.transform", {
                    operation: "concat",
                    prefix: "b:",
                  }),
                  node("be2", "core.end"),
                ],
                edges: [edge("b2a", "bs2", "bt2"), edge("b2b", "bt2", "be2")],
              },
            ],
          }),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "fan"), edge("e2", "fan", "end")],
      ),
    );
    const fanoutResult = await executeWorkflow({
      document: fanoutDoc,
      runId: "run-fanout",
    });
    expect(fanoutResult.status).toBe("completed");
    expect(fanoutResult.output).toEqual(["a:v", "b:v"]);

    const joinDoc = buildDoc(
      rawDoc(
        [
          node("s1", "core.start", { value: 2 }),
          node("s2", "core.start", { value: 3 }),
          node("join", "core.join"),
          node("end", "core.end"),
        ],
        [
          edge("e1", "s1", "join"),
          edge("e2", "s2", "join"),
          edge("e3", "join", "end"),
        ],
      ),
    );
    const joinResult = await executeWorkflow({
      document: joinDoc,
      runId: "run-join",
    });
    expect(joinResult.output).toEqual([2, 3]);

    const mergeDoc = buildDoc(
      rawDoc(
        [
          node("s1", "core.start", { value: { a: 1, b: 1 } }),
          node("s2", "core.start", { value: { b: 2, c: 3 } }),
          node("merge", "core.merge"),
          node("end", "core.end"),
        ],
        [
          edge("e1", "s1", "merge"),
          edge("e2", "s2", "merge"),
          edge("e3", "merge", "end"),
        ],
      ),
    );
    const mergeResult = await executeWorkflow({
      document: mergeDoc,
      runId: "run-merge",
    });
    expect(mergeResult.output).toEqual({ a: 1, b: 2, c: 3 });

    const subflowDoc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "hi" }),
          node("sub", "core.subflow", {
            body: {
              nodes: [
                node("ss", "core.start", { source: "subgraphInput" }),
                node("st", "core.transform", { operation: "uppercase" }),
                node("se", "core.end"),
              ],
              edges: [edge("s1", "ss", "st"), edge("s2", "st", "se")],
            },
          }),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "sub"), edge("e2", "sub", "end")],
      ),
    );
    const subflowResult = await executeWorkflow({
      document: subflowDoc,
      runId: "run-subflow",
    });
    expect(subflowResult.status).toBe("completed");
    expect(subflowResult.output).toBe("HI");
  });

  test("handles wait/delay, cancellation, node timeout, and run timeout with structured errors", async () => {
    const waitDoc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "x" }),
          node("wait", "core.wait", { delayMs: 1000 }),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "wait"), edge("e2", "wait", "end")],
      ),
    );
    const controller = new AbortController();
    const cancelledPromise = executeWorkflow({
      document: waitDoc,
      runId: "run-cancel",
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 15);
    const cancelled = await cancelledPromise;
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.error?.code).toBe("CANCELLED");
    expect(
      cancelled.nodeTraces.find((trace) => trace.nodeId === "wait")?.status,
    ).toBe("cancelled");

    const nodeTimeoutDoc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "x" }),
          node("wait", "core.wait", { delayMs: 200 }, { timeoutMs: 20 }),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "wait"), edge("e2", "wait", "end")],
      ),
    );
    const nodeTimeout = await executeWorkflow({
      document: nodeTimeoutDoc,
      runId: "run-node-timeout",
    });
    expect(nodeTimeout.status).toBe("failed");
    expect(nodeTimeout.error?.code).toBe("TIMEOUT");
    expect(
      nodeTimeout.nodeTraces.find((trace) => trace.nodeId === "wait")?.error
        ?.code,
    ).toBe("TIMEOUT");

    const runTimeoutDoc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "x" }),
          node("wait", "core.wait", { delayMs: 200 }),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "wait"), edge("e2", "wait", "end")],
        { runPolicy: { maxDurationMs: 20 } },
      ),
    );
    const runTimeout = await executeWorkflow({
      document: runTimeoutDoc,
      runId: "run-timeout",
    });
    expect(runTimeout.status).toBe("failed");
    expect(runTimeout.error?.code).toBe("TIMEOUT");
  });

  test("retries transient node failures with deterministic exponential backoff and capability gating", async () => {
    let attempts = 0;
    const flaky: WorkflowNodeExecutor = () => {
      attempts += 1;
      if (attempts < 3) {
        throw new WorkflowError("NODE_FAILED", "transient failure", [], {
          retryable: true,
        });
      }
      return { output: "recovered" };
    };
    const flakyRegistration: WorkflowNodeTypeRegistration = {
      type: "test.flaky",
      typeVersion: 1,
      ports: [{ id: "out", direction: "output", dataType: "any" }],
      execute: flaky,
    };
    const registry = registryWith(flakyRegistration, {
      type: "test.capNode",
      typeVersion: 1,
      ports: [{ id: "out", direction: "output", dataType: "any" }],
      requiredCapabilities: ["test.capability"],
      execute: () => ({ output: "allowed" }),
    });
    const doc = buildDoc(
      rawDoc(
        [
          node(
            "flaky",
            "test.flaky",
            {},
            { maxAttempts: 3, retryBackoffMs: 5 },
          ),
          node("end", "core.end"),
        ],
        [edge("e1", "flaky", "end")],
        { runPolicy: { defaultRetryBackoffMultiplier: 2 } },
      ),
      registry,
    );
    const events: WorkflowRuntimeEvent[] = [];
    const delays: number[] = [];
    const result = await executeWorkflow({
      document: doc,
      runId: "run-retry",
      registry,
      emit: (event) => events.push(event),
      sleep: (ms) => {
        delays.push(ms);
        return Promise.resolve();
      },
    });
    expect(result.status).toBe("completed");
    expect(result.output).toBe("recovered");
    expect(delays).toEqual([5, 10]);
    expect(
      result.nodeTraces.find((trace) => trace.nodeId === "flaky")?.attempts,
    ).toBe(3);
    expect(
      events
        .filter((event) => event.type === "node_retrying")
        .map((event) =>
          event.type === "node_retrying" ? event.nextAttempt : 0,
        ),
    ).toEqual([2, 3]);

    const capDoc = buildDoc(
      rawDoc(
        [node("cap", "test.capNode"), node("end", "core.end")],
        [edge("e1", "cap", "end")],
      ),
      registry,
    );
    const denied = await executeWorkflow({
      document: capDoc,
      runId: "run-cap-denied",
      registry,
    });
    expect(denied.status).toBe("failed");
    expect(denied.error?.code).toBe("CAPABILITY_DENIED");
    const allowed = await executeWorkflow({
      document: capDoc,
      runId: "run-cap-allowed",
      registry,
      capabilities: new Set(["test.capability"]),
    });
    expect(allowed.status).toBe("completed");
    expect(allowed.output).toBe("allowed");
  });

  test("skips disabled nodes and propagates inactive branches cleanly", async () => {
    const doc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "a" }),
          node(
            "disabled",
            "core.transform",
            { operation: "uppercase" },
            { disabled: true },
          ),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "disabled"), edge("e2", "disabled", "end")],
      ),
    );
    const events: WorkflowRuntimeEvent[] = [];
    const result = await executeWorkflow({
      document: doc,
      runId: "run-disabled",
      emit: (event) => events.push(event),
    });
    expect(result.status).toBe("completed");
    expect(result.output).toBeNull();
    expect(
      result.nodeTraces.find((trace) => trace.nodeId === "disabled")?.status,
    ).toBe("skipped");
    expect(
      result.nodeTraces.find((trace) => trace.nodeId === "end")?.status,
    ).toBe("skipped");
    expect(
      events
        .filter((event) => event.type === "node_skipped")
        .map((event) =>
          event.type === "node_skipped"
            ? `${event.nodeId}:${event.reason}`
            : "",
        ),
    ).toEqual(["disabled:disabled", "end:inactive_inputs"]);
  });

  test("caches deterministic outputs, bypasses cache for side-effectful nodes, and supports selective invalidation", async () => {
    let countedRuns = 0;
    let sideEffectRuns = 0;
    const counted: WorkflowNodeExecutor = (context) => {
      countedRuns += 1;
      return { output: { input: context.inputs.in ?? null, run: countedRuns } };
    };
    const sideEffect: WorkflowNodeExecutor = (context) => {
      sideEffectRuns += 1;
      return { output: context.config.value ?? null };
    };
    const registry = registryWith(
      passRegistration("test.counted", counted, { cacheable: true }),
      {
        type: "test.sideEffect",
        typeVersion: 1,
        ports: [{ id: "out", direction: "output", dataType: "any" }],
        cacheable: true,
        sideEffectful: true,
        execute: sideEffect,
      },
    );
    const cacheEntries = new Map<string, WorkflowCacheEntryInput>();
    const cache = {
      get(cacheKey: string) {
        const entry = cacheEntries.get(cacheKey);
        if (entry === undefined) {
          return null;
        }
        return {
          cacheKey,
          outputs: entry.outputs,
          artifacts: entry.artifacts ?? [],
        };
      },
      set(entry: WorkflowCacheEntryInput) {
        cacheEntries.set(entry.cacheKey, entry);
      },
    };
    const doc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "a" }),
          node("counted", "test.counted"),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "counted"), edge("e2", "counted", "end")],
      ),
      registry,
    );
    const first = await executeWorkflow({
      document: doc,
      runId: "run-cache-1",
      registry,
      cache,
    });
    const second = await executeWorkflow({
      document: doc,
      runId: "run-cache-2",
      registry,
      cache,
    });
    expect(first.status).toBe("completed");
    expect(first.output).toEqual({ input: "a", run: 1 });
    expect(second.output).toEqual({ input: "a", run: 1 });
    expect(countedRuns).toBe(1);
    expect(
      second.nodeTraces.find((trace) => trace.nodeId === "counted")?.cacheHit,
    ).toBe(true);
    expect(
      second.nodeTraces.find((trace) => trace.nodeId === "counted")?.attempts,
    ).toBe(0);

    const bypassed = await executeWorkflow({
      document: doc,
      runId: "run-cache-3",
      registry,
      cache,
      bypassCacheNodeIds: new Set(["counted"]),
    });
    expect(bypassed.output).toEqual({ input: "a", run: 2 });
    expect(countedRuns).toBe(2);
    expect(
      bypassed.nodeTraces.find((trace) => trace.nodeId === "counted")?.cacheHit,
    ).toBe(false);
    const afterInvalidate = await executeWorkflow({
      document: doc,
      runId: "run-cache-4",
      registry,
      cache,
    });
    expect(afterInvalidate.output).toEqual({ input: "a", run: 2 });
    expect(countedRuns).toBe(2);
    expect(
      afterInvalidate.nodeTraces.find((trace) => trace.nodeId === "counted")
        ?.cacheHit,
    ).toBe(true);

    const sideDoc = buildDoc(
      rawDoc(
        [
          node("side", "test.sideEffect", { value: "effect" }),
          node("end", "core.end"),
        ],
        [edge("e1", "side", "end")],
      ),
      registry,
    );
    await executeWorkflow({
      document: sideDoc,
      runId: "run-side-1",
      registry,
      cache,
    });
    const sideSecond = await executeWorkflow({
      document: sideDoc,
      runId: "run-side-2",
      registry,
      cache,
    });
    expect(sideEffectRuns).toBe(2);
    expect(
      sideSecond.nodeTraces.find((trace) => trace.nodeId === "side")?.cacheHit,
    ).toBe(false);
    expect(
      sideSecond.nodeTraces.find((trace) => trace.nodeId === "side")?.usage
        .totalTokens,
    ).toBe(0);
  });

  test("plumbs deterministic seeds to node contexts", async () => {
    const seedNode: WorkflowNodeExecutor = (context) => {
      const random = createSeededRandom(context.seed);
      return { output: random() };
    };
    const registry = registryWith({
      type: "test.seed",
      typeVersion: 1,
      ports: [{ id: "out", direction: "output", dataType: "number" }],
      execute: seedNode,
      cacheable: false,
    });
    const doc = buildDoc(
      rawDoc(
        [node("seed", "test.seed"), node("end", "core.end")],
        [edge("e1", "seed", "end")],
      ),
      registry,
    );
    const first = await executeWorkflow({
      document: doc,
      runId: "run-seed-1",
      registry,
      seed: 42,
    });
    const second = await executeWorkflow({
      document: doc,
      runId: "run-seed-2",
      registry,
      seed: 42,
    });
    const different = await executeWorkflow({
      document: doc,
      runId: "run-seed-3",
      registry,
      seed: 43,
    });
    expect(first.output).toBe(second.output);
    expect(first.output).not.toBe(different.output);
    expect(typeof first.output).toBe("number");
  });

  test("enforces cost/token budgets, output port validation, and artifact content addressing", async () => {
    const usageNode: WorkflowNodeExecutor = (context) => ({
      outputs: { out: context.inputs.in ?? null },
      usage: {
        inputTokens:
          typeof context.config.inTokens === "number"
            ? context.config.inTokens
            : 0,
        outputTokens:
          typeof context.config.outTokens === "number"
            ? context.config.outTokens
            : 0,
        costUsd:
          typeof context.config.cost === "number" ? context.config.cost : 0,
      },
    });
    const badOutput: WorkflowNodeExecutor = () => ({ output: "not-a-number" });
    const bigOutput: WorkflowNodeExecutor = (context) => ({
      output: context.config.value,
    });
    const registry = registryWith(
      passRegistration("test.usage", usageNode),
      {
        type: "test.numberOnly",
        typeVersion: 1,
        ports: [{ id: "out", direction: "output", dataType: "number" }],
        execute: badOutput,
      },
      {
        type: "test.big",
        typeVersion: 1,
        ports: [{ id: "out", direction: "output", dataType: "any" }],
        execute: bigOutput,
      },
      {
        type: "test.invalidPort",
        typeVersion: 1,
        ports: [{ id: "out", direction: "output", dataType: "any" }],
        execute: () => ({ outputs: { undeclared: 1 } }),
      },
    );
    const budgetDoc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "x" }),
          node("usage", "test.usage", { cost: 0.6, inTokens: 3, outTokens: 4 }),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "usage"), edge("e2", "usage", "end")],
        { runPolicy: { maxCostUsd: 0.5, maxTokens: 1000 } },
      ),
      registry,
    );
    const budget = await executeWorkflow({
      document: budgetDoc,
      runId: "run-budget",
      registry,
    });
    expect(budget.status).toBe("failed");
    expect(budget.error?.code).toBe("BUDGET_EXCEEDED");
    expect(
      budget.nodeTraces.find((trace) => trace.nodeId === "usage")?.status,
    ).toBe("succeeded");
    expect(
      budget.nodeTraces.find((trace) => trace.nodeId === "usage")?.usage,
    ).toEqual({
      inputTokens: 3,
      outputTokens: 4,
      totalTokens: 7,
      costUsd: 0.6,
    });

    const tokenDoc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "x" }),
          node("usage", "test.usage", { inTokens: 6, outTokens: 6 }),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "usage"), edge("e2", "usage", "end")],
        { runPolicy: { maxTokens: 10 } },
      ),
      registry,
    );
    const tokenBudget = await executeWorkflow({
      document: tokenDoc,
      runId: "run-token-budget",
      registry,
    });
    expect(tokenBudget.error?.code).toBe("BUDGET_EXCEEDED");

    const invalidTypeDoc = buildDoc(
      rawDoc(
        [node("bad", "test.numberOnly"), node("end", "core.end")],
        [edge("e1", "bad", "end")],
      ),
      registry,
    );
    const invalidType = await executeWorkflow({
      document: invalidTypeDoc,
      runId: "run-invalid-type",
      registry,
    });
    expect(invalidType.status).toBe("failed");
    expect(invalidType.error?.code).toBe("INVALID_OUTPUT");

    const invalidPortDoc = buildDoc(
      rawDoc(
        [node("bad", "test.invalidPort"), node("end", "core.end")],
        [edge("e1", "bad", "end")],
      ),
      registry,
    );
    const invalidPort = await executeWorkflow({
      document: invalidPortDoc,
      runId: "run-invalid-port",
      registry,
    });
    expect(invalidPort.error?.code).toBe("INVALID_OUTPUT");

    const storedArtifacts = new Map<string, { text: string; bytes: number }>();
    const artifactStore: WorkflowArtifactStoreLike = {
      async put(data, options = {}) {
        const text =
          typeof data === "string" ? data : new TextDecoder().decode(data);
        const sha256 = await sha256HexText(text);
        const existed = storedArtifacts.has(sha256);
        if (!existed) {
          storedArtifacts.set(sha256, {
            text,
            bytes: new TextEncoder().encode(text).byteLength,
          });
        }
        return {
          sha256,
          ref: `workflow-artifacts/${sha256.slice(0, 2)}/${sha256}`,
          byteLength: new TextEncoder().encode(text).byteLength,
          mimeType: options.mimeType ?? "application/octet-stream",
          deduplicated: existed,
        };
      },
      get(sha256) {
        const entry = storedArtifacts.get(sha256);
        if (entry === undefined) {
          return Promise.reject(new Error("missing"));
        }
        return Promise.resolve(new TextEncoder().encode(entry.text));
      },
    };
    const big = "x".repeat(300);
    const bigDoc = buildDoc(
      rawDoc(
        [node("big", "test.big", { value: big }), node("end", "core.end")],
        [edge("e1", "big", "end")],
      ),
      registry,
    );
    const artifactResult = await executeWorkflow({
      document: bigDoc,
      runId: "run-artifact",
      registry,
      artifacts: artifactStore,
      maxInlineBytes: 64,
      maxArtifactBytes: 1024,
    });
    expect(artifactResult.status).toBe("completed");
    const ref = artifactResult.output as unknown as {
      readonly $artifact: true;
      readonly sha256: string;
      readonly ref: string;
      readonly byteLength: number;
    };
    expect(ref.$artifact).toBe(true);
    expect(ref.byteLength).toBe(302);
    expect(ref.ref).toMatch(/^workflow-artifacts\/[0-9a-f]{2}\/[0-9a-f]{64}$/);
    expect(storedArtifacts.get(ref.sha256)?.text).toBe(JSON.stringify(big));

    const tooLarge = await executeWorkflow({
      document: bigDoc,
      runId: "run-artifact-limit",
      registry,
      artifacts: artifactStore,
      maxInlineBytes: 64,
      maxArtifactBytes: 100,
    });
    expect(tooLarge.status).toBe("failed");
    expect(tooLarge.error?.code).toBe("LIMIT_EXCEEDED");
  });

  test("pauses at node boundaries with checkpoints and resumes from the persisted checkpoint", async () => {
    let pause = false;
    const setPause: WorkflowNodeExecutor = () => {
      pause = true;
      return { output: "paused-value" };
    };
    const registry = registryWith(passRegistration("test.setPause", setPause));
    const doc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "a" }),
          node("trigger", "test.setPause"),
          node("upper", "core.transform", { operation: "uppercase" }),
          node("end", "core.end"),
        ],
        [
          edge("e1", "start", "trigger"),
          edge("e2", "trigger", "upper"),
          edge("e3", "upper", "end"),
        ],
      ),
      registry,
    );
    const first = await executeWorkflow({
      document: doc,
      runId: "run-pause",
      registry,
      pauseRequested: () => pause,
    });
    expect(first.status).toBe("paused");
    expect(Object.keys(first.checkpoint.completed).sort()).toEqual([
      "start",
      "trigger",
    ]);
    expect(first.nodeTraces.map((trace) => trace.nodeId)).toEqual([
      "start",
      "trigger",
    ]);

    pause = false;
    const seenOnResume: string[] = [];
    const resumed = await executeWorkflow({
      document: doc,
      runId: "run-pause",
      registry,
      pauseRequested: () => pause,
      initialCheckpoint: first.checkpoint,
      onNodeTrace: (trace) => seenOnResume.push(trace.nodeId),
    });
    expect(resumed.status).toBe("completed");
    expect(resumed.output).toBe("PAUSED-VALUE");
    expect(seenOnResume).toEqual(["upper", "end"]);
    expect(Object.keys(resumed.checkpoint.completed).sort()).toEqual([
      "end",
      "start",
      "trigger",
      "upper",
    ]);
  });

  test("resumes a failed run from the failed node using the persisted checkpoint", async () => {
    let shouldFail = true;
    const flaky: WorkflowNodeExecutor = () => {
      if (shouldFail) {
        throw new WorkflowError("NODE_FAILED", "boom", [], {
          retryable: false,
        });
      }
      return { output: "recovered" };
    };
    const registry = registryWith(passRegistration("test.resumeFlaky", flaky));
    const doc = buildDoc(
      rawDoc(
        [
          node("start", "core.start", { value: "a" }),
          node("flaky", "test.resumeFlaky"),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "flaky"), edge("e2", "flaky", "end")],
      ),
      registry,
    );
    const failed = await executeWorkflow({
      document: doc,
      runId: "run-fail-resume",
      registry,
    });
    expect(failed.status).toBe("failed");
    expect(failed.error?.code).toBe("NODE_FAILED");
    expect(Object.keys(failed.checkpoint.completed)).toEqual(["start"]);
    shouldFail = false;
    const resumed = await executeWorkflow({
      document: doc,
      runId: "run-fail-resume",
      registry,
      initialCheckpoint: failed.checkpoint,
    });
    expect(resumed.status).toBe("completed");
    expect(resumed.output).toBe("recovered");
    expect(resumed.nodeTraces.map((trace) => trace.nodeId)).toEqual([
      "flaky",
      "end",
    ]);
  });

  test("rejects mismatched checkpoints and embedded approval mode never", async () => {
    const doc = buildDoc(
      rawDoc(
        [node("start", "core.start", { value: "x" }), node("end", "core.end")],
        [edge("e1", "start", "end")],
      ),
    );
    const first = await executeWorkflow({
      document: doc,
      runId: "run-checkpoint",
      inputs: {},
    });
    await expect(
      executeWorkflow({
        document: doc,
        runId: "different-run",
        initialCheckpoint: first.checkpoint,
      }),
    ).rejects.toMatchObject({ code: "INVALID_CHECKPOINT" });

    const approvalDoc = buildDoc(
      rawDoc(
        [
          node("approval", "core.approval", { decision: "approved" }),
          node("end", "core.end"),
        ],
        [edge("e1", "approval", "end", "approved", "in", "approval")],
        { runPolicy: { approvalMode: "never" } },
      ),
    );
    const denied = await executeWorkflow({
      document: approvalDoc,
      runId: "run-approval-never",
    });
    expect(denied.status).toBe("failed");
    expect(denied.error?.code).toBe("CAPABILITY_DENIED");
  });
});
