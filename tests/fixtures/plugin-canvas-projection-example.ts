/**
 * Example generic `panelKind: "canvas-projection"` plugin contract used by unit
 * tests and E2E fixtures. The executor is a pure bounded function that turns a
 * simple node/link JSON graph into a validated `.kvcanvas` projection document
 * without any domain-specific narrative schema.
 */
import {
  createCanvasEdge,
  createCanvasNode,
  createEmptyCanvasDocument,
  validateCanvasDocument,
  type CanvasDocument,
} from "@kveria/canvas/core";
import type { PluginFileViewerContribution } from "@kveria/plugin-sdk";

/** Example generic node-graph projection plugin reverse-DNS id. */
export const EXAMPLE_CANVAS_PROJECTION_PLUGIN_ID = "com.example.node-graph";

/** Example projection viewer contribution id. */
export const EXAMPLE_CANVAS_PROJECTION_VIEWER_ID = "node-graph";

/** Example generic Canvas projection file-viewer contribution. */
export const EXAMPLE_CANVAS_PROJECTION_VIEWER: PluginFileViewerContribution = {
  id: EXAMPLE_CANVAS_PROJECTION_VIEWER_ID,
  label: "Node Graph Projection",
  extensions: [".graph.json", ".json"],
  panelKind: "canvas-projection",
  readOnly: true,
  projection: {
    method: "canvas.project",
    timeoutMs: 2_000,
    maxPayloadBytes: 262_144,
  },
};

/** Hard bound on source graph nodes projected by the example executor. */
export const EXAMPLE_CANVAS_PROJECTION_MAX_NODES = 64;

/** Hard bound on source graph links projected by the example executor. */
export const EXAMPLE_CANVAS_PROJECTION_MAX_LINKS = 128;

/** Bounded request shape received by {@link runExampleCanvasProjection}. */
export interface ExampleCanvasProjectionRequest {
  readonly source: {
    readonly path?: string;
    readonly contentText?: string;
  };
  readonly params?: Readonly<Record<string, unknown>>;
}

/** Bounded response returned by {@link runExampleCanvasProjection}. */
export interface ExampleCanvasProjectionResponse {
  readonly document: CanvasDocument;
  readonly warnings: readonly string[];
}

function safeLabel(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const cleaned = value
    .replace(/[^A-Za-z0-9 .,:;_()\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Pure bounded example Canvas projection executor converting a node/link JSON
 * source into a validated `.kvcanvas` document with deterministic layout.
 *
 * @param request Bounded projection RPC request.
 * @returns Validated projected document and advisory warnings.
 */
export function runExampleCanvasProjection(
  request: ExampleCanvasProjectionRequest,
): ExampleCanvasProjectionResponse {
  const warnings: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(request.source.contentText ?? "{}");
  } catch {
    throw new Error("Invalid node graph source JSON.");
  }
  const record =
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  const rawNodes = Array.isArray(record.nodes) ? record.nodes : [];
  const rawLinks = Array.isArray(record.links) ? record.links : [];
  if (rawNodes.length > EXAMPLE_CANVAS_PROJECTION_MAX_NODES) {
    warnings.push(
      `Truncated node graph to ${EXAMPLE_CANVAS_PROJECTION_MAX_NODES} nodes.`,
    );
  }
  if (rawLinks.length > EXAMPLE_CANVAS_PROJECTION_MAX_LINKS) {
    warnings.push(
      `Truncated node graph to ${EXAMPLE_CANVAS_PROJECTION_MAX_LINKS} links.`,
    );
  }
  const sourceNodes = rawNodes.slice(0, EXAMPLE_CANVAS_PROJECTION_MAX_NODES);
  const sourceLinks = rawLinks.slice(0, EXAMPLE_CANVAS_PROJECTION_MAX_LINKS);
  const idByIndex = new Map<number, string>();
  const nodes = sourceNodes.map((item, index) => {
    const entry =
      typeof item === "object" && item !== null && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : {};
    const nodeId = `graph-node-${index}`;
    idByIndex.set(index, nodeId);
    const columns = Math.min(4, Math.max(1, sourceNodes.length));
    return createCanvasNode("note", {
      id: nodeId,
      position: {
        x: 60 + (index % columns) * 240,
        y: 60 + Math.floor(index / columns) * 160,
      },
      title: safeLabel(entry.label ?? entry.id, `Node ${index + 1}`),
      text: safeLabel(entry.summary ?? "", ""),
    });
  });
  const edges = sourceLinks.flatMap((item, index) => {
    const entry =
      typeof item === "object" && item !== null && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : {};
    const sourceIndex = typeof entry.source === "number" ? entry.source : -1;
    const targetIndex = typeof entry.target === "number" ? entry.target : -1;
    const source = idByIndex.get(sourceIndex);
    const target = idByIndex.get(targetIndex);
    if (source === undefined || target === undefined) {
      warnings.push(`Skipped link ${index + 1} with missing node reference.`);
      return [];
    }
    return [
      createCanvasEdge(source, target, {
        id: `graph-edge-${index}`,
        ...(entry.label !== undefined
          ? { label: safeLabel(entry.label, "") }
          : {}),
      }),
    ];
  });
  const base = createEmptyCanvasDocument({
    id: "example-projected-graph",
    title: "Projected Node Graph",
  });
  const validation = validateCanvasDocument({
    ...base,
    nodes,
    edges,
  });
  if (!validation.valid || validation.document === null) {
    throw new Error(
      validation.errors[0] ?? "Example Canvas projection failed validation.",
    );
  }
  return { document: validation.document, warnings };
}
