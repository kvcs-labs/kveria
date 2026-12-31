/**
 * Virtualized PDF page backdrop layout, LRU offscreen page cache, and
 * page-normalized Ink stroke anchoring.
 *
 * Keeps `@kveria/canvas` lightweight and free of `pdfjs-dist` by defining the
 * minimal {@link CanvasPdfBackdropHost} contract satisfied by `@kveria/reader`
 * or an optional PDF plugin.
 */
import type { ViewportBounds } from "@kveria/canvas-surface";
import {
  CANVAS_PAGE_DIMENSIONS,
  DEFAULT_CANVAS_PAGE_GAP,
} from "./paper-layout.ts";
import { computeStrokeBounds } from "./ink-geometry.ts";
import type {
  CanvasExtensionBag,
  CanvasNormalizedBbox,
  CanvasResource,
  CanvasStroke,
  CanvasStrokeAnchor,
  CanvasStrokeTarget,
} from "./types.ts";

/** Extension key storing per-document PDF backdrop layout metadata. */
export const CANVAS_PDF_BACKDROP_EXTENSION_KEY = "kveria.pdfBackdrop" as const;

/** Hard upper bound on virtualized PDF pages per Canvas document. */
export const MAX_PDF_BACKDROP_PAGES = 500;

/** Default page dimensions (A4 at 96 CSS DPI -> 0.75x PDF pt). */
export const DEFAULT_PDF_PAGE_SPEC: CanvasPdfPageSpec = {
  width: CANVAS_PAGE_DIMENSIONS.a4.width,
  height: CANVAS_PAGE_DIMENSIONS.a4.height,
};

/** Dimensions in 96 CSS DPI world pixels for one PDF page. */
export interface CanvasPdfPageSpec {
  readonly width: number;
  readonly height: number;
}

/** Persisted PDF backdrop metadata stored under `document.extensions["kveria.pdfBackdrop"]`. */
export interface CanvasPdfBackdropConfig {
  /** ID of the backing {@link CanvasResource} (`kind: "pdf"`). */
  readonly resourceId: string;
  /** Total page count (`1..MAX_PDF_BACKDROP_PAGES`). */
  readonly pageCount: number;
  /** Optional per-page world dimensions; missing entries fall back to A4. */
  readonly pages?: readonly CanvasPdfPageSpec[];
  /** Vertical gap between stacked pages in world units (defaults to `48`). */
  readonly pageGap?: number;
  /** Backdrop opacity in `[0.05..1]` (defaults to `1`). */
  readonly opacity?: number;
}

/** World-space rectangle representing one stacked PDF page (1-indexed). */
export interface CanvasPdfPageRect {
  readonly pageNumber: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Minimal PDF render result returned by a backdrop host. */
export interface CanvasPdfPageRenderResult {
  readonly pageNumber: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
}

/** Minimal PDF document handle mirroring `@kveria/reader`'s `PdfDocumentHandle`. */
export interface CanvasPdfDocumentLike {
  readonly pageCount: number;
  renderPage(
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale: number,
  ): Promise<CanvasPdfPageRenderResult>;
  destroy(): Promise<void>;
}

/** Optional host/plugin adapter supplying rasterized PDF backdrop pages. */
export interface CanvasPdfBackdropHost {
  loadDocument(resource: CanvasResource): Promise<CanvasPdfDocumentLike | null>;
}

/** Minimal canvas surface compatible with `HTMLCanvasElement` and test fakes. */
export interface CanvasPdfPageCanvasLike {
  width: number;
  height: number;
}

/** Cache key identifying one rasterized PDF page at a quantized zoom level. */
export interface CanvasPdfPageCacheKey {
  readonly resourceId: string;
  readonly pageNumber: number;
  readonly zoomKey: string;
}

/** Hit/miss/eviction counters reported by {@link CanvasPdfBackdropPageCache}. */
export interface CanvasPdfPageCacheStats {
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
  readonly size: number;
  readonly maxPages: number;
}

/** Configuration options for {@link CanvasPdfBackdropPageCache}. */
export interface CanvasPdfBackdropPageCacheOptions {
  /** Maximum cached rendered pages kept in LRU memory (defaults to `12`). */
  readonly maxPages?: number;
}

/**
 * Formats a stable cache key for PDF page rasterization scale.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param zoom Active viewport zoom factor.
 * @returns Quantized zoom key string.
 */
export function formatPdfBackdropZoomKey(zoom: number): string {
  const safe = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return (Math.round(safe * 4) / 4).toFixed(2);
}

/**
 * Clamps and validates a partial PDF backdrop configuration.
 *
 * Time complexity: `O(P)` when `pages` is provided, else `O(1)`.
 * Space complexity: `O(P)` when `pages` is provided, else `O(1)`.
 *
 * @param input Raw backdrop configuration candidate.
 * @returns Validated {@link CanvasPdfBackdropConfig}, or `null` if `resourceId` is empty.
 */
export function clampCanvasPdfBackdropConfig(
  input: Partial<CanvasPdfBackdropConfig> | null | undefined,
): CanvasPdfBackdropConfig | null {
  if (input === null || input === undefined) {
    return null;
  }
  const resourceId =
    typeof input.resourceId === "string" ? input.resourceId.trim() : "";
  if (resourceId.length === 0) {
    return null;
  }
  const rawCount = input.pageCount;
  const pageCount =
    typeof rawCount === "number" && Number.isFinite(rawCount)
      ? Math.max(1, Math.min(MAX_PDF_BACKDROP_PAGES, Math.round(rawCount)))
      : 1;
  const pageGap =
    typeof input.pageGap === "number" &&
    Number.isFinite(input.pageGap) &&
    input.pageGap >= 0
      ? Math.min(512, input.pageGap)
      : DEFAULT_CANVAS_PAGE_GAP;
  const opacity =
    typeof input.opacity === "number" && Number.isFinite(input.opacity)
      ? Math.max(0.05, Math.min(1, input.opacity))
      : 1;
  let pages: CanvasPdfPageSpec[] | undefined;
  if (Array.isArray(input.pages) && input.pages.length > 0) {
    pages = input.pages.slice(0, MAX_PDF_BACKDROP_PAGES).map((spec) => {
      const w =
        typeof spec?.width === "number" &&
        Number.isFinite(spec.width) &&
        spec.width > 0
          ? Math.max(64, Math.min(10000, spec.width))
          : DEFAULT_PDF_PAGE_SPEC.width;
      const h =
        typeof spec?.height === "number" &&
        Number.isFinite(spec.height) &&
        spec.height > 0
          ? Math.max(64, Math.min(10000, spec.height))
          : DEFAULT_PDF_PAGE_SPEC.height;
      return { width: w, height: h };
    });
  }
  return {
    resourceId,
    pageCount,
    ...(pages !== undefined ? { pages } : {}),
    pageGap,
    opacity,
  };
}

/**
 * Reads `document.extensions["kveria.pdfBackdrop"]`, returning `null` when
 * absent or malformed.
 *
 * Time complexity: `O(P)`. Space complexity: `O(P)`.
 *
 * @param extensions Optional document extension bag.
 * @returns Validated PDF backdrop config or `null`.
 */
export function readCanvasPdfBackdropConfig(
  extensions?: CanvasExtensionBag,
): CanvasPdfBackdropConfig | null {
  if (extensions === undefined || typeof extensions !== "object") {
    return null;
  }
  const raw = extensions[CANVAS_PDF_BACKDROP_EXTENSION_KEY];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Readonly<Record<string, unknown>>;
  return clampCanvasPdfBackdropConfig({
    ...(typeof record.resourceId === "string"
      ? { resourceId: record.resourceId }
      : {}),
    ...(typeof record.pageCount === "number"
      ? { pageCount: record.pageCount }
      : {}),
    ...(Array.isArray(record.pages)
      ? { pages: record.pages as readonly CanvasPdfPageSpec[] }
      : {}),
    ...(typeof record.pageGap === "number" ? { pageGap: record.pageGap } : {}),
    ...(typeof record.opacity === "number" ? { opacity: record.opacity } : {}),
  });
}

/**
 * Computes vertically stacked world-space rectangles for all pages in a PDF
 * backdrop configuration (`pageNumber` is 1-indexed).
 *
 * Time complexity: `O(P)` for `P` pages. Space complexity: `O(P)`.
 *
 * @param config Validated PDF backdrop configuration.
 * @returns Ordered list of stacked page rectangles.
 */
export function computePdfBackdropPageRects(
  config: CanvasPdfBackdropConfig,
): readonly CanvasPdfPageRect[] {
  const count = Math.max(
    1,
    Math.min(MAX_PDF_BACKDROP_PAGES, Math.round(config.pageCount)),
  );
  const gap =
    typeof config.pageGap === "number" &&
    Number.isFinite(config.pageGap) &&
    config.pageGap >= 0
      ? config.pageGap
      : DEFAULT_CANVAS_PAGE_GAP;
  const rects: CanvasPdfPageRect[] = [];
  let cursorY = 0;
  for (let index = 0; index < count; index += 1) {
    const spec = config.pages?.[index] ?? DEFAULT_PDF_PAGE_SPEC;
    rects.push({
      pageNumber: index + 1,
      x: 0,
      y: cursorY,
      width: spec.width,
      height: spec.height,
    });
    cursorY += spec.height + gap;
  }
  return rects;
}

/**
 * Returns only the PDF pages intersecting `visibleWorld`, expanded by
 * `overscanPages` above and below for smooth virtualized scrolling.
 *
 * Time complexity: `O(P)` for `P` pages. Space complexity: `O(V)` for `V` visible pages.
 *
 * @param pages Ordered page rectangles from {@link computePdfBackdropPageRects}.
 * @param visibleWorld Current viewport bounds in world coordinates.
 * @param overscanPages Extra pages to keep mounted before/after the viewport.
 * @returns Subset of page rectangles to render/retain.
 */
export function computeVisiblePdfPages(
  pages: readonly CanvasPdfPageRect[],
  visibleWorld: ViewportBounds,
  overscanPages = 1,
): readonly CanvasPdfPageRect[] {
  if (pages.length === 0) {
    return [];
  }
  const minY = visibleWorld.y;
  const maxY = visibleWorld.y + Math.max(0, visibleWorld.height);
  const minX = visibleWorld.x;
  const maxX = visibleWorld.x + Math.max(0, visibleWorld.width);
  let first = -1;
  let last = -1;
  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) {
      continue;
    }
    const intersectsY = page.y + page.height >= minY && page.y <= maxY;
    const intersectsX = page.x + page.width >= minX && page.x <= maxX;
    if (intersectsY && intersectsX) {
      if (first < 0) {
        first = i;
      }
      last = i;
    }
  }
  if (first < 0) {
    // When horizontally off-page or between gaps, pick the nearest vertical window.
    return [];
  }
  const overscan = Math.max(0, Math.round(overscanPages));
  const start = Math.max(0, first - overscan);
  const end = Math.min(pages.length - 1, last + overscan);
  return pages.slice(start, end + 1);
}

/**
 * Bounded LRU cache of rasterized PDF backdrop pages keyed by
 * `(resourceId, pageNumber, zoomKey)`.
 *
 * Time complexity: `O(1)` average for lookup, insertion, and eviction.
 * Space complexity: `O(maxPages)`.
 */
export class CanvasPdfBackdropPageCache<
  TCanvas extends CanvasPdfPageCanvasLike = CanvasPdfPageCanvasLike,
> {
  private readonly maxPages: number;
  private readonly entries = new Map<string, TCanvas>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private disposed = false;

  /**
   * Creates a bounded LRU page cache.
   *
   * @param options Cache capacity configuration.
   */
  constructor(options: CanvasPdfBackdropPageCacheOptions = {}) {
    this.maxPages = Math.max(1, Math.floor(options.maxPages ?? 12));
  }

  private toKey(key: CanvasPdfPageCacheKey): string {
    return `${key.resourceId}:${key.pageNumber}:${key.zoomKey}`;
  }

  /**
   * Retrieves a cached page canvas and promotes it to MRU, or returns `null`.
   *
   * @param key Page cache identity tuple.
   * @returns Cached canvas or `null`.
   */
  get(key: CanvasPdfPageCacheKey): TCanvas | null {
    if (this.disposed) {
      return null;
    }
    const id = this.toKey(key);
    const existing = this.entries.get(id);
    if (existing === undefined) {
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    this.entries.delete(id);
    this.entries.set(id, existing);
    return existing;
  }

  /**
   * Stores a rasterized page canvas and evicts the least-recently-used entry
   * when exceeding `maxPages`.
   *
   * @param key Page cache identity tuple.
   * @param canvas Rendered page canvas.
   */
  set(key: CanvasPdfPageCacheKey, canvas: TCanvas): void {
    if (this.disposed) {
      return;
    }
    const id = this.toKey(key);
    if (this.entries.has(id)) {
      this.entries.delete(id);
    }
    this.entries.set(id, canvas);
    while (this.entries.size > this.maxPages) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.entries.delete(oldest);
      this.evictions += 1;
    }
  }

  /**
   * Evicts cached pages. When `resourceId` is supplied, only entries matching
   * that resource are cleared.
   *
   * @param resourceId Optional resource identifier filter.
   */
  invalidate(resourceId?: string): void {
    if (resourceId === undefined) {
      this.entries.clear();
      return;
    }
    const prefix = `${resourceId}:`;
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
      }
    }
  }

  /** Returns cache hit/miss/eviction counters. */
  getStats(): CanvasPdfPageCacheStats {
    return {
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      size: this.entries.size,
      maxPages: this.maxPages,
    };
  }

  /** Clears all cached entries and blocks further inserts. Idempotent. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.entries.clear();
  }
}

/**
 * Finds the PDF page rectangle with the greatest overlap with a stroke's
 * bounding box (falling back to centroid containment).
 *
 * Time complexity: `O(P + N)`. Space complexity: `O(1)`.
 *
 * @param stroke Ink stroke to locate.
 * @param pages Stacked PDF page rectangles.
 * @returns Matched page rectangle, or `null` when outside all pages.
 */
export function resolveStrokePdfPage(
  stroke: Pick<CanvasStroke, "points" | "width">,
  pages: readonly CanvasPdfPageRect[],
): CanvasPdfPageRect | null {
  if (stroke.points.length === 0 || pages.length === 0) {
    return null;
  }
  const bounds = computeStrokeBounds(
    stroke.points,
    Math.max(0.5, stroke.width / 2),
  );
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  let bestPage: CanvasPdfPageRect | null = null;
  let bestArea = 0;
  for (const page of pages) {
    const ox = Math.max(
      0,
      Math.min(bounds.maxX, page.x + page.width) -
        Math.max(bounds.minX, page.x),
    );
    const oy = Math.max(
      0,
      Math.min(bounds.maxY, page.y + page.height) -
        Math.max(bounds.minY, page.y),
    );
    const area = ox * oy;
    if (area > bestArea) {
      bestArea = area;
      bestPage = page;
    }
  }
  if (bestPage !== null) {
    return bestPage;
  }
  for (const page of pages) {
    if (
      cx >= page.x &&
      cx <= page.x + page.width &&
      cy >= page.y &&
      cy <= page.y + page.height
    ) {
      return page;
    }
  }
  return null;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Computes page-normalized `[0..1]` visual anchor metadata and resource target
 * linking an Ink stroke to its overlapping PDF backdrop page.
 *
 * Time complexity: `O(P + N)`. Space complexity: `O(1)`.
 *
 * @param stroke Source Ink stroke.
 * @param config Active PDF backdrop configuration.
 * @param resource Backing PDF {@link CanvasResource}.
 * @returns Updated stroke with `target` and page-normalized `anchor`, or the original stroke if it lies outside all pages.
 */
export function anchorStrokeToPdfBackdrop(
  stroke: CanvasStroke,
  config: CanvasPdfBackdropConfig,
  resource: CanvasResource,
): CanvasStroke {
  const pages = computePdfBackdropPageRects(config);
  const page = resolveStrokePdfPage(stroke, pages);
  if (page === null) {
    return stroke;
  }
  const bounds = computeStrokeBounds(
    stroke.points,
    Math.max(0.5, stroke.width / 2),
  );
  const normX = round4(clamp01((bounds.minX - page.x) / page.width));
  const normY = round4(clamp01((bounds.minY - page.y) / page.height));
  const normMaxX = round4(clamp01((bounds.maxX - page.x) / page.width));
  const normMaxY = round4(clamp01((bounds.maxY - page.y) / page.height));
  const bbox: CanvasNormalizedBbox = {
    x: normX,
    y: normY,
    width: round4(Math.max(0.0001, normMaxX - normX)),
    height: round4(Math.max(0.0001, normMaxY - normY)),
  };
  const centerX = round4(clamp01(normX + bbox.width / 2));
  const centerY = round4(clamp01(normY + bbox.height / 2));
  const target: CanvasStrokeTarget = {
    kind: "resource",
    id: resource.id,
  };
  const anchor: CanvasStrokeAnchor = {
    x: centerX,
    y: centerY,
    resource: {
      sourceRefId: resource.sourceRefId,
      path: resource.path,
      ...(resource.docId !== undefined ? { docId: resource.docId } : {}),
      ...(resource.sha256 !== undefined ? { sha256: resource.sha256 } : {}),
      visualAnchor: {
        anchorId: `pdf-p${page.pageNumber}-${stroke.id}`.slice(0, 128),
        pageOrEntry: page.pageNumber,
        bbox,
      },
    },
  };
  return {
    ...stroke,
    target,
    anchor,
  };
}

/**
 * Projects a stroke's normalized PDF anchor bounding box back into world
 * coordinates on `targetPageRect` so annotations stay aligned across zoom or
 * page dimension changes.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param stroke Anchored Ink stroke carrying `anchor.resource.visualAnchor.bbox`.
 * @param targetPageRect Destination page rectangle in world coordinates.
 * @returns Projected world-space rectangle, or `null` when no normalized bbox is present.
 */
export function projectStrokeFromPdfAnchor(
  stroke: Pick<CanvasStroke, "anchor">,
  targetPageRect: CanvasPdfPageRect,
): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
} | null {
  const bbox = stroke.anchor?.resource?.visualAnchor?.bbox;
  if (bbox === undefined) {
    return null;
  }
  return {
    x: targetPageRect.x + bbox.x * targetPageRect.width,
    y: targetPageRect.y + bbox.y * targetPageRect.height,
    width: bbox.width * targetPageRect.width,
    height: bbox.height * targetPageRect.height,
  };
}
