/** Default minimum zoom factor accepted by {@link CanvasViewport}. */
export const DEFAULT_VIEWPORT_MIN_ZOOM = 0.25;

/** Default maximum zoom factor accepted by {@link CanvasViewport}. */
export const DEFAULT_VIEWPORT_MAX_ZOOM = 4;

/** A point in either world or screen space. */
export interface CanvasPoint {
  /** X coordinate. */
  readonly x: number;
  /** Y coordinate. */
  readonly y: number;
}

/** A logical surface size in CSS pixels. */
export interface CanvasSize {
  /** Width in CSS pixels. */
  readonly width: number;
  /** Height in CSS pixels. */
  readonly height: number;
}

/** An axis-aligned rectangle in world coordinates. */
export interface ViewportBounds {
  /** Left edge in world units. */
  readonly x: number;
  /** Top edge in world units. */
  readonly y: number;
  /** Width in world units. */
  readonly width: number;
  /** Height in world units. */
  readonly height: number;
}

/**
 * Translation contract shared with hybrid canvas layers such as React Flow.
 *
 * Screen coordinates satisfy `screen = world * zoom + { x, y }`.
 */
export interface CanvasViewportTranslation {
  /** Horizontal screen translation in CSS pixels. */
  readonly x: number;
  /** Vertical screen translation in CSS pixels. */
  readonly y: number;
  /** Uniform zoom factor. */
  readonly zoom: number;
}

/** Immutable snapshot of the viewport transform and logical size. */
export interface CanvasViewportSnapshot {
  /** Horizontal pan offset in CSS pixels. */
  readonly panX: number;
  /** Vertical pan offset in CSS pixels. */
  readonly panY: number;
  /** Uniform zoom factor. */
  readonly zoom: number;
  /** Logical surface width in CSS pixels. */
  readonly width: number;
  /** Logical surface height in CSS pixels. */
  readonly height: number;
  /** React Flow compatible translation view of the transform. */
  readonly translation: CanvasViewportTranslation;
}

/** Reason a {@link CanvasViewport} emitted a change notification. */
export type ViewportChangeReason =
  | "pan"
  | "zoom"
  | "fit"
  | "focus"
  | "translation"
  | "reset"
  | "animate"
  | "inertia"
  | "resize";

/** Change notification emitted by {@link CanvasViewport.subscribe}. */
export interface CanvasViewportChange {
  /** Action that produced the change. */
  readonly reason: ViewportChangeReason;
  /** New immutable viewport snapshot. */
  readonly snapshot: CanvasViewportSnapshot;
  /** React Flow compatible translation view of the new transform. */
  readonly translation: CanvasViewportTranslation;
}

/** Listener subscribed to {@link CanvasViewport} changes. */
export type CanvasViewportListener = (change: CanvasViewportChange) => void;

/** Easing function mapping normalized progress `[0, 1]` to `[0, 1]`. */
export type ViewportEasing = (progress: number) => number;

/** Construction options for {@link CanvasViewport}. */
export interface CanvasViewportOptions {
  /** Minimum allowed zoom. Defaults to {@link DEFAULT_VIEWPORT_MIN_ZOOM}. */
  readonly minZoom?: number;
  /** Maximum allowed zoom. Defaults to {@link DEFAULT_VIEWPORT_MAX_ZOOM}. */
  readonly maxZoom?: number;
  /** Initial logical width in CSS pixels. Defaults to `0`. */
  readonly width?: number;
  /** Initial logical height in CSS pixels. Defaults to `0`. */
  readonly height?: number;
  /** Initial horizontal pan offset. Defaults to `0`. */
  readonly panX?: number;
  /** Initial vertical pan offset. Defaults to `0`. */
  readonly panY?: number;
  /** Initial zoom factor, clamped to the configured bounds. Defaults to `1`. */
  readonly zoom?: number;
}

/** Options for animated camera moves. */
export interface AnimateViewportOptions {
  /** Duration in milliseconds. Defaults to `240`. Non-positive values jump immediately. */
  readonly durationMs?: number;
  /** Easing applied to normalized progress. Defaults to {@link easeOutCubic}. */
  readonly easing?: ViewportEasing;
}

/** Target transform accepted by {@link CanvasViewport.animateTo}. */
export interface CanvasViewportTarget {
  /** Target horizontal pan offset in CSS pixels. */
  readonly panX?: number;
  /** Target vertical pan offset in CSS pixels. */
  readonly panY?: number;
  /** Target zoom factor, clamped to viewport bounds. */
  readonly zoom?: number;
}

/** Options for {@link CanvasViewport.fitBounds}. */
export interface FitBoundsOptions {
  /** Padding in CSS pixels reserved on every side. Defaults to `24`. */
  readonly padding?: number;
  /** Optional tighter zoom ceiling for this fit call. */
  readonly maxZoom?: number;
}

/** Options for {@link CanvasViewport.fling} inertial panning. */
export interface FlingOptions {
  /**
   * Fraction of velocity retained per 60 Hz frame, in `(0, 1)`.
   * Defaults to `0.92`.
   */
  readonly friction?: number;
  /** Speed in CSS pixels per second below which inertia stops. Defaults to `4`. */
  readonly minVelocity?: number;
}

/** Options for {@link CanvasViewport.focusPoint}. */
export interface FocusPointOptions extends AnimateViewportOptions {
  /** Target zoom factor. Defaults to the current zoom. */
  readonly zoom?: number;
  /** When `true`, center the point using an animated transition. */
  readonly animate?: boolean;
}

/**
 * Cubic ease-out curve.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param progress Normalized progress value, clamped to `[0, 1]`.
 * @returns Eased progress in `[0, 1]`.
 */
export function easeOutCubic(progress: number): number {
  const clamped = Number.isFinite(progress)
    ? Math.max(0, Math.min(1, progress))
    : 0;
  return 1 - Math.pow(1 - clamped, 3);
}

/**
 * Clamps a zoom factor into valid bounds.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param zoom Requested zoom factor.
 * @param minZoom Minimum allowed zoom. Defaults to {@link DEFAULT_VIEWPORT_MIN_ZOOM}.
 * @param maxZoom Maximum allowed zoom. Defaults to {@link DEFAULT_VIEWPORT_MAX_ZOOM}.
 * @returns Finite zoom factor clamped to the resolved bounds.
 */
export function clampViewportZoom(
  zoom: number,
  minZoom: number = DEFAULT_VIEWPORT_MIN_ZOOM,
  maxZoom: number = DEFAULT_VIEWPORT_MAX_ZOOM,
): number {
  const resolvedMin =
    Number.isFinite(minZoom) && minZoom > 0
      ? minZoom
      : DEFAULT_VIEWPORT_MIN_ZOOM;
  const resolvedMax =
    Number.isFinite(maxZoom) && maxZoom >= resolvedMin
      ? maxZoom
      : Math.max(resolvedMin, DEFAULT_VIEWPORT_MAX_ZOOM);
  const fallback = Math.max(resolvedMin, Math.min(resolvedMax, 1));
  if (!Number.isFinite(zoom)) {
    return fallback;
  }
  return Math.max(resolvedMin, Math.min(resolvedMax, zoom));
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function nonNegative(value: number | undefined, fallback = 0): number {
  const resolved = finiteOr(value, fallback);
  return resolved < 0 ? 0 : resolved;
}

interface ViewportAnimationState {
  readonly startPanX: number;
  readonly startPanY: number;
  readonly startZoom: number;
  readonly targetPanX: number;
  readonly targetPanY: number;
  readonly targetZoom: number;
  readonly durationMs: number;
  readonly easing: ViewportEasing;
  elapsedMs: number;
}

interface ViewportInertiaState {
  velocityX: number;
  velocityY: number;
  readonly decayPerSecond: number;
  readonly minVelocity: number;
}

function resolveEasing(easing: ViewportEasing | undefined): ViewportEasing {
  return typeof easing === "function" ? easing : easeOutCubic;
}

/**
 * Pure headless 2D camera/viewport model shared by Canvas surfaces.
 *
 * The viewport owns pan/zoom transform state, bounded zoom, world/screen
 * conversions, fit/focus helpers, camera animation and inertial panning. It
 * performs no DOM access and is safe to construct during SSR and in tests.
 * Animations are driven deterministically by {@link CanvasViewport.step}.
 */
export class CanvasViewport {
  private readonly listeners = new Set<CanvasViewportListener>();
  private readonly minZoom: number;
  private readonly maxZoom: number;
  private panXValue: number;
  private panYValue: number;
  private zoomValue: number;
  private widthValue: number;
  private heightValue: number;
  private animation: ViewportAnimationState | null = null;
  private inertia: ViewportInertiaState | null = null;
  private disposed = false;

  /**
   * Creates a viewport.
   *
   * @param options Initial transform, size and zoom bounds.
   */
  constructor(options: CanvasViewportOptions = {}) {
    const requestedMin = finiteOr(options.minZoom, DEFAULT_VIEWPORT_MIN_ZOOM);
    this.minZoom = requestedMin > 0 ? requestedMin : DEFAULT_VIEWPORT_MIN_ZOOM;
    const requestedMax = finiteOr(options.maxZoom, DEFAULT_VIEWPORT_MAX_ZOOM);
    this.maxZoom =
      requestedMax >= this.minZoom
        ? requestedMax
        : Math.max(this.minZoom, DEFAULT_VIEWPORT_MAX_ZOOM);
    this.panXValue = finiteOr(options.panX, 0);
    this.panYValue = finiteOr(options.panY, 0);
    this.zoomValue = clampViewportZoom(
      finiteOr(options.zoom, 1),
      this.minZoom,
      this.maxZoom,
    );
    this.widthValue = nonNegative(options.width);
    this.heightValue = nonNegative(options.height);
  }

  /** Horizontal pan offset in CSS pixels. */
  get panX(): number {
    return this.panXValue;
  }

  /** Vertical pan offset in CSS pixels. */
  get panY(): number {
    return this.panYValue;
  }

  /** Current uniform zoom factor. */
  get zoom(): number {
    return this.zoomValue;
  }

  /** Logical surface width in CSS pixels. */
  get width(): number {
    return this.widthValue;
  }

  /** Logical surface height in CSS pixels. */
  get height(): number {
    return this.heightValue;
  }

  /** Minimum allowed zoom factor. */
  get minimumZoom(): number {
    return this.minZoom;
  }

  /** Maximum allowed zoom factor. */
  get maximumZoom(): number {
    return this.maxZoom;
  }

  /** React Flow compatible translation view of the current transform. */
  get translation(): CanvasViewportTranslation {
    return {
      x: this.panXValue,
      y: this.panYValue,
      zoom: this.zoomValue,
    };
  }

  /** Whether an eased camera animation or inertial pan is active. */
  get isAnimating(): boolean {
    return this.animation !== null || this.inertia !== null;
  }

  /**
   * Returns an immutable snapshot of the current transform and size.
   *
   * Time complexity: `O(1)`. Space complexity: `O(1)`.
   *
   * @returns Current viewport snapshot.
   */
  getSnapshot(): CanvasViewportSnapshot {
    return {
      panX: this.panXValue,
      panY: this.panYValue,
      zoom: this.zoomValue,
      width: this.widthValue,
      height: this.heightValue,
      translation: this.translation,
    };
  }

  /**
   * Returns the current React Flow compatible translation contract.
   *
   * Time complexity: `O(1)`. Space complexity: `O(1)`.
   *
   * @returns Translation `{ x, y, zoom }`.
   */
  getTranslation(): CanvasViewportTranslation {
    return this.translation;
  }

  /**
   * Maps a world-space point into screen/CSS pixel space.
   *
   * Time complexity: `O(1)`. Space complexity: `O(1)`.
   *
   * @param worldX World X coordinate.
   * @param worldY World Y coordinate.
   * @returns Corresponding screen coordinate.
   */
  worldToScreen(worldX: number, worldY: number): CanvasPoint {
    return {
      x: worldX * this.zoomValue + this.panXValue,
      y: worldY * this.zoomValue + this.panYValue,
    };
  }

  /**
   * Maps a screen/CSS pixel point into world space.
   *
   * Time complexity: `O(1)`. Space complexity: `O(1)`.
   *
   * @param screenX Screen X coordinate.
   * @param screenY Screen Y coordinate.
   * @returns Corresponding world coordinate.
   */
  screenToWorld(screenX: number, screenY: number): CanvasPoint {
    return {
      x: (screenX - this.panXValue) / this.zoomValue,
      y: (screenY - this.panYValue) / this.zoomValue,
    };
  }

  /**
   * Returns the axis-aligned world rectangle currently visible on screen.
   *
   * Time complexity: `O(1)`. Space complexity: `O(1)`.
   *
   * @returns Visible world bounds derived from the current transform and size.
   */
  getVisibleWorldBounds(): ViewportBounds {
    const topLeft = this.screenToWorld(0, 0);
    const bottomRight = this.screenToWorld(this.widthValue, this.heightValue);
    return {
      x: topLeft.x,
      y: topLeft.y,
      width: bottomRight.x - topLeft.x,
      height: bottomRight.y - topLeft.y,
    };
  }

  /**
   * Updates the logical surface size, emitting a `resize` change when changed.
   *
   * @param width New logical width in CSS pixels.
   * @param height New logical height in CSS pixels.
   */
  setViewportSize(width: number, height: number): void {
    const nextWidth = nonNegative(width, this.widthValue);
    const nextHeight = nonNegative(height, this.heightValue);
    if (nextWidth === this.widthValue && nextHeight === this.heightValue) {
      return;
    }
    this.widthValue = nextWidth;
    this.heightValue = nextHeight;
    this.notify("resize");
  }

  /**
   * Applies a translation object, zom clamping to configured bounds.
   *
   * @param translation Translation with `x`, `y` and `zoom`.
   */
  setTranslation(translation: CanvasViewportTranslation): void {
    this.applyTransform(
      finiteOr(translation.x, this.panXValue),
      finiteOr(translation.y, this.panYValue),
      clampViewportZoom(
        finiteOr(translation.zoom, this.zoomValue),
        this.minZoom,
        this.maxZoom,
      ),
      "translation",
    );
  }

  /**
   * Sets the pan offset in CSS pixels.
   *
   * @param panX New horizontal pan offset.
   * @param panY New vertical pan offset.
   */
  setPan(panX: number, panY: number): void {
    this.applyTransform(
      finiteOr(panX, this.panXValue),
      finiteOr(panY, this.panYValue),
      this.zoomValue,
      "pan",
    );
  }

  /**
   * Translates the camera by a delta in CSS pixels.
   *
   * @param deltaX Horizontal delta in CSS pixels.
   * @param deltaY Vertical delta in CSS pixels.
   */
  panBy(deltaX: number, deltaY: number): void {
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) {
      return;
    }
    this.applyTransform(
      this.panXValue + deltaX,
      this.panYValue + deltaY,
      this.zoomValue,
      "pan",
    );
  }

  /**
   * Sets an absolute zoom factor while keeping an anchor point stationary.
   *
   * @param zoom Requested zoom factor, clamped to bounds.
   * @param anchor Optional screen-space anchor. Defaults to the viewport center.
   * @returns Applied zoom factor.
   */
  setZoom(zoom: number, anchor?: CanvasPoint): number {
    const anchorX = Number.isFinite(anchor?.x)
      ? (anchor as CanvasPoint).x
      : this.widthValue / 2;
    const anchorY = Number.isFinite(anchor?.y)
      ? (anchor as CanvasPoint).y
      : this.heightValue / 2;
    return this.applyZoom(
      clampViewportZoom(zoom, this.minZoom, this.maxZoom),
      anchorX,
      anchorY,
      "zoom",
    );
  }

  /**
   * Multiplies the current zoom around a screen-space anchor.
   *
   * @param factor Positive zoom multiplier.
   * @param anchor Optional screen-space anchor. Defaults to the viewport center.
   * @returns Applied zoom factor.
   */
  zoomAt(factor: number, anchor?: CanvasPoint): number {
    if (!Number.isFinite(factor) || factor <= 0) {
      return this.zoomValue;
    }
    const anchorX = Number.isFinite(anchor?.x)
      ? (anchor as CanvasPoint).x
      : this.widthValue / 2;
    const anchorY = Number.isFinite(anchor?.y)
      ? (anchor as CanvasPoint).y
      : this.heightValue / 2;
    return this.applyZoom(
      clampViewportZoom(this.zoomValue * factor, this.minZoom, this.maxZoom),
      anchorX,
      anchorY,
      "zoom",
    );
  }

  /**
   * Fits a world-space rectangle into the viewport with optional padding.
   *
   * Time complexity: `O(1)`. Space complexity: `O(1)`.
   *
   * @param bounds World bounds to fit.
   * @param options Padding and optional zoom ceiling.
   * @returns Resulting viewport snapshot.
   */
  fitBounds(
    bounds: ViewportBounds,
    options: FitBoundsOptions = {},
  ): CanvasViewportSnapshot {
    const padding = nonNegative(options.padding, 24);
    const boundsX = finiteOr(bounds.x, 0);
    const boundsY = finiteOr(bounds.y, 0);
    const boundsWidth = nonNegative(bounds.width);
    const boundsHeight = nonNegative(bounds.height);
    const availableWidth = Math.max(1, this.widthValue - padding * 2);
    const availableHeight = Math.max(1, this.heightValue - padding * 2);
    const scaleX =
      boundsWidth > 0 ? availableWidth / boundsWidth : Number.POSITIVE_INFINITY;
    const scaleY =
      boundsHeight > 0
        ? availableHeight / boundsHeight
        : Number.POSITIVE_INFINITY;
    let rawZoom = Math.min(scaleX, scaleY);
    if (!Number.isFinite(rawZoom)) {
      rawZoom = 1;
    }
    if (
      typeof options.maxZoom === "number" &&
      Number.isFinite(options.maxZoom) &&
      options.maxZoom > 0
    ) {
      rawZoom = Math.min(rawZoom, options.maxZoom);
    }
    const nextZoom = clampViewportZoom(rawZoom, this.minZoom, this.maxZoom);
    const centerWorldX = boundsX + boundsWidth / 2;
    const centerWorldY = boundsY + boundsHeight / 2;
    const nextPanX = this.widthValue / 2 - centerWorldX * nextZoom;
    const nextPanY = this.heightValue / 2 - centerWorldY * nextZoom;
    this.cancelAnimation();
    this.applyTransform(nextPanX, nextPanY, nextZoom, "fit");
    return this.getSnapshot();
  }

  /**
   * Centers a world-space point in the viewport, optionally animating.
   *
   * @param worldX World X coordinate.
   * @param worldY World Y coordinate.
   * @param options Optional zoom and animation settings.
   * @returns Resulting snapshot when immediate, or the current snapshot when animated.
   */
  focusPoint(
    worldX: number,
    worldY: number,
    options: FocusPointOptions = {},
  ): CanvasViewportSnapshot {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) {
      return this.getSnapshot();
    }
    const targetZoom = clampViewportZoom(
      finiteOr(options.zoom, this.zoomValue),
      this.minZoom,
      this.maxZoom,
    );
    const targetPanX = this.widthValue / 2 - worldX * targetZoom;
    const targetPanY = this.heightValue / 2 - worldY * targetZoom;
    if (options.animate === true) {
      this.animateTo(
        { panX: targetPanX, panY: targetPanY, zoom: targetZoom },
        {
          durationMs: options.durationMs,
          easing: options.easing,
        },
      );
      return this.getSnapshot();
    }
    this.cancelAnimation();
    this.applyTransform(targetPanX, targetPanY, targetZoom, "focus");
    return this.getSnapshot();
  }

  /**
   * Resets the camera to pan `(0, 0)` and zoom `1`.
   */
  reset(): void {
    this.cancelAnimation();
    this.applyTransform(0, 0, 1, "reset");
  }

  /**
   * Starts an eased camera transition to a target transform.
   *
   * @param target Target pan/zoom values. Omitted fields keep current values.
   * @param options Optional duration and easing.
   */
  animateTo(
    target: CanvasViewportTarget,
    options: AnimateViewportOptions = {},
  ): void {
    if (this.disposed) {
      return;
    }
    const targetPanX = finiteOr(target.panX, this.panXValue);
    const targetPanY = finiteOr(target.panY, this.panYValue);
    const targetZoom = clampViewportZoom(
      finiteOr(target.zoom, this.zoomValue),
      this.minZoom,
      this.maxZoom,
    );
    const durationMs = finiteOr(options.durationMs, 240);
    this.inertia = null;
    if (durationMs <= 0) {
      this.animation = null;
      this.applyTransform(targetPanX, targetPanY, targetZoom, "animate");
      return;
    }
    const easing = resolveEasing(options.easing);
    this.animation = {
      startPanX: this.panXValue,
      startPanY: this.panYValue,
      startZoom: this.zoomValue,
      targetPanX,
      targetPanY,
      targetZoom,
      durationMs,
      easing,
      elapsedMs: 0,
    };
  }

  /**
   * Starts inertial panning with an initial velocity in CSS pixels per second.
   *
   * @param velocityX Horizontal velocity in CSS pixels per second.
   * @param velocityY Vertical velocity in CSS pixels per second.
   * @param options Friction and stopping threshold.
   */
  fling(
    velocityX: number,
    velocityY: number,
    options: FlingOptions = {},
  ): void {
    if (this.disposed) {
      return;
    }
    this.animation = null;
    if (!Number.isFinite(velocityX) || !Number.isFinite(velocityY)) {
      this.inertia = null;
      return;
    }
    const friction = finiteOr(options.friction, 0.92);
    const safeFriction = friction > 0 && friction < 1 ? friction : 0.92;
    const minVelocity = Math.max(0, finiteOr(options.minVelocity, 4));
    if (Math.hypot(velocityX, velocityY) <= minVelocity) {
      this.inertia = null;
      return;
    }
    this.inertia = {
      velocityX,
      velocityY,
      decayPerSecond: -Math.log(safeFriction) * 60,
      minVelocity,
    };
  }

  /**
   * Cancels any active camera animation or inertia.
   */
  cancelAnimation(): void {
    this.animation = null;
    this.inertia = null;
  }

  /**
   * Advances active animation/inertia by a deterministic delta in milliseconds.
   *
   * Time complexity: `O(1)`. Space complexity: `O(1)`.
   *
   * @param deltaMs Elapsed time in milliseconds.
   * @returns `true` while an animation or inertia remains active.
   */
  step(deltaMs: number): boolean {
    if (this.disposed || !Number.isFinite(deltaMs) || deltaMs <= 0) {
      return this.isAnimating;
    }
    let changed = false;
    let reason: ViewportChangeReason | null = null;
    if (this.animation !== null) {
      const animation = this.animation;
      animation.elapsedMs += deltaMs;
      const progress = Math.max(
        0,
        Math.min(1, animation.elapsedMs / animation.durationMs),
      );
      const rawEased = animation.easing(progress);
      const eased = Number.isFinite(rawEased)
        ? Math.max(0, Math.min(1, rawEased))
        : progress;
      const nextPanX = interpolate(
        animation.startPanX,
        animation.targetPanX,
        eased,
      );
      const nextPanY = interpolate(
        animation.startPanY,
        animation.targetPanY,
        eased,
      );
      const nextZoom = interpolate(
        animation.startZoom,
        animation.targetZoom,
        eased,
      );
      if (
        nextPanX !== this.panXValue ||
        nextPanY !== this.panYValue ||
        nextZoom !== this.zoomValue
      ) {
        this.panXValue = nextPanX;
        this.panYValue = nextPanY;
        this.zoomValue = nextZoom;
        changed = true;
        reason = "animate";
      }
      if (progress >= 1) {
        this.animation = null;
      }
    } else if (this.inertia !== null) {
      const inertia = this.inertia;
      const seconds = deltaMs / 1000;
      const decay = Math.exp(-inertia.decayPerSecond * seconds);
      const distanceFactor =
        inertia.decayPerSecond > 0
          ? (1 - decay) / inertia.decayPerSecond
          : seconds;
      const nextPanX = this.panXValue + inertia.velocityX * distanceFactor;
      const nextPanY = this.panYValue + inertia.velocityY * distanceFactor;
      inertia.velocityX *= decay;
      inertia.velocityY *= decay;
      if (nextPanX !== this.panXValue || nextPanY !== this.panYValue) {
        this.panXValue = nextPanX;
        this.panYValue = nextPanY;
        changed = true;
        reason = "inertia";
      }
      if (
        Math.hypot(inertia.velocityX, inertia.velocityY) <= inertia.minVelocity
      ) {
        this.inertia = null;
      }
    }
    if (changed && reason !== null) {
      this.notify(reason);
    }
    return this.isAnimating;
  }

  /**
   * Subscribes to viewport changes.
   *
   * @param listener Callback invoked after every committed change.
   * @returns Unsubscribe function.
   */
  subscribe(listener: CanvasViewportListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Clears listeners and cancels active animations.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.cancelAnimation();
    this.listeners.clear();
  }

  private applyTransform(
    panX: number,
    panY: number,
    zoom: number,
    reason: ViewportChangeReason,
  ): void {
    if (
      panX === this.panXValue &&
      panY === this.panYValue &&
      zoom === this.zoomValue
    ) {
      return;
    }
    this.panXValue = panX;
    this.panYValue = panY;
    this.zoomValue = zoom;
    this.notify(reason);
  }

  private applyZoom(
    nextZoom: number,
    anchorX: number,
    anchorY: number,
    reason: ViewportChangeReason,
  ): number {
    if (nextZoom === this.zoomValue) {
      return this.zoomValue;
    }
    const anchorWorld = this.screenToWorld(anchorX, anchorY);
    const nextPanX = anchorX - anchorWorld.x * nextZoom;
    const nextPanY = anchorY - anchorWorld.y * nextZoom;
    this.panXValue = nextPanX;
    this.panYValue = nextPanY;
    this.zoomValue = nextZoom;
    this.notify(reason);
    return this.zoomValue;
  }

  private notify(reason: ViewportChangeReason): void {
    if (this.disposed || this.listeners.size === 0) {
      return;
    }
    const snapshot = this.getSnapshot();
    const change: CanvasViewportChange = {
      reason,
      snapshot,
      translation: snapshot.translation,
    };
    for (const listener of [...this.listeners]) {
      listener(change);
    }
  }
}

function interpolate(start: number, end: number, progress: number): number {
  return start + (end - start) * progress;
}
