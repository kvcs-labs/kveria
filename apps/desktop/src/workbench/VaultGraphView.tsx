import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  KnowledgeGraphModel,
  MemoryDataSource,
  pickLabel,
  type KgEntity,
  type KgFact,
  type KgGraphData,
} from "@vectojs/knowledge-graph/model";

export { KnowledgeGraphModel, MemoryDataSource };
import {
  extractVaultLinks,
  getPosixDirname,
  isSafeRasterImageDataUrl,
  isValidHexColor,
  normalizePosixPath,
  type AccentSeedId,
  type LocaleId,
  type VaultFileGroup,
  type VaultItemCustomization,
} from "@kveria/core";
import { EmojiAvatarPicker } from "./EmojiAvatarPicker.tsx";
import { getWorkbenchTranslations } from "./i18n.ts";
import {
  IconCheck,
  IconChevronDown,
  IconClose,
  IconCrosshair,
  IconExternalWindow,
  IconFileText,
  IconNetwork,
  IconPin,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconSplitHorizontal,
  IconSplitVertical,
  IconTag,
  IconZoomIn,
  IconZoomOut,
} from "./Icons.tsx";
import type {
  EvidenceCard,
  GraphCommitSummary,
  GraphLayerMode,
  GraphProjectionCluster,
  GraphProjectionEdgeKind,
  GraphProjectionEvidence,
  GraphProjectionLayer,
  GraphProjectionNode,
  GraphProjectionQuery,
  GraphProjectionSnapshot,
  GraphProjectionTmsStatus,
  GraphProvenanceTarget,
  VaultExplorerNode,
} from "./types.ts";

/** Props accepted by `VaultGraphView`. */
export interface VaultGraphViewProps {
  readonly locale: LocaleId;
  readonly nodes: readonly VaultExplorerNode[];
  readonly fileGroups: readonly VaultFileGroup[];
  readonly itemCustomizations: Readonly<Record<string, VaultItemCustomization>>;
  readonly evidenceCards: readonly EvidenceCard[];
  readonly activeNotePath: string | null;
  readonly activeDocumentText: string;
  readonly activeNodeId: string | null;
  readonly onSelectNode: (
    nodeId: string,
    options?: { readonly openInNewTab?: boolean },
  ) => void;
  readonly onSelectEvidenceCard?: (cardId: string) => void;
  readonly onSplitNodeRight?: (nodeId: string) => void;
  readonly onSplitNodeDown?: (nodeId: string) => void;
  readonly onPopOutNode?: (nodeId: string) => void;
  readonly onUpdateItemCustomization?: (
    itemPath: string,
    next: VaultItemCustomization | null,
  ) => void;
  readonly onToggleGroupMembership?: (
    groupId: string,
    itemPath: string,
  ) => void;
  readonly projection?: GraphProjectionSnapshot | null;
  readonly commits?: readonly GraphCommitSummary[];
  readonly projectionLoading?: boolean;
  readonly projectionError?: string | null;
  readonly graphQuery?: Partial<GraphProjectionQuery>;
  readonly onProjectionQueryChange?: (
    patch: Partial<GraphProjectionQuery>,
  ) => void;
  readonly onJumpToProvenance?: (
    target: GraphProvenanceTarget,
    options?: { readonly openInNewTab?: boolean },
  ) => void;
}

/** Zoom-level Level of Detail tier governing node & edge label visibility. */
export type GraphLabelLodTier = "low" | "medium" | "high";

/** Positioned 2D node produced by `computeDeterministic2dGraphLayout` and 2D physics. */
export interface PositionedGraphNode {
  readonly entity: KgEntity;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly layer: GraphProjectionLayer;
  readonly mediaKind?: string | null;
  readonly targetNodeId?: string;
  readonly targetEvidenceId?: string;
  readonly itemPath?: string;
  readonly canonicalPath?: string | null;
  readonly docId?: string | null;
  readonly scopeId?: string | null;
  readonly commitId?: string | null;
  readonly tint: AccentSeedId | "default";
}

/** Positioned 2D edge produced by `computeDeterministic2dGraphLayout` and 2D physics. */
export interface PositionedGraphEdge {
  readonly key: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly predicate: string;
  readonly layer: GraphProjectionLayer;
  readonly edgeKind: GraphProjectionEdgeKind | "tagged";
  readonly tmsStatus: GraphProjectionTmsStatus;
  readonly commitId: string | null;
  readonly docId: string | null;
  readonly canonicalPath: string | null;
  readonly evidence: GraphProjectionEvidence | null;
}

/** Positioned 2D cluster hull rendered behind nodes without creating folder nodes. */
export interface PositionedGraphCluster {
  readonly clusterId: string;
  readonly kind: "folder" | "file_group";
  readonly label: string;
  readonly colorToken: AccentSeedId | null;
  readonly memberNodeIds: readonly string[];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
}

/** Semantic edge metadata preserved alongside `@vectojs/knowledge-graph` facts. */
export interface GraphEdgeSemanticMeta {
  readonly layer: GraphProjectionLayer;
  readonly edgeKind: GraphProjectionEdgeKind | "tagged";
  readonly tmsStatus: GraphProjectionTmsStatus;
  readonly commitId: string | null;
  readonly docId: string | null;
  readonly canonicalPath: string | null;
  readonly evidence: GraphProjectionEvidence | null;
}

/** Semantic node metadata preserved alongside `@vectojs/knowledge-graph` entities. */
export interface GraphNodeSemanticMeta {
  readonly layer: GraphProjectionLayer;
  readonly mediaKind: string | null;
  readonly canonicalPath: string | null;
  readonly docId: string | null;
  readonly scopeId: string | null;
  readonly commitId: string | null;
  readonly clusterColorToken: AccentSeedId | null;
}

/** Output returned by `buildVaultKnowledgeGraphData`. */
export interface BuiltVaultKnowledgeGraph {
  readonly graphData: KgGraphData;
  readonly clusters: readonly GraphProjectionCluster[];
  readonly explorerNodeIdByEntityId: ReadonlyMap<string, string>;
  readonly evidenceCardIdByEntityId: ReadonlyMap<string, string>;
  readonly pathByEntityId: ReadonlyMap<string, string>;
  readonly nodeMetaByEntityId: ReadonlyMap<string, GraphNodeSemanticMeta>;
  readonly edgeMetaByFactIndex: readonly GraphEdgeSemanticMeta[];
}

interface NodeCoordinates {
  x: number;
  y: number;
  vx: number;
  vy: number;
  pinned: boolean;
}

interface ContextMenuState {
  readonly entityId: string;
  readonly clientX: number;
  readonly clientY: number;
}

interface SelectedProvenanceState {
  readonly kind: "node" | "edge";
  readonly title: string;
  readonly subtitle: string;
  readonly tmsStatus: GraphProjectionTmsStatus | null;
  readonly target: GraphProvenanceTarget;
}

const DEFAULT_CANVAS_WIDTH = 760;
const DEFAULT_CANVAS_HEIGHT = 480;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4.0;
const LABEL_LOD_LOW_THRESHOLD = 0.6;
const LABEL_LOD_HIGH_THRESHOLD = 1.15;
const DRAG_ACTIVATION_PX = 4;
const TAG_EXTRACT_RE = /(?:^|\s)#([a-zA-Z0-9_-]{2,32})\b/g;

/**
 * Resolves the zoom-level Label Level-of-Detail (LOD) tier for the 2D graph.
 *
 * Complexity: Time `O(1)`, Space `O(1)`.
 *
 * @param zoom Current zoom factor (`0.25` to `4.0`).
 * @returns `"low"` (`< 0.6`), `"medium"` (`0.6..1.14`), or `"high"` (`>= 1.15`).
 */
export function computeLabelLodTier(zoom: number): GraphLabelLodTier {
  if (zoom < LABEL_LOD_LOW_THRESHOLD) {
    return "low";
  }
  if (zoom < LABEL_LOD_HIGH_THRESHOLD) {
    return "medium";
  }
  return "high";
}

const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME_SUFFIX_RE =
  /^[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

/**
 * Checks whether an `as-of` timestamp string is empty, a valid `YYYY-MM-DD`
 * calendar date, or a complete ISO-8601 date+time string suitable for IPC dispatch.
 *
 * Rejects incomplete user keystrokes (e.g. `"2026-12-10T"` or `"2026-12-10T12:"`)
 * so typing in the `As-of` input does not trigger premature `INVALID_PAYLOAD` errors.
 *
 * @param raw Raw timestamp input string.
 * @returns `true` if empty or a valid complete date/timestamp.
 */
export function isValidCompleteAsOfTimestamp(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return true;
  }
  if (trimmed.length < 10 || trimmed.length > 64) {
    return false;
  }
  const datePart = trimmed.slice(0, 10);
  if (!ISO_DATE_PREFIX_RE.test(datePart)) {
    return false;
  }
  const year = Number(datePart.slice(0, 4));
  const month = Number(datePart.slice(5, 7));
  const day = Number(datePart.slice(8, 10));
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const maxDays = [
    31,
    isLeap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  const monthMax = maxDays[month - 1] ?? 0;
  if (year === 0 || month < 1 || month > 12 || day < 1 || day > monthMax) {
    return false;
  }
  if (trimmed.length === 10) {
    return true;
  }
  const suffix = trimmed.slice(10);
  if (!ISO_TIME_SUFFIX_RE.test(suffix)) {
    return false;
  }
  return !Number.isNaN(Date.parse(trimmed));
}

function flattenExplorerNodes(
  nodes: readonly VaultExplorerNode[],
): readonly VaultExplorerNode[] {
  const out: VaultExplorerNode[] = [];
  const walk = (list: readonly VaultExplorerNode[]): void => {
    for (const item of list) {
      out.push(item);
      if (item.children !== undefined && item.children.length > 0) {
        walk(item.children);
      }
    }
  };
  walk(nodes);
  return out;
}

function extractInlineTags(text: string): readonly string[] {
  const tags = new Set<string>();
  TAG_EXTRACT_RE.lastIndex = 0;
  let match = TAG_EXTRACT_RE.exec(text);
  while (match !== null) {
    const tag = match[1];
    if (tag !== undefined && tag.length >= 2) {
      tags.add(tag.toLowerCase());
    }
    if (tags.size >= 12) {
      break;
    }
    match = TAG_EXTRACT_RE.exec(text);
  }
  return Array.from(tags);
}

function stripMarkdownExt(rawPath: string): string {
  const lower = rawPath.toLowerCase();
  if (lower.endsWith(".markdown")) {
    return rawPath.slice(0, -".markdown".length);
  }
  if (lower.endsWith(".md")) {
    return rawPath.slice(0, -".md".length);
  }
  return rawPath;
}

function buildExplorerLookup(nodes: readonly VaultExplorerNode[]): {
  readonly leaves: readonly VaultExplorerNode[];
  readonly byId: ReadonlyMap<string, VaultExplorerNode>;
  readonly byPath: ReadonlyMap<string, VaultExplorerNode>;
  readonly byLowerPath: ReadonlyMap<string, VaultExplorerNode>;
  readonly byLowerNoExt: ReadonlyMap<string, VaultExplorerNode>;
  readonly byBasename: ReadonlyMap<string, VaultExplorerNode>;
  readonly byBasenameNoExt: ReadonlyMap<string, VaultExplorerNode>;
  readonly folderNameById: ReadonlyMap<string, string>;
} {
  const flat = flattenExplorerNodes(nodes);
  const leaves: VaultExplorerNode[] = [];
  const byId = new Map<string, VaultExplorerNode>();
  const byPath = new Map<string, VaultExplorerNode>();
  const byLowerPath = new Map<string, VaultExplorerNode>();
  const byLowerNoExt = new Map<string, VaultExplorerNode>();
  const byBasename = new Map<string, VaultExplorerNode>();
  const byBasenameNoExt = new Map<string, VaultExplorerNode>();
  const folderNameById = new Map<string, string>();

  for (const item of flat) {
    byId.set(item.id, item);
    if (item.kind === "folder") {
      folderNameById.set(item.id, item.name);
      continue;
    }
    leaves.push(item);
    byPath.set(item.path, item);
    const norm = normalizePosixPath(item.path).toLowerCase();
    byLowerPath.set(norm, item);
    byLowerNoExt.set(stripMarkdownExt(norm), item);
    const base = norm.split("/").pop() ?? norm;
    if (!byBasename.has(base)) {
      byBasename.set(base, item);
    }
    const baseNoExt = stripMarkdownExt(base);
    if (!byBasenameNoExt.has(baseNoExt)) {
      byBasenameNoExt.set(baseNoExt, item);
    }
  }

  return {
    leaves,
    byId,
    byPath,
    byLowerPath,
    byLowerNoExt,
    byBasename,
    byBasenameNoExt,
    folderNameById,
  };
}

function resolveExplorerNodeForProjection(
  projNode: GraphProjectionNode,
  lookup: ReturnType<typeof buildExplorerLookup>,
): VaultExplorerNode | undefined {
  if (projNode.kind !== "document") {
    return undefined;
  }
  const sourceRefId =
    typeof projNode.metadata.sourceRefId === "string"
      ? projNode.metadata.sourceRefId
      : null;
  if (sourceRefId !== null && projNode.canonicalPath !== null) {
    const compositeId = `node:${sourceRefId}:${projNode.canonicalPath}`;
    const byComposite = lookup.byId.get(compositeId);
    if (byComposite !== undefined) {
      return byComposite;
    }
  }
  if (projNode.canonicalPath !== null) {
    const normCanonical = normalizePosixPath(
      projNode.canonicalPath,
    ).toLowerCase();
    const direct = lookup.byLowerPath.get(normCanonical);
    if (direct !== undefined) {
      return direct;
    }
    const suffix = `/${normCanonical}`;
    for (const leaf of lookup.leaves) {
      const leafNorm = normalizePosixPath(leaf.path).toLowerCase();
      if (
        (sourceRefId === null || leaf.sourceRefId === sourceRefId) &&
        (leafNorm === normCanonical || leafNorm.endsWith(suffix))
      ) {
        return leaf;
      }
    }
    const base = normCanonical.split("/").pop() ?? normCanonical;
    const baseMatch = lookup.byBasename.get(base);
    if (baseMatch !== undefined) {
      return baseMatch;
    }
  }
  return undefined;
}

function matchFileGroupMember(
  memberPath: string,
  fullPath: string | null | undefined,
  canonicalPath: string | null | undefined,
): boolean {
  const normMember = normalizePosixPath(memberPath).toLowerCase();
  if (fullPath !== undefined && fullPath !== null) {
    const normFull = normalizePosixPath(fullPath).toLowerCase();
    if (normMember === normFull || normFull.endsWith(`/${normMember}`)) {
      return true;
    }
  }
  if (canonicalPath !== undefined && canonicalPath !== null) {
    const normCanon = normalizePosixPath(canonicalPath).toLowerCase();
    if (normMember === normCanon || normMember.endsWith(`/${normCanon}`)) {
      return true;
    }
  }
  return false;
}

function buildGraphFromProjectionSnapshot(options: {
  readonly locale: LocaleId;
  readonly nodes: readonly VaultExplorerNode[];
  readonly fileGroups: readonly VaultFileGroup[];
  readonly projection: GraphProjectionSnapshot;
}): BuiltVaultKnowledgeGraph {
  const { locale, nodes, fileGroups, projection } = options;
  const lookup = buildExplorerLookup(nodes);

  const entities: KgEntity[] = [];
  const facts: KgFact[] = [];
  const explorerNodeIdByEntityId = new Map<string, string>();
  const evidenceCardIdByEntityId = new Map<string, string>();
  const pathByEntityId = new Map<string, string>();
  const nodeMetaByEntityId = new Map<string, GraphNodeSemanticMeta>();
  const edgeMetaByFactIndex: GraphEdgeSemanticMeta[] = [];
  const docPathByDocId = new Map<string, string>();

  const clusterMembers = new Map<string, Set<string>>();
  const clusterMeta = new Map<
    string,
    {
      readonly kind: "folder" | "file_group";
      readonly label: string;
      readonly colorToken: AccentSeedId | null;
    }
  >();

  for (const cluster of projection.clusters) {
    clusterMeta.set(cluster.clusterId, {
      kind: cluster.kind,
      label: cluster.label,
      colorToken: cluster.colorToken,
    });
    clusterMembers.set(cluster.clusterId, new Set(cluster.memberNodeIds));
  }

  for (const projNode of projection.nodes) {
    const explorerMatch = resolveExplorerNodeForProjection(projNode, lookup);
    const resolvedPath = explorerMatch?.path ?? projNode.canonicalPath;
    if (projNode.kind === "document") {
      if (projNode.docId !== null && resolvedPath !== null) {
        docPathByDocId.set(projNode.docId, resolvedPath);
      }
      if (explorerMatch !== undefined) {
        explorerNodeIdByEntityId.set(projNode.id, explorerMatch.id);
        pathByEntityId.set(projNode.id, explorerMatch.path);
      } else if (resolvedPath !== null) {
        pathByEntityId.set(projNode.id, resolvedPath);
      }
    }

    let groupTint: AccentSeedId | null = null;
    if (projNode.kind === "document") {
      for (const grp of fileGroups) {
        if (
          matchFileGroupMember(
            grp.memberPaths.find((mp) =>
              matchFileGroupMember(mp, resolvedPath, projNode.canonicalPath),
            ) ?? "",
            resolvedPath,
            projNode.canonicalPath,
          )
        ) {
          const clusterId = `group:${grp.id}`;
          if (!clusterMeta.has(clusterId)) {
            clusterMeta.set(clusterId, {
              kind: "file_group",
              label:
                grp.iconEmoji !== undefined
                  ? `${grp.iconEmoji} ${grp.name}`
                  : grp.name,
              colorToken: grp.colorToken,
            });
          }
          let members = clusterMembers.get(clusterId);
          if (members === undefined) {
            members = new Set<string>();
            clusterMembers.set(clusterId, members);
          }
          members.add(projNode.id);
          if (groupTint === null) {
            groupTint = grp.colorToken;
          }
        }
      }
    }

    if (groupTint === null) {
      for (const cid of projNode.clusterIds) {
        const meta = clusterMeta.get(cid);
        if (meta?.colorToken !== null && meta?.colorToken !== undefined) {
          groupTint = meta.colorToken;
          break;
        }
      }
    }

    const kgType =
      projNode.kind === "document"
        ? projNode.mediaKind !== null && projNode.mediaKind !== "text"
          ? "Media"
          : "Note"
        : (projNode.entityType ?? "Entity");

    entities.push({
      id: projNode.id,
      type: kgType,
      labels: { [locale]: projNode.label, "": projNode.label },
      ...(projNode.docId !== null ? { source: projNode.docId } : {}),
    });

    nodeMetaByEntityId.set(projNode.id, {
      layer: projNode.layer,
      mediaKind: projNode.mediaKind,
      canonicalPath: resolvedPath,
      docId: projNode.docId,
      scopeId: projNode.scopeId,
      commitId: projNode.commitId,
      clusterColorToken: groupTint,
    });
  }

  for (const edge of projection.edges) {
    const resolvedDocPath =
      edge.docId !== null ? (docPathByDocId.get(edge.docId) ?? null) : null;
    facts.push({
      source: edge.sourceId,
      target: edge.targetId,
      predicate: edge.predicate,
      ...(edge.docId !== null ? { provenance: edge.docId } : {}),
    });
    edgeMetaByFactIndex.push({
      layer: edge.layer,
      edgeKind: edge.kind,
      tmsStatus: edge.tmsStatus,
      commitId: edge.commitId,
      docId: edge.docId,
      canonicalPath: resolvedDocPath,
      evidence: edge.evidence,
    });
  }

  const clusters: GraphProjectionCluster[] = [];
  for (const [clusterId, members] of [...clusterMembers.entries()].sort(
    ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
  )) {
    if (members.size === 0) {
      continue;
    }
    const meta = clusterMeta.get(clusterId);
    clusters.push({
      clusterId,
      kind:
        meta?.kind ??
        (clusterId.startsWith("group:") ? "file_group" : "folder"),
      label:
        meta?.label ?? clusterId.replace(/^group:/, "").replace(/^folder:/, ""),
      colorToken: meta?.colorToken ?? null,
      memberNodeIds: [...members].sort(),
    });
  }

  return {
    graphData: { entities, facts },
    clusters,
    explorerNodeIdByEntityId,
    evidenceCardIdByEntityId,
    pathByEntityId,
    nodeMetaByEntityId,
    edgeMetaByFactIndex,
  };
}

function resolveDocLinkTargetExplorerNode(
  rawTarget: string,
  sourcePath: string,
  lookup: ReturnType<typeof buildExplorerLookup>,
): VaultExplorerNode | undefined {
  const cleanTarget = rawTarget.replace(/\\/g, "/").trim();
  if (cleanTarget.length === 0) {
    return undefined;
  }
  const sourceDir = getPosixDirname(normalizePosixPath(sourcePath));
  const candidateRel =
    cleanTarget.startsWith("./") || cleanTarget.startsWith("../")
      ? normalizePosixPath(
          sourceDir.length === 0 ? cleanTarget : `${sourceDir}/${cleanTarget}`,
        )
      : normalizePosixPath(cleanTarget);

  const lowerCandidate = candidateRel.toLowerCase();
  const exact =
    lookup.byLowerPath.get(lowerCandidate) ??
    lookup.byLowerNoExt.get(stripMarkdownExt(lowerCandidate));
  if (exact !== undefined) {
    return exact;
  }

  if (sourceDir.length > 0 && !cleanTarget.includes("/")) {
    const sibling = normalizePosixPath(
      `${sourceDir}/${cleanTarget}`,
    ).toLowerCase();
    const siblingMatch =
      lookup.byLowerPath.get(sibling) ??
      lookup.byLowerNoExt.get(stripMarkdownExt(sibling));
    if (siblingMatch !== undefined) {
      return siblingMatch;
    }
  }

  const baseLower = lowerCandidate.split("/").pop() ?? lowerCandidate;
  return (
    lookup.byBasename.get(baseLower) ??
    lookup.byBasenameNoExt.get(stripMarkdownExt(baseLower))
  );
}

/**
 * Materializes a `@vectojs/knowledge-graph/model`-compatible `KgGraphData`
 * structure from Vault documents, `extractVaultLinks` L0 links, inline `#tags`,
 * and QCCE `EvidenceCard` citations—with **zero fake OS folder nodes**.
 * Folders and `VaultFileGroup`s are represented strictly as cluster hull metadata.
 *
 * When a backend `projection` (`GraphProjectionSnapshot` from `kveria:graph:project`)
 * is provided, materializes the authoritative L0+L1 projection directly.
 *
 * Complexity: Time `O(N + G + E)` where `N` is nodes, `G` is group memberships,
 * and `E` is links/evidence cards; Space `O(N + G + E)`.
 *
 * @param options Vault explorer nodes, groups, evidence cards, active note buffer, and optional IPC projection.
 * @returns `KgGraphData`, cluster hulls, and lookup/semantic metadata maps.
 */
export function buildVaultKnowledgeGraphData(options: {
  readonly locale: LocaleId;
  readonly nodes: readonly VaultExplorerNode[];
  readonly fileGroups: readonly VaultFileGroup[];
  readonly evidenceCards: readonly EvidenceCard[];
  readonly activeNotePath: string | null;
  readonly activeDocumentText: string;
  readonly projection?: GraphProjectionSnapshot | null;
}): BuiltVaultKnowledgeGraph {
  const {
    locale,
    nodes,
    fileGroups,
    evidenceCards,
    activeNotePath,
    activeDocumentText,
    projection,
  } = options;

  if (projection !== undefined && projection !== null) {
    return buildGraphFromProjectionSnapshot({
      locale,
      nodes,
      fileGroups,
      projection,
    });
  }

  const lookup = buildExplorerLookup(nodes);
  const entities: KgEntity[] = [];
  const facts: KgFact[] = [];
  const entityIds = new Set<string>();
  const explorerNodeIdByEntityId = new Map<string, string>();
  const evidenceCardIdByEntityId = new Map<string, string>();
  const pathByEntityId = new Map<string, string>();
  const entityIdByPath = new Map<string, string>();
  const entityIdByExplorerId = new Map<string, string>();
  const nodeMetaByEntityId = new Map<string, GraphNodeSemanticMeta>();
  const edgeMetaByFactIndex: GraphEdgeSemanticMeta[] = [];

  const clusterMembers = new Map<string, Set<string>>();
  const clusterMeta = new Map<
    string,
    {
      readonly kind: "folder" | "file_group";
      readonly label: string;
      readonly colorToken: AccentSeedId | null;
    }
  >();

  // Zero fake OS folder nodes: only document/media leaves become L0 graph nodes.
  for (const node of lookup.leaves) {
    const entityId = `item:${node.id}`;
    if (entityIds.has(entityId)) {
      continue;
    }
    entityIds.add(entityId);
    entityIdByExplorerId.set(node.id, entityId);
    entityIdByPath.set(node.path, entityId);
    pathByEntityId.set(entityId, node.path);
    explorerNodeIdByEntityId.set(entityId, node.id);

    if (node.parentId !== null) {
      const folderClusterId = `folder:${node.parentId}`;
      const folderLabel =
        lookup.folderNameById.get(node.parentId) ??
        (getPosixDirname(normalizePosixPath(node.path)).split("/").pop() ||
          node.parentId);
      if (!clusterMeta.has(folderClusterId)) {
        clusterMeta.set(folderClusterId, {
          kind: "folder",
          label: folderLabel,
          colorToken: null,
        });
      }
      let members = clusterMembers.get(folderClusterId);
      if (members === undefined) {
        members = new Set<string>();
        clusterMembers.set(folderClusterId, members);
      }
      members.add(entityId);
    }

    const entityType = node.kind === "media" ? "Media" : "Note";
    entities.push({
      id: entityId,
      type: entityType,
      labels: { [locale]: node.name, "": node.name },
      source: node.sourceRefId,
    });

    nodeMetaByEntityId.set(entityId, {
      layer: "L0",
      mediaKind: node.kind === "media" ? "other" : "text",
      canonicalPath: node.path,
      docId: node.id,
      scopeId: null,
      commitId: null,
      clusterColorToken: null,
    });
  }

  for (const group of fileGroups) {
    const clusterId = `group:${group.id}`;
    const label =
      group.iconEmoji !== undefined
        ? `${group.iconEmoji} ${group.name}`
        : group.name;
    clusterMeta.set(clusterId, {
      kind: "file_group",
      label,
      colorToken: group.colorToken,
    });
    const members = new Set<string>();
    for (const memberPath of group.memberPaths) {
      const targetEntityId = entityIdByPath.get(memberPath);
      if (targetEntityId !== undefined) {
        members.add(targetEntityId);
        const existingMeta = nodeMetaByEntityId.get(targetEntityId);
        if (
          existingMeta !== undefined &&
          existingMeta.clusterColorToken === null
        ) {
          nodeMetaByEntityId.set(targetEntityId, {
            ...existingMeta,
            clusterColorToken: group.colorToken,
          });
        }
      }
    }
    if (members.size > 0) {
      clusterMembers.set(clusterId, members);
    }
  }

  const emittedDocLinks = new Set<string>();
  for (const node of lookup.leaves) {
    if (node.kind !== "note") {
      continue;
    }
    const text =
      node.path === activeNotePath
        ? activeDocumentText
        : (node.documentText ?? "");
    if (text.length === 0) {
      continue;
    }
    const sourceEntityId = entityIdByExplorerId.get(node.id);
    if (sourceEntityId === undefined) {
      continue;
    }

    for (const link of extractVaultLinks(text)) {
      const targetNode = resolveDocLinkTargetExplorerNode(
        link.rawTarget,
        node.path,
        lookup,
      );
      if (targetNode === undefined || targetNode.id === node.id) {
        continue;
      }
      const targetEntityId = entityIdByExplorerId.get(targetNode.id);
      if (targetEntityId === undefined) {
        continue;
      }
      const dedupeKey = `${sourceEntityId}->${targetEntityId}`;
      if (emittedDocLinks.has(dedupeKey)) {
        continue;
      }
      emittedDocLinks.add(dedupeKey);
      facts.push({
        source: sourceEntityId,
        target: targetEntityId,
        predicate: "links_to",
      });
      edgeMetaByFactIndex.push({
        layer: "L0",
        edgeKind: "doc_link",
        tmsStatus: "VALID",
        commitId: null,
        docId: node.id,
        canonicalPath: node.path,
        evidence: null,
      });
    }

    for (const tag of extractInlineTags(text)) {
      const tagEntityId = `tag:${tag}`;
      if (!entityIds.has(tagEntityId)) {
        entityIds.add(tagEntityId);
        entities.push({
          id: tagEntityId,
          type: "Tag",
          labels: { [locale]: `#${tag}`, "": `#${tag}` },
        });
        nodeMetaByEntityId.set(tagEntityId, {
          layer: "L0",
          mediaKind: null,
          canonicalPath: null,
          docId: null,
          scopeId: null,
          commitId: null,
          clusterColorToken: null,
        });
      }
      facts.push({
        source: sourceEntityId,
        target: tagEntityId,
        predicate: "tagged",
      });
      edgeMetaByFactIndex.push({
        layer: "L0",
        edgeKind: "tagged",
        tmsStatus: "VALID",
        commitId: null,
        docId: node.id,
        canonicalPath: node.path,
        evidence: null,
      });
    }
  }

  for (const card of evidenceCards) {
    const cardEntityId = `evidence:${card.id}`;
    if (!entityIds.has(cardEntityId)) {
      entityIds.add(cardEntityId);
      evidenceCardIdByEntityId.set(cardEntityId, card.id);
      entities.push({
        id: cardEntityId,
        type: "Evidence",
        labels: { [locale]: card.title, "": card.title },
        confidence: card.status === "grounded" ? 1 : 0.6,
        source: card.sourceId,
      });
      nodeMetaByEntityId.set(cardEntityId, {
        layer: "L1",
        mediaKind: null,
        canonicalPath: card.sourcePath,
        docId: card.sourceId,
        scopeId: null,
        commitId: null,
        clusterColorToken: null,
      });
    }
    const targetEntityId = entityIdByPath.get(card.sourcePath);
    if (targetEntityId !== undefined) {
      const tmsStatus: GraphProjectionTmsStatus =
        card.status === "stale" ? "NEEDS_REVIEW" : "VALID";
      facts.push({
        source: cardEntityId,
        target: targetEntityId,
        predicate: "cites",
      });
      edgeMetaByFactIndex.push({
        layer: "L1",
        edgeKind: "citation",
        tmsStatus,
        commitId: null,
        docId: card.sourceId,
        canonicalPath: card.sourcePath,
        evidence: {
          docId: card.k5Span?.docId ?? card.sourceId,
          blockId: card.k5Span?.blockId ?? null,
          charStart: card.k5Span?.charStart ?? null,
          charEnd: card.k5Span?.charEnd ?? null,
          quote: card.quote,
          quoteSha256: card.quoteSha256,
        },
      });
    }
  }

  const clusters: GraphProjectionCluster[] = [];
  for (const [clusterId, members] of [...clusterMembers.entries()].sort(
    ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
  )) {
    if (members.size === 0) {
      continue;
    }
    const meta = clusterMeta.get(clusterId);
    clusters.push({
      clusterId,
      kind: meta?.kind ?? "folder",
      label: meta?.label ?? clusterId,
      colorToken: meta?.colorToken ?? null,
      memberNodeIds: [...members].sort(),
    });
  }

  return {
    graphData: { entities, facts },
    clusters,
    explorerNodeIdByEntityId,
    evidenceCardIdByEntityId,
    pathByEntityId,
    nodeMetaByEntityId,
    edgeMetaByFactIndex,
  };
}

/**
 * Computes a deterministic, force-relaxed 2D layout for SVG rendering across
 * SSR and interactive browser viewports, including padded cluster hull bounds
 * for folders and `VaultFileGroup`s without creating folder nodes.
 *
 * Complexity: Time `O(K * (V^2 + E))` with bounded iteration count `K`,
 * Space `O(V + E + C)`.
 *
 * @param options Graph entities/facts, viewport bounds, customization maps, lookup tables, and cluster definitions.
 * @returns Positioned 2D graph nodes, connecting edges, and cluster hulls.
 */
export function computeDeterministic2dGraphLayout(options: {
  readonly entities: readonly KgEntity[];
  readonly facts: readonly KgFact[];
  readonly locale: LocaleId;
  readonly width: number;
  readonly height: number;
  readonly explorerNodeIdByEntityId: ReadonlyMap<string, string>;
  readonly evidenceCardIdByEntityId: ReadonlyMap<string, string>;
  readonly pathByEntityId: ReadonlyMap<string, string>;
  readonly itemCustomizations: Readonly<Record<string, VaultItemCustomization>>;
  readonly fileGroups: readonly VaultFileGroup[];
  readonly clusters?: readonly GraphProjectionCluster[];
  readonly nodeMetaByEntityId?: ReadonlyMap<string, GraphNodeSemanticMeta>;
  readonly edgeMetaByFactIndex?: readonly GraphEdgeSemanticMeta[];
}): {
  readonly positionedNodes: readonly PositionedGraphNode[];
  readonly positionedEdges: readonly PositionedGraphEdge[];
  readonly positionedClusters: readonly PositionedGraphCluster[];
} {
  const {
    entities,
    facts,
    locale,
    width,
    height,
    explorerNodeIdByEntityId,
    evidenceCardIdByEntityId,
    pathByEntityId,
    itemCustomizations,
    fileGroups,
    clusters = [],
    nodeMetaByEntityId,
    edgeMetaByFactIndex,
  } = options;

  const cx = width / 2;
  const cy = height / 2;
  const groupTintByPath = new Map<string, AccentSeedId>();
  for (const grp of fileGroups) {
    for (const memberPath of grp.memberPaths) {
      if (!groupTintByPath.has(memberPath)) {
        groupTintByPath.set(memberPath, grp.colorToken);
      }
    }
  }

  const count = entities.length;
  const posById = new Map<string, { x: number; y: number }>();

  for (let i = 0; i < count; i += 1) {
    const entity = entities[i]!;
    const entityId = String(entity.id);
    const meta = nodeMetaByEntityId?.get(entityId);
    const angle = count === 1 ? 0 : (i / count) * Math.PI * 2 - Math.PI / 2;
    const ringScale =
      entity.type === "Tag" ||
      entity.type === "Evidence" ||
      meta?.layer === "L1"
        ? 0.39
        : 0.29;
    const rx = count === 1 ? 0 : Math.min(width, height) * ringScale;
    posById.set(entityId, {
      x: cx + Math.cos(angle) * rx,
      y: cy + Math.sin(angle) * rx,
    });
  }

  // Deterministic bounded 2D force-directed relaxation for readable cluster separation.
  if (count > 1 && count <= 220) {
    const linkDist = Math.max(72, Math.min(width, height) * 0.22);
    const repulsion = 2300;
    const iterations = 26;
    const velById = new Map<string, { vx: number; vy: number }>();
    for (const entity of entities) {
      velById.set(String(entity.id), { vx: 0, vy: 0 });
    }

    for (let step = 0; step < iterations; step += 1) {
      const decay = 1 - step / iterations;
      for (let i = 0; i < count; i += 1) {
        const idA = String(entities[i]!.id);
        const posA = posById.get(idA)!;
        const velA = velById.get(idA)!;
        for (let j = i + 1; j < count; j += 1) {
          const idB = String(entities[j]!.id);
          const posB = posById.get(idB)!;
          const velB = velById.get(idB)!;
          const dx = posA.x - posB.x;
          const dy = posA.y - posB.y;
          const distSq = Math.max(64, dx * dx + dy * dy);
          const dist = Math.sqrt(distSq);
          const force = (repulsion / distSq) * decay;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          velA.vx += fx;
          velA.vy += fy;
          velB.vx -= fx;
          velB.vy -= fy;
        }
      }

      for (const fact of facts) {
        const posA = posById.get(String(fact.source));
        const posB = posById.get(String(fact.target));
        const velA = velById.get(String(fact.source));
        const velB = velById.get(String(fact.target));
        if (
          posA === undefined ||
          posB === undefined ||
          velA === undefined ||
          velB === undefined
        ) {
          continue;
        }
        const dx = posB.x - posA.x;
        const dy = posB.y - posA.y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const stretch = (dist - linkDist) * 0.045 * decay;
        const fx = (dx / dist) * stretch;
        const fy = (dy / dist) * stretch;
        velA.vx += fx;
        velA.vy += fy;
        velB.vx -= fx;
        velB.vy -= fy;
      }

      // Subtle cohesion toward cluster centroids so groups & folders form clean visual hulls.
      for (const cluster of clusters) {
        if (cluster.memberNodeIds.length < 2) {
          continue;
        }
        let sumX = 0;
        let sumY = 0;
        let n = 0;
        for (const memberId of cluster.memberNodeIds) {
          const pos = posById.get(memberId);
          if (pos !== undefined) {
            sumX += pos.x;
            sumY += pos.y;
            n += 1;
          }
        }
        if (n < 2) {
          continue;
        }
        const mCx = sumX / n;
        const mCy = sumY / n;
        for (const memberId of cluster.memberNodeIds) {
          const pos = posById.get(memberId);
          const vel = velById.get(memberId);
          if (pos !== undefined && vel !== undefined) {
            vel.vx += (mCx - pos.x) * 0.03 * decay;
            vel.vy += (mCy - pos.y) * 0.03 * decay;
          }
        }
      }

      for (const entity of entities) {
        const id = String(entity.id);
        const pos = posById.get(id)!;
        const vel = velById.get(id)!;
        vel.vx = (vel.vx + (cx - pos.x) * 0.024) * 0.72;
        vel.vy = (vel.vy + (cy - pos.y) * 0.024) * 0.72;
        pos.x = Math.max(40, Math.min(width - 40, pos.x + vel.vx));
        pos.y = Math.max(40, Math.min(height - 48, pos.y + vel.vy));
      }
    }
  }

  const positionedNodes: PositionedGraphNode[] = [];
  for (const entity of entities) {
    const entityKey = String(entity.id);
    const pos = posById.get(entityKey) ?? { x: cx, y: cy };
    const x = Math.round(pos.x * 10) / 10;
    const y = Math.round(pos.y * 10) / 10;
    const meta = nodeMetaByEntityId?.get(entityKey);

    const itemPath = pathByEntityId.get(entityKey);
    const customTint =
      itemPath !== undefined
        ? itemCustomizations[itemPath]?.colorToken
        : undefined;
    const groupTint =
      meta?.clusterColorToken ??
      (itemPath !== undefined ? groupTintByPath.get(itemPath) : undefined);

    const layer: GraphProjectionLayer =
      meta?.layer ?? (entity.type === "Evidence" ? "L1" : "L0");

    const tint: AccentSeedId | "default" =
      customTint ??
      groupTint ??
      (entity.type === "Evidence"
        ? "emerald"
        : entity.type === "Tag"
          ? "amber"
          : layer === "L1"
            ? "indigo"
            : "default");

    const radius = layer === "L1" ? 11 : 13;

    positionedNodes.push({
      entity,
      label: pickLabel(entity.labels, locale),
      x,
      y,
      radius,
      layer,
      mediaKind: meta?.mediaKind ?? null,
      targetNodeId: explorerNodeIdByEntityId.get(entityKey),
      targetEvidenceId: evidenceCardIdByEntityId.get(entityKey),
      ...(itemPath !== undefined ? { itemPath } : {}),
      canonicalPath: meta?.canonicalPath ?? itemPath ?? null,
      docId: meta?.docId ?? null,
      scopeId: meta?.scopeId ?? null,
      commitId: meta?.commitId ?? null,
      tint,
    });
  }

  const positionedEdges: PositionedGraphEdge[] = [];
  for (let i = 0; i < facts.length; i += 1) {
    const fact = facts[i]!;
    const sourceId = String(fact.source);
    const targetId = String(fact.target);
    const from = posById.get(sourceId);
    const to = posById.get(targetId);
    if (from === undefined || to === undefined) {
      continue;
    }
    const meta = edgeMetaByFactIndex?.[i];
    const layer: GraphProjectionLayer =
      meta?.layer ?? (fact.predicate === "cites" ? "L1" : "L0");
    const edgeKind: GraphProjectionEdgeKind | "tagged" =
      meta?.edgeKind ??
      (fact.predicate === "tagged"
        ? "tagged"
        : fact.predicate === "cites" || fact.predicate === "grounded_in"
          ? "citation"
          : layer === "L1"
            ? "assertion"
            : "doc_link");
    positionedEdges.push({
      key: `${sourceId}->${targetId}:${fact.predicate}:${i}`,
      sourceId,
      targetId,
      x1: Math.round(from.x * 10) / 10,
      y1: Math.round(from.y * 10) / 10,
      x2: Math.round(to.x * 10) / 10,
      y2: Math.round(to.y * 10) / 10,
      predicate: fact.predicate,
      layer,
      edgeKind,
      tmsStatus: meta?.tmsStatus ?? "VALID",
      commitId: meta?.commitId ?? null,
      docId: meta?.docId ?? null,
      canonicalPath: meta?.canonicalPath ?? null,
      evidence: meta?.evidence ?? null,
    });
  }

  const positionedClusters: PositionedGraphCluster[] = [];
  for (const cluster of clusters) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let sumX = 0;
    let sumY = 0;
    let memberCount = 0;
    for (const memberId of cluster.memberNodeIds) {
      const p = posById.get(memberId);
      if (p === undefined) {
        continue;
      }
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
      sumX += p.x;
      sumY += p.y;
      memberCount += 1;
    }
    if (memberCount === 0) {
      continue;
    }
    const pad = 28;
    const x = Math.round((minX - pad) * 10) / 10;
    const y = Math.round((minY - pad) * 10) / 10;
    const w = Math.round((maxX - minX + pad * 2) * 10) / 10;
    const h = Math.round((maxY - minY + pad * 2) * 10) / 10;
    positionedClusters.push({
      ...cluster,
      x,
      y,
      width: Math.max(56, w),
      height: Math.max(56, h),
      cx: Math.round((sumX / memberCount) * 10) / 10,
      cy: Math.round((sumY / memberCount) * 10) / 10,
    });
  }

  return { positionedNodes, positionedEdges, positionedClusters };
}

function clampZoom(value: number): number {
  return Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value)) * 100) / 100;
}

function computeLocalNeighborhoodIds(
  centerId: string,
  hops: number,
  edges: readonly PositionedGraphEdge[],
): Set<string> {
  const adj = new Map<string, string[]>();
  for (const edge of edges) {
    let fromList = adj.get(edge.sourceId);
    if (fromList === undefined) {
      fromList = [];
      adj.set(edge.sourceId, fromList);
    }
    fromList.push(edge.targetId);
    let toList = adj.get(edge.targetId);
    if (toList === undefined) {
      toList = [];
      adj.set(edge.targetId, toList);
    }
    toList.push(edge.sourceId);
  }

  const visited = new Set<string>([centerId]);
  const queue: Array<{ readonly id: string; readonly depth: number }> = [
    { id: centerId, depth: 0 },
  ];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= hops) {
      continue;
    }
    for (const neighbor of adj.get(current.id) ?? []) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push({ id: neighbor, depth: current.depth + 1 });
      }
    }
  }
  return visited;
}

function resolveCoverageLabel(
  projection: GraphProjectionSnapshot | null | undefined,
  t: ReturnType<typeof getWorkbenchTranslations>,
): string {
  if (projection === undefined || projection === null) {
    return t.graphCoverageL0Only;
  }
  switch (projection.coverage) {
    case "L1_COMPLETE":
      return t.graphCoverageL1Complete;
    case "L1_PARTIAL":
      return t.graphCoverageL1Partial;
    case "L0_ONLY":
    default:
      return t.graphCoverageL0Only;
  }
}

/**
 * Full-page & split-capable **2D-Only** Interactive Vault Knowledge Graph
 * powered by `@vectojs/knowledge-graph/model` (`MemoryDataSource` +
 * `KnowledgeGraphModel`) and bounded 2D force-directed physics.
 *
 * Features layered L0 (`$0` documents & `[[wikilink]]` / Markdown links) +
 * toggleable L1 (KVCS entities & assertions), folder & `VaultFileGroup` cluster
 * hulls without fake OS folder nodes, honest Doyle TMS edge rendering
 * (`VALID` solid, `NEEDS_REVIEW` amber dashed, hidden `INVALIDATED` behind
 * opt-in audit toggle), Global vs N-hop Local graph toggle, zoom-level label
 * LOD, clickable node/edge provenance jumps, and progressive-disclosure `As-of`
 * commit/time travel.
 *
 * @param props Vault items, groups, evidence cards, optional IPC projection, and callbacks.
 * @returns Accessible 2D Knowledge Graph panel.
 */
export function VaultGraphView({
  locale,
  nodes,
  fileGroups,
  itemCustomizations,
  evidenceCards,
  activeNotePath,
  activeDocumentText,
  activeNodeId,
  onSelectNode,
  onSelectEvidenceCard,
  onSplitNodeRight,
  onSplitNodeDown,
  onPopOutNode,
  onUpdateItemCustomization,
  onToggleGroupMembership,
  projection = null,
  commits = [],
  projectionLoading = false,
  projectionError = null,
  graphQuery,
  onProjectionQueryChange,
  onJumpToProvenance,
}: VaultGraphViewProps) {
  const t = getWorkbenchTranslations(locale);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [filterText, setFilterText] = useState("");
  const [showOrphans, setShowOrphans] = useState(true);
  const [showTags, setShowTags] = useState(true);
  const [layerMode, setLayerMode] = useState<GraphLayerMode>(
    graphQuery?.layerMode ?? "l0_l1",
  );
  const [showInvalidated, setShowInvalidated] = useState(
    graphQuery?.includeInvalidated ?? false,
  );
  const [scopeMode, setScopeMode] = useState<"global" | "local">(
    graphQuery?.focusNodeId ? "local" : "global",
  );
  const [localDepth, setLocalDepth] = useState<number>(graphQuery?.depth ?? 2);
  const [asOfOpen, setAsOfOpen] = useState(false);
  const [asOfCommitInput, setAsOfCommitInput] = useState<string>(
    graphQuery?.asOfCommitSeq !== undefined
      ? String(graphQuery.asOfCommitSeq)
      : "",
  );
  const [asOfTimestampInput, setAsOfTimestampInput] = useState<string>(
    graphQuery?.asOfTimestamp ?? "",
  );
  const [asOfHorizonInput, setAsOfHorizonInput] = useState<string>(
    graphQuery?.horizon !== undefined && graphQuery.horizon !== null
      ? String(graphQuery.horizon)
      : "",
  );

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ readonly x: number; readonly y: number }>({
    x: 0,
    y: 0,
  });
  const [layoutSeed, setLayoutSeed] = useState(0);
  const [focusedEntityId, setFocusedEntityId] = useState<string | null>(
    graphQuery?.focusNodeId ?? null,
  );
  const [hoveredEntityId, setHoveredEntityId] = useState<string | null>(null);
  const [selectedProvenance, setSelectedProvenance] =
    useState<SelectedProvenanceState | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [customizePath, setCustomizePath] = useState<string | null>(null);
  const [addToGroupSubmenuOpen, setAddToGroupSubmenuOpen] = useState(false);

  const [coordsById, setCoordsById] = useState<
    Readonly<Record<string, NodeCoordinates>>
  >({});

  const [modelStats, setModelStats] = useState<{
    readonly entities: number;
    readonly facts: number;
  } | null>(null);

  useEffect(() => {
    if (graphQuery?.layerMode !== undefined) {
      setLayerMode(graphQuery.layerMode);
    }
    if (graphQuery?.includeInvalidated !== undefined) {
      setShowInvalidated(graphQuery.includeInvalidated);
    }
    if (graphQuery?.depth !== undefined) {
      setLocalDepth(graphQuery.depth);
    }
    if (graphQuery?.focusNodeId !== undefined) {
      setFocusedEntityId(graphQuery.focusNodeId);
      setScopeMode(graphQuery.focusNodeId !== null ? "local" : "global");
    }
  }, [
    graphQuery?.layerMode,
    graphQuery?.includeInvalidated,
    graphQuery?.depth,
    graphQuery?.focusNodeId,
  ]);

  const dragStateRef = useRef<
    | {
        readonly mode: "node";
        readonly entityId: string;
        readonly pointerId: number;
        readonly startClientX: number;
        readonly startClientY: number;
        readonly origX: number;
        readonly origY: number;
        moved: boolean;
      }
    | {
        readonly mode: "pan";
        readonly pointerId: number;
        readonly startClientX: number;
        readonly startClientY: number;
        readonly origPanX: number;
        readonly origPanY: number;
      }
    | null
  >(null);

  const built = useMemo(
    () =>
      buildVaultKnowledgeGraphData({
        locale,
        nodes,
        fileGroups,
        evidenceCards,
        activeNotePath,
        activeDocumentText,
        projection,
      }),
    [
      locale,
      nodes,
      fileGroups,
      evidenceCards,
      activeNotePath,
      activeDocumentText,
      projection,
    ],
  );

  const kgModel = useMemo(() => {
    const source = new MemoryDataSource(built.graphData);
    return new KnowledgeGraphModel({ source, lang: locale });
  }, [built.graphData, locale]);

  useEffect(() => {
    let active = true;
    const seedIds = built.graphData.entities.slice(0, 24).map((e) => e.id);
    if (seedIds.length === 0) {
      setModelStats({ entities: 0, facts: 0 });
      return () => {
        kgModel.dispose();
      };
    }
    void kgModel.bootstrap(seedIds, true).then(() => {
      if (active) {
        setModelStats({
          entities: kgModel.entityCount,
          facts: kgModel.factCount,
        });
      }
    });
    return () => {
      active = false;
      kgModel.dispose();
    };
  }, [kgModel, built.graphData.entities]);

  const baseLayout = useMemo(
    () =>
      computeDeterministic2dGraphLayout({
        entities: built.graphData.entities,
        facts: built.graphData.facts,
        locale,
        width: DEFAULT_CANVAS_WIDTH,
        height: DEFAULT_CANVAS_HEIGHT,
        explorerNodeIdByEntityId: built.explorerNodeIdByEntityId,
        evidenceCardIdByEntityId: built.evidenceCardIdByEntityId,
        pathByEntityId: built.pathByEntityId,
        itemCustomizations,
        fileGroups,
        clusters: built.clusters,
        nodeMetaByEntityId: built.nodeMetaByEntityId,
        edgeMetaByFactIndex: built.edgeMetaByFactIndex,
      }),
    [built, locale, itemCustomizations, fileGroups],
  );

  useEffect(() => {
    setCoordsById((prev) => {
      const next: Record<string, NodeCoordinates> = {};
      for (const node of baseLayout.positionedNodes) {
        const id = String(node.entity.id);
        const existing = prev[id];
        if (existing !== undefined && (existing.pinned || layoutSeed === 0)) {
          next[id] = existing;
        } else {
          next[id] = {
            x: node.x,
            y: node.y,
            vx: 0,
            vy: 0,
            pinned: false,
          };
        }
      }
      return next;
    });
  }, [baseLayout, layoutSeed]);

  useEffect(() => {
    if (contextMenu === null && selectedProvenance === null && !asOfOpen) {
      return;
    }
    if (typeof window === "undefined") {
      return;
    }
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === "Escape") {
        setContextMenu(null);
        setAddToGroupSubmenuOpen(false);
        setSelectedProvenance(null);
        setAsOfOpen(false);
      }
    };
    const onDown = (event: globalThis.MouseEvent): void => {
      const target = event.target as HTMLElement | null;
      if (
        contextMenu !== null &&
        target?.closest('[data-testid="kveria-graph-context-menu"]') === null
      ) {
        setContextMenu(null);
        setAddToGroupSubmenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [contextMenu, selectedProvenance, asOfOpen]);

  const layerFilteredEdges = useMemo(
    () =>
      baseLayout.positionedEdges.filter((edge) => {
        if (layerMode === "l0_only" && edge.layer !== "L0") {
          return false;
        }
        if (layerMode === "l1_only" && edge.layer !== "L1") {
          return false;
        }
        if (edge.tmsStatus === "INVALIDATED" && !showInvalidated) {
          return false;
        }
        return true;
      }),
    [baseLayout.positionedEdges, layerMode, showInvalidated],
  );

  const hiddenInvalidatedCount = useMemo(() => {
    if (projection !== null && projection !== undefined) {
      return showInvalidated ? 0 : projection.counts.hiddenInvalidatedCount;
    }
    if (showInvalidated) {
      return 0;
    }
    let count = 0;
    for (const edge of baseLayout.positionedEdges) {
      if (edge.tmsStatus === "INVALIDATED") {
        count += 1;
      }
    }
    return count;
  }, [projection, showInvalidated, baseLayout.positionedEdges]);

  const degreeCountById = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of layerFilteredEdges) {
      counts.set(edge.sourceId, (counts.get(edge.sourceId) ?? 0) + 1);
      counts.set(edge.targetId, (counts.get(edge.targetId) ?? 0) + 1);
    }
    return counts;
  }, [layerFilteredEdges]);

  const neighborIdsByEntity = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const edge of layerFilteredEdges) {
      let sSet = map.get(edge.sourceId);
      if (sSet === undefined) {
        sSet = new Set<string>();
        map.set(edge.sourceId, sSet);
      }
      sSet.add(edge.targetId);
      let tSet = map.get(edge.targetId);
      if (tSet === undefined) {
        tSet = new Set<string>();
        map.set(edge.targetId, tSet);
      }
      tSet.add(edge.sourceId);
    }
    return map;
  }, [layerFilteredEdges]);

  const resolvedLocalCenterId = useMemo(() => {
    if (focusedEntityId !== null) {
      return focusedEntityId;
    }
    if (scopeMode !== "local") {
      return null;
    }
    if (activeNodeId !== null) {
      const byTarget = baseLayout.positionedNodes.find(
        (n) => n.targetNodeId === activeNodeId,
      );
      if (byTarget !== undefined) {
        return String(byTarget.entity.id);
      }
    }
    if (activeNotePath !== null) {
      const byPath = baseLayout.positionedNodes.find(
        (n) =>
          n.itemPath === activeNotePath || n.canonicalPath === activeNotePath,
      );
      if (byPath !== undefined) {
        return String(byPath.entity.id);
      }
    }
    const firstNode = baseLayout.positionedNodes[0];
    return firstNode !== undefined ? String(firstNode.entity.id) : null;
  }, [
    focusedEntityId,
    scopeMode,
    activeNodeId,
    activeNotePath,
    baseLayout.positionedNodes,
  ]);

  const localVisibleIds = useMemo(() => {
    if (resolvedLocalCenterId === null) {
      return null;
    }
    return computeLocalNeighborhoodIds(
      resolvedLocalCenterId,
      scopeMode === "local" ? localDepth : 1,
      layerFilteredEdges,
    );
  }, [resolvedLocalCenterId, scopeMode, localDepth, layerFilteredEdges]);

  const visibleNodes = useMemo(() => {
    const needle = filterText.trim().toLowerCase();
    return baseLayout.positionedNodes
      .filter((node) => {
        const id = String(node.entity.id);
        if (layerMode === "l0_only" && node.layer !== "L0") {
          return false;
        }
        if (layerMode === "l1_only" && node.layer !== "L1") {
          return false;
        }
        if (!showTags && node.entity.type === "Tag") {
          return false;
        }
        if (!showOrphans && (degreeCountById.get(id) ?? 0) === 0) {
          return false;
        }
        if (
          needle.length > 0 &&
          !node.label.toLowerCase().includes(needle) &&
          !node.entity.type.toLowerCase().includes(needle)
        ) {
          return false;
        }
        if (localVisibleIds !== null && !localVisibleIds.has(id)) {
          return false;
        }
        return true;
      })
      .map((node) => {
        const live = coordsById[String(node.entity.id)];
        return live !== undefined
          ? { ...node, x: live.x, y: live.y, pinned: live.pinned }
          : { ...node, pinned: false };
      });
  }, [
    baseLayout.positionedNodes,
    coordsById,
    degreeCountById,
    filterText,
    layerMode,
    localVisibleIds,
    showOrphans,
    showTags,
  ]);

  const visiblePosById = useMemo(() => {
    const map = new Map<string, { readonly x: number; readonly y: number }>();
    for (const node of visibleNodes) {
      map.set(String(node.entity.id), { x: node.x, y: node.y });
    }
    return map;
  }, [visibleNodes]);

  const visibleEdges = useMemo(
    () =>
      layerFilteredEdges.filter(
        (edge) =>
          visiblePosById.has(edge.sourceId) &&
          visiblePosById.has(edge.targetId),
      ),
    [layerFilteredEdges, visiblePosById],
  );

  const visibleClusters = useMemo(() => {
    const hulls: PositionedGraphCluster[] = [];
    for (const cluster of baseLayout.positionedClusters) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let sumX = 0;
      let sumY = 0;
      let n = 0;
      for (const memberId of cluster.memberNodeIds) {
        const pos = visiblePosById.get(memberId);
        if (pos === undefined) {
          continue;
        }
        minX = Math.min(minX, pos.x);
        minY = Math.min(minY, pos.y);
        maxX = Math.max(maxX, pos.x);
        maxY = Math.max(maxY, pos.y);
        sumX += pos.x;
        sumY += pos.y;
        n += 1;
      }
      if (n === 0) {
        continue;
      }
      const pad = 28;
      hulls.push({
        ...cluster,
        x: Math.round((minX - pad) * 10) / 10,
        y: Math.round((minY - pad) * 10) / 10,
        width: Math.max(56, Math.round((maxX - minX + pad * 2) * 10) / 10),
        height: Math.max(56, Math.round((maxY - minY + pad * 2) * 10) / 10),
        cx: Math.round((sumX / n) * 10) / 10,
        cy: Math.round((sumY / n) * 10) / 10,
      });
    }
    return hulls;
  }, [baseLayout.positionedClusters, visiblePosById]);

  const lodTier = computeLabelLodTier(zoom);

  const entityCount =
    projection !== null && projection !== undefined
      ? visibleNodes.length
      : (modelStats?.entities ?? visibleNodes.length);
  const factCount = visibleEdges.length;
  const statsLabel = t.graphStatsFormat
    .replace("{nodes}", String(entityCount))
    .replace("{edges}", String(factCount));
  const coverageLabel = resolveCoverageLabel(projection, t);

  const emitQueryChange = (patch: Partial<GraphProjectionQuery>): void => {
    onProjectionQueryChange?.(patch);
  };

  const handleLayerModeChange = (nextMode: GraphLayerMode): void => {
    setLayerMode(nextMode);
    emitQueryChange({ layerMode: nextMode });
  };

  const handleToggleInvalidated = (): void => {
    const next = !showInvalidated;
    setShowInvalidated(next);
    emitQueryChange({ includeInvalidated: next });
  };

  const handleScopeChange = (nextScope: "global" | "local"): void => {
    setScopeMode(nextScope);
    if (nextScope === "global") {
      setFocusedEntityId(null);
      emitQueryChange({ focusNodeId: null });
    } else {
      const targetCenter =
        focusedEntityId ??
        resolvedLocalCenterId ??
        (baseLayout.positionedNodes[0] !== undefined
          ? String(baseLayout.positionedNodes[0].entity.id)
          : null);
      setFocusedEntityId(targetCenter);
      emitQueryChange({ focusNodeId: targetCenter, depth: localDepth });
    }
  };

  const handleDepthChange = (nextDepth: number): void => {
    setLocalDepth(nextDepth);
    if (scopeMode === "local" || focusedEntityId !== null) {
      emitQueryChange({
        focusNodeId: focusedEntityId ?? resolvedLocalCenterId,
        depth: nextDepth,
      });
    }
  };

  const applyAsOfFilters = (
    commitStr: string,
    tsStr: string,
    horizonStr: string,
  ): void => {
    const trimmedCommit = commitStr.trim();
    const parsedCommit =
      trimmedCommit.length > 0 && /^\d+$/.test(trimmedCommit)
        ? Number(trimmedCommit)
        : undefined;
    const trimmedTs = tsStr.trim();
    const validTimestamp =
      trimmedTs.length > 0 && isValidCompleteAsOfTimestamp(trimmedTs)
        ? trimmedTs
        : undefined;
    const parsedHorizon =
      horizonStr.trim().length > 0 && /^\d+$/.test(horizonStr.trim())
        ? Number(horizonStr.trim())
        : null;
    emitQueryChange({
      asOfCommitSeq: parsedCommit,
      asOfTimestamp: validTimestamp,
      horizon: parsedHorizon,
    });
  };

  const resetAsOfFilters = (): void => {
    setAsOfCommitInput("");
    setAsOfTimestampInput("");
    setAsOfHorizonInput("");
    emitQueryChange({
      asOfCommitSeq: undefined,
      asOfTimestamp: undefined,
      horizon: null,
    });
  };

  const jumpToTargetProvenance = (
    target: GraphProvenanceTarget,
    openInNewTab = false,
  ): void => {
    if (onJumpToProvenance !== undefined) {
      onJumpToProvenance(target, { openInNewTab });
      return;
    }
    if (target.canonicalPath !== null) {
      const matching = flattenExplorerNodes(nodes).find(
        (item) =>
          item.kind !== "folder" &&
          (item.path === target.canonicalPath ||
            item.path.endsWith(`/${target.canonicalPath}`)),
      );
      if (matching !== undefined) {
        onSelectNode(matching.id, { openInNewTab });
      }
    }
  };

  const activateGraphNode = (
    node: PositionedGraphNode,
    openInNewTab = false,
  ): void => {
    if (node.targetNodeId !== undefined) {
      onSelectNode(node.targetNodeId, { openInNewTab });
      return;
    }
    if (node.targetEvidenceId !== undefined) {
      onSelectEvidenceCard?.(node.targetEvidenceId);
      return;
    }
    setSelectedProvenance({
      kind: "node",
      title: node.label,
      subtitle: `${node.entity.type} · ${node.layer}`,
      tmsStatus: null,
      target: {
        label: node.label,
        docId: node.docId ?? null,
        canonicalPath: node.canonicalPath ?? null,
        evidence: null,
        commitId: node.commitId ?? null,
      },
    });
  };

  const activateGraphEdge = (edge: PositionedGraphEdge): void => {
    const sourceNode = visibleNodes.find(
      (n) => String(n.entity.id) === edge.sourceId,
    );
    const targetNode = visibleNodes.find(
      (n) => String(n.entity.id) === edge.targetId,
    );
    const title = `${sourceNode?.label ?? edge.sourceId} —[${edge.predicate}]→ ${targetNode?.label ?? edge.targetId}`;
    setSelectedProvenance({
      kind: "edge",
      title,
      subtitle: `${edge.layer} · ${edge.edgeKind}`,
      tmsStatus: edge.tmsStatus,
      target: {
        label: title,
        docId: edge.docId,
        canonicalPath: edge.canonicalPath,
        evidence: edge.evidence,
        commitId: edge.commitId,
        tmsStatus: edge.tmsStatus,
        predicate: edge.predicate,
      },
    });
  };

  const handleFitView = (): void => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleReheat = (): void => {
    setCoordsById({});
    setLayoutSeed((prev) => prev + 1);
    handleFitView();
  };

  const handleSvgWheel = (event: ReactWheelEvent<SVGSVGElement>): void => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 0.89;
    setZoom((prev) => clampZoom(prev * factor));
  };

  const handleBackgroundPointerDown = (
    event: ReactPointerEvent<SVGSVGElement>,
  ): void => {
    if (event.button !== 0) {
      return;
    }
    if (
      (event.target as Element).closest("[data-graph-node-id]") !== null ||
      (event.target as Element).closest("[data-graph-edge-key]") !== null
    ) {
      return;
    }
    setContextMenu(null);
    setAddToGroupSubmenuOpen(false);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic events may lack pointer capture.
    }
    dragStateRef.current = {
      mode: "pan",
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
    };
  };

  const handleNodePointerDown = (
    event: ReactPointerEvent<SVGGElement>,
    node: PositionedGraphNode,
  ): void => {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();
    setContextMenu(null);
    setAddToGroupSubmenuOpen(false);
    const id = String(node.entity.id);
    try {
      svgRef.current?.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic events may lack pointer capture.
    }
    dragStateRef.current = {
      mode: "node",
      entityId: id,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      origX: node.x,
      origY: node.y,
      moved: false,
    };
  };

  const handleSvgPointerMove = (
    event: ReactPointerEvent<SVGSVGElement>,
  ): void => {
    const drag = dragStateRef.current;
    if (drag === null) {
      return;
    }
    const dx = event.clientX - drag.startClientX;
    const dy = event.clientY - drag.startClientY;
    if (drag.mode === "pan") {
      setPan({
        x: drag.origPanX + dx / zoom,
        y: drag.origPanY + dy / zoom,
      });
      return;
    }
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_ACTIVATION_PX) {
      return;
    }
    drag.moved = true;
    const nextX = Math.round((drag.origX + dx / zoom) * 10) / 10;
    const nextY = Math.round((drag.origY + dy / zoom) * 10) / 10;
    setCoordsById((prev) => ({
      ...prev,
      [drag.entityId]: {
        x: nextX,
        y: nextY,
        vx: 0,
        vy: 0,
        pinned: true,
      },
    }));
  };

  const handleSvgPointerUp = (
    event: ReactPointerEvent<SVGSVGElement>,
  ): void => {
    const drag = dragStateRef.current;
    if (drag === null) {
      return;
    }
    dragStateRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(drag.pointerId)) {
        event.currentTarget.releasePointerCapture(drag.pointerId);
      }
    } catch {
      // Ignore synthetic capture failures.
    }
    if (drag.mode === "node" && !drag.moved) {
      const target = visibleNodes.find(
        (n) => String(n.entity.id) === drag.entityId,
      );
      if (target !== undefined) {
        activateGraphNode(target, event.ctrlKey || event.metaKey);
      }
    }
  };

  const handleNodeContextMenu = (
    event: ReactMouseEvent<SVGGElement>,
    entityId: string,
  ): void => {
    event.preventDefault();
    event.stopPropagation();
    setAddToGroupSubmenuOpen(false);
    setContextMenu({
      entityId,
      clientX: Math.max(12, event.clientX),
      clientY: Math.max(12, event.clientY),
    });
  };

  const handleNodeKeyDown = (
    event: ReactKeyboardEvent<SVGGElement>,
    node: PositionedGraphNode,
  ): void => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      activateGraphNode(node, event.ctrlKey || event.metaKey);
    } else if (
      event.key === "ContextMenu" ||
      (event.shiftKey && event.key === "F10")
    ) {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      setContextMenu({
        entityId: String(node.entity.id),
        clientX: Math.round(rect.left + rect.width / 2),
        clientY: Math.round(rect.bottom + 4),
      });
    }
  };

  const handleSvgKeyDown = (event: ReactKeyboardEvent<SVGSVGElement>): void => {
    if (
      event.key.toLowerCase() === "f" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      handleFitView();
    }
  };

  const contextNode =
    contextMenu !== null
      ? (visibleNodes.find(
          (item) => String(item.entity.id) === contextMenu.entityId,
        ) ?? null)
      : null;

  const customizeCurrent =
    customizePath !== null ? itemCustomizations[customizePath] : undefined;

  const viewTransform = `translate(${DEFAULT_CANVAS_WIDTH / 2}, ${DEFAULT_CANVAS_HEIGHT / 2}) scale(${zoom}) translate(${pan.x - DEFAULT_CANVAS_WIDTH / 2}, ${pan.y - DEFAULT_CANVAS_HEIGHT / 2})`;

  const hoverNeighbors =
    hoveredEntityId !== null
      ? (neighborIdsByEntity.get(hoveredEntityId) ?? new Set<string>())
      : null;

  const asOfSummary =
    asOfCommitInput.trim().length > 0
      ? `#${asOfCommitInput.trim()}`
      : asOfTimestampInput.trim().length > 0
        ? asOfTimestampInput.trim()
        : asOfHorizonInput.trim().length > 0
          ? `H:${asOfHorizonInput.trim()}`
          : t.graphAsOfHead;

  const hasAsOfActive =
    asOfCommitInput.trim().length > 0 ||
    asOfTimestampInput.trim().length > 0 ||
    asOfHorizonInput.trim().length > 0;

  return (
    <div
      data-testid="kveria-vault-graph-view"
      aria-label={t.graphRegionLabel}
      className="flex h-full min-h-80 flex-1 flex-col overflow-hidden text-xs"
    >
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative flex items-center">
            <span
              className="pointer-events-none absolute left-2"
              style={{ color: "var(--text-muted)" }}
            >
              <IconSearch size={12} />
            </span>
            <input
              type="search"
              data-testid="kveria-graph-filter-input"
              aria-label={t.graphFilterPlaceholder}
              value={filterText}
              onChange={(event) => setFilterText(event.target.value)}
              placeholder={t.graphFilterPlaceholder}
              className="min-h-7 w-40 rounded-lg border pl-7 pr-2 py-1 text-xs"
              style={{
                backgroundColor: "var(--surface-elevated)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          </div>

          <div
            role="group"
            aria-label={t.graphLayerGroupLabel}
            className="inline-flex items-center rounded-lg border p-0.5"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <button
              type="button"
              data-testid="kveria-graph-layer-l0"
              aria-pressed={layerMode === "l0_only"}
              onClick={() => handleLayerModeChange("l0_only")}
              className="kveria-pill-chip text-[11px] font-medium"
              data-active={layerMode === "l0_only" ? "true" : "false"}
            >
              {t.graphLayerL0}
            </button>
            <button
              type="button"
              data-testid="kveria-graph-layer-l1"
              aria-pressed={layerMode === "l1_only"}
              onClick={() => handleLayerModeChange("l1_only")}
              className="kveria-pill-chip text-[11px] font-medium"
              data-active={layerMode === "l1_only" ? "true" : "false"}
            >
              {t.graphLayerL1}
            </button>
            <button
              type="button"
              data-testid="kveria-graph-layer-both"
              aria-pressed={layerMode === "l0_l1"}
              onClick={() => handleLayerModeChange("l0_l1")}
              className="kveria-pill-chip text-[11px] font-medium"
              data-active={layerMode === "l0_l1" ? "true" : "false"}
            >
              {t.graphLayerBoth}
            </button>
          </div>

          <div
            role="group"
            aria-label={t.graphScopeGlobal}
            className="inline-flex items-center rounded-lg border p-0.5"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <button
              type="button"
              data-testid="kveria-graph-scope-global"
              aria-pressed={scopeMode === "global"}
              onClick={() => handleScopeChange("global")}
              className="kveria-pill-chip text-[11px] font-medium"
              data-active={scopeMode === "global" ? "true" : "false"}
            >
              {t.graphScopeGlobal}
            </button>
            <button
              type="button"
              data-testid="kveria-graph-scope-local"
              aria-pressed={scopeMode === "local"}
              onClick={() => handleScopeChange("local")}
              className="kveria-pill-chip text-[11px] font-medium"
              data-active={scopeMode === "local" ? "true" : "false"}
            >
              {t.graphScopeLocal}
            </button>
            {scopeMode === "local" && (
              <div className="ml-1 flex items-center gap-0.5 pr-1">
                {[1, 2, 3].map((hops) => (
                  <button
                    key={hops}
                    type="button"
                    data-testid={`kveria-graph-depth-${hops}`}
                    aria-pressed={localDepth === hops}
                    onClick={() => handleDepthChange(hops)}
                    className="kveria-pill-chip px-1.5 text-[10px] font-semibold"
                    data-active={localDepth === hops ? "true" : "false"}
                  >
                    {t.graphDepthFormat.replace("{hops}", String(hops))}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="kveria-graph-toggle-orphans"
            aria-pressed={showOrphans}
            onClick={() => setShowOrphans((prev) => !prev)}
            className="kveria-pill-chip text-[11px] font-medium"
            data-active={showOrphans ? "true" : "false"}
          >
            {t.graphShowOrphans}
          </button>

          <button
            type="button"
            data-testid="kveria-graph-toggle-tags"
            aria-pressed={showTags}
            onClick={() => setShowTags((prev) => !prev)}
            className="kveria-pill-chip text-[11px] font-medium"
            data-active={showTags ? "true" : "false"}
          >
            {t.graphShowTags}
          </button>

          <button
            type="button"
            data-testid="kveria-graph-toggle-invalidated"
            aria-pressed={showInvalidated}
            onClick={handleToggleInvalidated}
            className="kveria-pill-chip text-[11px] font-medium"
            data-active={showInvalidated ? "true" : "false"}
          >
            <span>{t.graphShowInvalidated}</span>
            {hiddenInvalidatedCount > 0 && !showInvalidated && (
              <span className="ml-1 opacity-75">
                ({hiddenInvalidatedCount})
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="kveria-graph-asof-toggle"
            aria-expanded={asOfOpen}
            onClick={() => setAsOfOpen((prev) => !prev)}
            className="kveria-pill-chip inline-flex items-center gap-1 text-[11px] font-medium"
            data-active={hasAsOfActive || asOfOpen ? "true" : "false"}
          >
            <span>
              {t.graphAsOfButton}: {asOfSummary}
            </span>
            <IconChevronDown size={11} />
          </button>

          <span
            data-testid="kveria-graph-stats"
            className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
            style={{
              backgroundColor: "var(--md-secondary-container)",
              borderColor: "var(--border-subtle)",
              color: "var(--md-on-secondary-container)",
            }}
          >
            <IconNetwork size={12} />
            <span>
              {t.graphMode2d} · {statsLabel} · {coverageLabel}
            </span>
          </span>

          {focusedEntityId !== null && (
            <button
              type="button"
              data-testid="kveria-graph-clear-focus"
              onClick={() => {
                setFocusedEntityId(null);
                setScopeMode("global");
                emitQueryChange({ focusNodeId: null });
              }}
              className="kveria-btn kveria-btn-tonal px-2 py-0.5 text-[11px] font-semibold"
            >
              <span>{t.graphFocusedNeighborsNotice}</span>
              <span aria-hidden="true">·</span>
              <span>{t.graphClearFocus}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="kveria-graph-zoom-out"
            aria-label={t.graphZoomOut}
            title={t.graphZoomOut}
            onClick={() => setZoom((prev) => clampZoom(prev * 0.85))}
            className="kveria-btn min-h-7 min-w-7 px-1.5 py-1"
          >
            <IconZoomOut size={13} />
          </button>
          <span
            data-testid="kveria-graph-zoom-value"
            className="min-w-10 text-center font-mono text-[11px]"
            style={{ color: "var(--text-muted)" }}
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            data-testid="kveria-graph-zoom-in"
            aria-label={t.graphZoomIn}
            title={t.graphZoomIn}
            onClick={() => setZoom((prev) => clampZoom(prev * 1.18))}
            className="kveria-btn min-h-7 min-w-7 px-1.5 py-1"
          >
            <IconZoomIn size={13} />
          </button>
          <button
            type="button"
            data-testid="kveria-graph-fit"
            aria-label={t.graphFitView}
            title={t.graphFitView}
            onClick={handleFitView}
            className="kveria-btn min-h-7 min-w-7 px-1.5 py-1"
          >
            <IconCrosshair size={13} />
          </button>
          <button
            type="button"
            data-testid="kveria-graph-reheat"
            aria-label={t.graphReheatLayout}
            title={t.graphReheatLayout}
            onClick={handleReheat}
            className="kveria-btn min-h-7 min-w-7 px-1.5 py-1"
          >
            <IconRefresh size={13} />
          </button>
        </div>
      </div>

      {asOfOpen && (
        <div
          data-testid="kveria-graph-asof-panel"
          className="flex flex-wrap items-center gap-3 border-b px-3 py-2 text-[11px]"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <label className="inline-flex items-center gap-1.5">
            <span style={{ color: "var(--text-muted)" }}>
              {t.graphAsOfCommitLabel}
            </span>
            <input
              type="number"
              min={0}
              max={projection?.headCommitSeq ?? 10000}
              data-testid="kveria-graph-asof-commit"
              value={asOfCommitInput}
              placeholder={String(projection?.headCommitSeq ?? 0)}
              onChange={(event) => {
                const next = event.target.value;
                setAsOfCommitInput(next);
                applyAsOfFilters(next, asOfTimestampInput, asOfHorizonInput);
              }}
              className="min-h-6 w-20 rounded border px-1.5 py-0.5 text-[11px]"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          </label>

          {commits.length > 0 && (
            <select
              aria-label={t.graphAsOfCommitLabel}
              data-testid="kveria-graph-asof-commit-select"
              value={asOfCommitInput}
              onChange={(event) => {
                const next = event.target.value;
                setAsOfCommitInput(next);
                applyAsOfFilters(next, asOfTimestampInput, asOfHorizonInput);
              }}
              className="min-h-6 rounded border px-1.5 py-0.5 text-[11px]"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              <option value="">{t.graphAsOfHead}</option>
              {commits.map((c) => (
                <option key={c.commitId} value={String(c.commitSeq)}>
                  #{c.commitSeq} · {c.commitId} ({c.createdAt.slice(0, 10)})
                </option>
              ))}
            </select>
          )}

          <label className="inline-flex items-center gap-1.5">
            <span style={{ color: "var(--text-muted)" }}>
              {t.graphAsOfTimestampLabel}
            </span>
            <input
              type="text"
              data-testid="kveria-graph-asof-timestamp"
              value={asOfTimestampInput}
              placeholder="YYYY-MM-DD"
              onChange={(event) => {
                const next = event.target.value;
                setAsOfTimestampInput(next);
                if (isValidCompleteAsOfTimestamp(next)) {
                  applyAsOfFilters(asOfCommitInput, next, asOfHorizonInput);
                }
              }}
              className="min-h-6 w-28 rounded border px-1.5 py-0.5 text-[11px]"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          </label>

          <label className="inline-flex items-center gap-1.5">
            <span style={{ color: "var(--text-muted)" }}>
              {t.graphAsOfHorizonLabel}
            </span>
            <input
              type="number"
              min={0}
              data-testid="kveria-graph-asof-horizon"
              value={asOfHorizonInput}
              placeholder="—"
              onChange={(event) => {
                const next = event.target.value;
                setAsOfHorizonInput(next);
                applyAsOfFilters(asOfCommitInput, asOfTimestampInput, next);
              }}
              className="min-h-6 w-16 rounded border px-1.5 py-0.5 text-[11px]"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          </label>

          {hasAsOfActive && (
            <button
              type="button"
              data-testid="kveria-graph-asof-reset"
              onClick={resetAsOfFilters}
              className="kveria-btn px-2 py-0.5 text-[11px] font-medium"
            >
              {t.graphAsOfReset}
            </button>
          )}
        </div>
      )}

      {projectionError !== null && (
        <div
          role="alert"
          className="border-b px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: "var(--md-surface-container)",
            borderColor: "var(--border-subtle)",
            color: "var(--status-danger)",
          }}
        >
          {projectionError}
        </div>
      )}

      {built.graphData.entities.length === 0 && !projectionLoading ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            {t.graphEmpty}
          </p>
        </div>
      ) : (
        <div className="kveria-graph-canvas relative flex min-h-0 flex-1 flex-col">
          <svg
            ref={svgRef}
            data-testid="kveria-vault-graph-svg"
            data-lod-tier={lodTier}
            role="application"
            aria-label={t.graphRegionLabel}
            tabIndex={0}
            viewBox={`0 0 ${DEFAULT_CANVAS_WIDTH} ${DEFAULT_CANVAS_HEIGHT}`}
            className="h-full min-h-64 w-full flex-1 select-none"
            onKeyDown={handleSvgKeyDown}
            onWheel={handleSvgWheel}
            onPointerDown={handleBackgroundPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerCancel={handleSvgPointerUp}
          >
            <g transform={viewTransform}>
              {/* Layer 1: Folder & FileGroup cluster hulls (zero fake folder nodes) */}
              <g data-testid="kveria-graph-cluster-layer">
                {visibleClusters.map((cluster) => {
                  const tintToken = cluster.colorToken ?? "default";
                  const tintStyle: CSSProperties | undefined =
                    tintToken !== "default" && isValidHexColor(tintToken)
                      ? ({ "--kveria-tint-color": tintToken } as CSSProperties)
                      : undefined;
                  return (
                    <g
                      key={cluster.clusterId}
                      data-testid={`kveria-graph-cluster-${cluster.clusterId}`}
                      data-cluster-kind={cluster.kind}
                      data-kveria-tint={tintToken}
                      style={tintStyle}
                    >
                      <rect
                        x={cluster.x}
                        y={cluster.y}
                        width={cluster.width}
                        height={cluster.height}
                        rx={18}
                        fill={
                          tintToken !== "default"
                            ? "var(--kveria-tint-color, var(--md-primary))"
                            : "var(--md-surface-container-high)"
                        }
                        fillOpacity={tintToken !== "default" ? 0.08 : 0.35}
                        stroke={
                          tintToken !== "default"
                            ? "var(--kveria-tint-color, var(--md-primary))"
                            : "var(--md-outline-variant)"
                        }
                        strokeOpacity={0.45}
                        strokeWidth={1.2}
                        strokeDasharray={
                          cluster.kind === "folder" ? "4 4" : undefined
                        }
                      />
                      {lodTier !== "low" && (
                        <text
                          x={cluster.x + 10}
                          y={cluster.y + 14}
                          fontSize={9.5}
                          fontWeight={600}
                          fill="var(--text-muted)"
                        >
                          {cluster.label}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>

              {/* Layer 2: Honest TMS & L0/L1 edges */}
              <g data-testid="kveria-graph-edge-layer">
                {visibleEdges.map((edge) => {
                  const from = visiblePosById.get(edge.sourceId);
                  const to = visiblePosById.get(edge.targetId);
                  if (from === undefined || to === undefined) {
                    return null;
                  }
                  const isHighlighted =
                    hoveredEntityId !== null &&
                    (edge.sourceId === hoveredEntityId ||
                      edge.targetId === hoveredEntityId);
                  const isDimmed = hoveredEntityId !== null && !isHighlighted;
                  const isInvalidated = edge.tmsStatus === "INVALIDATED";
                  const isNeedsReview = edge.tmsStatus === "NEEDS_REVIEW";

                  const strokeColor = isInvalidated
                    ? "var(--status-danger)"
                    : isNeedsReview
                      ? "var(--status-warning)"
                      : isHighlighted
                        ? "var(--accent-primary)"
                        : "var(--md-outline)";

                  const dashArray = isInvalidated
                    ? "2 4"
                    : isNeedsReview
                      ? "5 3"
                      : edge.edgeKind === "tagged"
                        ? "3 3"
                        : edge.edgeKind === "citation" ||
                            edge.edgeKind === "identity_link"
                          ? "6 4"
                          : undefined;

                  const midX = (from.x + to.x) / 2;
                  const midY = (from.y + to.y) / 2;

                  return (
                    <g
                      key={edge.key}
                      role="button"
                      tabIndex={0}
                      aria-label={`${edge.predicate} (${edge.tmsStatus})`}
                      data-testid={`kveria-graph-edge-${edge.key}`}
                      data-graph-edge-key={edge.key}
                      data-tms-status={edge.tmsStatus}
                      data-edge-layer={edge.layer}
                      className="cursor-pointer"
                      onClick={(event) => {
                        event.stopPropagation();
                        activateGraphEdge(edge);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          activateGraphEdge(edge);
                        }
                      }}
                    >
                      <line
                        x1={from.x}
                        y1={from.y}
                        x2={to.x}
                        y2={to.y}
                        stroke="transparent"
                        strokeWidth={10}
                      />
                      <line
                        x1={from.x}
                        y1={from.y}
                        x2={to.x}
                        y2={to.y}
                        stroke={strokeColor}
                        strokeWidth={
                          isHighlighted ? 2.2 : isNeedsReview ? 1.8 : 1.4
                        }
                        strokeDasharray={dashArray}
                        strokeOpacity={
                          isDimmed ? 0.22 : isInvalidated ? 0.48 : 0.82
                        }
                      />
                      {isInvalidated && (
                        <g data-invalidated-strikethrough="true">
                          <line
                            x1={midX - 5}
                            y1={midY - 5}
                            x2={midX + 5}
                            y2={midY + 5}
                            stroke="var(--status-danger)"
                            strokeWidth={1.6}
                            strokeOpacity={0.85}
                          />
                          <line
                            x1={midX + 5}
                            y1={midY - 5}
                            x2={midX - 5}
                            y2={midY + 5}
                            stroke="var(--status-danger)"
                            strokeWidth={1.6}
                            strokeOpacity={0.85}
                          />
                        </g>
                      )}
                      {lodTier === "high" && (
                        <text
                          x={midX}
                          y={midY - 4}
                          textAnchor="middle"
                          fontSize={8.5}
                          fill={
                            isInvalidated
                              ? "var(--status-danger)"
                              : isNeedsReview
                                ? "var(--status-warning)"
                                : "var(--text-muted)"
                          }
                          textDecoration={
                            isInvalidated ? "line-through" : undefined
                          }
                          opacity={isDimmed ? 0.3 : 0.9}
                          pointerEvents="none"
                        >
                          {edge.predicate}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>

              {/* Layer 3: L0 Documents & L1 Entities */}
              <g data-testid="kveria-graph-node-layer">
                {visibleNodes.map((node) => {
                  const entityId = String(node.entity.id);
                  const isActive =
                    (node.targetNodeId !== undefined &&
                      node.targetNodeId === activeNodeId) ||
                    entityId === focusedEntityId;
                  const isDimmed =
                    hoveredEntityId !== null &&
                    entityId !== hoveredEntityId &&
                    !hoverNeighbors?.has(entityId);
                  const customization =
                    node.itemPath !== undefined
                      ? itemCustomizations[node.itemPath]
                      : undefined;
                  const tintCss: CSSProperties | undefined =
                    node.tint !== "default" && isValidHexColor(node.tint)
                      ? ({ "--kveria-tint-color": node.tint } as CSSProperties)
                      : undefined;
                  const customIcon =
                    customization?.iconKind === "emoji" &&
                    customization.iconValue !== undefined
                      ? customization.iconValue
                      : null;
                  const customImg =
                    customization?.iconKind === "image" &&
                    customization.iconValue !== undefined &&
                    isSafeRasterImageDataUrl(customization.iconValue)
                      ? customization.iconValue
                      : null;

                  return (
                    <g
                      key={entityId}
                      role="button"
                      tabIndex={0}
                      aria-label={`${node.entity.type}: ${node.label}`}
                      data-testid={`kveria-graph-node-${entityId}`}
                      data-graph-node-id={entityId}
                      data-node-layer={node.layer}
                      data-pinned={node.pinned ? "true" : "false"}
                      data-kveria-tint={node.tint}
                      style={{
                        ...tintCss,
                        opacity: isDimmed ? 0.35 : 1,
                      }}
                      className="cursor-grab active:cursor-grabbing"
                      onPointerEnter={() => setHoveredEntityId(entityId)}
                      onPointerLeave={() =>
                        setHoveredEntityId((prev) =>
                          prev === entityId ? null : prev,
                        )
                      }
                      onPointerDown={(event) =>
                        handleNodePointerDown(event, node)
                      }
                      onContextMenu={(event) =>
                        handleNodeContextMenu(event, entityId)
                      }
                      onKeyDown={(event) => handleNodeKeyDown(event, node)}
                    >
                      <title>{`${node.entity.type} (${node.layer}): ${node.label}`}</title>
                      {isActive && (
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r={node.radius + 6}
                          fill="var(--accent-primary)"
                          fillOpacity={0.16}
                        />
                      )}
                      <circle
                        cx={node.x}
                        cy={node.y}
                        r={isActive ? node.radius + 2 : node.radius}
                        fill={
                          isActive
                            ? "var(--md-primary-container)"
                            : node.tint !== "default"
                              ? "var(--kveria-tint-color, var(--md-secondary-container))"
                              : "var(--md-secondary-container)"
                        }
                        fillOpacity={
                          !isActive && node.tint !== "default" ? 0.24 : 1
                        }
                        stroke={
                          isActive
                            ? "var(--accent-primary)"
                            : node.tint !== "default"
                              ? "var(--kveria-tint-color, var(--accent-primary))"
                              : "var(--md-outline)"
                        }
                        strokeWidth={isActive ? 2.4 : 1.5}
                        strokeDasharray={
                          node.layer === "L1" ? "3 2" : undefined
                        }
                      />
                      {customImg !== null ? (
                        <image
                          href={customImg}
                          x={node.x - 7}
                          y={node.y - 7}
                          width={14}
                          height={14}
                          pointerEvents="none"
                        />
                      ) : customIcon !== null ? (
                        <text
                          x={node.x}
                          y={node.y + 4}
                          textAnchor="middle"
                          fontSize={12}
                          pointerEvents="none"
                        >
                          {customIcon}
                        </text>
                      ) : null}
                      {node.pinned && (
                        <circle
                          cx={node.x + node.radius * 0.72}
                          cy={node.y - node.radius * 0.72}
                          r={4}
                          fill="var(--accent-primary)"
                          stroke="var(--surface-canvas)"
                          strokeWidth={1.2}
                          pointerEvents="none"
                        />
                      )}
                    </g>
                  );
                })}
              </g>

              {/* Layer 4: Zoom-level Label LOD */}
              <g
                data-testid="kveria-graph-labels"
                data-lod-tier={lodTier}
                pointerEvents="none"
              >
                {visibleNodes.map((node) => {
                  const entityId = String(node.entity.id);
                  const isActive =
                    (node.targetNodeId !== undefined &&
                      node.targetNodeId === activeNodeId) ||
                    entityId === focusedEntityId;
                  const isHoveredOrNeighbor =
                    hoveredEntityId !== null &&
                    (entityId === hoveredEntityId ||
                      hoverNeighbors?.has(entityId) === true);

                  if (lodTier === "low" && !isActive && !isHoveredOrNeighbor) {
                    return null;
                  }

                  const isDimmed =
                    hoveredEntityId !== null && !isHoveredOrNeighbor;
                  return (
                    <text
                      key={`label-${entityId}`}
                      x={node.x}
                      y={node.y + node.radius + 13}
                      textAnchor="middle"
                      fontSize={10.5}
                      fontWeight={isActive ? 700 : 500}
                      fill="var(--text-primary)"
                      opacity={isDimmed ? 0.35 : 1}
                    >
                      {node.label.length > 22
                        ? `${node.label.slice(0, 21)}…`
                        : node.label}
                    </text>
                  );
                })}
              </g>
            </g>
          </svg>

          <div
            data-testid="kveria-graph-legend"
            className="pointer-events-none absolute bottom-10 right-3 rounded-lg border px-2.5 py-2 text-[10.5px] shadow-sm"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            <div
              className="mb-1 text-[9.5px] font-bold uppercase tracking-wide"
              style={{ color: "var(--text-muted)" }}
            >
              {t.graphLegendHeading}
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-block h-0.5 w-5"
                  style={{ backgroundColor: "var(--md-outline)" }}
                />
                <span>{t.graphLegendValid}</span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-block w-5 border-t-2 border-dashed"
                  style={{ borderColor: "var(--status-warning)" }}
                />
                <span>{t.graphLegendNeedsReview}</span>
              </div>
              {(showInvalidated || hiddenInvalidatedCount > 0) && (
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="inline-block w-5 border-t-2 border-dotted"
                    style={{ borderColor: "var(--status-danger)" }}
                  />
                  <span className="line-through opacity-80">
                    {t.graphLegendInvalidated}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div
            className="pointer-events-none absolute bottom-2 left-3 rounded-md border px-2.5 py-1 text-[11px]"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-muted)",
            }}
          >
            {t.graphInteractionLegend}
          </div>

          {selectedProvenance !== null && (
            <aside
              aria-label={t.graphProvenanceTitle}
              data-testid="kveria-graph-provenance-card"
              className="absolute left-3 top-3 z-40 w-80 rounded-xl border p-3 shadow-lg"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div
                    className="text-[10px] font-bold uppercase tracking-wide"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {t.graphProvenanceTitle} · {selectedProvenance.subtitle}
                  </div>
                  <div className="mt-0.5 truncate text-xs font-semibold">
                    {selectedProvenance.title}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="kveria-graph-provenance-close"
                  aria-label={t.graphProvenanceClose}
                  onClick={() => setSelectedProvenance(null)}
                  className="kveria-btn min-h-6 min-w-6 px-1"
                >
                  <IconClose size={12} />
                </button>
              </div>

              {selectedProvenance.tmsStatus !== null && (
                <div className="mt-2 flex items-center gap-2">
                  <span
                    data-testid="kveria-graph-provenance-tms-badge"
                    className={
                      selectedProvenance.tmsStatus === "INVALIDATED"
                        ? "rounded-full border px-2 py-0.5 text-[10px] font-bold line-through"
                        : "rounded-full border px-2 py-0.5 text-[10px] font-bold"
                    }
                    style={{
                      borderColor:
                        selectedProvenance.tmsStatus === "INVALIDATED"
                          ? "var(--status-danger)"
                          : selectedProvenance.tmsStatus === "NEEDS_REVIEW"
                            ? "var(--status-warning)"
                            : "var(--status-success)",
                      color:
                        selectedProvenance.tmsStatus === "INVALIDATED"
                          ? "var(--status-danger)"
                          : selectedProvenance.tmsStatus === "NEEDS_REVIEW"
                            ? "var(--status-warning)"
                            : "var(--status-success)",
                    }}
                  >
                    {selectedProvenance.tmsStatus === "INVALIDATED"
                      ? t.graphProvenanceStatusInvalidated
                      : selectedProvenance.tmsStatus === "NEEDS_REVIEW"
                        ? t.graphProvenanceStatusNeedsReview
                        : t.graphProvenanceStatusValid}
                  </span>
                  {selectedProvenance.target.commitId !== null && (
                    <span
                      className="font-mono text-[10px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {t.graphProvenanceCommit}:{" "}
                      {selectedProvenance.target.commitId}
                    </span>
                  )}
                </div>
              )}

              <div
                className="mt-2 rounded-lg border p-2 text-[11px]"
                style={{
                  backgroundColor: "var(--surface-elevated)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                {selectedProvenance.target.evidence?.quote ? (
                  <p className="italic">
                    “{selectedProvenance.target.evidence.quote}”
                  </p>
                ) : (
                  <p style={{ color: "var(--text-muted)" }}>
                    {t.graphProvenanceNoQuote}
                  </p>
                )}
                {selectedProvenance.target.evidence?.charStart !== null &&
                  selectedProvenance.target.evidence?.charStart !==
                    undefined && (
                    <div
                      className="mt-1 font-mono text-[10px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {t.graphProvenanceSpan}:{" "}
                      {selectedProvenance.target.evidence.charStart}–
                      {selectedProvenance.target.evidence.charEnd ?? "?"}
                      {selectedProvenance.target.evidence.quoteSha256 !==
                        null &&
                        ` · ${selectedProvenance.target.evidence.quoteSha256.slice(0, 12)}`}
                    </div>
                  )}
              </div>

              {(selectedProvenance.target.canonicalPath !== null ||
                selectedProvenance.target.docId !== null) && (
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    data-testid="kveria-graph-provenance-jump"
                    onClick={() =>
                      jumpToTargetProvenance(selectedProvenance.target, false)
                    }
                    className="kveria-btn kveria-btn-primary px-2.5 py-1 text-[11px] font-semibold"
                  >
                    <IconFileText size={12} />
                    <span>{t.graphProvenanceJump}</span>
                  </button>
                </div>
              )}
            </aside>
          )}

          {customizePath !== null &&
            onUpdateItemCustomization !== undefined && (
              <div
                data-testid="kveria-graph-customize-popover"
                className="absolute right-3 top-3 z-50 w-72 rounded-xl border p-2.5 shadow-lg"
                style={{
                  backgroundColor: "var(--surface-panel)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold">
                    {customizePath.split(/[\\/]/).pop()}
                  </span>
                  <button
                    type="button"
                    aria-label={t.settingsCloseButton}
                    onClick={() => setCustomizePath(null)}
                    className="kveria-btn min-h-6 min-w-6 px-1"
                  >
                    <IconClose size={12} />
                  </button>
                </div>
                <EmojiAvatarPicker
                  locale={locale}
                  mode="item-icon"
                  selectedEmoji={
                    customizeCurrent?.iconKind === "emoji"
                      ? customizeCurrent.iconValue
                      : undefined
                  }
                  selectedImageDataUrl={
                    customizeCurrent?.iconKind === "image"
                      ? customizeCurrent.iconValue
                      : undefined
                  }
                  accentSeed={customizeCurrent?.colorToken ?? "default"}
                  allowDefaultAccent
                  onSelectEmoji={(emoji) =>
                    onUpdateItemCustomization(customizePath, {
                      ...customizeCurrent,
                      iconKind: "emoji",
                      iconValue: emoji,
                    })
                  }
                  onSelectImage={(dataUrl) =>
                    onUpdateItemCustomization(customizePath, {
                      ...customizeCurrent,
                      iconKind: "image",
                      iconValue: dataUrl,
                    })
                  }
                  onSelectAccent={(colorToken) =>
                    onUpdateItemCustomization(customizePath, {
                      ...customizeCurrent,
                      colorToken,
                    })
                  }
                  onReset={() => {
                    onUpdateItemCustomization(customizePath, null);
                    setCustomizePath(null);
                  }}
                />
              </div>
            )}

          {contextMenu !== null && contextNode !== null && (
            <div
              role="menu"
              aria-label={t.graphMenuLabel}
              data-testid="kveria-graph-context-menu"
              className="kveria-graph-context-menu"
              style={{
                left: `${contextMenu.clientX}px`,
                top: `${contextMenu.clientY}px`,
              }}
            >
              <div
                className="mb-1 border-b px-2 py-1 text-[10px] font-bold uppercase tracking-wide"
                style={{
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-muted)",
                }}
              >
                {contextNode.label}
              </div>

              {(contextNode.targetNodeId !== undefined ||
                contextNode.targetEvidenceId !== undefined) && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="kveria-graph-menu-open-tab"
                  onClick={() => {
                    activateGraphNode(contextNode, true);
                    setContextMenu(null);
                  }}
                  className="kveria-graph-menu-item"
                >
                  <IconFileText size={13} />
                  <span>{t.graphMenuOpenTab}</span>
                </button>
              )}

              {(contextNode.canonicalPath !== null ||
                contextNode.docId !== null) && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="kveria-graph-menu-jump-provenance"
                  onClick={() => {
                    jumpToTargetProvenance(
                      {
                        label: contextNode.label,
                        docId: contextNode.docId ?? null,
                        canonicalPath: contextNode.canonicalPath ?? null,
                        evidence: null,
                        commitId: contextNode.commitId ?? null,
                      },
                      false,
                    );
                    setContextMenu(null);
                  }}
                  className="kveria-graph-menu-item"
                >
                  <IconFileText size={13} />
                  <span>{t.graphMenuJumpProvenance}</span>
                </button>
              )}

              {contextNode.targetNodeId !== undefined &&
                onSplitNodeRight !== undefined && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="kveria-graph-menu-split-right"
                    onClick={() => {
                      onSplitNodeRight(contextNode.targetNodeId!);
                      setContextMenu(null);
                    }}
                    className="kveria-graph-menu-item"
                  >
                    <IconSplitHorizontal size={13} />
                    <span>{t.graphMenuSplitRight}</span>
                  </button>
                )}

              {contextNode.targetNodeId !== undefined &&
                onSplitNodeDown !== undefined && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="kveria-graph-menu-split-down"
                    onClick={() => {
                      onSplitNodeDown(contextNode.targetNodeId!);
                      setContextMenu(null);
                    }}
                    className="kveria-graph-menu-item"
                  >
                    <IconSplitVertical size={13} />
                    <span>{t.graphMenuSplitDown}</span>
                  </button>
                )}

              {contextNode.targetNodeId !== undefined &&
                onPopOutNode !== undefined && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="kveria-graph-menu-popout"
                    onClick={() => {
                      onPopOutNode(contextNode.targetNodeId!);
                      setContextMenu(null);
                    }}
                    className="kveria-graph-menu-item"
                  >
                    <IconExternalWindow size={13} />
                    <span>{t.graphMenuPopOut}</span>
                  </button>
                )}

              <button
                type="button"
                role="menuitem"
                data-testid="kveria-graph-menu-focus-neighbors"
                onClick={() => {
                  const id = String(contextNode.entity.id);
                  const nextFocus = focusedEntityId === id ? null : id;
                  setFocusedEntityId(nextFocus);
                  setScopeMode(nextFocus !== null ? "local" : "global");
                  emitQueryChange({
                    focusNodeId: nextFocus,
                    depth: localDepth,
                  });
                  setContextMenu(null);
                }}
                className="kveria-graph-menu-item"
              >
                <IconCrosshair size={13} />
                <span>{t.graphMenuFocusNeighbors}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="kveria-graph-menu-pin"
                onClick={() => {
                  const id = String(contextNode.entity.id);
                  setCoordsById((prev) => ({
                    ...prev,
                    [id]: {
                      x: contextNode.x,
                      y: contextNode.y,
                      vx: 0,
                      vy: 0,
                      pinned: !contextNode.pinned,
                    },
                  }));
                  setContextMenu(null);
                }}
                className="kveria-graph-menu-item"
              >
                <IconPin size={13} />
                <span>
                  {contextNode.pinned
                    ? t.graphMenuUnpinPosition
                    : t.graphMenuPinPosition}
                </span>
              </button>

              {contextNode.itemPath !== undefined &&
                onUpdateItemCustomization !== undefined && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="kveria-graph-menu-customize"
                    onClick={() => {
                      setCustomizePath(contextNode.itemPath!);
                      setContextMenu(null);
                    }}
                    className="kveria-graph-menu-item"
                  >
                    <IconSparkles size={13} />
                    <span>{t.graphMenuCustomize}</span>
                  </button>
                )}

              {contextNode.itemPath !== undefined &&
                onToggleGroupMembership !== undefined && (
                  <div>
                    <button
                      type="button"
                      role="menuitem"
                      aria-expanded={addToGroupSubmenuOpen}
                      data-testid="kveria-graph-menu-add-group"
                      onClick={() => setAddToGroupSubmenuOpen((prev) => !prev)}
                      className="kveria-graph-menu-item justify-between"
                    >
                      <span className="inline-flex items-center gap-2">
                        <IconTag size={13} />
                        <span>{t.graphMenuAddToGroup}</span>
                      </span>
                      <IconPlus size={11} />
                    </button>

                    {addToGroupSubmenuOpen && (
                      <div
                        data-testid="kveria-graph-menu-group-list"
                        className="mt-1 space-y-0.5 border-t pt-1"
                        style={{ borderColor: "var(--border-subtle)" }}
                      >
                        {fileGroups.length === 0 ? (
                          <p
                            className="px-2 py-1 text-[11px]"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {t.explorerNoGroupsYet}
                          </p>
                        ) : (
                          fileGroups.map((group) => {
                            const isMember = group.memberPaths.includes(
                              contextNode.itemPath!,
                            );
                            return (
                              <button
                                key={group.id}
                                type="button"
                                role="menuitemcheckbox"
                                aria-checked={isMember}
                                data-testid={`kveria-graph-assign-group-${group.id}`}
                                onClick={() => {
                                  onToggleGroupMembership(
                                    group.id,
                                    contextNode.itemPath!,
                                  );
                                  setContextMenu(null);
                                  setAddToGroupSubmenuOpen(false);
                                }}
                                className="kveria-graph-menu-item justify-between"
                              >
                                <span className="truncate">{group.name}</span>
                                {isMember && <IconCheck size={12} />}
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
