import type { Entity, Scene } from "@vectojs/core";
import type { CanvasTheme } from "./theme.ts";
import type { CanvasViewport, ViewportBounds } from "./viewport.ts";

/** Context passed when mounting layers into a VectoJS scene. */
export interface CanvasLayerContext {
  /** Active viewport shared across the surface. */
  readonly viewport: CanvasViewport;
  /** Active resolved Kveria canvas theme. */
  readonly theme: CanvasTheme;
}

/**
 * Reusable layer contract above `@vectojs/core`.
 *
 * Layers are ordered by ascending {@link order}, expose deterministic hit-test
 * priority, can participate in viewport culling and may own a VectoJS entity.
 */
export interface CanvasLayer {
  /** Stable unique layer identifier. */
  readonly id: string;
  /** Draw order, ascending (lower renders first/behind). */
  readonly order: number;
  /** Hit-test priority, descending (higher receives hits first). */
  readonly hitTestPriority: number;
  /** Whether the layer accepts pointer interaction. */
  readonly interactive: boolean;
  /** Whether the layer is currently visible. */
  visible: boolean;
  /** Optional VectoJS entity owned by the layer. */
  readonly entity?: Entity;
  /**
   * Optional custom mount hook. When omitted, the registry mounts
   * {@link entity} directly into the scene.
   */
  mount?(scene: Scene, context: CanvasLayerContext): void;
  /**
   * Optional custom unmount hook. When omitted, the registry removes
   * {@link entity} from the scene.
   */
  unmount?(scene: Scene, context?: CanvasLayerContext): void;
  /**
   * Returns layer world bounds for viewport culling, or `null` for an
   * unbounded layer that is never culled.
   */
  getWorldBounds?(): ViewportBounds | null;
  /** Receives theme updates from the host. */
  updateTheme?(theme: CanvasTheme): void;
  /** Receives viewport updates from the host. */
  updateViewport?(viewport: CanvasViewport): void;
  /** Releases layer-owned resources. */
  dispose?(): void;
}

/** Options for {@link CanvasLayerRegistry}. */
export interface CanvasLayerRegistryOptions {
  /** Notified when layer membership, visibility or ordering metadata changes. */
  readonly onChange?: () => void;
}

/**
 * Checks whether two axis-aligned rectangles intersect.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param a First rectangle.
 * @param b Second rectangle.
 * @returns `true` when the rectangles share positive-area space or edges.
 */
export function viewportBoundsIntersect(
  a: ViewportBounds,
  b: ViewportBounds,
): boolean {
  const aRight = a.x + a.width;
  const aBottom = a.y + a.height;
  const bRight = b.x + b.width;
  const bBottom = b.y + b.height;
  return a.x <= bRight && aRight >= b.x && a.y <= bBottom && aBottom >= b.y;
}

/**
 * Ordered registry for surface layers.
 *
 * Provides deterministic draw ordering, hit-test priority ordering, viewport
 * culling and mount/unmount coordination without touching DOM APIs.
 */
export class CanvasLayerRegistry {
  private readonly layers = new Map<string, CanvasLayer>();
  private readonly mounted = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private readonly onChange: (() => void) | undefined;

  /**
   * Creates a layer registry.
   *
   * @param options Optional change callback.
   */
  constructor(options: CanvasLayerRegistryOptions = {}) {
    this.onChange = options.onChange;
  }

  /**
   * Registers a layer.
   *
   * @param layer Layer implementing {@link CanvasLayer}.
   * @throws Error When a layer with the same id is already registered.
   */
  register(layer: CanvasLayer): void {
    if (layer.id.trim().length === 0) {
      throw new Error(
        "CanvasLayerRegistry.register: layer id must be non-empty",
      );
    }
    if (this.layers.has(layer.id)) {
      throw new Error(
        `CanvasLayerRegistry.register: duplicate layer id "${layer.id}"`,
      );
    }
    this.layers.set(layer.id, layer);
    this.notify();
  }

  /**
   * Unregisters a layer by id.
   *
   * @param id Layer identifier.
   * @param options Optional disposal flag.
   * @returns `true` when a layer was removed.
   */
  unregister(
    id: string,
    options: { readonly dispose?: boolean } = {},
  ): boolean {
    const layer = this.layers.get(id);
    if (layer === undefined) {
      return false;
    }
    this.layers.delete(id);
    this.mounted.delete(id);
    if (options.dispose === true) {
      layer.dispose?.();
    }
    this.notify();
    return true;
  }

  /**
   * Gets a registered layer by id.
   *
   * @param id Layer identifier.
   * @returns Layer or `undefined`.
   */
  get(id: string): CanvasLayer | undefined {
    return this.layers.get(id);
  }

  /**
   * Returns registered layers ordered by ascending draw order.
   *
   * @returns Ordered layer list.
   */
  list(): CanvasLayer[] {
    return [...this.layers.values()].sort((left, right) => {
      if (left.order !== right.order) {
        return left.order - right.order;
      }
      return left.id.localeCompare(right.id);
    });
  }

  /**
   * Returns ids of registered layers in draw order.
   *
   * @returns Ordered layer ids.
   */
  listIds(): string[] {
    return this.list().map((layer) => layer.id);
  }

  /**
   * Returns visible interactive layers ordered by descending hit-test priority.
   *
   * @returns Hit-test ordered layers.
   */
  hitTestOrder(): CanvasLayer[] {
    return [...this.layers.values()]
      .filter((layer) => layer.visible && layer.interactive)
      .sort((left, right) => {
        if (left.hitTestPriority !== right.hitTestPriority) {
          return right.hitTestPriority - left.hitTestPriority;
        }
        if (left.order !== right.order) {
          return right.order - left.order;
        }
        return left.id.localeCompare(right.id);
      });
  }

  /**
   * Returns layers that should render for the current viewport.
   *
   * Unbounded layers (`getWorldBounds()` absent or `null`) are never culled.
   *
   * @param viewport Active viewport.
   * @returns Visible layers in draw order after culling.
   */
  visibleLayers(viewport: CanvasViewport): CanvasLayer[] {
    const visibleBounds = viewport.getVisibleWorldBounds();
    return this.list().filter((layer) => {
      if (!layer.visible) {
        return false;
      }
      const bounds = layer.getWorldBounds?.();
      if (bounds === undefined || bounds === null) {
        return true;
      }
      return viewportBoundsIntersect(bounds, visibleBounds);
    });
  }

  /**
   * Mounts a single layer into the scene.
   *
   * @param scene Target VectoJS scene.
   * @param layer Layer to mount.
   * @param context Active viewport and theme context.
   */
  mountLayer(
    scene: Scene,
    layer: CanvasLayer,
    context: CanvasLayerContext,
  ): void {
    if (this.mounted.has(layer.id) || this.layers.get(layer.id) !== layer) {
      return;
    }
    if (typeof layer.mount === "function") {
      layer.mount(scene, context);
    } else if (layer.entity !== undefined) {
      scene.add(layer.entity);
    }
    this.mounted.add(layer.id);
  }

  /**
   * Unmounts a single mounted layer from the scene.
   *
   * @param scene Target VectoJS scene.
   * @param layer Layer to unmount.
   * @param context Optional viewport and theme context.
   */
  unmountLayer(
    scene: Scene,
    layer: CanvasLayer,
    context?: CanvasLayerContext,
  ): void {
    if (!this.mounted.has(layer.id)) {
      return;
    }
    if (typeof layer.unmount === "function") {
      layer.unmount(scene, context);
    } else if (layer.entity !== undefined) {
      scene.remove(layer.entity);
    }
    this.mounted.delete(layer.id);
  }

  /**
   * Mounts all layers into the scene in draw order.
   *
   * @param scene Target VectoJS scene.
   * @param context Active viewport and theme context.
   */
  mount(scene: Scene, context: CanvasLayerContext): void {
    for (const layer of this.list()) {
      this.mountLayer(scene, layer, context);
    }
  }

  /**
   * Unmounts all mounted layers in reverse draw order.
   *
   * @param scene Target VectoJS scene.
   * @param context Optional viewport and theme context.
   */
  unmount(scene: Scene, context?: CanvasLayerContext): void {
    for (const layer of this.list().reverse()) {
      this.unmountLayer(scene, layer, context);
    }
  }

  /**
   * Propagates a resolved theme update to every layer.
   *
   * @param theme New resolved canvas theme.
   */
  updateTheme(theme: CanvasTheme): void {
    for (const layer of this.list()) {
      layer.updateTheme?.(theme);
    }
  }

  /**
   * Propagates a viewport update to every layer.
   *
   * @param viewport Active viewport.
   */
  updateViewport(viewport: CanvasViewport): void {
    for (const layer of this.list()) {
      layer.updateViewport?.(viewport);
    }
  }

  /**
   * Subscribes to registry metadata changes.
   *
   * @param listener Callback invoked on changes.
   * @returns Unsubscribe function.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Disposes all registered layers and clears registry state.
   */
  dispose(): void {
    for (const layer of this.list()) {
      layer.dispose?.();
    }
    this.layers.clear();
    this.mounted.clear();
    this.listeners.clear();
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      listener();
    }
    this.onChange?.();
  }
}
