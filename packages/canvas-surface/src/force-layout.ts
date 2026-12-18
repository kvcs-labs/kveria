import {
  ForceLayout2D,
  type ForceLayout2DOptions,
  type GraphData,
  type GraphLink,
  type LinkId,
  type NodeId,
} from "@vectojs/graph-layout";

/** Positioned snapshot of one layout node. */
export interface ForceLayoutPosition {
  /** Node identifier. */
  readonly id: NodeId;
  /** Current X coordinate in world units. */
  readonly x: number;
  /** Current Y coordinate in world units. */
  readonly y: number;
}

/** Immutable view of layout state delivered to update callbacks. */
export interface ForceLayoutSnapshot {
  /** Nodes in current `ForceLayout2D` position order. */
  readonly nodes: readonly ForceLayoutPosition[];
  /** Whether the simulation still has temperature left to step. */
  readonly active: boolean;
  /** Number of simulation step batches executed since the last graph reset. */
  readonly frame: number;
}

/** Options accepted by {@link ForceLayoutRunner}. */
export interface ForceLayoutRunnerOptions extends ForceLayout2DOptions {
  /**
   * Maximum synchronous simulation iterations executed by one
   * {@link ForceLayoutRunner.step} call. Defaults to `1`.
   */
  readonly stepBudget?: number;
  /** Called after graph mutations, pin updates and each step. */
  readonly onUpdate?: (snapshot: ForceLayoutSnapshot) => void;
}

const DEFAULT_STEP_BUDGET = 1;

function normalizeStepBudget(stepBudget: number | undefined): number {
  if (
    typeof stepBudget !== "number" ||
    !Number.isFinite(stepBudget) ||
    stepBudget <= 0
  ) {
    return DEFAULT_STEP_BUDGET;
  }
  return Math.max(1, Math.floor(stepBudget));
}

/**
 * Host-controlled wrapper around `@vectojs/graph-layout`'s `ForceLayout2D`.
 *
 * Provides deterministic seeded layout, incremental graph updates, pins/drag
 * helpers, reheating, a per-frame synchronous step budget and position-sync
 * callbacks. The runner owns no animation timer so hosts remain in charge of
 * scheduling and tests stay deterministic.
 */
export class ForceLayoutRunner {
  /** Per-frame synchronous iteration budget. */
  public readonly stepBudget: number;
  private readonly layout: ForceLayout2D;
  private onUpdate: ((snapshot: ForceLayoutSnapshot) => void) | undefined;
  private frame = 0;
  private active = false;
  private disposed = false;

  /**
   * Creates a force layout runner.
   *
   * @param options Layout physics options, step budget and update callback.
   */
  constructor(options: ForceLayoutRunnerOptions = {}) {
    const { stepBudget, onUpdate, ...layoutOptions } = options;
    this.stepBudget = normalizeStepBudget(stepBudget);
    this.onUpdate = onUpdate;
    this.layout = new ForceLayout2D({
      ...layoutOptions,
      seed: layoutOptions.seed ?? 1,
    });
  }

  /** Number of nodes currently simulated. */
  get nodeCount(): number {
    return this.disposed ? 0 : this.layout.nodeCount;
  }

  /** Whether the last operation left simulation temperature active. */
  get isActive(): boolean {
    return this.active;
  }

  /** Whether the runner has been disposed. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Returns the live interleaved XY position view.
   *
   * The returned `Float32Array` is a live view and may be replaced after
   * topology changes; reacquire it after `setGraph`, `appendGraph` or
   * `removeNodes`.
   *
   * @returns Live interleaved `[x0, y0, x1, y1, ...]` positions.
   */
  getLivePositions(): Float32Array {
    if (this.disposed) {
      return new Float32Array(0);
    }
    return this.layout.positions;
  }

  /**
   * Replaces the simulation graph and resets deterministic temperature.
   *
   * @param data New nodes and links.
   * @returns Updated position snapshot.
   * @throws Error When node IDs are duplicated or links reference invalid nodes.
   */
  setGraph(data: GraphData): ForceLayoutSnapshot {
    this.layout.setGraph(data);
    this.frame = 0;
    this.active = this.layout.nodeCount > 0;
    return this.emitSnapshot();
  }

  /**
   * Incrementally appends nodes/links while preserving existing positions,
   * velocities and pins.
   *
   * @param data New nodes and links to append.
   * @returns Updated position snapshot.
   * @throws Error When links reference unknown or duplicate endpoints.
   */
  appendGraph(data: GraphData): ForceLayoutSnapshot {
    this.layout.appendGraph(data);
    this.active = this.layout.nodeCount > 0;
    return this.emitSnapshot();
  }

  /**
   * Removes nodes by ID and compacts survivors in original relative order.
   *
   * @param ids Node IDs to remove.
   * @returns Updated position snapshot.
   */
  removeNodes(ids: Iterable<NodeId>): ForceLayoutSnapshot {
    this.layout.removeNodes(ids);
    this.active = this.layout.nodeCount > 0;
    return this.emitSnapshot();
  }

  /**
   * Removes links by full identity or link ID.
   *
   * @param items Links or link IDs to remove.
   * @returns Updated position snapshot.
   */
  removeLinks(items: Iterable<GraphLink | LinkId>): ForceLayoutSnapshot {
    this.layout.removeLinks(items);
    return this.emitSnapshot();
  }

  /**
   * Re-resolves distance/strength for existing matching links.
   *
   * @param links Matching link objects with updated accessors.
   * @returns Updated position snapshot.
   * @throws Error When a supplied link has invalid endpoints.
   */
  updateLinks(links: readonly GraphLink[]): ForceLayoutSnapshot {
    this.layout.updateLinks(links);
    return this.emitSnapshot();
  }

  /**
   * Advances the simulation within the configured per-frame step budget.
   *
   * @param iterations Requested iterations; defaults to {@link stepBudget}.
   *   Values above the budget are clamped to {@link stepBudget}.
   * @returns `true` while simulation temperature remains active.
   * @throws Error When the runner has been disposed.
   */
  step(iterations?: number): boolean {
    const requested =
      iterations === undefined
        ? this.stepBudget
        : Number.isFinite(iterations)
          ? Math.floor(iterations)
          : this.stepBudget;
    if (requested <= 0) {
      return this.active;
    }
    const budgeted = Math.min(this.stepBudget, requested);
    const active = this.layout.step(Math.max(1, budgeted));
    this.frame++;
    this.active = active;
    this.emitSnapshot();
    return active;
  }

  /**
   * Raises simulation temperature so layout continues moving.
   *
   * @param alpha Optional reheat temperature in `(0, 1]`. Defaults to `0.3`.
   */
  reheat(alpha = 0.3): void {
    this.layout.reheat(alpha);
    this.active = this.layout.nodeCount > 0;
    this.emitSnapshot();
  }

  /**
   * Pins a node at absolute coordinates.
   *
   * @param id Node identifier.
   * @param x World X coordinate.
   * @param y World Y coordinate.
   */
  pinNode(id: NodeId, x: number, y: number): void {
    this.layout.pinNode(id, x, y);
    this.emitSnapshot();
  }

  /**
   * Unpins a node on both axes.
   *
   * @param id Node identifier.
   */
  unpinNode(id: NodeId): void {
    this.layout.unpinNode(id);
    this.emitSnapshot();
  }

  /**
   * Pin either axis of a node while preserving the other axis's pin state.
   *
   * @param id Node identifier.
   * @param pin Axis pin values.
   */
  setNodePin(
    id: NodeId,
    pin: { readonly x?: number; readonly y?: number },
  ): void {
    this.layout.setNodePin(id, {
      ...(pin.x !== undefined ? { x: pin.x } : {}),
      ...(pin.y !== undefined ? { y: pin.y } : {}),
    });
    this.emitSnapshot();
  }

  /**
   * Clears selected pin axes for a node.
   *
   * @param id Node identifier.
   * @param axes Axes to clear; both by default.
   */
  clearNodePin(
    id: NodeId,
    axes: { readonly x?: boolean; readonly y?: boolean } = {
      x: true,
      y: true,
    },
  ): void {
    this.layout.clearNodePin(id, {
      ...(axes.x !== undefined ? { x: axes.x } : {}),
      ...(axes.y !== undefined ? { y: axes.y } : {}),
    });
    this.emitSnapshot();
  }

  /**
   * Starts dragging a node by pinning it and reheating the simulation.
   *
   * @param id Node identifier.
   * @param x Pointer world X coordinate.
   * @param y Pointer world Y coordinate.
   */
  beginDrag(id: NodeId, x: number, y: number): void {
    this.layout.pinNode(id, x, y);
    this.layout.reheat();
    this.active = this.layout.nodeCount > 0;
    this.emitSnapshot();
  }

  /**
   * Moves a pinned dragged node without reheating on every pointer move.
   *
   * @param id Node identifier.
   * @param x Pointer world X coordinate.
   * @param y Pointer world Y coordinate.
   */
  dragTo(id: NodeId, x: number, y: number): void {
    this.layout.setNodePin(id, { x, y });
    this.emitSnapshot();
  }

  /**
   * Ends a node drag by unpinning the node.
   *
   * @param id Node identifier.
   */
  endDrag(id: NodeId): void {
    this.layout.unpinNode(id);
    this.emitSnapshot();
  }

  /**
   * Returns node IDs in current position order.
   *
   * @returns Ordered node identifiers.
   */
  getNodeIds(): readonly NodeId[] {
    return this.disposed ? [] : this.layout.getNodeIds();
  }

  /**
   * Returns the current index for a node ID.
   *
   * @param id Node identifier.
   * @returns Current index, or `undefined` when absent.
   */
  getNodeIndex(id: NodeId): number | undefined {
    return this.disposed ? undefined : this.layout.getNodeIndex(id);
  }

  /**
   * Returns a copied position snapshot for all nodes.
   *
   * Time complexity: `O(N)` for `N` nodes. Space complexity: `O(N)`.
   *
   * @returns Positioned node snapshot list.
   */
  getPositions(): readonly ForceLayoutPosition[] {
    if (this.disposed) {
      return [];
    }
    return this.readPositions();
  }

  /**
   * Returns one node's current position.
   *
   * @param id Node identifier.
   * @returns Position, or `null` when the node is unknown/disposed.
   */
  getNodePosition(id: NodeId): ForceLayoutPosition | null {
    if (this.disposed) {
      return null;
    }
    const index = this.layout.getNodeIndex(id);
    if (index === undefined) {
      return null;
    }
    const positions = this.layout.positions;
    return {
      id,
      x: positions[index * 2] ?? 0,
      y: positions[index * 2 + 1] ?? 0,
    };
  }

  /**
   * Returns an immutable simulation snapshot.
   *
   * @returns Snapshot containing positions, active flag and frame count.
   */
  getSnapshot(): ForceLayoutSnapshot {
    return {
      nodes: this.getPositions(),
      active: this.active,
      frame: this.frame,
    };
  }

  /**
   * Replaces the update callback.
   *
   * @param callback New callback, or `undefined` to clear.
   */
  setOnUpdate(
    callback: ((snapshot: ForceLayoutSnapshot) => void) | undefined,
  ): void {
    this.onUpdate = callback;
  }

  /**
   * Disposes simulation resources. Idempotent.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.active = false;
    this.layout.dispose();
  }

  private readPositions(): readonly ForceLayoutPosition[] {
    const ids = this.layout.getNodeIds();
    const positions = this.layout.positions;
    const result: ForceLayoutPosition[] = [];
    for (let index = 0; index < ids.length; index++) {
      const id = ids[index];
      if (id === undefined) {
        continue;
      }
      result.push({
        id,
        x: positions[index * 2] ?? 0,
        y: positions[index * 2 + 1] ?? 0,
      });
    }
    return result;
  }

  private emitSnapshot(): ForceLayoutSnapshot {
    const snapshot = this.getSnapshot();
    this.onUpdate?.(snapshot);
    return snapshot;
  }
}
