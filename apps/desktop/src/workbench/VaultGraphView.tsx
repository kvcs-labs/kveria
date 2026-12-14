import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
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
  isValidHexColor,
  type AccentSeedId,
  type LocaleId,
  type VaultFileGroup,
  type VaultItemCustomization,
} from "@kveria/core";
import { getWorkbenchTranslations } from "./i18n.ts";
import { IconNetwork } from "./Icons.tsx";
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
  readonly onSelectNode: (nodeId: string) => void;
  readonly onSelectEvidenceCard?: (cardId: string) => void;
}

/** Positioned 2D node produced by `computeDeterministic2dGraphLayout`. */
export interface PositionedGraphNode {
  readonly entity: KgEntity;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly targetNodeId?: string;
  readonly targetEvidenceId?: string;
  readonly tint: AccentSeedId | "default";
}

/** Positioned 2D edge produced by `computeDeterministic2dGraphLayout`. */
export interface PositionedGraphEdge {
  readonly key: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly predicate: string;
}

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
 * Computes a deterministic, collision-avoiding 2D radial-ring layout for SVG
 * rendering in both SSR and headless browsers when WebGL is unavailable.
 *
 * Complexity: Time `O(V + E)`, Space `O(V + E)`.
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
  const positionedNodes: PositionedGraphNode[] = [];
  const posById = new Map<string, { readonly x: number; readonly y: number }>();

  for (let i = 0; i < count; i += 1) {
    const entity = entities[i]!;
    const angle = count === 1 ? 0 : (i / count) * Math.PI * 2 - Math.PI / 2;
    const ringScale =
      entity.type === "Folder" || entity.type === "Cluster"
        ? 0.24
        : entity.type === "Tag" || entity.type === "Evidence"
          ? 0.42
          : 0.34;
    const rx = count === 1 ? 0 : Math.min(width, height) * ringScale;
    const x = Math.round((cx + Math.cos(angle) * rx) * 10) / 10;
    const y = Math.round((cy + Math.sin(angle) * rx) * 10) / 10;
    const entityKey = String(entity.id);
    posById.set(entityKey, { x, y });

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
      entity.type === "Cluster" || entity.type === "Folder" ? 11 : 8;

    positionedNodes.push({
      entity,
      label: pickLabel(entity.labels, locale),
      x,
      y,
      radius,
      targetNodeId: explorerNodeIdByEntityId.get(entityKey),
      targetEvidenceId: evidenceCardIdByEntityId.get(entityKey),
      tint,
    });
  }

  const positionedEdges: PositionedGraphEdge[] = [];
  for (let i = 0; i < facts.length; i += 1) {
    const fact = facts[i]!;
    const from = posById.get(String(fact.source));
    const to = posById.get(String(fact.target));
    if (from !== undefined && to !== undefined) {
      positionedEdges.push({
        key: `${String(fact.source)}->${String(fact.target)}:${fact.predicate}:${i}`,
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        predicate: fact.predicate,
      });
    }
  }

  return { positionedNodes, positionedEdges };
}

/**
 * Checks whether the current browser/Electron environment supports WebGL.
 *
 * @returns `true` when WebGL2 or WebGL context creation succeeds.
 */
export function detectWebGLSupport(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

/**
 * Interactive Vault Knowledge Graph backed by `@vectojs/knowledge-graph/model`
 * (`MemoryDataSource` + `KnowledgeGraphModel`), supporting `2D` (`FixedZLayout` +
 * deterministic JSX `<svg>`) and `3D` (`KnowledgeGraphSession` + `Three.js` WebGL)
 * modes with an automatic accessible SVG & button fallback.
 *
 * @param props Vault items, groups, evidence cards, and node click callbacks.
 * @returns Accessible Knowledge Graph panel.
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
}: VaultGraphViewProps) {
  const t = getWorkbenchTranslations(locale);
  const [renderMode, setRenderMode] = useState<"2d" | "3d">("2d");
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [modelStats, setModelStats] = useState<{
    readonly entities: number;
    readonly facts: number;
  } | null>(null);
  const threeHostRef = useRef<HTMLDivElement | null>(null);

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

  // Materialize a real KnowledgeGraphModel over MemoryDataSource synchronously
  // for counts and asynchronously bootstrap seed focus IDs.
  const kgModel = useMemo(() => {
    const source = new MemoryDataSource(built.graphData);
    return new KnowledgeGraphModel({ source, lang: locale });
  }, [built.graphData, locale]);

  useEffect(() => {
    let active = true;
    const seedIds = built.graphData.entities.slice(0, 12).map((e) => e.id);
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

  // Mount Three.js + KnowledgeGraphSession in 3D mode when WebGL is available.
  useEffect(() => {
    if (renderMode !== "3d") {
      setWebglUnavailable(false);
      return;
    }
    const container = threeHostRef.current;
    if (container === null || !detectWebGLSupport()) {
      setWebglUnavailable(true);
      return;
    }

    let disposed = false;
    let rafId = 0;
    let cleanup: (() => void) | undefined;

    void (async () => {
      try {
        const [{ KnowledgeGraphSession }, THREE] = await Promise.all([
          import("@vectojs/knowledge-graph"),
          import("three"),
        ]);
        if (disposed) {
          return;
        }
        const source = new MemoryDataSource(built.graphData);
        const renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: true,
        });
        const width = Math.max(container.clientWidth || 260, 220);
        const height = 220;
        renderer.setSize(width, height);
        container.replaceChildren(renderer.domElement);

        const session = new KnowledgeGraphSession({
          domElement: renderer.domElement,
          source,
          mode: "3d",
          lang: locale,
          onSelect: (entity) => {
            if (entity === null) {
              return;
            }
            const targetNodeId = built.explorerNodeIdByEntityId.get(
              String(entity.id),
            );
            if (targetNodeId !== undefined) {
              onSelectNode(targetNodeId);
              return;
            }
            const targetEvidenceId = built.evidenceCardIdByEntityId.get(
              String(entity.id),
            );
            if (targetEvidenceId !== undefined) {
              onSelectEvidenceCard?.(targetEvidenceId);
            }
          },
        });
        session.loadSnapshot(built.graphData);
        const scene = new THREE.Scene();
        session.attach(scene);
        session.setSize(width, height);

        const stepLoop = (): void => {
          if (disposed) {
            return;
          }
          const settled = session.tick(1);
          session.render(renderer, scene);
          if (!settled) {
            rafId = window.requestAnimationFrame(stepLoop);
          }
        };
        rafId = window.requestAnimationFrame(stepLoop);

        cleanup = () => {
          window.cancelAnimationFrame(rafId);
          session.dispose();
          renderer.dispose();
          container.replaceChildren();
        };
      } catch {
        if (!disposed) {
          setWebglUnavailable(true);
        }
      }
    })();

    return () => {
      disposed = true;
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
      cleanup?.();
    };
  }, [renderMode, built, locale, onSelectNode, onSelectEvidenceCard]);

  const layout2d = useMemo(
    () =>
      computeDeterministic2dGraphLayout({
        entities: built.graphData.entities,
        facts: built.graphData.facts,
        locale,
        width: 280,
        height: 210,
        explorerNodeIdByEntityId: built.explorerNodeIdByEntityId,
        evidenceCardIdByEntityId: built.evidenceCardIdByEntityId,
        pathByEntityId: built.pathByEntityId,
        itemCustomizations,
        fileGroups,
      }),
    [built, locale, itemCustomizations, fileGroups],
  );

  const entityCount = modelStats?.entities ?? built.graphData.entities.length;
  const factCount = modelStats?.facts ?? built.graphData.facts.length;
  const statsLabel = t.graphStatsFormat
    .replace("{nodes}", String(entityCount))
    .replace("{edges}", String(factCount));

  const activateGraphNode = (node: PositionedGraphNode): void => {
    if (node.targetNodeId !== undefined) {
      onSelectNode(node.targetNodeId);
    } else if (node.targetEvidenceId !== undefined) {
      onSelectEvidenceCard?.(node.targetEvidenceId);
    }
  };

  return (
    <div
      data-testid="kveria-vault-graph-view"
      aria-label={t.graphRegionLabel}
      className="space-y-2 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span
          className="inline-flex items-center gap-1 text-[11px] font-medium"
          style={{ color: "var(--text-muted)" }}
        >
          <IconNetwork size={12} />
          <span data-testid="kveria-graph-stats">{statsLabel}</span>
        </span>
        <div
          className="inline-flex gap-1"
          role="group"
          aria-label={t.graphRegionLabel}
        >
          <button
            type="button"
            data-testid="kveria-graph-mode-2d"
            aria-pressed={renderMode === "2d"}
            onClick={() => setRenderMode("2d")}
            className="kveria-btn px-2 py-0.5 text-[11px] font-semibold"
            style={{
              backgroundColor:
                renderMode === "2d"
                  ? "var(--md-primary-container)"
                  : "var(--surface-elevated)",
              borderColor:
                renderMode === "2d"
                  ? "var(--accent-primary)"
                  : "var(--border-subtle)",
            }}
          >
            {t.graphMode2d}
          </button>
          <button
            type="button"
            data-testid="kveria-graph-mode-3d"
            aria-pressed={renderMode === "3d"}
            onClick={() => setRenderMode("3d")}
            className="kveria-btn px-2 py-0.5 text-[11px] font-semibold"
            style={{
              backgroundColor:
                renderMode === "3d"
                  ? "var(--md-primary-container)"
                  : "var(--surface-elevated)",
              borderColor:
                renderMode === "3d"
                  ? "var(--accent-primary)"
                  : "var(--border-subtle)",
            }}
          >
            {t.graphMode3d}
          </button>
        </div>
      </div>

      {built.graphData.entities.length === 0 ? (
        <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
          {t.graphEmpty}
        </p>
      ) : (
        <>
          {renderMode === "3d" && (
            <div
              ref={threeHostRef}
              data-testid="kveria-vault-graph-3d-host"
              className={
                webglUnavailable
                  ? "hidden"
                  : "h-52 w-full overflow-hidden rounded-xl border"
              }
              style={{
                borderColor: "var(--border-subtle)",
                backgroundColor: "var(--surface-elevated)",
              }}
            />
          )}

          {webglUnavailable && renderMode === "3d" && (
            <p
              role="status"
              data-testid="kveria-graph-webgl-fallback"
              className="rounded-lg border px-2 py-1 text-[11px]"
              style={{
                borderColor: "var(--border-subtle)",
                backgroundColor: "var(--surface-elevated)",
                color: "var(--text-muted)",
              }}
            >
              {t.graphWebglFallbackNotice}
            </p>
          )}

          {(renderMode === "2d" || webglUnavailable) && (
            <div
              className="overflow-hidden rounded-xl border p-1"
              style={{
                borderColor: "var(--border-subtle)",
                backgroundColor: "var(--surface-elevated)",
              }}
            >
              <svg
                data-testid="kveria-vault-graph-svg"
                role="img"
                aria-label={t.graphRegionLabel}
                viewBox="0 0 280 210"
                className="h-52 w-full"
              >
                {layout2d.positionedEdges.map((edge) => (
                  <line
                    key={edge.key}
                    x1={edge.x1}
                    y1={edge.y1}
                    x2={edge.x2}
                    y2={edge.y2}
                    stroke="var(--md-outline-variant)"
                    strokeWidth={1.2}
                    strokeOpacity={0.75}
                  />
                ))}
                {layout2d.positionedNodes.map((node) => {
                  const isActive =
                    node.targetNodeId !== undefined &&
                    node.targetNodeId === activeNodeId;
                  return (
                    <g
                      key={String(node.entity.id)}
                      data-graph-node-id={String(node.entity.id)}
                      className="cursor-pointer"
                      onClick={() => activateGraphNode(node)}
                    >
                      <title>{`${node.entity.type}: ${node.label}`}</title>
                      <circle
                        cx={node.x}
                        cy={node.y}
                        r={isActive ? node.radius + 2 : node.radius}
                        fill={
                          isActive
                            ? "var(--accent-primary)"
                            : "var(--md-secondary-container)"
                        }
                        stroke="var(--accent-primary)"
                        strokeWidth={isActive ? 2 : 1.2}
                      />
                      <text
                        x={node.x}
                        y={node.y + node.radius + 10}
                        textAnchor="middle"
                        fontSize={9}
                        fill="var(--text-primary)"
                      >
                        {node.label.length > 16
                          ? `${node.label.slice(0, 15)}…`
                          : node.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}

          <ul
            aria-label={t.graphNodeListLabel}
            data-testid="kveria-vault-graph-node-list"
            className="flex flex-wrap gap-1 pt-0.5"
          >
            {layout2d.positionedNodes.map((node) => {
              const isActionable =
                node.targetNodeId !== undefined ||
                node.targetEvidenceId !== undefined;
              const isActive =
                node.targetNodeId !== undefined &&
                node.targetNodeId === activeNodeId;
              return (
                <li key={String(node.entity.id)}>
                  <button
                    type="button"
                    disabled={!isActionable}
                    data-testid={`kveria-graph-node-btn-${String(node.entity.id)}`}
                    data-kveria-tint={node.tint}
                    style={
                      isValidHexColor(node.tint)
                        ? ({
                            "--kveria-tint-color": node.tint,
                          } as CSSProperties)
                        : undefined
                    }
                    onClick={() => activateGraphNode(node)}
                    className="kveria-pill-chip px-2 py-0.5 text-[11px] font-medium disabled:opacity-75"
                    data-active={isActive ? "true" : "false"}
                  >
                    <span className="opacity-70">{node.entity.type}:</span>
                    <span>{node.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
