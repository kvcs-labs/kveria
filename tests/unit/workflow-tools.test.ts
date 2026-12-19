import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnvMap, VaultManifest } from "@kveria/core";
import {
  assertValidWorkflowDocument,
  buildWorkflowAgentTools,
  createWorkflowRuntime,
  createWorkflowToolService,
  scanWorkflowCatalog,
  serializeWorkflowDocument,
  WorkflowError,
  type WorkflowNodeExecutionHost,
  type WorkflowRuntime,
} from "@kveria/workflow";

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
  const dir = mkdtempSync(join(tmpdir(), "kveria-workflow-tools-"));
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

interface Fixture {
  readonly rootDir: string;
  readonly notesDir: string;
  readonly env: EnvMap;
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
}

function makeVaultFixture(): Fixture {
  const rootDir = makeTempDir();
  const notesDir = join(rootDir, "notes");
  mkdirSync(notesDir, { recursive: true });
  writeFileSync(
    join(notesDir, "alpha.md"),
    "# Alpha\nKveria workflows summarize notes safely.\n",
    "utf8",
  );
  const env = makeEnv(rootDir);
  const manifest: VaultManifest = {
    schemaVersion: 1,
    id: "workflow-tools-vault",
    name: "Workflow Tools Vault",
    createdAt: "2026-12-19T00:00:00.000Z",
    relocationHint: "prompt",
    sources: [
      {
        id: "notes",
        label: "Notes",
        rootUri: notesDir,
        includeGlobs: ["**/*.md", "**/*.kvflow", "**/*.kvcanvas"],
        excludeGlobs: [],
        access: "read-write",
      },
    ],
  };
  const manifestPath = join(rootDir, "workflow-tools-vault.vault.jsonc");
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
  return { rootDir, notesDir, env, manifest, manifestPath };
}

function makeDoc(
  nodes: readonly Record<string, unknown>[],
  edges: readonly Record<string, unknown>[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    format: "kveria.workflow",
    schemaVersion: 1,
    engineVersion: 1,
    id: "tools-flow",
    name: "Tools Flow",
    variables: [],
    runPolicy: {},
    nodes,
    edges,
    ...extra,
  };
}

function node(
  id: string,
  type: string,
  config: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    type,
    typeVersion: 1,
    position: { x: 0, y: 0 },
    config,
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

function pureWorkflow(value = "hello"): Record<string, unknown> {
  return makeDoc(
    [
      node("start", "start", { value }),
      node("template", "data.template", { template: "Value={{input}}" }),
      node("end", "end"),
    ],
    [edge("e1", "start", "template"), edge("e2", "template", "end")],
  );
}

function sideEffectWorkflow(): Record<string, unknown> {
  return makeDoc(
    [
      node("start", "start", { value: "Draft content" }),
      node("approval", "human.approval", { decision: "approved" }),
      node("write", "vault.write_note", {
        path: "notes/written.md",
        content: "{{input}}",
      }),
      node("end", "end"),
    ],
    [
      edge("e1", "start", "approval"),
      edge("e2", "start", "write"),
      edge("e3", "approval", "write", "approved", "approval", "approval"),
      edge("e4", "write", "end"),
    ],
    { runPolicy: { approvalMode: "allow" } },
  );
}

async function openRuntime(
  fixture: Fixture,
  host?: WorkflowNodeExecutionHost,
): Promise<WorkflowRuntime> {
  const runtime = await createWorkflowRuntime({
    env: fixture.env,
    ...(host !== undefined ? { host } : {}),
    capabilities: [
      "vault.read",
      "vault.write",
      "qcce.query",
      "canvas.write",
      "agent",
      "agent.acp",
      "llm",
      "plugin.tool",
      "mcp.tool",
    ],
  });
  runtimes.push(runtime);
  return runtime;
}

describe("workflow catalog and tool service", () => {
  test("scans .kvflow files, lists metadata, and validates variables without approval", async () => {
    const fixture = makeVaultFixture();
    const doc = assertValidWorkflowDocument(
      makeDoc(
        [node("start", "start", { variable: "topic" }), node("end", "end")],
        [edge("e1", "start", "end")],
        {
          id: "catalog-flow",
          variables: [
            {
              name: "topic",
              type: "string",
              required: true,
              validation: { minLength: 2, maxLength: 20 },
            },
          ],
        },
      ),
      { requireRegisteredNodeTypes: true },
    );
    writeFileSync(
      join(fixture.notesDir, "catalog-flow.kvflow"),
      serializeWorkflowDocument(doc),
      "utf8",
    );
    writeFileSync(join(fixture.notesDir, "broken.kvflow"), "{not json", "utf8");

    const snapshot = scanWorkflowCatalog({
      vault: {
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      },
      env: fixture.env,
    });
    expect(snapshot.workflows).toHaveLength(1);
    expect(snapshot.workflows[0]?.workflowId).toBe("catalog-flow");
    expect(snapshot.invalid).toHaveLength(1);

    const runtime = await openRuntime(fixture);
    const service = createWorkflowToolService({
      runtime,
      vault: {
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      },
      env: fixture.env,
    });
    const list = await service.list();
    expect(list.workflows[0]?.relativePath).toBe("catalog-flow.kvflow");
    const valid = await service.validate({
      workflowId: "catalog-flow",
      inputs: { topic: "Kveria" },
    });
    expect(valid.valid).toBe(true);
    expect(valid.variables).toEqual({ topic: "Kveria" });
    const invalid = await service.validate({
      workflowId: "catalog-flow",
      inputs: { topic: "x" },
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.issues.some((issue) => issue.path === "inputs")).toBe(true);
    await expect(
      service.validate({ workflowId: "missing-flow" }),
    ).rejects.toBeInstanceOf(WorkflowError);
  });

  test("runs pure workflows, clamps budgets, waits with events, and cancels long runs", async () => {
    const fixture = makeVaultFixture();
    const doc = assertValidWorkflowDocument(
      makeDoc(
        [
          node("start", "start", { value: "hello" }),
          node("template", "data.template", { template: "Value={{input}}" }),
          node("end", "end"),
        ],
        [edge("e1", "start", "template"), edge("e2", "template", "end")],
        {
          id: "budget-flow",
          runPolicy: {
            maxCostUsd: 2,
            maxTokens: 1000,
            maxDurationMs: 10_000,
          },
        },
      ),
      { requireRegisteredNodeTypes: true },
    );
    const runtime = await openRuntime(fixture);
    const service = createWorkflowToolService({
      runtime,
      vault: {
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      },
      env: fixture.env,
      hostBudgetCaps: { maxCostUsd: 1, maxTokens: 900 },
    });
    writeFileSync(
      join(fixture.notesDir, "budget-flow.kvflow"),
      serializeWorkflowDocument(doc),
      "utf8",
    );
    const started = await service.run({
      workflowId: "budget-flow",
      wait: true,
      waitMs: 5000,
      budget: { maxCostUsd: 50, maxTokens: 500, maxDurationMs: 20_000 },
    });
    expect(started.ok).toBe(true);
    if (started.ok) {
      expect(started.effectiveBudget.maxCostUsd).toBe(1);
      expect(started.effectiveBudget.maxTokens).toBe(500);
      expect(started.effectiveBudget.maxDurationMs).toBe(10_000);
      expect(started.clampedBudget).toBe(true);
      expect(started.status).toBe("completed");
      expect(
        started.events?.some((event) => event.type === "run_completed"),
      ).toBe(true);
      const inspected = await service.getRun({ runId: started.runId });
      expect(inspected.ok).toBe(true);
      if (inspected.ok) {
        expect(inspected.run.status).toBe("completed");
        expect(inspected.run.outputPreview).toContain("Value=hello");
        expect(inspected.run.streaming.terminal).toBe(true);
        expect(inspected.run.traceSummary.total).toBeGreaterThan(0);
      }
    }

    // Persist a long-running workflow file and cancel it cooperatively.
    const slowDoc = assertValidWorkflowDocument(
      makeDoc(
        [
          node("start", "start", { value: "slow" }),
          node("delay", "flow.delay", { delayMs: 5000 }),
          node("end", "end"),
        ],
        [edge("e1", "start", "delay"), edge("e2", "delay", "end")],
        { id: "slow-flow" },
      ),
      { requireRegisteredNodeTypes: true },
    );
    writeFileSync(
      join(fixture.notesDir, "slow-flow.kvflow"),
      serializeWorkflowDocument(slowDoc),
      "utf8",
    );
    const slowStarted = await service.run({ workflowId: "slow-flow" });
    expect(slowStarted.ok).toBe(true);
    if (slowStarted.ok) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const cancelled = await service.cancel({ runId: slowStarted.runId });
      expect(cancelled.ok).toBe(true);
      if (cancelled.ok) {
        expect(cancelled.cancelled).toBe(true);
        expect(cancelled.status).toBe("cancelled");
      }
      const run = await service.getRun({ runId: slowStarted.runId });
      expect(run.ok && run.run.status).toBe("cancelled");
    }
  });

  test("rejects invalid/unknown workflows and enforces side-effect approval deny/approve", async () => {
    const fixture = makeVaultFixture();
    let writes = 0;
    const host: WorkflowNodeExecutionHost = {
      writeNote(request) {
        writes += 1;
        return {
          output: { path: request.path, content: request.content ?? "" },
        };
      },
    };
    const runtime = await openRuntime(fixture, host);
    const doc = assertValidWorkflowDocument(
      { ...sideEffectWorkflow(), id: "side-effect" },
      { requireRegisteredNodeTypes: true },
    );
    writeFileSync(
      join(fixture.notesDir, "side-effect.kvflow"),
      serializeWorkflowDocument(doc),
      "utf8",
    );
    const service = createWorkflowToolService({
      runtime,
      vault: {
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      },
      env: fixture.env,
      requireApprovalForSideEffects: true,
    });
    const missingApproval = await service.run({ workflowId: "side-effect" });
    expect(missingApproval.ok).toBe(false);
    if (!missingApproval.ok) {
      expect(missingApproval.error.code).toBe("APPROVAL_REQUIRED");
    }
    expect(writes).toBe(0);

    const deniedService = createWorkflowToolService({
      runtime,
      vault: {
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      },
      env: fixture.env,
      requireApprovalForSideEffects: true,
      requestApproval: () => false,
    });
    const denied = await deniedService.run({ workflowId: "side-effect" });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.error.code).toBe("APPROVAL_DENIED");
    }
    expect(writes).toBe(0);

    let approvalRequests = 0;
    const approvedService = createWorkflowToolService({
      runtime,
      vault: {
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      },
      env: fixture.env,
      requireApprovalForSideEffects: true,
      requestApproval: (request) => {
        approvalRequests += 1;
        expect(request.toolName).toBe("workflow_run");
        expect(request.summary).toContain("Tools Flow");
        return true;
      },
    });
    const approved = await approvedService.run({
      workflowId: "side-effect",
      wait: true,
      waitMs: 5000,
    });
    expect(approved.ok).toBe(true);
    expect(approvalRequests).toBe(1);
    expect(writes).toBe(1);

    const unknown = await approvedService.run({ workflowId: "does-not-exist" });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.error.code).toBe("WORKFLOW_NOT_FOUND");
    }
    const invalid = await approvedService.run({
      document: { format: "unknown" },
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.error.code).toBe("INVALID_DOCUMENT");
    }
  });

  test("authors bounded drafts, rejects scripts/unknown nodes, repairs failed runs, and saves with approval/conflict rules", async () => {
    const fixture = makeVaultFixture();
    const runtime = await openRuntime(fixture);
    let approvalCalls = 0;
    const service = createWorkflowToolService({
      runtime,
      vault: {
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      },
      env: fixture.env,
      requestApproval: (request) => {
        approvalCalls += 1;
        expect(request.toolName).toBe("workflow_save");
        return true;
      },
    });
    const draft = await service.draft({
      description: "Summarize Vault notes",
      name: "Vault Summary",
    });
    expect(draft.ok).toBe(true);
    expect(draft.document.nodes.some((n) => n.type === "vault.search")).toBe(
      true,
    );
    expect(draft.validation.valid).toBe(true);
    await expect(
      service.draft({
        description: "run <script>alert(1)</script>",
      }),
    ).rejects.toMatchObject({ code: "UNSAFE_CONTENT" });
    await expect(
      service.draft({
        plan: {
          nodes: [
            { type: "plugin.tool", config: { pluginId: "x", tool: "y" } },
          ],
        },
      }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_NODE" });

    const saved = await service.save({
      document: draft.document,
      fileName: "vault-summary.kvflow",
    });
    expect(saved.ok).toBe(true);
    expect(approvalCalls).toBe(1);
    expect(saved.relativePath).toBe("vault-summary.kvflow");
    expect(existsSync(join(fixture.notesDir, "vault-summary.kvflow"))).toBe(
      true,
    );
    await expect(
      service.save({
        document: draft.document,
        fileName: "vault-summary.kvflow",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const updated = await service.save({
      document: { ...draft.document, name: "Vault Summary Updated" },
      fileName: "vault-summary.kvflow",
      expectedSha256: saved.sha256,
    });
    expect(updated.created).toBe(false);
    expect(
      readFileSync(join(fixture.notesDir, "vault-summary.kvflow"), "utf8"),
    ).toContain("Vault Summary Updated");
    await expect(
      service.save({
        document: draft.document,
        workflowPath: "../escape.kvflow",
      }),
    ).rejects.toBeInstanceOf(WorkflowError);

    // Failed run repair diagnosis.
    const failedDoc = assertValidWorkflowDocument(
      makeDoc(
        [
          node("start", "start", { value: "hi" }),
          node("llm", "llm.complete", { prompt: "{{input}}" }),
          node("end", "end"),
        ],
        [edge("e1", "start", "llm"), edge("e2", "llm", "end")],
        { id: "repair-flow" },
      ),
      { requireRegisteredNodeTypes: true },
    );
    const failedRun = await runtime.runAndWait({ document: failedDoc });
    expect(failedRun.status).toBe("failed");
    const repair = await service.repair({ failureRunId: failedRun.runId });
    expect(repair.ok).toBe(true);
    expect(repair.diagnosis.errorCode).toBe("CAPABILITY_DENIED");
    expect(repair.suggestions.length).toBeGreaterThan(0);
    const structuralRepair = await service.repair({
      document: {
        ...failedDoc,
        nodes: failedDoc.nodes.map((entry, index) =>
          index === 0 ? { ...entry, position: undefined } : entry,
        ),
      },
    });
    expect(structuralRepair.repaired).toBe(true);
    expect(structuralRepair.changes.length).toBeGreaterThan(0);
  });

  test("builds Agent workflow tools with schema-derived per-workflow inputs and Canvas seed context", async () => {
    const fixture = makeVaultFixture();
    const doc = assertValidWorkflowDocument(
      makeDoc(
        [
          node("start", "start", { variable: "topic" }),
          node("template", "data.template", {
            template: "Topic={{topic}} Canvas={{input}}",
          }),
          node("end", "end"),
        ],
        [edge("e1", "start", "template"), edge("e2", "template", "end")],
        {
          id: "seeded-flow",
          variables: [
            {
              name: "topic",
              type: "string",
              required: true,
              validation: { minLength: 1, maxLength: 64 },
            },
            {
              name: "canvasPath",
              type: "string",
              defaultValue: "",
            },
          ],
        },
      ),
      { requireRegisteredNodeTypes: true },
    );
    writeFileSync(
      join(fixture.notesDir, "seeded-flow.kvflow"),
      serializeWorkflowDocument(doc),
      "utf8",
    );
    const runtime = await openRuntime(fixture);
    const tools = await buildWorkflowAgentTools({
      runtime,
      vault: {
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      },
      env: fixture.env,
      sessionCaps: new Set(["vault:read", "vault:write"]),
      checkLatticeCapability: () => ({
        verdict: "allow",
        reasonCode: "TEST_ALLOW",
      }),
      canvasContext: {
        sourceRefId: "notes",
        relativePath: "boards/research.kvcanvas",
        selection: { nodeIds: ["n1"], summary: "Selected note" },
      },
    });
    const names = tools.map((tool) => tool.name);
    expect(names).toContain("workflow_list");
    expect(names).toContain("workflow_validate");
    expect(names).toContain("workflow_run");
    expect(names).toContain("workflow_get_run");
    expect(names).toContain("workflow_cancel");
    expect(names).toContain("workflow_draft");
    expect(names).toContain("workflow_repair");
    expect(names).toContain("workflow_save");
    const perWorkflow = tools.find((tool) =>
      tool.name.startsWith("workflow_run_seeded_flow"),
    );
    expect(perWorkflow).toBeDefined();
    const schema = perWorkflow?.parametersSchema as {
      properties?: Record<string, Record<string, unknown>>;
      required?: readonly string[];
    };
    expect(schema.properties?.topic?.type).toBe("string");
    expect(schema.properties?.topic?.maxLength).toBe(64);
    expect(schema.required).toContain("topic");
    expect(perWorkflow?.requiresApproval).toBe(false);
    const generic = tools.find((tool) => tool.name === "workflow_run");
    expect(generic?.requiresApproval).toBe(true);
    const runResult = await perWorkflow?.execute(
      { topic: "Kveria" },
      undefined,
    );
    expect(runResult).toMatchObject({ ok: true });
    expect((runResult as { status?: string }).status).toBe("running");
    const listResult = await tools
      .find((tool) => tool.name === "workflow_list")
      ?.execute({}, undefined);
    expect(listResult).toMatchObject({ ok: true, count: 1 });
    const validateResult = await tools
      .find((tool) => tool.name === "workflow_validate")
      ?.execute(
        { workflowId: "seeded-flow", inputs: { topic: "x" } },
        undefined,
      );
    expect(validateResult).toMatchObject({ ok: true, valid: true });
  });
});
