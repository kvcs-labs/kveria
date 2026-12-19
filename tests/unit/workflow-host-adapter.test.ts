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
import type { EnvMap, ProfileConfig, VaultManifest } from "@kveria/core";
import {
  createCanvasNode,
  createEmptyCanvasDocument,
  serializeCanvasDocument,
  validateCanvasDocument,
} from "@kveria/canvas/core";
import {
  createAgentWorkflowExecutionHost,
  type AgentSessionRunner,
} from "@kveria/agent";
import type { PluginLifecycleManager } from "@kveria/plugin-host";
import type {
  WorkflowNodeHostToolRequest,
  WorkflowNodeHostVaultNoteRequest,
} from "@kveria/workflow";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-workflow-host-"));
  tempDirs.push(dir);
  return dir;
}

function makeEnv(root: string): EnvMap {
  return {
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "xdg-config"),
    XDG_DATA_HOME: join(root, "xdg-data"),
    XDG_STATE_HOME: join(root, "xdg-state"),
    XDG_CACHE_HOME: join(root, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(root, "kveria-config"),
    KVERIA_VAULT_PATH: join(root, "kveria-vaults"),
    KVERIA_DATA_PATH: join(root, "kveria-data"),
    KVERIA_STATE_PATH: join(root, "kveria-state"),
    KVERIA_CACHE_PATH: join(root, "kveria-cache"),
  };
}

function makeProfile(airGapped = false): ProfileConfig {
  return {
    schemaVersion: 1,
    id: "default",
    locale: "en",
    theme: "system",
    vimPreviewEnabled: false,
    recentVaultIds: ["host-vault"],
    providers: [
      {
        id: "local-provider",
        kind: "builtin",
        modelId: "local-model",
        endpointUrl: "http://127.0.0.1:9999/v1",
      },
    ],
    keymapOverrides: {},
    airGapped,
  };
}

function makeFixture() {
  const root = makeTempDir();
  const notesDir = join(root, "notes");
  mkdirSync(notesDir, { recursive: true });
  writeFileSync(
    join(notesDir, "note.md"),
    "# Note\nKveria workflow host adapter grounds Vault notes.\n",
    "utf8",
  );
  const canvasBase = createEmptyCanvasDocument({
    id: "host-canvas",
    title: "Board",
  });
  const canvasValidated = validateCanvasDocument({
    ...canvasBase,
    nodes: [
      createCanvasNode("note", {
        id: "note-1",
        position: { x: 20, y: 20 },
        title: "Start",
        text: "Initial note",
      }),
    ],
  });
  if (!canvasValidated.valid || canvasValidated.document === null) {
    throw new Error("canvas fixture invalid");
  }
  writeFileSync(
    join(notesDir, "board.kvcanvas"),
    serializeCanvasDocument(canvasValidated.document),
    "utf8",
  );
  const manifest: VaultManifest = {
    schemaVersion: 1,
    id: "host-vault",
    name: "Host Vault",
    createdAt: "2026-12-19T00:00:00.000Z",
    relocationHint: "prompt",
    sources: [
      {
        id: "notes",
        label: "Notes",
        rootUri: notesDir,
        includeGlobs: ["**/*.md", "**/*.kvcanvas"],
        excludeGlobs: [],
        access: "read-write",
      },
    ],
  };
  const manifestPath = join(root, "host-vault.vault.jsonc");
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
  return { root, notesDir, env: makeEnv(root), manifest, manifestPath };
}

const baseRequest = {
  runId: "run-1",
  nodeId: "node-1",
  config: {},
  inputs: {},
  variables: {},
  signal: new AbortController().signal,
};

describe("live workflow node execution host adapter", () => {
  test("executes Agent, LLM, Vault, QCCE, Canvas, MCP, Plugin, and approval adapters", async () => {
    const fixture = makeFixture();
    const cancelledRuns: string[] = [];
    let agentStartType = "";
    const fakeRunner = {
      async startRun(request: { question: string; runtimeKind?: string }) {
        agentStartType = request.runtimeKind ?? "builtin";
        return {
          runId: "agent-run-1",
          sessionId: "sess-1",
          vaultId: fixture.manifest.id,
          status: "running" as const,
          startedAt: "2026-12-19T00:00:00.000Z",
        };
      },
      async waitForRun() {
        return {
          answer: "Agent summary from Vault",
          degradedToL0Fts5: false,
          evidenceCards: [],
          toolCallsExecuted: [],
          toolLoopSteps: 1,
          usedToolCalling: false,
          costEstimate: {
            tier: "local-free",
            displayBadge: "$0.00",
            estimatedInputTokens: 1,
            estimatedCachedZone1Tokens: 0,
            estimatedOutputTokens: 1,
            estimatedMinUsd: 0,
            estimatedWorstCaseUsd: 0,
            zone1Sha256: "x",
            zone1CacheHit: false,
          },
          estimatedActualUsd: 0.02,
          cumulativeSessionUsd: 0.02,
          zone1Sha256: "x",
          zone1CacheHit: false,
          usage: { promptTokens: 4, completionTokens: 2, totalTokens: 6 },
          runtimeKind: "builtin",
          billingMode: "local-free",
        };
      },
      async cancelRun(request: { runId: string }) {
        cancelledRuns.push(request.runId);
        return { runId: request.runId, cancelled: true };
      },
    } as unknown as AgentSessionRunner;
    let fetchBody: Record<string, unknown> | null = null;
    const fetchFn = (async (
      _url: string | URL | Request,
      init?: RequestInit,
    ) => {
      const raw = typeof init?.body === "string" ? init.body : "{}";
      fetchBody = JSON.parse(raw) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          choices: [
            { message: { content: "LLM summary" }, finish_reason: "stop" },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as Parameters<
      typeof createAgentWorkflowExecutionHost
    >[0]["fetchFn"];
    const pluginCalls: Array<Record<string, unknown>> = [];
    const pluginManager = {
      async invokePluginTool(
        pluginId: string,
        toolName: string,
        args: Record<string, unknown>,
        ctx: Record<string, unknown>,
      ) {
        pluginCalls.push({ pluginId, toolName, args, ctx });
        return { ok: true, toolName };
      },
    } as unknown as PluginLifecycleManager;
    const mcpCalls: Array<Record<string, unknown>> = [];
    const host = createAgentWorkflowExecutionHost({
      env: fixture.env,
      getActiveVault: () => ({
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      }),
      getActiveProfile: () => makeProfile(false),
      agentRunner: fakeRunner,
      fetchFn,
      pluginManager,
      callMcpTool: async (request) => {
        mcpCalls.push({
          server: request.server,
          tool: request.tool,
          args: request.args,
        });
        return { mcp: "ok", tool: request.tool };
      },
      getPluginApprovedCapabilities: () => ["vault:read"],
      requestApproval: () => ({ decision: "approved" }),
      isAirGapped: () => false,
    });

    const agent = await host.runAgent?.({
      ...baseRequest,
      kind: "agent.builtin",
      prompt: "Summarize",
    });
    expect(agentStartType).toBe("builtin");
    expect(agent?.usage).toEqual({
      inputTokens: 4,
      outputTokens: 2,
      totalTokens: 6,
      costUsd: 0.02,
    });
    expect((agent?.output as { text: string }).text).toBe(
      "Agent summary from Vault",
    );

    const llm = await host.completeLlm?.({
      ...baseRequest,
      prompt: "Summarize notes",
      system: "Be concise",
      providerId: "local-provider",
      model: "local-model",
      maxTokens: 64,
    });
    expect(llm?.output).toBe("LLM summary");
    expect(llm?.usage).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      costUsd: 0,
    });
    const capturedBody = fetchBody as unknown as Record<string, unknown> | null;
    expect(capturedBody?.model).toBe("local-model");
    expect(
      (capturedBody?.messages as Array<{ content: string }>)[0]?.content,
    ).toBe("Be concise");

    const search = await host.searchVault?.({
      ...baseRequest,
      query: "grounds",
      limit: 5,
    });
    expect(Array.isArray(search?.output)).toBe(true);
    expect((search?.output as Array<{ path: string }>)[0]?.path).toBe(
      "note.md",
    );

    await expect(
      host.queryQcce?.({ ...baseRequest, query: "grounds" }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    const read = await host.readNote?.({
      ...baseRequest,
      path: "note.md",
    });
    expect((read?.output as { content: string }).content).toContain(
      "workflow host adapter",
    );
    await expect(
      host.readNote?.({ ...baseRequest, path: "../escape.md" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    const writeRequest: WorkflowNodeHostVaultNoteRequest = {
      ...baseRequest,
      path: "written/host-note.md",
      content: "# Written by workflow",
    };
    const written = await host.writeNote?.(writeRequest);
    expect(written?.output).toMatchObject({
      ok: true,
      path: "written/host-note.md",
    });
    expect(
      readFileSync(join(fixture.notesDir, "written/host-note.md"), "utf8"),
    ).toBe("# Written by workflow");

    const evidence = await host.addCanvasEvidence?.({
      ...baseRequest,
      canvasPath: "board.kvcanvas",
      title: "Grounded Evidence",
      text: "Workflow evidence text",
      citation: "note.md",
      sourcePath: "note.md",
    });
    expect(evidence?.output).toMatchObject({
      ok: true,
      canvasPath: "board.kvcanvas",
    });
    const savedCanvas = JSON.parse(
      readFileSync(join(fixture.notesDir, "board.kvcanvas"), "utf8"),
    ) as { nodes: Array<{ type: string; data: { text?: string } }> };
    expect(
      savedCanvas.nodes.some(
        (node) =>
          node.type === "evidence" &&
          node.data.text === "Workflow evidence text",
      ),
    ).toBe(true);

    const toolRequest: WorkflowNodeHostToolRequest = {
      ...baseRequest,
      kind: "mcp.tool",
      server: "local",
      tool: "echo",
      args: { value: "hi" },
    };
    const mcp = await host.callMcpTool?.(toolRequest);
    expect(mcp?.output).toEqual({ mcp: "ok", tool: "echo" });
    expect(mcpCalls[0]?.tool).toBe("echo");

    const plugin = await host.callPluginTool?.({
      ...baseRequest,
      kind: "plugin.tool",
      pluginId: "org.kveria.acme",
      tool: "echo",
      args: { value: "hi" },
    });
    expect(plugin?.output).toEqual({ ok: true, toolName: "echo" });
    expect(pluginCalls[0]?.ctx).toMatchObject({
      vaultId: fixture.manifest.id,
      approvedCapabilities: ["vault:read"],
    });

    const approval = await host.requestApproval?.({
      ...baseRequest,
      prompt: "Approve?",
    });
    expect(approval).toEqual({ decision: "approved" });
    expect(cancelledRuns).toEqual([]);
  });

  test("fails closed for Air-Gapped cloud providers and unconfigured services", async () => {
    const fixture = makeFixture();
    const host = createAgentWorkflowExecutionHost({
      env: fixture.env,
      getActiveVault: () => ({
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      }),
      getActiveProfile: () => makeProfile(true),
      isAirGapped: () => true,
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "local" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )) as unknown as Parameters<
        typeof createAgentWorkflowExecutionHost
      >[0]["fetchFn"],
    });
    await expect(
      host.completeLlm?.({
        ...baseRequest,
        prompt: "hi",
        providerId: "local-provider",
        model: "local-model",
      }),
    ).resolves.toBeDefined();
    const cloudProfile = makeProfile(false);
    const cloudHost = createAgentWorkflowExecutionHost({
      env: fixture.env,
      getActiveVault: () => ({
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      }),
      getActiveProfile: () => ({
        ...cloudProfile,
        airGapped: true,
        providers: [
          {
            id: "cloud-provider",
            kind: "builtin",
            modelId: "cloud-model",
            endpointUrl: "https://api.example.com/v1",
          },
        ],
      }),
      isAirGapped: () => true,
    });
    await expect(
      cloudHost.completeLlm?.({
        ...baseRequest,
        prompt: "hi",
        providerId: "cloud-provider",
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });
    await expect(
      host.runAgent?.({
        ...baseRequest,
        kind: "agent.builtin",
        prompt: "hi",
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });
    await expect(
      host.callMcpTool?.({
        ...baseRequest,
        kind: "mcp.tool",
        tool: "echo",
        args: {},
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });
    await expect(
      host.callPluginTool?.({
        ...baseRequest,
        kind: "plugin.tool",
        pluginId: "org.kveria.acme",
        tool: "echo",
        args: {},
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });
    await expect(
      host.requestApproval?.({ ...baseRequest, prompt: "Approve?" }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });
    expect(existsSync(join(fixture.notesDir, "nothing"))).toBe(false);
  });
});
