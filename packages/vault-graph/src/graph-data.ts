import {
  extractVaultLinks,
  getPosixDirname,
  normalizePosixPath,
  type AccentSeedId,
  type GraphLabelStyleConfig,
  type LocaleId,
  type VaultFileGroup,
  type VaultItemCustomization,
} from "@kveria/core";
import type {
  BuiltVaultKnowledgeGraph,
  GraphEdgeSemanticMeta,
  GraphEntity,
  GraphEvidenceCard,
  GraphExplorerNode,
  GraphFact,
  GraphLabelLodTier,
  GraphNodeSemanticMeta,
  GraphProjectionCluster,
  GraphProjectionEdgeKind,
  GraphProjectionEvidence,
  GraphProjectionLayer,
  GraphProjectionNode,
  GraphProjectionSnapshot,
  GraphProjectionTmsStatus,
  PositionedGraphCluster,
  PositionedGraphEdge,
  PositionedGraphNode,
} from "./types.ts";

/** Zoom threshold below which labels collapse to an active/hover-only tier. */
export const GRAPH_LABEL_LOD_LOW_THRESHOLD = 0.6;

/** Zoom threshold at or above which edge predicates are also drawn. */
export const GRAPH_LABEL_LOD_HIGH_THRESHOLD = 1.15;

/**
 * Resolves the display label for an entity, preferring the active locale and
 * falling back to the neutral `""` locale or first available label.
 *
 * Complexity: Time `O(1)` for the two canonical label slots, Space `O(1)`.
 *
 * @param labels Localized label map.
 * @param locale Active locale identifier.
 * @returns Best available label, or an empty string.
 */
export function pickGraphLabel(
  labels: Readonly<Record<string, string>>,
  locale: LocaleId,
): string {
  const localized = labels[locale];
  if (typeof localized === "string" && localized.length > 0) {
    return localized;
  }
  const fallback = labels[""];
  if (typeof fallback === "string" && fallback.length > 0) {
    return fallback;
  }
  for (const value of Object.values(labels)) {
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  return "";
}

/**
 * Resolves the zoom-level Label Level-of-Detail (LOD) tier for the 2D graph.
 *
 * Complexity: Time `O(1)`, Space `O(1)`.
 *
 * @param zoom Current zoom factor (`0.25` to `4.0`).
 * @returns `"low"` (`< 0.6`), `"medium"` (`0.6..1.14`), or `"high"` (`>= 1.15`).
 */
export function computeLabelLodTier(
  zoom: number,
  thresholds?: Pick<GraphLabelStyleConfig, "lodLowZoom" | "lodHighZoom">,
): GraphLabelLodTier {
  const low = thresholds?.lodLowZoom ?? GRAPH_LABEL_LOD_LOW_THRESHOLD;
  const high = thresholds?.lodHighZoom ?? GRAPH_LABEL_LOD_HIGH_THRESHOLD;
  if (zoom < low) {
    return "low";
  }
  if (zoom < high) {
    return "medium";
  }
  return "high";
}

const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME_SUFFIX_RE =
  /^[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
const TAG_EXTRACT_RE = /(?:^|\s)#([a-zA-Z0-9_-]{2,32})\b/g;

/**
 * Checks whether an `as-of` timestamp string is empty, a valid `YYYY-MM-DD`
 * calendar date, or a complete ISO-8601 date+time string suitable for IPC dispatch.
 *
 * Rejects incomplete user keystrokes (for example `"2026-12-10T"` or
 * `"2026-12-10T12:"`) so typing in the As-of input does not trigger premature
 * `INVALID_PAYLOAD` errors.
 *
 * Complexity: Time `O(1)`, Space `O(1)`.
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
  nodes: readonly GraphExplorerNode[],
): readonly GraphExplorerNode[] {
  const out: GraphExplorerNode[] = [];
  const walk = (list: readonly GraphExplorerNode[]): void => {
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

interface ExplorerLookup {
  readonly leaves: readonly GraphExplorerNode[];
  readonly byId: ReadonlyMap<string, GraphExplorerNode>;
  readonly byPath: ReadonlyMap<string, GraphExplorerNode>;
  readonly byLowerPath: ReadonlyMap<string, GraphExplorerNode>;
  readonly byLowerNoExt: ReadonlyMap<string, GraphExplorerNode>;
  readonly byBasename: ReadonlyMap<string, GraphExplorerNode>;
  readonly byBasenameNoExt: ReadonlyMap<string, GraphExplorerNode>;
  readonly folderNameById: ReadonlyMap<string, string>;
}

function buildExplorerLookup(
  nodes: readonly GraphExplorerNode[],
): ExplorerLookup {
  const flat = flattenExplorerNodes(nodes);
  const leaves: GraphExplorerNode[] = [];
  const byId = new Map<string, GraphExplorerNode>();
  const byPath = new Map<string, GraphExplorerNode>();
  const byLowerPath = new Map<string, GraphExplorerNode>();
  const byLowerNoExt = new Map<string, GraphExplorerNode>();
  const byBasename = new Map<string, GraphExplorerNode>();
  const byBasenameNoExt = new Map<string, GraphExplorerNode>();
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
  lookup: ExplorerLookup,
): GraphExplorerNode | undefined {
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
  readonly nodes: readonly GraphExplorerNode[];
  readonly fileGroups: readonly VaultFileGroup[];
  readonly projection: GraphProjectionSnapshot;
}): BuiltVaultKnowledgeGraph {
  const { locale, nodes, fileGroups, projection } = options;
  const lookup = buildExplorerLookup(nodes);

  const entities: GraphEntity[] = [];
  const facts: GraphFact[] = [];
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

    const graphEntityType =
      projNode.kind === "document"
        ? projNode.mediaKind !== null && projNode.mediaKind !== "text"
          ? "Media"
          : "Note"
        : (projNode.entityType ?? "Entity");

    entities.push({
      id: projNode.id,
      type: graphEntityType,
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
  lookup: ExplorerLookup,
): GraphExplorerNode | undefined {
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
 * Materializes renderer-independent semantic graph data from Vault documents,
 * `extractVaultLinks` L0 links, inline `#tags`, and QCCE `EvidenceCard`
 * citations with zero fake OS folder nodes. Folders and `VaultFileGroup`s are
 * represented strictly as cluster hull metadata.
 *
 * When a backend `projection` (`GraphProjectionSnapshot` from
 * `kveria:graph:project`) is provided, materializes the authoritative L0+L1
 * projection directly.
 *
 * Complexity: Time `O(N + G + E)` where `N` is nodes, `G` is group memberships,
 * and `E` is links/evidence cards; Space `O(N + G + E)`.
 *
 * @param options Vault explorer nodes, groups, evidence cards, active note buffer, and optional IPC projection.
 * @returns Semantic graph data, cluster hulls, and lookup/semantic metadata maps.
 */
export function buildVaultKnowledgeGraphData(options: {
  readonly locale: LocaleId;
  readonly nodes: readonly GraphExplorerNode[];
  readonly fileGroups: readonly VaultFileGroup[];
  readonly evidenceCards: readonly GraphEvidenceCard[];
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
  const entities: GraphEntity[] = [];
  const facts: GraphFact[] = [];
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

    const entityType =
      node.kind === "media"
        ? "Media"
        : node.kind === "canvas"
          ? "Canvas"
          : node.kind === "workflow"
            ? "Workflow"
            : "Note";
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
    if (node.kind !== "note" && node.kind !== "canvas") {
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
      const evidence: GraphProjectionEvidence = {
        docId: card.k5Span?.docId ?? card.sourceId,
        blockId: card.k5Span?.blockId ?? null,
        charStart: card.k5Span?.charStart ?? null,
        charEnd: card.k5Span?.charEnd ?? null,
        quote: card.quote,
        quoteSha256: card.quoteSha256,
      };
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
        evidence,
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

/** Input options for building pure positioned graph metadata at given coordinates. */
export interface ProjectPositionedGraphOptions {
  /** Semantic entities. */
  readonly entities: readonly GraphEntity[];
  /** Semantic facts. */
  readonly facts: readonly GraphFact[];
  /** Active locale. */
  readonly locale: LocaleId;
  /** Per-item customizations. */
  readonly itemCustomizations: Readonly<Record<string, VaultItemCustomization>>;
  /** File groups for tint fallback. */
  readonly fileGroups: readonly VaultFileGroup[];
  /** Mapping from entity id to explorer node id. */
  readonly explorerNodeIdByEntityId: ReadonlyMap<string, string>;
  /** Mapping from entity id to evidence card id. */
  readonly evidenceCardIdByEntityId: ReadonlyMap<string, string>;
  /** Mapping from entity id to Vault path. */
  readonly pathByEntityId: ReadonlyMap<string, string>;
  /** Cluster definitions. */
  readonly clusters?: readonly GraphProjectionCluster[];
  /** Semantic node metadata. */
  readonly nodeMetaByEntityId?: ReadonlyMap<string, GraphNodeSemanticMeta>;
  /** Semantic edge metadata by fact index. */
  readonly edgeMetaByFactIndex?: readonly GraphEdgeSemanticMeta[];
  /** Coordinate lookup by entity id. */
  readonly getPosition: (
    entityId: string,
  ) => { readonly x: number; readonly y: number } | undefined;
  /** Round coordinates to 0.1 world units. Defaults to `true`. */
  readonly roundCoordinates?: boolean;
  /** Cluster hull padding in world units. Defaults to `28`. */
  readonly clusterPadding?: number;
}

/**
 * Computes positioned node, edge, and cluster-hull records from semantic graph
 * metadata and a supplied coordinate lookup.
 *
 * Complexity: Time `O(V + E + C * M)` for `M` cluster members, Space `O(V + E + C)`.
 *
 * @param options Metadata maps, semantic graph data, and coordinate lookup.
 * @returns Positioned nodes, edges, and cluster hulls.
 */
export function projectPositionedGraph(
  options: ProjectPositionedGraphOptions,
): {
  readonly positionedNodes: readonly PositionedGraphNode[];
  readonly positionedEdges: readonly PositionedGraphEdge[];
  readonly positionedClusters: readonly PositionedGraphCluster[];
} {
  const {
    entities,
    facts,
    locale,
    itemCustomizations,
    fileGroups,
    explorerNodeIdByEntityId,
    evidenceCardIdByEntityId,
    pathByEntityId,
    clusters = [],
    nodeMetaByEntityId,
    edgeMetaByFactIndex,
    getPosition,
    roundCoordinates = true,
    clusterPadding = 28,
  } = options;

  const groupTintByPath = new Map<string, AccentSeedId>();
  for (const grp of fileGroups) {
    for (const memberPath of grp.memberPaths) {
      if (!groupTintByPath.has(memberPath)) {
        groupTintByPath.set(memberPath, grp.colorToken);
      }
    }
  }

  const roundCoord = (value: number): number =>
    roundCoordinates ? Math.round(value * 10) / 10 : value;

  const positionedNodes: PositionedGraphNode[] = [];
  for (const entity of entities) {
    const entityKey = String(entity.id);
    const pos = getPosition(entityKey) ?? { x: 0, y: 0 };
    const meta = nodeMetaByEntityId?.get(entityKey);
    const itemPath = pathByEntityId.get(entityKey);
    const customTint =
      itemPath !== undefined
        ? itemCustomizations[itemPath]?.colorToken
        : undefined;
    const groupTint =
      meta?.clusterColorToken ??
      (itemPath !== undefined ? groupTintByPath.get(itemPath) : undefined);

    const layer = meta?.layer ?? (entity.type === "Evidence" ? "L1" : "L0");
    const tint: AccentSeedId | "default" =
      customTint !== undefined && customTint !== "default"
        ? customTint
        : (groupTint ?? "default");

    const radius = layer === "L1" ? 11 : 13;

    positionedNodes.push({
      entity,
      label: pickGraphLabel(entity.labels, locale),
      x: roundCoord(pos.x),
      y: roundCoord(pos.y),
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
      pinned: false,
    });
  }

  const positionedEdges: PositionedGraphEdge[] = [];
  for (let index = 0; index < facts.length; index += 1) {
    const fact = facts[index];
    if (fact === undefined) {
      continue;
    }
    const sourceId = String(fact.source);
    const targetId = String(fact.target);
    const from = getPosition(sourceId);
    const to = getPosition(targetId);
    if (from === undefined || to === undefined) {
      continue;
    }
    const meta = edgeMetaByFactIndex?.[index];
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
      key: `${sourceId}->${targetId}:${fact.predicate}:${index}`,
      sourceId,
      targetId,
      x1: roundCoord(from.x),
      y1: roundCoord(from.y),
      x2: roundCoord(to.x),
      y2: roundCoord(to.y),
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
      const p = getPosition(memberId);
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
    const pad = clusterPadding;
    const x = roundCoord(minX - pad);
    const y = roundCoord(minY - pad);
    const width = Math.max(56, roundCoord(maxX - minX + pad * 2));
    const height = Math.max(56, roundCoord(maxY - minY + pad * 2));
    positionedClusters.push({
      ...cluster,
      x,
      y,
      width,
      height,
      cx: roundCoord(sumX / memberCount),
      cy: roundCoord(sumY / memberCount),
    });
  }

  return { positionedNodes, positionedEdges, positionedClusters };
}
