import type { CanvasThemeMode } from "./theme.ts";
import type { CanvasViewportSnapshot, ViewportBounds } from "./viewport.ts";

/** ARIA live politeness used by canvas announcements. */
export type CanvasAnnouncementPoliteness = "polite" | "assertive";

/** One announcement emitted through the semantic announcer contract. */
export interface CanvasAnnouncement {
  /** Monotonic announcement sequence id. */
  readonly id: number;
  /** Announced message. */
  readonly message: string;
  /** Requested ARIA live politeness. */
  readonly politeness: CanvasAnnouncementPoliteness;
}

/** Plain DOM-neutral live-region projection for an announcement. */
export interface CanvasLiveRegionProjection {
  /** ARIA role (`status` for polite, `alert` for assertive). */
  readonly role: "status" | "alert";
  /** `aria-live` attribute value. */
  readonly "aria-live": CanvasAnnouncementPoliteness;
  /** `aria-atomic` attribute value. */
  readonly "aria-atomic": true;
  /** Text content to project. */
  readonly text: string;
}

/** Listener notified when an announcement is emitted. */
export type CanvasAnnouncementListener = (
  announcement: CanvasAnnouncement,
) => void;

/** Options accepted by {@link CanvasAnnouncer}. */
export interface CanvasAnnouncerOptions {
  /** Maximum retained announcement history. Defaults to `64`. */
  readonly maxHistory?: number;
}

/**
 * Projects an announcement to plain ARIA live-region attributes.
 *
 * @param announcement Announcement to project.
 * @returns DOM-neutral live-region attribute payload.
 */
export function announcementToLiveRegion(
  announcement: CanvasAnnouncement,
): CanvasLiveRegionProjection {
  return {
    role: announcement.politeness === "assertive" ? "alert" : "status",
    "aria-live": announcement.politeness,
    "aria-atomic": true,
    text: announcement.message,
  };
}

/**
 * Headless semantic announcer bus for canvas surfaces.
 *
 * Consumers may project announcements into their own visible/hidden DOM live
 * regions without this package touching DOM APIs directly.
 */
export class CanvasAnnouncer {
  private readonly maxHistory: number;
  private readonly listeners = new Set<CanvasAnnouncementListener>();
  private messages: CanvasAnnouncement[] = [];
  private nextId = 1;
  private disposed = false;

  /**
   * Creates an announcer.
   *
   * @param options History configuration.
   */
  constructor(options: CanvasAnnouncerOptions = {}) {
    this.maxHistory =
      typeof options.maxHistory === "number" &&
      Number.isFinite(options.maxHistory) &&
      options.maxHistory >= 1
        ? Math.floor(options.maxHistory)
        : 64;
  }

  /**
   * Emits a semantic announcement. Empty/whitespace messages are ignored.
   *
   * @param message Message text.
   * @param options Optional ARIA politeness.
   * @returns Announcement record, or `null` when ignored/disposed.
   */
  announce(
    message: string,
    options: { readonly politeness?: CanvasAnnouncementPoliteness } = {},
  ): CanvasAnnouncement | null {
    if (this.disposed) {
      return null;
    }
    const trimmed = message.trim();
    if (trimmed.length === 0) {
      return null;
    }
    const announcement: CanvasAnnouncement = {
      id: this.nextId++,
      message: trimmed,
      politeness: options.politeness ?? "polite",
    };
    this.messages.push(announcement);
    if (this.messages.length > this.maxHistory) {
      this.messages = this.messages.slice(-this.maxHistory);
    }
    for (const listener of [...this.listeners]) {
      listener(announcement);
    }
    return announcement;
  }

  /**
   * Returns retained announcements in emission order.
   *
   * @returns Copied announcement list.
   */
  getMessages(): readonly CanvasAnnouncement[] {
    return [...this.messages];
  }

  /**
   * Returns the most recent announcement.
   *
   * @returns Latest announcement, or `undefined`.
   */
  getLatest(): CanvasAnnouncement | undefined {
    return this.messages[this.messages.length - 1];
  }

  /**
   * Clears retained announcement history.
   */
  clear(): void {
    this.messages = [];
  }

  /**
   * Subscribes to new announcements.
   *
   * @param listener Callback invoked per announcement.
   * @returns Unsubscribe function.
   */
  subscribe(listener: CanvasAnnouncementListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Clears listeners/history and disables further announcements.
   */
  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.messages = [];
  }
}

/** Semantic DOM projection node describing one canvas-rendered element. */
export interface CanvasSemanticNode {
  /** Stable node identifier. */
  readonly id: string;
  /** ARIA role. */
  readonly role: string;
  /** Accessible label. */
  readonly label: string;
  /** Optional accessible description. */
  readonly description?: string;
  /** Optional current value text. */
  readonly value?: string;
  /** Selected state when meaningful. */
  readonly selected?: boolean;
  /** Disabled state when meaningful. */
  readonly disabled?: boolean;
  /** Expanded state when meaningful. */
  readonly expanded?: boolean;
  /** Optional world/screen bounds hint for test projection. */
  readonly bounds?: ViewportBounds;
}

/** Semantic projection snapshot for accessibility/automation checks. */
export interface CanvasSemanticSnapshot {
  /** Currently projected semantic nodes in insertion order. */
  readonly nodes: readonly CanvasSemanticNode[];
  /** Focused semantic node id, or `null`. */
  readonly focusedId: string | null;
  /** ARIA active-descendant id (mirrors focus when set). */
  readonly activeDescendantId: string | null;
}

/** Direction accepted by semantic focus navigation helpers. */
export type SemanticFocusDirection = "next" | "previous" | "first" | "last";

/** Keyboard action resolved from a key name. */
export type CanvasFocusKeyAction = SemanticFocusDirection | "activate";

/** Result of feeding a keyboard key into semantic focus handling. */
export interface CanvasFocusKeyResult {
  /** Whether the key was recognized and handled. */
  readonly handled: boolean;
  /** Resulting focused node id. */
  readonly focusedId: string | null;
  /** Activated node when the action was activation, otherwise `null`. */
  readonly activated: CanvasSemanticNode | null;
}

/** Options accepted by {@link CanvasSemanticProjection}. */
export interface CanvasSemanticProjectionOptions {
  /** Initial semantic nodes. */
  readonly nodes?: readonly CanvasSemanticNode[];
  /** Optional announcer used when focus changes request announcements. */
  readonly announcer?: CanvasAnnouncer;
}

/** Listener notified when semantic projection state changes. */
export type CanvasSemanticProjectionListener = (
  snapshot: CanvasSemanticSnapshot,
) => void;

/**
 * Converts one semantic node into plain ARIA attribute values.
 *
 * @param node Semantic projection node.
 * @returns Plain attribute record suitable for DOM/renderer adapters.
 */
export function semanticNodeToAriaAttributes(
  node: CanvasSemanticNode,
): Readonly<Record<string, string | boolean>> {
  const attributes: Record<string, string | boolean> = {
    role: node.role,
    "aria-label": node.label,
  };
  if (node.description !== undefined) {
    attributes["aria-description"] = node.description;
  }
  if (node.value !== undefined) {
    attributes["aria-valuetext"] = node.value;
  }
  if (node.selected !== undefined) {
    attributes["aria-selected"] = node.selected;
  }
  if (node.disabled !== undefined) {
    attributes["aria-disabled"] = node.disabled;
  }
  if (node.expanded !== undefined) {
    attributes["aria-expanded"] = node.expanded;
  }
  return attributes;
}

/**
 * Maps a keyboard key name to a semantic focus/activation action.
 *
 * @param key Keyboard event key value.
 * @returns Resolved action, or `null` when the key is unrelated.
 */
export function resolveCanvasFocusKey(
  key: string,
): CanvasFocusKeyAction | null {
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return "next";
    case "ArrowLeft":
    case "ArrowUp":
      return "previous";
    case "Home":
      return "first";
    case "End":
      return "last";
    case "Enter":
    case " ":
    case "Spacebar":
      return "activate";
    default:
      return null;
  }
}

/**
 * Computes the next enabled semantic node for keyboard navigation.
 *
 * Time complexity: `O(N)` for `N` nodes. Space complexity: `O(N)`.
 *
 * @param nodes Semantic nodes in projected order.
 * @param currentId Currently focused node id.
 * @param direction Navigation direction.
 * @param options Wrap behavior (defaults to wrapping at either end).
 * @returns Next enabled node id, or `null` when none exists.
 */
export function navigateSemanticFocus(
  nodes: readonly CanvasSemanticNode[],
  currentId: string | null,
  direction: SemanticFocusDirection,
  options: { readonly wrap?: boolean } = {},
): string | null {
  const enabled = nodes.filter((node) => node.disabled !== true);
  if (enabled.length === 0) {
    return null;
  }
  if (direction === "first") {
    return enabled[0]?.id ?? null;
  }
  if (direction === "last") {
    return enabled[enabled.length - 1]?.id ?? null;
  }
  const wrap = options.wrap !== false;
  const index = enabled.findIndex((node) => node.id === currentId);
  if (index === -1) {
    return direction === "next"
      ? (enabled[0]?.id ?? null)
      : (enabled[enabled.length - 1]?.id ?? null);
  }
  const delta = direction === "next" ? 1 : -1;
  const nextIndex = index + delta;
  if (nextIndex >= 0 && nextIndex < enabled.length) {
    return enabled[nextIndex]?.id ?? null;
  }
  if (!wrap) {
    return null;
  }
  const wrappedIndex = nextIndex < 0 ? enabled.length - 1 : 0;
  return enabled[wrappedIndex]?.id ?? null;
}

/**
 * Headless semantic DOM projection and keyboard/focus contract.
 *
 * Manages the accessibility/automation node list, active descendant and
 * deterministic focus navigation without creating DOM nodes or depending on
 * Electron/React Native specifics.
 */
export class CanvasSemanticProjection {
  private readonly nodes = new Map<string, CanvasSemanticNode>();
  private readonly listeners = new Set<CanvasSemanticProjectionListener>();
  private announcer: CanvasAnnouncer | undefined;
  private focusedId: string | null = null;
  private activeDescendantId: string | null = null;
  private disposed = false;

  /**
   * Creates a semantic projection.
   *
   * @param options Initial nodes and announcer.
   */
  constructor(options: CanvasSemanticProjectionOptions = {}) {
    this.announcer = options.announcer;
    if (options.nodes !== undefined) {
      this.setNodes(options.nodes);
    }
  }

  /**
   * Replaces all projected semantic nodes.
   *
   * @param nodes Complete node list in reading/focus order.
   */
  setNodes(nodes: readonly CanvasSemanticNode[]): void {
    this.nodes.clear();
    for (const node of nodes) {
      if (node.id.trim().length === 0) {
        continue;
      }
      this.nodes.set(node.id, { ...node });
    }
    if (this.focusedId !== null && !this.nodes.has(this.focusedId)) {
      this.focusedId = null;
      this.activeDescendantId = null;
    }
    this.notify();
  }

  /**
   * Inserts or updates one semantic node.
   *
   * @param node Semantic node to upsert.
   */
  upsertNode(node: CanvasSemanticNode): void {
    if (node.id.trim().length === 0) {
      return;
    }
    this.nodes.set(node.id, { ...node });
    this.notify();
  }

  /**
   * Removes a semantic node by id.
   *
   * @param id Node identifier.
   * @returns `true` when removed.
   */
  removeNode(id: string): boolean {
    if (!this.nodes.delete(id)) {
      return false;
    }
    if (this.focusedId === id) {
      this.focusedId = null;
      this.activeDescendantId = null;
    }
    this.notify();
    return true;
  }

  /**
   * Returns projected nodes in insertion order.
   *
   * @returns Copied semantic node list.
   */
  getNodes(): readonly CanvasSemanticNode[] {
    return [...this.nodes.values()].map((node) => ({ ...node }));
  }

  /**
   * Returns a projected node by id.
   *
   * @param id Node identifier.
   * @returns Semantic node, or `undefined`.
   */
  getNode(id: string): CanvasSemanticNode | undefined {
    const node = this.nodes.get(id);
    return node === undefined ? undefined : { ...node };
  }

  /**
   * Returns the focused semantic node id.
   *
   * @returns Focused id or `null`.
   */
  getFocusedId(): string | null {
    return this.focusedId;
  }

  /**
   * Returns the ARIA active-descendant id.
   *
   * @returns Active descendant id or `null`.
   */
  getActiveDescendantId(): string | null {
    return this.activeDescendantId;
  }

  /**
   * Focuses a semantic node.
   *
   * @param id Node id, or `null` to blur.
   * @param options Optional announcement behavior.
   * @returns `true` when focus changed/applied.
   */
  focus(
    id: string | null,
    options: { readonly announce?: boolean } = {},
  ): boolean {
    if (id === null) {
      this.blur();
      return true;
    }
    const node = this.nodes.get(id);
    if (node === undefined) {
      return false;
    }
    const changed = this.focusedId !== id || this.activeDescendantId !== id;
    this.focusedId = id;
    this.activeDescendantId = id;
    if (options.announce === true) {
      this.announcer?.announce(
        node.value !== undefined ? `${node.label}, ${node.value}` : node.label,
        { politeness: "polite" },
      );
    }
    if (changed) {
      this.notify();
    }
    return true;
  }

  /**
   * Clears semantic focus.
   */
  blur(): void {
    if (this.focusedId === null && this.activeDescendantId === null) {
      return;
    }
    this.focusedId = null;
    this.activeDescendantId = null;
    this.notify();
  }

  /**
   * Moves focus in the requested semantic direction.
   *
   * @param direction Navigation direction.
   * @param options Wrap and announcement behavior.
   * @returns New focused id, or `null` when no node could be focused.
   */
  moveFocus(
    direction: SemanticFocusDirection,
    options: { readonly wrap?: boolean; readonly announce?: boolean } = {},
  ): string | null {
    const nextId = navigateSemanticFocus(
      [...this.nodes.values()],
      this.focusedId,
      direction,
      { wrap: options.wrap },
    );
    if (nextId === null) {
      return null;
    }
    this.focus(nextId, { announce: options.announce === true });
    return nextId;
  }

  /**
   * Handles a keyboard key for focus navigation/activation.
   *
   * @param key Keyboard event key value.
   * @param options Wrap and announcement behavior.
   * @returns Structured key handling result.
   */
  handleKey(
    key: string,
    options: { readonly wrap?: boolean; readonly announce?: boolean } = {},
  ): CanvasFocusKeyResult {
    const action = resolveCanvasFocusKey(key);
    if (action === null) {
      return {
        handled: false,
        focusedId: this.focusedId,
        activated: null,
      };
    }
    if (action === "activate") {
      const node =
        this.focusedId === null ? undefined : this.nodes.get(this.focusedId);
      return {
        handled: node !== undefined,
        focusedId: this.focusedId,
        activated: node === undefined ? null : { ...node },
      };
    }
    const nextId = this.moveFocus(action, {
      wrap: options.wrap,
      announce: options.announce,
    });
    return {
      handled: nextId !== null,
      focusedId: this.focusedId,
      activated: null,
    };
  }

  /**
   * Returns an immutable semantic projection snapshot.
   *
   * @returns Current semantic snapshot.
   */
  getSnapshot(): CanvasSemanticSnapshot {
    return {
      nodes: this.getNodes(),
      focusedId: this.focusedId,
      activeDescendantId: this.activeDescendantId,
    };
  }

  /**
   * Replaces the announcer used for focus announcements.
   *
   * @param announcer Announcer, or `undefined` to detach.
   */
  setAnnouncer(announcer: CanvasAnnouncer | undefined): void {
    this.announcer = announcer;
  }

  /**
   * Subscribes to semantic projection updates.
   *
   * @param listener Callback invoked with the new snapshot.
   * @returns Unsubscribe function.
   */
  subscribe(listener: CanvasSemanticProjectionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Clears state/listeners and disables further updates.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.nodes.clear();
    this.listeners.clear();
    this.focusedId = null;
    this.activeDescendantId = null;
  }

  private notify(): void {
    if (this.disposed || this.listeners.size === 0) {
      return;
    }
    const snapshot = this.getSnapshot();
    for (const listener of [...this.listeners]) {
      listener(snapshot);
    }
  }
}

/** Stable snapshot exposed by the surface test registry for headed E2E tests. */
export interface CanvasSurfaceTestSnapshot {
  /** Stable surface identifier. */
  readonly surfaceId: string;
  /** Whether the host has been disposed. */
  readonly disposed: boolean;
  /** Whether rendering is paused by visibility/offscreen state. */
  readonly paused: boolean;
  /** Whether the host requested scene rendering to be running. */
  readonly running: boolean;
  /** Logical width in CSS pixels. */
  readonly width: number;
  /** Logical height in CSS pixels. */
  readonly height: number;
  /** Effective device pixel ratio. */
  readonly dpr: number;
  /** Active scene render mode. */
  readonly renderMode: "always" | "onDemand";
  /** Current resolved theme mode. */
  readonly themeMode: CanvasThemeMode;
  /** Current resolved theme cache key. */
  readonly themeKey: string;
  /** Current viewport transform/size snapshot. */
  readonly viewport: CanvasViewportSnapshot;
  /** Registered layer ids in draw order. */
  readonly layerIds: readonly string[];
  /** Number of dirty/render requests observed by the host. */
  readonly renderRequests: number;
  /** Recent semantic announcements. */
  readonly announcements: readonly CanvasAnnouncement[];
  /** Current semantic projection nodes. */
  readonly semanticNodes: readonly CanvasSemanticNode[];
  /** Currently focused semantic node id. */
  readonly focusedSemanticId: string | null;
}

/** Stable test hooks registered per canvas surface. */
export interface CanvasSurfaceTestHooks {
  /** Returns a JSON-safe snapshot for Playwright/automation inspection. */
  readonly getSnapshot: () => CanvasSurfaceTestSnapshot;
  /** Requests a redraw through the host dirty scheduler. */
  readonly markDirty?: (reason?: string) => void;
  /** Flushes one deterministic frame when supported. */
  readonly flush?: () => void;
  /** Focuses a semantic node by id. */
  readonly focusSemanticNode?: (id: string | null) => boolean;
  /** Emits a semantic announcement. */
  readonly announce?: (
    message: string,
    politeness?: CanvasAnnouncementPoliteness,
  ) => CanvasAnnouncement | null;
}

/**
 * Headless registry exposing stable per-surface automation hooks.
 *
 * The default singleton is attached to `globalThis` under
 * {@link CANVAS_SURFACE_TEST_REGISTRY_KEY} so headed Playwright tests can
 * inspect mounted surfaces without importing browser-only modules.
 */
export class CanvasTestRegistry {
  private readonly entries = new Map<string, CanvasSurfaceTestHooks>();

  /**
   * Registers hooks for a surface id.
   *
   * @param id Stable surface identifier.
   * @param hooks Test hooks implementation.
   * @returns Unregister callback that only removes this registration if still current.
   */
  register(id: string, hooks: CanvasSurfaceTestHooks): () => void {
    this.entries.set(id, hooks);
    return () => {
      if (this.entries.get(id) === hooks) {
        this.entries.delete(id);
      }
    };
  }

  /**
   * Gets hooks for a surface id.
   *
   * @param id Surface identifier.
   * @returns Registered hooks, or `undefined`.
   */
  get(id: string): CanvasSurfaceTestHooks | undefined {
    return this.entries.get(id);
  }

  /**
   * Checks whether a surface id is registered.
   *
   * @param id Surface identifier.
   * @returns `true` when registered.
   */
  has(id: string): boolean {
    return this.entries.has(id);
  }

  /**
   * Lists registered surface ids.
   *
   * @returns Registered ids.
   */
  listIds(): string[] {
    return [...this.entries.keys()];
  }

  /**
   * Returns a surface snapshot when registered.
   *
   * @param id Surface identifier.
   * @returns Snapshot, or `undefined`.
   */
  snapshot(id: string): CanvasSurfaceTestSnapshot | undefined {
    return this.entries.get(id)?.getSnapshot();
  }

  /**
   * Removes all registrations.
   */
  clear(): void {
    this.entries.clear();
  }
}

/** Global property under which the default {@link CanvasTestRegistry} lives. */
export const CANVAS_SURFACE_TEST_REGISTRY_KEY =
  "__kveriaCanvasSurfaceTestRegistry";

/**
 * Returns the process-wide test registry, creating and publishing it lazily.
 *
 * @returns Global {@link CanvasTestRegistry} instance.
 */
export function getCanvasTestRegistry(): CanvasTestRegistry {
  const globalObject = globalThis as unknown as Record<string, unknown>;
  const existing = globalObject[CANVAS_SURFACE_TEST_REGISTRY_KEY];
  if (existing instanceof CanvasTestRegistry) {
    return existing;
  }
  if (
    typeof existing === "object" &&
    existing !== null &&
    typeof (existing as CanvasTestRegistry).register === "function" &&
    typeof (existing as CanvasTestRegistry).snapshot === "function" &&
    typeof (existing as CanvasTestRegistry).listIds === "function"
  ) {
    return existing as CanvasTestRegistry;
  }
  const registry = new CanvasTestRegistry();
  globalObject[CANVAS_SURFACE_TEST_REGISTRY_KEY] = registry;
  return registry;
}

let surfaceIdCounter = 0;

/**
 * Creates a stable unique fallback surface identifier.
 *
 * @param prefix Optional id prefix.
 * @returns Unique surface id.
 */
export function createCanvasSurfaceId(prefix = "canvas-surface"): string {
  surfaceIdCounter += 1;
  return `${prefix}-${surfaceIdCounter}`;
}
