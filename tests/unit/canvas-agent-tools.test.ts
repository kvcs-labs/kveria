import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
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
  CANVAS_AGENT_LIMITS,
  CANVAS_AGENT_TOOL_NAMES,
  CANVAS_MOTION_LIMITS,
  CanvasAgentToolError,
  CanvasCommandHistory,
  buildCanvasSelectionSummary,
  createCanvasNode,
  createEmptyCanvasDocument,
  describeCanvasAgentToolApproval,
  executeCanvasAgentTool,
  extractCanvasAgentToolTarget,
  getCanvasAgentToolDescriptor,
  parseCanvasDocument,
  serializeCanvasDocument,
  snapshotCanvasDocument,
  validateCanvasDocument,
  type CanvasAgentToolContext,
  type CanvasDocument,
} from "@kveria/canvas/core";
import type { VaultManifest } from "@kveria/core";
import {
  createVaultCanvasAgentStore,
  resolveCanvasAgentContextPath,
} from "@kveria/storage";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function makeDocument(): CanvasDocument {
  const base = createEmptyCanvasDocument({
    id: "agent-canvas",
    title: "Agent Board",
  });
  const noteA = createCanvasNode("note", {
    id: "note-a",
    position: { x: 40, y: 60 },
    title: "Alpha",
    text: "Alpha body text",
  });
  const noteB = createCanvasNode("note", {
    id: "note-b",
    position: { x: 360, y: 60 },
    title: "Beta",
    text: "Beta body text",
  });
  const evidence = createCanvasNode("evidence", {
    id: "ev-1",
    position: { x: 40, y: 320 },
    title: "Grounded Evidence",
    text: "Helios Labs founded by Alice",
    citation: "helios.md",
    reference: {
      sourceRefId: "src-main",
      path: "helios.md",
      docId: "doc-main",
      span: {
        charStart: 0,
        charEnd: 11,
        quote: "Helios Labs",
        quoteSha256: sha256("Helios Labs"),
        blockId: "chunk-0",
      },
      visualAnchor: {
        anchorId: "anchor-1",
        pageOrEntry: 1,
        bbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.1 },
      },
    },
  });
  const validated = validateCanvasDocument({
    ...base,
    nodes: [noteA, noteB, evidence],
  });
  if (!validated.valid || validated.document === null) {
    throw new Error(validated.errors.join("; "));
  }
  return validated.document;
}

function makeContext(
  overrides: Partial<CanvasAgentToolContext> = {},
): CanvasAgentToolContext {
  const document = overrides.document ?? makeDocument();
  return {
    document,
    canvas: {
      sourceRefId: "src-main",
      relativePath: "boards/agent.kvcanvas",
      documentId: document.id,
      sha256: sha256(serializeCanvasDocument(document)),
    },
    selection: {
      nodeIds: ["note-a"],
      edgeIds: [],
      strokeIds: [],
      summary: "Selected Alpha note",
    },
    locale: "en",
    ...overrides,
  };
}

async function expectToolError(
  promise: Promise<unknown>,
  code: string,
): Promise<CanvasAgentToolError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(CanvasAgentToolError);
    expect((error as CanvasAgentToolError).code as string).toBe(code);
    return error as CanvasAgentToolError;
  }
  throw new Error(`Expected CanvasAgentToolError(${code}).`);
}

describe("Canvas Agent tool protocol (core)", () => {
  test("exposes typed read/write descriptors with trust metadata and schemas", () => {
    expect(CANVAS_AGENT_TOOL_NAMES).toContain("canvas_get");
    expect(CANVAS_AGENT_TOOL_NAMES).toContain("canvas_annotate");
    expect(CANVAS_AGENT_TOOL_NAMES).toContain("canvas_add_strokes");
    const read = getCanvasAgentToolDescriptor("canvas_get");
    expect(read?.operationKind).toBe("vault_read");
    expect(read?.capability).toBe("vault:read");
    expect(read?.requiresApproval).toBe(false);
    expect(read?.trustBoundary).toBe("vault-confined-mcp");
    const write = getCanvasAgentToolDescriptor("canvas_add_nodes");
    expect(write?.operationKind).toBe("vault_write");
    expect(write?.capability).toBe("vault:write");
    expect(write?.requiresApproval).toBe(true);
    expect(write?.parametersSchema.type).toBe("object");
    expect(write?.parametersSchema.additionalProperties).toBe(false);
  });

  test("read tools provide bounded summaries, pagination, explicit selection, details, and path search", async () => {
    const context = makeContext();
    const overview = await executeCanvasAgentTool(
      "canvas_get",
      { maxNodes: 2 },
      context,
    );
    expect(overview.mutates).toBe(false);
    expect(overview.result.data.counts).toEqual({
      nodes: 3,
      edges: 0,
      layers: 3,
      resources: 0,
      strokes: 0,
    });
    expect((overview.result.data.nodes as unknown[]).length).toBe(2);
    expect(overview.result.warnings).toContain("Returned first 2 of 3 nodes.");

    const page = await executeCanvasAgentTool(
      "canvas_list_nodes",
      { limit: 1, offset: 0, type: "note", search: "beta" },
      context,
    );
    expect(page.result.data.total).toBe(1);
    expect(page.result.data.truncated).toBe(false);
    expect(
      (page.result.data.nodes as { id: string }[]).map((node) => node.id),
    ).toEqual(["note-b"]);

    await expectToolError(
      executeCanvasAgentTool("canvas_list_nodes", { type: "nope" }, context),
      "UNKNOWN_NODE_TYPE",
    );

    const selection = await executeCanvasAgentTool(
      "canvas_get_selection",
      {},
      context,
    );
    expect(selection.result.data.isEmpty).toBe(false);
    expect(selection.result.data.nodeIds).toEqual(["note-a"]);
    expect(
      (
        selection.result.data.nodes as {
          id: string;
          title?: string;
        }[]
      )[0]?.title,
    ).toBe("Alpha");

    const emptySelection = await executeCanvasAgentTool(
      "canvas_get_selection",
      {},
      makeContext({ selection: undefined }),
    );
    expect(emptySelection.result.data.isEmpty).toBe(true);
    expect(emptySelection.result.warnings).toContain(
      "No explicit active selection context was provided.",
    );

    const details = await executeCanvasAgentTool(
      "canvas_get_node_details",
      { nodeId: "ev-1" },
      context,
    );
    const detailReference = details.result.data
      .reference as CanvasAgentToolContext["canvas"];
    expect(
      (detailReference as unknown as { sourceRefId: string }).sourceRefId,
    ).toBe("src-main");
    expect(
      (
        details.result.data.span as {
          charStart: number;
          charEnd: number;
        }
      ).charEnd,
    ).toBe(11);
    expect(
      (
        details.result.data.visualAnchor as {
          anchorId: string;
        }
      ).anchorId,
    ).toBe("anchor-1");

    const pathResult = await executeCanvasAgentTool(
      "canvas_find_path",
      { fromNodeId: "note-a", toNodeId: "note-b" },
      context,
    );
    expect(pathResult.result.data.found).toBe(false);
  });

  test("add, update, connect, group, layout, and remove commit as single undoable commands", async () => {
    const context = makeContext();
    const added = await executeCanvasAgentTool(
      "canvas_add_nodes",
      {
        nodes: [
          {
            id: "note-c",
            type: "note",
            position: { x: 700, y: 100 },
            data: { title: "Gamma", text: "Gamma text" },
          },
          {
            id: "note-d",
            type: "note",
            position: { x: 700, y: 320 },
            data: { title: "Delta", text: "Delta text" },
          },
        ],
      },
      context,
    );
    expect(added.mutates).toBe(true);
    expect([...added.result.changed.nodeIds].sort()).toEqual([
      "note-c",
      "note-d",
    ]);
    expect(added.result.undoCommandIds).toHaveLength(1);
    expect(added.result.preview?.summary).toBe(
      "2 added · 0 updated · 0 removed",
    );
    expect(added.command?.type).toBe("batch");
    const history = new CanvasCommandHistory(context.document);
    history.execute(added.command!);
    expect(snapshotCanvasDocument(history.getDocument())).toBe(
      snapshotCanvasDocument(added.nextDocument!),
    );
    expect(history.undo()).toEqual(context.document);

    const updated = await executeCanvasAgentTool(
      "canvas_update_node",
      {
        nodeId: "note-c",
        position: { x: 760, y: 140 },
        data: { title: "Gamma 2" },
      },
      { ...context, document: added.nextDocument! },
    );
    expect(updated.mutates).toBe(true);
    expect(updated.result.changed.nodeIds).toEqual(["note-c"]);

    const connected = await executeCanvasAgentTool(
      "canvas_add_edges",
      {
        edges: [
          {
            id: "edge-cd",
            source: "note-c",
            target: "note-d",
            sourcePort: "out",
            targetPort: "in",
            label: "related",
          },
        ],
      },
      { ...context, document: updated.nextDocument! },
    );
    expect(connected.result.changed.edgeIds).toEqual(["edge-cd"]);

    const grouped = await executeCanvasAgentTool(
      "canvas_group_nodes",
      { nodeIds: ["note-c", "note-d"], title: "Cluster", id: "group-1" },
      { ...context, document: connected.nextDocument! },
    );
    expect(grouped.result.changed.nodeIds).toContain("group-1");
    expect(grouped.result.changed.nodeIds).toContain("note-c");

    const layout = await executeCanvasAgentTool(
      "canvas_auto_layout",
      { direction: "vertical", spacing: 40, nodeIds: ["note-c", "note-d"] },
      { ...context, document: grouped.nextDocument! },
    );
    expect(layout.mutates).toBe(true);
    expect(layout.result.changed.nodeIds).toEqual(["note-c", "note-d"]);

    const pathResult = await executeCanvasAgentTool(
      "canvas_find_path",
      { fromNodeId: "note-c", toNodeId: "note-d" },
      { ...context, document: layout.nextDocument! },
    );
    expect(pathResult.result.data.found).toBe(true);
    expect((pathResult.result.data.paths as { hops: number }[])[0]?.hops).toBe(
      1,
    );

    const removedEdge = await executeCanvasAgentTool(
      "canvas_remove_edges",
      { edgeIds: ["edge-cd"] },
      { ...context, document: layout.nextDocument! },
    );
    expect(removedEdge.result.changed.edgeIds).toEqual(["edge-cd"]);

    const removed = await executeCanvasAgentTool(
      "canvas_remove_nodes",
      { nodeIds: ["note-c"] },
      { ...context, document: removedEdge.nextDocument! },
    );
    expect(removed.result.changed.nodeIds).toContain("note-c");
  });

  test("rejects traversal, unsafe content, invalid types/ports, oversize payloads, and bad arguments", async () => {
    const context = makeContext();
    const traversal = await expectToolError(
      executeCanvasAgentTool(
        "canvas_get",
        { canvasPath: "../escape.kvcanvas" },
        context,
      ),
      "PATH_TRAVERSAL",
    );
    expect(traversal.message).toContain("traversal");

    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_nodes",
        { nodes: [{ type: "note", data: { text: "javascript:alert(1)" } }] },
        context,
      ),
      "UNSAFE_CONTENT",
    );

    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_nodes",
        { nodes: [{ type: "unknown-plugin-node", data: {} }] },
        context,
      ),
      "UNKNOWN_NODE_TYPE",
    );

    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_nodes",
        {
          nodes: [
            {
              type: "note",
              position: { x: Number.NaN, y: 0 },
            },
          ],
        },
        context,
      ),
      "INVALID_ARGUMENT",
    );

    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_nodes",
        { nodes: [{ type: "note" }], unexpected: true },
        context,
      ),
      "INVALID_ARGUMENT",
    );

    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_nodes",
        {
          nodes: Array.from(
            { length: CANVAS_AGENT_LIMITS.maxAddNodes + 1 },
            (_, index) => ({ type: "note", id: `n-${index}` }),
          ),
        },
        context,
      ),
      "LIMIT_EXCEEDED",
    );

    const portDoc = validateCanvasDocument({
      ...context.document,
      nodes: [
        createCanvasNode("file", {
          id: "file1",
          reference: { sourceRefId: "src-main", path: "doc.md" },
        }),
        createCanvasNode("image", {
          id: "img1",
          reference: { sourceRefId: "src-main", path: "pic.png" },
        }),
      ],
    }).document!;
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_edges",
        {
          edges: [
            {
              source: "file1",
              target: "img1",
              sourcePort: "out",
              targetPort: "in",
            },
          ],
        },
        makeContext({ document: portDoc }),
      ),
      "INVALID_PORT",
    );

    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_nodes",
        {
          nodes: [
            {
              type: "vault-note",
              data: {
                title: "Bad ref",
                reference: { sourceRefId: "src-main", path: "../secret.md" },
              },
            },
          ],
        },
        context,
      ),
      "UNSAFE_CONTENT",
    );

    expect(() =>
      extractCanvasAgentToolTarget({ canvasPath: "/etc/passwd" }),
    ).toThrow(CanvasAgentToolError);
    expect(() =>
      extractCanvasAgentToolTarget({ expectedSha256: "short" }),
    ).toThrow(CanvasAgentToolError);
  });

  test("from_evidence preserves sourceRefId, relative path, K-5 span and visual anchor references", async () => {
    const context = makeContext();
    const result = await executeCanvasAgentTool(
      "canvas_from_evidence",
      {
        items: [
          {
            id: "ev-new",
            title: "New Evidence",
            text: "Alice founded Helios Labs",
            citation: "helios.md",
            reference: {
              sourceRefId: "src-main",
              path: "notes/helios.md",
              docId: "doc-main",
              span: {
                charStart: 4,
                charEnd: 11,
                quote: "Alice",
                quoteSha256: sha256("Alice"),
                blockId: "chunk-1",
              },
              visualAnchor: {
                anchorId: "anchor-9",
                pageOrEntry: 2,
                bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
              },
            },
          },
        ],
        layout: "horizontal",
      },
      context,
    );
    expect(result.result.changed.nodeIds).toEqual(["ev-new"]);
    const node = result.nextDocument?.nodes.find(
      (item) => item.id === "ev-new",
    );
    expect(node?.type).toBe("evidence");
    expect(node?.data.reference).toMatchObject({
      sourceRefId: "src-main",
      path: "notes/helios.md",
      docId: "doc-main",
      span: {
        charStart: 4,
        charEnd: 11,
        quote: "Alice",
        blockId: "chunk-1",
      },
      visualAnchor: {
        anchorId: "anchor-9",
        pageOrEntry: 2,
      },
    });

    await expectToolError(
      executeCanvasAgentTool(
        "canvas_from_evidence",
        {
          items: [
            {
              text: "bad",
              reference: { sourceRefId: "src-main", path: "../evil.md" },
            },
          ],
        },
        context,
      ),
      "UNSAFE_CONTENT",
    );
  });

  test("annotate compiles bounded highlight/circle/arrow/underline/box plans and bounded raw strokes", async () => {
    const context = makeContext();
    const annotated = await executeCanvasAgentTool(
      "canvas_annotate",
      {
        annotations: [
          {
            id: "ink-highlight",
            shape: "highlight",
            target: { kind: "node", id: "note-a" },
          },
          {
            id: "ink-circle",
            shape: "circle",
            target: { kind: "node", id: "note-b" },
          },
          {
            id: "ink-arrow",
            shape: "arrow",
            target: {
              kind: "region",
              box: { x: 10, y: 10, width: 120, height: 60 },
            },
          },
          {
            id: "ink-underline",
            shape: "underline",
            target: { kind: "node", id: "ev-1" },
          },
          {
            id: "ink-box",
            shape: "box",
            target: { kind: "node", id: "note-a" },
          },
        ],
      },
      context,
    );
    expect(annotated.result.changed.strokeIds).toHaveLength(5);
    const highlight = annotated.nextDocument?.strokes.find(
      (stroke) => stroke.id === "ink-highlight",
    );
    expect(highlight?.tool).toBe("highlighter");
    expect(highlight?.target).toEqual({ kind: "node", id: "note-a" });
    const arrow = annotated.nextDocument?.strokes.find(
      (stroke) => stroke.id === "ink-arrow",
    );
    expect(arrow?.points.length).toBeGreaterThan(2);

    await expectToolError(
      executeCanvasAgentTool(
        "canvas_annotate",
        {
          annotations: [{ shape: "highlight", target: { kind: "region" } }],
        },
        context,
      ),
      "INVALID_ARGUMENT",
    );

    const strokes = await executeCanvasAgentTool(
      "canvas_add_strokes",
      {
        strokes: [
          {
            id: "stroke-1",
            tool: "pen",
            color: "#111827",
            width: 3,
            opacity: 1,
            points: [
              [10, 20],
              [30, 40],
              [50, 60, 0.5],
            ],
          },
        ],
      },
      context,
    );
    expect(strokes.result.changed.strokeIds).toEqual(["stroke-1"]);
    expect(
      strokes.nextDocument?.strokes.find((stroke) => stroke.id === "stroke-1")
        ?.points,
    ).toEqual([
      [10, 20],
      [30, 40],
      [50, 60, 0.5],
    ]);

    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_strokes",
        {
          strokes: [
            {
              points: Array.from(
                { length: CANVAS_AGENT_LIMITS.maxPointsPerStroke + 1 },
                (_, index) => [index, index],
              ),
            },
          ],
        },
        context,
      ),
      "LIMIT_EXCEEDED",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_strokes",
        {
          strokes: [
            {
              color: "url(javascript:alert(1))",
              points: [
                [0, 0],
                [1, 1],
              ],
            },
          ],
        },
        context,
      ),
      "INVALID_ARGUMENT",
    );
  });

  test("canvas_export delegates to host persistence with bounded receipt and selection scope", async () => {
    const captured: Array<{
      format: string;
      scope: string;
      requestedPath?: string;
      fileName: string;
      sourceCanvasRelativePath: string;
    }> = [];
    const context = makeContext({
      exportCanvas: (request) => {
        captured.push({
          format: request.format,
          scope: request.scope,
          ...(request.requestedPath !== undefined
            ? { requestedPath: request.requestedPath }
            : {}),
          fileName: request.fileName,
          sourceCanvasRelativePath: request.sourceCanvasRelativePath,
        });
        return Promise.resolve({
          relativePath: request.requestedPath ?? `boards/${request.fileName}`,
          sourceRefId: "src-main",
          sha256: "b".repeat(64),
        });
      },
    });
    const exported = await executeCanvasAgentTool(
      "canvas_export",
      {
        format: "markdown",
        relativePath: "exports/board.md",
        scope: "canvas",
      },
      context,
    );
    expect(exported.mutates).toBe(false);
    expect(captured[0]).toMatchObject({
      format: "markdown",
      scope: "canvas",
      requestedPath: "exports/board.md",
      sourceCanvasRelativePath: "boards/agent.kvcanvas",
    });
    expect(exported.result.data.relativePath).toBe("exports/board.md");
    expect(exported.result.canvas.sha256).toBe("b".repeat(64));

    await executeCanvasAgentTool(
      "canvas_export",
      { format: "mermaid", scope: "selection" },
      context,
    );
    expect(captured[1]?.scope).toBe("selection");

    const htmlExport = await executeCanvasAgentTool(
      "canvas_export",
      { format: "html" },
      context,
    );
    expect(captured[2]).toMatchObject({
      format: "html",
      scope: "canvas",
    });
    expect(htmlExport.result.data.format).toBe("html");
    for (const format of ["pdf", "excalidraw", "drawio"] as const) {
      const exportedFormat = await executeCanvasAgentTool(
        "canvas_export",
        { format },
        context,
      );
      expect(exportedFormat.result.data.format).toBe(format);
    }
    await expectToolError(
      executeCanvasAgentTool("canvas_export", { format: "bogus" }, context),
      "EXPORT_FAILED",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_export",
        { format: "markdown", relativePath: "../escape.md" },
        context,
      ),
      "PATH_TRAVERSAL",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_export",
        { format: "markdown", scope: "selection" },
        makeContext({ selection: undefined }),
      ),
      "PERSISTENCE_FAILED",
    );
  });

  test("selection summary, approval summaries, and localized errors are bounded and localized", async () => {
    const document = makeDocument();
    const summary = buildCanvasSelectionSummary(document, {
      nodeIds: ["note-a", "missing"],
      edgeIds: [],
    });
    expect(summary.nodeIds).toEqual(["note-a"]);
    expect(summary.summary).toContain("note:Alpha");
    expect(summary.nodes[0]?.textExcerpt).toBe("Alpha body text");

    const approvalEn = describeCanvasAgentToolApproval(
      "canvas_add_nodes",
      {
        nodes: [{ type: "note" }, { type: "note" }],
        canvasPath: "boards/a.kvcanvas",
      },
      "en",
      "boards/a.kvcanvas",
    );
    expect(approvalEn?.requiresApproval).toBe(true);
    expect(approvalEn?.summary).toContain("Allow Canvas Agent tool");
    expect(approvalEn?.preview?.added).toBe(2);
    const approvalZh = describeCanvasAgentToolApproval(
      "canvas_add_nodes",
      { nodes: [{ type: "note" }] },
      "zh-CN",
      "boards/a.kvcanvas",
    );
    expect(approvalZh?.summary).toContain("允许画布 Agent 工具");
    expect(approvalZh?.preview?.summary).toContain("新增 1");

    const error = await expectToolError(
      executeCanvasAgentTool("canvas_add_nodes", { nodes: [] }, makeContext()),
      "INVALID_ARGUMENT",
    );
    expect(error.details).toBeDefined();
  });

  test("canvas_get_timeline returns bounded timeline and generator metadata with capability metadata", async () => {
    const readDescriptor = getCanvasAgentToolDescriptor("canvas_get_timeline");
    expect(readDescriptor).toMatchObject({
      name: "canvas_get_timeline",
      operationKind: "vault_read",
      capability: "vault:read",
      requiresApproval: false,
    });
    const base = makeDocument();
    const motionDoc = validateCanvasDocument({
      ...base,
      nodes: [
        ...base.nodes,
        createCanvasNode("generator", {
          id: "gen-ready",
          generator: {
            title: "Ready Generator",
            program: "emit.node({ x: 0, y: 0 });",
            mode: "live",
            seed: 5,
          },
        }),
        createCanvasNode("generator", {
          id: "gen-invalid",
          generator: {
            title: "Broken Generator",
            program: "emit.node({",
            mode: "bake",
            seed: 2,
          },
        }),
        createCanvasNode("generator", {
          id: "gen-plugin",
          generator: {
            title: "Plugin Generator",
            engine: "plugin",
            mode: "live",
            seed: 3,
            pluginId: "org.kveria.motion",
            nodeType: "org.kveria.motion.waves",
            typeVersion: 2,
            config: { amplitude: 1 },
          },
        }),
      ],
      timeline: {
        schemaVersion: 1,
        fps: 24,
        durationMs: 3000,
        loop: true,
        width: 640,
        height: 360,
        markers: [{ id: "marker-1", timeMs: 500, label: "Half" }],
        tracks: [
          {
            id: "track-opacity",
            target: { kind: "node", id: "note-a" },
            property: "opacity",
            keyframes: [
              { id: "kf-1", timeMs: 0, value: 1 },
              { id: "kf-2", timeMs: 1000, value: 0.5 },
            ],
          },
          {
            id: "track-camera",
            target: { kind: "camera" },
            property: "zoom",
            keyframes: [{ id: "kf-3", timeMs: 0, value: 1 }],
          },
        ],
      },
    });
    if (!motionDoc.valid || motionDoc.document === null) {
      throw new Error(motionDoc.errors.join("; "));
    }
    const context = makeContext({ document: motionDoc.document });
    const result = await executeCanvasAgentTool(
      "canvas_get_timeline",
      { maxTracks: 1, maxKeyframes: 1 },
      context,
    );
    expect(result.mutates).toBe(false);
    expect(result.result.data).toMatchObject({
      present: true,
      fps: 24,
      durationMs: 3000,
      loop: true,
      width: 640,
      height: 360,
      markerCount: 1,
      trackCount: 2,
      keyframeCount: 3,
      generatorCount: 3,
    });
    const tracks = result.result.data.tracks as Array<{
      id: string;
      target: { kind: string; id?: string };
      property: string;
      keyframeCount: number;
      keyframes: Array<{ id: string }>;
    }>;
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      id: "track-opacity",
      target: { kind: "node", id: "note-a" },
      property: "opacity",
      keyframeCount: 2,
    });
    expect(tracks[0]?.keyframes.map((item) => item.id)).toEqual(["kf-1"]);
    const generators = result.result.data.generators as Array<
      Record<string, unknown>
    >;
    expect(generators[0]).toMatchObject({
      id: "gen-ready",
      title: "Ready Generator",
      engine: "dsl",
      mode: "live",
      seed: 5,
      status: "ready",
      diagnostics: [],
    });
    expect(typeof generators[0]?.programChars).toBe("number");
    expect(generators[0]?.program).toBeUndefined();
    expect(generators[1]).toMatchObject({
      id: "gen-invalid",
      engine: "dsl",
      mode: "bake",
      status: "invalid",
    });
    expect((generators[1]?.diagnostics as string[]).length).toBeGreaterThan(0);
    expect(generators[2]).toMatchObject({
      id: "gen-plugin",
      engine: "plugin",
      mode: "live",
      seed: 3,
      pluginId: "org.kveria.motion",
      nodeType: "org.kveria.motion.waves",
      typeVersion: 2,
      status: "ready",
    });
    expect(result.result.warnings).toEqual(
      expect.arrayContaining([
        "Returned first 1 of 2 motion tracks.",
        "Keyframe previews are limited to 1 per track.",
        expect.stringContaining("Plugin generator nodes"),
      ]),
    );

    const empty = await executeCanvasAgentTool(
      "canvas_get_timeline",
      {},
      makeContext(),
    );
    expect(empty.result.data).toMatchObject({
      present: false,
      fps: 30,
      durationMs: 0,
      loop: false,
      trackCount: 0,
      keyframeCount: 0,
      tracks: [],
      markers: [],
      generatorCount: 0,
      generators: [],
    });
    expect(empty.result.warnings).toContain("Canvas has no motion timeline.");
    await expectToolError(
      executeCanvasAgentTool("canvas_get_timeline", { maxTracks: 0 }, context),
      "INVALID_ARGUMENT",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_get_timeline",
        { maxKeyframes: CANVAS_AGENT_LIMITS.maxTimelineKeyframes + 1 },
        context,
      ),
      "LIMIT_EXCEEDED",
    );
  });

  test("canvas_add_keyframe creates or updates validated timeline keyframes as undoable commands", async () => {
    const writeDescriptor = getCanvasAgentToolDescriptor("canvas_add_keyframe");
    expect(writeDescriptor).toMatchObject({
      name: "canvas_add_keyframe",
      operationKind: "vault_write",
      capability: "vault:write",
      requiresApproval: true,
    });
    expect(writeDescriptor?.parametersSchema.required).toEqual([
      "target",
      "property",
      "timeMs",
      "value",
    ]);
    const context = makeContext();
    const added = await executeCanvasAgentTool(
      "canvas_add_keyframe",
      {
        target: { kind: "node", id: "note-a" },
        property: "opacity",
        timeMs: 6000,
        value: 0.5,
        easing: { type: "easeInOut" },
        id: "kf-custom",
      },
      context,
    );
    if (added.nextDocument === undefined) {
      throw new Error("Expected nextDocument for keyframe write.");
    }
    expect(added.mutates).toBe(true);
    expect(added.result.undoable).toBe(true);
    expect(added.command).toEqual({
      type: "timeline/replace",
      timeline: added.nextDocument.timeline!,
    });
    expect(added.result.undoable).toBe(true);
    expect(added.result.undoCommandIds).toHaveLength(1);
    expect(added.result.preview?.summary).toBe("Canvas updated");
    expect(added.result.data).toMatchObject({
      trackId: expect.any(String),
      keyframeId: "kf-custom",
      createdTimeline: true,
      updated: false,
      timeline: {
        fps: 30,
        durationMs: 6000,
        loop: false,
        trackCount: 1,
        keyframeCount: 1,
      },
    });
    const timeline = added.nextDocument.timeline;
    expect(timeline?.fps).toBe(30);
    expect(timeline?.durationMs).toBe(6000);
    expect(timeline?.tracks[0]?.target).toEqual({
      kind: "node",
      id: "note-a",
    });
    expect(timeline?.tracks[0]?.keyframes[0]).toEqual({
      id: "kf-custom",
      timeMs: 6000,
      value: 0.5,
      easing: { type: "easeInOut" },
    });

    const context2 = makeContext({ document: added.nextDocument });
    const second = await executeCanvasAgentTool(
      "canvas_add_keyframe",
      {
        target: { kind: "camera" },
        property: "zoom",
        timeMs: 3000,
        value: 2,
        easing: { type: "cubicBezier", bezier: [0.1, 0.2, 0.3, 0.4] },
      },
      context2,
    );
    expect(second.nextDocument?.timeline?.tracks).toHaveLength(2);
    const context3 = makeContext({ document: second.nextDocument! });
    const updated = await executeCanvasAgentTool(
      "canvas_add_keyframe",
      {
        target: { kind: "node", id: "note-a" },
        property: "opacity",
        timeMs: 6000,
        value: 0.25,
      },
      context3,
    );
    expect(updated.result.data).toMatchObject({
      updated: true,
      keyframeId: "kf-custom",
      createdTimeline: false,
    });
    const updatedKeyframe = updated.nextDocument?.timeline?.tracks.find(
      (track) => track.id === (added.result.data.trackId as string),
    )?.keyframes[0];
    expect(updatedKeyframe).toEqual({
      id: "kf-custom",
      timeMs: 6000,
      value: 0.25,
    });

    const layerAdded = await executeCanvasAgentTool(
      "canvas_add_keyframe",
      {
        target: { kind: "layer", id: context.document.layers[0]!.id },
        property: "visible",
        timeMs: 0,
        value: false,
      },
      makeContext({ document: updated.nextDocument! }),
    );
    expect(layerAdded.nextDocument?.timeline?.tracks).toHaveLength(3);

    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_keyframe",
        {
          target: { kind: "node", id: "note-a" },
          property: "opacity",
          timeMs: 7000,
          value: 0.5,
        },
        makeContext({ document: updated.nextDocument! }),
      ),
      "INVALID_ARGUMENT",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_keyframe",
        { target: { kind: "node" }, property: "opacity", timeMs: 0, value: 1 },
        context,
      ),
      "INVALID_ARGUMENT",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_keyframe",
        {
          target: { kind: "camera", id: "note-a" },
          property: "zoom",
          timeMs: 0,
          value: 1,
        },
        context,
      ),
      "INVALID_ARGUMENT",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_keyframe",
        {
          target: { kind: "node", id: "missing" },
          property: "opacity",
          timeMs: 0,
          value: 1,
        },
        context,
      ),
      "NOT_FOUND",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_keyframe",
        {
          target: { kind: "node", id: "note-a" },
          property: "zoom",
          timeMs: 0,
          value: 1,
        },
        context,
      ),
      "INVALID_ARGUMENT",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_keyframe",
        {
          target: { kind: "node", id: "note-a" },
          property: "opacity",
          timeMs: 0,
          value: 2,
        },
        context,
      ),
      "INVALID_ARGUMENT",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_keyframe",
        {
          target: { kind: "node", id: "note-a" },
          property: "opacity",
          timeMs: 0,
          value: 1,
          easing: { type: "cubicBezier" },
        },
        context,
      ),
      "INVALID_ARGUMENT",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_keyframe",
        {
          target: { kind: "node", id: "note-a" },
          property: "opacity",
          timeMs: CANVAS_MOTION_LIMITS.maxDurationMs + 1,
          value: 1,
        },
        context,
      ),
      "LIMIT_EXCEEDED",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_add_keyframe",
        {
          target: { kind: "node", id: "note-a" },
          property: "opacity",
          timeMs: 0,
          value: 1,
          id: "kf-custom",
        },
        makeContext({ document: added.nextDocument }),
      ),
      "INVALID_ARGUMENT",
    );
  });

  test("canvas_bake_generator bakes DSL generators, re-bakes atomically, and fails closed for plugin engines", async () => {
    const bakeDescriptor = getCanvasAgentToolDescriptor(
      "canvas_bake_generator",
    );
    expect(bakeDescriptor).toMatchObject({
      name: "canvas_bake_generator",
      operationKind: "vault_write",
      capability: "vault:write",
      requiresApproval: true,
    });
    expect(bakeDescriptor?.parametersSchema.required).toEqual([
      "generatorNodeId",
    ]);
    const base = makeDocument();
    const program = `
      emit.node({ id: "a", x: 40, y: 50, width: 120, height: 80, title: "Baked", text: "Generated" });
      emit.track({
        id: "t",
        targetKind: "node",
        target: "a",
        property: "opacity",
        keyframes: [
          { timeMs: 0, value: 0.2 },
          { timeMs: 1000, value: 1 }
        ]
      });
    `;
    const motionDoc = validateCanvasDocument({
      ...base,
      nodes: [
        ...base.nodes,
        createCanvasNode("generator", {
          id: "gen-dsl",
          generator: {
            title: "DSL",
            program,
            mode: "live",
            seed: 4,
          },
        }),
        createCanvasNode("generator", {
          id: "gen-broken",
          generator: {
            title: "Broken",
            program: "emit.node({",
            mode: "live",
          },
        }),
        createCanvasNode("generator", {
          id: "gen-plugin",
          generator: {
            title: "Plugin",
            engine: "plugin",
            mode: "live",
            pluginId: "org.kveria.motion",
            nodeType: "org.kveria.motion.waves",
            typeVersion: 1,
            config: {},
          },
        }),
      ],
      timeline: {
        schemaVersion: 1,
        fps: 20,
        durationMs: 2000,
        loop: false,
        tracks: [],
      },
    });
    if (!motionDoc.valid || motionDoc.document === null) {
      throw new Error(motionDoc.errors.join("; "));
    }
    const context = makeContext({ document: motionDoc.document });
    const baked = await executeCanvasAgentTool(
      "canvas_bake_generator",
      { generatorNodeId: "gen-dsl", timeMs: 5000 },
      context,
    );
    if (baked.nextDocument === undefined) {
      throw new Error("Expected nextDocument for generator bake.");
    }
    expect(baked.mutates).toBe(true);
    expect(baked.result.undoable).toBe(true);
    expect(baked.command?.type).toBe("generator/bake");
    expect(baked.result.data).toMatchObject({
      generatorNodeId: "gen-dsl",
      engine: "dsl",
      mode: "bake",
      timeMs: 2000,
      frame: 40,
      fps: 20,
      durationMs: 2000,
      seed: 4,
      addedNodes: 1,
      addedEdges: 0,
      addedStrokes: 0,
      addedTracks: 1,
    });
    const generated = baked.nextDocument.nodes.find(
      (node) => node.id === "gen-dsl:a",
    );
    expect(generated?.extensions?.["kveria.generated"]).toMatchObject({
      generatorNodeId: "gen-dsl",
      engine: "dsl",
      mode: "bake",
      seed: 4,
      timeMs: 2000,
      frame: 40,
    });
    expect(
      baked.nextDocument.timeline?.tracks.some(
        (track) => track.id === "gen-dsl:t",
      ),
    ).toBe(true);

    const rebaked = await executeCanvasAgentTool(
      "canvas_bake_generator",
      { generatorNodeId: "gen-dsl", timeMs: 1000 },
      makeContext({ document: baked.nextDocument }),
    );
    expect(rebaked.mutates).toBe(true);
    expect(
      rebaked.nextDocument?.nodes.filter((node) => node.id === "gen-dsl:a"),
    ).toHaveLength(1);
    expect(
      rebaked.nextDocument?.timeline?.tracks.filter(
        (track) => track.id === "gen-dsl:t",
      ),
    ).toHaveLength(1);

    await expectToolError(
      executeCanvasAgentTool(
        "canvas_bake_generator",
        { generatorNodeId: "gen-plugin" },
        context,
      ),
      "CAPABILITY_DENIED",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_bake_generator",
        { generatorNodeId: "gen-broken" },
        context,
      ),
      "INVALID_ARGUMENT",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_bake_generator",
        { generatorNodeId: "note-a" },
        context,
      ),
      "INVALID_ARGUMENT",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_bake_generator",
        { generatorNodeId: "missing" },
        context,
      ),
      "NOT_FOUND",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_bake_generator",
        {
          generatorNodeId: "gen-dsl",
          timeMs: CANVAS_MOTION_LIMITS.maxDurationMs + 1,
        },
        context,
      ),
      "LIMIT_EXCEEDED",
    );
  });

  test("localizes approval summaries for motion timeline and generator tools", () => {
    const enKeyframe = describeCanvasAgentToolApproval(
      "canvas_add_keyframe",
      {
        target: { kind: "node", id: "note-a" },
        property: "opacity",
        timeMs: 0,
        value: 1,
      },
      "en",
      "boards/agent.kvcanvas",
    );
    expect(enKeyframe?.summary).toContain("Allow Canvas Agent tool");
    expect(enKeyframe?.summary).toContain("Add canvas keyframe");
    expect(enKeyframe?.summary).toContain("boards/agent.kvcanvas");
    expect(enKeyframe?.preview?.updated).toBe(1);
    const zhKeyframe = describeCanvasAgentToolApproval(
      "canvas_add_keyframe",
      {
        target: { kind: "node", id: "note-a" },
        property: "opacity",
        timeMs: 0,
        value: 1,
      },
      "zh-CN",
      "boards/agent.kvcanvas",
    );
    expect(zhKeyframe?.summary).toContain("允许画布 Agent 工具");
    expect(zhKeyframe?.summary).toContain("添加画布关键帧");
    expect(zhKeyframe?.preview?.summary).toContain("更新 1");
    const enBake = describeCanvasAgentToolApproval(
      "canvas_bake_generator",
      { generatorNodeId: "gen-1" },
      "en",
      "boards/agent.kvcanvas",
    );
    expect(enBake?.summary).toContain("Bake canvas generator");
    expect(enBake?.requiresApproval).toBe(true);
    const zhBake = describeCanvasAgentToolApproval(
      "canvas_bake_generator",
      { generatorNodeId: "gen-1" },
      "zh-CN",
      "boards/agent.kvcanvas",
    );
    expect(zhBake?.summary).toContain("烘焙画布生成器");
    const zhRead = describeCanvasAgentToolApproval(
      "canvas_get_timeline",
      {},
      "zh-CN",
      "boards/agent.kvcanvas",
    );
    expect(zhRead?.requiresApproval).toBe(false);
    expect(zhRead?.summary).toContain("读取画布时间线");
  });
});

describe("Canvas Agent Vault filesystem store", () => {
  function createFixture(): {
    readonly rootDir: string;
    readonly mainDir: string;
    readonly readonlyDir: string;
    readonly outsideDir: string;
    readonly manifest: VaultManifest;
    readonly env: Record<string, string>;
    readonly vaultDir: string;
  } {
    const rootDir = mkdtempSync(join(tmpdir(), "kveria-canvas-agent-store-"));
    tempDirs.push(rootDir);
    const mainDir = join(rootDir, "notes-main");
    const readonlyDir = join(rootDir, "notes-readonly");
    const outsideDir = join(rootDir, "outside");
    mkdirSync(join(mainDir, "boards"), { recursive: true });
    mkdirSync(readonlyDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    const doc = makeDocument();
    writeFileSync(
      join(mainDir, "boards", "board.kvcanvas"),
      serializeCanvasDocument(doc),
      "utf8",
    );
    writeFileSync(
      join(readonlyDir, "locked.kvcanvas"),
      serializeCanvasDocument(doc),
      "utf8",
    );
    writeFileSync(join(outsideDir, "outside.kvcanvas"), "{}", "utf8");
    symlinkSync(
      join(outsideDir, "outside.kvcanvas"),
      join(mainDir, "boards", "link.kvcanvas"),
    );
    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "canvas-agent-vault",
      name: "Canvas Agent Vault",
      createdAt: "2026-12-19T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [
        {
          id: "src-main",
          label: "Main",
          rootUri: mainDir,
          includeGlobs: ["**/*.kvcanvas"],
          excludeGlobs: [],
          access: "read-write",
        },
        {
          id: "src-readonly",
          label: "Read Only",
          rootUri: readonlyDir,
          includeGlobs: ["**/*.kvcanvas"],
          excludeGlobs: [],
          access: "read-only",
        },
      ],
    };
    return {
      rootDir,
      mainDir,
      readonlyDir,
      outsideDir,
      manifest,
      env: { HOME: join(rootDir, "home") },
      vaultDir: rootDir,
    };
  }

  test("resolves confined targets, persists atomically with expectedSha256, and rejects symlink/traversal", async () => {
    const fixture = createFixture();
    const store = createVaultCanvasAgentStore({
      manifest: fixture.manifest,
      vaultDir: fixture.vaultDir,
      env: fixture.env,
    });
    const resolved = await store.resolveTarget({
      sourceRefId: "src-main",
      canvasPath: "boards/board.kvcanvas",
    });
    expect(resolved.relativePath).toBe("boards/board.kvcanvas");
    expect(resolved.readOnly).toBe(false);
    expect(resolved.document.id).toBe("agent-canvas");

    const added = await executeCanvasAgentTool(
      "canvas_add_nodes",
      {
        nodes: [{ id: "note-new", type: "note", data: { text: "Persisted" } }],
      },
      {
        document: resolved.document,
        canvas: {
          sourceRefId: resolved.sourceRefId,
          relativePath: resolved.relativePath,
          documentId: resolved.document.id,
          sha256: resolved.sha256,
        },
        locale: "en",
      },
    );
    const receipt = await store.persist(
      resolved,
      added.nextDocument!,
      resolved.sha256,
    );
    expect(receipt.relativePath).toBe("boards/board.kvcanvas");
    const disk = parseCanvasDocument(
      readFileSync(join(fixture.mainDir, "boards", "board.kvcanvas"), "utf8"),
    );
    expect(disk.valid).toBe(true);
    expect(disk.document?.nodes.some((node) => node.id === "note-new")).toBe(
      true,
    );

    await expectToolError(
      store.persist(resolved, resolved.document, resolved.sha256),
      "CONFLICT",
    );
    await expectToolError(
      store.resolveTarget({
        sourceRefId: "src-main",
        canvasPath: "boards/link.kvcanvas",
      }),
      "SYMLINK_ESCAPE",
    );
    await expectToolError(
      store.resolveTarget({
        sourceRefId: "src-main",
        canvasPath: "../notes-readonly/locked.kvcanvas",
      }),
      "PATH_TRAVERSAL",
    );
    const locked = await store.resolveTarget({
      sourceRefId: "src-readonly",
      canvasPath: "locked.kvcanvas",
    });
    expect(locked.readOnly).toBe(true);
    await expectToolError(
      store.persist(locked, locked.document),
      "SOURCE_READ_ONLY",
    );
    await expectToolError(
      store.resolveTarget(
        { sourceRefId: "src-readonly", canvasPath: "locked.kvcanvas" },
        { write: true },
      ),
      "SOURCE_READ_ONLY",
    );
  });

  test("persists exports to safe relative paths and rejects overwrite/traversal/existing collisions", async () => {
    const fixture = createFixture();
    const store = createVaultCanvasAgentStore({
      manifest: fixture.manifest,
      vaultDir: fixture.vaultDir,
      env: fixture.env,
    });
    const resolved = await store.resolveTarget({
      sourceRefId: "src-main",
      canvasPath: "boards/board.kvcanvas",
    });
    const exported = await executeCanvasAgentTool(
      "canvas_export",
      { format: "markdown", relativePath: "exports/board.md" },
      {
        document: resolved.document,
        canvas: {
          sourceRefId: resolved.sourceRefId,
          relativePath: resolved.relativePath,
          documentId: resolved.document.id,
          sha256: resolved.sha256,
        },
        locale: "en",
        exportCanvas: store.persistExport,
      },
    );
    expect(exported.result.data.relativePath).toBe("exports/board.md");
    expect(
      readFileSync(join(fixture.mainDir, "exports", "board.md"), "utf8"),
    ).toContain("Agent Board");

    await expectToolError(
      executeCanvasAgentTool(
        "canvas_export",
        { format: "markdown", relativePath: "exports/board.md" },
        {
          document: resolved.document,
          canvas: {
            sourceRefId: resolved.sourceRefId,
            relativePath: resolved.relativePath,
            documentId: resolved.document.id,
            sha256: resolved.sha256,
          },
          locale: "en",
          exportCanvas: store.persistExport,
        },
      ),
      "CONFLICT",
    );
    await expectToolError(
      executeCanvasAgentTool(
        "canvas_export",
        { format: "kvcanvas", relativePath: "boards/board.kvcanvas" },
        {
          document: resolved.document,
          canvas: {
            sourceRefId: resolved.sourceRefId,
            relativePath: resolved.relativePath,
            documentId: resolved.document.id,
            sha256: resolved.sha256,
          },
          locale: "en",
          exportCanvas: store.persistExport,
        },
      ),
      "CONFLICT",
    );
  });

  test("resolves explicit active canvas context paths inside SourceRef roots", () => {
    const fixture = createFixture();
    const resolved = resolveCanvasAgentContextPath(
      fixture.manifest,
      fixture.vaultDir,
      join(fixture.mainDir, "boards", "board.kvcanvas"),
      { env: fixture.env },
    );
    expect(resolved).toEqual({
      sourceRefId: "src-main",
      relativePath: "boards/board.kvcanvas",
    });
    expect(
      resolveCanvasAgentContextPath(
        fixture.manifest,
        fixture.vaultDir,
        join(fixture.outsideDir, "outside.kvcanvas"),
        { env: fixture.env },
      ),
    ).toBeNull();
  });
});
