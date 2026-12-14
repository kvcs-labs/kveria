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
  isSafeRasterImageDataUrl,
  isValidHexColor,
  type AccentSeedId,
  type LocaleId,
  type VaultFileGroup,
  type VaultItemCustomization,
} from "@kveria/core";
import { EmojiAvatarPicker } from "./EmojiAvatarPicker.tsx";
import { getWorkbenchTranslations } from "./i18n.ts";
import {
  IconCheck,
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
import type { EvidenceCard, VaultExplorerNode } from "./types.ts";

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
}

/** Positioned 2D node produced by `computeDeterministic2dGraphLayout` and 2D physics. */
export interface PositionedGraphNode {
  readonly entity: KgEntity;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly targetNodeId?: string;
  readonly targetEvidenceId?: string;
  readonly itemPath?: string;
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

const DEFAULT_CANVAS_WIDTH = 760;
const DEFAULT_CANVAS_HEIGHT = 480;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4.0;
const DRAG_ACTIVATION_PX = 4;
const TAG_EXTRACT_RE = /(?:^|\s)#([a-zA-Z0-9_-]{2,32})\b/g;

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

/**
 * Materializes a `@vectojs/knowledge-graph/model`-compatible `KgGraphData`
 * structure connecting Vault files/folders, Virtual File Groups, inline
 * `#tags`, and QCCE `EvidenceCard` citations.
 *
 * Complexity: Time `O(N + G + E)` where `N` is nodes, `G` is group memberships,
 * and `E` is evidence cards; Space `O(N + G + E)`.
 *
 * @param options Vault explorer nodes, groups, evidence cards, and active note buffer.
 * @returns `KgGraphData` plus lookup maps back to explorer/evidence targets.
 */
export function buildVaultKnowledgeGraphData(options: {
  readonly locale: LocaleId;
  readonly nodes: readonly VaultExplorerNode[];
  readonly fileGroups: readonly VaultFileGroup[];
  readonly evidenceCards: readonly EvidenceCard[];
  readonly activeNotePath: string | null;
  readonly activeDocumentText: string;
}): {
  readonly graphData: KgGraphData;
  readonly explorerNodeIdByEntityId: ReadonlyMap<string, string>;
  readonly evidenceCardIdByEntityId: ReadonlyMap<string, string>;
  readonly pathByEntityId: ReadonlyMap<string, string>;
} {
  const {
    locale,
    nodes,
    fileGroups,
    evidenceCards,
    activeNotePath,
    activeDocumentText,
  } = options;
  const flatNodes = flattenExplorerNodes(nodes);
  const entities: KgEntity[] = [];
  const facts: KgFact[] = [];
  const entityIds = new Set<string>();
  const explorerNodeIdByEntityId = new Map<string, string>();
  const evidenceCardIdByEntityId = new Map<string, string>();
  const pathByEntityId = new Map<string, string>();
  const entityIdByPath = new Map<string, string>();
  const entityIdByExplorerId = new Map<string, string>();

  for (const node of flatNodes) {
    const entityId = `item:${node.id}`;
    if (entityIds.has(entityId)) {
      continue;
    }
    entityIds.add(entityId);
    entityIdByExplorerId.set(node.id, entityId);
    entityIdByPath.set(node.path, entityId);
    pathByEntityId.set(entityId, node.path);
    explorerNodeIdByEntityId.set(entityId, node.id);

    const entityType =
      node.kind === "folder"
        ? "Folder"
        : node.kind === "media"
          ? "Media"
          : "Note";
    entities.push({
      id: entityId,
      type: entityType,
      labels: { [locale]: node.name, "": node.name },
      source: node.sourceRefId,
    });
  }

  for (const node of flatNodes) {
    if (node.parentId === null) {
      continue;
    }
    const parentEntityId = entityIdByExplorerId.get(node.parentId);
    const childEntityId = entityIdByExplorerId.get(node.id);
    if (parentEntityId !== undefined && childEntityId !== undefined) {
      facts.push({
        source: parentEntityId,
        target: childEntityId,
        predicate: "contains",
      });
    }
  }

  for (const group of fileGroups) {
    const groupEntityId = `group:${group.id}`;
    if (!entityIds.has(groupEntityId)) {
      entityIds.add(groupEntityId);
      const label =
        group.iconEmoji !== undefined
          ? `${group.iconEmoji} ${group.name}`
          : group.name;
      entities.push({
        id: groupEntityId,
        type: "Cluster",
        labels: { [locale]: label, "": label },
      });
    }
    for (const memberPath of group.memberPaths) {
      const targetEntityId = entityIdByPath.get(memberPath);
      if (targetEntityId !== undefined) {
        facts.push({
          source: groupEntityId,
          target: targetEntityId,
          predicate: "groups",
        });
      }
    }
  }

  for (const node of flatNodes) {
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
    for (const tag of extractInlineTags(text)) {
      const tagEntityId = `tag:${tag}`;
      if (!entityIds.has(tagEntityId)) {
        entityIds.add(tagEntityId);
        entities.push({
          id: tagEntityId,
          type: "Tag",
          labels: { [locale]: `#${tag}`, "": `#${tag}` },
        });
      }
      facts.push({
        source: sourceEntityId,
        target: tagEntityId,
        predicate: "tagged",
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
    }
    const targetEntityId = entityIdByPath.get(card.sourcePath);
    if (targetEntityId !== undefined) {
      facts.push({
        source: cardEntityId,
        target: targetEntityId,
        predicate: "cites",
      });
    }
  }

  return {
    graphData: { entities, facts },
    explorerNodeIdByEntityId,
    evidenceCardIdByEntityId,
    pathByEntityId,
  };
}

/**
 * Computes a deterministic, force-relaxed 2D layout for SVG rendering across
 * SSR and interactive browser viewports.
 *
 * Complexity: Time `O(K * (V^2 + E))` with bounded iteration count `K`,
 * Space `O(V + E)`.
 *
 * @param options Graph entities/facts, viewport bounds, customization maps, and lookup tables.
 * @returns Positioned 2D graph nodes and connecting edge coordinates for SVG rendering.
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
}): {
  readonly positionedNodes: readonly PositionedGraphNode[];
  readonly positionedEdges: readonly PositionedGraphEdge[];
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
  } = options;

  const cx = width / 2;
  const cy = height / 2;
  const groupTintById = new Map<string, AccentSeedId>();
  for (const grp of fileGroups) {
    groupTintById.set(`group:${grp.id}`, grp.colorToken);
  }

  const count = entities.length;
  const posById = new Map<string, { x: number; y: number }>();

  for (let i = 0; i < count; i += 1) {
    const entity = entities[i]!;
    const angle = count === 1 ? 0 : (i / count) * Math.PI * 2 - Math.PI / 2;
    const ringScale =
      entity.type === "Folder" || entity.type === "Cluster"
        ? 0.22
        : entity.type === "Tag" || entity.type === "Evidence"
          ? 0.4
          : 0.32;
    const rx = count === 1 ? 0 : Math.min(width, height) * ringScale;
    posById.set(String(entity.id), {
      x: cx + Math.cos(angle) * rx,
      y: cy + Math.sin(angle) * rx,
    });
  }

  // Deterministic bounded 2D force-directed relaxation for readable cluster separation.
  if (count > 1 && count <= 180) {
    const linkDist = Math.max(70, Math.min(width, height) * 0.22);
    const repulsion = 2200;
    const iterations = 24;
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

      for (const entity of entities) {
        const id = String(entity.id);
        const pos = posById.get(id)!;
        const vel = velById.get(id)!;
        vel.vx = (vel.vx + (cx - pos.x) * 0.025) * 0.72;
        vel.vy = (vel.vy + (cy - pos.y) * 0.025) * 0.72;
        pos.x = Math.max(36, Math.min(width - 36, pos.x + vel.vx));
        pos.y = Math.max(36, Math.min(height - 44, pos.y + vel.vy));
      }
    }
  }

  const positionedNodes: PositionedGraphNode[] = [];
  for (const entity of entities) {
    const entityKey = String(entity.id);
    const pos = posById.get(entityKey) ?? { x: cx, y: cy };
    const x = Math.round(pos.x * 10) / 10;
    const y = Math.round(pos.y * 10) / 10;

    const itemPath = pathByEntityId.get(entityKey);
    const customTint =
      itemPath !== undefined
        ? itemCustomizations[itemPath]?.colorToken
        : undefined;
    const tint: AccentSeedId | "default" =
      customTint ??
      groupTintById.get(entityKey) ??
      (entity.type === "Evidence"
        ? "emerald"
        : entity.type === "Tag"
          ? "amber"
          : entity.type === "Cluster"
            ? "teal"
            : "default");

    const radius =
      entity.type === "Cluster" || entity.type === "Folder" ? 16 : 13;

    positionedNodes.push({
      entity,
      label: pickLabel(entity.labels, locale),
      x,
      y,
      radius,
      targetNodeId: explorerNodeIdByEntityId.get(entityKey),
      targetEvidenceId: evidenceCardIdByEntityId.get(entityKey),
      ...(itemPath !== undefined ? { itemPath } : {}),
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
    if (from !== undefined && to !== undefined) {
      positionedEdges.push({
        key: `${sourceId}->${targetId}:${fact.predicate}:${i}`,
        sourceId,
        targetId,
        x1: Math.round(from.x * 10) / 10,
        y1: Math.round(from.y * 10) / 10,
        x2: Math.round(to.x * 10) / 10,
        y2: Math.round(to.y * 10) / 10,
        predicate: fact.predicate,
      });
    }
  }

  return { positionedNodes, positionedEdges };
}

function clampZoom(value: number): number {
  return Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value)) * 100) / 100;
}

/**
 * Full-page & split-capable **2D-Only** Interactive Vault Knowledge Graph
 * powered by `@vectojs/knowledge-graph/model` (`MemoryDataSource` +
 * `KnowledgeGraphModel`) and bounded 2D force-directed physics.
 *
 * Supports left-drag node repositioning & pinning, background drag pan,
 * mouse-wheel zoom, left-click target opening, and right-click contextual
 * node actions (`Open Tab`, `Split Right`, `Split Down`, `Pop Out Floating`,
 * `Customize Icon/Color`, `Add to Group`, `Focus Neighbors`).
 *
 * @param props Vault items, groups, evidence cards, and node/split/customization callbacks.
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
}: VaultGraphViewProps) {
  const t = getWorkbenchTranslations(locale);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [filterText, setFilterText] = useState("");
  const [showOrphans, setShowOrphans] = useState(true);
  const [showTags, setShowTags] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ readonly x: number; readonly y: number }>({
    x: 0,
    y: 0,
  });
  const [layoutSeed, setLayoutSeed] = useState(0);
  const [focusedEntityId, setFocusedEntityId] = useState<string | null>(null);
  const [hoveredEntityId, setHoveredEntityId] = useState<string | null>(null);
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
      }),
    [
      locale,
      nodes,
      fileGroups,
      evidenceCards,
      activeNotePath,
      activeDocumentText,
    ],
  );

  const kgModel = useMemo(() => {
    const source = new MemoryDataSource(built.graphData);
    return new KnowledgeGraphModel({ source, lang: locale });
  }, [built.graphData, locale]);

  useEffect(() => {
    let active = true;
    const seedIds = built.graphData.entities.slice(0, 16).map((e) => e.id);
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
      }),
    [built, locale, itemCustomizations, fileGroups],
  );

  // Sync newly added or re-heated node coordinates while preserving pinned node positions.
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

  // Close context menu on Escape or outside click.
  useEffect(() => {
    if (contextMenu === null || typeof window === "undefined") {
      return;
    }
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === "Escape") {
        setContextMenu(null);
        setAddToGroupSubmenuOpen(false);
      }
    };
    const onDown = (event: globalThis.MouseEvent): void => {
      const target = event.target as HTMLElement | null;
      if (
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
  }, [contextMenu]);

  const degreeCountById = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of baseLayout.positionedEdges) {
      counts.set(edge.sourceId, (counts.get(edge.sourceId) ?? 0) + 1);
      counts.set(edge.targetId, (counts.get(edge.targetId) ?? 0) + 1);
    }
    return counts;
  }, [baseLayout.positionedEdges]);

  const neighborIdsByEntity = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const edge of baseLayout.positionedEdges) {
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
  }, [baseLayout.positionedEdges]);

  const visibleNodes = useMemo(() => {
    const needle = filterText.trim().toLowerCase();
    const focusedNeighbors =
      focusedEntityId !== null
        ? (neighborIdsByEntity.get(focusedEntityId) ?? new Set<string>())
        : null;
    return baseLayout.positionedNodes
      .filter((node) => {
        const id = String(node.entity.id);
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
        if (
          focusedEntityId !== null &&
          id !== focusedEntityId &&
          !focusedNeighbors?.has(id)
        ) {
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
    focusedEntityId,
    neighborIdsByEntity,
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
      baseLayout.positionedEdges.filter(
        (edge) =>
          visiblePosById.has(edge.sourceId) &&
          visiblePosById.has(edge.targetId),
      ),
    [baseLayout.positionedEdges, visiblePosById],
  );

  const entityCount = modelStats?.entities ?? built.graphData.entities.length;
  const factCount = modelStats?.facts ?? built.graphData.facts.length;
  const statsLabel = t.graphStatsFormat
    .replace("{nodes}", String(entityCount))
    .replace("{edges}", String(factCount));

  const activateGraphNode = (
    node: PositionedGraphNode,
    openInNewTab = false,
  ): void => {
    if (node.targetNodeId !== undefined) {
      onSelectNode(node.targetNodeId, { openInNewTab });
    } else if (node.targetEvidenceId !== undefined) {
      onSelectEvidenceCard?.(node.targetEvidenceId);
    }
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
    if ((event.target as Element).closest("[data-graph-node-id]") !== null) {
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
        <div className="flex flex-wrap items-center gap-2">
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
              className="min-h-7 w-44 rounded-lg border pl-7 pr-2 py-1 text-xs"
              style={{
                backgroundColor: "var(--surface-elevated)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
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
              {t.graphMode2d} · {statsLabel}
            </span>
          </span>

          {focusedEntityId !== null && (
            <button
              type="button"
              data-testid="kveria-graph-clear-focus"
              onClick={() => setFocusedEntityId(null)}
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

      {built.graphData.entities.length === 0 ? (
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
            role="application"
            aria-label={t.graphRegionLabel}
            viewBox={`0 0 ${DEFAULT_CANVAS_WIDTH} ${DEFAULT_CANVAS_HEIGHT}`}
            className="h-full min-h-64 w-full flex-1 select-none"
            onWheel={handleSvgWheel}
            onPointerDown={handleBackgroundPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerCancel={handleSvgPointerUp}
          >
            <g transform={viewTransform}>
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
                return (
                  <line
                    key={edge.key}
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    stroke={
                      isHighlighted
                        ? "var(--accent-primary)"
                        : "var(--md-outline)"
                    }
                    strokeWidth={isHighlighted ? 2 : 1.4}
                    strokeDasharray={
                      edge.predicate === "tagged"
                        ? "3 3"
                        : edge.predicate === "groups" ||
                            edge.predicate === "cites"
                          ? "6 4"
                          : undefined
                    }
                    strokeOpacity={isDimmed ? 0.25 : 0.78}
                  />
                );
              })}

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
                    <title>{`${node.entity.type}: ${node.label}`}</title>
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

              <g pointerEvents="none">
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
            className="pointer-events-none absolute bottom-2 left-3 rounded-md border px-2.5 py-1 text-[11px]"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-muted)",
            }}
          >
            {t.graphInteractionLegend}
          </div>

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

              {contextNode.entity.type.toLowerCase() !== "folder" &&
                (contextNode.targetNodeId !== undefined ||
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

              {contextNode.entity.type.toLowerCase() !== "folder" &&
                contextNode.targetNodeId !== undefined &&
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

              {contextNode.entity.type.toLowerCase() !== "folder" &&
                contextNode.targetNodeId !== undefined &&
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

              {contextNode.entity.type.toLowerCase() !== "folder" &&
                contextNode.targetNodeId !== undefined &&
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
                  setFocusedEntityId((prev) => (prev === id ? null : id));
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
