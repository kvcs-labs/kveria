import type { CanvasNode } from "./types.ts";
import type {
  CanvasExportAdapterContext,
  CanvasExportNodeIssue,
} from "./export-types.ts";
import {
  assertCanvasExportTextSize,
  collectNodeExportIssues,
  escapeCanvasMermaidLabel,
  getCanvasNodeStringField,
  getCanvasNodeTitle,
  pushUniqueWarning,
} from "./export-common.ts";

function mermaidLabelForNode(
  context: CanvasExportAdapterContext,
  node: CanvasNode,
): string {
  const title = getCanvasNodeTitle(node, context.registry);
  switch (node.type) {
    case "note": {
      const text = getCanvasNodeStringField(node, "text");
      if (text === null) {
        return title;
      }
      return `${title}: ${text}`;
    }
    case "evidence": {
      const text = getCanvasNodeStringField(node, "text");
      return text === null ? title : `${title}: ${text}`;
    }
    case "math": {
      const latex = getCanvasNodeStringField(node, "latex");
      return latex === null ? title : `${title}: ${latex}`;
    }
    case "vault-note": {
      const excerpt = getCanvasNodeStringField(node, "excerpt");
      return excerpt === null ? title : `${title}: ${excerpt}`;
    }
    default:
      return title;
  }
}

/**
 * Wraps Mermaid source in a Markdown `mermaid` fenced code block.
 *
 * @param source Mermaid flowchart source.
 * @param title Optional heading title prepended as a Markdown comment.
 * @returns Deterministic Markdown fence containing the Mermaid source.
 */
export function wrapCanvasMermaidInMarkdownFence(
  source: string,
  title?: string,
): string {
  const normalized = `${source.trimEnd()}\n`;
  const heading =
    title !== undefined && title.trim().length > 0
      ? `## ${title.replace(/[\r\n]+/g, " ").trim()}\n\n`
      : "";
  return `${heading}\`\`\`mermaid\n${normalized}\`\`\`\n`;
}

/**
 * Extracts the first `mermaid` fenced block from Markdown text.
 *
 * @param markdown Markdown document containing a Mermaid fence.
 * @returns Mermaid source or `null` when no fence exists.
 */
export function extractCanvasMermaidFence(markdown: string): string | null {
  const match = /```mermaid[ \t]*\r?\n([\s\S]*?)```/i.exec(markdown);
  return match === null ? null : (match[1] ?? "").trim();
}

/**
 * Serializes compatible Canvas nodes and edges into a deterministic Mermaid
 * `flowchart TD`. Unsupported renderers (images, custom renderers, unknown
 * nodes) are skipped and reported explicitly; Ink strokes are reported as
 * omitted because Mermaid has no freehand geometry.
 *
 * @param context Export adapter context.
 * @returns Mermaid `.mmd` content or Markdown fence content.
 */
export function serializeCanvasMermaidExport(
  context: CanvasExportAdapterContext,
): { readonly content: string } {
  const { document, options, registry } = context;
  const issues = collectNodeExportIssues(context, "mermaid");
  const skippedIds = new Set(issues.map((issue) => issue.nodeId));
  const skipped: CanvasExportNodeIssue[] = issues.map((issue) => ({
    nodeId: issue.nodeId,
    type: issue.type,
    typeVersion: issue.typeVersion,
    reason: issue.reason,
  }));
  const idByNodeId = new Map<string, string>();
  let counter = 0;
  for (const node of document.nodes) {
    if (skippedIds.has(node.id)) {
      continue;
    }
    idByNodeId.set(node.id, `n${counter}`);
    counter += 1;
  }
  const lines: string[] = ["flowchart TD"];
  const titleComment = options.title ?? document.title ?? "";
  if (titleComment.trim().length > 0) {
    lines.push(`  %% ${escapeCanvasMermaidLabel(titleComment, 120)}`);
  }
  for (const node of document.nodes) {
    const safeId = idByNodeId.get(node.id);
    if (safeId === undefined) {
      continue;
    }
    const label = escapeCanvasMermaidLabel(mermaidLabelForNode(context, node));
    if (node.type === "group") {
      lines.push(`  ${safeId}(["${label}"])`);
    } else {
      lines.push(`  ${safeId}["${label}"]`);
    }
  }
  let skippedEdges = 0;
  let simplifiedRouting = false;
  for (const edge of document.edges) {
    const sourceId = idByNodeId.get(edge.source);
    const targetId = idByNodeId.get(edge.target);
    if (sourceId === undefined || targetId === undefined) {
      skippedEdges += 1;
      continue;
    }
    if (edge.type !== "default" && edge.type !== "straight") {
      simplifiedRouting = true;
    }
    const arrow = edge.type === "step" ? "-.->" : "-->";
    const label =
      edge.label !== undefined && edge.label.trim().length > 0
        ? `|"${escapeCanvasMermaidLabel(edge.label, 120)}"|`
        : "";
    lines.push(`  ${sourceId} ${arrow}${label} ${targetId}`);
  }
  if (skipped.length > 0) {
    const detail = skipped
      .map((item) => `${item.nodeId} (${item.type})`)
      .join(", ");
    pushUniqueWarning(
      context.warnings,
      `Mermaid export skipped ${skipped.length} unsupported node(s): ${detail}.`,
    );
  }
  if (skippedEdges > 0) {
    pushUniqueWarning(
      context.warnings,
      `Mermaid export skipped ${skippedEdges} edge(s) attached to unsupported nodes.`,
    );
  }
  if (simplifiedRouting) {
    pushUniqueWarning(
      context.warnings,
      "Mermaid export simplified non-default edge routing styles to flowchart arrows.",
    );
  }
  if (document.strokes.length > 0) {
    pushUniqueWarning(
      context.warnings,
      `Mermaid export skipped ${document.strokes.length} Ink stroke(s); Ink cannot be represented in Mermaid.`,
    );
  }
  if (document.resources.length > 0) {
    pushUniqueWarning(
      context.warnings,
      "Mermaid export omits Vault resource bindings, K-5 span metadata and visual anchors.",
    );
  }
  context.skippedNodes.push(...skipped);
  const flow = `${lines.join("\n")}\n`;
  const content = options.mermaidFence
    ? wrapCanvasMermaidInMarkdownFence(flow)
    : flow;
  assertCanvasExportTextSize(content);
  void registry;
  return { content };
}
