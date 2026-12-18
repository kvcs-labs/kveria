import {
  resolveGraphCanvasConfig,
  type LocaleId,
  type VaultFileGroup,
  type VaultItemCustomization,
} from "@kveria/core";
import {
  CANVAS_DEFAULT_LAYER_IDS,
  CANVAS_LIMITS,
  CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY,
  CANVAS_VAULT_GRAPH_VIEW_SCHEMA_VERSION,
  createCanvasEdge,
  createCanvasNode,
  createEmptyCanvasDocument,
  decodeCanvasSavedGraphViewMetadata,
  isSafeRelativeVaultPath,
  isValidCanvasId,
  validateCanvasDocument,
  type CanvasDocument,
  type CanvasEdge,
  type CanvasExtensionBag,
  type CanvasJsonValue,
  type CanvasNode,
  type CanvasResource,
  type CanvasResourceRef,
  type CanvasSavedGraphViewMetadata,
  type CanvasSavedGraphViewMode,
  type CanvasSavedGraphViewOverride,
  type CanvasSavedGraphViewPosition,
  type CanvasSavedGraphViewQuery,
  type CanvasSavedGraphViewReference,
} from "@kveria/canvas/core";
import { buildVaultKnowledgeGraphData } from "./graph-data.ts";
import { VaultGraphRuntime, type GraphFilterState } from "./runtime.ts";
import type {
  GraphEvidenceCard,
  GraphExplorerNode,
  GraphProjectionQuery,
  GraphProjectionSnapshot,
  PositionedGraphCluster,
  PositionedGraphEdge,
  PositionedGraphNode,
} from "./types.ts";

/** Generator identifier persisted with saved graph view metadata. */
export const SAVED_GRAPH_VIEW_GENERATOR = "kveria-vault-graph/1" as const;

/** Deterministic layout engine identifier persisted with saved views. */
export const SAVED_GRAPH_VIEW_LAYOUT_ENGINE = "vectojs-force2d" as const;

/** Node extension namespace holding graph-origin metadata on Canvas nodes. */
export const SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY =
  "kveria.vaultGraphNode" as const;

/** Edge/group status extension namespace for linked materialization markers. */
export const SAVED_GRAPH_VIEW_EDGE_EXTENSION_KEY =
  "kveria.vaultGraphEdge" as const;

/** Context used to build and materialize saved Vault Graph views. */
export interface GraphSavedViewVaultContext {
  /** Active locale. */
  readonly locale: LocaleId;
  /** Explorer tree for the active Vault. */
  readonly explorerNodes: readonly GraphExplorerNode[];
  /** Virtual file groups for cluster metadata. */
  readonly fileGroups: readonly VaultFileGroup[];
  /** Profile item customizations. */
  readonly itemCustomizations: Readonly<Record<string, VaultItemCustomization>>;
  /** Grounded evidence cards. */
  readonly evidenceCards: readonly GraphEvidenceCard[];
  /** Active note path for local graph resolution. */
  readonly activeNotePath: string | null;
  /** Active note text buffer for local link extraction. */
  readonly activeDocumentText: string;
  /** Active explorer node id. */
  readonly activeNodeId: string | null;
  /** Optional backend projection snapshot. */
  readonly projection: GraphProjectionSnapshot | null;
}

/** Visible positioned graph view captured into a saved `.kvcanvas` file. */
export interface GraphSavedViewCapture {
  /** Visible positioned nodes. */
  readonly nodes: readonly PositionedGraphNode[];
  /** Visible positioned edges. */
  readonly edges: readonly PositionedGraphEdge[];
  /** Visible cluster hulls. */
  readonly clusters: readonly PositionedGraphCluster[];
}

/** Options accepted when creating a snapshot or linked graph `.kvcanvas` file. */
export interface CreateSavedGraphViewDocumentOptions {
  /** Saved view mode. */
  readonly mode: CanvasSavedGraphViewMode;
  /** Human-readable view title stored on the document. */
  readonly title: string;
  /** Optional deterministic document id. */
  readonly documentId?: string;
  /** Optional active Vault identifier. */
  readonly sourceVaultId?: string | null;
  /** Active Vault data context. */
  readonly context: GraphSavedViewVaultContext;
  /** Captured visible projection. */
  readonly capture: GraphSavedViewCapture;
  /** Active graph filter controls. */
  readonly filters: GraphFilterState;
  /** Optional graph projection query overrides (as-of fields). */
  readonly graphQuery?: Partial<GraphProjectionQuery>;
  /** Deterministic layout seed. */
  readonly layoutSeed?: number;
  /** Optional existing document to preserve layers/strokes/top-level fields. */
  readonly existingDocument?: CanvasDocument;
  /** Optional timestamp override for deterministic tests. */
  readonly nowIso?: string;
}

/** Diagnostics emitted when materializing a saved graph view. */
export interface SavedGraphViewMaterializationReport {
  /** Saved view mode. */
  readonly mode: CanvasSavedGraphViewMode;
  /** Rendered node count. */
  readonly nodeCount: number;
  /** Rendered edge count. */
  readonly edgeCount: number;
  /** Rendered cluster count. */
  readonly clusterCount: number;
  /** Saved graph node ids that disappeared entirely. */
  readonly missingNodeIds: readonly string[];
  /** Saved graph node ids whose backing Vault items are stale. */
  readonly staleNodeIds: readonly string[];
  /** Saved edge ids that disappeared entirely. */
  readonly missingEdgeIds: readonly string[];
  /** Saved edge ids whose evidence is stale. */
  readonly staleEdgeIds: readonly string[];
  /** Saved cluster ids that disappeared entirely. */
  readonly missingClusterIds: readonly string[];
  /** Saved cluster ids whose membership changed. */
  readonly staleClusterIds: readonly string[];
}

/** Result returned by building or materializing a saved graph view. */
export interface SavedGraphViewDocumentResult {
  /** Validated `.kvcanvas` document. */
  readonly document: CanvasDocument;
  /** Saved view metadata embedded in extensions. */
  readonly metadata: CanvasSavedGraphViewMetadata;
  /** Materialization diagnostics. */
  readonly report: SavedGraphViewMaterializationReport;
}

interface ResolvedReference {
  readonly reference: CanvasResourceRef;
  readonly relativePath: string;
  readonly sourceRefId: string;
  readonly explorerNode?: GraphExplorerNode;
}

interface RenderedNodeStatus {
  readonly status: "missing" | "stale";
  readonly reason: string;
}

interface ExplorerIndex {
  readonly flat: readonly GraphExplorerNode[];
  readonly byId: ReadonlyMap<string, GraphExplorerNode>;
  readonly byPath: ReadonlyMap<string, GraphExplorerNode>;
  readonly pathBySource: ReadonlyMap<string, string>;
  readonly rootBySource: ReadonlyMap<string, string>;
}

const SAFE_RESOURCE_DOC_ID_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/;

/**
 * Computes a small deterministic 32-bit FNV-1a hash string for id suffixes.
 *
 * @param input Input string.
 * @returns Base-36 hash string.
 */
function stableHash(input: string): string {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Builds a deterministic valid Canvas identifier from a graph identifier.
 *
 * @param prefix Safe Canvas id prefix.
 * @param raw Raw graph identifier.
 * @returns Valid Canvas id within schema bounds.
 */
export function graphCanvasId(prefix: string, raw: string): string {
  const cleaned = raw
    .replace(/[^A-Za-z0-9._:-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 72);
  const suffix = stableHash(raw);
  const base = cleaned.length > 0 ? cleaned : "item";
  return `${prefix}-${base}-${suffix}`.slice(0, CANVAS_LIMITS.maxIdLength);
}

/** Returns the deterministic Canvas node id for a graph entity identifier. */
export function graphCanvasNodeId(entityId: string): string {
  return graphCanvasId("gn", entityId);
}

/** Returns the deterministic Canvas edge id for a graph edge key. */
export function graphCanvasEdgeId(edgeKey: string): string {
  return graphCanvasId("ge", edgeKey);
}

/** Returns the deterministic Canvas group id for a graph cluster identifier. */
export function graphCanvasClusterId(clusterId: string): string {
  return graphCanvasId("gc", clusterId);
}

/** Returns the deterministic Canvas resource id for a Vault reference key. */
function graphCanvasResourceId(key: string): string {
  return graphCanvasId("gr", key);
}

function roundCoordinate(value: number): number {
  return Math.round(value * 10) / 10;
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return value.slice(0, end);
}

function normalizeSlashes(value: string): string {
  return value.replace(/\\/g, "/");
}

function buildExplorerIndex(
  nodes: readonly GraphExplorerNode[],
): ExplorerIndex {
  const flat: GraphExplorerNode[] = [];
  const byId = new Map<string, GraphExplorerNode>();
  const byPath = new Map<string, GraphExplorerNode>();
  const rootBySource = new Map<string, string>();
  const walk = (list: readonly GraphExplorerNode[]): void => {
    for (const node of list) {
      flat.push(node);
      byId.set(node.id, node);
      byPath.set(normalizeSlashes(node.path), node);
      if (!rootBySource.has(node.sourceRefId)) {
        rootBySource.set(
          node.sourceRefId,
          stripTrailingSlashes(normalizeSlashes(node.path)),
        );
      }
      if (node.children !== undefined) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  const pathBySource = new Map<string, string>();
  for (const [sourceRefId, rootPath] of rootBySource) {
    pathBySource.set(sourceRefId, rootPath);
  }
  return { flat, byId, byPath, pathBySource, rootBySource };
}

function relativeVaultPath(
  rawPath: string | null | undefined,
  sourceRefId: string | null | undefined,
  explorerIndex: ExplorerIndex,
): string | null {
  if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
    return null;
  }
  let normalized = normalizeSlashes(rawPath.trim());
  if (!normalized.startsWith("/")) {
    if (isSafeRelativeVaultPath(normalized)) {
      return normalized;
    }
  }
  const root =
    sourceRefId !== undefined && sourceRefId !== null
      ? explorerIndex.rootBySource.get(sourceRefId)
      : undefined;
  if (root !== undefined && root.length > 0) {
    normalized = stripTrailingSlashes(normalized);
    if (normalized === root) {
      return null;
    }
    if (normalized.startsWith(`${root}/`)) {
      normalized = normalized.slice(root.length + 1);
    }
  }
  while (normalized.startsWith("/")) {
    normalized = normalized.slice(1);
  }
  return isSafeRelativeVaultPath(normalized) ? normalized : null;
}

function inferNodeSourceRef(
  node: PositionedGraphNode,
  explorerIndex: ExplorerIndex,
): { readonly sourceRefId: string; readonly explorerNode?: GraphExplorerNode } {
  const target = node.targetNodeId
    ? explorerIndex.byId.get(node.targetNodeId)
    : undefined;
  if (target !== undefined) {
    return { sourceRefId: target.sourceRefId, explorerNode: target };
  }
  const canonical = node.canonicalPath
    ? explorerIndex.byPath.get(normalizeSlashes(node.canonicalPath))
    : undefined;
  if (canonical !== undefined) {
    return { sourceRefId: canonical.sourceRefId, explorerNode: canonical };
  }
  if (node.canonicalPath !== null && node.canonicalPath !== undefined) {
    const normalized = normalizeSlashes(node.canonicalPath);
    const suffix = `/${normalized.replace(/^\/+/, "")}`;
    for (const item of explorerIndex.flat) {
      const path = normalizeSlashes(item.path);
      if (path.endsWith(suffix)) {
        return { sourceRefId: item.sourceRefId, explorerNode: item };
      }
    }
  }
  return { sourceRefId: "vault-graph" };
}

function resolveResourceReference(
  rawPath: string | null | undefined,
  sourceRefIdRaw: string | null | undefined,
  docIdRaw: string | null | undefined,
  explorerIndex: ExplorerIndex,
): ResolvedReference | null {
  const explorerNode =
    rawPath !== null && rawPath !== undefined
      ? explorerIndex.byPath.get(normalizeSlashes(rawPath))
      : undefined;
  const sourceRefIdCandidate =
    sourceRefIdRaw !== undefined &&
    sourceRefIdRaw !== null &&
    sourceRefIdRaw.length > 0
      ? sourceRefIdRaw
      : (explorerNode?.sourceRefId ?? "vault-graph");
  const sourceRefId = isValidCanvasId(sourceRefIdCandidate)
    ? sourceRefIdCandidate
    : "vault-graph";
  const relativePath = relativeVaultPath(
    rawPath ?? explorerNode?.path,
    sourceRefId,
    explorerIndex,
  );
  if (relativePath === null) {
    return null;
  }
  const docId =
    docIdRaw !== undefined &&
    docIdRaw !== null &&
    SAFE_RESOURCE_DOC_ID_RE.test(docIdRaw)
      ? docIdRaw
      : undefined;
  return {
    reference: {
      sourceRefId,
      path: relativePath,
      ...(docId !== undefined ? { docId } : {}),
    },
    relativePath,
    sourceRefId,
    ...(explorerNode !== undefined ? { explorerNode } : {}),
  };
}

function readEvidenceCardForNode(
  node: PositionedGraphNode,
  evidenceCards: readonly GraphEvidenceCard[],
): GraphEvidenceCard | undefined {
  if (node.targetEvidenceId === undefined) {
    return undefined;
  }
  return evidenceCards.find((card) => card.id === node.targetEvidenceId);
}

function inferNodeCanvasKind(
  node: PositionedGraphNode,
  resolved: ResolvedReference | null,
): "vault-note" | "file" | "image" | "visual-reference" | "evidence" | "note" {
  if (node.targetEvidenceId !== undefined || node.entity.type === "Evidence") {
    return "evidence";
  }
  if (node.layer === "L1" || node.entity.type === "Tag") {
    return "note";
  }
  if (resolved?.explorerNode?.kind === "canvas") {
    return "file";
  }
  switch (node.mediaKind) {
    case "image":
      return "image";
    case "pdf":
    case "comic":
    case "ebook":
      return "visual-reference";
    case "text":
    case null:
    default:
      return "vault-note";
  }
}

function inferResourceKind(
  node: PositionedGraphNode | undefined,
  resolved: ResolvedReference,
): CanvasResource["kind"] {
  if (node?.mediaKind === "image") {
    return "image";
  }
  if (node?.mediaKind === "pdf" || node?.mediaKind === "comic") {
    return "pdf";
  }
  if (node?.mediaKind === "ebook") {
    return "ebook";
  }
  if (resolved.explorerNode?.kind === "note") {
    return "note";
  }
  return "other";
}

function buildBinding(
  filters: GraphFilterState,
  graphQuery: Partial<GraphProjectionQuery> | undefined,
): CanvasSavedGraphViewQuery {
  const includeInvalidated =
    graphQuery?.includeInvalidated ?? filters.showInvalidated;
  const layerMode = graphQuery?.layerMode ?? filters.layerMode;
  const focusNodeId =
    graphQuery?.focusNodeId !== undefined
      ? graphQuery.focusNodeId
      : filters.focusedEntityId;
  const depth = graphQuery?.depth ?? filters.localDepth;
  return {
    layerMode,
    focusNodeId,
    depth,
    includeInvalidated,
    ...(graphQuery?.asOfCommitSeq !== undefined
      ? { asOfCommitSeq: graphQuery.asOfCommitSeq }
      : {}),
    ...(graphQuery?.asOfTimestamp !== undefined
      ? { asOfTimestamp: graphQuery.asOfTimestamp }
      : {}),
    ...(graphQuery?.horizon !== undefined
      ? { horizon: graphQuery.horizon }
      : {}),
    showOrphans: filters.showOrphans,
    showTags: filters.showTags,
    filterText: filters.filterText,
    scopeMode: filters.scopeMode,
  };
}

function buildSavedReferences(options: {
  readonly capture: GraphSavedViewCapture;
  readonly explorerIndex: ExplorerIndex;
  readonly evidenceCards: readonly GraphEvidenceCard[];
}): readonly CanvasSavedGraphViewReference[] {
  const { capture, explorerIndex, evidenceCards } = options;
  const references: CanvasSavedGraphViewReference[] = [];
  for (const node of capture.nodes) {
    const resolved = resolveResourceReference(
      node.canonicalPath,
      inferNodeSourceRef(node, explorerIndex).sourceRefId,
      node.docId,
      explorerIndex,
    );
    const card = readEvidenceCardForNode(node, evidenceCards);
    const kind: CanvasSavedGraphViewReference["kind"] =
      node.targetEvidenceId !== undefined || node.entity.type === "Evidence"
        ? "evidence"
        : node.layer === "L0" && node.entity.type !== "Tag"
          ? "document"
          : "entity";
    references.push({
      kind,
      id: String(node.entity.id),
      label: node.label,
      layer: node.layer,
      entityType: node.entity.type,
      ...(resolved !== null
        ? {
            canonicalPath: resolved.relativePath,
            sourceRefId: resolved.sourceRefId,
          }
        : {}),
      ...(node.docId !== null ? { docId: node.docId } : {}),
      ...(node.targetEvidenceId !== undefined
        ? { evidenceCardId: node.targetEvidenceId }
        : {}),
      ...(card !== undefined ? { quoteSha256: card.quoteSha256 } : {}),
      ...(node.commitId !== null ? { commitId: node.commitId } : {}),
    });
  }
  for (const edge of capture.edges) {
    const relative = relativeVaultPath(
      edge.canonicalPath,
      undefined,
      explorerIndex,
    );
    references.push({
      kind: "edge",
      id: edge.key,
      label: edge.predicate,
      layer: edge.layer,
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      predicate: edge.predicate,
      ...(relative !== null ? { canonicalPath: relative } : {}),
      ...(edge.docId !== null ? { docId: edge.docId } : {}),
      ...(edge.evidence?.quoteSha256 !== undefined &&
      edge.evidence.quoteSha256 !== null
        ? { quoteSha256: edge.evidence.quoteSha256 }
        : {}),
      ...(edge.commitId !== null ? { commitId: edge.commitId } : {}),
    });
  }
  for (const cluster of capture.clusters) {
    references.push({
      kind: "cluster",
      id: cluster.clusterId,
      label: cluster.label,
      memberNodeIds: [...cluster.memberNodeIds],
    });
  }
  return references.slice(0, CANVAS_LIMITS.maxJsonEntries);
}

function buildOverrides(
  capture: GraphSavedViewCapture,
): Readonly<Record<string, CanvasSavedGraphViewOverride>> | undefined {
  const overrides: Record<string, CanvasSavedGraphViewOverride> = {};
  for (const node of capture.nodes) {
    if (node.tint !== "default") {
      const tint = node.tint;
      const safeTint =
        /^(?:#[0-9a-fA-F]{3,8}|[A-Za-z][A-Za-z0-9._:-]{0,63})$/.test(tint)
          ? tint
          : undefined;
      if (safeTint !== undefined) {
        overrides[String(node.entity.id)] = { tint: safeTint };
      }
    }
  }
  return Object.keys(overrides).length > 0 ? overrides : undefined;
}

function buildLayoutPositions(
  capture: GraphSavedViewCapture,
): Record<string, CanvasSavedGraphViewPosition> {
  const positions: Record<string, CanvasSavedGraphViewPosition> = {};
  for (const node of capture.nodes) {
    positions[String(node.entity.id)] = {
      x: roundCoordinate(node.x),
      y: roundCoordinate(node.y),
      pinned: node.pinned,
    };
  }
  for (const cluster of capture.clusters) {
    positions[`cluster:${cluster.clusterId}`] = {
      x: roundCoordinate(cluster.x),
      y: roundCoordinate(cluster.y),
      pinned: false,
    };
  }
  return positions;
}

function nodeDataForGraphNode(options: {
  readonly node: PositionedGraphNode;
  readonly label: string;
  readonly resolved: ResolvedReference | null;
  readonly card: GraphEvidenceCard | undefined;
  readonly override: CanvasSavedGraphViewOverride | undefined;
  readonly status: RenderedNodeStatus | undefined;
}): Record<string, unknown> {
  const { node, label, resolved, card, override, status } = options;
  const kind = inferNodeCanvasKind(node, resolved);
  const data: Record<string, unknown> = {
    title: override?.label ?? label,
  };
  if (resolved !== null) {
    data.reference = resolved.reference;
  }
  if (kind === "evidence") {
    if (card !== undefined) {
      data.text = card.quote;
      data.citation = card.id;
    }
  } else if (kind === "note") {
    data.text = override?.note ?? "";
  } else if (kind === "visual-reference") {
    if (resolved?.explorerNode?.name !== undefined) {
      data.quote = node.label;
    }
  } else if (kind === "image") {
    data.alt = node.label;
  }
  if (status !== undefined) {
    data.graphStatus = status.status;
    data.graphStatusReason = status.reason;
  } else if (override?.note !== undefined) {
    data.excerpt = override.note;
  }
  return data;
}

function buildNodeExtensions(
  node: PositionedGraphNode,
  override: CanvasSavedGraphViewOverride | undefined,
  status: RenderedNodeStatus | undefined,
): CanvasExtensionBag {
  const entityId = String(node.entity.id);
  return {
    [SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY]: {
      entityId,
      layer: node.layer,
      entityType: node.entity.type,
      kind: node.entity.type,
      tint: override?.tint ?? node.tint,
      pinned: node.pinned,
      ...(node.targetNodeId !== undefined
        ? { targetNodeId: node.targetNodeId }
        : {}),
      ...(node.targetEvidenceId !== undefined
        ? { targetEvidenceId: node.targetEvidenceId }
        : {}),
      ...(node.itemPath !== undefined ? { itemPath: node.itemPath } : {}),
      ...(node.canonicalPath !== null
        ? { canonicalPath: node.canonicalPath }
        : {}),
      ...(node.docId !== null ? { docId: node.docId } : {}),
      ...(node.commitId !== null ? { commitId: node.commitId } : {}),
      ...(node.scopeId !== null ? { scopeId: node.scopeId } : {}),
      ...(status !== undefined
        ? { status: status.status, statusReason: status.reason }
        : {}),
    },
  };
}

function clusterExtensions(
  cluster: PositionedGraphCluster,
  status: RenderedNodeStatus | undefined,
): CanvasExtensionBag {
  return {
    [SAVED_GRAPH_VIEW_EDGE_EXTENSION_KEY]: {
      clusterId: cluster.clusterId,
      kind: cluster.kind,
      memberNodeIds: [...cluster.memberNodeIds],
      ...(cluster.colorToken !== null
        ? { colorToken: cluster.colorToken }
        : {}),
      ...(status !== undefined
        ? { status: status.status, statusReason: status.reason }
        : {}),
    },
  };
}

function edgeExtensions(
  edge: PositionedGraphEdge,
  status: RenderedNodeStatus | undefined,
): CanvasExtensionBag {
  return {
    [SAVED_GRAPH_VIEW_EDGE_EXTENSION_KEY]: {
      edgeKey: edge.key,
      layer: edge.layer,
      edgeKind: edge.edgeKind,
      tmsStatus: edge.tmsStatus,
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      ...(edge.docId !== null ? { docId: edge.docId } : {}),
      ...(edge.canonicalPath !== null
        ? { canonicalPath: edge.canonicalPath }
        : {}),
      ...(edge.commitId !== null ? { commitId: edge.commitId } : {}),
      ...(edge.evidence?.quoteSha256 !== undefined &&
      edge.evidence.quoteSha256 !== null
        ? { quoteSha256: edge.evidence.quoteSha256 }
        : {}),
      ...(status !== undefined
        ? { status: status.status, statusReason: status.reason }
        : {}),
    },
  };
}

function existingGraphNodePositions(
  document: CanvasDocument | undefined,
): ReadonlyMap<string, { readonly x: number; readonly y: number }> {
  const map = new Map<string, { readonly x: number; readonly y: number }>();
  if (document === undefined) {
    return map;
  }
  for (const node of document.nodes) {
    const extension = node.extensions?.[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY];
    if (
      typeof extension === "object" &&
      extension !== null &&
      !Array.isArray(extension)
    ) {
      const entityId = (extension as Record<string, unknown>).entityId;
      if (typeof entityId === "string") {
        map.set(entityId, { x: node.position.x, y: node.position.y });
      }
    }
  }
  return map;
}

function resolvePosition(
  entityId: string,
  fallback: { readonly x: number; readonly y: number },
  existingPositions: ReadonlyMap<
    string,
    { readonly x: number; readonly y: number }
  >,
  metadataPositions: Readonly<Record<string, CanvasSavedGraphViewPosition>>,
): { readonly x: number; readonly y: number } {
  const existing = existingPositions.get(entityId);
  if (existing !== undefined) {
    return existing;
  }
  const saved = metadataPositions[entityId];
  if (saved !== undefined) {
    return { x: saved.x, y: saved.y };
  }
  return fallback;
}

function buildDocumentFromCapture(options: {
  readonly mode: CanvasSavedGraphViewMode;
  readonly title: string;
  readonly documentId?: string;
  readonly sourceVaultId?: string | null;
  readonly context: GraphSavedViewVaultContext;
  readonly capture: GraphSavedViewCapture;
  readonly filters: GraphFilterState;
  readonly graphQuery?: Partial<GraphProjectionQuery>;
  readonly layoutSeed: number;
  readonly existingDocument?: CanvasDocument;
  readonly existingMetadata?: CanvasSavedGraphViewMetadata;
  readonly nowIso: string;
  readonly nodeStatuses?: ReadonlyMap<string, RenderedNodeStatus>;
  readonly edgeStatuses?: ReadonlyMap<string, RenderedNodeStatus>;
  readonly clusterStatuses?: ReadonlyMap<string, RenderedNodeStatus>;
  readonly placeholderNodes?: readonly {
    readonly reference: CanvasSavedGraphViewReference;
    readonly status: RenderedNodeStatus;
  }[];
  readonly missingClusters?: readonly {
    readonly reference: CanvasSavedGraphViewReference;
    readonly status: RenderedNodeStatus;
  }[];
  readonly missingEdges?: readonly {
    readonly reference: CanvasSavedGraphViewReference;
    readonly status: RenderedNodeStatus;
  }[];
  readonly reportRefs: {
    readonly missingNodeIds: string[];
    readonly staleNodeIds: string[];
    readonly missingEdgeIds: string[];
    readonly staleEdgeIds: string[];
    readonly missingClusterIds: string[];
    readonly staleClusterIds: string[];
  };
}): SavedGraphViewDocumentResult {
  const {
    mode,
    title,
    documentId,
    sourceVaultId,
    context,
    capture,
    filters,
    graphQuery,
    layoutSeed,
    existingDocument,
    existingMetadata,
    nowIso,
    nodeStatuses,
    edgeStatuses,
    clusterStatuses,
    placeholderNodes = [],
    missingClusters = [],
    missingEdges = [],
    reportRefs,
  } = options;
  const explorerIndex = buildExplorerIndex(context.explorerNodes);
  const existingPositions = existingGraphNodePositions(existingDocument);
  const layoutPositions: Record<string, CanvasSavedGraphViewPosition> =
    existingMetadata !== undefined
      ? { ...existingMetadata.layout.positions }
      : buildLayoutPositions(capture);
  const overrides = existingMetadata?.overrides ?? buildOverrides(capture);
  const references =
    existingMetadata?.references ??
    buildSavedReferences({
      capture,
      explorerIndex,
      evidenceCards: context.evidenceCards,
    });

  const resourcesByKey = new Map<string, CanvasResource>();
  const ensureResource = (
    resolved: ResolvedReference,
    node: PositionedGraphNode | undefined,
    titleLabel: string,
  ): void => {
    const key = `${resolved.reference.sourceRefId}:${resolved.reference.path}:${resolved.reference.docId ?? ""}`;
    if (
      resourcesByKey.has(key) ||
      resourcesByKey.size >= CANVAS_LIMITS.maxResources
    ) {
      return;
    }
    resourcesByKey.set(key, {
      id: graphCanvasResourceId(key),
      kind: inferResourceKind(node, resolved),
      title: titleLabel,
      ...resolved.reference,
    });
  };

  const nodeById = new Map<string, CanvasNode>();
  const graphIdToCanvasId = new Map<string, string>();
  const renderedNodes: CanvasNode[] = [];

  for (const placeholder of placeholderNodes) {
    const ref = placeholder.reference;
    const canvasId = graphCanvasNodeId(ref.id);
    const fallback = {
      x: roundCoordinate(20 + renderedNodes.length * 36),
      y: roundCoordinate(20 + renderedNodes.length * 36),
    };
    const position = resolvePosition(
      ref.id,
      fallback,
      new Map(),
      layoutPositions,
    );
    const kind: "evidence" | "vault-note" | "note" =
      ref.kind === "evidence"
        ? "evidence"
        : ref.kind === "document"
          ? "vault-note"
          : "note";
    const template = createCanvasNode(kind, {
      id: canvasId,
      position: {
        x: roundCoordinate(position.x),
        y: roundCoordinate(position.y),
      },
      title: ref.label ?? ref.id,
    });
    const reference =
      ref.sourceRefId !== undefined &&
      ref.sourceRefId !== null &&
      isValidCanvasId(ref.sourceRefId) &&
      ref.canonicalPath !== undefined &&
      ref.canonicalPath !== null &&
      isSafeRelativeVaultPath(ref.canonicalPath)
        ? {
            sourceRefId: ref.sourceRefId,
            path: ref.canonicalPath,
            ...(ref.docId !== undefined &&
            ref.docId !== null &&
            SAFE_RESOURCE_DOC_ID_RE.test(ref.docId)
              ? { docId: ref.docId }
              : {}),
          }
        : null;
    if (reference !== null) {
      const resolved: ResolvedReference = {
        reference,
        relativePath: reference.path,
        sourceRefId: reference.sourceRefId,
      };
      ensureResource(resolved, undefined, ref.label ?? ref.id);
    }
    const node: CanvasNode = {
      ...template,
      data: {
        ...template.data,
        ...(reference !== null ? { reference } : {}),
        graphStatus: placeholder.status.status,
        graphStatusReason: placeholder.status.reason,
      },
      extensions: {
        [SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY]: {
          entityId: ref.id,
          layer: ref.layer ?? (kind === "evidence" ? "L1" : "L0"),
          entityType: ref.entityType ?? "Reference",
          kind: ref.kind,
          status: placeholder.status.status,
          statusReason: placeholder.status.reason,
          ...(ref.canonicalPath !== undefined && ref.canonicalPath !== null
            ? { canonicalPath: ref.canonicalPath }
            : {}),
          ...(ref.docId !== undefined && ref.docId !== null
            ? { docId: ref.docId }
            : {}),
          ...(ref.sourceRefId !== undefined && ref.sourceRefId !== null
            ? { sourceRefId: ref.sourceRefId }
            : {}),
        },
      },
    };
    renderedNodes.push(node);
    nodeById.set(canvasId, node);
    graphIdToCanvasId.set(ref.id, canvasId);
  }

  const graphNodesById = new Map<string, PositionedGraphNode>();
  for (const node of capture.nodes) {
    graphNodesById.set(String(node.entity.id), node);
  }

  for (const node of capture.nodes) {
    const entityId = String(node.entity.id);
    const override = overrides?.[entityId];
    const status = nodeStatuses?.get(entityId);
    const resolved = resolveResourceReference(
      node.canonicalPath,
      inferNodeSourceRef(node, explorerIndex).sourceRefId,
      node.docId,
      explorerIndex,
    );
    const card = readEvidenceCardForNode(node, context.evidenceCards);
    const kind = inferNodeCanvasKind(node, resolved);
    const label = override?.label ?? node.label;
    const canvasId = graphCanvasNodeId(entityId);
    const position = resolvePosition(
      entityId,
      { x: node.x, y: node.y },
      existingPositions,
      layoutPositions,
    );
    const template = createCanvasNode(kind, {
      id: canvasId,
      position: {
        x: roundCoordinate(position.x),
        y: roundCoordinate(position.y),
      },
      title: label,
      ...(resolved !== null ? { reference: resolved.reference } : {}),
      ...(kind === "evidence" && card !== undefined
        ? { text: card.quote }
        : {}),
      ...(kind === "note" ? { text: override?.note ?? "" } : {}),
      ...(kind === "image" ? { alt: label } : {}),
    });
    if (resolved !== null) {
      ensureResource(resolved, node, label);
    }
    const data = nodeDataForGraphNode({
      node,
      label: node.label,
      resolved,
      card,
      override,
      status,
    });
    const canvasNode: CanvasNode = {
      ...template,
      data: {
        ...template.data,
        ...data,
      },
      extensions: buildNodeExtensions(node, override, status),
    };
    renderedNodes.push(canvasNode);
    nodeById.set(canvasId, canvasNode);
    graphIdToCanvasId.set(entityId, canvasId);
    layoutPositions[entityId] = {
      x: roundCoordinate(position.x),
      y: roundCoordinate(position.y),
      pinned: layoutPositions[entityId]?.pinned ?? node.pinned,
    };
  }

  const clusterNodes: CanvasNode[] = [];
  const renderedClusters = new Set<string>();
  for (const cluster of capture.clusters) {
    const status = clusterStatuses?.get(cluster.clusterId);
    const canvasId = graphCanvasClusterId(cluster.clusterId);
    const position = resolvePosition(
      `cluster:${cluster.clusterId}`,
      { x: cluster.x, y: cluster.y },
      new Map(),
      layoutPositions,
    );
    const template = createCanvasNode("group", {
      id: canvasId,
      position: {
        x: roundCoordinate(position.x),
        y: roundCoordinate(position.y),
      },
      width: Math.max(56, cluster.width),
      height: Math.max(56, cluster.height),
      zIndex: -1,
      title: cluster.label,
    });
    const canvasNode: CanvasNode = {
      ...template,
      data: {
        ...template.data,
        ...(status !== undefined
          ? {
              graphStatus: status.status,
              graphStatusReason: status.reason,
            }
          : {}),
      },
      extensions: clusterExtensions(cluster, status),
    };
    clusterNodes.push(canvasNode);
    nodeById.set(canvasId, canvasNode);
    layoutPositions[`cluster:${cluster.clusterId}`] = {
      x: roundCoordinate(position.x),
      y: roundCoordinate(position.y),
      pinned: layoutPositions[`cluster:${cluster.clusterId}`]?.pinned ?? false,
    };
    renderedClusters.add(cluster.clusterId);
  }

  for (const missing of missingClusters) {
    const ref = missing.reference;
    if (renderedClusters.has(ref.id)) {
      continue;
    }
    const canvasId = graphCanvasClusterId(ref.id);
    const position = resolvePosition(
      `cluster:${ref.id}`,
      { x: 40, y: 40 },
      new Map(),
      layoutPositions,
    );
    const template = createCanvasNode("group", {
      id: canvasId,
      position: {
        x: roundCoordinate(position.x),
        y: roundCoordinate(position.y),
      },
      width: 220,
      height: 120,
      zIndex: -1,
      title: ref.label ?? ref.id,
    });
    const canvasNode: CanvasNode = {
      ...template,
      data: {
        ...template.data,
        graphStatus: missing.status.status,
        graphStatusReason: missing.status.reason,
      },
      extensions: {
        [SAVED_GRAPH_VIEW_EDGE_EXTENSION_KEY]: {
          clusterId: ref.id,
          kind: "file_group",
          memberNodeIds: ref.memberNodeIds ?? [],
          status: missing.status.status,
          statusReason: missing.status.reason,
        },
      },
    };
    clusterNodes.push(canvasNode);
    nodeById.set(canvasId, canvasNode);
    renderedClusters.add(ref.id);
  }

  const allNodes = [...clusterNodes, ...renderedNodes];
  const edges: CanvasEdge[] = [];
  const renderedEdgeKeys = new Set<string>();

  for (const edge of capture.edges) {
    const sourceCanvas = graphIdToCanvasId.get(edge.sourceId);
    const targetCanvas = graphIdToCanvasId.get(edge.targetId);
    if (sourceCanvas === undefined || targetCanvas === undefined) {
      continue;
    }
    const overrideStatus = edgeStatuses?.get(edge.key);
    const canvasEdge = createCanvasEdge(sourceCanvas, targetCanvas, {
      id: graphCanvasEdgeId(edge.key),
      type: edge.edgeKind === "doc_link" ? "straight" : "default",
      dataType: edge.layer,
      label: edge.predicate,
    });
    edges.push({
      ...canvasEdge,
      extensions: edgeExtensions(edge, overrideStatus),
    });
    renderedEdgeKeys.add(edge.key);
  }

  for (const missing of missingEdges) {
    const ref = missing.reference;
    if (renderedEdgeKeys.has(ref.id)) {
      continue;
    }
    const sourceCanvas =
      ref.sourceId !== undefined
        ? graphIdToCanvasId.get(ref.sourceId)
        : undefined;
    const targetCanvas =
      ref.targetId !== undefined
        ? graphIdToCanvasId.get(ref.targetId)
        : undefined;
    if (sourceCanvas === undefined || targetCanvas === undefined) {
      continue;
    }
    const template = createCanvasEdge(sourceCanvas, targetCanvas, {
      id: graphCanvasEdgeId(ref.id),
      type: "default",
      dataType: ref.layer ?? "L0",
      label: ref.predicate ?? ref.label ?? "",
    });
    edges.push({
      ...template,
      extensions: {
        [SAVED_GRAPH_VIEW_EDGE_EXTENSION_KEY]: {
          edgeKey: ref.id,
          layer: ref.layer ?? "L0",
          edgeKind: "doc_link",
          tmsStatus: "VALID",
          ...(ref.sourceId !== undefined ? { sourceId: ref.sourceId } : {}),
          ...(ref.targetId !== undefined ? { targetId: ref.targetId } : {}),
          status: missing.status.status,
          statusReason: missing.status.reason,
        },
      },
    });
  }

  const metadata: CanvasSavedGraphViewMetadata = {
    ...(existingMetadata ?? {}),
    schemaVersion: CANVAS_VAULT_GRAPH_VIEW_SCHEMA_VERSION,
    mode,
    binding: buildBinding(filters, graphQuery),
    layout: {
      engine: SAVED_GRAPH_VIEW_LAYOUT_ENGINE,
      seed: layoutSeed,
      positions: layoutPositions,
    },
    ...(overrides !== undefined ? { overrides } : {}),
    references,
    ...(sourceVaultId !== undefined
      ? { sourceVaultId }
      : existingMetadata?.sourceVaultId !== undefined
        ? { sourceVaultId: existingMetadata.sourceVaultId }
        : {}),
    createdAt: existingMetadata?.createdAt ?? nowIso,
    materializedAt: nowIso,
    generator: SAVED_GRAPH_VIEW_GENERATOR,
  };

  const resources = [...resourcesByKey.values()];
  const baseDocument =
    existingDocument ??
    createEmptyCanvasDocument({
      ...(documentId !== undefined ? { id: documentId } : {}),
      title,
    });
  const extensions: CanvasExtensionBag = {
    ...(baseDocument.extensions ?? {}),
    [CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY]:
      metadata as unknown as CanvasJsonValue,
  };
  const candidate: CanvasDocument = {
    ...baseDocument,
    title:
      title.length > 0
        ? title.slice(0, CANVAS_LIMITS.maxTitleChars)
        : baseDocument.title,
    nodes: allNodes,
    edges,
    layers:
      baseDocument.layers.length > 0
        ? baseDocument.layers
        : createEmptyCanvasDocument().layers,
    resources,
    strokes: baseDocument.strokes,
    extensions,
  };
  const validated = validateCanvasDocument(candidate);
  if (!validated.valid || validated.document === null) {
    throw new Error(
      `Failed to build valid saved graph view canvas: ${validated.errors[0] ?? "validation failed"}`,
    );
  }
  return {
    document: validated.document,
    metadata,
    report: {
      mode,
      nodeCount: renderedNodes.length,
      edgeCount: edges.length,
      clusterCount: renderedClusters.size,
      missingNodeIds: [...reportRefs.missingNodeIds],
      staleNodeIds: [...reportRefs.staleNodeIds],
      missingEdgeIds: [...reportRefs.missingEdgeIds],
      staleEdgeIds: [...reportRefs.staleEdgeIds],
      missingClusterIds: [...reportRefs.missingClusterIds],
      staleClusterIds: [...reportRefs.staleClusterIds],
    },
  };
}

/**
 * Captures a visible Vault Graph subgraph as a validated `.kvcanvas` document
 * in snapshot or linked mode.
 *
 * Snapshot mode copies visible nodes, edges, layout positions, annotations and
 * Vault/evidence references. Linked mode additionally persists query/focus/
 * layer/as-of/layout binding metadata for live rematerialization.
 *
 * @param options Saved view mode, context, capture, bindings and title.
 * @returns Validated Canvas document, metadata and materialization report.
 */
export function createSavedGraphViewDocument(
  options: CreateSavedGraphViewDocumentOptions,
): SavedGraphViewDocumentResult {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const seed = options.layoutSeed ?? 1;
  return buildDocumentFromCapture({
    mode: options.mode,
    title: options.title,
    ...(options.documentId !== undefined
      ? { documentId: options.documentId }
      : {}),
    sourceVaultId: options.sourceVaultId ?? null,
    context: options.context,
    capture: options.capture,
    filters: options.filters,
    ...(options.graphQuery !== undefined
      ? { graphQuery: options.graphQuery }
      : {}),
    layoutSeed: seed,
    ...(options.existingDocument !== undefined
      ? { existingDocument: options.existingDocument }
      : {}),
    ...(options.existingDocument !== undefined
      ? (() => {
          const decoded = decodeCanvasSavedGraphViewMetadata(
            options.existingDocument,
          );
          return decoded.status === "valid"
            ? { existingMetadata: decoded.metadata }
            : {};
        })()
      : {}),
    nowIso,
    reportRefs: {
      missingNodeIds: [],
      staleNodeIds: [],
      missingEdgeIds: [],
      staleEdgeIds: [],
      missingClusterIds: [],
      staleClusterIds: [],
    },
  });
}

function findMatchingCurrentNode(
  ref: CanvasSavedGraphViewReference,
  capture: GraphSavedViewCapture,
  explorerIndex: ExplorerIndex,
): PositionedGraphNode | undefined {
  const byId = capture.nodes.find((node) => String(node.entity.id) === ref.id);
  if (byId !== undefined) {
    return byId;
  }
  if (ref.kind === "evidence") {
    if (ref.evidenceCardId !== undefined && ref.evidenceCardId !== null) {
      return capture.nodes.find(
        (node) => node.targetEvidenceId === ref.evidenceCardId,
      );
    }
    return undefined;
  }
  if (ref.docId !== undefined && ref.docId !== null) {
    const byDocId = capture.nodes.find(
      (node) => node.targetEvidenceId === undefined && node.docId === ref.docId,
    );
    if (byDocId !== undefined) {
      return byDocId;
    }
  }
  if (ref.canonicalPath !== undefined && ref.canonicalPath !== null) {
    const byPath = capture.nodes.find((node) => {
      if (node.targetEvidenceId !== undefined) {
        return false;
      }
      const relative = relativeVaultPath(
        node.canonicalPath,
        inferNodeSourceRef(node, explorerIndex).sourceRefId,
        explorerIndex,
      );
      return relative === ref.canonicalPath;
    });
    if (byPath !== undefined) {
      return byPath;
    }
  }
  return undefined;
}

function evaluateNodeFreshness(options: {
  readonly ref: CanvasSavedGraphViewReference;
  readonly currentNode: PositionedGraphNode;
  readonly context: GraphSavedViewVaultContext;
  readonly explorerIndex: ExplorerIndex;
}): RenderedNodeStatus | undefined {
  const { ref, currentNode, context, explorerIndex } = options;
  const relativePath = relativeVaultPath(
    currentNode.canonicalPath,
    inferNodeSourceRef(currentNode, explorerIndex).sourceRefId,
    explorerIndex,
  );
  const explorerNode =
    currentNode.targetNodeId !== undefined
      ? explorerIndex.byId.get(currentNode.targetNodeId)
      : relativePath !== null
        ? explorerIndex.flat.find(
            (item) =>
              relativeVaultPath(item.path, item.sourceRefId, explorerIndex) ===
              relativePath,
          )
        : undefined;

  if (ref.kind === "evidence") {
    const cardId = ref.evidenceCardId ?? currentNode.targetEvidenceId ?? null;
    if (cardId !== null) {
      const card = context.evidenceCards.find((item) => item.id === cardId);
      if (card === undefined) {
        return { status: "missing", reason: "evidence-missing" };
      }
      if (card.status === "stale" || card.status === "relocated") {
        return {
          status: "stale",
          reason: `evidence-${card.status}`,
        };
      }
      if (
        ref.quoteSha256 !== undefined &&
        ref.quoteSha256 !== null &&
        card.quoteSha256 !== ref.quoteSha256
      ) {
        return { status: "stale", reason: "evidence-quote-changed" };
      }
      const cardPath = relativeVaultPath(
        card.sourcePath,
        undefined,
        explorerIndex,
      );
      const cardExplorer =
        cardPath !== null
          ? explorerIndex.flat.find(
              (item) =>
                relativeVaultPath(
                  item.path,
                  item.sourceRefId,
                  explorerIndex,
                ) === cardPath,
            )
          : undefined;
      if (cardExplorer?.status === "missing") {
        return { status: "missing", reason: "evidence-source-missing" };
      }
      if (
        cardExplorer?.status === "stale" ||
        cardExplorer?.status === "relocated"
      ) {
        return { status: "stale", reason: "evidence-source-stale" };
      }
      return undefined;
    }
  }

  if (explorerNode !== undefined) {
    if (explorerNode.status === "missing") {
      return { status: "missing", reason: "document-missing" };
    }
    if (
      explorerNode.status === "stale" ||
      explorerNode.status === "relocated"
    ) {
      return { status: "stale", reason: `document-${explorerNode.status}` };
    }
  }

  if (
    ref.canonicalPath !== undefined &&
    ref.canonicalPath !== null &&
    relativePath !== null &&
    relativePath !== ref.canonicalPath
  ) {
    return { status: "stale", reason: "document-relocated" };
  }

  if (
    currentNode.docId !== null &&
    ref.docId !== undefined &&
    ref.docId !== null &&
    currentNode.docId !== ref.docId
  ) {
    return { status: "stale", reason: "document-id-changed" };
  }

  const projectionNode = context.projection?.nodes.find(
    (item) =>
      item.id === String(currentNode.entity.id) ||
      (ref.docId !== undefined &&
        ref.docId !== null &&
        item.docId === ref.docId),
  );
  if (projectionNode !== undefined) {
    if (
      projectionNode.docStatus === "missing-pending" ||
      projectionNode.docStatus === "retracted"
    ) {
      return { status: "missing", reason: "projection-document-missing" };
    }
    if (projectionNode.docStatus === "offline") {
      return { status: "stale", reason: "projection-document-offline" };
    }
  }
  return undefined;
}

function evaluateEdgeFreshness(options: {
  readonly ref: CanvasSavedGraphViewReference;
  readonly currentEdge: PositionedGraphEdge;
  readonly nodeStatusById: ReadonlyMap<string, RenderedNodeStatus>;
  readonly aliases: ReadonlyMap<string, string>;
}): RenderedNodeStatus | undefined {
  const { ref, currentEdge, nodeStatusById, aliases } = options;
  const currentSource = aliases.get(ref.sourceId ?? "") ?? currentEdge.sourceId;
  const currentTarget = aliases.get(ref.targetId ?? "") ?? currentEdge.targetId;
  const sourceStatus = nodeStatusById.get(currentSource);
  const targetStatus = nodeStatusById.get(currentTarget);
  if (
    sourceStatus?.status === "missing" ||
    targetStatus?.status === "missing"
  ) {
    return { status: "missing", reason: "edge-endpoint-missing" };
  }
  if (sourceStatus?.status === "stale" || targetStatus?.status === "stale") {
    return { status: "stale", reason: "edge-endpoint-stale" };
  }
  const savedQuote = ref.quoteSha256;
  const currentQuote = currentEdge.evidence?.quoteSha256 ?? null;
  if (
    savedQuote !== undefined &&
    savedQuote !== null &&
    currentQuote !== null &&
    savedQuote !== currentQuote
  ) {
    return { status: "stale", reason: "edge-evidence-quote-changed" };
  }
  return undefined;
}

/**
 * Materializes a linked saved graph view live from the current active Vault
 * Graph while preserving saved metadata, layout pins and overrides.
 *
 * @param options Existing saved document and current Vault context/capture.
 * @returns Refreshed document, metadata and stale/missing diagnostics.
 */
export function materializeLinkedGraphView(options: {
  readonly document: CanvasDocument;
  readonly metadata: CanvasSavedGraphViewMetadata;
  readonly title?: string;
  readonly sourceVaultId?: string | null;
  readonly context: GraphSavedViewVaultContext;
  readonly capture: GraphSavedViewCapture;
  readonly nowIso?: string;
}): SavedGraphViewDocumentResult {
  const {
    document: existingDocument,
    metadata,
    context,
    capture,
    nowIso = new Date().toISOString(),
  } = options;
  const explorerIndex = buildExplorerIndex(context.explorerNodes);
  const savedReferences = metadata.references ?? [];
  const savedNodeRefs = savedReferences.filter(
    (ref) =>
      ref.kind === "document" ||
      ref.kind === "entity" ||
      ref.kind === "evidence",
  );
  const savedEdgeRefs = savedReferences.filter((ref) => ref.kind === "edge");
  const savedClusterRefs = savedReferences.filter(
    (ref) => ref.kind === "cluster",
  );

  const currentNodesById = new Map<string, PositionedGraphNode>();
  for (const node of capture.nodes) {
    currentNodesById.set(String(node.entity.id), node);
  }
  const aliases = new Map<string, string>();
  const nodeStatusById = new Map<string, RenderedNodeStatus>();
  const missingNodeIds: string[] = [];
  const staleNodeIds: string[] = [];
  const placeholderNodes: {
    readonly reference: CanvasSavedGraphViewReference;
    readonly status: RenderedNodeStatus;
  }[] = [];
  const matchedCurrentIds = new Set<string>();

  for (const ref of savedNodeRefs) {
    const currentNode = findMatchingCurrentNode(ref, capture, explorerIndex);
    if (currentNode === undefined) {
      const status: RenderedNodeStatus = {
        status: "missing",
        reason: "saved-reference-missing",
      };
      placeholderNodes.push({ reference: ref, status });
      missingNodeIds.push(ref.id);
      continue;
    }
    const currentId = String(currentNode.entity.id);
    aliases.set(ref.id, currentId);
    matchedCurrentIds.add(currentId);
    const freshness = evaluateNodeFreshness({
      ref,
      currentNode,
      context,
      explorerIndex,
    });
    if (freshness !== undefined) {
      nodeStatusById.set(currentId, freshness);
      if (freshness.status === "missing") {
        missingNodeIds.push(ref.id);
      } else {
        staleNodeIds.push(ref.id);
      }
    }
  }

  for (const node of capture.nodes) {
    const id = String(node.entity.id);
    if (!matchedCurrentIds.has(id)) {
      const relative = relativeVaultPath(
        node.canonicalPath,
        inferNodeSourceRef(node, explorerIndex).sourceRefId,
        explorerIndex,
      );
      const freshness = evaluateNodeFreshness({
        ref: {
          kind:
            node.targetEvidenceId !== undefined ||
            node.entity.type === "Evidence"
              ? "evidence"
              : node.layer === "L0"
                ? "document"
                : "entity",
          id,
          label: node.label,
          ...(relative !== null ? { canonicalPath: relative } : {}),
          docId: node.docId,
          evidenceCardId: node.targetEvidenceId,
        },
        currentNode: node,
        context,
        explorerIndex,
      });
      if (freshness !== undefined) {
        nodeStatusById.set(id, freshness);
      }
    }
  }

  const currentEdgesByKey = new Map<string, PositionedGraphEdge>();
  for (const edge of capture.edges) {
    currentEdgesByKey.set(edge.key, edge);
  }
  const edgeStatuses = new Map<string, RenderedNodeStatus>();
  const missingEdgeIds: string[] = [];
  const staleEdgeIds: string[] = [];
  const missingEdges: {
    readonly reference: CanvasSavedGraphViewReference;
    readonly status: RenderedNodeStatus;
  }[] = [];
  const handledEdgeRefs = new Set<string>();

  for (const ref of savedEdgeRefs) {
    const currentEdge = currentEdgesByKey.get(ref.id);
    if (currentEdge === undefined) {
      const mappedSource =
        ref.sourceId !== undefined
          ? (aliases.get(ref.sourceId) ?? ref.sourceId)
          : "";
      const mappedTarget =
        ref.targetId !== undefined
          ? (aliases.get(ref.targetId) ?? ref.targetId)
          : "";
      const sourceStatus = nodeStatusById.get(mappedSource);
      const targetStatus = nodeStatusById.get(mappedTarget);
      const status: RenderedNodeStatus =
        sourceStatus?.status === "missing" || targetStatus?.status === "missing"
          ? { status: "missing", reason: "edge-endpoint-missing" }
          : { status: "missing", reason: "saved-edge-missing" };
      missingEdges.push({ reference: ref, status });
      missingEdgeIds.push(ref.id);
      continue;
    }
    handledEdgeRefs.add(currentEdge.key);
    const freshness = evaluateEdgeFreshness({
      ref,
      currentEdge,
      nodeStatusById,
      aliases,
    });
    if (freshness !== undefined) {
      edgeStatuses.set(currentEdge.key, freshness);
      if (freshness.status === "missing") {
        missingEdgeIds.push(ref.id);
      } else {
        staleEdgeIds.push(ref.id);
      }
    }
  }
  for (const edge of capture.edges) {
    if (handledEdgeRefs.has(edge.key)) {
      continue;
    }
    const sourceStatus = nodeStatusById.get(edge.sourceId);
    const targetStatus = nodeStatusById.get(edge.targetId);
    if (
      sourceStatus?.status === "missing" ||
      targetStatus?.status === "missing"
    ) {
      edgeStatuses.set(edge.key, {
        status: "stale",
        reason: "edge-endpoint-missing",
      });
      staleEdgeIds.push(edge.key);
    } else if (
      sourceStatus?.status === "stale" ||
      targetStatus?.status === "stale"
    ) {
      edgeStatuses.set(edge.key, {
        status: "stale",
        reason: "edge-endpoint-stale",
      });
      staleEdgeIds.push(edge.key);
    }
  }

  const currentClustersById = new Map<string, PositionedGraphCluster>();
  for (const cluster of capture.clusters) {
    currentClustersById.set(cluster.clusterId, cluster);
  }
  const clusterStatuses = new Map<string, RenderedNodeStatus>();
  const missingClusterIds: string[] = [];
  const staleClusterIds: string[] = [];
  const missingClusters: {
    readonly reference: CanvasSavedGraphViewReference;
    readonly status: RenderedNodeStatus;
  }[] = [];
  for (const ref of savedClusterRefs) {
    const current = currentClustersById.get(ref.id);
    if (current === undefined) {
      missingClusters.push({
        reference: ref,
        status: { status: "missing", reason: "saved-cluster-missing" },
      });
      missingClusterIds.push(ref.id);
      continue;
    }
    const savedMembers = [...(ref.memberNodeIds ?? [])].sort();
    const currentMembers = [...current.memberNodeIds].sort();
    if (
      savedMembers.length !== currentMembers.length ||
      savedMembers.some((id, index) => id !== currentMembers[index])
    ) {
      clusterStatuses.set(ref.id, {
        status: "stale",
        reason: "cluster-members-changed",
      });
      staleClusterIds.push(ref.id);
    }
  }

  const result = buildDocumentFromCapture({
    mode: "linked",
    title: options.title ?? existingDocument.title ?? "Linked Graph View",
    sourceVaultId: options.sourceVaultId ?? metadata.sourceVaultId ?? null,
    context,
    capture,
    filters: {
      layerMode: metadata.binding.layerMode,
      showOrphans: metadata.binding.showOrphans ?? true,
      showTags: metadata.binding.showTags ?? true,
      showInvalidated: metadata.binding.includeInvalidated,
      filterText: metadata.binding.filterText ?? "",
      scopeMode: metadata.binding.scopeMode ?? "global",
      localDepth: metadata.binding.depth,
      focusedEntityId: metadata.binding.focusNodeId,
    },
    layoutSeed: metadata.layout.seed,
    existingDocument,
    existingMetadata: metadata,
    nowIso,
    nodeStatuses: nodeStatusById,
    edgeStatuses,
    clusterStatuses,
    placeholderNodes,
    missingClusters,
    missingEdges,
    reportRefs: {
      missingNodeIds,
      staleNodeIds,
      missingEdgeIds,
      staleEdgeIds,
      missingClusterIds,
      staleClusterIds,
    },
  });

  // buildDocumentFromCapture captures graph nodes/edges from the live capture;
  // placeholder nodes/edges are rendered separately above.
  const metadataAfter = result.metadata;
  const finalNodes = result.document.nodes;
  const finalReport: SavedGraphViewMaterializationReport = {
    ...result.report,
    nodeCount: finalNodes.filter((node) => node.type !== "group").length,
    edgeCount: result.document.edges.length,
    clusterCount: finalNodes.filter((node) => node.type === "group").length,
    missingNodeIds,
    staleNodeIds,
    missingEdgeIds,
    staleEdgeIds,
    missingClusterIds,
    staleClusterIds,
  };
  return {
    document: result.document,
    metadata: metadataAfter,
    report: finalReport,
  };
}

/** Result of running a full linked-view live refresh from Vault context. */
export interface RefreshLinkedGraphViewResult {
  /** Refreshed validated Canvas document. */
  readonly document: CanvasDocument;
  /** Saved metadata with refreshed materialization timestamp. */
  readonly metadata: CanvasSavedGraphViewMetadata;
  /** Stale/missing diagnostics. */
  readonly report: SavedGraphViewMaterializationReport;
}

/**
 * Rebuilds the live Vault Graph projection from saved binding metadata and
 * materializes a linked saved `.kvcanvas` document.
 *
 * @param document Existing validated linked `.kvcanvas` document.
 * @param context Current active Vault Graph data context.
 * @param nowIso Optional deterministic timestamp override.
 * @returns Refreshed document, metadata and diagnostics.
 */
export function refreshLinkedGraphViewDocument(
  document: CanvasDocument,
  context: GraphSavedViewVaultContext,
  nowIso = new Date().toISOString(),
): RefreshLinkedGraphViewResult | null {
  const decoded = decodeCanvasSavedGraphViewMetadata(document);
  if (decoded.status !== "valid" || decoded.metadata.mode !== "linked") {
    return null;
  }
  const metadata = decoded.metadata;
  const binding = metadata.binding;
  const built = buildVaultKnowledgeGraphData({
    locale: context.locale,
    nodes: context.explorerNodes,
    fileGroups: context.fileGroups,
    evidenceCards: context.evidenceCards,
    activeNotePath: context.activeNotePath,
    activeDocumentText: context.activeDocumentText,
    projection: context.projection,
  });
  const runtime = new VaultGraphRuntime({
    built,
    locale: context.locale,
    itemCustomizations: context.itemCustomizations,
    fileGroups: context.fileGroups,
    activeNodeId: context.activeNodeId,
    activeNotePath: context.activeNotePath,
    projection: context.projection,
    graphConfig: resolveGraphCanvasConfig({}),
    seed: metadata.layout.seed,
    prewarmIterations: 24,
    filters: {
      layerMode: binding.layerMode,
      showOrphans: binding.showOrphans ?? true,
      showTags: binding.showTags ?? true,
      showInvalidated: binding.includeInvalidated,
      filterText: binding.filterText ?? "",
      scopeMode: binding.scopeMode ?? "global",
      localDepth: binding.depth,
      focusedEntityId: binding.focusNodeId,
    },
  });
  try {
    const projection = runtime.getProjection();
    const result = materializeLinkedGraphView({
      document,
      metadata,
      sourceVaultId: metadata.sourceVaultId ?? null,
      context,
      capture: {
        nodes: projection.nodes,
        edges: projection.edges,
        clusters: projection.clusters,
      },
      nowIso,
    });
    return {
      document: result.document,
      metadata: result.metadata,
      report: result.report,
    };
  } finally {
    runtime.dispose();
  }
}

/** Returns whether a document contains valid saved graph view metadata. */
export function isSavedGraphViewDocument(document: CanvasDocument): boolean {
  return decodeCanvasSavedGraphViewMetadata(document).status !== "none";
}

/** Returns whether a document is a linked saved graph view. */
export function isLinkedGraphViewDocument(document: CanvasDocument): boolean {
  const decoded = decodeCanvasSavedGraphViewMetadata(document);
  return decoded.status === "valid" && decoded.metadata.mode === "linked";
}

void CANVAS_DEFAULT_LAYER_IDS;
