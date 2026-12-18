import type { CanvasThemeMode } from "./theme.ts";

/** Snapshot/export format identifiers reserved by the contract. */
export type CanvasSnapshotFormat = "svg" | "png";

/** Scene subset required by snapshot adapters. */
export interface CanvasSnapshotScene {
  /** Current logical width in CSS pixels. */
  readonly width: number;
  /** Current logical height in CSS pixels. */
  readonly height: number;
  /** Optional scene render mode. */
  readonly renderMode?: "always" | "onDemand";
  /** Optional scene structure version for cache invalidation. */
  readonly structureVersion?: number;
  /** Optional built-in SVG serialization hook. */
  toSVG?(): string;
  /** Optional root accessor used for entity-count metadata. */
  getRoot?(): { readonly children: readonly unknown[] };
}

/** Options accepted by snapshot capture calls. */
export interface CanvasSnapshotOptions {
  /** Requested format. Defaults to `'svg'`. */
  readonly format?: CanvasSnapshotFormat;
  /** Override logical output width in CSS pixels. */
  readonly width?: number;
  /** Override logical output height in CSS pixels. */
  readonly height?: number;
  /** Effective device pixel ratio for snapshot metadata. */
  readonly dpr?: number;
  /** Active theme mode for snapshot metadata. */
  readonly themeMode?: CanvasThemeMode;
  /** Whether a future background-aware adapter should include the backdrop. */
  readonly includeBackground?: boolean;
}

/** Metadata attached to every captured snapshot. */
export interface CanvasSnapshotMetadata {
  /** Scene logical width at capture time. */
  readonly sceneWidth: number;
  /** Scene logical height at capture time. */
  readonly sceneHeight: number;
  /** Effective device pixel ratio. */
  readonly dpr: number;
  /** Scene render mode at capture time. */
  readonly renderMode: "always" | "onDemand";
  /** Scene structure version when exposed. */
  readonly structureVersion?: number;
  /** Number of root entities when exposed. */
  readonly entityCount?: number;
  /** Active theme mode when supplied. */
  readonly themeMode?: CanvasThemeMode;
  /** Whether the scene was ready for snapshot capture. */
  readonly ready: boolean;
}

/** Result of capturing a canvas snapshot. */
export interface CanvasSnapshotResult {
  /** Actual format produced. */
  readonly format: CanvasSnapshotFormat;
  /** MIME type for the serialized data. */
  readonly mimeType: string;
  /** Serialized snapshot payload (`string` for SVG, bytes for PNG). */
  readonly data: string | Uint8Array;
  /** Logical output width in CSS pixels. */
  readonly width: number;
  /** Logical output height in CSS pixels. */
  readonly height: number;
  /** Capture metadata. */
  readonly metadata: CanvasSnapshotMetadata;
}

/** Readiness probe result for a snapshot format. */
export interface CanvasSnapshotReadiness {
  /** Whether the requested snapshot can be produced now. */
  readonly ready: boolean;
  /** Requested format. */
  readonly format: CanvasSnapshotFormat;
  /** Scene logical width. */
  readonly width: number;
  /** Scene logical height. */
  readonly height: number;
  /** Human-readable reason when not ready. */
  readonly reason?: string;
}

/** Error codes raised by snapshot adapters and registries. */
export type CanvasSnapshotErrorCode =
  "NO_ADAPTER" | "UNSUPPORTED_FORMAT" | "NOT_READY" | "RENDER_FAILED";

/** Structured error raised by snapshot capture paths. */
export class CanvasSnapshotError extends Error {
  /** Machine-readable failure code. */
  public readonly code: CanvasSnapshotErrorCode;

  /**
   * Creates a snapshot error.
   *
   * @param code Machine-readable error code.
   * @param message Human-readable message.
   */
  constructor(code: CanvasSnapshotErrorCode, message: string) {
    super(message);
    this.name = "CanvasSnapshotError";
    this.code = code;
  }
}

/** Adapter contract for future SVG/PNG snapshot implementations. */
export interface CanvasSnapshotAdapter {
  /** Stable adapter identifier. */
  readonly id: string;
  /** Formats supported by this adapter. */
  readonly formats: readonly CanvasSnapshotFormat[];
  /** Probes readiness for a format without mutating scene state. */
  getReadiness(
    scene: CanvasSnapshotScene,
    options?: CanvasSnapshotOptions,
  ): CanvasSnapshotReadiness;
  /** Renders a snapshot result. */
  renderSnapshot(
    scene: CanvasSnapshotScene,
    options: CanvasSnapshotOptions,
  ): CanvasSnapshotResult;
}

/**
 * Collects snapshot metadata from a scene and optional overrides.
 *
 * @param scene Snapshot scene source.
 * @param options Capture options.
 * @param ready Readiness flag to record.
 * @returns Snapshot metadata.
 */
export function collectSnapshotMetadata(
  scene: CanvasSnapshotScene,
  options: CanvasSnapshotOptions = {},
  ready = true,
): CanvasSnapshotMetadata {
  const width = options.width ?? scene.width;
  const height = options.height ?? scene.height;
  const dpr =
    typeof options.dpr === "number" &&
    Number.isFinite(options.dpr) &&
    options.dpr > 0
      ? options.dpr
      : 1;
  const root = scene.getRoot?.();
  const entityCount =
    root !== undefined && Array.isArray(root.children)
      ? root.children.length
      : undefined;
  return {
    sceneWidth: width,
    sceneHeight: height,
    dpr,
    renderMode: scene.renderMode ?? "always",
    ...(scene.structureVersion !== undefined
      ? { structureVersion: scene.structureVersion }
      : {}),
    ...(entityCount !== undefined ? { entityCount } : {}),
    ...(options.themeMode !== undefined
      ? { themeMode: options.themeMode }
      : {}),
    ready,
  };
}

/**
 * Minimal SVG snapshot adapter using the scene's built-in `toSVG()` hook.
 *
 * This is the basic contract implementation only; full PNG/raster export
 * adapters are intentionally out of scope for the surface foundation.
 */
export class SvgSnapshotAdapter implements CanvasSnapshotAdapter {
  /** Adapter identifier. */
  public readonly id = "svg";
  /** Formats supported by this adapter. */
  public readonly formats: readonly CanvasSnapshotFormat[] = ["svg"];

  /** @inheritdoc */
  public getReadiness(
    scene: CanvasSnapshotScene,
    options: CanvasSnapshotOptions = {},
  ): CanvasSnapshotReadiness {
    const format = options.format ?? "svg";
    if (format !== "svg") {
      return {
        ready: false,
        format,
        width: scene.width,
        height: scene.height,
        reason: `SvgSnapshotAdapter does not support format "${format}"`,
      };
    }
    if (
      !Number.isFinite(scene.width) ||
      !Number.isFinite(scene.height) ||
      scene.width <= 0 ||
      scene.height <= 0
    ) {
      return {
        ready: false,
        format,
        width: scene.width,
        height: scene.height,
        reason: "Scene dimensions must be finite and positive before snapshot",
      };
    }
    if (typeof scene.toSVG !== "function") {
      return {
        ready: false,
        format,
        width: scene.width,
        height: scene.height,
        reason: "Scene does not expose toSVG()",
      };
    }
    return {
      ready: true,
      format,
      width: scene.width,
      height: scene.height,
    };
  }

  /** @inheritdoc */
  public renderSnapshot(
    scene: CanvasSnapshotScene,
    options: CanvasSnapshotOptions = {},
  ): CanvasSnapshotResult {
    const format = options.format ?? "svg";
    if (format !== "svg") {
      throw new CanvasSnapshotError(
        "UNSUPPORTED_FORMAT",
        `SvgSnapshotAdapter cannot render format "${format}"`,
      );
    }
    const readiness = this.getReadiness(scene, { ...options, format });
    if (!readiness.ready) {
      throw new CanvasSnapshotError(
        "NOT_READY",
        readiness.reason ?? "Scene is not ready for SVG snapshot",
      );
    }
    let data: string;
    try {
      const serialized = scene.toSVG?.();
      if (serialized === undefined) {
        throw new CanvasSnapshotError(
          "NOT_READY",
          "Scene does not expose toSVG()",
        );
      }
      data = serialized;
    } catch (error) {
      if (error instanceof CanvasSnapshotError) {
        throw error;
      }
      throw new CanvasSnapshotError(
        "RENDER_FAILED",
        error instanceof Error
          ? `SVG snapshot failed: ${error.message}`
          : "SVG snapshot failed",
      );
    }
    const width = options.width ?? scene.width;
    const height = options.height ?? scene.height;
    return {
      format: "svg",
      mimeType: "image/svg+xml",
      data,
      width,
      height,
      metadata: collectSnapshotMetadata(
        scene,
        { ...options, width, height },
        true,
      ),
    };
  }
}

/**
 * Registry of snapshot adapters with readiness checks and a default SVG
 * adapter.
 */
export class CanvasSnapshotRegistry {
  private readonly adapters = new Map<string, CanvasSnapshotAdapter>();

  /**
   * Creates a snapshot registry.
   *
   * @param options Whether to register the built-in SVG adapter. Defaults to `true`.
   */
  constructor(options: { readonly includeDefaultAdapters?: boolean } = {}) {
    if (options.includeDefaultAdapters !== false) {
      this.register(new SvgSnapshotAdapter());
    }
  }

  /**
   * Registers a snapshot adapter.
   *
   * @param adapter Snapshot adapter implementation.
   * @throws Error When the adapter id is duplicate or invalid.
   */
  register(adapter: CanvasSnapshotAdapter): void {
    if (adapter.id.trim().length === 0) {
      throw new Error(
        "CanvasSnapshotRegistry.register: adapter id must be non-empty",
      );
    }
    if (this.adapters.has(adapter.id)) {
      throw new Error(
        `CanvasSnapshotRegistry.register: duplicate adapter id "${adapter.id}"`,
      );
    }
    if (adapter.formats.length === 0) {
      throw new Error(
        `CanvasSnapshotRegistry.register: adapter "${adapter.id}" supports no formats`,
      );
    }
    this.adapters.set(adapter.id, adapter);
  }

  /**
   * Unregisters an adapter by id.
   *
   * @param id Adapter identifier.
   * @returns `true` when removed.
   */
  unregister(id: string): boolean {
    return this.adapters.delete(id);
  }

  /**
   * Returns an adapter by id.
   *
   * @param id Adapter identifier.
   * @returns Adapter or `undefined`.
   */
  get(id: string): CanvasSnapshotAdapter | undefined {
    return this.adapters.get(id);
  }

  /**
   * Lists registered adapters.
   *
   * @returns Registered adapter list.
   */
  list(): CanvasSnapshotAdapter[] {
    return [...this.adapters.values()];
  }

  /**
   * Finds the first adapter supporting a format.
   *
   * @param format Snapshot format.
   * @returns Adapter or `undefined`.
   */
  findAdapter(format: CanvasSnapshotFormat): CanvasSnapshotAdapter | undefined {
    for (const adapter of this.adapters.values()) {
      if (adapter.formats.includes(format)) {
        return adapter;
      }
    }
    return undefined;
  }

  /**
   * Probes snapshot readiness for a format without throwing.
   *
   * @param scene Snapshot scene source.
   * @param options Capture options.
   * @returns Readiness result.
   */
  getReadiness(
    scene: CanvasSnapshotScene,
    options: CanvasSnapshotOptions = {},
  ): CanvasSnapshotReadiness {
    const format = options.format ?? "svg";
    const adapter = this.findAdapter(format);
    if (adapter === undefined) {
      return {
        ready: false,
        format,
        width: scene.width,
        height: scene.height,
        reason: `No snapshot adapter registered for format "${format}"`,
      };
    }
    return adapter.getReadiness(scene, { ...options, format });
  }

  /**
   * Captures a snapshot using the first adapter that supports the format.
   *
   * @param scene Snapshot scene source.
   * @param options Capture options.
   * @returns Snapshot result.
   * @throws CanvasSnapshotError When no adapter exists, the scene is not ready
   *   or rendering fails.
   */
  capture(
    scene: CanvasSnapshotScene,
    options: CanvasSnapshotOptions = {},
  ): CanvasSnapshotResult {
    const format = options.format ?? "svg";
    const adapter = this.findAdapter(format);
    if (adapter === undefined) {
      throw new CanvasSnapshotError(
        "NO_ADAPTER",
        `No snapshot adapter registered for format "${format}"`,
      );
    }
    const readiness = adapter.getReadiness(scene, { ...options, format });
    if (!readiness.ready) {
      throw new CanvasSnapshotError(
        "NOT_READY",
        readiness.reason ?? "Scene is not ready for snapshot",
      );
    }
    try {
      return adapter.renderSnapshot(scene, { ...options, format });
    } catch (error) {
      if (error instanceof CanvasSnapshotError) {
        throw error;
      }
      throw new CanvasSnapshotError(
        "RENDER_FAILED",
        error instanceof Error
          ? `Snapshot failed: ${error.message}`
          : "Snapshot failed",
      );
    }
  }

  /**
   * Removes all registered adapters.
   */
  dispose(): void {
    this.adapters.clear();
  }
}
