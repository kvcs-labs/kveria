import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  CANVAS_DEFAULT_LAYER_IDS,
  CanvasPdfBackdropPageCache,
  DEFAULT_CANVAS_PAGE_GAP,
  anchorStrokeToPdfBackdrop,
  assertValidCanvasDocument,
  buildInkRegionLinkCommand,
  computePdfBackdropPageRects,
  computeVisiblePdfPages,
  createCanvasNode,
  createEmptyCanvasDocument,
  exportCanvasDocumentSync,
  extractCanvasInkBacklinks,
  mergeCanvasInkIntoPdf,
  mergeCanvasInkIntoPdfWithPlugin,
  projectStrokeFromPdfAnchor,
  readCanvasInkLink,
  readCanvasPdfBackdropConfig,
  renderCanvasLatexToSvgDataUrl,
  type CanvasDocument,
  type CanvasResource,
  type CanvasStroke,
} from "../../packages/canvas/src/core.ts";
import { CanvasRuntime } from "../../packages/canvas/src/runtime.ts";
import { CanvasPanel } from "../../packages/canvas/src/CanvasPanel.tsx";

const PDF_RESOURCE: CanvasResource = {
  id: "res-pdf-1",
  kind: "pdf",
  sourceRefId: "src-pdf-1",
  path: "papers/attention.pdf",
  title: "Attention Is All You Need",
  mimeType: "application/pdf",
};

function makeStroke(
  id: string,
  x: number,
  y: number,
  options: Partial<CanvasStroke> = {},
): CanvasStroke {
  return {
    id,
    layerId: CANVAS_DEFAULT_LAYER_IDS.default,
    tool: "pen",
    color: "#2563eb",
    width: 3,
    opacity: 1,
    points: [
      [x, y, 0.5],
      [x + 60, y + 18, 0.8],
    ],
    ...options,
  };
}

describe("Virtualized PDF backdrop and page-normalized Ink anchoring", () => {
  test("virtualizes a 100-page PDF and evicts LRU cached pages", () => {
    const pages = computePdfBackdropPageRects({
      resourceId: PDF_RESOURCE.id,
      pageCount: 100,
    });
    expect(pages).toHaveLength(100);
    expect(pages[0]?.pageNumber).toBe(1);
    expect(pages[1]?.y).toBe((pages[0]?.height ?? 0) + DEFAULT_CANVAS_PAGE_GAP);

    const visible = computeVisiblePdfPages(
      pages,
      { x: 0, y: 2400, width: 800, height: 1000 },
      1,
    );
    expect(visible.length).toBeGreaterThanOrEqual(2);
    expect(visible.length).toBeLessThanOrEqual(5);
    expect(visible[0]?.pageNumber).toBeGreaterThanOrEqual(1);

    const cache = new CanvasPdfBackdropPageCache({ maxPages: 3 });
    for (let p = 1; p <= 4; p += 1) {
      cache.set(
        { resourceId: PDF_RESOURCE.id, pageNumber: p, zoomKey: "1.00" },
        { width: 794, height: 1123 },
      );
    }
    expect(cache.getStats().size).toBe(3);
    expect(cache.getStats().evictions).toBe(1);
    expect(
      cache.get({
        resourceId: PDF_RESOURCE.id,
        pageNumber: 1,
        zoomKey: "1.00",
      }),
    ).toBeNull();
    expect(
      cache.get({
        resourceId: PDF_RESOURCE.id,
        pageNumber: 4,
        zoomKey: "1.00",
      }),
    ).not.toBeNull();
    cache.dispose();
  });

  test("anchors strokes to PDF page-normalized coords and projects cleanly", () => {
    const config = {
      resourceId: PDF_RESOURCE.id,
      pageCount: 3,
    };
    const pages = computePdfBackdropPageRects(config);
    const page2 = pages[1]!;
    const raw = makeStroke("s-p2", page2.x + 120, page2.y + 200);
    const anchored = anchorStrokeToPdfBackdrop(raw, config, PDF_RESOURCE);

    expect(anchored.target).toEqual({
      kind: "resource",
      id: PDF_RESOURCE.id,
    });
    expect(anchored.anchor?.resource?.visualAnchor?.pageOrEntry).toBe(2);
    const bbox = anchored.anchor?.resource?.visualAnchor?.bbox;
    expect(bbox).toBeDefined();
    expect(bbox!.x).toBeGreaterThan(0);
    expect(bbox!.x).toBeLessThan(1);
    expect(bbox!.y).toBeGreaterThan(0);
    expect(bbox!.y).toBeLessThan(1);

    // Project onto a 2x scaled page rect and confirm alignment preserves ratio.
    const scaledRect = {
      pageNumber: 2,
      x: 0,
      y: 0,
      width: page2.width * 2,
      height: page2.height * 2,
    };
    const projected = projectStrokeFromPdfAnchor(anchored, scaledRect);
    expect(projected).not.toBeNull();
    expect(projected!.x / scaledRect.width).toBeCloseTo(bbox!.x, 3);
    expect(projected!.y / scaledRect.height).toBeCloseTo(bbox!.y, 3);
  });

  test("pdf-backdrop/set persists cleanly with undo/redo", () => {
    const base = createEmptyCanvasDocument({
      id: "pdf-backdrop-doc",
      title: "PDF Backdrop",
    });
    const runtime = new CanvasRuntime({
      document: { ...base, resources: [PDF_RESOURCE] },
    });
    runtime.execute({
      type: "pdf-backdrop/set",
      backdrop: {
        resourceId: PDF_RESOURCE.id,
        pageCount: 5,
        opacity: 0.9,
      },
    });
    expect(
      readCanvasPdfBackdropConfig(runtime.getDocument().extensions),
    ).toEqual({
      resourceId: PDF_RESOURCE.id,
      pageCount: 5,
      pageGap: DEFAULT_CANVAS_PAGE_GAP,
      opacity: 0.9,
    });
    expect(runtime.undo()).not.toBeNull();
    expect(
      readCanvasPdfBackdropConfig(runtime.getDocument().extensions),
    ).toBeNull();
    expect(runtime.redo()).not.toBeNull();
    expect(
      readCanvasPdfBackdropConfig(runtime.getDocument().extensions)?.pageCount,
    ).toBe(5);
    runtime.dispose();
  });
});

describe("Native PDF vector Ink export merge", () => {
  test("appends valid incremental update preserving original source PDF bytes", async () => {
    const base = createEmptyCanvasDocument({
      id: "pdf-src",
      title: "Multi-Page Source",
    });
    const sourceDoc: CanvasDocument = {
      ...base,
      nodes: [
        createCanvasNode("note", {
          id: "n1",
          position: { x: 40, y: 40 },
          title: "Page 1",
          text: "Source PDF page 1",
        }),
      ],
      extensions: {
        "kveria.paper": {
          template: "blank",
          layout: "a4",
          pageCount: 2,
        },
      },
    };
    const exported = exportCanvasDocumentSync(sourceDoc, { format: "pdf" });
    const sourceBytes = new TextEncoder().encode(exported.content);

    const backdrop = { resourceId: PDF_RESOURCE.id, pageCount: 2 };
    const pages = computePdfBackdropPageRects(backdrop);
    const s1 = anchorStrokeToPdfBackdrop(
      makeStroke("ink-p1", 80, 120, { color: "#1d4ed8", width: 3 }),
      backdrop,
      PDF_RESOURCE,
    );
    const s2 = anchorStrokeToPdfBackdrop(
      makeStroke("ink-p2", 100, pages[1]!.y + 180, {
        tool: "highlighter",
        color: "#facc15",
        width: 12,
        opacity: 0.4,
      }),
      backdrop,
      PDF_RESOURCE,
    );
    const annotatedDoc: CanvasDocument = {
      ...base,
      resources: [PDF_RESOURCE],
      strokes: [s1, s2],
      extensions: { "kveria.pdfBackdrop": backdrop },
    };

    const merged = mergeCanvasInkIntoPdf(sourceBytes, annotatedDoc);
    expect(merged.annotatedPages).toEqual([1, 2]);
    expect(merged.mergedStrokeCount).toBe(2);
    expect(merged.bytes.length).toBeGreaterThan(sourceBytes.length);

    // Original prefix bytes must remain untouched.
    expect(merged.bytes.subarray(0, sourceBytes.length)).toEqual(sourceBytes);

    const tail = new TextDecoder("latin1").decode(
      merged.bytes.subarray(sourceBytes.length),
    );
    expect(tail).toContain("xref");
    expect(tail).toContain("/Prev ");
    expect(tail).toContain("/ExtGState");
    expect(tail).toContain("/Contents [");
    expect(tail).toContain("%%EOF");

    // Plugin adapter delegation.
    const sentinel = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    let pluginCalled = false;
    const viaPlugin = await mergeCanvasInkIntoPdfWithPlugin(
      sourceBytes,
      annotatedDoc,
      {
        pluginAdapter: {
          mergeInkIntoPdf: async () => {
            pluginCalled = true;
            return sentinel;
          },
        },
      },
    );
    expect(pluginCalled).toBe(true);
    expect(viaPlugin.bytes).toEqual(sentinel);
  });
});

describe("LaTeX math node cards", () => {
  test("renders TeX to CSP-safe SVG data URL and validates/exports math nodes", () => {
    const ok = renderCanvasLatexToSvgDataUrl("E = mc^2", {
      displayMode: true,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.dataUrl).toStartWith("data:image/svg+xml;charset=utf-8,");
      expect(ok.widthPx).toBeGreaterThan(8);
    }
    const frac = renderCanvasLatexToSvgDataUrl("\\frac{a}{b}");
    expect(frac.ok).toBe(true);
    expect(renderCanvasLatexToSvgDataUrl("   ").ok).toBe(false);

    const base = createEmptyCanvasDocument({
      id: "math-doc",
      title: "Math Doc",
    });
    const mathNode = createCanvasNode("math", {
      id: "math-1",
      title: "Energy",
      latex: "E = mc^2",
      displayMode: true,
    });
    const doc = assertValidCanvasDocument({
      ...base,
      nodes: [mathNode],
    });
    const md = exportCanvasDocumentSync(doc, { format: "markdown" });
    expect(md.content).toContain("$$");
    expect(md.content).toContain("E = mc^2");

    const html = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: doc,
        locale: "en",
        onChange: () => {},
      }),
    );
    expect(html).toContain('data-testid="kveria-canvas-add-math"');
  });
});

describe("Bidirectional Ink linking to Vault, K-5 citations, and KVCS", () => {
  test("links strokes atomically with undo/redo and extracts backlinks", () => {
    const base = createEmptyCanvasDocument({
      id: "ink-link-doc",
      title: "Ink Link",
    });
    const stroke = makeStroke("s-link-1", 40, 60);
    const runtime = new CanvasRuntime({
      document: { ...base, strokes: [stroke] },
    });

    const cmd = buildInkRegionLinkCommand(runtime.getDocument(), {
      strokeIds: [stroke.id],
      kind: "k5-citation",
      kvcsNodeId: "kvcs-claim-42",
      label: "Key derivation",
      resource: {
        sourceRefId: "src-note-1",
        path: "notes/derivation.md",
        span: {
          charStart: 10,
          charEnd: 42,
          quote: "Energy equals mass times c squared",
          quoteSha256: "a".repeat(64),
        },
      },
    });
    runtime.execute(cmd, "Link Ink Region");

    const linked = runtime.getDocument().strokes[0]!;
    expect(readCanvasInkLink(linked.extensions)?.kvcsNodeId).toBe(
      "kvcs-claim-42",
    );
    expect(linked.anchor?.resource?.span?.charStart).toBe(10);
    expect(linked.anchor?.resource?.span?.charEnd).toBe(42);
    expect(runtime.getDocument().resources).toHaveLength(1);

    const backlinks = extractCanvasInkBacklinks(runtime.getDocument());
    expect(backlinks).toHaveLength(1);
    expect(backlinks[0]?.strokeIds).toEqual([stroke.id]);
    expect(backlinks[0]?.kvcsNodeId).toBe("kvcs-claim-42");

    // Atomic single undo removes both the link and auto-added resource.
    runtime.undo();
    expect(
      readCanvasInkLink(runtime.getDocument().strokes[0]!.extensions),
    ).toBeNull();
    expect(runtime.getDocument().resources).toHaveLength(0);

    // Rejects unsafe path and inverted K-5 span.
    expect(() =>
      buildInkRegionLinkCommand(runtime.getDocument(), {
        strokeIds: [stroke.id],
        kind: "vault-note",
        resource: { sourceRefId: "bad", path: "../escape.md" },
      }),
    ).toThrow();
    expect(() =>
      buildInkRegionLinkCommand(runtime.getDocument(), {
        strokeIds: [stroke.id],
        kind: "k5-citation",
        resource: {
          sourceRefId: "bad-span",
          path: "notes/valid.md",
          span: { charStart: 20, charEnd: 10 },
        },
      }),
    ).toThrow();
    runtime.dispose();
  });
});
