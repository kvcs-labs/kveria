import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type Viewport,
} from "@xyflow/react";
import {
  DEFAULT_VIEWPORT_MAX_ZOOM,
  DEFAULT_VIEWPORT_MIN_ZOOM,
  CanvasAnnouncer,
  CanvasSemanticProjection,
  CanvasSurface,
  createCanvasSurfaceId,
  type CanvasSceneHost,
  type CanvasTheme,
} from "@kveria/canvas-surface";
import {
  resolveCanvasSurfaceConfig,
  resolveGraphCanvasConfig,
  type CanvasSurfaceConfig,
  type CanvasSurfaceConfigPatch,
  type GraphCanvasConfigPatch,
  type LocaleId,
} from "@kveria/core";
import {
  CANVAS_LIMITS,
  CANVAS_DEFAULT_LAYER_IDS,
  CANVAS_VAULT_GRAPH_STATUS_EXTENSION_KEY,
  CANVAS_NODE_REGISTRY_LIMITS,
  CANVAS_MOTION_LIMITS,
  CANVAS_ACTOR_EXTENSION_KEY,
  CANVAS_ACTOR_WORLD_EXTENSION_KEY,
  CANVAS_ACTOR_LIMITS,
  canConnectCanvasNodePorts,
  createCanvasEdge,
  createCanvasLocalId,
  createCanvasMotionEasing,
  createCanvasNode,
  createCanvasTimeline,
  createCanvasActorConfig,
  createCanvasActorControl,
  createCanvasActorWorld,
  hasCanvasActorConfiguration,
  deleteCanvasMotionKeyframe,
  deleteCanvasMotionTrack,
  evaluateCanvasMotion,
  formatCanvasMotionValueForInput,
  getDefaultCanvasMotionProperty,
  getCanvasMotionPropertiesForTarget,
  getDefaultCanvasMotionValue,
  isCanvasMotionEasingType,
  isCanvasMotionPropertyValidForTarget,
  parseCanvasMotionValueInput,
  readCanvasGeneratedProvenance,
  readCanvasMotionFrameExtension,
  readCanvasMotionPropertyValue,
  runCanvasGeneratorNode,
  updateCanvasMotionTimeline,
  upsertCanvasMotionKeyframe,
  CanvasMotionPlayer,
  buildCanvasSelectionSummary,
  findCanvasPluginMotionNode,
  invokeCanvasPluginMotionNode,
  pluginMotionDescriptorAllowsMode,
  getDefaultCanvasNodeRegistry,
  type CanvasAgentSelectionSummary,
  type CanvasCommand,
  type CanvasActorConfig,
  type CanvasActorControl,
  type CanvasActorWorldConfig,
  type CanvasActorStateSnapshot,
  type CanvasActorWorld,
  type CanvasActorFrame,
  type CanvasActorEffect,
  type CanvasPluginBehaviorResolverContext,
  type CanvasMotionPlayerState,
  type CanvasMotionTimelineErrorCode,
  type CanvasNodeRegistry,
  type CanvasPluginMotionHost,
  type CanvasPluginMotionInvokeRequest,
  type CanvasPluginMotionNodeDescriptor,
} from "./core.ts";
import { decodeCanvasSavedGraphViewMetadata } from "./graph-view.ts";
import {
  decodeCanvasLinkedViewMetadata,
  evaluateCanvasLinkedViewStatus,
  type CanvasLinkedViewDiagnosticCode,
} from "./linked-view.ts";
import type { CanvasLinkedViewHost } from "./linked-view-host.ts";
import { CANVAS_FLOW_EDGE_TYPES, type CanvasFlowEdgeData } from "./edges.tsx";
import {
  getCanvasTranslations,
  type CanvasTranslationCatalog,
} from "./i18n.ts";
import {
  computeCombinedStrokesBounds,
  hitTestInkAtPoint,
  hitTestInkSelectionHandle,
  sampleEraserPath,
  sortLayersInDrawOrder,
  splitCanvasStrokeByCircle,
  strokesInLasso,
  transformStrokePoints,
  type CanvasEraserMode,
  type CanvasStrokeTransform,
  type InkTransformHandleKind,
} from "./ink-geometry.ts";
import {
  CANVAS_ERASER_WIDTH_PRESETS,
  CANVAS_HIGHLIGHTER_COLOR_SWATCHES,
  CANVAS_HIGHLIGHTER_WIDTH_PRESETS,
  CANVAS_PEN_COLOR_SWATCHES,
  CANVAS_PEN_WIDTH_PRESETS,
  clampBrushOpacity,
  clampBrushSizePx,
  clampUnitBrushParam,
  createInitialBrushState,
  cssColorToHexInput,
  normalizeBrushHexColor,
  type CanvasInkBrushSettings,
  type CanvasInkBrushState,
  type CanvasInkBrushTool,
} from "./brush-presets.ts";
import {
  CANVAS_PAGE_LAYOUT_MODES,
  CANVAS_PAPER_TEMPLATES,
  MAX_CANVAS_PAGES,
  readCanvasPaperConfig,
  shouldAutoAppendCanvasPage,
  type CanvasDocumentPaperConfig,
  type CanvasPageLayoutMode,
  type CanvasPaperTemplate,
} from "./paper-layout.ts";
import {
  anchorStrokeToPdfBackdrop,
  readCanvasPdfBackdropConfig,
  type CanvasPdfBackdropHost,
} from "./pdf-backdrop.ts";
import {
  buildInkRegionLinkCommand,
  extractCanvasInkBacklinks,
  readCanvasInkLink,
  type CanvasInkBacklinkEntry,
  type CanvasInkLinkKind,
} from "./ink-links.ts";
import {
  CANVAS_SHAPE_KINDS,
  buildGeometricShape,
  recognizeFreehandShape,
  type CanvasShapeKind,
  type CanvasShapePoint,
} from "./shape-geometry.ts";
import {
  CANVAS_PRESSURE_CURVE_PRESETS,
  applyPressureCurve,
  buildCanvasStylusExtension,
  clampPressureCurve,
  extractStylusSample,
  isInteractiveSpaceControl,
  isPenEraserPointer,
  isTempPanPointer,
  readPredictedPointerEvents,
  shouldAcceptInkPointer,
  type CanvasPressureCurveConfig,
  type CanvasStylusBarrelAction,
  type CanvasStylusSample,
} from "./stylus-input.ts";
import { computePersistedStrokeOutline } from "./stroke-outline.ts";
import { createCanvasLayers } from "./layers.ts";
import {
  CANVAS_FLOW_NODE_TYPES,
  resolveCanvasFlowNodeType,
  type CanvasFlowActorRuntime,
  type CanvasFlowNodeData,
  type CanvasNodeLabels,
} from "./nodes.tsx";
import {
  CanvasActorInspector,
  CanvasActorWorldPanel,
  type CanvasActorCommitResult,
} from "./actor-panel.tsx";
import type { CanvasSandboxHostOptions } from "./sandbox-node-renderer.tsx";
import { CanvasRuntime } from "./runtime.ts";
import { snapshotCanvasDocument } from "./history.ts";
import {
  computeCanvasNodeScreenRect,
  computeCanvasStrokeScreenRect,
  getCanvasPanelTestRegistry,
} from "./test-hooks.ts";
import {
  observeCanvasPanelTheme,
  resolveCanvasBackgroundOptions,
  resolveCanvasColor,
  resolveCanvasPanelTheme,
} from "./theme.ts";
import type {
  CanvasBounds,
  CanvasDocument,
  CanvasEdge,
  CanvasGeneratorData,
  CanvasMotionEasingType,
  CanvasMotionFrame,
  CanvasMotionProperty,
  CanvasMotionTarget,
  CanvasMotionTargetKind,
  CanvasNode,
  CanvasNodeType,
  CanvasResourceRef,
  CanvasStroke,
  CanvasStrokePoint,
  CanvasToolMode,
} from "./types.ts";
import { isSafeRelativeVaultPath } from "./validation.ts";
import { importJsonCanvasDocument } from "./export-json-canvas.ts";
import {
  CanvasExportDialog,
  type CanvasExportSelectionInput,
  type CanvasPanelExportRequest,
  type CanvasPanelExportResponse,
} from "./CanvasExportDialog.tsx";

/** External conflict snapshot displayed by the Canvas conflict banner. */
export interface CanvasPanelConflictState {
  readonly detectedAt?: string;
  readonly source?: "external-change" | "save-conflict";
  readonly diskExists?: boolean;
  readonly diskSha256?: string | null;
  readonly diskText?: string | null;
}

/** Status of the canvas document backing a Canvas Panel instance. */
export type CanvasPanelStatus = "loading" | "ready" | "error" | "unsupported";

/** Import request emitted after parsing a user-selected `.canvas` file. */
export interface CanvasPanelImportRequest {
  /** Validated imported document. */
  readonly document: CanvasDocument;
  /** Original `.canvas` file name. */
  readonly fileName: string;
  /** Explicit import warnings. */
  readonly warnings: readonly string[];
}

/** Host response returned after creating a new `.kvcanvas` from import. */
export interface CanvasPanelImportResponse {
  readonly ok: boolean;
  readonly fileName?: string;
  readonly error?: string | null;
  readonly code?: string;
}

/** Props accepted by the portable hybrid Canvas Panel component. */
export interface CanvasPanelProps {
  /** Optional stable surface id for test hooks (generated when omitted). */
  readonly surfaceId?: string;
  /** Active Vault file path (used for labels/test attributes). */
  readonly filePath?: string | null;
  /** Optional tab title. */
  readonly title?: string;
  /** Current validated `.kvcanvas` document. */
  readonly document: CanvasDocument;
  /** Active UI locale. */
  readonly locale: LocaleId;
  /** Profile Canvas/Ink config patch or resolved surface config. */
  readonly canvasConfig?: CanvasSurfaceConfigPatch | CanvasSurfaceConfig;
  /** Profile Graph config patch used for background grid defaults. */
  readonly graphConfig?: GraphCanvasConfigPatch;
  /** Loading/error/unsupported status for fallback rendering. */
  readonly status?: CanvasPanelStatus;
  /** Optional fallback reason shown in loading/error/unsupported states. */
  readonly statusMessage?: string | null;
  /** Disable all document mutations while keeping navigation/selection available. */
  readonly readOnly?: boolean;
  /** Whether the document has unsaved changes. */
  readonly dirty?: boolean;
  /** Whether a save operation is currently running. */
  readonly saving?: boolean;
  /** External-change / save conflict metadata. */
  readonly conflict?: CanvasPanelConflictState | null;
  /** Set when the backing file was removed from disk. */
  readonly deletedOnDisk?: boolean;
  /** Localized or sanitized save error banner text. */
  readonly saveError?: string | null;
  /** Optional default resource ref used when adding Vault reference nodes. */
  readonly defaultReference?: CanvasResourceRef;
  /** Called after every committed document mutation in the panel. */
  readonly onChange: (document: CanvasDocument) => void;
  /** Requests saving the current document (Ctrl/Cmd+S or toolbar). */
  readonly onRequestSave?: (document: CanvasDocument) => void | Promise<void>;
  /** Conflict/deleted banner actions. */
  readonly onReloadFromDisk?: () => void;
  readonly onOverwriteDisk?: () => void | Promise<void>;
  readonly onSaveAsCopy?: () => void | Promise<void>;
  readonly onSaveDeletedBack?: () => void | Promise<void>;
  readonly onDismissConflict?: () => void;
  /** Called when a node reference button is activated. */
  readonly onOpenResource?: (
    reference: CanvasResourceRef,
    node: CanvasNode,
  ) => void;
  /** Refreshes a linked saved graph view live from the active Vault Graph. */
  readonly onRefreshSavedGraphView?: () => void | Promise<void>;
  /** Optional host callbacks/facts for generic plugin-driven linked Canvas projections. */
  readonly linkedView?: CanvasLinkedViewHost;
  /**
   * Keeps runtime actor controls/behaviors interactive while document edits
   * remain disabled under `readOnly` (used by read-only plugin projections).
   */
  readonly allowRuntimeControlsInReadOnly?: boolean;
  /** Optional typed node registry; defaults to bundled definitions. */
  readonly nodeRegistry?: CanvasNodeRegistry;
  /** Host-mediated sandbox renderer resolver and callbacks. */
  readonly sandboxHost?: CanvasSandboxHostOptions;
  /** Optional host hook for sandboxed plugin motion/generator node discovery and execution. */
  readonly motionHost?: CanvasPluginMotionHost;
  /** Host-mediated resolver for safe local `kveria-media://` images. */
  readonly resolveMediaUrl?: (value: string, node: CanvasNode) => string | null;
  /** Enable React Flow viewport culling (`onlyRenderVisibleElements`). */
  readonly onlyRenderVisibleElements?: boolean;
  /** Low-zoom LOD threshold for heavy declarative/sandbox bodies. */
  readonly lodThreshold?: number;
  /** Controlled export dialog open state (optional). */
  readonly exportDialogOpen?: boolean;
  /** Called when the export dialog open state changes. */
  readonly onExportDialogOpenChange?: (open: boolean) => void;
  /** Host save callback for export requests. */
  readonly onExportCanvas?: (
    request: CanvasPanelExportRequest,
  ) => Promise<CanvasPanelExportResponse>;
  /** Host callback creating a new canvas from an imported `.canvas` file. */
  readonly onImportCanvas?: (
    request: CanvasPanelImportRequest,
  ) => Promise<CanvasPanelImportResponse>;
  /** Node IDs recently changed by an approved Agent write (visual highlight). */
  readonly highlightedNodeIds?: readonly string[];
  /** Whether an external Agent-originated change can be undone via the toolbar Undo action. */
  readonly agentUndoAvailable?: boolean;
  /** Localized label/tooltip for the external Agent undo action. */
  readonly agentUndoLabel?: string;
  /** Undo callback for the most recent Agent-originated canvas change. */
  readonly onUndoAgentChange?: () => void | Promise<void>;
  /** Emits a bounded explicit selection summary for Agent context chips. */
  readonly onSelectionChange?: (selection: CanvasAgentSelectionSummary) => void;
  /** Invoked by "Ask Agent about selection" with the bounded selection summary. */
  readonly onAskAgentAboutSelection?: (
    selection: CanvasAgentSelectionSummary,
  ) => void;
  /** Initial state for pen-only palm rejection mode on Ink tools (defaults to `false`). */
  readonly defaultPenOnlyInk?: boolean;
  /** Initial active Canvas tool mode (defaults to `"select"`). */
  readonly defaultToolMode?: CanvasToolMode;
  /** Initial eraser mode (`"object"` or `"split"`, defaults to `"object"`). */
  readonly defaultEraserMode?: CanvasEraserMode;
  /** Initial geometric shape tool kind (defaults to `"line"`). */
  readonly defaultShapeKind?: CanvasShapeKind;
  /** Initial state for freehand hold-to-snap shape regularization (defaults to `false`). */
  readonly defaultAutoSnapShapes?: boolean;
  /** Initial stylus pressure curve parameters (defaults to linear identity). */
  readonly defaultPressureCurve?: Partial<CanvasPressureCurveConfig>;
  /** Initial stylus secondary barrel button action (defaults to `"pan"`). */
  readonly defaultStylusBarrelAction?: CanvasStylusBarrelAction;
  /** Optional host/plugin adapter supplying rasterized PDF backdrop pages. */
  readonly pdfBackdropHost?: CanvasPdfBackdropHost;
  /** Called when the user activates "Open link" on linked Ink strokes. */
  readonly onOpenInkLink?: (entry: CanvasInkBacklinkEntry) => void;
  /** Called when the user activates "Export PDF + Ink" for an active PDF backdrop. */
  readonly onExportAnnotatedPdf?: (
    document: CanvasDocument,
  ) => void | Promise<void>;
}

type FlowNode = Node<CanvasFlowNodeData>;
type FlowEdge = Edge;

interface FlowNodeCallbacks {
  readonly onUpdateData: (
    nodeId: string,
    patch: Record<string, unknown>,
  ) => void;
  readonly onResize: (nodeId: string, width: number, height: number) => void;
  readonly onOpenReference: (
    reference: CanvasResourceRef,
    node: CanvasNode,
  ) => void;
}

interface StrokeGesture {
  readonly kind: "stroke";
  readonly source: "overlay";
  readonly pointerId: number;
  readonly tool: "pen" | "highlighter";
  readonly stroke: CanvasStroke;
  readonly points: CanvasStrokePoint[];
  readonly stylusSamples: CanvasStylusSample[];
  predictedPoints: CanvasStrokePoint[];
  snappedStroke: CanvasStroke | null;
}

interface ShapeGesture {
  readonly kind: "shape";
  readonly source: "overlay";
  readonly pointerId: number;
  readonly shapeKind: CanvasShapeKind;
  readonly start: CanvasShapePoint;
  lastEnd: CanvasShapePoint;
  constrained: boolean;
  readonly stroke: CanvasStroke;
}

interface EraseGesture {
  readonly kind: "erase";
  readonly source: "host" | "overlay";
  readonly mode: CanvasEraserMode;
  readonly pointerId: number;
  readonly erased: Set<string>;
  readonly workingStrokes: Map<string, readonly CanvasStroke[]>;
  lastWorld: { readonly x: number; readonly y: number } | null;
}

interface LassoGesture {
  readonly kind: "lasso";
  readonly source: "overlay";
  readonly pointerId: number;
  readonly points: Array<{ readonly x: number; readonly y: number }>;
}

interface MoveInkGesture {
  readonly kind: "move";
  readonly source: "host";
  readonly pointerId: number;
  readonly start: { readonly x: number; readonly y: number };
  readonly ids: string[];
}

interface PanGesture {
  readonly kind: "pan";
  readonly source: "host" | "overlay";
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startPanX: number;
  readonly startPanY: number;
}

interface TransformInkGesture {
  readonly kind: "transform";
  readonly source: "host";
  readonly pointerId: number;
  readonly handle: InkTransformHandleKind;
  readonly ids: readonly string[];
  readonly initialStrokes: readonly CanvasStroke[];
  readonly initialBounds: CanvasBounds;
  readonly startWorld: { readonly x: number; readonly y: number };
  currentTransform: CanvasStrokeTransform;
}

type InkGesture =
  | StrokeGesture
  | ShapeGesture
  | EraseGesture
  | LassoGesture
  | MoveInkGesture
  | TransformInkGesture
  | PanGesture;

const ROUND_FACTOR = 1000;

function roundCoord(value: number): number {
  return Math.round(value * ROUND_FACTOR) / ROUND_FACTOR;
}

function formatCanvasTimelineSeconds(timeMs: number): string {
  const safe = Number.isFinite(timeMs) ? timeMs : 0;
  return `${(safe / 1000).toFixed(2)}s`;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof target !== "object" || target === null) {
    return false;
  }
  const element = target as {
    readonly tagName?: string;
    readonly isContentEditable?: boolean;
  };
  if (element.isContentEditable === true) {
    return true;
  }
  return (
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT"
  );
}

function canvasNodeLabels(t: CanvasTranslationCatalog): CanvasNodeLabels {
  return {
    canvasNodeNoteTitle: t.canvasNodeNoteTitle,
    canvasNodeVaultNoteTitle: t.canvasNodeVaultNoteTitle,
    canvasNodeFileTitle: t.canvasNodeFileTitle,
    canvasNodeImageTitle: t.canvasNodeImageTitle,
    canvasNodeVisualTitle: t.canvasNodeVisualTitle,
    canvasNodeEvidenceTitle: t.canvasNodeEvidenceTitle,
    canvasNodeMathTitle: t.canvasNodeMathTitle,
    canvasNodeMathPlaceholder: t.canvasNodeMathPlaceholder,
    canvasNodeMathError: t.canvasNodeMathError,
    canvasNodeGroupTitle: t.canvasNodeGroupTitle,
    canvasNodeGeneratorTitle: t.canvasNodeGeneratorTitle,
    canvasNodeControlTitle: t.canvasNodeControlTitle,
    canvasActorNodeControlsLabel: t.canvasActorNodeControlsLabel,
    canvasNodeOpenReference: t.canvasNodeOpenReference,
    canvasNodePathLabel: t.canvasNodePathLabel,
    canvasNodeTextPlaceholder: t.canvasNodeTextPlaceholder,
    canvasNodeTitlePlaceholder: t.canvasNodeTitlePlaceholder,
    canvasNodeGroupTitlePlaceholder: t.canvasNodeGroupTitlePlaceholder,
    canvasNodeReferenceMissing: t.canvasNodeReferenceMissing,
    canvasNodeReferenceUnsupported: t.canvasNodeReferenceUnsupported,
    canvasNodeUnknownType: t.canvasNodeUnknownType,
    canvasNodeUnknownHint: t.canvasNodeUnknownHint,
    canvasNodeStatusMissing: t.canvasNodeStatusMissing,
    canvasNodeStatusStale: t.canvasNodeStatusStale,
    canvasNodeDeclarativeFormLabel: t.canvasNodeDeclarativeFormLabel,
    canvasNodeDeclarativeTableLabel: t.canvasNodeDeclarativeTableLabel,
    canvasNodeDeclarativeMarkdownLabel: t.canvasNodeDeclarativeMarkdownLabel,
    canvasNodeDeclarativeImageLabel: t.canvasNodeDeclarativeImageLabel,
    canvasNodeDeclarativeEmpty: t.canvasNodeDeclarativeEmpty,
    canvasNodeImageUnavailable: t.canvasNodeImageUnavailable,
    canvasNodeSandboxTitle: t.canvasNodeSandboxTitle,
    canvasNodeSandboxLoading: t.canvasNodeSandboxLoading,
    canvasNodeSandboxUnavailable: t.canvasNodeSandboxUnavailable,
    canvasNodeSandboxLimit: t.canvasNodeSandboxLimit,
    canvasNodeSandboxError: t.canvasNodeSandboxError,
    canvasNodeSandboxReload: t.canvasNodeSandboxReload,
    canvasNodeRendererError: t.canvasNodeRendererError,
    canvasNodeRendererMissing: t.canvasNodeRendererMissing,
    canvasNodeExportFormatsLabel: t.canvasNodeExportFormatsLabel,
    canvasNodeGeneratedLive: t.canvasNodeGeneratedLive,
    canvasNodeGeneratedBaked: t.canvasNodeGeneratedBaked,
    canvasGeneratorStatusLive: t.canvasGeneratorStatusLive,
    canvasGeneratorStatusBaked: t.canvasGeneratorStatusBaked,
    canvasGeneratorStatusError: t.canvasGeneratorStatusError,
  };
}

function canvasMotionPropertyLabel(
  property: CanvasMotionProperty,
  t: CanvasTranslationCatalog,
): string {
  switch (property) {
    case "position.x":
      return t.canvasMotionPropertyPositionX;
    case "position.y":
      return t.canvasMotionPropertyPositionY;
    case "width":
      return t.canvasMotionPropertyWidth;
    case "height":
      return t.canvasMotionPropertyHeight;
    case "rotation":
      return t.canvasMotionPropertyRotation;
    case "scale":
      return t.canvasMotionPropertyScale;
    case "opacity":
      return t.canvasMotionPropertyOpacity;
    case "fill":
      return t.canvasMotionPropertyFill;
    case "stroke":
      return t.canvasMotionPropertyStroke;
    case "textColor":
      return t.canvasMotionPropertyTextColor;
    case "fontSize":
      return t.canvasMotionPropertyFontSize;
    case "visible":
      return t.canvasMotionPropertyVisible;
    case "strokeWidth":
      return t.canvasMotionPropertyStrokeWidth;
    case "drawProgress":
      return t.canvasMotionPropertyDrawProgress;
    case "panX":
      return t.canvasMotionPropertyPanX;
    case "panY":
      return t.canvasMotionPropertyPanY;
    case "zoom":
      return t.canvasMotionPropertyZoom;
  }
}

function canvasMotionTargetKindLabel(
  kind: CanvasMotionTargetKind,
  t: CanvasTranslationCatalog,
): string {
  switch (kind) {
    case "node":
      return t.canvasTimelineTargetNode;
    case "edge":
      return t.canvasTimelineTargetEdge;
    case "stroke":
      return t.canvasTimelineTargetStroke;
    case "layer":
      return t.canvasTimelineTargetLayer;
    case "camera":
      return t.canvasTimelineTargetCamera;
  }
}

function canvasMotionEasingLabel(
  easing: CanvasMotionEasingType,
  t: CanvasTranslationCatalog,
): string {
  switch (easing) {
    case "linear":
      return t.canvasTimelineEasingLinear;
    case "easeIn":
      return t.canvasTimelineEasingEaseIn;
    case "easeOut":
      return t.canvasTimelineEasingEaseOut;
    case "easeInOut":
      return t.canvasTimelineEasingEaseInOut;
    case "hold":
      return t.canvasTimelineEasingHold;
    case "cubicBezier":
      return t.canvasTimelineEasingCubicBezier;
  }
}

function canvasMotionTimelineErrorLabel(
  code: CanvasMotionTimelineErrorCode,
  t: CanvasTranslationCatalog,
): string {
  switch (code) {
    case "INVALID_FPS":
      return t.canvasTimelineErrorInvalidFps;
    case "INVALID_DURATION":
      return t.canvasTimelineErrorInvalidDuration;
    case "INVALID_EASING":
      return t.canvasTimelineErrorInvalidEasing;
    case "MISSING_TARGET":
      return t.canvasTimelineErrorMissingTarget;
    case "TRACK_LIMIT":
      return t.canvasTimelineErrorTrackLimit;
    case "KEYFRAME_LIMIT":
      return t.canvasTimelineErrorKeyframeLimit;
    case "INVALID_KEYFRAME_TIME":
      return t.canvasTimelineErrorKeyframeTime;
    case "INVALID_VALUE":
    case "INVALID_PROPERTY":
    case "INVALID_ID":
    case "EVENT_LIMIT":
      return t.canvasTimelineErrorInvalidValue;
  }
}

function readGraphViewStatusMarker(value: unknown): "missing" | "stale" | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const status = (value as Record<string, unknown>).status;
  return status === "missing" || status === "stale" ? status : null;
}

function linkedViewDiagnosticMessage(
  code: CanvasLinkedViewDiagnosticCode,
  t: CanvasTranslationCatalog,
): string {
  switch (code) {
    case "SOURCE_TAMPERED":
      return t.canvasLinkedViewDiagnosticSourceTampered;
    case "MISSING_SOURCE":
      return t.canvasLinkedViewDiagnosticMissingSource;
    case "PLUGIN_UNAVAILABLE":
      return t.canvasLinkedViewDiagnosticPluginUnavailable;
    case "PROJECTION_UNAVAILABLE":
      return t.canvasLinkedViewDiagnosticProjectionUnavailable;
    case "OK":
      return "";
    default:
      return "";
  }
}

function collectSavedGraphViewStatusCounts(document: CanvasDocument): {
  readonly missing: number;
  readonly stale: number;
  readonly labels: readonly string[];
} {
  let missing = 0;
  let stale = 0;
  const labels: string[] = [];
  const seenNames = new Set<string>();
  const remember = (name: string): void => {
    if (name.length === 0 || seenNames.has(name) || labels.length >= 5) {
      return;
    }
    seenNames.add(name);
    labels.push(name);
  };
  for (const node of document.nodes) {
    const status = readGraphViewStatusMarker({
      status: node.data.graphStatus,
    });
    if (status === null) {
      continue;
    }
    if (status === "missing") {
      missing += 1;
    } else {
      stale += 1;
    }
    const title = node.data.title;
    remember(
      typeof title === "string" && title.length > 0
        ? title
        : node.type === "group"
          ? String(node.data.title ?? node.id)
          : node.id,
    );
  }
  for (const edge of document.edges) {
    const status = readGraphViewStatusMarker(
      edge.extensions?.[CANVAS_VAULT_GRAPH_STATUS_EXTENSION_KEY],
    );
    if (status === null) {
      continue;
    }
    if (status === "missing") {
      missing += 1;
    } else {
      stale += 1;
    }
    const marker = edge.extensions?.[CANVAS_VAULT_GRAPH_STATUS_EXTENSION_KEY];
    if (
      typeof marker === "object" &&
      marker !== null &&
      !Array.isArray(marker)
    ) {
      const label = (marker as Record<string, unknown>).edgeKey;
      if (typeof label === "string") {
        remember(label);
      }
    }
  }
  return { missing, stale, labels };
}

interface FlowNodeBuildContext {
  readonly registry: CanvasNodeRegistry;
  readonly locale: LocaleId;
  readonly labels: CanvasNodeLabels;
  readonly sandboxHost?: CanvasSandboxHostOptions;
  readonly resolveMediaUrl?: (value: string, node: CanvasNode) => string | null;
  readonly zoom: number;
  readonly lodThreshold: number;
  readonly iframeNodeIds: ReadonlySet<string>;
  readonly highlightedIds: ReadonlySet<string>;
  readonly generatorErrorCounts: ReadonlyMap<string, number>;
  readonly actorRuntime?: CanvasFlowActorRuntime;
  readonly allowRuntimeControlsInReadOnly?: boolean;
}

function buildFlowNodes(
  document: CanvasDocument,
  selectedIds: ReadonlySet<string>,
  readOnly: boolean,
  callbacks: FlowNodeCallbacks,
  labels: CanvasNodeLabels,
  context: FlowNodeBuildContext,
): FlowNode[] {
  const layerById = new Map(
    document.layers.map((layer) => [layer.id, layer] as const),
  );
  return document.nodes.map((node) => {
    const layer =
      node.layerId !== undefined ? layerById.get(node.layerId) : undefined;
    const motionFrame = readCanvasMotionFrameExtension(node.extensions);
    const generatedProvenance = readCanvasGeneratedProvenance(node.extensions);
    const generatedLive = generatedProvenance?.mode === "live";
    const hidden = layer?.visible === false || motionFrame?.hidden === true;
    const effectivelyReadOnly =
      readOnly || layer?.locked === true || generatedLive;
    const runtimeControlsReadOnly =
      (readOnly && context.allowRuntimeControlsInReadOnly !== true) ||
      layer?.locked === true ||
      generatedLive;
    const resolution = context.registry.resolveNode(node);
    const rendererTier = resolution.definition?.renderer.tier;
    const simplified =
      context.zoom < context.lodThreshold &&
      (rendererTier === "declarative" || rendererTier === "sandboxed");
    const data: CanvasFlowNodeData = {
      node,
      readOnly: effectivelyReadOnly,
      runtimeControlsReadOnly,
      labels,
      locale: context.locale,
      definition: resolution.definition,
      displayData: resolution.migratedData,
      simplified,
      iframeAllowed: context.iframeNodeIds.has(node.id),
      layerOpacity: layer?.opacity ?? 1,
      ...(generatedLive ? { generatedLive: true } : {}),
      ...(context.generatorErrorCounts.has(node.id)
        ? {
            generatorErrorCount: context.generatorErrorCounts.get(node.id) ?? 0,
          }
        : {}),
      ...(context.sandboxHost !== undefined
        ? { sandboxHost: context.sandboxHost }
        : {}),
      ...(context.resolveMediaUrl !== undefined
        ? { resolveMediaUrl: context.resolveMediaUrl }
        : {}),
      ...(context.actorRuntime !== undefined
        ? { actorRuntime: context.actorRuntime }
        : {}),
      onUpdateData: callbacks.onUpdateData,
      onResize: callbacks.onResize,
      onOpenReference: callbacks.onOpenReference,
    };
    return {
      id: node.id,
      type: resolveCanvasFlowNodeType(node, context.registry),
      position: { x: node.position.x, y: node.position.y },
      data,
      style: { width: node.size.width, height: node.size.height },
      selected: selectedIds.has(node.id),
      ...(context.highlightedIds.has(node.id)
        ? { className: "kveria-canvas-agent-highlighted" }
        : {}),
      ...(node.zIndex !== undefined ? { zIndex: node.zIndex } : {}),
      hidden,
      draggable: !effectivelyReadOnly && !hidden,
      selectable: !hidden && !generatedLive,
      connectable: !effectivelyReadOnly && !hidden,
    };
  });
}

function clampUnitOpacity(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.max(0, Math.min(1, value));
}

function buildFlowEdges(
  document: CanvasDocument,
  selectedIds: ReadonlySet<string>,
  edgeStrokeColor: string,
  selectedStrokeColor: string,
  edgeTextColor: string,
): FlowEdge[] {
  const layerById = new Map(
    document.layers.map((layer) => [layer.id, layer] as const),
  );
  return document.edges.map((edge) => {
    const layer =
      edge.layerId !== undefined ? layerById.get(edge.layerId) : undefined;
    const hidden = layer?.visible === false;
    const type = [
      "default",
      "straight",
      "step",
      "smoothstep",
      "bezier",
    ].includes(edge.type)
      ? edge.type
      : "default";
    const motionFrame = readCanvasMotionFrameExtension(edge.extensions);
    const generatedLive =
      readCanvasGeneratedProvenance(edge.extensions)?.mode === "live";
    const edgeOpacity = clampUnitOpacity(
      (edge.style?.opacity ?? 1) * (layer?.opacity ?? 1),
    );
    const edgeData: CanvasFlowEdgeData = {
      documentEdge: edge,
      pathType: type,
      ...(motionFrame?.drawProgress !== undefined
        ? { drawProgress: motionFrame.drawProgress }
        : {}),
      ...(generatedLive ? { generatedLive: true } : {}),
    };
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      ...(edge.sourcePort !== undefined
        ? { sourceHandle: edge.sourcePort }
        : {}),
      ...(edge.targetPort !== undefined
        ? { targetHandle: edge.targetPort }
        : {}),
      type,
      label:
        edge.label !== undefined && edge.label.length > 0
          ? edge.label
          : undefined,
      selected: selectedIds.has(edge.id),
      hidden,
      selectable: !hidden && !generatedLive,
      data: edgeData,
      labelStyle: { fill: edgeTextColor, fontSize: 10 },
      labelBgStyle: { fill: "transparent" },
      style: {
        stroke: selectedIds.has(edge.id)
          ? selectedStrokeColor
          : (edge.style?.stroke ?? edgeStrokeColor),
        strokeWidth: selectedIds.has(edge.id)
          ? Math.max(2.2, edge.style?.strokeWidth ?? 1.4)
          : (edge.style?.strokeWidth ?? 1.4),
        opacity: edgeOpacity,
      },
    };
  });
}

/**
 * Hybrid Canvas Panel combining a VectoJS CanvasSurface layer (theme
 * background + Ink + HUD) with React Flow DOM nodes and SVG edges, synchronized
 * through one shared CanvasViewport transform, theme, commands and selection.
 *
 * @param props Document snapshot, locale/config, persistence callbacks and host hooks.
 * @returns Interactive hybrid Canvas panel.
 */
export function CanvasPanel(props: CanvasPanelProps): ReactNode {
  const {
    surfaceId: providedSurfaceId,
    filePath = null,
    title,
    document: documentProp,
    locale,
    canvasConfig,
    graphConfig,
    status = "ready",
    statusMessage = null,
    readOnly = false,
    dirty = false,
    saving = false,
    conflict = null,
    deletedOnDisk = false,
    saveError = null,
    defaultReference,
    onChange,
    onRequestSave,
    onReloadFromDisk,
    onOverwriteDisk,
    onSaveAsCopy,
    onSaveDeletedBack,
    onDismissConflict,
    onOpenResource,
    onRefreshSavedGraphView,
    linkedView,
    allowRuntimeControlsInReadOnly = false,
    nodeRegistry,
    sandboxHost,
    motionHost,
    resolveMediaUrl,
    onlyRenderVisibleElements = true,
    lodThreshold = 0.35,
    exportDialogOpen: controlledExportDialogOpen,
    onExportDialogOpenChange,
    onExportCanvas,
    onImportCanvas,
    highlightedNodeIds,
    agentUndoAvailable = false,
    agentUndoLabel,
    onUndoAgentChange,
    onSelectionChange,
    onAskAgentAboutSelection,
    defaultPenOnlyInk = false,
    defaultToolMode = "select",
    defaultEraserMode = "object",
    defaultShapeKind = "line",
    defaultAutoSnapShapes = false,
    defaultPressureCurve,
    defaultStylusBarrelAction = "pan",
    pdfBackdropHost,
    onOpenInkLink,
    onExportAnnotatedPdf,
  } = props;
  const registry = nodeRegistry ?? getDefaultCanvasNodeRegistry();

  const t = getCanvasTranslations(locale);
  const labels = useMemo(() => canvasNodeLabels(t), [t]);
  const generatedSurfaceId = useMemo(
    () => createCanvasSurfaceId("canvas-panel"),
    [],
  );
  const surfaceId = providedSurfaceId ?? generatedSurfaceId;

  const [uiTick, setUiTick] = useState(0);
  const [viewportTick, setViewportTick] = useState(0);
  const [theme, setTheme] = useState<CanvasTheme>(() =>
    resolveCanvasPanelTheme(),
  );
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const [toolMode, setToolModeState] =
    useState<CanvasToolMode>(defaultToolMode);
  const [inkLinkOpen, setInkLinkOpen] = useState(false);
  const [inkLinkKind, setInkLinkKind] =
    useState<CanvasInkLinkKind>("vault-note");
  const [inkLinkPath, setInkLinkPath] = useState(
    () => defaultReference?.path ?? "",
  );
  const [inkLinkKvcsId, setInkLinkKvcsId] = useState("");
  const [inkLinkCitation, setInkLinkCitation] = useState("");
  const [eraserMode, setEraserMode] =
    useState<CanvasEraserMode>(defaultEraserMode);
  const [shapeKind, setShapeKind] = useState<CanvasShapeKind>(defaultShapeKind);
  const [autoSnapShapes, setAutoSnapShapes] = useState(defaultAutoSnapShapes);
  const holdSnapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [penOnlyInk, setPenOnlyInk] = useState(defaultPenOnlyInk);
  const [pressureCurve, setPressureCurve] = useState<CanvasPressureCurveConfig>(
    () => clampPressureCurve(defaultPressureCurve),
  );
  const [stylusBarrelAction, setStylusBarrelAction] =
    useState<CanvasStylusBarrelAction>(defaultStylusBarrelAction);
  const [stylusSettingsOpen, setStylusSettingsOpen] = useState(false);
  const [paperMenuOpen, setPaperMenuOpen] = useState(false);
  const draftCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const draftCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const [spacePanActive, setSpacePanActive] = useState(false);
  const spacePanRef = useRef(false);
  const [activePanning, setActivePanning] = useState(false);
  const suppressHostContextMenuRef = useRef(false);
  const [selectedNodeIds, setSelectedNodeIdsState] = useState<Set<string>>(
    () => new Set<string>(),
  );
  const selectedNodeIdsRef = useRef(selectedNodeIds);
  const setSelectedNodeIds = useCallback((next: Set<string>): void => {
    selectedNodeIdsRef.current = next;
    setSelectedNodeIdsState(next);
  }, []);
  const [selectedEdgeIds, setSelectedEdgeIdsState] = useState<Set<string>>(
    () => new Set<string>(),
  );
  const selectedEdgeIdsRef = useRef(selectedEdgeIds);
  const setSelectedEdgeIds = useCallback((next: Set<string>): void => {
    selectedEdgeIdsRef.current = next;
    setSelectedEdgeIdsState(next);
  }, []);

  const [internalExportDialogOpen, setInternalExportDialogOpen] =
    useState(false);
  const [canvasFeedback, setCanvasFeedback] = useState<{
    readonly kind: "success" | "error";
    readonly text: string;
    readonly details?: readonly string[];
  } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const [announcement, setAnnouncement] = useState("");
  const [announcer] = useState(() => new CanvasAnnouncer());
  const [semanticProjection] = useState(
    () => new CanvasSemanticProjection({ announcer }),
  );

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onOpenResourceRef = useRef(onOpenResource);
  onOpenResourceRef.current = onOpenResource;
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const onAskAgentRef = useRef(onAskAgentAboutSelection);
  onAskAgentRef.current = onAskAgentAboutSelection;
  const onUndoAgentChangeRef = useRef(onUndoAgentChange);
  onUndoAgentChangeRef.current = onUndoAgentChange;
  const highlightedIds = useMemo(
    () => new Set(highlightedNodeIds ?? []),
    [highlightedNodeIds],
  );
  const hostRef = useRef<CanvasSceneHost | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const testCleanupRef = useRef<(() => void) | null>(null);
  const gestureRef = useRef<InkGesture | null>(null);
  const rafRef = useRef<number | null>(null);
  const draggingNodeRef = useRef(false);
  const dragStartPositionsRef = useRef<
    Map<string, { readonly x: number; readonly y: number }>
  >(new Map());
  const rfNodesRef = useRef<FlowNode[]>([]);
  const rfEdgesRef = useRef<FlowEdge[]>([]);
  const clipboardRef = useRef<{
    readonly nodes: readonly CanvasNode[];
    readonly edges: readonly CanvasEdge[];
  } | null>(null);
  const pasteOffsetRef = useRef(0);

  const announce = useCallback(
    (message: string): void => {
      const emitted = announcer.announce(message);
      if (emitted !== null) {
        setAnnouncement(emitted.message);
      }
    },
    [announcer],
  );

  const [runtime] = useState(
    () =>
      new CanvasRuntime({
        document: documentProp,
        onDocumentChange: (next) => {
          onChangeRef.current(next);
          setUiTick((value) => value + 1);
        },
        onDirty: (reason) => {
          hostRef.current?.markDirty(reason);
        },
      }),
  );

  useEffect(() => {
    runtime.setOnDocumentChange((next) => {
      onChangeRef.current(next);
      setUiTick((value) => value + 1);
    });
    runtime.setOnDirty((reason) => {
      hostRef.current?.markDirty(reason);
    });
  }, [runtime]);

  // Sync external document reloads into the runtime while avoiding loops with
  // store echoes produced by our own mutations.
  useEffect(() => {
    const current = runtime.getDocument();
    if (documentProp === current) {
      return;
    }
    if (
      snapshotCanvasDocument(documentProp) === snapshotCanvasDocument(current)
    ) {
      return;
    }
    // replaceDocument resets history and clears transient draft state.
    // Avoid notifying back to the store because the store already supplied it.
    runtime.replaceDocument(documentProp, false);
    setUiTick((value) => value + 1);
  }, [documentProp, runtime]);

  useEffect(() => {
    const unsubscribe = runtime.viewport.subscribe(() => {
      setViewportTick((value) => value + 1);
    });
    return unsubscribe;
  }, [runtime]);

  useEffect(() => {
    const stop = observeCanvasPanelTheme(() => {
      setTheme((previous) => {
        const next = resolveCanvasPanelTheme();
        return next.tokenKey === previous.tokenKey ? previous : next;
      });
    });
    return stop;
  }, []);

  useEffect(() => {
    if (dirty === false && saving === false) {
      runtime.markClean();
    }
  }, [dirty, saving, runtime]);

  useEffect(
    () => () => {
      if (
        rafRef.current !== null &&
        typeof cancelAnimationFrame !== "undefined"
      ) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (holdSnapTimerRef.current !== null) {
        clearTimeout(holdSnapTimerRef.current);
        holdSnapTimerRef.current = null;
      }
      runtime.dispose();
    },
    [runtime],
  );

  const resolvedConfig = useMemo(
    () => resolveCanvasSurfaceConfig({ user: canvasConfig }),
    [canvasConfig],
  );
  const brushConfigKey = useMemo(
    () => JSON.stringify(resolvedConfig.ink.brushes),
    [resolvedConfig.ink.brushes],
  );
  const [brushState, setBrushState] = useState<CanvasInkBrushState>(() =>
    createInitialBrushState(resolvedConfig),
  );
  const prevBrushConfigKeyRef = useRef(brushConfigKey);
  useEffect(() => {
    if (prevBrushConfigKeyRef.current !== brushConfigKey) {
      prevBrushConfigKeyRef.current = brushConfigKey;
      setBrushState(createInitialBrushState(resolvedConfig));
    }
  }, [brushConfigKey, resolvedConfig]);
  const updateActiveBrush = useCallback(
    (
      tool: CanvasInkBrushTool,
      patch: Partial<CanvasInkBrushSettings>,
    ): void => {
      setBrushState((previous) => {
        const current = previous[tool];
        const next: CanvasInkBrushSettings = {
          color: patch.color ?? current.color,
          sizePx:
            patch.sizePx !== undefined
              ? clampBrushSizePx(patch.sizePx, tool)
              : current.sizePx,
          opacity:
            patch.opacity !== undefined
              ? clampBrushOpacity(patch.opacity)
              : current.opacity,
          thinning:
            patch.thinning !== undefined
              ? clampUnitBrushParam(patch.thinning, current.thinning)
              : current.thinning,
          smoothing:
            patch.smoothing !== undefined
              ? clampUnitBrushParam(patch.smoothing, current.smoothing)
              : current.smoothing,
          streamline:
            patch.streamline !== undefined
              ? clampUnitBrushParam(patch.streamline, current.streamline)
              : current.streamline,
        };
        return { ...previous, [tool]: next };
      });
    },
    [],
  );
  const updateEraserSize = useCallback((sizePx: number): void => {
    setBrushState((previous) => ({
      ...previous,
      eraserSizePx: clampBrushSizePx(sizePx, "eraser"),
    }));
  }, []);
  const resetActiveBrush = useCallback(
    (tool: CanvasInkBrushTool | "eraser"): void => {
      const defaults = createInitialBrushState(resolvedConfig);
      setBrushState((previous) => {
        if (tool === "eraser") {
          return { ...previous, eraserSizePx: defaults.eraserSizePx };
        }
        return { ...previous, [tool]: defaults[tool] };
      });
      if (tool === "eraser") {
        setEraserMode(defaultEraserMode);
      } else if (tool === "pen") {
        setPressureCurve(clampPressureCurve(defaultPressureCurve));
      }
      announce(t.canvasBrushResetAnnouncement);
    },
    [
      announce,
      defaultEraserMode,
      defaultPressureCurve,
      resolvedConfig,
      t.canvasBrushResetAnnouncement,
    ],
  );
  const resolvedGraphConfig = useMemo(
    () => resolveGraphCanvasConfig({ user: graphConfig }),
    [graphConfig],
  );
  const document = runtime.getDocument();
  const paperConfig = useMemo(
    () => readCanvasPaperConfig(document.extensions),
    [document.extensions],
  );
  const updatePaperConfig = useCallback(
    (patch: Partial<CanvasDocumentPaperConfig>): void => {
      if (readOnly) {
        return;
      }
      runtime.execute(
        {
          type: "paper/set",
          paper: { ...paperConfig, ...patch },
        },
        "Update paper",
      );
    },
    [paperConfig, readOnly, runtime],
  );
  const backgroundOptions = useMemo(
    () =>
      resolveCanvasBackgroundOptions(
        resolvedConfig,
        resolvedGraphConfig.background,
        theme,
        paperConfig,
      ),
    [paperConfig, resolvedConfig, resolvedGraphConfig.background, theme],
  );
  const pdfBackdropConfig = useMemo(
    () => readCanvasPdfBackdropConfig(document.extensions),
    [document.extensions],
  );
  const layers = useMemo(
    () => createCanvasLayers(runtime, { pdfBackdropHost }),
    [pdfBackdropHost, runtime],
  );
  const selectedNode = useMemo(() => {
    if (selectedNodeIds.size !== 1) {
      return undefined;
    }
    const onlyId = [...selectedNodeIds][0];
    if (onlyId === undefined) {
      return undefined;
    }
    return document.nodes.find((node) => node.id === onlyId);
  }, [document.nodes, selectedNodeIds]);
  const [motionPlayer] = useState(() => {
    const player = new CanvasMotionPlayer();
    player.syncFromDocument(runtime.getDocument());
    return player;
  });
  const [playerState, setPlayerState] = useState<CanvasMotionPlayerState>(() =>
    motionPlayer.getState(),
  );
  useEffect(() => {
    const unsubscribe = motionPlayer.subscribe((next) => {
      setPlayerState(next);
    });
    return unsubscribe;
  }, [motionPlayer]);
  useEffect(() => {
    motionPlayer.syncFromDocument(document);
  }, [document, motionPlayer]);
  useEffect(
    () => () => {
      motionPlayer.pause();
      motionPlayer.dispose();
    },
    [motionPlayer],
  );
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    let media: MediaQueryList;
    try {
      media = window.matchMedia("(prefers-reduced-motion: reduce)");
    } catch {
      return;
    }
    const pauseIfReduced = (): void => {
      if (media.matches) {
        motionPlayer.pause();
      }
    };
    pauseIfReduced();
    const handler = (): void => pauseIfReduced();
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", handler);
      return () => media.removeEventListener("change", handler);
    }
    if (typeof media.addListener === "function") {
      media.addListener(handler);
      return () => media.removeListener(handler);
    }
    return;
  }, [motionPlayer]);
  const motionRafRef = useRef<number | null>(null);
  const lastMotionTimestampRef = useRef<number | null>(null);
  useEffect(() => {
    if (!playerState.playing) {
      lastMotionTimestampRef.current = null;
      if (
        motionRafRef.current !== null &&
        typeof cancelAnimationFrame !== "undefined"
      ) {
        cancelAnimationFrame(motionRafRef.current);
        motionRafRef.current = null;
      }
      return;
    }
    if (typeof requestAnimationFrame === "undefined") {
      return;
    }
    let cancelled = false;
    const step = (timestamp: number): void => {
      if (cancelled) {
        return;
      }
      const last = lastMotionTimestampRef.current;
      lastMotionTimestampRef.current = timestamp;
      if (last !== null) {
        const delta = Math.max(0, Math.min(1000, timestamp - last));
        motionPlayer.tick(delta);
      }
      if (!cancelled && motionPlayer.getState().playing) {
        motionRafRef.current = requestAnimationFrame(step);
      } else {
        motionRafRef.current = null;
      }
    };
    motionRafRef.current = requestAnimationFrame(step);
    return () => {
      cancelled = true;
      lastMotionTimestampRef.current = null;
      if (
        motionRafRef.current !== null &&
        typeof cancelAnimationFrame !== "undefined"
      ) {
        cancelAnimationFrame(motionRafRef.current);
        motionRafRef.current = null;
      }
    };
  }, [playerState.playing, motionPlayer]);

  const [pluginOutputs, setPluginOutputs] = useState<Record<string, unknown>>(
    {},
  );
  const [pluginMotionErrors, setPluginMotionErrors] = useState<
    Record<string, string>
  >({});
  const [pluginMotionRevision, setPluginMotionRevision] = useState(0);
  const pluginMotionCacheRef = useRef(new Map<string, unknown>());
  const pluginMotionInFlightRef = useRef(new Set<string>());
  const pluginMotionLastStartRef = useRef(new Map<string, number>());
  const pluginMotionFailureCacheRef = useRef(new Map<string, string>());
  const pluginMotionHostRef = useRef<CanvasPluginMotionHost | undefined>(
    undefined,
  );
  const pluginMotionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const [actorPanelOpen, setActorPanelOpen] = useState(true);
  const [actorRevision, setActorRevision] = useState(0);
  const [pluginBehaviorRevision, setPluginBehaviorRevision] = useState(0);
  const [pluginBehaviorErrors, setPluginBehaviorErrors] = useState<
    Record<string, string>
  >({});
  const [actorControlToggleStates, setActorControlToggleStates] = useState<
    Record<string, boolean>
  >({});
  const pluginOutputsRef = useRef<Record<string, unknown>>(pluginOutputs);
  pluginOutputsRef.current = pluginOutputs;
  const pluginBehaviorCacheRef = useRef(new Map<string, unknown>());
  const pluginBehaviorContextRef = useRef(
    new Map<string, CanvasPluginBehaviorResolverContext>(),
  );
  const pluginBehaviorFailureCacheRef = useRef(new Map<string, string>());
  const pluginBehaviorInFlightRef = useRef(new Set<string>());
  const pluginBehaviorLastStartRef = useRef(new Map<string, number>());
  const pluginBehaviorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const processedActorEffectsRef = useRef(new Set<string>());
  const previousActorWorldRef = useRef<CanvasActorWorld | null>(null);
  const actorEffectQueueRef = useRef<CanvasActorEffect[]>([]);
  const actorEffectProcessingRef = useRef(false);
  const viewportAnimationTickRef = useRef(0);
  const [viewportAnimationRevision, setViewportAnimationRevision] = useState(0);
  const playerTimeRef = useRef(playerState.timeMs);
  playerTimeRef.current = playerState.timeMs;
  const actorWorldRef = useRef<CanvasActorWorld | null>(null);
  const actorWorldDocRef = useRef<CanvasDocument | null>(null);
  const actorWorldSignatureRef = useRef<string>("");

  useEffect(
    () => () => {
      if (pluginBehaviorTimerRef.current !== null) {
        clearTimeout(pluginBehaviorTimerRef.current);
        pluginBehaviorTimerRef.current = null;
      }
    },
    [],
  );

  const pluginBehaviorResolver = useCallback(
    (context: CanvasPluginBehaviorResolverContext): unknown => {
      const key = `${context.nodeId}:${context.tick}`;
      const cache = pluginBehaviorCacheRef.current;
      if (cache.has(key)) {
        return cache.get(key);
      }
      const contexts = pluginBehaviorContextRef.current;
      if (contexts.size >= 512) {
        const firstKey = contexts.keys().next().value;
        if (firstKey !== undefined) {
          contexts.delete(firstKey);
        }
      }
      contexts.set(key, context);
      return undefined;
    },
    [],
  );

  const hasActorConfiguration = useMemo(
    () => hasCanvasActorConfiguration(document),
    [document],
  );
  const actorWorld = useMemo<CanvasActorWorld | null>(() => {
    if (!hasActorConfiguration) {
      actorWorldSignatureRef.current = "";
      return null;
    }
    try {
      const signature = actorDocumentSignature(document);
      let initialActionLog:
        | readonly ReturnType<
            CanvasActorWorld["getStateSnapshot"]
          >["actionLog"][number][]
        | undefined;
      const previousWorld = actorWorldRef.current;
      if (
        previousWorld !== null &&
        actorWorldSignatureRef.current === signature
      ) {
        try {
          initialActionLog = previousWorld.getStateSnapshot().actionLog;
        } catch {
          initialActionLog = undefined;
        }
      }
      const world = createCanvasActorWorld(document, {
        pluginBehaviorResolver,
        pluginOutputsResolver: () => pluginOutputsRef.current,
        ...(initialActionLog !== undefined ? { initialActionLog } : {}),
      });
      actorWorldSignatureRef.current = signature;
      return world;
    } catch {
      return null;
    }
  }, [document, hasActorConfiguration, pluginBehaviorResolver]);
  actorWorldRef.current = actorWorld;
  actorWorldDocRef.current = document;
  useEffect(
    () => () => {
      actorWorld?.dispose();
    },
    [actorWorld],
  );
  useEffect(() => {
    pluginBehaviorCacheRef.current.clear();
    pluginBehaviorContextRef.current.clear();
    pluginBehaviorFailureCacheRef.current.clear();
    pluginBehaviorInFlightRef.current.clear();
    pluginBehaviorLastStartRef.current.clear();
    setPluginBehaviorErrors((prev) =>
      Object.keys(prev).length === 0 ? prev : {},
    );
    setActorControlToggleStates((prev) =>
      Object.keys(prev).length === 0 ? prev : {},
    );
  }, [document, motionHost, actorWorld]);

  const hasTimeline = document.timeline !== undefined;
  const hasGenerator = useMemo(
    () => document.nodes.some((node) => node.type === "generator"),
    [document.nodes],
  );
  const hasMotion = hasTimeline || hasGenerator || hasActorConfiguration;
  const actorFrame = useMemo<CanvasActorFrame | null>(() => {
    if (!hasActorConfiguration || actorWorld === null) {
      return null;
    }
    try {
      actorWorld.advanceTo(playerState.timeMs);
      return actorWorld.evaluateFrame();
    } catch {
      return null;
    }
  }, [
    hasActorConfiguration,
    actorWorld,
    playerState.timeMs,
    actorRevision,
    pluginBehaviorRevision,
    pluginOutputs,
  ]);
  const motionFrame = useMemo<CanvasMotionFrame | null>(() => {
    if (!hasMotion) {
      return null;
    }
    if (hasActorConfiguration && actorFrame !== null) {
      return actorFrame;
    }
    try {
      return evaluateCanvasMotion(document, playerState.timeMs, {
        pluginOutputs,
      });
    } catch {
      return null;
    }
  }, [
    document,
    hasMotion,
    hasActorConfiguration,
    actorFrame,
    playerState.timeMs,
    pluginOutputs,
  ]);
  const actorSnapshot = useMemo<CanvasActorStateSnapshot | null>(() => {
    if (actorWorld === null) {
      return null;
    }
    try {
      return actorWorld.getStateSnapshot();
    } catch {
      return null;
    }
  }, [
    actorWorld,
    actorFrame,
    actorRevision,
    pluginBehaviorRevision,
    pluginOutputs,
  ]);
  const actorDiagnostics = actorFrame?.actorDiagnostics ?? [];
  const renderableDocument = motionFrame?.document ?? document;
  const generatorErrorCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const error of motionFrame?.generatorErrors ?? []) {
      counts.set(error.nodeId, (counts.get(error.nodeId) ?? 0) + 1);
    }
    for (const nodeId of Object.keys(pluginMotionErrors)) {
      if (pluginMotionErrors[nodeId] !== undefined) {
        counts.set(nodeId, (counts.get(nodeId) ?? 0) + 1);
      }
    }
    return counts;
  }, [motionFrame, pluginMotionErrors]);
  useEffect(() => {
    runtime.setMotionFrame(motionFrame);
  }, [motionFrame, runtime]);

  const cameraPreviewActiveRef = useRef(false);
  const cameraPreviewBaseRef = useRef<{
    readonly x: number;
    readonly y: number;
    readonly zoom: number;
  } | null>(null);
  const cameraSyncGuardRef = useRef(false);
  const cameraPanX = motionFrame?.camera?.panX;
  const cameraPanY = motionFrame?.camera?.panY;
  const cameraZoom = motionFrame?.camera?.zoom;
  useEffect(() => {
    const hasCameraOverride =
      cameraPanX !== undefined ||
      cameraPanY !== undefined ||
      cameraZoom !== undefined;
    const vp = runtime.viewport;
    if (hasCameraOverride) {
      if (!cameraPreviewActiveRef.current) {
        cameraPreviewBaseRef.current = {
          x: vp.panX,
          y: vp.panY,
          zoom: vp.zoom,
        };
        cameraPreviewActiveRef.current = true;
      }
      const base = cameraPreviewBaseRef.current ?? {
        x: vp.panX,
        y: vp.panY,
        zoom: vp.zoom,
      };
      const next = {
        x: cameraPanX ?? base.x,
        y: cameraPanY ?? base.y,
        zoom: cameraZoom ?? base.zoom,
      };
      if (
        Math.abs(vp.panX - next.x) > 0.0001 ||
        Math.abs(vp.panY - next.y) > 0.0001 ||
        Math.abs(vp.zoom - next.zoom) > 0.0001
      ) {
        cameraSyncGuardRef.current = true;
        vp.setTranslation(next);
        if (typeof queueMicrotask === "function") {
          queueMicrotask(() => {
            cameraSyncGuardRef.current = false;
          });
        } else {
          cameraSyncGuardRef.current = false;
        }
      }
      return;
    }
    if (cameraPreviewActiveRef.current) {
      const base = cameraPreviewBaseRef.current;
      cameraPreviewActiveRef.current = false;
      cameraPreviewBaseRef.current = null;
      if (base !== null) {
        cameraSyncGuardRef.current = true;
        vp.setTranslation(base);
        if (typeof queueMicrotask === "function") {
          queueMicrotask(() => {
            cameraSyncGuardRef.current = false;
          });
        } else {
          cameraSyncGuardRef.current = false;
        }
      }
    }
  }, [cameraPanX, cameraPanY, cameraZoom, runtime]);

  useEffect(() => {
    if (typeof requestAnimationFrame === "undefined") {
      return;
    }
    if (!runtime.viewport.isAnimating) {
      return;
    }
    let cancelled = false;
    let frame = 0;
    let last: number | null = null;
    const step = (timestamp: number): void => {
      if (cancelled) {
        return;
      }
      const previous = last;
      last = timestamp;
      if (previous !== null) {
        const delta = Math.max(0, Math.min(1000, timestamp - previous));
        if (runtime.viewport.step(delta)) {
          viewportAnimationTickRef.current += 1;
          setViewportTick((value) => value + 1);
        }
      }
      if (!cancelled && runtime.viewport.isAnimating) {
        frame = requestAnimationFrame(step);
      }
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelled = true;
      if (typeof cancelAnimationFrame !== "undefined") {
        cancelAnimationFrame(frame);
      }
    };
  }, [runtime, viewportAnimationRevision]);

  const [timelineTargetKind, setTimelineTargetKind] =
    useState<CanvasMotionTargetKind>("node");
  const [timelineTargetId, setTimelineTargetId] = useState<string>("");
  const [timelineProperty, setTimelineProperty] =
    useState<CanvasMotionProperty>("opacity");
  const [timelineValueDraft, setTimelineValueDraft] = useState<string>("1");
  const [timelineEasingType, setTimelineEasingType] =
    useState<CanvasMotionEasingType>("linear");
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [generatorStatuses, setGeneratorStatuses] = useState<
    Record<
      string,
      { readonly kind: "info" | "success" | "error"; readonly message: string }
    >
  >({});
  const [generatorProgramDraft, setGeneratorProgramDraft] = useState("");
  const [generatorSeedDraft, setGeneratorSeedDraft] = useState("1");

  useEffect(
    () => () => {
      if (pluginMotionTimerRef.current !== null) {
        clearTimeout(pluginMotionTimerRef.current);
        pluginMotionTimerRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    if (pluginMotionHostRef.current !== motionHost) {
      pluginMotionHostRef.current = motionHost;
      pluginMotionCacheRef.current.clear();
      pluginMotionFailureCacheRef.current.clear();
      pluginMotionLastStartRef.current.clear();
      setPluginOutputs((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      setPluginMotionErrors((prev) =>
        Object.keys(prev).length === 0 ? prev : {},
      );
    }
    const doc = runtime.getDocument();
    const livePluginNodes = doc.nodes.filter((node) => {
      if (node.type !== "generator") {
        return false;
      }
      const data = node.data as unknown as CanvasGeneratorData;
      return data.engine === "plugin" && data.mode === "live";
    });
    const activeIds = new Set(livePluginNodes.map((node) => node.id));
    setPluginOutputs((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of Object.keys(next)) {
        if (!activeIds.has(id)) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setPluginMotionErrors((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of Object.keys(next)) {
        if (!activeIds.has(id)) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    for (const id of [...pluginMotionInFlightRef.current]) {
      if (!activeIds.has(id)) {
        pluginMotionInFlightRef.current.delete(id);
      }
    }
    if (livePluginNodes.length === 0) {
      return;
    }
    if (motionHost === undefined) {
      setPluginOutputs((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }
    const fps = doc.timeline?.fps ?? 30;
    const durationMs = doc.timeline?.durationMs ?? 0;
    const timeMs = Math.min(durationMs, Math.max(0, playerState.timeMs));
    const frame = Math.floor((timeMs * fps) / 1000 + 1e-9);
    const setPluginError = (nodeId: string, message: string): void => {
      setPluginMotionErrors((prev) =>
        prev[nodeId] === message ? prev : { ...prev, [nodeId]: message },
      );
      setPluginOutputs((prev) => {
        if (!(nodeId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
    };
    const clearPluginError = (nodeId: string): void => {
      setPluginMotionErrors((prev) => {
        if (!(nodeId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
    };
    for (const node of livePluginNodes) {
      const data = node.data as unknown as CanvasGeneratorData;
      const pluginId = typeof data.pluginId === "string" ? data.pluginId : "";
      const nodeType = typeof data.nodeType === "string" ? data.nodeType : "";
      const typeVersion =
        typeof data.typeVersion === "number" ? data.typeVersion : 1;
      const descriptor = findCanvasPluginMotionNode(
        motionHost,
        pluginId,
        nodeType,
        typeVersion,
      );
      if (descriptor === undefined) {
        setPluginError(node.id, t.canvasGeneratorPluginNotFound);
        continue;
      }
      if (!pluginMotionDescriptorAllowsMode(descriptor, "generator")) {
        setPluginError(node.id, t.canvasGeneratorPluginRoleDenied);
        continue;
      }
      if (pluginMotionInFlightRef.current.has(node.id)) {
        continue;
      }
      const seed =
        typeof data.seed === "number" && Number.isFinite(data.seed)
          ? data.seed
          : 1;
      const config =
        typeof data.config === "object" &&
        data.config !== null &&
        !Array.isArray(data.config)
          ? (data.config as Readonly<Record<string, unknown>>)
          : {};
      let configKey: string;
      try {
        configKey = JSON.stringify(config);
      } catch {
        configKey = "{}";
      }
      const identityKey = `${pluginId}|${nodeType}|${typeVersion}|${seed}|${configKey}`;
      const requestKey = `${identityKey}|${fps}|${durationMs}|${timeMs}`;
      if (pluginMotionCacheRef.current.has(requestKey)) {
        const cached = pluginMotionCacheRef.current.get(requestKey);
        setPluginOutputs((prev) =>
          prev[node.id] === cached ? prev : { ...prev, [node.id]: cached },
        );
        clearPluginError(node.id);
        continue;
      }
      const cachedFailure = pluginMotionFailureCacheRef.current.get(requestKey);
      if (cachedFailure !== undefined) {
        setPluginError(node.id, cachedFailure);
        continue;
      }
      const maxCalls =
        typeof descriptor.executor?.maxCallsPerSecond === "number" &&
        descriptor.executor.maxCallsPerSecond > 0
          ? descriptor.executor.maxCallsPerSecond
          : 30;
      const minInterval = Math.ceil(1005 / maxCalls);
      const last = pluginMotionLastStartRef.current.get(node.id) ?? 0;
      const now = Date.now();
      if (now - last < minInterval) {
        if (pluginMotionTimerRef.current === null) {
          pluginMotionTimerRef.current = setTimeout(
            () => {
              pluginMotionTimerRef.current = null;
              setPluginMotionRevision((value) => value + 1);
            },
            Math.max(1, minInterval - (now - last)),
          );
        }
        continue;
      }
      pluginMotionLastStartRef.current.set(node.id, now);
      pluginMotionInFlightRef.current.add(node.id);
      const request: CanvasPluginMotionInvokeRequest = {
        pluginId,
        nodeType,
        typeVersion,
        mode: "generator",
        nodeId: node.id,
        timeMs,
        frame,
        fps,
        durationMs,
        seed,
        config,
      };
      void (async () => {
        const saveOutput = (output: unknown): void => {
          if (pluginMotionCacheRef.current.size >= 128) {
            const firstKey = pluginMotionCacheRef.current.keys().next().value;
            if (firstKey !== undefined) {
              pluginMotionCacheRef.current.delete(firstKey);
            }
          }
          pluginMotionCacheRef.current.set(requestKey, output);
          setPluginOutputs((prev) =>
            prev[node.id] === output ? prev : { ...prev, [node.id]: output },
          );
          clearPluginError(node.id);
        };
        const stillMatchesCurrentNode = (): boolean => {
          const currentDoc = runtime.getDocument();
          const currentNode = currentDoc.nodes.find(
            (item) => item.id === node.id,
          );
          if (currentNode?.type !== "generator") {
            return false;
          }
          const currentData =
            currentNode.data as unknown as CanvasGeneratorData;
          if (
            currentData.engine !== "plugin" ||
            currentData.mode !== "live" ||
            currentData.pluginId !== pluginId ||
            currentData.nodeType !== nodeType ||
            (currentData.typeVersion ?? 1) !== typeVersion ||
            currentData.seed !== data.seed
          ) {
            return false;
          }
          try {
            return JSON.stringify(currentData.config ?? {}) === configKey;
          } catch {
            return false;
          }
        };
        try {
          const result = await invokeCanvasPluginMotionNode(
            motionHost,
            request,
          );
          pluginMotionInFlightRef.current.delete(node.id);
          if (!stillMatchesCurrentNode()) {
            return;
          }
          if (
            result.output === undefined ||
            typeof result.output !== "object" ||
            result.output === null ||
            Array.isArray(result.output)
          ) {
            const message = t.canvasGeneratorPluginInvokeFailed;
            pluginMotionFailureCacheRef.current.set(requestKey, message);
            setPluginError(node.id, message);
            return;
          }
          saveOutput(result.output);
        } catch (error: unknown) {
          pluginMotionInFlightRef.current.delete(node.id);
          if (!stillMatchesCurrentNode()) {
            return;
          }
          const detail =
            error instanceof Error && error.message.length > 0
              ? error.message
              : undefined;
          const message =
            detail !== undefined
              ? `${t.canvasGeneratorPluginInvokeFailed}: ${detail}`
              : t.canvasGeneratorPluginInvokeFailed;
          pluginMotionFailureCacheRef.current.set(requestKey, message);
          setPluginError(node.id, message);
        } finally {
          setPluginMotionRevision((value) => value + 1);
        }
      })();
    }
  }, [
    document,
    playerState.timeMs,
    motionHost,
    pluginMotionRevision,
    runtime,
    t,
  ]);

  const processActorEffects = useCallback(
    (incoming: readonly CanvasActorEffect[]): void => {
      if (incoming.length === 0) {
        return;
      }
      const queue = actorEffectQueueRef.current;
      queue.push(...incoming);
      if (actorEffectProcessingRef.current) {
        return;
      }
      actorEffectProcessingRef.current = true;
      try {
        let processed = 0;
        while (queue.length > 0 && processed < 32) {
          const effect = queue.shift();
          if (effect === undefined) {
            break;
          }
          const key = JSON.stringify(effect);
          if (processedActorEffectsRef.current.has(key)) {
            continue;
          }
          processedActorEffectsRef.current.add(key);
          if (processedActorEffectsRef.current.size > 2048) {
            const first = processedActorEffectsRef.current
              .values()
              .next().value;
            if (first !== undefined) {
              processedActorEffectsRef.current.delete(first);
            }
          }
          processed += 1;
          if (effect.kind === "timeline") {
            const currentDoc = runtime.getDocument();
            motionPlayer.syncFromDocument(currentDoc);
            const durationMs = currentDoc.timeline?.durationMs ?? 0;
            if (effect.action === "play") {
              if (durationMs > 0) {
                motionPlayer.play();
              }
            } else if (effect.action === "pause") {
              motionPlayer.pause();
            } else if (effect.action === "toggle") {
              if (durationMs > 0) {
                motionPlayer.toggle();
              }
            } else if (
              effect.action === "seek" &&
              effect.seekTimeMs !== undefined
            ) {
              motionPlayer.pause();
              const maxTime = durationMs > 0 ? durationMs : effect.seekTimeMs;
              motionPlayer.seek(
                Math.min(maxTime, Math.max(0, effect.seekTimeMs)),
              );
            } else if (
              effect.action === "gotoFrame" &&
              effect.frame !== undefined
            ) {
              const fps = currentDoc.timeline?.fps ?? 30;
              const maxTime =
                durationMs > 0
                  ? durationMs
                  : CANVAS_ACTOR_LIMITS.maxTimelineSeekMs;
              motionPlayer.pause();
              motionPlayer.seek(
                Math.min(maxTime, Math.max(0, (effect.frame * 1000) / fps)),
              );
            }
            setPlayerState(motionPlayer.getState());
          } else if (effect.kind === "camera") {
            const currentDoc = runtime.getRenderableDocument();
            const targetNode = currentDoc.nodes.find(
              (node) => node.id === effect.target,
            );
            if (targetNode !== undefined) {
              const viewport = runtime.viewport;
              const animate =
                effect.durationMs !== undefined && effect.durationMs > 0;
              viewport.focusPoint(
                targetNode.position.x + targetNode.size.width / 2,
                targetNode.position.y + targetNode.size.height / 2,
                {
                  ...(effect.zoom !== undefined ? { zoom: effect.zoom } : {}),
                  ...(animate
                    ? { animate: true, durationMs: effect.durationMs }
                    : {}),
                },
              );
              setViewportTick((value) => value + 1);
              if (animate) {
                setViewportAnimationRevision((value) => value + 1);
              }
            }
          } else if (effect.kind === "generator.rerun") {
            pluginMotionCacheRef.current.clear();
            setPluginOutputs((prev) =>
              Object.keys(prev).length === 0 ? prev : {},
            );
            setPluginMotionErrors((prev) =>
              Object.keys(prev).length === 0 ? prev : {},
            );
            setPluginMotionRevision((value) => value + 1);
            setGeneratorStatuses((prev) => {
              if (!(effect.target in prev)) {
                return prev;
              }
              const next = { ...prev };
              delete next[effect.target];
              return next;
            });
            setUiTick((value) => value + 1);
          }
        }
        if (queue.length > 32) {
          queue.length = 0;
        }
      } finally {
        actorEffectProcessingRef.current = false;
      }
    },
    [motionPlayer, runtime],
  );

  useEffect(() => {
    if (actorWorld === null) {
      return;
    }
    if (previousActorWorldRef.current !== actorWorld) {
      previousActorWorldRef.current = actorWorld;
    }
    let effects: readonly CanvasActorEffect[];
    try {
      effects = actorWorld.drainEffects();
    } catch {
      return;
    }
    if (effects.length > 0) {
      processActorEffects(effects);
    }
  }, [actorFrame, actorWorld, processActorEffects]);

  useEffect(() => {
    if (actorWorld === null) {
      return;
    }
    const doc = runtime.getDocument();
    const pluginActors: Array<{
      readonly node: CanvasNode;
      readonly config: CanvasActorConfig;
      readonly pluginId: string;
      readonly nodeType: string;
      readonly typeVersion: number;
      readonly seed: number;
      readonly configValue: Readonly<Record<string, unknown>>;
      readonly identity: string;
    }> = [];
    for (const node of doc.nodes) {
      const rawConfig = node.extensions?.[CANVAS_ACTOR_EXTENSION_KEY];
      if (
        typeof rawConfig !== "object" ||
        rawConfig === null ||
        Array.isArray(rawConfig)
      ) {
        continue;
      }
      const config = rawConfig as unknown as CanvasActorConfig;
      const behavior = config.behavior;
      if (behavior?.engine !== "plugin") {
        continue;
      }
      const configValue =
        typeof behavior.config === "object" &&
        behavior.config !== null &&
        !Array.isArray(behavior.config)
          ? (behavior.config as Readonly<Record<string, unknown>>)
          : {};
      pluginActors.push({
        node,
        config,
        pluginId: behavior.pluginId,
        nodeType: behavior.nodeType,
        typeVersion: behavior.typeVersion,
        seed: behavior.seed ?? 1,
        configValue,
        identity: JSON.stringify({
          pluginId: behavior.pluginId,
          nodeType: behavior.nodeType,
          typeVersion: behavior.typeVersion,
          seed: behavior.seed ?? 1,
          config: configValue,
        }),
      });
    }
    if (pluginActors.length === 0) {
      setPluginBehaviorErrors((prev) =>
        Object.keys(prev).length === 0 ? prev : {},
      );
      return;
    }
    const setActorPluginError = (nodeId: string, message: string): void => {
      setPluginBehaviorErrors((prev) =>
        prev[nodeId] === message ? prev : { ...prev, [nodeId]: message },
      );
    };
    if (motionHost === undefined) {
      for (const actor of pluginActors) {
        setActorPluginError(actor.node.id, t.canvasActorPluginUnavailable);
      }
      return;
    }
    const tickRate = actorWorld.tickRate;
    const maxTimeMs =
      doc.timeline !== undefined
        ? doc.timeline.durationMs
        : CANVAS_ACTOR_LIMITS.maxSimulationTicks * actorWorld.dtMs;
    const clampedTime = Math.min(maxTimeMs, Math.max(0, playerState.timeMs));
    const currentTick = Math.min(
      CANVAS_ACTOR_LIMITS.maxSimulationTicks - 1,
      Math.max(0, Math.floor(clampedTime / actorWorld.dtMs + 1e-9)),
    );
    const maxCallsDefault = 30;
    for (const actor of pluginActors) {
      const nodeId = actor.node.id;
      const descriptor = findCanvasPluginMotionNode(
        motionHost,
        actor.pluginId,
        actor.nodeType,
        actor.typeVersion,
      );
      if (descriptor === undefined) {
        setActorPluginError(nodeId, t.canvasActorPluginNotFound);
        continue;
      }
      if (!pluginMotionDescriptorAllowsMode(descriptor, "behavior")) {
        setActorPluginError(nodeId, t.canvasActorPluginRoleDenied);
        continue;
      }
      const cache = pluginBehaviorCacheRef.current;
      const failureCache = pluginBehaviorFailureCacheRef.current;
      const inFlight = pluginBehaviorInFlightRef.current;
      let missingTick = -1;
      let blocked = false;
      for (let tick = 0; tick <= currentTick; tick += 1) {
        const tickTime = (tick * 1000) / tickRate;
        if (!isActorConfigActiveAt(actor.config, tickTime)) {
          continue;
        }
        const key = `${nodeId}:${tick}`;
        if (cache.has(key)) {
          continue;
        }
        if (failureCache.has(key) || inFlight.has(key)) {
          blocked = true;
          break;
        }
        missingTick = tick;
        break;
      }
      if (blocked || missingTick < 0) {
        continue;
      }
      const key = `${nodeId}:${missingTick}`;
      const maxCalls =
        typeof descriptor.executor?.maxCallsPerSecond === "number" &&
        descriptor.executor.maxCallsPerSecond > 0
          ? descriptor.executor.maxCallsPerSecond
          : maxCallsDefault;
      const minInterval = Math.ceil(1005 / maxCalls);
      const now = Date.now();
      const last = pluginBehaviorLastStartRef.current.get(nodeId) ?? 0;
      if (now - last < minInterval) {
        if (pluginBehaviorTimerRef.current === null) {
          pluginBehaviorTimerRef.current = setTimeout(
            () => {
              pluginBehaviorTimerRef.current = null;
              setPluginBehaviorRevision((value) => value + 1);
            },
            Math.max(1, minInterval - (now - last)),
          );
        }
        continue;
      }
      pluginBehaviorLastStartRef.current.set(nodeId, now);
      inFlight.add(key);
      const tickTime = (missingTick * 1000) / tickRate;
      const resolvedContext = pluginBehaviorContextRef.current.get(key);
      let request: CanvasPluginMotionInvokeRequest;
      if (resolvedContext !== undefined) {
        request = {
          pluginId: actor.pluginId,
          nodeType: actor.nodeType,
          typeVersion: actor.typeVersion,
          mode: "behavior",
          nodeId,
          timeMs: resolvedContext.timeMs,
          frame: resolvedContext.frame,
          fps: resolvedContext.fps,
          durationMs: resolvedContext.durationMs,
          seed: resolvedContext.seed,
          config: actor.configValue,
          dtMs: resolvedContext.dtMs,
          actor: {
            id: resolvedContext.self.id,
            type: resolvedContext.self.type,
            typeVersion: resolvedContext.self.typeVersion,
            x: resolvedContext.self.x,
            y: resolvedContext.self.y,
            width: resolvedContext.self.width,
            height: resolvedContext.self.height,
            data: resolvedContext.self.data as Readonly<
              Record<string, unknown>
            >,
            state: resolvedContext.self.state as Readonly<
              Record<string, unknown>
            >,
            tags: [...resolvedContext.self.tags],
          },
          world: resolvedContext.world as Readonly<Record<string, unknown>>,
          events: resolvedContext.events.slice(0, 64),
        };
      } else {
        let tickSnapshot = actorWorld.getStateSnapshot();
        if (tickSnapshot.tick !== missingTick) {
          try {
            const probe = createCanvasActorWorld(doc, {
              pluginBehaviorResolver,
              pluginOutputsResolver: () => pluginOutputsRef.current,
            });
            probe.advanceTo(tickTime);
            tickSnapshot = probe.getStateSnapshot();
            probe.dispose();
          } catch {
            // Fall back to the current world snapshot when probing fails.
          }
        }
        const frame = Math.floor((tickTime * actorWorld.fps) / 1000 + 1e-9);
        const sourceState = tickSnapshot.states[nodeId] ?? {};
        request = {
          pluginId: actor.pluginId,
          nodeType: actor.nodeType,
          typeVersion: actor.typeVersion,
          mode: "behavior",
          nodeId,
          timeMs: tickTime,
          frame,
          fps: actorWorld.fps,
          durationMs: actorWorld.durationMs,
          seed: actor.seed,
          config: actor.configValue,
          dtMs: missingTick === 0 ? 0 : actorWorld.dtMs,
          actor: {
            id: nodeId,
            type: actor.node.type,
            typeVersion: actor.node.typeVersion,
            x: actor.node.position.x,
            y: actor.node.position.y,
            width: actor.node.size.width,
            height: actor.node.size.height,
            data: actor.node.data as Readonly<Record<string, unknown>>,
            state: sourceState,
            tags: [...(actor.config.tags ?? [])],
          },
          world: tickSnapshot.world as Readonly<Record<string, unknown>>,
          events: tickSnapshot.pendingEvents.slice(0, 64),
        };
      }
      void (async () => {
        const stillMatches = (): boolean => {
          if (runtime.getDocument() !== doc) {
            return false;
          }
          const currentDoc = runtime.getDocument();
          const currentNode = currentDoc.nodes.find(
            (item) => item.id === nodeId,
          );
          const currentRaw =
            currentNode?.extensions?.[CANVAS_ACTOR_EXTENSION_KEY];
          if (
            typeof currentRaw !== "object" ||
            currentRaw === null ||
            Array.isArray(currentRaw)
          ) {
            return false;
          }
          const currentConfig = currentRaw as unknown as CanvasActorConfig;
          const currentBehavior = currentConfig.behavior;
          if (currentBehavior?.engine !== "plugin") {
            return false;
          }
          try {
            return (
              JSON.stringify({
                pluginId: currentBehavior.pluginId,
                nodeType: currentBehavior.nodeType,
                typeVersion: currentBehavior.typeVersion,
                seed: currentBehavior.seed ?? 1,
                config: currentBehavior.config ?? {},
              }) === actor.identity
            );
          } catch {
            return false;
          }
        };
        try {
          const result = await invokeCanvasPluginMotionNode(
            motionHost,
            request,
          );
          pluginBehaviorInFlightRef.current.delete(key);
          if (!stillMatches()) {
            return;
          }
          const output: Record<string, unknown> = {};
          if (result.state !== undefined) {
            output.state = result.state;
          }
          if (result.action !== undefined) {
            output.action = result.action;
          }
          if (result.actions !== undefined) {
            output.actions = result.actions;
          }
          if (result.events !== undefined) {
            output.events = result.events;
          }
          const outputCache = pluginBehaviorCacheRef.current;
          if (outputCache.size >= 256) {
            const firstKey = outputCache.keys().next().value;
            if (firstKey !== undefined) {
              outputCache.delete(firstKey);
            }
          }
          outputCache.set(key, output);
          pluginBehaviorFailureCacheRef.current.delete(key);
          setPluginBehaviorErrors((prev) => {
            if (!(nodeId in prev)) {
              return prev;
            }
            const next = { ...prev };
            delete next[nodeId];
            return next;
          });
          try {
            actorWorld.replay();
          } catch {
            // Disposed world: ignore.
          }
          setPluginBehaviorRevision((value) => value + 1);
        } catch (error: unknown) {
          pluginBehaviorInFlightRef.current.delete(key);
          if (!stillMatches()) {
            return;
          }
          const detail =
            error instanceof Error && error.message.length > 0
              ? error.message
              : undefined;
          const message =
            detail !== undefined
              ? `${t.canvasActorPluginInvokeFailed}: ${detail}`
              : t.canvasActorPluginInvokeFailed;
          pluginBehaviorFailureCacheRef.current.set(key, message);
          setActorPluginError(nodeId, message);
          setPluginBehaviorRevision((value) => value + 1);
        }
      })();
    }
  }, [
    actorWorld,
    document,
    playerState.timeMs,
    motionHost,
    pluginBehaviorRevision,
    pluginBehaviorResolver,
    runtime,
    t,
  ]);

  const handleDispatchActorAction = useCallback(
    (sourceNodeId: string, control: CanvasActorControl): void => {
      if (readOnly && !allowRuntimeControlsInReadOnly) {
        return;
      }
      const world = actorWorldRef.current;
      if (world === null) {
        announce(t.canvasActorPluginUnavailable);
        return;
      }
      try {
        world.advanceTo(playerTimeRef.current);
        const result = world.dispatchAction(control.action, {
          sourceNodeId,
          source: "control",
        });
        const effects = world.drainEffects();
        if (result.ok) {
          const key = `${sourceNodeId}:${control.id}`;
          setActorControlToggleStates((prev) => ({
            ...prev,
            [key]: !prev[key],
          }));
          announce(
            t.canvasActorControlAnnounceFormat.replace(
              "{label}",
              control.label,
            ),
          );
          setActorRevision((value) => value + 1);
          if (effects.length > 0) {
            processActorEffects(effects);
          }
        } else {
          announce(result.error?.message ?? t.canvasActorActionInvalid);
          setActorRevision((value) => value + 1);
        }
      } catch (error: unknown) {
        announce(
          error instanceof Error ? error.message : t.canvasActorActionInvalid,
        );
      }
    },
    [
      announce,
      processActorEffects,
      readOnly,
      allowRuntimeControlsInReadOnly,
      t,
    ],
  );

  const resolvedSandboxHost = useMemo<
    CanvasSandboxHostOptions | undefined
  >(() => {
    if (sandboxHost === undefined) {
      return undefined;
    }
    return {
      ...sandboxHost,
      dispatchAction: ({ node, action }) => {
        if (readOnly && !allowRuntimeControlsInReadOnly) {
          return { ok: false, error: "Canvas is read-only." };
        }
        const world = actorWorldRef.current;
        if (world === null) {
          return { ok: false, error: "Actor world is unavailable." };
        }
        try {
          world.advanceTo(playerTimeRef.current);
          const result = world.dispatchAction(action, {
            sourceNodeId: node.id,
            source: "sandbox",
          });
          const effects = world.drainEffects();
          if (!result.ok) {
            setActorRevision((value) => value + 1);
            return {
              ok: false,
              error: result.error ?? {
                code: "ACTOR_INVALID_ACTION",
                message: "Invalid actor action.",
              },
            };
          }
          setActorRevision((value) => value + 1);
          if (effects.length > 0) {
            processActorEffects(effects);
          }
          return {
            ok: true,
            applied: true,
            appliedCount: result.appliedCount,
            effects,
          };
        } catch (error: unknown) {
          return {
            ok: false,
            error:
              error instanceof Error
                ? error.message
                : "Action dispatch failed.",
          };
        }
      },
    };
  }, [
    sandboxHost,
    readOnly,
    allowRuntimeControlsInReadOnly,
    processActorEffects,
  ]);

  const actorRuntimeKey = useMemo(
    () =>
      actorSnapshot === null
        ? ""
        : JSON.stringify({
            active: actorSnapshot.activeActorIds,
            world: actorSnapshot.world,
            tick: actorSnapshot.tick,
          }),
    [actorSnapshot],
  );
  const actorRuntimeView = useMemo<CanvasFlowActorRuntime | undefined>(() => {
    if (actorWorld === null || actorSnapshot === null) {
      return undefined;
    }
    return {
      activeActorIds: new Set(actorSnapshot.activeActorIds),
      worldVariables: actorSnapshot.world,
      toggleStates: actorControlToggleStates,
      dispatchControl: (nodeId, control) => {
        handleDispatchActorAction(nodeId, control);
      },
    };
    // actorRuntimeKey intentionally stabilizes this memo across snapshots
    // with identical active/world values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    actorWorld,
    actorRuntimeKey,
    actorControlToggleStates,
    handleDispatchActorAction,
  ]);

  const selectedGeneratorNode = useMemo(() => {
    if (selectedNodeIds.size !== 1) {
      return undefined;
    }
    const onlyId = [...selectedNodeIds][0];
    if (onlyId === undefined) {
      return undefined;
    }
    const node = document.nodes.find((item) => item.id === onlyId);
    return node?.type === "generator" ? node : undefined;
  }, [document.nodes, selectedNodeIds]);
  const selectedGeneratorData =
    selectedGeneratorNode !== undefined
      ? (selectedGeneratorNode.data as unknown as CanvasGeneratorData)
      : undefined;
  const selectedGeneratorPluginDescriptor = useMemo<
    CanvasPluginMotionNodeDescriptor | undefined
  >(() => {
    if (
      selectedGeneratorData?.engine !== "plugin" ||
      typeof selectedGeneratorData.pluginId !== "string" ||
      typeof selectedGeneratorData.nodeType !== "string"
    ) {
      return undefined;
    }
    return findCanvasPluginMotionNode(
      motionHost,
      selectedGeneratorData.pluginId,
      selectedGeneratorData.nodeType,
      typeof selectedGeneratorData.typeVersion === "number"
        ? selectedGeneratorData.typeVersion
        : 1,
    );
  }, [motionHost, selectedGeneratorData]);

  const selectedGeneratorProgram =
    typeof selectedGeneratorData?.program === "string"
      ? selectedGeneratorData.program
      : "";
  const selectedGeneratorSeed =
    typeof selectedGeneratorData?.seed === "number" &&
    Number.isFinite(selectedGeneratorData.seed)
      ? selectedGeneratorData.seed
      : 1;
  useEffect(() => {
    if (selectedGeneratorNode === undefined) {
      return;
    }
    setGeneratorProgramDraft(selectedGeneratorProgram);
    setGeneratorSeedDraft(String(selectedGeneratorSeed));
    // Reset drafts only when switching generators or when canonical values change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedGeneratorNode?.id,
    selectedGeneratorProgram,
    selectedGeneratorSeed,
  ]);

  const timelineTargetOptions = useMemo(() => {
    switch (timelineTargetKind) {
      case "node":
        return document.nodes.map((node) => {
          const title =
            typeof node.data.title === "string" && node.data.title.length > 0
              ? node.data.title
              : node.type;
          return { id: node.id, label: `${title} (${node.id})` };
        });
      case "edge":
        return document.edges.map((edge) => ({
          id: edge.id,
          label:
            edge.label !== undefined && edge.label.length > 0
              ? `${edge.label} (${edge.id})`
              : edge.id,
        }));
      case "stroke":
        return document.strokes.map((stroke) => ({
          id: stroke.id,
          label: `${stroke.tool} (${stroke.id})`,
        }));
      case "layer":
        return document.layers.map((layer) => ({
          id: layer.id,
          label: `${layer.name} (${layer.id})`,
        }));
      case "camera":
        return [];
    }
  }, [document, timelineTargetKind]);
  const effectiveTargetId =
    timelineTargetKind === "camera"
      ? ""
      : timelineTargetOptions.some((option) => option.id === timelineTargetId)
        ? timelineTargetId
        : (timelineTargetOptions[0]?.id ?? "");
  const effectiveProperty = isCanvasMotionPropertyValidForTarget(
    timelineTargetKind,
    timelineProperty,
  )
    ? timelineProperty
    : getDefaultCanvasMotionProperty(timelineTargetKind);
  const timelineTarget = useMemo<CanvasMotionTarget>(
    () =>
      timelineTargetKind === "camera"
        ? { kind: "camera" }
        : {
            kind: timelineTargetKind,
            ...(effectiveTargetId.length > 0 ? { id: effectiveTargetId } : {}),
          },
    [effectiveTargetId, timelineTargetKind],
  );
  const draftDefaultValue = useMemo(() => {
    const timeMs =
      document.timeline !== undefined
        ? Math.min(
            document.timeline.durationMs,
            Math.max(0, Math.round(playerState.timeMs)),
          )
        : Math.max(0, Math.round(playerState.timeMs));
    const matchingTrack = document.timeline?.tracks.find(
      (track) =>
        track.target.kind === timelineTarget.kind &&
        (track.target.id ?? undefined) ===
          (timelineTarget.kind === "camera" ? undefined : timelineTarget.id) &&
        track.property === effectiveProperty,
    );
    const keyframe = matchingTrack?.keyframes.find(
      (item) => item.timeMs === timeMs,
    );
    if (keyframe !== undefined) {
      return formatCanvasMotionValueForInput(keyframe.value);
    }
    const current = readCanvasMotionPropertyValue(
      document,
      timelineTarget,
      effectiveProperty,
    );
    return formatCanvasMotionValueForInput(
      current ??
        getDefaultCanvasMotionValue(timelineTargetKind, effectiveProperty),
    );
  }, [
    document,
    effectiveProperty,
    playerState.timeMs,
    timelineTarget,
    timelineTargetKind,
  ]);
  useEffect(() => {
    setTimelineValueDraft(draftDefaultValue);
  }, [draftDefaultValue]);

  const savedGraphView = useMemo(
    () => decodeCanvasSavedGraphViewMetadata(document),
    [document],
  );
  const savedGraphViewStatusCounts = useMemo(
    () => collectSavedGraphViewStatusCounts(document),
    [document],
  );
  const savedLinkedView = useMemo(
    () => decodeCanvasLinkedViewMetadata(document),
    [document],
  );
  const savedLinkedViewStatus = useMemo(() => {
    if (savedLinkedView.status !== "valid") {
      return null;
    }
    return evaluateCanvasLinkedViewStatus(
      savedLinkedView.metadata,
      linkedView?.facts ?? {
        sourceExists: true,
        pluginActive: true,
        projectionAvailable: true,
      },
    );
  }, [savedLinkedView, linkedView?.facts]);
  const sandboxIframeIds = useMemo(() => {
    const ids = new Set<string>();
    let count = 0;
    for (const node of document.nodes) {
      const definition = registry.resolveNode(node).definition;
      if (definition?.renderer.tier !== "sandboxed") {
        continue;
      }
      if (count >= CANVAS_NODE_REGISTRY_LIMITS.maxIframesPerCanvas) {
        break;
      }
      ids.add(node.id);
      count += 1;
    }
    return ids;
  }, [document, registry]);
  const selectedStrokeIds = runtime.getSelectedStrokeIds();
  const activeLayerId = runtime.getActiveLayerId();
  const selectedStrokeSet = useMemo(
    () => new Set(selectedStrokeIds),
    [selectedStrokeIds.join("|")],
  );
  const selectedEdgeList = useMemo(
    () => document.edges.filter((edge) => selectedEdgeIds.has(edge.id)),
    [document.edges, selectedEdgeIds],
  );
  const selectedNodeCount = selectedNodeIds.size;
  const selectedEdgeCount = selectedEdgeIds.size;
  const selectedStrokeIdKey = selectedStrokeIds.join("|");
  useEffect(() => {
    if (selectedNodeIds.size === 1) {
      const onlyId = [...selectedNodeIds][0];
      if (onlyId !== undefined) {
        setTimelineTargetKind("node");
        setTimelineTargetId(onlyId);
      }
      return;
    }
    if (selectedEdgeIds.size === 1) {
      const onlyId = [...selectedEdgeIds][0];
      if (onlyId !== undefined) {
        setTimelineTargetKind("edge");
        setTimelineTargetId(onlyId);
      }
      return;
    }
    const strokeIds = runtime.getSelectedStrokeIds();
    if (strokeIds.length === 1) {
      const onlyId = strokeIds[0];
      if (onlyId !== undefined) {
        setTimelineTargetKind("stroke");
        setTimelineTargetId(onlyId);
      }
    }
  }, [runtime, selectedEdgeIds, selectedNodeIds, selectedStrokeIdKey]);
  const selectionSummary = useMemo(
    () =>
      buildCanvasSelectionSummary(document, {
        nodeIds: [...selectedNodeIds],
        edgeIds: [...selectedEdgeIds],
        strokeIds: selectedStrokeIds,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [document, selectedNodeIds, selectedEdgeIds, selectedStrokeIdKey],
  );
  useEffect(() => {
    onSelectionChangeRef.current?.(selectionSummary);
  }, [selectionSummary]);

  const updateNodeData = useCallback(
    (nodeId: string, patch: Record<string, unknown>): void => {
      if (
        readOnly ||
        !runtime.getDocument().nodes.some((node) => node.id === nodeId)
      ) {
        return;
      }
      try {
        runtime.execute(
          { type: "node/update", id: nodeId, patch: { data: patch } },
          "Edit node",
        );
      } catch (error: unknown) {
        announce(
          error instanceof Error ? error.message : "Invalid node update",
        );
      }
    },
    [announce, readOnly, runtime],
  );
  const resizeNode = useCallback(
    (nodeId: string, width: number, height: number): void => {
      if (
        readOnly ||
        !runtime.getDocument().nodes.some((node) => node.id === nodeId)
      ) {
        return;
      }
      try {
        runtime.execute(
          {
            type: "node/resize",
            id: nodeId,
            width: Math.max(1, roundCoord(width)),
            height: Math.max(1, roundCoord(height)),
          },
          "Resize node",
        );
      } catch (error: unknown) {
        announce(
          error instanceof Error ? error.message : "Invalid node resize",
        );
      }
    },
    [announce, readOnly, runtime],
  );
  const openReference = useCallback(
    (reference: CanvasResourceRef, node: CanvasNode): void => {
      onOpenResourceRef.current?.(reference, node);
    },
    [],
  );
  const flowCallbacks = useMemo<FlowNodeCallbacks>(
    () => ({
      onUpdateData: updateNodeData,
      onResize: resizeNode,
      onOpenReference: openReference,
    }),
    [openReference, resizeNode, updateNodeData],
  );

  const selectedActorConfig = useMemo<CanvasActorConfig | undefined>(() => {
    if (selectedNode === undefined) {
      return undefined;
    }
    const raw = selectedNode.extensions?.[CANVAS_ACTOR_EXTENSION_KEY];
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return undefined;
    }
    return raw as unknown as CanvasActorConfig;
  }, [selectedNode]);
  const actorWorldConfig = useMemo<CanvasActorWorldConfig | undefined>(() => {
    const raw = document.extensions?.[CANVAS_ACTOR_WORLD_EXTENSION_KEY];
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return undefined;
    }
    return raw as unknown as CanvasActorWorldConfig;
  }, [document.extensions]);
  const defaultActorTickRate = useMemo(() => {
    const raw = document.timeline?.fps ?? CANVAS_ACTOR_LIMITS.defaultTickRate;
    const rate = Number.isFinite(raw) ? Math.floor(raw) : 30;
    return Math.min(
      CANVAS_ACTOR_LIMITS.maxTickRate,
      Math.max(CANVAS_ACTOR_LIMITS.minTickRate, rate),
    );
  }, [document.timeline?.fps]);
  const handleCommitActor = useCallback(
    (
      nodeId: string,
      actor: CanvasActorConfig | null,
    ): CanvasActorCommitResult => {
      if (readOnly) {
        return { ok: false, error: t.canvasActorActorInvalid };
      }
      if (!runtime.getDocument().nodes.some((node) => node.id === nodeId)) {
        return { ok: false, error: t.canvasActorActorInvalid };
      }
      try {
        runtime.execute(
          { type: "actor/set", nodeId, actor },
          actor === null ? "Remove actor" : "Edit actor",
        );
        return { ok: true };
      } catch (error: unknown) {
        return {
          ok: false,
          error:
            error instanceof Error ? error.message : t.canvasActorActorInvalid,
        };
      }
    },
    [readOnly, runtime, t],
  );
  const handleCommitWorld = useCallback(
    (config: CanvasActorWorldConfig | null): CanvasActorCommitResult => {
      if (readOnly) {
        return { ok: false, error: t.canvasActorWorldInvalid };
      }
      try {
        runtime.execute(
          { type: "actor-world/set", config },
          config === null ? "Remove actor world" : "Edit actor world",
        );
        return { ok: true };
      } catch (error: unknown) {
        return {
          ok: false,
          error:
            error instanceof Error ? error.message : t.canvasActorWorldInvalid,
        };
      }
    },
    [readOnly, runtime, t],
  );
  const handleResetActorWorld = useCallback((): void => {
    if (actorWorld === null) {
      return;
    }
    try {
      actorWorld.reset();
    } catch {
      return;
    }
    processedActorEffectsRef.current.clear();
    actorEffectQueueRef.current = [];
    setActorRevision((value) => value + 1);
    announce(t.canvasActorResetAnnounce);
  }, [actorWorld, announce, t]);

  const handleFlowSelectionChange = useCallback(
    (params: {
      readonly nodes: readonly { readonly id: string }[];
      readonly edges: readonly { readonly id: string }[];
    }): void => {
      const nextNodeIds = new Set(params.nodes.map((node) => node.id));
      const currentNodeIds = selectedNodeIdsRef.current;
      if (
        nextNodeIds.size !== currentNodeIds.size ||
        [...nextNodeIds].some((id) => !currentNodeIds.has(id))
      ) {
        setSelectedNodeIds(nextNodeIds);
      }
      const nextEdgeIds = new Set(params.edges.map((edge) => edge.id));
      const currentEdgeIds = selectedEdgeIdsRef.current;
      if (
        nextEdgeIds.size !== currentEdgeIds.size ||
        [...nextEdgeIds].some((id) => !currentEdgeIds.has(id))
      ) {
        setSelectedEdgeIds(nextEdgeIds);
      }
    },
    [setSelectedEdgeIds, setSelectedNodeIds],
  );

  const edgeStrokeColor = theme.paint.textMuted;
  const edgeSelectedColor = theme.paint.accent;
  const edgeTextColor = theme.paint.text;
  const makeBuildContext = (zoom: number): FlowNodeBuildContext => ({
    registry,
    locale,
    labels,
    ...(resolvedSandboxHost !== undefined
      ? { sandboxHost: resolvedSandboxHost }
      : {}),
    ...(resolveMediaUrl !== undefined ? { resolveMediaUrl } : {}),
    zoom,
    lodThreshold,
    iframeNodeIds: sandboxIframeIds,
    highlightedIds,
    generatorErrorCounts,
    ...(actorRuntimeView !== undefined
      ? { actorRuntime: actorRuntimeView }
      : {}),
    ...(allowRuntimeControlsInReadOnly
      ? { allowRuntimeControlsInReadOnly: true }
      : {}),
  });

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<FlowNode>(
    buildFlowNodes(
      renderableDocument,
      selectedNodeIdsRef.current,
      readOnly,
      flowCallbacks,
      labels,
      makeBuildContext(runtime.viewport.zoom),
    ),
  );
  const [rfEdges, setRfEdges, onEdgesChange] = useEdgesState<FlowEdge>(
    buildFlowEdges(
      renderableDocument,
      selectedEdgeIdsRef.current,
      edgeStrokeColor,
      edgeSelectedColor,
      edgeTextColor,
    ),
  );
  rfNodesRef.current = rfNodes;
  rfEdgesRef.current = rfEdges;

  useEffect(() => {
    if (draggingNodeRef.current) {
      return;
    }
    setRfNodes(
      buildFlowNodes(
        renderableDocument,
        selectedNodeIdsRef.current,
        readOnly,
        flowCallbacks,
        labels,
        makeBuildContext(runtime.viewport.zoom),
      ),
    );
    setRfEdges(
      buildFlowEdges(
        renderableDocument,
        selectedEdgeIdsRef.current,
        edgeStrokeColor,
        edgeSelectedColor,
        edgeTextColor,
      ),
    );
  }, [
    renderableDocument,
    uiTick,
    viewportTick,
    readOnly,
    labels,
    flowCallbacks,
    edgeStrokeColor,
    edgeSelectedColor,
    edgeTextColor,
    registry,
    locale,
    resolvedSandboxHost,
    resolveMediaUrl,
    lodThreshold,
    sandboxIframeIds,
    highlightedIds,
    generatorErrorCounts,
    actorRuntimeView,
    runtime,
    setRfNodes,
    setRfEdges,
  ]);

  // Prune stale selections after undo/redo/delete.
  useEffect(() => {
    const nodeIds = new Set(document.nodes.map((node) => node.id));
    const nextNodes = new Set(
      [...selectedNodeIdsRef.current].filter((id) => nodeIds.has(id)),
    );
    if (nextNodes.size !== selectedNodeIdsRef.current.size) {
      setSelectedNodeIds(nextNodes);
    }
    const edgeIds = new Set(document.edges.map((edge) => edge.id));
    const nextEdges = new Set(
      [...selectedEdgeIdsRef.current].filter((id) => edgeIds.has(id)),
    );
    if (nextEdges.size !== selectedEdgeIdsRef.current.size) {
      setSelectedEdgeIds(nextEdges);
    }
  }, [document, setSelectedEdgeIds, setSelectedNodeIds]);

  // Semantic accessibility projection for nodes and Ink strokes.
  useEffect(() => {
    semanticProjection.setNodes([
      ...document.nodes.map((node) => ({
        id: `canvas-node:${node.id}`,
        role: "button",
        label: `${node.type}: ${titleForAccessibleNode(node)}`,
        description: "Canvas node",
        selected: selectedNodeIds.has(node.id),
      })),
      ...document.strokes.map((stroke) => ({
        id: `canvas-ink:${stroke.id}`,
        role: "button",
        label: `${stroke.tool} ink stroke`,
        description: `Layer ${stroke.layerId}`,
        selected: selectedStrokeSet.has(stroke.id),
      })),
    ]);
  }, [document, selectedNodeIds, selectedStrokeSet, semanticProjection]);

  const viewportValue = useMemo<Viewport>(
    () => ({
      x: runtime.viewport.panX,
      y: runtime.viewport.panY,
      zoom: runtime.viewport.zoom,
    }),
    [runtime, viewportTick],
  );

  const setToolMode = useCallback(
    (mode: CanvasToolMode): void => {
      setToolModeState(mode);
      runtime.setToolMode(mode);
      if (gestureRef.current?.kind === "stroke") {
        runtime.clearDraftStroke();
      }
      if (gestureRef.current?.kind === "lasso") {
        runtime.clearDraftLasso();
      }
      runtime.clearErasedPreviewIds();
      gestureRef.current = null;
      if (mode !== "select") {
        setSelectedNodeIds(new Set());
        setSelectedEdgeIds(new Set());
      }
      setUiTick((value) => value + 1);
      announce(
        t.canvasInkToolActive.replace("{tool}", toolTranslation(mode, t)),
      );
    },
    [announce, runtime, setSelectedEdgeIds, setSelectedNodeIds, t],
  );

  const fitView = useCallback((): void => {
    const bounds = runtime.getFitWorldBounds();
    runtime.viewport.fitBounds(bounds, { padding: 48, maxZoom: 1.25 });
    setViewportTick((value) => value + 1);
  }, [runtime]);

  const zoomBy = useCallback(
    (factor: number): void => {
      const center = {
        x: runtime.viewport.width > 0 ? runtime.viewport.width / 2 : 400,
        y: runtime.viewport.height > 0 ? runtime.viewport.height / 2 : 300,
      };
      runtime.viewport.zoomAt(factor, center);
      setViewportTick((value) => value + 1);
    },
    [runtime],
  );

  const handleUndo = useCallback((): void => {
    if (readOnly) {
      return;
    }
    const next = runtime.undo();
    if (next !== null) {
      announce("Undo");
      return;
    }
    if (agentUndoAvailable) {
      void onUndoAgentChangeRef.current?.();
      announce(agentUndoLabel ?? "Undo");
    }
  }, [agentUndoAvailable, agentUndoLabel, announce, readOnly, runtime]);

  const handleAskAgent = useCallback((): void => {
    const summary = buildCanvasSelectionSummary(runtime.getDocument(), {
      nodeIds: [...selectedNodeIdsRef.current],
      edgeIds: [...selectedEdgeIdsRef.current],
      strokeIds: runtime.getSelectedStrokeIds(),
    });
    onAskAgentRef.current?.(summary);
  }, [runtime]);

  const handleRedo = useCallback((): void => {
    if (readOnly) {
      return;
    }
    const next = runtime.redo();
    if (next !== null) {
      announce("Redo");
    }
  }, [announce, readOnly, runtime]);

  const handleSave = useCallback((): void => {
    if (onRequestSave === undefined) {
      return;
    }
    void onRequestSave(runtime.getDocument());
    announce(t.canvasActionSave);
  }, [announce, onRequestSave, runtime, t.canvasActionSave]);

  const addCanvasNode = useCallback(
    (type: CanvasNodeType): void => {
      if (readOnly) {
        return;
      }
      try {
        const vp = runtime.viewport;
        const center = vp.screenToWorld(
          vp.width > 0 ? vp.width / 2 : 480,
          vp.height > 0 ? vp.height / 2 : 320,
        );
        const count = runtime.getDocument().nodes.length;
        const position = {
          x: roundCoord(center.x + (count % 5) * 28),
          y: roundCoord(center.y + (count % 4) * 26),
        };
        const maxZ = runtime
          .getDocument()
          .nodes.reduce((max, node) => Math.max(max, node.zIndex ?? 0), 0);
        const zIndex = maxZ + 1;
        let node: CanvasNode;
        if (type === "note") {
          node = createCanvasNode("note", {
            id: createCanvasLocalId("note"),
            position,
            zIndex,
            text: "",
          });
        } else if (type === "group") {
          node = createCanvasNode("group", {
            id: createCanvasLocalId("group"),
            position: {
              x: roundCoord(position.x - 90),
              y: roundCoord(position.y - 70),
            },
            zIndex,
            title: labels.canvasNodeGroupTitle,
          });
        } else if (type === "evidence") {
          node = createCanvasNode("evidence", {
            id: createCanvasLocalId("evidence"),
            position,
            zIndex,
            text: "",
            ...(defaultReference !== undefined
              ? { reference: defaultReference }
              : {}),
          });
        } else if (type === "math") {
          node = createCanvasNode("math", {
            id: createCanvasLocalId("math"),
            position,
            zIndex,
            title: t.canvasNodeMathTitle,
            latex: "",
            displayMode: true,
          });
        } else if (type === "control") {
          node = createCanvasNode("control", {
            id: createCanvasLocalId("control"),
            position,
            zIndex,
            title: t.canvasNodeControlTitle,
            text: "",
            actor: createCanvasActorConfig({
              enabled: true,
              controls: [
                createCanvasActorControl({
                  id: "emit",
                  label: t.canvasNodeControlTitle,
                  kind: "button",
                  action: { type: "event.emit", name: "control.click" },
                }),
              ],
            }),
          });
        } else if (type === "generator") {
          node = createCanvasNode("generator", {
            id: createCanvasLocalId("generator"),
            position,
            zIndex,
            title: labels.canvasNodeGeneratorTitle,
            generator: {
              title: labels.canvasNodeGeneratorTitle,
              engine: "dsl",
              mode: "live",
              seed: 1,
              program: "",
            },
          });
        } else {
          const fallbackPath =
            type === "vault-note"
              ? "untitled.md"
              : type === "image"
                ? "untitled.png"
                : type === "file"
                  ? "untitled.txt"
                  : "untitled.pdf";
          const reference: CanvasResourceRef =
            defaultReference !== undefined &&
            isSafeRelativeVaultPath(defaultReference.path)
              ? defaultReference
              : { sourceRefId: "notes", path: fallbackPath };
          node = createCanvasNode(type, {
            id: createCanvasLocalId(type),
            position,
            zIndex,
            reference,
            title:
              labels[
                type === "vault-note"
                  ? "canvasNodeVaultNoteTitle"
                  : type === "image"
                    ? "canvasNodeImageTitle"
                    : type === "file"
                      ? "canvasNodeFileTitle"
                      : "canvasNodeVisualTitle"
              ],
          });
        }
        if (
          type === "generator" &&
          runtime.getDocument().timeline === undefined
        ) {
          runtime.execute(
            {
              type: "batch",
              label: "Add generator",
              commands: [
                { type: "node/add", node },
                {
                  type: "timeline/replace",
                  timeline: createCanvasTimeline({
                    fps: 30,
                    durationMs: 5000,
                    loop: false,
                  }),
                },
              ],
            },
            "Add generator",
          );
        } else {
          runtime.execute(
            { type: "node/add", node },
            type === "generator" ? "Add generator" : "Add node",
          );
        }
        setSelectedNodeIds(new Set([node.id]));
        setSelectedEdgeIds(new Set());
        setUiTick((value) => value + 1);
        announce(
          type === "generator" ? t.canvasActionAddGenerator : `${type} added`,
        );
      } catch (error: unknown) {
        announce(error instanceof Error ? error.message : "Unable to add node");
      }
    },
    [
      announce,
      defaultReference,
      labels,
      readOnly,
      runtime,
      setSelectedEdgeIds,
      setSelectedNodeIds,
      t.canvasActionAddGenerator,
      t.canvasNodeControlTitle,
    ],
  );

  const copySelection = useCallback((): void => {
    const doc = runtime.getDocument();
    const nodeIds = selectedNodeIdsRef.current;
    const edgeIds = selectedEdgeIdsRef.current;
    if (nodeIds.size === 0 && edgeIds.size === 0) {
      return;
    }
    const nodes = doc.nodes.filter((node) => nodeIds.has(node.id));
    const edges = doc.edges.filter(
      (edge) =>
        (nodeIds.has(edge.source) && nodeIds.has(edge.target)) ||
        edgeIds.has(edge.id),
    );
    clipboardRef.current = { nodes, edges };
    pasteOffsetRef.current = 0;
    announce("Copied");
  }, [announce, runtime]);

  const duplicateSelection = useCallback(
    (offset = 24): void => {
      if (readOnly) {
        return;
      }
      const doc = runtime.getDocument();
      const nodeIds = selectedNodeIdsRef.current;
      const edgeIds = selectedEdgeIdsRef.current;
      if (nodeIds.size === 0 && edgeIds.size === 0) {
        return;
      }
      const sourceNodes = doc.nodes.filter((node) => nodeIds.has(node.id));
      const sourceEdges = doc.edges.filter(
        (edge) =>
          (nodeIds.has(edge.source) && nodeIds.has(edge.target)) ||
          edgeIds.has(edge.id),
      );
      const idMap = new Map<string, string>();
      const commands: CanvasCommand[] = [];
      const newSelectedNodes = new Set<string>();
      for (const node of sourceNodes) {
        const nextId = createCanvasLocalId(node.type);
        idMap.set(node.id, nextId);
        newSelectedNodes.add(nextId);
        commands.push({
          type: "node/add",
          node: {
            ...node,
            id: nextId,
            position: {
              x: roundCoord(node.position.x + offset),
              y: roundCoord(node.position.y + offset),
            },
            ...(node.parentId !== undefined
              ? { parentId: idMap.get(node.parentId) ?? node.parentId }
              : {}),
            data: cloneJsonObject(node.data),
          },
        });
      }
      for (const edge of sourceEdges) {
        const sourceId = idMap.get(edge.source);
        const targetId = idMap.get(edge.target);
        if (sourceId === undefined && targetId === undefined) {
          continue;
        }
        if (
          nodeIds.size > 0 &&
          (sourceId === undefined || targetId === undefined) &&
          !edgeIds.has(edge.id)
        ) {
          continue;
        }
        const nextSource = sourceId ?? edge.source;
        const nextTarget = targetId ?? edge.target;
        if (
          !doc.nodes.some((node) => node.id === nextSource) &&
          sourceId === undefined
        ) {
          continue;
        }
        if (
          !doc.nodes.some((node) => node.id === nextTarget) &&
          targetId === undefined
        ) {
          continue;
        }
        // Only duplicate edges fully contained within duplicated nodes.
        if (sourceId === undefined || targetId === undefined) {
          continue;
        }
        commands.push({
          type: "edge/add",
          edge: {
            ...edge,
            id: createCanvasLocalId("edge"),
            source: sourceId,
            target: targetId,
          },
        });
      }
      if (commands.length === 0) {
        return;
      }
      try {
        runtime.execute(
          commands.length === 1
            ? commands[0]!
            : { type: "batch", label: "Duplicate", commands },
          "Duplicate",
        );
        setSelectedNodeIds(newSelectedNodes);
        setSelectedEdgeIds(new Set());
        setUiTick((value) => value + 1);
      } catch (error: unknown) {
        announce(
          error instanceof Error ? error.message : "Unable to duplicate",
        );
      }
    },
    [announce, readOnly, runtime, setSelectedEdgeIds, setSelectedNodeIds],
  );

  const pasteClipboard = useCallback((): void => {
    if (readOnly) {
      return;
    }
    const clipboard = clipboardRef.current;
    if (clipboard === null || clipboard.nodes.length === 0) {
      return;
    }
    pasteOffsetRef.current += 32;
    const offset = pasteOffsetRef.current;
    const idMap = new Map<string, string>();
    const commands: CanvasCommand[] = [];
    const nextSelected = new Set<string>();
    for (const node of clipboard.nodes) {
      const nextId = createCanvasLocalId(node.type);
      idMap.set(node.id, nextId);
      nextSelected.add(nextId);
      commands.push({
        type: "node/add",
        node: {
          ...node,
          id: nextId,
          position: {
            x: roundCoord(node.position.x + offset),
            y: roundCoord(node.position.y + offset),
          },
          data: cloneJsonObject(node.data),
        },
      });
    }
    for (const edge of clipboard.edges) {
      const source = idMap.get(edge.source);
      const target = idMap.get(edge.target);
      if (source === undefined || target === undefined) {
        continue;
      }
      commands.push({
        type: "edge/add",
        edge: {
          ...edge,
          id: createCanvasLocalId("edge"),
          source,
          target,
        },
      });
    }
    try {
      runtime.execute(
        commands.length === 1
          ? commands[0]!
          : { type: "batch", label: "Paste", commands },
        "Paste",
      );
      setSelectedNodeIds(nextSelected);
      setSelectedEdgeIds(new Set());
      setUiTick((value) => value + 1);
    } catch (error: unknown) {
      announce(error instanceof Error ? error.message : "Unable to paste");
    }
  }, [announce, readOnly, runtime, setSelectedEdgeIds, setSelectedNodeIds]);

  const deleteSelection = useCallback((): void => {
    if (readOnly) {
      return;
    }
    const doc = runtime.getDocument();
    const nodeIds = [...selectedNodeIdsRef.current].filter((id) =>
      doc.nodes.some((node) => node.id === id),
    );
    const edgeIds = [...selectedEdgeIdsRef.current].filter((id) =>
      doc.edges.some((edge) => edge.id === id),
    );
    const strokeIds = runtime
      .getSelectedStrokeIds()
      .filter((id) => doc.strokes.some((stroke) => stroke.id === id));
    if (
      nodeIds.length === 0 &&
      edgeIds.length === 0 &&
      strokeIds.length === 0
    ) {
      return;
    }
    const commands: CanvasCommand[] = [];
    if (nodeIds.length > 0) {
      commands.push({ type: "node/delete", ids: nodeIds });
    }
    const remainingEdges = edgeIds.filter((id) => {
      const edge = doc.edges.find((item) => item.id === id);
      return (
        edge !== undefined &&
        !nodeIds.includes(edge.source) &&
        !nodeIds.includes(edge.target)
      );
    });
    if (remainingEdges.length > 0) {
      commands.push({ type: "edge/delete", ids: remainingEdges });
    }
    if (strokeIds.length > 0) {
      commands.push({ type: "ink/delete", ids: strokeIds });
    }
    try {
      runtime.execute(
        commands.length === 1
          ? commands[0]!
          : { type: "batch", label: "Delete", commands },
        "Delete",
      );
      setSelectedNodeIds(new Set());
      setSelectedEdgeIds(new Set());
      runtime.setSelectedStrokeIds([]);
      setUiTick((value) => value + 1);
    } catch (error: unknown) {
      announce(error instanceof Error ? error.message : "Unable to delete");
    }
  }, [announce, readOnly, runtime, setSelectedEdgeIds, setSelectedNodeIds]);

  const bringSelectionToFront = useCallback((): void => {
    if (readOnly) {
      return;
    }
    const doc = runtime.getDocument();
    const ids = [...selectedNodeIdsRef.current];
    if (ids.length === 0) {
      return;
    }
    const maxZ = doc.nodes.reduce(
      (max, node) => Math.max(max, node.zIndex ?? 0),
      0,
    );
    runtime.execute(
      {
        type: "node/zorder",
        updates: ids.map((id, index) => ({ id, zIndex: maxZ + index + 1 })),
      },
      "Bring to front",
    );
  }, [readOnly, runtime]);

  const sendSelectionToBack = useCallback((): void => {
    if (readOnly) {
      return;
    }
    const doc = runtime.getDocument();
    const ids = [...selectedNodeIdsRef.current];
    if (ids.length === 0) {
      return;
    }
    const minZ = doc.nodes.reduce(
      (min, node) => Math.min(min, node.zIndex ?? 0),
      0,
    );
    runtime.execute(
      {
        type: "node/zorder",
        updates: ids.map((id, index) => ({ id, zIndex: minZ - index - 1 })),
      },
      "Send to back",
    );
  }, [readOnly, runtime]);

  const groupSelection = useCallback((): void => {
    if (readOnly) {
      return;
    }
    const doc = runtime.getDocument();
    const ids = [...selectedNodeIdsRef.current].filter((id) =>
      doc.nodes.some((node) => node.id === id && node.type !== "group"),
    );
    if (ids.length === 0) {
      return;
    }
    const selectedNodes = doc.nodes.filter(
      (node) => node.id !== undefined && ids.includes(node.id),
    );
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let minZ = 0;
    for (const node of selectedNodes) {
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + node.size.width);
      maxY = Math.max(maxY, node.position.y + node.size.height);
      minZ = Math.min(minZ, node.zIndex ?? 0);
    }
    const group = createCanvasNode("group", {
      id: createCanvasLocalId("group"),
      position: {
        x: roundCoord(minX - 28),
        y: roundCoord(minY - 44),
      },
      width: roundCoord(maxX - minX + 56),
      height: roundCoord(maxY - minY + 72),
      zIndex: minZ - 1,
      title: labels.canvasNodeGroupTitle,
    });
    try {
      runtime.execute(
        {
          type: "batch",
          label: "Group selection",
          commands: [
            { type: "node/add", node: group },
            { type: "node/parent", ids, parentId: group.id },
          ],
        },
        "Group selection",
      );
      setSelectedNodeIds(new Set([group.id]));
      setUiTick((value) => value + 1);
    } catch (error: unknown) {
      announce(error instanceof Error ? error.message : "Unable to group");
    }
  }, [
    announce,
    labels.canvasNodeGroupTitle,
    readOnly,
    runtime,
    setSelectedNodeIds,
  ]);

  const moveSelectedInkToActiveLayer = useCallback((): void => {
    if (readOnly) {
      return;
    }
    const ids = runtime.getSelectedStrokeIds();
    const layer = runtime.getLayer(activeLayerId);
    if (
      ids.length === 0 ||
      layer === undefined ||
      layer.locked ||
      !layer.visible
    ) {
      return;
    }
    runtime.execute(
      { type: "ink/style", ids, patch: { layerId: activeLayerId } },
      "Move Ink to layer",
    );
  }, [activeLayerId, readOnly, runtime]);

  const deleteSelectedInk = useCallback((): void => {
    if (readOnly) {
      return;
    }
    const ids = runtime.getSelectedStrokeIds();
    if (ids.length === 0) {
      return;
    }
    runtime.execute({ type: "ink/delete", ids }, "Delete Ink");
    runtime.setSelectedStrokeIds([]);
    setUiTick((value) => value + 1);
  }, [readOnly, runtime]);

  const nudgeSelection = useCallback(
    (dx: number, dy: number): boolean => {
      if (readOnly) {
        return false;
      }
      const doc = runtime.getDocument();
      const strokeIds = runtime.getSelectedStrokeIds();
      const nodeIds = [...selectedNodeIdsRef.current].filter((id) =>
        doc.nodes.some((node) => node.id === id),
      );
      if (strokeIds.length === 0 && nodeIds.length === 0) {
        return false;
      }
      const commands: CanvasCommand[] = [];
      if (strokeIds.length > 0) {
        commands.push({ type: "ink/move", ids: strokeIds, dx, dy });
      }
      if (nodeIds.length > 0) {
        commands.push({
          type: "node/move",
          moves: nodeIds.map((id) => {
            const node = doc.nodes.find((item) => item.id === id);
            return {
              id,
              x: roundCoord((node?.position.x ?? 0) + dx),
              y: roundCoord((node?.position.y ?? 0) + dy),
            };
          }),
        });
      }
      runtime.execute(
        commands.length === 1
          ? commands[0]!
          : { type: "batch", label: "Nudge", commands },
        "Nudge",
      );
      return true;
    },
    [readOnly, runtime],
  );

  const clearInk = useCallback((): void => {
    if (readOnly) {
      return;
    }
    const doc = runtime.getDocument();
    const unlockedLayers = new Set(
      doc.layers.filter((layer) => !layer.locked).map((layer) => layer.id),
    );
    const ids = doc.strokes
      .filter((stroke) => unlockedLayers.has(stroke.layerId))
      .map((stroke) => stroke.id);
    if (ids.length === 0) {
      return;
    }
    runtime.execute({ type: "ink/delete", ids }, "Clear Ink");
    runtime.setSelectedStrokeIds([]);
    setUiTick((value) => value + 1);
    announce(t.canvasToolClear);
  }, [announce, readOnly, runtime, t.canvasToolClear]);

  const handleInitTimeline = useCallback((): void => {
    if (readOnly) {
      return;
    }
    try {
      runtime.execute(
        {
          type: "timeline/replace",
          timeline: createCanvasTimeline({
            fps: 30,
            durationMs: 5000,
            loop: false,
          }),
        },
        "Initialize timeline",
      );
      setTimelineError(null);
      announce(t.canvasTimelineInitializeAnnounce);
    } catch {
      const message = t.canvasTimelineErrorCommandFailed;
      setTimelineError(message);
      announce(message);
    }
  }, [announce, readOnly, runtime, t]);

  const commitTimelineSettings = useCallback(
    (patch: {
      readonly fps?: number;
      readonly durationMs?: number;
      readonly loop?: boolean;
    }): boolean => {
      if (readOnly) {
        return false;
      }
      const timeline = runtime.getDocument().timeline;
      if (timeline === undefined) {
        const message = t.canvasTimelineErrorMissingTimeline;
        setTimelineError(message);
        announce(message);
        return false;
      }
      const result = updateCanvasMotionTimeline(timeline, patch);
      if (!result.ok) {
        const message = canvasMotionTimelineErrorLabel(result.code, t);
        setTimelineError(message);
        announce(message);
        return false;
      }
      if (result.timeline === timeline) {
        setTimelineError(null);
        return true;
      }
      try {
        runtime.execute(
          { type: "timeline/replace", timeline: result.timeline },
          "Update timeline",
        );
        setTimelineError(null);
        announce(t.canvasTimelineUpdated);
        return true;
      } catch {
        const message = t.canvasTimelineErrorCommandFailed;
        setTimelineError(message);
        announce(message);
        return false;
      }
    },
    [announce, readOnly, runtime, t],
  );

  const handleToggleMotionPlay = useCallback((): void => {
    const timeline = runtime.getDocument().timeline;
    if (timeline === undefined) {
      return;
    }
    motionPlayer.syncFromDocument(runtime.getDocument());
    motionPlayer.toggle();
    setPlayerState(motionPlayer.getState());
  }, [motionPlayer, runtime]);

  const handleSeekMotion = useCallback(
    (timeMs: number): void => {
      motionPlayer.pause();
      motionPlayer.seek(timeMs);
      setPlayerState(motionPlayer.getState());
    },
    [motionPlayer],
  );

  const handleStepMotionFrame = useCallback(
    (direction: -1 | 1): void => {
      const timeline = runtime.getDocument().timeline;
      if (timeline === undefined) {
        return;
      }
      motionPlayer.syncFromDocument(runtime.getDocument());
      motionPlayer.pause();
      const frameMs = 1000 / timeline.fps;
      const currentFrame = Math.floor(
        (playerState.timeMs * timeline.fps) / 1000 + 1e-9,
      );
      const maxFrame = Math.max(
        0,
        Math.floor((timeline.durationMs * timeline.fps) / 1000),
      );
      const nextFrame = Math.max(
        0,
        Math.min(maxFrame, currentFrame + direction),
      );
      motionPlayer.seek(Math.min(timeline.durationMs, nextFrame * frameMs));
      setPlayerState(motionPlayer.getState());
    },
    [motionPlayer, playerState.timeMs, runtime],
  );

  const handleSelectTimelineTargetKind = useCallback(
    (kind: CanvasMotionTargetKind): void => {
      setTimelineTargetKind(kind);
      setTimelineTargetId("");
      if (!isCanvasMotionPropertyValidForTarget(kind, effectiveProperty)) {
        setTimelineProperty(getDefaultCanvasMotionProperty(kind));
      }
    },
    [effectiveProperty],
  );

  const handleAddMotionKeyframe = useCallback((): void => {
    if (readOnly) {
      return;
    }
    const timeline = runtime.getDocument().timeline;
    if (timeline === undefined) {
      const message = t.canvasTimelineErrorMissingTimeline;
      setTimelineError(message);
      announce(message);
      return;
    }
    if (
      timelineTarget.kind !== "camera" &&
      (timelineTarget.id === undefined || timelineTarget.id.length === 0)
    ) {
      const message = t.canvasTimelineErrorMissingTarget;
      setTimelineError(message);
      announce(message);
      return;
    }
    const parsed = parseCanvasMotionValueInput(
      timelineTarget.kind,
      effectiveProperty,
      timelineValueDraft,
    );
    if (!parsed.ok) {
      const message = canvasMotionTimelineErrorLabel(parsed.code, t);
      setTimelineError(message);
      announce(message);
      return;
    }
    const timeMs = Math.min(
      timeline.durationMs,
      Math.max(0, Math.round(playerState.timeMs)),
    );
    const result = upsertCanvasMotionKeyframe(timeline, {
      target: timelineTarget,
      property: effectiveProperty,
      timeMs,
      value: parsed.value,
      easing: createCanvasMotionEasing(timelineEasingType),
    });
    if (!result.ok) {
      const message = canvasMotionTimelineErrorLabel(result.code, t);
      setTimelineError(message);
      announce(message);
      return;
    }
    try {
      runtime.execute(
        { type: "timeline/replace", timeline: result.timeline },
        result.updated ? "Update keyframe" : "Add keyframe",
      );
      setTimelineError(null);
      const template = result.updated
        ? t.canvasTimelineKeyframeUpdated
        : t.canvasTimelineKeyframeAdded;
      announce(template.replace("{time}", String(timeMs)));
    } catch {
      const message = t.canvasTimelineErrorCommandFailed;
      setTimelineError(message);
      announce(message);
    }
  }, [
    announce,
    effectiveProperty,
    playerState.timeMs,
    readOnly,
    runtime,
    t,
    timelineEasingType,
    timelineTarget,
    timelineValueDraft,
  ]);

  const handleSelectMotionKeyframe = useCallback(
    (
      track: {
        readonly target: CanvasMotionTarget;
        readonly property: CanvasMotionProperty;
      },
      keyframe: {
        readonly timeMs: number;
        readonly value: string | number | boolean;
        readonly easing?: { readonly type: CanvasMotionEasingType };
      },
    ): void => {
      motionPlayer.pause();
      motionPlayer.seek(keyframe.timeMs);
      setPlayerState(motionPlayer.getState());
      setTimelineTargetKind(track.target.kind);
      setTimelineTargetId(
        track.target.kind === "camera" ? "" : (track.target.id ?? ""),
      );
      setTimelineProperty(track.property);
      setTimelineEasingType(keyframe.easing?.type ?? "linear");
      setTimelineValueDraft(formatCanvasMotionValueForInput(keyframe.value));
    },
    [motionPlayer],
  );

  const handleDeleteMotionKeyframe = useCallback(
    (trackId: string, keyframeId: string): void => {
      if (readOnly) {
        return;
      }
      const timeline = runtime.getDocument().timeline;
      if (timeline === undefined) {
        return;
      }
      const next = deleteCanvasMotionKeyframe(timeline, trackId, keyframeId);
      if (next === timeline) {
        return;
      }
      try {
        runtime.execute(
          { type: "timeline/replace", timeline: next },
          "Delete keyframe",
        );
        setTimelineError(null);
        announce(t.canvasTimelineKeyframeDeleted);
      } catch {
        const message = t.canvasTimelineErrorCommandFailed;
        setTimelineError(message);
        announce(message);
      }
    },
    [announce, readOnly, runtime, t],
  );

  const handleDeleteMotionTrack = useCallback(
    (trackId: string): void => {
      if (readOnly) {
        return;
      }
      const timeline = runtime.getDocument().timeline;
      if (timeline === undefined) {
        return;
      }
      const next = deleteCanvasMotionTrack(timeline, trackId);
      if (next === timeline) {
        return;
      }
      try {
        runtime.execute(
          { type: "timeline/replace", timeline: next },
          "Delete track",
        );
        setTimelineError(null);
        announce(t.canvasTimelineTrackDeleted);
      } catch {
        const message = t.canvasTimelineErrorCommandFailed;
        setTimelineError(message);
        announce(message);
      }
    },
    [announce, readOnly, runtime, t],
  );

  const setGeneratorStatus = useCallback(
    (
      nodeId: string,
      kind: "info" | "success" | "error",
      message: string,
    ): void => {
      setGeneratorStatuses((previous) => ({
        ...previous,
        [nodeId]: { kind, message },
      }));
    },
    [],
  );

  const updateGeneratorNodeData = useCallback(
    (
      nodeId: string,
      patch: Record<string, unknown>,
      historyLabel: string,
    ): boolean => {
      if (
        readOnly ||
        !runtime
          .getDocument()
          .nodes.some((node) => node.id === nodeId && node.type === "generator")
      ) {
        return false;
      }
      try {
        runtime.execute(
          { type: "node/update", id: nodeId, patch: { data: patch } },
          historyLabel,
        );
        setGeneratorStatuses((previous) => {
          if (!(nodeId in previous)) {
            return previous;
          }
          const next = { ...previous };
          delete next[nodeId];
          return next;
        });
        return true;
      } catch {
        const message = t.canvasGeneratorUpdateError;
        setGeneratorStatus(nodeId, "error", message);
        announce(message);
        return false;
      }
    },
    [announce, readOnly, runtime, setGeneratorStatus, t],
  );

  const commitGeneratorProgram = useCallback((): boolean => {
    const node = selectedGeneratorNode;
    if (node === undefined) {
      return false;
    }
    const data = node.data as unknown as CanvasGeneratorData;
    const canonicalProgram =
      typeof data.program === "string" ? data.program : "";
    if (generatorProgramDraft === canonicalProgram) {
      return true;
    }
    return updateGeneratorNodeData(
      node.id,
      { program: generatorProgramDraft },
      "Update generator program",
    );
  }, [generatorProgramDraft, selectedGeneratorNode, updateGeneratorNodeData]);

  const commitGeneratorSeed = useCallback((): boolean => {
    const node = selectedGeneratorNode;
    if (node === undefined) {
      return false;
    }
    const data = node.data as unknown as CanvasGeneratorData;
    const currentSeed =
      typeof data.seed === "number" && Number.isFinite(data.seed)
        ? data.seed
        : 1;
    const trimmed = generatorSeedDraft.trim();
    const parsed = Number(trimmed);
    if (
      trimmed.length === 0 ||
      !Number.isInteger(parsed) ||
      parsed < 0 ||
      parsed > Number.MAX_SAFE_INTEGER
    ) {
      const message = t.canvasGeneratorSeedError;
      setGeneratorSeedDraft(String(currentSeed));
      setGeneratorStatus(node.id, "error", message);
      announce(message);
      return false;
    }
    if (parsed === currentSeed) {
      return true;
    }
    const updated = updateGeneratorNodeData(
      node.id,
      { seed: parsed },
      "Update generator seed",
    );
    if (updated) {
      setGeneratorSeedDraft(String(parsed));
    }
    return updated;
  }, [
    announce,
    generatorSeedDraft,
    selectedGeneratorNode,
    setGeneratorStatus,
    t.canvasGeneratorSeedError,
    updateGeneratorNodeData,
  ]);

  const handleBakeGenerator = useCallback(async (): Promise<void> => {
    if (readOnly) {
      return;
    }
    const generatorNode = runtime
      .getDocument()
      .nodes.find((node) => node.id === selectedGeneratorNode?.id);
    if (generatorNode === undefined || generatorNode.type !== "generator") {
      return;
    }
    const data = generatorNode.data as unknown as CanvasGeneratorData;
    const documentForRun = runtime.getDocument();
    const timeline = documentForRun.timeline;
    const fps = timeline?.fps ?? 30;
    const durationMs = timeline?.durationMs ?? 0;
    const timeMs = Math.min(durationMs, Math.max(0, playerState.timeMs));
    const frame = Math.floor((timeMs * fps) / 1000 + 1e-9);
    let pluginOutput: unknown;
    if (data.engine === "plugin") {
      const pluginId = typeof data.pluginId === "string" ? data.pluginId : "";
      const nodeType = typeof data.nodeType === "string" ? data.nodeType : "";
      const typeVersion =
        typeof data.typeVersion === "number" ? data.typeVersion : 1;
      if (motionHost === undefined) {
        const message = t.canvasGeneratorPluginUnavailable;
        setGeneratorStatus(generatorNode.id, "error", message);
        announce(message);
        return;
      }
      const descriptor = findCanvasPluginMotionNode(
        motionHost,
        pluginId,
        nodeType,
        typeVersion,
      );
      if (descriptor === undefined) {
        const message = t.canvasGeneratorPluginNotFound;
        setGeneratorStatus(generatorNode.id, "error", message);
        announce(message);
        return;
      }
      if (!pluginMotionDescriptorAllowsMode(descriptor, "generator")) {
        const message = t.canvasGeneratorPluginRoleDenied;
        setGeneratorStatus(generatorNode.id, "error", message);
        announce(message);
        return;
      }
      const seed =
        typeof data.seed === "number" && Number.isFinite(data.seed)
          ? data.seed
          : 1;
      const config =
        typeof data.config === "object" &&
        data.config !== null &&
        !Array.isArray(data.config)
          ? (data.config as Readonly<Record<string, unknown>>)
          : {};
      try {
        const response = await invokeCanvasPluginMotionNode(motionHost, {
          pluginId,
          nodeType,
          typeVersion,
          mode: "generator",
          nodeId: generatorNode.id,
          timeMs,
          frame,
          fps,
          durationMs,
          seed,
          config,
        });
        const current = runtime
          .getDocument()
          .nodes.find((node) => node.id === generatorNode.id);
        if (current === undefined || current.type !== "generator") {
          return;
        }
        if (
          response.output === undefined ||
          typeof response.output !== "object" ||
          response.output === null ||
          Array.isArray(response.output)
        ) {
          const message = t.canvasGeneratorPluginInvokeFailed;
          setGeneratorStatus(generatorNode.id, "error", message);
          announce(message);
          return;
        }
        pluginOutput = response.output;
      } catch (error: unknown) {
        const detail =
          error instanceof Error && error.message.length > 0
            ? error.message
            : undefined;
        const message =
          detail !== undefined
            ? `${t.canvasGeneratorPluginInvokeFailed}: ${detail}`
            : t.canvasGeneratorPluginInvokeFailed;
        setGeneratorStatus(generatorNode.id, "error", message);
        announce(message);
        return;
      }
    } else if (data.engine !== "dsl") {
      const message = t.canvasGeneratorBakeError;
      setGeneratorStatus(generatorNode.id, "error", message);
      announce(message);
      return;
    } else {
      const canonicalProgram =
        typeof data.program === "string" ? data.program : "";
      if (generatorProgramDraft !== canonicalProgram) {
        const updated = updateGeneratorNodeData(
          generatorNode.id,
          { program: generatorProgramDraft },
          "Update generator program",
        );
        if (!updated) {
          return;
        }
      }
    }
    const result = runCanvasGeneratorNode(
      runtime.getDocument(),
      generatorNode.id,
      {
        timeMs,
        ...(pluginOutput !== undefined ? { pluginOutput } : {}),
      },
    );
    if (
      !result.ok ||
      result.command === undefined ||
      result.command.type !== "generator/bake"
    ) {
      const diagnostics = result.execution.diagnostics
        .map((item) => item.message)
        .filter((item) => item.length > 0);
      const message =
        diagnostics.length > 0
          ? `${t.canvasGeneratorStatusError}: ${diagnostics.join(" | ")}`
          : t.canvasGeneratorBakeError;
      setGeneratorStatus(generatorNode.id, "error", message);
      announce(message);
      return;
    }
    const bakeCommand = result.command;
    try {
      runtime.execute(bakeCommand, "Bake generator");
      const output = bakeCommand.output;
      const message = t.canvasGeneratorBakeSuccessFormat
        .replace("{nodes}", String(output.nodes.length))
        .replace("{edges}", String(output.edges.length))
        .replace("{strokes}", String(output.strokes.length))
        .replace("{tracks}", String(output.tracks.length));
      setGeneratorStatus(generatorNode.id, "success", message);
      announce(message);
    } catch {
      const message = t.canvasGeneratorBakeError;
      setGeneratorStatus(generatorNode.id, "error", message);
      announce(message);
    }
  }, [
    announce,
    generatorProgramDraft,
    motionHost,
    playerState.timeMs,
    readOnly,
    runtime,
    selectedGeneratorNode?.id,
    setGeneratorStatus,
    t,
    updateGeneratorNodeData,
  ]);

  const handleClearGenerator = useCallback((): void => {
    if (readOnly) {
      return;
    }
    const generatorNode = runtime
      .getDocument()
      .nodes.find((node) => node.id === selectedGeneratorNode?.id);
    if (generatorNode === undefined || generatorNode.type !== "generator") {
      return;
    }
    try {
      runtime.execute(
        { type: "generator/clear", sourceNodeId: generatorNode.id },
        "Clear generator output",
      );
      const message = t.canvasGeneratorClearSuccess;
      setGeneratorStatus(generatorNode.id, "success", message);
      announce(message);
    } catch {
      const message = t.canvasGeneratorClearError;
      setGeneratorStatus(generatorNode.id, "error", message);
      announce(message);
    }
  }, [
    announce,
    readOnly,
    runtime,
    selectedGeneratorNode?.id,
    setGeneratorStatus,
    t,
  ]);

  // Keyboard shortcuts, undo/redo, duplicate/copy/paste, Escape and nudges.
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      const editable = isEditableTarget(event.target);
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === "s") {
        event.preventDefault();
        handleSave();
        return;
      }
      if (
        !mod &&
        !event.altKey &&
        (event.code === "Space" || event.key === " ")
      ) {
        if (!isInteractiveSpaceControl(event.target)) {
          event.preventDefault();
          if (!spacePanRef.current) {
            spacePanRef.current = true;
            setSpacePanActive(true);
          }
          return;
        }
      }
      if (editable) {
        return;
      }
      if (mod && key === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if (mod && key === "y") {
        event.preventDefault();
        handleRedo();
        return;
      }
      if (mod && key === "c") {
        event.preventDefault();
        copySelection();
        return;
      }
      if (mod && key === "v") {
        event.preventDefault();
        pasteClipboard();
        return;
      }
      if (mod && key === "d") {
        event.preventDefault();
        duplicateSelection();
        return;
      }
      if (mod && key === "a") {
        event.preventDefault();
        const doc = runtime.getDocument();
        setSelectedNodeIds(new Set(doc.nodes.map((node) => node.id)));
        setSelectedEdgeIds(new Set(doc.edges.map((edge) => edge.id)));
        return;
      }
      if (mod || event.altKey) {
        return;
      }
      if (event.key === "Shift") {
        const gesture = gestureRef.current;
        if (gesture?.kind === "shape" && !gesture.constrained) {
          gesture.constrained = true;
          const built = buildGeometricShape(
            gesture.shapeKind,
            gesture.start,
            gesture.lastEnd,
            { constrain: true, strokeWidth: gesture.stroke.width },
          );
          runtime.setDraftStroke({ ...gesture.stroke, points: built.points });
          runtime.requestRedraw("canvas-shape-draft");
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        if (holdSnapTimerRef.current !== null) {
          clearTimeout(holdSnapTimerRef.current);
          holdSnapTimerRef.current = null;
        }
        gestureRef.current = null;
        runtime.clearDraftStroke();
        runtime.clearDraftLasso();
        runtime.clearErasedPreviewIds();
        if (toolMode !== "select") {
          setToolMode("select");
        } else {
          runtime.setSelectedStrokeIds([]);
          setSelectedNodeIds(new Set());
          setSelectedEdgeIds(new Set());
          setUiTick((value) => value + 1);
        }
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelection();
        return;
      }
      if (
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight" ||
        event.key === "ArrowUp" ||
        event.key === "ArrowDown"
      ) {
        const step = event.shiftKey ? 32 : 8;
        const dx =
          event.key === "ArrowLeft"
            ? -step
            : event.key === "ArrowRight"
              ? step
              : 0;
        const dy =
          event.key === "ArrowUp"
            ? -step
            : event.key === "ArrowDown"
              ? step
              : 0;
        if (nudgeSelection(dx, dy)) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      if (key === "v") {
        setToolMode("select");
      } else if (key === "h") {
        setToolMode("pan");
      } else if (key === "p") {
        setToolMode("pen");
      } else if (key === "y") {
        setToolMode("highlighter");
      } else if (key === "s") {
        setToolMode("shape");
      } else if (key === "e") {
        setToolMode("eraser");
      } else if (key === "l") {
        setToolMode("lasso");
      } else if (key === "f") {
        fitView();
      }
    };
    const resetSpacePan = (): void => {
      if (spacePanRef.current) {
        spacePanRef.current = false;
        setSpacePanActive(false);
      }
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.code === "Space" || event.key === " ") {
        resetSpacePan();
      } else if (event.key === "Shift") {
        const gesture = gestureRef.current;
        if (gesture?.kind === "shape" && gesture.constrained) {
          gesture.constrained = false;
          const built = buildGeometricShape(
            gesture.shapeKind,
            gesture.start,
            gesture.lastEnd,
            { constrain: false, strokeWidth: gesture.stroke.width },
          );
          runtime.setDraftStroke({ ...gesture.stroke, points: built.points });
          runtime.requestRedraw("canvas-shape-draft");
        }
      }
    };
    const onVisibilityChange = (): void => {
      if (
        typeof globalThis.document !== "undefined" &&
        globalThis.document.hidden
      ) {
        resetSpacePan();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", resetSpacePan);
    if (typeof globalThis.document !== "undefined") {
      globalThis.document.addEventListener(
        "visibilitychange",
        onVisibilityChange,
      );
    }
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", resetSpacePan);
      if (typeof globalThis.document !== "undefined") {
        globalThis.document.removeEventListener(
          "visibilitychange",
          onVisibilityChange,
        );
      }
    };
  }, [
    copySelection,
    deleteSelection,
    duplicateSelection,
    fitView,
    handleRedo,
    handleSave,
    handleUndo,
    nudgeSelection,
    pasteClipboard,
    runtime,
    setSelectedEdgeIds,
    setSelectedNodeIds,
    setToolMode,
    toolMode,
  ]);

  const registerHost = useCallback(
    (host: CanvasSceneHost): void => {
      hostRef.current = host;
      const registry = getCanvasPanelTestRegistry();
      const unregister = registry.register(surfaceId, {
        getSnapshot: () => ({
          surfaceId,
          disposed: host.disposed || runtime.isDisposed,
          canvas: host.getTestSnapshot(),
          runtime: runtime.getTestSnapshot(),
          themeMode: host.theme.mode,
          themeKey: host.theme.tokenKey,
          reducedMotion: host.theme.reducedMotion,
        }),
        getNodeScreenRect: (nodeId: string) =>
          computeCanvasNodeScreenRect(runtime, nodeId),
        getStrokeScreenRect: (strokeId: string) =>
          computeCanvasStrokeScreenRect(runtime, strokeId),
        markDirty: (reason) => host.markDirty(reason ?? "test"),
        flush: () => host.renderNow(),
      });
      testCleanupRef.current = unregister;
    },
    [runtime, surfaceId],
  );
  const disposeHost = useCallback((host: CanvasSceneHost): void => {
    void host;
    testCleanupRef.current?.();
    testCleanupRef.current = null;
    hostRef.current = null;
  }, []);

  const releasePointerCapture = useCallback(
    (element: Element | null, pointerId: number): void => {
      try {
        if (
          element !== null &&
          "hasPointerCapture" in element &&
          typeof (element as HTMLElement).hasPointerCapture === "function" &&
          (element as HTMLElement).hasPointerCapture(pointerId)
        ) {
          (element as HTMLElement).releasePointerCapture(pointerId);
        }
      } catch {
        // Synthetic pointers may not support capture release.
      }
    },
    [],
  );

  const paintDraftOverlay = useCallback(
    (draft: CanvasStroke | null): void => {
      const canvas = draftCanvasRef.current;
      const ctx = draftCtxRef.current;
      if (canvas === null || ctx === null) {
        runtime.requestRedraw("canvas-ink-draft");
        return;
      }
      const viewport = runtime.viewport;
      if (viewport.width <= 0 || viewport.height <= 0) {
        return;
      }
      const dpr =
        typeof window !== "undefined" &&
        Number.isFinite(window.devicePixelRatio)
          ? Math.max(1, window.devicePixelRatio)
          : 1;
      const targetWidth = Math.max(1, Math.round(viewport.width * dpr));
      const targetHeight = Math.max(1, Math.round(viewport.height * dpr));
      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (draft === null) {
        return;
      }
      const draftLayer = runtime.getLayer(draft.layerId);
      if (draftLayer?.visible === false) {
        return;
      }
      const computed = computePersistedStrokeOutline(draft, { last: false });
      const first = computed.outline[0];
      if (first === undefined) {
        return;
      }
      const alpha = Math.max(
        0,
        Math.min(1, draft.opacity * (draftLayer?.opacity ?? 1)),
      );
      if (alpha <= 0) {
        return;
      }
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.translate(viewport.panX, viewport.panY);
      ctx.scale(viewport.zoom, viewport.zoom);
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.moveTo(first[0], first[1]);
      for (let index = 1; index < computed.outline.length; index += 1) {
        const point = computed.outline[index];
        if (point !== undefined) {
          ctx.lineTo(point[0], point[1]);
        }
      }
      ctx.closePath();
      ctx.fillStyle = draft.color;
      ctx.fill();
      ctx.restore();
    },
    [runtime],
  );

  useEffect(() => {
    const canvas = draftCanvasRef.current;
    if (canvas === null || typeof canvas.getContext !== "function") {
      runtime.setExternalDraftRenderer(false);
      return;
    }
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx =
        canvas.getContext("2d", { desynchronized: true }) ??
        canvas.getContext("2d");
    } catch {
      ctx = null;
    }
    draftCtxRef.current = ctx;
    runtime.setExternalDraftRenderer(ctx !== null);
    return () => {
      draftCtxRef.current = null;
      runtime.setExternalDraftRenderer(false);
    };
  }, [runtime]);

  useEffect(() => {
    if (draftCtxRef.current !== null) {
      paintDraftOverlay(runtime.getDraftStroke());
    }
  }, [paintDraftOverlay, runtime, viewportTick]);

  const scheduleInkPreview = useCallback((): void => {
    const flush = (): void => {
      const gesture = gestureRef.current;
      if (gesture?.kind === "stroke") {
        const preview: CanvasStroke = gesture.snappedStroke ?? {
          ...gesture.stroke,
          points:
            gesture.predictedPoints.length > 0
              ? [...gesture.points, ...gesture.predictedPoints]
              : [...gesture.points],
        };
        runtime.setDraftStroke(preview);
        paintDraftOverlay(preview);
      } else if (gesture?.kind === "lasso") {
        runtime.setDraftLasso(gesture.points);
      }
    };
    if (typeof requestAnimationFrame === "undefined") {
      flush();
      return;
    }
    if (rafRef.current !== null) {
      return;
    }
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      flush();
    });
  }, [paintDraftOverlay, runtime]);

  const hostLocalWorld = useCallback(
    (
      clientX: number,
      clientY: number,
    ): { readonly x: number; readonly y: number } => {
      const host = canvasHostRef.current;
      if (host === null) {
        return { x: 0, y: 0 };
      }
      const box = host.getBoundingClientRect();
      return runtime.viewport.screenToWorld(
        clientX - box.left,
        clientY - box.top,
      );
    },
    [runtime],
  );

  const strokePointFromPointer = useCallback(
    (event: {
      readonly clientX: number;
      readonly clientY: number;
      readonly pointerType?: string;
      readonly pressure?: number;
    }): CanvasStrokePoint => {
      const world = hostLocalWorld(event.clientX, event.clientY);
      const x = roundCoord(world.x);
      const y = roundCoord(world.y);
      if (
        event.pointerType === "pen" &&
        typeof event.pressure === "number" &&
        Number.isFinite(event.pressure)
      ) {
        return [x, y, applyPressureCurve(event.pressure, pressureCurve)];
      }
      return [x, y];
    },
    [hostLocalWorld, pressureCurve],
  );

  const coalescedPointerEvents = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): readonly PointerEvent[] => {
    const native = event.nativeEvent as PointerEvent & {
      readonly getCoalescedEvents?: () => readonly PointerEvent[];
    };
    if (typeof native.getCoalescedEvents === "function") {
      try {
        const list = native.getCoalescedEvents();
        if (list !== undefined && list.length > 0) {
          return list;
        }
      } catch {
        // Fall back to the primary pointer event.
      }
    }
    return [native];
  };

  const eraseAtWorld = useCallback(
    (
      world: { readonly x: number; readonly y: number },
      gesture: EraseGesture,
    ): void => {
      const zoom = Math.max(0.1, runtime.viewport.zoom);
      const eraserRadius = Math.max(4, brushState.eraserSizePx / 2) / zoom;
      const samples = sampleEraserPath(
        gesture.lastWorld,
        world,
        Math.max(1, eraserRadius * 0.5),
      );
      gesture.lastWorld = world;
      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const sample of samples) {
        if (sample.x < minX) minX = sample.x;
        if (sample.y < minY) minY = sample.y;
        if (sample.x > maxX) maxX = sample.x;
        if (sample.y > maxY) maxY = sample.y;
      }
      const queryMargin = eraserRadius + 16;
      const strokes = runtime.queryEditableStrokesInBounds({
        x: minX - queryMargin,
        y: minY - queryMargin,
        width: maxX - minX + queryMargin * 2,
        height: maxY - minY + queryMargin * 2,
      });

      if (gesture.mode === "object") {
        let changed = false;
        for (const sample of samples) {
          let hit = hitTestInkAtPoint(strokes, sample, eraserRadius, {
            skipIds: gesture.erased,
          });
          while (hit !== null) {
            gesture.erased.add(hit.id);
            changed = true;
            hit = hitTestInkAtPoint(strokes, sample, eraserRadius, {
              skipIds: gesture.erased,
            });
          }
        }
        if (changed) {
          runtime.setErasedPreviewIds([...gesture.erased]);
        }
        return;
      }

      let changed = false;
      for (const sample of samples) {
        for (const [canonicalId, fragments] of gesture.workingStrokes) {
          let entryChanged = false;
          const nextFragments: CanvasStroke[] = [];
          for (const fragment of fragments) {
            const split = splitCanvasStrokeByCircle(
              fragment,
              sample,
              eraserRadius,
              () => createCanvasLocalId("ink"),
            );
            if (split.hit) {
              entryChanged = true;
              nextFragments.push(...split.replacements);
            } else {
              nextFragments.push(fragment);
            }
          }
          if (entryChanged) {
            gesture.workingStrokes.set(canonicalId, nextFragments);
            changed = true;
          }
        }
        for (const stroke of strokes) {
          if (gesture.workingStrokes.has(stroke.id)) {
            continue;
          }
          const split = splitCanvasStrokeByCircle(
            stroke,
            sample,
            eraserRadius,
            () => createCanvasLocalId("ink"),
          );
          if (split.hit) {
            gesture.workingStrokes.set(stroke.id, split.replacements);
            changed = true;
          }
        }
      }
      if (changed) {
        runtime.setSplitErasePreview(
          [...gesture.workingStrokes.keys()],
          [...gesture.workingStrokes.values()].flat(),
        );
      }
    },
    [brushState.eraserSizePx, runtime],
  );

  const commitEraseGesture = useCallback(
    (
      gesture: EraseGesture,
      finalWorld: { readonly x: number; readonly y: number } | null,
      commit: boolean,
    ): void => {
      if (commit && finalWorld !== null) {
        eraseAtWorld(finalWorld, gesture);
      }
      runtime.clearErasedPreviewIds();
      if (!commit) {
        runtime.requestRedraw("canvas-erase-cancel");
        return;
      }
      if (gesture.mode === "object") {
        const ids = [...gesture.erased];
        if (ids.length > 0) {
          runtime.execute({ type: "ink/delete", ids }, "Erase Ink");
          announce("Ink erased");
        } else {
          runtime.requestRedraw("canvas-erase-cancel");
        }
        return;
      }
      const replacements = [...gesture.workingStrokes.entries()].map(
        ([removeId, addStrokes]) => ({ removeId, addStrokes }),
      );
      if (replacements.length > 0) {
        try {
          runtime.execute({ type: "ink/replace", replacements }, "Erase Ink");
          announce("Ink erased");
        } catch (error: unknown) {
          announce(
            error instanceof Error ? error.message : "Unable to split Ink",
          );
        }
      } else {
        runtime.requestRedraw("canvas-erase-cancel");
      }
    },
    [announce, eraseAtWorld, runtime],
  );

  const startTempPanGesture = (
    event: ReactPointerEvent<HTMLDivElement>,
    source: "host" | "overlay",
  ): void => {
    event.preventDefault();
    event.stopPropagation();
    if (event.button === 2 && source === "host") {
      suppressHostContextMenuRef.current = true;
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointers may not support capture.
    }
    gestureRef.current = {
      kind: "pan",
      source,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPanX: runtime.viewport.panX,
      startPanY: runtime.viewport.panY,
    };
    setActivePanning(true);
  };

  const updateTempPanGesture = (
    event: ReactPointerEvent<HTMLDivElement>,
    gesture: PanGesture,
  ): void => {
    const nextX = roundCoord(
      Math.max(
        -CANVAS_LIMITS.maxCoordinate,
        Math.min(
          CANVAS_LIMITS.maxCoordinate,
          gesture.startPanX + (event.clientX - gesture.startClientX),
        ),
      ),
    );
    const nextY = roundCoord(
      Math.max(
        -CANVAS_LIMITS.maxCoordinate,
        Math.min(
          CANVAS_LIMITS.maxCoordinate,
          gesture.startPanY + (event.clientY - gesture.startClientY),
        ),
      ),
    );
    runtime.viewport.setTranslation({
      x: nextX,
      y: nextY,
      zoom: runtime.viewport.zoom,
    });
  };

  const finishTempPanGesture = (
    event: ReactPointerEvent<HTMLDivElement>,
    gesture: PanGesture,
  ): void => {
    updateTempPanGesture(event, gesture);
    releasePointerCapture(event.currentTarget, event.pointerId);
    gestureRef.current = null;
    setActivePanning(false);
  };

  const handleInkPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    if (isTempPanPointer(event, spacePanRef.current, stylusBarrelAction)) {
      startTempPanGesture(event, "overlay");
      return;
    }
    if (readOnly) {
      return;
    }
    if (!shouldAcceptInkPointer(event, penOnlyInk)) {
      return;
    }
    const penEraser = isPenEraserPointer(event, stylusBarrelAction);
    if (!penEraser && event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointers may not support capture.
    }
    if (penEraser || toolMode === "eraser") {
      const gesture: EraseGesture = {
        kind: "erase",
        source: "overlay",
        mode: eraserMode,
        pointerId: event.pointerId,
        erased: new Set(),
        workingStrokes: new Map(),
        lastWorld: null,
      };
      gestureRef.current = gesture;
      eraseAtWorld(hostLocalWorld(event.clientX, event.clientY), gesture);
      return;
    }
    if (toolMode === "shape") {
      const layerId = runtime.getActiveLayerId();
      const activeLayer = runtime.getLayer(layerId);
      if (
        activeLayer === undefined ||
        !activeLayer.visible ||
        activeLayer.locked
      ) {
        announce("Active Ink layer is locked or hidden");
        return;
      }
      const brush = brushState.pen;
      const color = resolveCanvasColor(brush.color, themeRef.current);
      const start = hostLocalWorld(event.clientX, event.clientY);
      const built = buildGeometricShape(shapeKind, start, start, {
        constrain: event.shiftKey,
        strokeWidth: brush.sizePx,
      });
      const stroke: CanvasStroke = {
        id: createCanvasLocalId("ink"),
        layerId,
        tool: "pen",
        points: built.points,
        color,
        width: brush.sizePx,
        opacity: brush.opacity,
        extensions: {
          "kveria.brush": {
            simulatedPressure: false,
            thinning: 0,
            smoothing: 0,
            streamline: 0,
          },
          "kveria.shape": {
            kind: shapeKind,
            startX: built.start.x,
            startY: built.start.y,
            endX: built.end.x,
            endY: built.end.y,
            constrained: built.constrained,
          },
        },
      };
      gestureRef.current = {
        kind: "shape",
        source: "overlay",
        pointerId: event.pointerId,
        shapeKind,
        start: built.start,
        lastEnd: built.end,
        constrained: event.shiftKey,
        stroke,
      };
      runtime.setDraftStroke(stroke);
      runtime.requestRedraw("canvas-shape-start");
      return;
    }
    if (toolMode === "pen" || toolMode === "highlighter") {
      const layerId = runtime.getActiveLayerId();
      const activeLayer = runtime.getLayer(layerId);
      if (
        activeLayer === undefined ||
        !activeLayer.visible ||
        activeLayer.locked
      ) {
        announce("Active Ink layer is locked or hidden");
        return;
      }
      const brush =
        toolMode === "highlighter" ? brushState.highlighter : brushState.pen;
      const color = resolveCanvasColor(brush.color, themeRef.current);
      const point = strokePointFromPointer(event);
      const points: CanvasStrokePoint[] = [point];
      const initialSample = extractStylusSample(
        event.nativeEvent as unknown as {
          readonly pointerType?: string;
          readonly tiltX?: number;
          readonly tiltY?: number;
          readonly twist?: number;
        },
      );
      const stylusSamples: CanvasStylusSample[] =
        initialSample !== null ? [initialSample] : [];
      const stroke: CanvasStroke = {
        id: createCanvasLocalId("ink"),
        layerId,
        tool: toolMode,
        points: [point],
        color,
        width: brush.sizePx,
        opacity: brush.opacity,
        extensions: {
          "kveria.brush": {
            simulatedPressure: event.pointerType !== "pen",
            thinning: brush.thinning,
            smoothing: brush.smoothing,
            streamline: brush.streamline,
          },
        },
      };
      gestureRef.current = {
        kind: "stroke",
        source: "overlay",
        pointerId: event.pointerId,
        tool: toolMode,
        stroke,
        points,
        stylusSamples,
        predictedPoints: [],
        snappedStroke: null,
      };
      runtime.setDraftStroke({ ...stroke, points: [...points] });
      paintDraftOverlay({ ...stroke, points: [...points] });
      return;
    }
    if (toolMode === "lasso") {
      const point = hostLocalWorld(event.clientX, event.clientY);
      const gesture: LassoGesture = {
        kind: "lasso",
        source: "overlay",
        pointerId: event.pointerId,
        points: [{ x: point.x, y: point.y }],
      };
      gestureRef.current = gesture;
      runtime.setDraftLasso(gesture.points);
    }
  };

  const handleInkPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    const gesture = gestureRef.current;
    if (
      gesture === null ||
      gesture.source !== "overlay" ||
      gesture.pointerId !== event.pointerId
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (gesture.kind === "pan") {
      updateTempPanGesture(event, gesture);
      return;
    }
    if (gesture.kind === "shape") {
      gesture.lastEnd = hostLocalWorld(event.clientX, event.clientY);
      gesture.constrained = event.shiftKey;
      const built = buildGeometricShape(
        gesture.shapeKind,
        gesture.start,
        gesture.lastEnd,
        { constrain: gesture.constrained, strokeWidth: gesture.stroke.width },
      );
      runtime.setDraftStroke({ ...gesture.stroke, points: built.points });
      runtime.requestRedraw("canvas-shape-draft");
      return;
    }
    if (gesture.kind === "stroke") {
      let moved = false;
      for (const pointerEvent of coalescedPointerEvents(event)) {
        if (gesture.points.length >= CANVAS_LIMITS.maxPointsPerStroke) {
          break;
        }
        const next = strokePointFromPointer(pointerEvent);
        const previous = gesture.points[gesture.points.length - 1];
        if (
          previous !== undefined &&
          Math.abs(previous[0] - next[0]) < 0.01 &&
          Math.abs(previous[1] - next[1]) < 0.01
        ) {
          continue;
        }
        gesture.points.push(next);
        const sample = extractStylusSample(pointerEvent);
        if (sample !== null) {
          gesture.stylusSamples.push(sample);
        }
        moved = true;
      }
      // Capture predicted tip positions for low-latency preview only (never persisted).
      const lastReal = gesture.points[gesture.points.length - 1];
      const predictedEvents = readPredictedPointerEvents(
        event.nativeEvent as PointerEvent & {
          readonly getPredictedEvents?: () => readonly PointerEvent[];
        },
      );
      const predictedPoints: CanvasStrokePoint[] = [];
      if (lastReal !== undefined && predictedEvents.length > 0) {
        for (const predictedEvent of predictedEvents) {
          const nextPredicted = strokePointFromPointer(predictedEvent);
          const dist = Math.hypot(
            nextPredicted[0] - lastReal[0],
            nextPredicted[1] - lastReal[1],
          );
          if (dist <= 120) {
            predictedPoints.push(nextPredicted);
          }
        }
      }
      gesture.predictedPoints = predictedPoints;
      if (moved) {
        gesture.snappedStroke = null;
        if (holdSnapTimerRef.current !== null) {
          clearTimeout(holdSnapTimerRef.current);
          holdSnapTimerRef.current = null;
        }
        if (autoSnapShapes && gesture.tool === "pen") {
          const activeGesture = gesture;
          holdSnapTimerRef.current = setTimeout(() => {
            holdSnapTimerRef.current = null;
            if (gestureRef.current !== activeGesture) {
              return;
            }
            const recognized = recognizeFreehandShape(activeGesture.points);
            if (recognized === null) {
              return;
            }
            const built = buildGeometricShape(
              recognized.kind,
              recognized.start,
              recognized.end,
              { strokeWidth: activeGesture.stroke.width },
            );
            const snapped: CanvasStroke = {
              ...activeGesture.stroke,
              points: built.points,
              extensions: {
                ...(activeGesture.stroke.extensions ?? {}),
                "kveria.brush": {
                  simulatedPressure: false,
                  thinning: 0,
                  smoothing: 0,
                  streamline: 0,
                },
                "kveria.shape": {
                  kind: recognized.kind,
                  startX: built.start.x,
                  startY: built.start.y,
                  endX: built.end.x,
                  endY: built.end.y,
                  constrained: false,
                },
              },
            };
            activeGesture.snappedStroke = snapped;
            runtime.setDraftStroke(snapped);
            paintDraftOverlay(snapped);
          }, 450);
        }
      }
      scheduleInkPreview();
      return;
    }
    if (gesture.kind === "erase") {
      for (const pointerEvent of coalescedPointerEvents(event)) {
        eraseAtWorld(
          hostLocalWorld(pointerEvent.clientX, pointerEvent.clientY),
          gesture,
        );
      }
      return;
    }
    if (gesture.kind === "lasso") {
      for (const pointerEvent of coalescedPointerEvents(event)) {
        const point = hostLocalWorld(
          pointerEvent.clientX,
          pointerEvent.clientY,
        );
        const previous = gesture.points[gesture.points.length - 1];
        if (
          previous === undefined ||
          Math.hypot(point.x - previous.x, point.y - previous.y) >= 0.5
        ) {
          gesture.points.push({ x: point.x, y: point.y });
        }
      }
      scheduleInkPreview();
    }
  };

  const finishInkPointer = (
    event: ReactPointerEvent<HTMLDivElement>,
    commit: boolean,
  ): void => {
    const gesture = gestureRef.current;
    if (
      gesture === null ||
      gesture.source !== "overlay" ||
      gesture.pointerId !== event.pointerId
    ) {
      return;
    }
    if (gesture.kind === "pan") {
      event.preventDefault();
      event.stopPropagation();
      finishTempPanGesture(event, gesture);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    releasePointerCapture(event.currentTarget, event.pointerId);
    gestureRef.current = null;
    if (
      rafRef.current !== null &&
      typeof cancelAnimationFrame !== "undefined"
    ) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (holdSnapTimerRef.current !== null) {
      clearTimeout(holdSnapTimerRef.current);
      holdSnapTimerRef.current = null;
    }
    if (gesture.kind === "shape") {
      runtime.clearDraftStroke();
      paintDraftOverlay(null);
      if (!commit) {
        runtime.requestRedraw("canvas-shape-cancel");
        return;
      }
      const endWorld = hostLocalWorld(event.clientX, event.clientY);
      const constrained = event.shiftKey || gesture.constrained;
      const built = buildGeometricShape(
        gesture.shapeKind,
        gesture.start,
        endWorld,
        { constrain: constrained, strokeWidth: gesture.stroke.width },
      );
      const stroke: CanvasStroke = {
        ...gesture.stroke,
        points: built.points,
        extensions: {
          ...(gesture.stroke.extensions ?? {}),
          "kveria.shape": {
            kind: built.kind,
            startX: built.start.x,
            startY: built.start.y,
            endX: built.end.x,
            endY: built.end.y,
            constrained: built.constrained,
          },
        },
      };
      try {
        let finalStroke = stroke;
        if (pdfBackdropConfig !== null) {
          const pdfRes = document.resources.find(
            (res) => res.id === pdfBackdropConfig.resourceId,
          );
          if (pdfRes !== undefined) {
            finalStroke = anchorStrokeToPdfBackdrop(
              stroke,
              pdfBackdropConfig,
              pdfRes,
            );
          }
        }
        const maxY = finalStroke.points.reduce(
          (acc, pt) => Math.max(acc, pt[1]),
          Number.NEGATIVE_INFINITY,
        );
        if (shouldAutoAppendCanvasPage(paperConfig, maxY)) {
          runtime.execute(
            {
              type: "batch",
              label: "Draw Shape",
              commands: [
                { type: "ink/add", stroke: finalStroke },
                {
                  type: "paper/set",
                  paper: {
                    ...paperConfig,
                    pageCount: paperConfig.pageCount + 1,
                  },
                },
              ],
            },
            "Draw Shape",
          );
        } else {
          runtime.execute(
            { type: "ink/add", stroke: finalStroke },
            "Draw Shape",
          );
        }
        announce(`${gesture.shapeKind} shape added`);
      } catch (error: unknown) {
        announce(error instanceof Error ? error.message : "Invalid shape");
      }
      return;
    }
    if (gesture.kind === "stroke") {
      runtime.clearDraftStroke();
      paintDraftOverlay(null);
      if (!commit) {
        runtime.requestRedraw("canvas-ink-cancel");
        return;
      }
      const stylusTelemetry = buildCanvasStylusExtension(gesture.stylusSamples);
      const stroke: CanvasStroke = gesture.snappedStroke ?? {
        ...gesture.stroke,
        points: [...gesture.points],
        ...(stylusTelemetry !== null
          ? {
              extensions: {
                ...(gesture.stroke.extensions ?? {}),
                "kveria.stylus": {
                  maxTiltDeg: stylusTelemetry.maxTiltDeg,
                  samples: stylusTelemetry.samples,
                },
              },
            }
          : {}),
      };
      try {
        let finalStroke = stroke;
        if (pdfBackdropConfig !== null) {
          const pdfRes = document.resources.find(
            (res) => res.id === pdfBackdropConfig.resourceId,
          );
          if (pdfRes !== undefined) {
            finalStroke = anchorStrokeToPdfBackdrop(
              stroke,
              pdfBackdropConfig,
              pdfRes,
            );
          }
        }
        const maxY = finalStroke.points.reduce(
          (acc, pt) => Math.max(acc, pt[1]),
          Number.NEGATIVE_INFINITY,
        );
        if (shouldAutoAppendCanvasPage(paperConfig, maxY)) {
          runtime.execute(
            {
              type: "batch",
              label: "Draw Ink",
              commands: [
                { type: "ink/add", stroke: finalStroke },
                {
                  type: "paper/set",
                  paper: {
                    ...paperConfig,
                    pageCount: paperConfig.pageCount + 1,
                  },
                },
              ],
            },
            "Draw Ink",
          );
        } else {
          runtime.execute({ type: "ink/add", stroke: finalStroke }, "Draw Ink");
        }
        announce(`${gesture.tool} stroke added`);
      } catch (error: unknown) {
        announce(error instanceof Error ? error.message : "Invalid Ink stroke");
      }
      return;
    }
    if (gesture.kind === "erase") {
      commitEraseGesture(
        gesture,
        commit ? hostLocalWorld(event.clientX, event.clientY) : null,
        commit,
      );
      return;
    }
    if (gesture.kind === "lasso") {
      runtime.clearDraftLasso();
      if (!commit || gesture.points.length < 3) {
        runtime.requestRedraw("canvas-lasso-cancel");
        return;
      }
      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const pt of gesture.points) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
      const hits = strokesInLasso(
        runtime.queryEditableStrokesInBounds({
          x: minX,
          y: minY,
          width: Math.max(1, maxX - minX),
          height: Math.max(1, maxY - minY),
        }),
        gesture.points,
      );
      const ids = hits.map((stroke) => stroke.id);
      runtime.setSelectedStrokeIds(ids);
      setUiTick((value) => value + 1);
      if (ids.length > 0) {
        setToolModeState("select");
        runtime.setToolMode("select");
        announce(
          t.canvasInkSelectedFormat.replace("{count}", String(ids.length)),
        );
      }
      runtime.requestRedraw("canvas-lasso-complete");
    }
  };

  const clearInkGestureCancel = useCallback((): void => {
    const gesture = gestureRef.current;
    if (gesture === null) {
      return;
    }
    if (holdSnapTimerRef.current !== null) {
      clearTimeout(holdSnapTimerRef.current);
      holdSnapTimerRef.current = null;
    }
    gestureRef.current = null;
    setActivePanning(false);
    runtime.clearDraftStroke();
    paintDraftOverlay(null);
    runtime.clearDraftLasso();
    runtime.clearErasedPreviewIds();
    runtime.requestRedraw("canvas-gesture-cancel");
  }, [runtime]);

  const handleHostPointerDownCapture = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    if (inkCaptureActive) {
      return;
    }
    const target = event.target as Element | null;
    const onControl =
      target !== null &&
      typeof target.closest === "function" &&
      target.closest(
        ".react-flow__controls, .react-flow__minimap, .react-flow__panel, .react-flow__attribution, button, input, textarea, select, a, [contenteditable='true']",
      ) !== null;
    if (
      !onControl &&
      isTempPanPointer(event, spacePanRef.current, stylusBarrelAction)
    ) {
      startTempPanGesture(event, "host");
      return;
    }
    if (
      !readOnly &&
      !onControl &&
      isPenEraserPointer(event, stylusBarrelAction) &&
      shouldAcceptInkPointer(event, penOnlyInk)
    ) {
      if (event.button === 2) {
        suppressHostContextMenuRef.current = true;
      }
      event.preventDefault();
      event.stopPropagation();
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointers may not support capture.
      }
      const gesture: EraseGesture = {
        kind: "erase",
        source: "host",
        mode: eraserMode,
        pointerId: event.pointerId,
        erased: new Set(),
        workingStrokes: new Map(),
        lastWorld: null,
      };
      gestureRef.current = gesture;
      eraseAtWorld(hostLocalWorld(event.clientX, event.clientY), gesture);
      return;
    }
    if (
      toolMode !== "select" ||
      readOnly ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    if (
      target === null ||
      typeof target.closest !== "function" ||
      target.closest(
        ".react-flow__node, .react-flow__edge, .react-flow__controls, .react-flow__minimap, .react-flow__panel, .react-flow__attribution, button, input, textarea, select, a",
      ) !== null
    ) {
      return;
    }
    if (
      target.closest(".react-flow__pane") === null &&
      target !== event.currentTarget
    ) {
      return;
    }
    const world = hostLocalWorld(event.clientX, event.clientY);
    const selectedStrokesNow = runtime.getSelectedStrokes();
    if (selectedStrokesNow.length > 0) {
      const combinedBounds = computeCombinedStrokesBounds(selectedStrokesNow);
      if (combinedBounds !== null) {
        const hitHandle = hitTestInkSelectionHandle(
          combinedBounds,
          world,
          runtime.viewport.zoom,
        );
        if (hitHandle !== null) {
          const originX = (combinedBounds.minX + combinedBounds.maxX) / 2;
          const originY = (combinedBounds.minY + combinedBounds.maxY) / 2;
          gestureRef.current = {
            kind: "transform",
            source: "host",
            pointerId: event.pointerId,
            handle: hitHandle,
            ids: selectedStrokesNow.map((s) => s.id),
            initialStrokes: selectedStrokesNow,
            initialBounds: combinedBounds,
            startWorld: world,
            currentTransform: {
              originX,
              originY,
              scaleX: 1,
              scaleY: 1,
              rotationRad: 0,
            },
          };
          event.preventDefault();
          event.stopPropagation();
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // Synthetic pointers may not support capture.
          }
          return;
        }
      }
    }
    const tolerance = 4 / Math.max(0.1, runtime.viewport.zoom);
    const hit = hitTestInkAtPoint(
      runtime.queryEditableStrokesAtPoint(world, tolerance),
      world,
      tolerance,
    );
    if (hit === null) {
      if (runtime.getSelectedStrokeIds().length > 0) {
        runtime.setSelectedStrokeIds([]);
        setUiTick((value) => value + 1);
      }
      return;
    }
    const current = runtime.getSelectedStrokeIds();
    if (!current.includes(hit.id)) {
      runtime.setSelectedStrokeIds([hit.id]);
      setUiTick((value) => value + 1);
    }
    const ids = runtime.getSelectedStrokeIds();
    gestureRef.current = {
      kind: "move",
      source: "host",
      pointerId: event.pointerId,
      start: world,
      ids,
    };
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointers may not support capture.
    }
  };

  const handleHostMouseDownCapture = (
    event: ReactMouseEvent<HTMLDivElement>,
  ): void => {
    if (gestureRef.current?.source === "host") {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const handleHostContextMenu = (
    event: ReactMouseEvent<HTMLDivElement>,
  ): void => {
    if (suppressHostContextMenuRef.current) {
      suppressHostContextMenuRef.current = false;
      event.preventDefault();
    }
  };

  const handleHostPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    const gesture = gestureRef.current;
    if (
      gesture === null ||
      gesture.source !== "host" ||
      gesture.pointerId !== event.pointerId
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (gesture.kind === "pan") {
      updateTempPanGesture(event, gesture);
      return;
    }
    if (gesture.kind === "erase") {
      for (const pointerEvent of coalescedPointerEvents(event)) {
        eraseAtWorld(
          hostLocalWorld(pointerEvent.clientX, pointerEvent.clientY),
          gesture,
        );
      }
      return;
    }
    if (gesture.kind === "transform") {
      const currentWorld = hostLocalWorld(event.clientX, event.clientY);
      const b = gesture.initialBounds;
      let nextTransform: CanvasStrokeTransform;
      if (gesture.handle === "rotate") {
        const cx = (b.minX + b.maxX) / 2;
        const cy = (b.minY + b.maxY) / 2;
        const startAngle = Math.atan2(
          gesture.startWorld.y - cy,
          gesture.startWorld.x - cx,
        );
        const curAngle = Math.atan2(currentWorld.y - cy, currentWorld.x - cx);
        let delta = curAngle - startAngle;
        if (event.shiftKey) {
          const snap = Math.PI / 12;
          delta = Math.round(delta / snap) * snap;
        }
        nextTransform = {
          originX: cx,
          originY: cy,
          scaleX: 1,
          scaleY: 1,
          rotationRad: delta,
        };
      } else {
        const anchorX =
          gesture.handle === "nw" || gesture.handle === "sw" ? b.maxX : b.minX;
        const anchorY =
          gesture.handle === "nw" || gesture.handle === "ne" ? b.maxY : b.minY;
        const startDx = gesture.startWorld.x - anchorX;
        const startDy = gesture.startWorld.y - anchorY;
        let scaleX =
          Math.abs(startDx) > 1 ? (currentWorld.x - anchorX) / startDx : 1;
        let scaleY =
          Math.abs(startDy) > 1 ? (currentWorld.y - anchorY) / startDy : 1;
        if (event.shiftKey) {
          const uniform = Math.max(Math.abs(scaleX), Math.abs(scaleY));
          scaleX = scaleX < 0 ? -uniform : uniform;
          scaleY = scaleY < 0 ? -uniform : uniform;
        }
        nextTransform = {
          originX: anchorX,
          originY: anchorY,
          scaleX,
          scaleY,
          rotationRad: 0,
        };
      }
      gesture.currentTransform = nextTransform;
      const preview = gesture.initialStrokes.map((stroke) => ({
        ...stroke,
        points: transformStrokePoints(stroke.points, nextTransform),
      }));
      runtime.setSplitErasePreview(gesture.ids, preview);
      return;
    }
  };

  const handleHostPointerUp = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    const gesture = gestureRef.current;
    if (
      gesture === null ||
      gesture.source !== "host" ||
      gesture.pointerId !== event.pointerId
    ) {
      return;
    }
    if (gesture.kind === "pan") {
      event.preventDefault();
      event.stopPropagation();
      finishTempPanGesture(event, gesture);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    releasePointerCapture(event.currentTarget, event.pointerId);
    gestureRef.current = null;
    if (gesture.kind === "erase") {
      commitEraseGesture(
        gesture,
        hostLocalWorld(event.clientX, event.clientY),
        true,
      );
      return;
    }
    if (gesture.kind === "transform") {
      runtime.clearErasedPreviewIds();
      const tForm = gesture.currentTransform;
      const changed =
        Math.abs(tForm.scaleX - 1) > 0.005 ||
        Math.abs(tForm.scaleY - 1) > 0.005 ||
        Math.abs(tForm.rotationRad) > 0.005;
      if (changed) {
        try {
          runtime.execute(
            { type: "ink/transform", ids: gesture.ids, transform: tForm },
            "Transform Ink",
          );
        } catch (error: unknown) {
          announce(
            error instanceof Error ? error.message : "Unable to transform Ink",
          );
        }
      } else {
        runtime.requestRedraw("canvas-ink-transform-cancel");
      }
      return;
    }
    if (gesture.kind === "move") {
      const end = hostLocalWorld(event.clientX, event.clientY);
      const dx = roundCoord(end.x - gesture.start.x);
      const dy = roundCoord(end.y - gesture.start.y);
      if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
        try {
          runtime.execute(
            { type: "ink/move", ids: gesture.ids, dx, dy },
            "Move Ink",
          );
        } catch (error: unknown) {
          announce(
            error instanceof Error ? error.message : "Unable to move Ink",
          );
        }
      }
    }
  };

  const handleHostPointerCancel = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    const gesture = gestureRef.current;
    if (
      gesture === null ||
      gesture.source !== "host" ||
      gesture.pointerId !== event.pointerId
    ) {
      return;
    }
    releasePointerCapture(event.currentTarget, event.pointerId);
    gestureRef.current = null;
    if (gesture.kind === "pan") {
      setActivePanning(false);
    } else if (gesture.kind === "erase") {
      runtime.clearErasedPreviewIds();
      runtime.requestRedraw("canvas-erase-cancel");
    } else if (gesture.kind === "transform") {
      runtime.clearErasedPreviewIds();
      runtime.requestRedraw("canvas-ink-transform-cancel");
    } else if (gesture.kind === "move") {
      runtime.requestRedraw("canvas-ink-move-cancel");
    }
  };

  const handleHostLostPointerCapture = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    handleHostPointerCancel(event);
  };

  const inkCaptureActive =
    toolMode === "pen" ||
    toolMode === "highlighter" ||
    toolMode === "shape" ||
    toolMode === "eraser" ||
    toolMode === "lasso";
  const nodesDraggable = !readOnly && toolMode === "select";
  const elementsSelectable = toolMode === "select";
  const nodesConnectable = !readOnly && toolMode === "select";
  const panOnDrag = !inkCaptureActive;

  const selectedEdge =
    selectedEdgeList.length === 1 ? selectedEdgeList[0] : undefined;
  const sortedLayers = useMemo(
    () => sortLayersInDrawOrder(document.layers),
    [document.layers],
  );

  const handleLayerPatch = useCallback(
    (
      layerId: string,
      patch: Partial<{
        visible: boolean;
        locked: boolean;
        opacity: number;
      }>,
    ): void => {
      if (readOnly) {
        return;
      }
      runtime.execute(
        { type: "layer/update", id: layerId, patch },
        "Update layer",
      );
    },
    [readOnly, runtime],
  );

  const handleEdgePatch = useCallback(
    (
      edgeId: string,
      patch: Partial<{ label: string | null; type: string }>,
    ): void => {
      if (readOnly) {
        return;
      }
      runtime.execute({ type: "edge/update", id: edgeId, patch }, "Edit edge");
    },
    [readOnly, runtime],
  );

  const exportDialogOpen =
    controlledExportDialogOpen ?? internalExportDialogOpen;
  const setExportDialogOpen = (open: boolean): void => {
    if (onExportDialogOpenChange !== undefined) {
      onExportDialogOpenChange(open);
    } else {
      setInternalExportDialogOpen(open);
    }
  };

  const handleExportRequest = async (
    request: CanvasPanelExportRequest,
  ): Promise<CanvasPanelExportResponse> => {
    if (onExportCanvas === undefined) {
      return { ok: false, code: "EXPORT_UNAVAILABLE" };
    }
    try {
      const response = await onExportCanvas(request);
      if (response.ok) {
        const path = response.filePath ?? response.fileName ?? request.fileName;
        const template = response.renamed
          ? t.canvasExportRenamed
          : t.canvasExportSuccess;
        setCanvasFeedback({
          kind: "success",
          text: template.replace("{path}", path),
        });
      }
      return response;
    } catch (error: unknown) {
      const code =
        error !== null && typeof error === "object"
          ? (error as { readonly code?: unknown }).code
          : undefined;
      return {
        ok: false,
        ...(typeof code === "string" ? { code } : {}),
        error: t.canvasExportErrorFallback,
      };
    }
  };

  const handleImportFile = async (file: File): Promise<void> => {
    if (file.size === 0) {
      setCanvasFeedback({
        kind: "error",
        text: t.canvasImportErrorEmpty,
      });
      return;
    }
    if (file.size > CANVAS_LIMITS.maxFileBytes) {
      setCanvasFeedback({
        kind: "error",
        text: t.canvasImportErrorTooLarge,
      });
      return;
    }
    let content: string;
    try {
      content = await file.text();
    } catch {
      setCanvasFeedback({
        kind: "error",
        text: t.canvasImportErrorFallback,
      });
      return;
    }
    const imported = importJsonCanvasDocument(content);
    if (!imported.valid || imported.document === null) {
      setCanvasFeedback({
        kind: "error",
        text: t.canvasImportErrorInvalid,
      });
      return;
    }
    if (onImportCanvas === undefined) {
      setCanvasFeedback({
        kind: "error",
        text: t.canvasImportErrorUnavailable,
      });
      return;
    }
    try {
      const response = await onImportCanvas({
        document: imported.document,
        fileName: file.name,
        warnings: imported.warnings,
      });
      if (!response.ok) {
        const mapped =
          response.code === "FILE_TOO_LARGE"
            ? t.canvasImportErrorTooLarge
            : response.code === "INVALID_PAYLOAD"
              ? t.canvasImportErrorInvalid
              : response.error !== undefined &&
                  response.error !== null &&
                  response.error.length > 0
                ? response.error
                : t.canvasImportErrorFallback;
        setCanvasFeedback({ kind: "error", text: mapped });
        return;
      }
      setCanvasFeedback({
        kind: "success",
        text: t.canvasImportSuccess.replace(
          "{name}",
          response.fileName ?? file.name,
        ),
        ...(imported.warnings.length > 0 ? { details: imported.warnings } : {}),
      });
    } catch {
      setCanvasFeedback({
        kind: "error",
        text: t.canvasImportErrorFallback,
      });
    }
  };

  const renderStatusFallback = (): ReactNode => {
    if (status === "loading") {
      return (
        <div
          data-testid="kveria-canvas-panel"
          data-canvas-status="loading"
          className="relative flex h-full min-h-64 flex-1 flex-col overflow-hidden text-xs"
        >
          <div
            data-testid="kveria-canvas-loading"
            className="flex flex-1 items-center justify-center p-6"
            style={{ color: "var(--text-muted)" }}
          >
            {statusMessage ?? t.canvasLoading}
          </div>
        </div>
      );
    }
    if (status === "error" || status === "unsupported") {
      return (
        <div
          data-testid="kveria-canvas-panel"
          data-canvas-status={status}
          className="flex h-full min-h-64 flex-1 flex-col overflow-hidden text-xs"
        >
          <div
            data-testid="kveria-canvas-unsupported-fallback"
            role="alert"
            className="m-3 rounded-lg border p-4"
            style={{
              borderColor: "var(--border-subtle)",
              backgroundColor: "var(--surface-panel)",
              color: "var(--text-primary)",
            }}
          >
            <strong className="block text-sm">{t.canvasUnknownRenderer}</strong>
            {statusMessage !== null && (
              <p className="mt-1" style={{ color: "var(--text-muted)" }}>
                {statusMessage}
              </p>
            )}
          </div>
        </div>
      );
    }
    return null;
  };

  if (status !== "ready") {
    return renderStatusFallback();
  }

  const timeline = document.timeline;
  const timelineTimeSeconds = (playerState.timeMs / 1000).toFixed(2);
  const timelineTimeText = t.canvasTimelineTimeFormat
    .replace("{time}", timelineTimeSeconds)
    .replace("{frame}", String(playerState.frame));
  const motionPropertyOptions =
    getCanvasMotionPropertiesForTarget(timelineTargetKind);
  const selectedGeneratorErrors =
    selectedGeneratorNode !== undefined
      ? (motionFrame?.generatorErrors ?? []).filter(
          (error) => error.nodeId === selectedGeneratorNode.id,
        )
      : [];
  const selectedGeneratorLocalStatus =
    selectedGeneratorNode !== undefined
      ? generatorStatuses[selectedGeneratorNode.id]
      : undefined;
  const selectedGeneratorPluginError =
    selectedGeneratorNode !== undefined
      ? pluginMotionErrors[selectedGeneratorNode.id]
      : undefined;
  const selectedGeneratorEngine =
    selectedGeneratorData?.engine === "plugin" ? "plugin" : "dsl";
  const selectedGeneratorMode =
    selectedGeneratorData?.mode === "bake" ? "bake" : "live";
  const selectedGeneratorStatusKind: "info" | "success" | "error" =
    selectedGeneratorLocalStatus !== undefined
      ? selectedGeneratorLocalStatus.kind
      : selectedGeneratorErrors.length > 0 ||
          selectedGeneratorPluginError !== undefined ||
          (selectedGeneratorEngine === "plugin" &&
            selectedGeneratorPluginDescriptor === undefined)
        ? "error"
        : selectedGeneratorMode === "bake"
          ? "success"
          : "info";
  const selectedGeneratorStatusText =
    selectedGeneratorNode === undefined
      ? ""
      : (selectedGeneratorLocalStatus?.message ??
        (selectedGeneratorErrors.length > 0
          ? `${t.canvasGeneratorStatusError}: ${selectedGeneratorErrors
              .map((error) => error.message)
              .join(" | ")}`
          : (selectedGeneratorPluginError ??
            (selectedGeneratorEngine === "plugin"
              ? selectedGeneratorPluginDescriptor !== undefined
                ? selectedGeneratorMode === "bake"
                  ? t.canvasGeneratorStatusBaked
                  : t.canvasGeneratorStatusLive
                : t.canvasGeneratorPluginUnavailable
              : selectedGeneratorMode === "bake"
                ? t.canvasGeneratorStatusBaked
                : t.canvasGeneratorStatusLive))));
  const selectedGeneratorTitle =
    typeof selectedGeneratorData?.title === "string" &&
    selectedGeneratorData.title.length > 0
      ? selectedGeneratorData.title
      : t.canvasNodeGeneratorTitle;
  const timelinePlayLabel = playerState.playing
    ? t.canvasTimelinePause
    : t.canvasTimelinePlay;
  const timelinePlayGlyph = playerState.playing ? "❚❚" : "▶";
  const timelineValueIsBoolean = effectiveProperty === "visible";
  const timelineValueIsColor =
    effectiveProperty === "fill" ||
    effectiveProperty === "stroke" ||
    effectiveProperty === "textColor";
  const scrubberValue =
    timeline !== undefined
      ? Math.min(timeline.durationMs, Math.max(0, playerState.timeMs))
      : 0;

  return (
    <div
      data-testid="kveria-canvas-panel"
      data-canvas-status="ready"
      data-canvas-surface-id={surfaceId}
      data-canvas-file-path={filePath ?? ""}
      data-canvas-tool-mode={toolMode}
      data-canvas-active-layer={activeLayerId}
      data-canvas-dirty={dirty ? "true" : "false"}
      data-canvas-readonly={readOnly ? "true" : "false"}
      data-saved-graph-view-mode={
        savedGraphView.status === "valid"
          ? savedGraphView.metadata.mode
          : savedGraphView.status === "unsupported"
            ? "unsupported"
            : undefined
      }
      data-canvas-zoom={String(viewportValue.zoom)}
      aria-label={title ?? t.canvasPanelLabel}
      className="flex h-full min-h-64 flex-1 flex-col overflow-hidden text-xs"
    >
      {savedGraphView.status === "valid" && (
        <div
          data-testid="kveria-canvas-saved-graphview-banner"
          data-saved-graph-view-mode={savedGraphView.metadata.mode}
          data-saved-graph-view-status-count={
            savedGraphViewStatusCounts.missing +
            savedGraphViewStatusCounts.stale
          }
          role="status"
          className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          <span
            data-testid="kveria-canvas-saved-graphview-badge"
            className="rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
            style={{
              borderColor: "var(--accent-primary)",
              color: "var(--accent-primary)",
            }}
          >
            {t.canvasSavedGraphViewBadge}
          </span>
          <span
            data-testid="kveria-canvas-saved-graphview-mode"
            className="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
            style={{
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            {savedGraphView.metadata.mode === "linked"
              ? t.canvasSavedGraphViewLinked
              : t.canvasSavedGraphViewSnapshot}
          </span>
          <span
            data-testid="kveria-canvas-saved-graphview-description"
            style={{ color: "var(--text-muted)" }}
          >
            {savedGraphView.metadata.mode === "linked"
              ? `${t.canvasSavedGraphViewLinkedDescription} · ${t.canvasSavedGraphViewLiveMaterialized}`
              : t.canvasSavedGraphViewSnapshotDescription}
          </span>
          {savedGraphView.metadata.mode === "linked" &&
            onRefreshSavedGraphView !== undefined && (
              <button
                type="button"
                data-testid="kveria-canvas-saved-graphview-refresh"
                onClick={() => {
                  void onRefreshSavedGraphView();
                }}
                className="kveria-btn ml-auto px-2 py-0.5 text-[11px] font-medium"
              >
                {t.canvasSavedGraphViewRefresh}
              </button>
            )}
          {(savedGraphViewStatusCounts.missing > 0 ||
            savedGraphViewStatusCounts.stale > 0) && (
            <div
              role="alert"
              data-testid="kveria-canvas-saved-graphview-stale-summary"
              className="basis-full text-[11px] font-medium"
              style={{ color: "var(--status-warning)" }}
            >
              {[
                savedGraphViewStatusCounts.missing > 0
                  ? t.canvasSavedGraphViewMissingFormat.replace(
                      "{count}",
                      String(savedGraphViewStatusCounts.missing),
                    )
                  : null,
                savedGraphViewStatusCounts.stale > 0
                  ? t.canvasSavedGraphViewStaleFormat.replace(
                      "{count}",
                      String(savedGraphViewStatusCounts.stale),
                    )
                  : null,
              ]
                .filter((part): part is string => part !== null)
                .join(" · ")}
              {savedGraphViewStatusCounts.labels.length > 0
                ? ` — ${savedGraphViewStatusCounts.labels.join(", ")}`
                : ""}
            </div>
          )}
        </div>
      )}
      {savedGraphView.status === "unsupported" && (
        <div
          data-testid="kveria-canvas-saved-graphview-unsupported"
          role="alert"
          className="border-b px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--status-warning)",
          }}
        >
          {t.canvasSavedGraphViewUnsupported}
        </div>
      )}
      {savedLinkedView.status === "valid" && (
        <div
          data-testid="kveria-canvas-linked-view-banner"
          data-linked-view-mode={savedLinkedView.metadata.mode}
          role="status"
          className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          <span
            data-testid="kveria-canvas-linked-view-badge"
            className="rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
            style={{
              borderColor: "var(--accent-primary)",
              color: "var(--accent-primary)",
            }}
          >
            {t.canvasLinkedViewBadge}
          </span>
          <span
            data-testid="kveria-canvas-linked-view-mode"
            className="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
            style={{
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            {savedLinkedView.metadata.mode === "linked"
              ? t.canvasLinkedViewModeLinked
              : t.canvasLinkedViewModeSnapshot}
          </span>
          <span
            data-testid="kveria-canvas-linked-view-source"
            className="max-w-full truncate font-mono text-[10px]"
            title={`${savedLinkedView.metadata.binding.sourceRefId}/${savedLinkedView.metadata.binding.relativePath}`}
            style={{ color: "var(--text-muted)" }}
          >
            {t.canvasLinkedViewSourceLabel}:{" "}
            {savedLinkedView.metadata.binding.sourceRefId}/
            {savedLinkedView.metadata.binding.relativePath}
          </span>
          <span
            data-testid="kveria-canvas-linked-view-plugin"
            className="max-w-full truncate font-mono text-[10px]"
            title={`${savedLinkedView.metadata.binding.pluginId}/${savedLinkedView.metadata.binding.viewerId}`}
            style={{ color: "var(--text-muted)" }}
          >
            {t.canvasLinkedViewPluginLabel}:{" "}
            {savedLinkedView.metadata.binding.pluginId}/
            {savedLinkedView.metadata.binding.viewerId}
            {savedLinkedView.metadata.binding.pluginVersion !== undefined
              ? `@${savedLinkedView.metadata.binding.pluginVersion}`
              : ""}
          </span>
          <span
            data-testid="kveria-canvas-linked-view-description"
            style={{ color: "var(--text-muted)" }}
          >
            {savedLinkedView.metadata.mode === "linked"
              ? t.canvasLinkedViewLinkedDescription
              : t.canvasLinkedViewSnapshotDescription}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {savedLinkedView.metadata.mode === "linked" &&
              linkedView?.onRefresh !== undefined && (
                <button
                  type="button"
                  data-testid="kveria-canvas-linked-view-refresh"
                  disabled={linkedView.refreshing === true}
                  onClick={() => {
                    if (linkedView.refreshing !== true) {
                      void linkedView.onRefresh?.(savedLinkedView.metadata);
                    }
                  }}
                  className="kveria-btn px-2 py-0.5 text-[11px] font-medium"
                >
                  {linkedView.refreshing === true
                    ? t.canvasLinkedViewRefreshing
                    : t.canvasLinkedViewRefresh}
                </button>
              )}
            {linkedView?.onSaveSnapshot !== undefined && (
              <button
                type="button"
                data-testid="kveria-canvas-linked-view-save-snapshot"
                disabled={linkedView.refreshing === true}
                onClick={() => {
                  if (linkedView.refreshing !== true) {
                    void linkedView.onSaveSnapshot?.(
                      document,
                      savedLinkedView.metadata,
                    );
                  }
                }}
                className="kveria-btn px-2 py-0.5 text-[11px] font-medium"
              >
                {t.canvasLinkedViewSaveSnapshot}
              </button>
            )}
            {linkedView?.onSaveLinkedView !== undefined && (
              <button
                type="button"
                data-testid="kveria-canvas-linked-view-save-linked"
                disabled={linkedView.refreshing === true}
                onClick={() => {
                  if (linkedView.refreshing !== true) {
                    void linkedView.onSaveLinkedView?.(
                      document,
                      savedLinkedView.metadata,
                    );
                  }
                }}
                className="kveria-btn px-2 py-0.5 text-[11px] font-medium"
              >
                {t.canvasLinkedViewSaveLinkedView}
              </button>
            )}
          </div>
          {savedLinkedViewStatus !== null &&
            savedLinkedViewStatus.diagnostics.length > 0 && (
              <div
                role="alert"
                data-testid="kveria-canvas-linked-view-diagnostics"
                aria-label={t.canvasLinkedViewDiagnosticsLabel}
                className="basis-full space-y-0.5 text-[11px] font-medium"
                style={{ color: "var(--status-warning)" }}
              >
                {savedLinkedViewStatus.diagnostics.map((diagnostic) => (
                  <div
                    key={diagnostic.code}
                    data-diagnostic-code={diagnostic.code}
                  >
                    {linkedViewDiagnosticMessage(diagnostic.code, t)}
                  </div>
                ))}
              </div>
            )}
          {linkedView?.errorMessage !== undefined &&
            linkedView.errorMessage !== null &&
            linkedView.errorMessage.length > 0 && (
              <div
                role="alert"
                data-testid="kveria-canvas-linked-view-error"
                className="basis-full text-[11px] font-medium"
                style={{ color: "var(--status-danger)" }}
              >
                {linkedView.errorMessage}
              </div>
            )}
        </div>
      )}
      {savedLinkedView.status === "unsupported" && (
        <div
          data-testid="kveria-canvas-linked-view-unsupported"
          role="alert"
          className="border-b px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--status-warning)",
          }}
        >
          {t.canvasLinkedViewUnsupported}
        </div>
      )}
      {readOnly && (
        <div
          data-testid="kveria-canvas-readonly-banner"
          role="status"
          className="border-b px-3 py-1 text-[11px]"
          style={{
            backgroundColor: "var(--md-secondary-container)",
            borderColor: "var(--border-subtle)",
            color: "var(--md-on-secondary-container)",
          }}
        >
          {t.canvasReadOnlyBanner}
        </div>
      )}
      {conflict !== null && !readOnly && (
        <div
          data-testid="kveria-canvas-conflict-banner"
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-[11px]"
          style={{
            backgroundColor: "var(--md-secondary-container)",
            borderColor: "var(--border-subtle)",
            color: "var(--md-on-secondary-container)",
          }}
        >
          <div className="min-w-52 flex-1">
            <strong className="block">{t.canvasConflictTitle}</strong>
            <span>{t.canvasConflictBody}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              data-testid="kveria-canvas-conflict-reload"
              onClick={() => onReloadFromDisk?.()}
              className="kveria-btn px-2 py-1 text-[11px]"
            >
              {t.canvasConflictReload}
            </button>
            <button
              type="button"
              data-testid="kveria-canvas-conflict-overwrite"
              onClick={() => {
                void onOverwriteDisk?.();
              }}
              className="kveria-btn kveria-btn-primary px-2 py-1 text-[11px]"
            >
              {t.canvasConflictOverwrite}
            </button>
            <button
              type="button"
              data-testid="kveria-canvas-conflict-save-copy"
              onClick={() => {
                void onSaveAsCopy?.();
              }}
              className="kveria-btn px-2 py-1 text-[11px]"
            >
              {t.canvasConflictSaveCopy}
            </button>
            <button
              type="button"
              data-testid="kveria-canvas-conflict-dismiss"
              onClick={() => onDismissConflict?.()}
              className="kveria-btn px-2 py-1 text-[11px]"
            >
              {t.canvasConflictClose}
            </button>
          </div>
        </div>
      )}
      {deletedOnDisk && !readOnly && (
        <div
          data-testid="kveria-canvas-deleted-banner"
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-[11px]"
          style={{
            backgroundColor: "var(--md-secondary-container)",
            borderColor: "var(--border-subtle)",
            color: "var(--md-on-secondary-container)",
          }}
        >
          <div className="min-w-52 flex-1">
            <strong className="block">{t.canvasDeletedTitle}</strong>
            <span>{t.canvasDeletedBody}</span>
          </div>
          <button
            type="button"
            data-testid="kveria-canvas-deleted-save-back"
            onClick={() => {
              void onSaveDeletedBack?.();
            }}
            className="kveria-btn kveria-btn-primary px-2 py-1 text-[11px]"
          >
            {t.canvasDeletedSaveBack}
          </button>
        </div>
      )}
      {saveError !== null && saveError.length > 0 && (
        <div
          data-testid="kveria-canvas-save-error"
          role="alert"
          className="border-b px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
            color: "var(--status-danger)",
          }}
        >
          {saveError}
        </div>
      )}

      {canvasFeedback !== null && (
        <div
          data-testid="kveria-canvas-feedback"
          data-feedback-kind={canvasFeedback.kind}
          role={canvasFeedback.kind === "error" ? "alert" : "status"}
          className="flex flex-wrap items-start justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
            color:
              canvasFeedback.kind === "error"
                ? "var(--status-danger)"
                : "var(--status-success)",
          }}
        >
          <div className="min-w-52 flex-1">
            <span>{canvasFeedback.text}</span>
            {canvasFeedback.details !== undefined &&
              canvasFeedback.details.length > 0 && (
                <ul
                  data-testid="kveria-canvas-feedback-details"
                  className="mt-1 list-disc pl-4"
                  style={{ color: "var(--text-muted)" }}
                >
                  {canvasFeedback.details.map((detail, index) => (
                    <li key={`${index}:${detail}`}>{detail}</li>
                  ))}
                </ul>
              )}
          </div>
          <button
            type="button"
            data-testid="kveria-canvas-feedback-dismiss"
            onClick={() => setCanvasFeedback(null)}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasConflictClose}
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div
        role="toolbar"
        aria-label={t.canvasToolbarLabel}
        className="flex flex-wrap items-center gap-1.5 border-b px-2 py-1.5"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div
          role="group"
          aria-label={t.canvasToolbarLabel}
          className="flex flex-wrap items-center gap-1"
        >
          {(
            [
              ["select", "V", t.canvasToolSelect],
              ["pan", "H", t.canvasToolPan],
              ["pen", "P", t.canvasToolPen],
              ["highlighter", "Y", t.canvasToolHighlighter],
              ["shape", "S", t.canvasToolShape],
              ["eraser", "E", t.canvasToolEraser],
              ["lasso", "L", t.canvasToolLasso],
            ] as const
          ).map(([mode, shortcut, label]) => (
            <button
              key={mode}
              type="button"
              data-testid={`kveria-canvas-tool-${mode}`}
              aria-pressed={toolMode === mode}
              aria-label={`${label} (${shortcut})`}
              title={`${label} (${shortcut})`}
              onClick={() => setToolMode(mode)}
              className="kveria-pill-chip px-2 py-0.5 text-[11px] font-medium"
              data-active={toolMode === mode ? "true" : "false"}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            data-testid="kveria-canvas-clear-ink"
            disabled={readOnly || document.strokes.length === 0}
            onClick={clearInk}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasToolClear}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-pen-only"
            aria-pressed={penOnlyInk}
            aria-label={t.canvasInkPenOnlyLabel}
            title={t.canvasInkPenOnlyHint}
            onClick={() => {
              setPenOnlyInk((prev) => {
                const next = !prev;
                announce(
                  next ? t.canvasInkPenOnlyEnabled : t.canvasInkPenOnlyDisabled,
                );
                return next;
              });
            }}
            className="kveria-pill-chip px-2 py-0.5 text-[11px] font-medium"
            data-active={penOnlyInk ? "true" : "false"}
          >
            {t.canvasInkPenOnlyLabel}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-paper-toggle"
            aria-expanded={paperMenuOpen}
            aria-pressed={paperMenuOpen}
            onClick={() => setPaperMenuOpen((prev) => !prev)}
            className="kveria-pill-chip px-2 py-0.5 text-[11px] font-medium"
            data-active={paperMenuOpen ? "true" : "false"}
          >
            {t.canvasPaperToggleLabel}
          </button>
        </div>

        <div
          className="mx-1 h-4 w-px"
          style={{ backgroundColor: "var(--border-subtle)" }}
        />

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            data-testid="kveria-canvas-add-note"
            disabled={readOnly}
            onClick={() => addCanvasNode("note")}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionAddNote}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-add-vault-note"
            disabled={readOnly}
            onClick={() => addCanvasNode("vault-note")}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionAddVaultNote}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-add-file"
            disabled={readOnly}
            onClick={() => addCanvasNode("file")}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionAddFile}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-add-image"
            disabled={readOnly}
            onClick={() => addCanvasNode("image")}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionAddImage}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-add-visual-reference"
            disabled={readOnly}
            onClick={() => addCanvasNode("visual-reference")}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionAddVisual}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-add-evidence"
            disabled={readOnly}
            onClick={() => addCanvasNode("evidence")}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionAddEvidence}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-add-math"
            disabled={readOnly}
            onClick={() => addCanvasNode("math")}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasNodeMathTitle}
          </button>
          {pdfBackdropConfig !== null && (
            <span
              data-testid="kveria-canvas-pdf-backdrop-indicator"
              className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px]"
              style={{
                borderColor: "var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            >
              {t.canvasPdfBackdropPagesFormat.replace(
                "{count}",
                String(pdfBackdropConfig.pageCount),
              )}
              {onExportAnnotatedPdf !== undefined && (
                <button
                  type="button"
                  data-testid="kveria-canvas-export-annotated-pdf"
                  onClick={() => void onExportAnnotatedPdf(document)}
                  className="kveria-btn ml-1 px-1.5 py-0 text-[10px]"
                >
                  {t.canvasPdfExportAnnotatedLabel}
                </button>
              )}
            </span>
          )}
          <button
            type="button"
            data-testid="kveria-canvas-add-group"
            disabled={readOnly}
            onClick={() => addCanvasNode("group")}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionAddGroup}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-add-generator"
            disabled={readOnly}
            onClick={() => addCanvasNode("generator")}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionAddGenerator}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-add-control"
            disabled={readOnly}
            onClick={() => addCanvasNode("control")}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionAddControl}
          </button>
          {(hasActorConfiguration ||
            selectedActorConfig !== undefined ||
            selectedNode?.type === "control") && (
            <button
              type="button"
              data-testid="kveria-canvas-actor-panel-toggle"
              aria-expanded={actorPanelOpen}
              aria-label={
                actorPanelOpen
                  ? t.canvasActorPanelHide
                  : t.canvasActorPanelToggle
              }
              title={
                actorPanelOpen
                  ? t.canvasActorPanelHide
                  : t.canvasActorPanelToggle
              }
              onClick={() => setActorPanelOpen((value) => !value)}
              className="kveria-btn px-2 py-0.5 text-[11px]"
            >
              {actorPanelOpen
                ? t.canvasActorPanelHide
                : t.canvasActorPanelToggle}
            </button>
          )}
        </div>

        <div
          className="mx-1 h-4 w-px"
          style={{ backgroundColor: "var(--border-subtle)" }}
        />

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            data-testid="kveria-canvas-undo"
            aria-label={t.canvasActionUndo}
            title={
              agentUndoAvailable && !runtime.canUndo()
                ? (agentUndoLabel ?? t.canvasActionUndo)
                : t.canvasActionUndo
            }
            disabled={readOnly || (!runtime.canUndo() && !agentUndoAvailable)}
            onClick={handleUndo}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionUndo}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-redo"
            aria-label={t.canvasActionRedo}
            title={t.canvasActionRedo}
            disabled={readOnly || !runtime.canRedo()}
            onClick={handleRedo}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionRedo}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-copy"
            disabled={
              readOnly || (selectedNodeCount === 0 && selectedEdgeCount === 0)
            }
            onClick={copySelection}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionCopy}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-paste"
            disabled={readOnly || clipboardRef.current === null}
            onClick={pasteClipboard}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionPaste}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-duplicate"
            disabled={
              readOnly ||
              (selectedNodeCount === 0 &&
                selectedEdgeCount === 0 &&
                selectedStrokeIds.length === 0)
            }
            onClick={() => {
              if (
                selectedStrokeIds.length > 0 &&
                selectedNodeCount === 0 &&
                selectedEdgeCount === 0
              ) {
                const doc = runtime.getDocument();
                const selected = doc.strokes.filter((stroke) =>
                  selectedStrokeSet.has(stroke.id),
                );
                commandsForDuplicateStrokes(selected, runtime);
              } else {
                duplicateSelection();
              }
            }}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionDuplicate}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-delete"
            disabled={
              readOnly ||
              (selectedNodeCount === 0 &&
                selectedEdgeCount === 0 &&
                selectedStrokeIds.length === 0)
            }
            onClick={deleteSelection}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionDelete}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-front"
            disabled={readOnly || selectedNodeCount === 0}
            onClick={bringSelectionToFront}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionFront}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-back"
            disabled={readOnly || selectedNodeCount === 0}
            onClick={sendSelectionToBack}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionBack}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-group-selection"
            disabled={readOnly || selectedNodeCount === 0}
            onClick={groupSelection}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionGroupSelection}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-ask-agent-selection"
            onClick={handleAskAgent}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionAskAgent}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-save"
            disabled={readOnly || saving}
            onClick={handleSave}
            className="kveria-btn kveria-btn-primary px-2 py-0.5 text-[11px] font-semibold"
          >
            {saving ? "…" : t.canvasActionSave}
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-import"
            onClick={() => importInputRef.current?.click()}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionImport}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".canvas,application/json"
            data-testid="kveria-canvas-import-input"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file !== undefined) {
                void handleImportFile(file);
              }
            }}
          />
          <button
            type="button"
            data-testid="kveria-canvas-export"
            onClick={() => {
              setCanvasFeedback(null);
              setExportDialogOpen(true);
            }}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.canvasActionExport}
          </button>
        </div>

        <div
          className="mx-1 h-4 w-px"
          style={{ backgroundColor: "var(--border-subtle)" }}
        />

        <div
          className="flex items-center gap-1"
          role="group"
          aria-label={t.canvasToolbarLabel}
        >
          <button
            type="button"
            data-testid="kveria-canvas-zoom-out"
            aria-label={t.canvasActionZoomOut}
            title={t.canvasActionZoomOut}
            onClick={() => zoomBy(1 / 1.2)}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            −
          </button>
          <span
            data-testid="kveria-canvas-zoom-indicator"
            aria-live="polite"
            className="min-w-12 text-center text-[11px] tabular-nums"
            style={{ color: "var(--text-muted)" }}
          >
            {Math.round(viewportValue.zoom * 100)}%
          </span>
          <button
            type="button"
            data-testid="kveria-canvas-zoom-in"
            aria-label={t.canvasActionZoomIn}
            title={t.canvasActionZoomIn}
            onClick={() => zoomBy(1.2)}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            +
          </button>
          <button
            type="button"
            data-testid="kveria-canvas-fit-view"
            aria-label={t.canvasActionFitView}
            title={t.canvasActionFitView}
            onClick={fitView}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            ⤢
          </button>
        </div>
      </div>

      {/* Edge editor + selection summary */}
      {(selectedEdge !== undefined || selectedStrokeIds.length > 0) && (
        <div
          data-testid="kveria-canvas-selection-bar"
          className="flex flex-wrap items-center gap-2 border-b px-2 py-1 text-[11px]"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {selectedEdge !== undefined && (
            <>
              <label className="inline-flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasEdgeLabel}
                </span>
                <input
                  type="text"
                  data-testid="kveria-canvas-edge-label-input"
                  aria-label={t.canvasEdgeLabel}
                  defaultValue={selectedEdge.label ?? ""}
                  key={`${selectedEdge.id}:${selectedEdge.label ?? ""}`}
                  disabled={readOnly}
                  onBlur={(event) => {
                    const next = event.target.value.trim();
                    if (next !== (selectedEdge.label ?? "")) {
                      handleEdgePatch(selectedEdge.id, {
                        label: next.length > 0 ? next : null,
                      });
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.currentTarget.blur();
                    }
                  }}
                  className="min-h-6 w-32 rounded border px-1.5 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasEdgeType}
                </span>
                <select
                  data-testid="kveria-canvas-edge-type-select"
                  aria-label={t.canvasEdgeType}
                  value={
                    [
                      "default",
                      "straight",
                      "step",
                      "smoothstep",
                      "bezier",
                    ].includes(selectedEdge.type)
                      ? selectedEdge.type
                      : "default"
                  }
                  disabled={readOnly}
                  onChange={(event) =>
                    handleEdgePatch(selectedEdge.id, {
                      type: event.target.value,
                    })
                  }
                  className="min-h-6 rounded border px-1 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  <option value="default">{t.canvasEdgeTypeDefault}</option>
                  <option value="straight">{t.canvasEdgeTypeStraight}</option>
                  <option value="step">{t.canvasEdgeTypeStep}</option>
                  <option value="smoothstep">
                    {t.canvasEdgeTypeSmoothstep}
                  </option>
                  <option value="bezier">{t.canvasEdgeTypeBezier}</option>
                </select>
              </label>
            </>
          )}
          {selectedStrokeIds.length > 0 && (
            <div
              data-testid="kveria-canvas-ink-selection"
              className="flex flex-wrap items-center gap-1.5"
            >
              <span data-testid="kveria-canvas-ink-selection-count">
                {t.canvasInkSelectedFormat.replace(
                  "{count}",
                  String(selectedStrokeIds.length),
                )}
              </span>
              <span style={{ color: "var(--text-muted)" }}>
                {t.canvasInkSelectionHint}
              </span>
              {(["left", "right", "up", "down"] as const).map((direction) => (
                <button
                  key={direction}
                  type="button"
                  data-testid={`kveria-canvas-ink-nudge-${direction}`}
                  disabled={readOnly}
                  onClick={() => {
                    const step = 8;
                    nudgeSelection(
                      direction === "left"
                        ? -step
                        : direction === "right"
                          ? step
                          : 0,
                      direction === "up"
                        ? -step
                        : direction === "down"
                          ? step
                          : 0,
                    );
                  }}
                  className="kveria-btn px-1.5 py-0.5 text-[10px]"
                >
                  {direction === "left"
                    ? "←"
                    : direction === "right"
                      ? "→"
                      : direction === "up"
                        ? "↑"
                        : "↓"}
                </button>
              ))}
              <button
                type="button"
                data-testid="kveria-canvas-ink-move-layer"
                disabled={readOnly}
                onClick={moveSelectedInkToActiveLayer}
                className="kveria-btn px-2 py-0.5 text-[10px]"
              >
                {t.canvasActionMoveInkLayer}
              </button>
              <label className="flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasInkRecolorLabel}
                </span>
                <input
                  type="color"
                  data-testid="kveria-canvas-ink-recolor-input"
                  aria-label={t.canvasInkRecolorLabel}
                  disabled={readOnly}
                  defaultValue="#2563eb"
                  onChange={(event) => {
                    const normalized = normalizeBrushHexColor(
                      event.target.value,
                    );
                    if (normalized !== null) {
                      runtime.execute(
                        {
                          type: "ink/style",
                          ids: selectedStrokeIds,
                          patch: { color: normalized },
                        },
                        "Recolor Ink",
                      );
                    }
                  }}
                  className="h-5 w-6 cursor-pointer rounded border p-0"
                  style={{
                    borderColor: "var(--border-subtle)",
                    backgroundColor: "transparent",
                  }}
                />
              </label>
              <label className="flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasInkRestyleWidthLabel}
                </span>
                <input
                  type="range"
                  data-testid="kveria-canvas-ink-restyle-width"
                  aria-label={t.canvasInkRestyleWidthLabel}
                  min={1}
                  max={32}
                  step={1}
                  disabled={readOnly}
                  defaultValue={4}
                  onChange={(event) =>
                    runtime.execute(
                      {
                        type: "ink/style",
                        ids: selectedStrokeIds,
                        patch: { width: Number(event.target.value) },
                      },
                      "Restyle Ink width",
                    )
                  }
                  className="h-4 w-14 cursor-pointer accent-current"
                />
              </label>
              <label className="flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasInkRestyleOpacityLabel}
                </span>
                <input
                  type="range"
                  data-testid="kveria-canvas-ink-restyle-opacity"
                  aria-label={t.canvasInkRestyleOpacityLabel}
                  min={0.1}
                  max={1}
                  step={0.05}
                  disabled={readOnly}
                  defaultValue={1}
                  onChange={(event) =>
                    runtime.execute(
                      {
                        type: "ink/style",
                        ids: selectedStrokeIds,
                        patch: { opacity: Number(event.target.value) },
                      },
                      "Restyle Ink opacity",
                    )
                  }
                  className="h-4 w-14 cursor-pointer accent-current"
                />
              </label>
              {(
                [
                  ["rotate-ccw", t.canvasInkRotateCcwLabel, 1, -Math.PI / 12],
                  ["rotate-cw", t.canvasInkRotateCwLabel, 1, Math.PI / 12],
                  ["scale-down", t.canvasInkScaleDownLabel, 0.9, 0],
                  ["scale-up", t.canvasInkScaleUpLabel, 1.1, 0],
                ] as const
              ).map(([id, label, scale, rot]) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`kveria-canvas-ink-${id}`}
                  disabled={readOnly}
                  onClick={() => {
                    const selected = runtime.getSelectedStrokes();
                    const bounds = computeCombinedStrokesBounds(selected);
                    if (bounds === null) {
                      return;
                    }
                    runtime.execute(
                      {
                        type: "ink/transform",
                        ids: selected.map((s) => s.id),
                        transform: {
                          originX: (bounds.minX + bounds.maxX) / 2,
                          originY: (bounds.minY + bounds.maxY) / 2,
                          scaleX: scale,
                          scaleY: scale,
                          rotationRad: rot,
                        },
                      },
                      "Transform Ink",
                    );
                  }}
                  className="kveria-btn px-1.5 py-0.5 text-[10px]"
                >
                  {label}
                </button>
              ))}
              <div className="relative inline-flex items-center gap-1">
                <button
                  type="button"
                  data-testid="kveria-canvas-ink-link-btn"
                  disabled={readOnly}
                  aria-expanded={inkLinkOpen}
                  onClick={() => setInkLinkOpen((prev) => !prev)}
                  className="kveria-btn px-2 py-0.5 text-[10px]"
                >
                  {t.canvasInkLinkLabel}
                </button>
                {(() => {
                  const firstLinked = runtime
                    .getSelectedStrokes()
                    .find((s) => readCanvasInkLink(s.extensions) !== null);
                  if (
                    firstLinked === undefined ||
                    onOpenInkLink === undefined
                  ) {
                    return null;
                  }
                  const entry = extractCanvasInkBacklinks(document).find(
                    (item) => item.strokeIds.includes(firstLinked.id),
                  );
                  if (entry === undefined) {
                    return null;
                  }
                  return (
                    <button
                      type="button"
                      data-testid="kveria-canvas-ink-open-link"
                      onClick={() => onOpenInkLink(entry)}
                      className="kveria-btn px-2 py-0.5 text-[10px]"
                    >
                      {t.canvasInkOpenLinkLabel}
                    </button>
                  );
                })()}
                {inkLinkOpen && (
                  <div
                    data-testid="kveria-canvas-ink-link-popover"
                    className="absolute left-0 top-full z-40 mt-1 flex w-64 flex-col gap-1.5 rounded border p-2 text-[10px] shadow-md"
                    style={{
                      backgroundColor: "var(--surface-elevated)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  >
                    <label className="flex items-center justify-between gap-2">
                      <span>{t.canvasInkLinkKindLabel}</span>
                      <select
                        data-testid="kveria-canvas-ink-link-kind"
                        value={inkLinkKind}
                        onChange={(event) =>
                          setInkLinkKind(
                            event.target.value as CanvasInkLinkKind,
                          )
                        }
                        className="rounded border px-1 py-0.5 text-[10px]"
                        style={{
                          borderColor: "var(--border-subtle)",
                          backgroundColor: "var(--surface-canvas)",
                          color: "var(--text-primary)",
                        }}
                      >
                        <option value="vault-note">Vault note</option>
                        <option value="k5-citation">K-5 citation</option>
                        <option value="kvcs-node">KVCS node</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span>{t.canvasInkLinkPathLabel}</span>
                      <input
                        type="text"
                        data-testid="kveria-canvas-ink-link-path"
                        value={inkLinkPath}
                        placeholder="notes/topic.md"
                        onChange={(event) => setInkLinkPath(event.target.value)}
                        onKeyDown={(event) => event.stopPropagation()}
                        className="rounded border px-1.5 py-0.5 text-[10px]"
                        style={{
                          borderColor: "var(--border-subtle)",
                          backgroundColor: "var(--surface-canvas)",
                          color: "var(--text-primary)",
                        }}
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span>{t.canvasInkLinkKvcsIdLabel}</span>
                      <input
                        type="text"
                        data-testid="kveria-canvas-ink-link-kvcs-id"
                        value={inkLinkKvcsId}
                        placeholder="kvcs-claim-1"
                        onChange={(event) =>
                          setInkLinkKvcsId(event.target.value)
                        }
                        onKeyDown={(event) => event.stopPropagation()}
                        className="rounded border px-1.5 py-0.5 text-[10px]"
                        style={{
                          borderColor: "var(--border-subtle)",
                          backgroundColor: "var(--surface-canvas)",
                          color: "var(--text-primary)",
                        }}
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span>{t.canvasInkLinkCitationLabel}</span>
                      <input
                        type="text"
                        data-testid="kveria-canvas-ink-link-citation"
                        value={inkLinkCitation}
                        onChange={(event) =>
                          setInkLinkCitation(event.target.value)
                        }
                        onKeyDown={(event) => event.stopPropagation()}
                        className="rounded border px-1.5 py-0.5 text-[10px]"
                        style={{
                          borderColor: "var(--border-subtle)",
                          backgroundColor: "var(--surface-canvas)",
                          color: "var(--text-primary)",
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      data-testid="kveria-canvas-ink-link-apply"
                      onClick={() => {
                        const cleanPath = inkLinkPath.trim();
                        const cleanKvcs = inkLinkKvcsId.trim();
                        try {
                          const cmd = buildInkRegionLinkCommand(document, {
                            strokeIds: selectedStrokeIds,
                            kind: inkLinkKind,
                            ...(cleanPath.length > 0
                              ? {
                                  resource: {
                                    sourceRefId:
                                      defaultReference?.sourceRefId ??
                                      "ink-link-ref",
                                    path: cleanPath,
                                  },
                                }
                              : {}),
                            ...(cleanKvcs.length > 0
                              ? { kvcsNodeId: cleanKvcs }
                              : {}),
                            ...(inkLinkCitation.trim().length > 0
                              ? { citation: inkLinkCitation.trim() }
                              : {}),
                          });
                          runtime.execute(cmd, "Link Ink Region");
                          setInkLinkOpen(false);
                          announce("Ink linked");
                        } catch (error: unknown) {
                          announce(
                            error instanceof Error
                              ? error.message
                              : "Invalid Ink link",
                          );
                        }
                      }}
                      className="kveria-btn px-2 py-0.5 text-[10px]"
                    >
                      {t.canvasInkLinkApplyLabel}
                    </button>
                  </div>
                )}
              </div>
              <button
                type="button"
                data-testid="kveria-canvas-ink-delete"
                disabled={readOnly}
                onClick={deleteSelectedInk}
                className="kveria-btn px-2 py-0.5 text-[10px]"
              >
                {t.canvasActionDeleteInk}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Layers panel */}
      {paperMenuOpen && (
        <div
          role="group"
          aria-label={t.canvasPaperToggleLabel}
          data-testid="kveria-canvas-paper-bar"
          className="flex flex-wrap items-center gap-2 border-b px-2 py-1 text-[11px]"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <label className="flex items-center gap-1">
            <span style={{ color: "var(--text-muted)" }}>
              {t.canvasPaperTemplateLabel}
            </span>
            <select
              data-testid="kveria-canvas-paper-template"
              disabled={readOnly}
              value={paperConfig.template}
              onChange={(event) =>
                updatePaperConfig({
                  template: event.target.value as CanvasPaperTemplate,
                })
              }
              className="min-h-6 rounded border px-1 py-0.5 text-[11px]"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              {CANVAS_PAPER_TEMPLATES.map((template) => (
                <option key={template} value={template}>
                  {paperTemplateTranslation(template, t)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span style={{ color: "var(--text-muted)" }}>
              {t.canvasPaperLayoutLabel}
            </span>
            <select
              data-testid="kveria-canvas-paper-layout"
              disabled={readOnly}
              value={paperConfig.layout}
              onChange={(event) =>
                updatePaperConfig({
                  layout: event.target.value as CanvasPageLayoutMode,
                })
              }
              className="min-h-6 rounded border px-1 py-0.5 text-[11px]"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              {CANVAS_PAGE_LAYOUT_MODES.map((layout) => (
                <option key={layout} value={layout}>
                  {paperLayoutTranslation(layout, t)}
                </option>
              ))}
            </select>
          </label>
          {paperConfig.layout !== "infinite" && (
            <>
              <span
                data-testid="kveria-canvas-paper-page-count"
                className="tabular-nums"
                style={{ color: "var(--text-muted)" }}
              >
                {t.canvasPaperPagesFormat.replace(
                  "{count}",
                  String(paperConfig.pageCount),
                )}
              </span>
              <button
                type="button"
                data-testid="kveria-canvas-paper-add-page"
                disabled={readOnly || paperConfig.pageCount >= MAX_CANVAS_PAGES}
                onClick={() =>
                  updatePaperConfig({ pageCount: paperConfig.pageCount + 1 })
                }
                className="kveria-btn px-2 py-0.5 text-[10px]"
              >
                {t.canvasPaperAddPageLabel}
              </button>
            </>
          )}
        </div>
      )}
      <div
        role="group"
        aria-label={t.canvasLayersLabel}
        data-testid="kveria-canvas-layers-panel"
        className="flex flex-wrap items-center gap-2 border-b px-2 py-1 text-[11px]"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <span className="font-semibold" style={{ color: "var(--text-muted)" }}>
          {t.canvasLayersLabel}
        </span>
        {sortedLayers.map((layer) => {
          const layerLabel =
            layer.id === CANVAS_DEFAULT_LAYER_IDS.background
              ? t.canvasLayerBackground
              : layer.id === CANVAS_DEFAULT_LAYER_IDS.default
                ? t.canvasLayerDefault
                : layer.id === CANVAS_DEFAULT_LAYER_IDS.foreground
                  ? t.canvasLayerForeground
                  : layer.name;
          const active = layer.id === activeLayerId;
          return (
            <div
              key={layer.id}
              data-testid={`kveria-canvas-layer-${layer.id}`}
              className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5"
              style={{
                borderColor: active
                  ? "var(--accent-primary)"
                  : "var(--border-subtle)",
                backgroundColor: "var(--surface-elevated)",
              }}
            >
              <button
                type="button"
                data-testid={`kveria-canvas-layer-active-${layer.id}`}
                aria-pressed={active}
                aria-label={`${t.canvasLayerActive}: ${layerLabel}`}
                title={t.canvasLayerActive}
                onClick={() => {
                  runtime.setActiveLayerId(layer.id);
                  setUiTick((value) => value + 1);
                }}
                className="kveria-pill-chip px-1 text-[10px] font-medium"
                data-active={active ? "true" : "false"}
              >
                {layerLabel}
              </button>
              <label className="inline-flex items-center gap-0.5">
                <input
                  type="checkbox"
                  data-testid={`kveria-canvas-layer-visible-${layer.id}`}
                  aria-label={`${t.canvasLayerVisible}: ${layerLabel}`}
                  checked={layer.visible}
                  disabled={readOnly}
                  onChange={(event) =>
                    handleLayerPatch(layer.id, {
                      visible: event.target.checked,
                    })
                  }
                />
                <span className="sr-only">{layerLabel}</span>
              </label>
              <label className="inline-flex items-center gap-0.5">
                <input
                  type="checkbox"
                  data-testid={`kveria-canvas-layer-locked-${layer.id}`}
                  aria-label={`${t.canvasLayerLocked}: ${layerLabel}`}
                  checked={layer.locked}
                  disabled={readOnly}
                  onChange={(event) =>
                    handleLayerPatch(layer.id, {
                      locked: event.target.checked,
                    })
                  }
                />
                <span className="sr-only">{layerLabel}</span>
              </label>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                data-testid={`kveria-canvas-layer-opacity-${layer.id}`}
                aria-label={`${t.canvasLayerOpacity}: ${layerLabel}`}
                value={Math.round(layer.opacity * 100)}
                disabled={readOnly}
                onChange={(event) =>
                  handleLayerPatch(layer.id, {
                    opacity: Number(event.target.value) / 100,
                  })
                }
                className="h-3 w-16"
              />
            </div>
          );
        })}
        <span
          data-testid="kveria-canvas-stats"
          className="ml-auto"
          style={{ color: "var(--text-muted)" }}
        >
          {t.canvasStatsFormat
            .replace("{nodes}", String(document.nodes.length))
            .replace("{edges}", String(document.edges.length))
            .replace("{strokes}", String(document.strokes.length))}
        </span>
        {dirty && (
          <span
            data-testid="kveria-canvas-dirty-badge"
            aria-label="Unsaved changes"
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: "var(--accent-primary)" }}
          />
        )}
      </div>

      {/* Motion timeline dock */}
      <section
        data-testid="kveria-canvas-timeline-dock"
        aria-label={t.canvasTimelineDockLabel}
        className="flex flex-col gap-1 border-b px-2 py-1.5 text-[11px]"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className="font-semibold"
            style={{ color: "var(--text-muted)" }}
          >
            {t.canvasTimelineDockLabel}
          </span>
          {timeline === undefined ? (
            <button
              type="button"
              data-testid="kveria-canvas-timeline-init"
              disabled={readOnly}
              onClick={handleInitTimeline}
              className="kveria-btn kveria-btn-primary px-2 py-0.5 text-[11px] font-semibold"
            >
              {t.canvasTimelineInitialize}
            </button>
          ) : (
            <>
              <button
                type="button"
                data-testid="kveria-canvas-timeline-play"
                aria-label={timelinePlayLabel}
                title={timelinePlayLabel}
                disabled={timeline.durationMs <= 0}
                onClick={handleToggleMotionPlay}
                className="kveria-btn px-2 py-0.5 text-[11px]"
              >
                <span aria-hidden="true">{timelinePlayGlyph} </span>
                {timelinePlayLabel}
              </button>
              <button
                type="button"
                data-testid="kveria-canvas-timeline-step-back"
                aria-label={t.canvasTimelineStepBack}
                title={t.canvasTimelineStepBack}
                onClick={() => handleStepMotionFrame(-1)}
                className="kveria-btn px-1.5 py-0.5 text-[11px]"
              >
                <span aria-hidden="true">◀</span>
              </button>
              <button
                type="button"
                data-testid="kveria-canvas-timeline-step-forward"
                aria-label={t.canvasTimelineStepForward}
                title={t.canvasTimelineStepForward}
                onClick={() => handleStepMotionFrame(1)}
                className="kveria-btn px-1.5 py-0.5 text-[11px]"
              >
                <span aria-hidden="true">▶</span>
              </button>
              <input
                type="range"
                data-testid="kveria-canvas-timeline-scrub"
                aria-label={t.canvasTimelineScrub}
                aria-valuetext={timelineTimeText}
                min={0}
                max={timeline.durationMs}
                step={1}
                value={scrubberValue}
                onChange={(event) =>
                  handleSeekMotion(Number(event.target.value))
                }
                className="h-3 w-40"
              />
              <span
                data-testid="kveria-canvas-timeline-time"
                data-time-ms={String(Math.round(playerState.timeMs))}
                data-frame={String(playerState.frame)}
                className="min-w-28 tabular-nums"
                style={{ color: "var(--text-primary)" }}
              >
                {timelineTimeText}
              </span>
              <label className="inline-flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasTimelineFps}
                </span>
                <input
                  type="number"
                  data-testid="kveria-canvas-timeline-fps"
                  aria-label={t.canvasTimelineFps}
                  key={`timeline-fps-${timeline.fps}`}
                  defaultValue={timeline.fps}
                  min={CANVAS_MOTION_LIMITS.minFps}
                  max={CANVAS_MOTION_LIMITS.maxFps}
                  step={1}
                  disabled={readOnly}
                  onBlur={(event) => {
                    if (
                      !commitTimelineSettings({
                        fps: Number(event.currentTarget.value),
                      })
                    ) {
                      event.currentTarget.value = String(timeline.fps);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.currentTarget.blur();
                    }
                  }}
                  className="min-h-6 w-14 rounded border px-1 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasTimelineDuration}
                </span>
                <input
                  type="number"
                  data-testid="kveria-canvas-timeline-duration"
                  aria-label={t.canvasTimelineDuration}
                  key={`timeline-duration-${timeline.durationMs}`}
                  defaultValue={timeline.durationMs}
                  min={CANVAS_MOTION_LIMITS.minDurationMs}
                  max={CANVAS_MOTION_LIMITS.maxDurationMs}
                  step={1}
                  disabled={readOnly}
                  onBlur={(event) => {
                    if (
                      !commitTimelineSettings({
                        durationMs: Number(event.currentTarget.value),
                      })
                    ) {
                      event.currentTarget.value = String(timeline.durationMs);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.currentTarget.blur();
                    }
                  }}
                  className="min-h-6 w-20 rounded border px-1 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  data-testid="kveria-canvas-timeline-loop"
                  aria-label={t.canvasTimelineLoop}
                  checked={timeline.loop === true}
                  disabled={readOnly}
                  onChange={(event) =>
                    commitTimelineSettings({ loop: event.target.checked })
                  }
                />
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasTimelineLoop}
                </span>
              </label>
              <label className="inline-flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasTimelineSpeed}
                </span>
                <select
                  data-testid="kveria-canvas-timeline-speed"
                  aria-label={t.canvasTimelineSpeed}
                  value={String(playerState.speed)}
                  onChange={(event) => {
                    motionPlayer.setSpeed(Number(event.target.value));
                    setPlayerState(motionPlayer.getState());
                  }}
                  className="min-h-6 rounded border px-1 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  {[0.25, 0.5, 1, 2, 4].map((speed) => (
                    <option key={speed} value={String(speed)}>
                      {speed}×
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>
        {timeline !== undefined && (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className="font-semibold"
                style={{ color: "var(--text-muted)" }}
              >
                {t.canvasTimelineTargetLabel}
              </span>
              <label className="inline-flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasTimelineTargetKindLabel}
                </span>
                <select
                  data-testid="kveria-canvas-timeline-target-kind"
                  aria-label={t.canvasTimelineTargetKindLabel}
                  value={timelineTargetKind}
                  onChange={(event) =>
                    handleSelectTimelineTargetKind(
                      event.target.value as CanvasMotionTargetKind,
                    )
                  }
                  className="min-h-6 rounded border px-1 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  {(
                    [
                      "node",
                      "edge",
                      "stroke",
                      "layer",
                      "camera",
                    ] as const satisfies readonly CanvasMotionTargetKind[]
                  ).map((kind) => (
                    <option key={kind} value={kind}>
                      {canvasMotionTargetKindLabel(kind, t)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  data-testid="kveria-canvas-timeline-camera"
                  aria-label={t.canvasTimelineTargetCamera}
                  checked={timelineTargetKind === "camera"}
                  onChange={(event) => {
                    if (event.target.checked) {
                      handleSelectTimelineTargetKind("camera");
                    } else {
                      handleSelectTimelineTargetKind("node");
                    }
                  }}
                />
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasTimelineTargetCamera}
                </span>
              </label>
              {timelineTargetKind !== "camera" && (
                <label className="inline-flex items-center gap-1">
                  <span style={{ color: "var(--text-muted)" }}>
                    {t.canvasTimelineTargetIdLabel}
                  </span>
                  <select
                    data-testid="kveria-canvas-timeline-target-id"
                    aria-label={t.canvasTimelineTargetIdLabel}
                    value={effectiveTargetId}
                    disabled={timelineTargetOptions.length === 0}
                    onChange={(event) =>
                      setTimelineTargetId(event.target.value)
                    }
                    className="min-h-6 max-w-48 rounded border px-1 py-0.5 text-[11px]"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  >
                    {timelineTargetOptions.length === 0 ? (
                      <option value="">—</option>
                    ) : (
                      timelineTargetOptions.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))
                    )}
                  </select>
                </label>
              )}
              <label className="inline-flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasTimelinePropertyLabel}
                </span>
                <select
                  data-testid="kveria-canvas-timeline-property"
                  aria-label={t.canvasTimelinePropertyLabel}
                  value={effectiveProperty}
                  onChange={(event) =>
                    setTimelineProperty(
                      event.target.value as CanvasMotionProperty,
                    )
                  }
                  className="min-h-6 rounded border px-1 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  {motionPropertyOptions.map((property) => (
                    <option key={property} value={property}>
                      {canvasMotionPropertyLabel(property, t)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="inline-flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasTimelineValueLabel}
                </span>
                {timelineValueIsBoolean ? (
                  <select
                    data-testid="kveria-canvas-timeline-value"
                    aria-label={t.canvasTimelineValueLabel}
                    value={
                      timelineValueDraft === "true" ||
                      timelineValueDraft === "1"
                        ? "true"
                        : "false"
                    }
                    disabled={readOnly}
                    onChange={(event) =>
                      setTimelineValueDraft(event.target.value)
                    }
                    className="min-h-6 rounded border px-1 py-0.5 text-[11px]"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  >
                    <option value="true">true</option>
                    <option value="false">false</option>
                  </select>
                ) : (
                  <input
                    type={timelineValueIsColor ? "text" : "number"}
                    step={timelineValueIsColor ? undefined : "any"}
                    data-testid="kveria-canvas-timeline-value"
                    aria-label={t.canvasTimelineValueLabel}
                    value={timelineValueDraft}
                    disabled={readOnly}
                    onChange={(event) =>
                      setTimelineValueDraft(event.target.value)
                    }
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        handleAddMotionKeyframe();
                      }
                    }}
                    className="min-h-6 w-24 rounded border px-1 py-0.5 text-[11px]"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  />
                )}
              </label>
              <label className="inline-flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasTimelineEasingLabel}
                </span>
                <select
                  data-testid="kveria-canvas-timeline-easing"
                  aria-label={t.canvasTimelineEasingLabel}
                  value={timelineEasingType}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (isCanvasMotionEasingType(value)) {
                      setTimelineEasingType(value);
                    }
                  }}
                  className="min-h-6 rounded border px-1 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  {(
                    [
                      "linear",
                      "easeIn",
                      "easeOut",
                      "easeInOut",
                      "hold",
                      "cubicBezier",
                    ] as const satisfies readonly CanvasMotionEasingType[]
                  ).map((easing) => (
                    <option key={easing} value={easing}>
                      {canvasMotionEasingLabel(easing, t)}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                data-testid="kveria-canvas-timeline-keyframe-add"
                disabled={readOnly}
                onClick={handleAddMotionKeyframe}
                className="kveria-btn kveria-btn-primary px-2 py-0.5 text-[11px] font-semibold"
              >
                {t.canvasTimelineKeyframeAdd}
              </button>
            </div>
            {timelineError !== null && (
              <div
                data-testid="kveria-canvas-timeline-error"
                role="alert"
                className="text-[11px]"
                style={{ color: "var(--status-danger)" }}
              >
                {timelineError}
              </div>
            )}
            <div
              data-testid="kveria-canvas-timeline-tracks"
              role="list"
              aria-label={t.canvasTimelineTracksLabel}
              className="flex max-h-24 flex-wrap items-start gap-1 overflow-y-auto"
            >
              {timeline.tracks.length === 0 ? (
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasTimelineNoTracks}
                </span>
              ) : (
                timeline.tracks.map((track) => {
                  const trackLabel = `${canvasMotionTargetKindLabel(
                    track.target.kind,
                    t,
                  )} ${track.target.id ?? "camera"} · ${canvasMotionPropertyLabel(
                    track.property,
                    t,
                  )}`;
                  return (
                    <div
                      key={track.id}
                      role="listitem"
                      data-track-id={track.id}
                      data-track-kind={track.target.kind}
                      data-target-id={track.target.id ?? ""}
                      data-track-property={track.property}
                      className="inline-flex flex-wrap items-center gap-1 rounded border px-1.5 py-0.5"
                      style={{
                        borderColor: "var(--border-subtle)",
                        backgroundColor: "var(--surface-elevated)",
                      }}
                    >
                      <span className="font-medium">{trackLabel}</span>
                      <button
                        type="button"
                        data-testid="kveria-canvas-timeline-track-delete"
                        data-track-id={track.id}
                        aria-label={`${t.canvasTimelineDeleteTrack}: ${trackLabel}`}
                        title={t.canvasTimelineDeleteTrack}
                        disabled={readOnly}
                        onClick={() => handleDeleteMotionTrack(track.id)}
                        className="kveria-btn px-1 py-0 text-[10px]"
                      >
                        ×
                      </button>
                      <div className="flex flex-wrap items-center gap-1">
                        {track.keyframes.map((keyframe) => (
                          <span
                            key={keyframe.id}
                            data-keyframe-id={keyframe.id}
                            data-keyframe-time={String(keyframe.timeMs)}
                            data-keyframe-value={formatCanvasMotionValueForInput(
                              keyframe.value,
                            )}
                            className="inline-flex items-center gap-0.5 rounded border px-1"
                            style={{
                              borderColor: "var(--border-subtle)",
                            }}
                          >
                            <button
                              type="button"
                              data-testid="kveria-canvas-timeline-keyframe-seek"
                              data-keyframe-id={keyframe.id}
                              aria-label={`${t.canvasTimelineSeekKeyframe}: ${formatCanvasTimelineSeconds(keyframe.timeMs)}`}
                              title={t.canvasTimelineSeekKeyframe}
                              onClick={() =>
                                handleSelectMotionKeyframe(track, keyframe)
                              }
                              className="bg-transparent px-0.5 text-[10px] tabular-nums underline-offset-2 hover:underline"
                              style={{ color: "var(--text-primary)" }}
                            >
                              {formatCanvasTimelineSeconds(keyframe.timeMs)} ·{" "}
                              {formatCanvasMotionValueForInput(keyframe.value)}
                            </button>
                            <button
                              type="button"
                              data-testid="kveria-canvas-timeline-keyframe-delete"
                              data-track-id={track.id}
                              data-keyframe-id={keyframe.id}
                              aria-label={`${t.canvasTimelineDeleteKeyframe}: ${formatCanvasTimelineSeconds(keyframe.timeMs)}`}
                              title={t.canvasTimelineDeleteKeyframe}
                              disabled={readOnly}
                              onClick={() =>
                                handleDeleteMotionKeyframe(
                                  track.id,
                                  keyframe.id,
                                )
                              }
                              className="kveria-btn px-1 py-0 text-[10px]"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </section>

      {/* Generator node inspector */}
      {selectedGeneratorNode !== undefined &&
        selectedGeneratorData !== undefined && (
          <section
            data-testid="kveria-canvas-generator-inspector"
            aria-label={t.canvasGeneratorInspectorLabel}
            className="flex flex-col gap-1 border-b px-2 py-1.5 text-[11px]"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className="font-semibold"
                style={{ color: "var(--text-muted)" }}
              >
                {t.canvasGeneratorInspectorLabel}
              </span>
              <span
                data-testid="kveria-canvas-generator-title"
                className="font-medium"
              >
                {selectedGeneratorTitle}
              </span>
              <span
                data-testid="kveria-canvas-generator-engine"
                className="rounded border px-1 py-0.5 text-[10px]"
                style={{
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-muted)",
                }}
              >
                {t.canvasGeneratorEngineLabel}:{" "}
                {selectedGeneratorEngine === "plugin"
                  ? t.canvasGeneratorEnginePluginLabel
                  : selectedGeneratorData.engine}
              </span>
              <label className="inline-flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasGeneratorModeLabel}
                </span>
                <select
                  data-testid="kveria-canvas-generator-mode"
                  aria-label={t.canvasGeneratorModeLabel}
                  value={selectedGeneratorMode}
                  disabled={readOnly}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === "live" || value === "bake") {
                      updateGeneratorNodeData(
                        selectedGeneratorNode.id,
                        { mode: value },
                        "Update generator mode",
                      );
                    }
                  }}
                  className="min-h-6 rounded border px-1 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  <option value="live">{t.canvasGeneratorModeLive}</option>
                  <option value="bake">{t.canvasGeneratorModeBake}</option>
                </select>
              </label>
              <label className="inline-flex items-center gap-1">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasGeneratorSeedLabel}
                </span>
                <input
                  type="number"
                  data-testid="kveria-canvas-generator-seed"
                  aria-label={t.canvasGeneratorSeedLabel}
                  min={0}
                  step={1}
                  value={generatorSeedDraft}
                  disabled={readOnly}
                  onChange={(event) =>
                    setGeneratorSeedDraft(event.target.value)
                  }
                  onBlur={() => {
                    commitGeneratorSeed();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.currentTarget.blur();
                    }
                    if (event.key !== "Escape") {
                      event.stopPropagation();
                    }
                  }}
                  className="min-h-6 w-20 rounded border px-1 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                />
              </label>
              <button
                type="button"
                data-testid="kveria-canvas-generator-bake"
                disabled={readOnly}
                onClick={handleBakeGenerator}
                className="kveria-btn kveria-btn-primary px-2 py-0.5 text-[11px] font-semibold"
              >
                {t.canvasGeneratorBake}
              </button>
              <button
                type="button"
                data-testid="kveria-canvas-generator-clear"
                disabled={readOnly}
                onClick={handleClearGenerator}
                className="kveria-btn px-2 py-0.5 text-[11px]"
              >
                {t.canvasGeneratorClear}
              </button>
            </div>
            {selectedGeneratorEngine === "dsl" ? (
              <label className="flex flex-col gap-0.5">
                <span style={{ color: "var(--text-muted)" }}>
                  {t.canvasGeneratorProgramLabel}
                </span>
                <textarea
                  data-testid="kveria-canvas-generator-program"
                  aria-label={t.canvasGeneratorProgramLabel}
                  value={generatorProgramDraft}
                  readOnly={readOnly}
                  rows={3}
                  spellCheck={false}
                  onChange={(event) =>
                    setGeneratorProgramDraft(event.target.value)
                  }
                  onBlur={() => {
                    commitGeneratorProgram();
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape") {
                      event.stopPropagation();
                    }
                  }}
                  className="nodrag nowheel nopan min-h-12 w-full resize-y rounded border p-1 font-mono text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                />
              </label>
            ) : (
              <div
                data-testid="kveria-canvas-generator-plugin-info"
                className="flex flex-wrap items-start gap-2"
                style={{ color: "var(--text-muted)" }}
              >
                <span>{t.canvasGeneratorPluginInfoLabel}</span>
                <span>
                  {t.canvasGeneratorPluginIdLabel}:{" "}
                  {selectedGeneratorData.pluginId ?? "—"}
                </span>
                <span>
                  {t.canvasGeneratorNodeTypeLabel}:{" "}
                  {selectedGeneratorData.nodeType ?? "—"}
                </span>
                <span>
                  {t.canvasGeneratorTypeVersionLabel}:{" "}
                  {String(selectedGeneratorData.typeVersion ?? 1)}
                </span>
                {selectedGeneratorPluginDescriptor !== undefined ? (
                  <div
                    data-testid="kveria-canvas-generator-plugin-resolved"
                    className="flex w-full flex-col gap-1"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        data-testid="kveria-canvas-generator-plugin-label"
                        className="font-medium"
                        style={{ color: "var(--text-primary)" }}
                      >
                        {selectedGeneratorPluginDescriptor.label}
                      </span>
                      {selectedGeneratorPluginDescriptor.description !==
                      undefined ? (
                        <span data-testid="kveria-canvas-generator-plugin-description">
                          {selectedGeneratorPluginDescriptor.description}
                        </span>
                      ) : null}
                      <span data-testid="kveria-canvas-generator-plugin-status-label">
                        {t.canvasGeneratorPluginStatusLabel}:{" "}
                        {selectedGeneratorPluginDescriptor.status ?? "stable"}
                      </span>
                      {selectedGeneratorPluginDescriptor.pluginVersion !==
                      undefined ? (
                        <span>
                          {selectedGeneratorPluginDescriptor.pluginVersion}
                        </span>
                      ) : null}
                    </div>
                    <div
                      data-testid="kveria-canvas-generator-plugin-fields"
                      className="flex flex-col gap-1"
                    >
                      <span>{t.canvasGeneratorPluginFieldsLabel}</span>
                      {selectedGeneratorPluginDescriptor.configSchema.fields
                        .length === 0 ? (
                        <span>{t.canvasGeneratorPluginSchemaEmpty}</span>
                      ) : (
                        selectedGeneratorPluginDescriptor.configSchema.fields.map(
                          (field) => {
                            const configObject =
                              typeof selectedGeneratorData.config ===
                                "object" &&
                              selectedGeneratorData.config !== null &&
                              !Array.isArray(selectedGeneratorData.config)
                                ? (selectedGeneratorData.config as Readonly<
                                    Record<string, unknown>
                                  >)
                                : {};
                            const currentValue =
                              field.key in configObject
                                ? configObject[field.key]
                                : field.defaultValue;
                            const commitFieldValue = (value: unknown): void => {
                              updateGeneratorNodeData(
                                selectedGeneratorNode.id,
                                {
                                  config: {
                                    ...configObject,
                                    [field.key]: value,
                                  },
                                },
                                "Update generator config",
                              );
                            };
                            const commonClass =
                              "nodrag nowheel nopan min-h-6 rounded border px-1 py-0.5 text-[11px]";
                            const commonStyle = {
                              backgroundColor: "var(--surface-canvas)",
                              borderColor: "var(--border-subtle)",
                              color: "var(--text-primary)",
                            };
                            if (field.kind === "boolean") {
                              return (
                                <label
                                  key={field.key}
                                  className="inline-flex items-center gap-1"
                                >
                                  <input
                                    type="checkbox"
                                    data-testid={`kveria-canvas-generator-field-${field.key}`}
                                    aria-label={field.label}
                                    checked={currentValue === true}
                                    disabled={readOnly}
                                    onChange={(event) =>
                                      commitFieldValue(event.target.checked)
                                    }
                                    className="nodrag nowheel nopan"
                                  />
                                  <span>{field.label}</span>
                                </label>
                              );
                            }
                            if (field.kind === "select") {
                              return (
                                <label
                                  key={field.key}
                                  className="inline-flex items-center gap-1"
                                >
                                  <span>{field.label}</span>
                                  <select
                                    data-testid={`kveria-canvas-generator-field-${field.key}`}
                                    aria-label={field.label}
                                    value={
                                      typeof currentValue === "string" ||
                                      typeof currentValue === "number" ||
                                      typeof currentValue === "boolean"
                                        ? String(currentValue)
                                        : ""
                                    }
                                    disabled={readOnly}
                                    onChange={(event) =>
                                      commitFieldValue(event.target.value)
                                    }
                                    className={`${commonClass} nodrag nowheel nopan`}
                                    style={commonStyle}
                                  >
                                    {(field.options ?? []).map((option) => (
                                      <option
                                        key={option.value}
                                        value={option.value}
                                      >
                                        {option.label}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              );
                            }
                            if (
                              field.kind === "number" ||
                              field.kind === "integer"
                            ) {
                              return (
                                <label
                                  key={field.key}
                                  className="flex flex-col gap-0.5"
                                >
                                  <span>
                                    {field.label}
                                    {field.required === true ? " *" : ""}
                                  </span>
                                  <input
                                    type="number"
                                    data-testid={`kveria-canvas-generator-field-${field.key}`}
                                    aria-label={field.label}
                                    defaultValue={
                                      typeof currentValue === "number" ||
                                      typeof currentValue === "string"
                                        ? String(currentValue)
                                        : ""
                                    }
                                    min={field.min}
                                    max={field.max}
                                    step={field.kind === "integer" ? 1 : "any"}
                                    disabled={readOnly}
                                    onBlur={(event) => {
                                      const raw =
                                        event.currentTarget.value.trim();
                                      const parsed = Number(raw);
                                      if (
                                        raw.length === 0 ||
                                        !Number.isFinite(parsed) ||
                                        (field.kind === "integer" &&
                                          !Number.isInteger(parsed)) ||
                                        (field.min !== undefined &&
                                          parsed < field.min) ||
                                        (field.max !== undefined &&
                                          parsed > field.max)
                                      ) {
                                        setGeneratorStatus(
                                          selectedGeneratorNode.id,
                                          "error",
                                          t.canvasGeneratorPluginFieldInvalid,
                                        );
                                        return;
                                      }
                                      commitFieldValue(parsed);
                                    }}
                                    onKeyDown={(event) => {
                                      if (event.key !== "Escape") {
                                        event.stopPropagation();
                                      }
                                    }}
                                    className={`${commonClass} nodrag nowheel nopan`}
                                    style={commonStyle}
                                  />
                                </label>
                              );
                            }
                            if (
                              field.kind === "json" ||
                              field.kind === "text"
                            ) {
                              return (
                                <label
                                  key={field.key}
                                  className="flex flex-col gap-0.5"
                                >
                                  <span>
                                    {field.label}
                                    {field.required === true ? " *" : ""}
                                  </span>
                                  <textarea
                                    data-testid={`kveria-canvas-generator-field-${field.key}`}
                                    aria-label={field.label}
                                    defaultValue={
                                      field.kind === "json"
                                        ? JSON.stringify(
                                            currentValue ?? null,
                                            null,
                                            2,
                                          )
                                        : typeof currentValue === "string"
                                          ? currentValue
                                          : currentValue !== undefined
                                            ? String(currentValue)
                                            : ""
                                    }
                                    rows={field.kind === "json" ? 3 : 2}
                                    spellCheck={false}
                                    disabled={readOnly}
                                    onBlur={(event) => {
                                      const raw = event.currentTarget.value;
                                      if (field.kind === "text") {
                                        commitFieldValue(raw);
                                        return;
                                      }
                                      try {
                                        commitFieldValue(JSON.parse(raw));
                                      } catch {
                                        setGeneratorStatus(
                                          selectedGeneratorNode.id,
                                          "error",
                                          t.canvasGeneratorPluginJsonInvalid,
                                        );
                                      }
                                    }}
                                    onKeyDown={(event) => {
                                      if (event.key !== "Escape") {
                                        event.stopPropagation();
                                      }
                                    }}
                                    className={`${commonClass} nodrag nowheel nopan min-h-12 w-full resize-y p-1 font-mono`}
                                    style={commonStyle}
                                  />
                                </label>
                              );
                            }
                            return (
                              <label
                                key={field.key}
                                className="flex flex-col gap-0.5"
                              >
                                <span>
                                  {field.label}
                                  {field.required === true ? " *" : ""}
                                </span>
                                <input
                                  type="text"
                                  data-testid={`kveria-canvas-generator-field-${field.key}`}
                                  aria-label={field.label}
                                  defaultValue={
                                    typeof currentValue === "string"
                                      ? currentValue
                                      : currentValue !== undefined
                                        ? String(currentValue)
                                        : ""
                                  }
                                  placeholder={field.placeholder}
                                  disabled={readOnly}
                                  onBlur={(event) =>
                                    commitFieldValue(event.currentTarget.value)
                                  }
                                  onKeyDown={(event) => {
                                    if (event.key !== "Escape") {
                                      event.stopPropagation();
                                    }
                                  }}
                                  className={`${commonClass} nodrag nowheel nopan`}
                                  style={commonStyle}
                                />
                              </label>
                            );
                          },
                        )
                      )}
                    </div>
                  </div>
                ) : (
                  <span data-testid="kveria-canvas-generator-plugin-unavailable">
                    {t.canvasGeneratorPluginUnavailable}
                  </span>
                )}
                <div className="min-w-40 flex-1">
                  <span>{t.canvasGeneratorConfigLabel}</span>
                  <pre
                    className="m-0 max-h-20 overflow-auto whitespace-pre-wrap break-all rounded border p-1 font-mono text-[10px]"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  >
                    {JSON.stringify(
                      selectedGeneratorData.config ?? {},
                      null,
                      2,
                    )}
                  </pre>
                </div>
              </div>
            )}
            <div
              data-testid="kveria-canvas-generator-status"
              role={
                selectedGeneratorStatusKind === "error" ? "alert" : "status"
              }
              data-status-kind={selectedGeneratorStatusKind}
              aria-label={t.canvasGeneratorStatusLabel}
              className="text-[11px]"
              style={{
                color:
                  selectedGeneratorStatusKind === "error"
                    ? "var(--status-danger)"
                    : selectedGeneratorStatusKind === "success"
                      ? "var(--status-success)"
                      : "var(--text-muted)",
              }}
            >
              {selectedGeneratorStatusText}
            </div>
          </section>
        )}

      {/* Actor world debug panel */}
      {actorPanelOpen &&
        (hasActorConfiguration ||
          selectedActorConfig !== undefined ||
          selectedNode?.type === "control") && (
          <CanvasActorWorldPanel
            worldConfig={actorWorldConfig}
            snapshot={actorSnapshot}
            diagnostics={actorDiagnostics}
            pluginErrors={pluginBehaviorErrors}
            defaultTickRate={defaultActorTickRate}
            readOnly={readOnly}
            labels={t}
            onCommitWorld={handleCommitWorld}
            onReset={handleResetActorWorld}
          />
        )}

      {/* Selected node actor inspector */}
      {selectedNode !== undefined &&
        (hasActorConfiguration ||
          selectedActorConfig !== undefined ||
          selectedNode.type === "control") && (
          <div
            data-testid="kveria-canvas-actor-inspector-host"
            className="absolute bottom-2 right-2 z-40 max-h-[70%] w-[min(24rem,calc(100%-1rem))] overflow-auto rounded-lg border shadow-lg"
            style={{
              position: "absolute",
              right: 8,
              bottom: 8,
              zIndex: 40,
              maxHeight: "70%",
              width: "min(24rem, calc(100% - 1rem))",
              overflow: "auto",
              borderRadius: 8,
              border: "1px solid var(--border-subtle)",
              boxShadow: "0 8px 24px rgba(0, 0, 0, 0.18)",
              borderColor: "var(--border-subtle)",
              backgroundColor: "var(--surface-panel)",
            }}
          >
            <CanvasActorInspector
              node={selectedNode}
              actor={selectedActorConfig}
              allNodes={document.nodes}
              diagnostics={actorDiagnostics.filter(
                (item) => item.nodeId === selectedNode.id,
              )}
              motionHost={motionHost}
              readOnly={readOnly}
              labels={t}
              onCommitActor={handleCommitActor}
            />
          </div>
        )}

      {/* Hybrid surface host */}
      <div
        ref={canvasHostRef}
        data-testid="kveria-canvas-surface-host"
        data-space-pan={spacePanActive ? "true" : "false"}
        data-pen-only={penOnlyInk ? "true" : "false"}
        data-eraser-mode={eraserMode}
        data-barrel-action={stylusBarrelAction}
        data-pressure-gamma={String(pressureCurve.gamma)}
        data-paper-template={paperConfig.template}
        data-paper-layout={paperConfig.layout}
        data-paper-pages={String(paperConfig.pageCount)}
        className="kveria-canvas-host relative min-h-64 flex-1 touch-none select-none overflow-hidden"
        style={{
          backgroundColor: "var(--surface-canvas)",
          cursor: activePanning
            ? "grabbing"
            : spacePanActive
              ? "grab"
              : undefined,
        }}
        tabIndex={0}
        role="application"
        aria-label={t.canvasFocusRegionLabel}
        onPointerDownCapture={handleHostPointerDownCapture}
        onMouseDownCapture={handleHostMouseDownCapture}
        onPointerMove={handleHostPointerMove}
        onPointerUp={handleHostPointerUp}
        onPointerCancel={handleHostPointerCancel}
        onLostPointerCapture={handleHostLostPointerCapture}
        onContextMenu={handleHostContextMenu}
      >
        <div className="pointer-events-none absolute inset-0 z-0">
          <CanvasSurface
            id={surfaceId}
            testId="kveria-canvas-vecto-surface"
            className="pointer-events-none h-full w-full"
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              pointerEvents: "none",
            }}
            viewport={runtime.viewport}
            theme={theme}
            layers={layers}
            announcer={announcer}
            semanticProjection={semanticProjection}
            background={backgroundOptions}
            ariaLabel={t.canvasPanelLabel}
            onHostReady={registerHost}
            onHostDispose={disposeHost}
          />
        </div>
        <div
          data-testid="kveria-canvas-flow"
          className="absolute inset-0 z-10"
          style={{ width: "100%", height: "100%" }}
        >
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={CANVAS_FLOW_NODE_TYPES}
            edgeTypes={CANVAS_FLOW_EDGE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            viewport={viewportValue}
            onViewportChange={(next: Viewport) => {
              if (
                cameraSyncGuardRef.current ||
                !Number.isFinite(next.x) ||
                !Number.isFinite(next.y) ||
                !Number.isFinite(next.zoom)
              ) {
                return;
              }
              const vp = runtime.viewport;
              if (
                Math.abs(vp.panX - next.x) > 0.001 ||
                Math.abs(vp.panY - next.y) > 0.001 ||
                Math.abs(vp.zoom - next.zoom) > 0.001
              ) {
                vp.setTranslation({ x: next.x, y: next.y, zoom: next.zoom });
              }
            }}
            minZoom={DEFAULT_VIEWPORT_MIN_ZOOM}
            maxZoom={DEFAULT_VIEWPORT_MAX_ZOOM}
            fitView={false}
            onlyRenderVisibleElements={onlyRenderVisibleElements}
            nodesDraggable={nodesDraggable}
            nodesConnectable={nodesConnectable}
            elementsSelectable={elementsSelectable}
            panOnDrag={panOnDrag}
            selectionKeyCode="Shift"
            deleteKeyCode={null}
            zoomOnDoubleClick={false}
            translateExtent={[
              [-CANVAS_LIMITS.maxCoordinate, -CANVAS_LIMITS.maxCoordinate],
              [CANVAS_LIMITS.maxCoordinate, CANVAS_LIMITS.maxCoordinate],
            ]}
            nodeExtent={[
              [-CANVAS_LIMITS.maxCoordinate, -CANVAS_LIMITS.maxCoordinate],
              [CANVAS_LIMITS.maxCoordinate, CANVAS_LIMITS.maxCoordinate],
            ]}
            connectionLineStyle={{
              stroke: theme.paint.accent,
              strokeWidth: 1.5,
            }}
            onConnect={(connection: Connection) => {
              if (readOnly) {
                return;
              }
              const source = connection.source;
              const target = connection.target;
              if (source === null || target === null) {
                return;
              }
              const doc = runtime.getDocument();
              const sourceNode = doc.nodes.find((node) => node.id === source);
              const targetNode = doc.nodes.find((node) => node.id === target);
              if (sourceNode === undefined || targetNode === undefined) {
                return;
              }
              const sourcePort =
                connection.sourceHandle !== null &&
                sourceNode.ports?.some(
                  (port) => port.id === connection.sourceHandle,
                )
                  ? connection.sourceHandle
                  : undefined;
              const targetPort =
                connection.targetHandle !== null &&
                targetNode.ports?.some(
                  (port) => port.id === connection.targetHandle,
                )
                  ? connection.targetHandle
                  : undefined;
              const sourceResolution = registry.resolveNode(sourceNode);
              const targetResolution = registry.resolveNode(targetNode);
              const sourceCheckPort =
                sourcePort ??
                sourceNode.ports?.find((port) => port.direction === "output")
                  ?.id ??
                sourceResolution.definition?.outputs[0]?.id;
              const targetCheckPort =
                targetPort ??
                targetNode.ports?.find((port) => port.direction === "input")
                  ?.id ??
                targetResolution.definition?.inputs[0]?.id;
              if (
                !canConnectCanvasNodePorts(
                  sourceResolution.definition,
                  sourceCheckPort,
                  targetResolution.definition,
                  targetCheckPort,
                )
              ) {
                announce("Incompatible node ports");
                return;
              }
              const edge = createCanvasEdge(source, target, {
                id: createCanvasLocalId("edge"),
                ...(sourcePort !== undefined ? { sourcePort } : {}),
                ...(targetPort !== undefined ? { targetPort } : {}),
                type: "default",
                ...(sourceNode.ports?.find((port) => port.id === sourcePort)
                  ?.dataType !== undefined
                  ? {
                      dataType: sourceNode.ports.find(
                        (port) => port.id === sourcePort,
                      )?.dataType,
                    }
                  : {}),
              });
              try {
                runtime.execute({ type: "edge/add", edge }, "Add edge");
                announce("Edge added");
              } catch (error: unknown) {
                announce(
                  error instanceof Error ? error.message : "Unable to add edge",
                );
              }
            }}
            onSelectionChange={handleFlowSelectionChange}
            onNodeDragStart={() => {
              draggingNodeRef.current = true;
              dragStartPositionsRef.current = new Map(
                rfNodesRef.current.map((node) => [
                  node.id,
                  { x: node.position.x, y: node.position.y },
                ]),
              );
            }}
            onNodeDragStop={() => {
              draggingNodeRef.current = false;
              if (readOnly) {
                setRfNodes(
                  buildFlowNodes(
                    renderableDocument,
                    selectedNodeIdsRef.current,
                    readOnly,
                    flowCallbacks,
                    labels,
                    makeBuildContext(runtime.viewport.zoom),
                  ),
                );
                return;
              }
              const starts = dragStartPositionsRef.current;
              dragStartPositionsRef.current = new Map();
              const moves: Array<{ id: string; x: number; y: number }> = [];
              const doc = runtime.getDocument();
              for (const node of rfNodesRef.current) {
                const canonicalNode = doc.nodes.find(
                  (item) => item.id === node.id,
                );
                if (canonicalNode === undefined) {
                  continue;
                }
                const start = starts.get(node.id);
                if (start === undefined) {
                  continue;
                }
                const nextX = roundCoord(node.position.x);
                const nextY = roundCoord(node.position.y);
                const dx = nextX - start.x;
                const dy = nextY - start.y;
                if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
                  moves.push({
                    id: node.id,
                    x: roundCoord(canonicalNode.position.x + dx),
                    y: roundCoord(canonicalNode.position.y + dy),
                  });
                }
              }
              if (moves.length > 0) {
                try {
                  runtime.execute({ type: "node/move", moves }, "Move nodes");
                } catch (error: unknown) {
                  announce(
                    error instanceof Error ? error.message : "Unable to move",
                  );
                }
              }
            }}
            onPaneClick={() => {
              if (runtime.getSelectedStrokeIds().length > 0) {
                runtime.setSelectedStrokeIds([]);
                setUiTick((value) => value + 1);
              }
            }}
            proOptions={{ hideAttribution: false }}
          >
            <MiniMap
              className="kveria-canvas-minimap"
              ariaLabel={t.canvasMinimapLabel}
              pannable
              zoomable
              nodeColor={theme.paint.surfaceOverlay}
              nodeStrokeColor={theme.paint.border}
              maskColor={theme.paint.surfaceOverlay}
            />
          </ReactFlow>
        </div>
        <canvas
          ref={draftCanvasRef}
          data-testid="kveria-canvas-draft-layer"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[15] h-full w-full"
        />
        {inkCaptureActive && (
          <div
            ref={overlayRef}
            data-testid="kveria-canvas-ink-capture"
            data-ink-tool={toolMode}
            className="absolute inset-0 z-20 touch-none select-none"
            style={{
              cursor: activePanning
                ? "grabbing"
                : spacePanActive
                  ? "grab"
                  : toolMode === "eraser"
                    ? "cell"
                    : "crosshair",
            }}
            onPointerDown={handleInkPointerDown}
            onPointerMove={handleInkPointerMove}
            onPointerUp={(event) => finishInkPointer(event, true)}
            onPointerCancel={(event) => finishInkPointer(event, false)}
            onLostPointerCapture={() => clearInkGestureCancel()}
            onContextMenu={(event) => event.preventDefault()}
          />
        )}
        {/* Contextual inline brush toolbar */}
        {(toolMode === "pen" ||
          toolMode === "highlighter" ||
          toolMode === "shape" ||
          toolMode === "eraser") && (
          <div
            role="toolbar"
            aria-label={t.canvasInkBrushToolbarLabel}
            data-testid="kveria-canvas-brush-bar"
            data-brush-tool={toolMode}
            className="absolute top-2 left-1/2 z-30 flex max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-lg border px-2 py-1 text-[11px] shadow-sm"
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
            }}
          >
            {toolMode === "eraser" ? (
              <>
                <div
                  role="group"
                  aria-label={t.canvasEraserModeLabel}
                  className="flex items-center gap-1"
                >
                  <span style={{ color: "var(--text-muted)" }}>
                    {t.canvasEraserModeLabel}
                  </span>
                  {(
                    [
                      [
                        "object",
                        t.canvasEraserModeObject,
                        t.canvasEraserModeObjectHint,
                      ],
                      [
                        "split",
                        t.canvasEraserModeSplit,
                        t.canvasEraserModeSplitHint,
                      ],
                    ] as const
                  ).map(([mode, label, hint]) => (
                    <button
                      key={mode}
                      type="button"
                      data-testid={`kveria-canvas-eraser-mode-${mode}`}
                      aria-pressed={eraserMode === mode}
                      title={hint}
                      disabled={readOnly}
                      onClick={() => setEraserMode(mode)}
                      className="kveria-pill-chip px-1.5 py-0.5 text-[10px]"
                      data-active={eraserMode === mode ? "true" : "false"}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div
                  className="h-4 w-px"
                  style={{ backgroundColor: "var(--border-subtle)" }}
                />
                <div
                  role="group"
                  aria-label={t.canvasBrushWidthLabel}
                  className="flex items-center gap-1"
                >
                  <span style={{ color: "var(--text-muted)" }}>
                    {t.canvasBrushWidthLabel}
                  </span>
                  {CANVAS_ERASER_WIDTH_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      data-testid={`kveria-canvas-brush-width-${preset}`}
                      aria-pressed={
                        Math.abs(brushState.eraserSizePx - preset) < 0.01
                      }
                      disabled={readOnly}
                      onClick={() => updateEraserSize(preset)}
                      className="kveria-pill-chip px-1.5 py-0.5 text-[10px] tabular-nums"
                      data-active={
                        Math.abs(brushState.eraserSizePx - preset) < 0.01
                          ? "true"
                          : "false"
                      }
                    >
                      {preset}
                    </button>
                  ))}
                  <input
                    type="range"
                    data-testid="kveria-canvas-brush-width-slider"
                    aria-label={t.canvasBrushWidthLabel}
                    aria-valuetext={`${brushState.eraserSizePx}px`}
                    min={4}
                    max={96}
                    step={2}
                    disabled={readOnly}
                    value={brushState.eraserSizePx}
                    onChange={(event) =>
                      updateEraserSize(Number(event.target.value))
                    }
                    className="h-4 w-20 cursor-pointer accent-current"
                  />
                  <span className="min-w-8 text-[10px] tabular-nums">
                    {brushState.eraserSizePx}px
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="kveria-canvas-brush-reset"
                  disabled={readOnly}
                  onClick={() => resetActiveBrush("eraser")}
                  className="kveria-btn px-2 py-0.5 text-[10px]"
                >
                  {t.canvasBrushResetLabel}
                </button>
              </>
            ) : (
              (() => {
                const isShapeTool = toolMode === "shape";
                const brushTool: CanvasInkBrushTool =
                  toolMode === "highlighter" ? "highlighter" : "pen";
                const activeBrush = brushState[brushTool];
                const swatches =
                  brushTool === "highlighter"
                    ? CANVAS_HIGHLIGHTER_COLOR_SWATCHES
                    : CANVAS_PEN_COLOR_SWATCHES;
                const widthPresets =
                  brushTool === "highlighter"
                    ? CANVAS_HIGHLIGHTER_WIDTH_PRESETS
                    : CANVAS_PEN_WIDTH_PRESETS;
                const widthMin = brushTool === "highlighter" ? 4 : 1;
                const widthMax = brushTool === "highlighter" ? 64 : 32;
                const widthStep = brushTool === "highlighter" ? 1 : 0.5;
                const colorInputHex = cssColorToHexInput(
                  resolveCanvasColor(activeBrush.color, theme),
                );
                return (
                  <>
                    {isShapeTool && (
                      <>
                        <div
                          role="group"
                          aria-label={t.canvasShapeKindLabel}
                          className="flex items-center gap-1"
                        >
                          <span style={{ color: "var(--text-muted)" }}>
                            {t.canvasShapeKindLabel}
                          </span>
                          {CANVAS_SHAPE_KINDS.map((kind) => {
                            const label = shapeKindTranslation(kind, t);
                            const isActive = shapeKind === kind;
                            return (
                              <button
                                key={kind}
                                type="button"
                                data-testid={`kveria-canvas-shape-kind-${kind}`}
                                aria-pressed={isActive}
                                title={`${label} — ${t.canvasShapeSnapHint}`}
                                disabled={readOnly}
                                onClick={() => setShapeKind(kind)}
                                className="kveria-pill-chip px-1.5 py-0.5 text-[10px]"
                                data-active={isActive ? "true" : "false"}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>
                        <div
                          className="h-4 w-px"
                          style={{ backgroundColor: "var(--border-subtle)" }}
                        />
                      </>
                    )}
                    <div
                      role="group"
                      aria-label={t.canvasBrushColorLabel}
                      className="flex items-center gap-1"
                    >
                      <span style={{ color: "var(--text-muted)" }}>
                        {t.canvasBrushColorLabel}
                      </span>
                      {swatches.map((swatch) => {
                        const label = swatchTranslation(swatch.id, t);
                        const isActive = activeBrush.color === swatch.value;
                        return (
                          <button
                            key={swatch.id}
                            type="button"
                            data-testid={`kveria-canvas-brush-swatch-${swatch.id}`}
                            aria-pressed={isActive}
                            aria-label={label}
                            title={label}
                            disabled={readOnly}
                            onClick={() =>
                              updateActiveBrush(brushTool, {
                                color: swatch.value,
                              })
                            }
                            className="inline-flex h-5 w-5 items-center justify-center rounded-full border p-0.5 transition-transform"
                            style={{
                              borderColor: isActive
                                ? "var(--text-primary)"
                                : "var(--border-subtle)",
                              outline: isActive
                                ? "1.5px solid var(--accent)"
                                : "none",
                              outlineOffset: "1px",
                            }}
                          >
                            <span
                              className="block h-3.5 w-3.5 rounded-full"
                              style={{ backgroundColor: swatch.previewCss }}
                            />
                          </button>
                        );
                      })}
                      <input
                        type="color"
                        data-testid="kveria-canvas-brush-color-input"
                        aria-label={t.canvasBrushCustomColorLabel}
                        title={t.canvasBrushCustomColorLabel}
                        disabled={readOnly}
                        value={colorInputHex}
                        onChange={(event) => {
                          const normalized = normalizeBrushHexColor(
                            event.target.value,
                          );
                          if (normalized !== null) {
                            updateActiveBrush(brushTool, { color: normalized });
                          }
                        }}
                        className="h-5 w-6 cursor-pointer rounded border p-0"
                        style={{
                          borderColor: "var(--border-subtle)",
                          backgroundColor: "transparent",
                        }}
                      />
                    </div>
                    <div
                      className="h-4 w-px"
                      style={{ backgroundColor: "var(--border-subtle)" }}
                    />
                    <div
                      role="group"
                      aria-label={t.canvasBrushWidthLabel}
                      className="flex items-center gap-1"
                    >
                      <span style={{ color: "var(--text-muted)" }}>
                        {t.canvasBrushWidthLabel}
                      </span>
                      {widthPresets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          data-testid={`kveria-canvas-brush-width-${preset}`}
                          aria-pressed={
                            Math.abs(activeBrush.sizePx - preset) < 0.01
                          }
                          disabled={readOnly}
                          onClick={() =>
                            updateActiveBrush(brushTool, { sizePx: preset })
                          }
                          className="kveria-pill-chip px-1.5 py-0.5 text-[10px] tabular-nums"
                          data-active={
                            Math.abs(activeBrush.sizePx - preset) < 0.01
                              ? "true"
                              : "false"
                          }
                        >
                          {preset}
                        </button>
                      ))}
                      <input
                        type="range"
                        data-testid="kveria-canvas-brush-width-slider"
                        aria-label={t.canvasBrushWidthLabel}
                        aria-valuetext={`${activeBrush.sizePx}px`}
                        min={widthMin}
                        max={widthMax}
                        step={widthStep}
                        disabled={readOnly}
                        value={activeBrush.sizePx}
                        onChange={(event) =>
                          updateActiveBrush(brushTool, {
                            sizePx: Number(event.target.value),
                          })
                        }
                        className="h-4 w-16 cursor-pointer accent-current"
                      />
                      <span className="min-w-8 text-[10px] tabular-nums">
                        {activeBrush.sizePx}px
                      </span>
                    </div>
                    <div
                      className="h-4 w-px"
                      style={{ backgroundColor: "var(--border-subtle)" }}
                    />
                    <label className="flex items-center gap-1">
                      <span style={{ color: "var(--text-muted)" }}>
                        {t.canvasBrushOpacityLabel}
                      </span>
                      <input
                        type="range"
                        data-testid="kveria-canvas-brush-opacity-slider"
                        aria-label={t.canvasBrushOpacityLabel}
                        aria-valuetext={`${Math.round(activeBrush.opacity * 100)}%`}
                        min={0.05}
                        max={1}
                        step={0.05}
                        disabled={readOnly}
                        value={activeBrush.opacity}
                        onChange={(event) =>
                          updateActiveBrush(brushTool, {
                            opacity: Number(event.target.value),
                          })
                        }
                        className="h-4 w-14 cursor-pointer accent-current"
                      />
                      <span className="min-w-7 text-[10px] tabular-nums">
                        {Math.round(activeBrush.opacity * 100)}%
                      </span>
                    </label>
                    {!isShapeTool && (
                      <>
                        <label className="flex items-center gap-1">
                          <span style={{ color: "var(--text-muted)" }}>
                            {t.canvasBrushStreamlineLabel}
                          </span>
                          <input
                            type="range"
                            data-testid="kveria-canvas-brush-streamline-slider"
                            aria-label={t.canvasBrushStreamlineLabel}
                            aria-valuetext={`${Math.round(activeBrush.streamline * 100)}%`}
                            min={0}
                            max={1}
                            step={0.05}
                            disabled={readOnly}
                            value={activeBrush.streamline}
                            onChange={(event) =>
                              updateActiveBrush(brushTool, {
                                streamline: Number(event.target.value),
                              })
                            }
                            className="h-4 w-14 cursor-pointer accent-current"
                          />
                          <span className="min-w-7 text-[10px] tabular-nums">
                            {Math.round(activeBrush.streamline * 100)}%
                          </span>
                        </label>
                        <label className="flex items-center gap-1">
                          <span style={{ color: "var(--text-muted)" }}>
                            {t.canvasBrushSmoothingLabel}
                          </span>
                          <input
                            type="range"
                            data-testid="kveria-canvas-brush-smoothing-slider"
                            aria-label={t.canvasBrushSmoothingLabel}
                            aria-valuetext={`${Math.round(activeBrush.smoothing * 100)}%`}
                            min={0}
                            max={1}
                            step={0.05}
                            disabled={readOnly}
                            value={activeBrush.smoothing}
                            onChange={(event) =>
                              updateActiveBrush(brushTool, {
                                smoothing: Number(event.target.value),
                              })
                            }
                            className="h-4 w-14 cursor-pointer accent-current"
                          />
                          <span className="min-w-7 text-[10px] tabular-nums">
                            {Math.round(activeBrush.smoothing * 100)}%
                          </span>
                        </label>
                        <label className="flex items-center gap-1">
                          <span style={{ color: "var(--text-muted)" }}>
                            {t.canvasBrushThinningLabel}
                          </span>
                          <input
                            type="range"
                            data-testid="kveria-canvas-brush-thinning-slider"
                            aria-label={t.canvasBrushThinningLabel}
                            aria-valuetext={`${Math.round(activeBrush.thinning * 100)}%`}
                            min={0}
                            max={1}
                            step={0.05}
                            disabled={readOnly}
                            value={activeBrush.thinning}
                            onChange={(event) =>
                              updateActiveBrush(brushTool, {
                                thinning: Number(event.target.value),
                              })
                            }
                            className="h-4 w-14 cursor-pointer accent-current"
                          />
                          <span className="min-w-7 text-[10px] tabular-nums">
                            {Math.round(activeBrush.thinning * 100)}%
                          </span>
                        </label>
                      </>
                    )}
                    {toolMode === "pen" && (
                      <>
                        <button
                          type="button"
                          data-testid="kveria-canvas-shape-autosnap"
                          aria-pressed={autoSnapShapes}
                          title={t.canvasShapeAutoSnapHint}
                          disabled={readOnly}
                          onClick={() => setAutoSnapShapes((prev) => !prev)}
                          className="kveria-pill-chip px-1.5 py-0.5 text-[10px]"
                          data-active={autoSnapShapes ? "true" : "false"}
                        >
                          {t.canvasShapeAutoSnapLabel}
                        </button>
                        <button
                          type="button"
                          data-testid="kveria-canvas-stylus-settings-toggle"
                          aria-expanded={stylusSettingsOpen}
                          aria-pressed={stylusSettingsOpen}
                          title={t.canvasStylusSettingsHint}
                          disabled={readOnly}
                          onClick={() => setStylusSettingsOpen((prev) => !prev)}
                          className="kveria-pill-chip px-1.5 py-0.5 text-[10px]"
                          data-active={stylusSettingsOpen ? "true" : "false"}
                        >
                          {t.canvasStylusSettingsLabel}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      data-testid="kveria-canvas-brush-reset"
                      disabled={readOnly}
                      onClick={() => resetActiveBrush(brushTool)}
                      className="kveria-btn px-2 py-0.5 text-[10px]"
                    >
                      {t.canvasBrushResetLabel}
                    </button>
                    {toolMode === "pen" && stylusSettingsOpen && (
                      <div
                        data-testid="kveria-canvas-stylus-settings"
                        className="flex basis-full flex-wrap items-center gap-2 border-t pt-1"
                        style={{ borderColor: "var(--border-subtle)" }}
                      >
                        <div
                          role="group"
                          aria-label={t.canvasPressureCurveLabel}
                          className="flex items-center gap-1"
                        >
                          <span style={{ color: "var(--text-muted)" }}>
                            {t.canvasPressureCurveLabel}
                          </span>
                          {(
                            [
                              ["soft", t.canvasPressurePresetSoft],
                              ["linear", t.canvasPressurePresetLinear],
                              ["firm", t.canvasPressurePresetFirm],
                            ] as const
                          ).map(([key, label]) => {
                            const preset = CANVAS_PRESSURE_CURVE_PRESETS[key];
                            const isActive =
                              Math.abs(pressureCurve.gamma - preset.gamma) <
                                0.01 &&
                              Math.abs(
                                pressureCurve.minPressure - preset.minPressure,
                              ) < 0.01;
                            return (
                              <button
                                key={key}
                                type="button"
                                data-testid={`kveria-canvas-pressure-preset-${key}`}
                                aria-pressed={isActive}
                                disabled={readOnly}
                                onClick={() => setPressureCurve(preset)}
                                className="kveria-pill-chip px-1.5 py-0.5 text-[10px]"
                                data-active={isActive ? "true" : "false"}
                              >
                                {label}
                              </button>
                            );
                          })}
                          <label className="flex items-center gap-1">
                            <span style={{ color: "var(--text-muted)" }}>
                              {t.canvasPressureGammaLabel}
                            </span>
                            <input
                              type="range"
                              data-testid="kveria-canvas-pressure-gamma-slider"
                              aria-label={t.canvasPressureGammaLabel}
                              aria-valuetext={pressureCurve.gamma.toFixed(2)}
                              min={0.3}
                              max={3}
                              step={0.05}
                              disabled={readOnly}
                              value={pressureCurve.gamma}
                              onChange={(event) =>
                                setPressureCurve((prev) =>
                                  clampPressureCurve({
                                    ...prev,
                                    gamma: Number(event.target.value),
                                  }),
                                )
                              }
                              className="h-4 w-14 cursor-pointer accent-current"
                            />
                            <span className="min-w-7 text-[10px] tabular-nums">
                              {pressureCurve.gamma.toFixed(2)}
                            </span>
                          </label>
                        </div>
                        <div
                          className="h-4 w-px"
                          style={{ backgroundColor: "var(--border-subtle)" }}
                        />
                        <div
                          role="group"
                          aria-label={t.canvasBarrelActionLabel}
                          className="flex items-center gap-1"
                        >
                          <span style={{ color: "var(--text-muted)" }}>
                            {t.canvasBarrelActionLabel}
                          </span>
                          {(
                            [
                              ["pan", t.canvasBarrelActionPan],
                              ["eraser", t.canvasBarrelActionEraser],
                              ["none", t.canvasBarrelActionNone],
                            ] as const
                          ).map(([action, label]) => (
                            <button
                              key={action}
                              type="button"
                              data-testid={`kveria-canvas-barrel-action-${action}`}
                              aria-pressed={stylusBarrelAction === action}
                              disabled={readOnly}
                              onClick={() => setStylusBarrelAction(action)}
                              className="kveria-pill-chip px-1.5 py-0.5 text-[10px]"
                              data-active={
                                stylusBarrelAction === action ? "true" : "false"
                              }
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()
            )}
          </div>
        )}
        <div
          className="pointer-events-none absolute bottom-2 left-2 z-30 rounded border px-2 py-0.5 text-[10px]"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-muted)",
          }}
        >
          {t.canvasShortcutLegend}
        </div>
        {document.nodes.length === 0 && document.strokes.length === 0 && (
          <div
            data-testid="kveria-canvas-empty-hint"
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-4 text-center"
          >
            <p
              className="rounded-lg border px-3 py-2 text-xs"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-muted)",
              }}
            >
              {t.canvasEmptyHint}
            </p>
          </div>
        )}
      </div>

      <CanvasExportDialog
        open={exportDialogOpen}
        onOpenChange={setExportDialogOpen}
        document={document}
        locale={locale}
        title={title ?? null}
        selection={
          {
            nodeIds: [...selectedNodeIds],
            edgeIds: [...selectedEdgeIds],
            strokeIds: runtime.getSelectedStrokeIds(),
          } satisfies CanvasExportSelectionInput
        }
        defaultTheme={theme.mode}
        onExport={handleExportRequest}
      />

      <div
        data-testid="kveria-canvas-announcer"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announcement}
      </div>
      <div
        data-testid="kveria-canvas-semantic-projection"
        role="group"
        aria-label={t.canvasInkSemanticLabel}
        className="sr-only"
      >
        {document.strokes.map((stroke) => (
          <div
            key={stroke.id}
            data-testid={`kveria-canvas-ink-${stroke.id}`}
            data-layer-id={stroke.layerId}
            data-tool={stroke.tool}
            data-selected={selectedStrokeSet.has(stroke.id) ? "true" : "false"}
          >
            {stroke.tool} {stroke.id}
          </div>
        ))}
      </div>
      <div className="sr-only" data-testid="kveria-canvas-document-summary">
        {titleForDocument(document, title ?? t.canvasPanelLabel)}
      </div>
      <div className="sr-only" data-testid="kveria-canvas-live-hint">
        {t.canvasShortcutLegend}
      </div>
      <div className="sr-only" data-testid="kveria-canvas-ink-hint">
        {t.canvasInkBrushesLabel}: pen {brushState.pen.sizePx}, highlighter{" "}
        {brushState.highlighter.sizePx}
      </div>
    </div>
  );
}

function cloneJsonObject(
  value: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  if (value === undefined) {
    return {};
  }
  try {
    return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  } catch {
    return { ...value };
  }
}

function titleForDocument(document: CanvasDocument, fallback: string): string {
  const title = document.title;
  return typeof title === "string" && title.length > 0 ? title : fallback;
}

function titleForAccessibleNode(node: CanvasNode): string {
  const title = node.data.title;
  if (typeof title === "string" && title.trim().length > 0) {
    return title;
  }
  if (node.type === "note") {
    const text = node.data.text;
    if (typeof text === "string") {
      return text.slice(0, 48) || node.id;
    }
  }
  return node.id;
}

function actorDocumentSignature(document: CanvasDocument): string {
  try {
    const actors = document.nodes
      .map((node) => {
        const actor = node.extensions?.[CANVAS_ACTOR_EXTENSION_KEY];
        return actor === undefined
          ? null
          : { id: node.id, type: node.type, actor };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
    return JSON.stringify({
      world: document.extensions?.[CANVAS_ACTOR_WORLD_EXTENSION_KEY] ?? null,
      timeline:
        document.timeline === undefined
          ? null
          : {
              fps: document.timeline.fps,
              durationMs: document.timeline.durationMs,
              loop: document.timeline.loop ?? false,
            },
      actors,
    });
  } catch {
    return "";
  }
}

function isActorConfigActiveAt(
  config: CanvasActorConfig,
  timeMs: number,
): boolean {
  if (config.enabled === false) {
    return false;
  }
  const spawnAtMs = config.lifecycle?.spawnAtMs ?? 0;
  const despawnAtMs = config.lifecycle?.despawnAtMs ?? Number.POSITIVE_INFINITY;
  return timeMs >= spawnAtMs && timeMs < despawnAtMs;
}

function swatchTranslation(id: string, t: CanvasTranslationCatalog): string {
  switch (id) {
    case "theme-ink":
      return t.canvasBrushColorThemeInk;
    case "accent":
      return t.canvasBrushColorAccent;
    case "crimson":
      return t.canvasBrushColorCrimson;
    case "amber":
      return t.canvasBrushColorAmber;
    case "emerald":
      return t.canvasBrushColorEmerald;
    case "cobalt":
      return t.canvasBrushColorCobalt;
    case "violet":
      return t.canvasBrushColorViolet;
    case "yellow":
      return t.canvasBrushColorYellow;
    case "lime":
      return t.canvasBrushColorLime;
    case "sky":
      return t.canvasBrushColorSky;
    case "pink":
      return t.canvasBrushColorPink;
    case "orange":
      return t.canvasBrushColorOrange;
    default:
      return id;
  }
}

function paperTemplateTranslation(
  template: CanvasPaperTemplate,
  t: CanvasTranslationCatalog,
): string {
  switch (template) {
    case "grid":
      return t.canvasPaperTemplateGrid;
    case "dot-grid":
      return t.canvasPaperTemplateDotGrid;
    case "ruled":
      return t.canvasPaperTemplateRuled;
    case "cornell":
      return t.canvasPaperTemplateCornell;
    case "blank":
      return t.canvasPaperTemplateBlank;
  }
}

function paperLayoutTranslation(
  layout: CanvasPageLayoutMode,
  t: CanvasTranslationCatalog,
): string {
  switch (layout) {
    case "infinite":
      return t.canvasPaperLayoutInfinite;
    case "a4":
      return t.canvasPaperLayoutA4;
    case "letter":
      return t.canvasPaperLayoutLetter;
  }
}

function shapeKindTranslation(
  kind: CanvasShapeKind,
  t: CanvasTranslationCatalog,
): string {
  switch (kind) {
    case "line":
      return t.canvasShapeLine;
    case "arrow":
      return t.canvasShapeArrow;
    case "rectangle":
      return t.canvasShapeRectangle;
    case "ellipse":
      return t.canvasShapeEllipse;
  }
}

function toolTranslation(
  mode: CanvasToolMode,
  t: CanvasTranslationCatalog,
): string {
  switch (mode) {
    case "select":
      return t.canvasToolSelect;
    case "pan":
      return t.canvasToolPan;
    case "pen":
      return t.canvasToolPen;
    case "highlighter":
      return t.canvasToolHighlighter;
    case "shape":
      return t.canvasToolShape;
    case "eraser":
      return t.canvasToolEraser;
    case "lasso":
      return t.canvasToolLasso;
  }
}

function commandsForDuplicateStrokes(
  strokes: readonly CanvasStroke[],
  runtime: CanvasRuntime,
): void {
  if (strokes.length === 0) {
    return;
  }
  const commands: CanvasCommand[] = strokes.map((stroke) => ({
    type: "ink/add",
    stroke: {
      ...stroke,
      id: createCanvasLocalId("ink"),
      points: stroke.points.map((point) =>
        point.length >= 3
          ? [point[0] + 24, point[1] + 24, point[2]]
          : [point[0] + 24, point[1] + 24],
      ),
    },
  }));
  runtime.execute(
    commands.length === 1
      ? commands[0]!
      : { type: "batch", label: "Duplicate Ink", commands },
    "Duplicate Ink",
  );
  runtime.setSelectedStrokeIds(
    commands.map((command) =>
      command.type === "ink/add" ? command.stroke.id : "",
    ),
  );
}
