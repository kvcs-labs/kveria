import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  IpcProtocolError,
  MAX_WORKFLOW_CONTENT_BYTES,
  registerIpcHandlers,
  type IpcErrorCode,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";
import {
  createWorkflowRuntime,
  serializeWorkflowDocument,
  validateWorkflowDocument,
  WORKFLOW_ENGINE_VERSION,
  WORKFLOW_FORMAT,
  WORKFLOW_SCHEMA_VERSION,
  type WorkflowNodeExecutor,
  type WorkflowRuntimeEvent,
} from "@kveria/workflow";
import { classifyFileKind } from "@kveria/workbench-ui";
import { inferExplorerKindFromName } from "@kveria/workbench-state";

const createdTempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-workflow-ipc-"));
  createdTempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string) {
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

interface InMemoryIpcPair {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
  readonly emitEvent: (channel: string, payload: unknown) => void;
}

function createInMemoryIpcPair(
  senderFrameUrl = "app://kveria/index.html",
): InMemoryIpcPair {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  const listeners = new Map<
    string,
    Set<(event: unknown, payload: unknown) => void>
  >();
  const ipcMain: IpcMainLike = {
    handle(channel, listener) {
      handlers.set(channel, listener);
    },
    removeHandler(channel) {
      handlers.delete(channel);
    },
  };
  const ipcRenderer: IpcRendererLike = {
    async invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        throw new Error(`No IPC handler registered for channel: ${channel}`);
      }
      return await handler({ senderFrame: { url: senderFrameUrl } }, payload);
    },
    on(channel, listener) {
      const set = listeners.get(channel) ?? new Set();
      set.add(listener);
      listeners.set(channel, set);
    },
    removeListener(channel, listener) {
      listeners.get(channel)?.delete(listener);
    },
  };
  const emitEvent = (channel: string, payload: unknown): void => {
    for (const listener of [...(listeners.get(channel) ?? [])]) {
      listener({}, payload);
    }
  };
  return { ipcMain, ipcRenderer, emitEvent };
}

async function expectProtocolError(
  promise: Promise<unknown>,
  code: IpcErrorCode,
): Promise<void> {
  try {
    await promise;
    throw new Error(`Expected IpcProtocolError(${code}) to be thrown.`);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(IpcProtocolError);
    if (error instanceof IpcProtocolError) {
      expect(error.code).toBe(code);
    }
  }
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
    id: "ipc-flow",
    name: "IPC Flow",
    variables: [],
    runPolicy: {},
    nodes,
    edges,
    ...extra,
  };
}

function sampleWorkflowText(value = "hello"): string {
  const raw = rawDoc(
    [
      node("start", "core.start", { value }),
      node("upper", "core.transform", { operation: "uppercase" }),
      node("end", "core.end"),
    ],
    [edge("e1", "start", "upper"), edge("e2", "upper", "end")],
  );
  const validated = validateWorkflowDocument(raw);
  expect(validated.valid).toBe(true);
  return serializeWorkflowDocument(validated.document!);
}

async function waitForRunStatus(
  api: ReturnType<typeof createKveriaPreloadApi>,
  runId: string,
  predicate: (status: string) => boolean,
  timeoutMs = 3000,
): Promise<NonNullable<Awaited<ReturnType<typeof api.getWorkflowRun>>["run"]>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await api.getWorkflowRun({ runId });
    if (result.run !== null && predicate(result.run.status)) {
      return result.run;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for run "${runId}".`);
}

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Workflow Vault persistence & Electron IPC", () => {
  test("creates, validates, reads, saves, conflicts, confines .kvflow files, and exposes workflow file kinds", async () => {
    expect(classifyFileKind("flows/sample.kvflow")).toBe("workflow");
    expect(inferExplorerKindFromName("flows/sample.kvflow")).toBe("workflow");

    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-19T10:00:00.000Z",
      watcherOptions: { enabled: false },
    });
    try {
      const pair = createInMemoryIpcPair();
      const unregister = registerIpcHandlers(pair.ipcMain, host);
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      const vaultRoot = join(tempDir, "workflow-vault");
      const created = await api.createVault({
        name: "Workflow Vault",
        rootPath: vaultRoot,
        initialNoteName: "welcome.md",
        initialNoteContent: "# Welcome\n",
        createdAt: "2026-12-19T10:00:00.000Z",
      });
      const text = sampleWorkflowText();
      const workflow = await api.createWorkflow({
        fileName: "sample",
        content: text,
      });
      expect(workflow.relativePath).toBe("sample.kvflow");
      expect(workflow.filePath.endsWith("sample.kvflow")).toBe(true);
      expect(workflow.sourceRefId).toBe("notes");
      expect(readFileSync(workflow.filePath, "utf8")).toBe(text);

      const defaultCreated = await api.createWorkflow({ fileName: "empty" });
      expect(defaultCreated.relativePath).toBe("empty.kvflow");
      const emptyRead = await api.readWorkflow({
        filePath: defaultCreated.filePath,
      });
      expect(emptyRead.content).toContain('"format": "kveria.workflow"');
      expect(emptyRead.readOnly).toBe(false);

      const tree = await api.scanVaultTree({ vaultId: created.manifest.id });
      type ScanNode = {
        readonly name: string;
        readonly kind: string;
        readonly children?: readonly ScanNode[];
      };
      const flatten = (
        nodes: readonly ScanNode[],
      ): Array<{ name: string; kind: string }> => {
        const out: Array<{ name: string; kind: string }> = [];
        for (const item of nodes) {
          out.push({ name: item.name, kind: item.kind });
          if (item.children !== undefined) {
            out.push(...flatten(item.children));
          }
        }
        return out;
      };
      const scanned = flatten(tree.nodes as readonly ScanNode[]);
      expect(scanned.find((item) => item.name === "sample.kvflow")?.kind).toBe(
        "workflow",
      );

      const read1 = await api.readWorkflow({ filePath: workflow.filePath });
      expect(read1.content).toBe(text);
      expect(read1.byteSize).toBe(Buffer.byteLength(text, "utf8"));
      expect(read1.sha256).toBe(
        createHash("sha256").update(text, "utf8").digest("hex"),
      );

      const nextText = sampleWorkflowText("updated");
      const saved = await api.saveWorkflow({
        filePath: workflow.filePath,
        content: nextText,
        expectedSha256: read1.sha256,
      });
      expect(saved.ok).toBe(true);
      if (saved.ok) {
        expect(saved.sha256).toBe(
          createHash("sha256").update(nextText, "utf8").digest("hex"),
        );
      }
      expect(readFileSync(workflow.filePath, "utf8")).toBe(nextText);

      const externalText = sampleWorkflowText("external");
      writeFileSync(workflow.filePath, externalText, "utf8");
      const externalSha = createHash("sha256")
        .update(externalText, "utf8")
        .digest("hex");
      const conflict = await api.saveWorkflow({
        filePath: workflow.filePath,
        content: sampleWorkflowText("stale"),
        expectedSha256: saved.ok ? saved.sha256 : "",
      });
      expect(conflict).toEqual({
        ok: false,
        conflict: true,
        code: "SAVE_CONFLICT",
        reason: "hash_mismatch",
        vaultId: created.manifest.id,
        filePath: workflow.filePath,
        currentSha256: externalSha,
        diskExists: true,
        reconciled: false,
      });
      rmSync(workflow.filePath);
      const missingConflict = await api.saveWorkflow({
        filePath: workflow.filePath,
        content: nextText,
        expectedSha256: externalSha,
      });
      expect(missingConflict).toEqual({
        ok: false,
        conflict: true,
        code: "SAVE_CONFLICT",
        reason: "file_missing",
        vaultId: created.manifest.id,
        filePath: workflow.filePath,
        currentSha256: null,
        diskExists: false,
        reconciled: false,
      });
      const recreated = await api.saveWorkflow({
        filePath: workflow.filePath,
        content: nextText,
      });
      expect(recreated.ok).toBe(true);

      await expectProtocolError(
        api.saveWorkflow({ filePath: workflow.filePath, content: "not-json" }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.saveWorkflow({
          filePath: workflow.filePath,
          content: JSON.stringify({ format: "wrong", schemaVersion: 1 }),
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.saveWorkflow({
          filePath: workflow.filePath,
          content: " ".repeat(MAX_WORKFLOW_CONTENT_BYTES + 1),
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.createWorkflow({
          fileName: "bad",
          content: JSON.stringify({ format: "wrong" }),
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.createWorkflow({ fileName: "sample.kvflow", content: text }),
        "FILE_EXISTS",
      );
      const overwritten = await api.createWorkflow({
        fileName: "sample.kvflow",
        content: text,
        overwrite: true,
      });
      expect(overwritten.relativePath).toBe("sample.kvflow");

      // Path confinement, extension guard, symlink escape, traversal, missing, size bound.
      const outsideFile = join(tempDir, "outside.kvflow");
      writeFileSync(outsideFile, text, "utf8");
      symlinkSync(outsideFile, join(vaultRoot, "escape.kvflow"));
      await expectProtocolError(
        api.readWorkflow({ filePath: outsideFile }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.readWorkflow({ filePath: `${vaultRoot}/../outside.kvflow` }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.readWorkflow({ filePath: join(vaultRoot, "welcome.md") }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.readWorkflow({ filePath: join(vaultRoot, "escape.kvflow") }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.saveWorkflow({ filePath: outsideFile, content: text }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.readWorkflow({ filePath: join(vaultRoot, "missing.kvflow") }),
        "FILE_NOT_FOUND",
      );
      const oversized = join(vaultRoot, "oversized.kvflow");
      writeFileSync(oversized, text, "utf8");
      truncateSync(oversized, MAX_WORKFLOW_CONTENT_BYTES + 1);
      await expectProtocolError(
        api.readWorkflow({ filePath: oversized }),
        "FILE_TOO_LARGE",
      );
      await expectProtocolError(
        api.createWorkflow({
          parentDir: tempDir,
          fileName: "escape.kvflow",
          content: text,
        }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.createWorkflow({ fileName: "../escape", content: text }),
        "INVALID_PAYLOAD",
      );

      // Read-only SourceRef rejection.
      const roDir = join(tempDir, "ro-workflow-source");
      mkdirSync(roDir, { recursive: true });
      const roPath = join(roDir, "readonly.kvflow");
      writeFileSync(roPath, text, "utf8");
      const currentManifest = host.store.openVaultManifest(
        created.manifestPath,
      ).manifest;
      host.store.saveVaultManifest(
        {
          ...currentManifest,
          sources: [
            ...currentManifest.sources,
            {
              id: "ro-flow",
              label: "Read Only Flow",
              rootUri: roDir,
              includeGlobs: ["**/*.kvflow"],
              excludeGlobs: [],
              access: "read-only" as const,
            },
          ],
        },
        created.manifestPath,
      );
      await api.openVault({ vaultIdOrPath: created.manifest.id });
      const roRead = await api.readWorkflow({ filePath: roPath });
      expect(roRead.readOnly).toBe(true);
      expect(roRead.sourceRefId).toBe("ro-flow");
      await expectProtocolError(
        api.saveWorkflow({ filePath: roPath, content: text }),
        "SOURCE_READ_ONLY",
      );
      await expectProtocolError(
        api.createWorkflow({
          sourceRefId: "ro-flow",
          fileName: "blocked.kvflow",
          content: text,
        }),
        "SOURCE_READ_ONLY",
      );

      // Sender origin guard wraps all workflow channels.
      const evil = createInMemoryIpcPair("app://evil/index.html");
      registerIpcHandlers(evil.ipcMain, host);
      const evilApi = createKveriaPreloadApi(evil.ipcRenderer);
      await expectProtocolError(
        evilApi.readWorkflow({ filePath: roPath }),
        "CAPABILITY_DENIED",
      );
      await expectProtocolError(
        evilApi.saveWorkflow({ filePath: roPath, content: text }),
        "CAPABILITY_DENIED",
      );
      await expectProtocolError(
        evilApi.runWorkflow({ document: sampleWorkflowText() }),
        "CAPABILITY_DENIED",
      );
      unregister();
    } finally {
      host.dispose();
    }
  });

  test("streams runtime events over IPC, persists run history across host restarts, and enforces payload bounds", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-19T11:00:00.000Z",
      watcherOptions: { enabled: false },
    });
    let runId = "";
    try {
      const pair = createInMemoryIpcPair();
      registerIpcHandlers(pair.ipcMain, host);
      host.attachWebContents({
        send(channel, payload) {
          pair.emitEvent(channel, payload);
        },
        isDestroyed: () => false,
      });
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      const workflowText = sampleWorkflowText("ipc");
      const raw = JSON.parse(workflowText) as Record<string, unknown>;
      const vaultRoot = join(tempDir, "runtime-vault");
      await api.createVault({
        name: "Runtime Vault",
        rootPath: vaultRoot,
        initialNoteName: "welcome.md",
        initialNoteContent: "# Welcome\n",
        createdAt: "2026-12-19T11:00:00.000Z",
      });
      const createdFile = await api.createWorkflow({
        fileName: "stream-sample",
        content: workflowText,
      });
      const readFile = await api.readWorkflow({
        filePath: createdFile.filePath,
      });
      const validation = await api.validateWorkflow({
        document: readFile.content,
        requireRegisteredNodeTypes: true,
      });
      expect(validation.valid).toBe(true);
      const invalidValidation = await api.validateWorkflow({
        document: { format: "nope" },
      });
      expect(invalidValidation.valid).toBe(false);
      expect(invalidValidation.issues.length).toBeGreaterThan(0);
      const normalized = await api.createWorkflowDocument({ document: raw });
      expect(normalized.document.format).toBe("kveria.workflow");
      await expectProtocolError(
        api.createWorkflowDocument({ document: { format: "nope" } }),
        "INVALID_DOCUMENT",
      );

      const events: WorkflowRuntimeEvent[] = [];
      api.onWorkflowEvent((event) => {
        events.push(event);
      });
      const started = await api.runWorkflow({
        document: readFile.content,
        inputs: {},
      });
      runId = started.runId;
      const completed = await waitForRunStatus(
        api,
        runId,
        (status) => status !== "running",
      );
      expect(completed.status).toBe("completed");
      expect(completed.output).toBe("IPC");
      expect(completed.nodeTraces).toHaveLength(3);
      expect(completed.checkpoint?.completed).toHaveProperty("end");
      await new Promise((resolve) => setTimeout(resolve, 20));
      const types = events
        .filter((event) => event.runId === runId)
        .map((event) => event.type);
      expect(types).toContain("run_started");
      expect(types).toContain("node_started");
      expect(types).toContain("node_completed");
      expect(types).toContain("run_completed");
      const completedEvent = events.find(
        (event) => event.type === "run_completed" && event.runId === runId,
      );
      expect(completedEvent?.type).toBe("run_completed");
      if (completedEvent?.type === "run_completed") {
        expect(completedEvent.outputPreview).toContain("IPC");
      }
      const databaseFile = join(
        env.KVERIA_STATE_PATH,
        "workflows",
        "workflows.sqlite",
      );
      expect(existsSync(databaseFile)).toBe(true);

      // Payload boundary validation and prototype-pollution rejection.
      await expectProtocolError(
        api.validateWorkflow({} as never),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.validateWorkflow({
          document: " ".repeat(MAX_WORKFLOW_CONTENT_BYTES + 1),
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.runWorkflow({
          document: JSON.parse('{"__proto__":{"polluted":true}}') as unknown,
        }),
        "PROTOTYPE_POLLUTION_REJECTED",
      );
      await expectProtocolError(
        api.cancelWorkflowRun({ runId: "bad run id!" }),
        "INVALID_IDENTIFIER",
      );
      await expectProtocolError(
        api.runWorkflow({
          document: {
            ...raw,
            nodes: [node("future", "vendor.unknown", { x: 1 })],
            edges: [],
          },
        }),
        "UNSUPPORTED_NODE",
      );

      // Run control over IPC: cancellation and concurrent run isolation.
      const longDoc = rawDoc(
        [
          node("start", "core.start", { value: "long" }),
          node("wait", "core.wait", { delayMs: 1000 }),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "wait"), edge("e2", "wait", "end")],
      );
      const shortDoc = rawDoc(
        [
          node("start", "core.start", { value: "short" }),
          node("wait", "core.wait", { delayMs: 40 }),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "wait"), edge("e2", "wait", "end")],
      );
      const longRun = await api.runWorkflow({ document: longDoc });
      const shortRun = await api.runWorkflow({ document: shortDoc });
      await new Promise((resolve) => setTimeout(resolve, 15));
      const cancelled = await api.cancelWorkflowRun({ runId: longRun.runId });
      expect(cancelled).toEqual({
        runId: longRun.runId,
        cancelled: true,
        status: "cancelled",
      });
      const longRecord = await api.getWorkflowRun({ runId: longRun.runId });
      expect(longRecord.run?.status).toBe("cancelled");
      expect(longRecord.run?.error?.code).toBe("CANCELLED");
      const shortRecord = await waitForRunStatus(
        api,
        shortRun.runId,
        (status) => status !== "running",
      );
      expect(shortRecord.status).toBe("completed");
      expect(shortRecord.output).toBe("short");

      // Pause/resume over IPC.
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
      const pauseRun = await api.runWorkflow({ document: pauseDoc });
      await new Promise((resolve) => setTimeout(resolve, 10));
      const paused = await api.pauseWorkflowRun({ runId: pauseRun.runId });
      expect(paused.paused).toBe(true);
      expect(paused.status).toBe("paused");
      const resumeResult = await api.resumeWorkflowRun({
        runId: pauseRun.runId,
      });
      expect(resumeResult.status).toBe("running");
      const resumedRecord = await waitForRunStatus(
        api,
        pauseRun.runId,
        (status) => status !== "running",
      );
      expect(resumedRecord.status).toBe("completed");
      expect(resumedRecord.output).toBe("A");
    } finally {
      host.dispose();
    }

    // Durable run history survives host recreation against the same XDG state.
    const secondHost = createKveriaMainHost({
      env,
      watcherOptions: { enabled: false },
    });
    try {
      const pair = createInMemoryIpcPair();
      registerIpcHandlers(pair.ipcMain, secondHost);
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      const persisted = await api.getWorkflowRun({ runId });
      expect(persisted.run?.status).toBe("completed");
      expect(persisted.run?.output).toBe("IPC");
      expect(persisted.run?.nodeTraces).toHaveLength(3);
      const missing = await api.getWorkflowRun({ runId: "missing-run" });
      expect(missing.run).toBeNull();
    } finally {
      secondHost.dispose();
    }
  });

  test("lists workflow runs over IPC with optional workflow filter and bounded limits", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      watcherOptions: { enabled: false },
    });
    try {
      const pair = createInMemoryIpcPair();
      registerIpcHandlers(pair.ipcMain, host);
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      const doc = rawDoc(
        [
          node("start", "core.start", { value: "list" }),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "end")],
        { id: "ipc-list-flow", name: "IPC List Flow" },
      );
      const first = await api.runWorkflow({ document: doc });
      await waitForRunStatus(
        api,
        first.runId,
        (status) => status === "completed",
      );
      const second = await api.runWorkflow({ document: doc });
      await waitForRunStatus(
        api,
        second.runId,
        (status) => status === "completed",
      );
      const listed = await api.listWorkflowRuns({
        workflowId: "ipc-list-flow",
        limit: 10,
      });
      expect(listed.runs.map((run) => run.runId)).toContain(first.runId);
      expect(listed.runs.map((run) => run.runId)).toContain(second.runId);
      const limited = await api.listWorkflowRuns({ limit: 1 });
      expect(limited.runs).toHaveLength(1);
      const otherWorkflow = await api.listWorkflowRuns({
        workflowId: "different-flow",
      });
      expect(otherWorkflow.runs).toHaveLength(0);
      await expectProtocolError(
        api.listWorkflowRuns({ limit: 0 }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.listWorkflowRuns({ limit: 9999 }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.listWorkflowRuns({ workflowId: "../bad" }),
        "INVALID_IDENTIFIER",
      );
    } finally {
      host.dispose();
    }
  });

  test("supports injected runtime lifecycle and failed-node resume over IPC", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    let shouldFail = true;
    const flaky: WorkflowNodeExecutor = (context) => {
      if (shouldFail) {
        throw new Error("transient");
      }
      return { output: context.inputs.in ?? null };
    };
    const runtime = await createWorkflowRuntime({
      env,
      nodeTypes: [
        {
          type: "test.ipcFlaky",
          typeVersion: 1,
          ports: [
            { id: "in", direction: "input", dataType: "any" },
            { id: "out", direction: "output", dataType: "any" },
          ],
          execute: flaky,
          cacheable: false,
        },
      ],
    });
    const host = createKveriaMainHost({
      env,
      workflowRuntime: runtime,
      watcherOptions: { enabled: false },
    });
    try {
      const pair = createInMemoryIpcPair();
      registerIpcHandlers(pair.ipcMain, host);
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      const doc = rawDoc(
        [
          node("start", "core.start", { value: "recover" }),
          node("flaky", "test.ipcFlaky"),
          node("end", "core.end"),
        ],
        [edge("e1", "start", "flaky"), edge("e2", "flaky", "end")],
      );
      const failed = await api.runWorkflow({ document: doc });
      const failedRecord = await waitForRunStatus(
        api,
        failed.runId,
        (status) => status !== "running",
      );
      expect(failedRecord.status).toBe("failed");
      expect(failedRecord.error?.code).toBe("NODE_FAILED");
      expect(failedRecord.checkpoint?.completed).toHaveProperty("start");
      await expectProtocolError(
        api.resumeWorkflowRun({ runId: failed.runId }),
        "INVALID_STATE",
      );
      shouldFail = false;
      const resumed = await api.resumeWorkflowRun({
        runId: failed.runId,
        fromFailedNode: true,
      });
      expect(resumed.status).toBe("running");
      expect(resumed.resumedFromFailedNode).toBe(true);
      const recovered = await waitForRunStatus(
        api,
        failed.runId,
        (status) => status !== "running",
      );
      expect(recovered.status).toBe("completed");
      expect(recovered.output).toBe("recover");
    } finally {
      host.dispose();
    }
  });

  test("cancels active runs and releases workflow runtime storage on host disposal", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-19T12:00:00.000Z",
      watcherOptions: { enabled: false },
    });
    const doc = rawDoc(
      [
        node("start", "core.start", { value: "lifecycle" }),
        node("wait", "core.wait", { delayMs: 1000 }),
        node("end", "core.end"),
      ],
      [edge("e1", "start", "wait"), edge("e2", "wait", "end")],
    );
    let runId = "";
    try {
      const pair = createInMemoryIpcPair();
      registerIpcHandlers(pair.ipcMain, host);
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      const started = await api.runWorkflow({ document: doc });
      runId = started.runId;
      await new Promise((resolve) => setTimeout(resolve, 15));
    } finally {
      host.dispose();
    }
    const reopened = createKveriaMainHost({
      env,
      watcherOptions: { enabled: false },
    });
    try {
      const pair = createInMemoryIpcPair();
      registerIpcHandlers(pair.ipcMain, reopened);
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      const record = await api.getWorkflowRun({ runId });
      expect(record.run?.status).toBe("cancelled");
      expect(record.run?.error?.code).toBe("CANCELLED");
    } finally {
      reopened.dispose();
    }
  });
});
