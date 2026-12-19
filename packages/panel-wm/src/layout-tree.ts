import {
  LAYOUT_MAX_RATIO,
  LAYOUT_MIN_RATIO,
  type DockZone,
  type LayoutNode,
  type PanelKind,
  type PanelLeafNode,
  type PanelSplitNode,
  type PanelTabItem,
  type SplitAxis,
  type WorkspaceLayoutState,
} from "./types.ts";

/** Optional configuration accepted by `createDefaultWorkspaceLayout`. */
export interface DefaultWorkspaceLayoutOptions {
  readonly primaryTab?: PanelTabItem;
  readonly scratchpadTabs?: readonly PanelTabItem[];
  readonly sidebarRatio?: number;
  readonly inspectorRatio?: number;
}

/** Optional metadata passed to `ensurePanelVisible`. */
export interface EnsurePanelVisibleOptions {
  readonly key?: string;
  readonly title?: string;
  readonly notePath?: string;
  readonly closable?: boolean;
}

const DEFAULT_PANEL_TITLES: Readonly<Record<PanelKind, string>> = {
  explorer: "Vault Explorer",
  notes: "Knowledge View",
  graph: "2D Knowledge Graph",
  canvas: "Canvas",
  workflow: "Workflow",
  reader: "Reader",
  evidence: "QCCE Evidence",
  agents: "Agent Multiplexer",
  inspector: "Context Inspector",
  terminal: "Agent Terminal",
};

/**
 * Clamps a normalized split ratio within `[min, max]`, falling back to `0.5`
 * when the supplied value is non-finite.
 *
 * @param ratio Candidate normalized split ratio.
 * @param min Lower bound inclusive (defaults to `LAYOUT_MIN_RATIO`).
 * @param max Upper bound inclusive (defaults to `LAYOUT_MAX_RATIO`).
 * @returns Clamped ratio rounded to 4 decimal places.
 */
export function clampSplitRatio(
  ratio: number,
  min = LAYOUT_MIN_RATIO,
  max = LAYOUT_MAX_RATIO,
): number {
  const safeMin = Number.isFinite(min) ? min : LAYOUT_MIN_RATIO;
  const safeMax = Number.isFinite(max) ? max : LAYOUT_MAX_RATIO;
  const lower = Math.min(safeMin, safeMax);
  const upper = Math.max(safeMin, safeMax);
  if (!Number.isFinite(ratio)) {
    return Math.min(upper, Math.max(lower, 0.5));
  }
  const clamped = Math.min(upper, Math.max(lower, ratio));
  return Math.round(clamped * 10000) / 10000;
}

/**
 * Builds the default single-leaf workspace layout together with initial quick
 * scratchpad tabs (`Notes`, `Agents`, `Terminal`).
 *
 * @param options Optional initial primary tab, scratchpad tabs, and sidebar ratios.
 * @returns Immutable initial `WorkspaceLayoutState`.
 */
export function createDefaultWorkspaceLayout(
  options: DefaultWorkspaceLayoutOptions = {},
): WorkspaceLayoutState {
  const primaryTab: PanelTabItem = options.primaryTab ?? {
    key: "tab-notes",
    kind: "notes",
    title: DEFAULT_PANEL_TITLES.notes,
    closable: false,
  };
  const scratchpadTabs: readonly PanelTabItem[] = options.scratchpadTabs ?? [
    {
      key: "scratch-notes",
      kind: "notes",
      title: "Quick Notes",
      closable: true,
    },
    {
      key: "scratch-agents",
      kind: "agents",
      title: "Agents",
      closable: true,
    },
    {
      key: "scratch-terminal",
      kind: "terminal",
      title: "Terminal",
      closable: true,
    },
  ];
  const rootLeaf: PanelLeafNode = {
    type: "leaf",
    id: "leaf-1",
    tabs: [primaryTab],
    activeTabKey: primaryTab.key,
  };
  return {
    root: rootLeaf,
    focusedLeafId: rootLeaf.id,
    zoomedLeafId: null,
    floatingPanels: [],
    scratchpadOpen: false,
    scratchpadTabs,
    activeScratchpadTabKey: scratchpadTabs[0]?.key ?? null,
    sidebarRatio: clampSplitRatio(options.sidebarRatio ?? 0.2, 0.12, 0.4),
    inspectorRatio: clampSplitRatio(options.inspectorRatio ?? 0.21, 0.12, 0.4),
    nextNodeSeq: 2,
  };
}

/**
 * Locates a `PanelLeafNode` by its stable `leafId`.
 *
 * Complexity: Time `O(N)`, Space `O(H)` where `N` is node count and `H` is tree height.
 *
 * @param root Root node of the binary layout tree.
 * @param leafId Identifier of the target leaf.
 * @returns Matching `PanelLeafNode`, or `null` if absent.
 */
export function findLeafById(
  root: LayoutNode,
  leafId: string,
): PanelLeafNode | null {
  if (root.type === "leaf") {
    return root.id === leafId ? root : null;
  }
  return findLeafById(root.first, leafId) ?? findLeafById(root.second, leafId);
}

/**
 * Locates the first `PanelLeafNode` containing at least one tab with the given
 * `PanelKind` (preferring a leaf whose active tab matches `kind`).
 *
 * Complexity: Time `O(N * T)`, Space `O(N)` where `N` is leaf count and `T` is tabs per leaf.
 *
 * @param root Root node of the binary layout tree.
 * @param kind Panel kind to search for.
 * @returns First matching `PanelLeafNode`, or `null` if none host `kind`.
 */
export function findLeafByPanelKind(
  root: LayoutNode,
  kind: PanelKind,
): PanelLeafNode | null {
  const leaves = collectLeaves(root);
  for (const leaf of leaves) {
    const active = leaf.tabs.find((tab) => tab.key === leaf.activeTabKey);
    if (active?.kind === kind) {
      return leaf;
    }
  }
  for (const leaf of leaves) {
    if (leaf.tabs.some((tab) => tab.kind === kind)) {
      return leaf;
    }
  }
  return null;
}

/**
 * Collects all `PanelLeafNode` instances in left-to-right / top-to-bottom order.
 *
 * Complexity: Time `O(N)`, Space `O(N)` where `N` is total tree node count.
 *
 * @param root Root node of the binary layout tree.
 * @returns Ordered readonly array of all leaves.
 */
export function collectLeaves(root: LayoutNode): readonly PanelLeafNode[] {
  const out: PanelLeafNode[] = [];
  const visit = (node: LayoutNode): void => {
    if (node.type === "leaf") {
      out.push(node);
      return;
    }
    visit(node.first);
    visit(node.second);
  };
  visit(root);
  return out;
}

function updateSplitInTree(
  node: LayoutNode,
  splitId: string,
  nextRatio: number,
): LayoutNode {
  if (node.type === "leaf") {
    return node;
  }
  if (node.id === splitId) {
    return node.ratio === nextRatio ? node : { ...node, ratio: nextRatio };
  }
  const nextFirst = updateSplitInTree(node.first, splitId, nextRatio);
  const nextSecond = updateSplitInTree(node.second, splitId, nextRatio);
  if (nextFirst === node.first && nextSecond === node.second) {
    return node;
  }
  return {
    ...node,
    first: nextFirst,
    second: nextSecond,
  };
}

/**
 * Updates the split ratio for a `PanelSplitNode` identified by `splitId`,
 * clamping the ratio safely within `[LAYOUT_MIN_RATIO, LAYOUT_MAX_RATIO]`.
 *
 * Complexity: Time `O(N)`, Space `O(H)`.
 *
 * @param state Current workspace layout state.
 * @param splitId Identifier of the target split node.
 * @param nextRatio Candidate normalized ratio for the `first` child.
 * @returns Updated `WorkspaceLayoutState` (or `state` unchanged if `splitId` is not found).
 */
export function resizeSplitRatio(
  state: WorkspaceLayoutState,
  splitId: string,
  nextRatio: number,
): WorkspaceLayoutState {
  const clamped = clampSplitRatio(nextRatio);
  const nextRoot = updateSplitInTree(state.root, splitId, clamped);
  if (nextRoot === state.root) {
    return state;
  }
  return {
    ...state,
    root: nextRoot,
  };
}

/**
 * Finds the nearest ancestor `PanelSplitNode` matching `axis` for a given leaf.
 * Used by Hyprland-style `Mod + Right-Drag` 2D resizing to adjust horizontal
 * and vertical splits simultaneously.
 *
 * Complexity: Time `O(N)`, Space `O(H)`.
 *
 * @param root Root node of the binary layout tree.
 * @param leafId Identifier of the leaf whose ancestor split should be located.
 * @param axis Desired split axis (`"horizontal"` or `"vertical"`).
 * @returns Deepest matching split ID, or `null` if no ancestor matches `axis`.
 */
export function findNearestSplitIdForLeaf(
  root: LayoutNode,
  leafId: string,
  axis: SplitAxis,
): string | null {
  const search = (
    node: LayoutNode,
    ancestors: readonly PanelSplitNode[],
  ): string | null => {
    if (node.type === "leaf") {
      if (node.id !== leafId) {
        return null;
      }
      for (let i = ancestors.length - 1; i >= 0; i -= 1) {
        const split = ancestors[i];
        if (split !== undefined && split.axis === axis) {
          return split.id;
        }
      }
      return null;
    }
    const nextAncestors = [...ancestors, node];
    return (
      search(node.first, nextAncestors) ?? search(node.second, nextAncestors)
    );
  };
  return search(root, []);
}

function replaceLeafInTree(
  node: LayoutNode,
  leafId: string,
  replacer: (leaf: PanelLeafNode) => LayoutNode,
): LayoutNode {
  if (node.type === "leaf") {
    return node.id === leafId ? replacer(node) : node;
  }
  const nextFirst = replaceLeafInTree(node.first, leafId, replacer);
  const nextSecond = replaceLeafInTree(node.second, leafId, replacer);
  if (nextFirst === node.first && nextSecond === node.second) {
    return node;
  }
  return {
    ...node,
    first: nextFirst,
    second: nextSecond,
  };
}

function removeLeafFromTree(
  node: LayoutNode,
  leafId: string,
): LayoutNode | null {
  if (node.type === "leaf") {
    return node.id === leafId ? null : node;
  }
  const nextFirst = removeLeafFromTree(node.first, leafId);
  const nextSecond = removeLeafFromTree(node.second, leafId);
  if (nextFirst === null && nextSecond === null) {
    return null;
  }
  if (nextFirst === null) {
    return nextSecond;
  }
  if (nextSecond === null) {
    return nextFirst;
  }
  if (nextFirst === node.first && nextSecond === node.second) {
    return node;
  }
  return {
    ...node,
    first: nextFirst,
    second: nextSecond,
  };
}

/**
 * Splits a target leaf along `axis` (`"horizontal"` left/right or `"vertical"`
 * top/bottom) and places `newTab` inside the newly created sibling leaf.
 *
 * Complexity: Time `O(N)`, Space `O(H)`.
 *
 * @param state Current workspace layout state.
 * @param leafId Identifier of the leaf to split.
 * @param axis Axis of the new `PanelSplitNode`.
 * @param newTab Tab hosted inside the newly spawned leaf.
 * @param position Whether the new leaf is placed `"after"` (right/bottom) or `"before"` (left/top).
 * @param ratio Initial split ratio (clamped via `clampSplitRatio`).
 * @returns Updated `WorkspaceLayoutState` focused on the new leaf.
 */
export function splitLeaf(
  state: WorkspaceLayoutState,
  leafId: string,
  axis: SplitAxis,
  newTab: PanelTabItem,
  position: "after" | "before" = "after",
  ratio = 0.5,
): WorkspaceLayoutState {
  if (findLeafById(state.root, leafId) === null) {
    return state;
  }
  const splitId = `split-${state.nextNodeSeq}`;
  const newLeafId = `leaf-${state.nextNodeSeq + 1}`;
  const newLeaf: PanelLeafNode = {
    type: "leaf",
    id: newLeafId,
    tabs: [newTab],
    activeTabKey: newTab.key,
  };
  const clamped = clampSplitRatio(ratio);

  const nextRoot = replaceLeafInTree(state.root, leafId, (existingLeaf) => ({
    type: "split",
    id: splitId,
    axis,
    ratio: clamped,
    first: position === "before" ? newLeaf : existingLeaf,
    second: position === "before" ? existingLeaf : newLeaf,
  }));

  return {
    ...state,
    root: nextRoot,
    focusedLeafId: newLeafId,
    zoomedLeafId: null,
    nextNodeSeq: state.nextNodeSeq + 2,
  };
}

function upsertTabInLeaf(
  leaf: PanelLeafNode,
  tab: PanelTabItem,
): PanelLeafNode {
  const existingIdx = leaf.tabs.findIndex((item) => item.key === tab.key);
  if (existingIdx >= 0) {
    const nextTabs = leaf.tabs.map((item, idx) =>
      idx === existingIdx ? tab : item,
    );
    return {
      ...leaf,
      tabs: nextTabs,
      activeTabKey: tab.key,
    };
  }
  return {
    ...leaf,
    tabs: [...leaf.tabs, tab],
    activeTabKey: tab.key,
  };
}

/**
 * Focuses an existing tab inside `leafId` and updates `focusedLeafId`.
 *
 * @param state Current workspace layout state.
 * @param leafId Identifier of the leaf containing the tab.
 * @param tabKey Stable key of the tab to activate.
 * @returns Updated `WorkspaceLayoutState`.
 */
export function focusTabInLeaf(
  state: WorkspaceLayoutState,
  leafId: string,
  tabKey: string,
): WorkspaceLayoutState {
  const targetLeaf = findLeafById(state.root, leafId);
  if (targetLeaf === null) {
    return state;
  }
  if (!targetLeaf.tabs.some((tab) => tab.key === tabKey)) {
    return state;
  }
  const nextRoot = replaceLeafInTree(state.root, leafId, (leaf) =>
    leaf.activeTabKey === tabKey ? leaf : { ...leaf, activeTabKey: tabKey },
  );
  if (nextRoot === state.root && state.focusedLeafId === leafId) {
    return state;
  }
  return {
    ...state,
    root: nextRoot,
    focusedLeafId: leafId,
  };
}

/**
 * Closes a specific tab inside `leafId`, or closes the entire leaf when
 * `tabKey` is omitted (or when removing the final tab of a split leaf).
 * Automatically collapses parent `PanelSplitNode` wrappers while guaranteeing
 * at least one leaf always survives in the layout tree.
 *
 * Complexity: Time `O(N)`, Space `O(H)`.
 *
 * @param state Current workspace layout state.
 * @param leafId Identifier of the leaf to close or modify.
 * @param tabKey Optional tab key to remove from `leafId`.
 * @returns Updated `WorkspaceLayoutState` with balanced binary tree invariants.
 */
export function closeTabOrLeaf(
  state: WorkspaceLayoutState,
  leafId: string,
  tabKey?: string,
): WorkspaceLayoutState {
  const leaf = findLeafById(state.root, leafId);
  if (leaf === null) {
    return state;
  }

  const allLeaves = collectLeaves(state.root);

  if (tabKey !== undefined && leaf.tabs.length > 1) {
    const idx = leaf.tabs.findIndex((item) => item.key === tabKey);
    if (idx < 0) {
      return state;
    }
    const nextTabs = leaf.tabs.filter((item) => item.key !== tabKey);
    const fallbackTab = nextTabs[Math.max(0, idx - 1)] ?? nextTabs[0];
    if (fallbackTab === undefined) {
      return state;
    }
    const nextActiveKey =
      leaf.activeTabKey === tabKey ? fallbackTab.key : leaf.activeTabKey;
    const nextRoot = replaceLeafInTree(state.root, leafId, (current) => ({
      ...current,
      tabs: nextTabs,
      activeTabKey: nextActiveKey,
    }));
    return {
      ...state,
      root: nextRoot,
    };
  }

  // Removing the whole leaf (only permitted when at least one sibling leaf remains).
  if (allLeaves.length <= 1) {
    return state;
  }

  const nextRoot = removeLeafFromTree(state.root, leafId);
  if (nextRoot === null) {
    return state;
  }
  const survivingLeaves = collectLeaves(nextRoot);
  const nextFocusedId =
    state.focusedLeafId === leafId
      ? (survivingLeaves[0]?.id ?? state.focusedLeafId)
      : state.focusedLeafId;

  return {
    ...state,
    root: nextRoot,
    focusedLeafId: nextFocusedId,
    zoomedLeafId: state.zoomedLeafId === leafId ? null : state.zoomedLeafId,
  };
}

/**
 * Docks a tab into `targetLeafId` using one of the five spatial zones:
 * - `"center"`: opens or focuses the tab inside `targetLeafId`
 * - `"left"` / `"right"`: splits `targetLeafId` horizontally
 * - `"top"` / `"bottom"`: splits `targetLeafId` vertically
 *
 * When `sourceLeafId` is provided, the tab is moved out of `sourceLeafId`
 * cleanly (collapsing `sourceLeafId` if it becomes empty).
 *
 * Complexity: Time `O(N)`, Space `O(H)`.
 *
 * @param state Current workspace layout state.
 * @param targetLeafId Destination leaf identifier.
 * @param tab Tab item being docked.
 * @param zone Target dock zone (`"center" | "left" | "right" | "top" | "bottom"`).
 * @param sourceLeafId Optional originating leaf identifier when moving an existing tab.
 * @returns Updated `WorkspaceLayoutState`.
 */
export function dockTabIntoLeaf(
  state: WorkspaceLayoutState,
  targetLeafId: string,
  tab: PanelTabItem,
  zone: DockZone,
  sourceLeafId?: string,
): WorkspaceLayoutState {
  const initialTarget = findLeafById(state.root, targetLeafId);
  if (initialTarget === null) {
    return state;
  }

  let workingState = state;
  if (sourceLeafId !== undefined) {
    const sourceLeaf = findLeafById(workingState.root, sourceLeafId);
    if (sourceLeaf !== null) {
      if (sourceLeafId === targetLeafId) {
        if (zone === "center") {
          return focusTabInLeaf(workingState, targetLeafId, tab.key);
        }
        if (sourceLeaf.tabs.length <= 1) {
          return workingState;
        }
      }
      workingState = closeTabOrLeaf(workingState, sourceLeafId, tab.key);
    }
  }

  if (findLeafById(workingState.root, targetLeafId) === null) {
    return state;
  }

  if (zone === "center") {
    const nextRoot = replaceLeafInTree(
      workingState.root,
      targetLeafId,
      (leaf) => upsertTabInLeaf(leaf, tab),
    );
    return {
      ...workingState,
      root: nextRoot,
      focusedLeafId: targetLeafId,
    };
  }

  const axis: SplitAxis =
    zone === "left" || zone === "right" ? "horizontal" : "vertical";
  const position: "before" | "after" =
    zone === "left" || zone === "top" ? "before" : "after";

  return splitLeaf(workingState, targetLeafId, axis, tab, position, 0.5);
}

/**
 * Moves a tab from `fromLeafId` to `toLeafId`, or swaps active tabs directly
 * when both leaves hold a single tab.
 *
 * Complexity: Time `O(N)`, Space `O(H)`.
 *
 * @param state Current workspace layout state.
 * @param fromLeafId Originating leaf identifier.
 * @param toLeafId Destination leaf identifier.
 * @param tabKey Optional explicit tab key in `fromLeafId` (defaults to its active tab).
 * @returns Updated `WorkspaceLayoutState`.
 */
export function moveOrSwapTabAcrossLeaves(
  state: WorkspaceLayoutState,
  fromLeafId: string,
  toLeafId: string,
  tabKey?: string,
): WorkspaceLayoutState {
  if (fromLeafId === toLeafId) {
    return state;
  }
  const fromLeaf = findLeafById(state.root, fromLeafId);
  const toLeaf = findLeafById(state.root, toLeafId);
  if (fromLeaf === null || toLeaf === null) {
    return state;
  }
  const movingTab =
    tabKey !== undefined
      ? fromLeaf.tabs.find((item) => item.key === tabKey)
      : (fromLeaf.tabs.find((item) => item.key === fromLeaf.activeTabKey) ??
        fromLeaf.tabs[0]);
  if (movingTab === undefined) {
    return state;
  }

  // Symmetric 1-to-1 swap preserves both split panes without collapsing the tree.
  if (fromLeaf.tabs.length === 1 && toLeaf.tabs.length === 1) {
    const targetTab = toLeaf.tabs[0];
    if (targetTab === undefined) {
      return state;
    }
    const swappedFirst = replaceLeafInTree(state.root, fromLeafId, (leaf) => ({
      ...leaf,
      tabs: [targetTab],
      activeTabKey: targetTab.key,
    }));
    const swappedBoth = replaceLeafInTree(swappedFirst, toLeafId, (leaf) => ({
      ...leaf,
      tabs: [movingTab],
      activeTabKey: movingTab.key,
    }));
    return {
      ...state,
      root: swappedBoth,
      focusedLeafId: toLeafId,
    };
  }

  return dockTabIntoLeaf(state, toLeafId, movingTab, "center", fromLeafId);
}

/**
 * Guarantees that a panel of `kind` (and optional `key`/`notePath`) is visible
 * and focused inside the workspace layout tree—focusing an existing matching
 * tab when present or opening/updating a tab in the focused leaf otherwise.
 *
 * @param state Current workspace layout state.
 * @param kind Target `PanelKind` to reveal.
 * @param options Optional explicit tab `key`, `title`, `notePath`, and `closable` metadata.
 * @returns Updated `WorkspaceLayoutState` with the requested panel active.
 */
export function ensurePanelVisible(
  state: WorkspaceLayoutState,
  kind: PanelKind,
  options: EnsurePanelVisibleOptions = {},
): WorkspaceLayoutState {
  const leaves = collectLeaves(state.root);
  const desiredKey = options.key ?? `tab-${kind}`;
  const desiredTitle = options.title ?? DEFAULT_PANEL_TITLES[kind];

  for (const leaf of leaves) {
    const exactMatch = leaf.tabs.find(
      (tab) =>
        tab.key === desiredKey ||
        (options.notePath !== undefined &&
          tab.kind === kind &&
          tab.notePath === options.notePath),
    );
    if (exactMatch !== undefined) {
      const updatedTab: PanelTabItem = {
        ...exactMatch,
        ...(options.title !== undefined ? { title: options.title } : {}),
        ...(options.notePath !== undefined
          ? { notePath: options.notePath }
          : {}),
      };
      const nextRoot = replaceLeafInTree(state.root, leaf.id, (node) =>
        upsertTabInLeaf(node, updatedTab),
      );
      return {
        ...state,
        root: nextRoot,
        focusedLeafId: leaf.id,
        zoomedLeafId:
          state.zoomedLeafId !== null && state.zoomedLeafId !== leaf.id
            ? leaf.id
            : state.zoomedLeafId,
      };
    }
  }

  if (options.key === undefined && options.notePath === undefined) {
    const existingKindLeaf = findLeafByPanelKind(state.root, kind);
    if (existingKindLeaf !== null) {
      const matchingTab = existingKindLeaf.tabs.find(
        (tab) => tab.kind === kind,
      );
      if (matchingTab !== undefined) {
        const focused = focusTabInLeaf(
          state,
          existingKindLeaf.id,
          matchingTab.key,
        );
        return {
          ...focused,
          zoomedLeafId:
            focused.zoomedLeafId !== null &&
            focused.zoomedLeafId !== existingKindLeaf.id
              ? existingKindLeaf.id
              : focused.zoomedLeafId,
        };
      }
    }
  }

  const targetLeaf =
    findLeafById(state.root, state.focusedLeafId) ?? leaves[0] ?? null;
  if (targetLeaf === null) {
    return state;
  }

  const nextTab: PanelTabItem = {
    key: desiredKey,
    kind,
    title: desiredTitle,
    ...(options.notePath !== undefined ? { notePath: options.notePath } : {}),
    ...(options.closable !== undefined
      ? { closable: options.closable }
      : { closable: true }),
  };

  return dockTabIntoLeaf(state, targetLeaf.id, nextTab, "center");
}
