import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createWorkflowArtifactStore,
  createWorkflowRuntime,
  serializeWorkflowDocument,
  WORKFLOW_ENGINE_VERSION,
  WORKFLOW_FORMAT,
  WORKFLOW_SCHEMA_VERSION,
  type WorkflowNodeExecutor,
  type WorkflowNodeTypeRegistration,
  type WorkflowRuntime,
  type WorkflowRuntimeEvent,
} from "@kveria/workflow";

const createdDirs: string[] = [];
const createdRuntimes: WorkflowRuntime[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-workflow-runtime-"));
  createdDirs.push(dir);
  return dir;
}

function makeEnv(baseDir: string) {
  return {
    HOME: join(baseDir, "home"),
    XDG_CONFIG_HOME: join(baseDir, "xdg-config"),
    XDG_DATA_HOME: join(baseDir, "xdg-data"),
    XDG_STATE_HOME: join(baseDir, "xdg-state"),
    XDG_CACHE_HOME: join(baseDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(baseDir, "kveria-config"),
    KVERIA_VAULT_PATH: join(baseDir, "kveria-vaults"),
    KVERIA_DATA_PATH: join(baseDir, "kveria-data"),
    KVERIA_STATE_PATH: join(baseDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(baseDir, "kveria-cache"),
  } as const;
}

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
    id: "runtime-flow",
    name: "Runtime Flow",
    variables: [],
    runPolicy: {},
    nodes,
    edges,
    ...extra,
  };
}

function simpleDoc(
  value: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return rawDoc(
    [
      node("start", "core.start", { value }),
      node("transform", "core.transform", { operation: "uppercase" }),
      node("end", "core.end"),
    ],
    [edge("e1", "start", "transform"), edge("e2", "transform", "end")],
    extra,
  );
}

function customRegistration(
  type: string,
  execute: WorkflowNodeExecutor,
  extra: Partial<WorkflowNodeTypeRegistration> = {},
): WorkflowNodeTypeRegistration {
  return {
    type,
    typeVersion: 1,
    ports: [
      { id: "in", direction: "input", dataType: "any" },
      { id: "out", direction: "output", dataType: "any" },
    ],
    execute,
    ...extra,
  };
}

async function openRuntime(
  options: Parameters<typeof createWorkflowRuntime>[0],
): Promise<WorkflowRuntime> {
  const runtime = await createWorkflowRuntime(options);
  createdRuntimes.push(runtime);
  return runtime;
}

function readAllStateText(baseDir: string): string {
  const stateRoot = join(baseDir, "kveria-state", "workflows");
  const fallbackRoot = join(baseDir, "kveria-state");
  const target = existsSync(stateRoot) ? stateRoot : fallbackRoot;
  if (!existsSync(target)) {
    return "";
  }
  const chunks: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        walk(full);
      } else {
        chunks.push(readFileSync(full).toString("utf8"));
      }
    }
  };
  walk(target);
  return chunks.join("\n");
}

afterEach(() => {
  while (createdRuntimes.length > 0) {
    const runtime = createdRuntimes.pop();
    try {
      runtime?.dispose();
    } catch {
      // Already disposed.
    }
  }
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("durable workflow runtime", () => {
  test("creates, validates, runs a serialized .kvflow, streams events, and persists run history across restarts", async () => {
    const baseDir = makeTempDir();
    const env = makeEnv(baseDir);
    let tick = 0;
    const runtime = await openRuntime({
      env,
      nowIso: () => `2026-12-19T00:00:${String(tick).padStart(2, "0")}.000Z`,
      nowMs: () => 1000 + tick * 10,
    });
    const raw = rawDoc(
      [
        node("start", "core.start", { variable: "who" }),
        node("transform", "core.transform", { operation: "uppercase" }),
        node("end", "core.end"),
      ],
      [edge("e1", "start", "transform"), edge("e2", "transform", "end")],
      {
        id: "sample-flow",
        name: "Sample Flow",
        variables: [{ name: "who", type: "string", required: true }],
      },
    );
    const created = runtime.create(raw);
    expect(created.id).toBe("sample-flow");
    const serialized = serializeWorkflowDocument(created);
    const invalid = runtime.validate({ document: { format: "bad" } });
    expect(invalid.valid).toBe(false);
    expect(invalid.issues.length).toBeGreaterThan(0);
    const invalidJson = runtime.validate({ document: "{not-json" });
    expect(invalidJson.valid).toBe(false);
    expect(invalidJson.issues[0]?.code).toBe("INVALID_JSON");

    const events: WorkflowRuntimeEvent[] = [];
    runtime.subscribe((event) => events.push(event));
    const databaseFile = join(
      env.KVERIA_STATE_PATH,
      "workflows",
      "workflows.sqlite",
    );
    expect(existsSync(databaseFile)).toBe(true);

    const started = await runtime.run({
      document: serialized,
      inputs: { who: "Kveria" },
      seed: 7,
    });
    expect(started.status).toBe("running");
    expect(started.workflowId).toBe("sample-flow");
    expect(started.seed).toBe(7);
    tick += 1;
    const completed = await runtime.waitForRun(started.runId);
    expect(completed.status).toBe("completed");
    expect(completed.output).toBe("KVERIA");
    expect(completed.error).toBeNull();
    expect(completed.nodeTraces).toHaveLength(3);
    expect(
      completed.nodeTraces.every((trace) => trace.status === "succeeded"),
    ).toBe(true);
    expect(completed.checkpoint?.completed).toHaveProperty("end");
    expect(completed.inputs).toEqual({ who: "Kveria" });
    expect(completed.variables).toEqual({ who: "Kveria" });
    expect(existsSync(databaseFile)).toBe(true);
    expect(events.map((event) => event.type)).toEqual([
      "run_started",
      "node_started",
      "node_completed",
      "node_started",
      "node_completed",
      "node_started",
      "node_completed",
      "run_completed",
    ]);
    const runEvent = events[events.length - 1];
    expect(runEvent?.type).toBe("run_completed");
    if (runEvent?.type === "run_completed") {
      expect(runEvent.outputPreview).toContain("KVERIA");
    }

    const fetched = await runtime.getRun(started.runId);
    expect(fetched?.status).toBe("completed");
    expect(fetched?.output).toBe("KVERIA");
    expect(runtime.listRuns()).toHaveLength(1);
    runtime.dispose();

    const restarted = await openRuntime({ env });
    const reloaded = restarted.getRun(started.runId);
    expect(reloaded?.status).toBe("completed");
    expect(reloaded?.output).toBe("KVERIA");
    expect(reloaded?.nodeTraces).toHaveLength(3);
    expect(reloaded?.checkpoint?.completed).toHaveProperty("end");

    const unknownNodeDoc = rawDoc(
      [node("future", "vendor.unknownNode", { x: 1 })],
      [],
    );
    const validation = restarted.validate({
      document: unknownNodeDoc,
      requireRegisteredNodeTypes: true,
    });
    expect(validation.valid).toBe(false);
    expect(validation.issues.map((issue) => issue.code)).toContain(
      "UNSUPPORTED_NODE",
    );
    const beforeRuns = restarted.listRuns();
    await expect(
      restarted.run({ document: unknownNodeDoc }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_NODE" });
    expect(restarted.listRuns()).toHaveLength(beforeRuns.length);
    expect(() => restarted.create({ format: "wrong" })).toThrow();
  });

  test("redacts secrets and host absolute paths from events, traces, logs, artifacts, run records, and SQLite state", async () => {
    const baseDir = makeTempDir();
    const env = makeEnv(baseDir);
    const secret = "super-secret-token-123";
    const hostPath = "/home/alice/private-notes.txt";
    const leakySecret = secret;
    const leakyPath = hostPath;
    const leaky: WorkflowNodeExecutor = async (context) => {
      context.log("warn", `using ${secret} at ${hostPath}`, {
        token: secret,
        safe: "ok",
      });
      return {
        output: {
          blob: `${secret} ${hostPath} ${"x".repeat(300)}`,
          nested: { value: hostPath },
        },
      };
    };
    const failing: WorkflowNodeExecutor = () => {
      throw new Error(`failed with ${leakySecret} at ${leakyPath}`);
    };
    const runtime = await openRuntime({
      env,
      knownSecrets: [secret],
      maxInlineOutputBytes: 64,
      nodeTypes: [
        customRegistration("test.leaky", leaky, { cacheable: false }),
        customRegistration("test.leakyFail", failing, { cacheable: false }),
      ],
    });
    const events: WorkflowRuntimeEvent[] = [];
    runtime.subscribe((event) => events.push(event));
    const doc = rawDoc(
      [
        node("start", "core.start", { variable: "prompt" }),
        node("leaky", "test.leaky"),
        node("end", "core.end"),
      ],
      [edge("e1", "start", "leaky"), edge("e2", "leaky", "end")],
      {
        id: "leaky-flow",
        name: "Leaky Flow",
        variables: [{ name: "prompt", type: "string" }],
      },
    );
    const completed = await runtime.runAndWait({
      document: doc,
      inputs: { prompt: `${secret} ${hostPath}` },
    });
    expect(completed.status).toBe("completed");
    const recordJson = JSON.stringify(completed);
    expect(recordJson).not.toContain(secret);
    expect(recordJson).not.toContain("/home/alice");
    expect(recordJson).toContain("[REDACTED");
    expect(completed.logs).toHaveLength(1);
    expect(completed.logs[0]?.message).not.toContain(secret);
    expect(completed.logs[0]?.message).not.toContain("/home/alice");
    const eventsJson = JSON.stringify(events);
    expect(eventsJson).not.toContain(secret);
    expect(eventsJson).not.toContain("/home/alice");

    const output = completed.output as unknown as {
      readonly $artifact?: boolean;
      readonly ref?: string;
    };
    expect(output.$artifact).toBe(true);
    expect(typeof output.ref).toBe("string");
    if (typeof output.ref === "string") {
      const artifactText = await runtime.readArtifactText(output.ref);
      expect(artifactText).not.toContain(secret);
      expect(artifactText).not.toContain("/home/alice");
      expect(artifactText).toContain("[REDACTED");
    }

    const failed = await runtime.runAndWait({
      document: rawDoc(
        [
          node("start", "core.start", { value: "x" }),
          node("fail", "test.leakyFail"),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "fail"), edge("e2", "fail", "end")],
      ),
    });
    expect(failed.status).toBe("failed");
    expect(failed.error?.message).not.toContain(secret);
    expect(failed.error?.message).not.toContain("/home/alice");
    expect(JSON.stringify(failed)).not.toContain(secret);
    expect(JSON.stringify(failed)).not.toContain("/home/alice");

    runtime.dispose();
    const stateText = readAllStateText(baseDir);
    expect(stateText).not.toContain(secret);
    expect(stateText).not.toContain("/home/alice");
  });

  test("pauses run checkpoints, survives runtime restart, resumes, and supports failed-node resume", async () => {
    const baseDir = makeTempDir();
    const env = makeEnv(baseDir);
    const runtime = await openRuntime({ env });
    const pauseDoc = rawDoc(
      [
        node("start", "core.start", { value: "a" }),
        node("wait", "core.wait", { delayMs: 40 }),
        node("upper", "core.transform", { operation: "uppercase" }),
        node("end", "core.end"),
      ],
      [
        edge("e1", "start", "wait"),
        edge("e2", "wait", "upper"),
        edge("e3", "upper", "end"),
      ],
    );
    const started = await runtime.run({ document: pauseDoc });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const paused = await runtime.pause(started.runId);
    expect(paused.paused).toBe(true);
    expect(paused.status).toBe("paused");
    const pausedRecord = runtime.getRun(started.runId);
    expect(pausedRecord?.status).toBe("paused");
    expect(pausedRecord?.checkpoint?.completed).toHaveProperty("start");
    expect(pausedRecord?.checkpoint?.completed).toHaveProperty("wait");
    expect(pausedRecord?.checkpoint?.completed).not.toHaveProperty("upper");
    runtime.dispose();

    const restarted = await openRuntime({ env });
    const resumed = await restarted.resume(started.runId);
    expect(resumed.status).toBe("running");
    const completed = await restarted.waitForRun(started.runId);
    expect(completed.status).toBe("completed");
    expect(completed.output).toBe("A");
    expect(completed.nodeTraces.map((trace) => trace.nodeId)).toEqual([
      "start",
      "wait",
      "upper",
      "end",
    ]);

    let fail = true;
    const resumeNode: WorkflowNodeExecutor = (context) => {
      if (fail) {
        throw new Error("boom");
      }
      return { output: context.inputs.in ?? null };
    };
    const restarted2 = await openRuntime({
      env,
      nodeTypes: [
        customRegistration("test.resumeNode", resumeNode, { cacheable: false }),
      ],
    });
    const failDoc = rawDoc(
      [
        node("start", "core.start", { value: "recover" }),
        node("resume", "test.resumeNode"),
        node("end", "core.end"),
      ],
      [edge("e1", "start", "resume"), edge("e2", "resume", "end")],
    );
    const failed = await restarted2.runAndWait({ document: failDoc });
    expect(failed.status).toBe("failed");
    expect(failed.error?.code).toBe("NODE_FAILED");
    expect(failed.checkpoint?.completed).toHaveProperty("start");
    await expect(restarted2.resume(failed.runId)).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
    fail = false;
    await restarted2.resume(failed.runId, { fromFailedNode: true });
    const recovered = await restarted2.waitForRun(failed.runId);
    expect(recovered.status).toBe("completed");
    expect(recovered.output).toBe("recover");
    expect(
      recovered.nodeTraces
        .filter((trace) => trace.nodeId === "resume")
        .map((trace) => trace.status),
    ).toEqual(["failed", "succeeded"]);
  });

  test("cancels cooperatively and isolates concurrent runs and subscriptions", async () => {
    const baseDir = makeTempDir();
    const env = makeEnv(baseDir);
    const runtime = await openRuntime({ env });
    const makeWaitDoc = (delayMs: number) =>
      rawDoc(
        [
          node("start", "core.start", { value: "v" }),
          node("wait", "core.wait", { delayMs }),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "wait"), edge("e2", "wait", "end")],
      );
    const short = await runtime.run({ document: makeWaitDoc(50) });
    const long = await runtime.run({ document: makeWaitDoc(1000) });
    const shortEvents: WorkflowRuntimeEvent[] = [];
    runtime.subscribe((event) => shortEvents.push(event), {
      runId: short.runId,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const cancelled = await runtime.cancel(long.runId);
    expect(cancelled).toEqual({
      runId: long.runId,
      cancelled: true,
      status: "cancelled",
    });
    const longRecord = runtime.getRun(long.runId);
    expect(longRecord?.status).toBe("cancelled");
    expect(longRecord?.error?.code).toBe("CANCELLED");
    const shortRecord = await runtime.waitForRun(short.runId);
    expect(shortRecord.status).toBe("completed");
    expect(shortRecord.output).toBe("v");
    expect(shortEvents.every((event) => event.runId === short.runId)).toBe(
      true,
    );
    expect(shortEvents.some((event) => event.type === "run_completed")).toBe(
      true,
    );
    const cancelledRecord = await runtime.runAndWait({
      document: makeWaitDoc(500),
    });
    expect(cancelledRecord.status).toBe("completed");
    await expect(runtime.cancel("missing-run")).rejects.toMatchObject({
      code: "RUN_NOT_FOUND",
    });
  });

  test("persists deterministic cache entries, honors TTL and invalidation, and never caches side-effectful nodes", async () => {
    const baseDir = makeTempDir();
    const env = makeEnv(baseDir);
    let currentMs = 1000;
    let calls = 0;
    const cachedNode: WorkflowNodeExecutor = (context) => {
      calls += 1;
      return { output: { input: context.inputs.in ?? null, call: calls } };
    };
    const nodeTypes = [
      customRegistration("test.cached", cachedNode, { cacheable: true }),
    ];
    const runtime = await openRuntime({
      env,
      nowMs: () => currentMs,
      nowIso: () => new Date(currentMs).toISOString(),
      nodeTypes,
    });
    const cachedDoc = rawDoc(
      [
        node("start", "core.start", { value: "alpha" }),
        node("cached", "test.cached", {}, { cache: { ttlMs: 100 } }),
        node("end", "core.end"),
      ],
      [edge("e1", "start", "cached"), edge("e2", "cached", "end")],
    );
    const first = await runtime.runAndWait({ document: cachedDoc });
    expect(first.output).toEqual({ input: "alpha", call: 1 });
    expect(calls).toBe(1);
    const second = await runtime.runAndWait({ document: cachedDoc });
    expect(second.output).toEqual({ input: "alpha", call: 1 });
    expect(calls).toBe(1);
    expect(
      second.nodeTraces.find((trace) => trace.nodeId === "cached")?.cacheHit,
    ).toBe(true);
    runtime.dispose();

    let callsRestarted = 0;
    const cachedNodeRestarted: WorkflowNodeExecutor = (context) => {
      callsRestarted += 1;
      return {
        output: {
          input: context.inputs.in ?? null,
          call: calls + callsRestarted,
        },
      };
    };
    const restarted = await openRuntime({
      env,
      nowMs: () => currentMs,
      nowIso: () => new Date(currentMs).toISOString(),
      nodeTypes: [
        customRegistration("test.cached", cachedNodeRestarted, {
          cacheable: true,
        }),
      ],
    });
    const fromPersistedCache = await restarted.runAndWait({
      document: cachedDoc,
    });
    expect(fromPersistedCache.output).toEqual({ input: "alpha", call: 1 });
    expect(callsRestarted).toBe(0);
    expect(
      fromPersistedCache.nodeTraces.find((trace) => trace.nodeId === "cached")
        ?.cacheHit,
    ).toBe(true);

    currentMs += 200;
    const expired = await restarted.runAndWait({ document: cachedDoc });
    expect(callsRestarted).toBe(1);
    expect(
      expired.nodeTraces.find((trace) => trace.nodeId === "cached")?.cacheHit,
    ).toBe(false);

    const invalidatedCount = restarted.invalidateCache({ nodeIds: ["cached"] });
    expect(invalidatedCount).toBeGreaterThanOrEqual(1);
    const afterInvalidate = await restarted.runAndWait({
      document: cachedDoc,
      invalidateNodeIds: ["cached"],
    });
    expect(callsRestarted).toBe(2);
    expect(
      afterInvalidate.nodeTraces.find((trace) => trace.nodeId === "cached")
        ?.cacheHit,
    ).toBe(false);
    const hitAgain = await restarted.runAndWait({ document: cachedDoc });
    expect(callsRestarted).toBe(2);
    expect(
      hitAgain.nodeTraces.find((trace) => trace.nodeId === "cached")?.cacheHit,
    ).toBe(true);

    let sideCalls = 0;
    const sideNode: WorkflowNodeExecutor = (context) => {
      sideCalls += 1;
      return { output: context.config.value ?? null };
    };
    const sideRuntime = await openRuntime({
      env,
      nodeTypes: [
        customRegistration("test.side", sideNode, {
          cacheable: true,
          sideEffectful: true,
        }),
      ],
    });
    const sideDoc = rawDoc(
      [node("side", "test.side", { value: "effect" }), node("end", "core.end")],
      [edge("e1", "side", "end")],
    );
    const sideFirst = await sideRuntime.runAndWait({ document: sideDoc });
    const sideSecond = await sideRuntime.runAndWait({ document: sideDoc });
    expect(sideCalls).toBe(2);
    expect(
      sideFirst.nodeTraces.find((trace) => trace.nodeId === "side")?.cacheHit,
    ).toBe(false);
    expect(
      sideSecond.nodeTraces.find((trace) => trace.nodeId === "side")?.cacheHit,
    ).toBe(false);
  });

  test("enforces budgets, capabilities, artifact caps, and bounded retention pruning", async () => {
    const baseDir = makeTempDir();
    const env = makeEnv(baseDir);
    let calls = 0;
    const usageNode: WorkflowNodeExecutor = (context) => {
      calls += 1;
      return {
        output: context.config.value ?? null,
        usage: { inputTokens: 5, outputTokens: 5, costUsd: 0.6 },
      };
    };
    const capNode: WorkflowNodeExecutor = () => ({ output: "cap" });
    const bigNode: WorkflowNodeExecutor = () => ({ output: "y".repeat(200) });
    const runtime = await openRuntime({
      env,
      capabilities: ["test.cap"],
      maxArtifactBytes: 50,
      maxInlineOutputBytes: 10,
      retention: { maxRuns: 2, maxCacheEntries: 2 },
      nodeTypes: [
        customRegistration("test.usage", usageNode, { cacheable: false }),
        customRegistration("test.cap", capNode, {
          cacheable: false,
          requiredCapabilities: ["test.cap"],
        }),
        customRegistration("test.big", bigNode, { cacheable: false }),
      ],
    });
    const budgetDoc = rawDoc(
      [
        node("start", "core.start", { value: "x" }),
        node("usage", "test.usage", { value: "budget", cost: 0.6 }),
        node("end", "core.end"),
      ],
      [edge("e1", "start", "usage"), edge("e2", "usage", "end")],
      { runPolicy: { maxCostUsd: 0.5 } },
    );
    const budget = await runtime.runAndWait({ document: budgetDoc });
    expect(budget.status).toBe("failed");
    expect(budget.error?.code).toBe("BUDGET_EXCEEDED");
    expect(
      budget.nodeTraces.find((trace) => trace.nodeId === "usage")?.usage
        .costUsd,
    ).toBe(0.6);

    const capDoc = rawDoc(
      [node("cap", "test.cap"), node("end", "core.end")],
      [edge("e1", "cap", "end")],
    );
    const allowed = await runtime.runAndWait({ document: capDoc });
    expect(allowed.status).toBe("completed");
    expect(allowed.output).toBe("cap");

    const deniedRuntime = await openRuntime({
      env: makeEnv(makeTempDir()),
      nodeTypes: [
        customRegistration("test.cap", capNode, {
          cacheable: false,
          requiredCapabilities: ["test.cap"],
        }),
      ],
    });
    const denied = await deniedRuntime.runAndWait({ document: capDoc });
    expect(denied.status).toBe("failed");
    expect(denied.error?.code).toBe("CAPABILITY_DENIED");

    const tooBigDoc = rawDoc(
      [node("big", "test.big"), node("end", "core.end")],
      [edge("e1", "big", "end")],
    );
    const tooBig = await runtime.runAndWait({ document: tooBigDoc });
    expect(tooBig.status).toBe("failed");
    expect(tooBig.error?.code).toBe("LIMIT_EXCEEDED");

    for (let index = 0; index < 3; index += 1) {
      const record = await runtime.runAndWait({
        document: simpleDoc(`run-${index}`),
      });
      expect(record.status).toBe("completed");
    }
    const runs = runtime.listRuns();
    expect(runs.length).toBeLessThanOrEqual(2);
    expect(runs.some((run) => run.output === "RUN-0")).toBe(false);
    expect(runs.some((run) => run.output === "RUN-2")).toBe(true);
    const report = await runtime.prune();
    expect(report.referencedArtifacts).toBeGreaterThanOrEqual(0);

    const artifactStore = createWorkflowArtifactStore({
      rootDir: join(baseDir, "artifact-store"),
      maxArtifactBytes: 10,
    });
    const stored = await artifactStore.put("hello", {
      mimeType: "application/json",
    });
    expect(stored.ref).toMatch(
      /^workflow-artifacts\/[0-9a-f]{2}\/[0-9a-f]{64}$/,
    );
    expect(stored.byteLength).toBe(5);
    const dedup = await artifactStore.put("hello");
    expect(dedup.deduplicated).toBe(true);
    expect(await artifactStore.getText(stored.sha256)).toBe("hello");
    expect(artifactStore.resolveRef(stored.ref)).toContain(stored.sha256);
    expect(() =>
      artifactStore.resolveRef("workflow-artifacts/aa/../../../escape"),
    ).toThrow();
    expect(() =>
      artifactStore.resolveRef("other/aa/" + "a".repeat(64)),
    ).toThrow();
    await expect(artifactStore.put("01234567890")).rejects.toMatchObject({
      code: "LIMIT_EXCEEDED",
    });
    const referenced = new Set([stored.sha256]);
    const store2 = createWorkflowArtifactStore({
      rootDir: join(baseDir, "artifact-store-2"),
    });
    const oldArtifact = await store2.put("old-unreferenced");
    const keptArtifact = await store2.put("kept-referenced");
    const pruneReport = await store2.prune({
      referencedHashes: new Set([keptArtifact.sha256]),
      maxTotalBytes: 0,
      maxAgeMs: 0,
      nowMs: Date.now() + 1000,
    });
    expect(pruneReport.deletedSha256).toContain(oldArtifact.sha256);
    expect(pruneReport.deletedSha256).not.toContain(keptArtifact.sha256);
    expect(await store2.getText(keptArtifact.sha256)).toBe("kept-referenced");
    expect(await store2.delete(keptArtifact.sha256)).toBe(true);
    expect(await store2.delete(keptArtifact.sha256)).toBe(false);
    expect(await store2.list()).toHaveLength(0);
  });
});
