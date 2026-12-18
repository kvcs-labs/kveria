import {
  useEffect,
  useId,
  useRef,
  type AriaRole,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { CanvasViewport } from "./viewport.ts";
import type { CanvasTheme, ThemeAdapter } from "./theme.ts";
import type { CanvasLayer } from "./layers.ts";
import type { CanvasBackgroundOptions } from "./background.ts";
import type {
  CanvasAnnouncer,
  CanvasSemanticProjection,
  CanvasTestRegistry,
} from "./accessibility.ts";
import type { CanvasSnapshotRegistry } from "./snapshot.ts";
import {
  CanvasSceneHost,
  type CanvasMatchMediaFactory,
  type CanvasRenderMode,
  type CanvasResizeObserverFactory,
  type CanvasSceneFactory,
  type CanvasVisibilitySource,
} from "./scene-host.ts";

/** Props accepted by {@link CanvasSurface}. */
export interface CanvasSurfaceProps {
  /** Stable surface id used by the test/automation registry. */
  readonly id?: string;
  /** Optional wrapper class name. */
  readonly className?: string;
  /** Optional wrapper style overrides. */
  readonly style?: CSSProperties;
  /** Optional `data-testid` applied to the wrapper. */
  readonly testId?: string;
  /** Accessible label applied to the canvas element. */
  readonly ariaLabel?: string;
  /** Optional ARIA role applied to the canvas element. */
  readonly canvasRole?: AriaRole;
  /** Shared viewport instance. Defaults to a host-owned viewport. */
  readonly viewport?: CanvasViewport;
  /** Resolved canvas theme or mutable theme adapter. */
  readonly theme?: CanvasTheme | ThemeAdapter;
  /** Render scheduling mode. Defaults to `'onDemand'`. */
  readonly renderMode?: CanvasRenderMode;
  /** Optional DPR ceiling applied to the scene renderer. */
  readonly maxDPR?: number;
  /** Whether the host respects OS reduced-motion preference. Defaults to `true`. */
  readonly respectReducedMotion?: boolean;
  /** Explicit reduced-motion override. */
  readonly reducedMotion?: boolean;
  /**
   * Background layer configuration. Defaults to the Kveria theme-aware
   * background. Pass `false` to disable it.
   */
  readonly background?: CanvasBackgroundOptions | false;
  /** Additional layers mounted into the scene. */
  readonly layers?: readonly CanvasLayer[];
  /** Shared semantic announcer. */
  readonly announcer?: CanvasAnnouncer;
  /** Shared semantic projection. */
  readonly semanticProjection?: CanvasSemanticProjection;
  /** Test registry override (defaults to the global registry). */
  readonly testRegistry?: CanvasTestRegistry;
  /** Snapshot adapter registry override. */
  readonly snapshotRegistry?: CanvasSnapshotRegistry;
  /** Whether to enable VectoJS content projection. Defaults to `false`. */
  readonly contentProjection?: boolean;
  /** Whether to start rendering immediately. Defaults to `true`. */
  readonly autoStart?: boolean;
  /** Optional scene factory override for headless tests. */
  readonly sceneFactory?: CanvasSceneFactory;
  /** Optional resize-observer factory override. */
  readonly resizeObserverFactory?: CanvasResizeObserverFactory;
  /** Optional `window.matchMedia` factory override. */
  readonly matchMedia?: CanvasMatchMediaFactory;
  /** Optional document visibility source override. */
  readonly visibilitySource?: CanvasVisibilitySource | null;
  /** Optional DPR reader override. */
  readonly getDevicePixelRatio?: () => number;
  /** Called once after the host mounts. */
  readonly onHostReady?: (host: CanvasSceneHost) => void;
  /** Called once after the host disposes. */
  readonly onHostDispose?: (host: CanvasSceneHost) => void;
  /** Optional overlay children rendered inside the surface wrapper. */
  readonly children?: ReactNode;
}

const SURFACE_CANVAS_STYLE: CSSProperties = {
  display: "block",
  width: "100%",
  height: "100%",
};

/**
 * React host wrapping one VectoJS `<canvas>` scene per surface.
 *
 * The component is SSR-safe: render only emits the wrapper and canvas markup,
 * while scene construction, ResizeObserver/DPR/visibility handlers and disposal
 * run inside `useEffect` on the client. Theme prop changes update the live
 * adapter and mark the on-demand scene dirty without remounting the canvas.
 *
 * @param props Surface configuration and React props.
 * @returns Surface wrapper containing exactly one canvas element.
 */
export function CanvasSurface(props: CanvasSurfaceProps): ReactNode {
  const {
    id,
    className,
    style,
    testId,
    ariaLabel,
    canvasRole,
    theme,
    renderMode,
    reducedMotion,
    children,
  } = props;
  const generatedId = useId();
  const surfaceId =
    id ?? `canvas-surface-${generatedId.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hostRef = useRef<CanvasSceneHost | null>(null);
  const optionsRef = useRef<CanvasSurfaceProps>(props);
  optionsRef.current = props;
  const onHostReadyRef = useRef(props.onHostReady);
  onHostReadyRef.current = props.onHostReady;
  const onHostDisposeRef = useRef(props.onHostDispose);
  onHostDisposeRef.current = props.onHostDispose;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const current = optionsRef.current;
    const host = new CanvasSceneHost({
      canvas,
      surfaceId,
      viewport: current.viewport,
      theme: current.theme,
      renderMode: current.renderMode,
      maxDPR: current.maxDPR,
      respectReducedMotion: current.respectReducedMotion,
      reducedMotion: current.reducedMotion,
      background: current.background,
      layers: current.layers,
      announcer: current.announcer,
      semanticProjection: current.semanticProjection,
      testRegistry: current.testRegistry,
      snapshotRegistry: current.snapshotRegistry,
      contentProjection: current.contentProjection,
      autoStart: current.autoStart,
      sceneFactory: current.sceneFactory,
      resizeObserverFactory: current.resizeObserverFactory,
      matchMedia: current.matchMedia,
      visibilitySource: current.visibilitySource,
      getDevicePixelRatio: current.getDevicePixelRatio,
    });
    hostRef.current = host;
    onHostReadyRef.current?.(host);
    return () => {
      if (hostRef.current === host) {
        hostRef.current = null;
      }
      host.dispose();
      onHostDisposeRef.current?.(host);
    };
  }, [surfaceId]);

  useEffect(() => {
    const host = hostRef.current;
    if (host !== null && theme !== undefined) {
      host.setTheme(theme);
    }
  }, [theme]);

  useEffect(() => {
    const host = hostRef.current;
    if (host !== null && renderMode !== undefined) {
      host.setRenderMode(renderMode);
    }
  }, [renderMode]);

  useEffect(() => {
    const host = hostRef.current;
    if (host !== null && reducedMotion !== undefined) {
      host.setReducedMotion(reducedMotion);
    }
  }, [reducedMotion]);

  useEffect(() => {
    const host = hostRef.current;
    if (host !== null && props.background !== undefined) {
      if (props.background === false) {
        host.setBackgroundOptions({
          showGrid: false,
          showParticles: false,
          showAstrolabe: false,
          animateParticles: false,
          pointerRepulsion: false,
        });
      } else {
        host.setBackgroundOptions(props.background);
      }
    }
  }, [props.background]);

  return (
    <div
      className={className}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        ...style,
      }}
      data-kveria-canvas-surface=""
      data-kveria-surface-id={surfaceId}
      data-testid={testId}
    >
      <canvas
        ref={canvasRef}
        style={SURFACE_CANVAS_STYLE}
        aria-label={ariaLabel}
        role={canvasRole}
        data-kveria-canvas=""
      />
      {children}
    </div>
  );
}
