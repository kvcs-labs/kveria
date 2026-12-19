import type { ReactNode } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  Position,
  getBezierPath,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import type { LocaleId } from "@kveria/core";
import type {
  WorkflowNodeTypeRegistration,
  WorkflowNodeTraceStatus,
} from "../types.ts";
import { getWorkflowUiTranslations } from "./i18n.ts";

/** Run-time visual status shown on a workflow node card. */
export type WorkflowNodeRunStatus =
  WorkflowNodeTraceStatus | "running" | "idle";

/** Data payload attached to every React Flow workflow node. */
export interface WorkflowFlowNodeData extends Record<string, unknown> {
  readonly nodeId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly nodeLabel: string;
  readonly typeLabel: string;
  readonly typeDescription: string;
  readonly category: string;
  readonly ports: WorkflowNodeTypeRegistration["ports"];
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly unknownType: boolean;
  readonly status: WorkflowNodeRunStatus;
  readonly errorMessage: string | null;
  readonly cacheHit: boolean;
  readonly durationMs: number | null;
  readonly locale: LocaleId;
}

/** React Flow node specialization used by the workflow editor. */
export type WorkflowFlowNode = Node<WorkflowFlowNodeData, "workflowNode">;

/** Data payload attached to every React Flow workflow edge. */
export interface WorkflowFlowEdgeData extends Record<string, unknown> {
  readonly edgeId: string;
  readonly kind: "data" | "control" | "approval";
  readonly labelText: string;
  readonly locale: LocaleId;
}

/** React Flow edge specialization used by the workflow editor. */
export type WorkflowFlowEdge = Edge<WorkflowFlowEdgeData, "workflowEdge">;

const ZH_NODE_LABELS: Readonly<Record<string, string>> = {
  start: "开始",
  end: "结束",
  "flow.branch": "分支",
  "flow.condition": "条件",
  "flow.loop": "循环",
  "flow.foreach": "遍历",
  "flow.parallel": "并行",
  "flow.fanout": "分发",
  "flow.join": "汇合",
  "flow.subflow": "子流程",
  "human.approval": "人工审批",
  "flow.delay": "延迟",
  "agent.builtin": "内置代理",
  "agent.acp": "ACP 代理",
  "llm.complete": "LLM 补全",
  "qcce.query": "QCCE 查询",
  "vault.search": "仓库搜索",
  "vault.read_note": "读取笔记",
  "vault.write_note": "写入笔记",
  "canvas.add_evidence": "添加画布证据",
  "canvas.generate_nodes": "生成画布节点",
  "canvas.render_motion": "渲染画布动效",
  "mcp.tool": "MCP 工具",
  "plugin.tool": "插件工具",
  "data.template": "模板",
  "data.transform": "转换",
  "data.table": "表格",
  "export.markdown": "导出 Markdown",
  "export.svg": "导出 SVG",
  "core.start": "开始（核心）",
  "core.end": "结束（核心）",
  "core.transform": "转换（核心）",
  "core.condition": "条件（核心）",
  "core.wait": "等待（核心）",
  "core.approval": "审批占位（核心）",
  "core.loop": "循环（核心）",
  "core.foreach": "遍历（核心）",
  "core.map": "映射（核心）",
  "core.fanout": "分发（核心）",
  "core.join": "汇合（核心）",
  "core.merge": "合并（核心）",
  "core.subflow": "子流程（核心）",
};

/**
 * Resolves a localized node type label from registration metadata.
 *
 * @param registration Node type registration when known.
 * @param type Workflow node type token.
 * @param locale Active UI locale.
 * @returns Localized label string.
 */
export function resolveWorkflowTypeLabel(
  registration: WorkflowNodeTypeRegistration | undefined,
  type: string,
  locale: LocaleId,
): string {
  if (locale === "zh-CN") {
    const zh = ZH_NODE_LABELS[type];
    if (zh !== undefined) {
      return zh;
    }
  }
  return registration?.label ?? type;
}

/**
 * Resolves a localized node type description from registration metadata.
 *
 * @param registration Node type registration when known.
 * @param type Workflow node type token.
 * @returns Description string.
 */
export function resolveWorkflowTypeDescription(
  registration: WorkflowNodeTypeRegistration | undefined,
  type: string,
): string {
  return registration?.description ?? type;
}

/**
 * Resolves the localized label of one configuration field.
 *
 * @param field Config schema field.
 * @param locale Active UI locale.
 * @returns Localized field label.
 */
export function resolveWorkflowFieldLabel(
  field: { readonly label: string; readonly labelZhCn?: string },
  locale: LocaleId,
): string {
  return locale === "zh-CN" && field.labelZhCn !== undefined
    ? field.labelZhCn
    : field.label;
}

/**
 * Resolves the localized description of one configuration field.
 *
 * @param field Config schema field.
 * @param locale Active UI locale.
 * @returns Localized description or undefined.
 */
export function resolveWorkflowFieldDescription(
  field: {
    readonly description?: string;
    readonly descriptionZhCn?: string;
  },
  locale: LocaleId,
): string | undefined {
  if (locale === "zh-CN" && field.descriptionZhCn !== undefined) {
    return field.descriptionZhCn;
  }
  return field.description;
}

function statusLabel(status: WorkflowNodeRunStatus, locale: LocaleId): string {
  const t = getWorkflowUiTranslations(locale);
  switch (status) {
    case "running":
      return t.workflowNodeStatusRunning;
    case "succeeded":
      return t.workflowNodeStatusSucceeded;
    case "failed":
      return t.workflowNodeStatusFailed;
    case "skipped":
      return t.workflowNodeStatusSkipped;
    case "cancelled":
      return t.workflowNodeStatusCancelled;
    default:
      return t.workflowNodeStatusIdle;
  }
}

function statusColor(status: WorkflowNodeRunStatus): string {
  switch (status) {
    case "running":
      return "var(--accent-primary)";
    case "succeeded":
      return "var(--status-success)";
    case "failed":
      return "var(--status-danger)";
    case "skipped":
    case "cancelled":
      return "var(--status-warning)";
    default:
      return "var(--text-muted)";
  }
}

function WorkflowNodeCard({ id, data, selected }: NodeProps): ReactNode {
  const flowData = data as unknown as WorkflowFlowNodeData;
  const t = getWorkflowUiTranslations(flowData.locale);
  const inputs = flowData.ports.filter((port) => port.direction === "input");
  const outputs = flowData.ports.filter((port) => port.direction === "output");
  const inputCount = Math.max(1, inputs.length);
  const outputCount = Math.max(1, outputs.length);
  const borderColor = selected
    ? "var(--accent-primary)"
    : flowData.status === "failed"
      ? "var(--status-danger)"
      : flowData.disabled
        ? "var(--status-warning)"
        : "var(--border-subtle)";
  return (
    <div
      data-testid={`kveria-workflow-node-${id}`}
      data-node-id={id}
      data-node-type={flowData.nodeType}
      data-node-status={flowData.status}
      data-disabled={flowData.disabled ? "true" : "false"}
      role="group"
      aria-label={`${flowData.typeLabel}: ${flowData.nodeLabel || id}`}
      className="kveria-workflow-node relative flex w-full min-w-44 flex-col rounded-xl border-2 shadow-sm"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor,
        color: "var(--text-primary)",
        opacity: flowData.disabled ? 0.72 : 1,
        width: "100%",
        minWidth: 188,
      }}
    >
      {inputs.map((port, index) => (
        <Handle
          key={`in-${port.id}`}
          type="target"
          position={Position.Left}
          id={port.id}
          isConnectable={!flowData.readOnly}
          data-testid={`kveria-workflow-handle-${id}-input-${port.id}`}
          data-port-id={port.id}
          data-port-direction="input"
          data-port-type={port.dataType}
          className="kveria-workflow-handle kveria-workflow-handle-input"
          style={{
            top: `${((index + 1) / (inputCount + 1)) * 100}%`,
          }}
        />
      ))}
      {outputs.map((port, index) => (
        <Handle
          key={`out-${port.id}`}
          type="source"
          position={Position.Right}
          id={port.id}
          isConnectable={!flowData.readOnly}
          data-testid={`kveria-workflow-handle-${id}-output-${port.id}`}
          data-port-id={port.id}
          data-port-direction="output"
          data-port-type={port.dataType}
          className="kveria-workflow-handle kveria-workflow-handle-output"
          style={{
            top: `${((index + 1) / (outputCount + 1)) * 100}%`,
          }}
        />
      ))}
      <div
        className="flex items-center gap-1 border-b px-2 py-1.5"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: statusColor(flowData.status) }}
        />
        <span
          data-testid={`kveria-workflow-node-type-${id}`}
          className="truncate text-[11px] font-semibold"
        >
          {flowData.typeLabel}
        </span>
        <span
          className="ml-auto shrink-0 rounded px-1 py-0.5 text-[9px] uppercase tracking-wide"
          style={{
            backgroundColor: "var(--md-secondary-container)",
            color: "var(--md-on-secondary-container)",
          }}
        >
          {flowData.category}
        </span>
      </div>
      <div className="flex flex-col gap-1 px-2 py-1.5">
        <span
          data-testid={`kveria-workflow-node-label-${id}`}
          className="truncate text-xs font-medium"
        >
          {flowData.nodeLabel || id}
        </span>
        <span
          className="truncate text-[10px]"
          style={{ color: "var(--text-muted)" }}
        >
          {flowData.nodeType}@{flowData.typeVersion}
        </span>
        {flowData.unknownType && (
          <span
            className="w-fit rounded px-1 py-0.5 text-[9px] font-semibold"
            style={{
              backgroundColor: "var(--status-warning)",
              color: "var(--surface-canvas)",
            }}
          >
            {t.workflowUnknownNodeBadge}
          </span>
        )}
        {flowData.disabled && (
          <span
            className="w-fit rounded px-1 py-0.5 text-[9px] font-semibold"
            style={{
              backgroundColor: "var(--md-secondary-container)",
              color: "var(--md-on-secondary-container)",
            }}
          >
            {t.workflowInspectorDisabled}
          </span>
        )}
        <span
          data-testid={`kveria-workflow-node-status-${id}`}
          className="w-fit rounded-full border px-1.5 py-0.5 text-[9px] font-semibold"
          style={{
            borderColor: statusColor(flowData.status),
            color: statusColor(flowData.status),
          }}
        >
          {statusLabel(flowData.status, flowData.locale)}
          {flowData.cacheHit ? " · cache" : ""}
        </span>
        {flowData.errorMessage !== null && flowData.errorMessage.length > 0 && (
          <span
            data-testid={`kveria-workflow-node-error-${id}`}
            className="line-clamp-2 text-[10px]"
            style={{ color: "var(--status-danger)" }}
          >
            {flowData.errorMessage}
          </span>
        )}
      </div>
      <div
        className="flex items-center justify-between gap-1 border-t px-2 py-1 text-[9px]"
        style={{
          borderColor: "var(--border-subtle)",
          color: "var(--text-muted)",
        }}
      >
        <span>
          {t.workflowPortsInput}:{" "}
          {inputs.map((port) => port.id).join(", ") || "—"}
        </span>
        <span>
          {t.workflowPortsOutput}:{" "}
          {outputs.map((port) => port.id).join(", ") || "—"}
        </span>
      </div>
    </div>
  );
}

function WorkflowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps): ReactNode {
  const edgeData = data as unknown as WorkflowFlowEdgeData | undefined;
  const kind = edgeData?.kind ?? "data";
  const locale = edgeData?.locale ?? "en";
  const t = getWorkflowUiTranslations(locale);
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const stroke =
    selected === true
      ? "var(--accent-primary)"
      : kind === "approval"
        ? "var(--status-warning)"
        : kind === "control"
          ? "var(--status-success)"
          : "var(--text-muted)";
  const kindLabel =
    kind === "approval"
      ? t.workflowEdgeKindApproval
      : kind === "control"
        ? t.workflowEdgeKindControl
        : t.workflowEdgeKindData;
  const serializedLabel = edgeData?.labelText ?? "";
  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke,
          strokeWidth: selected === true ? 2.4 : 1.6,
          strokeDasharray: kind === "control" ? "6 4" : undefined,
        }}
      />
      <EdgeLabelRenderer>
        <div
          data-testid={`kveria-workflow-edge-${id}`}
          data-edge-kind={kind}
          className="nodrag nopan pointer-events-none absolute rounded border px-1 py-0.5 text-[9px] font-medium"
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            backgroundColor: "var(--surface-panel)",
            borderColor: stroke,
            color: "var(--text-primary)",
          }}
        >
          {kindLabel}
          {serializedLabel.length > 0 ? `: ${serializedLabel}` : ""}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

/** Stable React Flow node type map for workflow nodes. */
export const WORKFLOW_FLOW_NODE_TYPES = {
  workflowNode: WorkflowNodeCard,
} as const;

/** Stable React Flow edge type map for workflow edges. */
export const WORKFLOW_FLOW_EDGE_TYPES = {
  workflowEdge: WorkflowEdge,
} as const;
