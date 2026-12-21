import { describe, expect, test } from "bun:test";
import {
  CANVAS_EXPORT_FORMATS,
  CANVAS_EXPORT_LIMITS,
  CANVAS_PLANNED_EXPORT_FORMATS,
  CanvasDocumentError,
  createCanvasEdge,
  createCanvasNode,
  createCanvasStroke,
  createCanvasTimeline,
  createDefaultCanvasExportAdapterRegistry,
  createEmptyCanvasDocument,
  exportCanvasDocument,
  exportCanvasDocumentSync,
  getDefaultCanvasNodeRegistry,
  muxWebM,
  normalizeCanvasExportOptions,
  serializeCanvasVideoExport,
  validateCanvasDocument,
  type CanvasDocument,
  type CanvasExportAdapterContext,
  type CanvasExportRasterCanvas,
  type CanvasVideoEncoderCallbacks,
  type CanvasVideoEncoderLike,
  type CanvasWebMEncoderDeps,
} from "../../packages/canvas/src/core.ts";

function makeBaseDocument(
  overrides: Partial<CanvasDocument> = {},
): CanvasDocument {
  const base = createEmptyCanvasDocument({ id: "motion-export-doc" });
  const result = validateCanvasDocument({
    ...base,
    title: "Motion Export",
    nodes: [
      createCanvasNode("note", {
        id: "node-1",
        layerId: "layer-default",
        position: { x: 20, y: 30 },
        width: 180,
        height: 100,
        title: "Animated Node",
        text: "Hello motion",
        style: { opacity: 1, fill: "#ffffff" },
      }),
      createCanvasNode("note", {
        id: "node-2",
        layerId: "layer-hidden",
        position: { x: 280, y: 30 },
        width: 140,
        height: 90,
        title: "Layer Node",
        text: "Layer content",
      }),
    ],
    edges: [
      createCanvasEdge("node-1", "node-2", {
        id: "edge-1",
        layerId: "layer-default",
        type: "straight",
        style: { opacity: 1, stroke: "#334155", strokeWidth: 2 },
      }),
    ],
    strokes: [
      createCanvasStroke(
        [
          [20, 170],
          [120, 190],
          [220, 170],
        ],
        {
          id: "stroke-1",
          layerId: "layer-default",
          width: 4,
          opacity: 1,
          color: "#2563eb",
        },
      ),
    ],
    layers: [
      ...base.layers,
      {
        id: "layer-hidden",
        name: "Extra",
        order: 3,
        visible: true,
        locked: false,
        opacity: 1,
      },
    ],
    ...overrides,
  });
  if (!result.valid || result.document === null) {
    throw new Error(result.errors.join("\n"));
  }
  return result.document;
}

function makeAnimatedDocument(
  loop: boolean,
  overrides: Partial<CanvasDocument> = {},
): CanvasDocument {
  const base = makeBaseDocument(overrides);
  const timeline = createCanvasTimeline({
    fps: 10,
    durationMs: 500,
    loop,
    tracks: [
      {
        id: "track-rotation",
        target: { kind: "node", id: "node-1" },
        property: "rotation",
        keyframes: [
          { id: "kf-rot-0", timeMs: 0, value: 0 },
          { id: "kf-rot-1", timeMs: 500, value: 90 },
        ],
      },
      {
        id: "track-scale",
        target: { kind: "node", id: "node-1" },
        property: "scale",
        keyframes: [
          { id: "kf-scale-0", timeMs: 0, value: 1 },
          { id: "kf-scale-1", timeMs: 500, value: 2 },
        ],
      },
      {
        id: "track-opacity",
        target: { kind: "node", id: "node-1" },
        property: "opacity",
        keyframes: [
          { id: "kf-op-0", timeMs: 0, value: 1 },
          { id: "kf-op-1", timeMs: 500, value: 0.5 },
        ],
      },
      {
        id: "track-edge",
        target: { kind: "edge", id: "edge-1" },
        property: "drawProgress",
        keyframes: [
          { id: "kf-edge-0", timeMs: 0, value: 0 },
          { id: "kf-edge-1", timeMs: 500, value: 1 },
        ],
      },
      {
        id: "track-edge-width",
        target: { kind: "edge", id: "edge-1" },
        property: "strokeWidth",
        keyframes: [
          { id: "kf-ew-0", timeMs: 0, value: 2 },
          { id: "kf-ew-1", timeMs: 500, value: 4 },
        ],
      },
      {
        id: "track-stroke",
        target: { kind: "stroke", id: "stroke-1" },
        property: "drawProgress",
        keyframes: [
          { id: "kf-stroke-0", timeMs: 0, value: 0 },
          { id: "kf-stroke-1", timeMs: 500, value: 1 },
        ],
      },
      {
        id: "track-layer-opacity",
        target: { kind: "layer", id: "layer-default" },
        property: "opacity",
        keyframes: [
          { id: "kf-layer-0", timeMs: 0, value: 1 },
          { id: "kf-layer-1", timeMs: 500, value: 0.5 },
        ],
      },
      {
        id: "track-layer-visible",
        target: { kind: "layer", id: "layer-hidden" },
        property: "visible",
        keyframes: [
          { id: "kf-lv-0", timeMs: 0, value: true },
          { id: "kf-lv-1", timeMs: 500, value: false },
        ],
      },
    ],
  });
  const validated = validateCanvasDocument({ ...base, timeline });
  if (!validated.valid || validated.document === null) {
    throw new Error(validated.errors.join("\n"));
  }
  return validated.document;
}

class RecordingContext {
  globalAlpha = 1;
  fillStyle = "";
  strokeStyle = "";
  lineWidth = 1;
  font = "";
  textAlign: "left" | "center" | "right" = "left";
  textBaseline: "top" | "middle" | "bottom" | "alphabetic" = "alphabetic";
  readonly calls: string[] = [];
  lineTos = 0;
  rotates: number[] = [];
  scales: Array<readonly [number, number]> = [];

  setTransform(): void {}
  translate(): void {}
  rotate(angle: number): void {
    this.rotates.push(angle);
  }
  scale(x: number, y: number): void {
    this.scales.push([x, y]);
  }
  clearRect(): void {}
  fillRect(): void {}
  beginPath(): void {}
  closePath(): void {}
  moveTo(): void {}
  lineTo(): void {
    this.lineTos += 1;
  }
  quadraticCurveTo(): void {}
  bezierCurveTo(): void {}
  stroke(): void {
    this.calls.push(
      `stroke:${this.strokeStyle}:${this.lineWidth}:${this.globalAlpha.toFixed(2)}`,
    );
  }
  fill(): void {
    this.calls.push(`fill:${this.fillStyle}:${this.globalAlpha.toFixed(2)}`);
  }
  save(): void {}
  restore(): void {}
  fillText(text: string): void {
    this.calls.push(`text:${text}`);
  }
}

class RecordingCanvas implements CanvasExportRasterCanvas {
  width: number;
  height: number;
  readonly ctx = new RecordingContext();
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  getContext(): RecordingContext {
    return this.ctx;
  }
  async convertToBlob(): Promise<Blob> {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    bytes.set([0, 0, 0, 13], 8);
    bytes.set([0x49, 0x48, 0x44, 0x52], 12);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, this.width, false);
    view.setUint32(20, this.height, false);
    return new Blob([bytes.buffer as ArrayBuffer], { type: "image/png" });
  }
}

interface EbmlTestNode {
  readonly id: number;
  readonly data: Uint8Array;
  readonly children: readonly EbmlTestNode[];
}

const EBML_CONTAINER_IDS = new Set<number>([
  0x1a45dfa3, 0x18538067, 0x1549a966, 0x1654ae6b, 0xae, 0xe0, 0x1f43b675,
]);

function parseEbmlNodes(
  bytes: Uint8Array,
  start = 0,
  end = bytes.byteLength,
): EbmlTestNode[] {
  const out: EbmlTestNode[] = [];
  let offset = start;
  while (offset < end) {
    let idLength = 1;
    const firstIdByte = bytes[offset] ?? 0;
    if ((firstIdByte & 0x80) === 0) {
      idLength = 2;
      if ((firstIdByte & 0x40) === 0) {
        idLength = 3;
        if ((firstIdByte & 0x20) === 0) {
          idLength = 4;
        }
      }
    }
    let id = 0;
    for (let index = 0; index < idLength; index += 1) {
      id = id * 256 + (bytes[offset + index] ?? 0);
    }
    offset += idLength;
    const firstSizeByte = bytes[offset] ?? 0;
    let sizeLength = 1;
    let marker = 0x80;
    while ((firstSizeByte & marker) === 0) {
      sizeLength += 1;
      marker >>= 1;
    }
    let size = firstSizeByte & (marker - 1);
    for (let index = 1; index < sizeLength; index += 1) {
      size = size * 256 + (bytes[offset + index] ?? 0);
    }
    offset += sizeLength;
    const dataEnd = offset + size;
    const data = bytes.subarray(offset, dataEnd);
    const children = EBML_CONTAINER_IDS.has(id)
      ? parseEbmlNodes(bytes, offset, dataEnd)
      : [];
    out.push({ id, data, children });
    offset = dataEnd;
  }
  return out;
}

function findEbml(
  nodes: readonly EbmlTestNode[],
  id: number,
): EbmlTestNode | undefined {
  for (const node of nodes) {
    if (node.id === id) {
      return node;
    }
    const nested = findEbml(node.children, id);
    if (nested !== undefined) {
      return nested;
    }
  }
  return undefined;
}

function findAllEbml(
  nodes: readonly EbmlTestNode[],
  id: number,
  out: EbmlTestNode[] = [],
): EbmlTestNode[] {
  for (const node of nodes) {
    if (node.id === id) {
      out.push(node);
    }
    findAllEbml(node.children, id, out);
  }
  return out;
}

function readUint(data: Uint8Array): number {
  let value = 0;
  for (const byte of data) {
    value = value * 256 + byte;
  }
  return value;
}

function readString(data: Uint8Array): string {
  return new TextDecoder().decode(data);
}

function makeVideoContext(
  document: CanvasDocument,
  request: { readonly frameRate?: number; readonly durationMs?: number },
): CanvasExportAdapterContext {
  const options = normalizeCanvasExportOptions(
    { format: "video", ...request },
    document,
  );
  return {
    document,
    sourceDocument: document,
    options,
    registry: getDefaultCanvasNodeRegistry(),
    warnings: [],
    unsupportedNodes: [],
    skippedNodes: [],
  };
}

interface FakeVideoDepsResult {
  readonly deps: CanvasWebMEncoderDeps;
  readonly frameTimestamps: number[];
  readonly encodeCalls: Array<{
    readonly keyFrame: boolean;
    readonly timestamp: number;
  }>;
  readonly configs: Array<{
    readonly codec: string;
    readonly width: number;
    readonly height: number;
    readonly bitrate: number;
    readonly framerate: number;
  }>;
  readonly codecs: string[];
  readonly closedFrames: number;
  readonly closedEncoders: number;
}

function makeFakeVideoDeps(
  options: {
    readonly fallbackToVp9?: boolean;
    readonly oversizedChunk?: boolean;
    readonly reusableBuffer?: Uint8Array;
  } = {},
): FakeVideoDepsResult {
  const frameTimestamps: number[] = [];
  const encodeCalls: Array<{
    readonly keyFrame: boolean;
    readonly timestamp: number;
  }> = [];
  const configs: FakeVideoDepsResult["configs"] = [];
  const codecs: string[] = [];
  let closedFrames = 0;
  let closedEncoders = 0;
  const deps: CanvasWebMEncoderDeps = {
    createCanvas: (width, height) => new RecordingCanvas(width, height),
    createVideoFrame: (_canvas, init) => {
      frameTimestamps.push(init.timestamp);
      return {
        timestamp: init.timestamp,
        ...(init.duration !== undefined ? { duration: init.duration } : {}),
        close: () => {
          closedFrames += 1;
        },
      };
    },
    createEncoder: (codec, callbacks: CanvasVideoEncoderCallbacks) => {
      codecs.push(codec);
      if (options.fallbackToVp9 === true && codec === "vp8") {
        throw new Error("VP8 unsupported");
      }
      let frameIndex = 0;
      const encoder: CanvasVideoEncoderLike = {
        configure: (config) => {
          configs.push({ ...config });
        },
        encode: (frame, encodeOptions) => {
          const keyFrame = encodeOptions?.keyFrame === true;
          const timestamp = (frame as { readonly timestamp: number }).timestamp;
          encodeCalls.push({ keyFrame, timestamp });
          if (options.oversizedChunk === true) {
            callbacks.output({
              type: keyFrame ? "key" : "delta",
              timestamp,
              byteLength: CANVAS_EXPORT_LIMITS.maxVideoBytes + 1,
              copyTo: () => {},
            });
            frameIndex += 1;
            return;
          }
          const reusable = options.reusableBuffer ?? new Uint8Array(2);
          reusable[0] = 0xaa;
          reusable[1] = frameIndex % 256;
          const payloadLength = 2;
          callbacks.output({
            type: keyFrame ? "key" : "delta",
            timestamp,
            ...(codec === "vp8" ? { duration: 33333 } : {}),
            byteLength: payloadLength,
            copyTo: (destination) => {
              destination.set(reusable.subarray(0, payloadLength));
            },
          });
          // Mutate the encoder-owned buffer after output to prove chunks are copied.
          reusable.fill(0xff);
          frameIndex += 1;
        },
        flush: async () => {},
        close: () => {
          closedEncoders += 1;
        },
      };
      return encoder;
    },
  };
  return {
    deps,
    frameTimestamps,
    encodeCalls,
    configs,
    codecs,
    get closedFrames() {
      return closedFrames;
    },
    get closedEncoders() {
      return closedEncoders;
    },
  };
}

describe("Canvas motion export formats and options", () => {
  test("exposes all built-in export formats as implemented and retires planned formats", async () => {
    expect(CANVAS_EXPORT_FORMATS).toContain("animated-svg");
    expect(CANVAS_EXPORT_FORMATS).toContain("video");
    expect(CANVAS_EXPORT_FORMATS).toContain("pdf");
    expect(CANVAS_EXPORT_FORMATS).toContain("html");
    expect(CANVAS_EXPORT_FORMATS).toContain("excalidraw");
    expect(CANVAS_EXPORT_FORMATS).toContain("drawio");
    expect(CANVAS_PLANNED_EXPORT_FORMATS).toEqual([]);
    const registry = createDefaultCanvasExportAdapterRegistry();
    expect(registry.get("animated-svg")).toMatchObject({
      extension: ".svg",
      mimeType: "image/svg+xml",
      implemented: true,
    });
    expect(registry.get("video")).toMatchObject({
      extension: ".webm",
      mimeType: "video/webm",
      implemented: true,
    });
    for (const format of ["pdf", "html", "excalidraw", "drawio"] as const) {
      expect(registry.get(format)?.implemented).toBe(true);
    }
    for (const format of CANVAS_PLANNED_EXPORT_FORMATS) {
      expect(registry.get(format)?.implemented).toBe(false);
    }
    const doc = makeBaseDocument();
    expect(
      exportCanvasDocumentSync(doc, { format: "animated-svg" }).extension,
    ).toBe(".svg");
    await expect(
      exportCanvasDocument(doc, { format: "video" }),
    ).rejects.toMatchObject({ code: "RASTER_UNAVAILABLE" });
  });

  test("normalizes motion options from timeline defaults and clamps limits", () => {
    const doc = makeAnimatedDocument(true);
    const defaults = normalizeCanvasExportOptions({ format: "svg" }, doc);
    expect(defaults.timeMs).toBe(0);
    expect(defaults.frameRate).toBe(10);
    expect(defaults.durationMs).toBe(500);
    const clamped = normalizeCanvasExportOptions(
      { format: "video", frameRate: 999, durationMs: 999_999, timeMs: -5 },
      doc,
    );
    expect(clamped.frameRate).toBe(CANVAS_EXPORT_LIMITS.maxVideoFps);
    expect(clamped.durationMs).toBe(CANVAS_EXPORT_LIMITS.maxVideoDurationMs);
    expect(clamped.timeMs).toBe(0);
    const low = normalizeCanvasExportOptions(
      { format: "animated-svg", frameRate: 0 },
      doc,
    );
    expect(low.frameRate).toBe(CANVAS_EXPORT_LIMITS.minMotionFps);
    const noTimeline = normalizeCanvasExportOptions(
      { format: "animated-svg" },
      makeBaseDocument(),
    );
    expect(noTimeline.frameRate).toBe(CANVAS_EXPORT_LIMITS.defaultMotionFps);
    expect(noTimeline.durationMs).toBe(0);
  });

  test("renders motion-aware SVG at timeMs including transforms, edge/stroke draw progress and layer state", async () => {
    const doc = makeAnimatedDocument(true);
    const early = await exportCanvasDocument(doc, {
      format: "svg",
      timeMs: 0,
    });
    const mid = await exportCanvasDocument(doc, {
      format: "svg",
      timeMs: 250,
    });
    const late = await exportCanvasDocument(doc, {
      format: "svg",
      timeMs: 500,
    });
    expect(early.content).not.toBe(mid.content);
    expect(mid.content).toContain("rotate(45 ");
    expect(mid.content).toContain("scale(1.5)");
    expect(mid.content).toContain('data-draw-progress="0.5"');
    expect(mid.content).toContain('stroke-dasharray="0.5 1"');
    expect(mid.content).toContain('pathLength="1"');
    expect(mid.content).toContain('data-stroke-id="stroke-1"');
    // Node + layer opacity combine at midpoint: 0.75 * 0.75 = 0.5625.
    expect(mid.content).toContain('opacity="0.56"');
    // Hidden layer at the end frame removes node-2, while node-1 remains.
    expect(late.content).toContain('data-node-id="node-1"');
    expect(late.content).not.toContain('data-node-id="node-2"');
    expect(late.content).not.toContain('data-edge-id="edge-1"');
    expect(late.content).toContain('data-stroke-id="stroke-1"');
    expect(late.content).toContain('fill-opacity="0.5"');
    expect(early.content).not.toContain('data-stroke-id="stroke-1"');
    expect(early.content).not.toContain("rotate(45 ");
  });

  test("renders motion-aware PNG frames with transforms, opacity and partial edges/strokes", async () => {
    const originalOffscreen = (
      globalThis as unknown as { OffscreenCanvas?: unknown }
    ).OffscreenCanvas;
    const canvases: RecordingCanvas[] = [];
    class FakeOffscreenCanvas extends RecordingCanvas {
      constructor(width: number, height: number) {
        super(width, height);
        canvases.push(this);
      }
    }
    (globalThis as unknown as { OffscreenCanvas?: unknown }).OffscreenCanvas =
      FakeOffscreenCanvas;
    try {
      const doc = makeAnimatedDocument(true);
      const early = await exportCanvasDocument(doc, {
        format: "png",
        timeMs: 0,
      });
      const mid = await exportCanvasDocument(doc, {
        format: "png",
        timeMs: 250,
      });
      expect(early.encoding).toBe("base64");
      expect(mid.content).toBe(
        (
          await exportCanvasDocument(doc, {
            format: "png",
            timeMs: 250,
          })
        ).content,
      );
      const earlyCtx = canvases[0]!.ctx;
      const midCtx = canvases[1]!.ctx;
      expect(earlyCtx.rotates).toHaveLength(0);
      expect(midCtx.rotates[0]).toBeCloseTo(Math.PI / 4, 4);
      expect(midCtx.scales[0]).toEqual([1.5, 1.5]);
      expect(
        midCtx.calls.some((call) => call.startsWith("fill:#ffffff:0.56")),
      ).toBe(true);
      expect(midCtx.lineTos).toBeGreaterThan(earlyCtx.lineTos);
    } finally {
      (globalThis as unknown as { OffscreenCanvas?: unknown }).OffscreenCanvas =
        originalOffscreen;
    }
  });

  test("renders live generator outputs at timeMs for single-frame and animated SVG", async () => {
    const base = createEmptyCanvasDocument({ id: "generator-export" });
    const doc = validateCanvasDocument({
      ...base,
      title: "Generator Export",
      nodes: [
        createCanvasNode("generator", {
          id: "gen-1",
          position: { x: 10, y: 10 },
          width: 240,
          height: 140,
          title: "Live Generator",
          generator: {
            engine: "dsl",
            mode: "live",
            seed: 7,
            program:
              'emit.node({ id: "dot", x: 80 + timeMs / 10, y: 60, width: 120, height: 80, title: "Live Dot", text: "Generated" });',
          },
        }),
      ],
      timeline: createCanvasTimeline({
        fps: 5,
        durationMs: 400,
        loop: false,
        tracks: [],
      }),
    }).document!;
    const single = await exportCanvasDocument(doc, {
      format: "svg",
      timeMs: 200,
    });
    expect(single.content).toContain('data-node-id="gen-1:dot"');
    expect(single.content).toContain("Live Dot");
    const animated = exportCanvasDocumentSync(doc, {
      format: "animated-svg",
      frameRate: 5,
      durationMs: 400,
    });
    expect(animated.content).toContain('data-node-id="gen-1:dot"');
    expect(animated.content).toContain('data-export-animated="true"');
    expect(animated.content).toContain('data-export-frames="2"');
    expect(animated.content).toContain('data-frame-index="1"');
  });
});

describe("Canvas animated SVG export", () => {
  test("produces deterministic self-contained looping animated SVG with CSS frames", async () => {
    const doc = makeAnimatedDocument(true);
    const first = await exportCanvasDocument(doc, {
      format: "animated-svg",
      frameRate: 10,
      durationMs: 500,
    });
    const second = await exportCanvasDocument(doc, {
      format: "animated-svg",
      frameRate: 10,
      durationMs: 500,
    });
    expect(first.content).toBe(second.content);
    expect(first.extension).toBe(".svg");
    expect(first.mimeType).toBe("image/svg+xml");
    expect(first.encoding).toBe("utf8");
    expect(first.fidelity).toBe("snapshot");
    expect(first.content.startsWith("<svg")).toBe(true);
    expect(first.content).toContain('role="img"');
    expect(first.content).toContain("<title>Motion Export</title>");
    expect(first.content).toContain('data-export-animated="true"');
    expect(first.content).toContain('data-export-frames="5"');
    expect(first.content).toContain('data-export-fps="10"');
    expect(first.content).toContain('data-export-loop="true"');
    expect(first.content).toContain("@keyframes kveria-frame");
    expect(first.content).toContain("animation-iteration-count:infinite");
    expect((first.content.match(/data-frame-index=/g) ?? []).length).toBe(5);
    expect(first.content).toContain("rotate(72 ");
    expect(first.content).not.toMatch(/<script/i);
    expect(first.content).not.toMatch(/foreignObject/i);
    expect(first.content).not.toMatch(/\son[a-z]+\s*=/i);
    expect(first.content).not.toMatch(/\bhref\s*=/i);
    expect(first.content).not.toMatch(/javascript:/i);
    expect(first.content).not.toContain("url(");
  });

  test("renders non-looping animations once with final-frame hold", async () => {
    const doc = makeAnimatedDocument(false);
    const result = await exportCanvasDocument(doc, { format: "animated-svg" });
    expect(result.content).toContain('data-export-loop="false"');
    expect(result.content).toContain("animation-iteration-count:1");
    expect(result.content).toContain("kveria-frame-last");
    expect((result.content.match(/data-frame-index=/g) ?? []).length).toBe(5);
  });

  test("falls back to a single frame with a warning when no timeline or duration exists", async () => {
    const doc = makeBaseDocument();
    const result = await exportCanvasDocument(doc, {
      format: "animated-svg",
    });
    expect(result.warnings.join("\n")).toContain("requires a timeline");
    expect(result.content).toContain('data-export-animated="false"');
    expect(result.content).toContain('data-export-frames="1"');
    expect(result.content).not.toContain("@keyframes");
    expect(result.content).not.toContain("data-frame-index=");
  });

  test("clamps animated SVG frame count to the 300-frame bound with a warning", async () => {
    const base = createEmptyCanvasDocument({ id: "clamp-frames" });
    const doc = validateCanvasDocument({
      ...base,
      title: "Long",
      nodes: [
        createCanvasNode("note", {
          id: "node-1",
          position: { x: 0, y: 0 },
          width: 80,
          height: 40,
          title: "Dot",
          text: "x",
        }),
      ],
    }).document!;
    const result = await exportCanvasDocument(doc, {
      format: "animated-svg",
      frameRate: 10,
      durationMs: 40_000,
    });
    expect(result.warnings.join("\n")).toContain("limited to 300 frames");
    expect(result.content).toContain(
      `data-export-frames="${CANVAS_EXPORT_LIMITS.maxAnimatedFrames}"`,
    );
    expect((result.content.match(/data-frame-index=/g) ?? []).length).toBe(
      CANVAS_EXPORT_LIMITS.maxAnimatedFrames,
    );
  });
});

describe("Canvas WebM muxer and video export", () => {
  test("muxes valid EBML/WebM with Info, Tracks, Clusters and SimpleBlocks", () => {
    const bytes = muxWebM({
      width: 320,
      height: 240,
      codec: "vp8",
      durationMs: 100,
      chunks: [
        { data: new Uint8Array([1, 2, 3]), timestampUs: 0, keyframe: true },
        {
          data: new Uint8Array([4, 5]),
          timestampUs: 33_333,
          durationUs: 33_333,
          keyframe: false,
        },
        {
          data: new Uint8Array([6]),
          timestampUs: 66_667,
          durationUs: 33_333,
          keyframe: true,
        },
      ],
    });
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    const tree = parseEbmlNodes(bytes);
    expect(tree.map((node) => node.id)).toEqual([0x1a45dfa3, 0x18538067]);
    expect(readString(findEbml(tree, 0x4282)!.data)).toBe("webm");
    expect(findEbml(tree, 0x1549a966)).toBeDefined();
    expect(readUint(findEbml(tree, 0x2ad7b1)!.data)).toBe(1_000_000);
    const durationData = findEbml(tree, 0x4489)!.data;
    const duration = new DataView(
      durationData.buffer,
      durationData.byteOffset,
      durationData.byteLength,
    ).getFloat64(0, false);
    expect(duration).toBeCloseTo(100, 5);
    expect(readString(findEbml(tree, 0x86)!.data)).toBe("V_VP8");
    expect(readUint(findEbml(tree, 0xb0)!.data)).toBe(320);
    expect(readUint(findEbml(tree, 0xba)!.data)).toBe(240);
    const clusters = findAllEbml(tree, 0x1f43b675);
    expect(clusters).toHaveLength(2);
    expect(readUint(findEbml([clusters[0]!], 0xe7)!.data)).toBe(0);
    expect(readUint(findEbml([clusters[1]!], 0xe7)!.data)).toBe(67);
    const blocks = findAllEbml(tree, 0xa3);
    expect(blocks).toHaveLength(3);
    expect(Array.from(blocks[0]!.data.subarray(0, 4))).toEqual([
      0x81, 0x00, 0x00, 0x80,
    ]);
    expect(Array.from(blocks[0]!.data.subarray(4))).toEqual([1, 2, 3]);
    expect(Array.from(blocks[1]!.data.subarray(0, 4))).toEqual([
      0x81, 0x00, 33, 0x00,
    ]);
    expect(Array.from(blocks[1]!.data.subarray(4))).toEqual([4, 5]);
    expect(Array.from(blocks[2]!.data.subarray(0, 4))).toEqual([
      0x81, 0x00, 0x00, 0x80,
    ]);
    expect(Array.from(blocks[2]!.data.subarray(4))).toEqual([6]);

    const vp9 = muxWebM({
      width: 16,
      height: 16,
      codec: "vp9",
      chunks: [
        {
          data: new Uint8Array([9]),
          timestampUs: 0,
          durationUs: 40_000,
          keyframe: true,
        },
      ],
    });
    expect(readString(findEbml(parseEbmlNodes(vp9), 0x86)!.data)).toBe("V_VP9");
    expect(() =>
      muxWebM({ width: 16, height: 16, codec: "vp8", chunks: [] }),
    ).toThrow(CanvasDocumentError);
    expect(() =>
      muxWebM({
        width: 0,
        height: 16,
        codec: "vp8",
        chunks: [
          {
            data: new Uint8Array([1]),
            timestampUs: 0,
            keyframe: true,
          },
        ],
      }),
    ).toThrow(CanvasDocumentError);
  });

  test("encodes deterministic fixed-timestamp frames via injected encoder and copies chunks safely", async () => {
    const doc = makeAnimatedDocument(true);
    const fake = makeFakeVideoDeps();
    const context = makeVideoContext(doc, { frameRate: 10, durationMs: 400 });
    const result = await serializeCanvasVideoExport(context, fake.deps);
    expect(result.byteLength).toBeGreaterThan(0);
    expect(fake.frameTimestamps).toEqual([0, 100_000, 200_000, 300_000]);
    expect(fake.codecs).toEqual(["vp8"]);
    expect(fake.encodeCalls).toHaveLength(4);
    expect(fake.encodeCalls[0]?.keyFrame).toBe(true);
    expect(fake.encodeCalls[1]?.keyFrame).toBe(false);
    expect(fake.closedFrames).toBe(4);
    expect(fake.closedEncoders).toBe(1);
    expect(fake.configs[0]?.codec).toBe("vp8");
    expect(fake.configs[0]?.bitrate).toBeGreaterThanOrEqual(
      CANVAS_EXPORT_LIMITS.minVideoBitrateBps,
    );
    expect(fake.configs[0]?.bitrate).toBeLessThanOrEqual(
      CANVAS_EXPORT_LIMITS.maxVideoBitrateBps,
    );
    const bytes = Buffer.from(result.content, "base64");
    expect(bytes.subarray(0, 4).toString("hex")).toBe("1a45dfa3");
    const tree = parseEbmlNodes(new Uint8Array(bytes));
    expect(readString(findEbml(tree, 0x86)!.data)).toBe("V_VP8");
    const blocks = findAllEbml(tree, 0xa3);
    expect(blocks).toHaveLength(4);
    expect(blocks.map((block) => Array.from(block.data.subarray(4)))).toEqual([
      [0xaa, 0],
      [0xaa, 1],
      [0xaa, 2],
      [0xaa, 3],
    ]);
    expect(readUint(findEbml(tree, 0xe7)!.data)).toBe(0);
  });

  test("falls back to VP9, enforces keyframe interval, and bounds encoded size", async () => {
    const doc = makeBaseDocument({
      nodes: [
        createCanvasNode("note", {
          id: "node-1",
          position: { x: 10, y: 10 },
          width: 80,
          height: 50,
          title: "Tile",
          text: "x",
        }),
      ],
      edges: [],
      strokes: [],
      layers: createEmptyCanvasDocument({ id: "tmp" }).layers,
    });
    const vp9 = makeFakeVideoDeps({ fallbackToVp9: true });
    const vp9Result = await serializeCanvasVideoExport(
      makeVideoContext(doc, { frameRate: 30, durationMs: 1050 }),
      vp9.deps,
    );
    expect(vp9.codecs).toEqual(["vp8", "vp9"]);
    expect(vp9.configs[0]?.codec).toBe("vp09.00.10.08");
    expect(vp9.encodeCalls).toHaveLength(32);
    expect(vp9.encodeCalls[0]?.keyFrame).toBe(true);
    expect(vp9.encodeCalls[1]?.keyFrame).toBe(false);
    expect(vp9.encodeCalls[30]?.keyFrame).toBe(true);
    expect(vp9.encodeCalls[31]?.keyFrame).toBe(false);
    const bytes = Buffer.from(vp9Result.content, "base64");
    const tree = parseEbmlNodes(new Uint8Array(bytes));
    expect(readString(findEbml(tree, 0x86)!.data)).toBe("V_VP9");
    const oversized = makeFakeVideoDeps({ oversizedChunk: true });
    await expect(
      serializeCanvasVideoExport(
        makeVideoContext(doc, { frameRate: 10, durationMs: 100 }),
        oversized.deps,
      ),
    ).rejects.toMatchObject({ code: "EXPORT_TOO_LARGE" });
  });

  test("fails closed for missing WebCodecs support and excessive video frame counts", async () => {
    const doc = makeBaseDocument();
    await expect(
      serializeCanvasVideoExport(
        makeVideoContext(doc, { frameRate: 5, durationMs: 200 }),
        { createCanvas: (width, height) => new RecordingCanvas(width, height) },
      ),
    ).rejects.toMatchObject({ code: "RASTER_UNAVAILABLE" });
    await expect(
      exportCanvasDocument(doc, {
        format: "video",
        frameRate: 60,
        durationMs: CANVAS_EXPORT_LIMITS.maxVideoDurationMs,
      }),
    ).rejects.toMatchObject({ code: "EXPORT_TOO_LARGE" });
  });

  test("emits single-frame warning and video metadata through the export result pipeline", async () => {
    const originalOffscreen = (
      globalThis as unknown as { OffscreenCanvas?: unknown }
    ).OffscreenCanvas;
    const fake = makeFakeVideoDeps();
    (globalThis as unknown as { OffscreenCanvas?: unknown }).OffscreenCanvas =
      class extends RecordingCanvas {
        constructor(width: number, height: number) {
          super(width, height);
        }
      };
    // Exercise the adapter contract cleanly by calling serializeCanvasVideoExport
    // with fake deps and then validating the result shape through the dispatcher.
    try {
      const doc = makeBaseDocument();
      const context = makeVideoContext(doc, { frameRate: 10, durationMs: 0 });
      const result = await serializeCanvasVideoExport(context, fake.deps);
      expect(context.warnings.join("\n")).toContain("rendered a single frame");
      expect(fake.frameTimestamps).toEqual([0]);
      expect(
        Buffer.from(result.content, "base64").subarray(0, 4).toString("hex"),
      ).toBe("1a45dfa3");
    } finally {
      (globalThis as unknown as { OffscreenCanvas?: unknown }).OffscreenCanvas =
        originalOffscreen;
    }
  });
});
