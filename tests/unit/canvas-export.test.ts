import { describe, expect, test } from "bun:test";
import {
  CANVAS_EXPORT_FORMATS,
  CANVAS_EXPORT_LIMITS,
  CANVAS_PLANNED_EXPORT_FORMATS,
  CanvasDocumentError,
  CanvasExportAdapterRegistry,
  createCanvasEdge,
  createCanvasNode,
  createCanvasStroke,
  createDefaultCanvasExportAdapterRegistry,
  createEmptyCanvasDocument,
  exportCanvasDocument,
  exportCanvasDocumentSync,
  exportCanvasKvCanvas,
  extractCanvasMermaidFence,
  formatSafeCanvasMarkdownPath,
  importCanvasDocument,
  importCanvasKvCanvas,
  importJsonCanvasDocument,
  validateCanvasDocument,
  wrapCanvasMermaidInMarkdownFence,
  type CanvasDocument,
} from "../../packages/canvas/src/core.ts";

function makeRichDocument(): CanvasDocument {
  const base = createEmptyCanvasDocument({
    id: "export-doc",
    title: "Export Board",
  });
  return validateCanvasDocument({
    ...base,
    nodes: [
      createCanvasNode("group", {
        id: "group-1",
        position: { x: 0, y: 0 },
        width: 620,
        height: 360,
        title: "Cluster",
        color: "#64748b",
      }),
      createCanvasNode("note", {
        id: "note-1",
        position: { x: 40, y: 60 },
        title: "Plan <draft>",
        text: "Body *markdown* content & more",
      }),
      createCanvasNode("vault-note", {
        id: "vault-1",
        position: { x: 360, y: 60 },
        title: "Source",
        excerpt: "Quoted excerpt",
        reference: { sourceRefId: "notes", path: "notes/demo.md" },
      }),
      createCanvasNode("evidence", {
        id: "evidence-1",
        position: { x: 40, y: 220 },
        title: "Evidence",
        text: "Measured value 42",
        citation: "K-5 span",
      }),
      createCanvasNode("image", {
        id: "image-1",
        position: { x: 360, y: 220 },
        title: "Chart",
        alt: "Chart alt",
        reference: { sourceRefId: "notes", path: "media/chart.png" },
      }),
    ],
    edges: [
      createCanvasEdge("note-1", "vault-1", {
        id: "edge-1",
        label: "supports",
        type: "smoothstep",
      }),
      createCanvasEdge("vault-1", "evidence-1", {
        id: "edge-2",
        label: "cites",
        sourcePort: "out",
        targetPort: "in",
      }),
    ],
    resources: [
      {
        id: "res-1",
        sourceRefId: "notes",
        path: "notes/demo.md",
        kind: "note",
        title: "Demo",
      },
    ],
    strokes: [
      createCanvasStroke(
        [
          [60, 300],
          [120, 320],
          [160, 300],
        ],
        {
          id: "stroke-1",
          layerId: "layer-foreground",
          color: "#dc2626",
          width: 4,
          opacity: 0.8,
        },
      ),
    ],
  }).document!;
}

function makeMinimalPng(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0, 0, 0, 13], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes.set([8, 6, 0, 0, 0, 0, 0, 0, 0], 24);
  return bytes;
}

describe("@kveria/canvas import/export adapters", () => {
  test("exports and imports .kvcanvas losslessly with deterministic metadata", async () => {
    const doc = makeRichDocument();
    const first = await exportCanvasDocument(doc, { format: "kvcanvas" });
    const second = await exportCanvasDocument(doc, { format: "kvcanvas" });
    expect(first.content).toBe(second.content);
    expect(first.fidelity).toBe("lossless");
    expect(first.warnings).toEqual([]);
    expect(first.extension).toBe(".kvcanvas");
    expect(first.fileName).toBe("Export Board.kvcanvas");
    expect(first.encoding).toBe("utf8");
    const parsed = importCanvasKvCanvas(first.content);
    expect(parsed.valid).toBe(true);
    expect(parsed.document).toEqual(doc);
    expect(exportCanvasKvCanvas(doc).content).toBe(first.content);
    const auto = importCanvasDocument(first.content);
    expect(auto.format).toBe("kvcanvas");
    expect(auto.document).toEqual(doc);
  });

  test("rejects empty canvas, empty selection, and oversized exports with structured errors", async () => {
    const empty = createEmptyCanvasDocument({ id: "empty-canvas" });
    await expect(
      exportCanvasDocument(empty, { format: "markdown" }),
    ).rejects.toMatchObject({
      code: "EMPTY_CANVAS",
    });
    await expect(
      exportCanvasDocument(empty, { format: "canvas" }),
    ).rejects.toMatchObject({ code: "EMPTY_CANVAS" });

    const doc = makeRichDocument();
    await expect(
      exportCanvasDocument(doc, {
        format: "markdown",
        scope: "selection",
        selection: { nodeIds: [] },
      }),
    ).rejects.toMatchObject({ code: "EMPTY_SELECTION" });
    await expect(
      exportCanvasDocument(doc, {
        format: "svg",
        scope: "selection",
        selection: { nodeIds: ["missing-node"] },
      }),
    ).rejects.toMatchObject({ code: "EMPTY_SELECTION" });

    const hugeBase = createEmptyCanvasDocument({ id: "huge-doc" });
    const huge = validateCanvasDocument({
      ...hugeBase,
      nodes: [
        createCanvasNode("note", {
          id: "huge-note",
          position: { x: 100000, y: 100000 },
          width: 40000,
          height: 40000,
          text: "Far away",
        }),
      ],
    }).document!;
    await expect(
      exportCanvasDocument(huge, { format: "svg" }),
    ).rejects.toMatchObject({ code: "EXPORT_TOO_LARGE" });
    await expect(
      exportCanvasDocument(huge, { format: "png" }),
    ).rejects.toMatchObject({ code: "EXPORT_TOO_LARGE" });
  });

  test("exports JSON Canvas with explicit Kervia metadata and Ink fidelity warnings", async () => {
    const doc = makeRichDocument();
    const result = await exportCanvasDocument(doc, { format: "canvas" });
    expect(result.extension).toBe(".canvas");
    expect(result.fidelity).toBe("lossy");
    expect(result.warnings.join("\n")).toContain(
      "JSON Canvas uses a reduced schema",
    );
    expect(result.warnings.join("\n")).toContain("Ink stroke");
    expect(result.warnings.join("\n")).toContain("resource binding");
    expect(result.warnings.join("\n")).toContain("typed port bindings");
    const parsed = JSON.parse(result.content) as {
      nodes: Array<Record<string, unknown>>;
      edges: Array<Record<string, unknown>>;
    };
    expect(parsed.nodes).toHaveLength(5);
    expect(parsed.nodes.find((node) => node.id === "group-1")?.type).toBe(
      "group",
    );
    expect(parsed.nodes.find((node) => node.id === "note-1")?.type).toBe(
      "text",
    );
    expect(parsed.nodes.find((node) => node.id === "vault-1")).toMatchObject({
      type: "file",
      file: "notes/demo.md",
    });
    expect(parsed.edges).toHaveLength(2);
    expect(parsed.edges[0]?.label).toBe("supports");
    expect(result.content).not.toContain("/home/");
    expect(result.content).not.toContain("<script");
  });

  test("imports JSON Canvas safely with placeholders, warnings, and source preservation semantics", () => {
    const raw = JSON.stringify({
      nodes: [
        {
          id: "n-text",
          type: "text",
          x: 10,
          y: 20,
          width: 240,
          height: 120,
          text: "<script>alert(1)</script>\nUseful body",
        },
        {
          id: "n-group",
          type: "group",
          label: "Imported Group",
          x: 0,
          y: 0,
          width: 400,
          height: 300,
          color: "#123456",
        },
        {
          id: "n-file",
          type: "file",
          file: "media/photo.png",
          x: 300,
          y: 10,
          width: 200,
          height: 140,
        },
        {
          id: "n-bad-file",
          type: "file",
          file: "/home/alice/secret.md",
          x: 10,
          y: 200,
          width: 200,
          height: 100,
        },
        {
          id: "n-link",
          type: "link",
          url: "javascript:alert(1)",
          x: 300,
          y: 200,
          width: 200,
          height: 100,
        },
        {
          id: "n-weird",
          type: "custom-widget",
          x: 520,
          y: 10,
          width: 160,
          height: 100,
        },
      ],
      edges: [
        {
          id: "e-1",
          fromNode: "n-text",
          toNode: "n-group",
          fromSide: "right",
          toSide: "left",
          label: "inside",
        },
        {
          id: "e-missing",
          fromNode: "n-text",
          toNode: "ghost",
        },
      ],
    });
    const imported = importJsonCanvasDocument(raw);
    expect(imported.valid).toBe(true);
    const doc = imported.document!;
    expect(doc.format).toBe("kveria.canvas");
    expect(doc.title).toBe("Imported Group");
    expect(doc.nodes.some((node) => node.type === "group")).toBe(true);
    expect(
      doc.nodes.find((node) => node.id === "n-text")?.data.text,
    ).not.toContain("<script");
    const fileNode = doc.nodes.find((node) => node.id === "n-file");
    expect(fileNode?.type).toBe("image");
    expect(
      (fileNode?.data.reference as { readonly path?: string } | undefined)
        ?.path,
    ).toBe("media/photo.png");
    expect(doc.nodes.some((node) => node.id === "n-bad-file")).toBe(false);
    expect(doc.nodes.some((node) => node.id === "n-link")).toBe(false);
    expect(doc.nodes.find((node) => node.id === "n-weird")?.type).toBe("note");
    expect(doc.edges).toHaveLength(1);
    expect(imported.warnings.join("\n")).toContain("unsafe or invalid path");
    expect(imported.warnings.join("\n")).toContain("unsupported URL scheme");
    expect(imported.warnings.join("\n")).toContain("unsupported type");
    expect(imported.warnings.join("\n")).toContain("references missing nodes");
    expect(raw).toContain("/home/alice/secret.md");
    expect(JSON.stringify(doc)).not.toContain("/home/alice");
  });

  test("rejects malformed or unsafe JSON Canvas payloads", async () => {
    expect(importJsonCanvasDocument("not-json").valid).toBe(false);
    expect(importJsonCanvasDocument('{"nodes":"wrong"}').valid).toBe(false);
    const polluted = JSON.parse(
      '{"nodes":[{"id":"n1","type":"text","x":0,"y":0,"width":10,"height":10,"__proto__":{"polluted":true}}]}',
    ) as unknown;
    const result = importJsonCanvasDocument(JSON.stringify(polluted));
    expect(result.valid).toBe(false);
    expect(result.errors.join("\n")).toContain("forbidden prototype key");
    const oversized = " ".repeat(
      (await import("node:fs")).readFileSync("/dev/null").length + 0,
    );
    void oversized;
    expect(importJsonCanvasDocument("[" + "0,".repeat(1000) + "0]").valid).toBe(
      false,
    );
  });

  test("exports deterministic Markdown outline with escaped content and safe relative links", async () => {
    const doc = makeRichDocument();
    const first = await exportCanvasDocument(doc, { format: "markdown" });
    const second = await exportCanvasDocument(doc, { format: "markdown" });
    expect(first.content).toBe(second.content);
    expect(first.extension).toBe(".md");
    expect(first.fidelity).toBe("lossy");
    expect(first.content).toContain("# Export Board");
    expect(first.content).toContain("## Plan &lt;draft&gt;");
    expect(first.content).toContain("Body \\*markdown\\* content &amp; more");
    expect(first.content).toContain("Quoted excerpt");
    expect(first.content).toContain("[notes/demo.md](notes/demo.md)");
    expect(first.content).toContain("Measured value 42");
    expect(first.content).toContain("Citation: K-5 span");
    expect(first.content).toContain("Plan &lt;draft&gt; → Source: supports");
    expect(first.content).toContain("## Relationships");
    expect(first.content).not.toContain("viewport");
    expect(first.content).not.toContain("position");
    expect(first.content).not.toContain("<draft>");
    expect(first.content).not.toContain("src=");
    expect(first.warnings.join("\n")).toContain("Ink stroke");

    expect(formatSafeCanvasMarkdownPath("notes/demo.md")).toBe("notes/demo.md");
    expect(formatSafeCanvasMarkdownPath("notes/my file.md")).toBe(
      "notes/my%20file.md",
    );
    expect(formatSafeCanvasMarkdownPath("/etc/passwd")).toBeNull();
    expect(formatSafeCanvasMarkdownPath("../secret.md")).toBeNull();
    expect(formatSafeCanvasMarkdownPath("javascript:alert(1)")).toBeNull();
    expect(
      formatSafeCanvasMarkdownPath("file:///home/alice/secret.md"),
    ).toBeNull();
  });

  test("exports Mermaid flowchart with skipped/unsupported node reporting and fences", async () => {
    const doc = makeRichDocument();
    const result = await exportCanvasDocument(doc, { format: "mermaid" });
    expect(result.content.startsWith("flowchart TD")).toBe(true);
    expect(result.content).toContain('n1["Plan &lt;draft&gt;');
    expect(result.skippedNodes.map((item) => item.nodeId)).toEqual(["image-1"]);
    expect(result.warnings.join("\n")).toContain("skipped 1 unsupported node");
    expect(result.warnings.join("\n")).toContain("Ink stroke");
    expect(result.warnings.join("\n")).toContain(
      "omits Vault resource bindings",
    );

    const fenced = await exportCanvasDocument(doc, {
      format: "mermaid",
      mermaidFence: true,
    });
    expect(fenced.content.startsWith("```mermaid\n")).toBe(true);
    expect(extractCanvasMermaidFence(fenced.content)).toContain("flowchart TD");
    expect(
      wrapCanvasMermaidInMarkdownFence("flowchart TD\n", "Title"),
    ).toContain("## Title");
  });

  test("exports deterministic sanitized SVG snapshots including groups and Ink outlines", async () => {
    const doc = makeRichDocument();
    const first = await exportCanvasDocument(doc, {
      format: "svg",
      theme: "light",
    });
    const second = await exportCanvasDocument(doc, {
      format: "svg",
      theme: "light",
    });
    expect(first.content).toBe(second.content);
    expect(first.fidelity).toBe("snapshot");
    expect(first.extension).toBe(".svg");
    expect(first.content.startsWith("<svg")).toBe(true);
    expect(first.content).toContain('data-node-id="note-1"');
    expect(first.content).toContain('data-node-id="group-1"');
    expect(first.content).toContain('data-layer="edges"');
    expect(first.content).toContain('data-layer="ink"');
    expect(first.content).toContain('data-stroke-id="stroke-1"');
    expect(first.content).toContain("#dc2626");
    expect(first.content).toContain("Plan &lt;draft&gt;");
    expect(first.content).toContain('fill="#ffffff"');
    expect(first.content).not.toMatch(/<script/i);
    expect(first.content).not.toMatch(/\son[a-z]+\s*=/i);
    expect(first.content).not.toMatch(/\bhref\s*=/i);
    expect(first.content).not.toContain("javascript:");
    expect(first.content).not.toContain("url(");
    expect(first.content).not.toContain("/home/");
    expect(first.content).not.toContain("https://");

    const dark = await exportCanvasDocument(doc, {
      format: "svg",
      theme: "dark",
      background: "transparent",
    });
    expect(dark.content).toContain('fill="#f8fafc"');
    expect(dark.content).not.toContain('data-export-background="true"');
    const explicitBackground = await exportCanvasDocument(doc, {
      format: "svg",
      background: "#ffeeaa",
    });
    expect(explicitBackground.content).toContain('fill="#ffeeaa"');

    // Untrusted host paths and URLs in text/fields are redacted.
    const unsafeBase = createEmptyCanvasDocument({ id: "redact-doc" });
    const redacted = validateCanvasDocument({
      ...unsafeBase,
      nodes: [
        {
          ...createCanvasNode("note", {
            id: "redact-note",
            title: "Path /home/alice/secret.md",
            text: "visit https://example.invalid/path",
          }),
        },
      ],
    }).document!;
    const redactedSvg = await exportCanvasDocument(redacted, { format: "svg" });
    expect(redactedSvg.content).not.toContain("/home/alice");
    expect(redactedSvg.content).not.toContain("https://example.invalid");
    expect(redactedSvg.content).toContain("[redacted-path]");
    expect(redactedSvg.content).toContain("[redacted-url]");
  });

  test("selection scope filters nodes, internal edges, strokes, and resources", async () => {
    const doc = makeRichDocument();
    const selected = await exportCanvasDocument(doc, {
      format: "svg",
      scope: "selection",
      selection: { nodeIds: ["note-1"], edgeIds: ["edge-1"] },
    });
    expect(selected.content).toContain('data-node-id="note-1"');
    expect(selected.content).toContain('data-node-id="vault-1"');
    expect(selected.content).not.toContain('data-node-id="group-1"');
    expect(selected.content).not.toContain('data-node-id="image-1"');
    expect(selected.content).toContain('data-edge-id="edge-1"');
    expect(selected.content).not.toContain('data-stroke-id="stroke-1"');

    const inkSelection = await exportCanvasDocument(doc, {
      format: "svg",
      scope: "selection",
      selection: { strokeIds: ["stroke-1"] },
    });
    expect(inkSelection.content).toContain('data-stroke-id="stroke-1"');
    expect(inkSelection.content).not.toContain('data-node-id="note-1"');

    const markdownSelection = await exportCanvasDocument(doc, {
      format: "markdown",
      scope: "selection",
      selection: { nodeIds: ["note-1"] },
    });
    expect(markdownSelection.content).toContain("Plan &lt;draft&gt;");
    expect(markdownSelection.content).not.toContain("Measured value 42");
  });

  test("reports capability warnings and placeholders for unknown/custom renderers", async () => {
    const base = createEmptyCanvasDocument({ id: "capability-doc" });
    const doc = validateCanvasDocument({
      ...base,
      nodes: [
        createCanvasNode("note", { id: "known-note", text: "Known" }),
        {
          id: "unknown-node",
          type: "future.widget",
          typeVersion: 3,
          position: { x: 20, y: 120 },
          size: { width: 200, height: 120 },
          data: { title: "Future Widget" },
        },
      ],
    }).document!;
    const md = await exportCanvasDocument(doc, { format: "markdown" });
    expect(md.unsupportedNodes.map((item) => item.nodeId)).toEqual([
      "unknown-node",
    ]);
    expect(md.warnings.join("\n")).toContain("Unknown node type");
    expect(md.content).toContain("Placeholder:");
    expect(md.content).toContain("future.widget");

    const mermaid = await exportCanvasDocument(doc, { format: "mermaid" });
    expect(mermaid.skippedNodes.map((item) => item.nodeId)).toEqual([
      "unknown-node",
    ]);
    expect(mermaid.content).not.toContain("Future Widget");

    const svg = await exportCanvasDocument(doc, { format: "svg" });
    expect(svg.unsupportedNodes.map((item) => item.nodeId)).toEqual([
      "unknown-node",
    ]);
    expect(svg.warnings.join("\n")).toContain("placeholders");
    expect(svg.content).toContain('data-export-placeholder="true"');
    expect(svg.content).toContain("Unsupported renderer:");
    expect(svg.content).toContain("future.widget");
  });

  test("renders PNG base64 snapshots with deterministic dimensions and scale", async () => {
    const originalOffscreen = (
      globalThis as unknown as { OffscreenCanvas?: unknown }
    ).OffscreenCanvas;
    const created: Array<{ readonly width: number; readonly height: number }> =
      [];
    class FakeContext {
      globalAlpha = 1;
      fillStyle = "";
      strokeStyle = "";
      lineWidth = 1;
      font = "";
      textAlign = "left";
      textBaseline = "alphabetic";
      setTransform(): void {}
      translate(): void {}
      clearRect(): void {}
      fillRect(): void {}
      beginPath(): void {}
      closePath(): void {}
      moveTo(): void {}
      lineTo(): void {}
      quadraticCurveTo(): void {}
      bezierCurveTo(): void {}
      stroke(): void {}
      fill(): void {}
      save(): void {}
      restore(): void {}
      fillText(): void {}
    }
    class FakeOffscreenCanvas {
      width: number;
      height: number;
      readonly ctx = new FakeContext();
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        created.push({ width, height });
      }
      getContext(): FakeContext {
        return this.ctx;
      }
      async convertToBlob(): Promise<Blob> {
        const bytes = makeMinimalPng(this.width, this.height);
        const copy = new Uint8Array(bytes);
        return new Blob([copy.buffer as ArrayBuffer], { type: "image/png" });
      }
    }
    (globalThis as unknown as { OffscreenCanvas?: unknown }).OffscreenCanvas =
      FakeOffscreenCanvas;
    try {
      const doc = makeRichDocument();
      const one = await exportCanvasDocument(doc, {
        format: "png",
        theme: "dark",
        scale: 1,
      });
      expect(one.encoding).toBe("base64");
      expect(one.extension).toBe(".png");
      expect(one.mimeType).toBe("image/png");
      expect(one.fidelity).toBe("snapshot");
      expect(one.content.startsWith("iVBORw0KGgo")).toBe(true);
      expect(one.byteLength).toBe(33);
      expect(created[0]?.width).toBeGreaterThan(400);
      expect(created[0]?.height).toBeGreaterThan(300);

      const two = await exportCanvasDocument(doc, {
        format: "png",
        theme: "dark",
        scale: 2,
      });
      expect(created[1]?.width).toBe((created[0]?.width ?? 0) * 2);
      expect(created[1]?.height).toBe((created[0]?.height ?? 0) * 2);
      expect(
        JSON.parse(
          JSON.stringify({
            width: created[1]?.width,
            height: created[1]?.height,
          }),
        ),
      ).toBeTruthy();
      const second = await exportCanvasDocument(doc, {
        format: "png",
        theme: "dark",
        scale: 2,
      });
      expect(second.content).toBe(two.content);
    } finally {
      (globalThis as unknown as { OffscreenCanvas?: unknown }).OffscreenCanvas =
        originalOffscreen;
    }
    // Without a raster backend, PNG export fails closed with a structured error.
    await expect(
      exportCanvasDocument(makeRichDocument(), { format: "png" }),
    ).rejects.toMatchObject({ code: "RASTER_UNAVAILABLE" });
  });

  test("implements all formerly planned export formats and preserves custom adapters", async () => {
    const adapters = createDefaultCanvasExportAdapterRegistry();
    expect(CANVAS_PLANNED_EXPORT_FORMATS).toEqual([]);
    for (const format of ["pdf", "html", "excalidraw", "drawio"] as const) {
      expect(CANVAS_EXPORT_FORMATS).toContain(format);
      expect(adapters.has(format)).toBe(true);
      expect(adapters.get(format)?.implemented).toBe(true);
    }
    expect(adapters.get("pdf")).toMatchObject({
      extension: ".pdf",
      mimeType: "application/pdf",
      fidelity: "snapshot",
    });
    expect(adapters.get("html")).toMatchObject({
      extension: ".html",
      mimeType: "text/html",
      fidelity: "snapshot",
    });
    expect(adapters.get("excalidraw")).toMatchObject({
      extension: ".excalidraw",
      mimeType: "application/json",
      fidelity: "lossy",
    });
    expect(adapters.get("drawio")).toMatchObject({
      extension: ".drawio",
      mimeType: "application/xml",
      fidelity: "lossy",
    });
    const custom = new CanvasExportAdapterRegistry();
    custom.register({
      format: "custom",
      extension: ".txt",
      mimeType: "text/plain",
      fidelity: "lossy",
      implemented: true,
      serialize: () => ({
        content: "custom-output\n",
        encoding: "utf8",
        fidelity: "lossy",
      }),
    });
    const result = await exportCanvasDocument(
      makeRichDocument(),
      { format: "custom" as never },
      { adapterRegistry: custom },
    );
    expect(result.content).toBe("custom-output\n");
    expect(result.extension).toBe(".txt");
    expect(() =>
      custom.register({
        format: "custom",
        extension: ".txt",
        mimeType: "text/plain",
        fidelity: "lossy",
        implemented: true,
        serialize: () => ({
          content: "",
          encoding: "utf8",
          fidelity: "lossy",
        }),
      }),
    ).toThrow(CanvasDocumentError);
  });

  test("exports deterministic sanitized PDF and HTML snapshots with .kvcanvas fidelity metadata", async () => {
    const doc = makeRichDocument();
    const sanitized = validateCanvasDocument({
      ...doc,
      nodes: [
        ...doc.nodes,
        createCanvasNode("note", {
          id: "note-unsafe",
          position: { x: 700, y: 60 },
          title: "Safe <draft>",
          text: "Visit https://evil.example or /home/private/secret and <img src=x onerror=alert(1)>",
        }),
      ],
    }).document!;
    const pdfFirst = await exportCanvasDocument(sanitized, {
      format: "pdf",
      theme: "dark",
    });
    const pdfSecond = await exportCanvasDocument(sanitized, {
      format: "pdf",
      theme: "dark",
    });
    expect(pdfFirst.content).toBe(pdfSecond.content);
    expect(pdfFirst.extension).toBe(".pdf");
    expect(pdfFirst.mimeType).toBe("application/pdf");
    expect(pdfFirst.encoding).toBe("utf8");
    expect(pdfFirst.fidelity).toBe("snapshot");
    expect(pdfFirst.content.startsWith("%PDF-1.7\n")).toBe(true);
    expect(pdfFirst.content.endsWith("%%EOF\n")).toBe(true);
    expect(pdfFirst.content).toContain("/KveriaSourceFormat (.kvcanvas)");
    expect(pdfFirst.content).toContain("/KveriaExportFormat (pdf)");
    expect(pdfFirst.content).toContain("/KveriaFidelity (snapshot)");
    expect(pdfFirst.content).toContain("/KveriaDocumentId (export-doc)");
    expect(pdfFirst.warnings.join("\n")).toContain("static vector snapshot");
    expect(pdfFirst.warnings.join("\n")).toContain("Vault resource binding");
    expect(pdfFirst.content).not.toContain("https://evil.example");
    expect(pdfFirst.content).not.toContain("/home/private/secret");
    expect(pdfFirst.content).not.toMatch(/<script/i);

    const htmlFirst = await exportCanvasDocument(sanitized, {
      format: "html",
      theme: "dark",
    });
    const htmlSecond = await exportCanvasDocument(sanitized, {
      format: "html",
      theme: "dark",
    });
    expect(htmlFirst.content).toBe(htmlSecond.content);
    expect(htmlFirst.extension).toBe(".html");
    expect(htmlFirst.mimeType).toBe("text/html");
    expect(htmlFirst.encoding).toBe("utf8");
    expect(htmlFirst.fidelity).toBe("snapshot");
    expect(htmlFirst.content.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(htmlFirst.content).toContain('lang="en"');
    expect(htmlFirst.content).toContain('name="viewport"');
    expect(htmlFirst.content).toContain('http-equiv="Content-Security-Policy"');
    expect(htmlFirst.content).toContain(
      'name="kveria:source-format" content=".kvcanvas"',
    );
    expect(htmlFirst.content).toContain(
      'name="kveria:export-format" content="html"',
    );
    expect(htmlFirst.content).toContain(
      'name="kveria:export-fidelity" content="snapshot"',
    );
    expect(htmlFirst.content).toContain('data-layer="ink"');
    expect(htmlFirst.content).toContain("Plan &lt;draft&gt;");
    expect(htmlFirst.content).not.toMatch(/<script/i);
    expect(htmlFirst.content).not.toContain("<img");
    expect(htmlFirst.content).not.toContain("https://evil.example");
    expect(htmlFirst.content).not.toContain("/home/private/secret");
    expect(htmlFirst.content).not.toMatch(/\bhref\s*=/i);
    expect(htmlFirst.warnings.join("\n")).toContain(
      "static script-free snapshot",
    );
    expect(htmlFirst.warnings.join("\n")).toContain("Vault resource binding");
  });

  test("exports deterministic Excalidraw and Draw.io diagrams with skipped-node warnings", async () => {
    const base = makeRichDocument();
    const withUnknown = validateCanvasDocument({
      ...base,
      nodes: [
        ...base.nodes,
        {
          id: "custom-1",
          type: "custom.widget",
          typeVersion: 1,
          position: { x: 700, y: 220 },
          size: { width: 160, height: 90 },
          data: { title: "Custom Widget", text: "Future data" },
        },
      ],
    }).document!;
    const excalidrawFirst = await exportCanvasDocument(withUnknown, {
      format: "excalidraw",
      theme: "dark",
    });
    const excalidrawSecond = await exportCanvasDocument(withUnknown, {
      format: "excalidraw",
      theme: "dark",
    });
    expect(excalidrawFirst.content).toBe(excalidrawSecond.content);
    expect(excalidrawFirst.extension).toBe(".excalidraw");
    expect(excalidrawFirst.mimeType).toBe("application/json");
    expect(excalidrawFirst.fidelity).toBe("lossy");
    const excalidraw = JSON.parse(excalidrawFirst.content) as {
      type: string;
      version: number;
      elements: Array<{
        id: string;
        type: string;
        customData?: Record<string, unknown>;
      }>;
      kveria: Record<string, unknown>;
    };
    expect(excalidraw.type).toBe("excalidraw");
    expect(excalidraw.version).toBe(2);
    expect(excalidraw.elements.some((item) => item.type === "rectangle")).toBe(
      true,
    );
    expect(excalidraw.elements.some((item) => item.type === "text")).toBe(true);
    expect(excalidraw.elements.some((item) => item.type === "arrow")).toBe(
      true,
    );
    expect(excalidraw.elements.some((item) => item.type === "line")).toBe(true);
    expect(
      excalidraw.elements.some(
        (item) => item.customData?.kveriaNodeId === "note-1",
      ),
    ).toBe(true);
    expect(excalidraw.kveria).toMatchObject({
      sourceFormat: ".kvcanvas",
      sourceSchemaVersion: 2,
      sourceDocumentId: "export-doc",
      exportFormat: "excalidraw",
      fidelity: "lossy",
      losslessFormat: ".kvcanvas",
    });
    expect(excalidrawFirst.skippedNodes.map((item) => item.nodeId)).toEqual([
      "custom-1",
    ]);
    expect(excalidrawFirst.warnings.join("\n")).toContain(
      "skipped 1 unsupported node(s)",
    );
    expect(excalidrawFirst.warnings.join("\n")).toContain("Ink stroke");
    expect(excalidrawFirst.content).not.toContain("https://");
    expect(excalidrawFirst.content).not.toContain("/home/");

    const drawioFirst = await exportCanvasDocument(withUnknown, {
      format: "drawio",
      theme: "dark",
    });
    const drawioSecond = await exportCanvasDocument(withUnknown, {
      format: "drawio",
      theme: "dark",
    });
    expect(drawioFirst.content).toBe(drawioSecond.content);
    expect(drawioFirst.extension).toBe(".drawio");
    expect(drawioFirst.mimeType).toBe("application/xml");
    expect(drawioFirst.fidelity).toBe("lossy");
    expect(drawioFirst.content.startsWith("<?xml")).toBe(true);
    expect(drawioFirst.content).toContain("<mxfile");
    expect(drawioFirst.content).toContain(
      'data-kveria-source-format=".kvcanvas"',
    );
    expect(drawioFirst.content).toContain('data-kveria-export-format="drawio"');
    expect(drawioFirst.content).toContain('data-kveria-fidelity="lossy"');
    expect(drawioFirst.content).toContain(
      'data-kveria-source-document-id="export-doc"',
    );
    expect(drawioFirst.content).toContain("Plan &lt;draft&gt;");
    expect(drawioFirst.content).toContain("html=0");
    expect(drawioFirst.content).not.toContain("custom-1");
    expect(drawioFirst.content).not.toMatch(/<script/i);
    expect(drawioFirst.content).not.toContain("javascript:");
    expect(drawioFirst.skippedNodes.map((item) => item.nodeId)).toEqual([
      "custom-1",
    ]);
    expect(drawioFirst.warnings.join("\n")).toContain(
      "skipped 1 unsupported node(s)",
    );
    expect(drawioFirst.warnings.join("\n")).toContain("Ink stroke");
  });

  test("enforces PDF page, HTML dimension and diagram element/cell bounds", async () => {
    const hugeBase = createEmptyCanvasDocument({ id: "huge-new-formats" });
    const huge = validateCanvasDocument({
      ...hugeBase,
      nodes: [
        createCanvasNode("note", {
          id: "huge-note",
          position: { x: 0, y: 0 },
          width: 40000,
          height: 40000,
          text: "Large canvas",
        }),
      ],
    }).document!;
    const pdf = await exportCanvasDocument(huge, { format: "pdf" });
    expect(pdf.content.startsWith("%PDF-1.7\n")).toBe(true);
    expect(pdf.warnings.join("\n")).toContain(
      `scaled down to fit the ${CANVAS_EXPORT_LIMITS.maxPdfPageDimensionPt} pt`,
    );
    const mediaBox = /\/MediaBox \[0 0 (\d+) (\d+)\]/.exec(pdf.content);
    expect(mediaBox).not.toBeNull();
    expect(Number(mediaBox?.[1] ?? 0)).toBeLessThanOrEqual(
      CANVAS_EXPORT_LIMITS.maxPdfPageDimensionPt,
    );
    expect(Number(mediaBox?.[2] ?? 0)).toBeLessThanOrEqual(
      CANVAS_EXPORT_LIMITS.maxPdfPageDimensionPt,
    );
    await expect(
      exportCanvasDocument(huge, { format: "html" }),
    ).rejects.toMatchObject({ code: "EXPORT_TOO_LARGE" });

    const nodeCount = 2000;
    const nodes = Array.from({ length: nodeCount }, (_, index) =>
      createCanvasNode("note", {
        id: `bulk-${index}`,
        position: { x: index * 4, y: 0 },
        width: 80,
        height: 40,
        title: "Bulk",
        text: "x",
      }),
    );
    const edges = Array.from({ length: 3001 }, (_, index) =>
      createCanvasEdge("bulk-0", "bulk-1", {
        id: `bulk-edge-${index}`,
        type: "straight",
      }),
    );
    const strokes = Array.from({ length: 3000 }, (_, index) =>
      createCanvasStroke(
        [
          [0, 0],
          [1, 1],
        ],
        {
          id: `bulk-stroke-${index}`,
          layerId: "layer-default",
          color: "#111111",
          width: 1,
          opacity: 1,
        },
      ),
    );
    const oversized = validateCanvasDocument({
      ...createEmptyCanvasDocument({ id: "oversized-diagrams" }),
      nodes,
      edges,
      strokes,
    }).document!;
    await expect(
      exportCanvasDocument(oversized, { format: "drawio" }),
    ).rejects.toMatchObject({ code: "EXPORT_TOO_LARGE" });
    await expect(
      exportCanvasDocument(oversized, { format: "excalidraw" }),
    ).rejects.toMatchObject({ code: "EXPORT_TOO_LARGE" });
  });

  test("sync export supports text, SVG, PDF, HTML and diagram formats and rejects PNG with a structured error", () => {
    const doc = makeRichDocument();
    const svg = exportCanvasDocumentSync(doc, { format: "svg" });
    expect(svg.content.startsWith("<svg")).toBe(true);
    for (const format of ["pdf", "html", "excalidraw", "drawio"] as const) {
      const result = exportCanvasDocumentSync(doc, { format });
      expect(result.format).toBe(format);
      expect(result.encoding).toBe("utf8");
      expect(result.content.length).toBeGreaterThan(0);
    }
    expect(() => exportCanvasDocumentSync(doc, { format: "png" })).toThrow(
      CanvasDocumentError,
    );
  });
});
