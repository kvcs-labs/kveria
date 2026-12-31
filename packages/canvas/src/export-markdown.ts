import type { CanvasNode } from "./types.ts";
import type { CanvasExportAdapterContext } from "./export-types.ts";
import {
  assertCanvasExportTextSize,
  collectNodeExportIssues,
  escapeCanvasMarkdownText,
  formatCanvasMarkdownCode,
  formatSafeCanvasMarkdownPath,
  getCanvasNodeReference,
  getCanvasNodeStringField,
  getCanvasNodeTitle,
  pushUniqueWarning,
  resolveCanvasExportTitle,
  resolveDocumentNodeTitle,
} from "./export-common.ts";

function escapeMarkdownParagraphLines(value: string): string[] {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => escapeCanvasMarkdownText(line))
    .map((line) => (line.length > 0 ? line : ""));
}

function referenceMarkdownLine(
  context: CanvasExportAdapterContext,
  node: CanvasNode,
  label: string,
): string | null {
  const rawReference = node.data.reference;
  if (typeof rawReference !== "object" || rawReference === null) {
    return null;
  }
  const reference = getCanvasNodeReference(node);
  if (reference === null) {
    pushUniqueWarning(
      context.warnings,
      `Node "${node.id}" (${node.type}) contains an unsafe or invalid Vault reference path; the link was omitted.`,
    );
    return null;
  }
  const safePath = formatSafeCanvasMarkdownPath(reference.path);
  if (safePath === null) {
    pushUniqueWarning(
      context.warnings,
      `Node "${node.id}" (${node.type}) reference path is not a safe relative Vault path; the link was omitted.`,
    );
    return null;
  }
  const safeLabel = escapeCanvasMarkdownText(label);
  return `${safeLabel}: [${escapeCanvasMarkdownText(reference.path)}](${safePath})`;
}

function renderNodeSection(
  context: CanvasExportAdapterContext,
  node: CanvasNode,
  unsupported: boolean,
): string[] {
  const title = getCanvasNodeTitle(node, context.registry);
  const out: string[] = [];
  out.push(`## ${escapeCanvasMarkdownText(title)}`);
  out.push("");
  out.push(
    `- Type: ${formatCanvasMarkdownCode(node.type)} ${formatCanvasMarkdownCode(`v${node.typeVersion}`)}`,
  );
  if (unsupported) {
    out.push(
      `- Placeholder: ${escapeCanvasMarkdownText(
        `Markdown export is not declared for node type "${node.type}"; semantic content omitted. Use .kvcanvas for lossless export.`,
      )}`,
    );
    out.push("");
    return out;
  }
  const referenceLabel = "Reference";
  const lines: string[] = [];
  const addBody = (field: string): void => {
    const value = getCanvasNodeStringField(node, field);
    if (value === null) {
      return;
    }
    for (const line of escapeMarkdownParagraphLines(value)) {
      lines.push(line);
    }
    lines.push("");
  };
  switch (node.type) {
    case "note":
      addBody("text");
      break;
    case "vault-note":
      addBody("excerpt");
      break;
    case "file": {
      const mime = getCanvasNodeStringField(node, "mimeType");
      if (mime !== null) {
        out.push(`- MIME type: ${escapeCanvasMarkdownText(mime)}`);
      }
      break;
    }
    case "image": {
      const alt = getCanvasNodeStringField(node, "alt");
      if (alt !== null) {
        out.push(`- Alt text: ${escapeCanvasMarkdownText(alt)}`);
      }
      break;
    }
    case "visual-reference": {
      addBody("quote");
      if (typeof node.data.pageIndex === "number") {
        out.push(`- Page: ${String(node.data.pageIndex)}`);
      }
      const anchor = getCanvasNodeStringField(node, "anchorId");
      if (anchor !== null) {
        out.push(`- Anchor: ${escapeCanvasMarkdownText(anchor)}`);
      }
      break;
    }
    case "evidence": {
      addBody("text");
      const citation = getCanvasNodeStringField(node, "citation");
      if (citation !== null) {
        out.push(`- Citation: ${escapeCanvasMarkdownText(citation)}`);
      }
      break;
    }
    case "math": {
      const latex = getCanvasNodeStringField(node, "latex");
      if (latex !== null && latex.trim().length > 0) {
        out.push("$$");
        out.push(latex.trim());
        out.push("$$");
      }
      break;
    }
    case "group":
      break;
    case "control": {
      addBody("text");
      break;
    }
    case "generator": {
      const engine = getCanvasNodeStringField(node, "engine") ?? "dsl";
      const mode = getCanvasNodeStringField(node, "mode") ?? "live";
      out.push(`- Engine: ${escapeCanvasMarkdownText(engine)}`);
      out.push(`- Mode: ${escapeCanvasMarkdownText(mode)}`);
      const program = getCanvasNodeStringField(node, "program");
      if (program !== null) {
        const summary = program.trim().replace(/\s+/g, " ").slice(0, 240);
        out.push(`- Program summary: ${formatCanvasMarkdownCode(summary)}`);
      }
      const pluginId = getCanvasNodeStringField(node, "pluginId");
      if (pluginId !== null) {
        out.push(`- Plugin: ${escapeCanvasMarkdownText(pluginId)}`);
      }
      break;
    }
    default: {
      for (const field of ["text", "excerpt", "quote", "alt", "citation"]) {
        if (getCanvasNodeStringField(node, field) !== null) {
          addBody(field);
          break;
        }
      }
      break;
    }
  }
  const link = referenceMarkdownLine(context, node, referenceLabel);
  if (link !== null) {
    out.push(`- ${link}`);
  }
  if (lines.length > 0) {
    const trimmed = [...lines];
    while (trimmed.length > 0 && trimmed[trimmed.length - 1] === "") {
      trimmed.pop();
    }
    if (trimmed.length > 0) {
      out.push("");
      out.push(...trimmed);
    }
  }
  out.push("");
  return out;
}

/**
 * Serializes a scoped Canvas document as a deterministic Markdown outline.
 * Layout coordinates, viewport controls and runtime tool state are stripped.
 *
 * @param context Export adapter context.
 * @returns Lossy semantic Markdown payload.
 */
export function serializeCanvasMarkdownExport(
  context: CanvasExportAdapterContext,
): { readonly content: string; readonly warnings: string[] } {
  const { document, registry, options } = context;
  const warnings = [...context.warnings];
  const title = resolveCanvasExportTitle(document, options.title);
  const issues = collectNodeExportIssues(context, "markdown");
  const unsupportedIds = new Set(issues.map((issue) => issue.nodeId));
  const lines: string[] = [`# ${escapeCanvasMarkdownText(title)}`, ""];
  if (document.nodes.length === 0) {
    lines.push("_No nodes in this scope._", "");
  }
  for (const node of document.nodes) {
    lines.push(
      ...renderNodeSection(context, node, unsupportedIds.has(node.id)),
    );
  }
  lines.push("## Relationships", "");
  const scopedEdgeIds = new Set(document.nodes.map((node) => node.id));
  const edges = document.edges.filter(
    (edge) => scopedEdgeIds.has(edge.source) && scopedEdgeIds.has(edge.target),
  );
  if (edges.length === 0) {
    lines.push("_No relationships._");
  } else {
    for (const edge of edges) {
      const sourceTitle = resolveDocumentNodeTitle(
        document,
        edge.source,
        registry,
      );
      const targetTitle = resolveDocumentNodeTitle(
        document,
        edge.target,
        registry,
      );
      const labelPart =
        edge.label !== undefined && edge.label.trim().length > 0
          ? `: ${escapeCanvasMarkdownText(edge.label)}`
          : "";
      lines.push(
        `- ${escapeCanvasMarkdownText(sourceTitle)} → ${escapeCanvasMarkdownText(targetTitle)}${labelPart} (${escapeCanvasMarkdownText(String(edge.type))})`,
      );
    }
  }
  if (document.strokes.length > 0) {
    pushUniqueWarning(
      context.warnings,
      `Markdown export omits ${document.strokes.length} Ink stroke(s); use SVG, PNG, or .kvcanvas to preserve Ink.`,
    );
    lines.push(
      "",
      `_${document.strokes.length} Ink stroke(s) omitted from Markdown export._`,
    );
  }
  if (document.resources.length > 0) {
    pushUniqueWarning(
      context.warnings,
      "Markdown export flattens Vault resource bindings, K-5 span metadata and visual anchors into plain links.",
    );
  }
  const content = `${lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd()}\n`;
  assertCanvasExportTextSize(content);
  void warnings;
  return { content, warnings: [...context.warnings] };
}
