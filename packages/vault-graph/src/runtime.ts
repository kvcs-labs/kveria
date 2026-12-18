import {
  resolveGraphCanvasConfig,
  resolveGraphNodeRadius,
  type GraphCanvasConfig,
  type LocaleId,
  type ResolvedGraphCanvasConfig,
  type VaultFileGroup,
  type VaultItemCustomization,
} from "@kveria/core";
import { CanvasViewport, type ViewportBounds } from "@kveria/canvas-surface";
import {
  DEFAULT_GRAPH_LAYOUT_SEED,
  DEFAULT_GRAPH_LAYOUT_STEP_BUDGET,
  GraphLayoutEngine,
  resolveGraphPhysicsForceOptions,
  type GraphLayoutEngineOptions,
} from "./layout.ts";
import { computeLabelLodTier, projectPositionedGraph } from "./graph-data.ts";
import type {
  BuiltVaultKnowledgeGraph,
  GraphLabelLodTier,
  GraphLayerMode,
  GraphProjectionSnapshot,
  GraphProjectionTmsStatus,
  PositionedGraphCluster,
  PositionedGraphEdge,
  PositionedGraphNode,
} from "./types.ts";

/** Filter, layer, and focus controls applied to the graph scene projection. */
export interface GraphFilterState {
  /** Active layer visibility mode. */
  readonly layerMode: GraphLayerMode;
  /** Whether disconnected nodes remain visible. */
  readonly showOrphans: boolean;
  /** Whether tag nodes remain visible. */
  readonly showTags: boolean;
  /** Whether invalidated edges remain visible. */
  readonly showInvalidated: boolean;
  /** Case-insensitive search text over node labels and entity types. */
  readonly filterText: string;
  /** Global or N-hop local focus mode. */
  readonly scopeMode: "global" | "local";
  /** Hop depth used in local focus mode. */
  readonly localDepth: number;
  /** Optional explicit focus node identifier. */
  readonly focusedEntityId: string | null;
}

/** Default graph panel filter state. */
export const DEFAULT_GRAPH_FILTERS: GraphFilterState = {
  layerMode: "l0_l1",
  showOrphans: true,
  showTags: true,
  showInvalidated: false,
  filterText: "",
  scopeMode: "global",
  localDepth: 2,
  focusedEntityId: null,
};

/** Inputs synchronized into {@link VaultGraphRuntime}. */
export interface VaultGraphRuntimeInputs {
  /** Built semantic graph data and metadata maps. */
  readonly built: BuiltVaultKnowledgeGraph;
  /** Active locale. */
  readonly locale: LocaleId;
  /** Per-item customizations used for tints/icons. */
  readonly itemCustomizations: Readonly<Record<string, VaultItemCustomization>>;
  /** File groups used for cluster tint fallback. */
  readonly fileGroups: readonly VaultFileGroup[];
  /** Active explorer node identifier. */
  readonly activeNodeId: string | null;
  /** Active note path used for local graph centering. */
  readonly activeNotePath: string | null;
  /** Optional backend projection snapshot (for hidden invalidated counts). */
  readonly projection?: GraphProjectionSnapshot | null;
}

/** Visible scene projection produced by {@link VaultGraphRuntime.getProjection}. */
export interface GraphSceneProjection {
  /** Visible nodes in deterministic semantic order. */
  readonly nodes: readonly PositionedGraphNode[];
  /** Visible edges whose endpoints are both visible. */
  readonly edges: readonly PositionedGraphEdge[];
  /** Cluster hulls computed from visible members. */
  readonly clusters: readonly PositionedGraphCluster[];
  /** Invalidated edges hidden under the current filter state. */
  readonly hiddenInvalidatedCount: number;
  /** Total positioned nodes before filtering. */
  readonly allNodeCount: number;
  /** Total positioned edges before filtering. */
  readonly allEdgeCount: number;
}

/** Node or edge hit-test result in screen coordinates. */
export type GraphHitTarget =
  | { readonly kind: "node"; readonly node: PositionedGraphNode }
  | { readonly kind: "edge"; readonly edge: PositionedGraphEdge }
  | null;

/** Pointer-down result returned by {@link VaultGraphRuntime.pointerDown}. */
export interface GraphPointerDownResult {
  /** Hit target under the pointer. */
  readonly target: GraphHitTarget;
  /** Whether a background pan gesture began. */
  readonly panning: boolean;
  /** Whether a node drag gesture began. */
  readonly draggingNode: boolean;
}

/** Pointer-move result returned by {@link VaultGraphRuntime.pointerMove}. */
export interface GraphPointerMoveResult {
  /** Whether a node drag moved or began dragging. */
  readonly dragged: boolean;
  /** Whether the viewport panned. */
  readonly panned: boolean;
  /** Whether a pending drag exceeded activation distance. */
  readonly moved: boolean;
}

/** Pointer-up result returned by {@link VaultGraphRuntime.pointerUp}. */
export interface GraphPointerUpResult {
  /** Node activated by a click (no drag). */
  readonly activateNodeId: string | null;
  /** Edge activated by a click. */
  readonly activateEdgeKey: string | null;
  /** Whether a node was repositioned/pinned by a drag. */
  readonly pinnedNodeId: string | null;
}

/** Options accepted by {@link VaultGraphRuntime}. */
export interface VaultGraphRuntimeOptions extends VaultGraphRuntimeInputs {
  /** Optional shared viewport; runtime creates/disposes one when omitted. */
  readonly viewport?: CanvasViewport;
  /** Optional initial filter state overrides. */
  readonly filters?: Partial<GraphFilterState>;
  /** Optional layout engine options overrides. */
  readonly layout?: GraphLayoutEngineOptions;
  /** Deterministic layout seed override. */
  readonly seed?: number;
  /** Per-frame physics step budget override. */
  readonly stepBudget?: number;
  /** Optional initial prewarm iteration count. */
  readonly prewarmIterations?: number;
  /** Called whenever a redraw or semantic state refresh is needed. */
  readonly onDirty?: (reason: string) => void;
  /** Called after interaction mutations that affect semantic projection. */
  readonly onStateChange?: (reason: string) => void;
  /** Optional resolved or user Graph configuration. */
  readonly graphConfig?: ResolvedGraphCanvasConfig | GraphCanvasConfig;
}

interface MutablePositionedNode {
  entity: PositionedGraphNode["entity"];
  label: string;
  x: number;
  y: number;
  radius: number;
  layer: PositionedGraphNode["layer"];
  mediaKind?: string | null;
  targetNodeId?: string;
  targetEvidenceId?: string;
  itemPath?: string;
  canonicalPath?: string | null;
  docId?: string | null;
  scopeId?: string | null;
  commitId?: string | null;
  tint: PositionedGraphNode["tint"];
  pinned: boolean;
}

interface MutablePositionedEdge {
  key: string;
  sourceId: string;
  targetId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  predicate: string;
  layer: PositionedGraphEdge["layer"];
  edgeKind: PositionedGraphEdge["edgeKind"];
  tmsStatus: GraphProjectionTmsStatus;
  commitId: string | null;
  docId: string | null;
  canonicalPath: string | null;
  evidence: PositionedGraphEdge["evidence"];
}

interface MutablePositionedCluster {
  clusterId: string;
  kind: PositionedGraphCluster["kind"];
  label: string;
  colorToken: PositionedGraphCluster["colorToken"];
  memberNodeIds: readonly string[];
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
}

type GraphGesture =
  | {
      readonly kind: "node";
      readonly pointerId: number;
      readonly entityId: string;
      readonly startX: number;
      readonly startY: number;
      readonly origX: number;
      readonly origY: number;
      moved: boolean;
      dragging: boolean;
    }
  | {
      readonly kind: "edge";
      readonly pointerId: number;
      readonly edgeKey: string;
      readonly startX: number;
      readonly startY: number;
      moved: boolean;
    }
  | {
      readonly kind: "pan";
      readonly pointerId: number;
      readonly startX: number;
      readonly startY: number;
      readonly origPanX: number;
      readonly origPanY: number;
    };

const DRAG_ACTIVATION_PX = 4;
const WHEEL_ZOOM_IN_FACTOR = 1.12;
const WHEEL_ZOOM_OUT_FACTOR = 0.89;
const MIN_FIT_PADDING = 24;

/**
 * Headless runtime owning the Vault Graph's incremental 2D force layout,
 * viewport camera, filtering, hit-testing and pointer gesture semantics.
 *
 * React wires DOM canvas events and UI state to this class; unit tests can
 * drive it deterministically without a browser.
 */
export class VaultGraphRuntime {
  /** Shared canvas viewport used by the surface host and graph layers. */
  public readonly viewport: CanvasViewport;
  private readonly ownsViewport: boolean;
  private readonly layoutEngine: GraphLayoutEngine;
  private readonly onDirty: ((reason: string) => void) | undefined;
  private readonly onStateChange: ((reason: string) => void) | undefined;
  private graphConfig: ResolvedGraphCanvasConfig;
  private readonly layoutSeedValue: number;
  private built: BuiltVaultKnowledgeGraph;
  private locale: LocaleId;
  private itemCustomizations: Readonly<Record<string, VaultItemCustomization>>;
  private fileGroups: readonly VaultFileGroup[];
  private activeNodeId: string | null;
  private activeNotePath: string | null;
  private projectionSnapshot: GraphProjectionSnapshot | null;
  private filters: GraphFilterState;

  private allNodes: MutablePositionedNode[] = [];
  private allEdges: MutablePositionedEdge[] = [];
  private nodeById = new Map<string, MutablePositionedNode>();
  private baseClusters: GraphProjectionClusterWithBounds[] = [];
  private visibleNodeIds = new Set<string>();
  private cache: GraphSceneProjection = {
    nodes: [],
    edges: [],
    clusters: [],
    hiddenInvalidatedCount: 0,
    allNodeCount: 0,
    allEdgeCount: 0,
  };
  private hoveredEntityId: string | null = null;
  private keyboardFocusedEntityId: string | null = null;
  private gesture: GraphGesture | null = null;
  private disposed = false;

  /**
   * Creates a graph runtime and performs deterministic initial layout.
   *
   * @param options Initial graph inputs, viewport, filters, and callbacks.
   */
  constructor(options: VaultGraphRuntimeOptions) {
    this.ownsViewport = options.viewport === undefined;
    this.viewport = options.viewport ?? new CanvasViewport();
    this.onDirty = options.onDirty;
    this.onStateChange = options.onStateChange;
    this.built = options.built;
    this.locale = options.locale;
    this.itemCustomizations = options.itemCustomizations;
    this.fileGroups = options.fileGroups;
    this.activeNodeId = options.activeNodeId;
    this.activeNotePath = options.activeNotePath;
    this.projectionSnapshot = options.projection ?? null;
    this.filters = { ...DEFAULT_GRAPH_FILTERS, ...(options.filters ?? {}) };
    this.graphConfig =
      options.graphConfig !== undefined &&
      "nodeTypeStyles" in options.graphConfig
        ? options.graphConfig
        : resolveGraphCanvasConfig({ user: options.graphConfig });

    const layoutOptions = options.layout ?? {};
    this.layoutSeedValue =
      layoutOptions.seed ??
      options.seed ??
      this.graphConfig.physics.seed ??
      DEFAULT_GRAPH_LAYOUT_SEED;
    this.layoutEngine = new GraphLayoutEngine({
      ...resolveGraphPhysicsForceOptions(
        this.graphConfig.physics,
        this.graphConfig.layoutHints,
      ),
      maxSimulatedNodes: this.graphConfig.physics.maxSimulatedNodes,
      ...layoutOptions,
      seed: this.layoutSeedValue,
      stepBudget:
        layoutOptions.stepBudget ??
        options.stepBudget ??
        DEFAULT_GRAPH_LAYOUT_STEP_BUDGET,
      prewarmIterations:
        layoutOptions.prewarmIterations ?? options.prewarmIterations ?? 36,
      onUpdate: (snapshot) => {
        this.onLayoutUpdated(snapshot.active);
      },
    });
    this.layoutEngine.syncGraph(
      this.built.graphData.entities,
      this.built.graphData.facts,
    );
    this.rebuildProjection();
    this.refreshLivePositions();
  }

  /** Whether the runtime has been disposed. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Whether the physics simulation still has temperature left. */
  get isLayoutActive(): boolean {
    return !this.disposed && this.layoutEngine.isActive;
  }

  /** Whether physics or camera animation needs animation frames. */
  get isAnimating(): boolean {
    return (
      !this.disposed &&
      (this.layoutEngine.isActive || this.viewport.isAnimating)
    );
  }

  /** Current graph filter controls. */
  getFilters(): GraphFilterState {
    return this.filters;
  }

  /** Deterministic layout seed bound to this runtime instance. */
  getLayoutSeed(): number {
    return this.layoutSeedValue;
  }

  /** Current resolved Graph configuration. */
  getGraphConfig(): ResolvedGraphCanvasConfig {
    return this.graphConfig;
  }

  /**
   * Replaces the resolved Graph configuration live without recreating the
   * scene. Style changes trigger a redraw; physics changes update ForceLayout
   * options, preserve positions/pins, and reheat the simulation.
   *
   * @param next Next resolved or user Graph configuration.
   * @returns `true` when the effective resolved configuration changed.
   */
  setGraphConfig(next: ResolvedGraphCanvasConfig | GraphCanvasConfig): boolean {
    if (this.disposed) {
      return false;
    }
    const resolved =
      "nodeTypeStyles" in next
        ? next
        : resolveGraphCanvasConfig({ user: next });
    if (resolved.configKey === this.graphConfig.configKey) {
      return false;
    }
    const previousPhysicsKey = JSON.stringify({
      physics: this.graphConfig.physics,
      hints: this.graphConfig.layoutHints,
    });
    const nextPhysicsKey = JSON.stringify({
      physics: resolved.physics,
      hints: resolved.layoutHints,
    });
    this.graphConfig = resolved;
    if (previousPhysicsKey !== nextPhysicsKey) {
      this.layoutEngine.updatePhysics(
        {
          physics: resolveGraphPhysicsForceOptions(
            resolved.physics,
            resolved.layoutHints,
          ),
          maxSimulatedNodes: resolved.physics.maxSimulatedNodes,
        },
        0.45,
      );
    }
    this.rebuildProjection();
    this.refreshLivePositions();
    this.notifyDirty("graph-config");
    return true;
  }

  /** Current hovered entity identifier. */
  getHoveredEntityId(): string | null {
    return this.hoveredEntityId;
  }

  /** Current active explorer node identifier. */
  getActiveNodeId(): string | null {
    return this.activeNodeId;
  }

  /** Current keyboard-focused entity identifier, or `null`. */
  getKeyboardFocusedEntityId(): string | null {
    return this.keyboardFocusedEntityId;
  }

  /**
   * Updates keyboard-focused entity state and marks the scene dirty on change.
   *
   * @param id Entity identifier or `null`.
   */
  setKeyboardFocusedEntityId(id: string | null): void {
    if (this.disposed || id === this.keyboardFocusedEntityId) {
      return;
    }
    this.keyboardFocusedEntityId = id;
    this.notifyDirty("graph-keyboard-focus");
    this.onStateChange?.("focus");
  }

  /**
   * Returns item customization metadata for a Vault path.
   *
   * @param itemPath Vault-relative item path.
   * @returns Customization or `undefined`.
   */
  getItemCustomization(itemPath: string): VaultItemCustomization | undefined {
    return this.itemCustomizations[itemPath];
  }

  /**
   * Returns all item customizations currently referenced by the runtime.
   *
   * @returns Customization map.
   */
  getItemCustomizations(): Readonly<Record<string, VaultItemCustomization>> {
    return this.itemCustomizations;
  }

  /**
   * Requests an on-demand redraw from the host integration.
   *
   * @param reason Stable redraw reason.
   */
  requestRedraw(reason = "graph-redraw"): void {
    this.notifyDirty(reason);
  }

  /**
   * Returns neighbor entity ids connected to the supplied node in the
   * currently visible edge set.
   *
   * @param entityId Node entity identifier.
   * @returns Neighbor id set.
   */
  getNeighborIds(entityId: string): ReadonlySet<string> {
    const neighbors = new Set<string>();
    for (const edge of this.cache.edges) {
      if (edge.sourceId === entityId) {
        neighbors.add(edge.targetId);
      } else if (edge.targetId === entityId) {
        neighbors.add(edge.sourceId);
      }
    }
    return neighbors;
  }

  /** Current layout engine instance for headless inspection. */
  getLayoutEngine(): GraphLayoutEngine {
    return this.layoutEngine;
  }

  /** Whether a node is currently pinned. */
  isNodePinned(id: string): boolean {
    return this.layoutEngine.isPinned(id);
  }

  /**
   * Returns a node's current world-space position, or `null` when absent.
   *
   * @param id Entity identifier.
   * @returns World coordinates or `null`.
   */
  getNodeWorldPosition(
    id: string,
  ): { readonly x: number; readonly y: number } | null {
    const node = this.nodeById.get(id);
    return node === undefined ? null : { x: node.x, y: node.y };
  }

  /**
   * Replaces filter controls and rebuilds the visible scene projection when
   * any field changed.
   *
   * @param next Partial filter state.
   * @returns `true` when filters changed.
   */
  setFilters(next: Partial<GraphFilterState>): boolean {
    if (this.disposed) {
      return false;
    }
    const merged: GraphFilterState = { ...this.filters, ...next };
    if (
      merged.layerMode === this.filters.layerMode &&
      merged.showOrphans === this.filters.showOrphans &&
      merged.showTags === this.filters.showTags &&
      merged.showInvalidated === this.filters.showInvalidated &&
      merged.filterText === this.filters.filterText &&
      merged.scopeMode === this.filters.scopeMode &&
      merged.localDepth === this.filters.localDepth &&
      merged.focusedEntityId === this.filters.focusedEntityId
    ) {
      return false;
    }
    this.filters = merged;
    this.rebuildProjection();
    this.notifyDirty("graph-filters");
    return true;
  }

  /**
   * Synchronizes graph data metadata and incident topology incrementally.
   *
   * @param inputs Rebuilt semantic graph inputs.
   * @returns `true` when topology or metadata changed.
   */
  syncInputs(inputs: VaultGraphRuntimeInputs): boolean {
    if (this.disposed) {
      return false;
    }
    const previous = this.built;
    const previousLocale = this.locale;
    this.built = inputs.built;
    this.locale = inputs.locale;
    this.itemCustomizations = inputs.itemCustomizations;
    this.fileGroups = inputs.fileGroups;
    this.activeNodeId = inputs.activeNodeId;
    this.activeNotePath = inputs.activeNotePath;
    this.projectionSnapshot = inputs.projection ?? null;
    const topologyChanged = this.layoutEngine.syncGraph(
      inputs.built.graphData.entities,
      inputs.built.graphData.facts,
    );
    const metadataChanged =
      previous !== inputs.built ||
      topologyChanged ||
      previousLocale !== inputs.locale;
    this.rebuildProjection();
    this.refreshLivePositions();
    return metadataChanged;
  }

  /**
   * Returns the cached visible scene projection.
   *
   * @returns Visible nodes, edges, clusters and aggregate counts.
   */
  getProjection(): GraphSceneProjection {
    return this.cache;
  }

  /**
   * Returns a visible node by entity identifier.
   *
   * @param id Entity identifier.
   * @returns Projected node or `undefined`.
   */
  findVisibleNode(id: string): PositionedGraphNode | undefined {
    return this.cache.nodes.find((node) => String(node.entity.id) === id);
  }

  /**
   * Returns a visible edge by key.
   *
   * @param key Edge key.
   * @returns Projected edge or `undefined`.
   */
  findVisibleEdge(key: string): PositionedGraphEdge | undefined {
    return this.cache.edges.find((edge) => edge.key === key);
  }

  /**
   * Returns all projected nodes before filtering.
   *
   * @returns Readonly view of all positioned nodes.
   */
  getAllNodes(): readonly PositionedGraphNode[] {
    return this.allNodes;
  }

  /**
   * Returns all projected edges before layer/invalidated filtering.
   *
   * @returns Readonly view of all positioned edges.
   */
  getAllEdges(): readonly PositionedGraphEdge[] {
    return this.allEdges;
  }

  /**
   * Sets the hovered entity identifier and marks the scene dirty when changed.
   *
   * @param id Entity identifier or `null`.
   */
  setHoveredEntityId(id: string | null): void {
    if (this.disposed || id === this.hoveredEntityId) {
      return;
    }
    this.hoveredEntityId = id;
    this.notifyDirty("graph-hover");
  }

  /**
   * Updates the active explorer node identifier used for local focus fallback.
   *
   * @param id Explorer node identifier or `null`.
   */
  setActiveNodeId(id: string | null): void {
    if (this.disposed || id === this.activeNodeId) {
      return;
    }
    this.activeNodeId = id;
    if (this.filters.scopeMode === "local") {
      this.rebuildProjection();
      this.refreshLivePositions();
      this.notifyDirty("graph-active-node");
    }
  }

  /**
   * Performs a manual hit-test in screen/CSS coordinates.
   *
   * Nodes take precedence over edges; the topmost (last painted) visible item
   * wins. Complexity: Time `O(V + E)`, Space `O(1)`.
   *
   * @param screenX Screen X coordinate relative to the canvas.
   * @param screenY Screen Y coordinate relative to the canvas.
   * @returns Hit target or `null`.
   */
  hitTest(screenX: number, screenY: number): GraphHitTarget {
    if (this.disposed) {
      return null;
    }
    const projection = this.cache;
    for (let index = projection.nodes.length - 1; index >= 0; index -= 1) {
      const node = projection.nodes[index];
      if (node === undefined) {
        continue;
      }
      const screen = this.viewport.worldToScreen(node.x, node.y);
      const radius = node.radius * this.viewport.zoom;
      const dx = screenX - screen.x;
      const dy = screenY - screen.y;
      if (dx * dx + dy * dy <= (radius + 4) * (radius + 4)) {
        return { kind: "node", node };
      }
    }
    for (let index = projection.edges.length - 1; index >= 0; index -= 1) {
      const edge = projection.edges[index];
      if (edge === undefined) {
        continue;
      }
      const from = this.viewport.worldToScreen(edge.x1, edge.y1);
      const to = this.viewport.worldToScreen(edge.x2, edge.y2);
      const distance = pointToSegmentDistance(
        screenX,
        screenY,
        from.x,
        from.y,
        to.x,
        to.y,
      );
      if (distance <= 8) {
        return { kind: "edge", edge };
      }
    }
    return null;
  }

  /**
   * Begins a pointer gesture at a screen coordinate.
   *
   * @param screenX Screen X coordinate relative to the canvas.
   * @param screenY Screen Y coordinate relative to the canvas.
   * @param options Pointer id and button.
   * @returns Gesture start result.
   */
  pointerDown(
    screenX: number,
    screenY: number,
    options: { readonly pointerId?: number; readonly button?: number } = {},
  ): GraphPointerDownResult {
    if (this.disposed) {
      return { target: null, panning: false, draggingNode: false };
    }
    const pointerId = options.pointerId ?? 1;
    if ((options.button ?? 0) !== 0) {
      return {
        target: this.hitTest(screenX, screenY),
        panning: false,
        draggingNode: false,
      };
    }
    const target = this.hitTest(screenX, screenY);
    if (target?.kind === "node") {
      const id = String(target.node.entity.id);
      const orig = this.nodeById.get(id);
      if (orig === undefined) {
        return { target, panning: false, draggingNode: false };
      }
      this.gesture = {
        kind: "node",
        pointerId,
        entityId: id,
        startX: screenX,
        startY: screenY,
        origX: orig.x,
        origY: orig.y,
        moved: false,
        dragging: false,
      };
      return { target, panning: false, draggingNode: true };
    }
    if (target?.kind === "edge") {
      this.gesture = {
        kind: "edge",
        pointerId,
        edgeKey: target.edge.key,
        startX: screenX,
        startY: screenY,
        moved: false,
      };
      return { target, panning: false, draggingNode: false };
    }
    this.gesture = {
      kind: "pan",
      pointerId,
      startX: screenX,
      startY: screenY,
      origPanX: this.viewport.panX,
      origPanY: this.viewport.panY,
    };
    return { target: null, panning: true, draggingNode: false };
  }

  /**
   * Advances an active pointer gesture.
   *
   * @param screenX Screen X coordinate relative to the canvas.
   * @param screenY Screen Y coordinate relative to the canvas.
   * @param pointerId Pointer id matching {@link pointerDown}.
   * @returns Gesture move result.
   */
  pointerMove(
    screenX: number,
    screenY: number,
    pointerId = 1,
  ): GraphPointerMoveResult {
    if (this.disposed || this.gesture === null) {
      this.updateHoverAt(screenX, screenY);
      return { dragged: false, panned: false, moved: false };
    }
    const gesture = this.gesture;
    if (gesture.pointerId !== pointerId) {
      return { dragged: false, panned: false, moved: false };
    }
    const dx = screenX - gesture.startX;
    const dy = screenY - gesture.startY;
    if (gesture.kind === "pan") {
      this.viewport.setPan(gesture.origPanX + dx, gesture.origPanY + dy);
      return { dragged: false, panned: true, moved: true };
    }
    if (gesture.kind === "edge") {
      if (!gesture.moved && Math.hypot(dx, dy) >= DRAG_ACTIVATION_PX) {
        gesture.moved = true;
      }
      return { dragged: false, panned: false, moved: gesture.moved };
    }
    if (!gesture.moved && Math.hypot(dx, dy) < DRAG_ACTIVATION_PX) {
      return { dragged: false, panned: false, moved: false };
    }
    gesture.moved = true;
    const zoom = Math.max(0.0001, this.viewport.zoom);
    const nextX = gesture.origX + dx / zoom;
    const nextY = gesture.origY + dy / zoom;
    const startedDragging = !gesture.dragging;
    if (startedDragging) {
      gesture.dragging = true;
      this.layoutEngine.beginDrag(gesture.entityId, nextX, nextY);
    } else {
      this.layoutEngine.dragTo(gesture.entityId, nextX, nextY);
    }
    this.refreshLivePositions();
    this.notifyDirty("graph-drag");
    if (startedDragging) {
      this.onStateChange?.("pin");
    }
    return { dragged: true, panned: false, moved: true };
  }

  /**
   * Ends an active pointer gesture and reports click activation or drag pinning.
   *
   * @param screenX Screen X coordinate relative to the canvas.
   * @param screenY Screen Y coordinate relative to the canvas.
   * @param pointerId Pointer id matching {@link pointerDown}.
   * @returns Pointer-up result.
   */
  pointerUp(
    screenX: number,
    screenY: number,
    pointerId = 1,
  ): GraphPointerUpResult {
    void screenX;
    void screenY;
    if (this.disposed || this.gesture === null) {
      return {
        activateNodeId: null,
        activateEdgeKey: null,
        pinnedNodeId: null,
      };
    }
    const gesture = this.gesture;
    if (gesture.pointerId !== pointerId) {
      return {
        activateNodeId: null,
        activateEdgeKey: null,
        pinnedNodeId: null,
      };
    }
    this.gesture = null;
    if (gesture.kind === "node") {
      if (!gesture.moved) {
        return {
          activateNodeId: gesture.entityId,
          activateEdgeKey: null,
          pinnedNodeId: null,
        };
      }
      this.layoutEngine.endDrag(gesture.entityId, true);
      this.refreshLivePositions();
      this.notifyDirty("graph-pin");
      this.onStateChange?.("pin");
      return {
        activateNodeId: null,
        activateEdgeKey: null,
        pinnedNodeId: gesture.entityId,
      };
    }
    if (gesture.kind === "edge" && !gesture.moved) {
      return {
        activateNodeId: null,
        activateEdgeKey: gesture.edgeKey,
        pinnedNodeId: null,
      };
    }
    return { activateNodeId: null, activateEdgeKey: null, pinnedNodeId: null };
  }

  /**
   * Cancels an active pointer gesture without click activation.
   *
   * @param pointerId Optional pointer id; cancels any gesture when omitted.
   */
  pointerCancel(pointerId?: number): void {
    if (
      this.gesture === null ||
      (pointerId !== undefined && this.gesture.pointerId !== pointerId)
    ) {
      return;
    }
    const gesture = this.gesture;
    this.gesture = null;
    if (gesture.kind === "node" && gesture.moved) {
      this.layoutEngine.endDrag(gesture.entityId, true);
      this.refreshLivePositions();
      this.notifyDirty("graph-pin");
      this.onStateChange?.("pin");
    }
  }

  /**
   * Updates hovered node state for a free pointer position.
   *
   * @param screenX Screen X coordinate relative to the canvas.
   * @param screenY Screen Y coordinate relative to the canvas.
   */
  updateHoverAt(screenX: number, screenY: number): void {
    if (this.gesture !== null) {
      return;
    }
    const target = this.hitTest(screenX, screenY);
    this.setHoveredEntityId(
      target?.kind === "node" ? String(target.node.entity.id) : null,
    );
  }

  /**
   * Applies a wheel zoom anchored at the pointer position.
   *
   * @param screenX Screen X coordinate relative to the canvas.
   * @param screenY Screen Y coordinate relative to the canvas.
   * @param deltaY Wheel delta Y.
   * @returns Resulting zoom factor.
   */
  wheel(screenX: number, screenY: number, deltaY: number): number {
    if (this.disposed) {
      return this.viewport.zoom;
    }
    const factor = deltaY < 0 ? WHEEL_ZOOM_IN_FACTOR : WHEEL_ZOOM_OUT_FACTOR;
    const zoom = this.viewport.zoomAt(factor, { x: screenX, y: screenY });
    this.notifyDirty("graph-wheel-zoom");
    return zoom;
  }

  /**
   * Multiplies zoom around an optional anchor (or the viewport center).
   *
   * @param factor Positive multiplier.
   * @param anchor Optional screen-space anchor.
   * @returns Resulting zoom factor.
   */
  zoomBy(
    factor: number,
    anchor?: { readonly x: number; readonly y: number },
  ): number {
    if (this.disposed) {
      return this.viewport.zoom;
    }
    const zoom = this.viewport.zoomAt(factor, anchor);
    this.notifyDirty("graph-zoom");
    return zoom;
  }

  /**
   * Fits all currently visible nodes (or fallback all nodes) into the viewport.
   *
   * @param options Optional padding and zoom ceiling.
   * @returns World bounds fitted, or `null` when no nodes exist.
   */
  fitView(
    options: { readonly padding?: number; readonly maxZoom?: number } = {},
  ): ViewportBounds | null {
    if (this.disposed) {
      return null;
    }
    const nodes =
      this.cache.nodes.length > 0 ? this.cache.nodes : this.allNodes;
    if (nodes.length === 0) {
      this.viewport.reset();
      this.notifyDirty("graph-fit");
      return null;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of nodes) {
      minX = Math.min(minX, node.x - node.radius);
      minY = Math.min(minY, node.y - node.radius);
      maxX = Math.max(maxX, node.x + node.radius);
      maxY = Math.max(maxY, node.y + node.radius);
    }
    const bounds: ViewportBounds = {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
    this.viewport.fitBounds(bounds, {
      padding: Math.max(MIN_FIT_PADDING, options.padding ?? 48),
      maxZoom: options.maxZoom ?? 1.2,
    });
    this.notifyDirty("graph-fit");
    return bounds;
  }

  /**
   * Reheats the layout simulation and optionally refits the viewport.
   *
   * @param options Reheat alpha and fit behavior.
   */
  reheat(
    options: { readonly alpha?: number; readonly fit?: boolean } = {},
  ): void {
    if (this.disposed) {
      return;
    }
    this.layoutEngine.reheat(options.alpha ?? 0.8);
    if (options.fit !== false) {
      this.fitView();
    }
    this.notifyDirty("graph-reheat");
  }

  /**
   * Pins or unpins a node at its current (or supplied) world coordinates.
   *
   * @param id Entity identifier.
   * @param pinned Target pin state.
   * @param position Optional absolute world coordinates.
   * @returns New pin state.
   */
  setNodePinned(
    id: string,
    pinned: boolean,
    position?: { readonly x: number; readonly y: number },
  ): boolean {
    if (this.disposed) {
      return false;
    }
    if (!pinned) {
      this.layoutEngine.unpinNode(id);
      this.refreshLivePositions();
      this.notifyDirty("graph-pin");
      this.onStateChange?.("pin");
      return false;
    }
    const node = this.nodeById.get(id);
    if (node === undefined) {
      return false;
    }
    const x = position?.x ?? node.x;
    const y = position?.y ?? node.y;
    this.layoutEngine.pinNode(id, x, y);
    this.refreshLivePositions();
    this.notifyDirty("graph-pin");
    this.onStateChange?.("pin");
    return true;
  }

  /**
   * Advances layout physics and camera animation by a frame delta.
   *
   * @param deltaMs Elapsed milliseconds since the previous frame.
   * @returns `true` while animation should continue.
   */
  advance(deltaMs: number): boolean {
    if (this.disposed) {
      return false;
    }
    const dt = Number.isFinite(deltaMs) ? Math.max(0, deltaMs) : 0;
    let layoutStepped = false;
    if (this.layoutEngine.isActive) {
      const wasActive = this.layoutEngine.isActive;
      this.layoutEngine.step();
      layoutStepped = wasActive;
      if (layoutStepped) {
        this.refreshLivePositions();
      }
    }
    let viewportStepped = false;
    if (this.viewport.isAnimating) {
      viewportStepped = this.viewport.step(dt);
    }
    if (layoutStepped || viewportStepped) {
      this.notifyDirty("graph-animation");
    }
    return this.isAnimating;
  }

  /**
   * Returns the zoom-level label LOD tier for a world zoom factor.
   *
   * @param zoom Zoom factor; defaults to the active viewport zoom.
   * @returns Label LOD tier.
   */
  getLodTier(zoom = this.viewport.zoom): GraphLabelLodTier {
    return computeLabelLodTier(zoom, this.graphConfig.styles.label);
  }

  /**
   * Returns screen-space geometry for a visible node.
   *
   * @param id Entity identifier.
   * @returns Local screen point and radius, or `null` when hidden/absent.
   */
  getNodeScreenGeometry(id: string): {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
  } | null {
    const node = this.findVisibleNode(id);
    if (node === undefined) {
      return null;
    }
    const point = this.viewport.worldToScreen(node.x, node.y);
    return {
      x: point.x,
      y: point.y,
      radius: node.radius * this.viewport.zoom,
    };
  }

  /**
   * Returns screen-space endpoints for a visible edge.
   *
   * @param key Edge key.
   * @returns Screen endpoints or `null`.
   */
  getEdgeScreenGeometry(key: string): {
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
  } | null {
    const edge = this.findVisibleEdge(key);
    if (edge === undefined) {
      return null;
    }
    const from = this.viewport.worldToScreen(edge.x1, edge.y1);
    const to = this.viewport.worldToScreen(edge.x2, edge.y2);
    return { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
  }

  /**
   * Returns a JSON-safe snapshot for semantic projection and test hooks.
   *
   * @returns Runtime snapshot.
   */
  getTestSnapshot(): {
    readonly viewport: ReturnType<CanvasViewport["getSnapshot"]>;
    readonly lodTier: GraphLabelLodTier;
    readonly filters: GraphFilterState;
    readonly hoveredEntityId: string | null;
    readonly keyboardFocusedEntityId: string | null;
    readonly activeNodeId: string | null;
    readonly layoutActive: boolean;
    readonly pinnedNodeIds: readonly string[];
    readonly configKey?: string;
    readonly physicsPreset?: GraphCanvasConfig["physics"]["preset"];
    readonly backgroundPattern?: string;
    readonly hiddenInvalidatedCount: number;
    readonly allNodeCount: number;
    readonly allEdgeCount: number;
    readonly nodeCount: number;
    readonly edgeCount: number;
    readonly clusterCount: number;
    readonly nodes: readonly {
      readonly id: string;
      readonly label: string;
      readonly layer: string;
      readonly x: number;
      readonly y: number;
      readonly screenX: number;
      readonly screenY: number;
      readonly screenRadius: number;
      readonly pinned: boolean;
      readonly tint: string;
      readonly targetNodeId?: string;
      readonly targetEvidenceId?: string;
      readonly itemPath?: string;
    }[];
    readonly edges: readonly {
      readonly key: string;
      readonly sourceId: string;
      readonly targetId: string;
      readonly predicate: string;
      readonly layer: string;
      readonly edgeKind: string;
      readonly tmsStatus: string;
    }[];
    readonly clusters: readonly {
      readonly clusterId: string;
      readonly kind: string;
      readonly label: string;
      readonly colorToken: string | null;
      readonly memberNodeIds: readonly string[];
    }[];
  } {
    const projection = this.cache;
    return {
      viewport: this.viewport.getSnapshot(),
      lodTier: this.getLodTier(),
      filters: this.filters,
      hoveredEntityId: this.hoveredEntityId,
      keyboardFocusedEntityId: this.keyboardFocusedEntityId,
      activeNodeId: this.activeNodeId,
      layoutActive: this.layoutEngine.isActive,
      pinnedNodeIds: this.layoutEngine.getPinnedNodeIds(),
      configKey: this.graphConfig.configKey,
      physicsPreset: this.graphConfig.physics.preset,
      backgroundPattern: this.graphConfig.background.pattern,
      hiddenInvalidatedCount: projection.hiddenInvalidatedCount,
      allNodeCount: projection.allNodeCount,
      allEdgeCount: projection.allEdgeCount,
      nodeCount: projection.nodes.length,
      edgeCount: projection.edges.length,
      clusterCount: projection.clusters.length,
      nodes: projection.nodes.map((node) => {
        const id = String(node.entity.id);
        const screen = this.viewport.worldToScreen(node.x, node.y);
        return {
          id,
          label: node.label,
          layer: node.layer,
          x: node.x,
          y: node.y,
          screenX: screen.x,
          screenY: screen.y,
          screenRadius: node.radius * this.viewport.zoom,
          pinned: node.pinned,
          tint: node.tint,
          ...(node.targetNodeId !== undefined
            ? { targetNodeId: node.targetNodeId }
            : {}),
          ...(node.targetEvidenceId !== undefined
            ? { targetEvidenceId: node.targetEvidenceId }
            : {}),
          ...(node.itemPath !== undefined ? { itemPath: node.itemPath } : {}),
        };
      }),
      edges: projection.edges.map((edge) => ({
        key: edge.key,
        sourceId: edge.sourceId,
        targetId: edge.targetId,
        predicate: edge.predicate,
        layer: edge.layer,
        edgeKind: edge.edgeKind,
        tmsStatus: edge.tmsStatus,
      })),
      clusters: projection.clusters.map((cluster) => ({
        clusterId: cluster.clusterId,
        kind: cluster.kind,
        label: cluster.label,
        colorToken: cluster.colorToken,
        memberNodeIds: cluster.memberNodeIds,
      })),
    };
  }

  /**
   * Releases layout and viewport resources. Idempotent.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.gesture = null;
    this.layoutEngine.dispose();
    if (this.ownsViewport) {
      this.viewport.dispose();
    }
  }

  private onLayoutUpdated(active: boolean): void {
    if (this.disposed) {
      return;
    }
    if (active) {
      this.refreshLivePositions();
    }
  }

  private notifyDirty(reason: string): void {
    if (!this.disposed) {
      this.onDirty?.(reason);
    }
  }

  private rebuildProjection(): void {
    const positions = this.layoutEngine.getLivePositions();
    const indexById = new Map<string, number>();
    for (const id of this.layoutEngine.getNodeIds()) {
      const index = this.layoutEngine.getNodeIndex(String(id));
      if (index !== undefined) {
        indexById.set(String(id), index);
      }
    }
    const positioned = projectPositionedGraph({
      entities: this.built.graphData.entities,
      facts: this.built.graphData.facts,
      locale: this.locale,
      itemCustomizations: this.itemCustomizations,
      fileGroups: this.fileGroups,
      explorerNodeIdByEntityId: this.built.explorerNodeIdByEntityId,
      evidenceCardIdByEntityId: this.built.evidenceCardIdByEntityId,
      pathByEntityId: this.built.pathByEntityId,
      clusters: this.built.clusters,
      nodeMetaByEntityId: this.built.nodeMetaByEntityId,
      edgeMetaByFactIndex: this.built.edgeMetaByFactIndex,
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
      roundCoordinates: true,
      clusterPadding: this.graphConfig.styles.cluster.padding,
    });
    const degreeById = new Map<string, number>();
    for (const fact of this.built.graphData.facts) {
      const source = String(fact.source);
      const target = String(fact.target);
      degreeById.set(source, (degreeById.get(source) ?? 0) + 1);
      degreeById.set(target, (degreeById.get(target) ?? 0) + 1);
    }
    this.allNodes = positioned.positionedNodes.map((node) => {
      const entityId = String(node.entity.id);
      return {
        ...node,
        radius: resolveGraphNodeRadius(
          {
            layer: node.layer,
            degree: degreeById.get(entityId) ?? 0,
            entityType: node.entity.type,
            entityId,
          },
          this.graphConfig,
        ),
        pinned: this.layoutEngine.isPinned(entityId),
      };
    });
    this.allEdges = positioned.positionedEdges.map((edge) => ({ ...edge }));
    this.nodeById = new Map(
      this.allNodes.map((node) => [String(node.entity.id), node]),
    );
    this.baseClusters = positioned.positionedClusters.map((cluster) => ({
      ...cluster,
      memberNodeIds: [...cluster.memberNodeIds],
    }));
    this.refreshFilteredProjection();
  }

  private refreshFilteredProjection(): void {
    const { layerMode, showInvalidated, showTags, showOrphans, filterText } =
      this.filters;
    const layerFilteredEdges = this.allEdges.filter((edge) => {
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
    });

    const hiddenInvalidatedCount = showInvalidated
      ? 0
      : this.projectionSnapshot !== null
        ? this.projectionSnapshot.counts.hiddenInvalidatedCount
        : this.allEdges.reduce(
            (count, edge) =>
              edge.tmsStatus === "INVALIDATED" ? count + 1 : count,
            0,
          );

    const degreeById = new Map<string, number>();
    const neighborsById = new Map<string, Set<string>>();
    for (const edge of layerFilteredEdges) {
      degreeById.set(edge.sourceId, (degreeById.get(edge.sourceId) ?? 0) + 1);
      degreeById.set(edge.targetId, (degreeById.get(edge.targetId) ?? 0) + 1);
      let sourceNeighbors = neighborsById.get(edge.sourceId);
      if (sourceNeighbors === undefined) {
        sourceNeighbors = new Set<string>();
        neighborsById.set(edge.sourceId, sourceNeighbors);
      }
      sourceNeighbors.add(edge.targetId);
      let targetNeighbors = neighborsById.get(edge.targetId);
      if (targetNeighbors === undefined) {
        targetNeighbors = new Set<string>();
        neighborsById.set(edge.targetId, targetNeighbors);
      }
      targetNeighbors.add(edge.sourceId);
    }

    const resolvedLocalCenterId = this.resolveLocalCenterId();
    const localVisibleIds =
      resolvedLocalCenterId === null
        ? null
        : computeLocalNeighborhoodIds(
            resolvedLocalCenterId,
            this.filters.scopeMode === "local" ? this.filters.localDepth : 1,
            layerFilteredEdges,
          );

    const needle = filterText.trim().toLowerCase();
    const visibleNodes = this.allNodes.filter((node) => {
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
      if (!showOrphans && (degreeById.get(id) ?? 0) === 0) {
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
    });

    const visibleNodeIds = new Set(
      visibleNodes.map((node) => String(node.entity.id)),
    );
    const visibleEdges = layerFilteredEdges.filter(
      (edge) =>
        visibleNodeIds.has(edge.sourceId) && visibleNodeIds.has(edge.targetId),
    );
    const visibleClusters = this.computeVisibleClusters(
      visibleNodeIds,
      visibleNodes,
    );

    this.visibleNodeIds = visibleNodeIds;
    this.cache = {
      nodes: visibleNodes,
      edges: visibleEdges,
      clusters: visibleClusters,
      hiddenInvalidatedCount,
      allNodeCount: this.allNodes.length,
      allEdgeCount: this.allEdges.length,
    };
  }

  private resolveLocalCenterId(): string | null {
    const focused = this.filters.focusedEntityId;
    if (focused !== null) {
      return focused;
    }
    if (this.filters.scopeMode !== "local") {
      return null;
    }
    if (this.activeNodeId !== null) {
      const byTarget = this.allNodes.find(
        (node) => node.targetNodeId === this.activeNodeId,
      );
      if (byTarget !== undefined) {
        return String(byTarget.entity.id);
      }
    }
    if (this.activeNotePath !== null) {
      const byPath = this.allNodes.find(
        (node) =>
          node.itemPath === this.activeNotePath ||
          node.canonicalPath === this.activeNotePath,
      );
      if (byPath !== undefined) {
        return String(byPath.entity.id);
      }
    }
    const first = this.allNodes[0];
    return first !== undefined ? String(first.entity.id) : null;
  }

  private computeVisibleClusters(
    visibleNodeIds: ReadonlySet<string>,
    visibleNodes: readonly MutablePositionedNode[],
  ): MutablePositionedCluster[] {
    void visibleNodes;
    const hulls: MutablePositionedCluster[] = [];
    for (const cluster of this.baseClusters) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      for (const memberId of cluster.memberNodeIds) {
        if (!visibleNodeIds.has(memberId)) {
          continue;
        }
        const node = this.nodeById.get(memberId);
        if (node === undefined) {
          continue;
        }
        minX = Math.min(minX, node.x);
        minY = Math.min(minY, node.y);
        maxX = Math.max(maxX, node.x);
        maxY = Math.max(maxY, node.y);
        sumX += node.x;
        sumY += node.y;
        count += 1;
      }
      if (count === 0) {
        continue;
      }
      const pad = this.graphConfig.styles.cluster.padding;
      hulls.push({
        clusterId: cluster.clusterId,
        kind: cluster.kind,
        label: cluster.label,
        colorToken: cluster.colorToken,
        memberNodeIds: cluster.memberNodeIds,
        x: Math.round((minX - pad) * 10) / 10,
        y: Math.round((minY - pad) * 10) / 10,
        width: Math.max(56, Math.round((maxX - minX + pad * 2) * 10) / 10),
        height: Math.max(56, Math.round((maxY - minY + pad * 2) * 10) / 10),
        cx: Math.round((sumX / count) * 10) / 10,
        cy: Math.round((sumY / count) * 10) / 10,
      });
    }
    return hulls;
  }

  private refreshLivePositions(): void {
    if (this.disposed) {
      return;
    }
    const positions = this.layoutEngine.getLivePositions();
    for (const node of this.allNodes) {
      const id = String(node.entity.id);
      const index = this.layoutEngine.getNodeIndex(id);
      if (index !== undefined) {
        node.x = Math.round((positions[index * 2] ?? 0) * 10) / 10;
        node.y = Math.round((positions[index * 2 + 1] ?? 0) * 10) / 10;
      }
      node.pinned = this.layoutEngine.isPinned(id);
    }
    for (const edge of this.allEdges) {
      const source = this.nodeById.get(edge.sourceId);
      const target = this.nodeById.get(edge.targetId);
      if (source !== undefined) {
        edge.x1 = source.x;
        edge.y1 = source.y;
      }
      if (target !== undefined) {
        edge.x2 = target.x;
        edge.y2 = target.y;
      }
    }
    const visibleClusters = this.computeVisibleClusters(
      this.visibleNodeIds,
      this.cache.nodes,
    );
    this.cache = {
      ...this.cache,
      clusters: visibleClusters,
    };
  }
}

interface GraphProjectionClusterWithBounds extends PositionedGraphCluster {
  readonly memberNodeIds: readonly string[];
}

function computeLocalNeighborhoodIds(
  centerId: string,
  hops: number,
  edges: readonly PositionedGraphEdge[],
): Set<string> {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    let fromList = adjacency.get(edge.sourceId);
    if (fromList === undefined) {
      fromList = [];
      adjacency.set(edge.sourceId, fromList);
    }
    fromList.push(edge.targetId);
    let toList = adjacency.get(edge.targetId);
    if (toList === undefined) {
      toList = [];
      adjacency.set(edge.targetId, toList);
    }
    toList.push(edge.sourceId);
  }
  const visited = new Set<string>([centerId]);
  const queue: Array<{ readonly id: string; readonly depth: number }> = [
    { id: centerId, depth: 0 },
  ];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || current.depth >= hops) {
      continue;
    }
    for (const neighbor of adjacency.get(current.id) ?? []) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push({ id: neighbor, depth: current.depth + 1 });
      }
    }
  }
  return visited;
}

function pointToSegmentDistance(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= 0.000001) {
    return Math.hypot(px - x1, py - y1);
  }
  const t = Math.max(
    0,
    Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSquared),
  );
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
