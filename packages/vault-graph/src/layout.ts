import {
  ForceLayoutRunner,
  type ForceLayoutSnapshot,
} from "@kveria/canvas-surface";
import type {
  ForceLayout2DOptions,
  GraphData as PhysicsGraphData,
  GraphLink,
  NodeId,
} from "@vectojs/graph-layout";
import type {
  LocaleId,
  VaultFileGroup,
  VaultItemCustomization,
} from "@kveria/core";
import { projectPositionedGraph } from "./graph-data.ts";
import type {
  GraphEntity,
  GraphFact,
  GraphNodeSemanticMeta,
  GraphEdgeSemanticMeta,
  GraphProjectionCluster,
  PositionedGraphCluster,
  PositionedGraphEdge,
  PositionedGraphNode,
} from "./types.ts";

/** Default deterministic physics seed shared across runtimes and SSR layout. */
export const DEFAULT_GRAPH_LAYOUT_SEED = 1;

/** Default physics iterations executed per animation frame by the graph runtime. */
export const DEFAULT_GRAPH_LAYOUT_STEP_BUDGET = 4;

/** Options accepted by {@link GraphLayoutEngine}. */
export interface GraphLayoutEngineOptions extends ForceLayout2DOptions {
  /** Maximum synchronous simulation ticks per {@link GraphLayoutEngine.step}. Defaults to `4`. */
  readonly stepBudget?: number;
  /** Optional deterministic prewarm ticks executed after setting a fresh graph. Defaults to `0`. */
  readonly prewarmIterations?: number;
  /** Called after graph mutations, pin changes, reheats, and simulation steps. */
  readonly onUpdate?: (snapshot: ForceLayoutSnapshot) => void;
}

const GRAPH_LAYOUT_PHYSICS_DEFAULTS: ForceLayout2DOptions = {
  repulsion: 420,
  collisionRadius: 20,
  linkDistance: 96,
  linkStrength: 0.34,
  centerStrength: 0.035,
  velocityDecay: 0.56,
  theta: 0.9,
  alphaDecay: 0.045,
  alphaMin: 0.001,
  seed: DEFAULT_GRAPH_LAYOUT_SEED,
};

interface LayoutLinkRecord {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly predicate: string;
}

/**
 * Deterministic incremental 2D force-layout engine powered by
 * `@vectojs/graph-layout`'s `ForceLayout2D` through `ForceLayoutRunner`.
 *
 * Supports incremental node/link append and removal without resetting
 * surviving positions, pin/drag/reheat controls, live interleaved position
 * reads, and deterministic seeded initial placement. It owns no timers; hosts
 * drive {@link step} and redraw while {@link isActive} remains true.
 */
export class GraphLayoutEngine {
  /** Per-frame synchronous simulation tick budget. */
  public readonly stepBudget: number;
  private readonly runner: ForceLayoutRunner;
  private readonly prewarmIterations: number;
  private nodeIds = new Set<string>();
  private linksById = new Map<string, LayoutLinkRecord>();
  private readonly pinned = new Set<string>();
  private disposed = false;

  /**
   * Creates a layout engine.
   *
   * @param options Physics overrides, step budget, prewarm ticks and update callback.
   */
  constructor(options: GraphLayoutEngineOptions = {}) {
    const { stepBudget, prewarmIterations, onUpdate, ...physicsOverrides } =
      options;
    this.stepBudget =
      typeof stepBudget === "number" &&
      Number.isFinite(stepBudget) &&
      stepBudget >= 1
        ? Math.floor(stepBudget)
        : DEFAULT_GRAPH_LAYOUT_STEP_BUDGET;
    this.prewarmIterations =
      typeof prewarmIterations === "number" &&
      Number.isFinite(prewarmIterations) &&
      prewarmIterations > 0
        ? Math.floor(prewarmIterations)
        : 0;
    this.runner = new ForceLayoutRunner({
      ...GRAPH_LAYOUT_PHYSICS_DEFAULTS,
      ...physicsOverrides,
      seed: physicsOverrides.seed ?? DEFAULT_GRAPH_LAYOUT_SEED,
      stepBudget: this.stepBudget,
      ...(onUpdate !== undefined ? { onUpdate } : {}),
    });
  }

  /** Number of nodes currently simulated. */
  get nodeCount(): number {
    return this.disposed ? 0 : this.runner.nodeCount;
  }

  /** Whether simulation temperature remains active. */
  get isActive(): boolean {
    return !this.disposed && this.runner.isActive;
  }

  /** Whether the engine has been disposed. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Returns the pinned node identifiers in deterministic insertion order. */
  getPinnedNodeIds(): readonly string[] {
    return [...this.pinned];
  }

  /**
   * Checks whether a node is currently pinned.
   *
   * @param id Node identifier.
   * @returns `true` when pinned.
   */
  isPinned(id: string): boolean {
    return this.pinned.has(id);
  }

  /**
   * Incrementally synchronizes the simulation with semantic entities and facts.
   *
   * Existing nodes keep positions and pins; removed nodes/links are deleted;
   * newly introduced nodes and links are appended atomically through the
   * `ForceLayout2D` append API. Self-links and links referencing unknown
   * endpoints are excluded from physics while remaining available to the
   * projection layer.
   *
   * Complexity: Time `O(V + E)` for `V` entities and `E` facts plus incremental
   * `ForceLayout2D` topology updates; Space `O(V + E)`.
   *
   * @param entities Semantic entities.
   * @param facts Semantic facts.
   * @param options Whether to run the initial deterministic prewarm on first set.
   * @returns `true` when topology changed.
   */
  syncGraph(
    entities: readonly GraphEntity[],
    facts: readonly GraphFact[],
    options: { readonly prewarm?: boolean } = {},
  ): boolean {
    if (this.disposed) {
      return false;
    }
    const nextNodeIds = new Set<string>();
    for (const entity of entities) {
      nextNodeIds.add(String(entity.id));
    }

    const nextLinks = new Map<string, LayoutLinkRecord>();
    const tripleCounts = new Map<string, number>();
    for (const fact of facts) {
      const source = String(fact.source);
      const target = String(fact.target);
      if (
        source === target ||
        !nextNodeIds.has(source) ||
        !nextNodeIds.has(target)
      ) {
        continue;
      }
      const base = `${source}\u0000${target}\u0000${fact.predicate}`;
      const ordinal = tripleCounts.get(base) ?? 0;
      tripleCounts.set(base, ordinal + 1);
      const id = `${base}\u0000${ordinal}`;
      if (!nextLinks.has(id)) {
        nextLinks.set(id, {
          id,
          source,
          target,
          predicate: fact.predicate,
        });
      }
    }

    const isInitial = this.nodeIds.size === 0 && this.linksById.size === 0;
    if (isInitial && nextNodeIds.size === 0 && nextLinks.size === 0) {
      return false;
    }

    if (isInitial) {
      const graphData: PhysicsGraphData = {
        nodes: entities.map((entity) => ({
          id: String(entity.id),
          entityType: entity.type,
        })),
        links: [...nextLinks.values()].map(toPhysicsLink),
      };
      this.nodeIds = nextNodeIds;
      this.linksById = nextLinks;
      this.runner.setGraph(graphData);
      if (options.prewarm !== false && this.prewarmIterations > 0) {
        let remaining = this.prewarmIterations;
        while (remaining > 0) {
          const chunk = Math.min(remaining, this.stepBudget);
          this.runner.step(chunk);
          remaining -= chunk;
        }
      }
      return true;
    }

    let changed = false;
    const removedNodeIds: string[] = [];
    for (const id of this.nodeIds) {
      if (!nextNodeIds.has(id)) {
        removedNodeIds.push(id);
      }
    }
    if (removedNodeIds.length > 0) {
      this.runner.removeNodes(removedNodeIds);
      for (const id of removedNodeIds) {
        this.nodeIds.delete(id);
        this.pinned.delete(id);
      }
      changed = true;
    }

    const removedLinkIds: string[] = [];
    for (const id of this.linksById.keys()) {
      if (!nextLinks.has(id)) {
        removedLinkIds.push(id);
      }
    }
    if (removedLinkIds.length > 0) {
      this.runner.removeLinks(removedLinkIds);
      for (const id of removedLinkIds) {
        this.linksById.delete(id);
      }
      changed = true;
    }

    const newNodes = entities
      .filter((entity) => !this.nodeIds.has(String(entity.id)))
      .map((entity) => ({
        id: String(entity.id),
        entityType: entity.type,
      }));
    for (const node of newNodes) {
      this.nodeIds.add(String(node.id));
    }

    const newLinks = [...nextLinks.values()].filter(
      (link) => !this.linksById.has(link.id),
    );
    for (const link of newLinks) {
      this.linksById.set(link.id, link);
    }

    if (newNodes.length > 0 || newLinks.length > 0) {
      this.runner.appendGraph({
        nodes: newNodes,
        links: newLinks.map(toPhysicsLink),
      });
      changed = true;
    }

    if (changed) {
      this.runner.reheat(0.35);
    }
    return changed;
  }

  /**
   * Advances the simulation within the configured per-frame tick budget.
   *
   * @param iterations Optional requested iteration count clamped to `stepBudget`.
   * @returns `true` while simulation temperature remains active.
   */
  step(iterations?: number): boolean {
    if (this.disposed) {
      return false;
    }
    return this.runner.step(iterations);
  }

  /**
   * Reheats the simulation so positions relax again.
   *
   * @param alpha Reheat temperature in `(0, 1]`.
   */
  reheat(alpha = 0.65): void {
    if (this.disposed) {
      return;
    }
    this.runner.reheat(alpha);
  }

  /**
   * Pins a node at absolute world coordinates.
   *
   * @param id Node identifier.
   * @param x World X coordinate.
   * @param y World Y coordinate.
   */
  pinNode(id: string, x: number, y: number): void {
    if (this.disposed || !this.nodeIds.has(id)) {
      return;
    }
    this.runner.pinNode(id, x, y);
    this.pinned.add(id);
  }

  /**
   * Unpins a node on both axes.
   *
   * @param id Node identifier.
   */
  unpinNode(id: string): void {
    if (this.disposed) {
      return;
    }
    this.runner.unpinNode(id);
    this.pinned.delete(id);
  }

  /**
   * Clears all node pins.
   */
  unpinAll(): void {
    if (this.disposed) {
      return;
    }
    for (const id of [...this.pinned]) {
      this.runner.unpinNode(id);
    }
    this.pinned.clear();
  }

  /**
   * Begins dragging a node, pinning it and reheating its neighborhood.
   *
   * @param id Node identifier.
   * @param x World X coordinate.
   * @param y World Y coordinate.
   */
  beginDrag(id: string, x: number, y: number): void {
    if (this.disposed || !this.nodeIds.has(id)) {
      return;
    }
    this.runner.beginDrag(id, x, y);
    this.pinned.add(id);
  }

  /**
   * Moves a dragged pinned node without reheating every pointer move.
   *
   * @param id Node identifier.
   * @param x World X coordinate.
   * @param y World Y coordinate.
   */
  dragTo(id: string, x: number, y: number): void {
    if (this.disposed || !this.nodeIds.has(id)) {
      return;
    }
    this.runner.dragTo(id, x, y);
    if (!this.pinned.has(id)) {
      this.runner.pinNode(id, x, y);
      this.pinned.add(id);
    }
  }

  /**
   * Ends a node drag.
   *
   * @param id Node identifier.
   * @param keepPinned Whether to keep the node pinned after release. Defaults to `true`.
   */
  endDrag(id: string, keepPinned = true): void {
    if (this.disposed) {
      return;
    }
    if (keepPinned) {
      if (this.pinned.has(id)) {
        const pos = this.runner.getNodePosition(id);
        if (pos !== null) {
          this.runner.pinNode(id, pos.x, pos.y);
        }
      }
      return;
    }
    this.runner.endDrag(id);
    this.pinned.delete(id);
  }

  /**
   * Reads the current position of one node.
   *
   * @param id Node identifier.
   * @returns Position or `null` when absent.
   */
  getNodePosition(
    id: string,
  ): { readonly x: number; readonly y: number } | null {
    if (this.disposed) {
      return null;
    }
    const position = this.runner.getNodePosition(id);
    return position === null ? null : { x: position.x, y: position.y };
  }

  /**
   * Returns node ids in simulation position order.
   *
   * @returns Node ids.
   */
  getNodeIds(): readonly NodeId[] {
    if (this.disposed) {
      return [];
    }
    return this.runner.getNodeIds();
  }

  /**
   * Returns a stable index for a node in the live interleaved position array.
   *
   * @param id Node identifier.
   * @returns Index, or `undefined` when absent.
   */
  getNodeIndex(id: string): number | undefined {
    if (this.disposed) {
      return undefined;
    }
    return this.runner.getNodeIndex(id);
  }

  /**
   * Returns the live interleaved XY position view.
   *
   * @returns Live positions array.
   */
  getLivePositions(): Float32Array {
    if (this.disposed) {
      return new Float32Array(0);
    }
    return this.runner.getLivePositions();
  }

  /**
   * Returns a deterministic layout snapshot.
   *
   * @returns Current layout snapshot.
   */
  getSnapshot(): ForceLayoutSnapshot {
    if (this.disposed) {
      return { nodes: [], active: false, frame: 0 };
    }
    return this.runner.getSnapshot();
  }

  /**
   * Releases simulation resources. Idempotent.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.nodeIds.clear();
    this.linksById.clear();
    this.pinned.clear();
    this.runner.dispose();
  }
}

function toPhysicsLink(record: LayoutLinkRecord): GraphLink {
  return {
    id: record.id,
    source: record.source,
    target: record.target,
    predicate: record.predicate,
  };
}

/** Options accepted by {@link computeDeterministic2dGraphLayout}. */
export interface DeterministicGraphLayoutOptions {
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
  /** Optional cluster definitions. */
  readonly clusters?: readonly GraphProjectionCluster[];
  /** Optional semantic node metadata. */
  readonly nodeMetaByEntityId?: ReadonlyMap<string, GraphNodeSemanticMeta>;
  /** Optional semantic edge metadata by fact index. */
  readonly edgeMetaByFactIndex?: readonly GraphEdgeSemanticMeta[];
  /** Deterministic seed. Defaults to `1`. */
  readonly seed?: number;
  /** Maximum simulation iterations used to settle the layout. Defaults to `400`. */
  readonly maxIterations?: number;
}

/**
 * Computes a deterministic, force-relaxed 2D layout for SSR and static
 * snapshots using `@vectojs/graph-layout`'s Barnes-Hut `ForceLayout2D` through
 * {@link GraphLayoutEngine}. Supports arbitrary graph sizes without an O(V²)
 * host pair loop.
 *
 * Complexity: Time `O(K * (V log V + E))` with bounded iteration count `K`,
 * Space `O(V + E + C)`.
 *
 * @param options Graph entities/facts, viewport metadata maps, customization and cluster definitions.
 * @returns Positioned 2D graph nodes, connecting edges, and cluster hulls.
 */
export function computeDeterministic2dGraphLayout(
  options: DeterministicGraphLayoutOptions,
): {
  readonly positionedNodes: readonly PositionedGraphNode[];
  readonly positionedEdges: readonly PositionedGraphEdge[];
  readonly positionedClusters: readonly PositionedGraphCluster[];
} {
  const engine = new GraphLayoutEngine({
    seed: options.seed ?? DEFAULT_GRAPH_LAYOUT_SEED,
    stepBudget: 1000,
  });
  try {
    engine.syncGraph(options.entities, options.facts, { prewarm: false });
    const maxIterations = Math.max(1, Math.floor(options.maxIterations ?? 400));
    let remaining = maxIterations;
    while (engine.isActive && remaining > 0) {
      const chunk = Math.min(remaining, 100);
      engine.step(chunk);
      remaining -= chunk;
    }
    const positions = engine.getLivePositions();
    const indexById = new Map<string, number>();
    for (const id of engine.getNodeIds()) {
      const index = engine.getNodeIndex(String(id));
      if (index !== undefined) {
        indexById.set(String(id), index);
      }
    }
    return projectPositionedGraph({
      entities: options.entities,
      facts: options.facts,
      locale: options.locale,
      itemCustomizations: options.itemCustomizations,
      fileGroups: options.fileGroups,
      explorerNodeIdByEntityId: options.explorerNodeIdByEntityId,
      evidenceCardIdByEntityId: options.evidenceCardIdByEntityId,
      pathByEntityId: options.pathByEntityId,
      clusters: options.clusters,
      nodeMetaByEntityId: options.nodeMetaByEntityId,
      edgeMetaByFactIndex: options.edgeMetaByFactIndex,
      getPosition: (entityId) => {
        const index = indexById.get(entityId);
        if (index === undefined) {
          return undefined;
        }
        return {
          x: positions[index * 2] ?? 0,
          y: positions[index * 2 + 1] ?? 0,
        };
      },
    });
  } finally {
    engine.dispose();
  }
}
