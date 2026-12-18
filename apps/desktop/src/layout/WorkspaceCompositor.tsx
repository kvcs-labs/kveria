import {
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { LocaleId } from "@kveria/core";
import {
  LAYOUT_MAX_RATIO,
  LAYOUT_MIN_RATIO,
  clampSplitRatio,
  collectLeaves,
  computeDockZoneFromPoint,
  findLeafById,
  findNearestSplitIdForLeaf,
  type DockZone,
  type FloatingPanelEntry,
  type LayoutNode,
  type PanelKind,
  type PanelLeafNode,
  type PanelTabItem,
  type SplitAxis,
  type WorkspaceLayoutState,
  type WorkspaceModKey,
} from "@kveria/panel-wm";
import {
  IconClose,
  IconExternalWindow,
  IconLayers,
  IconMaximize,
  IconMinimize,
  IconSplitHorizontal,
  IconSplitVertical,
  IconUndo,
  KVERIA_PANEL_DRAG_MIME,
  getWorkbenchTranslations,
} from "../workbench/index.ts";

/** Parsed query parameters for a detached Electron floating panel window. */
export interface FloatingWindowParams {
  readonly windowId?: string;
  readonly panel: PanelKind;
  readonly title: string;
  readonly notePath?: string;
  readonly agentSessionId?: string;
}

const VALID_PANEL_KINDS: ReadonlySet<string> = new Set([
  "explorer",
  "notes",
  "graph",
  "canvas",
  "reader",
  "evidence",
  "agents",
  "inspector",
  "terminal",
]);

/**
 * Parses `?floating=1&panel=...&title=...&notePath=...` from a location search
 * string so detached Electron pop-out windows render a focused panel surface.
 *
 * @param search Raw `window.location.search` string.
 * @returns Parsed `FloatingWindowParams`, or `null` when running in main workbench mode.
 */
export function parseFloatingWindowQuery(
  search: string,
): FloatingWindowParams | null {
  if (!search || search.length <= 1) {
    return null;
  }
  const params = new URLSearchParams(search);
  if (params.get("floating") !== "1") {
    return null;
  }
  const panelRaw = params.get("panel") ?? "";
  if (!VALID_PANEL_KINDS.has(panelRaw)) {
    return null;
  }
  const windowId = params.get("windowId")?.trim() || undefined;
  const title = params.get("title")?.trim() || panelRaw;
  const notePath = params.get("notePath")?.trim() || undefined;
  const agentSessionId = params.get("agentSessionId")?.trim() || undefined;
  return {
    ...(windowId !== undefined ? { windowId } : {}),
    panel: panelRaw as PanelKind,
    title,
    ...(notePath !== undefined ? { notePath } : {}),
    ...(agentSessionId !== undefined ? { agentSessionId } : {}),
  };
}

/**
 * Formats a `PanelTabItem` title for localized workbench tab strips.
 *
 * @param tab Panel tab descriptor.
 * @param locale Active UI locale (`"en"` or `"zh-CN"`).
 * @returns Human-readable localized tab title.
 */
export function formatLeafTabDisplayTitle(
  tab: PanelTabItem,
  locale: LocaleId,
): string {
  if (tab.notePath !== undefined && tab.notePath.trim().length > 0) {
    return tab.title;
  }
  const normalized = tab.title.trim();
  if (normalized === "Knowledge View" || normalized === "知识视图") {
    return locale === "zh-CN" ? "笔记缓冲区" : "Note Buffer";
  }
  if (
    normalized === "2D Knowledge Graph" ||
    normalized === "Knowledge Graph" ||
    normalized === "知识图谱" ||
    normalized === "2D 知识图谱"
  ) {
    return locale === "zh-CN" ? "2D 知识图谱" : "2D Knowledge Graph";
  }
  if (normalized === "Canvas" || normalized === "画布") {
    return locale === "zh-CN" ? "画布" : "Canvas";
  }
  if (
    normalized === "Reader" ||
    normalized === "Multimodal Reader" ||
    normalized === "多模态阅读器"
  ) {
    return locale === "zh-CN" ? "视觉文档" : "Visual Document";
  }
  if (normalized === "QCCE Evidence" || normalized === "QCCE 证据链") {
    return locale === "zh-CN" ? "K-5 证据列表" : "K-5 Citations";
  }
  if (normalized === "Agent Multiplexer" || normalized === "Agent 终端监控") {
    return locale === "zh-CN" ? "代理治理视图" : "Runtime Governance";
  }
  return tab.title;
}

/** Props accepted by `ResizeDivider`. */
export interface ResizeDividerProps {
  readonly orientation: "vertical" | "horizontal";
  readonly ratio: number;
  readonly minRatio?: number;
  readonly maxRatio?: number;
  readonly invertDelta?: boolean;
  readonly ariaLabel: string;
  readonly testId?: string;
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly onRatioChange: (nextRatio: number, recordHistory: boolean) => void;
}

/**
 * Bidirectional pointer- and keyboard-accessible split divider (`role="separator"`).
 * Uses Pointer Events (`setPointerCapture`) for smooth drag resizing and
 * Arrow/Shift+Arrow/Home/End keys for keyboard control.
 *
 * @param props Orientation, ratio bounds, container reference, and change callback.
 * @returns Accessible separator handle element.
 */
export function ResizeDivider({
  orientation,
  ratio,
  minRatio = LAYOUT_MIN_RATIO,
  maxRatio = LAYOUT_MAX_RATIO,
  invertDelta = false,
  ariaLabel,
  testId,
  containerRef,
  onRatioChange,
}: ResizeDividerProps) {
  const [dragging, setDragging] = useState(false);
  const dragOriginRef = useRef<{
    readonly pointerId: number;
    readonly startCoord: number;
    readonly startRatio: number;
    readonly containerSpan: number;
    lastRatio: number;
  } | null>(null);

  const handlePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    if (event.button !== 0) {
      return;
    }
    const container = containerRef.current;
    if (container === null) {
      return;
    }
    const rect = container.getBoundingClientRect();
    const span = orientation === "vertical" ? rect.width : rect.height;
    if (span <= 0) {
      return;
    }
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in tests may not have an active pointerId.
    }
    dragOriginRef.current = {
      pointerId: event.pointerId,
      startCoord: orientation === "vertical" ? event.clientX : event.clientY,
      startRatio: ratio,
      containerSpan: span,
      lastRatio: ratio,
    };
    setDragging(true);
  };

  const handlePointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    const origin = dragOriginRef.current;
    if (origin === null) {
      return;
    }
    const coord = orientation === "vertical" ? event.clientX : event.clientY;
    const rawDelta = (coord - origin.startCoord) / origin.containerSpan;
    const signedDelta = invertDelta ? -rawDelta : rawDelta;
    const nextRatio = clampSplitRatio(
      origin.startRatio + signedDelta,
      minRatio,
      maxRatio,
    );
    origin.lastRatio = nextRatio;
    onRatioChange(nextRatio, false);
  };

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const origin = dragOriginRef.current;
    if (origin === null) {
      return;
    }
    dragOriginRef.current = null;
    setDragging(false);
    try {
      if (event.currentTarget.hasPointerCapture(origin.pointerId)) {
        event.currentTarget.releasePointerCapture(origin.pointerId);
      }
    } catch {
      // Ignore synthetic event capture release failures.
    }
    onRatioChange(origin.lastRatio, true);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const step = event.shiftKey ? 0.1 : 0.02;
    let next: number | null = null;
    if (orientation === "vertical") {
      if (event.key === "ArrowLeft") {
        next = ratio + (invertDelta ? step : -step);
      } else if (event.key === "ArrowRight") {
        next = ratio + (invertDelta ? -step : step);
      }
    } else if (event.key === "ArrowUp") {
      next = ratio + (invertDelta ? step : -step);
    } else if (event.key === "ArrowDown") {
      next = ratio + (invertDelta ? -step : step);
    }
    if (event.key === "Home") {
      next = minRatio;
    } else if (event.key === "End") {
      next = maxRatio;
    }
    if (next === null) {
      return;
    }
    event.preventDefault();
    onRatioChange(clampSplitRatio(next, minRatio, maxRatio), true);
  };

  return (
    <div
      role="separator"
      aria-label={ariaLabel}
      aria-orientation={orientation}
      aria-valuenow={Math.round(ratio * 100)}
      aria-valuemin={Math.round(minRatio * 100)}
      aria-valuemax={Math.round(maxRatio * 100)}
      tabIndex={0}
      data-testid={testId}
      data-dragging={dragging ? "true" : "false"}
      className="kveria-wm-divider"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onKeyDown={handleKeyDown}
    />
  );
}

interface SerializedDragPayload {
  readonly source: "explorer" | "tab";
  readonly nodeId?: string;
  readonly sourceLeafId?: string;
  readonly tabKey?: string;
  readonly kind: PanelKind;
  readonly title: string;
  readonly notePath?: string;
  readonly agentSessionId?: string;
}

function parseDragPayload(raw: string): SerializedDragPayload | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SerializedDragPayload>;
    if (
      (parsed.source !== "explorer" && parsed.source !== "tab") ||
      typeof parsed.kind !== "string" ||
      !VALID_PANEL_KINDS.has(parsed.kind) ||
      typeof parsed.title !== "string" ||
      parsed.title.trim().length === 0
    ) {
      return null;
    }
    return {
      source: parsed.source,
      ...(typeof parsed.nodeId === "string" ? { nodeId: parsed.nodeId } : {}),
      ...(typeof parsed.sourceLeafId === "string"
        ? { sourceLeafId: parsed.sourceLeafId }
        : {}),
      ...(typeof parsed.tabKey === "string" ? { tabKey: parsed.tabKey } : {}),
      kind: parsed.kind,
      title: parsed.title,
      ...(typeof parsed.notePath === "string"
        ? { notePath: parsed.notePath }
        : {}),
      ...(typeof parsed.agentSessionId === "string"
        ? { agentSessionId: parsed.agentSessionId }
        : {}),
    };
  } catch {
    return null;
  }
}

/** Props accepted by `WorkspaceCompositor`. */
export interface WorkspaceCompositorProps {
  readonly locale: LocaleId;
  readonly layout: WorkspaceLayoutState;
  readonly canUndo: boolean;
  readonly modKey: WorkspaceModKey;
  readonly enableDragToDock: boolean;
  readonly hideSingleLeafHeader?: boolean;
  readonly renderPanel: (tab: PanelTabItem, hostId: string) => ReactNode;
  readonly onResizeSplit: (
    splitId: string,
    nextRatio: number,
    recordHistory: boolean,
  ) => void;
  readonly onSplitLeaf: (
    leafId: string,
    axis: SplitAxis,
    tab?: PanelTabItem,
    position?: "after" | "before",
  ) => void;
  readonly onDockTab: (
    targetLeafId: string,
    tab: PanelTabItem,
    zone: DockZone,
    sourceLeafId?: string,
  ) => void;
  readonly onDropExplorerNode: (
    nodeId: string,
    targetLeafId: string,
    zone: DockZone,
  ) => void;
  readonly onFocusTab: (leafId: string, tabKey: string) => void;
  readonly onCloseTabOrLeaf: (leafId: string, tabKey?: string) => void;
  readonly onMoveOrSwapTab: (
    fromLeafId: string,
    toLeafId: string,
    tabKey?: string,
  ) => void;
  readonly onToggleZoom: (leafId?: string) => void;
  readonly onPopOutTab: (leafId: string, tabKey?: string) => Promise<void>;
  readonly onDockFloatingBack: (
    floatingId: string,
    targetLeafId?: string,
    zone?: DockZone,
  ) => void;
  readonly onUpdateFloatingBounds: (
    floatingId: string,
    bounds: Partial<Pick<FloatingPanelEntry, "x" | "y" | "width" | "height">>,
  ) => void;
  readonly onToggleScratchpad: (open?: boolean) => void;
  readonly onSelectScratchpadTab: (tabKey: string) => void;
  readonly onSendToScratchpad: (leafId: string, tabKey?: string) => void;
  readonly onRecallFromScratchpad: (
    tabKey: string,
    targetLeafId?: string,
    zone?: DockZone,
  ) => void;
  readonly onUndoLayout: () => void;
}

interface SplitNodeViewProps {
  readonly node: LayoutNode;
  readonly renderLeaf: (leaf: PanelLeafNode) => ReactNode;
  readonly dividerLabel: string;
  readonly onResizeSplit: (
    splitId: string,
    nextRatio: number,
    recordHistory: boolean,
  ) => void;
}

function SplitNodeView({
  node,
  renderLeaf,
  dividerLabel,
  onResizeSplit,
}: SplitNodeViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  if (node.type === "leaf") {
    return <>{renderLeaf(node)}</>;
  }

  const isHorizontal = node.axis === "horizontal";

  return (
    <div
      ref={containerRef}
      data-testid={`kveria-wm-split-${node.id}`}
      data-axis={node.axis}
      className={
        isHorizontal
          ? "flex min-h-0 min-w-0 flex-1 flex-row"
          : "flex min-h-0 min-w-0 flex-1 flex-col"
      }
    >
      <div
        className="flex min-h-0 min-w-0 flex-col"
        style={{
          flexBasis: `${node.ratio * 100}%`,
          flexGrow: 0,
          flexShrink: 0,
        }}
      >
        <SplitNodeView
          node={node.first}
          renderLeaf={renderLeaf}
          dividerLabel={dividerLabel}
          onResizeSplit={onResizeSplit}
        />
      </div>

      <ResizeDivider
        orientation={isHorizontal ? "vertical" : "horizontal"}
        ratio={node.ratio}
        ariaLabel={dividerLabel}
        testId={`kveria-wm-split-divider-${node.id}`}
        containerRef={containerRef}
        onRatioChange={(nextRatio, recordHistory) =>
          onResizeSplit(node.id, nextRatio, recordHistory)
        }
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <SplitNodeView
          node={node.second}
          renderLeaf={renderLeaf}
          dividerLabel={dividerLabel}
          onResizeSplit={onResizeSplit}
        />
      </div>
    </div>
  );
}

/**
 * Mouse-first + Hyprland-style recursive split compositor wrapping
 * `@kveria/panel-wm`. Provides bidirectional dividers, 5-zone drag-to-dock
 * overlays, one-click pane split/zoom/pop-out/scratchpad actions, `Mod + Mouse`
 * move/2D-resize gestures, in-app floating frames, and the Scratchpad overlay.
 *
 * @param props Layout state, configuration, panel renderer, and mutation callbacks.
 * @returns Interactive recursive panel compositor and overlays.
 */
export function WorkspaceCompositor({
  locale,
  layout,
  canUndo,
  modKey,
  enableDragToDock,
  hideSingleLeafHeader = false,
  renderPanel,
  onResizeSplit,
  onSplitLeaf,
  onDockTab,
  onDropExplorerNode,
  onFocusTab,
  onCloseTabOrLeaf,
  onMoveOrSwapTab,
  onToggleZoom,
  onPopOutTab,
  onDockFloatingBack,
  onUpdateFloatingBounds,
  onToggleScratchpad,
  onSelectScratchpadTab,
  onSendToScratchpad,
  onRecallFromScratchpad,
  onUndoLayout,
}: WorkspaceCompositorProps) {
  const t = getWorkbenchTranslations(locale);
  const allLeaves = collectLeaves(layout.root);
  const totalLeaves = allLeaves.length;

  const [dockTarget, setDockTarget] = useState<{
    readonly leafId: string;
    readonly zone: DockZone;
  } | null>(null);

  const leafElementsRef = useRef<Map<string, HTMLElement>>(new Map());
  const leafTabRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const suppressContextMenuRef = useRef(false);

  const modDragRef = useRef<
    | {
        readonly mode: "move";
        readonly pointerId: number;
        readonly sourceLeafId: string;
        readonly tab: PanelTabItem;
      }
    | {
        readonly mode: "resize";
        readonly pointerId: number;
        readonly startX: number;
        readonly startY: number;
        readonly hSplitId: string | null;
        readonly vSplitId: string | null;
        readonly startHRatio: number;
        readonly startVRatio: number;
        readonly width: number;
        readonly height: number;
        lastHRatio: number;
        lastVRatio: number;
      }
    | null
  >(null);

  const floatingDragRef = useRef<{
    readonly floatingId: string;
    readonly pointerId: number;
    readonly startX: number;
    readonly startY: number;
    readonly originX: number;
    readonly originY: number;
  } | null>(null);

  const findSplitRatio = (node: LayoutNode, splitId: string): number | null => {
    if (node.type === "leaf") {
      return null;
    }
    if (node.id === splitId) {
      return node.ratio;
    }
    return (
      findSplitRatio(node.first, splitId) ??
      findSplitRatio(node.second, splitId)
    );
  };

  const isModPressed = (event: {
    readonly altKey: boolean;
    readonly metaKey: boolean;
  }): boolean => (modKey === "Alt" ? event.altKey : event.metaKey);

  const locateLeafDockUnderPoint = (
    clientX: number,
    clientY: number,
  ): { readonly leafId: string; readonly zone: DockZone } | null => {
    for (const [leafId, el] of leafElementsRef.current.entries()) {
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return {
          leafId,
          zone: computeDockZoneFromPoint(rect, clientX, clientY),
        };
      }
    }
    return null;
  };

  const handleLeafPointerDown = (
    event: ReactPointerEvent<HTMLElement>,
    leaf: PanelLeafNode,
  ): void => {
    if (!isModPressed(event)) {
      return;
    }
    const activeTab =
      leaf.tabs.find((item) => item.key === leaf.activeTabKey) ?? leaf.tabs[0];
    if (activeTab === undefined) {
      return;
    }

    if (event.button === 0) {
      event.preventDefault();
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic capture failures.
      }
      modDragRef.current = {
        mode: "move",
        pointerId: event.pointerId,
        sourceLeafId: leaf.id,
        tab: activeTab,
      };
      return;
    }

    if (event.button === 2) {
      const hSplitId = findNearestSplitIdForLeaf(
        layout.root,
        leaf.id,
        "horizontal",
      );
      const vSplitId = findNearestSplitIdForLeaf(
        layout.root,
        leaf.id,
        "vertical",
      );
      if (hSplitId === null && vSplitId === null) {
        return;
      }
      event.preventDefault();
      suppressContextMenuRef.current = true;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic capture failures.
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const startHRatio =
        hSplitId !== null
          ? (findSplitRatio(layout.root, hSplitId) ?? 0.5)
          : 0.5;
      const startVRatio =
        vSplitId !== null
          ? (findSplitRatio(layout.root, vSplitId) ?? 0.5)
          : 0.5;
      modDragRef.current = {
        mode: "resize",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        hSplitId,
        vSplitId,
        startHRatio,
        startVRatio,
        width: Math.max(200, rect.width * 2),
        height: Math.max(200, rect.height * 2),
        lastHRatio: startHRatio,
        lastVRatio: startVRatio,
      };
    }
  };

  const handleLeafPointerMove = (
    event: ReactPointerEvent<HTMLElement>,
  ): void => {
    const activeDrag = modDragRef.current;
    if (activeDrag === null) {
      return;
    }
    if (activeDrag.mode === "move") {
      const target = locateLeafDockUnderPoint(event.clientX, event.clientY);
      setDockTarget(target);
      return;
    }

    const dx = (event.clientX - activeDrag.startX) / activeDrag.width;
    const dy = (event.clientY - activeDrag.startY) / activeDrag.height;
    if (activeDrag.hSplitId !== null) {
      const nextH = clampSplitRatio(activeDrag.startHRatio + dx);
      activeDrag.lastHRatio = nextH;
      onResizeSplit(activeDrag.hSplitId, nextH, false);
    }
    if (activeDrag.vSplitId !== null) {
      const nextV = clampSplitRatio(activeDrag.startVRatio + dy);
      activeDrag.lastVRatio = nextV;
      onResizeSplit(activeDrag.vSplitId, nextV, false);
    }
  };

  const handleLeafPointerUp = (event: ReactPointerEvent<HTMLElement>): void => {
    const activeDrag = modDragRef.current;
    if (activeDrag === null) {
      return;
    }
    modDragRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(activeDrag.pointerId)) {
        event.currentTarget.releasePointerCapture(activeDrag.pointerId);
      }
    } catch {
      // Ignore synthetic capture release failures.
    }

    if (activeDrag.mode === "move") {
      const drop = locateLeafDockUnderPoint(event.clientX, event.clientY);
      setDockTarget(null);
      if (drop !== null) {
        if (drop.zone === "center" && drop.leafId !== activeDrag.sourceLeafId) {
          onMoveOrSwapTab(
            activeDrag.sourceLeafId,
            drop.leafId,
            activeDrag.tab.key,
          );
        } else {
          onDockTab(
            drop.leafId,
            activeDrag.tab,
            drop.zone,
            activeDrag.sourceLeafId,
          );
        }
      }
      return;
    }

    if (activeDrag.hSplitId !== null) {
      onResizeSplit(activeDrag.hSplitId, activeDrag.lastHRatio, true);
    }
    if (activeDrag.vSplitId !== null) {
      onResizeSplit(activeDrag.vSplitId, activeDrag.lastVRatio, true);
    }
  };

  const handleLeafContextMenu = (event: ReactMouseEvent<HTMLElement>): void => {
    if (suppressContextMenuRef.current) {
      event.preventDefault();
      suppressContextMenuRef.current = false;
    }
  };

  const handleLeafDragOver = (
    event: DragEvent<HTMLElement>,
    leafId: string,
  ): void => {
    if (!enableDragToDock) {
      return;
    }
    const types = event.dataTransfer?.types;
    const isInternal =
      types?.includes(KVERIA_PANEL_DRAG_MIME) || types?.includes("text/plain");
    if (!isInternal) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer !== null) {
      event.dataTransfer.dropEffect = "move";
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const zone = computeDockZoneFromPoint(rect, event.clientX, event.clientY);
    setDockTarget((prev) =>
      prev?.leafId === leafId && prev.zone === zone ? prev : { leafId, zone },
    );
  };

  const handleLeafDragLeave = (
    event: DragEvent<HTMLElement>,
    leafId: string,
  ): void => {
    const related = event.relatedTarget as Node | null;
    if (related !== null && event.currentTarget.contains(related)) {
      return;
    }
    setDockTarget((prev) => (prev?.leafId === leafId ? null : prev));
  };

  const handleLeafDrop = (
    event: DragEvent<HTMLElement>,
    leafId: string,
  ): void => {
    if (!enableDragToDock) {
      return;
    }
    const raw =
      event.dataTransfer?.getData(KVERIA_PANEL_DRAG_MIME) ||
      event.dataTransfer?.getData("text/plain") ||
      "";
    const payload = parseDragPayload(raw);
    const rect = event.currentTarget.getBoundingClientRect();
    const zone =
      dockTarget?.leafId === leafId
        ? dockTarget.zone
        : computeDockZoneFromPoint(rect, event.clientX, event.clientY);
    setDockTarget(null);
    if (payload === null) {
      return;
    }
    event.preventDefault();
    if (payload.source === "explorer" && payload.nodeId !== undefined) {
      onDropExplorerNode(payload.nodeId, leafId, zone);
      return;
    }
    const nextTab: PanelTabItem = {
      key: payload.tabKey ?? `tab-${payload.kind}-${Date.now().toString(36)}`,
      kind: payload.kind,
      title: payload.title,
      ...(payload.notePath !== undefined ? { notePath: payload.notePath } : {}),
      ...(payload.agentSessionId !== undefined
        ? { agentSessionId: payload.agentSessionId }
        : {}),
      closable: true,
    };
    onDockTab(leafId, nextTab, zone, payload.sourceLeafId);
  };

  const renderLeaf = (leaf: PanelLeafNode): ReactNode => {
    const activeTab =
      leaf.tabs.find((item) => item.key === leaf.activeTabKey) ?? leaf.tabs[0];
    const isFocused = layout.focusedLeafId === leaf.id;
    const isZoomed = layout.zoomedLeafId === leaf.id;
    const activeDockZone =
      dockTarget?.leafId === leaf.id ? dockTarget.zone : null;
    const canCloseActiveTab =
      activeTab !== undefined &&
      leaf.tabs.length > 1 &&
      activeTab.closable !== false;

    const handleLeafTabKeyDown = (
      event: ReactKeyboardEvent<HTMLButtonElement>,
      index: number,
    ): void => {
      let nextIndex: number | null = null;
      if (event.key === "ArrowRight") {
        nextIndex = (index + 1) % leaf.tabs.length;
      } else if (event.key === "ArrowLeft") {
        nextIndex = (index - 1 + leaf.tabs.length) % leaf.tabs.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = leaf.tabs.length - 1;
      }
      if (nextIndex === null) {
        return;
      }
      const nextTab = leaf.tabs[nextIndex];
      if (nextTab === undefined) {
        return;
      }
      event.preventDefault();
      onFocusTab(leaf.id, nextTab.key);
      leafTabRefs.current.get(`${leaf.id}:${nextTab.key}`)?.focus();
    };

    const showLeafHeader = !(hideSingleLeafHeader && totalLeaves === 1);

    return (
      <div
        key={leaf.id}
        ref={(el) => {
          if (el === null) {
            leafElementsRef.current.delete(leaf.id);
          } else {
            leafElementsRef.current.set(leaf.id, el);
          }
        }}
        data-testid={`kveria-wm-leaf-${leaf.id}`}
        data-focused={isFocused ? "true" : "false"}
        data-zoomed={isZoomed ? "true" : "false"}
        data-single-leaf={totalLeaves === 1 ? "true" : "false"}
        className={
          showLeafHeader
            ? "kveria-wm-leaf flex-1"
            : "relative flex min-h-0 min-w-0 flex-1 flex-col"
        }
        onPointerDown={(event) => handleLeafPointerDown(event, leaf)}
        onPointerMove={handleLeafPointerMove}
        onPointerUp={handleLeafPointerUp}
        onPointerCancel={handleLeafPointerUp}
        onContextMenu={handleLeafContextMenu}
        onDragOver={(event) => handleLeafDragOver(event, leaf.id)}
        onDragLeave={(event) => handleLeafDragLeave(event, leaf.id)}
        onDrop={(event) => handleLeafDrop(event, leaf.id)}
      >
        {showLeafHeader && (
          <div className="kveria-wm-leaf-header">
            <div
              role="tablist"
              aria-orientation="horizontal"
              aria-label={t.wmPaneTabsLabel}
              className="flex min-w-0 flex-1 flex-wrap items-center gap-1"
            >
              {leaf.tabs.map((tab, tabIndex) => {
                const selected = activeTab?.key === tab.key;
                const displayTitle = formatLeafTabDisplayTitle(tab, locale);
                return (
                  <button
                    key={tab.key}
                    ref={(el) => {
                      const mapKey = `${leaf.id}:${tab.key}`;
                      if (el === null) {
                        leafTabRefs.current.delete(mapKey);
                      } else {
                        leafTabRefs.current.set(mapKey, el);
                      }
                    }}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    tabIndex={selected ? 0 : -1}
                    draggable={enableDragToDock}
                    data-testid={`kveria-wm-leaf-tab-${leaf.id}-${tab.key}`}
                    onClick={() => onFocusTab(leaf.id, tab.key)}
                    onKeyDown={(event) => handleLeafTabKeyDown(event, tabIndex)}
                    onDragStart={(event) => {
                      if (!enableDragToDock) {
                        return;
                      }
                      const data = JSON.stringify({
                        source: "tab",
                        sourceLeafId: leaf.id,
                        tabKey: tab.key,
                        kind: tab.kind,
                        title: tab.title,
                        ...(tab.notePath !== undefined
                          ? { notePath: tab.notePath }
                          : {}),
                        ...(tab.agentSessionId !== undefined
                          ? { agentSessionId: tab.agentSessionId }
                          : {}),
                      });
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData(KVERIA_PANEL_DRAG_MIME, data);
                      event.dataTransfer.setData("text/plain", data);
                    }}
                    className="kveria-wm-leaf-tab"
                  >
                    <span className="max-w-44 truncate">{displayTitle}</span>
                  </button>
                );
              })}
            </div>

            <div
              role="toolbar"
              aria-label={t.wmPaneActionsLabel}
              className="flex flex-wrap items-center gap-1"
            >
              {canCloseActiveTab && activeTab !== undefined && (
                <button
                  type="button"
                  data-testid={`kveria-wm-close-tab-${leaf.id}-${activeTab.key}`}
                  aria-label={`${t.wmCloseTab}: ${formatLeafTabDisplayTitle(activeTab, locale)}`}
                  title={`${t.wmCloseTab}: ${formatLeafTabDisplayTitle(activeTab, locale)}`}
                  onClick={() => onCloseTabOrLeaf(leaf.id, activeTab.key)}
                  className="kveria-btn min-h-6 min-w-6 px-1.5 py-0.5 text-[11px]"
                >
                  <IconClose size={11} />
                </button>
              )}
              <button
                type="button"
                data-testid={`kveria-wm-split-right-${leaf.id}`}
                aria-label={t.wmSplitRight}
                title={t.wmSplitRight}
                onClick={() => onSplitLeaf(leaf.id, "horizontal")}
                className="kveria-btn min-h-6 min-w-6 px-1.5 py-0.5 text-[11px]"
              >
                <IconSplitHorizontal size={13} />
              </button>
              <button
                type="button"
                data-testid={`kveria-wm-split-down-${leaf.id}`}
                aria-label={t.wmSplitDown}
                title={t.wmSplitDown}
                onClick={() => onSplitLeaf(leaf.id, "vertical")}
                className="kveria-btn min-h-6 min-w-6 px-1.5 py-0.5 text-[11px]"
              >
                <IconSplitVertical size={13} />
              </button>
              <button
                type="button"
                data-testid={`kveria-wm-popout-${leaf.id}`}
                aria-label={t.wmPopOutFloating}
                title={t.wmPopOutFloating}
                onClick={() => {
                  void onPopOutTab(leaf.id, activeTab?.key);
                }}
                className="kveria-btn min-h-6 min-w-6 px-1.5 py-0.5 text-[11px]"
              >
                <IconExternalWindow size={13} />
              </button>
              <button
                type="button"
                data-testid={`kveria-wm-scratchpad-send-${leaf.id}`}
                aria-label={t.wmSendToScratchpad}
                title={t.wmSendToScratchpad}
                onClick={() => onSendToScratchpad(leaf.id, activeTab?.key)}
                className="kveria-btn min-h-6 min-w-6 px-1.5 py-0.5 text-[11px]"
              >
                <IconLayers size={13} />
              </button>
              <button
                type="button"
                data-testid={`kveria-wm-zoom-${leaf.id}`}
                aria-label={isZoomed ? t.wmRestorePane : t.wmZoomPane}
                aria-pressed={isZoomed}
                title={isZoomed ? t.wmRestorePane : t.wmZoomPane}
                onClick={() => onToggleZoom(leaf.id)}
                className="kveria-btn min-h-6 min-w-6 px-1.5 py-0.5 text-[11px]"
              >
                {isZoomed ? (
                  <IconMinimize size={13} />
                ) : (
                  <IconMaximize size={13} />
                )}
              </button>
              {canUndo && (
                <button
                  type="button"
                  data-testid={`kveria-wm-undo-${leaf.id}`}
                  aria-label={t.wmUndoLayout}
                  title={t.wmUndoLayout}
                  onClick={() => onUndoLayout()}
                  className="kveria-btn min-h-6 min-w-6 px-1.5 py-0.5 text-[11px]"
                >
                  <IconUndo size={13} />
                </button>
              )}
              {totalLeaves > 1 && (
                <button
                  type="button"
                  data-testid={`kveria-wm-close-leaf-${leaf.id}`}
                  aria-label={t.wmCloseSplit}
                  title={t.wmCloseSplit}
                  onClick={() => onCloseTabOrLeaf(leaf.id)}
                  className="kveria-btn min-h-6 min-w-6 px-1.5 py-0.5 text-[11px]"
                >
                  <IconClose size={13} />
                </button>
              )}
            </div>
          </div>
        )}

        <div
          className={
            activeTab?.kind === "graph" ||
            activeTab?.kind === "agents" ||
            activeTab?.kind === "canvas"
              ? "flex min-h-0 flex-1 flex-col overflow-hidden"
              : "min-h-0 flex-1 overflow-auto p-3"
          }
        >
          {activeTab !== undefined ? renderPanel(activeTab, leaf.id) : null}
        </div>

        {activeDockZone !== null && (
          <div
            data-testid={`kveria-wm-dock-overlay-${leaf.id}`}
            className="kveria-wm-dock-overlay"
            aria-hidden="true"
          >
            <div
              data-zone="top"
              data-active={activeDockZone === "top" ? "true" : "false"}
              className="kveria-wm-dock-zone"
            >
              {t.wmDockZoneTop}
            </div>
            <div
              data-zone="left"
              data-active={activeDockZone === "left" ? "true" : "false"}
              className="kveria-wm-dock-zone"
            >
              {t.wmDockZoneLeft}
            </div>
            <div
              data-zone="center"
              data-active={activeDockZone === "center" ? "true" : "false"}
              className="kveria-wm-dock-zone"
            >
              {t.wmDockZoneCenter}
            </div>
            <div
              data-zone="right"
              data-active={activeDockZone === "right" ? "true" : "false"}
              className="kveria-wm-dock-zone"
            >
              {t.wmDockZoneRight}
            </div>
            <div
              data-zone="bottom"
              data-active={activeDockZone === "bottom" ? "true" : "false"}
              className="kveria-wm-dock-zone"
            >
              {t.wmDockZoneBottom}
            </div>
          </div>
        )}
      </div>
    );
  };

  const zoomedLeaf =
    layout.zoomedLeafId !== null
      ? findLeafById(layout.root, layout.zoomedLeafId)
      : null;

  const activeScratchTab =
    layout.scratchpadTabs.find(
      (tab) => tab.key === layout.activeScratchpadTabKey,
    ) ??
    layout.scratchpadTabs[0] ??
    null;

  const inAppFloatingPanels = layout.floatingPanels.filter(
    (entry) => !entry.nativeWindowed,
  );

  return (
    <div
      data-testid="kveria-workspace-compositor"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {zoomedLeaf !== null ? (
        renderLeaf(zoomedLeaf)
      ) : (
        <SplitNodeView
          node={layout.root}
          renderLeaf={renderLeaf}
          dividerLabel={t.wmResizeSplitDivider}
          onResizeSplit={onResizeSplit}
        />
      )}

      {inAppFloatingPanels.map((entry) => (
        <section
          key={entry.id}
          data-testid="kveria-floating-window"
          data-floating-id={entry.id}
          aria-label={entry.tab.title}
          className="kveria-floating-window"
          style={{
            left: `${entry.x}px`,
            top: `${entry.y}px`,
            width: `${entry.width}px`,
            height: `${entry.height}px`,
          }}
        >
          <div
            className="flex cursor-move items-center justify-between gap-2 border-b px-3 py-2 text-xs"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
            }}
            onPointerDown={(event) => {
              if (event.button !== 0) {
                return;
              }
              if ((event.target as HTMLElement).closest("button") !== null) {
                return;
              }
              event.preventDefault();
              try {
                event.currentTarget.setPointerCapture(event.pointerId);
              } catch {
                // Ignore synthetic capture failures.
              }
              floatingDragRef.current = {
                floatingId: entry.id,
                pointerId: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                originX: entry.x,
                originY: entry.y,
              };
            }}
            onPointerMove={(event) => {
              const drag = floatingDragRef.current;
              if (drag === null || drag.floatingId !== entry.id) {
                return;
              }
              onUpdateFloatingBounds(entry.id, {
                x: drag.originX + (event.clientX - drag.startX),
                y: drag.originY + (event.clientY - drag.startY),
              });
            }}
            onPointerUp={(event) => {
              const drag = floatingDragRef.current;
              if (drag === null || drag.floatingId !== entry.id) {
                return;
              }
              floatingDragRef.current = null;
              try {
                if (event.currentTarget.hasPointerCapture(drag.pointerId)) {
                  event.currentTarget.releasePointerCapture(drag.pointerId);
                }
              } catch {
                // Ignore capture release failures.
              }
            }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="rounded border px-1.5 py-0.5 text-[10px] font-semibold"
                style={{
                  backgroundColor: "var(--md-secondary-container)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--md-on-secondary-container)",
                }}
              >
                {t.wmFloatingWindowBadge}
              </span>
              <strong className="truncate">{entry.tab.title}</strong>
            </div>
            <button
              type="button"
              data-testid={`kveria-floating-dock-back-${entry.id}`}
              onClick={() => onDockFloatingBack(entry.id)}
              className="kveria-btn kveria-btn-tonal px-2.5 py-1 text-[11px] font-semibold"
            >
              {t.wmDockBack}
            </button>
          </div>
          <div
            className={
              entry.tab.kind === "graph" ||
              entry.tab.kind === "agents" ||
              entry.tab.kind === "canvas"
                ? "flex min-h-0 flex-1 flex-col overflow-hidden"
                : "min-h-0 flex-1 overflow-auto p-3"
            }
          >
            {renderPanel(entry.tab, entry.id)}
          </div>
        </section>
      ))}

      <section
        data-testid="kveria-scratchpad-drawer"
        data-open={layout.scratchpadOpen ? "true" : "false"}
        aria-label={t.wmScratchpadTitle}
        aria-hidden={!layout.scratchpadOpen}
        className="kveria-scratchpad-drawer"
      >
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div className="flex items-center gap-2">
            <IconLayers size={14} />
            <h2 className="text-xs font-semibold">{t.wmScratchpadTitle}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {activeScratchTab !== null && (
              <button
                type="button"
                data-testid="kveria-scratchpad-recall"
                onClick={() => onRecallFromScratchpad(activeScratchTab.key)}
                className="kveria-btn kveria-btn-tonal px-2.5 py-1 text-[11px] font-semibold"
              >
                {t.wmScratchpadRecall}
              </button>
            )}
            <button
              type="button"
              data-testid="kveria-scratchpad-close"
              aria-label={t.settingsCloseButton}
              onClick={() => onToggleScratchpad(false)}
              className="kveria-btn min-h-6 min-w-6 px-2 py-1 text-[11px]"
            >
              <IconClose size={12} />
            </button>
          </div>
        </div>

        <div
          className="flex flex-wrap items-center gap-1 border-b px-3 py-1.5"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          {layout.scratchpadTabs.map((tab) => {
            const selected = activeScratchTab?.key === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                data-testid={`kveria-scratchpad-tab-${tab.key}`}
                aria-pressed={selected}
                onClick={() => onSelectScratchpadTab(tab.key)}
                className="kveria-pill-chip text-[11px] font-medium"
                data-active={selected ? "true" : "false"}
              >
                {tab.title}
              </button>
            );
          })}
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-3 text-xs">
          {layout.scratchpadOpen ? (
            activeScratchTab !== null ? (
              renderPanel(
                activeScratchTab,
                `scratchpad-${activeScratchTab.key}`,
              )
            ) : (
              <p style={{ color: "var(--text-muted)" }}>
                {t.wmScratchpadEmpty}
              </p>
            )
          ) : null}
        </div>
      </section>
    </div>
  );
}
