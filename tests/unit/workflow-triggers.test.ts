import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnvMap } from "@kveria/core";
import {
  createWorkflowRuntime,
  createWorkflowToolService,
  createWorkflowToolTriggerDelegate,
  computeNextWorkflowScheduleFireMs,
  matchesWorkflowTriggerPath,
  parseWorkflowCronExpression,
  validateWorkflowTriggerConfig,
  WORKFLOW_ENGINE_VERSION,
  WORKFLOW_FORMAT,
  WORKFLOW_SCHEMA_VERSION,
  WORKFLOW_TRIGGER_LIMITS,
  type WorkflowNodeExecutor,
  type WorkflowNodeTypeRegistration,
  type WorkflowRuntime,
  type WorkflowTriggerRunDelegate,
  type WorkflowTriggerTimers,
} from "@kveria/workflow";
import {
  resolvePluginContributes,
  validatePluginManifest,
  type PluginManifest,
} from "@kveria/plugin-sdk";
import { parsePluginContributesField } from "@kveria/plugin-host";

const tempDirs: string[] = [];
const runtimes: WorkflowRuntime[] = [];

afterEach(() => {
  while (runtimes.length > 0) {
    try {
      runtimes.pop()?.dispose();
    } catch {
      // Already disposed.
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-workflow-triggers-"));
  tempDirs.push(dir);
  return dir;
}

function makeEnv(baseDir: string): EnvMap {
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
  };
}

function makeDoc(
  extraVariables: readonly Record<string, unknown>[] = [],
  nodes?: readonly Record<string, unknown>[],
): Record<string, unknown> {
  return {
    format: WORKFLOW_FORMAT,
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    engineVersion: WORKFLOW_ENGINE_VERSION,
    id: "trigger-flow",
    name: "Trigger Flow",
    variables: extraVariables,
    runPolicy: {},
    nodes: nodes ?? [
      {
        id: "start",
        type: "core.start",
        typeVersion: 1,
        position: { x: 0, y: 0 },
        config: { value: "scheduled" },
      },
      {
        id: "end",
        type: "core.end",
        typeVersion: 1,
        position: { x: 200, y: 0 },
        config: {},
      },
    ],
    edges: [
      {
        id: "e1",
        source: "start",
        target: "end",
        kind: "data",
        sourcePort: "out",
        targetPort: "in",
      },
    ],
  };
}

function eventVariable(): Record<string, unknown> {
  return { name: "event", type: "json", required: false };
}

class FakeClock {
  now: number;
  nextHandle = 1;
  readonly timers = new Map<
    number,
    {
      readonly at: number;
      readonly callback: () => void | Promise<void>;
    }
  >();

  constructor(startIso = "2026-12-20T09:00:00.000Z") {
    this.now = Date.parse(startIso);
  }

  readonly nowMs = (): number => this.now;
  readonly nowIso = (): string => new Date(this.now).toISOString();

  readonly timerFacade: WorkflowTriggerTimers = {
    setTimeout: (callback, delayMs) => {
      const handle = this.nextHandle;
      this.nextHandle += 1;
      this.timers.set(handle, {
        at: this.now + Math.max(0, delayMs),
        callback,
      });
      return handle;
    },
    clearTimeout: (handle) => {
      this.timers.delete(Number(handle));
    },
  };

  async runDue(): Promise<void> {
    for (let guard = 0; guard < 200; guard += 1) {
      const due = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= this.now)
        .sort((left, right) => left[1].at - right[1].at);
      if (due.length === 0) {
        return;
      }
      const [handle, timer] = due[0]!;
      this.timers.delete(handle);
      await timer.callback();
    }
  }

  async advance(ms: number): Promise<void> {
    this.now += ms;
    await this.runDue();
  }
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 3_000,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error("Timed out waiting for condition.");
}

function readStateText(env: EnvMap): string {
  const root = join(env.KVERIA_STATE_PATH ?? "", "workflows");
  if (!existsSync(root)) {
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
  walk(root);
  return chunks.join("\n");
}

function makeGateNode(gate: {
  readonly promise: Promise<void>;
}): WorkflowNodeTypeRegistration {
  const execute: WorkflowNodeExecutor = async (context) => {
    await gate.promise;
    return { output: { ok: true }, outputs: { out: true } };
  };
  return {
    type: "test.gate",
    typeVersion: 1,
    ports: [
      { id: "in", direction: "input", dataType: "any" },
      { id: "out", direction: "output", dataType: "any" },
    ],
    execute,
  };
}

describe("workflow trigger schedule, cron, glob validation", () => {
  test("validates cron, timezone, catch-up, interval, webhook, and glob configuration", () => {
    const parsed = parseWorkflowCronExpression("*/15 9-17 * * 1-5");
    expect(parsed.minutes).toEqual([0, 15, 30, 45]);
    expect(parsed.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(parsed.daysOfWeek).toEqual([1, 2, 3, 4, 5]);

    const schedule = validateWorkflowTriggerConfig("schedule", {
      schedule: { type: "cron", expression: "0 9 * * *" },
      timezone: "America/New_York",
      catchUp: "skip",
    });
    expect(schedule.config).toMatchObject({
      timezone: "America/New_York",
      catchUp: "skip",
    });
    const next = computeNextWorkflowScheduleFireMs(
      schedule.config as {
        readonly schedule: {
          readonly type: "cron";
          readonly expression: string;
        };
        readonly timezone: string;
      },
      Date.parse("2026-12-20T13:00:00.000Z"),
    );
    // 09:00 America/New_York (EST, UTC-5) = 14:00 UTC.
    expect(new Date(next).toISOString()).toBe("2026-12-20T14:00:00.000Z");
    const dstNext = computeNextWorkflowScheduleFireMs(
      schedule.config as {
        readonly schedule: {
          readonly type: "cron";
          readonly expression: string;
        };
        readonly timezone: string;
      },
      Date.parse("2026-07-01T12:00:00.000Z"),
    );
    // 09:00 America/New_York (EDT, UTC-4) = 13:00 UTC.
    expect(new Date(dstNext).toISOString()).toBe("2026-07-01T13:00:00.000Z");

    expect(() =>
      validateWorkflowTriggerConfig("schedule", {
        schedule: { type: "interval", everyMs: 999 },
        timezone: "UTC",
        catchUp: "skip",
      }),
    ).toThrow();
    expect(() =>
      validateWorkflowTriggerConfig("schedule", {
        schedule: { type: "cron", expression: "61 * * * *" },
        timezone: "UTC",
        catchUp: "skip",
      }),
    ).toThrow();
    expect(() =>
      validateWorkflowTriggerConfig("schedule", {
        schedule: { type: "interval", everyMs: 1_000 },
        timezone: "Not/A_Real_Zone",
        catchUp: "skip",
      }),
    ).toThrow();
    expect(() =>
      validateWorkflowTriggerConfig("schedule", {
        schedule: { type: "interval", everyMs: 1_000 },
        timezone: "UTC",
        catchUp: "always",
      }),
    ).toThrow();

    const watch = validateWorkflowTriggerConfig("file-watch", {
      sourceRefId: "notes",
      includeGlobs: ["**/*.md", "drafts/*"],
      excludeGlobs: ["**/secret*.md"],
      debounceMs: 100,
      eventInputVariable: "event",
    });
    expect(watch.config).toMatchObject({
      sourceRefId: "notes",
      includeGlobs: ["**/*.md", "drafts/*"],
      debounceMs: 100,
    });
    expect(
      matchesWorkflowTriggerPath("notes/a.md", ["**/*.md"], ["secret/*.md"]),
    ).toBe(true);
    expect(
      matchesWorkflowTriggerPath("secret/a.md", ["**/*.md"], ["secret/**"]),
    ).toBe(false);
    expect(matchesWorkflowTriggerPath("image.png", ["**/*.md"], [])).toBe(
      false,
    );

    const webhook = validateWorkflowTriggerConfig("webhook", {
      path: "/hooks/deploy",
      port: 0,
      maxBodyBytes: 1024,
      secret: "a-sufficiently-long-secret",
    });
    expect(webhook.config).toEqual({
      path: "/hooks/deploy",
      bindAddress: "127.0.0.1",
      port: 0,
      maxBodyBytes: 1024,
      idempotencyHeader: "x-kveria-idempotency-key",
    });
    expect(webhook.secret).toBe("a-sufficiently-long-secret");
    expect(() =>
      validateWorkflowTriggerConfig("webhook", {
        path: "no-leading-slash",
        secret: "a-sufficiently-long-secret",
      }),
    ).toThrow();
    expect(() =>
      validateWorkflowTriggerConfig("webhook", {
        path: "/hooks/deploy",
        secret: "short",
      }),
    ).toThrow();
  });

  test("validates plugin trigger lanes requiring approval and capability declarations", () => {
    const makeNode = (overrides: Record<string, unknown>) => ({
      type: "acme.trigger",
      typeVersion: 1,
      label: "Acme Trigger",
      ports: [{ id: "out", direction: "output", dataType: "any" }],
      configSchema: { fields: [] },
      requiredCapabilities: ["vault:read"],
      requiresApproval: true,
      executor: { method: "acme.exec" },
      exportCapabilities: [],
      triggers: { manual: true, schedule: true },
      ...overrides,
    });
    const manifest = (node: Record<string, unknown>, caps = ["vault:read"]) =>
      ({
        id: "org.kveria.acme",
        name: "Acme",
        version: "0.1.0",
        kind: "provider",
        runtime: "js-utility",
        entryPoint: "dist/index.js",
        minKveriaVersion: "0.0.1",
        license: "Apache-2.0",
        capabilities: caps,
        contributes: { workflowNodes: [node] },
      }) as unknown as PluginManifest;

    const valid = validatePluginManifest(manifest(makeNode({})));
    expect(valid.valid).toBe(true);
    expect(
      resolvePluginContributes(manifest(makeNode({})))?.workflowNodes?.[0]
        ?.triggers?.schedule,
    ).toBe(true);

    const fileWatchValid = validatePluginManifest(
      manifest(makeNode({ triggers: { "file-watch": true } }), ["vault:read"]),
    );
    expect(fileWatchValid.valid).toBe(true);

    const webhookValid = validatePluginManifest({
      ...manifest(
        makeNode({
          triggers: { webhook: true },
          requiredCapabilities: ["network:outbound"],
        }),
        ["network:outbound"],
      ),
      networkAllow: ["api.example.com"],
    });
    expect(webhookValid.valid).toBe(true);

    const scheduleNoApproval = validatePluginManifest(
      manifest(
        makeNode({
          requiresApproval: false,
          triggers: { schedule: true },
        }),
      ),
    );
    expect(scheduleNoApproval.valid).toBe(false);
    expect(
      scheduleNoApproval.errors.some((error) => error.includes("schedule")),
    ).toBe(true);

    const fileWatchNoRead = validatePluginManifest(
      manifest(
        makeNode({
          triggers: { "file-watch": true },
          requiredCapabilities: [],
        }),
        [],
      ),
    );
    expect(fileWatchNoRead.valid).toBe(false);
    expect(
      fileWatchNoRead.errors.some((error) => error.includes("file-watch")),
    ).toBe(true);

    const webhookNoNetwork = validatePluginManifest(
      manifest(makeNode({ triggers: { webhook: true } }), ["vault:read"]),
    );
    expect(webhookNoNetwork.valid).toBe(false);
    expect(
      webhookNoNetwork.errors.some((error) => error.includes("webhook")),
    ).toBe(true);

    const parsed = parsePluginContributesField(
      { workflowNodes: [makeNode({})] },
      "contributes",
      { declaredCapabilities: ["vault:read"] },
    );
    expect(parsed?.workflowNodes?.[0]?.triggers?.schedule).toBe(true);
    expect(() =>
      parsePluginContributesField(
        {
          workflowNodes: [
            makeNode({
              requiresApproval: false,
              triggers: { schedule: true },
            }),
          ],
        },
        "contributes",
        { declaredCapabilities: ["vault:read"] },
      ),
    ).toThrow();
  });
});

describe("durable workflow schedule triggers", () => {
  test("fires interval schedules on time, persists next fire, and honors catch-up policies across restart", async () => {
    const baseDir = makeTempDir();
    const env = makeEnv(baseDir);
    const clock = new FakeClock();
    let runtimeRef: WorkflowRuntime | null = null;
    const startedRunIds: string[] = [];
    const runtime = await createWorkflowRuntime({
      env,
      nowIso: clock.nowIso,
      nowMs: clock.nowMs,
      triggers: {
        allowSchedule: true,
        timers: clock.timerFacade,
        createTriggerId: () => "trg-schedule",
        runDelegate: async (request) => {
          const started = await runtimeRef!.startRun({
            document: request.document,
            inputs: request.inputs,
          });
          startedRunIds.push(started.runId);
          return { runId: started.runId };
        },
      },
    });
    runtimes.push(runtime);
    runtimeRef = runtime;
    const created = await runtime.triggers.create({
      document: makeDoc([eventVariable()]),
      kind: "schedule",
      name: "Every second",
      config: {
        schedule: { type: "interval", everyMs: 1_000 },
        timezone: "UTC",
        catchUp: "skip",
        eventInputVariable: "event",
      },
    });
    expect(created.trigger.nextFireAt).toBe("2026-12-20T09:00:01.000Z");
    expect(runtime.triggers.list()).toHaveLength(1);

    await clock.advance(1_000);
    expect(startedRunIds).toHaveLength(1);
    const first = await runtime.waitForRun(startedRunIds[0]!);
    expect(first.status).toBe("completed");
    expect(first.inputs).toMatchObject({
      event: { kind: "schedule", catchUp: false },
    });
    expect(runtime.triggers.get("trg-schedule")?.nextFireAt).toBe(
      "2026-12-20T09:00:02.000Z",
    );

    await clock.advance(1_000);
    expect(startedRunIds).toHaveLength(2);
    await runtime.waitForRun(startedRunIds[1]!);
    const events = runtime.triggers.listEvents({ triggerId: "trg-schedule" });
    expect(events).toHaveLength(2);
    expect(events.every((event) => event.status === "started")).toBe(true);

    // Pause the normal trigger and persist a second catch-up trigger due in the past.
    await runtime.triggers.pause("trg-schedule");
    await runtime.triggers.create({
      triggerId: "trg-catchup",
      document: makeDoc([eventVariable()]),
      kind: "schedule",
      config: {
        schedule: { type: "interval", everyMs: 1_000 },
        timezone: "UTC",
        catchUp: "run-once",
        eventInputVariable: "event",
      },
    });
    runtime.dispose();

    // Reopen after downtime: catch-up run-once fires exactly once.
    const afterDowntime = new FakeClock("2026-12-20T09:00:15.000Z");
    let reopenedRef: WorkflowRuntime | null = null;
    const catchupRunIds: string[] = [];
    const reopened = await createWorkflowRuntime({
      env,
      nowIso: afterDowntime.nowIso,
      nowMs: afterDowntime.nowMs,
      triggers: {
        allowSchedule: true,
        timers: afterDowntime.timerFacade,
        runDelegate: async (request) => {
          const started = await reopenedRef!.startRun({
            document: request.document,
            inputs: request.inputs,
          });
          catchupRunIds.push(started.runId);
          return { runId: started.runId };
        },
      },
    });
    runtimes.push(reopened);
    reopenedRef = reopened;
    await afterDowntime.advance(0);
    expect(catchupRunIds).toHaveLength(1);
    const catchupRun = await reopened.waitForRun(catchupRunIds[0]!);
    expect(catchupRun.inputs.event).toMatchObject({
      kind: "schedule",
      catchUp: true,
    });
    expect(reopened.triggers.get("trg-schedule")?.state).toBe("paused");
    const storedNext = reopened.triggers.get("trg-catchup")?.nextFireAt;
    expect(storedNext).not.toBeNull();
    expect(Date.parse(storedNext ?? "")).toBeGreaterThan(afterDowntime.now);
    expect(
      reopened.triggers.listEvents({ triggerId: "trg-catchup" }),
    ).toHaveLength(1);
    reopened.dispose();

    // Another immediate restart must not duplicate the catch-up event.
    const thirdRunIds: string[] = [];
    let thirdRef: WorkflowRuntime | null = null;
    const third = await createWorkflowRuntime({
      env,
      nowIso: afterDowntime.nowIso,
      nowMs: afterDowntime.nowMs,
      triggers: {
        allowSchedule: true,
        timers: afterDowntime.timerFacade,
        runDelegate: async (request) => {
          const started = await thirdRef!.startRun({
            document: request.document,
            inputs: request.inputs,
          });
          thirdRunIds.push(started.runId);
          return { runId: started.runId };
        },
      },
    });
    runtimes.push(third);
    thirdRef = third;
    await afterDowntime.advance(0);
    expect(thirdRunIds).toHaveLength(0);
    expect(
      third.triggers.listEvents({ triggerId: "trg-catchup" }),
    ).toHaveLength(1);
  });

  test("enforces concurrency limits and releases slots when runs finish", async () => {
    const baseDir = makeTempDir();
    const env = makeEnv(baseDir);
    const clock = new FakeClock();
    let releaseGate = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    let runtimeRef: WorkflowRuntime | null = null;
    const startedRunIds: string[] = [];
    const runtime = await createWorkflowRuntime({
      env,
      nowIso: clock.nowIso,
      nowMs: clock.nowMs,
      nodeTypes: [makeGateNode({ promise: gate })],
      triggers: {
        allowSchedule: true,
        timers: clock.timerFacade,
        createTriggerId: () => "trg-gate",
        runDelegate: async (request) => {
          const started = await runtimeRef!.startRun({
            document: request.document,
            inputs: request.inputs,
          });
          startedRunIds.push(started.runId);
          return { runId: started.runId };
        },
      },
    });
    runtimes.push(runtime);
    runtimeRef = runtime;
    const doc = {
      ...makeDoc(),
      nodes: [
        {
          id: "start",
          type: "core.start",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: { value: "gate" },
        },
        {
          id: "gate",
          type: "test.gate",
          typeVersion: 1,
          position: { x: 100, y: 0 },
          config: {},
        },
        {
          id: "end",
          type: "core.end",
          typeVersion: 1,
          position: { x: 200, y: 0 },
          config: {},
        },
      ],
      edges: [
        {
          id: "e1",
          source: "start",
          target: "gate",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
        {
          id: "e2",
          source: "gate",
          target: "end",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
      ],
    };
    await runtime.triggers.create({
      document: doc,
      kind: "schedule",
      maxConcurrency: 1,
      config: {
        schedule: { type: "interval", everyMs: 1_000 },
        timezone: "UTC",
        catchUp: "skip",
      },
    });
    await clock.advance(1_000);
    expect(startedRunIds).toHaveLength(1);
    await clock.advance(1_000);
    expect(startedRunIds).toHaveLength(1);
    const events = runtime.triggers.listEvents({ triggerId: "trg-gate" });
    expect(events.some((event) => event.status === "throttled")).toBe(true);
    releaseGate();
    const first = await runtime.waitForRun(startedRunIds[0]!);
    expect(first.status).toBe("completed");
    await new Promise((resolve) => setTimeout(resolve, 10));
    await clock.advance(1_000);
    expect(startedRunIds).toHaveLength(2);
  });
});

describe("durable workflow file-watch triggers", () => {
  test("confines watching to SourceRef roots, debounces, ignores symlink escapes, and survives pause/resume/delete", async () => {
    const baseDir = makeTempDir();
    const notesDir = join(baseDir, "notes");
    const externalDir = join(baseDir, "external");
    mkdirSync(notesDir, { recursive: true });
    mkdirSync(externalDir, { recursive: true });
    writeFileSync(join(notesDir, "alpha.md"), "initial\n", "utf8");
    writeFileSync(join(externalDir, "outside.md"), "outside\n", "utf8");
    const externalFile = join(externalDir, "outside.txt");
    writeFileSync(externalFile, "outside\n", "utf8");
    symlinkSync(externalDir, join(notesDir, "escape-dir"));
    symlinkSync(externalFile, join(notesDir, "escape.md"));
    const env = makeEnv(baseDir);
    let runtimeRef: WorkflowRuntime | null = null;
    const runIds: string[] = [];
    const runtime = await createWorkflowRuntime({
      env,
      nowIso: () => "2026-12-20T10:00:00.000Z",
      nowMs: () => Date.parse("2026-12-20T10:00:00.000Z"),
      triggers: {
        allowFileWatch: true,
        sourceRoots: () => [{ sourceRefId: "notes", rootPath: notesDir }],
        createTriggerId: () => "trg-watch",
        runDelegate: async (request) => {
          const started = await runtimeRef!.startRun({
            document: request.document,
            inputs: request.inputs,
          });
          runIds.push(started.runId);
          return { runId: started.runId };
        },
      },
    });
    runtimes.push(runtime);
    runtimeRef = runtime;
    const created = await runtime.triggers.create({
      document: makeDoc([eventVariable()]),
      kind: "file-watch",
      config: {
        sourceRefId: "notes",
        includeGlobs: ["**/*.md", "**/*.txt"],
        debounceMs: 50,
        events: ["add", "change", "delete"],
        eventInputVariable: "event",
      },
    });
    expect(created.trigger.kind).toBe("file-watch");

    await expect(
      runtime.triggers.create({
        document: makeDoc(),
        kind: "file-watch",
        config: {
          sourceRefId: "unregistered",
          includeGlobs: ["**/*"],
          debounceMs: 50,
          events: ["change"],
        },
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });

    writeFileSync(join(notesDir, "alpha.md"), "changed content\n", "utf8");
    writeFileSync(join(notesDir, "beta.md"), "new file\n", "utf8");
    await waitFor(() => runIds.length >= 1);
    const firstRun = await runtime.waitForRun(runIds[0]!);
    const event = firstRun.inputs.event as {
      readonly kind: string;
      readonly sourceRefId: string;
      readonly files: readonly { path: string; change: string }[];
    };
    expect(event.kind).toBe("file-watch");
    expect(event.sourceRefId).toBe("notes");
    expect(event.files.map((file) => file.path).sort()).toEqual([
      "alpha.md",
      "beta.md",
    ]);
    expect(event.files.find((file) => file.path === "alpha.md")?.change).toBe(
      "change",
    );
    expect(event.files.find((file) => file.path === "beta.md")?.change).toBe(
      "add",
    );

    // Out-of-root symlink changes must not produce events.
    await new Promise((resolve) => setTimeout(resolve, 180));
    const countBeforeEscape = runIds.length;
    writeFileSync(join(externalDir, "outside.md"), "escaped update\n", "utf8");
    writeFileSync(externalFile, "escaped file update\n", "utf8");
    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(runIds.length).toBe(countBeforeEscape);

    // Pause tears down watchers; changes are missed until resumed.
    await runtime.triggers.pause("trg-watch");
    writeFileSync(join(notesDir, "alpha.md"), "while paused\n", "utf8");
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(runIds.length).toBe(countBeforeEscape);
    await runtime.triggers.resume("trg-watch");
    writeFileSync(join(notesDir, "alpha.md"), "after resume\n", "utf8");
    await waitFor(() => runIds.length >= countBeforeEscape + 1);
    const resumedRun = await runtime.waitForRun(runIds[runIds.length - 1]!);
    expect(
      (
        resumedRun.inputs.event as {
          readonly files: readonly { path: string }[];
        }
      ).files.some((file) => file.path === "alpha.md"),
    ).toBe(true);

    await runtime.triggers.delete("trg-watch");
    expect(runtime.triggers.list()).toHaveLength(0);
    writeFileSync(join(notesDir, "alpha.md"), "after delete\n", "utf8");
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(runIds.length).toBe(countBeforeEscape + 1);
    runtime.dispose();
  });
});

describe("durable workflow webhook triggers", () => {
  test("requires opt-in, authenticates requests, deduplicates idempotency keys, bounds payloads, and fails closed on air-gap", async () => {
    const baseDir = makeTempDir();
    const env = makeEnv(baseDir);
    let runtimeRef: WorkflowRuntime | null = null;
    let airGapped = false;
    const runIds: string[] = [];
    const runtime = await createWorkflowRuntime({
      env,
      triggers: {
        allowWebhook: false,
        isAirGapped: () => airGapped,
        createTriggerId: () => "trg-hook",
        runDelegate: async (request) => {
          const started = await runtimeRef!.startRun({
            document: request.document,
            inputs: request.inputs,
          });
          runIds.push(started.runId);
          return { runId: started.runId };
        },
      },
    });
    runtimes.push(runtime);
    runtimeRef = runtime;
    const secret = "webhook-super-secret-token-123";
    await expect(
      runtime.triggers.create({
        document: makeDoc(),
        kind: "webhook",
        config: { path: "/hooks/test", secret },
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });
    runtime.dispose();

    const hookRuntime = await createWorkflowRuntime({
      env,
      triggers: {
        allowWebhook: true,
        allowNonLoopbackWebhook: false,
        isAirGapped: () => airGapped,
        createTriggerId: () => "trg-hook",
        runDelegate: async (request) => {
          const started = await runtimeRef2!.startRun({
            document: request.document,
            inputs: request.inputs,
          });
          hookRunIds.push(started.runId);
          return { runId: started.runId };
        },
      },
    });
    let runtimeRef2: WorkflowRuntime | null = hookRuntime;
    const hookRunIds: string[] = [];
    runtimes.push(hookRuntime);
    await expect(
      hookRuntime.triggers.create({
        document: makeDoc(),
        kind: "webhook",
        config: {
          path: "/hooks/test",
          bindAddress: "0.0.0.0",
          secret,
        },
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });
    const created = await hookRuntime.triggers.create({
      document: makeDoc([eventVariable()]),
      kind: "webhook",
      config: {
        path: "/hooks/test",
        port: 0,
        maxBodyBytes: 512,
        eventInputVariable: "event",
        secret,
      },
    });
    const listener = created.trigger.listener;
    expect(listener?.bindAddress).toBe("127.0.0.1");
    expect(listener?.port).toBeGreaterThan(0);
    expect(created.trigger.webhookSecretConfigured).toBe(true);
    expect(JSON.stringify(created.trigger)).not.toContain(secret);
    const url = `http://127.0.0.1:${listener!.port}/hooks/test`;

    const wrongPath = await fetch(
      `http://127.0.0.1:${listener!.port}/hooks/other`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${secret}` },
        body: "{}",
      },
    );
    expect(wrongPath.status).toBe(404);
    const getResponse = await fetch(url);
    expect(getResponse.status).toBe(405);
    const unauthorized = await fetch(url, {
      method: "POST",
      headers: { authorization: "Bearer wrong" },
      body: "{}",
    });
    expect(unauthorized.status).toBe(401);
    const malformed = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      body: "{not-json",
    });
    expect(malformed.status).toBe(400);
    const tooLarge = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      body: JSON.stringify({ payload: "x".repeat(1_000) }),
    });
    expect(tooLarge.status).toBe(413);
    expect(hookRunIds).toHaveLength(0);

    const accepted = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
        "x-kveria-idempotency-key": "deploy-42",
      },
      body: JSON.stringify({ ref: "main", note: "release" }),
    });
    expect(accepted.status).toBe(202);
    const acceptedBody = (await accepted.json()) as {
      readonly ok: boolean;
      readonly runId: string;
    };
    expect(acceptedBody.ok).toBe(true);
    expect(hookRunIds).toHaveLength(1);
    const run = await hookRuntime.waitForRun(acceptedBody.runId);
    expect(run.inputs.event).toEqual({ ref: "main", note: "release" });

    const duplicate = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
        "x-kveria-idempotency-key": "deploy-42",
      },
      body: JSON.stringify({ ref: "main", note: "release" }),
    });
    expect(duplicate.status).toBe(409);
    expect(hookRunIds).toHaveLength(1);

    airGapped = true;
    const blocked = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "x-kveria-idempotency-key": "deploy-43",
      },
      body: "{}",
    });
    expect(blocked.status).toBe(403);
    expect(hookRunIds).toHaveLength(1);
    airGapped = false;

    const events = hookRuntime.triggers.listEvents({
      triggerId: "trg-hook",
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.status).toBe("started");
    const stateText = readStateText(env);
    expect(stateText).not.toContain(secret);
    expect(JSON.stringify(events)).not.toContain("release");

    await hookRuntime.triggers.pause("trg-hook");
    await expect(fetch(url, { method: "POST", body: "{}" })).rejects.toThrow();
    await hookRuntime.triggers.resume("trg-hook");
    const resumedUrl = `http://127.0.0.1:${hookRuntime.triggers.get("trg-hook")?.listener?.port}/hooks/test`;
    const afterResume = await fetch(resumedUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "x-kveria-idempotency-key": "deploy-44",
      },
      body: "{}",
    });
    expect(afterResume.status).toBe(202);
    expect(hookRunIds).toHaveLength(2);
    hookRuntime.dispose();
    await expect(
      fetch(resumedUrl, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}` },
        body: "{}",
      }),
    ).rejects.toThrow();
  });

  test("rate limits webhook invocations per rolling minute", async () => {
    const baseDir = makeTempDir();
    const env = makeEnv(baseDir);
    let runtimeRef: WorkflowRuntime | null = null;
    const runtime = await createWorkflowRuntime({
      env,
      triggers: {
        allowWebhook: true,
        createTriggerId: () => "trg-rate",
        runDelegate: async (request) => {
          const started = await runtimeRef!.startRun({
            document: request.document,
          });
          return { runId: started.runId };
        },
      },
    });
    runtimes.push(runtime);
    runtimeRef = runtime;
    const secret = "rate-limit-secret-token-123";
    const created = await runtime.triggers.create({
      document: makeDoc(),
      kind: "webhook",
      maxConcurrency: 2,
      maxRunsPerMinute: 1,
      config: { path: "/hooks/rate", port: 0, secret },
    });
    const url = `http://127.0.0.1:${created.trigger.listener!.port}/hooks/rate`;
    const first = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "x-kveria-idempotency-key": "one",
      },
      body: "{}",
    });
    expect(first.status).toBe(202);
    const second = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "x-kveria-idempotency-key": "two",
      },
      body: "{}",
    });
    expect(second.status).toBe(429);
    const events = runtime.triggers.listEvents({ triggerId: "trg-rate" });
    expect(events.some((event) => event.status === "rate_limited")).toBe(true);
  });
});

describe("trigger runs respect workflow tool capability and approval boundaries", () => {
  test("routes trigger runs through tool service capabilities and approval, with redacted event failures", async () => {
    const baseDir = makeTempDir();
    const env = makeEnv(baseDir);
    const clock = new FakeClock();
    let runtimeRef: WorkflowRuntime | null = null;
    let delegateRef: WorkflowTriggerRunDelegate | undefined;
    const sideEffectNode: WorkflowNodeTypeRegistration = {
      type: "test.side",
      typeVersion: 1,
      ports: [
        { id: "in", direction: "input", dataType: "any" },
        { id: "out", direction: "output", dataType: "any" },
      ],
      sideEffectful: true,
      requiredCapabilities: ["vault.write"],
      execute: async () => ({ outputs: { out: "written" }, output: "written" }),
    };
    const runtime = await createWorkflowRuntime({
      env,
      nowIso: clock.nowIso,
      nowMs: clock.nowMs,
      nodeTypes: [sideEffectNode],
      triggers: {
        allowSchedule: true,
        timers: clock.timerFacade,
        createTriggerId: () => "trg-side",
        runDelegate: async (request) => {
          if (delegateRef === undefined) {
            throw new Error("delegate missing");
          }
          return await delegateRef(request);
        },
      },
    });
    runtimes.push(runtime);
    runtimeRef = runtime;
    const sideDoc = {
      ...makeDoc(),
      nodes: [
        {
          id: "start",
          type: "core.start",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: { value: "go" },
        },
        {
          id: "side",
          type: "test.side",
          typeVersion: 1,
          position: { x: 100, y: 0 },
          config: {},
        },
        {
          id: "end",
          type: "core.end",
          typeVersion: 1,
          position: { x: 200, y: 0 },
          config: {},
        },
      ],
      edges: [
        {
          id: "e1",
          source: "start",
          target: "side",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
        {
          id: "e2",
          source: "side",
          target: "end",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
      ],
    };
    const serviceNoApproval = createWorkflowToolService({
      runtime,
      env,
      capabilities: ["vault.read", "vault.write", "canvas.write"],
      requireApprovalForSideEffects: true,
    });
    const serviceWithApproval = createWorkflowToolService({
      runtime,
      env,
      capabilities: ["vault.read", "vault.write", "canvas.write"],
      requireApprovalForSideEffects: true,
      requestApproval: () => true,
    });
    delegateRef = createWorkflowToolTriggerDelegate(serviceNoApproval);
    await runtime.triggers.create({
      document: sideDoc,
      kind: "schedule",
      config: {
        schedule: { type: "interval", everyMs: 1_000 },
        timezone: "UTC",
        catchUp: "run-once",
      },
    });
    // First scheduled firing is blocked by host approval boundary.
    await clock.advance(1_000);
    expect(runtime.listRuns()).toHaveLength(0);
    const deniedEvents = runtime.triggers.listEvents({ triggerId: "trg-side" });
    expect(deniedEvents).toHaveLength(1);
    expect(deniedEvents[0]?.status).toBe("denied");
    expect(deniedEvents[0]?.error?.code).toBe("APPROVAL_REQUIRED");
    expect(runtime.triggers.get("trg-side")?.lastError?.code).toBe(
      "APPROVAL_REQUIRED",
    );

    // Once the host approval boundary allows it, the next scheduled firing runs.
    delegateRef = createWorkflowToolTriggerDelegate(serviceWithApproval);
    await clock.advance(1_000);
    await waitFor(() => runtime.listRuns().length === 1, 2_000);
    const events = runtime.triggers.listEvents({ triggerId: "trg-side" });
    expect(events.some((event) => event.status === "started")).toBe(true);

    // Tool-service trigger creation enforces capability boundaries.
    const limitedService = createWorkflowToolService({
      runtime,
      env,
      capabilities: ["vault.read"],
      requireApprovalForSideEffects: false,
    });
    const attempted = await limitedService.createTrigger(
      {
        document: sideDoc,
        kind: "schedule",
        config: {
          schedule: { type: "interval", everyMs: 1_000 },
          timezone: "UTC",
          catchUp: "skip",
        },
      },
      { approvalGranted: true },
    );
    expect(attempted.ok).toBe(false);
    if (attempted.ok === false) {
      expect(attempted.error.code).toBe("CAPABILITY_DENIED");
    }
    void runtimeRef;
  });
});
