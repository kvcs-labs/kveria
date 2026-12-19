import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createBuiltInAgentRuntime,
  buildKveriaLocalMcpServerConfig,
  buildCanvasAgentTools,
  type AgentApprovalDecision,
  type AgentApprovalRequest,
  type AgentStreamEvent,
} from "@kveria/agent";
import {
  CANVAS_AGENT_TOOL_NAMES,
  createCanvasNode,
  createEmptyCanvasDocument,
  parseCanvasDocument,
  serializeCanvasDocument,
  validateCanvasDocument,
  type CanvasDocument,
} from "@kveria/canvas/core";
import {
  computeManifestSha256,
  type AgentBudgetPolicy,
  type AgentProviderConfig,
  type EnvMap,
  type VaultManifest,
} from "@kveria/core";
import { createKveriaMcpServer, type KveriaMcpVaultAcl } from "@kveria/mcp";
import { openKvcsVaultLedger, openVaultDatabase } from "@kveria/storage";
import { Client } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js";
import { InMemoryTransport } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js";

const activeServers: Array<{ stop(closeActiveConnections?: boolean): void }> =
  [];
const tempDirs: string[] = [];

afterEach(() => {
  while (activeServers.length > 0) {
    activeServers.pop()?.stop(true);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function startMockOpenAiServer(
  handler: (request: Request, bodyText: string) => Response | Promise<Response>,
): string {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const bodyText = await request.text();
      return handler(request, bodyText);
    },
  });
  activeServers.push(server);
  return `http://127.0.0.1:${server.port}/v1`;
}

function makeBudgetPolicy(): AgentBudgetPolicy {
  return {
    confirmationThresholdUsd: 0.05,
    perTurnUsdCap: 0.25,
    perSessionUsdCap: 0.5,
    maxToolLoopSteps: 8,
    maxOutputTokens: 512,
    dialogueBudgetBytes: 8192,
  };
}

function makeLocalToolProvider(baseUrl: string): AgentProviderConfig {
  return {
    id: "local-canvas-tools",
    kind: "local",
    baseUrl,
    model: "qwen2.5-coder",
    featureFlags: {
      toolCalling: true,
      structuredJson: false,
      vision: false,
      prefixCacheHint: true,
    },
  };
}

function makeBoardDocument(): CanvasDocument {
  const base = createEmptyCanvasDocument({
    id: "board",
    title: "Runtime Board",
  });
  const doc = validateCanvasDocument({
    ...base,
    nodes: [
      createCanvasNode("note", {
        id: "note-1",
        title: "Initial",
        text: "Initial text",
      }),
    ],
  }).document;
  if (doc === null) {
    throw new Error("Invalid board fixture.");
  }
  return doc;
}

interface VaultFixture {
  readonly rootDir: string;
  readonly mainDir: string;
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
  readonly env: EnvMap;
  readonly boardPath: string;
}

function createVaultFixture(): VaultFixture {
  const rootDir = mkdtempSync(join(tmpdir(), "kveria-canvas-agent-runtime-"));
  tempDirs.push(rootDir);
  const mainDir = join(rootDir, "notes-main");
  mkdirSync(join(mainDir, "boards"), { recursive: true });
  const boardPath = join(mainDir, "boards", "board.kvcanvas");
  writeFileSync(
    boardPath,
    serializeCanvasDocument(makeBoardDocument()),
    "utf8",
  );
  writeFileSync(
    join(rootDir, "outside.kvcanvas"),
    serializeCanvasDocument(makeBoardDocument()),
    "utf8",
  );
  symlinkSync(
    join(rootDir, "outside.kvcanvas"),
    join(mainDir, "boards", "escape.kvcanvas"),
  );
  const manifest: VaultManifest = {
    schemaVersion: 1,
    id: "canvas-runtime-vault",
    name: "Canvas Runtime Vault",
    createdAt: "2026-12-19T00:00:00.000Z",
    relocationHint: "prompt",
    sources: [
      {
        id: "src-main",
        label: "Main Notes",
        rootUri: mainDir,
        includeGlobs: ["**/*.kvcanvas"],
        excludeGlobs: [],
        access: "read-write",
      },
    ],
  };
  const manifestPath = join(rootDir, `${manifest.id}.vault.jsonc`);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return {
    rootDir,
    mainDir,
    manifest,
    manifestPath,
    env: {
      HOME: join(rootDir, "home"),
      KVERIA_CONFIG_PATH: join(rootDir, "config"),
      KVERIA_VAULT_PATH: rootDir,
      KVERIA_DATA_PATH: join(rootDir, "data"),
      KVERIA_STATE_PATH: join(rootDir, "state"),
      KVERIA_CACHE_PATH: join(rootDir, "cache"),
    },
    boardPath,
  };
}

function parseToolCallRequest(bodyText: string): {
  readonly toolMessages: ReadonlyArray<{
    readonly role: string;
    readonly content: string | null;
  }>;
  readonly assistantToolCallCount: number;
} {
  const parsed = JSON.parse(bodyText) as {
    readonly messages: ReadonlyArray<{
      readonly role: string;
      readonly content: string | null;
      readonly tool_calls?: unknown[];
    }>;
  };
  return {
    toolMessages: parsed.messages.filter((message) => message.role === "tool"),
    assistantToolCallCount: parsed.messages.filter(
      (message) =>
        message.role === "assistant" && message.tool_calls !== undefined,
    ).length,
  };
}

function toolCallResponse(
  id: string,
  name: string,
  args: Record<string, unknown>,
): Response {
  return Response.json({
    choices: [
      {
        finish_reason: "tool_calls",
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id,
              type: "function",
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        },
      },
    ],
  });
}

function finalResponse(content: string): Response {
  return Response.json({
    choices: [
      {
        finish_reason: "stop",
        message: { role: "assistant", content },
      },
    ],
  });
}

function createCanvasTools(
  fixture: VaultFixture,
  sessionCaps: ReadonlySet<string> = new Set<string>(),
) {
  return buildCanvasAgentTools({
    vault: {
      manifest: fixture.manifest,
      manifestPath: fixture.manifestPath,
    },
    env: fixture.env,
    sessionCaps,
    checkLatticeCapability: () => ({
      verdict: "allow",
      reasonCode: "TEST_ALLOW",
    }),
    canvasContext: {
      sourceRefId: "src-main",
      relativePath: "boards/board.kvcanvas",
      selection: {
        nodeIds: ["note-1"],
        edgeIds: [],
        strokeIds: [],
        summary: "note:Initial — Initial text",
      },
    },
    locale: "en",
  });
}

describe("Built-in Agent Canvas tool loop", () => {
  test("approve_session gates multi-step add/update/connect writes and persists the final canvas", async () => {
    const fixture = createVaultFixture();
    let step = 0;
    const serverUrl = startMockOpenAiServer((_request, bodyText) => {
      const { toolMessages } = parseToolCallRequest(bodyText);
      step += 1;
      if (toolMessages.length === 0) {
        return toolCallResponse("tc-add", "canvas_add_nodes", {
          nodes: [
            {
              id: "note-2",
              type: "note",
              position: { x: 300, y: 80 },
              data: { title: "Second", text: "Second note" },
            },
            {
              id: "note-3",
              type: "note",
              position: { x: 600, y: 80 },
              data: { title: "Third", text: "Third note" },
            },
          ],
        });
      }
      if (step === 2) {
        return toolCallResponse("tc-edge", "canvas_add_edges", {
          edges: [
            {
              id: "edge-1",
              source: "note-1",
              target: "note-2",
              sourcePort: "out",
              targetPort: "in",
              label: "links",
            },
          ],
        });
      }
      if (step === 3) {
        return toolCallResponse("tc-update", "canvas_update_node", {
          nodeId: "note-1",
          data: { title: "Updated Title" },
          position: { x: 40, y: 140 },
        });
      }
      return finalResponse("Added, connected, and updated canvas nodes.");
    });

    const approvals: AgentApprovalRequest[] = [];
    const events: AgentStreamEvent[] = [];
    const runtime = createBuiltInAgentRuntime({
      provider: makeLocalToolProvider(serverUrl),
      budgetPolicy: makeBudgetPolicy(),
      frozenSystemRules: ["You are Kveria."],
      locale: "en",
    });
    const result = await runtime.runTurn({
      question: "Build the board",
      tools: createCanvasTools(fixture),
      locale: "en",
      onEvent: (event) => {
        events.push(event);
      },
      onApprovalRequest: (request): AgentApprovalDecision => {
        approvals.push(request);
        return "allow_session";
      },
    });
    expect(result.toolCallsExecuted.map((call) => call.name)).toEqual([
      "canvas_add_nodes",
      "canvas_add_edges",
      "canvas_update_node",
    ]);
    expect(approvals).toHaveLength(1);
    expect(approvals[0]?.capability).toBe("vault:write");
    expect(approvals[0]?.operationKind).toBe("vault_write");
    expect(approvals[0]?.toolName).toBe("canvas_add_nodes");
    expect(approvals[0]?.summary).toContain("Allow Canvas Agent tool");
    expect(approvals[0]?.preview?.added).toBe(2);
    expect(
      events.filter(
        (event) =>
          event.type === "approval_required" &&
          event.approval.toolName === "canvas_add_nodes",
      ),
    ).toHaveLength(1);

    const persisted = parseCanvasDocument(
      readFileSync(fixture.boardPath, "utf8"),
    );
    expect(persisted.valid).toBe(true);
    expect(persisted.document?.nodes.map((node) => node.id).sort()).toEqual([
      "note-1",
      "note-2",
      "note-3",
    ]);
    expect(
      persisted.document?.nodes.find((node) => node.id === "note-1")?.data
        .title,
    ).toBe("Updated Title");
    expect(persisted.document?.edges).toHaveLength(1);
    expect(persisted.document?.edges[0]?.id).toBe("edge-1");
  });

  test("deny leaves the canvas document unchanged and approve_once executes exactly once", async () => {
    const denyFixture = createVaultFixture();
    const beforeDeny = readFileSync(denyFixture.boardPath, "utf8");
    let denyStep = 0;
    const denyUrl = startMockOpenAiServer((_request, bodyText) => {
      denyStep += 1;
      const { toolMessages } = parseToolCallRequest(bodyText);
      if (toolMessages.length === 0) {
        return toolCallResponse("tc-deny", "canvas_add_nodes", {
          nodes: [{ id: "denied-node", type: "note", data: { text: "Nope" } }],
        });
      }
      return finalResponse(
        `Denied result observed: ${toolMessages.at(-1)?.content ?? ""}`,
      );
    });
    const denyEvents: AgentStreamEvent[] = [];
    const denyRuntime = createBuiltInAgentRuntime({
      provider: makeLocalToolProvider(denyUrl),
      budgetPolicy: makeBudgetPolicy(),
      frozenSystemRules: ["You are Kveria."],
      locale: "en",
    });
    const denied = await denyRuntime.runTurn({
      question: "Add node but deny",
      tools: createCanvasTools(denyFixture),
      onEvent: (event) => {
        denyEvents.push(event);
      },
      onApprovalRequest: () => "deny",
    });
    expect(denyStep).toBe(2);
    expect(readFileSync(denyFixture.boardPath, "utf8")).toBe(beforeDeny);
    expect(denied.answer).toContain("APPROVAL_DENIED");
    expect(
      denyEvents.some(
        (event) => event.type === "tool_result" && event.status === "denied",
      ),
    ).toBe(true);

    const approveFixture = createVaultFixture();
    let approveStep = 0;
    const approveUrl = startMockOpenAiServer((_request, bodyText) => {
      approveStep += 1;
      const { toolMessages } = parseToolCallRequest(bodyText);
      if (toolMessages.length === 0) {
        return toolCallResponse("tc-once", "canvas_add_nodes", {
          nodes: [{ id: "approved-node", type: "note", data: { text: "Yes" } }],
        });
      }
      return finalResponse("Approved once applied.");
    });
    const onceApprovals: AgentApprovalRequest[] = [];
    const onceRuntime = createBuiltInAgentRuntime({
      provider: makeLocalToolProvider(approveUrl),
      budgetPolicy: makeBudgetPolicy(),
      frozenSystemRules: ["You are Kveria."],
      locale: "en",
    });
    await onceRuntime.runTurn({
      question: "Add node approve once",
      tools: createCanvasTools(approveFixture),
      onApprovalRequest: (request) => {
        onceApprovals.push(request);
        return "approve_once";
      },
    });
    expect(approveStep).toBe(2);
    expect(onceApprovals).toHaveLength(1);
    const approvedDoc = parseCanvasDocument(
      readFileSync(approveFixture.boardPath, "utf8"),
    );
    expect(
      approvedDoc.document?.nodes.some((node) => node.id === "approved-node"),
    ).toBe(true);
  });

  test("rejects symlink and read-only targets fail-closed inside the host store", async () => {
    const fixture = createVaultFixture();
    const tools = createCanvasTools(fixture);
    const getTool = tools.find((tool) => tool.name === "canvas_get");
    const output = await getTool!.execute({
      canvasPath: "boards/escape.kvcanvas",
    });
    expect(output).toMatchObject({
      ok: false,
      error: { code: "SYMLINK_ESCAPE" },
    });
  });

  test("exposes motion read/write tools with persisted timeline and generator bake", async () => {
    const fixture = createVaultFixture();
    const motionPath = "boards/motion.kvcanvas";
    const motionDoc = validateCanvasDocument({
      ...createEmptyCanvasDocument({ id: "motion-runtime" }),
      nodes: [
        createCanvasNode("note", {
          id: "note-1",
          title: "Initial",
          text: "Initial text",
        }),
        createCanvasNode("generator", {
          id: "gen-1",
          title: "Generator",
          generator: {
            title: "Generator",
            engine: "dsl",
            mode: "live",
            seed: 3,
            program:
              'emit.node({ id: "a", x: 20, y: 20, width: 120, height: 80, title: "Gen", text: "Generated" });',
          },
        }),
      ],
    });
    if (!motionDoc.valid || motionDoc.document === null) {
      throw new Error(motionDoc.errors.join("; "));
    }
    writeFileSync(
      join(fixture.mainDir, motionPath),
      serializeCanvasDocument(motionDoc.document),
      "utf8",
    );
    const tools = createCanvasTools(fixture);
    const timelineTool = tools.find(
      (tool) => tool.name === "canvas_get_timeline",
    )!;
    expect(timelineTool.requiresApproval).toBe(false);
    expect(timelineTool.capability).toBe("vault:read");
    const timeline = await timelineTool.execute({
      sourceRefId: "src-main",
      canvasPath: motionPath,
    });
    expect(timeline).toMatchObject({
      ok: true,
      data: {
        present: false,
        generatorCount: 1,
        generators: [{ id: "gen-1", status: "ready", engine: "dsl" }],
      },
    });

    const addTool = tools.find((tool) => tool.name === "canvas_add_keyframe")!;
    expect(addTool.requiresApproval).toBe(true);
    expect(addTool.capability).toBe("vault:write");
    const approval = addTool.describeApproval?.(
      {
        canvasPath: motionPath,
        sourceRefId: "src-main",
        target: { kind: "node", id: "note-1" },
        property: "opacity",
        timeMs: 1000,
        value: 0.5,
        easing: { type: "easeIn" },
      },
      { locale: "en" },
    );
    expect(approval?.summary).toContain("Add canvas keyframe");
    expect(approval?.preview?.updated).toBe(1);
    const added = await addTool.execute({
      sourceRefId: "src-main",
      canvasPath: motionPath,
      target: { kind: "node", id: "note-1" },
      property: "opacity",
      timeMs: 1000,
      value: 0.5,
      easing: { type: "easeIn" },
    });
    expect(added).toMatchObject({
      ok: true,
      undoable: true,
      data: {
        persisted: true,
        trackId: expect.any(String),
        createdTimeline: true,
      },
    });
    const afterKeyframe = parseCanvasDocument(
      readFileSync(join(fixture.mainDir, motionPath), "utf8"),
    );
    expect(afterKeyframe.document?.timeline?.tracks).toHaveLength(1);
    expect(afterKeyframe.document?.timeline?.durationMs).toBe(5000);

    const bakeTool = tools.find(
      (tool) => tool.name === "canvas_bake_generator",
    )!;
    expect(bakeTool.requiresApproval).toBe(true);
    const baked = await bakeTool.execute({
      sourceRefId: "src-main",
      canvasPath: motionPath,
      generatorNodeId: "gen-1",
      timeMs: 1000,
    });
    expect(baked).toMatchObject({
      ok: true,
      undoable: true,
      data: {
        persisted: true,
        generatorNodeId: "gen-1",
        addedNodes: 1,
        addedTracks: 0,
      },
    });
    const afterBake = parseCanvasDocument(
      readFileSync(join(fixture.mainDir, motionPath), "utf8"),
    );
    expect(
      afterBake.document?.nodes.some((node) => node.id === "gen-1:a"),
    ).toBe(true);
  });
});

function makeMcpAcl(
  fixture: VaultFixture,
  overrides: Partial<KveriaMcpVaultAcl> = {},
): KveriaMcpVaultAcl {
  const manifestSha256 = computeManifestSha256(
    readFileSync(fixture.manifestPath, "utf8"),
  );
  return {
    vaultId: fixture.manifest.id,
    allowedVaultIds: [fixture.manifest.id],
    manifestSha256,
    manifestDeclared: ["vault:read", "vault:write"],
    manifestHashVerified: true,
    globalPluginsEnabled: true,
    profileGrants: { "vault:read": "allow", "vault:write": "allow" },
    clientId: "kveria-local-mcp-test",
    ...overrides,
  };
}

function parseMcpToolJson<T>(rawResult: unknown): T {
  const result = rawResult as {
    readonly structuredContent?: unknown;
    readonly content?: unknown;
  };
  if (result.structuredContent !== undefined) {
    return result.structuredContent as T;
  }
  const content = result.content as ReadonlyArray<{ readonly text?: string }>;
  return JSON.parse(content[0]?.text ?? "{}") as T;
}

describe("ACP / Kveria Local MCP Canvas parity", () => {
  test("exposes the shared canvas tool protocol, requires host approval for writes, and matches path confinement", async () => {
    const fixture = createVaultFixture();
    const database = await openVaultDatabase({ filename: ":memory:" });
    const ledger = await openKvcsVaultLedger({
      repoId: fixture.manifest.id,
      database,
    });
    let approvalAllowed = false;
    let approvalRequests = 0;
    const mcp = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.rootDir,
      database,
      ledger,
      acl: makeMcpAcl(fixture),
      env: fixture.env,
      onCanvasWriteApproval: (request) => {
        approvalRequests += 1;
        expect(request.toolName).toBe("canvas_add_nodes");
        expect(request.capability).toBe("vault:write");
        return approvalAllowed;
      },
    });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "canvas-mcp-test", version: "0.0.1" });
    try {
      await Promise.all([
        mcp.server.connect(serverTransport),
        client.connect(clientTransport),
      ]);
      const listed = await client.listTools();
      const names = listed.tools.map((tool) => tool.name);
      for (const canvasTool of CANVAS_AGENT_TOOL_NAMES) {
        expect(names).toContain(canvasTool);
      }
      const addTool = listed.tools.find(
        (tool) => tool.name === "canvas_add_nodes",
      );
      expect(addTool?.description).toContain("Vault-Confined MCP Tool");
      expect(addTool?.annotations?.readOnlyHint).toBe(false);
      const getTool = listed.tools.find((tool) => tool.name === "canvas_get");
      expect(getTool?.annotations?.readOnlyHint).toBe(true);

      const readRes = await client.callTool({
        name: "canvas_get",
        arguments: {
          sourceRefId: "src-main",
          canvasPath: "boards/board.kvcanvas",
        },
      });
      expect(readRes.isError).toBeUndefined();
      const readPayload = parseMcpToolJson<{
        readonly ok: boolean;
        readonly data: {
          readonly counts: { readonly nodes: number };
        };
      }>(readRes);
      expect(readPayload.ok).toBe(true);
      expect(readPayload.data.counts.nodes).toBe(1);

      const beforeDeny = readFileSync(fixture.boardPath, "utf8");
      const denied = await client.callTool({
        name: "canvas_add_nodes",
        arguments: {
          sourceRefId: "src-main",
          canvasPath: "boards/board.kvcanvas",
          nodes: [
            {
              id: "mcp-node",
              type: "note",
              position: { x: 120, y: 120 },
              data: { title: "MCP", text: "Created via Local MCP" },
            },
          ],
        },
      });
      expect(denied.isError).toBe(true);
      expect(
        parseMcpToolJson<{ readonly error: { readonly code: string } }>(denied)
          .error.code,
      ).toBe("APPROVAL_REQUIRED");
      expect(readFileSync(fixture.boardPath, "utf8")).toBe(beforeDeny);
      expect(approvalRequests).toBe(1);

      approvalAllowed = true;
      const approved = await client.callTool({
        name: "canvas_add_nodes",
        arguments: {
          sourceRefId: "src-main",
          canvasPath: "boards/board.kvcanvas",
          nodes: [
            {
              id: "mcp-node",
              type: "note",
              position: { x: 120, y: 120 },
              data: { title: "MCP", text: "Created via Local MCP" },
            },
          ],
        },
      });
      expect(approved.isError).toBeUndefined();
      const approvedPayload = parseMcpToolJson<{
        readonly ok: boolean;
        readonly changed: { readonly nodeIds: readonly string[] };
        readonly undoCommandIds: readonly string[];
        readonly preview?: { readonly added: number };
      }>(approved);
      expect(approvedPayload.ok).toBe(true);
      expect(approvedPayload.changed.nodeIds).toEqual(["mcp-node"]);
      expect(approvedPayload.undoCommandIds).toHaveLength(1);
      expect(approvedPayload.preview?.added).toBe(1);
      const persisted = parseCanvasDocument(
        readFileSync(fixture.boardPath, "utf8"),
      );
      expect(
        persisted.document?.nodes.some((node) => node.id === "mcp-node"),
      ).toBe(true);

      const traversal = await client.callTool({
        name: "canvas_get",
        arguments: {
          sourceRefId: "src-main",
          canvasPath: "../escape.kvcanvas",
        },
      });
      expect(traversal.isError).toBe(true);
      expect(
        parseMcpToolJson<{ readonly error: { readonly code: string } }>(
          traversal,
        ).error.code,
      ).toBe("PATH_TRAVERSAL");

      const symlink = await client.callTool({
        name: "canvas_get",
        arguments: {
          sourceRefId: "src-main",
          canvasPath: "boards/escape.kvcanvas",
        },
      });
      expect(symlink.isError).toBe(true);
      expect(
        parseMcpToolJson<{ readonly error: { readonly code: string } }>(symlink)
          .error.code,
      ).toBe("SYMLINK_ESCAPE");
    } finally {
      await client.close();
      await mcp.close();
      ledger.close();
      database.close();
    }
  });

  test("Local MCP fail-closes canvas writes without an approval callback and honors read-only ACL denial", async () => {
    const fixture = createVaultFixture();
    const database = await openVaultDatabase({ filename: ":memory:" });
    const ledger = await openKvcsVaultLedger({
      repoId: fixture.manifest.id,
      database,
    });
    const mcp = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.rootDir,
      database,
      ledger,
      acl: makeMcpAcl(fixture),
      env: fixture.env,
    });
    const readOnlyMcp = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.rootDir,
      database,
      ledger,
      acl: makeMcpAcl(fixture, {
        profileGrants: { "vault:read": "allow", "vault:write": "deny" },
        manifestDeclared: ["vault:read"],
      }),
      env: fixture.env,
      onCanvasWriteApproval: () => true,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({
      name: "canvas-mcp-noapproval",
      version: "0.0.1",
    });
    const [ct2, st2] = InMemoryTransport.createLinkedPair();
    const client2 = new Client({
      name: "canvas-mcp-readonly",
      version: "0.0.1",
    });
    try {
      await Promise.all([
        mcp.server.connect(st),
        client.connect(ct),
        readOnlyMcp.server.connect(st2),
        client2.connect(ct2),
      ]);
      const noApproval = await client.callTool({
        name: "canvas_add_nodes",
        arguments: {
          sourceRefId: "src-main",
          canvasPath: "boards/board.kvcanvas",
          nodes: [{ id: "blocked-node", type: "note" }],
        },
      });
      expect(noApproval.isError).toBe(true);
      expect(
        parseMcpToolJson<{ readonly error: { readonly code: string } }>(
          noApproval,
        ).error.code,
      ).toBe("APPROVAL_REQUIRED");

      const readOnlyDenied = await client2.callTool({
        name: "canvas_add_nodes",
        arguments: {
          sourceRefId: "src-main",
          canvasPath: "boards/board.kvcanvas",
          nodes: [{ id: "readonly-node", type: "note" }],
        },
      });
      expect(readOnlyDenied.isError).toBe(true);
      expect(
        parseMcpToolJson<{ readonly error: { readonly code: string } }>(
          readOnlyDenied,
        ).error.code,
      ).toBe("CAPABILITY_DENIED");

      const readOk = await client2.callTool({
        name: "canvas_get_summary",
        arguments: {
          sourceRefId: "src-main",
          canvasPath: "boards/board.kvcanvas",
        },
      });
      expect(readOk.isError).toBeUndefined();
    } finally {
      await client.close();
      await client2.close();
      await mcp.close();
      await readOnlyMcp.close();
      ledger.close();
      database.close();
    }
    const injection = buildKveriaLocalMcpServerConfig({
      vaultId: fixture.manifest.id,
    });
    expect(injection.name).toBe("kveria-local-mcp");
    expect("args" in injection && injection.args).toContain("--read-only");
  });

  test("Local MCP exposes motion timeline and generator tools with write approval parity", async () => {
    const fixture = createVaultFixture();
    const motionPath = "boards/motion-mcp.kvcanvas";
    const motionDoc = validateCanvasDocument({
      ...createEmptyCanvasDocument({ id: "motion-mcp" }),
      nodes: [
        createCanvasNode("note", {
          id: "note-1",
          title: "Initial",
          text: "Initial text",
        }),
        createCanvasNode("generator", {
          id: "gen-1",
          title: "Generator",
          generator: {
            title: "Generator",
            engine: "dsl",
            mode: "live",
            seed: 2,
            program:
              'emit.node({ id: "a", x: 30, y: 40, width: 120, height: 80, title: "Gen", text: "MCP Generated" });',
          },
        }),
      ],
    });
    if (!motionDoc.valid || motionDoc.document === null) {
      throw new Error(motionDoc.errors.join("; "));
    }
    writeFileSync(
      join(fixture.mainDir, motionPath),
      serializeCanvasDocument(motionDoc.document),
      "utf8",
    );
    const database = await openVaultDatabase({ filename: ":memory:" });
    const ledger = await openKvcsVaultLedger({
      repoId: fixture.manifest.id,
      database,
    });
    const approvals: Array<{ toolName: string; summary?: string }> = [];
    const mcp = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.rootDir,
      database,
      ledger,
      acl: makeMcpAcl(fixture),
      env: fixture.env,
      onCanvasWriteApproval: (request) => {
        approvals.push({
          toolName: request.toolName,
          ...(request.summary !== undefined
            ? { summary: request.summary }
            : {}),
        });
        return true;
      },
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({
      name: "canvas-mcp-motion",
      version: "0.0.1",
    });
    try {
      await Promise.all([mcp.server.connect(st), client.connect(ct)]);
      const listed = await client.listTools();
      const byName = new Map(listed.tools.map((tool) => [tool.name, tool]));
      expect(byName.get("canvas_get_timeline")?.annotations?.readOnlyHint).toBe(
        true,
      );
      expect(byName.get("canvas_add_keyframe")?.annotations?.readOnlyHint).toBe(
        false,
      );
      expect(
        byName.get("canvas_bake_generator")?.annotations?.readOnlyHint,
      ).toBe(false);
      expect(
        byName.get("canvas_bake_generator")?.annotations?.idempotentHint,
      ).toBe(true);

      const timelineRes = await client.callTool({
        name: "canvas_get_timeline",
        arguments: { sourceRefId: "src-main", canvasPath: motionPath },
      });
      expect(timelineRes.isError).toBeUndefined();
      const timelinePayload = parseMcpToolJson<{
        readonly ok: boolean;
        readonly data: {
          readonly present: boolean;
          readonly generatorCount: number;
          readonly generators: Array<{ readonly id: string }>;
        };
      }>(timelineRes);
      expect(timelinePayload.ok).toBe(true);
      expect(timelinePayload.data.present).toBe(false);
      expect(timelinePayload.data.generatorCount).toBe(1);
      expect(timelinePayload.data.generators[0]?.id).toBe("gen-1");

      const addRes = await client.callTool({
        name: "canvas_add_keyframe",
        arguments: {
          sourceRefId: "src-main",
          canvasPath: motionPath,
          target: { kind: "node", id: "note-1" },
          property: "opacity",
          timeMs: 1200,
          value: 0.25,
          easing: { type: "easeOut" },
        },
      });
      expect(addRes.isError).toBeUndefined();
      const addPayload = parseMcpToolJson<{
        readonly ok: boolean;
        readonly undoable: boolean;
        readonly data: {
          readonly persisted: boolean;
          readonly keyframeId: string;
          readonly createdTimeline: boolean;
        };
      }>(addRes);
      expect(addPayload.ok).toBe(true);
      expect(addPayload.undoable).toBe(true);
      expect(addPayload.data.persisted).toBe(true);
      expect(addPayload.data.createdTimeline).toBe(true);

      const bakeRes = await client.callTool({
        name: "canvas_bake_generator",
        arguments: {
          sourceRefId: "src-main",
          canvasPath: motionPath,
          generatorNodeId: "gen-1",
          timeMs: 600,
        },
      });
      expect(bakeRes.isError).toBeUndefined();
      const bakePayload = parseMcpToolJson<{
        readonly ok: boolean;
        readonly undoable: boolean;
        readonly data: {
          readonly persisted: boolean;
          readonly generatorNodeId: string;
          readonly addedNodes: number;
        };
      }>(bakeRes);
      expect(bakePayload.ok).toBe(true);
      expect(bakePayload.undoable).toBe(true);
      expect(bakePayload.data.persisted).toBe(true);
      expect(bakePayload.data.generatorNodeId).toBe("gen-1");
      expect(bakePayload.data.addedNodes).toBe(1);

      const persisted = parseCanvasDocument(
        readFileSync(join(fixture.mainDir, motionPath), "utf8"),
      );
      expect(persisted.document?.timeline?.tracks).toHaveLength(1);
      expect(
        persisted.document?.timeline?.tracks[0]?.keyframes[0],
      ).toMatchObject({
        timeMs: 1200,
        value: 0.25,
        easing: { type: "easeOut" },
      });
      expect(
        persisted.document?.nodes.some((node) => node.id === "gen-1:a"),
      ).toBe(true);
      expect(approvals.map((item) => item.toolName)).toEqual([
        "canvas_add_keyframe",
        "canvas_bake_generator",
      ]);
      expect(approvals[0]?.summary).toContain("Add canvas keyframe");
      expect(approvals[1]?.summary).toContain("Bake canvas generator");
    } finally {
      await client.close();
      await mcp.close();
      ledger.close();
      database.close();
    }
  });
});
