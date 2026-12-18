import { useEffect, useState, type ReactNode } from "react";
import { Handle, NodeResizer, Position, type NodeProps } from "@xyflow/react";
import type { CanvasNode, CanvasResourceRef } from "./types.ts";
import type { CanvasTranslationCatalog } from "./i18n.ts";

/** Localized label subset passed to Canvas React Flow node components. */
export type CanvasNodeLabels = Pick<
  CanvasTranslationCatalog,
  | "canvasNodeNoteTitle"
  | "canvasNodeVaultNoteTitle"
  | "canvasNodeFileTitle"
  | "canvasNodeImageTitle"
  | "canvasNodeVisualTitle"
  | "canvasNodeEvidenceTitle"
  | "canvasNodeGroupTitle"
  | "canvasNodeOpenReference"
  | "canvasNodePathLabel"
  | "canvasNodeTextPlaceholder"
  | "canvasNodeTitlePlaceholder"
  | "canvasNodeGroupTitlePlaceholder"
  | "canvasNodeReferenceMissing"
  | "canvasNodeReferenceUnsupported"
  | "canvasNodeUnknownType"
  | "canvasNodeUnknownHint"
  | "canvasNodeStatusMissing"
  | "canvasNodeStatusStale"
>;

/** Callbacks and metadata injected into every custom React Flow node. */
export interface CanvasFlowNodeData extends Record<string, unknown> {
  readonly node: CanvasNode;
  readonly readOnly: boolean;
  readonly labels: CanvasNodeLabels;
  readonly onUpdateData: (
    nodeId: string,
    patch: Record<string, unknown>,
  ) => void;
  readonly onResize: (nodeId: string, width: number, height: number) => void;
  readonly onOpenReference?: (
    reference: CanvasResourceRef,
    node: CanvasNode,
  ) => void;
}

function asData(raw: Record<string, unknown>): CanvasFlowNodeData {
  return raw as unknown as CanvasFlowNodeData;
}

function titleForType(node: CanvasNode, labels: CanvasNodeLabels): string {
  switch (node.type) {
    case "note":
      return labels.canvasNodeNoteTitle;
    case "vault-note":
      return labels.canvasNodeVaultNoteTitle;
    case "file":
      return labels.canvasNodeFileTitle;
    case "image":
      return labels.canvasNodeImageTitle;
    case "visual-reference":
      return labels.canvasNodeVisualTitle;
    case "evidence":
      return labels.canvasNodeEvidenceTitle;
    case "group":
      return labels.canvasNodeGroupTitle;
    default:
      return labels.canvasNodeUnknownType;
  }
}

function readString(
  data: Readonly<Record<string, unknown>>,
  key: string,
): string {
  const value = data[key];
  return typeof value === "string" ? value : "";
}

function readReference(
  data: Readonly<Record<string, unknown>>,
): CanvasResourceRef | null {
  const raw = data.reference;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (
    typeof record.sourceRefId !== "string" ||
    typeof record.path !== "string"
  ) {
    return null;
  }
  return raw as CanvasResourceRef;
}

function EditableTitle({
  value,
  placeholder,
  testId,
  readOnly,
  onCommit,
}: {
  readonly value: string;
  readonly placeholder: string;
  readonly testId: string;
  readonly readOnly: boolean;
  readonly onCommit: (next: string) => void;
}): ReactNode {
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    setDraft(value);
  }, [value]);
  return (
    <input
      type="text"
      data-testid={testId}
      aria-label={placeholder}
      value={draft}
      readOnly={readOnly}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== value) {
          onCommit(draft);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        }
        if (event.key !== "Escape") {
          event.stopPropagation();
        }
      }}
      className="nodrag nowheel nopan kveria-canvas-node-title min-w-0 flex-1 border-b border-transparent bg-transparent px-1 py-0.5 text-[11px] font-semibold outline-none focus:border-current"
      style={{ color: "var(--text-primary)" }}
    />
  );
}

function readGraphStatus(node: CanvasNode): "missing" | "stale" | null {
  const status = node.data.graphStatus;
  return status === "missing" || status === "stale" ? status : null;
}

function GraphStatusBadge({
  node,
  labels,
}: {
  readonly node: CanvasNode;
  readonly labels: CanvasNodeLabels;
}): ReactNode {
  const status = readGraphStatus(node);
  if (status === null) {
    return null;
  }
  return (
    <span
      data-testid={`kveria-canvas-node-status-${node.id}`}
      data-graph-status={status}
      className="rounded-full border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide"
      style={{
        borderColor:
          status === "missing"
            ? "var(--status-danger)"
            : "var(--status-warning)",
        color:
          status === "missing"
            ? "var(--status-danger)"
            : "var(--status-warning)",
      }}
    >
      {status === "missing"
        ? labels.canvasNodeStatusMissing
        : labels.canvasNodeStatusStale}
    </span>
  );
}

function ReferenceBody({
  node,
  data,
  readOnly,
  labels,
}: {
  readonly node: CanvasNode;
  readonly data: CanvasFlowNodeData;
  readonly readOnly: boolean;
  readonly labels: CanvasNodeLabels;
}): ReactNode {
  const reference = readReference(node.data);
  const excerpt = readString(node.data, "excerpt");
  const text = readString(node.data, "text");
  const alt = readString(node.data, "alt");
  const quote = readString(node.data, "quote");
  const citation = readString(node.data, "citation");
  const typeTitle = titleForType(node, labels);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden">
      <div className="flex items-center gap-1.5">
        <NodeDragGrip nodeId={node.id} />
        <span
          className="rounded px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
          style={{
            backgroundColor: "var(--md-secondary-container)",
            color: "var(--md-on-secondary-container)",
          }}
        >
          {typeTitle}
        </span>
        <GraphStatusBadge node={node} labels={labels} />
        <EditableTitle
          value={readString(node.data, "title")}
          placeholder={labels.canvasNodeTitlePlaceholder}
          testId={`kveria-canvas-node-title-${node.id}`}
          readOnly={readOnly}
          onCommit={(title) => data.onUpdateData(node.id, { title })}
        />
      </div>
      {reference !== null ? (
        <div className="flex items-center justify-between gap-1 text-[10px]">
          <span
            className="min-w-0 truncate"
            title={`${reference.sourceRefId}/${reference.path}`}
            style={{ color: "var(--text-muted)" }}
          >
            {reference.path}
          </span>
          <button
            type="button"
            data-testid={`kveria-canvas-node-open-${node.id}`}
            className="nodrag nopan nowheel kveria-btn shrink-0 px-1.5 py-0.5 text-[10px]"
            onClick={(event) => {
              event.stopPropagation();
              data.onOpenReference?.(reference, node);
            }}
          >
            {labels.canvasNodeOpenReference}
          </button>
        </div>
      ) : node.type === "evidence" ? null : (
        <span
          className="text-[10px] italic"
          style={{ color: "var(--text-muted)" }}
        >
          {node.type === "vault-note" ||
          node.type === "file" ||
          node.type === "image" ||
          node.type === "visual-reference"
            ? labels.canvasNodeReferenceMissing
            : labels.canvasNodeReferenceUnsupported}
        </span>
      )}
      {excerpt.length > 0 && (
        <p
          className="m-0 line-clamp-3 text-[11px]"
          style={{ color: "var(--text-muted)" }}
        >
          {excerpt}
        </p>
      )}
      {alt.length > 0 && (
        <p
          className="m-0 truncate text-[10px]"
          style={{ color: "var(--text-muted)" }}
        >
          {alt}
        </p>
      )}
      {quote.length > 0 && (
        <blockquote
          className="m-0 line-clamp-2 border-l-2 pl-1.5 text-[11px] italic"
          style={{
            borderColor: "var(--border-subtle)",
            color: "var(--text-muted)",
          }}
        >
          {quote}
        </blockquote>
      )}
      {citation.length > 0 && (
        <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
          {citation}
        </span>
      )}
      {text.length > 0 && (
        <p className="m-0 line-clamp-3 text-[11px]">{text}</p>
      )}
    </div>
  );
}

function NodeDragGrip({ nodeId }: { readonly nodeId: string }): ReactNode {
  return (
    <span
      data-testid={`kveria-canvas-node-drag-${nodeId}`}
      aria-hidden="true"
      className="inline-flex h-4 w-3 shrink-0 cursor-grab items-center justify-center text-[9px] leading-none opacity-60"
      style={{ color: "var(--text-muted)" }}
    >
      ⋮⋮
    </span>
  );
}

function CanvasFlowNodeCard({
  id,
  data: rawData,
  selected,
}: NodeProps): ReactNode {
  const data = asData(rawData);
  const node = data.node;
  const { labels, readOnly } = data;
  const [draftText, setDraftText] = useState(() =>
    node.type === "note" ? readString(node.data, "text") : "",
  );
  const [draftGroupTitle, setDraftGroupTitle] = useState(() =>
    node.type === "group" ? readString(node.data, "title") : "",
  );
  const committedText =
    node.type === "note" ? readString(node.data, "text") : "";
  const committedGroupTitle =
    node.type === "group" ? readString(node.data, "title") : "";
  useEffect(() => {
    setDraftText(committedText);
  }, [committedText]);
  useEffect(() => {
    setDraftGroupTitle(committedGroupTitle);
  }, [committedGroupTitle]);

  const isGroup = node.type === "group";
  const graphStatus = readGraphStatus(node);
  const isUnknown = ![
    "note",
    "vault-note",
    "file",
    "image",
    "visual-reference",
    "evidence",
    "group",
  ].includes(node.type);

  return (
    <div
      data-testid={`kveria-canvas-node-${id}`}
      data-node-type={node.type}
      data-node-kind={isGroup ? "group" : "card"}
      data-graph-status={graphStatus ?? undefined}
      className={
        isGroup
          ? "kveria-canvas-node kveria-canvas-node-group flex h-full w-full flex-col rounded-xl border-2 border-dashed"
          : "kveria-canvas-node flex h-full w-full flex-col rounded-xl border shadow-sm"
      }
      style={{
        backgroundColor: isGroup
          ? "color-mix(in oklab, var(--surface-panel) 72%, transparent)"
          : "var(--surface-elevated)",
        borderColor: selected
          ? "var(--accent-primary)"
          : "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <NodeResizer
        isVisible={selected === true && !readOnly}
        minWidth={isGroup ? 180 : 120}
        minHeight={isGroup ? 120 : 72}
        color="var(--accent-primary)"
        onResizeEnd={(_event, params) =>
          data.onResize(id, params.width, params.height)
        }
      />
      <Handle
        type="target"
        position={Position.Left}
        id="in"
        isConnectable={!readOnly}
        className="kveria-canvas-handle"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="out"
        isConnectable={!readOnly}
        className="kveria-canvas-handle"
      />
      {isGroup ? (
        <div className="flex min-h-0 flex-1 flex-col gap-1 p-2">
          <div className="flex items-center gap-1">
            <NodeDragGrip nodeId={id} />
            <input
              type="text"
              data-testid={`kveria-canvas-node-group-title-${id}`}
              aria-label={labels.canvasNodeGroupTitlePlaceholder}
              value={draftGroupTitle}
              readOnly={readOnly}
              placeholder={labels.canvasNodeGroupTitlePlaceholder}
              onChange={(event) => setDraftGroupTitle(event.target.value)}
              onBlur={() => {
                if (draftGroupTitle !== committedGroupTitle) {
                  data.onUpdateData(id, { title: draftGroupTitle });
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.currentTarget.blur();
                }
                if (event.key !== "Escape") {
                  event.stopPropagation();
                }
              }}
              className="nodrag nowheel nopan w-full rounded border border-transparent bg-transparent px-1.5 py-1 text-xs font-semibold outline-none focus:border-current"
              style={{ color: "var(--text-primary)" }}
            />
            <GraphStatusBadge node={node} labels={labels} />
          </div>
          <span
            className="sr-only"
            data-testid={`kveria-canvas-node-group-count-${id}`}
          >
            Group container
          </span>
        </div>
      ) : node.type === "note" ? (
        <div className="flex min-h-0 flex-1 flex-col gap-1 p-2">
          <div className="flex items-center gap-1.5">
            <NodeDragGrip nodeId={id} />
            <span
              className="rounded px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
              style={{
                backgroundColor: "var(--md-secondary-container)",
                color: "var(--md-on-secondary-container)",
              }}
            >
              {labels.canvasNodeNoteTitle}
            </span>
            <GraphStatusBadge node={node} labels={labels} />
            <EditableTitle
              value={readString(node.data, "title")}
              placeholder={labels.canvasNodeTitlePlaceholder}
              testId={`kveria-canvas-node-title-${id}`}
              readOnly={readOnly}
              onCommit={(title) => data.onUpdateData(id, { title })}
            />
          </div>
          <textarea
            data-testid={`kveria-canvas-node-text-${id}`}
            aria-label={labels.canvasNodeTextPlaceholder}
            value={draftText}
            readOnly={readOnly}
            placeholder={labels.canvasNodeTextPlaceholder}
            onChange={(event) => setDraftText(event.target.value)}
            onBlur={() => {
              if (draftText !== committedText) {
                data.onUpdateData(id, { text: draftText });
              }
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") {
                event.stopPropagation();
              }
            }}
            className="nodrag nowheel nopan min-h-0 flex-1 resize-none rounded border border-transparent bg-transparent p-1 text-[11px] leading-snug outline-none focus:border-current"
            style={{
              color: "var(--text-primary)",
              backgroundColor: "var(--surface-canvas)",
            }}
          />
        </div>
      ) : isUnknown ? (
        <div className="flex min-h-0 flex-1 flex-col gap-1 p-2">
          <div className="flex items-center gap-1.5">
            <NodeDragGrip nodeId={id} />
            <span
              className="rounded px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
              style={{
                backgroundColor: "var(--status-warning)",
                color: "var(--surface-canvas)",
              }}
            >
              {labels.canvasNodeUnknownType}
            </span>
            <span className="truncate text-[11px] font-semibold">
              {node.type}
            </span>
          </div>
          <pre
            className="m-0 max-h-20 overflow-hidden whitespace-pre-wrap break-all text-[10px]"
            style={{ color: "var(--text-muted)" }}
          >
            {JSON.stringify(node.data).slice(0, 240)}
          </pre>
          <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
            {labels.canvasNodeUnknownHint}
          </span>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col p-2">
          <ReferenceBody
            node={node}
            data={data}
            readOnly={readOnly}
            labels={labels}
          />
        </div>
      )}
    </div>
  );
}

/** Stable custom React Flow node type registry for all document node kinds. */
export const CANVAS_FLOW_NODE_TYPES = {
  note: CanvasFlowNodeCard,
  "vault-note": CanvasFlowNodeCard,
  file: CanvasFlowNodeCard,
  image: CanvasFlowNodeCard,
  "visual-reference": CanvasFlowNodeCard,
  evidence: CanvasFlowNodeCard,
  group: CanvasFlowNodeCard,
  unknown: CanvasFlowNodeCard,
} as const;

/** Returns the React Flow node type key used for a document node. */
export function resolveCanvasFlowNodeType(node: CanvasNode): string {
  return Object.prototype.hasOwnProperty.call(CANVAS_FLOW_NODE_TYPES, node.type)
    ? node.type
    : "unknown";
}
