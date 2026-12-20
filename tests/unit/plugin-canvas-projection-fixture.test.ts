import { describe, expect, test } from "bun:test";
import {
  attachLinkedCanvasView,
  decodeCanvasLinkedViewMetadata,
  validateCanvasDocument,
} from "@kveria/canvas/core";
import {
  validatePluginManifest,
  type PluginManifest,
} from "@kveria/plugin-sdk";
import {
  EXAMPLE_CANVAS_PROJECTION_MAX_NODES,
  EXAMPLE_CANVAS_PROJECTION_PLUGIN_ID,
  EXAMPLE_CANVAS_PROJECTION_VIEWER,
  EXAMPLE_CANVAS_PROJECTION_VIEWER_ID,
  runExampleCanvasProjection,
} from "../fixtures/plugin-canvas-projection-example.ts";

describe("Example generic plugin Canvas projection fixture", () => {
  test("declares a valid canvas-projection manifest contribution", () => {
    const manifest: PluginManifest = {
      id: EXAMPLE_CANVAS_PROJECTION_PLUGIN_ID,
      name: "Example Node Graph Projection",
      version: "0.1.0",
      kind: "workbench-panel",
      runtime: "js-utility",
      entryPoint: "dist/plugin.js",
      minKveriaVersion: "0.0.1",
      license: "Apache-2.0",
      capabilities: ["ui:panel", "vault:read"],
      contributes: { fileViewers: [EXAMPLE_CANVAS_PROJECTION_VIEWER] },
    };
    expect(validatePluginManifest(manifest)).toEqual({
      valid: true,
      errors: [],
    });
    expect(EXAMPLE_CANVAS_PROJECTION_VIEWER.panelKind).toBe(
      "canvas-projection",
    );
  });

  test("projects a bounded generic node/link graph into a validated .kvcanvas document", () => {
    const projection = runExampleCanvasProjection({
      source: {
        path: "graphs/sample.graph.json",
        contentText: JSON.stringify({
          nodes: [
            { id: "a", label: "Alpha", summary: "First" },
            { id: "b", label: "<script>x</script>Beta" },
            { id: "c", label: "Gamma" },
          ],
          links: [
            { source: 0, target: 1, label: "depends" },
            { source: 1, target: 2 },
            { source: 99, target: 0 },
          ],
        }),
      },
      params: { horizon: 2 },
    });
    expect(projection.document.nodes).toHaveLength(3);
    expect(projection.document.edges).toHaveLength(2);
    expect(projection.document.nodes[0]?.data.title).toBe("Alpha");
    expect(String(projection.document.nodes[1]?.data.title)).not.toContain(
      "<script",
    );
    expect(
      projection.warnings.some((item) => item.includes("Skipped link")),
    ).toBe(true);
    expect(validateCanvasDocument(projection.document).valid).toBe(true);

    const binding = {
      pluginId: EXAMPLE_CANVAS_PROJECTION_PLUGIN_ID,
      viewerId: EXAMPLE_CANVAS_PROJECTION_VIEWER_ID,
      sourceRefId: "notes",
      relativePath: "graphs/sample.graph.json",
      sourceSha256: "a".repeat(64),
      params: { horizon: 2 },
      pluginVersion: "0.1.0",
      label: EXAMPLE_CANVAS_PROJECTION_VIEWER.label,
    };
    const linked = attachLinkedCanvasView(projection.document, {
      mode: "linked",
      binding,
    });
    const decoded = decodeCanvasLinkedViewMetadata(linked);
    expect(decoded.status).toBe("valid");
    if (decoded.status === "valid") {
      expect(decoded.metadata.binding.relativePath).toBe(
        "graphs/sample.graph.json",
      );
    }
  });

  test("bounds oversized graphs and rejects invalid JSON", () => {
    const hugeNodes = Array.from(
      { length: EXAMPLE_CANVAS_PROJECTION_MAX_NODES + 10 },
      (_value, index) => ({ id: `n${index}`, label: `Node ${index}` }),
    );
    const bounded = runExampleCanvasProjection({
      source: { contentText: JSON.stringify({ nodes: hugeNodes, links: [] }) },
    });
    expect(bounded.document.nodes).toHaveLength(
      EXAMPLE_CANVAS_PROJECTION_MAX_NODES,
    );
    expect(bounded.warnings.some((item) => item.includes("Truncated"))).toBe(
      true,
    );
    expect(() =>
      runExampleCanvasProjection({ source: { contentText: "{not json" } }),
    ).toThrow("Invalid node graph source JSON.");
  });
});
