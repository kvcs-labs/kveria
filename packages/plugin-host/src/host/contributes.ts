import { computeQuoteHash, sanitizeSvgContent } from "@kveria/core";
import { parsePluginContributesField } from "../kvpkg/contributes-parser.ts";
import {
  PluginHostError,
  type PluginHostContributes,
  type PluginHostManifest,
} from "./types.ts";

export { parsePluginContributesField };

const MAX_TREE_DEPTH = 16;
const MAX_TREE_NODES = 2000;

/** Recursive node in a sanitized `"structured-tree"` viewer payload. */
export interface PluginStructuredTreeNode {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly children?: readonly PluginStructuredTreeNode[];
}

/** Safe structured viewer payload returned by `PluginLifecycleManager.renderFileViewer`. */
export type PluginViewerRenderPayload =
  | {
      readonly kind: "markdown";
      readonly title?: string;
      readonly markdown: string;
      readonly summary?: string;
    }
  | {
      readonly kind: "svg-scene";
      readonly title?: string;
      readonly svg: string;
      readonly width?: number;
      readonly height?: number;
      readonly summary?: string;
    }
  | {
      readonly kind: "structured-tree";
      readonly title?: string;
      readonly root: PluginStructuredTreeNode;
      readonly summary?: string;
    }
  | {
      readonly kind: "text";
      readonly title?: string;
      readonly text: string;
      readonly summary?: string;
    };

/** Grounded source span returned by a document ingestor plugin (KVCS K-5). */
export interface VerifiedIngestedEvidenceSpan {
  readonly sourceId: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly quoteHash: string;
  readonly excerpt: string;
  readonly tags: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Merges `manifest.contributes` and `manifest.extensions` into a normalized
 * `PluginHostContributes` structure.
 *
 * Time Complexity: O(C), where C is total declared contributions.
 * Space Complexity: O(C).
 *
 * @param manifest Installed or registered plugin manifest.
 * @returns Normalized `PluginHostContributes` descriptor.
 */
export function resolvePluginHostContributes(
  manifest: Pick<PluginHostManifest, "contributes" | "extensions">,
): PluginHostContributes {
  const primary = manifest.contributes;
  const legacy = manifest.extensions;
  const llmProviders = [
    ...(primary?.llmProviders ?? []),
    ...(legacy?.llmProviders ?? []),
  ];
  const fileViewers = [
    ...(primary?.fileViewers ?? []),
    ...(legacy?.fileViewers ?? []),
  ];
  const ingestors = [
    ...(primary?.ingestors ?? []),
    ...(legacy?.ingestors ?? []),
  ];
  const tools = [...(primary?.tools ?? []), ...(legacy?.tools ?? [])];
  const canvasNodes = [
    ...(primary?.canvasNodes ?? []),
    ...(legacy?.canvasNodes ?? []),
  ];
  const workflowNodes = [
    ...(primary?.workflowNodes ?? []),
    ...(legacy?.workflowNodes ?? []),
  ];
  const motionNodes = [
    ...(primary?.motionNodes ?? []),
    ...(legacy?.motionNodes ?? []),
  ];
  const themes = [...(primary?.themes ?? []), ...(legacy?.themes ?? [])];
  const nodeStyleDefaults = {
    ...(legacy?.nodeStyleDefaults ?? {}),
    ...(primary?.nodeStyleDefaults ?? {}),
  };
  const layoutHints = {
    ...(legacy?.layoutHints ?? {}),
    ...(primary?.layoutHints ?? {}),
  };

  return {
    ...(llmProviders.length > 0 ? { llmProviders } : {}),
    ...(fileViewers.length > 0 ? { fileViewers } : {}),
    ...(ingestors.length > 0 ? { ingestors } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(canvasNodes.length > 0 ? { canvasNodes } : {}),
    ...(workflowNodes.length > 0 ? { workflowNodes } : {}),
    ...(motionNodes.length > 0 ? { motionNodes } : {}),
    ...(themes.length > 0 ? { themes } : {}),
    ...(Object.keys(nodeStyleDefaults).length > 0 ? { nodeStyleDefaults } : {}),
    ...(Object.keys(layoutHints).length > 0 ? { layoutHints } : {}),
  };
}

function sanitizeStructuredTreeNode(
  raw: unknown,
  pluginId: string,
  depth: number,
  counter: { count: number },
): PluginStructuredTreeNode {
  if (depth > MAX_TREE_DEPTH) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Structured tree viewer payload from "${pluginId}" exceeds maximum depth (${MAX_TREE_DEPTH}).`,
    );
  }
  counter.count += 1;
  if (counter.count > MAX_TREE_NODES) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Structured tree viewer payload from "${pluginId}" exceeds maximum node count (${MAX_TREE_NODES}).`,
    );
  }
  if (!isPlainObject(raw)) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Structured tree node from "${pluginId}" must be a plain object.`,
    );
  }
  const id =
    typeof raw.id === "string" && raw.id.trim().length > 0
      ? raw.id.trim()
      : `node-${counter.count}`;
  const label = typeof raw.label === "string" ? raw.label : "";
  const detail =
    typeof raw.detail === "string" && raw.detail.length > 0
      ? raw.detail
      : undefined;
  let children: PluginStructuredTreeNode[] | undefined;
  if (raw.children !== undefined) {
    if (!Array.isArray(raw.children)) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Structured tree node "${id}" children from "${pluginId}" must be an array.`,
      );
    }
    children = raw.children.map((child) =>
      sanitizeStructuredTreeNode(child, pluginId, depth + 1, counter),
    );
  }
  return {
    id,
    label,
    ...(detail !== undefined ? { detail } : {}),
    ...(children !== undefined ? { children } : {}),
  };
}

/**
 * Validates and sanitizes an untrusted `FileViewer / CustomPanel` payload
 * returned by a plugin runtime, rejecting raw HTML/script payloads and
 * stripping unsafe SVG elements, attributes, and CSS/URI vectors.
 *
 * Time Complexity: O(N), where N is payload string/node size.
 * Space Complexity: O(N).
 *
 * @param pluginId Source reverse-DNS plugin identifier.
 * @param rawPayload Raw value returned by the plugin runtime.
 * @returns Sanitized `PluginViewerRenderPayload`.
 * @throws {PluginHostError} With `INVALID_PLUGIN_CONFIG` if payload shape or kind is unsafe.
 */
export function sanitizePluginViewerPayload(
  pluginId: string,
  rawPayload: unknown,
): PluginViewerRenderPayload {
  if (!isPlainObject(rawPayload)) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `FileViewer plugin "${pluginId}" returned non-object payload.`,
    );
  }
  const kind = rawPayload.kind;
  const title =
    typeof rawPayload.title === "string" && rawPayload.title.trim().length > 0
      ? rawPayload.title.trim()
      : undefined;
  const summary =
    typeof rawPayload.summary === "string" &&
    rawPayload.summary.trim().length > 0
      ? rawPayload.summary.trim()
      : undefined;

  if (kind === "markdown") {
    if (typeof rawPayload.markdown !== "string") {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `FileViewer plugin "${pluginId}" markdown payload requires string "markdown".`,
      );
    }
    return {
      kind: "markdown",
      ...(title !== undefined ? { title } : {}),
      markdown: rawPayload.markdown,
      ...(summary !== undefined ? { summary } : {}),
    };
  }

  if (kind === "text") {
    if (typeof rawPayload.text !== "string") {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `FileViewer plugin "${pluginId}" text payload requires string "text".`,
      );
    }
    return {
      kind: "text",
      ...(title !== undefined ? { title } : {}),
      text: rawPayload.text,
      ...(summary !== undefined ? { summary } : {}),
    };
  }

  if (kind === "svg-scene") {
    if (typeof rawPayload.svg !== "string") {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `FileViewer plugin "${pluginId}" svg-scene payload requires string "svg".`,
      );
    }
    const cleanSvg = sanitizeSvgContent(rawPayload.svg);
    if (!cleanSvg.toLowerCase().includes("<svg")) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `FileViewer plugin "${pluginId}" svg-scene did not contain a valid <svg> root after sanitization.`,
      );
    }
    return {
      kind: "svg-scene",
      ...(title !== undefined ? { title } : {}),
      svg: cleanSvg,
      ...(typeof rawPayload.width === "number" &&
      Number.isFinite(rawPayload.width) &&
      rawPayload.width > 0
        ? { width: rawPayload.width }
        : {}),
      ...(typeof rawPayload.height === "number" &&
      Number.isFinite(rawPayload.height) &&
      rawPayload.height > 0
        ? { height: rawPayload.height }
        : {}),
      ...(summary !== undefined ? { summary } : {}),
    };
  }

  if (kind === "structured-tree") {
    const root = sanitizeStructuredTreeNode(rawPayload.root, pluginId, 0, {
      count: 0,
    });
    return {
      kind: "structured-tree",
      ...(title !== undefined ? { title } : {}),
      root,
      ...(summary !== undefined ? { summary } : {}),
    };
  }

  throw new PluginHostError(
    "INVALID_PLUGIN_CONFIG",
    `FileViewer plugin "${pluginId}" returned unsupported payload kind "${String(kind)}".`,
  );
}

/**
 * Verifies every evidence span emitted by a document ingestor plugin against
 * KVCS K-5 invariants (`[startOffset, endOffset)` integer bounds, non-empty
 * excerpt, `quoteHash === computeQuoteHash(excerpt)`, and exact substring match
 * against `doc.content` when `contentBase64` is absent).
 *
 * Time Complexity: O(S * L), where S is spans and L is average excerpt length.
 * Space Complexity: O(S).
 *
 * @param pluginId Source reverse-DNS plugin identifier.
 * @param rawResult Raw result returned by the ingestor plugin.
 * @param doc Input document metadata and content.
 * @returns Verified `VerifiedIngestedEvidenceSpan` array.
 * @throws {PluginHostError} With `INVALID_PLUGIN_CONFIG` if any span fails K-5 verification.
 */
export function verifyIngestedSpansK5(
  pluginId: string,
  rawResult: unknown,
  doc: {
    readonly sourceId: string;
    readonly content: string;
    readonly contentBase64?: string;
  },
): readonly VerifiedIngestedEvidenceSpan[] {
  const rawSpans = Array.isArray(rawResult)
    ? rawResult
    : isPlainObject(rawResult) && Array.isArray(rawResult.spans)
      ? rawResult.spans
      : undefined;

  if (rawSpans === undefined) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Ingestor plugin "${pluginId}" must return an array of K-5 evidence spans or { spans }.`,
    );
  }

  const isPlainTextSource = doc.contentBase64 === undefined;
  const verified: VerifiedIngestedEvidenceSpan[] = [];

  const spansList: readonly unknown[] = rawSpans;
  for (let i = 0; i < spansList.length; i += 1) {
    const item = spansList[i];
    if (!isPlainObject(item)) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Ingestor plugin "${pluginId}" span[${i}] must be an object.`,
      );
    }
    const sourceId =
      typeof item.sourceId === "string" ? item.sourceId.trim() : "";
    if (sourceId !== doc.sourceId) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Ingestor plugin "${pluginId}" span[${i}] sourceId "${sourceId}" does not match "${doc.sourceId}".`,
      );
    }
    const startOffset = item.startOffset;
    const endOffset = item.endOffset;
    if (
      typeof startOffset !== "number" ||
      typeof endOffset !== "number" ||
      !Number.isInteger(startOffset) ||
      !Number.isInteger(endOffset) ||
      startOffset < 0 ||
      endOffset <= startOffset
    ) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Ingestor plugin "${pluginId}" span[${i}] has invalid offsets [${String(startOffset)}, ${String(endOffset)}).`,
      );
    }
    if (typeof item.excerpt !== "string" || item.excerpt.length === 0) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Ingestor plugin "${pluginId}" span[${i}] excerpt must be a non-empty string.`,
      );
    }
    if (isPlainTextSource) {
      if (endOffset > doc.content.length) {
        throw new PluginHostError(
          "INVALID_PLUGIN_CONFIG",
          `Ingestor plugin "${pluginId}" span[${i}] endOffset ${endOffset} exceeds document length ${doc.content.length}.`,
        );
      }
      const slice = doc.content.slice(startOffset, endOffset);
      if (item.excerpt !== slice) {
        throw new PluginHostError(
          "INVALID_PLUGIN_CONFIG",
          `Ingestor plugin "${pluginId}" span[${i}] excerpt does not match source slice [${startOffset}, ${endOffset}).`,
        );
      }
    }
    const expectedHash = computeQuoteHash(item.excerpt);
    const quoteHash =
      typeof item.quoteHash === "string"
        ? item.quoteHash.trim().toLowerCase()
        : "";
    if (quoteHash !== expectedHash) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Ingestor plugin "${pluginId}" span[${i}] failed K-5 quoteHash verification.`,
      );
    }
    const tags = Array.isArray(item.tags)
      ? item.tags.filter((tag): tag is string => typeof tag === "string")
      : [];
    verified.push({
      sourceId,
      startOffset,
      endOffset,
      quoteHash,
      excerpt: item.excerpt,
      tags,
    });
  }

  return verified;
}
