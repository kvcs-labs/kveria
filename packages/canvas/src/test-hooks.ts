import type { CanvasSurfaceTestSnapshot } from "@kveria/canvas-surface";
import type { CanvasRuntime, CanvasRuntimeSnapshot } from "./runtime.ts";

/** Test-visible runtime snapshot for one mounted Canvas Panel surface. */
export interface CanvasPanelRuntimeTestSnapshot {
  /** Stable surface identifier. */
  readonly surfaceId: string;
  /** Whether the mounted host/runtime has been disposed. */
  readonly disposed: boolean;
  /** Canvas-surface host snapshot when attached. */
  readonly canvas: CanvasSurfaceTestSnapshot | null;
  /** Runtime viewport/document/tool/selection snapshot. */
  readonly runtime: CanvasRuntimeSnapshot | null;
  /** Active resolved theme mode. */
  readonly themeMode: "light" | "dark" | null;
  /** Active resolved theme cache key. */
  readonly themeKey: string | null;
  /** Whether reduced-motion behavior is active. */
  readonly reducedMotion: boolean;
}

/** Screen-space node bounds exposed for pointer automation. */
export interface CanvasNodeScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Stable per-surface test/automation hooks registered by `CanvasPanel`. */
export interface CanvasPanelTestHooks {
  /** Returns a JSON-safe snapshot of runtime, canvas host and theme state. */
  readonly getSnapshot: () => CanvasPanelRuntimeTestSnapshot;
  /** Returns local CSS-pixel bounds for a document node, or `null`. */
  readonly getNodeScreenRect: (nodeId: string) => CanvasNodeScreenRect | null;
  /** Returns local CSS-pixel bounds for a persisted stroke, or `null`. */
  readonly getStrokeScreenRect: (
    strokeId: string,
  ) => CanvasNodeScreenRect | null;
  /** Requests a redraw through the runtime/host scheduler. */
  readonly markDirty?: (reason?: string) => void;
  /** Flushes one deterministic frame when supported. */
  readonly flush?: () => void;
}

/** Registry exposing Canvas Panel automation hooks without browser globals. */
export class CanvasPanelTestRegistry {
  private readonly entries = new Map<string, CanvasPanelTestHooks>();

  /**
   * Registers hooks for one mounted Canvas panel.
   *
   * @param id Stable surface identifier.
   * @param hooks Hook implementation.
   * @returns Scoped unregister callback.
   */
  register(id: string, hooks: CanvasPanelTestHooks): () => void {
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
   * @param id Stable surface identifier.
   * @returns Hooks or `undefined`.
   */
  get(id: string): CanvasPanelTestHooks | undefined {
    return this.entries.get(id);
  }

  /**
   * Lists registered surface ids.
   *
   * @returns Registered ids.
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
  snapshot(id: string): CanvasPanelRuntimeTestSnapshot | undefined {
    return this.entries.get(id)?.getSnapshot();
  }

  /** Removes all registrations. */
  clear(): void {
    this.entries.clear();
  }
}

/** Global property holding the process-wide Canvas Panel test registry. */
export const CANVAS_PANEL_TEST_REGISTRY_KEY = "__kveriaCanvasPanelTestRegistry";

/**
 * Returns the process-wide Canvas Panel test registry, creating it lazily.
 *
 * @returns Shared test registry.
 */
export function getCanvasPanelTestRegistry(): CanvasPanelTestRegistry {
  const globalObject = globalThis as unknown as Record<string, unknown>;
  const existing = globalObject[CANVAS_PANEL_TEST_REGISTRY_KEY];
  if (existing instanceof CanvasPanelTestRegistry) {
    return existing;
  }
  if (
    typeof existing === "object" &&
    existing !== null &&
    typeof (existing as CanvasPanelTestRegistry).register === "function" &&
    typeof (existing as CanvasPanelTestRegistry).get === "function" &&
    typeof (existing as CanvasPanelTestRegistry).listIds === "function"
  ) {
    return existing as CanvasPanelTestRegistry;
  }
  const registry = new CanvasPanelTestRegistry();
  globalObject[CANVAS_PANEL_TEST_REGISTRY_KEY] = registry;
  return registry;
}

/**
 * Computes local screen rect for a node using a function wrapping viewport
 * transforms, keeping test hook pure and reusable.
 */
export function computeCanvasNodeScreenRect(
  runtime: CanvasRuntime,
  nodeId: string,
): CanvasNodeScreenRect | null {
  const node = runtime.getDocument().nodes.find((item) => item.id === nodeId);
  if (node === undefined) {
    return null;
  }
  const topLeft = runtime.viewport.worldToScreen(
    node.position.x,
    node.position.y,
  );
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: node.size.width * runtime.viewport.zoom,
    height: node.size.height * runtime.viewport.zoom,
  };
}

/**
 * Computes local screen rect for a persisted stroke's raw point bounds.
 */
export function computeCanvasStrokeScreenRect(
  runtime: CanvasRuntime,
  strokeId: string,
): CanvasNodeScreenRect | null {
  const stroke = runtime
    .getDocument()
    .strokes.find((item) => item.id === strokeId);
  if (stroke === undefined) {
    return null;
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of stroke.points) {
    minX = Math.min(minX, point[0]);
    minY = Math.min(minY, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxY = Math.max(maxY, point[1]);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return null;
  }
  const pad = stroke.width / 2;
  const topLeft = runtime.viewport.worldToScreen(minX - pad, minY - pad);
  const bottomRight = runtime.viewport.worldToScreen(maxX + pad, maxY + pad);
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: Math.max(1, bottomRight.x - topLeft.x),
    height: Math.max(1, bottomRight.y - topLeft.y),
  };
}
