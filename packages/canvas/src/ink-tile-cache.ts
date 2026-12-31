/** Minimal 2D drawing surface interface compatible with `OffscreenCanvas` and `HTMLCanvasElement`. */
export interface InkTileCanvasLike {
  width: number;
  height: number;
  getContext(contextId: "2d"): InkTileContextLike | null;
}

/** Minimal Canvas2D context subset required for rasterizing Ink tiles. */
export interface InkTileContextLike {
  clearRect(x: number, y: number, w: number, h: number): void;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  fill(): void;
  globalAlpha: number;
  fillStyle: string | CanvasGradient | CanvasPattern;
}

/** Factory returning a writable offscreen tile canvas, or `null` when unsupported. */
export type InkTileCanvasFactory = (
  width: number,
  height: number,
) => InkTileCanvasLike | null;

/** Key identifying one rasterized tile in {@link CanvasInkTileCache}. */
export interface InkTileKeyParams {
  /** Integer tile column index in scaled world-tile coordinates. */
  readonly tileX: number;
  /** Integer tile row index in scaled world-tile coordinates. */
  readonly tileY: number;
  /** Quantized zoom key (e.g. `zoom.toFixed(2)`). */
  readonly zoomKey: string;
  /** Monotonic Ink document revision string. */
  readonly revisionKey: string;
}

/** Configuration options for {@link CanvasInkTileCache}. */
export interface CanvasInkTileCacheOptions {
  /** Tile edge length in CSS/device pixels (defaults to `512`). */
  readonly tileSizePx?: number;
  /** Maximum cached tiles kept in LRU memory (defaults to `48`). */
  readonly maxTiles?: number;
  /** Optional custom factory for tests or alternate rendering hosts. */
  readonly createCanvas?: InkTileCanvasFactory;
}

/** Cache hit/miss/eviction statistics exposed for diagnostics and tests. */
export interface CanvasInkTileCacheStats {
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
  readonly size: number;
  readonly maxTiles: number;
}

function defaultCreateTileCanvas(
  width: number,
  height: number,
): InkTileCanvasLike | null {
  if (typeof OffscreenCanvas !== "undefined") {
    try {
      return new OffscreenCanvas(width, height) as unknown as InkTileCanvasLike;
    } catch {
      return null;
    }
  }
  const doc = (globalThis as { document?: Document }).document;
  if (doc !== undefined && typeof doc.createElement === "function") {
    try {
      const canvas = doc.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      return canvas as unknown as InkTileCanvasLike;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Formats a stable cache key for the current viewport zoom level.
 *
 * @param zoom Active viewport zoom factor.
 * @returns Quantized zoom string.
 */
export function formatInkTileZoomKey(zoom: number): string {
  const safe = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return safe.toFixed(2);
}

/**
 * Bounded LRU cache of rasterized Ink tile canvases keyed by
 * `(tileX, tileY, zoomKey, revisionKey)`.
 *
 * Time complexity: `O(1)` average for lookup, LRU promotion, and eviction.
 * Space complexity: `O(maxTiles * tileSizePx^2)`.
 */
export class CanvasInkTileCache {
  /** Edge length of each square tile in pixels. */
  public readonly tileSizePx: number;
  private readonly maxTiles: number;
  private readonly createCanvas: InkTileCanvasFactory;
  private readonly entries = new Map<string, InkTileCanvasLike>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private disposed = false;

  /**
   * Creates a bounded LRU offscreen tile cache.
   *
   * @param options Tile dimensions, capacity, and optional canvas factory.
   */
  constructor(options: CanvasInkTileCacheOptions = {}) {
    this.tileSizePx = Math.max(128, Math.floor(options.tileSizePx ?? 512));
    this.maxTiles = Math.max(4, Math.floor(options.maxTiles ?? 48));
    this.createCanvas = options.createCanvas ?? defaultCreateTileCanvas;
  }

  /**
   * Retrieves a cached tile or allocates and renders it on a cache miss.
   * Returns `null` when offscreen canvas allocation is unavailable.
   *
   * @param params Tile identity tuple.
   * @param renderFn Callback that paints world-space Ink into the tile context.
   * @returns Cached tile canvas, or `null` when unsupported or disposed.
   */
  getOrRenderTile(
    params: InkTileKeyParams,
    renderFn: (ctx: InkTileContextLike, tileCanvas: InkTileCanvasLike) => void,
  ): InkTileCanvasLike | null {
    if (this.disposed) {
      return null;
    }
    const key = `${params.tileX}:${params.tileY}:${params.zoomKey}:${params.revisionKey}`;
    const cached = this.entries.get(key);
    if (cached !== undefined) {
      this.hits += 1;
      // Promote to most-recently-used position.
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached;
    }
    const canvas = this.createCanvas(this.tileSizePx, this.tileSizePx);
    if (canvas === null) {
      return null;
    }
    const ctx = canvas.getContext("2d");
    if (ctx === null) {
      return null;
    }
    this.misses += 1;
    ctx.clearRect(0, 0, this.tileSizePx, this.tileSizePx);
    renderFn(ctx, canvas);

    this.entries.set(key, canvas);
    while (this.entries.size > this.maxTiles) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
      this.evictions += 1;
    }
    return canvas;
  }

  /**
   * Clears cached tiles. When `keepRevisionKey` is provided, only tiles that
   * do not match that revision are evicted.
   *
   * @param keepRevisionKey Optional revision key to retain.
   */
  invalidate(keepRevisionKey?: string): void {
    if (keepRevisionKey === undefined) {
      this.entries.clear();
      return;
    }
    const suffix = `:${keepRevisionKey}`;
    for (const key of this.entries.keys()) {
      if (!key.endsWith(suffix)) {
        this.entries.delete(key);
      }
    }
  }

  /** Returns current cache hit/miss/eviction counters. */
  getStats(): CanvasInkTileCacheStats {
    return {
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      size: this.entries.size,
      maxTiles: this.maxTiles,
    };
  }

  /** Clears all cached tiles and prevents future allocations. Idempotent. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.entries.clear();
  }
}
