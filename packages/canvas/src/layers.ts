import {
  Entity,
  type A11yAttributes,
  type IRenderer,
  type Scene,
} from "@vectojs/core";
import type {
  CanvasLayer,
  CanvasLayerContext,
  CanvasTheme,
  CanvasViewport,
  ViewportBounds,
} from "@kveria/canvas-surface";
import { computePersistedStrokeOutline } from "./stroke-outline.ts";
import { readCanvasMotionFrameExtension } from "./motion.ts";
import { computePartialStrokeOutline } from "./motion-render.ts";
import type { CanvasRuntime } from "./runtime.ts";
import type { CanvasBounds, CanvasStroke } from "./types.ts";
import {
  computeCombinedStrokesBounds,
  computeInkSelectionHandles,
  computeStrokeBounds,
} from "./ink-geometry.ts";
import { CanvasInkTileCache, formatInkTileZoomKey } from "./ink-tile-cache.ts";
import {
  CanvasPdfBackdropPageCache,
  computePdfBackdropPageRects,
  computeVisiblePdfPages,
  formatPdfBackdropZoomKey,
  readCanvasPdfBackdropConfig,
  type CanvasPdfBackdropHost,
  type CanvasPdfDocumentLike,
} from "./pdf-backdrop.ts";

/** Stable layer identifiers registered by the Canvas VectoJS surface. */
export const CANVAS_PANEL_LAYER_IDS = {
  pdfBackdrop: "canvas-pdf-backdrop",
  ink: "canvas-ink",
  hud: "canvas-ink-hud",
} as const;

interface CachedOutline {
  readonly outline: readonly (readonly [number, number])[];
  readonly bounds: CanvasBounds;
}

const outlineCache = new WeakMap<CanvasStroke, CachedOutline>();

function outlineForStroke(stroke: CanvasStroke): CachedOutline {
  const cached = outlineCache.get(stroke);
  if (cached !== undefined) {
    return cached;
  }
  const motion = readCanvasMotionFrameExtension(stroke.extensions);
  const computed =
    motion?.drawProgress !== undefined && motion.drawProgress < 1
      ? computePartialStrokeOutline(stroke, motion.drawProgress)
      : computePersistedStrokeOutline(stroke);
  const entry: CachedOutline = {
    outline: computed.outline,
    bounds: computed.bounds,
  };
  outlineCache.set(stroke, entry);
  return entry;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.max(0, Math.min(1, value));
}

function boundsIntersect(a: CanvasBounds, b: ViewportBounds): boolean {
  return (
    a.minX <= b.x + b.width &&
    a.maxX >= b.x &&
    a.minY <= b.y + b.height &&
    a.maxY >= b.y
  );
}

function traceOutline(
  renderer: IRenderer,
  outline: readonly (readonly [number, number])[],
): void {
  const first = outline[0];
  if (first === undefined) {
    return;
  }
  renderer.beginPath();
  renderer.moveTo(first[0], first[1]);
  for (let index = 1; index < outline.length; index += 1) {
    const point = outline[index];
    if (point !== undefined) {
      renderer.lineTo(point[0], point[1]);
    }
  }
  renderer.closePath();
}

abstract class CanvasInkEntity extends Entity {
  protected readonly runtime: CanvasRuntime;
  protected theme: CanvasTheme | null = null;
  protected viewport: CanvasViewport | null = null;

  constructor(runtime: CanvasRuntime, id: string) {
    super(id);
    this.runtime = runtime;
    this.interactive = false;
    this.a11yProjection = "never";
    this.a11yHidden = true;
  }

  setTheme(theme: CanvasTheme): void {
    this.theme = theme;
  }

  setViewport(viewport: CanvasViewport): void {
    this.viewport = viewport;
  }

  override getA11yAttributes(): A11yAttributes {
    return {
      tag: "div",
      role: "presentation",
      pointerEvents: "none",
    };
  }

  override getBounds(): null {
    return null;
  }

  override isPointInside(): boolean {
    return false;
  }

  override render(renderer: IRenderer): void {
    const theme = this.theme;
    const viewport = this.viewport ?? this.runtime.viewport;
    if (theme === null || viewport.width <= 0 || viewport.height <= 0) {
      return;
    }
    const visibleWorld = viewport.getVisibleWorldBounds();
    const cullBounds: ViewportBounds = {
      x: visibleWorld.x - 48 / viewport.zoom,
      y: visibleWorld.y - 48 / viewport.zoom,
      width: visibleWorld.width + 96 / viewport.zoom,
      height: visibleWorld.height + 96 / viewport.zoom,
    };
    renderer.save();
    renderer.translate(viewport.panX, viewport.panY);
    renderer.scale(viewport.zoom, viewport.zoom);
    this.paint(renderer, theme, viewport, cullBounds);
    renderer.restore();
    renderer.flush();
  }

  protected abstract paint(
    renderer: IRenderer,
    theme: CanvasTheme,
    viewport: CanvasViewport,
    cullBounds: ViewportBounds,
  ): void;
}

class CanvasInkStrokeEntity extends CanvasInkEntity {
  private readonly tileCache = new CanvasInkTileCache({
    tileSizePx: 512,
    maxTiles: 48,
  });
  private lastRevisionKey = "";

  constructor(runtime: CanvasRuntime) {
    super(runtime, CANVAS_PANEL_LAYER_IDS.ink);
  }

  override destroy(): void {
    this.tileCache.dispose();
    super.destroy();
  }

  protected override paint(
    renderer: IRenderer,
    _theme: CanvasTheme,
    viewport: CanvasViewport,
    cullBounds: ViewportBounds,
  ): void {
    const hasTransientPreview =
      this.runtime.getErasedPreviewIds().length > 0 ||
      this.runtime.getSplitPreviewStrokes().length > 0;
    const paintedWithTiles =
      !hasTransientPreview && this.paintWithTiles(renderer, viewport);

    if (!paintedWithTiles) {
      const entries = this.runtime.queryRenderableStrokes(cullBounds);
      for (const { stroke, layer } of entries) {
        const outlined = outlineForStroke(stroke);
        if (
          outlined.outline.length === 0 ||
          !boundsIntersect(outlined.bounds, cullBounds)
        ) {
          continue;
        }
        const layerOpacity = layer?.opacity ?? 1;
        const alpha = clampUnit(stroke.opacity * layerOpacity);
        if (alpha <= 0) {
          continue;
        }
        renderer.save();
        renderer.setGlobalAlpha(alpha);
        traceOutline(renderer, outlined.outline);
        renderer.fill(stroke.color);
        renderer.restore();
      }
    }

    const draft = this.runtime.hasExternalDraftRenderer()
      ? null
      : this.runtime.getDraftStroke();
    if (draft !== null) {
      const draftLayer = this.runtime.getLayer(draft.layerId);
      if (draftLayer?.visible !== false) {
        const computed = computePersistedStrokeOutline(draft, { last: false });
        if (computed.outline.length > 0) {
          const alpha = clampUnit(draft.opacity * (draftLayer?.opacity ?? 1));
          if (alpha > 0) {
            renderer.save();
            renderer.setGlobalAlpha(alpha);
            traceOutline(renderer, computed.outline);
            renderer.fill(draft.color);
            renderer.restore();
          }
        }
      }
    }
  }

  private paintWithTiles(
    renderer: IRenderer,
    viewport: CanvasViewport,
  ): boolean {
    const zoom = Math.max(0.1, viewport.zoom);
    const tileSizePx = this.tileCache.tileSizePx;
    const tileWorldSize = tileSizePx / zoom;
    const visible = viewport.getVisibleWorldBounds();
    const minTileX = Math.floor(visible.x / tileWorldSize);
    const maxTileX = Math.floor((visible.x + visible.width) / tileWorldSize);
    const minTileY = Math.floor(visible.y / tileWorldSize);
    const maxTileY = Math.floor((visible.y + visible.height) / tileWorldSize);

    // Guard against extreme zoom-out creating too many tile allocations.
    const tileCount = (maxTileX - minTileX + 1) * (maxTileY - minTileY + 1);
    if (tileCount <= 0 || tileCount > 36) {
      return false;
    }

    const zoomKey = formatInkTileZoomKey(zoom);
    const revisionKey = String(this.runtime.getInkRevision());
    if (revisionKey !== this.lastRevisionKey) {
      this.tileCache.invalidate(revisionKey);
      this.lastRevisionKey = revisionKey;
    }

    for (let ty = minTileY; ty <= maxTileY; ty += 1) {
      for (let tx = minTileX; tx <= maxTileX; tx += 1) {
        const worldX = tx * tileWorldSize;
        const worldY = ty * tileWorldSize;
        const pad = 24 / zoom;
        const tileQueryBounds: ViewportBounds = {
          x: worldX - pad,
          y: worldY - pad,
          width: tileWorldSize + pad * 2,
          height: tileWorldSize + pad * 2,
        };
        const tileCanvas = this.tileCache.getOrRenderTile(
          { tileX: tx, tileY: ty, zoomKey, revisionKey },
          (ctx) => {
            const entries =
              this.runtime.queryRenderableStrokes(tileQueryBounds);
            if (entries.length === 0) {
              return;
            }
            ctx.save();
            ctx.scale(zoom, zoom);
            ctx.translate(-worldX, -worldY);
            for (const { stroke, layer } of entries) {
              const outlined = outlineForStroke(stroke);
              if (outlined.outline.length === 0) {
                continue;
              }
              const alpha = clampUnit(stroke.opacity * (layer?.opacity ?? 1));
              if (alpha <= 0) {
                continue;
              }
              const first = outlined.outline[0];
              if (first === undefined) {
                continue;
              }
              ctx.globalAlpha = alpha;
              ctx.fillStyle = stroke.color;
              ctx.beginPath();
              ctx.moveTo(first[0], first[1]);
              for (let index = 1; index < outlined.outline.length; index += 1) {
                const pt = outlined.outline[index];
                if (pt !== undefined) {
                  ctx.lineTo(pt[0], pt[1]);
                }
              }
              ctx.closePath();
              ctx.fill();
            }
            ctx.restore();
          },
        );
        if (tileCanvas === null) {
          return false;
        }
        renderer.drawImage(
          tileCanvas as unknown as CanvasImageSource,
          worldX,
          worldY,
          tileWorldSize,
          tileWorldSize,
        );
      }
    }
    return true;
  }
}

class CanvasInkHudEntity extends CanvasInkEntity {
  constructor(runtime: CanvasRuntime) {
    super(runtime, CANVAS_PANEL_LAYER_IDS.hud);
  }

  protected override paint(
    renderer: IRenderer,
    theme: CanvasTheme,
    viewport: CanvasViewport,
    cullBounds: ViewportBounds,
  ): void {
    const selected = this.runtime.getSelectedStrokes();
    const zoom = Math.max(0.1, viewport.zoom);
    const selectionColor = theme.paint.focusRing;
    const accent = theme.paint.accent;
    for (const stroke of selected) {
      const bounds = computeStrokeBounds(stroke.points, stroke.width / 2 + 4);
      if (!boundsIntersect(bounds, cullBounds)) {
        continue;
      }
      renderer.save();
      renderer.setGlobalAlpha(0.9);
      renderer.beginPath();
      renderer.roundRect(
        bounds.minX,
        bounds.minY,
        bounds.width,
        bounds.height,
        6 / zoom,
      );
      renderer.stroke(selectionColor, 1.5 / zoom);
      renderer.restore();
    }
    const combined = computeCombinedStrokesBounds(selected);
    if (combined !== null && boundsIntersect(combined, cullBounds)) {
      const handles = computeInkSelectionHandles(combined, zoom);
      const handleSize = 7 / zoom;
      const half = handleSize / 2;
      const topCenterX = (combined.minX + combined.maxX) / 2;
      renderer.save();
      renderer.setGlobalAlpha(0.95);
      renderer.beginPath();
      renderer.roundRect(
        combined.minX,
        combined.minY,
        combined.width,
        combined.height,
        4 / zoom,
      );
      renderer.stroke(accent, 1.25 / zoom);
      // Stem + rotation handle
      renderer.beginPath();
      renderer.moveTo(topCenterX, combined.minY);
      renderer.lineTo(handles.rotate.x, handles.rotate.y);
      renderer.stroke(accent, 1.25 / zoom);
      renderer.beginPath();
      renderer.arc(
        handles.rotate.x,
        handles.rotate.y,
        4.5 / zoom,
        0,
        Math.PI * 2,
        false,
      );
      renderer.fill(theme.paint.background);
      renderer.stroke(accent, 1.5 / zoom);
      // Corner scale handles
      for (const corner of [handles.nw, handles.ne, handles.se, handles.sw]) {
        renderer.beginPath();
        renderer.roundRect(
          corner.x - half,
          corner.y - half,
          handleSize,
          handleSize,
          1 / zoom,
        );
        renderer.fill(theme.paint.background);
        renderer.stroke(accent, 1.5 / zoom);
      }
      renderer.restore();
    }
    const lasso = this.runtime.getDraftLasso();
    if (lasso.length >= 2) {
      const first = lasso[0];
      if (first !== undefined) {
        renderer.save();
        renderer.beginPath();
        renderer.moveTo(first.x, first.y);
        for (let index = 1; index < lasso.length; index += 1) {
          const point = lasso[index];
          if (point !== undefined) {
            renderer.lineTo(point.x, point.y);
          }
        }
        if (lasso.length >= 3) {
          renderer.closePath();
          renderer.setGlobalAlpha(0.12);
          renderer.fill(accent);
          renderer.setGlobalAlpha(0.9);
          renderer.stroke(accent, 1.5 / zoom);
        } else {
          renderer.setGlobalAlpha(0.8);
          renderer.stroke(accent, 1.2 / zoom);
        }
        renderer.restore();
      }
    }
  }
}

abstract class BaseCanvasInkLayer implements CanvasLayer {
  public readonly id: string;
  public readonly order: number;
  public readonly hitTestPriority: number;
  public readonly interactive = false;
  public visible = true;
  public readonly entity: CanvasInkEntity;
  private mountedScene: Scene | null = null;

  constructor(id: string, order: number, entity: CanvasInkEntity) {
    this.id = id;
    this.order = order;
    this.hitTestPriority = order;
    this.entity = entity;
  }

  public mount(scene: Scene, context: CanvasLayerContext): void {
    this.entity.setViewport(context.viewport);
    this.entity.setTheme(context.theme);
    if (this.mountedScene === scene) {
      return;
    }
    if (this.mountedScene !== null) {
      this.mountedScene.remove(this.entity);
    }
    scene.add(this.entity);
    this.mountedScene = scene;
  }

  public unmount(scene: Scene): void {
    if (this.mountedScene === scene) {
      scene.remove(this.entity);
      this.mountedScene = null;
    }
  }

  public getWorldBounds(): null {
    return null;
  }

  public updateTheme(theme: CanvasTheme): void {
    this.entity.setTheme(theme);
  }

  public updateViewport(viewport: CanvasViewport): void {
    this.entity.setViewport(viewport);
  }

  public dispose(): void {
    this.entity.destroy();
    this.mountedScene = null;
  }
}

class CanvasInkStrokeLayer extends BaseCanvasInkLayer {
  constructor(runtime: CanvasRuntime) {
    super(CANVAS_PANEL_LAYER_IDS.ink, 20, new CanvasInkStrokeEntity(runtime));
  }
}

class CanvasInkHudLayer extends BaseCanvasInkLayer {
  constructor(runtime: CanvasRuntime) {
    super(CANVAS_PANEL_LAYER_IDS.hud, 30, new CanvasInkHudEntity(runtime));
  }
}

class CanvasPdfBackdropEntity extends Entity {
  private readonly runtime: CanvasRuntime;
  private readonly host: CanvasPdfBackdropHost | undefined;
  private readonly pageCache =
    new CanvasPdfBackdropPageCache<HTMLCanvasElement>({ maxPages: 12 });
  private theme: CanvasTheme | null = null;
  private viewport: CanvasViewport | null = null;
  private loadedResourceId: string | null = null;
  private pdfDocPromise: Promise<CanvasPdfDocumentLike | null> | null = null;
  private pdfDoc: CanvasPdfDocumentLike | null = null;
  private readonly pendingPages = new Set<string>();
  private disposed = false;

  constructor(runtime: CanvasRuntime, host?: CanvasPdfBackdropHost) {
    super(CANVAS_PANEL_LAYER_IDS.pdfBackdrop);
    this.runtime = runtime;
    this.host = host;
    this.interactive = false;
    this.a11yProjection = "never";
    this.a11yHidden = true;
  }

  setTheme(theme: CanvasTheme): void {
    this.theme = theme;
  }

  setViewport(viewport: CanvasViewport): void {
    this.viewport = viewport;
  }

  override getA11yAttributes(): A11yAttributes {
    return {
      tag: "div",
      role: "presentation",
      pointerEvents: "none",
    };
  }

  override getBounds(): null {
    return null;
  }

  override isPointInside(): boolean {
    return false;
  }

  override destroy(): void {
    this.disposed = true;
    this.pendingPages.clear();
    this.pageCache.dispose();
    if (this.pdfDoc !== null) {
      void this.pdfDoc.destroy().catch(() => {});
      this.pdfDoc = null;
    }
    this.pdfDocPromise = null;
    this.loadedResourceId = null;
    super.destroy();
  }

  private ensureDocument(resourceId: string): void {
    if (this.host === undefined || this.loadedResourceId === resourceId) {
      return;
    }
    if (this.pdfDoc !== null) {
      void this.pdfDoc.destroy().catch(() => {});
      this.pdfDoc = null;
    }
    this.pendingPages.clear();
    this.pageCache.invalidate();
    this.loadedResourceId = resourceId;
    const resource = this.runtime
      .getRenderableDocument()
      .resources.find((item) => item.id === resourceId);
    if (resource === undefined) {
      this.pdfDocPromise = null;
      return;
    }
    const promise = this.host
      .loadDocument(resource)
      .then((doc) => {
        if (this.disposed || this.loadedResourceId !== resourceId) {
          void doc?.destroy().catch(() => {});
          return null;
        }
        this.pdfDoc = doc;
        if (doc !== null) {
          this.runtime.requestRedraw("canvas-pdf-loaded");
        }
        return doc;
      })
      .catch(() => null);
    this.pdfDocPromise = promise;
  }

  private requestPageRender(
    resourceId: string,
    pageNumber: number,
    zoomKey: string,
    scale: number,
  ): void {
    const doc = this.pdfDoc;
    if (doc === null || this.disposed) {
      return;
    }
    if (typeof globalThis.document === "undefined") {
      return;
    }
    const pendingKey = `${resourceId}:${pageNumber}:${zoomKey}`;
    if (this.pendingPages.has(pendingKey)) {
      return;
    }
    this.pendingPages.add(pendingKey);
    const canvas = globalThis.document.createElement("canvas");
    void doc
      .renderPage(pageNumber, canvas, Math.max(0.25, Math.min(4, scale)))
      .then(() => {
        if (this.disposed || this.loadedResourceId !== resourceId) {
          return;
        }
        this.pageCache.set({ resourceId, pageNumber, zoomKey }, canvas);
        this.runtime.requestRedraw("canvas-pdf-page-ready");
      })
      .catch(() => {})
      .finally(() => {
        this.pendingPages.delete(pendingKey);
      });
  }

  override render(renderer: IRenderer): void {
    const theme = this.theme;
    const viewport = this.viewport ?? this.runtime.viewport;
    if (theme === null || viewport.width <= 0 || viewport.height <= 0) {
      return;
    }
    const doc = this.runtime.getRenderableDocument();
    const config = readCanvasPdfBackdropConfig(doc.extensions);
    if (config === null) {
      return;
    }
    this.ensureDocument(config.resourceId);
    void this.pdfDocPromise;
    const pages = computePdfBackdropPageRects(config);
    const visibleWorld = viewport.getVisibleWorldBounds();
    const visiblePages = computeVisiblePdfPages(pages, visibleWorld, 1);
    if (visiblePages.length === 0) {
      return;
    }
    const zoom = Math.max(0.1, viewport.zoom);
    const zoomKey = formatPdfBackdropZoomKey(zoom);
    const opacity = config.opacity ?? 1;

    renderer.save();
    renderer.translate(viewport.panX, viewport.panY);
    renderer.scale(viewport.zoom, viewport.zoom);
    for (const page of visiblePages) {
      renderer.save();
      renderer.setGlobalAlpha(opacity);
      renderer.beginPath();
      renderer.roundRect(page.x, page.y, page.width, page.height, 2);
      renderer.fill("#ffffff");
      const cached = this.pageCache.get({
        resourceId: config.resourceId,
        pageNumber: page.pageNumber,
        zoomKey,
      });
      if (cached !== null) {
        renderer.drawImage(
          cached as unknown as CanvasImageSource,
          page.x,
          page.y,
          page.width,
          page.height,
        );
      } else {
        this.requestPageRender(
          config.resourceId,
          page.pageNumber,
          zoomKey,
          zoom,
        );
      }
      renderer.beginPath();
      renderer.roundRect(page.x, page.y, page.width, page.height, 2);
      renderer.stroke(theme.paint.border, 1 / zoom);
      renderer.restore();
    }
    renderer.restore();
    renderer.flush();
  }
}

class CanvasPdfBackdropLayer implements CanvasLayer {
  public readonly id = CANVAS_PANEL_LAYER_IDS.pdfBackdrop;
  public readonly order = 10;
  public readonly hitTestPriority = 10;
  public readonly interactive = false;
  public visible = true;
  public readonly entity: CanvasPdfBackdropEntity;
  private mountedScene: Scene | null = null;

  constructor(runtime: CanvasRuntime, host?: CanvasPdfBackdropHost) {
    this.entity = new CanvasPdfBackdropEntity(runtime, host);
  }

  public mount(scene: Scene, context: CanvasLayerContext): void {
    this.entity.setViewport(context.viewport);
    this.entity.setTheme(context.theme);
    if (this.mountedScene === scene) {
      return;
    }
    if (this.mountedScene !== null) {
      this.mountedScene.remove(this.entity);
    }
    scene.add(this.entity);
    this.mountedScene = scene;
  }

  public unmount(scene: Scene): void {
    if (this.mountedScene === scene) {
      scene.remove(this.entity);
      this.mountedScene = null;
    }
  }

  public getWorldBounds(): null {
    return null;
  }

  public updateTheme(theme: CanvasTheme): void {
    this.entity.setTheme(theme);
  }

  public updateViewport(viewport: CanvasViewport): void {
    this.entity.setViewport(viewport);
  }

  public dispose(): void {
    this.entity.destroy();
    this.mountedScene = null;
  }
}

/** Optional configuration accepted by {@link createCanvasLayers}. */
export interface CreateCanvasLayersOptions {
  /** Optional host/plugin adapter rendering rasterized PDF backdrop pages. */
  readonly pdfBackdropHost?: CanvasPdfBackdropHost;
}

/**
 * Creates the VectoJS canvas layers for PDF backdrops, Ink and selection HUD.
 * Each mounted Canvas Panel owns its own entities/layers (never a global canvas).
 *
 * @param runtime Canvas runtime providing document and interaction state.
 * @param options Optional PDF backdrop host adapter.
 * @returns Ordered PDF backdrop + Ink + HUD layers ready for `CanvasSurface`.
 */
export function createCanvasLayers(
  runtime: CanvasRuntime,
  options: CreateCanvasLayersOptions = {},
): CanvasLayer[] {
  return [
    new CanvasPdfBackdropLayer(runtime, options.pdfBackdropHost),
    new CanvasInkStrokeLayer(runtime),
    new CanvasInkHudLayer(runtime),
  ];
}
