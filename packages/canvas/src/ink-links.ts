/**
 * Bidirectional linking between handwritten Ink stroke regions and Vault notes,
 * K-5 citation spans, and KVCS knowledge nodes.
 *
 * Preserves K-5/K-7 invariants by validating Vault-relative paths, char-span
 * bounds, optional 64-hex `quoteSha256`, and safe identifiers before emitting
 * atomic undoable Canvas commands.
 */
import { createCanvasLocalId } from "./builders.ts";
import { computeCombinedStrokesBounds } from "./ink-geometry.ts";
import {
  computePdfBackdropPageRects,
  readCanvasPdfBackdropConfig,
  resolveStrokePdfPage,
} from "./pdf-backdrop.ts";
import { isSafeRelativeVaultPath, isValidCanvasId } from "./validation.ts";
import type { CanvasCommand } from "./history.ts";
import {
  CanvasDocumentError,
  type CanvasBounds,
  type CanvasDocument,
  type CanvasExtensionBag,
  type CanvasNormalizedBbox,
  type CanvasResourceRef,
  type CanvasStroke,
  type CanvasStrokeAnchor,
  type CanvasStrokeTarget,
} from "./types.ts";

/** Extension key storing bidirectional Ink knowledge link metadata. */
export const CANVAS_INK_LINK_EXTENSION_KEY = "kveria.inkLink" as const;

/** Supported semantic targets for Ink region knowledge links. */
export type CanvasInkLinkKind =
  "vault-note" | "k5-citation" | "kvcs-node" | "pdf-annotation";

/** Validated metadata stored under `stroke.extensions["kveria.inkLink"]`. */
export interface CanvasInkLinkMetadata {
  readonly kind: CanvasInkLinkKind;
  readonly label?: string;
  readonly kvcsNodeId?: string;
  readonly resourceId?: string;
  readonly citation?: string;
}

/** Input payload accepted by {@link buildInkRegionLinkCommand}. */
export interface CanvasInkRegionLinkInput {
  /** One or more existing Ink stroke IDs forming the linked region. */
  readonly strokeIds: readonly string[];
  /** Link kind classification. */
  readonly kind: CanvasInkLinkKind;
  /** Optional Vault resource reference (with optional K-5 span / visual anchor). */
  readonly resource?: CanvasResourceRef;
  /** Optional KVCS knowledge node identifier. */
  readonly kvcsNodeId?: string;
  /** Optional short human-readable label. */
  readonly label?: string;
  /** Optional citation summary string. */
  readonly citation?: string;
}

/** Reverse-lookup backlink record mapping a target back to linked Ink strokes. */
export interface CanvasInkBacklinkEntry {
  readonly linkKey: string;
  readonly kind: CanvasInkLinkKind;
  readonly strokeIds: readonly string[];
  readonly bounds: CanvasBounds;
  readonly resource?: CanvasResourceRef;
  readonly kvcsNodeId?: string;
  readonly label?: string;
}

const VALID_LINK_KINDS: ReadonlySet<string> = new Set([
  "vault-note",
  "k5-citation",
  "kvcs-node",
  "pdf-annotation",
]);

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Reads `stroke.extensions["kveria.inkLink"]`, returning `null` when absent
 * or malformed.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param extensions Optional stroke extension bag.
 * @returns Validated {@link CanvasInkLinkMetadata} or `null`.
 */
export function readCanvasInkLink(
  extensions?: CanvasExtensionBag,
): CanvasInkLinkMetadata | null {
  if (extensions === undefined || typeof extensions !== "object") {
    return null;
  }
  const raw = extensions[CANVAS_INK_LINK_EXTENSION_KEY];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Readonly<Record<string, unknown>>;
  if (typeof record.kind !== "string" || !VALID_LINK_KINDS.has(record.kind)) {
    return null;
  }
  return {
    kind: record.kind as CanvasInkLinkKind,
    ...(typeof record.label === "string" ? { label: record.label } : {}),
    ...(typeof record.kvcsNodeId === "string"
      ? { kvcsNodeId: record.kvcsNodeId }
      : {}),
    ...(typeof record.resourceId === "string"
      ? { resourceId: record.resourceId }
      : {}),
    ...(typeof record.citation === "string"
      ? { citation: record.citation }
      : {}),
  };
}

function validateLinkResource(resource: CanvasResourceRef): void {
  const pathValue = resource.path;
  if (!isSafeRelativeVaultPath(pathValue)) {
    throw new CanvasDocumentError(
      "INVALID_PATH",
      `Ink link resource path "${String(resource.path)}" must be a safe Vault-relative POSIX path.`,
    );
  }
  if (!isValidCanvasId(resource.sourceRefId)) {
    throw new CanvasDocumentError(
      "INVALID_ID",
      "Ink link resource sourceRefId must be a valid Canvas id.",
    );
  }
  if (resource.span !== undefined) {
    const { charStart, charEnd, quoteSha256 } = resource.span;
    if (
      !Number.isInteger(charStart) ||
      !Number.isInteger(charEnd) ||
      charStart < 0 ||
      charEnd <= charStart
    ) {
      throw new CanvasDocumentError(
        "INVALID_COMMAND",
        "K-5 span requires integer offsets with 0 <= charStart < charEnd.",
      );
    }
    if (quoteSha256 !== undefined && !SHA256_HEX_RE.test(quoteSha256)) {
      throw new CanvasDocumentError(
        "INVALID_COMMAND",
        "K-5 span quoteSha256 must be a 64-character hex SHA-256 digest.",
      );
    }
  }
}

/**
 * Builds an atomic undoable command linking one or more Ink strokes to a Vault
 * note, K-5 citation span, and/or KVCS knowledge node. Registers the backing
 * {@link CanvasResource} when absent.
 *
 * Time complexity: `O(S + R)` over stroke count `S` and resource count `R`.
 * Space complexity: `O(K)` for `K` linked stroke IDs.
 *
 * @param document Current canonical Canvas document.
 * @param input Link target specification.
 * @returns Atomic `batch` command ready for `runtime.execute(...)`.
 * @throws {CanvasDocumentError} On missing strokes, unsafe paths, or invalid K-5 spans.
 */
export function buildInkRegionLinkCommand(
  document: CanvasDocument,
  input: CanvasInkRegionLinkInput,
): CanvasCommand {
  if (!VALID_LINK_KINDS.has(input.kind)) {
    throw new CanvasDocumentError(
      "INVALID_COMMAND",
      `Unsupported Ink link kind "${input.kind}".`,
    );
  }
  const uniqueIds = [...new Set(input.strokeIds)];
  if (uniqueIds.length === 0) {
    throw new CanvasDocumentError(
      "EMPTY_SELECTION",
      "Select at least one Ink stroke before linking.",
    );
  }
  const strokeById = new Map(
    document.strokes.map((stroke) => [stroke.id, stroke] as const),
  );
  const selected: CanvasStroke[] = [];
  for (const id of uniqueIds) {
    const stroke = strokeById.get(id);
    if (stroke === undefined) {
      throw new CanvasDocumentError(
        "MISSING_REFERENCE",
        `Stroke "${id}" does not exist in document.`,
      );
    }
    selected.push(stroke);
  }

  if (input.resource === undefined && input.kvcsNodeId === undefined) {
    throw new CanvasDocumentError(
      "INVALID_COMMAND",
      "Ink link requires a Vault resource reference and/or a KVCS node ID.",
    );
  }
  if (input.resource !== undefined) {
    validateLinkResource(input.resource);
  }
  if (input.kvcsNodeId !== undefined && !isValidCanvasId(input.kvcsNodeId)) {
    throw new CanvasDocumentError(
      "INVALID_ID",
      `KVCS node id "${String(input.kvcsNodeId)}" is not a valid identifier.`,
    );
  }

  const combined = computeCombinedStrokesBounds(selected, 2);
  const anchorX = combined !== null ? combined.minX + combined.width / 2 : 0;
  const anchorY = combined !== null ? combined.minY + combined.height / 2 : 0;

  const commands: CanvasCommand[] = [];
  let resourceId: string | undefined;
  let resolvedResource = input.resource;

  if (input.resource !== undefined) {
    const existing = document.resources.find(
      (res) =>
        res.sourceRefId === input.resource?.sourceRefId &&
        res.path === input.resource?.path,
    );
    if (existing !== undefined) {
      resourceId = existing.id;
    } else {
      resourceId = createCanvasLocalId("res");
      commands.push({
        type: "resource/add",
        resource: {
          id: resourceId,
          kind: input.resource.path.toLowerCase().endsWith(".pdf")
            ? "pdf"
            : "note",
          ...input.resource,
        },
      });
    }

    // Attach page-normalized visual anchor when linking strokes resting on a PDF backdrop.
    const backdrop = readCanvasPdfBackdropConfig(document.extensions);
    if (
      backdrop !== null &&
      input.resource.visualAnchor === undefined &&
      selected[0] !== undefined &&
      combined !== null
    ) {
      const pages = computePdfBackdropPageRects(backdrop);
      const page = resolveStrokePdfPage(selected[0], pages);
      if (page !== null) {
        const nx = round4(clamp01((combined.minX - page.x) / page.width));
        const ny = round4(clamp01((combined.minY - page.y) / page.height));
        const nMaxX = round4(clamp01((combined.maxX - page.x) / page.width));
        const nMaxY = round4(clamp01((combined.maxY - page.y) / page.height));
        const bbox: CanvasNormalizedBbox = {
          x: nx,
          y: ny,
          width: round4(Math.max(0.0001, nMaxX - nx)),
          height: round4(Math.max(0.0001, nMaxY - ny)),
        };
        resolvedResource = {
          ...input.resource,
          visualAnchor: {
            anchorId: `ink-link-p${page.pageNumber}-${selected[0].id}`.slice(
              0,
              128,
            ),
            pageOrEntry: page.pageNumber,
            bbox,
          },
        };
      }
    }
  }

  const target: CanvasStrokeTarget | undefined =
    resourceId !== undefined ? { kind: "resource", id: resourceId } : undefined;
  const anchor: CanvasStrokeAnchor = {
    x: anchorX,
    y: anchorY,
    ...(resolvedResource !== undefined ? { resource: resolvedResource } : {}),
  };
  const link: CanvasInkLinkMetadata = {
    kind: input.kind,
    ...(input.label !== undefined && input.label.trim().length > 0
      ? { label: input.label.trim().slice(0, 256) }
      : {}),
    ...(input.kvcsNodeId !== undefined ? { kvcsNodeId: input.kvcsNodeId } : {}),
    ...(resourceId !== undefined ? { resourceId } : {}),
    ...(input.citation !== undefined && input.citation.trim().length > 0
      ? { citation: input.citation.trim().slice(0, 512) }
      : {}),
  };

  commands.push({
    type: "ink/link",
    ids: uniqueIds,
    ...(target !== undefined ? { target } : {}),
    anchor,
    link,
  });

  return {
    type: "batch",
    label: "Link Ink Region",
    commands,
  };
}

/**
 * Extracts deterministic bidirectional backlink entries grouping linked Ink
 * strokes by their Vault resource path / K-5 span / KVCS node ID.
 *
 * Time complexity: `O(S log S)` for `S` linked strokes. Space complexity: `O(S)`.
 *
 * @param document Canvas document to scan.
 * @returns Ordered list of Ink backlink entries.
 */
export function extractCanvasInkBacklinks(
  document: CanvasDocument,
): readonly CanvasInkBacklinkEntry[] {
  const groups = new Map<
    string,
    {
      kind: CanvasInkLinkKind;
      strokes: CanvasStroke[];
      resource?: CanvasResourceRef;
      kvcsNodeId?: string;
      label?: string;
    }
  >();

  for (const stroke of document.strokes) {
    const link = readCanvasInkLink(stroke.extensions);
    if (link === null) {
      continue;
    }
    const resource = stroke.anchor?.resource;
    const spanKey =
      resource?.span !== undefined
        ? `${resource.span.charStart}-${resource.span.charEnd}`
        : "";
    const linkKey = [
      link.kind,
      resource?.path ?? "",
      spanKey,
      link.kvcsNodeId ?? "",
    ].join("|");
    let group = groups.get(linkKey);
    if (group === undefined) {
      group = {
        kind: link.kind,
        strokes: [],
        ...(resource !== undefined ? { resource } : {}),
        ...(link.kvcsNodeId !== undefined
          ? { kvcsNodeId: link.kvcsNodeId }
          : {}),
        ...(link.label !== undefined ? { label: link.label } : {}),
      };
      groups.set(linkKey, group);
    }
    group.strokes.push(stroke);
  }

  const out: CanvasInkBacklinkEntry[] = [];
  for (const [linkKey, group] of groups) {
    const bounds = computeCombinedStrokesBounds(group.strokes, 2) ?? {
      minX: 0,
      minY: 0,
      maxX: 0,
      maxY: 0,
      width: 0,
      height: 0,
    };
    out.push({
      linkKey,
      kind: group.kind,
      strokeIds: group.strokes.map((s) => s.id),
      bounds,
      ...(group.resource !== undefined ? { resource: group.resource } : {}),
      ...(group.kvcsNodeId !== undefined
        ? { kvcsNodeId: group.kvcsNodeId }
        : {}),
      ...(group.label !== undefined ? { label: group.label } : {}),
    });
  }
  out.sort((a, b) => a.linkKey.localeCompare(b.linkKey));
  return out;
}
