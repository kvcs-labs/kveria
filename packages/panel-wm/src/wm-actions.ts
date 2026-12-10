import {
  closeTabOrLeaf,
  collectLeaves,
  dockTabIntoLeaf,
  findLeafById,
} from "./layout-tree.ts";
import type {
  DockRect,
  DockZone,
  FloatingPanelEntry,
  PanelTabItem,
  WorkspaceLayoutState,
} from "./types.ts";

/** Options accepted by `popOutTabToFloating`. */
export interface PopOutFloatingOptions {
  readonly windowId?: string;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly nativeWindowed?: boolean;
}

const MIN_FLOATING_WIDTH = 280;
const MIN_FLOATING_HEIGHT = 200;
const DOCK_EDGE_THRESHOLD = 0.25;

/**
 * Toggles maximized zoom mode for a specific leaf (or the currently focused
 * leaf when `leafId` is omitted).
 *
 * @param state Current workspace layout state.
 * @param leafId Optional leaf identifier to zoom or unzoom.
 * @returns Updated `WorkspaceLayoutState`.
 */
export function toggleZoomLeaf(
  state: WorkspaceLayoutState,
  leafId?: string,
): WorkspaceLayoutState {
  const targetId = leafId ?? state.focusedLeafId;
  if (state.zoomedLeafId === targetId) {
    return {
      ...state,
      zoomedLeafId: null,
    };
  }
  if (findLeafById(state.root, targetId) === null) {
    return state;
  }
  return {
    ...state,
    focusedLeafId: targetId,
    zoomedLeafId: targetId,
  };
}

/**
 * Pops a tab out of `leafId` into a floating panel entry (`nativeWindowed` or
 * in-app floating frame). When other tabs or split leaves remain, the tab is
 * detached cleanly from the tiled tree; if it is the last surviving tab of the
 * sole leaf, the tiled surface stays intact while a floating mirror opens.
 *
 * @param state Current workspace layout state.
 * @param leafId Originating leaf identifier.
 * @param tabKey Optional tab key (defaults to the leaf's active tab).
 * @param options Optional window ID, geometry, and native Electron flag.
 * @returns Updated `WorkspaceLayoutState` containing the new floating entry.
 */
export function popOutTabToFloating(
  state: WorkspaceLayoutState,
  leafId: string,
  tabKey?: string,
  options: PopOutFloatingOptions = {},
): WorkspaceLayoutState {
  const leaf = findLeafById(state.root, leafId);
  if (leaf === null) {
    return state;
  }
  const targetTab =
    tabKey !== undefined
      ? leaf.tabs.find((item) => item.key === tabKey)
      : (leaf.tabs.find((item) => item.key === leaf.activeTabKey) ??
        leaf.tabs[0]);
  if (targetTab === undefined) {
    return state;
  }

  const allLeaves = collectLeaves(state.root);
  const canDetachFromTree = leaf.tabs.length > 1 || allLeaves.length > 1;
  const nextBaseState = canDetachFromTree
    ? closeTabOrLeaf(state, leafId, targetTab.key)
    : state;

  const stagger = nextBaseState.floatingPanels.length;
  const id = options.windowId ?? `float-${nextBaseState.nextNodeSeq}`;
  const floatingEntry: FloatingPanelEntry = {
    id,
    tab: targetTab,
    x: Math.max(0, Math.round(options.x ?? 88 + stagger * 28)),
    y: Math.max(0, Math.round(options.y ?? 76 + stagger * 24)),
    width: Math.max(MIN_FLOATING_WIDTH, Math.round(options.width ?? 560)),
    height: Math.max(MIN_FLOATING_HEIGHT, Math.round(options.height ?? 420)),
    nativeWindowed: options.nativeWindowed ?? false,
  };

  return {
    ...nextBaseState,
    floatingPanels: [...nextBaseState.floatingPanels, floatingEntry],
    nextNodeSeq: nextBaseState.nextNodeSeq + 1,
  };
}

/**
 * Docks a floating panel back into the tiled workspace layout and removes it
 * from `floatingPanels`.
 *
 * @param state Current workspace layout state.
 * @param floatingId Identifier of the floating panel entry to dock back.
 * @param targetLeafId Optional destination leaf identifier (defaults to focused leaf).
 * @param zone Target dock zone (defaults to `"center"`).
 * @returns Updated `WorkspaceLayoutState`.
 */
export function dockFloatingPanelBack(
  state: WorkspaceLayoutState,
  floatingId: string,
  targetLeafId?: string,
  zone: DockZone = "center",
): WorkspaceLayoutState {
  const entry = state.floatingPanels.find((item) => item.id === floatingId);
  if (entry === undefined) {
    return state;
  }
  const remaining = state.floatingPanels.filter(
    (item) => item.id !== floatingId,
  );
  const leaves = collectLeaves(state.root);
  const resolvedTarget =
    (targetLeafId !== undefined &&
    findLeafById(state.root, targetLeafId) !== null
      ? targetLeafId
      : undefined) ??
    (findLeafById(state.root, state.focusedLeafId) !== null
      ? state.focusedLeafId
      : leaves[0]?.id);
  if (resolvedTarget === undefined) {
    return {
      ...state,
      floatingPanels: remaining,
    };
  }
  return dockTabIntoLeaf(
    {
      ...state,
      floatingPanels: remaining,
    },
    resolvedTarget,
    entry.tab,
    zone,
  );
}

/**
 * Updates position and/or dimensions of an in-app floating panel, enforcing
 * non-negative coordinates and minimum usable frame dimensions.
 *
 * @param state Current workspace layout state.
 * @param floatingId Identifier of the floating panel entry.
 * @param bounds Partial `x`, `y`, `width`, `height` update.
 * @returns Updated `WorkspaceLayoutState`.
 */
export function updateFloatingPanelBounds(
  state: WorkspaceLayoutState,
  floatingId: string,
  bounds: Partial<Pick<FloatingPanelEntry, "x" | "y" | "width" | "height">>,
): WorkspaceLayoutState {
  let changed = false;
  const nextPanels = state.floatingPanels.map((entry) => {
    if (entry.id !== floatingId) {
      return entry;
    }
    const nextX =
      bounds.x !== undefined && Number.isFinite(bounds.x)
        ? Math.max(0, Math.round(bounds.x))
        : entry.x;
    const nextY =
      bounds.y !== undefined && Number.isFinite(bounds.y)
        ? Math.max(0, Math.round(bounds.y))
        : entry.y;
    const nextWidth =
      bounds.width !== undefined && Number.isFinite(bounds.width)
        ? Math.max(MIN_FLOATING_WIDTH, Math.round(bounds.width))
        : entry.width;
    const nextHeight =
      bounds.height !== undefined && Number.isFinite(bounds.height)
        ? Math.max(MIN_FLOATING_HEIGHT, Math.round(bounds.height))
        : entry.height;
    if (
      nextX === entry.x &&
      nextY === entry.y &&
      nextWidth === entry.width &&
      nextHeight === entry.height
    ) {
      return entry;
    }
    changed = true;
    return {
      ...entry,
      x: nextX,
      y: nextY,
      width: nextWidth,
      height: nextHeight,
    };
  });
  return changed ? { ...state, floatingPanels: nextPanels } : state;
}

/**
 * Toggles the Hyprland-style special scratchpad overlay open or closed.
 *
 * @param state Current workspace layout state.
 * @param open Optional explicit open boolean (toggles when omitted).
 * @returns Updated `WorkspaceLayoutState`.
 */
export function toggleScratchpad(
  state: WorkspaceLayoutState,
  open?: boolean,
): WorkspaceLayoutState {
  const nextOpen = open !== undefined ? open : !state.scratchpadOpen;
  const nextActiveKey =
    state.activeScratchpadTabKey !== null &&
    state.scratchpadTabs.some((tab) => tab.key === state.activeScratchpadTabKey)
      ? state.activeScratchpadTabKey
      : (state.scratchpadTabs[0]?.key ?? null);
  return {
    ...state,
    scratchpadOpen: nextOpen,
    activeScratchpadTabKey: nextActiveKey,
  };
}

/**
 * Sends a tab from `leafId` to the scratchpad special workspace, deduplicating
 * by tab `key` and detaching it from the tiled tree whenever other tabs or
 * leaves remain.
 *
 * @param state Current workspace layout state.
 * @param leafId Source leaf identifier.
 * @param tabKey Optional tab key (defaults to the leaf's active tab).
 * @returns Updated `WorkspaceLayoutState`.
 */
export function sendTabToScratchpad(
  state: WorkspaceLayoutState,
  leafId: string,
  tabKey?: string,
): WorkspaceLayoutState {
  const leaf = findLeafById(state.root, leafId);
  if (leaf === null) {
    return state;
  }
  const targetTab =
    tabKey !== undefined
      ? leaf.tabs.find((item) => item.key === tabKey)
      : (leaf.tabs.find((item) => item.key === leaf.activeTabKey) ??
        leaf.tabs[0]);
  if (targetTab === undefined) {
    return state;
  }

  const allLeaves = collectLeaves(state.root);
  const canDetach = leaf.tabs.length > 1 || allLeaves.length > 1;
  const baseState = canDetach
    ? closeTabOrLeaf(state, leafId, targetTab.key)
    : state;

  const existingIdx = baseState.scratchpadTabs.findIndex(
    (tab) => tab.key === targetTab.key,
  );
  const nextScratchTabs: readonly PanelTabItem[] =
    existingIdx >= 0
      ? baseState.scratchpadTabs.map((tab, idx) =>
          idx === existingIdx ? targetTab : tab,
        )
      : [...baseState.scratchpadTabs, targetTab];

  return {
    ...baseState,
    scratchpadTabs: nextScratchTabs,
    activeScratchpadTabKey: targetTab.key,
  };
}

/**
 * Recalls a stashed tab from the scratchpad back into the tiled workspace
 * layout at `targetLeafId` and `zone`.
 *
 * @param state Current workspace layout state.
 * @param tabKey Stable key of the scratchpad tab to recall.
 * @param targetLeafId Optional destination leaf identifier (defaults to focused leaf).
 * @param zone Target dock zone (defaults to `"center"`).
 * @returns Updated `WorkspaceLayoutState`.
 */
export function recallFromScratchpad(
  state: WorkspaceLayoutState,
  tabKey: string,
  targetLeafId?: string,
  zone: DockZone = "center",
): WorkspaceLayoutState {
  const tab = state.scratchpadTabs.find((item) => item.key === tabKey);
  if (tab === undefined) {
    return state;
  }
  const remaining = state.scratchpadTabs.filter((item) => item.key !== tabKey);
  const nextActiveScratchKey =
    state.activeScratchpadTabKey === tabKey
      ? (remaining[0]?.key ?? null)
      : state.activeScratchpadTabKey;

  const leaves = collectLeaves(state.root);
  const resolvedTarget =
    (targetLeafId !== undefined &&
    findLeafById(state.root, targetLeafId) !== null
      ? targetLeafId
      : undefined) ??
    (findLeafById(state.root, state.focusedLeafId) !== null
      ? state.focusedLeafId
      : leaves[0]?.id);

  const withoutTab: WorkspaceLayoutState = {
    ...state,
    scratchpadTabs: remaining,
    activeScratchpadTabKey: nextActiveScratchKey,
  };

  if (resolvedTarget === undefined) {
    return withoutTab;
  }
  return dockTabIntoLeaf(withoutTab, resolvedTarget, tab, zone);
}

/**
 * Maps a pointer coordinate `(clientX, clientY)` inside a leaf bounding box
 * `rect` to one of the five spatial dock zones (`"center"`, `"left"`,
 * `"right"`, `"top"`, `"bottom"`).
 *
 * Complexity: Time `O(1)`, Space `O(1)`.
 *
 * @param rect Bounding box of the drop target leaf.
 * @param clientX Horizontal pointer coordinate in the same space as `rect.left`.
 * @param clientY Vertical pointer coordinate in the same space as `rect.top`.
 * @returns Computed `DockZone`.
 */
export function computeDockZoneFromPoint(
  rect: DockRect,
  clientX: number,
  clientY: number,
): DockZone {
  if (
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    !Number.isFinite(clientX) ||
    !Number.isFinite(clientY)
  ) {
    return "center";
  }

  const rx = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const ry = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));

  if (
    rx >= DOCK_EDGE_THRESHOLD &&
    rx <= 1 - DOCK_EDGE_THRESHOLD &&
    ry >= DOCK_EDGE_THRESHOLD &&
    ry <= 1 - DOCK_EDGE_THRESHOLD
  ) {
    return "center";
  }

  const distLeft = rx;
  const distRight = 1 - rx;
  const distTop = ry;
  const distBottom = 1 - ry;
  const minDist = Math.min(distLeft, distRight, distTop, distBottom);

  if (minDist === distLeft) {
    return "left";
  }
  if (minDist === distRight) {
    return "right";
  }
  if (minDist === distTop) {
    return "top";
  }
  return "bottom";
}
