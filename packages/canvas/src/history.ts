import { CANVAS_LIMITS } from "./limits.ts";
import { translateStrokePoints } from "./ink-geometry.ts";
import type {
  CanvasDocument,
  CanvasEdge,
  CanvasLayer,
  CanvasNode,
  CanvasNodeStyle,
  CanvasPortDefinition,
  CanvasResource,
  CanvasStroke,
} from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import {
  assertValidCanvasDocument,
  createDefaultCanvasLayers,
  isValidCanvasId,
} from "./validation.ts";

/** Partial node patch accepted by `node/update` commands. */
export interface CanvasNodePatch {
  readonly position?: { readonly x: number; readonly y: number };
  readonly size?: { readonly width: number; readonly height: number };
  readonly zIndex?: number;
  readonly layerId?: string;
  readonly parentId?: string | null;
  readonly data?: Readonly<Record<string, unknown>>;
  readonly ports?: readonly CanvasPortDefinition[];
  readonly style?: CanvasNodeStyle;
}

/** Partial edge patch accepted by `edge/update` commands. */
export interface CanvasEdgePatch {
  readonly source?: string;
  readonly target?: string;
  readonly sourcePort?: string | null;
  readonly targetPort?: string | null;
  readonly type?: string;
  readonly label?: string | null;
  readonly dataType?: string | null;
  readonly layerId?: string;
  readonly style?: CanvasNodeStyle;
}

/** Partial layer patch accepted by `layer/update` commands. */
export interface CanvasLayerPatch {
  readonly name?: string;
  readonly order?: number;
  readonly visible?: boolean;
  readonly locked?: boolean;
  readonly opacity?: number;
  readonly kind?: CanvasLayer["kind"];
}

/** Partial stroke patch accepted by `ink/update` / `ink/style` commands. */
export interface CanvasStrokePatch {
  readonly layerId?: string;
  readonly tool?: CanvasStroke["tool"];
  readonly color?: string;
  readonly width?: number;
  readonly opacity?: number;
  readonly target?: CanvasStroke["target"] | null;
  readonly anchor?: CanvasStroke["anchor"] | null;
}

/** Persisted absolute node position move entry. */
export interface CanvasNodeMove {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/** Union of deterministic undoable Canvas commands. */
export type CanvasCommand =
  | { readonly type: "node/add"; readonly node: CanvasNode }
  | {
      readonly type: "node/update";
      readonly id: string;
      readonly patch: CanvasNodePatch;
    }
  | {
      readonly type: "node/move";
      readonly moves: readonly CanvasNodeMove[];
    }
  | {
      readonly type: "node/resize";
      readonly id: string;
      readonly width?: number;
      readonly height?: number;
      readonly x?: number;
      readonly y?: number;
    }
  | { readonly type: "node/delete"; readonly ids: readonly string[] }
  | {
      readonly type: "node/zorder";
      readonly updates: readonly {
        readonly id: string;
        readonly zIndex: number;
      }[];
    }
  | {
      readonly type: "node/parent";
      readonly ids: readonly string[];
      readonly parentId: string | null;
    }
  | { readonly type: "edge/add"; readonly edge: CanvasEdge }
  | {
      readonly type: "edge/update";
      readonly id: string;
      readonly patch: CanvasEdgePatch;
    }
  | { readonly type: "edge/delete"; readonly ids: readonly string[] }
  | { readonly type: "layer/add"; readonly layer: CanvasLayer }
  | {
      readonly type: "layer/update";
      readonly id: string;
      readonly patch: CanvasLayerPatch;
    }
  | { readonly type: "resource/add"; readonly resource: CanvasResource }
  | { readonly type: "resource/remove"; readonly ids: readonly string[] }
  | { readonly type: "ink/add"; readonly stroke: CanvasStroke }
  | {
      readonly type: "ink/update";
      readonly id: string;
      readonly patch: CanvasStrokePatch;
    }
  | {
      readonly type: "ink/style";
      readonly ids: readonly string[];
      readonly patch: CanvasStrokePatch;
    }
  | {
      readonly type: "ink/move";
      readonly ids: readonly string[];
      readonly dx: number;
      readonly dy: number;
    }
  | { readonly type: "ink/delete"; readonly ids: readonly string[] }
  | {
      readonly type: "batch";
      readonly label?: string;
      readonly commands: readonly CanvasCommand[];
    };

/** One changed element record in a deterministic document diff. */
export interface CanvasDocumentChange {
  readonly kind: "node" | "edge" | "layer" | "resource" | "stroke";
  readonly id: string;
  readonly action: "added" | "removed" | "updated";
}

/** Deterministic diff between two Canvas documents. */
export interface CanvasDocumentDiff {
  readonly beforeSnapshot: string;
  readonly afterSnapshot: string;
  readonly changes: readonly CanvasDocumentChange[];
  readonly unchanged: boolean;
}

/** One undo/redo history record. */
export interface CanvasHistoryEntry {
  readonly label: string;
  readonly command: CanvasCommand;
  readonly beforeSnapshot: string;
  readonly afterSnapshot: string;
  readonly diff: CanvasDocumentDiff;
}

/** Canonical stable JSON stringify with recursively sorted object keys. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort((left, right) =>
    left.localeCompare(right),
  );
  const parts: string[] = [];
  for (const key of keys) {
    const child = record[key];
    if (child === undefined) {
      continue;
    }
    parts.push(`${JSON.stringify(key)}:${stableStringify(child)}`);
  }
  return `{${parts.join(",")}}`;
}

/** Returns a deterministic snapshot string for a Canvas document. */
export function snapshotCanvasDocument(document: CanvasDocument): string {
  return stableStringify(document);
}

function indexById<T extends { readonly id: string }>(
  items: readonly T[],
): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]));
}

function diffCollection<T extends { readonly id: string }>(
  kind: CanvasDocumentChange["kind"],
  before: readonly T[],
  after: readonly T[],
  out: CanvasDocumentChange[],
): void {
  const beforeMap = indexById(before);
  const afterMap = indexById(after);
  for (const [id, beforeItem] of beforeMap) {
    const afterItem = afterMap.get(id);
    if (afterItem === undefined) {
      out.push({ kind, id, action: "removed" });
    } else if (stableStringify(beforeItem) !== stableStringify(afterItem)) {
      out.push({ kind, id, action: "updated" });
    }
  }
  for (const id of afterMap.keys()) {
    if (!beforeMap.has(id)) {
      out.push({ kind, id, action: "added" });
    }
  }
}

/**
 * Computes a deterministic structural diff between two Canvas documents.
 *
 * Time complexity: `O(E)` over element count and payload size. Space `O(E)`.
 */
export function diffCanvasDocuments(
  before: CanvasDocument,
  after: CanvasDocument,
): CanvasDocumentDiff {
  const beforeSnapshot = snapshotCanvasDocument(before);
  const afterSnapshot = snapshotCanvasDocument(after);
  if (beforeSnapshot === afterSnapshot) {
    return {
      beforeSnapshot,
      afterSnapshot,
      changes: [],
      unchanged: true,
    };
  }
  const changes: CanvasDocumentChange[] = [];
  diffCollection("node", before.nodes, after.nodes, changes);
  diffCollection("edge", before.edges, after.edges, changes);
  diffCollection("layer", before.layers, after.layers, changes);
  diffCollection("resource", before.resources, after.resources, changes);
  diffCollection("stroke", before.strokes, after.strokes, changes);
  const topLevelChanged =
    stableStringify({
      id: before.id,
      title: before.title,
      extensions: before.extensions,
      unknown: Object.fromEntries(
        Object.entries(before).filter(
          ([key]) =>
            ![
              "nodes",
              "edges",
              "layers",
              "resources",
              "strokes",
              "id",
              "title",
              "extensions",
            ].includes(key),
        ),
      ),
    }) !==
    stableStringify({
      id: after.id,
      title: after.title,
      extensions: after.extensions,
      unknown: Object.fromEntries(
        Object.entries(after).filter(
          ([key]) =>
            ![
              "nodes",
              "edges",
              "layers",
              "resources",
              "strokes",
              "id",
              "title",
              "extensions",
            ].includes(key),
        ),
      ),
    });
  return {
    beforeSnapshot,
    afterSnapshot,
    changes,
    unchanged: changes.length === 0 && !topLevelChanged,
  };
}

function normalizeForUpdate<T extends { readonly id: string }>(
  items: readonly T[],
  id: string,
  targetType: string,
): { readonly items: readonly T[]; readonly index: number } {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) {
    throw new CanvasDocumentError(
      "MISSING_REFERENCE",
      `${targetType} "${id}" does not exist.`,
    );
  }
  return { items, index };
}

function updateCollectionItem<T extends { readonly id: string }>(
  items: readonly T[],
  id: string,
  updater: (item: T) => T,
  targetType: string,
): readonly T[] {
  const { index } = normalizeForUpdate(items, id, targetType);
  return items.map((item, itemIndex) =>
    itemIndex === index ? updater(item) : item,
  );
}

function mergeNodePatch(node: CanvasNode, patch: CanvasNodePatch): CanvasNode {
  const data =
    patch.data !== undefined ? { ...node.data, ...patch.data } : node.data;
  const next: Record<string, unknown> = {
    ...node,
    ...(patch.position !== undefined
      ? { position: { ...patch.position } }
      : {}),
    ...(patch.size !== undefined ? { size: { ...patch.size } } : {}),
    ...(patch.zIndex !== undefined ? { zIndex: patch.zIndex } : {}),
    ...(patch.layerId !== undefined ? { layerId: patch.layerId } : {}),
    ...(patch.ports !== undefined ? { ports: patch.ports } : {}),
    ...(patch.style !== undefined
      ? { style: { ...(node.style ?? {}), ...patch.style } }
      : {}),
    data,
  };
  if (patch.parentId === null) {
    delete next.parentId;
  } else if (patch.parentId !== undefined) {
    next.parentId = patch.parentId;
  }
  return next as unknown as CanvasNode;
}

function mergeEdgePatch(edge: CanvasEdge, patch: CanvasEdgePatch): CanvasEdge {
  const next: Record<string, unknown> = { ...edge };
  if (patch.source !== undefined) {
    next.source = patch.source;
  }
  if (patch.target !== undefined) {
    next.target = patch.target;
  }
  if (patch.sourcePort === null) {
    delete next.sourcePort;
  } else if (patch.sourcePort !== undefined) {
    next.sourcePort = patch.sourcePort;
  }
  if (patch.targetPort === null) {
    delete next.targetPort;
  } else if (patch.targetPort !== undefined) {
    next.targetPort = patch.targetPort;
  }
  if (patch.type !== undefined) {
    next.type = patch.type;
  }
  if (patch.label === null) {
    delete next.label;
  } else if (patch.label !== undefined) {
    next.label = patch.label;
  }
  if (patch.dataType === null) {
    delete next.dataType;
  } else if (patch.dataType !== undefined) {
    next.dataType = patch.dataType;
  }
  if (patch.layerId !== undefined) {
    next.layerId = patch.layerId;
  }
  if (patch.style !== undefined) {
    next.style = { ...(edge.style ?? {}), ...patch.style };
  }
  return next as unknown as CanvasEdge;
}

function mergeLayerPatch(
  layer: CanvasLayer,
  patch: CanvasLayerPatch,
): CanvasLayer {
  return {
    ...layer,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.order !== undefined ? { order: patch.order } : {}),
    ...(patch.visible !== undefined ? { visible: patch.visible } : {}),
    ...(patch.locked !== undefined ? { locked: patch.locked } : {}),
    ...(patch.opacity !== undefined ? { opacity: patch.opacity } : {}),
    ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
  };
}

function mergeStrokePatch(
  stroke: CanvasStroke,
  patch: CanvasStrokePatch,
): CanvasStroke {
  const next: Record<string, unknown> = {
    ...stroke,
    ...(patch.layerId !== undefined ? { layerId: patch.layerId } : {}),
    ...(patch.tool !== undefined ? { tool: patch.tool } : {}),
    ...(patch.color !== undefined ? { color: patch.color } : {}),
    ...(patch.width !== undefined ? { width: patch.width } : {}),
    ...(patch.opacity !== undefined ? { opacity: patch.opacity } : {}),
  };
  if (patch.target === undefined) {
    // keep existing
  } else if (patch.target === null) {
    delete next.target;
  } else {
    next.target = patch.target;
  }
  if (patch.anchor === undefined) {
    // keep existing
  } else if (patch.anchor === null) {
    delete next.anchor;
  } else {
    next.anchor = patch.anchor;
  }
  return next as unknown as CanvasStroke;
}

function assertUniqueId<T extends { readonly id: string }>(
  items: readonly T[],
  id: string,
  kind: string,
): void {
  if (items.some((item) => item.id === id)) {
    throw new CanvasDocumentError(
      "DUPLICATE_ID",
      `${kind} "${id}" already exists.`,
    );
  }
}

/**
 * Applies one deterministic immutable command to a Canvas document and returns
 * the next validated document. Unknown fields/types are preserved.
 *
 * Time complexity: `O(E)` over document elements per applied command.
 * Space complexity: `O(E)` for the new immutable snapshot.
 *
 * @param document Current valid document.
 * @param command Single undoable operation.
 * @returns Next validated document snapshot.
 * @throws {CanvasDocumentError} If command targets are missing or produce invalid data.
 */
export function applyCanvasCommand(
  document: CanvasDocument,
  command: CanvasCommand,
): CanvasDocument {
  assertValidCanvasDocument(document);
  let next: CanvasDocument;
  switch (command.type) {
    case "node/add": {
      assertUniqueId(document.nodes, command.node.id, "Node");
      next = { ...document, nodes: [...document.nodes, command.node] };
      break;
    }
    case "node/update": {
      next = {
        ...document,
        nodes: updateCollectionItem(
          document.nodes,
          command.id,
          (node) => mergeNodePatch(node, command.patch),
          "Node",
        ),
      };
      break;
    }
    case "node/move": {
      const updates = new Map(
        command.moves.map((move) => [move.id, move] as const),
      );
      for (const id of updates.keys()) {
        if (!document.nodes.some((node) => node.id === id)) {
          throw new CanvasDocumentError(
            "MISSING_REFERENCE",
            `Node "${id}" does not exist.`,
          );
        }
      }
      next = {
        ...document,
        nodes: document.nodes.map((node) => {
          const move = updates.get(node.id);
          return move === undefined
            ? node
            : {
                ...node,
                position: { x: move.x, y: move.y },
              };
        }),
      };
      break;
    }
    case "node/resize": {
      next = {
        ...document,
        nodes: updateCollectionItem(
          document.nodes,
          command.id,
          (node) => ({
            ...node,
            size: {
              width: command.width ?? node.size.width,
              height: command.height ?? node.size.height,
            },
            ...(command.x !== undefined || command.y !== undefined
              ? {
                  position: {
                    x: command.x ?? node.position.x,
                    y: command.y ?? node.position.y,
                  },
                }
              : {}),
          }),
          "Node",
        ),
      };
      break;
    }
    case "node/delete": {
      const removeIds = new Set(command.ids);
      if (removeIds.size === 0) {
        return document;
      }
      const remainingNodes = document.nodes.filter(
        (node) => !removeIds.has(node.id),
      );
      const remainingNodeIds = new Set(remainingNodes.map((node) => node.id));
      const remainingEdges = document.edges.filter(
        (edge) =>
          !removeIds.has(edge.id) &&
          remainingNodeIds.has(edge.source) &&
          remainingNodeIds.has(edge.target),
      );
      const remainingStrokes = document.strokes.filter(
        (stroke) =>
          !(stroke.target?.kind === "node" && removeIds.has(stroke.target.id)),
      );
      next = {
        ...document,
        nodes: remainingNodes.map((node) =>
          node.parentId !== undefined && removeIds.has(node.parentId)
            ? (() => {
                const { parentId: _removed, ...rest } = node;
                return rest as CanvasNode;
              })()
            : node,
        ),
        edges: remainingEdges,
        strokes: remainingStrokes,
      };
      break;
    }
    case "node/zorder": {
      const updates = new Map(
        command.updates.map((item) => [item.id, item.zIndex] as const),
      );
      for (const id of updates.keys()) {
        if (!document.nodes.some((node) => node.id === id)) {
          throw new CanvasDocumentError(
            "MISSING_REFERENCE",
            `Node "${id}" does not exist.`,
          );
        }
      }
      next = {
        ...document,
        nodes: document.nodes.map((node) => {
          const zIndex = updates.get(node.id);
          return zIndex === undefined ? node : { ...node, zIndex };
        }),
      };
      break;
    }
    case "node/parent": {
      for (const id of command.ids) {
        const node = document.nodes.find((item) => item.id === id);
        if (node === undefined) {
          throw new CanvasDocumentError(
            "MISSING_REFERENCE",
            `Node "${id}" does not exist.`,
          );
        }
        if (command.parentId === id) {
          throw new CanvasDocumentError(
            "INVALID_COMMAND",
            "A group node cannot parent itself.",
          );
        }
      }
      const ids = new Set(command.ids);
      next = {
        ...document,
        nodes: document.nodes.map((node) => {
          if (!ids.has(node.id)) {
            return node;
          }
          if (command.parentId === null) {
            const { parentId: _removed, ...rest } = node;
            return rest as CanvasNode;
          }
          return { ...node, parentId: command.parentId };
        }),
      };
      break;
    }
    case "edge/add": {
      assertUniqueId(document.edges, command.edge.id, "Edge");
      next = { ...document, edges: [...document.edges, command.edge] };
      break;
    }
    case "edge/update": {
      next = {
        ...document,
        edges: updateCollectionItem(
          document.edges,
          command.id,
          (edge) => mergeEdgePatch(edge, command.patch),
          "Edge",
        ),
      };
      break;
    }
    case "edge/delete": {
      const removeIds = new Set(command.ids);
      next = {
        ...document,
        edges: document.edges.filter((edge) => !removeIds.has(edge.id)),
      };
      break;
    }
    case "layer/add": {
      assertUniqueId(document.layers, command.layer.id, "Layer");
      next = { ...document, layers: [...document.layers, command.layer] };
      break;
    }
    case "layer/update": {
      next = {
        ...document,
        layers: updateCollectionItem(
          document.layers,
          command.id,
          (layer) => mergeLayerPatch(layer, command.patch),
          "Layer",
        ),
      };
      break;
    }
    case "resource/add": {
      assertUniqueId(document.resources, command.resource.id, "Resource");
      next = {
        ...document,
        resources: [...document.resources, command.resource],
      };
      break;
    }
    case "resource/remove": {
      const removeIds = new Set(command.ids);
      next = {
        ...document,
        resources: document.resources.filter(
          (resource) => !removeIds.has(resource.id),
        ),
      };
      break;
    }
    case "ink/add": {
      assertUniqueId(document.strokes, command.stroke.id, "Stroke");
      next = {
        ...document,
        strokes: [...document.strokes, command.stroke],
      };
      break;
    }
    case "ink/update": {
      next = {
        ...document,
        strokes: updateCollectionItem(
          document.strokes,
          command.id,
          (stroke) => mergeStrokePatch(stroke, command.patch),
          "Stroke",
        ),
      };
      break;
    }
    case "ink/style": {
      const ids = new Set(command.ids);
      next = {
        ...document,
        strokes: document.strokes.map((stroke) =>
          ids.has(stroke.id) ? mergeStrokePatch(stroke, command.patch) : stroke,
        ),
      };
      break;
    }
    case "ink/move": {
      const ids = new Set(command.ids);
      next = {
        ...document,
        strokes: document.strokes.map((stroke) => {
          if (!ids.has(stroke.id)) {
            return stroke;
          }
          return {
            ...stroke,
            points: translateStrokePoints(
              stroke.points,
              command.dx,
              command.dy,
            ),
            ...(stroke.anchor !== undefined
              ? {
                  anchor: {
                    ...stroke.anchor,
                    x: stroke.anchor.x + command.dx,
                    y: stroke.anchor.y + command.dy,
                  },
                }
              : {}),
          };
        }),
      };
      break;
    }
    case "ink/delete": {
      const removeIds = new Set(command.ids);
      next = {
        ...document,
        strokes: document.strokes.filter((stroke) => !removeIds.has(stroke.id)),
      };
      break;
    }
    case "batch": {
      let current = document;
      for (const nested of command.commands) {
        current = applyCanvasCommand(current, nested);
      }
      next = current;
      break;
    }
    default: {
      const exhaustive: never = command;
      throw new CanvasDocumentError(
        "INVALID_COMMAND",
        `Unsupported Canvas command: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
  return assertValidCanvasDocument(next);
}

/** Options accepted by {@link CanvasCommandHistory}. */
export interface CanvasCommandHistoryOptions {
  /** Maximum retained undo entries. Defaults to `CANVAS_LIMITS.maxHistoryEntries`. */
  readonly maxEntries?: number;
}

/**
 * Deterministic undo/redo timeline over single Canvas commands.
 *
 * Each entry stores deterministic canonical snapshots and a structural diff.
 * Runtime viewport/tool state is never part of the document history.
 */
export class CanvasCommandHistory {
  private readonly maxEntries: number;
  private present: CanvasDocument;
  private presentSnapshot: string;
  private readonly past: CanvasHistoryEntry[] = [];
  private readonly future: CanvasHistoryEntry[] = [];

  /**
   * Creates a history timeline anchored at a valid initial document.
   *
   * @param initialDocument Initial document snapshot.
   * @param options History capacity options.
   */
  constructor(
    initialDocument: CanvasDocument,
    options: CanvasCommandHistoryOptions = {},
  ) {
    this.present = assertValidCanvasDocument(initialDocument);
    this.presentSnapshot = snapshotCanvasDocument(this.present);
    this.maxEntries =
      typeof options.maxEntries === "number" &&
      Number.isInteger(options.maxEntries) &&
      options.maxEntries > 0
        ? options.maxEntries
        : CANVAS_LIMITS.maxHistoryEntries;
  }

  /** Returns the current immutable document snapshot. */
  getDocument(): CanvasDocument {
    return this.present;
  }

  /** Returns the canonical snapshot string of the current document. */
  getSnapshot(): string {
    return this.presentSnapshot;
  }

  /** Returns true when undo entries are available. */
  canUndo(): boolean {
    return this.past.length > 0;
  }

  /** Returns true when redo entries are available. */
  canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Returns past history entries in chronological order (read-only copy). */
  getPastEntries(): readonly CanvasHistoryEntry[] {
    return [...this.past];
  }

  /** Returns future redo entries in redo order (read-only copy). */
  getFutureEntries(): readonly CanvasHistoryEntry[] {
    return [...this.future];
  }

  /** Returns the most recent undo entry, or `undefined`. */
  peekUndo(): CanvasHistoryEntry | undefined {
    return this.past[this.past.length - 1];
  }

  /** Returns the next redo entry, or `undefined`. */
  peekRedo(): CanvasHistoryEntry | undefined {
    return this.future[0];
  }

  /**
   * Applies a single command, records its deterministic snapshot diff and
   * clears the redo branch when the document changes.
   *
   * @param command Deterministic Canvas command.
   * @param options Optional human-readable label.
   * @returns Next document snapshot.
   */
  execute(
    command: CanvasCommand,
    options: { readonly label?: string } | string = {},
  ): CanvasDocument {
    const resolvedOptions =
      typeof options === "string" ? { label: options } : options;
    const nextDocument = applyCanvasCommand(this.present, command);
    const nextSnapshot = snapshotCanvasDocument(nextDocument);
    if (nextSnapshot === this.presentSnapshot) {
      return this.present;
    }
    const beforeDocument = this.present;
    const beforeSnapshot = this.presentSnapshot;
    const diff = diffCanvasDocuments(beforeDocument, nextDocument);
    const entry: CanvasHistoryEntry = {
      label:
        resolvedOptions.label ??
        (command.type === "batch" ? (command.label ?? "batch") : command.type),
      command,
      beforeSnapshot,
      afterSnapshot: nextSnapshot,
      diff,
    };
    this.past.push(entry);
    if (this.past.length > this.maxEntries) {
      this.past.splice(0, this.past.length - this.maxEntries);
    }
    this.future.length = 0;
    this.present = nextDocument;
    this.presentSnapshot = nextSnapshot;
    return this.present;
  }

  /**
   * Reverts the most recent command.
   *
   * @returns Previous document snapshot, or `null` when nothing to undo.
   */
  undo(): CanvasDocument | null {
    const entry = this.past.pop();
    if (entry === undefined) {
      return null;
    }
    const document = this.parseSnapshot(entry.beforeSnapshot);
    this.future.unshift(entry);
    this.present = document;
    this.presentSnapshot = entry.beforeSnapshot;
    return document;
  }

  /**
   * Re-applies the next undone command.
   *
   * @returns Redone document snapshot, or `null` when nothing to redo.
   */
  redo(): CanvasDocument | null {
    const entry = this.future.shift();
    if (entry === undefined) {
      return null;
    }
    const document = this.parseSnapshot(entry.afterSnapshot);
    this.past.push(entry);
    this.present = document;
    this.presentSnapshot = entry.afterSnapshot;
    return document;
  }

  /** Replaces the timeline base after an external reload/reset. */
  replaceDocument(document: CanvasDocument): void {
    const validated = assertValidCanvasDocument(document);
    this.present = validated;
    this.presentSnapshot = snapshotCanvasDocument(validated);
    this.past.length = 0;
    this.future.length = 0;
  }

  private parseSnapshot(snapshot: string): CanvasDocument {
    let parsed: unknown;
    try {
      parsed = JSON.parse(snapshot) as unknown;
    } catch {
      throw new CanvasDocumentError(
        "INVALID_DOCUMENT",
        "Canvas history snapshot is not valid JSON.",
      );
    }
    return assertValidCanvasDocument(parsed);
  }
}

/** Checks whether a command targets a valid identifier shape. */
export function isValidCommandId(id: unknown): id is string {
  return isValidCanvasId(id);
}

/** Convenience helper creating a default layer array for new documents. */
export function createCanvasDefaultLayers(): readonly CanvasLayer[] {
  return createDefaultCanvasLayers();
}

/**
 * Clamps history capacity to a positive integer bound for callers/tests.
 *
 * @param value Candidate capacity.
 * @returns Safe capacity.
 */
export function clampHistoryLimit(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    return CANVAS_LIMITS.maxHistoryEntries;
  }
  return Math.min(CANVAS_LIMITS.maxHistoryEntries, Math.floor(value));
}
