import { Scene, type Entity, type SceneOptions } from "@vectojs/core";
import { CanvasViewport, type CanvasViewportChange } from "./viewport.ts";
import {
  ThemeAdapter,
  type CanvasTheme,
  type CanvasThemeTokenSource,
} from "./theme.ts";
import {
  CanvasLayerRegistry,
  type CanvasLayer,
  type CanvasLayerContext,
} from "./layers.ts";
import {
  CanvasBackgroundLayer,
  type CanvasBackgroundOptions,
} from "./background.ts";
import {
  CanvasAnnouncer,
  CanvasSemanticProjection,
  createCanvasSurfaceId,
  getCanvasTestRegistry,
  type CanvasAnnouncement,
  type CanvasAnnouncementPoliteness,
  type CanvasSurfaceTestHooks,
  type CanvasSurfaceTestSnapshot,
  type CanvasTestRegistry,
} from "./accessibility.ts";
import {
  CanvasSnapshotRegistry,
  type CanvasSnapshotOptions,
  type CanvasSnapshotReadiness,
  type CanvasSnapshotResult,
} from "./snapshot.ts";

/** Render scheduling mode supported by {@link CanvasSceneHost}. */
export type CanvasRenderMode = "always" | "onDemand";

/** Scene surface consumed by {@link CanvasSceneHost}. */
export interface CanvasSceneHandle {
  /** Canvas element owned by the scene. */
  readonly canvas?: HTMLCanvasElement;
  /** Scene logical width in CSS pixels. */
  width: number;
  /** Scene logical height in CSS pixels. */
  height: number;
  /** Active render scheduling mode. */
  renderMode: CanvasRenderMode;
  /** Optional maximum device pixel ratio applied by the renderer. */
  maxDPR?: number;
  /** Whether the scene respects OS reduced-motion preferences. */
  respectReducedMotion?: boolean;
  /** Marks the scene as needing a redraw. */
  markDirty(source?: {
    readonly reason: string;
    readonly entity?: string;
    readonly property?: string;
  }): void;
  /** Resizes the scene viewport and backing store. */
  resize(width: number, height: number): void;
  /** Adds a root entity to the scene. */
  add(entity: Entity): unknown;
  /** Removes a root entity from the scene. */
  remove(entity: Entity): unknown;
  /** Starts the scene render loop. */
  start(): void;
  /** Stops the scene render loop. */
  stop(): void;
  /** Disposes the scene renderer, listeners and projected DOM. */
  destroy(): void;
  /** Optional deterministic single-frame step. */
  step?(deltaMs: number): void;
  /** Optional SVG serialization hook. */
  toSVG?(): string;
  /** Optional renderer accessor. */
  getRenderer?(): unknown;
  /** Optional structural version for snapshot metadata. */
  readonly structureVersion?: number;
  /** Optional root entity accessor for snapshot metadata. */
  getRoot?(): { readonly children: readonly Entity[] };
}

/** Factory creating the underlying VectoJS scene handle. */
export type CanvasSceneFactory = (
  canvas: HTMLCanvasElement,
  options: SceneOptions,
) => CanvasSceneHandle;

/** Resize entry delivered to the host resize observer callback. */
export interface CanvasResizeObserverEntryLike {
  /** Observed content width in CSS pixels. */
  readonly width: number;
  /** Observed content height in CSS pixels. */
  readonly height: number;
}

/** Minimal resize observer contract used by the host. */
export interface CanvasResizeObserverLike {
  /** Begins observing the target element. */
  observe(target: Element | HTMLCanvasElement): void;
  /** Stops observing and releases observer resources. */
  disconnect(): void;
}

/** Factory creating a host resize observer. */
export type CanvasResizeObserverFactory = (
  callback: (entry: CanvasResizeObserverEntryLike | null) => void,
) => CanvasResizeObserverLike;

/** Minimal media query list contract shared by DPR/reduced-motion watchers. */
export interface CanvasMediaQueryListLike {
  /** Whether the media query currently matches. */
  readonly matches: boolean;
  /** Registers a change listener when supported. */
  addEventListener?(type: "change", listener: () => void): void;
  /** Removes a change listener when supported. */
  removeEventListener?(type: "change", listener: () => void): void;
}

/** Factory wrapping `window.matchMedia` for injection in headless tests. */
export type CanvasMatchMediaFactory = (
  query: string,
) => CanvasMediaQueryListLike | null;

/** Minimal document visibility contract used to pause rendering. */
export interface CanvasVisibilitySource {
  /** Whether the page is currently hidden. */
  readonly hidden?: boolean;
  /** Visibility state string; `'hidden'` counts as hidden. */
  readonly visibilityState?: string;
  /** Registers a `visibilitychange` listener when supported. */
  addEventListener?(type: "visibilitychange", listener: () => void): void;
  /** Removes a `visibilitychange` listener when supported. */
  removeEventListener?(type: "visibilitychange", listener: () => void): void;
}

/** Options accepted by {@link CanvasSceneHost}. */
export interface CanvasSceneHostOptions {
  /** Canvas element driven by the host. */
  readonly canvas: HTMLCanvasElement;
  /** Stable surface identifier used by the test registry. */
  readonly surfaceId?: string;
  /** Shared viewport, or a host-owned viewport when omitted. */
  readonly viewport?: CanvasViewport;
  /** Resolved theme or theme adapter driving canvas paint updates. */
  readonly theme?: CanvasTheme | ThemeAdapter;
  /** Render scheduling mode. Defaults to `'onDemand'`. */
  readonly renderMode?: CanvasRenderMode;
  /** Optional DPR clamp applied to the scene renderer. */
  readonly maxDPR?: number;
  /** Whether the host listens for OS reduced-motion changes. Defaults to `true`. */
  readonly respectReducedMotion?: boolean;
  /** Explicit reduced-motion override that ignores media-query changes. */
  readonly reducedMotion?: boolean;
  /** Whether the host owns a resize observer. Defaults to `true`. */
  readonly manageResize?: boolean;
  /** Whether the host pauses on document visibility changes. Defaults to `true`. */
  readonly manageVisibility?: boolean;
  /** Whether the host watches DPR changes. Defaults to `true`. */
  readonly manageDpr?: boolean;
  /** Background layer options, or `false` to disable the background layer. */
  readonly background?: CanvasBackgroundOptions | false;
  /** Additional layers mounted into the scene. */
  readonly layers?: readonly CanvasLayer[];
  /** Semantic announcer shared across surface controls. */
  readonly announcer?: CanvasAnnouncer;
  /** Semantic DOM projection state. */
  readonly semanticProjection?: CanvasSemanticProjection;
  /** Registry used for stable test hooks. Defaults to the global registry. */
  readonly testRegistry?: CanvasTestRegistry;
  /** Whether to enable VectoJS content projection. Defaults to `false`. */
  readonly contentProjection?: boolean;
  /** Override scene construction for headless tests. */
  readonly sceneFactory?: CanvasSceneFactory;
  /** Override resize observer construction for headless tests. */
  readonly resizeObserverFactory?: CanvasResizeObserverFactory;
  /** Override `window.matchMedia` for headless tests. */
  readonly matchMedia?: CanvasMatchMediaFactory;
  /** Override document visibility source (including `null` for headless tests). */
  readonly visibilitySource?: CanvasVisibilitySource | null;
  /** Override device pixel ratio reads for headless tests. */
  readonly getDevicePixelRatio?: () => number;
  /** Whether to start rendering immediately after construction. Defaults to `true`. */
  readonly autoStart?: boolean;
  /** Optional snapshot adapter registry. */
  readonly snapshotRegistry?: CanvasSnapshotRegistry;
  /** Called once the host has been constructed and started. */
  readonly onReady?: (host: CanvasSceneHost) => void;
  /** Called once after host disposal completes. */
  readonly onDispose?: (host: CanvasSceneHost) => void;
}

function defaultSceneFactory(
  canvas: HTMLCanvasElement,
  options: SceneOptions,
): CanvasSceneHandle {
  return new Scene(canvas, options);
}

function defaultResizeObserverFactory(
  callback: (entry: CanvasResizeObserverEntryLike | null) => void,
): CanvasResizeObserverLike {
  const observer = new ResizeObserver((entries) => {
    const entry = entries[0];
    if (entry === undefined) {
      callback(null);
      return;
    }
    callback({
      width: entry.contentRect.width,
      height: entry.contentRect.height,
    });
  });
  return {
    observe(target) {
      observer.observe(target);
    },
    disconnect() {
      observer.disconnect();
    },
  };
}

function defaultMatchMediaFactory(
  query: string,
): CanvasMediaQueryListLike | null {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return null;
  }
  try {
    return window.matchMedia(query);
  } catch {
    return null;
  }
}

function isThemeAdapter(
  input: CanvasTheme | ThemeAdapter,
): input is ThemeAdapter {
  return (
    typeof input === "object" &&
    input !== null &&
    typeof (input as ThemeAdapter).getTheme === "function" &&
    typeof (input as ThemeAdapter).subscribe === "function"
  );
}

function themeToTokenSource(
  theme: CanvasTheme,
  maxDpr?: number,
): CanvasThemeTokenSource {
  return {
    mode: theme.mode,
    palette: theme.paint,
    fonts: {
      uiFamily: theme.fonts.uiFamily,
      monoFamily: theme.fonts.monoFamily,
      uiSizePx: theme.fonts.uiSizePx,
      monoSizePx: theme.fonts.monoSizePx,
    },
    dpr: theme.dpr,
    ...(maxDpr !== undefined ? { maxDpr } : {}),
    reducedMotion: theme.reducedMotion,
    motionScale: theme.motionScale,
  };
}

function sanitizeDimension(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, value);
}

function isVisibilityHidden(source: CanvasVisibilitySource | null): boolean {
  if (source === null) {
    return false;
  }
  return source.hidden === true || source.visibilityState === "hidden";
}

/**
 * Browser-safe lifecycle host around a single VectoJS `Scene` and `<canvas>`.
 *
 * Owns resize/DPR tracking, visibility pausing, theme-change redraws,
 * reduced-motion propagation, layer mounting, test hooks and clean disposal.
 * Rendering defaults to `onDemand` so idle surfaces do not consume frames.
 */
export class CanvasSceneHost {
  /** Stable surface identifier. */
  public readonly surfaceId: string;
  /** Shared canvas viewport. */
  public readonly viewport: CanvasViewport;
  /** Layer registry in deterministic draw order. */
  public readonly layerRegistry: CanvasLayerRegistry;
  /** Semantic announcer bus. */
  public readonly announcer: CanvasAnnouncer;
  /** Semantic projection state. */
  public readonly semanticProjection: CanvasSemanticProjection;
  /** Registry used for stable test hooks. */
  public readonly testRegistry: CanvasTestRegistry;
  /** Optional background layer owned by the host. */
  public readonly backgroundLayer: CanvasBackgroundLayer | null;
  private readonly canvasElement: HTMLCanvasElement;
  private readonly sceneHandle: CanvasSceneHandle;
  private themeAdapterValue: ThemeAdapter;
  private ownsThemeAdapter: boolean;
  private readonly ownsViewport: boolean;
  private readonly ownsAnnouncer: boolean;
  private readonly ownsSemanticProjection: boolean;
  private readonly ownsSnapshotRegistry: boolean;
  private readonly snapshotRegistryValue: CanvasSnapshotRegistry;
  private readonly maxDPRValue: number | undefined;
  private themeValue: CanvasTheme;
  private widthValue: number;
  private heightValue: number;
  private renderRequests = 0;
  private userRunning = false;
  private manualPaused = false;
  private visibilityHidden = false;
  private disposedState = false;
  private explicitReducedMotion: boolean | undefined;
  private readonly matchMediaFactory: CanvasMatchMediaFactory;
  private readonly getDevicePixelRatio: (() => number) | undefined;
  private readonly visibilitySource: CanvasVisibilitySource | null;
  private readonly cleanups: Array<() => void> = [];
  private unregisterTestHooks: (() => void) | undefined;
  private unregisterThemeSubscription: (() => void) | undefined;
  private unregisterViewportSubscription: (() => void) | undefined;
  private unregisterLayerSubscription: (() => void) | undefined;
  private readonly onDisposeCallback:
    ((host: CanvasSceneHost) => void) | undefined;

  /**
   * Creates and mounts a surface host.
   *
   * @param options Host configuration, canvas, theme, viewport and layers.
   */
  constructor(options: CanvasSceneHostOptions) {
    this.canvasElement = options.canvas;
    this.surfaceId = options.surfaceId ?? createCanvasSurfaceId();
    this.ownsViewport = options.viewport === undefined;
    this.viewport = options.viewport ?? new CanvasViewport();
    this.widthValue = this.viewport.width;
    this.heightValue = this.viewport.height;
    this.maxDPRValue = options.maxDPR;
    this.matchMediaFactory = options.matchMedia ?? defaultMatchMediaFactory;
    this.getDevicePixelRatio = options.getDevicePixelRatio;
    this.visibilitySource =
      options.visibilitySource !== undefined
        ? options.visibilitySource
        : typeof document !== "undefined"
          ? document
          : null;
    this.onDisposeCallback = options.onDispose;

    const initialThemeInput = options.theme;
    if (initialThemeInput !== undefined && isThemeAdapter(initialThemeInput)) {
      this.themeAdapterValue = initialThemeInput;
      this.ownsThemeAdapter = false;
    } else {
      const themeSource =
        initialThemeInput !== undefined
          ? themeToTokenSource(initialThemeInput, options.maxDPR)
          : {
              ...(options.maxDPR !== undefined
                ? { maxDpr: options.maxDPR }
                : {}),
            };
      this.themeAdapterValue = new ThemeAdapter(themeSource);
      this.ownsThemeAdapter = true;
    }
    if (options.reducedMotion !== undefined) {
      this.explicitReducedMotion = options.reducedMotion;
      this.themeAdapterValue.setReducedMotion(options.reducedMotion);
    }
    this.themeValue = this.themeAdapterValue.getTheme();

    this.ownsAnnouncer = options.announcer === undefined;
    this.announcer = options.announcer ?? new CanvasAnnouncer();
    this.ownsSemanticProjection = options.semanticProjection === undefined;
    this.semanticProjection =
      options.semanticProjection ??
      new CanvasSemanticProjection({ announcer: this.announcer });
    if (this.ownsSemanticProjection) {
      this.semanticProjection.setAnnouncer(this.announcer);
    }

    this.ownsSnapshotRegistry = options.snapshotRegistry === undefined;
    this.snapshotRegistryValue =
      options.snapshotRegistry ?? new CanvasSnapshotRegistry();

    this.layerRegistry = new CanvasLayerRegistry();

    const backgroundOptions =
      options.background === false || options.background === undefined
        ? null
        : options.background;
    if (backgroundOptions === null && options.background !== false) {
      this.backgroundLayer = new CanvasBackgroundLayer({
        viewport: this.viewport,
        theme: this.themeValue,
      });
    } else if (backgroundOptions !== null) {
      this.backgroundLayer = new CanvasBackgroundLayer({
        ...backgroundOptions,
        viewport: this.viewport,
        theme: backgroundOptions.theme ?? this.themeValue,
      });
    } else {
      this.backgroundLayer = null;
    }
    if (this.backgroundLayer !== null) {
      this.layerRegistry.register(this.backgroundLayer);
    }
    for (const layer of options.layers ?? []) {
      this.layerRegistry.register(layer);
    }

    const sceneFactory = options.sceneFactory ?? defaultSceneFactory;
    const sceneOptions: SceneOptions = {
      disableWindowResize: true,
      renderMode: options.renderMode ?? "onDemand",
      respectReducedMotion: options.respectReducedMotion ?? true,
      contentProjection: options.contentProjection ?? false,
      autoThrottle: true,
      ...(options.maxDPR !== undefined ? { maxDPR: options.maxDPR } : {}),
    };
    this.sceneHandle = sceneFactory(this.canvasElement, sceneOptions);
    const context = this.getLayerContext();
    this.layerRegistry.mount(this.sceneHandle as unknown as Scene, context);

    this.testRegistry = options.testRegistry ?? getCanvasTestRegistry();
    this.unregisterThemeSubscription = this.themeAdapterValue.subscribe(
      (theme) => {
        this.handleThemeChange(theme);
      },
    );
    this.unregisterViewportSubscription = this.viewport.subscribe((change) => {
      this.handleViewportChange(change);
    });
    this.unregisterLayerSubscription = this.layerRegistry.subscribe(() => {
      this.markDirty("layer-registry");
    });
    this.installTestHooks();

    this.setupResizeObserver(options);
    this.setupVisibilityPause(options);
    this.setupDprWatcher(options);
    this.setupReducedMotionWatcher(options);

    const measured = this.measureCanvas();
    const initialWidth =
      this.viewport.width > 0 ? this.viewport.width : measured.width;
    const initialHeight =
      this.viewport.height > 0 ? this.viewport.height : measured.height;
    this.applySize(initialWidth, initialHeight, true);

    if (options.autoStart !== false) {
      this.start();
    }
    options.onReady?.(this);
  }

  /** Canvas element driven by this host. */
  get canvas(): HTMLCanvasElement {
    return this.canvasElement;
  }

  /** Underlying VectoJS scene handle. */
  get scene(): CanvasSceneHandle {
    return this.sceneHandle;
  }

  /** Current resolved theme snapshot. */
  get theme(): CanvasTheme {
    return this.themeValue;
  }

  /** Active mutable theme adapter. */
  get themeAdapter(): ThemeAdapter {
    return this.themeAdapterValue;
  }

  /** Snapshot adapter registry used by {@link captureSnapshot}. */
  get snapshotRegistry(): CanvasSnapshotRegistry {
    return this.snapshotRegistryValue;
  }

  /** Current logical width in CSS pixels. */
  get width(): number {
    return this.widthValue;
  }

  /** Current logical height in CSS pixels. */
  get height(): number {
    return this.heightValue;
  }

  /** Number of dirty/render requests issued through this host. */
  get renderRequestCount(): number {
    return this.renderRequests;
  }

  /** Whether the host is paused by visibility or manual pause state. */
  get paused(): boolean {
    return this.manualPaused || this.visibilityHidden;
  }

  /** Whether the scene loop is actively requested and not paused. */
  get running(): boolean {
    return this.userRunning && !this.paused;
  }

  /** Whether the host has been disposed. */
  get disposed(): boolean {
    return this.disposedState;
  }

  /**
   * Starts the scene loop when visible and unpaused. Idempotent.
   */
  start(): void {
    if (this.disposedState) {
      return;
    }
    this.userRunning = true;
    if (this.paused) {
      return;
    }
    this.sceneHandle.markDirty({ reason: "start" });
    this.sceneHandle.start();
  }

  /**
   * Stops the scene loop. Idempotent.
   */
  stop(): void {
    if (this.disposedState) {
      return;
    }
    this.userRunning = false;
    this.sceneHandle.stop();
  }

  /**
   * Pauses rendering without clearing user start intent.
   */
  pause(): void {
    if (this.disposedState) {
      return;
    }
    this.manualPaused = true;
    this.sceneHandle.stop();
  }

  /**
   * Resumes rendering after {@link pause} when user start intent is active.
   */
  resume(): void {
    if (this.disposedState) {
      return;
    }
    this.manualPaused = false;
    if (this.userRunning && !this.visibilityHidden) {
      this.sceneHandle.markDirty({ reason: "resume" });
      this.sceneHandle.start();
    }
  }

  /**
   * Marks the scene dirty through the on-demand scheduler.
   *
   * @param reason Stable dirty reason label.
   */
  markDirty(reason = "surface"): void {
    if (this.disposedState) {
      return;
    }
    this.renderRequests++;
    this.sceneHandle.markDirty({ reason });
  }

  /**
   * Flushes one deterministic frame via `scene.step(0)` when supported.
   */
  renderNow(): void {
    if (this.disposedState) {
      return;
    }
    this.renderRequests++;
    if (typeof this.sceneHandle.step === "function") {
      this.sceneHandle.step(0);
    } else {
      this.sceneHandle.markDirty({ reason: "render-now" });
    }
  }

  /**
   * Switches the scene render scheduling mode.
   *
   * @param mode New render mode.
   */
  setRenderMode(mode: CanvasRenderMode): void {
    if (this.disposedState) {
      return;
    }
    if (this.sceneHandle.renderMode === mode) {
      return;
    }
    this.sceneHandle.renderMode = mode;
    this.markDirty("render-mode");
  }

  /**
   * Replaces the theme source or updates the existing adapter.
   *
   * @param input Resolved canvas theme or theme adapter.
   */
  setTheme(input: CanvasTheme | ThemeAdapter): void {
    if (this.disposedState) {
      return;
    }
    if (isThemeAdapter(input)) {
      if (input === this.themeAdapterValue) {
        return;
      }
      this.unregisterThemeSubscription?.();
      if (this.ownsThemeAdapter) {
        this.themeAdapterValue.dispose();
      }
      this.themeAdapterValue = input;
      this.ownsThemeAdapter = false;
      this.unregisterThemeSubscription = this.themeAdapterValue.subscribe(
        (theme) => {
          this.handleThemeChange(theme);
        },
      );
      this.handleThemeChange(this.themeAdapterValue.getTheme());
      return;
    }
    this.themeAdapterValue.setOptions(
      themeToTokenSource(input, this.maxDPRValue),
    );
  }

  /**
   * Updates reduced-motion state explicitly.
   *
   * @param reducedMotion Whether reduced-motion behavior is active.
   */
  setReducedMotion(reducedMotion: boolean): void {
    if (this.disposedState) {
      return;
    }
    this.explicitReducedMotion = reducedMotion;
    this.themeAdapterValue.setReducedMotion(reducedMotion);
  }

  /**
   * Updates background pattern/opacity/decorative options without remounting.
   *
   * @param options Partial background options to merge.
   */
  setBackgroundOptions(options: Partial<CanvasBackgroundOptions>): void {
    if (this.disposedState || this.backgroundLayer === null) {
      return;
    }
    this.backgroundLayer.setPattern(options);
    this.markDirty("background-options");
  }

  /**
   * Adds a layer to the registry and mounts it into the scene.
   *
   * @param layer Layer to add.
   * @throws Error When the host has been disposed or a layer id is duplicated.
   */
  addLayer(layer: CanvasLayer): void {
    if (this.disposedState) {
      throw new Error("CanvasSceneHost.addLayer called after dispose");
    }
    this.layerRegistry.register(layer);
    layer.updateTheme?.(this.themeValue);
    layer.updateViewport?.(this.viewport);
    this.layerRegistry.mountLayer(
      this.sceneHandle as unknown as Scene,
      layer,
      this.getLayerContext(),
    );
    this.markDirty(`layer-add:${layer.id}`);
  }

  /**
   * Unmounts and removes a layer by id.
   *
   * @param id Layer identifier.
   * @param options Optional disposal of the removed layer.
   * @returns `true` when removed.
   */
  removeLayer(
    id: string,
    options: { readonly dispose?: boolean } = {},
  ): boolean {
    if (this.disposedState) {
      return false;
    }
    const layer = this.layerRegistry.get(id);
    if (layer === undefined) {
      return false;
    }
    this.layerRegistry.unmountLayer(
      this.sceneHandle as unknown as Scene,
      layer,
      this.getLayerContext(),
    );
    const removed = this.layerRegistry.unregister(id, {
      dispose: options.dispose === true,
    });
    if (removed) {
      this.markDirty(`layer-remove:${id}`);
    }
    return removed;
  }

  /**
   * Probes snapshot readiness through the host snapshot registry.
   *
   * @param options Snapshot options.
   * @returns Readiness result.
   */
  getSnapshotReadiness(
    options: CanvasSnapshotOptions = {},
  ): CanvasSnapshotReadiness {
    return this.snapshotRegistryValue.getReadiness(this.sceneHandle, {
      ...options,
      themeMode: options.themeMode ?? this.themeValue.mode,
      dpr: options.dpr ?? this.themeValue.dpr,
    });
  }

  /**
   * Captures a snapshot through the configured snapshot registry.
   *
   * @param options Snapshot options.
   * @returns Captured snapshot result.
   */
  captureSnapshot(options: CanvasSnapshotOptions = {}): CanvasSnapshotResult {
    return this.snapshotRegistryValue.capture(this.sceneHandle, {
      ...options,
      themeMode: options.themeMode ?? this.themeValue.mode,
      dpr: options.dpr ?? this.themeValue.dpr,
    });
  }

  /**
   * Returns a JSON-safe snapshot for automation/test hooks.
   *
   * @returns Current surface test snapshot.
   */
  getTestSnapshot(): CanvasSurfaceTestSnapshot {
    return {
      surfaceId: this.surfaceId,
      disposed: this.disposedState,
      paused: this.paused,
      running: this.running,
      width: this.widthValue,
      height: this.heightValue,
      dpr: this.themeValue.dpr,
      renderMode: this.sceneHandle.renderMode,
      themeMode: this.themeValue.mode,
      themeKey: this.themeValue.tokenKey,
      viewport: this.viewport.getSnapshot(),
      layerIds: this.layerRegistry.listIds(),
      renderRequests: this.renderRequests,
      announcements: this.announcer.getMessages(),
      semanticNodes: this.semanticProjection.getNodes(),
      focusedSemanticId: this.semanticProjection.getFocusedId(),
    };
  }

  /**
   * Announces a semantic message through the host announcer.
   *
   * @param message Message text.
   * @param politeness Optional ARIA politeness.
   * @returns Announcement record or `null`.
   */
  announce(
    message: string,
    politeness: CanvasAnnouncementPoliteness = "polite",
  ): CanvasAnnouncement | null {
    return this.announcer.announce(message, { politeness });
  }

  /**
   * Disposes observers, listeners, layers, test hooks and the scene. Idempotent.
   */
  dispose(): void {
    if (this.disposedState) {
      return;
    }
    this.disposedState = true;
    for (const cleanup of this.cleanups.splice(0)) {
      try {
        cleanup();
      } catch {
        // Cleanup hooks must not prevent remaining teardown.
      }
    }
    this.unregisterTestHooks?.();
    this.unregisterTestHooks = undefined;
    this.unregisterThemeSubscription?.();
    this.unregisterThemeSubscription = undefined;
    this.unregisterViewportSubscription?.();
    this.unregisterViewportSubscription = undefined;
    this.unregisterLayerSubscription?.();
    this.unregisterLayerSubscription = undefined;

    this.layerRegistry.unmount(
      this.sceneHandle as unknown as Scene,
      this.getLayerContext(),
    );
    this.sceneHandle.stop();
    this.layerRegistry.dispose();
    this.sceneHandle.destroy();
    if (this.ownsViewport) {
      this.viewport.dispose();
    }
    if (this.ownsThemeAdapter) {
      this.themeAdapterValue.dispose();
    }
    if (this.ownsAnnouncer) {
      this.announcer.dispose();
    }
    if (this.ownsSemanticProjection) {
      this.semanticProjection.dispose();
    }
    if (this.ownsSnapshotRegistry) {
      this.snapshotRegistryValue.dispose();
    }
    this.onDisposeCallback?.(this);
  }

  private getLayerContext(): CanvasLayerContext {
    return {
      viewport: this.viewport,
      theme: this.themeValue,
    };
  }

  private installTestHooks(): void {
    const hooks: CanvasSurfaceTestHooks = {
      getSnapshot: () => this.getTestSnapshot(),
      markDirty: (reason) => {
        this.markDirty(reason ?? "test");
      },
      flush: () => {
        this.renderNow();
      },
      focusSemanticNode: (id) => this.semanticProjection.focus(id),
      announce: (message, politeness) =>
        this.announcer.announce(message, {
          politeness: politeness ?? "polite",
        }),
    };
    this.unregisterTestHooks = this.testRegistry.register(
      this.surfaceId,
      hooks,
    );
  }

  private handleThemeChange(theme: CanvasTheme): void {
    if (this.disposedState) {
      return;
    }
    this.themeValue = theme;
    this.layerRegistry.updateTheme(theme);
    this.markDirty("theme");
  }

  private handleViewportChange(change: CanvasViewportChange): void {
    if (this.disposedState) {
      return;
    }
    if (change.reason === "resize") {
      const nextWidth = this.viewport.width;
      const nextHeight = this.viewport.height;
      if (nextWidth !== this.widthValue || nextHeight !== this.heightValue) {
        this.widthValue = nextWidth;
        this.heightValue = nextHeight;
        this.sceneHandle.resize(nextWidth, nextHeight);
      }
    }
    this.layerRegistry.updateViewport(this.viewport);
    this.markDirty(`viewport-${change.reason}`);
  }

  private applySize(width: number, height: number, force = false): void {
    if (this.disposedState) {
      return;
    }
    const nextWidth = sanitizeDimension(width, this.widthValue);
    const nextHeight = sanitizeDimension(height, this.heightValue);
    if (
      !force &&
      nextWidth === this.widthValue &&
      nextHeight === this.heightValue
    ) {
      return;
    }
    this.widthValue = nextWidth;
    this.heightValue = nextHeight;
    this.viewport.setViewportSize(nextWidth, nextHeight);
    const dpr = this.readDevicePixelRatio();
    if (dpr !== null) {
      this.themeAdapterValue.setDpr(dpr);
    }
    if (this.maxDPRValue !== undefined) {
      this.sceneHandle.maxDPR = this.maxDPRValue;
    }
    this.sceneHandle.resize(nextWidth, nextHeight);
    this.markDirty("resize");
  }

  private applyDpr(dpr: number): void {
    if (this.disposedState || !Number.isFinite(dpr) || dpr <= 0) {
      return;
    }
    this.themeAdapterValue.setDpr(dpr);
    if (this.maxDPRValue !== undefined) {
      this.sceneHandle.maxDPR = this.maxDPRValue;
    }
    this.sceneHandle.resize(this.widthValue, this.heightValue);
    this.markDirty("dpr");
  }

  private readDevicePixelRatio(): number | null {
    if (this.getDevicePixelRatio !== undefined) {
      try {
        const value = this.getDevicePixelRatio();
        return Number.isFinite(value) && value > 0 ? value : null;
      } catch {
        return null;
      }
    }
    if (typeof window === "undefined") {
      return null;
    }
    const raw = (window as unknown as { devicePixelRatio?: number })
      .devicePixelRatio;
    return typeof raw === "number" && Number.isFinite(raw) && raw > 0
      ? raw
      : null;
  }

  private measureCanvas(): { readonly width: number; readonly height: number } {
    const canvas = this.canvasElement as unknown as {
      getBoundingClientRect?: () => {
        readonly width: number;
        readonly height: number;
      };
      clientWidth?: number;
      clientHeight?: number;
      width?: number;
      height?: number;
    };
    if (typeof canvas.getBoundingClientRect === "function") {
      try {
        const rect = canvas.getBoundingClientRect();
        if (
          Number.isFinite(rect.width) &&
          Number.isFinite(rect.height) &&
          rect.width > 0 &&
          rect.height > 0
        ) {
          return {
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          };
        }
      } catch {
        // Fall through to other size sources.
      }
    }
    if (
      typeof canvas.clientWidth === "number" &&
      typeof canvas.clientHeight === "number" &&
      canvas.clientWidth > 0 &&
      canvas.clientHeight > 0
    ) {
      return {
        width: Math.round(canvas.clientWidth),
        height: Math.round(canvas.clientHeight),
      };
    }
    if (
      typeof canvas.width === "number" &&
      typeof canvas.height === "number" &&
      canvas.width > 0 &&
      canvas.height > 0
    ) {
      return {
        width: Math.round(canvas.width),
        height: Math.round(canvas.height),
      };
    }
    return { width: 0, height: 0 };
  }

  private setupResizeObserver(options: CanvasSceneHostOptions): void {
    if (options.manageResize === false) {
      return;
    }
    const factory =
      options.resizeObserverFactory ??
      (typeof ResizeObserver !== "undefined"
        ? defaultResizeObserverFactory
        : null);
    if (factory === null) {
      return;
    }
    const observer = factory((entry) => {
      if (
        entry !== null &&
        Number.isFinite(entry.width) &&
        Number.isFinite(entry.height) &&
        entry.width > 0 &&
        entry.height > 0
      ) {
        this.applySize(entry.width, entry.height);
        return;
      }
      const measured = this.measureCanvas();
      if (measured.width > 0 && measured.height > 0) {
        this.applySize(measured.width, measured.height);
      }
    });
    observer.observe(this.canvasElement);
    this.cleanups.push(() => {
      observer.disconnect();
    });
  }

  private setupVisibilityPause(options: CanvasSceneHostOptions): void {
    if (options.manageVisibility === false) {
      return;
    }
    const source = this.visibilitySource;
    if (source === null) {
      return;
    }
    this.visibilityHidden = isVisibilityHidden(source);
    if (typeof source.addEventListener !== "function") {
      return;
    }
    const handler = (): void => {
      const hidden = isVisibilityHidden(source);
      if (hidden === this.visibilityHidden) {
        return;
      }
      this.visibilityHidden = hidden;
      if (hidden) {
        this.sceneHandle.stop();
        return;
      }
      if (this.userRunning && !this.manualPaused) {
        this.sceneHandle.markDirty({ reason: "visibility" });
        this.sceneHandle.start();
      }
    };
    source.addEventListener("visibilitychange", handler);
    this.cleanups.push(() => {
      source.removeEventListener?.("visibilitychange", handler);
    });
  }

  private setupDprWatcher(options: CanvasSceneHostOptions): void {
    if (options.manageDpr === false) {
      return;
    }
    const initial = this.readDevicePixelRatio();
    if (initial === null) {
      return;
    }
    let current = initial;
    let removeListener: (() => void) | null = null;
    const arm = (): void => {
      removeListener?.();
      removeListener = null;
      const query = this.matchMediaFactory(`(resolution: ${current}dppx)`);
      if (query === null || typeof query.addEventListener !== "function") {
        return;
      }
      const handler = (): void => {
        removeListener?.();
        removeListener = null;
        const next = this.readDevicePixelRatio();
        if (next !== null && next !== current) {
          current = next;
          this.applyDpr(next);
        }
        arm();
      };
      query.addEventListener("change", handler);
      removeListener = () => {
        query.removeEventListener?.("change", handler);
      };
    };
    arm();
    this.cleanups.push(() => {
      removeListener?.();
      removeListener = null;
    });
  }

  private setupReducedMotionWatcher(options: CanvasSceneHostOptions): void {
    if (
      options.respectReducedMotion === false ||
      options.reducedMotion !== undefined
    ) {
      return;
    }
    const query = this.matchMediaFactory("(prefers-reduced-motion: reduce)");
    if (query === null) {
      return;
    }
    const apply = (matches: boolean): void => {
      if (matches !== this.themeAdapterValue.getTheme().reducedMotion) {
        this.themeAdapterValue.setReducedMotion(matches);
      }
    };
    apply(query.matches);
    if (typeof query.addEventListener !== "function") {
      return;
    }
    const handler = (): void => {
      if (this.explicitReducedMotion === undefined) {
        apply(query.matches);
      }
    };
    query.addEventListener("change", handler);
    this.cleanups.push(() => {
      query.removeEventListener?.("change", handler);
    });
  }
}
