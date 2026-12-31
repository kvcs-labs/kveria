import {
  CanvasViewport,
  type CanvasViewportSnapshot,
  type ViewportBounds,
} from "@kveria/canvas-surface";
import { CANVAS_DEFAULT_LAYER_IDS } from "./limits.ts";
import {
  computeStrokeBounds,
  sortLayersInDrawOrder,
  translateStrokePoints,
} from "./ink-geometry.ts";
import { CanvasSpatialIndex } from "./spatial-index.ts";
import { CanvasCommandHistory } from "./history.ts";
import type { CanvasCommand } from "./history.ts";
import type {
  CanvasDocument,
  CanvasGeneratorError,
  CanvasLayer,
  CanvasMotionFrame,
  CanvasMotionFrameCamera,
  CanvasStroke,
  CanvasStrokePoint,
  CanvasToolMode,
} from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import { assertValidCanvasDocument } from "./validation.ts";

/** Options accepted by {@link CanvasRuntime}. */
export interface CanvasRuntimeOptions {
  /** Initial validated document. */
  readonly document: CanvasDocument;
  /** Optional shared viewport (a runtime-owned viewport is created otherwise). */
  readonly viewport?: CanvasViewport;
  /** Called after every committed document mutation (command/undo/redo). */
  readonly onDocumentChange?: (
    document: CanvasDocument,
    reason: string,
  ) => void;
  /** Called when layers should redraw (preview, selection, tool changes). */
  readonly onDirty?: (reason: string) => void;
}

/** JSON-safe runtime snapshot exposed to semantic projection and tests. */
export interface CanvasRuntimeSnapshot {
  readonly viewport: CanvasViewportSnapshot;
  readonly documentId: string;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly resourceCount: number;
  readonly strokeCount: number;
  readonly dirty: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly historyPastCount: number;
  readonly historyFutureCount: number;
  readonly toolMode: CanvasToolMode;
  readonly activeLayerId: string;
  readonly selectedStrokeIds: readonly string[];
  readonly draftStrokePointCount: number;
  readonly draftLassoPointCount: number;
  readonly erasedPreviewIds: readonly string[];
  readonly layers: readonly {
    readonly id: string;
    readonly name: string;
    readonly order: number;
    readonly visible: boolean;
    readonly locked: boolean;
    readonly opacity: number;
    readonly kind?: CanvasLayer["kind"];
  }[];
  readonly document: CanvasDocument;
  /** Derived document shown with the transient motion frame overlay. */
  readonly renderableDocument: CanvasDocument;
  /** Summary of the transient motion frame, or `null` when inactive. */
  readonly motion: {
    readonly timeMs: number;
    readonly frame: number;
    readonly fps: number;
    readonly durationMs: number;
    readonly loop: boolean;
    readonly camera: CanvasMotionFrameCamera | null;
    readonly generatorErrors: readonly CanvasGeneratorError[];
    readonly warnings: readonly string[];
  } | null;
}

/**
 * Headless runtime coordinating Canvas document history, shared viewport,
 * Ink tool/selection state and VectoJS layer data.
 */
export class CanvasRuntime {
  /** Shared viewport synchronized with React Flow and CanvasSurface. */
  public readonly viewport: CanvasViewport;
  private readonly ownsViewport: boolean;
  private readonly history: CanvasCommandHistory;
  private documentValue: CanvasDocument;
  private savedSnapshot: string;
  private onDocumentChange: CanvasRuntimeOptions["onDocumentChange"];
  private onDirty: CanvasRuntimeOptions["onDirty"];
  private toolMode: CanvasToolMode = "select";
  private activeLayerIdValue: string;
  private selectedStrokeIds = new Set<string>();
  private draftStroke: CanvasStroke | null = null;
  private draftLasso: CanvasWorldPolygon = [];
  private erasedPreviewIds = new Set<string>();
  private splitPreviewStrokes: readonly CanvasStroke[] = [];
  private externalDraftRenderer = false;
  private motionFrameValue: CanvasMotionFrame | null = null;
  private inkRevisionValue = 0;
  private spatialIndex = new CanvasSpatialIndex<IndexedStrokeEntry>();
  private spatialIndexDirty = true;
  private indexedLayerById = new Map<string, CanvasLayer>();
  private indexedLayerOrder = new Map<string, number>();
  private canonicalStrokeIds = new Set<string>();
  private disposed = false;

  /**
   * Creates a runtime anchored at a validated document.
   *
   * @param options Initial document, viewport and callbacks.
   */
  constructor(options: CanvasRuntimeOptions) {
    this.documentValue = assertValidCanvasDocument(options.document);
    this.history = new CanvasCommandHistory(this.documentValue);
    this.savedSnapshot = this.history.getSnapshot();
    this.ownsViewport = options.viewport === undefined;
    this.viewport = options.viewport ?? new CanvasViewport();
    this.onDocumentChange = options.onDocumentChange;
    this.onDirty = options.onDirty;
    this.activeLayerIdValue = this.resolveDefaultActiveLayerId(
      this.documentValue,
    );
  }

  /** Returns whether the runtime has been disposed. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Replaces document change callback reference. */
  setOnDocumentChange(
    callback: CanvasRuntimeOptions["onDocumentChange"],
  ): void {
    this.onDocumentChange = callback;
  }

  /** Replaces redraw callback reference. */
  setOnDirty(callback: CanvasRuntimeOptions["onDirty"]): void {
    this.onDirty = callback;
  }

  /** Returns the current immutable canonical document snapshot. */
  getDocument(): CanvasDocument {
    return this.documentValue;
  }

  /**
   * Sets or clears the transient derived motion frame overlay. Motion frames
   * are render-only runtime state and never mutate the document or history.
   *
   * @param frame Derived motion frame from `evaluateCanvasMotion`, or `null`.
   */
  setMotionFrame(frame: CanvasMotionFrame | null): void {
    if (this.disposed) {
      return;
    }
    if (this.motionFrameValue === frame) {
      return;
    }
    this.motionFrameValue = frame;
    this.invalidateInkIndex();
    this.requestRedraw("canvas-motion-frame");
  }

  /** Returns the active transient derived motion frame, or `null`. */
  getMotionFrame(): CanvasMotionFrame | null {
    return this.motionFrameValue;
  }

  /**
   * Returns the renderable document: the derived motion frame document when a
   * transient frame is active, otherwise the canonical document.
   */
  getRenderableDocument(): CanvasDocument {
    return this.motionFrameValue?.document ?? this.documentValue;
  }

  /** Marks a document snapshot as clean after successful persistence. */
  markClean(): void {
    this.savedSnapshot = this.history.getSnapshot();
  }

  /** Returns whether the current document snapshot differs from the last save marker. */
  isDirty(): boolean {
    return this.history.getSnapshot() !== this.savedSnapshot;
  }

  /**
   * Executes one undoable command and notifies listeners.
   *
   * @param command Deterministic Canvas command.
   * @param label Optional history label.
   * @returns Next document snapshot.
   */
  execute(command: CanvasCommand, label?: string): CanvasDocument {
    if (this.disposed) {
      return this.documentValue;
    }
    const next = this.history.execute(
      command,
      label !== undefined ? { label } : {},
    );
    if (next !== this.documentValue) {
      this.documentValue = next;
      this.invalidateInkIndex();
      this.pruneSelection(next);
      this.onDocumentChange?.(next, `command:${command.type}`);
      this.requestRedraw(`canvas-${command.type}`);
    }
    return next;
  }

  /** Undoes the most recent command, returning the new document or `null`. */
  undo(): CanvasDocument | null {
    if (this.disposed) {
      return null;
    }
    const next = this.history.undo();
    if (next === null) {
      return null;
    }
    this.documentValue = next;
    this.invalidateInkIndex();
    this.pruneSelection(next);
    this.onDocumentChange?.(next, "undo");
    this.requestRedraw("canvas-undo");
    return next;
  }

  /** Re-applies the next undone command, returning the new document or `null`. */
  redo(): CanvasDocument | null {
    if (this.disposed) {
      return null;
    }
    const next = this.history.redo();
    if (next === null) {
      return null;
    }
    this.documentValue = next;
    this.invalidateInkIndex();
    this.pruneSelection(next);
    this.onDocumentChange?.(next, "redo");
    this.requestRedraw("canvas-redo");
    return next;
  }

  /** Whether undo history is available. */
  canUndo(): boolean {
    return !this.disposed && this.history.canUndo();
  }

  /** Whether redo history is available. */
  canRedo(): boolean {
    return !this.disposed && this.history.canRedo();
  }

  /**
   * Replaces the document after external reload/conflict resolution and resets
   * the undo timeline cleanly.
   */
  replaceDocument(document: CanvasDocument, notify = true): void {
    if (this.disposed) {
      return;
    }
    const validated = assertValidCanvasDocument(document);
    this.documentValue = validated;
    this.invalidateInkIndex();
    this.history.replaceDocument(validated);
    this.savedSnapshot = this.history.getSnapshot();
    this.motionFrameValue = null;
    this.pruneSelection(validated);
    this.draftStroke = null;
    this.draftLasso = [];
    this.erasedPreviewIds.clear();
    this.splitPreviewStrokes = [];
    if (
      !validated.layers.some((layer) => layer.id === this.activeLayerIdValue)
    ) {
      this.activeLayerIdValue = this.resolveDefaultActiveLayerId(validated);
    }
    if (notify) {
      this.onDocumentChange?.(validated, "replace");
    }
    this.requestRedraw("canvas-replace-document");
  }

  /** Returns current selected Ink tool mode. */
  getToolMode(): CanvasToolMode {
    return this.toolMode;
  }

  /** Sets the active Ink tool mode and requests redraw. */
  setToolMode(mode: CanvasToolMode): void {
    if (this.disposed || this.toolMode === mode) {
      return;
    }
    this.toolMode = mode;
    if (mode !== "lasso") {
      this.draftLasso = [];
    }
    if (mode === "select" || mode === "pan") {
      this.draftStroke = null;
    }
    this.requestRedraw(`canvas-tool:${mode}`);
  }

  /** Returns the active Ink layer id. */
  getActiveLayerId(): string {
    return this.activeLayerIdValue;
  }

  /** Sets the active Ink layer id when it exists in the document. */
  setActiveLayerId(layerId: string): void {
    if (
      this.disposed ||
      !this.documentValue.layers.some((layer) => layer.id === layerId)
    ) {
      return;
    }
    if (this.activeLayerIdValue === layerId) {
      return;
    }
    this.activeLayerIdValue = layerId;
    this.requestRedraw("canvas-active-layer");
  }

  /** Returns the active layer record, or the first layer fallback. */
  getActiveLayer(): CanvasLayer | undefined {
    return (
      this.documentValue.layers.find(
        (layer) => layer.id === this.activeLayerIdValue,
      ) ?? this.documentValue.layers[0]
    );
  }

  /** Returns whether the active layer accepts new Ink strokes. */
  canDrawOnActiveLayer(): boolean {
    const layer = this.getActiveLayer();
    return layer !== undefined && layer.visible && !layer.locked;
  }

  /** Returns layer by id. */
  getLayer(layerId: string): CanvasLayer | undefined {
    return this.documentValue.layers.find((layer) => layer.id === layerId);
  }

  /** Returns selected Ink stroke ids. */
  getSelectedStrokeIds(): string[] {
    return [...this.selectedStrokeIds];
  }

  /** Replaces selected Ink stroke ids, pruning unknown ids. */
  setSelectedStrokeIds(ids: readonly string[]): void {
    if (this.disposed) {
      return;
    }
    const existing = new Set(
      this.documentValue.strokes.map((stroke) => stroke.id),
    );
    const next = new Set(ids.filter((id) => existing.has(id)));
    if (
      next.size === this.selectedStrokeIds.size &&
      [...next].every((id) => this.selectedStrokeIds.has(id))
    ) {
      return;
    }
    this.selectedStrokeIds = next;
    this.requestRedraw("canvas-ink-selection");
  }

  /** Returns selected strokes in document order. */
  getSelectedStrokes(): readonly CanvasStroke[] {
    return this.documentValue.strokes.filter((stroke) =>
      this.selectedStrokeIds.has(stroke.id),
    );
  }

  /** Returns strokes in draw order that should render (visible layers, not preview-erased). */
  getRenderableStrokes(): readonly {
    readonly stroke: CanvasStroke;
    readonly layer: CanvasLayer | undefined;
  }[] {
    const renderable = this.getRenderableDocument();
    const layerOrder = new Map(
      sortLayersInDrawOrder(renderable.layers).map((layer, index) => [
        layer.id,
        index,
      ]),
    );
    const layerById = new Map(
      renderable.layers.map((layer) => [layer.id, layer] as const),
    );
    const ordered = [
      ...renderable.strokes.filter(
        (stroke) => !this.erasedPreviewIds.has(stroke.id),
      ),
      ...this.splitPreviewStrokes,
    ]
      .map((stroke, index) => ({ stroke, index }))
      .sort((left, right) => {
        const leftOrder = layerOrder.get(left.stroke.layerId) ?? -1;
        const rightOrder = layerOrder.get(right.stroke.layerId) ?? -1;
        if (leftOrder !== rightOrder) {
          return leftOrder - rightOrder;
        }
        return left.index - right.index;
      });
    const out: {
      readonly stroke: CanvasStroke;
      readonly layer: CanvasLayer | undefined;
    }[] = [];
    for (const { stroke } of ordered) {
      const layer = layerById.get(stroke.layerId);
      if (layer !== undefined && !layer.visible) {
        continue;
      }
      out.push({ stroke, layer });
    }
    return out;
  }

  /** Returns editable strokes in topmost-first paint order for hit testing. */
  getEditableStrokesTopmostFirst(): readonly CanvasStroke[] {
    const canonicalIds = new Set(
      this.documentValue.strokes.map((stroke) => stroke.id),
    );
    return this.getRenderableStrokes()
      .filter(
        ({ stroke, layer }) =>
          canonicalIds.has(stroke.id) &&
          (layer === undefined || (!layer.locked && layer.visible)),
      )
      .map(({ stroke }) => stroke)
      .reverse();
  }

  /** Returns the monotonic Ink revision counter used by tile caches. */
  getInkRevision(): number {
    return this.inkRevisionValue;
  }

  /**
   * Returns visible renderable strokes intersecting `bounds` in draw order
   * using the lazily-synced R-tree spatial index.
   *
   * Time complexity: `O(log N + K log K)` for `K` hits.
   *
   * @param bounds Query viewport rectangle in world coordinates.
   * @returns Ordered stroke/layer pairs inside `bounds`.
   */
  queryRenderableStrokes(bounds: ViewportBounds): readonly {
    readonly stroke: CanvasStroke;
    readonly layer: CanvasLayer | undefined;
  }[] {
    this.ensureSpatialIndex();
    const hits = this.spatialIndex.query(bounds);
    const out: IndexedStrokeEntry[] = [];
    for (const entry of hits) {
      if (this.erasedPreviewIds.has(entry.stroke.id)) {
        continue;
      }
      if (entry.layer !== undefined && !entry.layer.visible) {
        continue;
      }
      out.push(entry);
    }
    if (this.splitPreviewStrokes.length > 0) {
      const baseIndex = this.getRenderableDocument().strokes.length;
      for (let i = 0; i < this.splitPreviewStrokes.length; i += 1) {
        const stroke = this.splitPreviewStrokes[i];
        if (stroke === undefined) {
          continue;
        }
        const layer = this.indexedLayerById.get(stroke.layerId);
        if (layer !== undefined && !layer.visible) {
          continue;
        }
        const pad = Math.max(1, stroke.width / 2 + 2);
        const sb = computeStrokeBounds(stroke.points, pad);
        if (
          sb.minX <= bounds.x + bounds.width &&
          sb.maxX >= bounds.x &&
          sb.minY <= bounds.y + bounds.height &&
          sb.maxY >= bounds.y
        ) {
          out.push({
            stroke,
            layer,
            layerOrder: this.indexedLayerOrder.get(stroke.layerId) ?? -1,
            orderIndex: baseIndex + i,
          });
        }
      }
    }
    out.sort((left, right) => {
      if (left.layerOrder !== right.layerOrder) {
        return left.layerOrder - right.layerOrder;
      }
      return left.orderIndex - right.orderIndex;
    });
    return out.map((entry) => ({ stroke: entry.stroke, layer: entry.layer }));
  }

  /**
   * Returns canonical editable strokes near `point` in topmost-first paint
   * order using the R-tree spatial index.
   *
   * Time complexity: `O(log N + K log K)` for `K` candidate hits.
   *
   * @param point World-space pointer coordinate.
   * @param margin Search radius in world units around `point`.
   * @returns Candidate editable strokes ordered topmost-first.
   */
  queryEditableStrokesAtPoint(
    point: { readonly x: number; readonly y: number },
    margin = 0,
  ): readonly CanvasStroke[] {
    this.ensureSpatialIndex();
    const hits = this.spatialIndex.queryPoint(point, margin);
    return this.filterEditableTopmostFirst(hits);
  }

  /**
   * Returns canonical editable strokes whose bounds intersect `bounds` in
   * topmost-first paint order using the R-tree spatial index.
   *
   * Time complexity: `O(log N + K log K)` for `K` candidate hits.
   *
   * @param bounds World-space query rectangle.
   * @returns Candidate editable strokes ordered topmost-first.
   */
  queryEditableStrokesInBounds(
    bounds: ViewportBounds,
  ): readonly CanvasStroke[] {
    this.ensureSpatialIndex();
    const hits = this.spatialIndex.query(bounds);
    return this.filterEditableTopmostFirst(hits);
  }

  /** Sets the in-progress Ink stroke preview. */
  setDraftStroke(stroke: CanvasStroke | null): void {
    if (this.disposed) {
      return;
    }
    this.draftStroke = stroke;
  }

  /** Returns the in-progress Ink stroke preview. */
  getDraftStroke(): CanvasStroke | null {
    return this.draftStroke;
  }

  /** Clears draft stroke preview. */
  clearDraftStroke(): void {
    this.draftStroke = null;
  }

  /**
   * Declares whether an external low-latency overlay canvas is rendering the
   * active in-progress draft stroke so VectoJS avoids double-compositing it.
   *
   * @param enabled `true` when an external draft overlay is mounted.
   */
  setExternalDraftRenderer(enabled: boolean): void {
    this.externalDraftRenderer = enabled;
  }

  /** Returns whether an external low-latency overlay owns draft stroke rendering. */
  hasExternalDraftRenderer(): boolean {
    return this.externalDraftRenderer;
  }

  /** Sets the in-progress lasso polygon preview. */
  setDraftLasso(polygon: readonly CanvasWorldPolygonPoint[]): void {
    if (this.disposed) {
      return;
    }
    this.draftLasso = polygon.map((point) => ({ x: point.x, y: point.y }));
    this.requestRedraw("canvas-lasso-preview");
  }

  /** Returns the in-progress lasso polygon. */
  getDraftLasso(): readonly CanvasWorldPolygonPoint[] {
    return this.draftLasso;
  }

  /** Clears the lasso polygon preview. */
  clearDraftLasso(): void {
    this.draftLasso = [];
  }

  /** Sets ids hidden during an in-progress object-erase gesture. */
  setErasedPreviewIds(ids: readonly string[]): void {
    if (this.disposed) {
      return;
    }
    this.erasedPreviewIds = new Set(ids);
    this.splitPreviewStrokes = [];
    this.requestRedraw("canvas-erase-preview");
  }

  /**
   * Sets hidden canonical stroke ids and transient split replacement fragments
   * rendered during an in-progress split-erase gesture.
   *
   * @param hiddenIds Canonical stroke IDs replaced during preview.
   * @param previewStrokes Transient surviving fragments to render.
   */
  setSplitErasePreview(
    hiddenIds: readonly string[],
    previewStrokes: readonly CanvasStroke[],
  ): void {
    if (this.disposed) {
      return;
    }
    this.erasedPreviewIds = new Set(hiddenIds);
    this.splitPreviewStrokes = [...previewStrokes];
    this.requestRedraw("canvas-split-erase-preview");
  }

  /** Returns transient split-erase preview fragments. */
  getSplitPreviewStrokes(): readonly CanvasStroke[] {
    return this.splitPreviewStrokes;
  }

  /** Returns preview-erased stroke ids. */
  getErasedPreviewIds(): string[] {
    return [...this.erasedPreviewIds];
  }

  /** Clears preview-erased stroke ids and split-erase preview fragments. */
  clearErasedPreviewIds(): void {
    this.erasedPreviewIds.clear();
    this.splitPreviewStrokes = [];
  }

  /** Computes world bounds of all document strokes or an empty bounds. */
  getInkWorldBounds(): ViewportBounds | null {
    if (this.documentValue.strokes.length === 0) {
      return null;
    }
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const stroke of this.documentValue.strokes) {
      const bounds = computeStrokeBounds(stroke.points, stroke.width);
      minX = Math.min(minX, bounds.minX);
      minY = Math.min(minY, bounds.minY);
      maxX = Math.max(maxX, bounds.maxX);
      maxY = Math.max(maxY, bounds.maxY);
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
      return null;
    }
    return {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }

  /** Returns world bounds of all nodes (or empty when no nodes). */
  getNodeWorldBounds(): ViewportBounds | null {
    if (this.documentValue.nodes.length === 0) {
      return null;
    }
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const node of this.documentValue.nodes) {
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + node.size.width);
      maxY = Math.max(maxY, node.position.y + node.size.height);
    }
    return {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }

  /** Computes combined bounds for fit-view over nodes, Ink and groups. */
  getFitWorldBounds(): ViewportBounds {
    const candidates: ViewportBounds[] = [];
    const nodeBounds = this.getNodeWorldBounds();
    if (nodeBounds !== null) {
      candidates.push({
        x: nodeBounds.x,
        y: nodeBounds.y,
        width: nodeBounds.width,
        height: nodeBounds.height,
      });
    }
    const inkBounds = this.getInkWorldBounds();
    if (inkBounds !== null) {
      candidates.push({
        x: inkBounds.x,
        y: inkBounds.y,
        width: inkBounds.width,
        height: inkBounds.height,
      });
    }
    if (candidates.length === 0) {
      return { x: -200, y: -150, width: 400, height: 300 };
    }
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const bounds of candidates) {
      minX = Math.min(minX, bounds.x);
      minY = Math.min(minY, bounds.y);
      maxX = Math.max(maxX, bounds.x + bounds.width);
      maxY = Math.max(maxY, bounds.y + bounds.height);
    }
    return {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }

  /** Translates selected strokes by a delta as one undoable command. */
  moveSelectedStrokes(dx: number, dy: number): CanvasDocument | null {
    const ids = [...this.selectedStrokeIds];
    if (ids.length === 0 || (dx === 0 && dy === 0)) {
      return null;
    }
    return this.execute({ type: "ink/move", ids, dx, dy }, "Move Ink");
  }

  /** Translates raw points helper re-exported for gesture completion logic. */
  translatePoints(
    points: readonly CanvasStrokePoint[],
    dx: number,
    dy: number,
  ): CanvasStrokePoint[] {
    return translateStrokePoints(points, dx, dy);
  }

  /** Requests an on-demand surface redraw. */
  requestRedraw(reason = "canvas-redraw"): void {
    if (!this.disposed) {
      this.onDirty?.(reason);
    }
  }

  /** Builds a JSON-safe test snapshot for automation hooks. */
  getTestSnapshot(): CanvasRuntimeSnapshot {
    return {
      viewport: this.viewport.getSnapshot(),
      documentId: this.documentValue.id,
      nodeCount: this.documentValue.nodes.length,
      edgeCount: this.documentValue.edges.length,
      resourceCount: this.documentValue.resources.length,
      strokeCount: this.documentValue.strokes.length,
      dirty: this.isDirty(),
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
      historyPastCount: this.history.getPastEntries().length,
      historyFutureCount: this.history.getFutureEntries().length,
      toolMode: this.toolMode,
      activeLayerId: this.activeLayerIdValue,
      selectedStrokeIds: [...this.selectedStrokeIds],
      draftStrokePointCount: this.draftStroke?.points.length ?? 0,
      draftLassoPointCount: this.draftLasso.length,
      erasedPreviewIds: [...this.erasedPreviewIds],
      layers: this.documentValue.layers.map((layer) => ({
        id: layer.id,
        name: layer.name,
        order: layer.order,
        visible: layer.visible,
        locked: layer.locked,
        opacity: layer.opacity,
        ...(layer.kind !== undefined ? { kind: layer.kind } : {}),
      })),
      document: this.documentValue,
      renderableDocument: this.getRenderableDocument(),
      motion:
        this.motionFrameValue === null
          ? null
          : {
              timeMs: this.motionFrameValue.timeMs,
              frame: this.motionFrameValue.frame,
              fps: this.motionFrameValue.fps,
              durationMs: this.motionFrameValue.durationMs,
              loop: this.motionFrameValue.loop,
              camera: this.motionFrameValue.camera ?? null,
              generatorErrors: this.motionFrameValue.generatorErrors,
              warnings: this.motionFrameValue.warnings,
            },
    };
  }

  /** Releases runtime resources. Idempotent. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.motionFrameValue = null;
    this.draftStroke = null;
    this.draftLasso = [];
    this.erasedPreviewIds.clear();
    this.splitPreviewStrokes = [];
    this.externalDraftRenderer = false;
    this.spatialIndex.clear();
    this.spatialIndexDirty = true;
    if (this.ownsViewport) {
      this.viewport.dispose();
    }
  }

  private invalidateInkIndex(): void {
    this.inkRevisionValue += 1;
    this.spatialIndexDirty = true;
  }

  private ensureSpatialIndex(): void {
    if (!this.spatialIndexDirty) {
      return;
    }
    this.spatialIndexDirty = false;
    const renderable = this.getRenderableDocument();
    const sortedLayers = sortLayersInDrawOrder(renderable.layers);
    this.indexedLayerOrder = new Map(
      sortedLayers.map((layer, index) => [layer.id, index]),
    );
    this.indexedLayerById = new Map(
      renderable.layers.map((layer) => [layer.id, layer] as const),
    );
    this.canonicalStrokeIds = new Set(
      this.documentValue.strokes.map((stroke) => stroke.id),
    );
    const entries = renderable.strokes.map((stroke, index) => {
      const pad = Math.max(1, stroke.width / 2 + 2);
      const bounds = computeStrokeBounds(stroke.points, pad);
      return {
        id: stroke.id,
        bounds: {
          minX: bounds.minX,
          minY: bounds.minY,
          maxX: bounds.maxX,
          maxY: bounds.maxY,
        },
        value: {
          stroke,
          layer: this.indexedLayerById.get(stroke.layerId),
          layerOrder: this.indexedLayerOrder.get(stroke.layerId) ?? -1,
          orderIndex: index,
        },
      };
    });
    this.spatialIndex.rebuild(entries);
  }

  private filterEditableTopmostFirst(
    hits: readonly IndexedStrokeEntry[],
  ): CanvasStroke[] {
    const editable: IndexedStrokeEntry[] = [];
    for (const entry of hits) {
      if (this.erasedPreviewIds.has(entry.stroke.id)) {
        continue;
      }
      if (!this.canonicalStrokeIds.has(entry.stroke.id)) {
        continue;
      }
      if (
        entry.layer !== undefined &&
        (entry.layer.locked || !entry.layer.visible)
      ) {
        continue;
      }
      editable.push(entry);
    }
    editable.sort((left, right) => {
      if (left.layerOrder !== right.layerOrder) {
        return right.layerOrder - left.layerOrder;
      }
      return right.orderIndex - left.orderIndex;
    });
    return editable.map((entry) => entry.stroke);
  }

  private pruneSelection(document: CanvasDocument): void {
    const ids = new Set(document.strokes.map((stroke) => stroke.id));
    const next = new Set<string>();
    for (const id of this.selectedStrokeIds) {
      if (ids.has(id)) {
        next.add(id);
      }
    }
    this.selectedStrokeIds = next;
    if (
      !document.layers.some((layer) => layer.id === this.activeLayerIdValue)
    ) {
      this.activeLayerIdValue = this.resolveDefaultActiveLayerId(document);
    }
  }

  private resolveDefaultActiveLayerId(document: CanvasDocument): string {
    return (
      document.layers.find(
        (layer) =>
          layer.id === CANVAS_DEFAULT_LAYER_IDS.default && !layer.locked,
      )?.id ??
      document.layers.find((layer) => layer.kind === "default")?.id ??
      document.layers.find((layer) => !layer.locked)?.id ??
      document.layers[0]?.id ??
      CANVAS_DEFAULT_LAYER_IDS.default
    );
  }
}

/** Simple world point alias used for lasso polygons. */
export interface CanvasWorldPolygonPoint {
  readonly x: number;
  readonly y: number;
}

type CanvasWorldPolygon = CanvasWorldPolygonPoint[];

interface IndexedStrokeEntry {
  readonly stroke: CanvasStroke;
  readonly layer: CanvasLayer | undefined;
  readonly layerOrder: number;
  readonly orderIndex: number;
}

/**
 * Ensures a document is valid or throws a structured Canvas error.
 *
 * @param document Candidate document.
 * @returns Validated document.
 */
export function requireCanvasDocument(
  document: CanvasDocument,
): CanvasDocument {
  const validated = assertValidCanvasDocument(document);
  if (validated.id.length === 0) {
    throw new CanvasDocumentError(
      "INVALID_DOCUMENT",
      "Canvas document id missing.",
    );
  }
  return validated;
}
