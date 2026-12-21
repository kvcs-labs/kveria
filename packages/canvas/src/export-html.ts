import type { CanvasExportAdapterContext } from "./export-types.ts";
import { CANVAS_EXPORT_LIMITS } from "./export-types.ts";
import {
  assertCanvasExportTextSize,
  buildCanvasExportFidelityMetadata,
  buildCanvasExportScene,
  collectNodeExportIssues,
  escapeCanvasXml,
  pushUniqueWarning,
  resolveCanvasExportPalette,
  resolveCanvasExportTitle,
  resolveDocumentNodeTitle,
  resolveExportBackground,
  sanitizeCanvasExportText,
} from "./export-common.ts";
import { renderCanvasSingleFrameSvg } from "./export-svg.ts";

function renderHtmlOutline(context: CanvasExportAdapterContext): string[] {
  const { document, registry } = context;
  if (document.nodes.length === 0 && document.edges.length === 0) {
    return [];
  }
  const out: string[] = [
    '    <section aria-labelledby="kveria-canvas-outline-title" data-kveria-export-outline="true">',
    '      <h2 id="kveria-canvas-outline-title">Canvas content</h2>',
  ];
  if (document.nodes.length > 0) {
    out.push("      <ul>");
    for (const node of document.nodes) {
      const title = sanitizeCanvasExportText(
        resolveDocumentNodeTitle(document, node.id, registry),
        256,
      );
      const type = sanitizeCanvasExportText(node.type, 64);
      out.push(
        `        <li><span>${escapeCanvasXml(title)}</span> <code>${escapeCanvasXml(type)}</code></li>`,
      );
    }
    out.push("      </ul>");
  }
  if (document.edges.length > 0) {
    out.push("      <ul>");
    for (const edge of document.edges) {
      const source = sanitizeCanvasExportText(
        resolveDocumentNodeTitle(document, edge.source, registry),
        128,
      );
      const target = sanitizeCanvasExportText(
        resolveDocumentNodeTitle(document, edge.target, registry),
        128,
      );
      const label =
        edge.label !== undefined && edge.label.trim().length > 0
          ? `: ${sanitizeCanvasExportText(edge.label, 120)}`
          : "";
      out.push(
        `        <li>${escapeCanvasXml(source)} → ${escapeCanvasXml(target)}${escapeCanvasXml(label)}</li>`,
      );
    }
    out.push("      </ul>");
  }
  out.push("    </section>");
  return out;
}

/**
 * Serializes a scoped Canvas document into a deterministic, self-contained,
 * script-free HTML snapshot with an inline sanitized SVG scene, CSP metadata
 * and an accessible text outline. Unsafe URLs, host paths and markup are
 * redacted or escaped; interactive controls, motion timelines and editor state
 * are explicitly reported as omitted.
 *
 * @param context Export adapter context.
 * @returns Sanitized HTML document text.
 * @throws {CanvasDocumentError} With `EMPTY_CANVAS` or `EXPORT_TOO_LARGE`.
 */
export function serializeCanvasHtmlExport(
  context: CanvasExportAdapterContext,
): { readonly content: string } {
  const { document, options } = context;
  const palette = resolveCanvasExportPalette(options.theme);
  const title = resolveCanvasExportTitle(document, options.title);
  const safeTitle = sanitizeCanvasExportText(title, 512);
  const issues = collectNodeExportIssues(context, "html");
  if (issues.length > 0) {
    pushUniqueWarning(
      context.warnings,
      "Unsupported or unknown node renderers are rendered as labeled HTML placeholders.",
    );
  }
  pushUniqueWarning(
    context.warnings,
    "HTML export is a static script-free snapshot; interactive controls, motion timelines, actor state and editor state are not preserved. Use .kvcanvas for lossless export.",
  );
  if (document.resources.length > 0) {
    pushUniqueWarning(
      context.warnings,
      "HTML export flattens Vault resource bindings, K-5 span metadata and visual anchors into static text.",
    );
  }
  const scene = buildCanvasExportScene(context);
  const background = resolveExportBackground(options.background, palette);
  const svg = renderCanvasSingleFrameSvg(
    context,
    scene,
    palette,
    title,
    background,
    ' data-export-format="html"',
  ).trimEnd();
  const metadata = buildCanvasExportFidelityMetadata(
    context,
    "html",
    "snapshot",
  );
  const bodyBackground = background ?? palette.background;
  const lines: string[] = [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
    "  <meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'\">",
    `  <meta name="kveria:source-format" content="${escapeCanvasXml(metadata.sourceFormat)}">`,
    `  <meta name="kveria:source-schema-version" content="${String(metadata.sourceSchemaVersion)}">`,
    `  <meta name="kveria:source-document-id" content="${escapeCanvasXml(metadata.sourceDocumentId)}">`,
    `  <meta name="kveria:export-format" content="${escapeCanvasXml(metadata.exportFormat)}">`,
    `  <meta name="kveria:export-fidelity" content="${escapeCanvasXml(metadata.fidelity)}">`,
    `  <meta name="kveria:lossless-format" content="${escapeCanvasXml(metadata.losslessFormat)}">`,
    `  <title>${escapeCanvasXml(safeTitle)}</title>`,
    "  <style>",
    `    :root { color-scheme: light dark; --kveria-bg: ${bodyBackground}; --kveria-text: ${palette.text}; --kveria-border: ${palette.border}; --kveria-muted: ${palette.muted}; }`,
    "    body { margin: 0; padding: 24px; background: var(--kveria-bg); color: var(--kveria-text); font-family: system-ui, sans-serif; }",
    "    main { max-width: 100%; }",
    "    figure { margin: 16px 0; }",
    "    svg { display: block; max-width: 100%; height: auto; border: 1px solid var(--kveria-border); }",
    "    figcaption { margin-top: 8px; color: var(--kveria-muted); font-size: 12px; }",
    "    code { font-family: ui-monospace, monospace; }",
    "  </style>",
    "</head>",
    "<body>",
    `  <main data-kveria-source-format="${escapeCanvasXml(metadata.sourceFormat)}" data-kveria-export-format="${escapeCanvasXml(metadata.exportFormat)}" data-kveria-fidelity="${escapeCanvasXml(metadata.fidelity)}">`,
    "    <header>",
    `      <h1>${escapeCanvasXml(safeTitle)}</h1>`,
    "    </header>",
    "    <figure>",
    ...svg.split("\n").map((line) => `      ${line}`),
    "      <figcaption>Static Kveria Canvas snapshot. Use .kvcanvas for lossless round-trip.</figcaption>",
    "    </figure>",
    ...renderHtmlOutline(context),
    "  </main>",
    "</body>",
    "</html>",
  ];
  const content = `${lines.join("\n")}\n`;
  assertCanvasExportTextSize(content, CANVAS_EXPORT_LIMITS.maxHtmlBytes);
  return { content };
}
