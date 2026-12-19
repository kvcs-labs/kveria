/** Supported panel surface types hosted inside `@kveria/panel-wm` leaves and overlays. */
export type PanelKind =
  | "explorer"
  | "notes"
  | "graph"
  | "canvas"
  | "workflow"
  | "reader"
  | "evidence"
  | "agents"
  | "inspector"
  | "terminal";

/** Split axis along which two sibling layout nodes are divided. */
export type SplitAxis = "horizontal" | "vertical";

/** Five-zone drag-and-drop docking target within a leaf panel bounding box. */
export type DockZone = "center" | "left" | "right" | "top" | "bottom";

/** Modifier key bound to Hyprland-style workspace pointer gestures. */
export type WorkspaceModKey = "Alt" | "Meta";

/** Individual tab item hosted inside a `PanelLeafNode`, floating window, or scratchpad. */
export interface PanelTabItem {
  readonly key: string;
  readonly kind: PanelKind;
  readonly title: string;
  readonly notePath?: string;
  readonly agentSessionId?: string;
  readonly closable?: boolean;
}

/** Terminal leaf container hosting one or more `PanelTabItem` entries. */
export interface PanelLeafNode {
  readonly type: "leaf";
  readonly id: string;
  readonly tabs: readonly PanelTabItem[];
  readonly activeTabKey: string;
}

/** Binary split container dividing space between `first` and `second` children. */
export interface PanelSplitNode {
  readonly type: "split";
  readonly id: string;
  readonly axis: SplitAxis;
  readonly ratio: number;
  readonly first: LayoutNode;
  readonly second: LayoutNode;
}

/** Recursive binary layout tree node. */
export type LayoutNode = PanelLeafNode | PanelSplitNode;

/** Floating panel entry rendered either inside a native Electron window or an in-app frame. */
export interface FloatingPanelEntry {
  readonly id: string;
  readonly tab: PanelTabItem;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly nativeWindowed: boolean;
}

/** Complete pure-data workspace window-manager state snapshot. */
export interface WorkspaceLayoutState {
  readonly root: LayoutNode;
  readonly focusedLeafId: string;
  readonly zoomedLeafId: string | null;
  readonly floatingPanels: readonly FloatingPanelEntry[];
  readonly scratchpadOpen: boolean;
  readonly scratchpadTabs: readonly PanelTabItem[];
  readonly activeScratchpadTabKey: string | null;
  readonly sidebarRatio: number;
  readonly inspectorRatio: number;
  readonly nextNodeSeq: number;
}

/** Pure DOM-free bounding rectangle used for dock-zone hit testing. */
export interface DockRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Minimum allowable normalized split ratio (`12%`). */
export const LAYOUT_MIN_RATIO = 0.12;

/** Maximum allowable normalized split ratio (`88%`). */
export const LAYOUT_MAX_RATIO = 0.88;
