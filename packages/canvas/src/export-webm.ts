/**
 * Deterministic Canvas WebM video export: a pure TypeScript EBML/WebM muxer
 * plus a frame-accurate Canvas2D + WebCodecs `VideoEncoder` renderer.
 *
 * All encoded chunks are copied out of encoder-owned buffers immediately and
 * all sizes, frames, durations and bitrates are bounded by export limits.
 */
import { CanvasDocumentError } from "./types.ts";
import type { CanvasBounds } from "./types.ts";
import type { CanvasExportAdapterContext } from "./export-types.ts";
import { CANVAS_EXPORT_LIMITS } from "./export-types.ts";
import {
  bytesToBase64,
  collectNodeExportIssues,
  computeCanvasExportSceneUnionBounds,
  pushUniqueWarning,
  resolveCanvasExportPalette,
  resolveExportBackground,
  tryBuildCanvasExportScene,
  type CanvasExportScene,
} from "./export-common.ts";
import {
  createCanvasExportRasterCanvas,
  drawCanvasExportScene,
  type CanvasExport2DContext,
  type CanvasExportRasterCanvas,
} from "./export-png.ts";
import { createCanvasFrameEvaluator } from "./canvas-actors.ts";

/** Supported WebM video codecs. */
export type WebMVideoCodec = "vp8" | "vp9";

/** One encoded video frame chunk passed to {@link muxWebM}. */
export interface WebMFrameChunk {
  /** Encoded frame payload bytes. */
  readonly data: Uint8Array;
  /** Presentation timestamp in microseconds. */
  readonly timestampUs: number;
  /** Optional frame duration in microseconds. */
  readonly durationUs?: number;
  /** Whether this frame is an encoder keyframe. */
  readonly keyframe: boolean;
}

/** Options accepted by the deterministic WebM muxer. */
export interface MuxWebMOptions {
  /** Coded video width in pixels. */
  readonly width: number;
  /** Coded video height in pixels. */
  readonly height: number;
  /** Video codec identifier (`VP8` or `VP9`). */
  readonly codec: WebMVideoCodec;
  /** Encoded chunks in any order; muxed deterministically by timestamp. */
  readonly chunks: readonly WebMFrameChunk[];
  /** Optional container duration in milliseconds for the Info element. */
  readonly durationMs?: number;
}

/** Minimal encoded chunk surface exposed by WebCodecs encoders. */
export interface CanvasEncodedVideoChunkLike {
  /** Chunk kind (`key` or `delta`). */
  readonly type: "key" | "delta";
  /** Presentation timestamp in microseconds. */
  readonly timestamp: number;
  /** Optional chunk duration in microseconds. */
  readonly duration?: number;
  /** Encoded payload length in bytes. */
  readonly byteLength: number;
  /** Copies encoded bytes into a caller-owned buffer. */
  copyTo(destination: Uint8Array): void;
}

/** Encoder configuration passed to Ada/WebCodecs-compatible encoders. */
export interface CanvasVideoEncoderConfigLike {
  /** WebCodecs codec string (`vp8` or `vp09.00.10.08`). */
  readonly codec: string;
  /** Coded width in pixels. */
  readonly width: number;
  /** Coded height in pixels. */
  readonly height: number;
  /** Target bitrate in bits per second. */
  readonly bitrate: number;
  /** Target frame rate in frames per second. */
  readonly framerate: number;
}

/** Callbacks passed when creating a video encoder. */
export interface CanvasVideoEncoderCallbacks {
  /** Receives each encoded frame chunk. */
  readonly output: (chunk: CanvasEncodedVideoChunkLike) => void;
  /** Receives fatal encoder errors. */
  readonly error: (error: Error) => void;
}

/** Minimal video encoder surface used by the WebM export adapter. */
export interface CanvasVideoEncoderLike {
  /** Configures the encoder for a video codec and dimensions. */
  configure(config: CanvasVideoEncoderConfigLike): void;
  /** Encodes one frame, optionally forcing a keyframe. */
  encode(frame: unknown, options?: { readonly keyFrame?: boolean }): void;
  /** Flushes all pending encoded output. */
  flush(): Promise<void>;
  /** Releases encoder resources. */
  close(): void;
}

/** Minimal video frame surface used by the WebM export adapter. */
export interface CanvasVideoFrameLike {
  /** Frame timestamp in microseconds. */
  readonly timestamp: number;
  /** Optional frame duration in microseconds. */
  readonly duration?: number;
  /** Releases frame resources. */
  close(): void;
}

/** Injectable WebCodecs/Canvas2D dependencies for deterministic video tests. */
export interface CanvasWebMEncoderDeps {
  /** Creates the raster canvas used to render each frame. */
  readonly createCanvas?: (
    width: number,
    height: number,
  ) => CanvasExportRasterCanvas;
  /** Wraps a rendered canvas into a WebCodecs `VideoFrame`-compatible object. */
  readonly createVideoFrame?: (
    canvas: CanvasExportRasterCanvas,
    init: { readonly timestamp: number; readonly duration?: number },
  ) => CanvasVideoFrameLike;
  /** Creates an encoder configured for VP8 or VP9. */
  readonly createEncoder?: (
    codec: WebMVideoCodec,
    callbacks: CanvasVideoEncoderCallbacks,
  ) => CanvasVideoEncoderLike;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) {
    length += part.byteLength;
  }
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function encodeElementId(id: number): Uint8Array {
  if (id <= 0xff) {
    return new Uint8Array([id]);
  }
  if (id <= 0xffff) {
    return new Uint8Array([(id >>> 8) & 0xff, id & 0xff]);
  }
  if (id <= 0xffffff) {
    return new Uint8Array([(id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff]);
  }
  return new Uint8Array([
    (id >>> 24) & 0xff,
    (id >>> 16) & 0xff,
    (id >>> 8) & 0xff,
    id & 0xff,
  ]);
}

function encodeElementSize(size: number): Uint8Array {
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      "WebM muxer received an invalid element size.",
    );
  }
  for (let width = 1; width <= 8; width += 1) {
    const max = 2 ** (7 * width) - 1;
    if (size < max) {
      const bytes = new Uint8Array(width);
      let remaining = size;
      for (let index = width - 1; index >= 0; index -= 1) {
        bytes[index] = remaining % 256;
        remaining = Math.floor(remaining / 256);
      }
      bytes[0] = (bytes[0] ?? 0) | (1 << (8 - width));
      return bytes;
    }
  }
  throw new CanvasDocumentError(
    "RASTER_UNAVAILABLE",
    "WebM element size exceeds the supported EBML VINT range.",
  );
}

function ebmlElement(
  id: number,
  payload: Uint8Array | readonly Uint8Array[],
): Uint8Array {
  const body = payload instanceof Uint8Array ? payload : concatBytes(payload);
  return concatBytes([
    encodeElementId(id),
    encodeElementSize(body.byteLength),
    body,
  ]);
}

function ebmlUint(id: number, value: number, fixedWidth?: number): Uint8Array {
  const safe = Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const bytes: number[] = [];
  let remaining = safe;
  do {
    bytes.unshift(remaining % 256);
    remaining = Math.floor(remaining / 256);
  } while (remaining > 0);
  if (fixedWidth !== undefined) {
    while (bytes.length < fixedWidth) {
      bytes.unshift(0);
    }
  }
  return ebmlElement(id, new Uint8Array(bytes));
}

function ebmlString(id: number, value: string): Uint8Array {
  return ebmlElement(id, new TextEncoder().encode(value));
}

function ebmlFloat64(id: number, value: number): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, value, false);
  return ebmlElement(id, bytes);
}

const EBML_HEADER_ID = 0x1a45dfa3;
const SEGMENT_ID = 0x18538067;
const INFO_ID = 0x1549a966;
const TRACKS_ID = 0x1654ae6b;
const TRACK_ENTRY_ID = 0xae;
const VIDEO_ID = 0xe0;
const CLUSTER_ID = 0x1f43b675;
const SIMPLE_BLOCK_ID = 0xa3;

/**
 * Muxes pre-encoded video frame chunks into a deterministic WebM byte stream
 * with valid EBML header, Info (timecode scale + duration), Tracks (video
 * codec/width/height) and Clusters/SimpleBlocks with signed relative
 * timecodes and keyframe flags.
 *
 * @param options Muxer inputs and track metadata.
 * @returns Complete WebM file bytes.
 */
export function muxWebM(options: MuxWebMOptions): Uint8Array {
  if (
    !Number.isFinite(options.width) ||
    !Number.isFinite(options.height) ||
    options.width <= 0 ||
    options.height <= 0
  ) {
    throw new CanvasDocumentError(
      "INVALID_DOCUMENT",
      "WebM muxer requires positive integer dimensions.",
    );
  }
  if (options.chunks.length === 0) {
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      "WebM muxer requires at least one encoded frame chunk.",
    );
  }
  const sortedChunks = options.chunks
    .map((chunk, index) => ({ chunk, index }))
    .sort(
      (left, right) =>
        left.chunk.timestampUs - right.chunk.timestampUs ||
        left.index - right.index,
    )
    .map((entry) => entry.chunk);
  const lastChunk = sortedChunks[sortedChunks.length - 1]!;
  const computedDurationMs =
    (lastChunk.timestampUs + (lastChunk.durationUs ?? 0)) / 1000;
  const durationMs =
    typeof options.durationMs === "number" &&
    Number.isFinite(options.durationMs) &&
    options.durationMs >= 0
      ? options.durationMs
      : computedDurationMs;

  const ebmlHeader = ebmlElement(EBML_HEADER_ID, [
    ebmlUint(0x4286, 1),
    ebmlUint(0x42f7, 1),
    ebmlUint(0x42f2, 4),
    ebmlUint(0x42f3, 8),
    ebmlString(0x4282, "webm"),
    ebmlUint(0x4287, 2),
    ebmlUint(0x4285, 2),
  ]);
  const info = ebmlElement(INFO_ID, [
    ebmlUint(0x2ad7b1, 1_000_000),
    ebmlString(0x4d80, "Kveria Canvas"),
    ebmlString(0x5741, "Kveria Canvas"),
    ebmlFloat64(0x4489, durationMs),
  ]);
  const trackEntry = ebmlElement(TRACK_ENTRY_ID, [
    ebmlUint(0xd7, 1),
    ebmlUint(0x73c5, 1),
    ebmlUint(0x83, 1),
    ebmlString(0x86, options.codec === "vp9" ? "V_VP9" : "V_VP8"),
    ebmlElement(VIDEO_ID, [
      ebmlUint(0xb0, Math.round(options.width)),
      ebmlUint(0xba, Math.round(options.height)),
    ]),
  ]);
  const tracks = ebmlElement(TRACKS_ID, [trackEntry]);

  const clusters: Uint8Array[] = [];
  let currentBlocks: Uint8Array[] = [];
  let clusterTimecodeMs = 0;
  let clusterOpen = false;
  const flushCluster = (): void => {
    if (!clusterOpen || currentBlocks.length === 0) {
      return;
    }
    const payload = [ebmlUint(0xe7, clusterTimecodeMs, 4), ...currentBlocks];
    clusters.push(ebmlElement(CLUSTER_ID, payload));
    currentBlocks = [];
    clusterOpen = false;
  };
  for (const chunk of sortedChunks) {
    if (chunk.data.byteLength === 0) {
      continue;
    }
    const timecodeMs = Math.max(0, Math.round(chunk.timestampUs / 1000));
    const relative = timecodeMs - clusterTimecodeMs;
    if (
      !clusterOpen ||
      currentBlocks.length === 0 ||
      relative > 30_000 ||
      relative < 0 ||
      (chunk.keyframe && currentBlocks.length > 0)
    ) {
      flushCluster();
      clusterTimecodeMs = timecodeMs;
      clusterOpen = true;
      currentBlocks = [];
    }
    const blockRelative = timecodeMs - clusterTimecodeMs;
    const block = new Uint8Array(4 + chunk.data.byteLength);
    block[0] = 0x81;
    new DataView(block.buffer, block.byteOffset, block.byteLength).setInt16(
      1,
      blockRelative,
      false,
    );
    block[3] = chunk.keyframe ? 0x80 : 0x00;
    block.set(chunk.data, 4);
    currentBlocks.push(ebmlElement(SIMPLE_BLOCK_ID, block));
  }
  flushCluster();
  if (clusters.length === 0) {
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      "WebM muxer received only empty frame chunks.",
    );
  }
  const segment = ebmlElement(SEGMENT_ID, [info, tracks, ...clusters]);
  return concatBytes([ebmlHeader, segment]);
}

/**
 * Computes a bounded deterministic encoder bitrate from frame dimensions and
 * frame rate.
 *
 * @param width Coded width in pixels.
 * @param height Coded height in pixels.
 * @param frameRate Frames per second.
 * @returns Clamped bitrate in bits per second.
 */
export function resolveCanvasVideoBitrate(
  width: number,
  height: number,
  frameRate: number,
): number {
  const pixels = Math.max(1, width) * Math.max(1, height);
  const fps = Number.isFinite(frameRate) ? Math.max(1, frameRate) : 30;
  const estimate = Math.round(pixels * fps * 0.15);
  return Math.min(
    CANVAS_EXPORT_LIMITS.maxVideoBitrateBps,
    Math.max(CANVAS_EXPORT_LIMITS.minVideoBitrateBps, estimate),
  );
}

interface MutableEncoderCallbacksState {
  chunks: WebMFrameChunk[];
  totalBytes: number;
  error: Error | null;
  limitExceeded: boolean;
}

function defaultCreateVideoFrame(
  canvas: CanvasExportRasterCanvas,
  init: { readonly timestamp: number; readonly duration?: number },
): CanvasVideoFrameLike {
  const ctor = (
    globalThis as unknown as {
      readonly VideoFrame?: new (
        source: unknown,
        init: { readonly timestamp: number; readonly duration?: number },
      ) => CanvasVideoFrameLike;
    }
  ).VideoFrame;
  if (typeof ctor !== "function") {
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      "WebM video export requires WebCodecs VideoFrame support.",
    );
  }
  return new ctor(canvas, init);
}

function defaultCreateEncoder(
  callbacks: CanvasVideoEncoderCallbacks,
): CanvasVideoEncoderLike {
  const ctor = (
    globalThis as unknown as {
      readonly VideoEncoder?: new (init: {
        readonly output: (chunk: unknown) => void;
        readonly error: (error: Error) => void;
      }) => {
        configure(config: CanvasVideoEncoderConfigLike): void;
        encode(frame: unknown, options?: { readonly keyFrame?: boolean }): void;
        flush(): Promise<void>;
        close(): void;
      };
    }
  ).VideoEncoder;
  if (typeof ctor !== "function") {
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      "WebM video export requires WebCodecs VideoEncoder support.",
    );
  }
  const raw = new ctor({
    output: (chunk) => callbacks.output(chunk as CanvasEncodedVideoChunkLike),
    error: (error) => callbacks.error(error),
  });
  return {
    configure: (config) => raw.configure(config),
    encode: (frame, options) =>
      raw.encode(frame, options !== undefined ? { ...options } : undefined),
    flush: () => raw.flush(),
    close: () => raw.close(),
  };
}

function emptySceneForBounds(bounds: CanvasBounds): CanvasExportScene {
  return {
    bounds,
    width: Math.max(1, bounds.width),
    height: Math.max(1, bounds.height),
    padding: CANVAS_EXPORT_LIMITS.paddingPx,
    nodes: [],
    strokes: [],
    layerById: new Map(),
    layerOrder: new Map(),
  };
}

/**
 * Renders a scoped Canvas document to a deterministic, bounded WebM video
 * using Canvas2D frame drawing, WebCodecs `VideoEncoder` (VP8 preferred, VP9
 * fallback) and the pure TypeScript {@link muxWebM} muxer. Output is returned
 * as base64 with byte metadata. Missing Canvas2D or WebCodecs APIs fail closed
 * with a structured `RASTER_UNAVAILABLE` error.
 *
 * @param context Export adapter context.
 * @param deps Optional injected canvas/frame/encoder factories for tests.
 * @returns Base64-encoded WebM payload and byte metadata.
 */
export async function serializeCanvasVideoExport(
  context: CanvasExportAdapterContext,
  deps: CanvasWebMEncoderDeps = {},
): Promise<{ readonly content: string; readonly byteLength: number }> {
  const { options } = context;
  const palette = resolveCanvasExportPalette(options.theme);
  const issues = collectNodeExportIssues(context, "png");
  if (issues.length > 0) {
    pushUniqueWarning(
      context.warnings,
      "Unsupported or unknown node renderers are rasterized as labeled WebM placeholders.",
    );
  }
  const frameRate = options.frameRate;
  const requestedDurationMs = options.durationMs;
  if (requestedDurationMs <= 0) {
    pushUniqueWarning(
      context.warnings,
      "WebM video export requires a timeline or explicit duration; rendered a single frame.",
    );
  }
  const requestedFrames =
    requestedDurationMs <= 0
      ? 1
      : Math.max(1, Math.ceil((requestedDurationMs * frameRate) / 1000 - 1e-9));
  if (requestedFrames > CANVAS_EXPORT_LIMITS.maxVideoFrames) {
    throw new CanvasDocumentError(
      "EXPORT_TOO_LARGE",
      `WebM video export requires ${requestedFrames} frames, exceeding the ${CANVAS_EXPORT_LIMITS.maxVideoFrames}-frame limit.`,
    );
  }
  const frameContexts: CanvasExportAdapterContext[] = [];
  const scenes: CanvasExportScene[] = [];
  const frameTimes: number[] = [];
  const evaluator = createCanvasFrameEvaluator(context.document);
  try {
    for (let index = 0; index < requestedFrames; index += 1) {
      const timeMs =
        requestedDurationMs <= 0 ? options.timeMs : (index * 1000) / frameRate;
      const derived = evaluator.evaluate(timeMs);
      for (const warning of derived.warnings) {
        pushUniqueWarning(context.warnings, warning);
      }
      for (const error of derived.generatorErrors) {
        pushUniqueWarning(
          context.warnings,
          `Generator "${error.nodeId}" failed: ${error.code}: ${error.message}`,
        );
      }
      const frameContext: CanvasExportAdapterContext = {
        ...context,
        document: derived.document,
      };
      const scene = tryBuildCanvasExportScene(frameContext, {
        allowEmpty: true,
      });
      frameContexts.push(frameContext);
      scenes.push(
        scene ??
          emptySceneForBounds({
            minX: 0,
            minY: 0,
            maxX: 0,
            maxY: 0,
            width: 0,
            height: 0,
          }),
      );
      frameTimes.push(timeMs);
    }
  } finally {
    evaluator.dispose();
  }
  const unionBounds = computeCanvasExportSceneUnionBounds(scenes);
  if (unionBounds === null) {
    throw new CanvasDocumentError(
      "EMPTY_CANVAS",
      "Canvas has no visible content to render.",
    );
  }
  const padding = CANVAS_EXPORT_LIMITS.paddingPx;
  const logicalWidth = Math.ceil(unionBounds.width + padding * 2);
  const logicalHeight = Math.ceil(unionBounds.height + padding * 2);
  const pixelWidth = Math.ceil(logicalWidth * options.scale);
  const pixelHeight = Math.ceil(logicalHeight * options.scale);
  if (
    pixelWidth > CANVAS_EXPORT_LIMITS.maxRasterDimension ||
    pixelHeight > CANVAS_EXPORT_LIMITS.maxRasterDimension ||
    pixelWidth * pixelHeight > CANVAS_EXPORT_LIMITS.maxRasterPixels
  ) {
    throw new CanvasDocumentError(
      "EXPORT_TOO_LARGE",
      `WebM dimensions ${pixelWidth}x${pixelHeight} exceed the raster limits (${CANVAS_EXPORT_LIMITS.maxRasterDimension}px, ${CANVAS_EXPORT_LIMITS.maxRasterPixels} pixels).`,
    );
  }
  const background = resolveExportBackground(options.background, palette);
  const createCanvas =
    deps.createCanvas ??
    ((width: number, height: number) =>
      createCanvasExportRasterCanvas(width, height));
  const createVideoFrame = deps.createVideoFrame ?? defaultCreateVideoFrame;
  const createEncoderBase =
    deps.createEncoder ??
    ((_codec: WebMVideoCodec, callbacks: CanvasVideoEncoderCallbacks) =>
      defaultCreateEncoder(callbacks));
  const canvas = createCanvas(pixelWidth, pixelHeight);
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const ctx: CanvasExport2DContext | null = canvas.getContext("2d");
  if (ctx === null) {
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      "Canvas2D context is unavailable for WebM export.",
    );
  }
  const state: MutableEncoderCallbacksState = {
    chunks: [],
    totalBytes: 0,
    error: null,
    limitExceeded: false,
  };
  const callbacks: CanvasVideoEncoderCallbacks = {
    output: (chunk) => {
      try {
        if (chunk.byteLength <= 0) {
          return;
        }
        if (
          state.totalBytes + chunk.byteLength >
          CANVAS_EXPORT_LIMITS.maxVideoBytes
        ) {
          state.limitExceeded = true;
          return;
        }
        const copy = new Uint8Array(chunk.byteLength);
        chunk.copyTo(copy);
        state.totalBytes += copy.byteLength;
        state.chunks.push({
          data: copy,
          timestampUs: chunk.timestamp,
          ...(chunk.duration !== undefined
            ? { durationUs: chunk.duration }
            : {}),
          keyframe: chunk.type === "key",
        });
      } catch (error: unknown) {
        state.error = error instanceof Error ? error : new Error(String(error));
      }
    },
    error: (error) => {
      state.error = error;
    },
  };
  const bitrate = resolveCanvasVideoBitrate(pixelWidth, pixelHeight, frameRate);
  let encoder: CanvasVideoEncoderLike | null = null;
  let codecUsed: WebMVideoCodec = "vp8";
  let lastCodecError: unknown = null;
  for (const codec of ["vp8", "vp9"] as const) {
    let candidate: CanvasVideoEncoderLike | null = null;
    try {
      candidate = createEncoderBase(codec, callbacks);
      candidate.configure({
        codec: codec === "vp8" ? "vp8" : "vp09.00.10.08",
        width: pixelWidth,
        height: pixelHeight,
        bitrate,
        framerate: frameRate,
      });
      encoder = candidate;
      codecUsed = codec;
      break;
    } catch (error: unknown) {
      lastCodecError = error;
      try {
        candidate?.close();
      } catch {
        // Ignore close errors for an unconfigured candidate.
      }
    }
  }
  if (encoder === null) {
    if (lastCodecError instanceof CanvasDocumentError) {
      throw lastCodecError;
    }
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      "WebCodecs VideoEncoder is unavailable or does not support VP8/VP9 WebM export.",
    );
  }
  const frameDurationUs = Math.max(1, Math.round(1_000_000 / frameRate));
  try {
    for (let index = 0; index < requestedFrames; index += 1) {
      const frameContext = frameContexts[index];
      const scene = scenes[index];
      if (frameContext === undefined || scene === undefined) {
        continue;
      }
      const drawScene: CanvasExportScene = {
        ...scene,
        bounds: unionBounds,
        width: logicalWidth,
        height: logicalHeight,
        padding,
      };
      drawCanvasExportScene(
        ctx,
        drawScene,
        frameContext,
        background,
        options.scale,
      );
      const timestamp =
        requestedDurationMs <= 0
          ? 0
          : Math.round((index * 1_000_000) / frameRate);
      const frame = createVideoFrame(canvas, {
        timestamp,
        duration: frameDurationUs,
      });
      try {
        encoder.encode(frame, {
          keyFrame:
            index % CANVAS_EXPORT_LIMITS.videoKeyframeIntervalFrames === 0,
        });
      } finally {
        frame.close();
      }
      if (state.limitExceeded) {
        throw new CanvasDocumentError(
          "EXPORT_TOO_LARGE",
          `WebM export exceeds the ${CANVAS_EXPORT_LIMITS.maxVideoBytes}-byte limit.`,
        );
      }
      if (state.error !== null) {
        throw new CanvasDocumentError(
          "RASTER_UNAVAILABLE",
          `WebM video encoding failed: ${state.error.message}`,
        );
      }
    }
    try {
      await encoder.flush();
    } catch (error: unknown) {
      if (error instanceof CanvasDocumentError) {
        throw error;
      }
      throw new CanvasDocumentError(
        "RASTER_UNAVAILABLE",
        `WebM video encoder flush failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } finally {
    try {
      encoder.close();
    } catch {
      // Ignore encoder close errors during teardown.
    }
  }
  if (state.limitExceeded) {
    throw new CanvasDocumentError(
      "EXPORT_TOO_LARGE",
      `WebM export exceeds the ${CANVAS_EXPORT_LIMITS.maxVideoBytes}-byte limit.`,
    );
  }
  if (state.error !== null) {
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      `WebM video encoding failed: ${state.error.message}`,
    );
  }
  if (state.chunks.length === 0) {
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      "WebM video encoder produced no encoded frames.",
    );
  }
  const bytes = muxWebM({
    width: pixelWidth,
    height: pixelHeight,
    codec: codecUsed,
    chunks: state.chunks,
    durationMs:
      requestedDurationMs > 0
        ? requestedDurationMs
        : (requestedFrames * 1000) / frameRate,
  });
  if (bytes.byteLength > CANVAS_EXPORT_LIMITS.maxVideoBytes) {
    throw new CanvasDocumentError(
      "EXPORT_TOO_LARGE",
      `WebM export exceeds the ${CANVAS_EXPORT_LIMITS.maxVideoBytes}-byte limit.`,
    );
  }
  const content = bytesToBase64(bytes);
  return { content, byteLength: bytes.byteLength };
}
