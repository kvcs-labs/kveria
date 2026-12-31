import { useEffect, useState, type ReactNode } from "react";
import { Handle, NodeResizer, Position, type NodeProps } from "@xyflow/react";
import type { LocaleId } from "@kveria/core";
import type {
  CanvasActorControl,
  CanvasNode,
  CanvasResourceRef,
} from "./types.ts";
import { CANVAS_ACTOR_EXTENSION_KEY } from "./limits.ts";
import type { CanvasTranslationCatalog } from "./i18n.ts";
import {
  readCanvasGeneratedProvenance,
  readCanvasMotionFrameExtension,
} from "./motion.ts";
import { DeclarativeNodeRenderer } from "./declarative-node-renderer.tsx";
import {
  SandboxedNodeRenderer,
  type CanvasSandboxHostOptions,
} from "./sandbox-node-renderer.tsx";
import {
  getDefaultCanvasNodeRegistry,
  resolveCanvasLocalizedText,
  type CanvasNodeDefinition,
  type CanvasNodeRegistry,
} from "./node-registry.ts";
import { renderCanvasLatexToSvgDataUrl } from "./math-render.ts";

/** Localized label subset passed to Canvas React Flow node components. */
export type CanvasNodeLabels = Pick<
  CanvasTranslationCatalog,
  | "canvasNodeNoteTitle"
  | "canvasNodeVaultNoteTitle"
  | "canvasNodeFileTitle"
  | "canvasNodeImageTitle"
  | "canvasNodeVisualTitle"
  | "canvasNodeEvidenceTitle"
  | "canvasNodeMathTitle"
  | "canvasNodeMathPlaceholder"
  | "canvasNodeMathError"
  | "canvasNodeGroupTitle"
  | "canvasNodeGeneratorTitle"
  | "canvasNodeControlTitle"
  | "canvasActorNodeControlsLabel"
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
  | "canvasNodeDeclarativeFormLabel"
  | "canvasNodeDeclarativeTableLabel"
  | "canvasNodeDeclarativeMarkdownLabel"
  | "canvasNodeDeclarativeImageLabel"
  | "canvasNodeDeclarativeEmpty"
  | "canvasNodeImageUnavailable"
  | "canvasNodeSandboxTitle"
  | "canvasNodeSandboxLoading"
  | "canvasNodeSandboxUnavailable"
  | "canvasNodeSandboxLimit"
  | "canvasNodeSandboxError"
  | "canvasNodeSandboxReload"
  | "canvasNodeRendererError"
  | "canvasNodeRendererMissing"
  | "canvasNodeExportFormatsLabel"
  | "canvasNodeGeneratedLive"
  | "canvasNodeGeneratedBaked"
  | "canvasGeneratorStatusLive"
  | "canvasGeneratorStatusBaked"
  | "canvasGeneratorStatusError"
>;

/** Ephemeral actor-world view exposed to node controls. */
export interface CanvasFlowActorRuntime {
  readonly activeActorIds: ReadonlySet<string>;
  readonly worldVariables: Readonly<Record<string, unknown>>;
  readonly toggleStates: Readonly<Record<string, boolean>>;
  readonly dispatchControl: (
    nodeId: string,
    control: CanvasActorControl,
  ) => void;
}

/** Callbacks and metadata injected into every custom React Flow node. */
export interface CanvasFlowNodeData extends Record<string, unknown> {
  readonly node: CanvasNode;
  readonly readOnly: boolean;
  readonly runtimeControlsReadOnly?: boolean;
  readonly labels: CanvasNodeLabels;
  readonly locale: LocaleId;
  readonly definition: CanvasNodeDefinition | null;
  readonly displayData: Readonly<Record<string, unknown>>;
  readonly simplified: boolean;
  readonly iframeAllowed: boolean;
  readonly layerOpacity?: number;
  readonly generatedLive?: boolean;
  readonly generatorErrorCount?: number;
  readonly sandboxHost?: CanvasSandboxHostOptions;
  readonly actorRuntime?: CanvasFlowActorRuntime;
  readonly resolveMediaUrl?: (value: string, node: CanvasNode) => string | null;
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
    case "math":
      return labels.canvasNodeMathTitle;
    case "group":
      return labels.canvasNodeGroupTitle;
    case "generator":
      return labels.canvasNodeGeneratorTitle;
    case "control":
      return labels.canvasNodeControlTitle;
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

function readActorControls(node: CanvasNode): readonly CanvasActorControl[] {
  const raw = node.extensions?.[CANVAS_ACTOR_EXTENSION_KEY];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return [];
  }
  const controls = (raw as Record<string, unknown>).controls;
  return Array.isArray(controls) ? (controls as CanvasActorControl[]) : [];
}

function ActorControls({
  node,
  labels,
  readOnly,
  actorRuntime,
}: {
  readonly node: CanvasNode;
  readonly labels: CanvasNodeLabels;
  readonly readOnly: boolean;
  readonly actorRuntime?: CanvasFlowActorRuntime;
}): ReactNode {
  const controls = readActorControls(node);
  if (controls.length === 0) {
    return null;
  }
  const active = actorRuntime?.activeActorIds.has(node.id) === true;
  return (
    <div
      data-testid={`kveria-canvas-node-controls-${node.id}`}
      role="group"
      aria-label={labels.canvasActorNodeControlsLabel}
      className="nodrag nowheel nopan flex flex-none flex-wrap gap-1 border-t px-2 py-1"
      style={{ borderColor: "var(--border-subtle)" }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key !== "Escape") {
          event.stopPropagation();
        }
      }}
    >
      {controls.map((control) => {
        const kind = control.kind === "toggle" ? "toggle" : "button";
        const disabled = readOnly || !active || actorRuntime === undefined;
        let pressed: boolean | undefined;
        if (kind === "toggle") {
          const worldValue =
            control.stateVariable !== undefined
              ? actorRuntime?.worldVariables[control.stateVariable]
              : undefined;
          pressed =
            typeof worldValue === "boolean"
              ? worldValue
              : actorRuntime?.toggleStates[`${node.id}:${control.id}`] === true;
        }
        return (
          <button
            key={control.id}
            type="button"
            data-testid={`kveria-canvas-node-control-${node.id}-${control.id}`}
            data-control-kind={kind}
            aria-pressed={kind === "toggle" ? pressed === true : undefined}
            disabled={disabled}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key !== "Escape") {
                event.stopPropagation();
              }
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (!disabled) {
                actorRuntime?.dispatchControl(node.id, control);
              }
            }}
            className="nodrag nowheel nopan kveria-btn px-2 py-0.5 text-[10px] font-medium disabled:opacity-50"
            style={
              kind === "toggle" && pressed === true
                ? {
                    borderColor: "var(--accent-primary)",
                    color: "var(--accent-primary)",
                  }
                : undefined
            }
          >
            {control.label}
          </button>
        );
      })}
    </div>
  );
}

function SimplifiedNodeBody({
  node,
  label,
  labels,
}: {
  readonly node: CanvasNode;
  readonly label: string;
  readonly labels: CanvasNodeLabels;
}): ReactNode {
  return (
    <div
      data-canvas-lod="simplified"
      data-testid={`kveria-canvas-node-simplified-${node.id}`}
      className="flex min-h-0 flex-1 items-center gap-1.5 p-2"
    >
      <NodeDragGrip nodeId={node.id} />
      <span
        className="rounded px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
        style={{
          backgroundColor: "var(--md-secondary-container)",
          color: "var(--md-on-secondary-container)",
        }}
      >
        {label}
      </span>
      <span
        className="truncate text-[10px]"
        style={{ color: "var(--text-muted)" }}
      >
        {node.type}
        {node.typeVersion > 1 ? `@${node.typeVersion}` : ""}
      </span>
      <span className="sr-only">{labels.canvasNodeExportFormatsLabel}</span>
    </div>
  );
}

function CanvasFlowNodeCard({
  id,
  data: rawData,
  selected,
}: NodeProps): ReactNode {
  const data = asData(rawData);
  const node = data.node;
  const { labels, readOnly, definition, locale } = data;
  const [draftText, setDraftText] = useState(() =>
    node.type === "note"
      ? readString(node.data, "text")
      : node.type === "math"
        ? readString(node.data, "latex")
        : "",
  );
  const [draftGroupTitle, setDraftGroupTitle] = useState(() =>
    node.type === "group" ? readString(node.data, "title") : "",
  );
  const committedText =
    node.type === "note"
      ? readString(node.data, "text")
      : node.type === "math"
        ? readString(node.data, "latex")
        : "";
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
  const isUnknown = definition === null;
  const trustTier = definition?.renderer.tier ?? "unknown";
  const typeLabel =
    definition !== null
      ? resolveCanvasLocalizedText(definition.label, locale)
      : titleForType(node, labels);
  const rendererComponentId =
    definition?.renderer.tier === "trusted"
      ? definition.renderer.componentId
      : null;
  const builtinComponent =
    rendererComponentId !== null && rendererComponentId.startsWith("builtin:");
  const motionFrameExtension = readCanvasMotionFrameExtension(node.extensions);
  const generated = readCanvasGeneratedProvenance(node.extensions);
  const generatedLive =
    data.generatedLive === true || generated?.mode === "live";
  const generatedBaked = generated?.mode === "bake";
  if (motionFrameExtension?.hidden === true) {
    return null;
  }
  const motionScale =
    motionFrameExtension?.scale !== undefined &&
    Number.isFinite(motionFrameExtension.scale)
      ? motionFrameExtension.scale
      : undefined;
  const motionRotation =
    motionFrameExtension?.rotation !== undefined &&
    Number.isFinite(motionFrameExtension.rotation)
      ? motionFrameExtension.rotation
      : undefined;
  const transformParts: string[] = [];
  if (motionRotation !== undefined) {
    transformParts.push(`rotate(${motionRotation}deg)`);
  }
  if (motionScale !== undefined) {
    transformParts.push(`scale(${motionScale})`);
  }
  const baseOpacity =
    typeof node.style?.opacity === "number" &&
    Number.isFinite(node.style.opacity)
      ? node.style.opacity
      : 1;
  const layerOpacity =
    typeof data.layerOpacity === "number" && Number.isFinite(data.layerOpacity)
      ? data.layerOpacity
      : 1;
  const renderOpacity = Math.max(0, Math.min(1, baseOpacity * layerOpacity));
  const generatorMode = readString(node.data, "mode");
  const generatorErrorCount = data.generatorErrorCount ?? 0;

  return (
    <div
      data-testid={`kveria-canvas-node-${id}`}
      data-node-type={node.type}
      data-node-kind={isGroup ? "group" : "card"}
      data-graph-status={graphStatus ?? undefined}
      data-node-trust-tier={trustTier}
      data-node-readonly={readOnly ? "true" : "false"}
      data-generated-live={generatedLive ? "true" : undefined}
      data-generated-baked={generatedBaked ? "true" : undefined}
      data-motion-rotation={
        motionRotation !== undefined ? String(motionRotation) : undefined
      }
      data-motion-scale={
        motionScale !== undefined ? String(motionScale) : undefined
      }
      data-motion-opacity={String(renderOpacity)}
      role="group"
      aria-label={`${typeLabel}: ${readString(node.data, "title") || node.type}`}
      className={
        isGroup
          ? "kveria-canvas-node kveria-canvas-node-group relative flex h-full w-full flex-col rounded-xl border-2 border-dashed"
          : "kveria-canvas-node relative flex h-full w-full flex-col rounded-xl border shadow-sm"
      }
      style={{
        backgroundColor: isGroup
          ? "color-mix(in oklab, var(--surface-panel) 72%, transparent)"
          : (node.style?.fill ?? "var(--surface-elevated)"),
        borderColor: selected
          ? "var(--accent-primary)"
          : (node.style?.stroke ?? "var(--border-subtle)"),
        color: node.style?.textColor ?? "var(--text-primary)",
        opacity: renderOpacity,
        ...(transformParts.length > 0
          ? {
              transform: transformParts.join(" "),
              transformOrigin: "center center",
            }
          : {}),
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
      {(generatedLive || generatedBaked) && (
        <span
          data-testid={`kveria-canvas-generated-${id}`}
          data-generated-mode={generatedLive ? "live" : "bake"}
          aria-label={
            generatedLive
              ? labels.canvasNodeGeneratedLive
              : labels.canvasNodeGeneratedBaked
          }
          className="pointer-events-none absolute right-1 top-1 z-10 rounded-full border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
          style={{
            borderColor: "var(--accent-primary)",
            backgroundColor: "var(--surface-panel)",
            color: "var(--accent-primary)",
          }}
        >
          {generatedLive
            ? labels.canvasNodeGeneratedLive
            : labels.canvasNodeGeneratedBaked}
        </span>
      )}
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
      ) : node.type === "math" ? (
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
              {labels.canvasNodeMathTitle}
            </span>
            <EditableTitle
              value={readString(node.data, "title")}
              placeholder={labels.canvasNodeMathTitle}
              testId={`kveria-canvas-node-title-${id}`}
              readOnly={readOnly}
              onCommit={(title) => data.onUpdateData(id, { title })}
            />
          </div>
          {(() => {
            const latex = draftText.trim();
            if (latex.length === 0) {
              return (
                <div
                  className="flex min-h-[42px] items-center justify-center rounded px-2 py-1 text-[10px]"
                  style={{
                    color: "var(--text-muted)",
                    backgroundColor: "var(--surface-canvas)",
                  }}
                >
                  {labels.canvasNodeMathPlaceholder}
                </div>
              );
            }
            const rendered = renderCanvasLatexToSvgDataUrl(latex, {
              displayMode: node.data.displayMode !== false,
              emPx: 18,
            });
            if (rendered.ok) {
              return (
                <div
                  className="flex min-h-[42px] items-center justify-center overflow-hidden rounded px-2 py-1"
                  style={{ backgroundColor: "var(--surface-canvas)" }}
                >
                  <img
                    data-testid={`kveria-canvas-node-math-preview-${id}`}
                    src={rendered.dataUrl}
                    alt={latex}
                    className="max-h-24 max-w-full object-contain"
                  />
                </div>
              );
            }
            return (
              <div
                data-testid={`kveria-canvas-node-math-error-${id}`}
                className="rounded px-2 py-1 text-[10px]"
                style={{
                  color: "var(--status-error)",
                  backgroundColor: "var(--surface-canvas)",
                }}
              >
                {labels.canvasNodeMathError}: {rendered.error}
              </div>
            );
          })()}
          <textarea
            data-testid={`kveria-canvas-node-latex-${id}`}
            aria-label={labels.canvasNodeMathPlaceholder}
            value={draftText}
            readOnly={readOnly}
            placeholder={labels.canvasNodeMathPlaceholder}
            onChange={(event) => setDraftText(event.target.value)}
            onBlur={() => {
              if (draftText !== committedText) {
                data.onUpdateData(id, { latex: draftText });
              }
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") {
                event.stopPropagation();
              }
            }}
            rows={2}
            className="nodrag nowheel nopan min-h-[36px] resize-none rounded border border-transparent bg-transparent p-1 font-mono text-[10px] leading-snug outline-none focus:border-current"
            style={{
              color: "var(--text-primary)",
              backgroundColor: "var(--surface-canvas)",
            }}
          />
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
      ) : definition !== null && definition.renderer.tier === "declarative" ? (
        data.simplified ? (
          <SimplifiedNodeBody node={node} label={typeLabel} labels={labels} />
        ) : (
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
                {typeLabel}
              </span>
              <span
                className="min-w-0 flex-1 truncate text-[11px] font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                {readString(data.displayData, "title") || node.type}
              </span>
            </div>
            <DeclarativeNodeRenderer
              node={node}
              definition={definition}
              renderer={definition.renderer}
              displayData={data.displayData}
              labels={labels}
              locale={locale}
              readOnly={readOnly}
              {...(data.resolveMediaUrl !== undefined
                ? { resolveMediaUrl: data.resolveMediaUrl }
                : {})}
              onUpdateData={data.onUpdateData}
            />
          </div>
        )
      ) : definition !== null && definition.renderer.tier === "sandboxed" ? (
        data.simplified ? (
          <SimplifiedNodeBody node={node} label={typeLabel} labels={labels} />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col p-2">
            <SandboxedNodeRenderer
              node={node}
              definition={definition}
              renderer={definition.renderer}
              displayData={data.displayData}
              labels={labels}
              locale={locale}
              readOnly={readOnly}
              iframeAllowed={data.iframeAllowed}
              {...(data.sandboxHost !== undefined
                ? { sandboxHost: data.sandboxHost }
                : {})}
              onUpdateData={data.onUpdateData}
            />
          </div>
        )
      ) : node.type === "control" ? (
        <div
          data-testid={`kveria-canvas-control-card-${id}`}
          className="flex min-h-0 flex-1 flex-col gap-1 p-2"
        >
          <div className="flex items-center gap-1.5">
            <NodeDragGrip nodeId={id} />
            <span
              className="rounded px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
              style={{
                backgroundColor: "var(--md-secondary-container)",
                color: "var(--md-on-secondary-container)",
              }}
            >
              {labels.canvasNodeControlTitle}
            </span>
            <EditableTitle
              value={readString(node.data, "title")}
              placeholder={labels.canvasNodeTitlePlaceholder}
              testId={`kveria-canvas-node-title-${id}`}
              readOnly={readOnly}
              onCommit={(title) => data.onUpdateData(id, { title })}
            />
          </div>
          {readString(node.data, "text").length > 0 && (
            <p
              className="m-0 min-h-0 overflow-hidden break-words text-[11px]"
              style={{ color: "var(--text-muted)" }}
            >
              {readString(node.data, "text")}
            </p>
          )}
        </div>
      ) : node.type === "generator" ? (
        <div
          data-testid={`kveria-canvas-generator-card-${id}`}
          className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden p-2"
        >
          <div className="flex items-center gap-1.5">
            <NodeDragGrip nodeId={id} />
            <span
              className="rounded px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
              style={{
                backgroundColor: "var(--md-secondary-container)",
                color: "var(--md-on-secondary-container)",
              }}
            >
              {typeLabel}
            </span>
            <span
              className="min-w-0 flex-1 truncate text-[11px] font-semibold"
              style={{ color: "var(--text-primary)" }}
            >
              {readString(node.data, "title") || typeLabel}
            </span>
          </div>
          <div
            className="flex flex-wrap items-center gap-1 text-[10px]"
            style={{ color: "var(--text-muted)" }}
          >
            <span>{readString(node.data, "engine") || "dsl"}</span>
            <span>{generatorMode || "live"}</span>
            <span
              data-testid={`kveria-canvas-generator-status-${id}`}
              data-generator-mode={generatorMode || "live"}
              data-generator-errors={String(generatorErrorCount)}
              className="rounded px-1 text-[9px] font-semibold uppercase tracking-wide"
              style={{
                backgroundColor:
                  generatorErrorCount > 0
                    ? "var(--status-danger)"
                    : "var(--md-secondary-container)",
                color:
                  generatorErrorCount > 0
                    ? "var(--surface-canvas)"
                    : "var(--md-on-secondary-container)",
              }}
            >
              {generatorErrorCount > 0
                ? `${labels.canvasGeneratorStatusError} (${generatorErrorCount})`
                : generatorMode === "bake"
                  ? labels.canvasGeneratorStatusBaked
                  : labels.canvasGeneratorStatusLive}
            </span>
          </div>
          <pre
            className="m-0 max-h-24 overflow-hidden whitespace-pre-wrap break-all rounded p-1 text-[10px]"
            style={{
              color: "var(--text-muted)",
              backgroundColor: "var(--surface-canvas)",
            }}
          >
            {(
              readString(node.data, "program") ||
              readString(node.data, "pluginId") ||
              ""
            ).slice(0, 240)}
          </pre>
        </div>
      ) : definition !== null &&
        definition.renderer.tier === "trusted" &&
        !builtinComponent ? (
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
              {typeLabel}
            </span>
          </div>
          <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
            {labels.canvasNodeRendererMissing}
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
      <ActorControls
        node={node}
        labels={labels}
        readOnly={data.runtimeControlsReadOnly === true}
        {...(data.actorRuntime !== undefined
          ? { actorRuntime: data.actorRuntime }
          : {})}
      />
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
  generator: CanvasFlowNodeCard,
  unknown: CanvasFlowNodeCard,
  declarative: CanvasFlowNodeCard,
  sandboxed: CanvasFlowNodeCard,
  trusted: CanvasFlowNodeCard,
} as const;

/**
 * Returns the React Flow node type key used for a document node by resolving
 * its registry definition/trust tier.
 *
 * @param node Document node.
 * @param registry Optional node registry (defaults to bundled definitions).
 * @returns React Flow node type key.
 */
export function resolveCanvasFlowNodeType(
  node: CanvasNode,
  registry: CanvasNodeRegistry = getDefaultCanvasNodeRegistry(),
): string {
  if (Object.prototype.hasOwnProperty.call(CANVAS_FLOW_NODE_TYPES, node.type)) {
    return node.type;
  }
  const resolution = registry.resolveNode(node);
  const renderer = resolution.definition?.renderer;
  if (renderer === undefined) {
    return "unknown";
  }
  if (renderer.tier === "declarative") {
    return "declarative";
  }
  if (renderer.tier === "sandboxed") {
    return "sandboxed";
  }
  return "trusted";
}
