/** Axis-aligned 2D bounding box stored in {@link CanvasSpatialIndex}. */
export interface SpatialBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Input rectangle accepted by {@link CanvasSpatialIndex.query}. */
export type SpatialQueryRect =
  | SpatialBounds
  | {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };

/** Entry inserted into or bulk-loaded by {@link CanvasSpatialIndex}. */
export interface SpatialIndexEntry<T> {
  /** Stable unique identifier used for O(1) lookup on removal/update. */
  readonly id: string;
  /** World-space axis-aligned bounding box of the item. */
  readonly bounds: SpatialBounds;
  /** Indexed payload value. */
  readonly value: T;
}

interface RTreeLeaf<T> {
  readonly id: string;
  readonly value: T;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  parent: RTreeNode<T> | null;
}

interface RTreeNode<T> {
  leaf: boolean;
  height: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  parent: RTreeNode<T> | null;
  children: (RTreeNode<T> | RTreeLeaf<T>)[];
}

/** Configuration options for {@link CanvasSpatialIndex}. */
export interface CanvasSpatialIndexOptions {
  /** Maximum entries per R-tree node before splitting (defaults to `16`). */
  readonly maxEntries?: number;
}

function normalizeBounds(rect: SpatialQueryRect): SpatialBounds {
  if ("minX" in rect) {
    return {
      minX: Math.min(rect.minX, rect.maxX),
      minY: Math.min(rect.minY, rect.maxY),
      maxX: Math.max(rect.minX, rect.maxX),
      maxY: Math.max(rect.minY, rect.maxY),
    };
  }
  return {
    minX: rect.x,
    minY: rect.y,
    maxX: rect.x + Math.max(0, rect.width),
    maxY: rect.y + Math.max(0, rect.height),
  };
}

function intersects(
  ax1: number,
  ay1: number,
  ax2: number,
  ay2: number,
  bx1: number,
  by1: number,
  bx2: number,
  by2: number,
): boolean {
  return ax1 <= bx2 && ax2 >= bx1 && ay1 <= by2 && ay2 >= by1;
}

function bboxArea(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): number {
  return Math.max(0, maxX - minX) * Math.max(0, maxY - minY);
}

function enlargedArea(
  node: RTreeNode<TNodePlaceholder>,
  entry: SpatialBounds,
): number {
  const minX = Math.min(node.minX, entry.minX);
  const minY = Math.min(node.minY, entry.minY);
  const maxX = Math.max(node.maxX, entry.maxX);
  const maxY = Math.max(node.maxY, entry.maxY);
  return (
    bboxArea(minX, minY, maxX, maxY) -
    bboxArea(node.minX, node.minY, node.maxX, node.maxY)
  );
}

type TNodePlaceholder = unknown;

function recalcNodeBounds<T>(node: RTreeNode<T>): void {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const child of node.children) {
    if (child.minX < minX) minX = child.minX;
    if (child.minY < minY) minY = child.minY;
    if (child.maxX > maxX) maxX = child.maxX;
    if (child.maxY > maxY) maxY = child.maxY;
  }
  node.minX = minX;
  node.minY = minY;
  node.maxX = maxX;
  node.maxY = maxY;
}

function extendBounds<T>(node: RTreeNode<T>, bounds: SpatialBounds): void {
  if (bounds.minX < node.minX) node.minX = bounds.minX;
  if (bounds.minY < node.minY) node.minY = bounds.minY;
  if (bounds.maxX > node.maxX) node.maxX = bounds.maxX;
  if (bounds.maxY > node.maxY) node.maxY = bounds.maxY;
}

/**
 * Zero-dependency 2D R-tree spatial index with Sort-Tile-Recursive (STR) bulk
 * loading and incremental insert/remove support.
 *
 * Complexity:
 * - Bulk {@link rebuild}: `O(N log N)` time, `O(N)` space.
 * - {@link query} / {@link queryPoint}: `O(log N + K)` expected time for `K` hits.
 * - {@link insert} / {@link remove}: `O(log N)` amortized time.
 *
 * @typeParam T Indexed item payload type.
 */
export class CanvasSpatialIndex<T> {
  private readonly maxEntries: number;
  private readonly minEntries: number;
  private readonly entriesById = new Map<string, RTreeLeaf<T>>();
  private root: RTreeNode<T>;

  /**
   * Creates an empty spatial index.
   *
   * @param options Optional tree fan-out configuration.
   */
  constructor(options: CanvasSpatialIndexOptions = {}) {
    this.maxEntries = Math.max(4, Math.floor(options.maxEntries ?? 16));
    this.minEntries = Math.max(2, Math.floor(this.maxEntries * 0.4));
    this.root = this.createNode(true, 1);
  }

  /** Number of indexed entries currently stored. */
  get size(): number {
    return this.entriesById.size;
  }

  /**
   * Removes all indexed entries and resets the tree root.
   *
   * Time complexity: `O(1)`. Space complexity: `O(1)`.
   */
  clear(): void {
    this.entriesById.clear();
    this.root = this.createNode(true, 1);
  }

  /**
   * Rebuilds the entire R-tree from scratch using STR bulk loading for tight
   * node bounding boxes and optimal query performance.
   *
   * Time complexity: `O(N log N)`. Space complexity: `O(N)`.
   *
   * @param entries Collection of entries to index.
   */
  rebuild(entries: readonly SpatialIndexEntry<T>[]): void {
    this.entriesById.clear();
    if (entries.length === 0) {
      this.root = this.createNode(true, 1);
      return;
    }
    const leaves: RTreeLeaf<T>[] = [];
    for (const entry of entries) {
      const existing = this.entriesById.get(entry.id);
      if (existing !== undefined) {
        continue;
      }
      const bounds = normalizeBounds(entry.bounds);
      const leaf: RTreeLeaf<T> = {
        id: entry.id,
        value: entry.value,
        minX: bounds.minX,
        minY: bounds.minY,
        maxX: bounds.maxX,
        maxY: bounds.maxY,
        parent: null,
      };
      this.entriesById.set(entry.id, leaf);
      leaves.push(leaf);
    }
    if (leaves.length <= this.maxEntries) {
      const root = this.createNode(true, 1);
      for (const leaf of leaves) {
        leaf.parent = root;
        root.children.push(leaf);
      }
      recalcNodeBounds(root);
      this.root = root;
      return;
    }
    this.root = this.buildSTR(leaves, 0, leaves.length - 1, 0);
  }

  /**
   * Inserts or replaces one entry by `id`.
   *
   * Time complexity: `O(log N)` amortized. Space complexity: `O(1)`.
   *
   * @param id Stable unique item identifier.
   * @param bounds World-space axis-aligned bounding box.
   * @param value Payload value to return from queries.
   */
  insert(id: string, bounds: SpatialBounds, value: T): void {
    if (this.entriesById.has(id)) {
      this.remove(id);
    }
    const normalized = normalizeBounds(bounds);
    const leaf: RTreeLeaf<T> = {
      id,
      value,
      minX: normalized.minX,
      minY: normalized.minY,
      maxX: normalized.maxX,
      maxY: normalized.maxY,
      parent: null,
    };
    this.entriesById.set(id, leaf);

    const path: RTreeNode<T>[] = [];
    let current = this.root;
    while (true) {
      path.push(current);
      if (current.leaf) {
        break;
      }
      current = this.chooseSubtree(current, normalized);
    }
    leaf.parent = current;
    current.children.push(leaf);
    extendBounds(current, normalized);

    let level = path.length - 1;
    while (level >= 0) {
      const node = path[level];
      if (node === undefined) {
        break;
      }
      if (node.children.length > this.maxEntries) {
        this.split(path, level);
      } else {
        extendBounds(node, normalized);
      }
      level -= 1;
    }
  }

  /**
   * Removes an entry by `id` if present.
   *
   * Time complexity: `O(log N)` amortized. Space complexity: `O(1)`.
   *
   * @param id Identifier previously passed to {@link insert} or {@link rebuild}.
   * @returns `true` when the entry existed and was removed.
   */
  remove(id: string): boolean {
    const leaf = this.entriesById.get(id);
    if (leaf === undefined) {
      return false;
    }
    this.entriesById.delete(id);
    const parent = leaf.parent;
    if (parent === null) {
      return true;
    }
    const index = parent.children.indexOf(leaf);
    if (index >= 0) {
      parent.children.splice(index, 1);
    }
    leaf.parent = null;

    let node: RTreeNode<T> | null = parent;
    while (node !== null) {
      const nodeParent: RTreeNode<T> | null = node.parent;
      if (node.children.length === 0 && nodeParent !== null) {
        const siblingIndex = nodeParent.children.indexOf(node);
        if (siblingIndex >= 0) {
          nodeParent.children.splice(siblingIndex, 1);
        }
        node.parent = null;
      } else if (node.children.length > 0) {
        recalcNodeBounds(node);
      }
      node = nodeParent;
    }

    if (this.root.children.length === 0) {
      this.root.leaf = true;
      this.root.height = 1;
      this.root.minX = Number.POSITIVE_INFINITY;
      this.root.minY = Number.POSITIVE_INFINITY;
      this.root.maxX = Number.NEGATIVE_INFINITY;
      this.root.maxY = Number.NEGATIVE_INFINITY;
    } else if (!this.root.leaf && this.root.children.length === 1) {
      const only = this.root.children[0] as RTreeNode<T>;
      only.parent = null;
      this.root = only;
    }
    return true;
  }

  /**
   * Returns all payloads whose bounding box intersects `rect`.
   *
   * Time complexity: `O(log N + K)` expected for `K` hits.
   *
   * @param rect Query rectangle in world coordinates.
   * @returns Unordered list of matching payloads.
   */
  query(rect: SpatialQueryRect): T[] {
    if (this.entriesById.size === 0) {
      return [];
    }
    const bounds = normalizeBounds(rect);
    const results: T[] = [];
    const stack: RTreeNode<T>[] = [this.root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (node === undefined) {
        continue;
      }
      if (
        !intersects(
          node.minX,
          node.minY,
          node.maxX,
          node.maxY,
          bounds.minX,
          bounds.minY,
          bounds.maxX,
          bounds.maxY,
        )
      ) {
        continue;
      }
      if (node.leaf) {
        for (const child of node.children) {
          if (
            intersects(
              child.minX,
              child.minY,
              child.maxX,
              child.maxY,
              bounds.minX,
              bounds.minY,
              bounds.maxX,
              bounds.maxY,
            )
          ) {
            results.push((child as RTreeLeaf<T>).value);
          }
        }
      } else {
        for (const child of node.children) {
          if (
            intersects(
              child.minX,
              child.minY,
              child.maxX,
              child.maxY,
              bounds.minX,
              bounds.minY,
              bounds.maxX,
              bounds.maxY,
            )
          ) {
            stack.push(child as RTreeNode<T>);
          }
        }
      }
    }
    return results;
  }

  /**
   * Returns all payloads whose bounding box contains `point` expanded by
   * `margin`.
   *
   * Time complexity: `O(log N + K)` expected for `K` hits.
   *
   * @param point Query center in world coordinates.
   * @param margin Non-negative padding radius around `point`.
   * @returns Unordered list of matching payloads.
   */
  queryPoint(
    point: { readonly x: number; readonly y: number },
    margin = 0,
  ): T[] {
    const pad = Math.max(0, Number.isFinite(margin) ? margin : 0);
    return this.query({
      minX: point.x - pad,
      minY: point.y - pad,
      maxX: point.x + pad,
      maxY: point.y + pad,
    });
  }

  private createNode(leaf: boolean, height: number): RTreeNode<T> {
    return {
      leaf,
      height,
      minX: Number.POSITIVE_INFINITY,
      minY: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      maxY: Number.NEGATIVE_INFINITY,
      parent: null,
      children: [],
    };
  }

  private chooseSubtree(
    node: RTreeNode<T>,
    bounds: SpatialBounds,
  ): RTreeNode<T> {
    let bestChild = node.children[0] as RTreeNode<T>;
    let bestEnlargement = Number.POSITIVE_INFINITY;
    let bestArea = Number.POSITIVE_INFINITY;
    for (const raw of node.children) {
      const child = raw as RTreeNode<T>;
      const area = bboxArea(child.minX, child.minY, child.maxX, child.maxY);
      const enlargement = enlargedArea(
        child as unknown as RTreeNode<TNodePlaceholder>,
        bounds,
      );
      if (
        enlargement < bestEnlargement ||
        (enlargement === bestEnlargement && area < bestArea)
      ) {
        bestEnlargement = enlargement;
        bestArea = area;
        bestChild = child;
      }
    }
    return bestChild;
  }

  private split(path: RTreeNode<T>[], level: number): void {
    const node = path[level];
    if (node === undefined) {
      return;
    }
    const count = node.children.length;
    const splitIndex = this.chooseSplitIndex(node);
    const sibling = this.createNode(node.leaf, node.height);
    const moved = node.children.splice(splitIndex, count - splitIndex);
    for (const child of moved) {
      child.parent = sibling;
      sibling.children.push(child);
    }
    recalcNodeBounds(node);
    recalcNodeBounds(sibling);

    if (level > 0) {
      const parent = path[level - 1];
      if (parent !== undefined) {
        sibling.parent = parent;
        parent.children.push(sibling);
      }
    } else {
      const newRoot = this.createNode(false, node.height + 1);
      node.parent = newRoot;
      sibling.parent = newRoot;
      newRoot.children.push(node, sibling);
      recalcNodeBounds(newRoot);
      this.root = newRoot;
    }
  }

  private chooseSplitIndex(node: RTreeNode<T>): number {
    const byX = [...node.children].sort((a, b) => a.minX - b.minX);
    const byY = [...node.children].sort((a, b) => a.minY - b.minY);
    const marginX = this.axisSplitMargin(byX);
    const marginY = this.axisSplitMargin(byY);
    node.children = marginX <= marginY ? byX : byY;

    const min = this.minEntries;
    const total = node.children.length;
    let bestIndex = Math.floor(total / 2);
    let bestOverlap = Number.POSITIVE_INFINITY;
    let bestArea = Number.POSITIVE_INFINITY;
    for (let i = min; i <= total - min; i += 1) {
      const left = this.rangeBounds(node.children, 0, i);
      const right = this.rangeBounds(node.children, i, total);
      const ox = Math.max(
        0,
        Math.min(left.maxX, right.maxX) - Math.max(left.minX, right.minX),
      );
      const oy = Math.max(
        0,
        Math.min(left.maxY, right.maxY) - Math.max(left.minY, right.minY),
      );
      const overlap = ox * oy;
      const area =
        bboxArea(left.minX, left.minY, left.maxX, left.maxY) +
        bboxArea(right.minX, right.minY, right.maxX, right.maxY);
      if (
        overlap < bestOverlap ||
        (overlap === bestOverlap && area < bestArea)
      ) {
        bestOverlap = overlap;
        bestArea = area;
        bestIndex = i;
      }
    }
    return bestIndex;
  }

  private axisSplitMargin(
    children: readonly (RTreeNode<T> | RTreeLeaf<T>)[],
  ): number {
    const min = this.minEntries;
    const total = children.length;
    let margin = 0;
    for (let i = min; i <= total - min; i += 1) {
      const left = this.rangeBounds(children, 0, i);
      const right = this.rangeBounds(children, i, total);
      margin +=
        left.maxX -
        left.minX +
        (left.maxY - left.minY) +
        (right.maxX - right.minX) +
        (right.maxY - right.minY);
    }
    return margin;
  }

  private rangeBounds(
    children: readonly (RTreeNode<T> | RTreeLeaf<T>)[],
    start: number,
    end: number,
  ): SpatialBounds {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (let i = start; i < end; i += 1) {
      const c = children[i];
      if (c === undefined) {
        continue;
      }
      if (c.minX < minX) minX = c.minX;
      if (c.minY < minY) minY = c.minY;
      if (c.maxX > maxX) maxX = c.maxX;
      if (c.maxY > maxY) maxY = c.maxY;
    }
    return { minX, minY, maxX, maxY };
  }

  private buildSTR(
    items: RTreeLeaf<T>[],
    left: number,
    right: number,
    height: number,
  ): RTreeNode<T> {
    const count = right - left + 1;
    let targetHeight = height;
    let maxEntries = this.maxEntries;
    if (targetHeight === 0) {
      targetHeight = Math.ceil(Math.log(count) / Math.log(maxEntries));
      maxEntries = Math.ceil(
        count / Math.pow(maxEntries, Math.max(0, targetHeight - 1)),
      );
    }
    if (count <= maxEntries) {
      const node = this.createNode(true, 1);
      for (let i = left; i <= right; i += 1) {
        const leaf = items[i];
        if (leaf !== undefined) {
          leaf.parent = node;
          node.children.push(leaf);
        }
      }
      recalcNodeBounds(node);
      return node;
    }
    const slice = items.slice(left, right + 1);
    slice.sort((a, b) => a.minX - b.minX);
    const numSlices = Math.ceil(Math.sqrt(Math.ceil(count / maxEntries)));
    const sliceSize = Math.ceil(count / numSlices);
    const node = this.createNode(false, targetHeight);
    for (let s = 0; s < slice.length; s += sliceSize) {
      const sub = slice.slice(s, s + sliceSize);
      sub.sort((a, b) => a.minY - b.minY);
      const chunkSize = Math.ceil(sub.length / Math.max(1, numSlices));
      for (let c = 0; c < sub.length; c += chunkSize) {
        const chunk = sub.slice(c, c + chunkSize);
        if (chunk.length === 0) {
          continue;
        }
        const child = this.buildSTR(
          chunk,
          0,
          chunk.length - 1,
          targetHeight - 1,
        );
        child.parent = node;
        node.children.push(child);
      }
    }
    recalcNodeBounds(node);
    return node;
  }
}
