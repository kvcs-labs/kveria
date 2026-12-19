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
  createCanvasTimeline,
  createEmptyCanvasDocument,
  parseCanvasDocument,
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

  const generatorProgram = `
    emit.node({ id: "a", x: 100, y: 120, width: 120, height: 80, title: "A", text: "gen" });
    emit.track({
      id: "t",
      targetKind: "node",
      target: "a",
      property: "opacity",
      keyframes: [
        { timeMs: 0, value: 0 },
        { timeMs: 1000, value: 1 }
      ]
    });
  `;
  const motionBase = createEmptyCanvasDocument({
    id: "motion-canvas",
    title: "Motion Board",
  });
  const motionValidated = validateCanvasDocument({
    ...motionBase,
    nodes: [
      createCanvasNode("note", {
        id: "note-1",
        position: { x: 20, y: 20 },
        title: "Animated Note",
        text: "Hello motion",
      }),
      createCanvasNode("generator", {
        id: "gen-1",
        title: "DSL Generator",
        generator: {
          title: "DSL Generator",
          engine: "dsl",
          mode: "live",
          seed: 7,
          program: generatorProgram,
        },
      }),
    ],
    timeline: createCanvasTimeline({
      fps: 30,
      durationMs: 2000,
      loop: false,
      tracks: [
        {
          id: "note-opacity",
          target: { kind: "node", id: "note-1" },
          property: "opacity",
          keyframes: [
            { id: "kf-0", timeMs: 0, value: 0 },
            { id: "kf-1", timeMs: 1000, value: 1 },
          ],
        },
      ],
    }),
  });
  if (!motionValidated.valid || motionValidated.document === null) {
    throw new Error("motion canvas fixture invalid");
  }
  writeFileSync(
    join(notesDir, "motion.kvcanvas"),
    serializeCanvasDocument(motionValidated.document),
    "utf8",
  );

  const pluginBase = createEmptyCanvasDocument({
    id: "plugin-motion-canvas",
    title: "Plugin Motion Board",
  });
  const pluginValidated = validateCanvasDocument({
    ...pluginBase,
    nodes: [
      createCanvasNode("generator", {
        id: "gen-plugin",
        title: "Plugin Generator",
        generator: {
          title: "Plugin Generator",
          engine: "plugin",
          mode: "live",
          seed: 3,
          pluginId: "org.kveria.motion",
          nodeType: "org.kveria.motion.particles",
          typeVersion: 1,
          config: { count: 2 },
        },
      }),
    ],
    timeline: createCanvasTimeline({
      fps: 10,
      durationMs: 1000,
      loop: false,
      tracks: [],
    }),
  });
  if (!pluginValidated.valid || pluginValidated.document === null) {
    throw new Error("plugin motion canvas fixture invalid");
  }
  writeFileSync(
    join(notesDir, "plugin-motion.kvcanvas"),
    serializeCanvasDocument(pluginValidated.document),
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
  return {
    root,
    notesDir,
    env: makeEnv(root),
    manifest,
    manifestPath,
    generatorProgram,
  };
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

  test("bakes Canvas DSL generators and renders motion atomically with confinement and conflict checks", async () => {
    const fixture = makeFixture();
    const host = createAgentWorkflowExecutionHost({
      env: fixture.env,
      getActiveVault: () => ({
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      }),
      getActiveProfile: () => makeProfile(false),
      pluginManager: {
        async invokePluginTool() {
          return {};
        },
      } as unknown as PluginLifecycleManager,
    });
    const baked = await host.generateCanvasNodes?.({
      ...baseRequest,
      canvasPath: "motion.kvcanvas",
      sourceNodeId: "gen-1",
      timeMs: 500,
    });
    expect(baked?.output).toMatchObject({
      ok: true,
      canvasPath: "motion.kvcanvas",
      sourceRefId: "notes",
      generatorNodeId: "gen-1",
      addedNodes: 1,
      addedEdges: 0,
      addedStrokes: 0,
      addedTracks: 1,
      warnings: [],
    });
    const bakedSha = (baked?.output as { sha256: string }).sha256;
    expect(bakedSha).toMatch(/^[0-9a-f]{64}$/);
    const persisted = parseCanvasDocument(
      readFileSync(join(fixture.notesDir, "motion.kvcanvas"), "utf8"),
    );
    expect(
      persisted.document?.nodes.some((node) => node.id === "gen-1:a"),
    ).toBe(true);
    expect(persisted.document?.timeline?.tracks.length).toBe(2);
    const generatedNode = persisted.document?.nodes.find(
      (node) => node.id === "gen-1:a",
    );
    expect(generatedNode?.extensions?.["kveria.generated"]).toMatchObject({
      generatorNodeId: "gen-1",
      engine: "dsl",
      mode: "bake",
      seed: 7,
      timeMs: 500,
    });

    const beforeConflict = readFileSync(
      join(fixture.notesDir, "motion.kvcanvas"),
      "utf8",
    );
    await expect(
      host.generateCanvasNodes?.({
        ...baseRequest,
        canvasPath: "motion.kvcanvas",
        sourceNodeId: "gen-1",
        expectedSha256: "0".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(
      readFileSync(join(fixture.notesDir, "motion.kvcanvas"), "utf8"),
    ).toBe(beforeConflict);

    await expect(
      host.generateCanvasNodes?.({
        ...baseRequest,
        canvasPath: "motion.kvcanvas",
        sourceNodeId: "note-1",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      host.generateCanvasNodes?.({
        ...baseRequest,
        canvasPath: "motion.kvcanvas",
        sourceNodeId: "missing-node",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      host.generateCanvasNodes?.({
        ...baseRequest,
        canvasPath: "missing.kvcanvas",
        sourceNodeId: "gen-1",
      }),
    ).rejects.toMatchObject({ code: "WORKFLOW_NOT_FOUND" });
    const clampedWarnings = await host.generateCanvasNodes?.({
      ...baseRequest,
      canvasPath: "motion.kvcanvas",
      sourceNodeId: "gen-1",
      timeMs: 10_000,
    });
    expect(
      (clampedWarnings?.output as { warnings: string[] }).warnings[0],
    ).toContain("clamped");

    const rendered = await host.renderCanvasMotion?.({
      ...baseRequest,
      canvasPath: "motion.kvcanvas",
      format: "svg",
      timeMs: 500,
      theme: "dark",
    });
    expect(rendered?.output).toMatchObject({
      format: "svg",
      mimeType: "image/svg+xml",
    });
    const renderedOutput = rendered?.output as {
      content: string;
      byteLength: number;
    };
    expect(renderedOutput.content).toContain("<svg");
    expect(renderedOutput.byteLength).toBeGreaterThan(0);

    const animated = await host.renderCanvasMotion?.({
      ...baseRequest,
      canvasPath: "motion.kvcanvas",
      format: "animated-svg",
      frameRate: 5,
      durationMs: 400,
      theme: "light",
    });
    expect(animated?.output).toMatchObject({
      format: "animated-svg",
      mimeType: "image/svg+xml",
    });
    expect((animated?.output as { content: string }).content).toContain(
      'data-export-animated="true"',
    );

    await expect(
      host.renderCanvasMotion?.({
        ...baseRequest,
        canvasPath: "motion.kvcanvas",
        format: "video" as never,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      host.renderCanvasMotion?.({
        ...baseRequest,
        canvasPath: "../escape.kvcanvas",
        format: "svg",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    const readOnlyManifest: VaultManifest = {
      ...fixture.manifest,
      sources: fixture.manifest.sources.map((source) => ({
        ...source,
        access: "read-only" as const,
      })),
    };
    const readOnlyHost = createAgentWorkflowExecutionHost({
      env: fixture.env,
      getActiveVault: () => ({
        manifest: readOnlyManifest,
        manifestPath: fixture.manifestPath,
      }),
    });
    await expect(
      readOnlyHost.generateCanvasNodes?.({
        ...baseRequest,
        canvasPath: "motion.kvcanvas",
        sourceNodeId: "gen-1",
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });
    const readOnlyRender = await readOnlyHost.renderCanvasMotion?.({
      ...baseRequest,
      canvasPath: "motion.kvcanvas",
      format: "svg",
    });
    expect(readOnlyRender?.output).toMatchObject({
      format: "svg",
      mimeType: "image/svg+xml",
    });
  });

  test("bakes plugin Canvas generators through the injected motion bridge and fails closed otherwise", async () => {
    const fixture = makeFixture();
    const calls: Array<Record<string, unknown>> = [];
    const noBridgeHost = createAgentWorkflowExecutionHost({
      env: fixture.env,
      getActiveVault: () => ({
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      }),
    });
    const liveRender = await noBridgeHost.renderCanvasMotion?.({
      ...baseRequest,
      canvasPath: "plugin-motion.kvcanvas",
      format: "svg",
    });
    expect(
      (liveRender?.output as { warnings: string[] }).warnings.some((warning) =>
        warning.includes("plugin output"),
      ),
    ).toBe(true);
    await expect(
      noBridgeHost.generateCanvasNodes?.({
        ...baseRequest,
        canvasPath: "plugin-motion.kvcanvas",
        sourceNodeId: "gen-plugin",
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });
    const pluginOutput = {
      output: {
        nodes: [
          {
            id: "pn",
            x: 500,
            y: 200,
            width: 60,
            height: 60,
            title: "Plugin Node",
            text: "from plugin",
          },
        ],
        edges: [],
        strokes: [],
        tracks: [],
      },
    };
    const host = createAgentWorkflowExecutionHost({
      env: fixture.env,
      getActiveVault: () => ({
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      }),
      pluginMotionBridge: {
        async execute(request) {
          calls.push(request as unknown as Record<string, unknown>);
          return pluginOutput as never;
        },
      },
      getPluginMotionApprovedCapabilities: () => ["vault:read"],
    });
    const result = await host.generateCanvasNodes?.({
      ...baseRequest,
      canvasPath: "plugin-motion.kvcanvas",
      sourceNodeId: "gen-plugin",
      timeMs: 500,
    });
    expect(result?.output).toMatchObject({
      ok: true,
      canvasPath: "plugin-motion.kvcanvas",
      generatorNodeId: "gen-plugin",
      addedNodes: 1,
      addedEdges: 0,
      addedStrokes: 0,
      addedTracks: 0,
      warnings: [],
    });
    expect(calls[0]).toMatchObject({
      pluginId: "org.kveria.motion",
      nodeType: "org.kveria.motion.particles",
      typeVersion: 1,
      mode: "generator",
      nodeId: "gen-plugin",
      timeMs: 500,
      frame: 5,
      fps: 10,
      durationMs: 1000,
      seed: 3,
      sourceRefId: "notes",
      approvedCapabilities: ["vault:read"],
    });
    const persisted = parseCanvasDocument(
      readFileSync(join(fixture.notesDir, "plugin-motion.kvcanvas"), "utf8"),
    );
    expect(
      persisted.document?.nodes.some((node) => node.id === "gen-plugin:pn"),
    ).toBe(true);

    const failingHost = createAgentWorkflowExecutionHost({
      env: fixture.env,
      getActiveVault: () => ({
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      }),
      pluginMotionBridge: {
        async execute() {
          throw Object.assign(new Error("Plugin capability denied."), {
            code: "CAPABILITY_APPROVAL_REQUIRED",
          });
        },
      },
    });
    await expect(
      failingHost.generateCanvasNodes?.({
        ...baseRequest,
        canvasPath: "plugin-motion.kvcanvas",
        sourceNodeId: "gen-plugin",
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });
  });
});
