import type {
  CanvasSemanticNode,
  CanvasSurfaceTestSnapshot,
} from "@kveria/canvas-surface";
import type { VaultGraphRuntime } from "./runtime.ts";

/** Test-visible runtime snapshot for a mounted Vault Graph surface. */
export interface VaultGraphRuntimeTestSnapshot {
  /** Stable surface identifier. */
  readonly surfaceId: string;
  /** Whether the mounted host has been disposed. */
  readonly disposed: boolean;
  /** Canvas surface host snapshot when attached. */
  readonly canvas: CanvasSurfaceTestSnapshot | null;
  /** Runtime viewport/zoom/layout snapshot. */
  readonly runtime: ReturnType<VaultGraphRuntime["getTestSnapshot"]>;
  /** Active resolved theme mode. */
  readonly themeMode: "light" | "dark" | null;
  /** Active resolved theme cache key. */
  readonly themeKey: string | null;
  /** Whether reduced-motion behavior is active. */
  readonly reducedMotion: boolean;
}

/** Screen-space node geometry exposed for headed canvas pointer tests. */
export interface VaultGraphNodeScreenPoint {
  /** Local X in CSS pixels relative to the canvas box. */
  readonly x: number;
  /** Local Y in CSS pixels relative to the canvas box. */
  readonly y: number;
  /** Scaled node hit radius in CSS pixels. */
  readonly radius: number;
}

/** Stable per-surface test/automation hooks registered by `VaultGraphView`. */
export interface VaultGraphTestHooks {
  /** Returns a JSON-safe snapshot of runtime, canvas host and semantic state. */
  readonly getSnapshot: () => VaultGraphRuntimeTestSnapshot;
  /** Returns local canvas coordinates for a visible node, or `null`. */
  readonly getNodeScreenPoint: (
    entityId: string,
  ) => VaultGraphNodeScreenPoint | null;
  /** Returns local canvas endpoints for a visible edge, or `null`. */
  readonly getEdgeScreenPoints: (edgeKey: string) => {
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
  } | null;
  /** Requests a redraw through the runtime/host scheduler. */
  readonly markDirty?: (reason?: string) => void;
  /** Flushes one deterministic frame when supported by the host. */
  readonly flush?: () => void;
}

/** Registry exposing Vault Graph automation hooks without browser globals in tests. */
export class VaultGraphTestRegistry {
  private readonly entries = new Map<string, VaultGraphTestHooks>();

  /**
   * Registers hooks for one mounted graph surface.
   *
   * @param id Stable surface identifier.
   * @param hooks Hook implementation.
   * @returns Scoped unregister callback.
   */
  register(id: string, hooks: VaultGraphTestHooks): () => void {
    this.entries.set(id, hooks);
    return () => {
      if (this.entries.get(id) === hooks) {
        this.entries.delete(id);
      }
    };
  }

  /**
   * Returns registered hooks for a surface id.
   *
   * @param id Surface identifier.
   * @returns Hooks or `undefined`.
   */
  get(id: string): VaultGraphTestHooks | undefined {
    return this.entries.get(id);
  }

  /**
   * Lists registered surface ids.
   *
   * @returns Registered surface ids.
   */
  listIds(): string[] {
    return [...this.entries.keys()];
  }

  /**
   * Returns a snapshot for a registered surface.
   *
   * @param id Surface identifier.
   * @returns Snapshot or `undefined`.
   */
  snapshot(id: string): VaultGraphRuntimeTestSnapshot | undefined {
    return this.entries.get(id)?.getSnapshot();
  }

  /**
   * Removes all registrations.
   */
  clear(): void {
    this.entries.clear();
  }
}

/** Global property holding the process-wide Vault Graph test registry. */
export const VAULT_GRAPH_TEST_REGISTRY_KEY = "__kveriaVaultGraphTestRegistry";

/**
 * Returns the process-wide Vault Graph test registry, creating it lazily.
 *
 * @returns Shared test registry.
 */
export function getVaultGraphTestRegistry(): VaultGraphTestRegistry {
  const globalObject = globalThis as unknown as Record<string, unknown>;
  const existing = globalObject[VAULT_GRAPH_TEST_REGISTRY_KEY];
  if (existing instanceof VaultGraphTestRegistry) {
    return existing;
  }
  const registry = new VaultGraphTestRegistry();
  globalObject[VAULT_GRAPH_TEST_REGISTRY_KEY] = registry;
  return registry;
}

/**
 * Builds semantic accessibility nodes for the visible graph projection.
 *
 * Nodes use ids `graph-node:<entityId>` and edges use `graph-edge:<key>` so
 * keyboard navigation can activate both without relying on SVG geometry.
 *
 * @param runtime Live graph runtime.
 * @returns Semantic projection nodes in visual reading order.
 */
export function buildGraphSemanticNodes(
  runtime: VaultGraphRuntime,
): CanvasSemanticNode[] {
  const projection = runtime.getProjection();
  const focusedId = runtime.getFilters().focusedEntityId;
  const activeNodeId = runtime.getActiveNodeId();
  const nodes: CanvasSemanticNode[] = [];
  for (const node of projection.nodes) {
    const entityId = String(node.entity.id);
    const selected =
      (node.targetNodeId !== undefined && node.targetNodeId === activeNodeId) ||
      entityId === focusedId;
    nodes.push({
      id: `graph-node:${entityId}`,
      role: "button",
      label: `${node.entity.type}: ${node.label}`,
      description: `${node.layer} node`,
      value: node.pinned ? "pinned" : undefined,
      selected,
    });
  }
  for (const edge of projection.edges) {
    nodes.push({
      id: `graph-edge:${edge.key}`,
      role: "button",
      label: `${edge.predicate} (${edge.tmsStatus})`,
      description: `${edge.layer} ${edge.edgeKind} edge`,
    });
  }
  return nodes;
}
