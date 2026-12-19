import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { createQuickstartVaultManifest } from "@kveria/core";
import {
  createWorkbenchStore,
  type KveriaRendererBridge,
} from "@kveria/workbench-state";
import { findLeafByPanelKind } from "@kveria/panel-wm";
import {
  createEmptyWorkflowDocument,
  parseWorkflowDocument,
  serializeWorkflowDocument,
  type WorkflowRunRecord,
  type WorkflowRuntimeEvent,
} from "@kveria/workflow/core";

interface MockWorkflowFile {
  content: string;
  readOnly?: boolean;
  sourceRefId: string;
}

interface RunCallLog {
  readonly type: string;
  readonly runId?: string;
  readonly payload?: unknown;
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function makeRunRecord(
  runId: string,
  workflowId: string,
  status: WorkflowRunRecord["status"],
  overrides: Partial<WorkflowRunRecord> = {},
): WorkflowRunRecord {
  return {
    runId,
    workflowId,
    workflowName: "Workflow",
    documentSha256: "a".repeat(64),
    engineVersion: 1,
    status,
    seed: 0,
    inputs: {},
    variables: {},
    policy: {
      maxDurationMs: 300_000,
      maxCostUsd: 10,
      maxTokens: 1_000_000,
      maxParallelNodes: 4,
      approvalMode: "prompt",
      defaultNodeTimeoutMs: 60_000,
      defaultMaxAttempts: 1,
      defaultRetryBackoffMs: 100,
      defaultRetryBackoffMultiplier: 2,
      failFast: true,
      cacheEnabled: true,
    },
    startedAt: "2026-12-19T00:00:00.000Z",
    updatedAt: "2026-12-19T00:00:01.000Z",
    finishedAt:
      status === "running" || status === "paused"
        ? null
        : "2026-12-19T00:00:01.000Z",
    durationMs: 1000,
    usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5, costUsd: 0.01 },
    error: null,
    output: "done",
    nodeTraces: [
      {
        runId,
        nodeId: "template-1",
        nodeType: "data.template",
        nodeTypeVersion: 1,
        status: "succeeded",
        attempts: 1,
        cacheHit: false,
        startedAt: "2026-12-19T00:00:00.000Z",
        finishedAt: "2026-12-19T00:00:01.000Z",
        durationMs: 1000,
        usage: {
          inputTokens: 2,
          outputTokens: 3,
          totalTokens: 5,
          costUsd: 0.01,
        },
        inputPreview: '{"in":"hi"}',
        outputPreview: "Hello hi",
        artifacts: [],
      },
    ],
    logs: [
      {
        runId,
        nodeId: "template-1",
        level: "info",
        message: "Rendered template",
        timestamp: "2026-12-19T00:00:00.500Z",
      },
    ],
    checkpoint: null,
    ...overrides,
  };
}

function createMockWorkflowBridge(
  files: Map<string, MockWorkflowFile>,
  calls: RunCallLog[] = [],
  runs: Map<string, WorkflowRunRecord> = new Map(),
): KveriaRendererBridge {
  let createSeq = 0;
  let runSeq = 0;
  return {
    readCanvas: async (request) => {
      throw Object.assign(new Error("Canvas missing"), {
        code: "FILE_NOT_FOUND",
      });
    },
    readWorkflow: async (request) => {
      calls.push({ type: "readWorkflow", payload: request });
      const file = files.get(request.filePath);
      if (file === undefined) {
        throw Object.assign(new Error("Workflow missing"), {
          code: "FILE_NOT_FOUND",
        });
      }
      return {
        vaultId: request.vaultId ?? "quickstart-vault",
        filePath: request.filePath,
        content: file.content,
        byteSize: Buffer.byteLength(file.content, "utf8"),
        mtimeMs: 1_700_000_000_000,
        sha256: sha256(file.content),
        readOnly: file.readOnly === true,
        sourceRefId: file.sourceRefId,
      };
    },
    saveWorkflow: async (request) => {
      calls.push({ type: "saveWorkflow", payload: request });
      const file = files.get(request.filePath);
      if (file?.readOnly === true) {
        throw Object.assign(new Error("Read-only source"), {
          code: "SOURCE_READ_ONLY",
        });
      }
      if (request.expectedSha256 !== undefined) {
        if (file === undefined) {
          return {
            ok: false,
            conflict: true,
            code: "SAVE_CONFLICT",
            reason: "file_missing",
            vaultId: request.vaultId ?? "quickstart-vault",
            filePath: request.filePath,
            currentSha256: null,
            diskExists: false,
            reconciled: false,
          };
        }
        const currentSha = sha256(file.content);
        if (currentSha !== request.expectedSha256) {
          return {
            ok: false,
            conflict: true,
            code: "SAVE_CONFLICT",
            reason: "hash_mismatch",
            vaultId: request.vaultId ?? "quickstart-vault",
            filePath: request.filePath,
            currentSha256: currentSha,
            diskExists: true,
            reconciled: false,
          };
        }
      }
      const nextSha = sha256(request.content);
      files.set(request.filePath, {
        content: request.content,
        sourceRefId: file?.sourceRefId ?? "primary-notes",
      });
      return {
        ok: true,
        conflict: false,
        vaultId: request.vaultId ?? "quickstart-vault",
        filePath: request.filePath,
        byteSize: Buffer.byteLength(request.content, "utf8"),
        sha256: nextSha,
        reconciled: true,
      };
    },
    createWorkflow: async (request) => {
      calls.push({ type: "createWorkflow", payload: request });
      createSeq += 1;
      const baseName = request.fileName.endsWith(".kvflow")
        ? request.fileName
        : `${request.fileName}.kvflow`;
      let finalName = baseName;
      if (
        request.autoRenameOnCollision === true &&
        [...files.keys()].some((path) => path.endsWith(`/${finalName}`))
      ) {
        finalName = baseName.replace(/\.kvflow$/, ` ${createSeq}.kvflow`);
      }
      const dir = request.parentDir ?? "/vault";
      const filePath = `${dir}/${finalName}`;
      const content =
        request.content ??
        serializeWorkflowDocument(
          createEmptyWorkflowDocument({
            name: finalName.replace(/\.kvflow$/, ""),
          }),
        );
      files.set(filePath, {
        content,
        sourceRefId: request.sourceRefId ?? "primary-notes",
      });
      return {
        vaultId: request.vaultId ?? "quickstart-vault",
        filePath,
        sourceRefId: request.sourceRefId ?? "primary-notes",
        relativePath: finalName,
      };
    },
    scanVaultTree: async () => {
      const children = [...files.keys()].map((filePath) => ({
        id: `node:primary-notes:${filePath}`,
        parentId: "node:primary-notes:root",
        name: filePath.split("/").pop() ?? filePath,
        path: filePath,
        kind: "workflow" as const,
        status: "synced" as const,
        sourceRefId: "primary-notes",
        access: "read-write" as const,
      }));
      return {
        vaultId: "quickstart-vault",
        nodes: [
          {
            id: "node:primary-notes:root",
            parentId: null,
            name: "Quickstart Vault",
            path: "/vault",
            kind: "folder",
            status: "synced",
            sourceRefId: "primary-notes",
            access: "read-write",
            expanded: true,
            children,
          },
        ],
      };
    },
    runWorkflow: async (request) => {
      runSeq += 1;
      const runId = `run-${runSeq}`;
      const doc = parseWorkflowDocument(JSON.stringify(request.document));
      calls.push({ type: "runWorkflow", runId, payload: request });
      if (!doc.valid || doc.document === null) {
        throw new Error("Invalid workflow document");
      }
      const record = makeRunRecord(runId, doc.document.id, "running", {
        inputs: request.inputs ?? {},
        finishedAt: null,
      });
      runs.set(runId, record);
      return {
        runId,
        workflowId: doc.document.id,
        status: "running",
        startedAt: record.startedAt,
        seed: 0,
      };
    },
    cancelWorkflowRun: async (request) => {
      calls.push({ type: "cancelWorkflowRun", runId: request.runId });
      const run = runs.get(request.runId);
      if (run !== undefined) {
        runs.set(request.runId, { ...run, status: "cancelled" });
      }
      return { runId: request.runId, cancelled: true, status: "cancelled" };
    },
    pauseWorkflowRun: async (request) => {
      calls.push({ type: "pauseWorkflowRun", runId: request.runId });
      const run = runs.get(request.runId);
      if (run !== undefined) {
        runs.set(request.runId, { ...run, status: "paused" });
      }
      return { runId: request.runId, paused: true, status: "paused" };
    },
    resumeWorkflowRun: async (request) => {
      calls.push({
        type: "resumeWorkflowRun",
        runId: request.runId,
        payload: request,
      });
      const run = runs.get(request.runId);
      if (run !== undefined) {
        runs.set(request.runId, {
          ...run,
          status: "running",
        });
      }
      return {
        runId: request.runId,
        workflowId: run?.workflowId ?? "workflow",
        status: "running",
        resumedFromFailedNode: request.fromFailedNode === true,
        startedAt: "2026-12-19T00:00:02.000Z",
      };
    },
    getWorkflowRun: async (request) => {
      calls.push({ type: "getWorkflowRun", runId: request.runId });
      return { run: runs.get(request.runId) ?? null };
    },
    listWorkflowRuns: async (request) => {
      calls.push({ type: "listWorkflowRuns", payload: request });
      const all = [...runs.values()];
      return {
        runs:
          request?.workflowId !== undefined
            ? all.filter((run) => run.workflowId === request.workflowId)
            : all,
      };
    },
  };
}

function makeStore(
  files: Map<string, MockWorkflowFile>,
  calls: RunCallLog[] = [],
  runs: Map<string, WorkflowRunRecord> = new Map(),
) {
  const manifest = createQuickstartVaultManifest("Quickstart Vault", "/vault");
  const bridge = createMockWorkflowBridge(files, calls, runs);
  const store = createWorkbenchStore(
    {
      isFirstLaunch: false,
      locale: "en",
    },
    { getBridge: () => bridge },
  );
  store.setState({
    activeVault: manifest,
    hydrated: true,
    explorerSources: [
      {
        id: "node:primary-notes:root",
        parentId: null,
        name: "Quickstart Vault",
        path: "/vault",
        kind: "folder",
        status: "synced",
        sourceRefId: "primary-notes",
        access: "read-write",
        expanded: true,
        children: [],
      },
    ],
  });
  return { store, bridge, manifest };
}

describe("Workflow workbench state persistence, history, templates, DSL, and runs", () => {
  test("creates, edits with canonical undo/redo, saves with optimistic concurrency, conflicts, and reopens .kvflow", async () => {
    const files = new Map<string, MockWorkflowFile>();
    const calls: RunCallLog[] = [];
    const { store, manifest } = makeStore(files, calls);
    const created = await store
      .getState()
      .createNewWorkflow("Board", undefined, undefined, { title: "Board" });
    expect(created).toBe(true);
    const filePath = "/vault/Board.kvflow";
    expect(files.has(filePath)).toBe(true);
    expect(
      findLeafByPanelKind(store.getState().workspaceLayout.root, "workflow"),
    ).not.toBeNull();
    const idle = store.getState().workflowDocumentsByPath[filePath]!;
    expect(idle.status).toBe("ready");
    expect(idle.dirty).toBe(false);
    expect(idle.document.format).toBe("kveria.workflow");
    expect(store.getState().workflowHistoryByPath[filePath]).toMatchObject({
      canUndo: false,
      canRedo: false,
    });

    const addStart = store.getState().applyWorkflowCommand(
      filePath,
      {
        type: "node/add",
        node: {
          id: "start",
          type: "start",
          typeVersion: 1,
          position: { x: 40, y: 60 },
          config: { value: "hello" },
        },
      },
      "Add start",
    );
    expect(addStart).toBe(true);
    expect(store.getState().workflowDocumentsByPath[filePath]?.dirty).toBe(
      true,
    );
    expect(store.getState().workflowHistoryByPath[filePath]).toMatchObject({
      canUndo: true,
      undoLabel: "Add start",
    });
    expect(
      store.getState().applyWorkflowCommand(
        filePath,
        {
          type: "node/add",
          node: {
            id: "template-1",
            type: "data.template",
            typeVersion: 1,
            position: { x: 280, y: 60 },
            config: { template: "{{input}}!" },
          },
        },
        "Add template",
      ),
    ).toBe(true);
    expect(
      store.getState().applyWorkflowCommand(
        filePath,
        {
          type: "edge/add",
          edge: {
            id: "edge-1",
            source: "start",
            target: "template-1",
            kind: "data",
            sourcePort: "out",
            targetPort: "in",
          },
        },
        "Connect",
      ),
    ).toBe(true);
    expect(
      store.getState().workflowDocumentsByPath[filePath]?.document.edges,
    ).toHaveLength(1);

    const duplicate = store.getState().applyWorkflowCommand(
      filePath,
      {
        type: "node/add",
        node: {
          id: "template-1",
          type: "data.template",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: {},
        },
      },
      "Duplicate id",
    );
    expect(duplicate).toBe(false);
    expect(store.getState().workflowActionErrorByPath[filePath]).toContain(
      "duplicate node id",
    );

    expect(store.getState().undoWorkflowCommand(filePath)).toBe(true);
    expect(
      store.getState().workflowDocumentsByPath[filePath]?.document.edges,
    ).toHaveLength(0);
    expect(store.getState().redoWorkflowCommand(filePath)).toBe(true);
    expect(
      store.getState().workflowDocumentsByPath[filePath]?.document.edges,
    ).toHaveLength(1);

    const saved = await store.getState().saveWorkflowFile(filePath);
    expect(saved).toBe(true);
    expect(store.getState().workflowDocumentsByPath[filePath]?.dirty).toBe(
      false,
    );
    expect(
      store.getState().workflowDocumentsByPath[filePath]?.lastSavedSha256,
    ).toBe(sha256(files.get(filePath)!.content));

    // External edit triggers optimistic concurrency conflict.
    const diskBefore = files.get(filePath)!.content;
    const externalDoc = JSON.parse(diskBefore) as Record<string, unknown>;
    externalDoc.name = "External name";
    const externalContent = `${JSON.stringify(externalDoc, null, 2)}\n`;
    files.set(filePath, {
      content: externalContent,
      sourceRefId: "primary-notes",
    });
    store
      .getState()
      .applyWorkflowCommand(
        filePath,
        { type: "document/update", patch: { name: "Local name" } },
        "Rename local",
      );
    const conflicted = await store.getState().saveWorkflowFile(filePath);
    expect(conflicted).toBe(false);
    expect(
      store.getState().workflowDocumentsByPath[filePath]?.conflict?.source,
    ).toBe("save-conflict");
    expect(
      await store.getState().resolveWorkflowConflictOverwriteDisk(filePath),
    ).toBe(true);
    expect(
      store.getState().workflowDocumentsByPath[filePath]?.conflict,
    ).toBeUndefined();
    const overwritten = parseWorkflowDocument(files.get(filePath)!.content);
    expect(overwritten.document?.name).toBe("Local name");

    // Reopen from a fresh store restores persisted document and history baseline.
    files.set(filePath, {
      content:
        JSON.parse(files.get(filePath)!.content).format === "kveria.workflow"
          ? serializeWorkflowDocument(overwritten.document!)
          : files.get(filePath)!.content,
      sourceRefId: "primary-notes",
    });
    const reopened = makeStore(files, calls);
    reopened.store.setState({ activeVault: manifest });
    await reopened.store.getState().openWorkflowFile(filePath);
    const reopenedEntry =
      reopened.store.getState().workflowDocumentsByPath[filePath]!;
    expect(reopenedEntry.status).toBe("ready");
    expect(reopenedEntry.document.nodes).toHaveLength(2);
    expect(reopenedEntry.document.edges).toHaveLength(1);
    expect(reopenedEntry.lastSavedSha256).toBe(
      sha256(files.get(filePath)!.content),
    );
  });

  test("applies DSL compilation with explicit errors, loads bundled templates, and sends events to error state", async () => {
    const files = new Map<string, MockWorkflowFile>();
    const { store } = makeStore(files);
    await store.getState().createNewWorkflow("DslFlow.kvflow");
    const filePath = "/vault/DslFlow.kvflow";
    const dsl = `kvflow: 1
id: dsl-state
name: DSL State
nodes:
  - id: start
    type: start
    config:
      value: hi
    next: [template]
  - id: template
    type: data.template
    config:
      template: "{{input}} there"
    next: [end]
  - id: end
    type: end
`;
    const importResult = store.getState().applyWorkflowDsl(filePath, dsl);
    expect(importResult.ok).toBe(true);
    const entry = store.getState().workflowDocumentsByPath[filePath]!;
    expect(entry.document.id).toBe("dsl-state");
    expect(entry.document.nodes.map((node) => node.id)).toEqual([
      "start",
      "template",
      "end",
    ]);
    expect(entry.dirty).toBe(true);
    expect(store.getState().undoWorkflowCommand(filePath)).toBe(true);
    expect(
      store.getState().workflowDocumentsByPath[filePath]?.document.id,
    ).toBe("workflow-dslflow");

    const failed = store
      .getState()
      .applyWorkflowDsl(
        filePath,
        "kvflow: 1\nid: bad\nname: Bad\nnodes:\n  - id: a\n    type: nope\n",
      );
    expect(failed.ok).toBe(false);
    expect(failed.errors.length).toBeGreaterThan(0);
    expect(store.getState().workflowActionErrorByPath[filePath]).toContain(
      "DSL_VALIDATION_ERROR",
    );

    const templateCreated = await store
      .getState()
      .createWorkflowFromTemplate("approval-gated-write-note");
    expect(templateCreated).toBe(true);
    const templatePath = Object.keys(
      store.getState().workflowDocumentsByPath,
    ).find((path) => path.endsWith("/approval-gated-write-note.kvflow"));
    expect(templatePath).toBeDefined();
    const templateEntry =
      store.getState().workflowDocumentsByPath[templatePath as string];
    expect(templateEntry?.document.id).toBe(
      "template-approval-gated-write-note",
    );
    expect(templateEntry?.document.nodes.length).toBeGreaterThan(2);
    expect(
      await store.getState().createWorkflowFromTemplate("missing-template"),
    ).toBe(false);
  });

  test("orchestrates run start, streamed events, pause/cancel/resume, retries, run-from-here, cache invalidation, and external changes", async () => {
    const files = new Map<string, MockWorkflowFile>();
    const calls: RunCallLog[] = [];
    const runs = new Map<string, WorkflowRunRecord>();
    const { store } = makeStore(files, calls, runs);
    await store.getState().createNewWorkflow("RunFlow.kvflow");
    const filePath = "/vault/RunFlow.kvflow";
    const applied = store.getState().applyWorkflowDsl(
      filePath,
      `kvflow: 1
id: run-flow
name: Run Flow
variables:
  - name: who
    type: string
    defaultValue: Kveria
nodes:
  - id: start
    type: start
    config:
      variable: who
    next: [template]
  - id: template
    type: data.template
    config:
      template: "Hello {{input}}"
    next: [end]
  - id: end
    type: end
`,
    );
    expect(applied.ok).toBe(true);
    expect(await store.getState().refreshWorkflowRuns(filePath)).toBe(true);

    const runId = await store.getState().startWorkflowRun(filePath, {
      who: "Kveria",
    });
    expect(runId).toBe("run-1");
    expect(store.getState().workflowActiveRunIdByPath[filePath]).toBe("run-1");
    expect(store.getState().workflowRunsByPath[filePath]).toHaveLength(1);

    const events: WorkflowRuntimeEvent[] = [
      {
        type: "run_started",
        runId: "run-1",
        workflowId: "run-flow",
        seed: 0,
        timestamp: "2026-12-19T00:00:00.000Z",
      },
      {
        type: "node_started",
        runId: "run-1",
        workflowId: "run-flow",
        nodeId: "template",
        nodeType: "data.template",
        nodeTypeVersion: 1,
        attempt: 1,
        timestamp: "2026-12-19T00:00:00.100Z",
      },
      {
        type: "node_log",
        runId: "run-1",
        workflowId: "run-flow",
        nodeId: "template",
        level: "info",
        message: "Rendered",
        timestamp: "2026-12-19T00:00:00.200Z",
      },
      {
        type: "node_completed",
        runId: "run-1",
        workflowId: "run-flow",
        nodeId: "template",
        nodeType: "data.template",
        nodeTypeVersion: 1,
        attempts: 1,
        cacheHit: false,
        durationMs: 12,
        usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3, costUsd: 0 },
        outputPreview: "Hello Kveria",
        artifacts: [],
        timestamp: "2026-12-19T00:00:00.300Z",
      },
      {
        type: "run_completed",
        runId: "run-1",
        workflowId: "run-flow",
        durationMs: 1000,
        usage: {
          inputTokens: 2,
          outputTokens: 3,
          totalTokens: 5,
          costUsd: 0.01,
        },
        outputPreview: "Hello Kveria",
        timestamp: "2026-12-19T00:00:01.000Z",
      },
    ];
    for (const event of events) {
      store.getState().handleWorkflowEvent(event);
    }
    expect(
      store.getState().workflowRunEventsById["run-1"]?.map((item) => item.type),
    ).toEqual(events.map((item) => item.type));
    expect(store.getState().workflowRunsByPath[filePath]?.[0]?.status).toBe(
      "completed",
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      store.getState().workflowRunsByPath[filePath]?.[0]?.nodeTraces[0]
        ?.outputPreview,
    ).toBe("Hello hi");

    expect(await store.getState().pauseWorkflowRun("run-1")).toBe(true);
    expect(await store.getState().resumeWorkflowRun("run-1")).toBe(true);
    expect(await store.getState().cancelWorkflowRun("run-1")).toBe(true);

    runs.set(
      "run-failed",
      makeRunRecord("run-failed", "run-flow", "failed", {
        error: { code: "NODE_FAILED", message: "boom", nodeId: "template" },
      }),
    );
    expect(await store.getState().refreshWorkflowRuns(filePath)).toBe(true);
    expect(
      await store
        .getState()
        .retryWorkflowNode(filePath, "run-failed", "template"),
    ).toBe(true);
    const resumeCall = calls.find(
      (call) =>
        call.type === "resumeWorkflowRun" && call.runId === "run-failed",
    );
    expect(resumeCall?.payload).toMatchObject({
      fromFailedNode: true,
      invalidateNodeIds: ["template"],
    });

    store.getState().clearWorkflowCache(filePath, ["template", "start"]);
    expect(
      store.getState().workflowPendingInvalidationByPath[filePath],
    ).toEqual(["template", "start"]);
    const runFromHere = await store
      .getState()
      .runWorkflowFromHere(filePath, "template");
    expect(runFromHere).not.toBeNull();
    const lastRunCall = calls
      .filter((call) => call.type === "runWorkflow")
      .at(-1);
    expect(lastRunCall?.payload).toMatchObject({
      invalidateNodeIds: ["template", "end"],
    });

    // External change on a clean document reloads without conflict.
    const savedDoc =
      store.getState().workflowDocumentsByPath[filePath]!.document;
    await store.getState().saveWorkflowFile(filePath);
    const externalDoc = { ...savedDoc, name: "External Run Flow" };
    files.set(filePath, {
      content: serializeWorkflowDocument(externalDoc),
      sourceRefId: "primary-notes",
    });
    await store.getState().handleWorkflowExternalChange({
      vaultId: "quickstart-vault",
      events: [
        {
          action: "modified",
          sourceRefId: "primary-notes",
          canonicalPath: filePath,
          relativePath: "RunFlow.kvflow",
          kind: "file",
        } as never,
      ],
      affectedSourceRefIds: ["primary-notes"],
      timestamp: "2026-12-19T00:00:05.000Z",
    });
    expect(
      store.getState().workflowDocumentsByPath[filePath]?.document.name,
    ).toBe("External Run Flow");

    await store.getState().handleWorkflowExternalChange({
      vaultId: "quickstart-vault",
      events: [
        {
          action: "removed",
          sourceRefId: "primary-notes",
          canonicalPath: filePath,
          relativePath: "RunFlow.kvflow",
          kind: "file",
        } as never,
      ],
      affectedSourceRefIds: ["primary-notes"],
      timestamp: "2026-12-19T00:00:06.000Z",
    });
    expect(
      store.getState().workflowDocumentsByPath[filePath]?.deletedOnDisk,
    ).toBe(true);
    expect(await store.getState().saveDeletedWorkflowBackToDisk(filePath)).toBe(
      true,
    );
  });
});
