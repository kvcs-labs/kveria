import type { LocaleId } from "@kveria/core";
import {
  CANVAS_EDGE_TYPES,
  CANVAS_LIMITS,
  CANVAS_MOTION_LIMITS,
  CANVAS_STROKE_TOOLS,
} from "./limits.ts";
import type {
  CanvasDocument,
  CanvasEdge,
  CanvasGeneratorData,
  CanvasMotionEasing,
  CanvasMotionProperty,
  CanvasMotionTarget,
  CanvasMotionTargetKind,
  CanvasMotionValue,
  CanvasNode,
  CanvasNodeStyle,
  CanvasPortDefinition,
  CanvasResourceRef,
  CanvasStroke,
  CanvasStrokePoint,
  CanvasTimeline,
} from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import {
  assertValidCanvasDocument,
  canvasUtf8ByteLength,
  isSafeRelativeVaultPath,
  isValidCanvasColor,
  isValidCanvasId,
  isValidCanvasMotionEasing,
  isValidCanvasMotionPropertyValue,
  validateCanvasDocument,
} from "./validation.ts";
import {
  canConnectCanvasNodePorts,
  getDefaultCanvasNodeRegistry,
  validateCanvasNodeData,
  type CanvasNodeRegistry,
} from "./node-registry.ts";
import {
  CanvasCommandHistory,
  applyCanvasCommand,
  stableStringify,
  type CanvasCommand,
  type CanvasDocumentChange,
  type CanvasNodePatch,
} from "./history.ts";
import { buildCanvasAgentAnnotationPlan } from "./export-hooks.ts";
import {
  createCanvasEdge,
  createCanvasStroke,
  createCanvasTimeline,
} from "./builders.ts";
import { CANVAS_MOTION_DEFAULT_FPS } from "./motion.ts";
import {
  CANVAS_MOTION_EASING_TYPES,
  CANVAS_MOTION_TARGET_KINDS,
  getCanvasMotionPropertiesForTarget,
  upsertCanvasMotionKeyframe,
} from "./motion-timeline.ts";
import {
  CANVAS_MOTION_DSL_LANGUAGE,
  parseCanvasGeneratorProgram,
  runCanvasGeneratorNode,
} from "./generator-dsl.ts";
import { exportCanvasDocument, type CanvasExportOptions } from "./export.ts";
import {
  CANVAS_EXPORT_FORMATS,
  type CanvasExportFormat,
  type CanvasExportResult,
  type CanvasExportScope,
} from "./export-types.ts";

/** Ordered read-only Canvas Agent tool names (no write approval required). */
export const CANVAS_AGENT_READ_TOOLS = [
  "canvas_get",
  "canvas_get_summary",
  "canvas_list_nodes",
  "canvas_get_selection",
  "canvas_get_node_details",
  "canvas_find_path",
  "canvas_get_timeline",
] as const;

/** Ordered write Canvas Agent tool names (require `vault:write` and approval). */
export const CANVAS_AGENT_WRITE_TOOLS = [
  "canvas_add_nodes",
  "canvas_update_node",
  "canvas_add_edges",
  "canvas_remove_nodes",
  "canvas_remove_edges",
  "canvas_group_nodes",
  "canvas_auto_layout",
  "canvas_from_evidence",
  "canvas_export",
  "canvas_annotate",
  "canvas_add_strokes",
  "canvas_add_keyframe",
  "canvas_bake_generator",
] as const;

/** Complete set of validated Canvas Agent tool names. */
export const CANVAS_AGENT_TOOL_NAMES = [
  ...CANVAS_AGENT_READ_TOOLS,
  ...CANVAS_AGENT_WRITE_TOOLS,
] as const;

/** Union of all typed Canvas Agent tool names. */
export type CanvasAgentToolName = (typeof CANVAS_AGENT_TOOL_NAMES)[number];

/** Union of read-only Canvas Agent tool names. */
export type CanvasAgentReadToolName = (typeof CANVAS_AGENT_READ_TOOLS)[number];

/** Union of write Canvas Agent tool names. */
export type CanvasAgentWriteToolName =
  (typeof CANVAS_AGENT_WRITE_TOOLS)[number];

/** Operation classification exposed to Built-in Agent and Local MCP trust metadata. */
export type CanvasAgentToolOperationKind = "vault_read" | "vault_write";

/** Trust boundary advertised for every canvas tool call. */
export const CANVAS_AGENT_TOOL_TRUST_BOUNDARY = "vault-confined-mcp" as const;

/** Hard bounds enforced on Canvas Agent tool inputs and outputs. */
export const CANVAS_AGENT_LIMITS = {
  /** Maximum serialized JSON argument payload in UTF-8 bytes. */
  maxArgumentBytes: 64 * 1024,
  /** Maximum JSON nesting depth accepted in tool arguments. */
  maxArgumentDepth: 24,
  /** Maximum JSON entries accepted in tool arguments. */
  maxArgumentEntries: 2048,
  /** Default node page size for `canvas_list_nodes`. */
  defaultListLimit: 50,
  /** Maximum node page size for `canvas_list_nodes`. */
  maxListLimit: 100,
  /** Maximum characters accepted by `canvas_list_nodes` search filter. */
  maxSearchChars: 200,
  /** Maximum selection items summarized by `canvas_get_selection`. */
  maxSelectionItems: 32,
  /** Maximum excerpt characters returned in node/selection summaries. */
  maxExcerptChars: 240,
  /** Maximum node text characters returned by `canvas_get_node_details`. */
  maxDetailTextChars: 8000,
  /** Maximum nodes added in one `canvas_add_nodes` call. */
  maxAddNodes: 32,
  /** Maximum edges added in one `canvas_add_edges` call. */
  maxAddEdges: 64,
  /** Maximum node/edge IDs removed in one call. */
  maxRemoveIds: 100,
  /** Maximum nodes grouped in one `canvas_group_nodes` call. */
  maxGroupNodes: 100,
  /** Maximum nodes repositioned by `canvas_auto_layout`. */
  maxAutoLayoutNodes: 512,
  /** Maximum evidence cards created by `canvas_from_evidence`. */
  maxFromEvidence: 16,
  /** Maximum bounded raw strokes accepted by `canvas_add_strokes`. */
  maxStrokes: 16,
  /** Maximum points accepted per bounded raw stroke. */
  maxPointsPerStroke: 512,
  /** Maximum total points accepted across one `canvas_add_strokes` call. */
  maxTotalStrokePoints: 2048,
  /** Maximum high-level annotations accepted in one `canvas_annotate` call. */
  maxAnnotations: 16,
  /** Maximum selected IDs accepted for selection-scoped export. */
  maxExportSelectionIds: 200,
  /** Default number of shortest paths returned by `canvas_find_path`. */
  defaultPathResults: 3,
  /** Maximum shortest paths returned by `canvas_find_path`. */
  maxPathResults: 5,
  /** Maximum hops explored by `canvas_find_path`. */
  maxPathHops: 12,
  /** Maximum nodes returned in `canvas_get` summary sample. */
  maxSummaryNodes: 20,
  /** Default number of tracks returned by `canvas_get_timeline`. */
  defaultTimelineTracks: 24,
  /** Maximum number of tracks returned by `canvas_get_timeline`. */
  maxTimelineTracks: 64,
  /** Default keyframe previews returned per track by `canvas_get_timeline`. */
  defaultTimelineKeyframes: 8,
  /** Maximum keyframe previews returned per track by `canvas_get_timeline`. */
  maxTimelineKeyframes: 64,
  /** Maximum markers returned by `canvas_get_timeline`. */
  maxTimelineMarkers: 32,
  /** Maximum generator nodes returned by `canvas_get_timeline`. */
  maxTimelineGenerators: 32,
} as const;

/** Machine-readable structured error codes emitted by Canvas Agent tools. */
export type CanvasAgentToolErrorCode =
  | "INVALID_ARGUMENT"
  | "INVALID_CANVAS_PATH"
  | "PATH_TRAVERSAL"
  | "SYMLINK_ESCAPE"
  | "SOURCE_READ_ONLY"
  | "CAPABILITY_DENIED"
  | "APPROVAL_REQUIRED"
  | "NOT_FOUND"
  | "INVALID_CANVAS"
  | "UNKNOWN_NODE_TYPE"
  | "INVALID_NODE_DATA"
  | "INVALID_PORT"
  | "UNSAFE_CONTENT"
  | "LIMIT_EXCEEDED"
  | "CONFLICT"
  | "UNSUPPORTED_TOOL"
  | "EXPORT_FAILED"
  | "PERSISTENCE_FAILED"
  | "INTERNAL_ERROR";

/** Structured error thrown by Canvas Agent argument validation and execution. */
export class CanvasAgentToolError extends Error {
  /** Stable machine-readable error code. */
  readonly code: CanvasAgentToolErrorCode;
  /** Safe structured diagnostic details. */
  readonly details: Readonly<Record<string, unknown>>;

  /**
   * Constructs a structured Canvas Agent tool error.
   *
   * @param code Machine-readable error code.
   * @param message Human-readable English diagnostic message.
   * @param details Optional safe diagnostic metadata.
   */
  constructor(
    code: CanvasAgentToolErrorCode,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = "CanvasAgentToolError";
    this.code = code;
    this.details = details;
  }
}

/** Structured localized approval/error copy for Canvas Agent tools. */
export interface CanvasAgentTranslationCatalog {
  readonly approvalApprove: string;
  readonly approvalToolLabel: string;
  readonly approvalTarget: string;
  readonly previewSummary: string;
  readonly previewUpdated: string;
  readonly errorPrefix: string;
  readonly toolTitles: Readonly<Record<CanvasAgentToolName, string>>;
}

const EN_CANVAS_AGENT_TRANSLATIONS: CanvasAgentTranslationCatalog = {
  approvalApprove: "Allow Canvas Agent tool",
  approvalToolLabel: "Tool",
  approvalTarget: "Canvas",
  previewSummary: "{added} added · {updated} updated · {removed} removed",
  previewUpdated: "Canvas updated",
  errorPrefix: "Canvas Agent tool failed",
  toolTitles: {
    canvas_get: "Read canvas overview",
    canvas_get_summary: "Read canvas summary",
    canvas_list_nodes: "List canvas nodes",
    canvas_get_selection: "Read active selection",
    canvas_get_node_details: "Inspect canvas node",
    canvas_find_path: "Find canvas path",
    canvas_get_timeline: "Read canvas timeline",
    canvas_add_nodes: "Add canvas nodes",
    canvas_update_node: "Update canvas node",
    canvas_add_edges: "Connect canvas nodes",
    canvas_remove_nodes: "Remove canvas nodes",
    canvas_remove_edges: "Remove canvas edges",
    canvas_group_nodes: "Group canvas nodes",
    canvas_auto_layout: "Auto-layout canvas nodes",
    canvas_from_evidence: "Create evidence nodes",
    canvas_export: "Export canvas",
    canvas_annotate: "Annotate canvas",
    canvas_add_strokes: "Add bounded canvas strokes",
    canvas_add_keyframe: "Add canvas keyframe",
    canvas_bake_generator: "Bake canvas generator",
  },
};

const ZH_CANVAS_AGENT_TRANSLATIONS: CanvasAgentTranslationCatalog = {
  approvalApprove: "允许画布 Agent 工具",
  approvalToolLabel: "工具",
  approvalTarget: "画布",
  previewSummary: "新增 {added} · 更新 {updated} · 删除 {removed}",
  previewUpdated: "画布已更新",
  errorPrefix: "画布 Agent 工具执行失败",
  toolTitles: {
    canvas_get: "读取画布概览",
    canvas_get_summary: "读取画布摘要",
    canvas_list_nodes: "列出画布节点",
    canvas_get_selection: "读取当前选区",
    canvas_get_node_details: "查看画布节点详情",
    canvas_find_path: "查找画布路径",
    canvas_get_timeline: "读取画布时间线",
    canvas_add_nodes: "添加画布节点",
    canvas_update_node: "更新画布节点",
    canvas_add_edges: "连接画布节点",
    canvas_remove_nodes: "删除画布节点",
    canvas_remove_edges: "删除画布连线",
    canvas_group_nodes: "分组画布节点",
    canvas_auto_layout: "自动布局画布节点",
    canvas_from_evidence: "创建证据节点",
    canvas_export: "导出画布",
    canvas_annotate: "标注画布",
    canvas_add_strokes: "添加受限画布笔迹",
    canvas_add_keyframe: "添加画布关键帧",
    canvas_bake_generator: "烘焙画布生成器",
  },
};

/**
 * Returns localized Canvas Agent approval and error strings.
 *
 * @param locale Active UI locale.
 * @returns Localized translation catalog.
 */
export function getCanvasAgentTranslations(
  locale: LocaleId,
): CanvasAgentTranslationCatalog {
  return locale === "zh-CN"
    ? ZH_CANVAS_AGENT_TRANSLATIONS
    : EN_CANVAS_AGENT_TRANSLATIONS;
}

/** Structured error payload returned to tool callers and Local MCP clients. */
export interface CanvasAgentToolErrorPayload {
  readonly code: CanvasAgentToolErrorCode;
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
}

/**
 * Serializes a Canvas Agent error into a safe localized structured payload.
 *
 * @param error Thrown error instance.
 * @param locale Active UI locale.
 * @returns Structured error with localized message when known.
 */
export function serializeCanvasAgentError(
  error: unknown,
  locale: LocaleId = "en",
): CanvasAgentToolErrorPayload {
  const catalog = getCanvasAgentTranslations(locale);
  if (error instanceof CanvasAgentToolError) {
    return {
      code: error.code,
      message:
        locale === "zh-CN"
          ? `${catalog.errorPrefix}: ${localizeCanvasAgentMessageZh(error)}`
          : error.message,
      details: error.details,
    };
  }
  if (error instanceof CanvasDocumentError) {
    return {
      code: mapCanvasDocumentErrorCode(error.code),
      message:
        locale === "zh-CN"
          ? `${catalog.errorPrefix}: ${error.message}`
          : error.message,
      details: { canvasCode: error.code, errors: error.errors.slice(0, 8) },
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  return {
    code: "INTERNAL_ERROR",
    message:
      locale === "zh-CN" ? `${catalog.errorPrefix}: ${message}` : message,
    details: {},
  };
}

function mapCanvasDocumentErrorCode(
  code: CanvasDocumentError["code"],
): CanvasAgentToolErrorCode {
  switch (code) {
    case "UNKNOWN_NODE_TYPE":
      return "UNKNOWN_NODE_TYPE";
    case "INVALID_PORT":
    case "INVALID_EDGE":
      return "INVALID_PORT";
    case "LIMIT_EXCEEDED":
    case "FILE_TOO_LARGE":
    case "EXPORT_TOO_LARGE":
      return "LIMIT_EXCEEDED";
    case "UNSAFE_CONTENT":
    case "INVALID_PATH":
      return "UNSAFE_CONTENT";
    case "EXPORT_CAPABILITY_UNSUPPORTED":
    case "UNSUPPORTED_EXPORT_FORMAT":
    case "RASTER_UNAVAILABLE":
    case "EMPTY_CANVAS":
    case "EMPTY_SELECTION":
      return "EXPORT_FAILED";
    case "MISSING_REFERENCE":
      return "NOT_FOUND";
    default:
      return "INVALID_CANVAS";
  }
}

function localizeCanvasAgentMessageZh(error: CanvasAgentToolError): string {
  switch (error.code) {
    case "INVALID_ARGUMENT":
      return `参数无效 (${error.message})`;
    case "INVALID_CANVAS_PATH":
      return `画布路径无效 (${error.message})`;
    case "PATH_TRAVERSAL":
      return `路径越界 (${error.message})`;
    case "SYMLINK_ESCAPE":
      return `符号链接越界 (${error.message})`;
    case "SOURCE_READ_ONLY":
      return `只读来源禁止写入 (${error.message})`;
    case "CAPABILITY_DENIED":
      return `能力被拒绝 (${error.message})`;
    case "APPROVAL_REQUIRED":
      return `需要显式批准 (${error.message})`;
    case "NOT_FOUND":
      return `未找到目标 (${error.message})`;
    case "UNKNOWN_NODE_TYPE":
      return `未知节点类型 (${error.message})`;
    case "INVALID_NODE_DATA":
      return `节点数据无效 (${error.message})`;
    case "INVALID_PORT":
      return `端口不兼容 (${error.message})`;
    case "UNSAFE_CONTENT":
      return `包含不安全内容 (${error.message})`;
    case "LIMIT_EXCEEDED":
      return `超出大小限制 (${error.message})`;
    case "CONFLICT":
      return `画布版本冲突 (${error.message})`;
    case "UNSUPPORTED_TOOL":
      return `不支持的画布工具 (${error.message})`;
    case "EXPORT_FAILED":
      return `导出失败 (${error.message})`;
    case "PERSISTENCE_FAILED":
      return `持久化失败 (${error.message})`;
    default:
      return error.message;
  }
}

/** Preview summary for approval cards and tool results. */
export interface CanvasAgentChangePreview {
  readonly summary: string;
  readonly added: number;
  readonly updated: number;
  readonly removed: number;
  readonly items: readonly CanvasDocumentChange[];
}

/** Common canvas identity metadata included in tool results. */
export interface CanvasAgentCanvasRef {
  readonly sourceRefId?: string;
  readonly relativePath: string;
  readonly documentId: string;
  readonly title?: string;
  readonly sha256?: string;
}

/** Changed element identifiers produced by a write tool. */
export interface CanvasAgentChangedIds {
  readonly nodeIds: readonly string[];
  readonly edgeIds: readonly string[];
  readonly strokeIds: readonly string[];
  readonly resourceIds: readonly string[];
}

/** Bounded node summary returned by list/selection/details tools. */
export interface CanvasAgentNodeSummary {
  readonly id: string;
  readonly type: string;
  readonly typeVersion: number;
  readonly title: string;
  readonly textExcerpt?: string;
  readonly position: { readonly x: number; readonly y: number };
  readonly size: { readonly width: number; readonly height: number };
  readonly layerId?: string;
  readonly parentId?: string;
  readonly zIndex?: number;
  readonly reference?: CanvasResourceRef;
  readonly span?: CanvasResourceRef["span"];
  readonly visualAnchor?: CanvasResourceRef["visualAnchor"];
}

/** Bounded edge summary returned by selection/find-path/node-detail tools. */
export interface CanvasAgentEdgeSummary {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly sourcePort?: string;
  readonly targetPort?: string;
  readonly type: string;
  readonly label?: string;
  readonly dataType?: string;
  readonly layerId?: string;
}

/** Bounded stroke summary returned by selection tools. */
export interface CanvasAgentStrokeSummary {
  readonly id: string;
  readonly layerId: string;
  readonly tool: string;
  readonly color: string;
  readonly width: number;
  readonly opacity: number;
  readonly pointCount: number;
  readonly target?: CanvasStroke["target"];
}

/** Explicit active selection context passed to tools (never inferred from DOM). */
export interface CanvasAgentSelectionContext {
  readonly nodeIds?: readonly string[];
  readonly edgeIds?: readonly string[];
  readonly strokeIds?: readonly string[];
  readonly summary?: string;
}

/** Target metadata accepted by every Canvas Agent tool. */
export interface CanvasAgentToolTarget {
  readonly canvasPath?: string;
  readonly sourceRefId?: string;
  readonly expectedSha256?: string;
}

/** Callback persisting a canvas export through the host. */
export type CanvasAgentExportPersister = (request: {
  readonly result: CanvasExportResult;
  readonly requestedPath?: string;
  readonly fileName: string;
  readonly format: CanvasExportFormat;
  readonly scope: CanvasExportScope;
  readonly sourceCanvasRelativePath: string;
}) => Promise<{
  readonly relativePath: string;
  readonly sourceRefId?: string;
  readonly filePath?: string;
  readonly sha256?: string;
  readonly renamed?: boolean;
  readonly hiddenByGlob?: boolean;
  readonly globWarning?: string;
}>;

/** Runtime context supplied by Built-in Agent or Local MCP host adapters. */
export interface CanvasAgentToolContext {
  /** Validated current `.kvcanvas` document. */
  readonly document: CanvasDocument;
  /** Target canvas identity metadata. */
  readonly canvas: {
    readonly sourceRefId?: string;
    readonly relativePath: string;
    readonly documentId?: string;
    readonly sha256?: string;
  };
  /** Explicit bounded active selection passed by the host. */
  readonly selection?: CanvasAgentSelectionContext;
  /** Optional custom node registry; defaults to bundled definitions. */
  readonly registry?: CanvasNodeRegistry;
  /** Active locale for localized previews/warnings. */
  readonly locale?: LocaleId;
  /** Host export persistence callback invoked by `canvas_export`. */
  readonly exportCanvas?: CanvasAgentExportPersister;
}

/** Tool-specific bounded payload returned in `CanvasAgentToolResult.data`. */
export type CanvasAgentToolData = Readonly<Record<string, unknown>>;

/** Complete bounded result returned by `executeCanvasAgentTool`. */
export interface CanvasAgentToolResult {
  readonly ok: true;
  readonly tool: CanvasAgentToolName;
  readonly canvas: CanvasAgentCanvasRef;
  readonly changed: CanvasAgentChangedIds;
  readonly changes: readonly CanvasDocumentChange[];
  readonly undoable: boolean;
  readonly undoCommandIds: readonly string[];
  readonly warnings: readonly string[];
  readonly preview?: CanvasAgentChangePreview;
  readonly data: CanvasAgentToolData;
}

/** Execution output returned by `executeCanvasAgentTool`. */
export interface CanvasAgentToolExecution {
  readonly tool: CanvasAgentToolName;
  readonly result: CanvasAgentToolResult;
  /** Next validated document for write tools; absent for read-only tools. */
  readonly nextDocument?: CanvasDocument;
  /** Single undoable command for write tools; absent for read-only tools. */
  readonly command?: CanvasCommand;
  /** Whether host should persist and commit `nextDocument`. */
  readonly mutates: boolean;
}

/** JSON Schema descriptor for one Canvas Agent tool. */
export interface CanvasAgentToolDescriptor {
  readonly name: CanvasAgentToolName;
  readonly title: string;
  readonly description: string;
  readonly operationKind: CanvasAgentToolOperationKind;
  readonly capability: "vault:read" | "vault:write";
  readonly requiresApproval: boolean;
  readonly trustBoundary: typeof CANVAS_AGENT_TOOL_TRUST_BOUNDARY;
  readonly parametersSchema: Readonly<Record<string, unknown>>;
}

const TARGET_SCHEMA_PROPERTIES = {
  canvasPath: {
    type: "string",
    description:
      "Optional safe Vault-relative .kvcanvas path; defaults to the active canvas context.",
  },
  sourceRefId: {
    type: "string",
    description: "Optional SourceRef.id confining the target canvas.",
  },
  expectedSha256: {
    type: "string",
    pattern: "^[0-9a-fA-F]{64}$",
    description: "Optional optimistic concurrency SHA-256 of the canvas file.",
  },
} as const;

const REFERENCE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["sourceRefId", "path"],
  properties: {
    sourceRefId: { type: "string" },
    path: { type: "string" },
    docId: { type: "string" },
    sha256: { type: "string" },
    span: {
      type: "object",
      additionalProperties: false,
      properties: {
        charStart: { type: "integer", minimum: 0 },
        charEnd: { type: "integer", minimum: 0 },
        quote: { type: "string" },
        quoteSha256: { type: "string" },
        blockId: { type: ["string", "null"] },
      },
    },
    visualAnchor: {
      type: "object",
      additionalProperties: false,
      properties: {
        anchorId: { type: "string" },
        pageOrEntry: { type: ["string", "number"] },
        bbox: {
          type: "object",
          additionalProperties: false,
          properties: {
            x: { type: "number" },
            y: { type: "number" },
            width: { type: "number" },
            height: { type: "number" },
          },
        },
      },
    },
  },
} as const;

const COORDINATE_SCHEMA = { type: "number" } as const;

const NODE_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["type"],
  properties: {
    id: { type: "string" },
    type: { type: "string" },
    position: {
      type: "object",
      additionalProperties: false,
      properties: { x: COORDINATE_SCHEMA, y: COORDINATE_SCHEMA },
    },
    size: {
      type: "object",
      additionalProperties: false,
      properties: { width: COORDINATE_SCHEMA, height: COORDINATE_SCHEMA },
    },
    layerId: { type: "string" },
    parentId: { type: "string" },
    zIndex: { type: "integer" },
    data: { type: "object" },
    style: { type: "object" },
  },
} as const;

const EDGE_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["source", "target"],
  properties: {
    id: { type: "string" },
    source: { type: "string" },
    target: { type: "string" },
    sourcePort: { type: "string" },
    targetPort: { type: "string" },
    type: { type: "string", enum: [...CANVAS_EDGE_TYPES] },
    label: { type: "string" },
    dataType: { type: "string" },
    layerId: { type: "string" },
    style: { type: "object" },
  },
} as const;

function buildToolDescriptor(
  name: CanvasAgentToolName,
  description: string,
  properties: Readonly<Record<string, unknown>>,
  required: readonly string[] = [],
): CanvasAgentToolDescriptor {
  const isWrite = (CANVAS_AGENT_WRITE_TOOLS as readonly string[]).includes(
    name,
  );
  const en = EN_CANVAS_AGENT_TRANSLATIONS.toolTitles[name];
  return {
    name,
    title: en,
    description,
    operationKind: isWrite ? "vault_write" : "vault_read",
    capability: isWrite ? "vault:write" : "vault:read",
    requiresApproval: isWrite,
    trustBoundary: CANVAS_AGENT_TOOL_TRUST_BOUNDARY,
    parametersSchema: {
      type: "object",
      additionalProperties: false,
      ...(required.length > 0 ? { required: [...required] } : {}),
      properties: {
        ...TARGET_SCHEMA_PROPERTIES,
        ...properties,
      },
    },
  };
}

/** Deterministic tool descriptors shared by Built-in Agent and Local MCP. */
export const CANVAS_AGENT_TOOL_DESCRIPTORS: readonly CanvasAgentToolDescriptor[] =
  [
    buildToolDescriptor(
      "canvas_get",
      "Read a bounded overview of the active canvas (counts, layers, selection, node type summary).",
      {
        maxNodes: {
          type: "integer",
          minimum: 0,
          maximum: CANVAS_AGENT_LIMITS.maxSummaryNodes,
        },
      },
    ),
    buildToolDescriptor(
      "canvas_get_summary",
      "Read a bounded summary of the active canvas, including counts and selection context.",
      {
        maxNodes: {
          type: "integer",
          minimum: 0,
          maximum: CANVAS_AGENT_LIMITS.maxSummaryNodes,
        },
      },
    ),
    buildToolDescriptor(
      "canvas_list_nodes",
      "List canvas nodes with bounded pagination, optional type/layer/search filters and text excerpts.",
      {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: CANVAS_AGENT_LIMITS.maxListLimit,
        },
        offset: { type: "integer", minimum: 0 },
        type: { type: "string" },
        layerId: { type: "string" },
        search: {
          type: "string",
          maxLength: CANVAS_AGENT_LIMITS.maxSearchChars,
        },
      },
    ),
    buildToolDescriptor(
      "canvas_get_selection",
      "Read the explicit active canvas selection context supplied by the host (bounded node/edge/stroke summaries).",
      {
        maxItems: {
          type: "integer",
          minimum: 1,
          maximum: CANVAS_AGENT_LIMITS.maxSelectionItems,
        },
      },
    ),
    buildToolDescriptor(
      "canvas_get_node_details",
      "Inspect one canvas node with bounded data, resource reference, K-5 span, visual anchor, ports and incident edges.",
      {
        nodeId: { type: "string" },
        includeEdges: { type: "boolean" },
      },
      ["nodeId"],
    ),
    buildToolDescriptor(
      "canvas_find_path",
      "Find bounded shortest paths between two canvas nodes over directed or undirected edges.",
      {
        fromNodeId: { type: "string" },
        toNodeId: { type: "string" },
        maxHops: {
          type: "integer",
          minimum: 1,
          maximum: CANVAS_AGENT_LIMITS.maxPathHops,
        },
        maxPaths: {
          type: "integer",
          minimum: 1,
          maximum: CANVAS_AGENT_LIMITS.maxPathResults,
        },
        direction: { type: "string", enum: ["any", "directed"] },
      },
      ["fromNodeId", "toNodeId"],
    ),
    buildToolDescriptor(
      "canvas_get_timeline",
      "Read a bounded motion timeline summary (fps, duration, loop, markers, bounded tracks/keyframes) and generator node metadata.",
      {
        maxTracks: {
          type: "integer",
          minimum: 1,
          maximum: CANVAS_AGENT_LIMITS.maxTimelineTracks,
        },
        maxKeyframes: {
          type: "integer",
          minimum: 1,
          maximum: CANVAS_AGENT_LIMITS.maxTimelineKeyframes,
        },
      },
    ),
    buildToolDescriptor(
      "canvas_add_nodes",
      `Add up to ${CANVAS_AGENT_LIMITS.maxAddNodes} typed, registry-validated nodes with finite coordinates and safe Vault resource references.`,
      {
        nodes: {
          type: "array",
          minItems: 1,
          maxItems: CANVAS_AGENT_LIMITS.maxAddNodes,
          items: NODE_INPUT_SCHEMA,
        },
      },
      ["nodes"],
    ),
    buildToolDescriptor(
      "canvas_update_node",
      "Update one existing canvas node's position, size, typed data fields, layer, parent, ports or style.",
      {
        nodeId: { type: "string" },
        position: {
          type: "object",
          additionalProperties: false,
          properties: { x: COORDINATE_SCHEMA, y: COORDINATE_SCHEMA },
        },
        size: {
          type: "object",
          additionalProperties: false,
          properties: { width: COORDINATE_SCHEMA, height: COORDINATE_SCHEMA },
        },
        data: { type: "object" },
        layerId: { type: "string" },
        parentId: { type: ["string", "null"] },
        style: { type: "object" },
        ports: { type: "array", items: { type: "object" } },
      },
      ["nodeId"],
    ),
    buildToolDescriptor(
      "canvas_add_edges",
      `Connect existing nodes with up to ${CANVAS_AGENT_LIMITS.maxAddEdges} validated, port-compatible edges.`,
      {
        edges: {
          type: "array",
          minItems: 1,
          maxItems: CANVAS_AGENT_LIMITS.maxAddEdges,
          items: EDGE_INPUT_SCHEMA,
        },
      },
      ["edges"],
    ),
    buildToolDescriptor(
      "canvas_remove_nodes",
      "Remove up to 100 canvas nodes and their incident edges/strokes in one undoable command.",
      {
        nodeIds: {
          type: "array",
          minItems: 1,
          maxItems: CANVAS_AGENT_LIMITS.maxRemoveIds,
          items: { type: "string" },
        },
      },
      ["nodeIds"],
    ),
    buildToolDescriptor(
      "canvas_remove_edges",
      "Remove up to 100 canvas edges in one undoable command.",
      {
        edgeIds: {
          type: "array",
          minItems: 1,
          maxItems: CANVAS_AGENT_LIMITS.maxRemoveIds,
          items: { type: "string" },
        },
      },
      ["edgeIds"],
    ),
    buildToolDescriptor(
      "canvas_group_nodes",
      "Create a group node and parent up to 100 existing nodes under it.",
      {
        nodeIds: {
          type: "array",
          minItems: 1,
          maxItems: CANVAS_AGENT_LIMITS.maxGroupNodes,
          items: { type: "string" },
        },
        title: { type: "string" },
        id: { type: "string" },
        color: { type: "string" },
        collapsed: { type: "boolean" },
        position: {
          type: "object",
          properties: { x: COORDINATE_SCHEMA, y: COORDINATE_SCHEMA },
        },
        size: {
          type: "object",
          properties: { width: COORDINATE_SCHEMA, height: COORDINATE_SCHEMA },
        },
      },
      ["nodeIds", "title"],
    ),
    buildToolDescriptor(
      "canvas_auto_layout",
      "Deterministically reposition canvas nodes into a horizontal, vertical or grid layout.",
      {
        direction: {
          type: "string",
          enum: ["horizontal", "vertical", "grid"],
        },
        spacing: { type: "number" },
        nodeIds: {
          type: "array",
          maxItems: CANVAS_AGENT_LIMITS.maxAutoLayoutNodes,
          items: { type: "string" },
        },
      },
    ),
    buildToolDescriptor(
      "canvas_from_evidence",
      `Create up to ${CANVAS_AGENT_LIMITS.maxFromEvidence} evidence nodes preserving sourceRefId, relative paths, K-5 spans and visual anchor refs.`,
      {
        items: {
          type: "array",
          minItems: 1,
          maxItems: CANVAS_AGENT_LIMITS.maxFromEvidence,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["text", "reference"],
            properties: {
              id: { type: "string" },
              title: { type: "string" },
              text: { type: "string" },
              citation: { type: "string" },
              reference: REFERENCE_SCHEMA,
              position: {
                type: "object",
                additionalProperties: false,
                properties: { x: COORDINATE_SCHEMA, y: COORDINATE_SCHEMA },
              },
            },
          },
        },
        layout: { type: "string", enum: ["vertical", "horizontal"] },
        startPosition: {
          type: "object",
          additionalProperties: false,
          properties: { x: COORDINATE_SCHEMA, y: COORDINATE_SCHEMA },
        },
      },
      ["items"],
    ),
    buildToolDescriptor(
      "canvas_export",
      "Export the active or selected canvas content to a safe Vault-relative file path via capability-aware adapters.",
      {
        format: { type: "string", enum: [...CANVAS_EXPORT_FORMATS] },
        fileName: { type: "string" },
        relativePath: { type: "string" },
        scope: { type: "string", enum: ["canvas", "selection"] },
        theme: { type: "string", enum: ["light", "dark", "auto"] },
        background: { type: "string" },
        scale: { type: "integer", enum: [1, 2] },
        title: { type: "string" },
      },
      ["format"],
    ),
    buildToolDescriptor(
      "canvas_annotate",
      "Create bounded high-level Ink annotations (highlight, circle, arrow, underline, box) targeting nodes, edges or explicit regions.",
      {
        annotations: {
          type: "array",
          minItems: 1,
          maxItems: CANVAS_AGENT_LIMITS.maxAnnotations,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["shape", "target"],
            properties: {
              id: { type: "string" },
              shape: {
                type: "string",
                enum: ["highlight", "circle", "arrow", "underline", "box"],
              },
              target: {
                type: "object",
                additionalProperties: false,
                required: ["kind"],
                properties: {
                  kind: { type: "string", enum: ["node", "edge", "region"] },
                  id: { type: "string" },
                  box: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      x: COORDINATE_SCHEMA,
                      y: COORDINATE_SCHEMA,
                      width: COORDINATE_SCHEMA,
                      height: COORDINATE_SCHEMA,
                    },
                  },
                },
              },
              layerId: { type: "string" },
              color: { type: "string" },
              width: { type: "number" },
              opacity: { type: "number" },
              tool: { type: "string", enum: [...CANVAS_STROKE_TOOLS] },
              label: { type: "string" },
            },
          },
        },
      },
      ["annotations"],
    ),
    buildToolDescriptor(
      "canvas_add_strokes",
      `Add bounded raw Ink strokes (max ${CANVAS_AGENT_LIMITS.maxStrokes} strokes, ${CANVAS_AGENT_LIMITS.maxPointsPerStroke} points each) with finite coordinates and allowlisted colors.`,
      {
        strokes: {
          type: "array",
          minItems: 1,
          maxItems: CANVAS_AGENT_LIMITS.maxStrokes,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["points"],
            properties: {
              id: { type: "string" },
              layerId: { type: "string" },
              tool: { type: "string", enum: [...CANVAS_STROKE_TOOLS] },
              color: { type: "string" },
              width: { type: "number" },
              opacity: { type: "number" },
              points: {
                type: "array",
                minItems: 2,
                maxItems: CANVAS_AGENT_LIMITS.maxPointsPerStroke,
                items: {
                  type: "array",
                  minItems: 2,
                  maxItems: 3,
                  items: { type: "number" },
                },
              },
              target: { type: "object" },
            },
          },
        },
      },
      ["strokes"],
    ),
    buildToolDescriptor(
      "canvas_add_keyframe",
      "Insert or update one motion keyframe on a validated timeline track for a node, edge, stroke, layer or camera target.",
      {
        target: {
          type: "object",
          additionalProperties: false,
          required: ["kind"],
          properties: {
            kind: {
              type: "string",
              enum: [...CANVAS_MOTION_TARGET_KINDS],
            },
            id: { type: "string" },
          },
        },
        property: { type: "string" },
        timeMs: {
          type: "number",
          minimum: 0,
          maximum: CANVAS_MOTION_LIMITS.maxDurationMs,
        },
        value: { type: ["number", "string", "boolean"] },
        easing: {
          type: "object",
          additionalProperties: false,
          required: ["type"],
          properties: {
            type: {
              type: "string",
              enum: [...CANVAS_MOTION_EASING_TYPES],
            },
            bezier: {
              type: "array",
              minItems: 4,
              maxItems: 4,
              items: { type: "number" },
            },
          },
        },
        id: { type: "string" },
      },
      ["target", "property", "timeMs", "value"],
    ),
    buildToolDescriptor(
      "canvas_bake_generator",
      "Deterministically bake a built-in DSL generator node into a generator/bake command. Plugin generator engines fail closed in the core tool path.",
      {
        generatorNodeId: { type: "string" },
        timeMs: {
          type: "number",
          minimum: 0,
          maximum: CANVAS_MOTION_LIMITS.maxDurationMs,
        },
      },
      ["generatorNodeId"],
    ),
  ];

const descriptorByName = new Map(
  CANVAS_AGENT_TOOL_DESCRIPTORS.map((descriptor) => [
    descriptor.name,
    descriptor,
  ]),
);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(
  code: CanvasAgentToolErrorCode,
  message: string,
  details: Readonly<Record<string, unknown>> = {},
): never {
  throw new CanvasAgentToolError(code, message, details);
}

function assertAllowedKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) {
      fail(
        "INVALID_ARGUMENT",
        `${path} contains unsupported property "${key}".`,
        { path, property: key },
      );
    }
  }
}

function assertPlainObject(
  value: unknown,
  path: string,
): Record<string, unknown> {
  if (!isPlainRecord(value)) {
    fail("INVALID_ARGUMENT", `${path} must be a plain object.`, { path });
  }
  return value;
}

function assertArray(
  value: unknown,
  path: string,
  min: number,
  max: number,
): readonly unknown[] {
  if (!Array.isArray(value)) {
    fail("INVALID_ARGUMENT", `${path} must be an array.`, { path });
  }
  if (value.length < min) {
    fail("INVALID_ARGUMENT", `${path} must contain at least ${min} item(s).`, {
      path,
    });
  }
  if (value.length > max) {
    fail("LIMIT_EXCEEDED", `${path} must not exceed ${max} items.`, {
      path,
      max,
    });
  }
  return value;
}

function assertString(
  value: unknown,
  path: string,
  options: {
    readonly minLength?: number;
    readonly maxLength?: number;
    readonly allowEmpty?: boolean;
    readonly pattern?: RegExp;
  } = {},
): string {
  if (typeof value !== "string") {
    fail("INVALID_ARGUMENT", `${path} must be a string.`, { path });
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    fail("UNSAFE_CONTENT", `${path} contains forbidden control characters.`, {
      path,
    });
  }
  const minLength = options.minLength ?? 0;
  if (
    value.length < minLength ||
    (options.allowEmpty === false && value.length === 0)
  ) {
    fail("INVALID_ARGUMENT", `${path} must not be empty.`, { path });
  }
  const maxLength = options.maxLength;
  if (maxLength !== undefined && value.length > maxLength) {
    fail("LIMIT_EXCEEDED", `${path} must not exceed ${maxLength} characters.`, {
      path,
      maxLength,
    });
  }
  if (options.pattern !== undefined && !options.pattern.test(value)) {
    fail("INVALID_ARGUMENT", `${path} has an invalid format.`, { path });
  }
  return value;
}

function assertBoolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") {
    fail("INVALID_ARGUMENT", `${path} must be a boolean.`, { path });
  }
  return value;
}

function assertFiniteNumber(
  value: unknown,
  path: string,
  options: {
    readonly min?: number;
    readonly max?: number;
    readonly integer?: boolean;
  } = {},
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail("INVALID_ARGUMENT", `${path} must be a finite number.`, { path });
  }
  if (options.integer === true && !Number.isInteger(value)) {
    fail("INVALID_ARGUMENT", `${path} must be an integer.`, { path });
  }
  if (options.min !== undefined && value < options.min) {
    fail("INVALID_ARGUMENT", `${path} must be >= ${options.min}.`, {
      path,
      min: options.min,
    });
  }
  if (options.max !== undefined && value > options.max) {
    fail("LIMIT_EXCEEDED", `${path} must be <= ${options.max}.`, {
      path,
      max: options.max,
    });
  }
  return value;
}

function assertCoordinate(value: unknown, path: string): number {
  return assertFiniteNumber(value, path, {
    min: -CANVAS_LIMITS.maxCoordinate,
    max: CANVAS_LIMITS.maxCoordinate,
  });
}

function readPoint(
  value: unknown,
  path: string,
): { readonly x: number; readonly y: number } {
  const record = assertPlainObject(value, path);
  assertAllowedKeys(record, ["x", "y"], path);
  if (record.x === undefined || record.y === undefined) {
    fail("INVALID_ARGUMENT", `${path} requires finite x and y.`, { path });
  }
  return {
    x: assertCoordinate(record.x, `${path}.x`),
    y: assertCoordinate(record.y, `${path}.y`),
  };
}

function readSize(
  value: unknown,
  path: string,
): { readonly width: number; readonly height: number } {
  const record = assertPlainObject(value, path);
  assertAllowedKeys(record, ["width", "height"], path);
  if (record.width === undefined || record.height === undefined) {
    fail("INVALID_ARGUMENT", `${path} requires positive width and height.`, {
      path,
    });
  }
  return {
    width: assertFiniteNumber(record.width, `${path}.width`, {
      min: 1,
      max: CANVAS_LIMITS.maxNodeSize,
    }),
    height: assertFiniteNumber(record.height, `${path}.height`, {
      min: 1,
      max: CANVAS_LIMITS.maxNodeSize,
    }),
  };
}

function assertNoUnsafeScheme(value: string, path: string): void {
  if (
    /javascript\s*:/i.test(value) ||
    /vbscript\s*:/i.test(value) ||
    /data\s*:\s*text\/html/i.test(value) ||
    /<\s*script\b/i.test(value)
  ) {
    fail(
      "UNSAFE_CONTENT",
      `${path} must not contain HTML/scripts or unsafe URI schemes.`,
      { path },
    );
  }
}

function assertSafeText(
  value: unknown,
  path: string,
  maxLength: number,
  options: { readonly allowEmpty?: boolean } = {},
): string {
  const text = assertString(value, path, {
    maxLength,
    ...(options.allowEmpty === false ? { allowEmpty: false } : {}),
  });
  assertNoUnsafeScheme(text, path);
  return text;
}

function assertSafeId(
  value: unknown,
  path: string,
  allowAutogenerated = false,
): string {
  if (typeof value !== "string" || !isValidCanvasId(value)) {
    fail("INVALID_ARGUMENT", `${path} must be a valid identifier.`, { path });
  }
  if (!allowAutogenerated && value.length === 0) {
    fail("INVALID_ARGUMENT", `${path} must be a non-empty identifier.`, {
      path,
    });
  }
  return value;
}

function assertSafeColor(value: unknown, path: string): string {
  if (!isValidCanvasColor(value)) {
    fail("INVALID_ARGUMENT", `${path} must be an allowlisted safe color.`, {
      path,
    });
  }
  return value;
}

function assertSafeCanvasPath(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    fail(
      "INVALID_CANVAS_PATH",
      "canvasPath must be a non-empty Vault-relative path.",
    );
  }
  if (
    value.includes("..") ||
    value.startsWith("/") ||
    value.startsWith("\\") ||
    /^[A-Za-z]:/.test(value)
  ) {
    fail(
      "PATH_TRAVERSAL",
      "canvasPath must not contain traversal, absolute host paths or drive letters.",
      { canvasPath: value.slice(0, 200) },
    );
  }
  if (!isSafeRelativeVaultPath(value as unknown)) {
    fail(
      "INVALID_CANVAS_PATH",
      "canvasPath must be a safe relative Vault path.",
      { canvasPath: value.slice(0, 200) },
    );
  }
  if (!value.toLowerCase().endsWith(".kvcanvas")) {
    fail("INVALID_CANVAS_PATH", "canvasPath must reference a .kvcanvas file.", {
      canvasPath: value.slice(0, 200),
    });
  }
  return value;
}

function assertSafeSourceRefId(value: unknown, path: string): string {
  if (
    typeof value !== "string" ||
    !isValidCanvasId(value) ||
    value.length > 128
  ) {
    fail("INVALID_ARGUMENT", `${path} must be a valid SourceRef id.`, { path });
  }
  return value;
}

function assertExpectedSha256(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-fA-F]{64}$/.test(value)) {
    fail(
      "INVALID_ARGUMENT",
      "expectedSha256 must be a 64-character hex SHA-256 digest.",
    );
  }
  return value.toLowerCase();
}

function validateArgumentEnvelope(args: unknown): Record<string, unknown> {
  if (!isPlainRecord(args)) {
    fail("INVALID_ARGUMENT", "Tool arguments must be a JSON object.");
  }
  const checkValue = (
    value: unknown,
    path: string,
    depth: number,
    entriesRef: { count: number },
  ): void => {
    if (depth > CANVAS_AGENT_LIMITS.maxArgumentDepth) {
      fail("LIMIT_EXCEEDED", `${path} exceeds maximum nesting depth.`);
    }
    if (
      value === null ||
      typeof value === "boolean" ||
      typeof value === "number"
    ) {
      if (typeof value === "number" && !Number.isFinite(value)) {
        fail(
          "INVALID_ARGUMENT",
          `${path} must not contain non-finite numbers.`,
        );
      }
      return;
    }
    if (typeof value === "string") {
      assertString(value, path, {
        maxLength: CANVAS_LIMITS.maxTextChars,
      });
      return;
    }
    if (typeof value !== "object") {
      fail("INVALID_ARGUMENT", `${path} must contain only JSON values.`);
    }
    entriesRef.count += 1;
    if (entriesRef.count > CANVAS_AGENT_LIMITS.maxArgumentEntries) {
      fail("LIMIT_EXCEEDED", "Tool arguments exceed maximum entry count.");
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        checkValue(item, `${path}[${index}]`, depth + 1, entriesRef);
      });
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        fail(
          "UNSAFE_CONTENT",
          `Tool arguments contain forbidden key "${key}".`,
        );
      }
      checkValue(child, `${path}.${key}`, depth + 1, entriesRef);
    }
  };
  checkValue(args, "arguments", 0, { count: 0 });
  if (
    canvasUtf8ByteLength(JSON.stringify(args)) >
    CANVAS_AGENT_LIMITS.maxArgumentBytes
  ) {
    fail(
      "LIMIT_EXCEEDED",
      `Tool arguments exceed ${CANVAS_AGENT_LIMITS.maxArgumentBytes} UTF-8 bytes.`,
    );
  }
  return args;
}

/**
 * Validates shared target metadata (`canvasPath`, `sourceRefId`, `expectedSha256`)
 * from raw tool arguments before host path resolution.
 *
 * @param args Raw tool argument object.
 * @returns Validated target metadata.
 * @throws {CanvasAgentToolError} If a target field is malformed or unsafe.
 */
export function extractCanvasAgentToolTarget(
  args: Record<string, unknown>,
): CanvasAgentToolTarget {
  const canvasPath =
    args.canvasPath !== undefined
      ? assertSafeCanvasPath(args.canvasPath)
      : undefined;
  const sourceRefId =
    args.sourceRefId !== undefined
      ? assertSafeSourceRefId(args.sourceRefId, "sourceRefId")
      : undefined;
  const expectedSha256 =
    args.expectedSha256 !== undefined
      ? assertExpectedSha256(args.expectedSha256)
      : undefined;
  return {
    ...(canvasPath !== undefined ? { canvasPath } : {}),
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
    ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
  };
}

function truncateText(value: string, maxChars: number): string {
  return value.length <= maxChars ? value : `${value.slice(0, maxChars - 1)}…`;
}

function nodeTitle(node: CanvasNode): string {
  const data = node.data;
  for (const key of ["title", "text", "citation", "excerpt", "quote", "alt"]) {
    const value = data[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return truncateText(value.trim(), 120);
    }
  }
  return node.id;
}

function nodeTextExcerpt(node: CanvasNode): string | undefined {
  for (const key of ["text", "excerpt", "quote", "citation", "alt", "title"]) {
    const value = node.data[key];
    if (typeof value === "string" && value.length > 0) {
      return truncateText(value, CANVAS_AGENT_LIMITS.maxExcerptChars);
    }
  }
  return undefined;
}

function nodeReference(node: CanvasNode): CanvasResourceRef | undefined {
  const raw = node.data.reference;
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  return raw as unknown as CanvasResourceRef;
}

function summarizeNode(node: CanvasNode): CanvasAgentNodeSummary {
  const reference = nodeReference(node);
  return {
    id: node.id,
    type: node.type,
    typeVersion: node.typeVersion,
    title: nodeTitle(node),
    ...(nodeTextExcerpt(node) !== undefined
      ? { textExcerpt: nodeTextExcerpt(node) }
      : {}),
    position: { x: node.position.x, y: node.position.y },
    size: { width: node.size.width, height: node.size.height },
    ...(node.layerId !== undefined ? { layerId: node.layerId } : {}),
    ...(node.parentId !== undefined ? { parentId: node.parentId } : {}),
    ...(node.zIndex !== undefined ? { zIndex: node.zIndex } : {}),
    ...(reference !== undefined ? { reference } : {}),
    ...(reference?.span !== undefined ? { span: reference.span } : {}),
    ...(reference?.visualAnchor !== undefined
      ? { visualAnchor: reference.visualAnchor }
      : {}),
  };
}

function summarizeEdge(edge: CanvasEdge): CanvasAgentEdgeSummary {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    ...(edge.sourcePort !== undefined ? { sourcePort: edge.sourcePort } : {}),
    ...(edge.targetPort !== undefined ? { targetPort: edge.targetPort } : {}),
    type: edge.type,
    ...(edge.label !== undefined
      ? { label: truncateText(edge.label, 160) }
      : {}),
    ...(edge.dataType !== undefined ? { dataType: edge.dataType } : {}),
    ...(edge.layerId !== undefined ? { layerId: edge.layerId } : {}),
  };
}

function summarizeStroke(stroke: CanvasStroke): CanvasAgentStrokeSummary {
  return {
    id: stroke.id,
    layerId: stroke.layerId,
    tool: stroke.tool,
    color: stroke.color,
    width: stroke.width,
    opacity: stroke.opacity,
    pointCount: stroke.points.length,
    ...(stroke.target !== undefined ? { target: stroke.target } : {}),
  };
}

/** Bounded explicit canvas selection summary used by UI chips and tool context. */
export interface CanvasAgentSelectionSummary {
  readonly nodeIds: readonly string[];
  readonly edgeIds: readonly string[];
  readonly strokeIds: readonly string[];
  readonly summary: string;
  readonly nodes: readonly CanvasAgentNodeSummary[];
  readonly edges: readonly CanvasAgentEdgeSummary[];
  readonly strokes: readonly CanvasAgentStrokeSummary[];
}

/**
 * Builds a bounded explicit selection summary from a validated canvas document
 * without touching DOM or host state.
 *
 * @param document Current validated canvas document.
 * @param selection Explicit selected node/edge/stroke identifiers.
 * @param maxItems Maximum items retained per kind (bounded by `CANVAS_AGENT_LIMITS.maxSelectionItems`).
 * @returns Bounded selection summary with IDs, excerpts, references and a one-line summary.
 */
export function buildCanvasSelectionSummary(
  document: CanvasDocument,
  selection: {
    readonly nodeIds?: readonly string[];
    readonly edgeIds?: readonly string[];
    readonly strokeIds?: readonly string[];
  },
  maxItems: number = CANVAS_AGENT_LIMITS.maxSelectionItems,
): CanvasAgentSelectionSummary {
  const limit = Math.max(
    1,
    Math.min(
      CANVAS_AGENT_LIMITS.maxSelectionItems,
      Number.isFinite(maxItems) ? Math.floor(maxItems) : 16,
    ),
  );
  const validIds = (
    raw: readonly string[] | undefined,
    known: ReadonlySet<string>,
  ): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const id of raw ?? []) {
      if (typeof id === "string" && known.has(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
      if (out.length >= limit) {
        break;
      }
    }
    return out;
  };
  const nodeMap = new Map(
    document.nodes.map((node) => [node.id, node] as const),
  );
  const edgeMap = new Map(
    document.edges.map((edge) => [edge.id, edge] as const),
  );
  const strokeMap = new Map(
    document.strokes.map((stroke) => [stroke.id, stroke] as const),
  );
  const nodeIds = validIds(selection.nodeIds, new Set(nodeMap.keys()));
  const edgeIds = validIds(selection.edgeIds, new Set(edgeMap.keys()));
  const strokeIds = validIds(selection.strokeIds, new Set(strokeMap.keys()));
  const nodes = nodeIds.map((id) => summarizeNode(nodeMap.get(id)!));
  const edges = edgeIds.map((id) => summarizeEdge(edgeMap.get(id)!));
  const strokes = strokeIds.map((id) => summarizeStroke(strokeMap.get(id)!));
  const parts: string[] = [];
  for (const node of nodes.slice(0, 4)) {
    parts.push(
      `${node.type}:${node.title}${node.textExcerpt !== undefined && node.textExcerpt !== node.title ? ` — ${node.textExcerpt}` : ""}`,
    );
  }
  for (const edge of edges.slice(0, 2)) {
    parts.push(
      `edge:${edge.source}->${edge.target}${edge.label !== undefined ? ` (${edge.label})` : ""}`,
    );
  }
  for (const stroke of strokes.slice(0, 2)) {
    parts.push(`ink:${stroke.tool}(${stroke.pointCount} pts)`);
  }
  const summary =
    parts.length > 0
      ? truncateText(parts.join(" | "), 320)
      : "No canvas selection";
  return { nodeIds, edgeIds, strokeIds, summary, nodes, edges, strokes };
}

function buildChangePreview(
  changes: readonly CanvasDocumentChange[],
  locale: LocaleId,
): CanvasAgentChangePreview {
  const catalog = getCanvasAgentTranslations(locale);
  let added = 0;
  let updated = 0;
  let removed = 0;
  for (const change of changes) {
    if (change.action === "added") {
      added += 1;
    } else if (change.action === "updated") {
      updated += 1;
    } else {
      removed += 1;
    }
  }
  const summary =
    changes.length === 0
      ? catalog.previewUpdated
      : catalog.previewSummary
          .replace("{added}", String(added))
          .replace("{updated}", String(updated))
          .replace("{removed}", String(removed));
  return {
    summary,
    added,
    updated,
    removed,
    items: changes.slice(0, 40),
  };
}

/** Structured approval metadata produced for inline approval cards. */
export interface CanvasAgentApprovalSummary {
  readonly toolName: CanvasAgentToolName;
  readonly toolTitle: string;
  readonly operationKind: CanvasAgentToolOperationKind;
  readonly capability: "vault:read" | "vault:write";
  readonly requiresApproval: boolean;
  readonly summary: string;
  readonly target?: string;
  readonly preview?: {
    readonly summary: string;
    readonly added?: number;
    readonly updated?: number;
    readonly removed?: number;
  };
}

/**
 * Builds a concise localized approval summary and bounded preview for a Canvas
 * Agent tool invocation without executing it.
 *
 * @param toolName Tool identifier.
 * @param args Raw parsed tool arguments.
 * @param locale Active locale.
 * @param canvasPath Optional resolved canvas path for display.
 * @returns Localized approval metadata safe for UI cards.
 */
export function describeCanvasAgentToolApproval(
  toolName: string,
  args: Record<string, unknown>,
  locale: LocaleId = "en",
  canvasPath?: string,
): CanvasAgentApprovalSummary | undefined {
  const descriptor = descriptorByName.get(toolName as CanvasAgentToolName);
  if (descriptor === undefined) {
    return undefined;
  }
  const catalog = getCanvasAgentTranslations(locale);
  const name = descriptor.name;
  const title = catalog.toolTitles[name];
  const targetPath =
    canvasPath ??
    (typeof args.canvasPath === "string" ? args.canvasPath : undefined);
  const summary =
    locale === "zh-CN"
      ? `${catalog.approvalApprove}「${title}」${targetPath !== undefined ? ` · ${targetPath}` : ""}`
      : `${catalog.approvalApprove} "${title}"${targetPath !== undefined ? ` (${targetPath})` : ""}`;
  let added = 0;
  let updated = 0;
  let removed = 0;
  const countArray = (value: unknown): number =>
    Array.isArray(value) ? value.length : 0;
  if (name === "canvas_add_nodes") {
    added = countArray(args.nodes);
  } else if (name === "canvas_update_node") {
    updated = 1;
  } else if (name === "canvas_add_edges") {
    added = countArray(args.edges);
  } else if (name === "canvas_remove_nodes") {
    removed = countArray(args.nodeIds);
  } else if (name === "canvas_remove_edges") {
    removed = countArray(args.edgeIds);
  } else if (name === "canvas_group_nodes") {
    added = 1;
    updated = countArray(args.nodeIds);
  } else if (name === "canvas_auto_layout") {
    updated = countArray(args.nodeIds);
  } else if (name === "canvas_from_evidence") {
    added = countArray(args.items);
  } else if (name === "canvas_annotate") {
    added = countArray(args.annotations);
  } else if (name === "canvas_add_strokes") {
    added = countArray(args.strokes);
  } else if (name === "canvas_add_keyframe") {
    updated = 1;
  } else if (name === "canvas_bake_generator") {
    updated = 1;
  }
  const hasCounts = added + updated + removed > 0;
  return {
    toolName: name,
    toolTitle: title,
    operationKind: descriptor.operationKind,
    capability: descriptor.capability,
    requiresApproval: descriptor.requiresApproval,
    summary,
    ...(targetPath !== undefined ? { target: targetPath } : {}),
    ...(hasCounts
      ? {
          preview: {
            summary: catalog.previewSummary
              .replace("{added}", String(added))
              .replace("{updated}", String(updated))
              .replace("{removed}", String(removed)),
            added,
            updated,
            removed,
          },
        }
      : {}),
  };
}

function emptyChanged(): CanvasAgentChangedIds {
  return { nodeIds: [], edgeIds: [], strokeIds: [], resourceIds: [] };
}

function changedFromDiff(
  changes: readonly CanvasDocumentChange[],
): CanvasAgentChangedIds {
  const nodeIds: string[] = [];
  const edgeIds: string[] = [];
  const strokeIds: string[] = [];
  const resourceIds: string[] = [];
  for (const change of changes) {
    if (change.kind === "node") {
      nodeIds.push(change.id);
    } else if (change.kind === "edge") {
      edgeIds.push(change.id);
    } else if (change.kind === "stroke") {
      strokeIds.push(change.id);
    } else if (change.kind === "resource") {
      resourceIds.push(change.id);
    }
  }
  return { nodeIds, edgeIds, strokeIds, resourceIds };
}

function fnv1aHex(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function commandIdFor(command: CanvasCommand, tool: string): string {
  return `canvas-cmd-${tool}-${fnv1aHex(stableStringify(command))}`;
}

function canvasRefFromContext(
  context: CanvasAgentToolContext,
  tool: string,
  warnings: readonly string[],
  extra?: { readonly sha256?: string },
): CanvasAgentCanvasRef {
  const documentId =
    context.canvas.documentId ?? context.document.id ?? "canvas";
  void tool;
  void warnings;
  return {
    ...(context.canvas.sourceRefId !== undefined
      ? { sourceRefId: context.canvas.sourceRefId }
      : {}),
    relativePath: context.canvas.relativePath,
    documentId,
    ...(context.document.title !== undefined
      ? { title: context.document.title }
      : {}),
    ...(extra?.sha256 !== undefined
      ? { sha256: extra.sha256 }
      : context.canvas.sha256 !== undefined
        ? { sha256: context.canvas.sha256 }
        : {}),
  };
}

function readResult(
  tool: CanvasAgentToolName,
  context: CanvasAgentToolContext,
  data: CanvasAgentToolData,
  warnings: readonly string[] = [],
): CanvasAgentToolExecution {
  return {
    tool,
    mutates: false,
    result: {
      ok: true,
      tool,
      canvas: canvasRefFromContext(context, tool, warnings),
      changed: emptyChanged(),
      changes: [],
      undoable: false,
      undoCommandIds: [],
      warnings,
      data,
    },
  };
}

function writeResult(
  tool: CanvasAgentWriteToolName,
  context: CanvasAgentToolContext,
  command: CanvasCommand,
  label: string,
  data: CanvasAgentToolData,
  warnings: readonly string[] = [],
): CanvasAgentToolExecution {
  const history = new CanvasCommandHistory(context.document);
  const nextDocument = history.execute(command, { label });
  const entry = history.peekUndo();
  const changes = entry?.diff.changes ?? [];
  if (entry === undefined || entry.diff.unchanged) {
    return {
      tool,
      mutates: false,
      nextDocument: context.document,
      result: {
        ok: true,
        tool,
        canvas: canvasRefFromContext(context, tool, warnings),
        changed: emptyChanged(),
        changes: [],
        undoable: false,
        undoCommandIds: [],
        warnings: [...warnings, "No document changes were produced."],
        data,
      },
    };
  }
  const commandId = commandIdFor(command, tool);
  const locale = context.locale ?? "en";
  return {
    tool,
    mutates: true,
    nextDocument,
    command,
    result: {
      ok: true,
      tool,
      canvas: canvasRefFromContext(context, tool, warnings),
      changed: changedFromDiff(changes),
      changes,
      undoable: true,
      undoCommandIds: [commandId],
      warnings,
      preview: buildChangePreview(changes, locale),
      data,
    },
  };
}

function makeBatch(
  label: string,
  commands: readonly CanvasCommand[],
): CanvasCommand {
  return { type: "batch", label, commands };
}

function defaultLayerId(document: CanvasDocument): string {
  return (
    document.layers.find((layer) => layer.kind === "default")?.id ??
    document.layers[0]?.id ??
    "layer-default"
  );
}

const NODE_DATA_FIELDS: Readonly<Record<string, readonly string[]>> = {
  note: ["title", "text"],
  "vault-note": ["title", "excerpt", "reference"],
  file: ["title", "mimeType", "reference"],
  image: ["title", "alt", "reference"],
  "visual-reference": ["title", "pageIndex", "anchorId", "quote", "reference"],
  evidence: ["title", "text", "citation", "reference"],
  group: ["title", "color", "collapsed"],
};

const REFERENCE_KEYS = [
  "sourceRefId",
  "path",
  "docId",
  "sha256",
  "span",
  "visualAnchor",
] as const;

function validateReferenceShape(value: unknown, path: string): void {
  const record = assertPlainObject(value, path);
  assertAllowedKeys(record, REFERENCE_KEYS, path);
  if (record.sourceRefId !== undefined) {
    assertSafeSourceRefId(record.sourceRefId, `${path}.sourceRefId`);
  }
  if (record.path !== undefined) {
    if (!isSafeRelativeVaultPath(record.path)) {
      fail(
        "UNSAFE_CONTENT",
        `${path}.path must be a safe relative Vault path.`,
        { path },
      );
    }
  }
  if (record.docId !== undefined) {
    assertSafeText(record.docId, `${path}.docId`, 128, { allowEmpty: false });
  }
  if (record.sha256 !== undefined) {
    assertExpectedSha256(record.sha256);
  }
  if (record.span !== undefined) {
    const span = assertPlainObject(record.span, `${path}.span`);
    assertAllowedKeys(
      span,
      ["charStart", "charEnd", "quote", "quoteSha256", "blockId"],
      `${path}.span`,
    );
    if (span.charStart !== undefined) {
      assertFiniteNumber(span.charStart, `${path}.span.charStart`, {
        min: 0,
        integer: true,
      });
    }
    if (span.charEnd !== undefined) {
      assertFiniteNumber(span.charEnd, `${path}.span.charEnd`, {
        min: 0,
        integer: true,
      });
    }
    if (
      typeof span.charStart === "number" &&
      typeof span.charEnd === "number" &&
      span.charEnd <= span.charStart
    ) {
      fail(
        "INVALID_ARGUMENT",
        `${path}.span.charEnd must be greater than charStart.`,
      );
    }
    if (span.quote !== undefined) {
      assertSafeText(
        span.quote,
        `${path}.span.quote`,
        CANVAS_LIMITS.maxTextChars,
      );
    }
    if (span.quoteSha256 !== undefined) {
      assertExpectedSha256(span.quoteSha256);
    }
    if (span.blockId !== undefined && span.blockId !== null) {
      assertSafeText(span.blockId, `${path}.span.blockId`, 128, {
        allowEmpty: false,
      });
    }
  }
  if (record.visualAnchor !== undefined) {
    const anchor = assertPlainObject(
      record.visualAnchor,
      `${path}.visualAnchor`,
    );
    assertAllowedKeys(
      anchor,
      ["anchorId", "pageOrEntry", "bbox"],
      `${path}.visualAnchor`,
    );
    if (anchor.anchorId === undefined) {
      fail("INVALID_ARGUMENT", `${path}.visualAnchor.anchorId is required.`);
    }
    assertSafeText(anchor.anchorId, `${path}.visualAnchor.anchorId`, 128, {
      allowEmpty: false,
    });
    if (anchor.pageOrEntry !== undefined) {
      if (typeof anchor.pageOrEntry === "number") {
        assertFiniteNumber(
          anchor.pageOrEntry,
          `${path}.visualAnchor.pageOrEntry`,
          { min: 0 },
        );
      } else if (typeof anchor.pageOrEntry === "string") {
        assertSafeText(
          anchor.pageOrEntry,
          `${path}.visualAnchor.pageOrEntry`,
          128,
          { allowEmpty: false },
        );
      } else {
        fail(
          "INVALID_ARGUMENT",
          `${path}.visualAnchor.pageOrEntry must be a string or non-negative number.`,
        );
      }
    }
    if (anchor.bbox !== undefined) {
      const bbox = assertPlainObject(anchor.bbox, `${path}.visualAnchor.bbox`);
      assertAllowedKeys(
        bbox,
        ["x", "y", "width", "height"],
        `${path}.visualAnchor.bbox`,
      );
      for (const key of ["x", "y", "width", "height"] as const) {
        assertFiniteNumber(bbox[key], `${path}.visualAnchor.bbox.${key}`);
      }
    }
  }
}

function validateNodeDataPatch(
  type: string,
  data: unknown,
  path: string,
  definition: ReturnType<CanvasNodeRegistry["resolveLatest"]> | null,
): Record<string, unknown> {
  const record = assertPlainObject(data, path);
  const allowedFields = NODE_DATA_FIELDS[type];
  if (allowedFields !== undefined) {
    assertAllowedKeys(record, allowedFields, path);
  } else if (
    definition !== null &&
    definition.agentWritableFields !== undefined
  ) {
    assertAllowedKeys(record, definition.agentWritableFields, path);
  } else {
    fail(
      "UNKNOWN_NODE_TYPE",
      `Nodes of type "${type}" are not writable by Canvas Agents.`,
    );
  }
  if (record.reference !== undefined) {
    validateReferenceShape(record.reference, `${path}.reference`);
  }
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string") {
      assertNoUnsafeScheme(value, `${path}.${key}`);
    }
    if (
      key === "title" ||
      key === "text" ||
      key === "excerpt" ||
      key === "quote" ||
      key === "citation"
    ) {
      if (
        typeof value === "string" &&
        value.length > CANVAS_LIMITS.maxTextChars
      ) {
        fail(
          "LIMIT_EXCEEDED",
          `${path}.${key} exceeds ${CANVAS_LIMITS.maxTextChars} characters.`,
        );
      }
    }
    if (key === "color" && value !== undefined) {
      assertSafeColor(value, `${path}.color`);
    }
    if (key === "collapsed" && typeof value !== "boolean") {
      fail("INVALID_ARGUMENT", `${path}.collapsed must be a boolean.`);
    }
  }
  return record;
}

function validateStyle(value: unknown, path: string): CanvasNodeStyle {
  const style = assertPlainObject(value, path);
  assertAllowedKeys(
    style,
    ["fill", "stroke", "textColor", "opacity", "strokeWidth", "fontSize"],
    path,
  );
  const out: Record<string, unknown> = {};
  for (const key of ["fill", "stroke", "textColor"] as const) {
    if (style[key] !== undefined) {
      out[key] = assertSafeColor(style[key], `${path}.${key}`);
    }
  }
  if (style.opacity !== undefined) {
    out.opacity = assertFiniteNumber(style.opacity, `${path}.opacity`, {
      min: 0,
      max: 1,
    });
  }
  if (style.strokeWidth !== undefined) {
    out.strokeWidth = assertFiniteNumber(
      style.strokeWidth,
      `${path}.strokeWidth`,
      { min: CANVAS_LIMITS.minStrokeWidth, max: CANVAS_LIMITS.maxStrokeWidth },
    );
  }
  if (style.fontSize !== undefined) {
    out.fontSize = assertFiniteNumber(style.fontSize, `${path}.fontSize`, {
      min: 4,
      max: 512,
    });
  }
  return out as CanvasNodeStyle;
}

function validatePorts(
  value: unknown,
  path: string,
): readonly CanvasPortDefinition[] {
  const items = assertArray(value, path, 1, CANVAS_LIMITS.maxPortsPerNode);
  return items.map((item, index) => {
    const portPath = `${path}[${index}]`;
    const port = assertPlainObject(item, portPath);
    assertAllowedKeys(
      port,
      ["id", "label", "direction", "dataType", "multiple"],
      portPath,
    );
    if (port.id === undefined) {
      fail("INVALID_ARGUMENT", `${portPath}.id is required.`);
    }
    const direction = port.direction;
    if (
      direction !== "input" &&
      direction !== "output" &&
      direction !== "inout"
    ) {
      fail(
        "INVALID_ARGUMENT",
        `${portPath}.direction must be input, output or inout.`,
      );
    }
    return {
      id: assertSafeId(port.id, `${portPath}.id`),
      ...(port.label !== undefined
        ? {
            label: assertSafeText(port.label, `${portPath}.label`, 128),
          }
        : {}),
      direction,
      ...(port.dataType !== undefined
        ? {
            dataType: assertSafeText(
              port.dataType,
              `${portPath}.dataType`,
              64,
              {
                allowEmpty: false,
              },
            ),
          }
        : {}),
      ...(port.multiple !== undefined
        ? { multiple: assertBoolean(port.multiple, `${portPath}.multiple`) }
        : {}),
    };
  });
}

function ensureNodeExists(
  document: CanvasDocument,
  nodeId: string,
  path: string,
): CanvasNode {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (node === undefined) {
    fail("NOT_FOUND", `${path} references missing node "${nodeId}".`, {
      nodeId,
    });
  }
  return node;
}

function validateRegistryNode(
  registry: CanvasNodeRegistry,
  node: CanvasNode,
): void {
  const definition = registry.resolveLatest(node.type);
  if (definition === null) {
    fail("UNKNOWN_NODE_TYPE", `Node type "${node.type}" is not registered.`, {
      type: node.type,
    });
  }
  if (definition.typeVersion !== node.typeVersion) {
    fail(
      "INVALID_NODE_DATA",
      `Node "${node.id}" typeVersion ${node.typeVersion} does not match "${definition.type}"@${definition.typeVersion}.`,
    );
  }
  const dataReport = validateCanvasNodeData(definition, node.data, { node });
  if (!dataReport.valid) {
    fail(
      "INVALID_NODE_DATA",
      `Node "${node.id}" data invalid: ${dataReport.errors.join("; ")}`,
      { nodeId: node.id, errors: dataReport.errors.slice(0, 8) },
    );
  }
}

function readOptionalNodeIdList(
  value: unknown,
  path: string,
  max: number,
): readonly string[] {
  const list = assertArray(value, path, 1, max);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const [index, item] of list.entries()) {
    const id = assertSafeId(item, `${path}[${index}]`);
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function selectionIds(
  context: CanvasAgentToolContext,
  kind: "nodes" | "edges" | "strokes",
): readonly string[] {
  if (kind === "nodes") {
    return [...new Set(context.selection?.nodeIds ?? [])];
  }
  if (kind === "edges") {
    return [...new Set(context.selection?.edgeIds ?? [])];
  }
  return [...new Set(context.selection?.strokeIds ?? [])];
}

function createNodeFromInput(
  registry: CanvasNodeRegistry,
  input: Record<string, unknown>,
  path: string,
  fallbackId: string,
  fallbackPosition?: { readonly x: number; readonly y: number },
): CanvasNode {
  const type = assertSafeText(input.type, `${path}.type`, 64, {
    allowEmpty: false,
  });
  const definition = registry.resolveLatest(type);
  if (definition === null) {
    fail("UNKNOWN_NODE_TYPE", `Node type "${type}" is not registered.`, {
      type,
    });
  }
  const writableFields =
    NODE_DATA_FIELDS[type] ?? definition.agentWritableFields;
  if (writableFields === undefined) {
    fail(
      "UNKNOWN_NODE_TYPE",
      `Node type "${type}" does not declare Agent-writable fields.`,
      { type },
    );
  }
  const rawData =
    input.data !== undefined
      ? validateNodeDataPatch(type, input.data, `${path}.data`, definition)
      : {};
  let position = fallbackPosition ?? { x: 80, y: 80 };
  if (input.position !== undefined) {
    position = readPoint(input.position, `${path}.position`);
  }
  let width: number | undefined;
  let height: number | undefined;
  if (input.size !== undefined) {
    const size = readSize(input.size, `${path}.size`);
    width = size.width;
    height = size.height;
  }
  let zIndex: number | undefined;
  if (input.zIndex !== undefined) {
    zIndex = assertFiniteNumber(input.zIndex, `${path}.zIndex`, {
      min: -1_000_000,
      max: 1_000_000,
      integer: true,
    });
  }
  let parentId: string | undefined;
  if (input.parentId !== undefined) {
    parentId = assertSafeId(input.parentId, `${path}.parentId`);
  }
  let layerId: string | undefined;
  if (input.layerId !== undefined) {
    layerId = assertSafeId(input.layerId, `${path}.layerId`);
  }
  const ports =
    input.ports !== undefined
      ? validatePorts(input.ports, `${path}.ports`)
      : undefined;
  const style =
    input.style !== undefined
      ? validateStyle(input.style, `${path}.style`)
      : undefined;
  const id =
    input.id !== undefined ? assertSafeId(input.id, `${path}.id`) : fallbackId;
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawData)) {
    data[key] = value;
  }
  if (type === "note" && typeof data.text !== "string") {
    data.text = "";
  }
  if (type === "group" && data.title === undefined) {
    data.title = "Group";
  }
  const layoutHints = definition.layoutHints ?? {};
  const defaultPorts: readonly CanvasPortDefinition[] = [
    ...definition.inputs.map((port) => ({
      id: port.id,
      ...(port.label !== undefined ? { label: port.label.en } : {}),
      direction: "input" as const,
      ...(port.dataType !== undefined ? { dataType: port.dataType } : {}),
      ...(port.multiple !== undefined ? { multiple: port.multiple } : {}),
    })),
    ...definition.outputs.map((port) => ({
      id: port.id,
      ...(port.label !== undefined ? { label: port.label.en } : {}),
      direction: "output" as const,
      ...(port.dataType !== undefined ? { dataType: port.dataType } : {}),
      ...(port.multiple !== undefined ? { multiple: port.multiple } : {}),
    })),
  ];
  const withData: CanvasNode = {
    id,
    type,
    typeVersion: definition.typeVersion,
    position: { x: position.x, y: position.y },
    size: {
      width: width ?? layoutHints.defaultWidth ?? 240,
      height: height ?? layoutHints.defaultHeight ?? 140,
    },
    ...(zIndex !== undefined ? { zIndex } : {}),
    ...(layerId !== undefined ? { layerId } : {}),
    ...(parentId !== undefined ? { parentId } : {}),
    data,
    ports: ports ?? defaultPorts,
    ...(style !== undefined ? { style } : {}),
  };
  validateRegistryNode(registry, withData);
  return withData;
}

function defaultBoxForNode(node: CanvasNode): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
} {
  return {
    x: node.position.x,
    y: node.position.y,
    width: node.size.width,
    height: node.size.height,
  };
}

function boxForEdge(
  document: CanvasDocument,
  edge: CanvasEdge,
): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
} {
  const source = document.nodes.find((node) => node.id === edge.source);
  const target = document.nodes.find((node) => node.id === edge.target);
  if (source === undefined || target === undefined) {
    fail("NOT_FOUND", `Edge "${edge.id}" references a missing endpoint node.`, {
      edgeId: edge.id,
    });
  }
  const minX = Math.min(source.position.x, target.position.x);
  const minY = Math.min(source.position.y, target.position.y);
  const maxX = Math.max(
    source.position.x + source.size.width,
    target.position.x + target.size.width,
  );
  const maxY = Math.max(
    source.position.y + source.size.height,
    target.position.y + target.size.height,
  );
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function readCanvasArgsBase(args: Record<string, unknown>, tool: string): void {
  const allowed = [
    "canvasPath",
    "sourceRefId",
    "expectedSha256",
    ...allowedToolSpecificKeys(tool),
  ];
  assertAllowedKeys(args, allowed, "arguments");
}

function allowedToolSpecificKeys(tool: string): readonly string[] {
  switch (tool) {
    case "canvas_get":
    case "canvas_get_summary":
      return ["maxNodes"];
    case "canvas_list_nodes":
      return ["limit", "offset", "type", "layerId", "search"];
    case "canvas_get_selection":
      return ["maxItems"];
    case "canvas_get_node_details":
      return ["nodeId", "includeEdges"];
    case "canvas_find_path":
      return ["fromNodeId", "toNodeId", "maxHops", "maxPaths", "direction"];
    case "canvas_get_timeline":
      return ["maxTracks", "maxKeyframes"];
    case "canvas_add_nodes":
      return ["nodes"];
    case "canvas_update_node":
      return [
        "nodeId",
        "position",
        "size",
        "data",
        "layerId",
        "parentId",
        "style",
        "ports",
      ];
    case "canvas_add_edges":
      return ["edges"];
    case "canvas_remove_nodes":
      return ["nodeIds"];
    case "canvas_remove_edges":
      return ["edgeIds"];
    case "canvas_group_nodes":
      return [
        "nodeIds",
        "title",
        "id",
        "color",
        "collapsed",
        "position",
        "size",
      ];
    case "canvas_auto_layout":
      return ["direction", "spacing", "nodeIds"];
    case "canvas_from_evidence":
      return ["items", "layout", "startPosition"];
    case "canvas_export":
      return [
        "format",
        "fileName",
        "relativePath",
        "scope",
        "theme",
        "background",
        "scale",
        "title",
      ];
    case "canvas_annotate":
      return ["annotations"];
    case "canvas_add_strokes":
      return ["strokes"];
    case "canvas_add_keyframe":
      return ["target", "property", "timeMs", "value", "easing", "id"];
    case "canvas_bake_generator":
      return ["generatorNodeId", "timeMs"];
    default:
      return [];
  }
}

function handleGet(
  tool: "canvas_get" | "canvas_get_summary",
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
  registry: CanvasNodeRegistry,
): CanvasAgentToolExecution {
  const maxNodes =
    args.maxNodes !== undefined
      ? assertFiniteNumber(args.maxNodes, "maxNodes", {
          min: 0,
          max: CANVAS_AGENT_LIMITS.maxSummaryNodes,
          integer: true,
        })
      : 0;
  const document = context.document;
  const typeCounts: Record<string, number> = {};
  for (const node of document.nodes) {
    typeCounts[node.type] = (typeCounts[node.type] ?? 0) + 1;
  }
  const selectionNodeIds = selectionIds(context, "nodes").slice(
    0,
    CANVAS_AGENT_LIMITS.maxSelectionItems,
  );
  const selectionEdgeIds = selectionIds(context, "edges").slice(
    0,
    CANVAS_AGENT_LIMITS.maxSelectionItems,
  );
  const selectionStrokeIds = selectionIds(context, "strokes").slice(
    0,
    CANVAS_AGENT_LIMITS.maxSelectionItems,
  );
  const sampleNodes =
    maxNodes > 0 ? document.nodes.slice(0, maxNodes).map(summarizeNode) : [];
  return readResult(
    tool,
    context,
    {
      documentId: document.id,
      ...(document.title !== undefined ? { title: document.title } : {}),
      counts: {
        nodes: document.nodes.length,
        edges: document.edges.length,
        layers: document.layers.length,
        resources: document.resources.length,
        strokes: document.strokes.length,
      },
      nodeTypes: typeCounts,
      layers: document.layers.map((layer) => ({
        id: layer.id,
        name: regionName(layer.name),
        visible: layer.visible,
        locked: layer.locked,
        kind: layer.kind,
        order: layer.order,
      })),
      selection: {
        nodeIds: selectionNodeIds,
        edgeIds: selectionEdgeIds,
        strokeIds: selectionStrokeIds,
        ...(context.selection?.summary !== undefined
          ? { summary: truncateText(context.selection.summary, 512) }
          : {}),
      },
      activeTools: {
        readableNodeTypes: registry
          .list()
          .map((definition) => definition.type)
          .slice(0, 64),
      },
      ...(sampleNodes.length > 0 ? { nodes: sampleNodes } : {}),
    },
    sampleNodes.length > 0 && document.nodes.length > sampleNodes.length
      ? [
          `Returned first ${sampleNodes.length} of ${document.nodes.length} nodes.`,
        ]
      : [],
  );
}

function regionName(value: string): string {
  return truncateText(value, 128);
}

function handleListNodes(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
  registry: CanvasNodeRegistry,
): CanvasAgentToolExecution {
  const limit =
    args.limit !== undefined
      ? assertFiniteNumber(args.limit, "limit", {
          min: 1,
          max: CANVAS_AGENT_LIMITS.maxListLimit,
          integer: true,
        })
      : CANVAS_AGENT_LIMITS.defaultListLimit;
  const offset =
    args.offset !== undefined
      ? assertFiniteNumber(args.offset, "offset", {
          min: 0,
          integer: true,
        })
      : 0;
  const type =
    args.type !== undefined
      ? assertSafeText(args.type, "type", 64, { allowEmpty: false })
      : undefined;
  if (type !== undefined && registry.resolveLatest(type) === null) {
    fail("UNKNOWN_NODE_TYPE", `Node type "${type}" is not registered.`, {
      type,
    });
  }
  const layerId =
    args.layerId !== undefined
      ? assertSafeId(args.layerId, "layerId")
      : undefined;
  const search =
    args.search !== undefined
      ? assertSafeText(
          args.search,
          "search",
          CANVAS_AGENT_LIMITS.maxSearchChars,
        ).toLowerCase()
      : undefined;
  let filtered = [...context.document.nodes];
  if (type !== undefined) {
    filtered = filtered.filter((node) => node.type === type);
  }
  if (layerId !== undefined) {
    filtered = filtered.filter((node) => node.layerId === layerId);
  }
  if (search !== undefined && search.length > 0) {
    filtered = filtered.filter((node) => {
      const haystack =
        `${node.id} ${node.type} ${nodeTitle(node)} ${nodeTextExcerpt(node) ?? ""}`.toLowerCase();
      return haystack.includes(search);
    });
  }
  const total = filtered.length;
  const page = filtered.slice(offset, offset + limit).map(summarizeNode);
  const trunc = offset + page.length < total;
  return readResult(
    "canvas_list_nodes",
    context,
    {
      total,
      offset,
      limit,
      returned: page.length,
      truncated: trunc,
      ...(trunc ? { nextOffset: offset + page.length } : {}),
      nodes: page,
    },
    trunc ? ["More nodes are available; use offset to paginate."] : [],
  );
}

function handleGetSelection(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
): CanvasAgentToolExecution {
  const maxItems =
    args.maxItems !== undefined
      ? assertFiniteNumber(args.maxItems, "maxItems", {
          min: 1,
          max: CANVAS_AGENT_LIMITS.maxSelectionItems,
          integer: true,
        })
      : CANVAS_AGENT_LIMITS.maxSelectionItems;
  const warnings: string[] = [];
  const nodeIds = selectionIds(context, "nodes");
  const edgeIds = selectionIds(context, "edges");
  const strokeIds = selectionIds(context, "strokes");
  const nodes = nodeIds.slice(0, maxItems).flatMap((id) => {
    const node = context.document.nodes.find((item) => item.id === id);
    if (node === undefined) {
      warnings.push(`Selected node "${id}" no longer exists.`);
      return [];
    }
    return [summarizeNode(node)];
  });
  const edges = edgeIds.slice(0, maxItems).flatMap((id) => {
    const edge = context.document.edges.find((item) => item.id === id);
    if (edge === undefined) {
      warnings.push(`Selected edge "${id}" no longer exists.`);
      return [];
    }
    return [summarizeEdge(edge)];
  });
  const strokes = strokeIds.slice(0, maxItems).flatMap((id) => {
    const stroke = context.document.strokes.find((item) => item.id === id);
    if (stroke === undefined) {
      warnings.push(`Selected stroke "${id}" no longer exists.`);
      return [];
    }
    return [summarizeStroke(stroke)];
  });
  if (nodeIds.length + edgeIds.length + strokeIds.length > maxItems) {
    warnings.push(`Selection summary capped at ${maxItems} items per kind.`);
  }
  const isEmpty = nodes.length + edges.length + strokes.length === 0;
  if (isEmpty && context.selection === undefined) {
    warnings.push("No explicit active selection context was provided.");
  }
  return readResult(
    "canvas_get_selection",
    context,
    {
      isEmpty,
      ...(context.selection?.summary !== undefined
        ? { summary: truncateText(context.selection.summary, 512) }
        : {}),
      nodeIds: nodeIds.slice(0, maxItems),
      edgeIds: edgeIds.slice(0, maxItems),
      strokeIds: strokeIds.slice(0, maxItems),
      nodes,
      edges,
      strokes,
    },
    warnings,
  );
}

function handleGetNodeDetails(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
  registry: CanvasNodeRegistry,
): CanvasAgentToolExecution {
  if (args.nodeId === undefined) {
    fail("INVALID_ARGUMENT", "nodeId is required.");
  }
  const nodeId = assertSafeId(args.nodeId, "nodeId");
  const includeEdges =
    args.includeEdges !== undefined
      ? assertBoolean(args.includeEdges, "includeEdges")
      : true;
  const node = ensureNodeExists(context.document, nodeId, "nodeId");
  const definition = registry.resolveLatest(node.type);
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node.data)) {
    data[key] =
      typeof value === "string"
        ? truncateText(value, CANVAS_AGENT_LIMITS.maxDetailTextChars)
        : value;
  }
  const incidentEdges = includeEdges
    ? context.document.edges
        .filter((edge) => edge.source === nodeId || edge.target === nodeId)
        .slice(0, 100)
        .map(summarizeEdge)
    : [];
  const reference = nodeReference(node);
  return readResult("canvas_get_node_details", context, {
    node: {
      ...summarizeNode(node),
      data,
      ...(node.ports !== undefined ? { ports: node.ports } : {}),
      ...(node.style !== undefined ? { style: node.style } : {}),
    },
    ...(reference !== undefined
      ? {
          reference,
          ...(reference.span !== undefined ? { span: reference.span } : {}),
          ...(reference.visualAnchor !== undefined
            ? { visualAnchor: reference.visualAnchor }
            : {}),
        }
      : {}),
    ...(definition !== null
      ? {
          agentDescription: definition.agentDescription,
          readableFields: [...(definition.agentReadableFields ?? [])],
          writableFields: [...(definition.agentWritableFields ?? [])],
          trustTier: definition.renderer.tier,
        }
      : {}),
    ...(includeEdges
      ? {
          edges: incidentEdges,
          truncatedEdges:
            context.document.edges.filter(
              (edge) => edge.source === nodeId || edge.target === nodeId,
            ).length > incidentEdges.length,
        }
      : {}),
  });
}

function handleFindPath(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
): CanvasAgentToolExecution {
  if (args.fromNodeId === undefined || args.toNodeId === undefined) {
    fail("INVALID_ARGUMENT", "fromNodeId and toNodeId are required.");
  }
  const fromNodeId = assertSafeId(args.fromNodeId, "fromNodeId");
  const toNodeId = assertSafeId(args.toNodeId, "toNodeId");
  ensureNodeExists(context.document, fromNodeId, "fromNodeId");
  ensureNodeExists(context.document, toNodeId, "toNodeId");
  const maxHops =
    args.maxHops !== undefined
      ? assertFiniteNumber(args.maxHops, "maxHops", {
          min: 1,
          max: CANVAS_AGENT_LIMITS.maxPathHops,
          integer: true,
        })
      : CANVAS_AGENT_LIMITS.maxPathHops;
  const maxPaths =
    args.maxPaths !== undefined
      ? assertFiniteNumber(args.maxPaths, "maxPaths", {
          min: 1,
          max: CANVAS_AGENT_LIMITS.maxPathResults,
          integer: true,
        })
      : CANVAS_AGENT_LIMITS.defaultPathResults;
  const direction = args.direction ?? "any";
  if (direction !== "any" && direction !== "directed") {
    fail("INVALID_ARGUMENT", 'direction must be "any" or "directed".');
  }
  const adjacency = new Map<string, { to: string; edgeId: string }[]>();
  for (const edge of context.document.edges) {
    const forward = adjacency.get(edge.source) ?? [];
    forward.push({ to: edge.target, edgeId: edge.id });
    adjacency.set(edge.source, forward);
    if (direction === "any") {
      const reverse = adjacency.get(edge.target) ?? [];
      reverse.push({ to: edge.source, edgeId: edge.id });
      adjacency.set(edge.target, reverse);
    }
  }
  for (const list of adjacency.values()) {
    list.sort((left, right) =>
      left.to === right.to
        ? left.edgeId.localeCompare(right.edgeId)
        : left.to.localeCompare(right.to),
    );
  }
  type PathRecord = {
    readonly nodeIds: readonly string[];
    readonly edgeIds: readonly string[];
  };
  const queue: PathRecord[] = [{ nodeIds: [fromNodeId], edgeIds: [] }];
  const found: PathRecord[] = [];
  let shortestHops: number | null = null;
  let explored = 0;
  while (queue.length > 0 && found.length < maxPaths) {
    const current = queue.shift()!;
    const tail = current.nodeIds[current.nodeIds.length - 1]!;
    if (tail === toNodeId) {
      const hops = current.edgeIds.length;
      if (shortestHops === null) {
        shortestHops = hops;
      }
      if (hops === shortestHops) {
        found.push(current);
        continue;
      }
    }
    if (current.edgeIds.length >= maxHops) {
      continue;
    }
    if (shortestHops !== null && current.edgeIds.length >= shortestHops) {
      continue;
    }
    explored += 1;
    if (explored > 5000) {
      fail(
        "LIMIT_EXCEEDED",
        "Path search exceeded the bounded traversal budget.",
      );
    }
    for (const neighbor of adjacency.get(tail) ?? []) {
      if (current.nodeIds.includes(neighbor.to)) {
        continue;
      }
      queue.push({
        nodeIds: [...current.nodeIds, neighbor.to],
        edgeIds: [...current.edgeIds, neighbor.edgeId],
      });
    }
  }
  if (fromNodeId === toNodeId) {
    const selfPath: PathRecord = { nodeIds: [fromNodeId], edgeIds: [] };
    return readResult("canvas_find_path", context, {
      found: true,
      fromNodeId,
      toNodeId,
      paths: [selfPath],
      exploredNodes: 1,
      truncated: false,
    });
  }
  const paths = found.map((record) => ({
    nodeIds: record.nodeIds,
    edgeIds: record.edgeIds,
    hops: record.edgeIds.length,
    nodes: record.nodeIds
      .map((id) => context.document.nodes.find((node) => node.id === id))
      .filter((node): node is CanvasNode => node !== undefined)
      .map((node) => ({
        id: node.id,
        type: node.type,
        title: nodeTitle(node),
      })),
  }));
  return readResult(
    "canvas_find_path",
    context,
    {
      found: paths.length > 0,
      fromNodeId,
      toNodeId,
      paths,
      exploredNodes: explored,
      truncated: found.length >= maxPaths,
    },
    paths.length === 0
      ? [
          `No path found between "${fromNodeId}" and "${toNodeId}" within ${maxHops} hops.`,
        ]
      : [],
  );
}

function handleAddNodes(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
  registry: CanvasNodeRegistry,
): CanvasAgentToolExecution {
  if (args.nodes === undefined) {
    fail("INVALID_ARGUMENT", "nodes is required.");
  }
  const nodesInput = assertArray(
    args.nodes,
    "nodes",
    1,
    CANVAS_AGENT_LIMITS.maxAddNodes,
  );
  const existingIds = new Set(context.document.nodes.map((node) => node.id));
  const layerIds = new Set(context.document.layers.map((layer) => layer.id));
  const commands: CanvasCommand[] = [];
  const addedIds: string[] = [];
  const warnings: string[] = [];
  for (const [index, item] of nodesInput.entries()) {
    const path = `nodes[${index}]`;
    const record = assertPlainObject(item, path);
    assertAllowedKeys(
      record,
      [
        "id",
        "type",
        "position",
        "size",
        "layerId",
        "parentId",
        "zIndex",
        "data",
        "style",
      ],
      path,
    );
    if (record.type === undefined) {
      fail("INVALID_ARGUMENT", `${path}.type is required.`);
    }
    const fallbackId = `agent-${context.document.nodes.length + index + 1}-${fnv1aHex(stableStringify(record))}`;
    const node = createNodeFromInput(registry, record, path, fallbackId, {
      x: 80 + (index % 4) * 300,
      y: 80 + Math.floor(index / 4) * 220,
    });
    if (existingIds.has(node.id) || addedIds.includes(node.id)) {
      fail("INVALID_ARGUMENT", `Duplicate node id "${node.id}".`, {
        nodeId: node.id,
      });
    }
    if (node.layerId !== undefined && !layerIds.has(node.layerId)) {
      fail(
        "INVALID_ARGUMENT",
        `${path}.layerId references missing layer "${node.layerId}".`,
      );
    }
    if (node.parentId !== undefined) {
      const parent = context.document.nodes.find(
        (candidate) => candidate.id === node.parentId,
      );
      if (parent === undefined || parent.type !== "group") {
        fail(
          "INVALID_ARGUMENT",
          `${path}.parentId must reference an existing group node.`,
        );
      }
    }
    commands.push({ type: "node/add", node });
    addedIds.push(node.id);
  }
  const command = makeBatch("Agent: add canvas nodes", commands);
  const execution = writeResult(
    "canvas_add_nodes",
    context,
    command,
    "Agent: add canvas nodes",
    { addedNodeIds: addedIds },
    warnings,
  );
  return execution;
}

function handleUpdateNode(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
  registry: CanvasNodeRegistry,
): CanvasAgentToolExecution {
  if (args.nodeId === undefined) {
    fail("INVALID_ARGUMENT", "nodeId is required.");
  }
  const nodeId = assertSafeId(args.nodeId, "nodeId");
  const node = ensureNodeExists(context.document, nodeId, "nodeId");
  const definition = registry.resolveLatest(node.type);
  if (definition === null) {
    fail("UNKNOWN_NODE_TYPE", `Node type "${node.type}" is not registered.`);
  }
  const patch: Record<string, unknown> = {};
  if (args.position !== undefined) {
    patch.position = readPoint(args.position, "position");
  }
  if (args.size !== undefined) {
    patch.size = readSize(args.size, "size");
  }
  if (args.layerId !== undefined) {
    const layerId = assertSafeId(args.layerId, "layerId");
    if (!context.document.layers.some((layer) => layer.id === layerId)) {
      fail(
        "INVALID_ARGUMENT",
        `layerId references missing layer "${layerId}".`,
      );
    }
    patch.layerId = layerId;
  }
  if (args.parentId !== undefined) {
    if (args.parentId === null) {
      patch.parentId = null;
    } else {
      const parentId = assertSafeId(args.parentId, "parentId");
      if (parentId === nodeId) {
        fail("INVALID_ARGUMENT", "A node cannot parent itself.");
      }
      const parent = context.document.nodes.find(
        (candidate) => candidate.id === parentId,
      );
      if (parent === undefined || parent.type !== "group") {
        fail(
          "INVALID_ARGUMENT",
          "parentId must reference an existing group node.",
        );
      }
      patch.parentId = parentId;
    }
  }
  if (args.style !== undefined) {
    patch.style = validateStyle(args.style, "style");
  }
  if (args.ports !== undefined) {
    patch.ports = validatePorts(args.ports, "ports");
  }
  const dataPatch =
    args.data !== undefined
      ? validateNodeDataPatch(node.type, args.data, "data", definition)
      : undefined;
  if (dataPatch !== undefined) {
    patch.data = dataPatch;
  }
  if (Object.keys(patch).length === 0) {
    fail("INVALID_ARGUMENT", "At least one node patch field is required.");
  }
  const candidatePatch = patch as CanvasNodePatch;
  const candidateDocument = applyCanvasCommand(context.document, {
    type: "node/update",
    id: nodeId,
    patch: candidatePatch,
  });
  const updatedNode = candidateDocument.nodes.find(
    (item) => item.id === nodeId,
  )!;
  validateRegistryNode(registry, updatedNode);
  const command = makeBatch("Agent: update canvas node", [
    { type: "node/update", id: nodeId, patch: candidatePatch },
  ]);
  return writeResult(
    "canvas_update_node",
    context,
    command,
    "Agent: update canvas node",
    { updatedNodeId: nodeId },
  );
}

function handleAddEdges(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
  registry: CanvasNodeRegistry,
): CanvasAgentToolExecution {
  if (args.edges === undefined) {
    fail("INVALID_ARGUMENT", "edges is required.");
  }
  const edgesInput = assertArray(
    args.edges,
    "edges",
    1,
    CANVAS_AGENT_LIMITS.maxAddEdges,
  );
  const layerIds = new Set(context.document.layers.map((layer) => layer.id));
  const existingIds = new Set(context.document.edges.map((edge) => edge.id));
  const addedIds: string[] = [];
  const commands: CanvasCommand[] = [];
  for (const [index, item] of edgesInput.entries()) {
    const path = `edges[${index}]`;
    const record = assertPlainObject(item, path);
    assertAllowedKeys(
      record,
      [
        "id",
        "source",
        "target",
        "sourcePort",
        "targetPort",
        "type",
        "label",
        "dataType",
        "layerId",
        "style",
      ],
      path,
    );
    if (record.source === undefined || record.target === undefined) {
      fail("INVALID_ARGUMENT", `${path} requires source and target node IDs.`);
    }
    const source = assertSafeId(record.source, `${path}.source`);
    const target = assertSafeId(record.target, `${path}.target`);
    const sourceNode = ensureNodeExists(
      context.document,
      source,
      `${path}.source`,
    );
    const targetNode = ensureNodeExists(
      context.document,
      target,
      `${path}.target`,
    );
    const sourcePort =
      record.sourcePort !== undefined
        ? assertSafeId(record.sourcePort, `${path}.sourcePort`)
        : undefined;
    const targetPort =
      record.targetPort !== undefined
        ? assertSafeId(record.targetPort, `${path}.targetPort`)
        : undefined;
    const sourceResolution = registry.resolveNode(sourceNode);
    const targetResolution = registry.resolveNode(targetNode);
    const sourceCheckPort =
      sourcePort ??
      sourceNode.ports?.find((port) => port.direction === "output")?.id ??
      sourceResolution.definition?.outputs[0]?.id;
    const targetCheckPort =
      targetPort ??
      targetNode.ports?.find((port) => port.direction === "input")?.id ??
      targetResolution.definition?.inputs[0]?.id;
    if (
      !canConnectCanvasNodePorts(
        sourceResolution.definition,
        sourceCheckPort,
        targetResolution.definition,
        targetCheckPort,
      )
    ) {
      fail(
        "INVALID_PORT",
        `${path} connects incompatible ports (${sourceNode.type} -> ${targetNode.type}).`,
        {
          source: sourceNode.id,
          target: targetNode.id,
          sourcePort: sourceCheckPort ?? null,
          targetPort: targetCheckPort ?? null,
        },
      );
    }
    if (sourcePort !== undefined) {
      const port = sourceNode.ports?.find((entry) => entry.id === sourcePort);
      if (port === undefined || port.direction === "input") {
        fail(
          "INVALID_PORT",
          `${path}.sourcePort must be a declared output port on "${source}".`,
        );
      }
    }
    if (targetPort !== undefined) {
      const port = targetNode.ports?.find((entry) => entry.id === targetPort);
      if (port === undefined || port.direction === "output") {
        fail(
          "INVALID_PORT",
          `${path}.targetPort must be a declared input port on "${target}".`,
        );
      }
    }
    const type =
      record.type !== undefined
        ? assertSafeText(record.type, `${path}.type`, 32, { allowEmpty: false })
        : "default";
    if (!(CANVAS_EDGE_TYPES as readonly string[]).includes(type)) {
      fail("INVALID_ARGUMENT", `${path}.type is not a supported edge type.`);
    }
    const label =
      record.label !== undefined
        ? assertSafeText(
            record.label,
            `${path}.label`,
            CANVAS_LIMITS.maxTitleChars,
          )
        : undefined;
    const dataType =
      record.dataType !== undefined
        ? assertSafeText(record.dataType, `${path}.dataType`, 64, {
            allowEmpty: false,
          })
        : undefined;
    const layerId =
      record.layerId !== undefined
        ? assertSafeId(record.layerId, `${path}.layerId`)
        : undefined;
    if (layerId !== undefined && !layerIds.has(layerId)) {
      fail(
        "INVALID_ARGUMENT",
        `${path}.layerId references missing layer "${layerId}".`,
      );
    }
    const style =
      record.style !== undefined
        ? validateStyle(record.style, `${path}.style`)
        : undefined;
    const id =
      record.id !== undefined
        ? assertSafeId(record.id, `${path}.id`)
        : `agent-edge-${context.document.edges.length + index + 1}-${fnv1aHex(stableStringify(record))}`;
    if (existingIds.has(id) || addedIds.includes(id)) {
      fail("INVALID_ARGUMENT", `Duplicate edge id "${id}".`, { edgeId: id });
    }
    const edge = createCanvasEdge(source, target, {
      id,
      type,
      ...(sourcePort !== undefined ? { sourcePort } : {}),
      ...(targetPort !== undefined ? { targetPort } : {}),
      ...(label !== undefined ? { label } : {}),
      ...(dataType !== undefined ? { dataType } : {}),
      ...(layerId !== undefined ? { layerId } : {}),
      ...(style !== undefined ? { style } : {}),
    });
    commands.push({ type: "edge/add", edge });
    addedIds.push(id);
  }
  const command = makeBatch("Agent: add canvas edges", commands);
  return writeResult(
    "canvas_add_edges",
    context,
    command,
    "Agent: add canvas edges",
    { addedEdgeIds: addedIds },
  );
}

function handleRemove(
  tool: "canvas_remove_nodes" | "canvas_remove_edges",
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
): CanvasAgentToolExecution {
  if (tool === "canvas_remove_nodes") {
    if (args.nodeIds === undefined) {
      fail("INVALID_ARGUMENT", "nodeIds is required.");
    }
    const ids = readOptionalNodeIdList(
      args.nodeIds,
      "nodeIds",
      CANVAS_AGENT_LIMITS.maxRemoveIds,
    );
    for (const id of ids) {
      ensureNodeExists(context.document, id, "nodeIds");
    }
    const command = makeBatch("Agent: remove canvas nodes", [
      { type: "node/delete", ids },
    ]);
    return writeResult(
      "canvas_remove_nodes",
      context,
      command,
      "Agent: remove canvas nodes",
      { removedNodeIds: ids },
    );
  }
  if (args.edgeIds === undefined) {
    fail("INVALID_ARGUMENT", "edgeIds is required.");
  }
  const ids = readOptionalNodeIdList(
    args.edgeIds,
    "edgeIds",
    CANVAS_AGENT_LIMITS.maxRemoveIds,
  );
  for (const id of ids) {
    if (!context.document.edges.some((edge) => edge.id === id)) {
      fail("NOT_FOUND", `Edge "${id}" does not exist.`, { edgeId: id });
    }
  }
  const command = makeBatch("Agent: remove canvas edges", [
    { type: "edge/delete", ids },
  ]);
  return writeResult(
    "canvas_remove_edges",
    context,
    command,
    "Agent: remove canvas edges",
    { removedEdgeIds: ids },
  );
}

function handleGroupNodes(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
  registry: CanvasNodeRegistry,
): CanvasAgentToolExecution {
  if (args.nodeIds === undefined || args.title === undefined) {
    fail("INVALID_ARGUMENT", "nodeIds and title are required.");
  }
  const ids = readOptionalNodeIdList(
    args.nodeIds,
    "nodeIds",
    CANVAS_AGENT_LIMITS.maxGroupNodes,
  );
  const title = assertSafeText(
    args.title,
    "title",
    CANVAS_LIMITS.maxTitleChars,
    { allowEmpty: false },
  );
  const nodes = ids.map((id) =>
    ensureNodeExists(context.document, id, "nodeIds"),
  );
  for (const node of nodes) {
    if (node.type === "group") {
      fail(
        "INVALID_ARGUMENT",
        `Grouping a group node "${node.id}" is not supported.`,
      );
    }
  }
  const minX = Math.min(...nodes.map((node) => node.position.x));
  const minY = Math.min(...nodes.map((node) => node.position.y));
  const maxX = Math.max(
    ...nodes.map((node) => node.position.x + node.size.width),
  );
  const maxY = Math.max(
    ...nodes.map((node) => node.position.y + node.size.height),
  );
  const defaultPos = { x: minX - 24, y: minY - 24 };
  const defaultSize = {
    width: Math.min(CANVAS_LIMITS.maxNodeSize, maxX - minX + 48),
    height: Math.min(CANVAS_LIMITS.maxNodeSize, maxY - minY + 48),
  };
  const position =
    args.position !== undefined
      ? readPoint(args.position, "position")
      : defaultPos;
  const size =
    args.size !== undefined ? readSize(args.size, "size") : defaultSize;
  const id =
    args.id !== undefined
      ? assertSafeId(args.id, "id")
      : `agent-group-${context.document.nodes.length + 1}-${fnv1aHex(title)}`;
  if (context.document.nodes.some((node) => node.id === id)) {
    fail("INVALID_ARGUMENT", `Duplicate node id "${id}".`, { nodeId: id });
  }
  const data: Record<string, unknown> = { title };
  if (args.color !== undefined) {
    data.color = assertSafeColor(args.color, "color");
  }
  if (args.collapsed !== undefined) {
    data.collapsed = assertBoolean(args.collapsed, "collapsed");
  }
  const groupNode = createNodeFromInput(
    registry,
    {
      id,
      type: "group",
      position,
      size,
      data,
    },
    "group",
    id,
    position,
  );
  const command = makeBatch("Agent: group canvas nodes", [
    { type: "node/add", node: groupNode },
    { type: "node/parent", ids, parentId: id },
  ]);
  return writeResult(
    "canvas_group_nodes",
    context,
    command,
    "Agent: group canvas nodes",
    { groupNodeId: id, groupedNodeIds: ids },
  );
}

function handleAutoLayout(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
): CanvasAgentToolExecution {
  const direction = args.direction ?? "horizontal";
  if (
    direction !== "horizontal" &&
    direction !== "vertical" &&
    direction !== "grid"
  ) {
    fail(
      "INVALID_ARGUMENT",
      'direction must be "horizontal", "vertical" or "grid".',
    );
  }
  const spacing =
    args.spacing !== undefined
      ? assertFiniteNumber(args.spacing, "spacing", {
          min: 0,
          max: 10000,
        })
      : 64;
  const explicitIds =
    args.nodeIds !== undefined
      ? readOptionalNodeIdList(
          args.nodeIds,
          "nodeIds",
          CANVAS_AGENT_LIMITS.maxAutoLayoutNodes,
        )
      : undefined;
  const nodes =
    explicitIds !== undefined
      ? explicitIds.map((id) =>
          ensureNodeExists(context.document, id, "nodeIds"),
        )
      : [...context.document.nodes];
  if (nodes.length > CANVAS_AGENT_LIMITS.maxAutoLayoutNodes) {
    fail(
      "LIMIT_EXCEEDED",
      `canvas_auto_layout supports at most ${CANVAS_AGENT_LIMITS.maxAutoLayoutNodes} nodes.`,
    );
  }
  if (nodes.length === 0) {
    return writeResult(
      "canvas_auto_layout",
      context,
      makeBatch("Agent: auto-layout canvas nodes", []),
      "Agent: auto-layout canvas nodes",
      { movedNodeIds: [] },
      ["No nodes were available to lay out."],
    );
  }
  const sorted = [...nodes].sort((left, right) =>
    left.id.localeCompare(right.id),
  );
  const originX = Math.min(...sorted.map((node) => node.position.x));
  const originY = Math.min(...sorted.map((node) => node.position.y));
  const moves: { id: string; x: number; y: number }[] = [];
  if (direction === "horizontal") {
    let cursorX = originX;
    for (const node of sorted) {
      moves.push({
        id: node.id,
        x: Math.round(cursorX),
        y: Math.round(originY),
      });
      cursorX += node.size.width + spacing;
    }
  } else if (direction === "vertical") {
    let cursorY = originY;
    for (const node of sorted) {
      moves.push({
        id: node.id,
        x: Math.round(originX),
        y: Math.round(cursorY),
      });
      cursorY += node.size.height + spacing;
    }
  } else {
    const columns = Math.max(1, Math.ceil(Math.sqrt(sorted.length)));
    let cursorY = originY;
    for (let rowStart = 0; rowStart < sorted.length; rowStart += columns) {
      const row = sorted.slice(rowStart, rowStart + columns);
      let cursorX = originX;
      let rowHeight = 0;
      for (const node of row) {
        moves.push({
          id: node.id,
          x: Math.round(cursorX),
          y: Math.round(cursorY),
        });
        cursorX += node.size.width + spacing;
        rowHeight = Math.max(rowHeight, node.size.height);
      }
      cursorY += rowHeight + spacing;
    }
  }
  for (const move of moves) {
    assertCoordinate(move.x, "layout.x");
    assertCoordinate(move.y, "layout.y");
  }
  const command = makeBatch("Agent: auto-layout canvas nodes", [
    { type: "node/move", moves },
  ]);
  return writeResult(
    "canvas_auto_layout",
    context,
    command,
    "Agent: auto-layout canvas nodes",
    {
      movedNodeIds: sorted.map((node) => node.id),
      direction,
      spacing,
    },
  );
}

function handleFromEvidence(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
  registry: CanvasNodeRegistry,
): CanvasAgentToolExecution {
  if (args.items === undefined) {
    fail("INVALID_ARGUMENT", "items is required.");
  }
  const items = assertArray(
    args.items,
    "items",
    1,
    CANVAS_AGENT_LIMITS.maxFromEvidence,
  );
  const layout = args.layout ?? "vertical";
  if (layout !== "vertical" && layout !== "horizontal") {
    fail("INVALID_ARGUMENT", 'layout must be "vertical" or "horizontal".');
  }
  const start =
    args.startPosition !== undefined
      ? readPoint(args.startPosition, "startPosition")
      : { x: 80, y: 80 };
  const definition = registry.resolveLatest("evidence");
  if (definition === null) {
    fail("UNKNOWN_NODE_TYPE", 'Node type "evidence" is not registered.');
  }
  const existingIds = new Set(context.document.nodes.map((node) => node.id));
  const commands: CanvasCommand[] = [];
  const addedIds: string[] = [];
  let cursorX = start.x;
  let cursorY = start.y;
  const spacing = 32;
  const evidenceWidth = definition.layoutHints?.defaultWidth ?? 280;
  const evidenceHeight = definition.layoutHints?.defaultHeight ?? 148;
  for (const [index, item] of items.entries()) {
    const path = `items[${index}]`;
    const record = assertPlainObject(item, path);
    assertAllowedKeys(
      record,
      ["id", "title", "text", "citation", "reference", "position"],
      path,
    );
    if (record.text === undefined || record.reference === undefined) {
      fail("INVALID_ARGUMENT", `${path} requires text and reference.`);
    }
    const text = assertSafeText(
      record.text,
      `${path}.text`,
      CANVAS_LIMITS.maxTextChars,
      { allowEmpty: false },
    );
    validateReferenceShape(record.reference, `${path}.reference`);
    const referenceRecord = record.reference as Record<string, unknown>;
    if (
      typeof referenceRecord.sourceRefId !== "string" ||
      typeof referenceRecord.path !== "string"
    ) {
      fail(
        "INVALID_ARGUMENT",
        `${path}.reference requires sourceRefId and relative path.`,
      );
    }
    const id =
      record.id !== undefined
        ? assertSafeId(record.id, `${path}.id`)
        : `agent-evidence-${context.document.nodes.length + index + 1}-${fnv1aHex(text.slice(0, 64))}`;
    if (existingIds.has(id) || addedIds.includes(id)) {
      fail("INVALID_ARGUMENT", `Duplicate node id "${id}".`, { nodeId: id });
    }
    const position =
      record.position !== undefined
        ? readPoint(record.position, `${path}.position`)
        : { x: cursorX, y: cursorY };
    const data: Record<string, unknown> = {
      text,
      reference: record.reference,
    };
    if (record.title !== undefined) {
      data.title = assertSafeText(
        record.title,
        `${path}.title`,
        CANVAS_LIMITS.maxTitleChars,
      );
    }
    if (record.citation !== undefined) {
      data.citation = assertSafeText(
        record.citation,
        `${path}.citation`,
        CANVAS_LIMITS.maxTitleChars,
      );
    }
    const node = createNodeFromInput(
      registry,
      {
        id,
        type: "evidence",
        position,
        data,
      },
      path,
      id,
      position,
    );
    commands.push({ type: "node/add", node });
    addedIds.push(id);
    if (layout === "vertical") {
      cursorX = start.x;
      cursorY += evidenceHeight + spacing;
    } else {
      cursorX += evidenceWidth + spacing;
      cursorY = start.y;
    }
  }
  const command = makeBatch("Agent: create evidence nodes", commands);
  return writeResult(
    "canvas_from_evidence",
    context,
    command,
    "Agent: create evidence nodes",
    { addedNodeIds: addedIds, layout },
  );
}

function handleAnnotate(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
): CanvasAgentToolExecution {
  if (args.annotations === undefined) {
    fail("INVALID_ARGUMENT", "annotations is required.");
  }
  const annotations = assertArray(
    args.annotations,
    "annotations",
    1,
    CANVAS_AGENT_LIMITS.maxAnnotations,
  );
  const defaultLayer = defaultLayerId(context.document);
  const layerIds = new Set(context.document.layers.map((layer) => layer.id));
  const existingStrokeIds = new Set(
    context.document.strokes.map((stroke) => stroke.id),
  );
  const commands: CanvasCommand[] = [];
  const addedIds: string[] = [];
  for (const [index, item] of annotations.entries()) {
    const path = `annotations[${index}]`;
    const record = assertPlainObject(item, path);
    assertAllowedKeys(
      record,
      [
        "id",
        "shape",
        "target",
        "layerId",
        "color",
        "width",
        "opacity",
        "tool",
        "label",
      ],
      path,
    );
    const shape = record.shape;
    if (
      shape !== "highlight" &&
      shape !== "circle" &&
      shape !== "arrow" &&
      shape !== "underline" &&
      shape !== "box"
    ) {
      fail(
        "INVALID_ARGUMENT",
        `${path}.shape must be highlight, circle, arrow, underline or box.`,
      );
    }
    const target = assertPlainObject(record.target, `${path}.target`);
    assertAllowedKeys(target, ["kind", "id", "box"], `${path}.target`);
    const kind = target.kind;
    if (kind !== "node" && kind !== "edge" && kind !== "region") {
      fail(
        "INVALID_ARGUMENT",
        `${path}.target.kind must be node, edge or region.`,
      );
    }
    let box:
      | {
          readonly x: number;
          readonly y: number;
          readonly width: number;
          readonly height: number;
        }
      | undefined;
    let strokeTarget: CanvasStroke["target"];
    if (kind === "region") {
      if (target.box === undefined) {
        fail(
          "INVALID_ARGUMENT",
          `${path}.target.box is required for region annotations.`,
        );
      }
      const boxRecord = assertPlainObject(target.box, `${path}.target.box`);
      assertAllowedKeys(
        boxRecord,
        ["x", "y", "width", "height"],
        `${path}.target.box`,
      );
      box = {
        x: assertCoordinate(boxRecord.x, `${path}.target.box.x`),
        y: assertCoordinate(boxRecord.y, `${path}.target.box.y`),
        width: assertFiniteNumber(boxRecord.width, `${path}.target.box.width`, {
          min: 1,
          max: CANVAS_LIMITS.maxNodeSize,
        }),
        height: assertFiniteNumber(
          boxRecord.height,
          `${path}.target.box.height`,
          { min: 1, max: CANVAS_LIMITS.maxNodeSize },
        ),
      };
    } else {
      if (target.id === undefined) {
        fail("INVALID_ARGUMENT", `${path}.target.id is required.`);
      }
      const targetId = assertSafeId(target.id, `${path}.target.id`);
      if (kind === "node") {
        const node = ensureNodeExists(
          context.document,
          targetId,
          `${path}.target.id`,
        );
        box = defaultBoxForNode(node);
        strokeTarget = { kind: "node", id: targetId };
      } else {
        const edge = context.document.edges.find(
          (item) => item.id === targetId,
        );
        if (edge === undefined) {
          fail("NOT_FOUND", `${path}.target.id references missing edge.`, {
            edgeId: targetId,
          });
        }
        box = boxForEdge(context.document, edge);
        strokeTarget = { kind: "edge", id: targetId };
      }
    }
    const layerId =
      record.layerId !== undefined
        ? assertSafeId(record.layerId, `${path}.layerId`)
        : defaultLayer;
    if (!layerIds.has(layerId)) {
      fail(
        "INVALID_ARGUMENT",
        `${path}.layerId references missing layer "${layerId}".`,
      );
    }
    const id =
      record.id !== undefined
        ? assertSafeId(record.id, `${path}.id`)
        : `agent-ink-${context.document.strokes.length + index + 1}-${fnv1aHex(`${shape}:${JSON.stringify(box)}`)}`;
    if (existingStrokeIds.has(id) || addedIds.includes(id)) {
      fail("INVALID_ARGUMENT", `Duplicate stroke id "${id}".`, {
        strokeId: id,
      });
    }
    const color =
      record.color !== undefined
        ? assertSafeColor(record.color, `${path}.color`)
        : shape === "highlight"
          ? "#facc15"
          : "#1f53b8";
    const width =
      record.width !== undefined
        ? assertFiniteNumber(record.width, `${path}.width`, {
            min: CANVAS_LIMITS.minStrokeWidth,
            max: CANVAS_LIMITS.maxStrokeWidth,
          })
        : shape === "highlight"
          ? 18
          : 3;
    const opacity =
      record.opacity !== undefined
        ? assertFiniteNumber(record.opacity, `${path}.opacity`, {
            min: 0,
            max: 1,
          })
        : shape === "highlight"
          ? 0.35
          : 1;
    const tool =
      record.tool !== undefined
        ? assertSafeText(record.tool, `${path}.tool`, 32, {
            allowEmpty: false,
          })
        : shape === "highlight"
          ? "highlighter"
          : "pen";
    if (!(CANVAS_STROKE_TOOLS as readonly string[]).includes(tool)) {
      fail("INVALID_ARGUMENT", `${path}.tool is not a supported stroke tool.`);
    }
    const label =
      record.label !== undefined
        ? assertSafeText(
            record.label,
            `${path}.label`,
            CANVAS_LIMITS.maxTitleChars,
          )
        : undefined;
    const plan = buildCanvasAgentAnnotationPlan(
      {
        id,
        shape,
        layerId,
        box,
        tool: tool as CanvasStroke["tool"],
        color,
        width,
        opacity,
        ...(strokeTarget !== undefined ? { target: strokeTarget } : {}),
        ...(label !== undefined ? { label } : {}),
      },
      context.document,
    );
    const stroke = plan.strokes[0];
    if (stroke === undefined) {
      fail("EXPORT_FAILED", `${path} did not produce a stroke.`);
    }
    if (stroke.points.length > CANVAS_LIMITS.maxPointsPerStroke) {
      fail("LIMIT_EXCEEDED", `${path} exceeds per-stroke point cap.`);
    }
    commands.push({ type: "ink/add", stroke });
    addedIds.push(id);
  }
  const command = makeBatch("Agent: annotate canvas", commands);
  return writeResult(
    "canvas_annotate",
    context,
    command,
    "Agent: annotate canvas",
    { addedStrokeIds: addedIds },
  );
}

function handleAddStrokes(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
): CanvasAgentToolExecution {
  if (args.strokes === undefined) {
    fail("INVALID_ARGUMENT", "strokes is required.");
  }
  const strokes = assertArray(
    args.strokes,
    "strokes",
    1,
    CANVAS_AGENT_LIMITS.maxStrokes,
  );
  const layerIds = new Set(context.document.layers.map((layer) => layer.id));
  const existingIds = new Set(
    context.document.strokes.map((stroke) => stroke.id),
  );
  const nodeIds = new Set(context.document.nodes.map((node) => node.id));
  const edgeIds = new Set(context.document.edges.map((edge) => edge.id));
  const resourceIds = new Set(
    context.document.resources.map((resource) => resource.id),
  );
  const defaultLayer = defaultLayerId(context.document);
  const commands: CanvasCommand[] = [];
  const addedIds: string[] = [];
  let totalPoints = 0;
  for (const [index, item] of strokes.entries()) {
    const path = `strokes[${index}]`;
    const record = assertPlainObject(item, path);
    assertAllowedKeys(
      record,
      [
        "id",
        "layerId",
        "tool",
        "color",
        "width",
        "opacity",
        "points",
        "target",
      ],
      path,
    );
    if (record.points === undefined) {
      fail("INVALID_ARGUMENT", `${path}.points is required.`);
    }
    const rawPoints = assertArray(
      record.points,
      `${path}.points`,
      2,
      CANVAS_AGENT_LIMITS.maxPointsPerStroke,
    );
    totalPoints += rawPoints.length;
    if (totalPoints > CANVAS_AGENT_LIMITS.maxTotalStrokePoints) {
      fail(
        "LIMIT_EXCEEDED",
        `Total stroke points must not exceed ${CANVAS_AGENT_LIMITS.maxTotalStrokePoints}.`,
      );
    }
    const points: CanvasStrokePoint[] = rawPoints.map((point, pointIndex) => {
      const pointPath = `${path}.points[${pointIndex}]`;
      const tuple = assertArray(point, pointPath, 2, 3);
      const x = assertCoordinate(tuple[0], `${pointPath}[0]`);
      const y = assertCoordinate(tuple[1], `${pointPath}[1]`);
      if (tuple.length === 3 && tuple[2] !== undefined) {
        const pressure = assertFiniteNumber(tuple[2], `${pointPath}[2]`, {
          min: 0,
          max: 1,
        });
        return [x, y, pressure] as const;
      }
      return [x, y] as const;
    });
    const layerId =
      record.layerId !== undefined
        ? assertSafeId(record.layerId, `${path}.layerId`)
        : defaultLayer;
    if (!layerIds.has(layerId)) {
      fail(
        "INVALID_ARGUMENT",
        `${path}.layerId references missing layer "${layerId}".`,
      );
    }
    const tool =
      record.tool !== undefined
        ? assertSafeText(record.tool, `${path}.tool`, 32, {
            allowEmpty: false,
          })
        : "pen";
    if (!(CANVAS_STROKE_TOOLS as readonly string[]).includes(tool)) {
      fail("INVALID_ARGUMENT", `${path}.tool is not a supported stroke tool.`);
    }
    const color =
      record.color !== undefined
        ? assertSafeColor(record.color, `${path}.color`)
        : "#141820";
    const width =
      record.width !== undefined
        ? assertFiniteNumber(record.width, `${path}.width`, {
            min: CANVAS_LIMITS.minStrokeWidth,
            max: CANVAS_LIMITS.maxStrokeWidth,
          })
        : tool === "highlighter"
          ? 14
          : 2;
    const opacity =
      record.opacity !== undefined
        ? assertFiniteNumber(record.opacity, `${path}.opacity`, {
            min: 0,
            max: 1,
          })
        : tool === "highlighter"
          ? 0.35
          : 1;
    let target: CanvasStroke["target"];
    if (record.target !== undefined) {
      const targetRecord = assertPlainObject(record.target, `${path}.target`);
      assertAllowedKeys(targetRecord, ["kind", "id"], `${path}.target`);
      const targetKind = targetRecord.kind;
      if (
        targetKind !== "node" &&
        targetKind !== "edge" &&
        targetKind !== "layer" &&
        targetKind !== "resource"
      ) {
        fail("INVALID_ARGUMENT", `${path}.target.kind is invalid.`);
      }
      if (targetRecord.id === undefined) {
        fail("INVALID_ARGUMENT", `${path}.target.id is required.`);
      }
      const targetId = assertSafeId(targetRecord.id, `${path}.target.id`);
      if (targetKind === "node" && !nodeIds.has(targetId)) {
        fail("NOT_FOUND", `${path}.target references missing node.`);
      }
      if (targetKind === "edge" && !edgeIds.has(targetId)) {
        fail("NOT_FOUND", `${path}.target references missing edge.`);
      }
      if (targetKind === "layer" && !layerIds.has(targetId)) {
        fail("NOT_FOUND", `${path}.target references missing layer.`);
      }
      if (targetKind === "resource" && !resourceIds.has(targetId)) {
        fail("NOT_FOUND", `${path}.target references missing resource.`);
      }
      target = { kind: targetKind, id: targetId };
    }
    const id =
      record.id !== undefined
        ? assertSafeId(record.id, `${path}.id`)
        : `agent-stroke-${context.document.strokes.length + index + 1}-${fnv1aHex(stableStringify(points))}`;
    if (existingIds.has(id) || addedIds.includes(id)) {
      fail("INVALID_ARGUMENT", `Duplicate stroke id "${id}".`, {
        strokeId: id,
      });
    }
    const stroke = createCanvasStroke(points, {
      id,
      layerId,
      tool: tool as CanvasStroke["tool"],
      color,
      width,
      opacity,
      ...(target !== undefined ? { target } : {}),
    });
    commands.push({ type: "ink/add", stroke });
    addedIds.push(id);
  }
  const command = makeBatch("Agent: add bounded canvas strokes", commands);
  return writeResult(
    "canvas_add_strokes",
    context,
    command,
    "Agent: add bounded canvas strokes",
    { addedStrokeIds: addedIds },
  );
}

function summarizeGeneratorNode(
  node: CanvasNode,
): Readonly<Record<string, unknown>> {
  const data = node.data as unknown as Partial<CanvasGeneratorData>;
  const engine = data.engine === "plugin" ? "plugin" : "dsl";
  const mode = data.mode === "bake" ? "bake" : "live";
  const seed =
    typeof data.seed === "number" && Number.isFinite(data.seed) ? data.seed : 1;
  const title =
    typeof data.title === "string" && data.title.trim().length > 0
      ? truncateText(data.title.trim(), 160)
      : node.id;
  if (engine === "dsl") {
    const program = typeof data.program === "string" ? data.program : "";
    const parsed = parseCanvasGeneratorProgram(program);
    return {
      id: node.id,
      title,
      engine,
      mode,
      seed,
      language:
        typeof data.language === "string" && data.language.length > 0
          ? data.language
          : CANVAS_MOTION_DSL_LANGUAGE,
      programChars: program.length,
      status: parsed.ok ? "ready" : "invalid",
      diagnostics: parsed.diagnostics
        .slice(0, 4)
        .map((item) =>
          truncateText(
            `${item.code} (${item.line}:${item.column}): ${item.message}`,
            240,
          ),
        ),
    };
  }
  const pluginValid =
    typeof data.pluginId === "string" &&
    data.pluginId.length > 0 &&
    typeof data.nodeType === "string" &&
    data.nodeType.length > 0 &&
    typeof data.typeVersion === "number" &&
    Number.isInteger(data.typeVersion) &&
    data.typeVersion >= 1;
  return {
    id: node.id,
    title,
    engine,
    mode,
    seed,
    ...(typeof data.pluginId === "string" ? { pluginId: data.pluginId } : {}),
    ...(typeof data.nodeType === "string" ? { nodeType: data.nodeType } : {}),
    ...(typeof data.typeVersion === "number"
      ? { typeVersion: data.typeVersion }
      : {}),
    status: pluginValid ? "ready" : "invalid",
    diagnostics: pluginValid
      ? []
      : [
          "INVALID_GENERATOR (0:0): Plugin generator node is missing pluginId, nodeType or typeVersion.",
        ],
  };
}

function handleGetTimeline(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
): CanvasAgentToolExecution {
  const maxTracks =
    args.maxTracks !== undefined
      ? assertFiniteNumber(args.maxTracks, "maxTracks", {
          min: 1,
          max: CANVAS_AGENT_LIMITS.maxTimelineTracks,
          integer: true,
        })
      : CANVAS_AGENT_LIMITS.defaultTimelineTracks;
  const maxKeyframes =
    args.maxKeyframes !== undefined
      ? assertFiniteNumber(args.maxKeyframes, "maxKeyframes", {
          min: 1,
          max: CANVAS_AGENT_LIMITS.maxTimelineKeyframes,
          integer: true,
        })
      : CANVAS_AGENT_LIMITS.defaultTimelineKeyframes;
  const document = context.document;
  const timeline = document.timeline;
  const warnings: string[] = [];
  const allTracks = timeline?.tracks ?? [];
  const trackCount = allTracks.length;
  const keyframeCount = allTracks.reduce(
    (total, track) => total + track.keyframes.length,
    0,
  );
  const tracks = allTracks.slice(0, maxTracks).map((track) => ({
    id: track.id,
    target:
      track.target.kind === "camera"
        ? { kind: "camera" as const }
        : {
            kind: track.target.kind,
            ...(track.target.id !== undefined ? { id: track.target.id } : {}),
          },
    property: track.property,
    keyframeCount: track.keyframes.length,
    keyframes: track.keyframes.slice(0, maxKeyframes).map((keyframe) => ({
      id: keyframe.id,
      timeMs: keyframe.timeMs,
      value: keyframe.value,
      ...(keyframe.easing !== undefined ? { easing: keyframe.easing } : {}),
    })),
  }));
  if (trackCount > tracks.length) {
    warnings.push(
      `Returned first ${tracks.length} of ${trackCount} motion tracks.`,
    );
  }
  if (allTracks.some((track) => track.keyframes.length > maxKeyframes)) {
    warnings.push(
      `Keyframe previews are limited to ${maxKeyframes} per track.`,
    );
  }
  const allMarkers = timeline?.markers ?? [];
  const markers = allMarkers
    .slice(0, CANVAS_AGENT_LIMITS.maxTimelineMarkers)
    .map((marker) => ({
      id: marker.id,
      timeMs: marker.timeMs,
      ...(marker.label !== undefined
        ? { label: truncateText(marker.label, 160) }
        : {}),
    }));
  if (allMarkers.length > markers.length) {
    warnings.push(
      `Returned first ${markers.length} of ${allMarkers.length} markers.`,
    );
  }
  const generatorNodes = document.nodes.filter(
    (node) => node.type === "generator",
  );
  const generators = generatorNodes
    .slice(0, CANVAS_AGENT_LIMITS.maxTimelineGenerators)
    .map(summarizeGeneratorNode);
  if (generatorNodes.length > generators.length) {
    warnings.push(
      `Returned first ${generators.length} of ${generatorNodes.length} generator nodes.`,
    );
  }
  if (generatorNodes.some((node) => node.data.engine === "plugin")) {
    warnings.push(
      "Plugin generator nodes are evaluated only when a plugin motion host provides outputs.",
    );
  }
  if (timeline === undefined) {
    warnings.push("Canvas has no motion timeline.");
  }
  return readResult(
    "canvas_get_timeline",
    context,
    {
      present: timeline !== undefined,
      fps: timeline?.fps ?? CANVAS_MOTION_DEFAULT_FPS,
      durationMs: timeline?.durationMs ?? 0,
      loop: timeline?.loop === true,
      ...(timeline?.width !== undefined ? { width: timeline.width } : {}),
      ...(timeline?.height !== undefined ? { height: timeline.height } : {}),
      ...(timeline?.background !== undefined
        ? { background: timeline.background }
        : {}),
      markerCount: allMarkers.length,
      markers,
      trackCount,
      keyframeCount,
      tracks,
      generatorCount: generatorNodes.length,
      generators,
    },
    warnings,
  );
}

function handleAddKeyframe(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
): CanvasAgentToolExecution {
  if (args.target === undefined) {
    fail("INVALID_ARGUMENT", "target is required.");
  }
  const targetRecord = assertPlainObject(args.target, "target");
  assertAllowedKeys(targetRecord, ["kind", "id"], "target");
  if (targetRecord.kind === undefined) {
    fail("INVALID_ARGUMENT", "target.kind is required.");
  }
  const kind = assertSafeText(targetRecord.kind, "target.kind", 32, {
    allowEmpty: false,
  });
  if (!(CANVAS_MOTION_TARGET_KINDS as readonly string[]).includes(kind)) {
    fail(
      "INVALID_ARGUMENT",
      `target.kind must be one of: ${CANVAS_MOTION_TARGET_KINDS.join(", ")}.`,
    );
  }
  const targetKind = kind as CanvasMotionTargetKind;
  let target: CanvasMotionTarget;
  if (targetKind === "camera") {
    if (targetRecord.id !== undefined) {
      fail("INVALID_ARGUMENT", "camera target must not include an id.");
    }
    target = { kind: "camera" };
  } else {
    if (targetRecord.id === undefined) {
      fail(
        "INVALID_ARGUMENT",
        `target.id is required for ${targetKind} targets.`,
      );
    }
    const targetId = assertSafeId(targetRecord.id, "target.id");
    const exists =
      targetKind === "node"
        ? context.document.nodes.some((node) => node.id === targetId)
        : targetKind === "edge"
          ? context.document.edges.some((edge) => edge.id === targetId)
          : targetKind === "stroke"
            ? context.document.strokes.some((stroke) => stroke.id === targetId)
            : context.document.layers.some((layer) => layer.id === targetId);
    if (!exists) {
      fail(
        "NOT_FOUND",
        `target.id references missing ${targetKind} "${targetId}".`,
      );
    }
    target = { kind: targetKind, id: targetId };
  }
  if (args.property === undefined) {
    fail("INVALID_ARGUMENT", "property is required.");
  }
  const propertyText = assertSafeText(args.property, "property", 64, {
    allowEmpty: false,
  });
  const allowedProperties = getCanvasMotionPropertiesForTarget(targetKind);
  if (!(allowedProperties as readonly string[]).includes(propertyText)) {
    fail(
      "INVALID_ARGUMENT",
      `property "${propertyText}" is not animatable for ${targetKind} targets; allowed: ${allowedProperties.join(", ")}.`,
    );
  }
  const property = propertyText as CanvasMotionProperty;
  if (args.timeMs === undefined) {
    fail("INVALID_ARGUMENT", "timeMs is required.");
  }
  const timeMs = assertFiniteNumber(args.timeMs, "timeMs", {
    min: 0,
    max: CANVAS_MOTION_LIMITS.maxDurationMs,
  });
  if (args.value === undefined) {
    fail("INVALID_ARGUMENT", "value is required.");
  }
  let value: CanvasMotionValue;
  if (typeof args.value === "number" || typeof args.value === "boolean") {
    value = args.value;
  } else if (typeof args.value === "string") {
    value = assertSafeText(args.value, "value", CANVAS_LIMITS.maxTitleChars);
  } else {
    fail(
      "INVALID_ARGUMENT",
      "value must be a finite number, string or boolean.",
    );
  }
  if (!isValidCanvasMotionPropertyValue(targetKind, property, value)) {
    fail(
      "INVALID_ARGUMENT",
      `value is not valid for ${targetKind} property "${property}".`,
    );
  }
  let easing: CanvasMotionEasing | undefined;
  if (args.easing !== undefined) {
    const easingRecord = assertPlainObject(args.easing, "easing");
    assertAllowedKeys(easingRecord, ["type", "bezier"], "easing");
    if (easingRecord.type === undefined) {
      fail("INVALID_ARGUMENT", "easing.type is required.");
    }
    const easingType = assertSafeText(easingRecord.type, "easing.type", 32, {
      allowEmpty: false,
    });
    if (
      !(CANVAS_MOTION_EASING_TYPES as readonly string[]).includes(easingType)
    ) {
      fail(
        "INVALID_ARGUMENT",
        `easing.type must be one of: ${CANVAS_MOTION_EASING_TYPES.join(", ")}.`,
      );
    }
    let bezier: readonly number[] | undefined;
    if (easingRecord.bezier !== undefined) {
      const coords = assertArray(easingRecord.bezier, "easing.bezier", 4, 4);
      bezier = coords.map((item, index) =>
        assertFiniteNumber(item, `easing.bezier[${index}]`),
      );
    }
    const candidate = {
      type: easingType,
      ...(bezier !== undefined ? { bezier } : {}),
    } as CanvasMotionEasing;
    if (!isValidCanvasMotionEasing(candidate)) {
      fail(
        "INVALID_ARGUMENT",
        "easing is invalid; cubicBezier requires four finite bezier coordinates and other easings must not include bezier.",
      );
    }
    easing = candidate;
  }
  const keyframeId =
    args.id !== undefined ? assertSafeId(args.id, "id") : undefined;
  const existingTimeline = context.document.timeline;
  let timeline: CanvasTimeline;
  let createdTimeline = false;
  if (existingTimeline === undefined) {
    const durationMs = Math.min(
      CANVAS_MOTION_LIMITS.maxDurationMs,
      Math.max(5000, Math.ceil(timeMs)),
    );
    timeline = createCanvasTimeline({
      fps: CANVAS_MOTION_DEFAULT_FPS,
      durationMs,
      loop: false,
    });
    createdTimeline = true;
  } else {
    if (timeMs > existingTimeline.durationMs) {
      fail(
        "INVALID_ARGUMENT",
        `timeMs ${timeMs} exceeds the existing timeline duration ${existingTimeline.durationMs} ms.`,
        { durationMs: existingTimeline.durationMs },
      );
    }
    timeline = existingTimeline;
  }
  const result = upsertCanvasMotionKeyframe(timeline, {
    target,
    property,
    timeMs,
    value,
    ...(easing !== undefined ? { easing } : {}),
    ...(keyframeId !== undefined ? { keyframeId } : {}),
  });
  if (!result.ok) {
    const code =
      result.code === "TRACK_LIMIT" || result.code === "KEYFRAME_LIMIT"
        ? "LIMIT_EXCEEDED"
        : "INVALID_ARGUMENT";
    fail(code, result.message, { motionCode: result.code });
  }
  const nextTimeline = result.timeline;
  const command: CanvasCommand = {
    type: "timeline/replace",
    timeline: nextTimeline,
  };
  const totalKeyframes = nextTimeline.tracks.reduce(
    (total, track) => total + track.keyframes.length,
    0,
  );
  return writeResult(
    "canvas_add_keyframe",
    context,
    command,
    result.updated
      ? "Agent: update motion keyframe"
      : "Agent: add motion keyframe",
    {
      target,
      property,
      timeMs,
      value,
      ...(easing !== undefined ? { easing } : {}),
      trackId: result.trackId,
      keyframeId: result.keyframeId,
      updated: result.updated,
      createdTimeline,
      timeline: {
        fps: nextTimeline.fps,
        durationMs: nextTimeline.durationMs,
        loop: nextTimeline.loop === true,
        trackCount: nextTimeline.tracks.length,
        keyframeCount: totalKeyframes,
      },
    },
  );
}

function handleBakeGenerator(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
): CanvasAgentToolExecution {
  if (args.generatorNodeId === undefined) {
    fail("INVALID_ARGUMENT", "generatorNodeId is required.");
  }
  const generatorNodeId = assertSafeId(args.generatorNodeId, "generatorNodeId");
  const node = context.document.nodes.find(
    (item) => item.id === generatorNodeId,
  );
  if (node === undefined) {
    fail("NOT_FOUND", `Generator node "${generatorNodeId}" does not exist.`, {
      generatorNodeId,
    });
  }
  if (node.type !== "generator") {
    fail(
      "INVALID_ARGUMENT",
      `Node "${generatorNodeId}" is not a built-in generator node.`,
      { generatorNodeId },
    );
  }
  const data = node.data as unknown as CanvasGeneratorData;
  if (data.engine === "plugin") {
    fail(
      "CAPABILITY_DENIED",
      "Plugin generator nodes require a host plugin motion bridge and cannot be baked by the core Canvas Agent tool path.",
      { generatorNodeId, engine: "plugin" },
    );
  }
  if (data.engine !== "dsl") {
    fail("INVALID_NODE_DATA", "Generator node has an unsupported engine.", {
      generatorNodeId,
    });
  }
  const timeMs =
    args.timeMs !== undefined
      ? assertFiniteNumber(args.timeMs, "timeMs", {
          min: 0,
          max: CANVAS_MOTION_LIMITS.maxDurationMs,
        })
      : undefined;
  const run = runCanvasGeneratorNode(
    context.document,
    generatorNodeId,
    timeMs !== undefined ? { timeMs } : {},
  );
  if (
    !run.ok ||
    run.command === undefined ||
    run.command.type !== "generator/bake"
  ) {
    const diagnostics = run.execution.diagnostics;
    const first = diagnostics[0];
    const code = diagnostics.some((item) => item.code === "LIMIT_EXCEEDED")
      ? "LIMIT_EXCEEDED"
      : "INVALID_ARGUMENT";
    fail(
      code,
      `Generator "${generatorNodeId}" failed: ${
        first !== undefined
          ? `${first.code}: ${first.message}`
          : "execution failed"
      }`,
      {
        generatorNodeId,
        diagnostics: diagnostics
          .slice(0, 4)
          .map((item) =>
            truncateText(
              `${item.code} (${item.line}:${item.column}): ${item.message}`,
              240,
            ),
          ),
      },
    );
  }
  const command = run.command;
  return writeResult(
    "canvas_bake_generator",
    context,
    command,
    "Agent: bake canvas generator",
    {
      generatorNodeId,
      engine: "dsl",
      mode: "bake",
      timeMs: run.execution.timeMs,
      frame: run.execution.frame,
      fps: run.execution.fps,
      durationMs: run.execution.durationMs,
      seed: run.execution.seed,
      addedNodes: command.output.nodes.length,
      addedEdges: command.output.edges.length,
      addedStrokes: command.output.strokes.length,
      addedTracks: command.output.tracks.length,
    },
  );
}

async function handleExport(
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
  registry: CanvasNodeRegistry,
): Promise<CanvasAgentToolExecution> {
  if (args.format === undefined) {
    fail("INVALID_ARGUMENT", "format is required.");
  }
  const format = assertSafeText(args.format, "format", 32, {
    allowEmpty: false,
  });
  if (!(CANVAS_EXPORT_FORMATS as readonly string[]).includes(format)) {
    fail("EXPORT_FAILED", `Unsupported canvas export format "${format}".`);
  }
  const scope = args.scope ?? "canvas";
  if (scope !== "canvas" && scope !== "selection") {
    fail("INVALID_ARGUMENT", 'scope must be "canvas" or "selection".');
  }
  const fileName =
    args.fileName !== undefined
      ? assertSafeText(args.fileName, "fileName", 200, { allowEmpty: false })
      : undefined;
  const relativePath =
    args.relativePath !== undefined
      ? (() => {
          const raw = assertString(args.relativePath, "relativePath", {
            allowEmpty: false,
            maxLength: 1024,
          });
          if (
            raw.includes("..") ||
            raw.startsWith("/") ||
            raw.startsWith("\\") ||
            !isSafeRelativeVaultPath(raw)
          ) {
            fail(
              "PATH_TRAVERSAL",
              "relativePath must be a safe Vault-relative path without traversal.",
            );
          }
          return raw;
        })()
      : undefined;
  if (
    fileName !== undefined &&
    (fileName.includes("/") ||
      fileName.includes("\\") ||
      fileName.includes("..") ||
      fileName.includes(":"))
  ) {
    fail(
      "PATH_TRAVERSAL",
      "fileName must be a safe base file name without path separators.",
    );
  }
  if (fileName !== undefined) {
    assertNoUnsafeScheme(fileName, "fileName");
  }
  const theme =
    args.theme !== undefined
      ? assertSafeText(args.theme, "theme", 16, { allowEmpty: false })
      : undefined;
  if (
    theme !== undefined &&
    theme !== "light" &&
    theme !== "dark" &&
    theme !== "auto"
  ) {
    fail("INVALID_ARGUMENT", 'theme must be "light", "dark" or "auto".');
  }
  let background: string | undefined;
  if (args.background !== undefined) {
    const raw = assertSafeText(args.background, "background", 64, {
      allowEmpty: false,
    });
    if (raw !== "theme" && raw !== "transparent" && !isValidCanvasColor(raw)) {
      fail(
        "INVALID_ARGUMENT",
        "background must be theme, transparent or a safe color.",
      );
    }
    background = raw;
  }
  let scale: 1 | 2 | undefined;
  if (args.scale !== undefined) {
    const raw = assertFiniteNumber(args.scale, "scale", {
      min: 1,
      max: 2,
      integer: true,
    });
    scale = raw === 1 ? 1 : 2;
  }
  const title =
    args.title !== undefined
      ? assertSafeText(args.title, "title", CANVAS_LIMITS.maxTitleChars)
      : undefined;
  if (context.exportCanvas === undefined) {
    fail(
      "PERSISTENCE_FAILED",
      "Canvas export persistence is not configured on this host.",
    );
  }
  let selection:
    | {
        readonly nodeIds: readonly string[];
        readonly edgeIds: readonly string[];
        readonly strokeIds: readonly string[];
      }
    | undefined;
  if (scope === "selection") {
    const nodeIds = selectionIds(context, "nodes").slice(
      0,
      CANVAS_AGENT_LIMITS.maxExportSelectionIds,
    );
    const edgeIds = selectionIds(context, "edges").slice(
      0,
      CANVAS_AGENT_LIMITS.maxExportSelectionIds,
    );
    const strokeIds = selectionIds(context, "strokes").slice(
      0,
      CANVAS_AGENT_LIMITS.maxExportSelectionIds,
    );
    if (nodeIds.length + edgeIds.length + strokeIds.length === 0) {
      fail(
        "EXPORT_FAILED",
        "Selection-scoped export requires an explicit active selection.",
      );
    }
    selection = { nodeIds, edgeIds, strokeIds };
  }
  const exportOptions: CanvasExportOptions = { nodeRegistry: registry };
  let result: CanvasExportResult;
  try {
    result = await exportCanvasDocument(
      context.document,
      {
        format: format as CanvasExportFormat,
        scope,
        ...(selection !== undefined ? { selection } : {}),
        ...(theme !== undefined ? { theme } : {}),
        ...(background !== undefined ? { background } : {}),
        ...(scale !== undefined ? { scale } : {}),
        ...(title !== undefined ? { title } : {}),
      },
      exportOptions,
    );
  } catch (error: unknown) {
    if (error instanceof CanvasAgentToolError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    fail("EXPORT_FAILED", `Canvas export failed: ${message}`);
  }
  const requestedName = fileName ?? result.fileName;
  const receipt = await context.exportCanvas({
    result,
    ...(relativePath !== undefined ? { requestedPath: relativePath } : {}),
    fileName: requestedName,
    format: result.format,
    scope,
    sourceCanvasRelativePath: context.canvas.relativePath,
  });
  const warnings = [
    ...result.warnings,
    ...(receipt.hiddenByGlob === true && receipt.globWarning !== undefined
      ? [receipt.globWarning]
      : []),
  ];
  return {
    tool: "canvas_export",
    mutates: false,
    result: {
      ok: true,
      tool: "canvas_export",
      canvas: canvasRefFromContext(context, "canvas_export", warnings, {
        ...(receipt.sha256 !== undefined
          ? { sha256: receipt.sha256 }
          : context.canvas.sha256 !== undefined
            ? { sha256: context.canvas.sha256 }
            : {}),
      }),
      changed: emptyChanged(),
      changes: [],
      undoable: false,
      undoCommandIds: [],
      warnings,
      data: {
        format: result.format,
        scope,
        encoding: result.encoding,
        byteLength: result.byteLength,
        fidelity: result.fidelity,
        fileName: receipt.relativePath,
        relativePath: receipt.relativePath,
        ...(receipt.sourceRefId !== undefined
          ? { sourceRefId: receipt.sourceRefId }
          : {}),
        ...(receipt.filePath !== undefined
          ? { filePath: receipt.filePath }
          : {}),
        ...(receipt.sha256 !== undefined ? { sha256: receipt.sha256 } : {}),
        ...(receipt.renamed === true ? { renamed: true } : {}),
        unsupportedNodes: result.unsupportedNodes.slice(0, 50),
        skippedNodes: result.skippedNodes.slice(0, 50),
      },
    },
  };
}

/**
 * Executes one typed Canvas Agent tool against the provided validated document.
 * Read tools require no approval; write tools return a single undoable `batch`
 * command and next validated document for host persistence. The executor never
 * performs filesystem or network I/O except through explicit host callbacks.
 *
 * Time complexity: O(N + E + S) over document nodes/edges/strokes plus bounded
 * argument sizes. Space complexity: O(N + E + S) for validation snapshots.
 *
 * @param tool Tool name requested by the Agent or Local MCP client.
 * @param args Raw parsed JSON arguments.
 * @param context Validated document, canvas metadata, explicit selection context and host callbacks.
 * @returns Bounded tool result, next document/command for writes, and mutation flag.
 * @throws {CanvasAgentToolError} With structured codes on validation, bounds, security or capability errors.
 */
export async function executeCanvasAgentTool(
  tool: string,
  args: Record<string, unknown>,
  context: CanvasAgentToolContext,
): Promise<CanvasAgentToolExecution> {
  const descriptor = descriptorByName.get(tool as CanvasAgentToolName);
  if (descriptor === undefined) {
    fail("UNSUPPORTED_TOOL", `Unsupported Canvas Agent tool "${tool}".`, {
      tool,
    });
  }
  const canonicalTool = descriptor.name;
  const validatedArgs = validateArgumentEnvelope(args);
  readCanvasArgsBase(validatedArgs, canonicalTool);
  extractCanvasAgentToolTarget(validatedArgs);
  let document: CanvasDocument;
  try {
    assertValidCanvasDocument(context.document);
    document = context.document;
  } catch (error: unknown) {
    if (error instanceof CanvasDocumentError) {
      fail("INVALID_CANVAS", error.message, {
        canvasCode: error.code,
        errors: error.errors.slice(0, 8),
      });
    }
    throw error;
  }
  const normalizedContext: CanvasAgentToolContext = {
    ...context,
    document,
    canvas: {
      ...context.canvas,
      documentId: context.canvas.documentId ?? document.id,
    },
  };
  const registry = context.registry ?? getDefaultCanvasNodeRegistry();
  try {
    switch (canonicalTool) {
      case "canvas_get":
      case "canvas_get_summary":
        return handleGet(
          canonicalTool,
          validatedArgs,
          normalizedContext,
          registry,
        );
      case "canvas_list_nodes":
        return handleListNodes(validatedArgs, normalizedContext, registry);
      case "canvas_get_selection":
        return handleGetSelection(validatedArgs, normalizedContext);
      case "canvas_get_node_details":
        return handleGetNodeDetails(validatedArgs, normalizedContext, registry);
      case "canvas_find_path":
        return handleFindPath(validatedArgs, normalizedContext);
      case "canvas_get_timeline":
        return handleGetTimeline(validatedArgs, normalizedContext);
      case "canvas_add_nodes":
        return handleAddNodes(validatedArgs, normalizedContext, registry);
      case "canvas_update_node":
        return handleUpdateNode(validatedArgs, normalizedContext, registry);
      case "canvas_add_edges":
        return handleAddEdges(validatedArgs, normalizedContext, registry);
      case "canvas_remove_nodes":
        return handleRemove(
          "canvas_remove_nodes",
          validatedArgs,
          normalizedContext,
        );
      case "canvas_remove_edges":
        return handleRemove(
          "canvas_remove_edges",
          validatedArgs,
          normalizedContext,
        );
      case "canvas_group_nodes":
        return handleGroupNodes(validatedArgs, normalizedContext, registry);
      case "canvas_auto_layout":
        return handleAutoLayout(validatedArgs, normalizedContext);
      case "canvas_from_evidence":
        return handleFromEvidence(validatedArgs, normalizedContext, registry);
      case "canvas_export":
        return await handleExport(validatedArgs, normalizedContext, registry);
      case "canvas_annotate":
        return handleAnnotate(validatedArgs, normalizedContext);
      case "canvas_add_strokes":
        return handleAddStrokes(validatedArgs, normalizedContext);
      case "canvas_add_keyframe":
        return handleAddKeyframe(validatedArgs, normalizedContext);
      case "canvas_bake_generator":
        return handleBakeGenerator(validatedArgs, normalizedContext);
      default: {
        const exhaustive: never = canonicalTool;
        fail(
          "UNSUPPORTED_TOOL",
          `Unsupported Canvas Agent tool "${String(exhaustive)}".`,
        );
      }
    }
  } catch (error: unknown) {
    if (error instanceof CanvasAgentToolError) {
      throw error;
    }
    if (error instanceof CanvasDocumentError) {
      throw new CanvasAgentToolError(
        mapCanvasDocumentErrorCode(error.code),
        error.message,
        { canvasCode: error.code, errors: error.errors.slice(0, 8) },
      );
    }
    throw error;
  }
}

/**
 * Returns the typed tool descriptor for a Canvas Agent tool name.
 *
 * @param tool Tool name string.
 * @returns Descriptor or `undefined` when unknown.
 */
export function getCanvasAgentToolDescriptor(
  tool: string,
): CanvasAgentToolDescriptor | undefined {
  return descriptorByName.get(tool as CanvasAgentToolName);
}

/**
 * Returns whether a tool name is a read-only Canvas Agent tool.
 *
 * @param tool Tool name.
 * @returns `true` when the tool never mutates the canvas.
 */
export function isCanvasAgentReadTool(
  tool: string,
): tool is CanvasAgentReadToolName {
  return (CANVAS_AGENT_READ_TOOLS as readonly string[]).includes(tool);
}

/**
 * Returns whether a tool name is a write Canvas Agent tool.
 *
 * @param tool Tool name.
 * @returns `true` when the tool mutates the canvas and requires approval.
 */
export function isCanvasAgentWriteTool(
  tool: string,
): tool is CanvasAgentWriteToolName {
  return (CANVAS_AGENT_WRITE_TOOLS as readonly string[]).includes(tool);
}

/**
 * Validates a raw document candidate and reports whether it contains only
 * registry-known node types. Helper for host persistence and tests.
 *
 * @param document Candidate document.
 * @param registry Optional node registry.
 * @returns Validation result with errors.
 */
export function validateCanvasAgentDocumentForRegistry(
  document: unknown,
  registry: CanvasNodeRegistry = getDefaultCanvasNodeRegistry(),
): { readonly valid: boolean; readonly errors: readonly string[] } {
  const result = validateCanvasDocument(document);
  if (!result.valid || result.document === null) {
    return { valid: false, errors: result.errors };
  }
  const errors: string[] = [];
  for (const node of result.document.nodes) {
    const definition = registry.resolveLatest(node.type);
    if (definition === null) {
      errors.push(`Node "${node.id}" has unregistered type "${node.type}".`);
      continue;
    }
    const dataReport = validateCanvasNodeData(definition, node.data, { node });
    if (!dataReport.valid) {
      errors.push(`Node "${node.id}" invalid: ${dataReport.errors.join("; ")}`);
    }
  }
  return { valid: errors.length === 0, errors };
}
