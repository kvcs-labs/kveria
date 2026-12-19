import { describe, expect, test } from "bun:test";
import {
  applyWorkflowCommand,
  assertValidWorkflowDocument,
  compileWorkflowDsl,
  computeWorkflowAutoLayout,
  createEmptyWorkflowDocument,
  DEFAULT_WORKFLOW_REGISTRY,
  executeWorkflow,
  findWorkflowTemplate,
  serializeWorkflowDocument,
  snapshotWorkflowDocument,
  validateWorkflowConnection,
  validateWorkflowDocument,
  WORKFLOW_LIMITS,
  WORKFLOW_TEMPLATES,
  WorkflowHistory,
  type WorkflowDocument,
  type WorkflowJsonValue,
  type WorkflowNodeExecutionHost,
  type WorkflowNodeTraceStatus,
} from "../../packages/workflow/src/core.ts";
import {
  createEmptyCanvasDocument,
  createCanvasNode,
  validateCanvasDocument,
} from "../../packages/canvas/src/core.ts";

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
    format: "kveria.workflow",
    schemaVersion: 1,
    engineVersion: 1,
    id: "pack-test",
    name: "Pack Test",
    variables: [],
    runPolicy: {},
    nodes,
    edges,
    ...extra,
  };
}

function validDoc(
  nodes: readonly Record<string, unknown>[],
  edges: readonly Record<string, unknown>[],
  extra: Record<string, unknown> = {},
): WorkflowDocument {
  return assertValidWorkflowDocument(rawDoc(nodes, edges, extra), {
    registry: DEFAULT_WORKFLOW_REGISTRY,
    requireRegisteredNodeTypes: true,
  });
}

function issueCodes(raw: unknown): readonly string[] {
  return validateWorkflowDocument(raw, {
    registry: DEFAULT_WORKFLOW_REGISTRY,
    requireRegisteredNodeTypes: true,
  }).issues.map((item) => item.code);
}

function createCanvasDocument() {
  const base = createEmptyCanvasDocument({
    id: "export-canvas",
    title: "Board",
  });
  const result = validateCanvasDocument({
    ...base,
    nodes: [
      createCanvasNode("note", {
        id: "note-1",
        position: { x: 20, y: 30 },
        text: "Export me",
        title: "Note One",
      }),
    ],
  });
  if (result.document === null) {
    throw new Error("Expected valid canvas document");
  }
  return result.document;
}

function makeHost(
  overrides: Partial<WorkflowNodeExecutionHost> = {},
): WorkflowNodeExecutionHost {
  return {
    requestApproval: () => ({ decision: "approved" }),
    runAgent: (request) => ({
      output: { agent: request.kind, prompt: request.prompt },
      usage: { inputTokens: 4, outputTokens: 3, totalTokens: 7, costUsd: 0.01 },
    }),
    completeLlm: (request) => ({
      output: `llm:${request.model ?? "default"}:${request.prompt}`,
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
        costUsd: 0.02,
      },
    }),
    queryQcce: (request) => ({
      output: [{ query: request.query, limit: request.limit ?? 5 }],
    }),
    searchVault: (request) => ({
      output: [{ path: "notes/a.md", query: request.query }],
    }),
    readNote: (request) => ({
      output: { path: request.path, content: "hello note" },
    }),
    writeNote: (request) => ({
      output: { path: request.path, content: request.content ?? "" },
    }),
    addCanvasEvidence: (request) => ({
      output: {
        canvasPath: request.canvasPath,
        title: request.title,
        text: request.text,
      },
    }),
    generateCanvasNodes: (request) => ({
      output: {
        ok: true,
        canvasPath: request.canvasPath,
        generatorNodeId: request.sourceNodeId,
        ...(request.timeMs !== undefined ? { timeMs: request.timeMs } : {}),
        ...(request.expectedSha256 !== undefined
          ? { expectedSha256: request.expectedSha256 }
          : {}),
      },
    }),
    renderCanvasMotion: (request) => ({
      output: {
        format: request.format,
        mimeType: "image/svg+xml",
        byteLength: 6,
        content: "<svg/>",
        warnings: [],
        ...(request.timeMs !== undefined ? { timeMs: request.timeMs } : {}),
        ...(request.frameRate !== undefined
          ? { frameRate: request.frameRate }
          : {}),
        ...(request.durationMs !== undefined
          ? { durationMs: request.durationMs }
          : {}),
        ...(request.theme !== undefined ? { theme: request.theme } : {}),
      },
    }),
    callMcpTool: (request) => ({
      output: {
        server: request.server ?? "",
        tool: request.tool,
        args: request.args,
      },
    }),
    callPluginTool: (request) => ({
      output: {
        pluginId: request.pluginId ?? "",
        tool: request.tool,
        args: request.args,
      },
    }),
    ...overrides,
  };
}

const ALL_CAPABILITIES = new Set([
  "agent",
  "agent.acp",
  "llm",
  "qcce.query",
  "vault.read",
  "vault.write",
  "canvas.write",
  "mcp.tool",
  "plugin.tool",
]);

describe("core workflow node pack v1", () => {
  test("registers typed schema metadata for control, AI/data, vault, canvas, integration, and export nodes", () => {
    const types = DEFAULT_WORKFLOW_REGISTRY.list().map((item) => item.type);
    for (const expected of [
      "start",
      "end",
      "flow.branch",
      "flow.condition",
      "flow.loop",
      "flow.foreach",
      "flow.parallel",
      "flow.fanout",
      "flow.join",
      "flow.subflow",
      "human.approval",
      "flow.delay",
      "agent.builtin",
      "agent.acp",
      "llm.complete",
      "qcce.query",
      "vault.search",
      "vault.read_note",
      "vault.write_note",
      "canvas.add_evidence",
      "canvas.generate_nodes",
      "canvas.render_motion",
      "mcp.tool",
      "plugin.tool",
      "data.template",
      "data.transform",
      "data.table",
      "export.markdown",
      "export.svg",
    ]) {
      expect(types).toContain(expected);
    }
    const approval = DEFAULT_WORKFLOW_REGISTRY.get("human.approval", 1);
    expect(approval?.emitsApproval).toBe(true);
    expect(approval?.category).toBe("control");
    expect(approval?.configSchema?.fields.length).toBeGreaterThan(0);
    const writeNote = DEFAULT_WORKFLOW_REGISTRY.get("vault.write_note", 1);
    expect(writeNote?.sideEffectful).toBe(true);
    expect(writeNote?.requiredCapabilities).toContain("vault.write");
    expect(writeNote?.ports.some((port) => port.id === "approval")).toBe(true);
    const generateNodes = DEFAULT_WORKFLOW_REGISTRY.get(
      "canvas.generate_nodes",
      1,
    );
    expect(generateNodes?.category).toBe("canvas");
    expect(generateNodes?.sideEffectful).toBe(true);
    expect(generateNodes?.cacheable).toBe(false);
    expect(generateNodes?.requiredCapabilities).toContain("canvas.write");
    expect(
      generateNodes?.configSchema?.fields.find(
        (item) => item.key === "canvasPath",
      )?.required,
    ).toBe(true);
    expect(
      generateNodes?.configSchema?.fields.find(
        (item) => item.key === "sourceNodeId",
      )?.required,
    ).toBe(true);
    const renderMotion = DEFAULT_WORKFLOW_REGISTRY.get(
      "canvas.render_motion",
      1,
    );
    expect(renderMotion?.category).toBe("canvas");
    expect(renderMotion?.sideEffectful).toBe(false);
    expect(renderMotion?.cacheable).toBe(true);
    expect(renderMotion?.requiredCapabilities).toContain("vault.read");
    expect(
      renderMotion?.configSchema?.fields
        .find((item) => item.key === "format")
        ?.options?.map((option) => option.value),
    ).toEqual(["svg", "animated-svg"]);
  });

  test("rejects unsafe or malformed core pack configuration with structured validation issues", () => {
    expect(
      issueCodes(rawDoc([node("s", "start", { variable: "missing" })], [])),
    ).toContain("MISSING_REFERENCE");
    expect(
      issueCodes(
        rawDoc(
          [
            node("d", "flow.delay", {
              delayMs: WORKFLOW_LIMITS.maxDelayMs + 1,
            }),
          ],
          [],
        ),
      ),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(rawDoc([node("l", "flow.loop", { maxIterations: 2 })], [])),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(rawDoc([node("f", "flow.fanout", { branches: [] })], [])),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(
        rawDoc([node("r", "vault.read_note", { path: "../escape.md" })], []),
      ),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(
        rawDoc(
          [node("w", "canvas.add_evidence", { canvasPath: "boards/a.md" })],
          [],
        ),
      ),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(
        rawDoc(
          [
            node("g", "canvas.generate_nodes", {
              canvasPath: "boards/a.md",
              sourceNodeId: "gen",
            }),
          ],
          [],
        ),
      ),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(
        rawDoc(
          [
            node("g", "canvas.generate_nodes", {
              canvasPath: "boards/a.kvcanvas",
              sourceNodeId: "../bad id",
            }),
          ],
          [],
        ),
      ),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(
        rawDoc(
          [
            node("g", "canvas.generate_nodes", {
              canvasPath: "boards/a.kvcanvas",
              sourceNodeId: "gen",
              expectedSha256: "not-a-digest",
            }),
          ],
          [],
        ),
      ),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(
        rawDoc(
          [
            node("r", "canvas.render_motion", {
              canvasPath: "boards/a.kvcanvas",
              format: "video",
            }),
          ],
          [],
        ),
      ),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(
        rawDoc(
          [
            node("r", "canvas.render_motion", {
              canvasPath: "boards/a.kvcanvas",
              format: "svg",
              frameRate: 61,
            }),
          ],
          [],
        ),
      ),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(
        rawDoc(
          [
            node("r", "canvas.render_motion", {
              canvasPath: "boards/a.kvcanvas",
              format: "animated-svg",
              durationMs: 0,
            }),
          ],
          [],
        ),
      ),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(
        rawDoc(
          [
            node("r", "canvas.render_motion", {
              canvasPath: "boards/a.kvcanvas",
              format: "svg",
              theme: "neon",
            }),
          ],
          [],
        ),
      ),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(
        rawDoc(
          [
            node("llm", "llm.complete", {
              apiKey: "sk-live-secret",
              credentialRef: "provider:test",
            }),
          ],
          [],
        ),
      ),
    ).toContain("UNSAFE_CONTENT");
    expect(
      issueCodes(
        rawDoc([node("m", "mcp.tool", { tool: "run", args: ["bad"] })], []),
      ),
    ).toContain("INVALID_CONFIG");
    expect(
      issueCodes(
        rawDoc([node("a", "human.approval", { decision: "maybe" })], []),
      ),
    ).toContain("INVALID_CONFIG");
  });

  test("executes pure data, branch, delay, and table pipeline deterministically", async () => {
    const document = validDoc(
      [
        node("start", "start", { value: { name: "kveria", items: [3, 1, 2] } }),
        node("branch", "flow.branch", {
          operator: "equals",
          path: "name",
          value: "kveria",
        }),
        node("template", "data.template", {
          template: "Hello {{input}} from {{name}}",
        }),
        node("transform", "data.transform", {
          mapping: {
            title: "$.title",
            meta: { $literal: { ok: true } },
            summary: { $template: "{{input}}" },
          },
        }),
        node("endTrue", "end"),
        node("endFalse", "end"),
      ],
      [
        edge("e1", "start", "branch"),
        edge("e2", "branch", "template", "true", "in"),
        edge("e3", "branch", "endFalse", "false", "in"),
        edge("e4", "template", "transform"),
        edge("e5", "transform", "endTrue"),
      ],
      {
        variables: [{ name: "name", type: "string", defaultValue: "fallback" }],
      },
    );
    const result = await executeWorkflow({
      document,
      runId: "run-pure-pack",
      inputs: { name: "Kveria" },
    });
    expect(result.status).toBe("completed");
    expect(result.output).toEqual({
      title: null,
      meta: { ok: true },
      summary: "Hello kveria from Kveria",
    });
    const skipped = result.nodeTraces
      .filter((trace) => trace.status === "skipped")
      .map((trace) => trace.nodeId);
    expect(skipped).toContain("endFalse");

    const tableDoc = validDoc(
      [
        node("start", "start", {
          value: [
            { title: "A", path: "notes/a.md", excerpt: "alpha" },
            { title: "B", path: "notes/b.md", excerpt: "beta|pipe" },
          ],
        }),
        node("table", "data.table", {
          columns: ["title", "path", "excerpt"],
        }),
        node("end", "end"),
      ],
      [edge("e1", "start", "table"), edge("e2", "table", "end")],
    );
    const tableResult = await executeWorkflow({
      document: tableDoc,
      runId: "run-table",
    });
    expect(tableResult.status).toBe("completed");
    expect(tableResult.output).toBe(
      [
        "| title | path | excerpt |",
        "| --- | --- | --- |",
        "| A | notes/a.md | alpha |",
        "| B | notes/b.md | beta\\|pipe |",
      ].join("\n"),
    );
  });

  test("executes host-backed Agent, LLM, QCCE, Vault, Canvas, MCP, and plugin nodes with capability gating", async () => {
    const host = makeHost();
    const cases: Array<{
      readonly id: string;
      readonly nodes: readonly Record<string, unknown>[];
      readonly edges: readonly Record<string, unknown>[];
      readonly config?: Record<string, unknown>;
      readonly expected?: (output: WorkflowJsonValue | null) => void;
    }> = [
      {
        id: "agent",
        nodes: [
          node("a", "agent.builtin", { prompt: "Run {{input}}" }),
          node("e", "end"),
        ],
        edges: [edge("e1", "a", "e")],
        expected: (output) => {
          expect(output).toEqual({
            agent: "agent.builtin",
            prompt: "Run hi",
          });
        },
      },
      {
        id: "acp",
        nodes: [node("a", "agent.acp", { prompt: "ACP" }), node("e", "end")],
        edges: [edge("e1", "a", "e")],
        expected: (output) => {
          expect(output).toEqual({ agent: "agent.acp", prompt: "ACP" });
        },
      },
      {
        id: "llm",
        nodes: [
          node("a", "llm.complete", {
            prompt: "Summarize {{input}}",
            system: "Concise",
            providerId: "default",
            model: "small",
            credentialRef: "provider:test:default",
            maxTokens: 100,
            maxCostUsd: 1,
          }),
          node("e", "end"),
        ],
        edges: [edge("e1", "a", "e")],
        expected: (output) => {
          expect(output).toBe("llm:small:Summarize hi");
        },
      },
      {
        id: "qcce",
        nodes: [
          node("a", "qcce.query", { query: "{{input}}", limit: 3 }),
          node("e", "end"),
        ],
        edges: [edge("e1", "a", "e")],
        expected: (output) => {
          expect(output).toEqual([{ query: "hi", limit: 3 }]);
        },
      },
      {
        id: "vault-search",
        nodes: [
          node("a", "vault.search", { query: "{{input}}", limit: 2 }),
          node("e", "end"),
        ],
        edges: [edge("e1", "a", "e")],
        expected: (output) => {
          expect(output).toEqual([{ path: "notes/a.md", query: "hi" }]);
        },
      },
      {
        id: "vault-read",
        nodes: [
          node("a", "vault.read_note", { path: "notes/a.md" }),
          node("e", "end"),
        ],
        edges: [edge("e1", "a", "e")],
        expected: (output) => {
          expect(output).toEqual({ path: "notes/a.md", content: "hello note" });
        },
      },
      {
        id: "canvas",
        nodes: [
          node("a", "canvas.add_evidence", {
            canvasPath: "boards/research.kvcanvas",
            title: "Evidence",
            text: "{{input}}",
            citation: "citation",
          }),
          node("e", "end"),
        ],
        edges: [edge("e1", "a", "e")],
        expected: (output) => {
          expect(output).toEqual({
            canvasPath: "boards/research.kvcanvas",
            title: "Evidence",
            text: "hi",
          });
        },
      },
      {
        id: "canvas-generate",
        nodes: [
          node("a", "canvas.generate_nodes", {
            canvasPath: "boards/animation.kvcanvas",
            sourceNodeId: "gen-1",
            timeMs: 1200,
            expectedSha256: "a".repeat(64),
          }),
          node("e", "end"),
        ],
        edges: [edge("e1", "a", "e")],
        expected: (output) => {
          expect(output).toEqual({
            ok: true,
            canvasPath: "boards/animation.kvcanvas",
            generatorNodeId: "gen-1",
            timeMs: 1200,
            expectedSha256: "a".repeat(64),
          });
        },
      },
      {
        id: "canvas-render",
        nodes: [
          node("a", "canvas.render_motion", {
            canvasPath: "boards/animation.kvcanvas",
            format: "animated-svg",
            timeMs: 500,
            frameRate: 24,
            durationMs: 1500,
            theme: "dark",
          }),
          node("e", "end"),
        ],
        edges: [edge("e1", "a", "e")],
        expected: (output) => {
          expect(output).toEqual({
            format: "animated-svg",
            mimeType: "image/svg+xml",
            byteLength: 6,
            content: "<svg/>",
            warnings: [],
            timeMs: 500,
            frameRate: 24,
            durationMs: 1500,
            theme: "dark",
          });
        },
      },
      {
        id: "mcp",
        nodes: [
          node("a", "mcp.tool", {
            server: "local",
            tool: "echo",
            args: { value: "{{input}}" },
          }),
          node("e", "end"),
        ],
        edges: [edge("e1", "a", "e")],
        expected: (output) => {
          expect(output).toEqual({
            server: "local",
            tool: "echo",
            args: { value: "hi" },
          });
        },
      },
      {
        id: "plugin",
        nodes: [
          node("a", "plugin.tool", {
            pluginId: "demo.plugin",
            tool: "echo",
            args: { foo: "bar" },
          }),
          node("e", "end"),
        ],
        edges: [edge("e1", "a", "e")],
        expected: (output) => {
          expect(output).toEqual({
            pluginId: "demo.plugin",
            tool: "echo",
            args: { foo: "bar" },
          });
        },
      },
    ];
    for (const testCase of cases) {
      const document = validDoc(
        [node("start", "start", { value: "hi" }), ...testCase.nodes],
        [
          edge("start-edge", "start", testCase.nodes[0]?.id as string),
          ...testCase.edges,
        ],
      );
      const result = await executeWorkflow({
        document,
        runId: `run-${testCase.id}`,
        host,
        capabilities: ALL_CAPABILITIES,
        ...(testCase.config ?? {}),
      });
      expect(result.status).toBe("completed");
      testCase.expected?.(result.output);
    }
  });

  test("enforces approval-gated vault.write_note and LLM caps plus host fail-closed behavior", async () => {
    let writes = 0;
    const host = makeHost({
      writeNote: (request) => {
        writes += 1;
        return {
          output: { path: request.path, content: request.content ?? "" },
        };
      },
    });
    const approvedDoc = validDoc(
      [
        node("start", "start", { value: "# Draft\n" }),
        node("approval", "human.approval", { decision: "approved" }),
        node("write", "vault.write_note", {
          path: "notes/summary.md",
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
    );
    const approved = await executeWorkflow({
      document: approvedDoc,
      runId: "run-write-approved",
      host,
      capabilities: ALL_CAPABILITIES,
    });
    expect(approved.status).toBe("completed");
    expect(writes).toBe(1);
    expect(approved.output).toEqual({
      path: "notes/summary.md",
      content: "# Draft\n",
    });

    const rejectedDoc = validDoc(
      [
        node("approval", "human.approval", { decision: "rejected" }),
        node("write", "vault.write_note", {
          path: "notes/summary.md",
          content: "no",
        }),
        node("end", "end"),
      ],
      [
        edge("e1", "approval", "write", "rejected", "approval", "approval"),
        edge("e2", "write", "end"),
      ],
    );
    const rejected = await executeWorkflow({
      document: rejectedDoc,
      runId: "run-write-rejected",
      host,
      capabilities: ALL_CAPABILITIES,
    });
    expect(rejected.status).toBe("failed");
    expect(rejected.error?.code).toBe("CAPABILITY_DENIED");
    expect(writes).toBe(1);

    const neverDoc = validDoc(
      [
        node("approval", "human.approval", { decision: "approved" }),
        node("endA", "end"),
        node("endB", "end"),
      ],
      [
        edge("e1", "approval", "endA", "approved", "in", "approval"),
        edge("e2", "approval", "endB", "rejected", "in", "approval"),
      ],
      { runPolicy: { approvalMode: "never" } },
    );
    const never = await executeWorkflow({
      document: neverDoc,
      runId: "run-approval-never",
      host,
    });
    expect(never.status).toBe("failed");
    expect(never.error?.code).toBe("CAPABILITY_DENIED");

    const missingHostDoc = validDoc(
      [node("llm", "llm.complete", { prompt: "hi" }), node("end", "end")],
      [edge("e1", "llm", "end")],
    );
    const missingHost = await executeWorkflow({
      document: missingHostDoc,
      runId: "run-missing-host",
      capabilities: ALL_CAPABILITIES,
    });
    expect(missingHost.status).toBe("failed");
    expect(missingHost.error?.code).toBe("CAPABILITY_DENIED");

    const overBudget = await executeWorkflow({
      document: validDoc(
        [
          node("llm", "llm.complete", { prompt: "hi", maxTokens: 5 }),
          node("end", "end"),
        ],
        [edge("e1", "llm", "end")],
      ),
      runId: "run-llm-cap",
      host,
      capabilities: ALL_CAPABILITIES,
    });
    expect(overBudget.status).toBe("failed");
    expect(overBudget.error?.code).toBe("BUDGET_EXCEEDED");
  });

  test("gates Canvas motion workflow nodes by capability and preserves host error codes", async () => {
    const generateDoc = validDoc(
      [
        node("gen", "canvas.generate_nodes", {
          canvasPath: "boards/animation.kvcanvas",
          sourceNodeId: "generator-1",
        }),
        node("end", "end"),
      ],
      [edge("e1", "gen", "end")],
    );
    const renderDoc = validDoc(
      [
        node("render", "canvas.render_motion", {
          canvasPath: "boards/animation.kvcanvas",
          format: "svg",
          timeMs: 0,
        }),
        node("end", "end"),
      ],
      [edge("e1", "render", "end")],
    );
    const noCanvasWrite = new Set(
      [...ALL_CAPABILITIES].filter((item) => item !== "canvas.write"),
    );
    const deniedGenerate = await executeWorkflow({
      document: generateDoc,
      runId: "run-canvas-generate-denied",
      host: makeHost(),
      capabilities: noCanvasWrite,
    });
    expect(deniedGenerate.status).toBe("failed");
    expect(deniedGenerate.error?.code).toBe("CAPABILITY_DENIED");
    expect(deniedGenerate.nodeTraces[0]?.status).toBe("failed");

    const noVaultRead = new Set(
      [...ALL_CAPABILITIES].filter((item) => item !== "vault.read"),
    );
    const deniedRender = await executeWorkflow({
      document: renderDoc,
      runId: "run-canvas-render-denied",
      host: makeHost(),
      capabilities: noVaultRead,
    });
    expect(deniedRender.status).toBe("failed");
    expect(deniedRender.error?.code).toBe("CAPABILITY_DENIED");

    const missingHost = await executeWorkflow({
      document: generateDoc,
      runId: "run-canvas-generate-missing-host",
      host: makeHost({ generateCanvasNodes: undefined }),
      capabilities: ALL_CAPABILITIES,
    });
    expect(missingHost.status).toBe("failed");
    expect(missingHost.error?.code).toBe("CAPABILITY_DENIED");

    const conflictHost = makeHost({
      generateCanvasNodes: () => {
        throw Object.assign(new Error("Canvas changed on disk."), {
          code: "CONFLICT",
        });
      },
    });
    const conflict = await executeWorkflow({
      document: generateDoc,
      runId: "run-canvas-generate-conflict",
      host: conflictHost,
      capabilities: ALL_CAPABILITIES,
    });
    expect(conflict.status).toBe("failed");
    expect(conflict.error?.code).toBe("CONFLICT");

    const invalidHost = makeHost({
      renderCanvasMotion: () => {
        throw Object.assign(new Error("Invalid canvas document."), {
          code: "INVALID_INPUT",
        });
      },
    });
    const invalid = await executeWorkflow({
      document: renderDoc,
      runId: "run-canvas-render-invalid",
      host: invalidHost,
      capabilities: ALL_CAPABILITIES,
    });
    expect(invalid.status).toBe("failed");
    expect(invalid.error?.code).toBe("INVALID_INPUT");

    const failedHost = makeHost({
      renderCanvasMotion: () => {
        throw new Error("unexpected failure");
      },
    });
    const failed = await executeWorkflow({
      document: renderDoc,
      runId: "run-canvas-render-failed",
      host: failedHost,
      capabilities: ALL_CAPABILITIES,
    });
    expect(failed.status).toBe("failed");
    expect(failed.error?.code).toBe("NODE_FAILED");
  });

  test("reuses canvas exporters for export.markdown and export.svg nodes", async () => {
    const canvasDocument = createCanvasDocument();
    const markdownDoc = validDoc(
      [
        node("start", "start", {
          value: canvasDocument as unknown as WorkflowJsonValue,
        }),
        node("export", "export.markdown", { title: "Exported Board" }),
        node("end", "end"),
      ],
      [edge("e1", "start", "export"), edge("e2", "export", "end")],
    );
    const markdown = await executeWorkflow({
      document: markdownDoc,
      runId: "run-export-md",
    });
    expect(markdown.status).toBe("completed");
    expect(typeof markdown.output).toBe("string");
    expect(markdown.output as string).toContain("# Exported Board");
    expect(markdown.output as string).toContain("Note One");

    const svgDoc = validDoc(
      [
        node("start", "start", {
          value: canvasDocument as unknown as WorkflowJsonValue,
        }),
        node("export", "export.svg", { title: "Exported Board" }),
        node("end", "end"),
      ],
      [edge("e1", "start", "export"), edge("e2", "export", "end")],
    );
    const svg = await executeWorkflow({
      document: svgDoc,
      runId: "run-export-svg",
    });
    expect(svg.status).toBe("completed");
    expect(typeof svg.output).toBe("string");
    expect(svg.output as string).toContain("<svg");
    expect(svg.output as string).toContain("Exported Board");
  });
});

describe("workflow canonical history, DSL, templates, connections, and layout", () => {
  test("applies deterministic commands with undo/redo snapshots and diffs", () => {
    let document = createEmptyWorkflowDocument({
      id: "history-flow",
      name: "History",
    });
    const history = new WorkflowHistory(document);
    document = history.execute(
      {
        type: "node/add",
        node: {
          id: "start",
          type: "start",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: { value: "a" },
        },
      },
      "Add start",
    );
    document = history.execute(
      {
        type: "node/add",
        node: {
          id: "end",
          type: "end",
          typeVersion: 1,
          position: { x: 240, y: 0 },
          config: {},
        },
      },
      "Add end",
    );
    document = history.execute(
      {
        type: "edge/add",
        edge: {
          id: "e1",
          source: "start",
          target: "end",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
      },
      "Connect",
    );
    document = history.execute(
      { type: "document/update", patch: { name: "History Updated" } },
      "Rename",
    );
    expect(document.name).toBe("History Updated");
    expect(history.canUndo()).toBe(true);
    expect(history.undoLabel()).toBe("Rename");
    const undone = history.undo();
    expect(undone?.name).toBe("History");
    expect(history.redoLabel()).toBe("Rename");
    const redone = history.redo();
    expect(redone?.name).toBe("History Updated");
    expect(
      history.execute(
        { type: "node/move", moves: [{ id: "end", x: 10, y: 20 }] },
        "Move",
      ).nodes[1]?.position,
    ).toEqual({ x: 10, y: 20 });
    expect(() =>
      applyWorkflowCommand(history.getDocument(), {
        type: "node/add",
        node: {
          id: "start",
          type: "start",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: {},
        },
      }),
    ).toThrow();
    const snapshotBefore = snapshotWorkflowDocument(history.getDocument());
    expect(snapshotBefore).toBe(
      snapshotWorkflowDocument(history.getDocument()),
    );
  });

  test("compiles compact kvflow YAML-like DSL with sugar, preview, and explicit errors", () => {
    const dsl = `\`\`\`kvflow
kvflow: 1
id: dsl-research
name: DSL Research
variables:
  - name: topic
    type: string
    required: true
    defaultValue: Kveria
runPolicy:
  maxDurationMs: 60000
  approvalMode: prompt
nodes:
  - id: start
    type: start
    config:
      variable: topic
    next: [template]
  - id: template
    type: data.template
    config:
      template: |
        Hello {{input}}
    next:
      - end
  - id: end
    type: end
\`\`\``;
    const compiled = compileWorkflowDsl(dsl);
    expect(compiled.ok).toBe(true);
    expect(compiled.errors).toEqual([]);
    expect(compiled.document?.nodes).toHaveLength(3);
    expect(compiled.document?.edges).toHaveLength(2);
    expect(compiled.document?.runPolicy.maxDurationMs).toBe(60_000);
    expect(compiled.canonicalJson).toContain('"format": "kveria.workflow"');
    expect(compiled.canonicalJson).toBe(
      serializeWorkflowDocument(compiled.document!),
    );
    const startNode = compiled.document?.nodes.find(
      (item) => item.id === "start",
    );
    const templateNode = compiled.document?.nodes.find(
      (item) => item.id === "template",
    );
    expect(startNode?.position.x).toBeLessThan(templateNode?.position.x ?? 0);

    const mapForm = `kvflow: 1
id: map-form
name: Map Form
nodes:
  start:
    type: start
    config:
      value: 1
    next: finish
  finish:
    type: end
`;
    const mapCompiled = compileWorkflowDsl(mapForm);
    expect(mapCompiled.ok).toBe(true);
    expect(mapCompiled.document?.edges[0]?.sourcePort).toBe("out");
    expect(mapCompiled.document?.edges[0]?.targetPort).toBe("in");

    const syntax = compileWorkflowDsl("kvflow: 1\nname: [unclosed");
    expect(syntax.ok).toBe(false);
    expect(syntax.errors[0]?.code).toBe("DSL_SYNTAX_ERROR");
    expect(syntax.errors[0]?.line).toBeGreaterThan(0);

    const semantic = compileWorkflowDsl(
      "kvflow: 1\nid: bad\nname: Bad\nnodes:\n  - id: a\n    type: start\n    unknownKey: 1\n",
    );
    expect(semantic.ok).toBe(false);
    expect(
      semantic.errors.some((item) => item.code === "DSL_SEMANTIC_ERROR"),
    ).toBe(true);

    const validation = compileWorkflowDsl(
      "kvflow: 1\nid: bad2\nname: Bad2\nnodes:\n  - id: a\n    type: vendor.unknown\n",
    );
    expect(validation.ok).toBe(false);
    expect(
      validation.errors.some((item) => item.code === "DSL_VALIDATION_ERROR"),
    ).toBe(true);

    const approvalDsl = `kvflow: 1
id: approval-dsl
name: Approval DSL
nodes:
  - id: a
    type: human.approval
    config:
      prompt: Approve?
    approved: write
  - id: write
    type: vault.write_note
    config:
      path: notes/out.md
  - id: end
    type: end
edges:
  - from: write.out
    to: end.in
`;
    const approvalCompiled = compileWorkflowDsl(approvalDsl);
    expect(approvalCompiled.ok).toBe(true);
    const approvalEdge = approvalCompiled.document?.edges.find(
      (item) => item.source === "a",
    );
    expect(approvalEdge).toMatchObject({
      kind: "approval",
      sourcePort: "approved",
      target: "write",
      targetPort: "approval",
    });

    const blockTemplate = `kvflow: 1
id: block-test
name: Block Test
nodes:
  - id: t
    type: data.template
    config:
      template: >
        line one
        line two
`;
    const blockCompiled = compileWorkflowDsl(blockTemplate);
    expect(blockCompiled.ok).toBe(true);
    expect(blockCompiled.document?.nodes[0]?.config.template).toBe(
      "line one line two\n",
    );
  });

  test("ships valid offline starter templates with localized metadata", () => {
    expect(WORKFLOW_TEMPLATES.map((item) => item.id)).toEqual([
      "research-brief",
      "vault-classify-summarize",
      "approval-gated-write-note",
      "evidence-to-canvas",
    ]);
    for (const template of WORKFLOW_TEMPLATES) {
      expect(template.name.length).toBeGreaterThan(0);
      expect(template.nameZhCn.length).toBeGreaterThan(0);
      expect(template.description.length).toBeGreaterThan(0);
      expect(template.descriptionZhCn.length).toBeGreaterThan(0);
      const validation = validateWorkflowDocument(template.document, {
        registry: DEFAULT_WORKFLOW_REGISTRY,
        requireRegisteredNodeTypes: true,
      });
      expect(validation.valid).toBe(true);
      expect(validation.document?.nodes.length).toBeGreaterThanOrEqual(3);
      expect(findWorkflowTemplate(template.id)).toBe(template);
    }
    expect(findWorkflowTemplate("missing")).toBeUndefined();
  });

  test("validates typed connections, approval edges, multiplicity, duplicates, and auto-layout", () => {
    const document = validDoc(
      [
        node("start", "start", { value: "x" }),
        node("template", "data.template", { template: "{{input}}" }),
        node("approval", "human.approval", { decision: "approved" }),
        node("write", "vault.write_note", { path: "notes/a.md" }),
        node("end", "end"),
      ],
      [],
    );
    expect(
      validateWorkflowConnection(document, {
        source: "start",
        target: "template",
        sourcePort: "out",
        targetPort: "in",
      }),
    ).toEqual({ ok: true, kind: "data" });
    expect(
      validateWorkflowConnection(document, {
        source: "approval",
        target: "write",
        sourcePort: "approved",
        targetPort: "approval",
      }),
    ).toEqual({ ok: true, kind: "approval" });
    const self = validateWorkflowConnection(document, {
      source: "start",
      target: "start",
      sourcePort: "out",
      targetPort: "in",
    });
    expect(self.ok).toBe(false);
    if (!self.ok) {
      expect(self.reason).toBe("self");
    }
    const badPort = validateWorkflowConnection(document, {
      source: "start",
      target: "template",
      sourcePort: "missing",
      targetPort: "in",
    });
    expect(badPort.ok).toBe(false);
    if (!badPort.ok) {
      expect(badPort.reason).toBe("missing_port");
    }
    const approvalToTemplate = validateWorkflowConnection(document, {
      source: "approval",
      target: "template",
      sourcePort: "approved",
      targetPort: "in",
    });
    // `any` input ports accept approval edges, while data edges cannot use approval ports.
    expect(approvalToTemplate).toEqual({ ok: true, kind: "approval" });
    const dataFromApproval = validateWorkflowConnection(document, {
      source: "approval",
      target: "template",
      sourcePort: "rejected",
      targetPort: "in",
    });
    expect(dataFromApproval).toEqual({ ok: true, kind: "approval" });

    const connected = applyWorkflowCommand(document, {
      type: "edge/add",
      edge: {
        id: "e1",
        source: "start",
        target: "template",
        kind: "data",
        sourcePort: "out",
        targetPort: "in",
      },
    });
    const duplicate = validateWorkflowConnection(connected, {
      source: "start",
      target: "template",
      sourcePort: "out",
      targetPort: "in",
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.reason).toBe("duplicate");
    }
    const occupied = validateWorkflowConnection(connected, {
      source: "approval",
      target: "template",
      sourcePort: "approved",
      targetPort: "in",
    });
    expect(occupied.ok).toBe(false);
    if (!occupied.ok) {
      expect(occupied.reason).toBe("input_occupied");
    }

    const moves = computeWorkflowAutoLayout(document);
    expect(moves).toHaveLength(document.nodes.length);
    expect(moves.map((move) => move.id)).toEqual(
      document.nodes.map((item) => item.id),
    );
    expect(moves[0]?.x).toBe(80);
    expect(moves.every((move) => Number.isFinite(move.x))).toBe(true);
  });

  test("emits status traces with input previews for runtime observability", async () => {
    const document = validDoc(
      [
        node("start", "start", { value: "hello" }),
        node("template", "data.template", { template: "> {{input}}" }),
        node("end", "end"),
      ],
      [edge("e1", "start", "template"), edge("e2", "template", "end")],
    );
    const traces: Array<{
      readonly nodeId: string;
      readonly status: WorkflowNodeTraceStatus;
    }> = [];
    const result = await executeWorkflow({
      document,
      runId: "run-trace-preview",
      onNodeTrace: (trace) => {
        traces.push({ nodeId: trace.nodeId, status: trace.status });
      },
    });
    expect(result.status).toBe("completed");
    expect(result.output).toBe("> hello");
    expect(traces.map((trace) => trace.nodeId)).toEqual([
      "start",
      "template",
      "end",
    ]);
    const templateTrace = result.nodeTraces.find(
      (trace) => trace.nodeId === "template",
    );
    expect(templateTrace?.inputPreview).toContain("hello");
    expect(templateTrace?.outputPreview).toContain("> hello");
  });
});
