import {
  Entity,
  type A11yAttributes,
  type IRenderer,
  type Scene,
} from "@vectojs/core";
import { CanvasViewport, type ViewportBounds } from "./viewport.ts";
import { resolveCanvasTheme, type CanvasTheme } from "./theme.ts";
import type { CanvasLayer, CanvasLayerContext } from "./layers.ts";

/** Minimal offscreen canvas contract used by the background cache. */
export interface OffscreenCanvasLike {
  /** Backing-store width in device pixels. */
  width: number;
  /** Backing-store height in device pixels. */
  height: number;
  /** Returns a 2D context for rasterizing the cached background. */
  getContext(contextId: "2d"): CanvasRenderingContext2D | null;
}

/** Factory creating an offscreen canvas for the cached background. */
export type BackgroundOffscreenCanvasFactory = (
  width: number,
  height: number,
  dpr: number,
) => OffscreenCanvasLike | null;

/** Supported paper background template styles. */
export type CanvasPaperTemplate =
  "grid" | "dot-grid" | "ruled" | "cornell" | "blank";

/** Supported page layout modes. */
export type CanvasPageLayoutMode = "infinite" | "a4" | "letter";

/** Continuous vertical paged layout options. */
export interface CanvasPageLayoutOptions {
  readonly mode: CanvasPageLayoutMode;
  readonly pageCount: number;
  readonly pageGap?: number;
}

/** World-space rectangle representing one page frame. */
export interface CanvasPageRect {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Canonical page dimensions in 96 CSS DPI world pixels (0.75× -> 72pt PDF). */
export const CANVAS_PAGE_DIMENSIONS = {
  a4: { width: 794, height: 1123 },
  letter: { width: 816, height: 1056 },
} as const;

/** Default vertical spacing between stacked pages in world pixels. */
export const DEFAULT_CANVAS_PAGE_GAP = 48;

/**
 * Computes stacked world-space page rectangles for a paged Canvas layout.
 * Returns an empty array for `"infinite"` mode.
 *
 * Time complexity: `O(P)` for `P` pages. Space complexity: `O(P)`.
 *
 * @param layout Page layout configuration.
 * @returns Ordered list of page rectangles.
 */
export function getCanvasPageRects(
  layout: CanvasPageLayoutOptions,
): readonly CanvasPageRect[] {
  if (layout.mode === "infinite") {
    return [];
  }
  const dims = CANVAS_PAGE_DIMENSIONS[layout.mode];
  const count = Math.max(
    1,
    Math.min(
      200,
      Math.round(Number.isFinite(layout.pageCount) ? layout.pageCount : 1),
    ),
  );
  const gap =
    typeof layout.pageGap === "number" &&
    Number.isFinite(layout.pageGap) &&
    layout.pageGap >= 0
      ? layout.pageGap
      : DEFAULT_CANVAS_PAGE_GAP;
  const pages: CanvasPageRect[] = [];
  for (let index = 0; index < count; index += 1) {
    pages.push({
      index,
      x: 0,
      y: index * (dims.height + gap),
      width: dims.width,
      height: dims.height,
    });
  }
  return pages;
}

/** Decorative background grid and particle configuration. */
export interface BackgroundPatternOptions {
  /** World-space grid spacing. Defaults to `32`. */
  readonly gridSize?: number;
  /** Every Nth grid line is drawn as a major line. Defaults to `4`. */
  readonly majorGridEvery?: number;
  /** Whether to paint the subtle grid. Defaults to `true`. */
  readonly showGrid?: boolean;
  /** Paper background template style (`grid`, `dot-grid`, `ruled`, `cornell`, `blank`). */
  readonly paperTemplate?: CanvasPaperTemplate;
  /** Optional continuous paged layout mode (`infinite`, `a4`, `letter`). */
  readonly pageLayout?: CanvasPageLayoutOptions;
  /** Whether to paint decorative particles. Defaults to `true`. */
  readonly showParticles?: boolean;
  /** Whether to paint a subtle decorative astrolabe overlay. Defaults to `false`. */
  readonly showAstrolabe?: boolean;
  /** Multiplier applied to grid line opacity in `[0, 1]`. Defaults to `1`. */
  readonly gridOpacity?: number;
  /** Multiplier applied to particle opacity in `[0, 1]`. Defaults to `1`. */
  readonly particleOpacity?: number;
  /** Multiplier applied to astrolabe opacity in `[0, 1]`. Defaults to `0.22`. */
  readonly astrolabeOpacity?: number;
  /** Number of decorative particles. Defaults to `24`. */
  readonly particleCount?: number;
  /** Deterministic particle placement/animation seed. Defaults to `1`. */
  readonly seed?: number;
  /** Base particle radius in CSS pixels. Defaults to `1.4`. */
  readonly particleSize?: number;
  /** Animate particles when true and motion is allowed. Defaults to `false`. */
  readonly animateParticles?: boolean;
  /** Force reduced-motion behavior even if the theme does not request it. */
  readonly reducedMotion?: boolean;
  /** Enable guarded pointer repulsion for particles. Defaults to `false`. */
  readonly pointerRepulsion?: boolean;
  /** Pointer repulsion radius in CSS pixels. Defaults to `120`. */
  readonly pointerRadius?: number;
  /** Pointer repulsion strength in CSS pixels. Defaults to `18`. */
  readonly pointerStrength?: number;
}

/** Options accepted by {@link BackgroundEntity} and {@link CanvasBackgroundLayer}. */
export interface CanvasBackgroundOptions extends BackgroundPatternOptions {
  /** Shared viewport whose transform drives the grid. */
  readonly viewport?: CanvasViewport;
  /** Initial resolved theme. Defaults to {@link resolveCanvasTheme}. */
  readonly theme?: CanvasTheme;
  /** Optional offscreen canvas factory for tests or custom environments. */
  readonly createOffscreenCanvas?: BackgroundOffscreenCanvasFactory;
  /** Layer identifier for {@link CanvasBackgroundLayer}. Defaults to `'background'`. */
  readonly layerId?: string;
  /** Layer draw order. Defaults to `-1000`. */
  readonly order?: number;
  /** Layer hit-test priority. Defaults to `-1000`. */
  readonly hitTestPriority?: number;
  /** Initial layer visibility. Defaults to `true`. */
  readonly visible?: boolean;
}

/** Counters describing background offscreen cache behavior. */
export interface BackgroundRenderStats {
  /** Total render passes executed. */
  readonly renders: number;
  /** Render passes served from the cached offscreen bitmap. */
  readonly cacheHits: number;
  /** Static cache rebuilds/factory attempts. */
  readonly cacheMisses: number;
  /** Current normalized pointer coordinates, or `null` when inactive. */
  readonly pointer: { readonly x: number; readonly y: number } | null;
}

interface BackgroundParticle {
  nx: number;
  ny: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly highlight: boolean;
}

interface GridGeometry {
  readonly minorX: readonly number[];
  readonly majorX: readonly number[];
  readonly minorY: readonly number[];
  readonly majorY: readonly number[];
}

const DEFAULT_BACKGROUND_SEED = 1;
const DEFAULT_GRID_SIZE = 32;
const DEFAULT_MAJOR_GRID_EVERY = 4;
const DEFAULT_PARTICLE_COUNT = 24;
const DEFAULT_PARTICLE_SIZE = 1.4;
const DEFAULT_ASTROLABE_OPACITY = 0.22;
const DEFAULT_POINTER_RADIUS = 120;
const DEFAULT_POINTER_STRENGTH = 18;
const MAX_GRID_LINES_PER_AXIS = 2048;
const MIN_GRID_SCREEN_SPACING = 4;

function finitePositive(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function finiteNonNegative(
  value: number | undefined,
  fallback: number,
): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

function finiteUnit(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 1;
  }
  return Math.max(0, Math.min(1, value));
}

function normalizeSeed(seed: number | undefined): number {
  const resolved =
    typeof seed === "number" && Number.isFinite(seed)
      ? Math.floor(seed)
      : DEFAULT_BACKGROUND_SEED;
  return resolved >>> 0;
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function wrapUnit(value: number): number {
  const wrapped = value % 1;
  return wrapped < 0 ? wrapped + 1 : wrapped;
}

function createDefaultOffscreenCanvas(
  width: number,
  height: number,
  dpr: number,
): OffscreenCanvasLike | null {
  const pixelWidth = Math.max(1, Math.round(width * dpr));
  const pixelHeight = Math.max(1, Math.round(height * dpr));
  try {
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(pixelWidth, pixelHeight);
      if (typeof canvas.getContext === "function") {
        return canvas as unknown as OffscreenCanvasLike;
      }
    }
  } catch {
    // Fall through to DOM canvas creation where available.
  }
  try {
    if (
      typeof document !== "undefined" &&
      typeof document.createElement === "function"
    ) {
      const canvas = document.createElement("canvas");
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      if (typeof canvas.getContext === "function") {
        return canvas;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Kveria theme-aware background entity for `@vectojs/core` scenes.
 *
 * Draws a theme-tokenized background, an optional world-aligned grid and
 * decorative particles. The static background is rasterized once into a cached
 * offscreen canvas when available (falling back to direct `IRenderer` paths
 * headlessly). It is non-interactive, excluded from a11y projection, respects
 * reduced-motion preferences and never hardcodes host paths or branding.
 */
export class BackgroundEntity extends Entity {
  private viewportValue: CanvasViewport;
  private ownsViewport: boolean;
  private themeValue: CanvasTheme;
  private readonly offscreenFactory: BackgroundOffscreenCanvasFactory;
  private gridSizeValue: number;
  private majorGridEveryValue: number;
  private showGridValue: boolean;
  private paperTemplateValue: CanvasPaperTemplate;
  private pageLayoutValue: CanvasPageLayoutOptions;
  private showParticlesValue: boolean;
  private showAstrolabeValue: boolean;
  private gridOpacityValue: number;
  private particleOpacityValue: number;
  private astrolabeOpacityValue: number;
  private particleCountValue: number;
  private seedValue: number;
  private particleSizeValue: number;
  private animateParticlesValue: boolean;
  private reducedMotionOverride: boolean | undefined;
  private pointerRepulsionValue: boolean;
  private pointerRadiusValue: number;
  private pointerStrengthValue: number;
  private particles: BackgroundParticle[] = [];
  private cachedCanvas: OffscreenCanvasLike | null = null;
  private cachedCanvasKey: string | null = null;
  private pointerState: { readonly x: number; readonly y: number } | null =
    null;
  private renders = 0;
  private cacheHits = 0;
  private cacheMisses = 0;
  private disposed = false;

  /**
   * Creates a background entity.
   *
   * @param options Theme, viewport and decorative pattern options.
   */
  constructor(options: CanvasBackgroundOptions = {}) {
    super(options.layerId ?? "kveria-canvas-background");
    this.ownsViewport = options.viewport === undefined;
    this.viewportValue = options.viewport ?? new CanvasViewport();
    this.themeValue = options.theme ?? resolveCanvasTheme();
    this.offscreenFactory =
      options.createOffscreenCanvas ?? createDefaultOffscreenCanvas;
    this.gridSizeValue = finitePositive(options.gridSize, DEFAULT_GRID_SIZE);
    this.majorGridEveryValue = Math.max(
      1,
      Math.round(
        finitePositive(options.majorGridEvery, DEFAULT_MAJOR_GRID_EVERY),
      ),
    );
    this.showGridValue = options.showGrid ?? true;
    this.paperTemplateValue =
      options.paperTemplate ?? (this.showGridValue ? "grid" : "blank");
    this.pageLayoutValue = options.pageLayout ?? {
      mode: "infinite",
      pageCount: 1,
      pageGap: DEFAULT_CANVAS_PAGE_GAP,
    };
    this.showParticlesValue = options.showParticles ?? true;
    this.showAstrolabeValue = options.showAstrolabe ?? false;
    this.gridOpacityValue = finiteUnit(options.gridOpacity ?? 1);
    this.particleOpacityValue = finiteUnit(options.particleOpacity ?? 1);
    this.astrolabeOpacityValue = finiteNonNegative(
      options.astrolabeOpacity,
      DEFAULT_ASTROLABE_OPACITY,
    );
    this.particleCountValue = Math.max(
      0,
      Math.round(
        finiteNonNegative(options.particleCount, DEFAULT_PARTICLE_COUNT),
      ),
    );
    this.seedValue = normalizeSeed(options.seed);
    this.particleSizeValue = finitePositive(
      options.particleSize,
      DEFAULT_PARTICLE_SIZE,
    );
    this.animateParticlesValue = options.animateParticles ?? false;
    this.reducedMotionOverride = options.reducedMotion;
    this.pointerRepulsionValue = options.pointerRepulsion ?? false;
    this.pointerRadiusValue = finitePositive(
      options.pointerRadius,
      DEFAULT_POINTER_RADIUS,
    );
    this.pointerStrengthValue = finiteNonNegative(
      options.pointerStrength,
      DEFAULT_POINTER_STRENGTH,
    );
    this.interactive = false;
    this.a11yProjection = "never";
    this.a11yHidden = true;
    this.syncBounds();
    this.regenerateParticles();
  }

  /** Active resolved theme. */
  get theme(): CanvasTheme {
    return this.themeValue;
  }

  /** Shared viewport driving grid alignment. */
  get viewport(): CanvasViewport {
    return this.viewportValue;
  }

  /** Whether reduced-motion behavior is currently effective. */
  get reducedMotion(): boolean {
    return this.reducedMotionOverride ?? this.themeValue.reducedMotion;
  }

  /**
   * Updates the resolved theme and invalidates the cached static background.
   *
   * @param theme New resolved theme.
   */
  setTheme(theme: CanvasTheme): void {
    if (theme.tokenKey === this.themeValue.tokenKey) {
      this.themeValue = theme;
      return;
    }
    this.themeValue = theme;
    this.invalidate();
    this.markSceneDirty("background-theme");
  }

  /**
   * Replaces the viewport reference used for grid alignment and sizing.
   *
   * @param viewport New viewport.
   */
  setViewport(viewport: CanvasViewport): void {
    if (viewport === this.viewportValue) {
      this.syncBounds();
      return;
    }
    if (this.ownsViewport) {
      this.viewportValue.dispose();
    }
    this.viewportValue = viewport;
    this.ownsViewport = false;
    this.syncBounds();
    this.invalidate();
    this.markSceneDirty("background-viewport");
  }

  /**
   * Updates a subset of pattern/size options.
   *
   * @param options Partial options to merge.
   */
  setPattern(options: Partial<CanvasBackgroundOptions>): void {
    const previousSeed = this.seedValue;
    const previousCount = this.particleCountValue;
    const previousSize = this.particleSizeValue;
    const previousGridSize = this.gridSizeValue;
    const previousMajor = this.majorGridEveryValue;
    const previousShowGrid = this.showGridValue;
    const previousTemplate = this.paperTemplateValue;
    const previousLayoutKey = `${this.pageLayoutValue.mode}:${this.pageLayoutValue.pageCount}:${this.pageLayoutValue.pageGap ?? DEFAULT_CANVAS_PAGE_GAP}`;
    const previousShowParticles = this.showParticlesValue;
    const previousShowAstrolabe = this.showAstrolabeValue;
    const previousGridOpacity = this.gridOpacityValue;
    const previousParticleOpacity = this.particleOpacityValue;
    const previousAstrolabeOpacity = this.astrolabeOpacityValue;

    if (options.gridSize !== undefined) {
      this.gridSizeValue = finitePositive(options.gridSize, DEFAULT_GRID_SIZE);
    }
    if (options.majorGridEvery !== undefined) {
      this.majorGridEveryValue = Math.max(
        1,
        Math.round(
          finitePositive(options.majorGridEvery, DEFAULT_MAJOR_GRID_EVERY),
        ),
      );
    }
    if (options.showGrid !== undefined) {
      this.showGridValue = options.showGrid;
    }
    if (options.paperTemplate !== undefined) {
      this.paperTemplateValue = options.paperTemplate;
    }
    if (options.pageLayout !== undefined) {
      this.pageLayoutValue = {
        mode: options.pageLayout.mode,
        pageCount: options.pageLayout.pageCount,
        pageGap: options.pageLayout.pageGap ?? DEFAULT_CANVAS_PAGE_GAP,
      };
    }
    if (options.showParticles !== undefined) {
      this.showParticlesValue = options.showParticles;
    }
    if (options.showAstrolabe !== undefined) {
      this.showAstrolabeValue = options.showAstrolabe;
    }
    if (options.gridOpacity !== undefined) {
      this.gridOpacityValue = finiteUnit(options.gridOpacity);
    }
    if (options.particleOpacity !== undefined) {
      this.particleOpacityValue = finiteUnit(options.particleOpacity);
    }
    if (options.astrolabeOpacity !== undefined) {
      this.astrolabeOpacityValue = Math.min(
        1,
        finiteNonNegative(options.astrolabeOpacity, DEFAULT_ASTROLABE_OPACITY),
      );
    }
    if (options.particleCount !== undefined) {
      this.particleCountValue = Math.max(
        0,
        Math.round(
          finiteNonNegative(options.particleCount, DEFAULT_PARTICLE_COUNT),
        ),
      );
    }
    if (options.seed !== undefined) {
      this.seedValue = normalizeSeed(options.seed);
    }
    if (options.particleSize !== undefined) {
      this.particleSizeValue = finitePositive(
        options.particleSize,
        DEFAULT_PARTICLE_SIZE,
      );
    }
    if (options.animateParticles !== undefined) {
      this.animateParticlesValue = options.animateParticles;
    }
    if (options.reducedMotion !== undefined) {
      this.reducedMotionOverride = options.reducedMotion;
    }
    if (options.pointerRepulsion !== undefined) {
      this.pointerRepulsionValue = options.pointerRepulsion;
    }
    if (options.pointerRadius !== undefined) {
      this.pointerRadiusValue = finitePositive(
        options.pointerRadius,
        DEFAULT_POINTER_RADIUS,
      );
    }
    if (options.pointerStrength !== undefined) {
      this.pointerStrengthValue = finiteNonNegative(
        options.pointerStrength,
        DEFAULT_POINTER_STRENGTH,
      );
    }

    if (
      previousSeed !== this.seedValue ||
      previousCount !== this.particleCountValue ||
      previousSize !== this.particleSizeValue
    ) {
      this.regenerateParticles();
    }
    const nextLayoutKey = `${this.pageLayoutValue.mode}:${this.pageLayoutValue.pageCount}:${this.pageLayoutValue.pageGap ?? DEFAULT_CANVAS_PAGE_GAP}`;
    if (
      previousGridSize !== this.gridSizeValue ||
      previousMajor !== this.majorGridEveryValue ||
      previousShowGrid !== this.showGridValue ||
      previousTemplate !== this.paperTemplateValue ||
      previousLayoutKey !== nextLayoutKey ||
      previousShowParticles !== this.showParticlesValue ||
      previousShowAstrolabe !== this.showAstrolabeValue ||
      previousGridOpacity !== this.gridOpacityValue ||
      previousParticleOpacity !== this.particleOpacityValue ||
      previousAstrolabeOpacity !== this.astrolabeOpacityValue
    ) {
      this.invalidate();
    }
    this.markSceneDirty("background-pattern");
  }

  /**
   * Updates the cached logical dimensions of the background.
   *
   * @param width Logical width in CSS pixels.
   * @param height Logical height in CSS pixels.
   */
  setSize(width: number, height: number): void {
    const nextWidth = finiteNonNegative(width, this.width);
    const nextHeight = finiteNonNegative(height, this.height);
    if (nextWidth === this.width && nextHeight === this.height) {
      return;
    }
    this.width = nextWidth;
    this.height = nextHeight;
    this.invalidate();
  }

  /**
   * Explicitly invalidates the cached offscreen bitmap.
   */
  invalidate(): void {
    this.cachedCanvas = null;
    this.cachedCanvasKey = null;
  }

  /**
   * Enables or disables pointer repulsion and clears any active pointer state.
   *
   * @param enabled Whether pointer repulsion is enabled.
   */
  setPointerRepulsion(enabled: boolean): void {
    this.pointerRepulsionValue = enabled;
    if (!enabled) {
      this.pointerState = null;
    }
  }

  /**
   * Updates the screen-space pointer used for optional particle repulsion.
   *
   * @param screenX Pointer X in CSS pixels relative to the surface.
   * @param screenY Pointer Y in CSS pixels relative to the surface.
   */
  updatePointer(screenX: number, screenY: number): void {
    if (
      !this.pointerRepulsionValue ||
      this.reducedMotion ||
      !Number.isFinite(screenX) ||
      !Number.isFinite(screenY)
    ) {
      return;
    }
    const width = this.viewportValue.width;
    const height = this.viewportValue.height;
    if (width <= 0 || height <= 0) {
      return;
    }
    this.pointerState = { x: screenX, y: screenY };
    const radius = this.pointerRadiusValue;
    const strength = this.pointerStrengthValue;
    if (radius <= 0 || strength <= 0) {
      this.markSceneDirty("background-pointer");
      return;
    }
    for (const particle of this.particles) {
      const particleX = particle.nx * width;
      const particleY = particle.ny * height;
      const dx = particleX - screenX;
      const dy = particleY - screenY;
      const distance = Math.hypot(dx, dy);
      if (distance <= 0.0001 || distance >= radius) {
        continue;
      }
      const push = (1 - distance / radius) * strength;
      particle.nx = wrapUnit(particle.nx + (dx / distance) * (push / width));
      particle.ny = wrapUnit(particle.ny + (dy / distance) * (push / height));
    }
    this.markSceneDirty("background-pointer");
  }

  /**
   * Clears the active pointer interaction state.
   */
  clearPointer(): void {
    if (this.pointerState === null) {
      return;
    }
    this.pointerState = null;
    this.markSceneDirty("background-pointer");
  }

  /**
   * Advances particle positions deterministically when animation is enabled.
   *
   * @param deltaMs Elapsed milliseconds.
   * @returns `true` when particles moved.
   */
  advance(deltaMs: number): boolean {
    if (
      !this.animateParticlesValue ||
      this.reducedMotion ||
      !Number.isFinite(deltaMs) ||
      deltaMs <= 0 ||
      this.particles.length === 0
    ) {
      return false;
    }
    const seconds = deltaMs / 1000;
    let moved = false;
    for (const particle of this.particles) {
      const nextX = wrapUnit(particle.nx + particle.vx * seconds);
      const nextY = wrapUnit(particle.ny + particle.vy * seconds);
      if (nextX !== particle.nx || nextY !== particle.ny) {
        particle.nx = nextX;
        particle.ny = nextY;
        moved = true;
      }
    }
    if (moved) {
      this.markSceneDirty("background-particles");
    }
    return moved;
  }

  /**
   * Returns a snapshot of background rendering/cache statistics.
   *
   * @returns Current stats copy.
   */
  getRenderStats(): BackgroundRenderStats {
    return {
      renders: this.renders,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      pointer:
        this.pointerState === null
          ? null
          : { x: this.pointerState.x, y: this.pointerState.y },
    };
  }

  /**
   * Resets cache/render statistics.
   */
  resetRenderStats(): void {
    this.renders = 0;
    this.cacheHits = 0;
    this.cacheMisses = 0;
  }

  /** @inheritdoc */
  public override getA11yAttributes(): A11yAttributes {
    return {
      tag: "div",
      role: "presentation",
      pointerEvents: "none",
    };
  }

  /** @inheritdoc */
  public isPointInside(): boolean {
    return false;
  }

  /** @inheritdoc */
  public override update(dt: number, time: number): void {
    super.update(dt, time);
    if (this.animateParticlesValue && !this.reducedMotion) {
      this.advance(dt);
    }
  }

  /** @inheritdoc */
  public render(renderer: IRenderer): void {
    const viewport = this.viewportValue;
    const width = viewport.width;
    const height = viewport.height;
    if (width <= 0 || height <= 0) {
      return;
    }
    this.syncBounds();
    this.renders++;
    const cached = this.ensureStaticCache(width, height);
    if (cached !== null) {
      renderer.drawImage(
        cached as unknown as CanvasImageSource,
        0,
        0,
        width,
        height,
      );
    } else {
      this.paintBackground(renderer, width, height);
      if (this.showGridValue) {
        this.paintGridWithRenderer(
          renderer,
          width,
          height,
          this.computeGridGeometry(width, height),
        );
      }
      if (this.showAstrolabeValue) {
        this.paintAstrolabeWithRenderer(renderer, width, height);
      }
    }
    this.paintParticles(renderer, width, height);
    renderer.flush();
  }

  /** @inheritdoc */
  public override destroy(): void {
    this.dispose();
  }

  /**
   * Releases cached resources and marks the entity destroyed.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.cachedCanvas = null;
    this.cachedCanvasKey = null;
    this.particles = [];
    this.pointerState = null;
    if (this.ownsViewport) {
      this.viewportValue.dispose();
    }
    super.destroy();
  }

  private syncBounds(): void {
    this.width = this.viewportValue.width;
    this.height = this.viewportValue.height;
  }

  private markSceneDirty(reason: string): void {
    if (this.disposed) {
      return;
    }
    const scene = this.scene as {
      markDirty?: (source: { reason: string; entity?: string }) => void;
    } | null;
    scene?.markDirty?.({ reason, entity: this.id });
  }

  private regenerateParticles(): void {
    const count = this.particleCountValue;
    const random = createSeededRandom(this.seedValue || 1);
    const next: BackgroundParticle[] = [];
    for (let index = 0; index < count; index++) {
      const nx = random();
      const ny = random();
      const radiusScale = random();
      const velocityX = (random() - 0.5) * 0.024;
      const velocityY = (random() - 0.5) * 0.024;
      const highlight = index % 7 === 0;
      next.push({
        nx,
        ny,
        vx: velocityX,
        vy: velocityY,
        radius: Math.max(
          0.25,
          this.particleSizeValue * (0.6 + radiusScale * 0.8),
        ),
        highlight,
      });
    }
    this.particles = next;
  }

  private buildStaticCacheKey(width: number, height: number): string {
    const theme = this.themeValue;
    return [
      `theme=${theme.tokenKey}`,
      `size=${width}x${height}`,
      `dpr=${theme.dpr}`,
      `pan=${this.viewportValue.panX},${this.viewportValue.panY}`,
      `zoom=${this.viewportValue.zoom}`,
      `grid=${this.showGridValue ? this.gridSizeValue : 0}:${this.majorGridEveryValue}:${this.gridOpacityValue}`,
      `paper=${this.paperTemplateValue}:${this.pageLayoutValue.mode}:${this.pageLayoutValue.pageCount}:${this.pageLayoutValue.pageGap ?? DEFAULT_CANVAS_PAGE_GAP}`,
      `astrolabe=${this.showAstrolabeValue ? this.astrolabeOpacityValue : 0}`,
    ].join("|");
  }

  private ensureStaticCache(
    width: number,
    height: number,
  ): OffscreenCanvasLike | null {
    const key = this.buildStaticCacheKey(width, height);
    if (key === this.cachedCanvasKey) {
      if (this.cachedCanvas !== null) {
        this.cacheHits++;
      }
      return this.cachedCanvas;
    }
    this.cachedCanvasKey = key;
    this.cacheMisses++;
    const dpr = this.themeValue.dpr;
    const canvas = this.offscreenFactory(width, height, dpr);
    if (canvas === null) {
      this.cachedCanvas = null;
      return null;
    }
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    const context = canvas.getContext("2d");
    if (context === null) {
      this.cachedCanvas = null;
      return null;
    }
    this.paintStaticCache(context, width, height, dpr);
    this.cachedCanvas = canvas;
    return canvas;
  }

  private paintStaticCache(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    dpr: number,
  ): void {
    if (typeof context.setTransform === "function") {
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
    } else if (typeof context.scale === "function") {
      context.scale(dpr, dpr);
    }
    if (typeof context.clearRect === "function") {
      context.clearRect(0, 0, width, height);
    }
    if (this.pageLayoutValue.mode !== "infinite") {
      context.fillStyle = this.themeValue.paint.surfaceOverlay;
      context.fillRect(0, 0, width, height);
      const viewport = this.viewportValue;
      const pages = getCanvasPageRects(this.pageLayoutValue);
      for (const page of pages) {
        const sx = page.x * viewport.zoom + viewport.panX;
        const sy = page.y * viewport.zoom + viewport.panY;
        const sw = page.width * viewport.zoom;
        const sh = page.height * viewport.zoom;
        if (sx + sw < -2 || sx > width + 2 || sy + sh < -2 || sy > height + 2) {
          continue;
        }
        context.fillStyle = this.themeValue.paint.background;
        context.fillRect(sx, sy, sw, sh);
        if (typeof context.save === "function") {
          context.save();
          if (
            typeof context.beginPath === "function" &&
            typeof context.rect === "function" &&
            typeof context.clip === "function"
          ) {
            context.beginPath();
            context.rect(sx, sy, sw, sh);
            context.clip();
          }
        }
        this.paintPaperTemplateWithContext(context, sx, sy, sw, sh, page);
        if (typeof context.restore === "function") {
          context.restore();
        }
        context.strokeStyle = this.themeValue.paint.border;
        context.lineWidth = 1.25;
        context.strokeRect(sx, sy, sw, sh);
      }
      return;
    }
    context.fillStyle = this.themeValue.paint.background;
    context.fillRect(0, 0, width, height);
    if (this.showGridValue || this.paperTemplateValue !== "blank") {
      this.paintPaperTemplateWithContext(context, 0, 0, width, height, null);
    }
    if (this.showAstrolabeValue) {
      this.paintAstrolabeWithContext(context, width, height);
    }
  }

  private paintPaperTemplateWithContext(
    context: CanvasRenderingContext2D,
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    page: CanvasPageRect | null,
  ): void {
    const template = this.paperTemplateValue;
    if (template === "blank") {
      return;
    }
    const viewport = this.viewportValue;
    const zoom = viewport.zoom;
    const spacing = this.gridSizeValue;
    if (
      !Number.isFinite(zoom) ||
      zoom <= 0 ||
      spacing * zoom < MIN_GRID_SCREEN_SPACING
    ) {
      return;
    }
    const previousAlpha = context.globalAlpha ?? 1;
    context.globalAlpha = previousAlpha * this.gridOpacityValue;

    const minWorldX = page !== null ? page.x : -viewport.panX / zoom;
    const maxWorldX =
      page !== null ? page.x + page.width : (rw - viewport.panX) / zoom;
    const minWorldY = page !== null ? page.y : -viewport.panY / zoom;
    const maxWorldY =
      page !== null ? page.y + page.height : (rh - viewport.panY) / zoom;
    const startIx = Math.floor(minWorldX / spacing);
    const endIx = Math.min(
      Math.ceil(maxWorldX / spacing),
      startIx + MAX_GRID_LINES_PER_AXIS,
    );
    const startIy = Math.floor(minWorldY / spacing);
    const endIy = Math.min(
      Math.ceil(maxWorldY / spacing),
      startIy + MAX_GRID_LINES_PER_AXIS,
    );

    if (template === "dot-grid") {
      const dotSize = Math.max(1, Math.min(2.4, 1.4 * Math.sqrt(zoom)));
      const half = dotSize / 2;
      context.fillStyle = this.themeValue.paint.gridMajorLine;
      let drawn = 0;
      for (let ix = startIx; ix <= endIx && drawn < 16384; ix += 1) {
        const sx = ix * spacing * zoom + viewport.panX;
        if (sx < rx - 2 || sx > rx + rw + 2) continue;
        for (let iy = startIy; iy <= endIy && drawn < 16384; iy += 1) {
          const sy = iy * spacing * zoom + viewport.panY;
          if (sy < ry - 2 || sy > ry + rh + 2) continue;
          context.fillRect(sx - half, sy - half, dotSize, dotSize);
          drawn += 1;
        }
      }
      context.globalAlpha = previousAlpha;
      return;
    }

    const drawLines = (
      xs: readonly number[],
      ys: readonly number[],
      color: string,
      lineWidth: number,
    ): void => {
      if (xs.length === 0 && ys.length === 0) return;
      context.beginPath();
      for (const x of xs) {
        context.moveTo(x, ry);
        context.lineTo(x, ry + rh);
      }
      for (const y of ys) {
        context.moveTo(rx, y);
        context.lineTo(rx + rw, y);
      }
      context.strokeStyle = color;
      context.lineWidth = lineWidth;
      context.stroke();
    };

    const minorX: number[] = [];
    const majorX: number[] = [];
    const minorY: number[] = [];
    const majorY: number[] = [];

    if (template === "grid") {
      for (let ix = startIx; ix <= endIx; ix += 1) {
        const sx = ix * spacing * zoom + viewport.panX;
        if (sx < rx - 1 || sx > rx + rw + 1) continue;
        if (Math.abs(ix) % this.majorGridEveryValue === 0) {
          majorX.push(sx);
        } else {
          minorX.push(sx);
        }
      }
    }
    for (let iy = startIy; iy <= endIy; iy += 1) {
      const sy = iy * spacing * zoom + viewport.panY;
      if (sy < ry - 1 || sy > ry + rh + 1) continue;
      if (
        template === "grid" &&
        Math.abs(iy) % this.majorGridEveryValue === 0
      ) {
        majorY.push(sy);
      } else {
        minorY.push(sy);
      }
    }

    drawLines(minorX, minorY, this.themeValue.paint.gridLine, 1);
    drawLines(majorX, majorY, this.themeValue.paint.gridMajorLine, 1.25);

    if (template === "cornell") {
      const cueX =
        page !== null
          ? (page.x + page.width * 0.28) * zoom + viewport.panX
          : 200 * zoom + viewport.panX;
      const headerY =
        page !== null
          ? (page.y + 96) * zoom + viewport.panY
          : 112 * zoom + viewport.panY;
      context.beginPath();
      if (cueX >= rx && cueX <= rx + rw) {
        context.moveTo(cueX, ry);
        context.lineTo(cueX, ry + rh);
      }
      if (headerY >= ry && headerY <= ry + rh) {
        context.moveTo(rx, headerY);
        context.lineTo(rx + rw, headerY);
      }
      if (page !== null) {
        const summaryY = (page.y + page.height - 140) * zoom + viewport.panY;
        if (summaryY >= ry && summaryY <= ry + rh) {
          context.moveTo(rx, summaryY);
          context.lineTo(rx + rw, summaryY);
        }
      }
      context.strokeStyle = this.themeValue.paint.gridMajorLine;
      context.lineWidth = 1.5;
      context.stroke();
    }

    context.globalAlpha = previousAlpha;
  }

  private paintAstrolabeWithContext(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
  ): void {
    if (this.astrolabeOpacityValue <= 0) {
      return;
    }
    const centerX = width / 2;
    const centerY = height / 2;
    const maxRadius = Math.max(8, Math.min(width, height) * 0.44);
    const previousAlpha = context.globalAlpha ?? 1;
    context.globalAlpha = previousAlpha * this.astrolabeOpacityValue;
    context.strokeStyle = this.themeValue.paint.particle;
    context.lineWidth = 1;
    for (let ring = 1; ring <= 4; ring++) {
      const radius = (maxRadius * ring) / 4;
      context.beginPath();
      if (typeof context.arc === "function") {
        context.arc(centerX, centerY, radius, 0, Math.PI * 2);
        context.stroke();
      }
    }
    const tickCount = 24;
    context.beginPath();
    for (let index = 0; index < tickCount; index++) {
      const angle = (index / tickCount) * Math.PI * 2;
      const inner = maxRadius * (index % 6 === 0 ? 0.92 : 0.96);
      context.moveTo(
        centerX + Math.cos(angle) * inner,
        centerY + Math.sin(angle) * inner,
      );
      context.lineTo(
        centerX + Math.cos(angle) * maxRadius,
        centerY + Math.sin(angle) * maxRadius,
      );
    }
    context.stroke();
    context.globalAlpha = previousAlpha;
  }

  private paintAstrolabeWithRenderer(
    renderer: IRenderer,
    width: number,
    height: number,
  ): void {
    if (this.astrolabeOpacityValue <= 0) {
      return;
    }
    const centerX = width / 2;
    const centerY = height / 2;
    const maxRadius = Math.max(8, Math.min(width, height) * 0.44);
    const rendererWithAlpha = renderer as unknown as {
      setGlobalAlpha?: (alpha: number) => void;
    };
    const hadSetter = typeof rendererWithAlpha.setGlobalAlpha === "function";
    if (hadSetter) {
      rendererWithAlpha.setGlobalAlpha?.(this.astrolabeOpacityValue);
    }
    for (let ring = 1; ring <= 4; ring++) {
      renderer.beginPath();
      renderer.arc(
        centerX,
        centerY,
        (maxRadius * ring) / 4,
        0,
        Math.PI * 2,
        false,
      );
      renderer.stroke(this.themeValue.paint.particle, 1);
    }
    const tickCount = 24;
    renderer.beginPath();
    for (let index = 0; index < tickCount; index++) {
      const angle = (index / tickCount) * Math.PI * 2;
      const inner = maxRadius * (index % 6 === 0 ? 0.92 : 0.96);
      renderer.moveTo(
        centerX + Math.cos(angle) * inner,
        centerY + Math.sin(angle) * inner,
      );
      renderer.lineTo(
        centerX + Math.cos(angle) * maxRadius,
        centerY + Math.sin(angle) * maxRadius,
      );
    }
    renderer.stroke(this.themeValue.paint.particle, 1);
    if (hadSetter) {
      rendererWithAlpha.setGlobalAlpha?.(1);
    }
  }

  private paintBackground(
    renderer: IRenderer,
    width: number,
    height: number,
  ): void {
    renderer.beginPath();
    renderer.moveTo(0, 0);
    renderer.lineTo(width, 0);
    renderer.lineTo(width, height);
    renderer.lineTo(0, height);
    renderer.closePath();
    renderer.fill(this.themeValue.paint.background);
  }

  private paintGridWithRenderer(
    renderer: IRenderer,
    width: number,
    height: number,
    geometry: GridGeometry,
  ): void {
    const strokeLines = (
      xPositions: readonly number[],
      yPositions: readonly number[],
      color: string,
      lineWidth: number,
    ): void => {
      if (xPositions.length === 0 && yPositions.length === 0) {
        return;
      }
      renderer.beginPath();
      for (const x of xPositions) {
        renderer.moveTo(x, 0);
        renderer.lineTo(x, height);
      }
      for (const y of yPositions) {
        renderer.moveTo(0, y);
        renderer.lineTo(width, y);
      }
      renderer.stroke(color, lineWidth);
    };
    const rendererWithAlpha = renderer as unknown as {
      setGlobalAlpha?: (alpha: number) => void;
    };
    if (typeof rendererWithAlpha.setGlobalAlpha === "function") {
      rendererWithAlpha.setGlobalAlpha?.(this.gridOpacityValue);
    }
    strokeLines(
      geometry.minorX,
      geometry.minorY,
      this.themeValue.paint.gridLine,
      1,
    );
    strokeLines(
      geometry.majorX,
      geometry.majorY,
      this.themeValue.paint.gridMajorLine,
      1.25,
    );
    if (typeof rendererWithAlpha.setGlobalAlpha === "function") {
      rendererWithAlpha.setGlobalAlpha?.(1);
    }
  }

  private computeGridGeometry(width: number, height: number): GridGeometry {
    const empty: GridGeometry = {
      minorX: [],
      majorX: [],
      minorY: [],
      majorY: [],
    };
    if (!this.showGridValue || this.gridSizeValue <= 0) {
      return empty;
    }
    const viewport = this.viewportValue;
    const zoom = viewport.zoom;
    if (
      !Number.isFinite(zoom) ||
      zoom <= 0 ||
      this.gridSizeValue * zoom < MIN_GRID_SCREEN_SPACING
    ) {
      return empty;
    }
    const bounds = viewport.getVisibleWorldBounds();
    const minorX: number[] = [];
    const majorX: number[] = [];
    const minorY: number[] = [];
    const majorY: number[] = [];
    const gridSize = this.gridSizeValue;
    const majorEvery = this.majorGridEveryValue;

    const collect = (
      min: number,
      max: number,
      pan: number,
      limit: number,
      minor: number[],
      major: number[],
    ): void => {
      const startIndex = Math.floor(min / gridSize);
      const endIndex = Math.ceil(max / gridSize);
      const cappedEnd = Math.min(
        endIndex,
        startIndex + MAX_GRID_LINES_PER_AXIS,
      );
      for (let index = startIndex; index <= cappedEnd; index++) {
        const screen = index * gridSize * zoom + pan;
        if (screen < -1 || screen > limit + 1) {
          continue;
        }
        if (Math.abs(index) % majorEvery === 0) {
          major.push(screen);
        } else {
          minor.push(screen);
        }
      }
    };

    collect(
      bounds.x,
      bounds.x + bounds.width,
      viewport.panX,
      width,
      minorX,
      majorX,
    );
    collect(
      bounds.y,
      bounds.y + bounds.height,
      viewport.panY,
      height,
      minorY,
      majorY,
    );
    return { minorX, majorX, minorY, majorY };
  }

  private paintParticles(
    renderer: IRenderer,
    width: number,
    height: number,
  ): void {
    if (!this.showParticlesValue || this.particles.length === 0) {
      return;
    }
    const pointer = this.pointerState;
    const pointerRadiusSq = this.pointerRadiusValue * this.pointerRadiusValue;
    for (const particle of this.particles) {
      const screenX = particle.nx * width;
      const screenY = particle.ny * height;
      let highlighted = particle.highlight;
      if (
        !highlighted &&
        pointer !== null &&
        this.pointerRepulsionValue &&
        !this.reducedMotion
      ) {
        const dx = screenX - pointer.x;
        const dy = screenY - pointer.y;
        highlighted = dx * dx + dy * dy <= pointerRadiusSq;
      }
      const color = highlighted
        ? this.themeValue.paint.particleHighlight
        : this.themeValue.paint.particle;
      renderer.fillCircle(
        screenX,
        screenY,
        particle.radius,
        color,
        this.particleOpacityValue,
      );
    }
  }
}

/**
 * Reusable layer wrapper around {@link BackgroundEntity}.
 *
 * Registers as a non-interactive, unbounded, lowest-order layer by default.
 */
export class CanvasBackgroundLayer implements CanvasLayer {
  /** Stable layer identifier. */
  public readonly id: string;
  /** Draw order (ascending). */
  public readonly order: number;
  /** Hit-test priority (descending). */
  public readonly hitTestPriority: number;
  /** Background layers never accept pointer interaction. */
  public readonly interactive = false as const;
  /** Whether the layer is visible. */
  public visible: boolean;
  /** Underlying VectoJS background entity. */
  public readonly entity: BackgroundEntity;
  private readonly viewportValue: CanvasViewport;
  private readonly ownsViewport: boolean;
  private mountedScene: Scene | null = null;

  /**
   * Creates a background layer.
   *
   * @param options Theme, viewport and pattern options.
   */
  constructor(options: CanvasBackgroundOptions = {}) {
    this.id = options.layerId ?? "background";
    this.order = options.order ?? -1000;
    this.hitTestPriority = options.hitTestPriority ?? -1000;
    this.visible = options.visible ?? true;
    this.ownsViewport = options.viewport === undefined;
    this.viewportValue = options.viewport ?? new CanvasViewport();
    this.entity = new BackgroundEntity({
      ...options,
      viewport: this.viewportValue,
      layerId: this.id,
    });
  }

  /** Shared viewport used by the background layer. */
  get viewport(): CanvasViewport {
    return this.viewportValue;
  }

  /** @inheritdoc */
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

  /** @inheritdoc */
  public unmount(scene: Scene): void {
    if (this.mountedScene === scene) {
      scene.remove(this.entity);
      this.mountedScene = null;
    }
  }

  /** @inheritdoc */
  public getWorldBounds(): ViewportBounds | null {
    return null;
  }

  /** @inheritdoc */
  public updateTheme(theme: CanvasTheme): void {
    this.entity.setTheme(theme);
  }

  /**
   * Updates background pattern, opacity, astrolabe and motion options live.
   *
   * @param options Partial background options to merge.
   */
  public setPattern(options: Partial<CanvasBackgroundOptions>): void {
    this.entity.setPattern(options);
  }

  /** @inheritdoc */
  public updateViewport(viewport: CanvasViewport): void {
    this.entity.setViewport(viewport);
  }

  /**
   * Toggles layer visibility and marks the owning scene dirty when attached.
   *
   * @param visible New visibility state.
   */
  setVisible(visible: boolean): void {
    this.visible = visible;
  }

  /**
   * Forwards pointer coordinates to optional particle repulsion.
   *
   * @param screenX Pointer X in CSS pixels.
   * @param screenY Pointer Y in CSS pixels.
   */
  updatePointer(screenX: number, screenY: number): void {
    this.entity.updatePointer(screenX, screenY);
  }

  /**
   * Clears active pointer repulsion state.
   */
  clearPointer(): void {
    this.entity.clearPointer();
  }

  /** @inheritdoc */
  public dispose(): void {
    this.entity.dispose();
    if (this.ownsViewport) {
      this.viewportValue.dispose();
    }
    this.mountedScene = null;
  }
}

/**
 * Creates a {@link CanvasBackgroundLayer} with the supplied options.
 *
 * @param options Theme, viewport and pattern options.
 * @returns New background layer.
 */
export function createCanvasBackgroundLayer(
  options: CanvasBackgroundOptions = {},
): CanvasBackgroundLayer {
  return new CanvasBackgroundLayer(options);
}
