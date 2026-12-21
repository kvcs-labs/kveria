import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
} from "@xyflow/react";
import type { LocaleId } from "@kveria/core";
import {
  compileWorkflowDsl,
  DEFAULT_WORKFLOW_REGISTRY,
  computeWorkflowAutoLayout,
  formatWorkflowErrorMessage,
  snapshotWorkflowDocument,
  validateWorkflowConnection,
  validateWorkflowDocument,
  WORKFLOW_TEMPLATES,
  type WorkflowCommand,
  type WorkflowDocument,
  type WorkflowDslCompileResult,
  type WorkflowEdge,
  type WorkflowEdgeKind,
  type WorkflowJsonValue,
  type WorkflowNode,
  type WorkflowNodeConfigField,
  type WorkflowNodeTypeRegistration,
  type WorkflowRunRecord,
  type WorkflowRuntimeEvent,
  type WorkflowTriggerConfigInput,
  type WorkflowTriggerCreateResult,
  type WorkflowTriggerKind,
  type WorkflowTriggerRecord,
  type WorkflowVariable,
} from "../core.ts";
import { getWorkflowUiTranslations } from "./i18n.ts";
import {
  resolveWorkflowFieldDescription,
  resolveWorkflowFieldLabel,
  resolveWorkflowTypeDescription,
  resolveWorkflowTypeLabel,
  WORKFLOW_FLOW_EDGE_TYPES,
  WORKFLOW_FLOW_NODE_TYPES,
  type WorkflowFlowEdge,
  type WorkflowFlowNode,
  type WorkflowNodeRunStatus,
} from "./workflow-graph.tsx";

/** Conflict snapshot surfaced by the workflow conflict banner. */
export interface WorkflowPanelConflict {
  readonly detectedAt?: string;
  readonly source?: "external-change" | "save-conflict";
  readonly diskExists?: boolean;
  readonly diskSha256?: string | null;
  readonly diskText?: string | null;
}

/** Undo/redo summary exposed to the workflow panel. */
export interface WorkflowPanelHistory {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
}

/** Status of the backing workflow document. */
export type WorkflowPanelStatus = "loading" | "ready" | "error" | "unsupported";

/** Props accepted by the portable React Flow `WorkflowPanel` component. */
export interface WorkflowPanelProps {
  readonly filePath: string | null;
  readonly title: string;
  readonly document: WorkflowDocument;
  readonly locale: LocaleId;
  readonly status?: WorkflowPanelStatus;
  readonly statusMessage?: string | null;
  readonly readOnly?: boolean;
  readonly dirty?: boolean;
  readonly saving?: boolean;
  readonly conflict?: WorkflowPanelConflict | null;
  readonly deletedOnDisk?: boolean;
  readonly saveError?: string | null;
  readonly actionError?: string | null;
  readonly history?: WorkflowPanelHistory;
  readonly runs?: readonly WorkflowRunRecord[];
  readonly activeRunId?: string | null;
  readonly runEventsById?: Readonly<
    Record<string, readonly WorkflowRuntimeEvent[]>
  >;
  readonly onApplyCommand: (
    command: WorkflowCommand,
    label?: string,
  ) => boolean;
  readonly onUndo?: () => boolean;
  readonly onRedo?: () => boolean;
  readonly onSave: (document: WorkflowDocument) => void | Promise<void>;
  readonly onImportDsl?: (source: string) => WorkflowDslCompileResult;
  readonly onReloadFromDisk?: () => void;
  readonly onOverwriteDisk?: () => void | Promise<void>;
  readonly onSaveAsCopy?: () => void | Promise<void>;
  readonly onSaveDeletedBack?: () => void | Promise<void>;
  readonly onDismissConflict?: () => void;
  readonly onRun?: (
    inputs: Readonly<Record<string, WorkflowJsonValue>>,
  ) => Promise<string | null>;
  readonly onCancelRun?: (runId: string) => Promise<boolean>;
  readonly onPauseRun?: (runId: string) => Promise<boolean>;
  readonly onResumeRun?: (runId: string) => Promise<boolean>;
  readonly onRetryNode?: (runId: string, nodeId: string) => Promise<boolean>;
  readonly onRunFromHere?: (nodeId: string) => Promise<string | null>;
  readonly onClearCache?: (nodeIds?: readonly string[]) => void;
  readonly onRefreshRuns?: () => Promise<boolean>;
  readonly triggers?: readonly WorkflowTriggerRecord[];
  readonly onRefreshTriggers?: () => Promise<boolean | void> | void;
  readonly onCreateTrigger?: (input: {
    readonly kind: WorkflowTriggerKind;
    readonly name?: string;
    readonly config: WorkflowTriggerConfigInput;
  }) => Promise<WorkflowTriggerCreateResult | null>;
  readonly onPauseTrigger?: (triggerId: string) => Promise<boolean>;
  readonly onResumeTrigger?: (triggerId: string) => Promise<boolean>;
  readonly onDeleteTrigger?: (triggerId: string) => Promise<boolean>;
  readonly onCancelTriggerRuns?: (triggerId: string) => Promise<boolean>;
  readonly initialInspectorTab?: InspectorTab;
  readonly initialSelectedNodeIds?: readonly string[];
  readonly initialTemplateGalleryOpen?: boolean;
  readonly initialDslSource?: string;
}

export type InspectorTab =
  "node" | "variables" | "policy" | "trace" | "dsl" | "triggers";

const EMPTY_RUN_EVENTS: readonly WorkflowRuntimeEvent[] = [];

function sameIdSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  const rightSet = new Set(right);
  return left.every((id) => rightSet.has(id));
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  const element = target as {
    readonly tagName?: string;
    readonly isContentEditable?: boolean;
  } | null;
  if (element === null || typeof element !== "object") {
    return false;
  }
  return (
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT" ||
    element.isContentEditable === true
  );
}

function formatValueDraft(value: WorkflowJsonValue | undefined): string {
  if (value === undefined) {
    return "";
  }
  if (value === null) {
    return "null";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value, null, 2);
}

function buildDefaultConfig(
  registration: WorkflowNodeTypeRegistration | undefined,
): Record<string, WorkflowJsonValue> {
  const config: Record<string, WorkflowJsonValue> = {};
  for (const field of registration?.configSchema?.fields ?? []) {
    if (field.defaultValue !== undefined) {
      config[field.key] = field.defaultValue;
    }
  }
  return config;
}

function slugNodeIdBase(type: string): string {
  const cleaned = type
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 48) : "node";
}

function nextNodeId(type: string, existing: ReadonlySet<string>): string {
  const base = slugNodeIdBase(type);
  let seq = 1;
  while (existing.has(`${base}-${seq}`)) {
    seq += 1;
  }
  return `${base}-${seq}`;
}

function nextEdgeId(edges: readonly WorkflowEdge[]): string {
  const ids = new Set(edges.map((edge) => edge.id));
  let seq = edges.length + 1;
  while (ids.has(`edge-${seq}`)) {
    seq += 1;
  }
  return `edge-${seq}`;
}

function nextCopyId(base: string, existing: ReadonlySet<string>): string {
  let seq = 1;
  let candidate = `${base}-copy`;
  while (existing.has(candidate)) {
    seq += 1;
    candidate = `${base}-copy-${seq}`;
  }
  return candidate;
}

function localizedTemplateName(
  template: (typeof WORKFLOW_TEMPLATES)[number],
  locale: LocaleId,
): string {
  return locale === "zh-CN" ? template.nameZhCn : template.name;
}

function localizedTemplateDescription(
  template: (typeof WORKFLOW_TEMPLATES)[number],
  locale: LocaleId,
): string {
  return locale === "zh-CN" ? template.descriptionZhCn : template.description;
}

function templateCategoryLabel(
  category: (typeof WORKFLOW_TEMPLATES)[number]["category"],
  locale: LocaleId,
): string {
  const t = getWorkflowUiTranslations(locale);
  switch (category) {
    case "research":
      return t.workflowTemplateCategoryResearch;
    case "vault":
      return t.workflowTemplateCategoryVault;
    case "approval":
      return t.workflowTemplateCategoryApproval;
    case "canvas":
    default:
      return t.workflowTemplateCategoryCanvas;
  }
}

function paletteCategoryLabel(category: string, locale: LocaleId): string {
  const t = getWorkflowUiTranslations(locale);
  switch (category) {
    case "control":
      return t.workflowPaletteGroupControl;
    case "ai":
      return t.workflowPaletteGroupAi;
    case "data":
      return t.workflowPaletteGroupData;
    case "vault":
      return t.workflowPaletteGroupVault;
    case "canvas":
      return t.workflowPaletteGroupCanvas;
    case "integration":
      return t.workflowPaletteGroupIntegration;
    case "export":
      return t.workflowPaletteGroupExport;
    default:
      return t.workflowPaletteGroupCustom;
  }
}

function runStatusLabel(
  status: WorkflowRunRecord["status"] | "running",
  locale: LocaleId,
): string {
  const t = getWorkflowUiTranslations(locale);
  switch (status) {
    case "running":
      return t.workflowRunStatusRunning;
    case "paused":
      return t.workflowRunStatusPaused;
    case "completed":
      return t.workflowRunStatusCompleted;
    case "failed":
      return t.workflowRunStatusFailed;
    case "cancelled":
    default:
      return t.workflowRunStatusCancelled;
  }
}

interface ValueEditorProps {
  readonly fieldKey: string;
  readonly fieldLabel: string;
  readonly kind: WorkflowNodeConfigField["kind"];
  readonly value: WorkflowJsonValue | undefined;
  readonly locale: LocaleId;
  readonly disabled: boolean;
  readonly testId: string;
  readonly required?: boolean;
  readonly options?: WorkflowNodeConfigField["options"];
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly placeholder?: string;
  readonly description?: string;
  readonly onCommit: (value: WorkflowJsonValue | undefined) => void;
}

function ValueEditor({
  fieldKey,
  fieldLabel,
  kind,
  value,
  locale,
  disabled,
  testId,
  required = false,
  options = [],
  min,
  max,
  step,
  placeholder,
  description,
  onCommit,
}: ValueEditorProps): ReactNode {
  const t = getWorkflowUiTranslations(locale);
  const id = useId();
  const [draft, setDraft] = useState(() => formatValueDraft(value));
  const [localError, setLocalError] = useState<string | null>(null);
  useEffect(() => {
    setDraft(formatValueDraft(value));
    setLocalError(null);
  }, [value]);
  const commitDraft = (): void => {
    if (disabled) {
      return;
    }
    if (kind === "text" || kind === "string" || kind === "variable") {
      const next = draft.length > 0 ? draft : undefined;
      const current = typeof value === "string" ? value : "";
      if ((next ?? "") !== current) {
        onCommit(next);
      }
      return;
    }
    if (kind === "number" || kind === "integer") {
      if (draft.trim().length === 0) {
        if (value !== undefined) {
          onCommit(undefined);
        }
        return;
      }
      const parsed = Number(draft);
      if (
        !Number.isFinite(parsed) ||
        (kind === "integer" && !Number.isInteger(parsed)) ||
        (min !== undefined && parsed < min) ||
        (max !== undefined && parsed > max)
      ) {
        setLocalError(t.workflowInvalidNumber);
        return;
      }
      setLocalError(null);
      if (parsed !== value) {
        onCommit(parsed);
      }
      return;
    }
    if (kind === "json") {
      if (draft.trim().length === 0) {
        if (value !== undefined) {
          onCommit(undefined);
        }
        return;
      }
      try {
        const parsed = JSON.parse(draft) as WorkflowJsonValue;
        setLocalError(null);
        if (JSON.stringify(parsed) !== JSON.stringify(value)) {
          onCommit(parsed);
        }
      } catch {
        setLocalError(t.workflowInspectorInvalidJson);
      }
    }
  };
  const describedBy = `${id}-desc`;
  const errorId = `${id}-error`;
  const commonLabel = (
    <label
      htmlFor={`${id}-input`}
      className="flex flex-col gap-0.5 text-[11px] font-medium"
    >
      <span>
        {fieldLabel}
        {required ? " *" : ""}
      </span>
      {description !== undefined && description.length > 0 && (
        <span
          id={describedBy}
          className="text-[10px] font-normal"
          style={{ color: "var(--text-muted)" }}
        >
          {description}
        </span>
      )}
    </label>
  );
  if (kind === "boolean") {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-[11px] font-medium">
          <input
            id={`${id}-input`}
            type="checkbox"
            data-testid={testId}
            checked={value === true}
            disabled={disabled}
            onChange={(event) => onCommit(event.target.checked)}
            className="h-3.5 w-3.5 accent-[var(--accent-primary)]"
          />
          <label htmlFor={`${id}-input`}>{fieldLabel}</label>
        </div>
        {description !== undefined && description.length > 0 && (
          <span
            id={describedBy}
            className="text-[10px]"
            style={{ color: "var(--text-muted)" }}
          >
            {description}
          </span>
        )}
      </div>
    );
  }
  if (kind === "select") {
    return (
      <div className="flex flex-col gap-1">
        {commonLabel}
        <select
          id={`${id}-input`}
          data-testid={testId}
          aria-describedby={describedBy}
          value={typeof value === "string" ? value : ""}
          disabled={disabled}
          onChange={(event) =>
            onCommit(
              event.target.value.length > 0 ? event.target.value : undefined,
            )
          }
          className="min-h-7 rounded border px-1.5 py-0.5 text-[11px]"
          style={{
            backgroundColor: "var(--surface-canvas)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          {!required && <option value="">—</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {locale === "zh-CN" && option.labelZhCn !== undefined
                ? option.labelZhCn
                : option.label}
            </option>
          ))}
        </select>
      </div>
    );
  }
  const inputType = kind === "number" || kind === "integer" ? "number" : "text";
  const multiline = kind === "text" || kind === "json";
  return (
    <div className="flex flex-col gap-1">
      {commonLabel}
      {multiline ? (
        <textarea
          id={`${id}-input`}
          data-testid={testId}
          data-field-key={fieldKey}
          aria-describedby={
            localError !== null ? `${describedBy} ${errorId}` : describedBy
          }
          aria-invalid={localError !== null}
          value={draft}
          disabled={disabled}
          rows={kind === "json" ? 4 : 2}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commitDraft}
          onKeyDown={(event) => event.stopPropagation()}
          className="nodrag nowheel nopan min-h-7 w-full rounded border px-1.5 py-1 font-mono text-[10px]"
          style={{
            backgroundColor: "var(--surface-canvas)",
            borderColor:
              localError !== null
                ? "var(--status-danger)"
                : "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        />
      ) : (
        <input
          id={`${id}-input`}
          type={inputType}
          data-testid={testId}
          data-field-key={fieldKey}
          aria-describedby={
            localError !== null ? `${describedBy} ${errorId}` : describedBy
          }
          aria-invalid={localError !== null}
          value={draft}
          disabled={disabled}
          min={min}
          max={max}
          step={step ?? (kind === "integer" ? 1 : undefined)}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commitDraft}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.currentTarget.blur();
            }
            event.stopPropagation();
          }}
          className="nodrag nowheel nopan min-h-7 w-full rounded border px-1.5 py-0.5 text-[11px]"
          style={{
            backgroundColor: "var(--surface-canvas)",
            borderColor:
              localError !== null
                ? "var(--status-danger)"
                : "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        />
      )}
      {localError !== null && (
        <span
          id={errorId}
          role="alert"
          className="text-[10px]"
          style={{ color: "var(--status-danger)" }}
        >
          {localError}
        </span>
      )}
    </div>
  );
}

function WorkflowPanelInner(props: WorkflowPanelProps): ReactNode {
  const {
    filePath,
    title,
    document,
    locale,
    status = "ready",
    statusMessage = null,
    readOnly = false,
    dirty = false,
    saving = false,
    conflict = null,
    deletedOnDisk = false,
    saveError = null,
    actionError = null,
    history,
    runs = [],
    activeRunId = null,
    runEventsById = {},
    onApplyCommand,
    onUndo,
    onRedo,
    onSave,
    onImportDsl,
    onReloadFromDisk,
    onOverwriteDisk,
    onSaveAsCopy,
    onSaveDeletedBack,
    onDismissConflict,
    onRun,
    onCancelRun,
    onPauseRun,
    onResumeRun,
    onRetryNode,
    onRunFromHere,
    onClearCache,
    onRefreshRuns,
    triggers = [],
    onRefreshTriggers,
    onCreateTrigger,
    onPauseTrigger,
    onResumeTrigger,
    onDeleteTrigger,
    onCancelTriggerRuns,
    initialInspectorTab = "node",
    initialSelectedNodeIds = [],
    initialTemplateGalleryOpen = false,
    initialDslSource = "",
  } = props;
  const t = getWorkflowUiTranslations(locale);
  const reactFlow = useReactFlow<WorkflowFlowNode, WorkflowFlowEdge>();
  const [paletteQuery, setPaletteQuery] = useState("");
  const [inspectorTab, setInspectorTab] =
    useState<InspectorTab>(initialInspectorTab);
  const [selectedNodeIds, setSelectedNodeIds] = useState<readonly string[]>(
    initialSelectedNodeIds,
  );
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<readonly string[]>([]);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [templateGalleryOpen, setTemplateGalleryOpen] = useState(
    initialTemplateGalleryOpen,
  );
  const [selectedRunId, setSelectedRunId] = useState<string | null>(
    activeRunId,
  );
  const [dslSource, setDslSource] = useState(initialDslSource);
  const [dslResult, setDslResult] = useState<WorkflowDslCompileResult | null>(
    null,
  );
  const [dslImported, setDslImported] = useState(false);
  const [runInputDrafts, setRunInputDrafts] = useState<Record<string, string>>(
    {},
  );
  const [announcement, setAnnouncement] = useState("");
  const [triggerKind, setTriggerKind] =
    useState<WorkflowTriggerKind>("schedule");
  const [scheduleType, setScheduleType] = useState<"interval" | "cron">(
    "interval",
  );
  const [triggerBusy, setTriggerBusy] = useState(false);
  const [triggerError, setTriggerError] = useState<string | null>(null);
  const [triggerGeneratedSecret, setTriggerGeneratedSecret] = useState<
    string | null
  >(null);
  const triggerIdPrefix = useId();
  const triggerFormRef = useRef<HTMLFormElement | null>(null);
  const clipboardRef = useRef<{
    readonly nodes: readonly WorkflowNode[];
    readonly edges: readonly WorkflowEdge[];
  } | null>(null);
  const draggingNodeRef = useRef(false);
  const dragStartPositionsRef = useRef<
    Map<string, { readonly x: number; readonly y: number }>
  >(new Map());

  const selectedNodeId =
    selectedNodeIds.length === 1 ? (selectedNodeIds[0] as string) : null;
  const selectedEdgeId =
    selectedEdgeIds.length === 1 ? (selectedEdgeIds[0] as string) : null;
  const selectedNode =
    selectedNodeId !== null
      ? (document.nodes.find((node) => node.id === selectedNodeId) ?? null)
      : null;
  const selectedEdge =
    selectedEdgeId !== null
      ? (document.edges.find((edge) => edge.id === selectedEdgeId) ?? null)
      : null;
  const selectedNodeRegistration =
    selectedNode !== null
      ? DEFAULT_WORKFLOW_REGISTRY.get(
          selectedNode.type,
          selectedNode.typeVersion,
        )
      : undefined;

  useEffect(() => {
    if (activeRunId !== null && activeRunId !== selectedRunId) {
      setSelectedRunId(activeRunId);
    }
  }, [activeRunId, selectedRunId]);

  useEffect(() => {
    setRunInputDrafts((prev) => {
      const next: Record<string, string> = {};
      for (const variable of document.variables) {
        if (Object.prototype.hasOwnProperty.call(prev, variable.name)) {
          next[variable.name] = prev[variable.name] ?? "";
        } else if (variable.defaultValue !== undefined) {
          next[variable.name] = formatValueDraft(variable.defaultValue);
        } else {
          next[variable.name] = "";
        }
      }
      return next;
    });
  }, [document.variables]);

  const validation = useMemo(
    () =>
      validateWorkflowDocument(document, {
        registry: DEFAULT_WORKFLOW_REGISTRY,
        requireRegisteredNodeTypes: false,
      }),
    [document],
  );

  const selectedRun = useMemo(() => {
    const byId =
      selectedRunId !== null
        ? runs.find((run) => run.runId === selectedRunId)
        : undefined;
    return byId ?? runs[0] ?? null;
  }, [runs, selectedRunId]);

  const selectedRunEvents = useMemo(() => {
    if (selectedRun === null) {
      return EMPTY_RUN_EVENTS;
    }
    return runEventsById[selectedRun.runId] ?? EMPTY_RUN_EVENTS;
  }, [runEventsById, selectedRun]);

  const nodeStatusById = useMemo(() => {
    const map = new Map<
      string,
      {
        readonly status: WorkflowNodeRunStatus;
        readonly errorMessage: string | null;
        readonly cacheHit: boolean;
        readonly durationMs: number | null;
      }
    >();
    if (selectedRun !== null) {
      for (const trace of selectedRun.nodeTraces) {
        map.set(trace.nodeId, {
          status: trace.status,
          errorMessage: trace.error?.message ?? null,
          cacheHit: trace.cacheHit,
          durationMs: trace.durationMs,
        });
      }
    }
    for (const event of selectedRunEvents) {
      if (event.type === "node_started") {
        map.set(event.nodeId, {
          status: "running",
          errorMessage: null,
          cacheHit: false,
          durationMs: null,
        });
      } else if (event.type === "node_completed") {
        map.set(event.nodeId, {
          status: "succeeded",
          errorMessage: null,
          cacheHit: event.cacheHit,
          durationMs: event.durationMs,
        });
      } else if (event.type === "node_failed") {
        map.set(event.nodeId, {
          status: "failed",
          errorMessage: event.error.message,
          cacheHit: false,
          durationMs: event.durationMs,
        });
      } else if (event.type === "node_skipped") {
        map.set(event.nodeId, {
          status: "skipped",
          errorMessage: null,
          cacheHit: false,
          durationMs: 0,
        });
      }
    }
    return map;
  }, [selectedRun, selectedRunEvents]);

  const buildFlowNodes = useCallback(
    (
      documentValue: WorkflowDocument,
      selectedIds: readonly string[],
    ): WorkflowFlowNode[] => {
      const selectedSet = new Set(selectedIds);
      return documentValue.nodes.map((node) => {
        const registration = DEFAULT_WORKFLOW_REGISTRY.get(
          node.type,
          node.typeVersion,
        );
        const statusInfo = nodeStatusById.get(node.id);
        return {
          id: node.id,
          type: "workflowNode",
          position: { x: node.position.x, y: node.position.y },
          selected: selectedSet.has(node.id),
          draggable: !readOnly,
          selectable: true,
          connectable: !readOnly,
          data: {
            nodeId: node.id,
            nodeType: node.type,
            typeVersion: node.typeVersion,
            nodeLabel: node.label ?? node.id,
            typeLabel: resolveWorkflowTypeLabel(
              registration,
              node.type,
              locale,
            ),
            typeDescription: resolveWorkflowTypeDescription(
              registration,
              node.type,
            ),
            category:
              registration?.category !== undefined
                ? paletteCategoryLabel(registration.category, locale)
                : "custom",
            ports: registration?.ports ?? [],
            disabled: node.disabled === true,
            readOnly,
            unknownType: registration === undefined,
            status: statusInfo?.status ?? "idle",
            errorMessage: statusInfo?.errorMessage ?? null,
            cacheHit: statusInfo?.cacheHit ?? false,
            durationMs: statusInfo?.durationMs ?? null,
            locale,
          },
        } satisfies WorkflowFlowNode;
      });
    },
    [locale, nodeStatusById, readOnly],
  );

  const buildFlowEdges = useCallback(
    (
      documentValue: WorkflowDocument,
      selectedIds: readonly string[],
    ): WorkflowFlowEdge[] => {
      const selectedSet = new Set(selectedIds);
      return documentValue.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourcePort,
        targetHandle: edge.targetPort,
        type: "workflowEdge",
        selected: selectedSet.has(edge.id),
        data: {
          edgeId: edge.id,
          kind: edge.kind,
          labelText: edge.label ?? "",
          locale,
        },
      }));
    },
    [locale],
  );

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<WorkflowFlowNode>(
    buildFlowNodes(document, selectedNodeIds),
  );
  const [rfEdges, setRfEdges, onEdgesChange] = useEdgesState<WorkflowFlowEdge>(
    buildFlowEdges(document, selectedEdgeIds),
  );

  useEffect(() => {
    if (draggingNodeRef.current) {
      return;
    }
    setRfNodes(buildFlowNodes(document, selectedNodeIds));
  }, [buildFlowNodes, document, selectedNodeIds, setRfNodes]);

  useEffect(() => {
    setRfEdges(buildFlowEdges(document, selectedEdgeIds));
  }, [buildFlowEdges, document, selectedEdgeIds, setRfEdges]);

  useEffect(() => {
    setSelectedNodeIds((prev) => {
      const existing = new Set(document.nodes.map((node) => node.id));
      const next = prev.filter((id) => existing.has(id));
      return next.length === prev.length ? prev : next;
    });
    setSelectedEdgeIds((prev) => {
      const existing = new Set(document.edges.map((edge) => edge.id));
      const next = prev.filter((id) => existing.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [document.nodes, document.edges]);

  const announce = (message: string): void => {
    setAnnouncement(message);
  };

  const paletteGroups = useMemo(() => {
    const query = paletteQuery.trim().toLowerCase();
    const groups = new Map<
      string,
      Array<{
        readonly registration: WorkflowNodeTypeRegistration;
        readonly label: string;
        readonly description: string;
      }>
    >();
    for (const registration of DEFAULT_WORKFLOW_REGISTRY.list()) {
      if (registration.typeVersion !== 1) {
        continue;
      }
      if (registration.category === undefined) {
        continue;
      }
      if (registration.category === "test") {
        continue;
      }
      const label = resolveWorkflowTypeLabel(
        registration,
        registration.type,
        locale,
      );
      const description = resolveWorkflowTypeDescription(
        registration,
        registration.type,
      );
      if (
        query.length > 0 &&
        !label.toLowerCase().includes(query) &&
        !description.toLowerCase().includes(query) &&
        !registration.type.toLowerCase().includes(query)
      ) {
        continue;
      }
      const list = groups.get(registration.category) ?? [];
      list.push({ registration, label, description });
      groups.set(registration.category, list);
    }
    return [...groups.entries()].sort(([left], [right]) =>
      left.localeCompare(right),
    );
  }, [locale, paletteQuery]);

  const applyCommand = (command: WorkflowCommand, label?: string): boolean => {
    if (readOnly) {
      return false;
    }
    const ok = onApplyCommand(command, label);
    if (!ok) {
      announce("Workflow command failed.");
    }
    return ok;
  };

  const addNode = (registration: WorkflowNodeTypeRegistration): void => {
    if (readOnly) {
      return;
    }
    const existing = new Set(document.nodes.map((node) => node.id));
    const id = nextNodeId(registration.type, existing);
    const count = document.nodes.length;
    const node: WorkflowNode = {
      id,
      type: registration.type,
      typeVersion: registration.typeVersion,
      position: {
        x: 100 + (count % 4) * 250,
        y: 100 + Math.floor(count / 4) * 160,
      },
      config: buildDefaultConfig(registration),
      label: resolveWorkflowTypeLabel(registration, registration.type, locale),
    };
    if (applyCommand({ type: "node/add", node }, `Add ${registration.type}`)) {
      setSelectedNodeIds([id]);
      setSelectedEdgeIds([]);
      setInspectorTab("node");
      announce(
        `${resolveWorkflowTypeLabel(registration, registration.type, locale)} added`,
      );
    }
  };

  const deleteSelection = (): void => {
    if (readOnly) {
      return;
    }
    const commands: WorkflowCommand[] = [];
    if (selectedNodeIds.length > 0) {
      commands.push({ type: "node/delete", ids: selectedNodeIds });
    }
    if (selectedEdgeIds.length > 0) {
      commands.push({ type: "edge/delete", ids: selectedEdgeIds });
    }
    if (commands.length === 0) {
      return;
    }
    const command: WorkflowCommand =
      commands.length === 1
        ? (commands[0] as WorkflowCommand)
        : { type: "batch", label: "Delete selection", commands };
    if (applyCommand(command, "Delete selection")) {
      setSelectedNodeIds([]);
      setSelectedEdgeIds([]);
      announce("Selection deleted");
    }
  };

  const copySelection = (): void => {
    const nodeIds = new Set(selectedNodeIds);
    const nodes = document.nodes.filter((node) => nodeIds.has(node.id));
    const edges = document.edges.filter(
      (edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target),
    );
    clipboardRef.current = {
      nodes: JSON.parse(JSON.stringify(nodes)) as WorkflowNode[],
      edges: JSON.parse(JSON.stringify(edges)) as WorkflowEdge[],
    };
    announce(`Copied ${nodes.length} nodes`);
  };

  const pasteSelection = (): void => {
    if (readOnly) {
      return;
    }
    const payload = clipboardRef.current;
    if (payload === null || payload.nodes.length === 0) {
      return;
    }
    const existingNodeIds = new Set(document.nodes.map((node) => node.id));
    const idMap = new Map<string, string>();
    const newNodes: WorkflowNode[] = [];
    for (const node of payload.nodes) {
      const nextId = nextCopyId(node.id, existingNodeIds);
      existingNodeIds.add(nextId);
      idMap.set(node.id, nextId);
      newNodes.push({
        ...node,
        id: nextId,
        position: {
          x: node.position.x + 40,
          y: node.position.y + 40,
        },
      });
    }
    const commands: WorkflowCommand[] = newNodes.map((node) => ({
      type: "node/add" as const,
      node,
    }));
    const existingEdgeIds = new Set(document.edges.map((edge) => edge.id));
    let edgeSeq = document.edges.length + 1;
    for (const edge of payload.edges) {
      const source = idMap.get(edge.source);
      const target = idMap.get(edge.target);
      if (source === undefined || target === undefined) {
        continue;
      }
      let nextId = `edge-${edgeSeq}`;
      while (existingEdgeIds.has(nextId)) {
        edgeSeq += 1;
        nextId = `edge-${edgeSeq}`;
      }
      existingEdgeIds.add(nextId);
      edgeSeq += 1;
      commands.push({
        type: "edge/add",
        edge: { ...edge, id: nextId, source, target },
      });
    }
    if (
      applyCommand(
        { type: "batch", label: "Paste nodes", commands },
        "Paste nodes",
      )
    ) {
      const newIds = newNodes.map((node) => node.id);
      setSelectedNodeIds(newIds);
      setSelectedEdgeIds([]);
      announce(`Pasted ${newNodes.length} nodes`);
    }
  };

  const duplicateSelection = (): void => {
    const nodeIds = new Set(selectedNodeIds);
    const nodes = document.nodes.filter((node) => nodeIds.has(node.id));
    if (nodes.length === 0) {
      return;
    }
    const edges = document.edges.filter(
      (edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target),
    );
    clipboardRef.current = {
      nodes: JSON.parse(JSON.stringify(nodes)) as WorkflowNode[],
      edges: JSON.parse(JSON.stringify(edges)) as WorkflowEdge[],
    };
    pasteSelection();
  };

  const handleUndo = (): void => {
    if (readOnly) {
      return;
    }
    if (onUndo?.() === true) {
      announce(t.workflowUndo);
    }
  };

  const handleRedo = (): void => {
    if (readOnly) {
      return;
    }
    if (onRedo?.() === true) {
      announce(t.workflowRedo);
    }
  };

  const handleSave = (): void => {
    void onSave(document);
  };

  const handleAutoLayout = (): void => {
    if (readOnly) {
      return;
    }
    const moves = computeWorkflowAutoLayout(document);
    if (applyCommand({ type: "node/move", moves }, "Auto-layout workflow")) {
      announce(t.workflowAutoLayout);
      setTimeout(() => {
        void reactFlow.fitView({ padding: 0.2, duration: 0 });
      }, 40);
    }
  };

  const handleNodeDragStop = (): void => {
    draggingNodeRef.current = false;
    if (readOnly) {
      setRfNodes(buildFlowNodes(document, selectedNodeIds));
      return;
    }
    const starts = dragStartPositionsRef.current;
    dragStartPositionsRef.current = new Map();
    const moves: Array<{
      readonly id: string;
      readonly x: number;
      readonly y: number;
    }> = [];
    for (const node of rfNodes) {
      const start = starts.get(node.id);
      if (start === undefined) {
        continue;
      }
      const nextX = Math.round(node.position.x * 100) / 100;
      const nextY = Math.round(node.position.y * 100) / 100;
      if (
        Math.abs(nextX - start.x) > 0.01 ||
        Math.abs(nextY - start.y) > 0.01
      ) {
        moves.push({ id: node.id, x: nextX, y: nextY });
      }
    }
    if (moves.length > 0) {
      applyCommand({ type: "node/move", moves }, "Move nodes");
    }
  };

  const handleConnect = (connection: Connection): void => {
    if (readOnly) {
      return;
    }
    const { source, target, sourceHandle, targetHandle } = connection;
    if (
      source === null ||
      target === null ||
      sourceHandle === null ||
      targetHandle === null
    ) {
      setConnectionError(t.workflowConnectionInvalid);
      return;
    }
    const result = validateWorkflowConnection(document, {
      source,
      target,
      sourcePort: sourceHandle,
      targetPort: targetHandle,
    });
    if (!result.ok) {
      const message =
        result.reason === "invalid_approval"
          ? t.workflowConnectionInvalidApproval
          : result.reason === "invalid_type"
            ? t.workflowConnectionInvalidTypes
            : result.reason === "duplicate"
              ? t.workflowConnectionDuplicate
              : t.workflowConnectionInvalid;
      setConnectionError(message);
      announce(message);
      return;
    }
    setConnectionError(null);
    const edge: WorkflowEdge = {
      id: nextEdgeId(document.edges),
      source,
      target,
      kind: result.kind,
      sourcePort: sourceHandle,
      targetPort: targetHandle,
    };
    if (applyCommand({ type: "edge/add", edge }, "Connect nodes")) {
      setSelectedEdgeIds([edge.id]);
      setSelectedNodeIds([]);
      setInspectorTab("node");
      announce(`${result.kind} edge added`);
    }
  };

  const handleFlowSelectionChange = useCallback(
    (params: {
      readonly nodes: readonly WorkflowFlowNode[];
      readonly edges: readonly WorkflowFlowEdge[];
    }): void => {
      const nextNodes = params.nodes.map((node) => node.id);
      const nextEdges = params.edges.map((edge) => edge.id);
      setSelectedNodeIds((prev) =>
        sameIdSet(prev, nextNodes) ? prev : nextNodes,
      );
      setSelectedEdgeIds((prev) =>
        sameIdSet(prev, nextEdges) ? prev : nextEdges,
      );
    },
    [],
  );

  useEffect(() => {
    if (selectedNodeIds.length + selectedEdgeIds.length > 0) {
      setInspectorTab("node");
    }
  }, [selectedNodeIds, selectedEdgeIds]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (isEditableKeyboardTarget(event.target)) {
      return;
    }
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (mod && key === "s") {
      event.preventDefault();
      handleSave();
      return;
    }
    if (mod && !event.shiftKey && key === "z") {
      event.preventDefault();
      handleUndo();
      return;
    }
    if (
      mod &&
      ((event.shiftKey && key === "z") || (!event.shiftKey && key === "y"))
    ) {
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
      pasteSelection();
      return;
    }
    if (mod && key === "d") {
      event.preventDefault();
      duplicateSelection();
      return;
    }
    if (mod && key === "a") {
      event.preventDefault();
      setSelectedNodeIds(document.nodes.map((node) => node.id));
      setSelectedEdgeIds(document.edges.map((edge) => edge.id));
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      deleteSelection();
      return;
    }
    if (event.key === "Escape") {
      setSelectedNodeIds([]);
      setSelectedEdgeIds([]);
      setConnectionError(null);
    }
  };

  const convertRunInputs = (): {
    readonly inputs: Record<string, WorkflowJsonValue>;
    readonly missing: readonly string[];
  } => {
    const inputs: Record<string, WorkflowJsonValue> = {};
    const missing: string[] = [];
    for (const variable of document.variables) {
      const raw = runInputDrafts[variable.name] ?? "";
      if (raw.trim().length === 0) {
        if (variable.required === true && variable.defaultValue === undefined) {
          missing.push(variable.name);
        }
        continue;
      }
      if (variable.type === "number") {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          inputs[variable.name] = parsed;
        }
      } else if (variable.type === "boolean") {
        inputs[variable.name] = raw === "true";
      } else if (variable.type === "json") {
        try {
          inputs[variable.name] = JSON.parse(raw) as WorkflowJsonValue;
        } catch {
          missing.push(variable.name);
        }
      } else {
        inputs[variable.name] = raw;
      }
    }
    return { inputs, missing };
  };

  const runInputStatus = convertRunInputs();
  const canRun =
    !readOnly &&
    validation.valid &&
    runInputStatus.missing.length === 0 &&
    onRun !== undefined;
  const controllableRun = useMemo(() => {
    const running = runs.find((run) => run.status === "running");
    if (running !== undefined) {
      return running;
    }
    const paused = runs.find((run) => run.status === "paused");
    if (paused !== undefined) {
      return paused;
    }
    return selectedRun;
  }, [runs, selectedRun]);

  const handleRun = (): void => {
    if (!canRun || onRun === undefined) {
      return;
    }
    void onRun(runInputStatus.inputs).then((runId) => {
      if (runId !== null) {
        setSelectedRunId(runId);
        setInspectorTab("trace");
        announce(t.workflowRunStarted);
      } else {
        setConnectionError(t.workflowRunFailedToStart);
      }
    });
  };

  const activeTab = inspectorTab;

  const updateNodeConfig = (
    node: WorkflowNode,
    key: string,
    value: WorkflowJsonValue | undefined,
  ): void => {
    const nextConfig: Record<string, WorkflowJsonValue> = {
      ...node.config,
    };
    if (value === undefined) {
      delete nextConfig[key];
    } else {
      nextConfig[key] = value;
    }
    applyCommand(
      { type: "node/update", id: node.id, patch: { config: nextConfig } },
      "Update node configuration",
    );
  };

  const updateNodePatch = (
    node: WorkflowNode,
    patch: Extract<WorkflowCommand, { type: "node/update" }>["patch"],
  ): void => {
    applyCommand({ type: "node/update", id: node.id, patch }, "Update node");
  };

  const renderNodeInspector = (): ReactNode => {
    if (selectedNodeIds.length > 1) {
      return (
        <div className="flex flex-col gap-2 p-2 text-xs">
          <span>
            {t.workflowSelectedNodes}: {selectedNodeIds.length}
          </span>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              data-testid="kveria-workflow-duplicate-selection"
              disabled={readOnly}
              onClick={duplicateSelection}
              className="kveria-btn px-2 py-1 text-[11px]"
            >
              {t.workflowDuplicate}
            </button>
            <button
              type="button"
              data-testid="kveria-workflow-delete-selection"
              disabled={readOnly}
              onClick={deleteSelection}
              className="kveria-btn px-2 py-1 text-[11px]"
            >
              {t.workflowDeleteSelection}
            </button>
          </div>
        </div>
      );
    }
    if (selectedEdge !== null) {
      const labelField: WorkflowNodeConfigField = {
        key: "label",
        kind: "string",
        label: t.workflowEdgeLabel,
      };
      const kindField: WorkflowNodeConfigField = {
        key: "kind",
        kind: "select",
        label: t.workflowInspectorEdge,
        options: [
          { value: "data", label: t.workflowEdgeKindData },
          { value: "control", label: t.workflowEdgeKindControl },
          { value: "approval", label: t.workflowEdgeKindApproval },
        ],
      };
      return (
        <div
          data-testid="kveria-workflow-edge-inspector"
          className="flex flex-col gap-2 p-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold">
              {t.workflowInspectorEdge}: {selectedEdge.id}
            </span>
            <button
              type="button"
              data-testid="kveria-workflow-edge-delete"
              disabled={readOnly}
              onClick={() => {
                if (
                  applyCommand(
                    { type: "edge/delete", ids: [selectedEdge.id] },
                    "Delete edge",
                  )
                ) {
                  setSelectedEdgeIds([]);
                }
              }}
              className="kveria-btn px-2 py-0.5 text-[11px]"
            >
              {t.workflowEdgeDelete}
            </button>
          </div>
          <div
            className="rounded border p-1.5 font-mono text-[10px]"
            style={{
              borderColor: "var(--border-subtle)",
              color: "var(--text-muted)",
            }}
          >
            {selectedEdge.source}.{selectedEdge.sourcePort} →{" "}
            {selectedEdge.target}.{selectedEdge.targetPort}
          </div>
          <ValueEditor
            fieldKey="kind"
            fieldLabel={kindField.label}
            kind="select"
            options={kindField.options}
            required
            value={selectedEdge.kind}
            locale={locale}
            disabled={readOnly}
            testId="kveria-workflow-edge-kind"
            onCommit={(value) => {
              if (
                value === "data" ||
                value === "control" ||
                value === "approval"
              ) {
                applyCommand(
                  {
                    type: "edge/update",
                    id: selectedEdge.id,
                    patch: { kind: value as WorkflowEdgeKind },
                  },
                  "Update edge kind",
                );
              }
            }}
          />
          <ValueEditor
            fieldKey="label"
            fieldLabel={labelField.label}
            kind="string"
            value={selectedEdge.label ?? ""}
            locale={locale}
            disabled={readOnly}
            testId="kveria-workflow-edge-label"
            onCommit={(value) =>
              applyCommand(
                {
                  type: "edge/update",
                  id: selectedEdge.id,
                  patch: {
                    label:
                      typeof value === "string" && value.length > 0
                        ? value
                        : null,
                  },
                },
                "Update edge label",
              )
            }
          />
        </div>
      );
    }
    if (selectedNode === null) {
      return (
        <div
          data-testid="kveria-workflow-inspector-empty"
          className="p-3 text-xs"
          style={{ color: "var(--text-muted)" }}
        >
          {t.workflowInspectorEmpty}
        </div>
      );
    }
    const registration = selectedNodeRegistration;
    const fields = registration?.configSchema?.fields ?? [];
    const nodeTypeLabel = resolveWorkflowTypeLabel(
      registration,
      selectedNode.type,
      locale,
    );
    return (
      <div
        data-testid="kveria-workflow-node-inspector"
        className="flex flex-col gap-2 p-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold">
            {nodeTypeLabel}
            <span
              className="ml-1 font-mono text-[10px] font-normal"
              style={{ color: "var(--text-muted)" }}
            >
              {selectedNode.id}
            </span>
          </span>
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              data-testid="kveria-workflow-duplicate-node"
              disabled={readOnly}
              onClick={duplicateSelection}
              className="kveria-btn px-2 py-0.5 text-[11px]"
            >
              {t.workflowInspectorDuplicate}
            </button>
            <button
              type="button"
              data-testid="kveria-workflow-delete-node"
              disabled={readOnly}
              onClick={deleteSelection}
              className="kveria-btn px-2 py-0.5 text-[11px]"
            >
              {t.workflowInspectorDelete}
            </button>
          </div>
        </div>
        {registration === undefined && (
          <div
            data-testid="kveria-workflow-unknown-node-hint"
            className="rounded border p-1.5 text-[10px]"
            style={{
              borderColor: "var(--status-warning)",
              color: "var(--status-warning)",
            }}
          >
            {t.workflowInspectorUnknownType}: {selectedNode.type}@
            {selectedNode.typeVersion}. {t.workflowInspectorUnknownHint}
          </div>
        )}
        <ValueEditor
          fieldKey="label"
          fieldLabel={t.workflowInspectorLabel}
          kind="string"
          value={selectedNode.label ?? ""}
          locale={locale}
          disabled={readOnly}
          testId={`kveria-workflow-node-label-input`}
          onCommit={(value) =>
            updateNodePatch(selectedNode, {
              label:
                typeof value === "string" && value.length > 0 ? value : null,
            })
          }
        />
        <ValueEditor
          fieldKey="disabled"
          fieldLabel={t.workflowInspectorDisabled}
          kind="boolean"
          value={selectedNode.disabled === true}
          locale={locale}
          disabled={readOnly}
          testId="kveria-workflow-node-disabled"
          onCommit={(value) =>
            updateNodePatch(selectedNode, { disabled: value === true })
          }
        />
        <div className="grid grid-cols-2 gap-2">
          <ValueEditor
            fieldKey="timeoutMs"
            fieldLabel={t.workflowInspectorTimeout}
            kind="integer"
            min={1}
            value={selectedNode.timeoutMs}
            locale={locale}
            disabled={readOnly}
            testId="kveria-workflow-node-timeout"
            onCommit={(value) =>
              updateNodePatch(selectedNode, {
                timeoutMs: typeof value === "number" ? value : null,
              })
            }
          />
          <ValueEditor
            fieldKey="maxAttempts"
            fieldLabel={t.workflowInspectorMaxAttempts}
            kind="integer"
            min={1}
            value={selectedNode.maxAttempts}
            locale={locale}
            disabled={readOnly}
            testId="kveria-workflow-node-max-attempts"
            onCommit={(value) =>
              updateNodePatch(selectedNode, {
                maxAttempts: typeof value === "number" ? value : null,
              })
            }
          />
        </div>
        <ValueEditor
          fieldKey="retryBackoffMs"
          fieldLabel={t.workflowInspectorRetryBackoff}
          kind="integer"
          min={0}
          value={selectedNode.retryBackoffMs}
          locale={locale}
          disabled={readOnly}
          testId="kveria-workflow-node-retry-backoff"
          onCommit={(value) =>
            updateNodePatch(selectedNode, {
              retryBackoffMs: typeof value === "number" ? value : null,
            })
          }
        />
        <ValueEditor
          fieldKey="cache"
          fieldLabel={t.workflowInspectorCache}
          kind="boolean"
          value={
            selectedNode.cache === false ||
            (typeof selectedNode.cache === "object" &&
              selectedNode.cache !== null &&
              selectedNode.cache.enabled === false)
              ? false
              : true
          }
          locale={locale}
          disabled={readOnly}
          testId="kveria-workflow-node-cache"
          onCommit={(value) =>
            updateNodePatch(selectedNode, { cache: value === true })
          }
        />
        <div
          className="flex flex-wrap gap-1.5 border-t pt-2"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <button
            type="button"
            data-testid="kveria-workflow-node-disable-toggle"
            disabled={readOnly}
            onClick={() =>
              updateNodePatch(selectedNode, {
                disabled: selectedNode.disabled !== true,
              })
            }
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {selectedNode.disabled === true
              ? t.workflowNodeQuickEnable
              : t.workflowNodeQuickDisable}
          </button>
          <button
            type="button"
            data-testid="kveria-workflow-node-clear-cache"
            onClick={() => onClearCache?.([selectedNode.id])}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.workflowClearNodeCache}
          </button>
          <button
            type="button"
            data-testid="kveria-workflow-node-run-from-here"
            disabled={onRunFromHere === undefined || !validation.valid}
            onClick={() => {
              void onRunFromHere?.(selectedNode.id);
            }}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.workflowInspectorRunFromHere}
          </button>
          {selectedRun !== null && (
            <button
              type="button"
              data-testid="kveria-workflow-node-retry"
              disabled={onRetryNode === undefined}
              onClick={() => {
                void onRetryNode?.(selectedRun.runId, selectedNode.id);
              }}
              className="kveria-btn px-2 py-0.5 text-[11px]"
            >
              {t.workflowInspectorRetryNode}
            </button>
          )}
        </div>
        <div
          className="flex flex-col gap-2 border-t pt-2"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <span className="text-[11px] font-semibold">
            {t.workflowInspectorConfig}
          </span>
          {fields.length === 0 ? (
            <ValueEditor
              fieldKey="__config"
              fieldLabel={t.workflowEditConfigJson}
              kind="json"
              value={selectedNode.config}
              locale={locale}
              disabled={readOnly}
              testId="kveria-workflow-node-config-json"
              description={t.workflowNoConfigSchema}
              onCommit={(value) => {
                if (
                  value !== undefined &&
                  typeof value === "object" &&
                  value !== null &&
                  !Array.isArray(value)
                ) {
                  applyCommand(
                    {
                      type: "node/update",
                      id: selectedNode.id,
                      patch: {
                        config: value as WorkflowNode["config"],
                      },
                    },
                    "Update node configuration",
                  );
                }
              }}
            />
          ) : (
            fields.map((field) => (
              <ValueEditor
                key={field.key}
                fieldKey={field.key}
                fieldLabel={resolveWorkflowFieldLabel(field, locale)}
                kind={field.kind}
                required={field.required}
                options={field.options}
                min={field.min}
                max={field.max}
                step={field.step}
                placeholder={field.placeholder}
                description={resolveWorkflowFieldDescription(field, locale)}
                value={
                  Object.prototype.hasOwnProperty.call(
                    selectedNode.config,
                    field.key,
                  )
                    ? selectedNode.config[field.key]
                    : field.defaultValue
                }
                locale={locale}
                disabled={readOnly}
                testId={`kveria-workflow-config-${selectedNode.id}-${field.key}`}
                onCommit={(value) =>
                  updateNodeConfig(selectedNode, field.key, value)
                }
              />
            ))
          )}
        </div>
      </div>
    );
  };

  const renderVariablesInspector = (): ReactNode => {
    const variableTypeField = (): WorkflowNodeConfigField => ({
      key: "type",
      kind: "select",
      label: t.workflowVariableType,
      options: [
        { value: "string", label: "string" },
        { value: "number", label: "number" },
        { value: "boolean", label: "boolean" },
        { value: "json", label: "json" },
      ],
    });
    const defaultValueField = (
      variable: WorkflowVariable,
    ): WorkflowNodeConfigField => ({
      key: "defaultValue",
      kind:
        variable.type === "number"
          ? "number"
          : variable.type === "boolean"
            ? "boolean"
            : variable.type === "json"
              ? "json"
              : "string",
      label: t.workflowVariableDefault,
    });
    return (
      <div
        data-testid="kveria-workflow-variables-panel"
        className="flex flex-col gap-3 p-2"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold">
            {t.workflowVariablesTitle}
          </span>
          <button
            type="button"
            data-testid="kveria-workflow-add-variable"
            disabled={readOnly}
            onClick={() => {
              const existing = new Set(
                document.variables.map((variable) => variable.name),
              );
              let seq = 1;
              let name = `variable${seq}`;
              while (existing.has(name)) {
                seq += 1;
                name = `variable${seq}`;
              }
              applyCommand(
                {
                  type: "variable/add",
                  variable: { name, type: "string", required: false },
                },
                "Add variable",
              );
            }}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.workflowVariableAdd}
          </button>
        </div>
        {document.variables.length === 0 && (
          <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
            {t.workflowVariablesTitle}: 0
          </span>
        )}
        {document.variables.map((variable) => (
          <div
            key={variable.name}
            data-testid={`kveria-workflow-variable-${variable.name}`}
            className="flex flex-col gap-1.5 rounded border p-2"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold">
                {variable.name}
              </span>
              <button
                type="button"
                data-testid={`kveria-workflow-variable-delete-${variable.name}`}
                aria-label={`${t.workflowVariableDelete}: ${variable.name}`}
                disabled={readOnly}
                onClick={() =>
                  applyCommand(
                    { type: "variable/delete", name: variable.name },
                    "Delete variable",
                  )
                }
                className="kveria-btn px-2 py-0.5 text-[10px]"
              >
                {t.workflowVariableDelete}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <ValueEditor
                fieldKey="type"
                fieldLabel={t.workflowVariableType}
                kind="select"
                options={variableTypeField().options}
                required
                value={variable.type}
                locale={locale}
                disabled={readOnly}
                testId={`kveria-workflow-variable-type-${variable.name}`}
                onCommit={(value) => {
                  if (
                    value === "string" ||
                    value === "number" ||
                    value === "boolean" ||
                    value === "json"
                  ) {
                    applyCommand(
                      {
                        type: "variable/update",
                        name: variable.name,
                        patch: { type: value },
                      },
                      "Update variable type",
                    );
                  }
                }}
              />
              <ValueEditor
                fieldKey="required"
                fieldLabel={t.workflowVariableRequired}
                kind="boolean"
                value={variable.required === true}
                locale={locale}
                disabled={readOnly}
                testId={`kveria-workflow-variable-required-${variable.name}`}
                onCommit={(value) =>
                  applyCommand(
                    {
                      type: "variable/update",
                      name: variable.name,
                      patch: { required: value === true },
                    },
                    "Update variable required",
                  )
                }
              />
            </div>
            <ValueEditor
              fieldKey="defaultValue"
              fieldLabel={t.workflowVariableDefault}
              kind={defaultValueField(variable).kind}
              value={variable.defaultValue}
              locale={locale}
              disabled={readOnly}
              testId={`kveria-workflow-variable-default-${variable.name}`}
              onCommit={(value) => {
                if (
                  applyCommand(
                    {
                      type: "variable/update",
                      name: variable.name,
                      patch:
                        value === undefined
                          ? { defaultValue: null }
                          : { defaultValue: value },
                    },
                    "Update variable default",
                  )
                ) {
                  setRunInputDrafts((prev) => ({
                    ...prev,
                    [variable.name]:
                      value === undefined ? "" : formatValueDraft(value),
                  }));
                }
              }}
            />
            <ValueEditor
              fieldKey="description"
              fieldLabel={t.workflowVariableDescription}
              kind="string"
              value={variable.description ?? ""}
              locale={locale}
              disabled={readOnly}
              testId={`kveria-workflow-variable-description-${variable.name}`}
              onCommit={(value) =>
                applyCommand(
                  {
                    type: "variable/update",
                    name: variable.name,
                    patch: {
                      description:
                        typeof value === "string" && value.length > 0
                          ? value
                          : null,
                    },
                  },
                  "Update variable description",
                )
              }
            />
            {variable.type === "number" && (
              <div className="grid grid-cols-2 gap-1.5">
                <ValueEditor
                  fieldKey="min"
                  fieldLabel={t.workflowVariableMin}
                  kind="number"
                  value={variable.validation?.min}
                  locale={locale}
                  disabled={readOnly}
                  testId={`kveria-workflow-variable-min-${variable.name}`}
                  onCommit={(value) => {
                    const validation = { ...(variable.validation ?? {}) };
                    if (typeof value === "number") {
                      validation.min = value;
                    } else {
                      delete validation.min;
                    }
                    applyCommand(
                      {
                        type: "variable/update",
                        name: variable.name,
                        patch: { validation },
                      },
                      "Update variable bounds",
                    );
                  }}
                />
                <ValueEditor
                  fieldKey="max"
                  fieldLabel={t.workflowVariableMax}
                  kind="number"
                  value={variable.validation?.max}
                  locale={locale}
                  disabled={readOnly}
                  testId={`kveria-workflow-variable-max-${variable.name}`}
                  onCommit={(value) => {
                    const validation = { ...(variable.validation ?? {}) };
                    if (typeof value === "number") {
                      validation.max = value;
                    } else {
                      delete validation.max;
                    }
                    applyCommand(
                      {
                        type: "variable/update",
                        name: variable.name,
                        patch: { validation },
                      },
                      "Update variable bounds",
                    );
                  }}
                />
              </div>
            )}
            {variable.type === "string" && (
              <div className="grid grid-cols-2 gap-1.5">
                <ValueEditor
                  fieldKey="minLength"
                  fieldLabel={t.workflowVariableMinLength}
                  kind="integer"
                  min={0}
                  value={variable.validation?.minLength}
                  locale={locale}
                  disabled={readOnly}
                  testId={`kveria-workflow-variable-min-length-${variable.name}`}
                  onCommit={(value) => {
                    const validation = { ...(variable.validation ?? {}) };
                    if (typeof value === "number") {
                      validation.minLength = value;
                    } else {
                      delete validation.minLength;
                    }
                    applyCommand(
                      {
                        type: "variable/update",
                        name: variable.name,
                        patch: { validation },
                      },
                      "Update variable bounds",
                    );
                  }}
                />
                <ValueEditor
                  fieldKey="maxLength"
                  fieldLabel={t.workflowVariableMaxLength}
                  kind="integer"
                  min={0}
                  value={variable.validation?.maxLength}
                  locale={locale}
                  disabled={readOnly}
                  testId={`kveria-workflow-variable-max-length-${variable.name}`}
                  onCommit={(value) => {
                    const validation = { ...(variable.validation ?? {}) };
                    if (typeof value === "number") {
                      validation.maxLength = value;
                    } else {
                      delete validation.maxLength;
                    }
                    applyCommand(
                      {
                        type: "variable/update",
                        name: variable.name,
                        patch: { validation },
                      },
                      "Update variable bounds",
                    );
                  }}
                />
              </div>
            )}
          </div>
        ))}
        <div
          className="flex flex-col gap-2 border-t pt-2"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <span className="text-[11px] font-semibold">
            {t.workflowVariableRunInputs}
          </span>
          {document.variables.length === 0 && (
            <span
              className="text-[10px]"
              style={{ color: "var(--text-muted)" }}
            >
              {t.workflowVariablesTitle}: 0
            </span>
          )}
          {document.variables.map((variable) => {
            const raw = runInputDrafts[variable.name] ?? "";
            const inputId = `workflow-run-input-${variable.name}`;
            return (
              <div key={variable.name} className="flex flex-col gap-1">
                <label htmlFor={inputId} className="text-[11px] font-medium">
                  {variable.label ?? variable.name}
                  {variable.required === true ? " *" : ""}
                </label>
                {variable.type === "boolean" ? (
                  <input
                    id={inputId}
                    type="checkbox"
                    data-testid={`kveria-workflow-run-input-${variable.name}`}
                    checked={raw === "true"}
                    disabled={readOnly}
                    onChange={(event) =>
                      setRunInputDrafts((prev) => ({
                        ...prev,
                        [variable.name]: event.target.checked
                          ? "true"
                          : "false",
                      }))
                    }
                    className="h-3.5 w-3.5 accent-[var(--accent-primary)]"
                  />
                ) : variable.type === "json" ? (
                  <textarea
                    id={inputId}
                    data-testid={`kveria-workflow-run-input-${variable.name}`}
                    value={raw}
                    disabled={readOnly}
                    rows={2}
                    onChange={(event) =>
                      setRunInputDrafts((prev) => ({
                        ...prev,
                        [variable.name]: event.target.value,
                      }))
                    }
                    className="min-h-7 rounded border px-1.5 py-1 font-mono text-[10px]"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  />
                ) : (
                  <input
                    id={inputId}
                    type={variable.type === "number" ? "number" : "text"}
                    data-testid={`kveria-workflow-run-input-${variable.name}`}
                    value={raw}
                    disabled={readOnly}
                    min={variable.validation?.min}
                    max={variable.validation?.max}
                    onChange={(event) =>
                      setRunInputDrafts((prev) => ({
                        ...prev,
                        [variable.name]: event.target.value,
                      }))
                    }
                    className="min-h-7 rounded border px-1.5 py-0.5 text-[11px]"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  />
                )}
              </div>
            );
          })}
          {runInputStatus.missing.length > 0 && (
            <span
              data-testid="kveria-workflow-run-input-error"
              role="alert"
              className="text-[10px]"
              style={{ color: "var(--status-danger)" }}
            >
              {t.workflowRunInputsRequiredHint} (
              {runInputStatus.missing.join(", ")})
            </span>
          )}
        </div>
      </div>
    );
  };

  const renderPolicyInspector = (): ReactNode => {
    const policy = document.runPolicy;
    const policyFields: readonly {
      readonly key:
        | "maxDurationMs"
        | "maxCostUsd"
        | "maxTokens"
        | "maxParallelNodes"
        | "defaultNodeTimeoutMs"
        | "defaultMaxAttempts"
        | "defaultRetryBackoffMs"
        | "defaultRetryBackoffMultiplier";
      readonly kind: "integer" | "number";
      readonly label: string;
      readonly min: number;
      readonly max: number;
      readonly step?: number;
    }[] = [
      {
        key: "maxDurationMs",
        kind: "integer",
        label: t.workflowPolicyMaxDuration,
        min: 1,
        max: 604_800_000,
      },
      {
        key: "maxCostUsd",
        kind: "number",
        label: t.workflowPolicyMaxCost,
        min: 0,
        max: 1_000_000,
        step: 0.1,
      },
      {
        key: "maxTokens",
        kind: "integer",
        label: t.workflowPolicyMaxTokens,
        min: 0,
        max: 1_000_000_000,
      },
      {
        key: "maxParallelNodes",
        kind: "integer",
        label: t.workflowPolicyMaxParallel,
        min: 1,
        max: 64,
      },
      {
        key: "defaultNodeTimeoutMs",
        kind: "integer",
        label: t.workflowPolicyDefaultTimeout,
        min: 1,
        max: 86_400_000,
      },
      {
        key: "defaultMaxAttempts",
        kind: "integer",
        label: t.workflowPolicyDefaultAttempts,
        min: 1,
        max: 20,
      },
      {
        key: "defaultRetryBackoffMs",
        kind: "integer",
        label: t.workflowPolicyBackoff,
        min: 0,
        max: 600_000,
      },
      {
        key: "defaultRetryBackoffMultiplier",
        kind: "number",
        label: t.workflowPolicyBackoffMultiplier,
        min: 1,
        max: 10,
        step: 0.1,
      },
    ];
    return (
      <div
        data-testid="kveria-workflow-policy-panel"
        className="flex flex-col gap-2 p-2"
      >
        <span className="text-xs font-semibold">
          {t.workflowRunPolicyTitle}
        </span>
        {policyFields.map((field) => (
          <ValueEditor
            key={field.key}
            fieldKey={field.key}
            fieldLabel={field.label}
            kind={field.kind}
            min={field.min}
            max={field.max}
            step={field.step}
            value={policy[field.key]}
            locale={locale}
            disabled={readOnly}
            testId={`kveria-workflow-policy-${field.key}`}
            onCommit={(value) => {
              if (typeof value === "number") {
                applyCommand(
                  {
                    type: "runPolicy/update",
                    patch: { [field.key]: value },
                  },
                  "Update run policy",
                );
              }
            }}
          />
        ))}
        <ValueEditor
          fieldKey="approvalMode"
          fieldLabel={t.workflowPolicyApprovalMode}
          kind="select"
          required
          options={[
            { value: "never", label: t.workflowPolicyApprovalNever },
            { value: "prompt", label: t.workflowPolicyApprovalPrompt },
            { value: "allow", label: t.workflowPolicyApprovalAllow },
          ]}
          value={policy.approvalMode ?? "prompt"}
          locale={locale}
          disabled={readOnly}
          testId="kveria-workflow-policy-approvalMode"
          onCommit={(value) => {
            if (value === "never" || value === "prompt" || value === "allow") {
              applyCommand(
                { type: "runPolicy/update", patch: { approvalMode: value } },
                "Update approval mode",
              );
            }
          }}
        />
        <ValueEditor
          fieldKey="failFast"
          fieldLabel={t.workflowPolicyFailFast}
          kind="boolean"
          value={policy.failFast !== false}
          locale={locale}
          disabled={readOnly}
          testId="kveria-workflow-policy-failFast"
          onCommit={(value) =>
            applyCommand(
              {
                type: "runPolicy/update",
                patch: { failFast: value === true },
              },
              "Update fail fast",
            )
          }
        />
        <ValueEditor
          fieldKey="cacheEnabled"
          fieldLabel={t.workflowPolicyCacheEnabled}
          kind="boolean"
          value={policy.cacheEnabled !== false}
          locale={locale}
          disabled={readOnly}
          testId="kveria-workflow-policy-cacheEnabled"
          onCommit={(value) =>
            applyCommand(
              {
                type: "runPolicy/update",
                patch: { cacheEnabled: value === true },
              },
              "Update cache policy",
            )
          }
        />
      </div>
    );
  };

  const renderTraceInspector = (): ReactNode => {
    const run = selectedRun;
    const events = selectedRunEvents;
    const traces = run?.nodeTraces ?? [];
    return (
      <div
        data-testid="kveria-workflow-trace-panel"
        className="flex flex-col gap-2 p-2"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold">{t.workflowDebugTitle}</span>
          <button
            type="button"
            data-testid="kveria-workflow-refresh-runs"
            onClick={() => {
              void onRefreshRuns?.();
            }}
            className="kveria-btn px-2 py-0.5 text-[10px]"
          >
            {t.workflowDebugRefreshRuns}
          </button>
        </div>
        <div className="flex flex-col gap-1">
          <span
            className="text-[10px] font-semibold"
            style={{ color: "var(--text-muted)" }}
          >
            {t.workflowDebugRunList}
          </span>
          {runs.length === 0 ? (
            <span
              data-testid="kveria-workflow-no-runs"
              className="text-[10px]"
              style={{ color: "var(--text-muted)" }}
            >
              {t.workflowDebugNoRuns}
            </span>
          ) : (
            <div className="flex max-h-32 flex-col gap-1 overflow-y-auto">
              {runs.map((item) => (
                <button
                  key={item.runId}
                  type="button"
                  data-testid={`kveria-workflow-run-${item.runId}`}
                  aria-pressed={selectedRun?.runId === item.runId}
                  onClick={() => setSelectedRunId(item.runId)}
                  className="kveria-btn flex items-center justify-between gap-2 px-2 py-1 text-[10px]"
                  style={{
                    borderColor:
                      selectedRun?.runId === item.runId
                        ? "var(--accent-primary)"
                        : "var(--border-subtle)",
                  }}
                >
                  <span className="truncate font-mono">{item.runId}</span>
                  <span>{runStatusLabel(item.status, locale)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {run === null ? (
          <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
            {t.workflowDebugSelectRun}
          </span>
        ) : (
          <div
            data-testid={`kveria-workflow-run-detail-${run.runId}`}
            className="flex flex-col gap-2"
          >
            <div className="grid grid-cols-2 gap-1 text-[10px]">
              <span>
                {t.workflowDebugStatus}: {runStatusLabel(run.status, locale)}
              </span>
              <span>
                {t.workflowDebugDuration}: {run.durationMs}ms
              </span>
              <span>
                {t.workflowDebugTokens}: {run.usage.totalTokens}
              </span>
              <span>
                {t.workflowDebugCost}: ${run.usage.costUsd.toFixed(4)}
              </span>
              <span className="col-span-2">
                {t.workflowDebugStarted}: {run.startedAt}
              </span>
              {run.finishedAt !== null && (
                <span className="col-span-2">
                  {t.workflowDebugFinished}: {run.finishedAt}
                </span>
              )}
            </div>
            {run.error !== null && (
              <div
                data-testid="kveria-workflow-run-error"
                className="rounded border p-1.5 text-[10px]"
                style={{
                  borderColor: "var(--status-danger)",
                  color: "var(--status-danger)",
                }}
              >
                {t.workflowDebugError}:{" "}
                {formatWorkflowErrorMessage(
                  run.error.code,
                  locale,
                  run.error.message,
                )}
              </div>
            )}
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold">
                {t.workflowDebugOutput}
              </span>
              <pre
                data-testid="kveria-workflow-run-output"
                className="max-h-28 overflow-auto rounded border p-1.5 font-mono text-[10px]"
                style={{
                  borderColor: "var(--border-subtle)",
                  backgroundColor: "var(--surface-canvas)",
                }}
              >
                {run.output === null
                  ? "null"
                  : JSON.stringify(run.output, null, 2)}
              </pre>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold">
                {t.workflowDebugTraces}
              </span>
              {traces.length === 0 ? (
                <span
                  className="text-[10px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {t.workflowDebugTraceNoPreview}
                </span>
              ) : (
                traces.map((trace, index) => (
                  <div
                    key={`${trace.nodeId}:${index}`}
                    data-testid={`kveria-workflow-trace-${trace.nodeId}-${index}`}
                    data-trace-status={trace.status}
                    className="flex flex-col gap-1 rounded border p-1.5 text-[10px]"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-mono font-semibold">
                        {trace.nodeId}
                      </span>
                      <span
                        className="rounded px-1 py-0.5 text-[9px] font-semibold"
                        style={{
                          backgroundColor: "var(--md-secondary-container)",
                          color: "var(--md-on-secondary-container)",
                        }}
                      >
                        {trace.status}
                      </span>
                    </div>
                    <span style={{ color: "var(--text-muted)" }}>
                      {trace.nodeType}@{trace.nodeTypeVersion} ·{" "}
                      {trace.attempts} attempts
                      {trace.cacheHit ? " · cache" : ""}
                    </span>
                    <span>
                      {trace.durationMs}ms · {trace.usage.totalTokens} tokens ·
                      ${trace.usage.costUsd.toFixed(4)}
                    </span>
                    <span>
                      {t.workflowDebugTraceInput}:{" "}
                      <span className="font-mono">
                        {trace.inputPreview !== undefined &&
                        trace.inputPreview.length > 0
                          ? trace.inputPreview
                          : t.workflowDebugTraceNoPreview}
                      </span>
                    </span>
                    <span>
                      {t.workflowDebugTraceOutput}:{" "}
                      <span className="font-mono">
                        {trace.outputPreview.length > 0
                          ? trace.outputPreview
                          : t.workflowDebugTraceNoPreview}
                      </span>
                    </span>
                    {trace.error !== undefined && (
                      <span
                        data-testid={`kveria-workflow-trace-error-${trace.nodeId}`}
                        style={{ color: "var(--status-danger)" }}
                      >
                        {formatWorkflowErrorMessage(
                          trace.error.code,
                          locale,
                          trace.error.message,
                        )}
                      </span>
                    )}
                    {trace.artifacts.length > 0 && (
                      <div className="flex flex-col gap-0.5">
                        <span className="font-semibold">
                          {t.workflowDebugArtifacts}
                        </span>
                        {trace.artifacts.map((artifact, artifactIndex) => (
                          <span
                            key={`${artifact.ref}:${artifactIndex}`}
                            data-testid={`kveria-workflow-artifact-${trace.nodeId}-${artifactIndex}`}
                            className="truncate font-mono"
                            title={artifact.ref}
                          >
                            {artifact.ref} ({artifact.byteLength} B)
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
            {events.length > 0 && (
              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-semibold">
                  {t.workflowDebugEvents}
                </span>
                <div
                  data-testid="kveria-workflow-run-events"
                  className="flex max-h-28 flex-col gap-0.5 overflow-y-auto font-mono text-[9px]"
                >
                  {events.slice(-30).map((event, index) => (
                    <span key={`${event.type}:${index}`}>
                      {event.type}
                      {"nodeId" in event ? ` ${event.nodeId}` : ""}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold">
                {t.workflowDebugLogs}
              </span>
              {run.logs.length === 0 ? (
                <span
                  className="text-[10px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {t.workflowDebugTraceNoPreview}
                </span>
              ) : (
                <div
                  data-testid="kveria-workflow-run-logs"
                  className="flex max-h-32 flex-col gap-0.5 overflow-y-auto font-mono text-[9px]"
                >
                  {run.logs.map((log, index) => (
                    <span key={`${log.timestamp}:${index}`}>
                      [{log.level}]{" "}
                      {log.nodeId !== undefined ? `(${log.nodeId}) ` : ""}
                      {log.message}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const handleDslPreview = (): void => {
    const result = compileWorkflowDsl(dslSource);
    setDslResult(result);
    setDslImported(false);
  };

  const handleDslImport = (): void => {
    if (onImportDsl !== undefined) {
      const result = onImportDsl(dslSource);
      setDslResult(result);
      setDslImported(result.ok);
      return;
    }
    const result = compileWorkflowDsl(dslSource);
    setDslResult(result);
    if (result.ok && result.document !== null && !readOnly) {
      const applied = applyCommand(
        { type: "document/replace", document: result.document },
        "Import workflow DSL",
      );
      setDslImported(applied);
    } else {
      setDslImported(false);
    }
  };

  const renderDslInspector = (): ReactNode => (
    <div
      data-testid="kveria-workflow-dsl-panel"
      className="flex flex-col gap-2 p-2"
    >
      <span className="text-xs font-semibold">{t.workflowDslTitle}</span>
      <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
        {t.workflowDslHint}
      </span>
      <textarea
        data-testid="kveria-workflow-dsl-input"
        aria-label={t.workflowDslTitle}
        value={dslSource}
        placeholder={t.workflowDslPlaceholder}
        onChange={(event) => {
          setDslSource(event.target.value);
          setDslImported(false);
        }}
        onKeyDown={(event) => event.stopPropagation()}
        rows={12}
        className="min-h-40 w-full rounded border p-1.5 font-mono text-[10px]"
        style={{
          backgroundColor: "var(--surface-canvas)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-primary)",
        }}
      />
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          data-testid="kveria-workflow-dsl-preview"
          onClick={handleDslPreview}
          className="kveria-btn px-2 py-0.5 text-[11px]"
        >
          {t.workflowDslPreview}
        </button>
        <button
          type="button"
          data-testid="kveria-workflow-dsl-import"
          disabled={readOnly || dslSource.trim().length === 0}
          onClick={handleDslImport}
          className="kveria-btn kveria-btn-primary px-2 py-0.5 text-[11px] font-semibold"
        >
          {t.workflowDslImport}
        </button>
      </div>
      {dslResult !== null && dslResult.ok && (
        <span
          data-testid="kveria-workflow-dsl-success"
          role="status"
          className="text-[10px]"
          style={{ color: "var(--status-success)" }}
        >
          {dslImported ? t.workflowDslSuccess : ""}
        </span>
      )}
      {dslResult !== null && dslResult.errors.length > 0 && (
        <div
          data-testid="kveria-workflow-dsl-errors"
          role="alert"
          className="flex flex-col gap-0.5 rounded border p-1.5 text-[10px]"
          style={{
            borderColor: "var(--status-danger)",
            color: "var(--status-danger)",
          }}
        >
          <span className="font-semibold">{t.workflowDslErrors}</span>
          {dslResult.errors.map((entry, index) => (
            <span key={`${entry.code}:${entry.line}:${index}`}>
              {entry.code} ·{" "}
              {t.workflowDslLineColumn
                .replace("{line}", String(entry.line))
                .replace("{column}", String(entry.column))}{" "}
              — {entry.message}
            </span>
          ))}
        </div>
      )}
      {dslResult !== null &&
        dslResult.ok &&
        dslResult.canonicalJson !== null && (
          <div className="flex flex-col gap-1">
            <span className="text-[10px] font-semibold">
              {t.workflowDslPreviewTitle}
            </span>
            <pre
              data-testid="kveria-workflow-dsl-preview-result"
              className="max-h-48 overflow-auto rounded border p-1.5 font-mono text-[9px]"
              style={{
                borderColor: "var(--border-subtle)",
                backgroundColor: "var(--surface-canvas)",
              }}
            >
              {dslResult.canonicalJson}
            </pre>
          </div>
        )}
    </div>
  );

  const renderTriggersInspector = (): ReactNode => {
    const fieldClass =
      "min-h-7 w-full rounded border px-1.5 py-0.5 text-[11px]";
    const fieldStyle = {
      backgroundColor: "var(--surface-canvas)",
      borderColor: "var(--border-subtle)",
      color: "var(--text-primary)",
    } as const;
    const fieldId = (name: string): string =>
      `${triggerIdPrefix}-${triggerKind}-${name}`;
    const refreshTriggers = (): void => {
      void Promise.resolve(onRefreshTriggers?.()).catch(() => undefined);
    };
    const runTriggerAction = async (
      action: (() => Promise<boolean>) | undefined,
      failureMessage: string,
    ): Promise<void> => {
      if (action === undefined) {
        return;
      }
      setTriggerError(null);
      setTriggerBusy(true);
      try {
        const ok = await action();
        if (!ok) {
          setTriggerError(failureMessage);
        } else {
          refreshTriggers();
        }
      } catch (error: unknown) {
        setTriggerError(
          error instanceof Error ? error.message : failureMessage,
        );
      } finally {
        setTriggerBusy(false);
      }
    };
    return (
      <div
        data-testid="kveria-workflow-triggers-panel"
        className="flex flex-col gap-2 p-2"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold">
            {t.workflowTriggersTitle}
          </span>
          <button
            type="button"
            data-testid="kveria-workflow-refresh-triggers"
            onClick={refreshTriggers}
            className="kveria-btn px-2 py-0.5 text-[10px]"
          >
            {t.workflowTriggersRefresh}
          </button>
        </div>
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col gap-1 text-[10px]"
        >
          {triggerError !== null && (
            <span
              data-testid="kveria-workflow-trigger-error"
              role="alert"
              style={{ color: "var(--status-danger)" }}
            >
              {triggerError}
            </span>
          )}
          {triggerGeneratedSecret !== null && (
            <div
              data-testid="kveria-workflow-trigger-secret"
              className="rounded border p-1.5"
              style={{
                borderColor: "var(--border-subtle)",
                backgroundColor: "var(--surface-elevated)",
              }}
            >
              <div className="font-semibold">{t.workflowTriggerSecretOnce}</div>
              <code className="mt-1 block break-all font-mono text-[10px]">
                {triggerGeneratedSecret}
              </code>
            </div>
          )}
        </div>
        {triggers.length === 0 ? (
          <span
            data-testid="kveria-workflow-no-triggers"
            className="text-[10px]"
            style={{ color: "var(--text-muted)" }}
          >
            {t.workflowTriggersEmpty}
          </span>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {triggers.map((trigger) => (
              <li
                key={trigger.triggerId}
                data-testid={`kveria-workflow-trigger-${trigger.triggerId}`}
                className="rounded border p-1.5 text-[10px]"
                style={{
                  borderColor: "var(--border-subtle)",
                  backgroundColor: "var(--surface-elevated)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold">{trigger.name}</span>
                  <span
                    className="shrink-0 font-mono text-[9px]"
                    data-state={trigger.state}
                  >
                    {trigger.kind} · {trigger.state}
                  </span>
                </div>
                <div
                  className="mt-1 flex flex-col gap-0.5"
                  style={{ color: "var(--text-muted)" }}
                >
                  <span className="break-all font-mono text-[9px]">
                    {trigger.triggerId}
                  </span>
                  {trigger.nextFireAt !== null && (
                    <span>
                      {t.workflowTriggerNextFire}: {trigger.nextFireAt}
                    </span>
                  )}
                  {trigger.lastFiredAt !== null && (
                    <span>
                      {t.workflowTriggerLastFired}: {trigger.lastFiredAt}
                    </span>
                  )}
                  {trigger.listener !== undefined &&
                    trigger.listener !== null && (
                      <span>
                        {t.workflowTriggerListener}:{" "}
                        {trigger.listener.bindAddress}:{trigger.listener.port}
                        {trigger.listener.path}
                      </span>
                    )}
                  {trigger.lastError !== null && (
                    <span
                      data-testid={`kveria-workflow-trigger-error-${trigger.triggerId}`}
                      style={{ color: "var(--status-danger)" }}
                    >
                      {t.workflowTriggerError}: {trigger.lastError.code} —{" "}
                      {trigger.lastError.message}
                    </span>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {trigger.state === "active" ? (
                    <button
                      type="button"
                      data-testid={`kveria-workflow-trigger-pause-${trigger.triggerId}`}
                      disabled={triggerBusy}
                      onClick={() => {
                        void runTriggerAction(
                          onPauseTrigger !== undefined
                            ? () => onPauseTrigger(trigger.triggerId)
                            : undefined,
                          t.workflowTriggerCreateFailed,
                        );
                      }}
                      className="kveria-btn px-2 py-0.5 text-[10px]"
                    >
                      {t.workflowTriggerPause}
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid={`kveria-workflow-trigger-resume-${trigger.triggerId}`}
                      disabled={triggerBusy}
                      onClick={() => {
                        void runTriggerAction(
                          onResumeTrigger !== undefined
                            ? () => onResumeTrigger(trigger.triggerId)
                            : undefined,
                          t.workflowTriggerCreateFailed,
                        );
                      }}
                      className="kveria-btn px-2 py-0.5 text-[10px]"
                    >
                      {t.workflowTriggerResume}
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid={`kveria-workflow-trigger-cancel-${trigger.triggerId}`}
                    disabled={triggerBusy}
                    onClick={() => {
                      void runTriggerAction(
                        onCancelTriggerRuns !== undefined
                          ? () => onCancelTriggerRuns(trigger.triggerId)
                          : undefined,
                        t.workflowTriggerCreateFailed,
                      );
                    }}
                    className="kveria-btn px-2 py-0.5 text-[10px]"
                  >
                    {t.workflowTriggerCancelRuns}
                  </button>
                  <button
                    type="button"
                    data-testid={`kveria-workflow-trigger-delete-${trigger.triggerId}`}
                    disabled={triggerBusy}
                    onClick={() => {
                      void runTriggerAction(
                        onDeleteTrigger !== undefined
                          ? () => onDeleteTrigger(trigger.triggerId)
                          : undefined,
                        t.workflowTriggerCreateFailed,
                      );
                    }}
                    className="kveria-btn px-2 py-0.5 text-[10px]"
                  >
                    {t.workflowTriggerDelete}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <form
          ref={triggerFormRef}
          data-testid="kveria-workflow-trigger-form"
          aria-labelledby={`${triggerIdPrefix}-trigger-heading`}
          className="flex flex-col gap-2 border-t pt-2"
          style={{ borderColor: "var(--border-subtle)" }}
          onSubmit={(event) => {
            event.preventDefault();
            if (onCreateTrigger === undefined) {
              setTriggerError(t.workflowTriggerCreateFailed);
              return;
            }
            const form = event.currentTarget;
            const data = new FormData(form);
            const str = (name: string): string =>
              String(data.get(name) ?? "").trim();
            const optional = (name: string): string | undefined => {
              const value = str(name);
              return value.length > 0 ? value : undefined;
            };
            const numeric = (name: string): number | undefined => {
              const value = str(name);
              if (value.length === 0) {
                return undefined;
              }
              const parsed = Number(value);
              return Number.isFinite(parsed) ? parsed : undefined;
            };
            const eventInputVariable = optional("eventInputVariable");
            let config: WorkflowTriggerConfigInput;
            try {
              if (triggerKind === "schedule") {
                config = {
                  schedule:
                    scheduleType === "interval"
                      ? {
                          type: "interval",
                          everyMs: numeric("everyMs") ?? 0,
                        }
                      : { type: "cron", expression: str("cronExpression") },
                  timezone: str("timezone") || "UTC",
                  catchUp: str("catchUp") === "run-once" ? "run-once" : "skip",
                  ...(eventInputVariable !== undefined
                    ? { eventInputVariable }
                    : {}),
                };
              } else if (triggerKind === "file-watch") {
                const splitGlobs = (name: string): string[] =>
                  str(name)
                    .split(",")
                    .map((item) => item.trim())
                    .filter((item) => item.length > 0);
                const includeGlobs = splitGlobs("includeGlobs");
                const excludeGlobs = splitGlobs("excludeGlobs");
                const debounceMs = numeric("debounceMs");
                config = {
                  sourceRefId: str("sourceRefId"),
                  ...(includeGlobs.length > 0 ? { includeGlobs } : {}),
                  ...(excludeGlobs.length > 0 ? { excludeGlobs } : {}),
                  ...(debounceMs !== undefined ? { debounceMs } : {}),
                  ...(eventInputVariable !== undefined
                    ? { eventInputVariable }
                    : {}),
                };
              } else {
                const port = numeric("port");
                const maxBodyBytes = numeric("maxBodyBytes");
                const bindAddress = optional("bindAddress");
                const idempotencyHeader = optional("idempotencyHeader");
                const secret = str("secret");
                config = {
                  path: str("path") || "/hooks/workflow",
                  ...(bindAddress !== undefined ? { bindAddress } : {}),
                  ...(port !== undefined ? { port } : {}),
                  ...(maxBodyBytes !== undefined ? { maxBodyBytes } : {}),
                  ...(idempotencyHeader !== undefined
                    ? { idempotencyHeader }
                    : {}),
                  ...(secret.length > 0 ? { secret } : {}),
                  ...(eventInputVariable !== undefined
                    ? { eventInputVariable }
                    : {}),
                };
              }
            } catch (error: unknown) {
              setTriggerError(
                error instanceof Error
                  ? error.message
                  : t.workflowTriggerCreateFailed,
              );
              return;
            }
            const name = optional("triggerName");
            setTriggerBusy(true);
            setTriggerError(null);
            setTriggerGeneratedSecret(null);
            void onCreateTrigger({
              kind: triggerKind,
              ...(name !== undefined ? { name } : {}),
              config,
            })
              .then((result) => {
                if (result === null) {
                  setTriggerError(t.workflowTriggerCreateFailed);
                  return;
                }
                setAnnouncement(t.workflowTriggerCreated);
                if (result.generatedWebhookSecret !== undefined) {
                  setTriggerGeneratedSecret(result.generatedWebhookSecret);
                }
                triggerFormRef.current?.reset();
                refreshTriggers();
              })
              .catch((error: unknown) => {
                setTriggerError(
                  error instanceof Error
                    ? error.message
                    : t.workflowTriggerCreateFailed,
                );
              })
              .finally(() => {
                setTriggerBusy(false);
              });
          }}
        >
          <span
            id={`${triggerIdPrefix}-trigger-heading`}
            className="text-[10px] font-semibold"
          >
            {t.workflowTriggerCreate}
          </span>
          <label
            htmlFor={fieldId("kind")}
            className="flex flex-col gap-0.5 text-[10px]"
          >
            {t.workflowTriggerKind}
            <select
              id={fieldId("kind")}
              name="jobKind"
              value={triggerKind}
              onChange={(event) =>
                setTriggerKind(event.target.value as WorkflowTriggerKind)
              }
              className={fieldClass}
              style={fieldStyle}
            >
              <option value="schedule">{t.workflowTriggerKindSchedule}</option>
              <option value="file-watch">
                {t.workflowTriggerKindFileWatch}
              </option>
              <option value="webhook">{t.workflowTriggerKindWebhook}</option>
            </select>
          </label>
          <label
            htmlFor={fieldId("triggerName")}
            className="flex flex-col gap-0.5 text-[10px]"
          >
            {t.workflowTriggerName}
            <input
              id={fieldId("triggerName")}
              name="triggerName"
              type="text"
              maxLength={128}
              placeholder={t.workflowTriggerNamePlaceholder}
              autoComplete="off"
              spellCheck={false}
              className={fieldClass}
              style={fieldStyle}
            />
          </label>
          {triggerKind === "schedule" && (
            <>
              <label
                htmlFor={fieldId("scheduleType")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerScheduleType}
                <select
                  id={fieldId("scheduleType")}
                  name="scheduleType"
                  value={scheduleType}
                  onChange={(event) =>
                    setScheduleType(
                      event.target.value === "cron" ? "cron" : "interval",
                    )
                  }
                  className={fieldClass}
                  style={fieldStyle}
                >
                  <option value="interval">
                    {t.workflowTriggerScheduleInterval}
                  </option>
                  <option value="cron">{t.workflowTriggerScheduleCron}</option>
                </select>
              </label>
              {scheduleType === "interval" ? (
                <label
                  htmlFor={fieldId("everyMs")}
                  className="flex flex-col gap-0.5 text-[10px]"
                >
                  {t.workflowTriggerIntervalMs}
                  <input
                    id={fieldId("everyMs")}
                    name="everyMs"
                    type="number"
                    min={1000}
                    max={2592000000}
                    step={1000}
                    defaultValue={60000}
                    required
                    className={fieldClass}
                    style={fieldStyle}
                  />
                </label>
              ) : (
                <label
                  htmlFor={fieldId("cronExpression")}
                  className="flex flex-col gap-0.5 text-[10px]"
                >
                  {t.workflowTriggerCronExpression}
                  <input
                    id={fieldId("cronExpression")}
                    name="cronExpression"
                    type="text"
                    maxLength={128}
                    placeholder="0 9 * * 1-5"
                    autoComplete="off"
                    spellCheck={false}
                    required
                    className={fieldClass}
                    style={fieldStyle}
                  />
                </label>
              )}
              <label
                htmlFor={fieldId("timezone")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerTimezone}
                <input
                  id={fieldId("timezone")}
                  name="timezone"
                  type="text"
                  maxLength={64}
                  defaultValue="UTC"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  className={fieldClass}
                  style={fieldStyle}
                />
              </label>
              <label
                htmlFor={fieldId("catchUp")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerCatchUp}
                <select
                  id={fieldId("catchUp")}
                  name="catchUp"
                  defaultValue="skip"
                  className={fieldClass}
                  style={fieldStyle}
                >
                  <option value="skip">{t.workflowTriggerCatchUpSkip}</option>
                  <option value="run-once">
                    {t.workflowTriggerCatchUpRunOnce}
                  </option>
                </select>
              </label>
            </>
          )}
          {triggerKind === "file-watch" && (
            <>
              <label
                htmlFor={fieldId("sourceRefId")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerSourceRef}
                <input
                  id={fieldId("sourceRefId")}
                  name="sourceRefId"
                  type="text"
                  maxLength={128}
                  autoComplete="off"
                  spellCheck={false}
                  required
                  className={fieldClass}
                  style={fieldStyle}
                />
              </label>
              <label
                htmlFor={fieldId("includeGlobs")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerIncludeGlobs}
                <input
                  id={fieldId("includeGlobs")}
                  name="includeGlobs"
                  type="text"
                  defaultValue="**/*"
                  autoComplete="off"
                  spellCheck={false}
                  className={fieldClass}
                  style={fieldStyle}
                />
              </label>
              <label
                htmlFor={fieldId("excludeGlobs")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerExcludeGlobs}
                <input
                  id={fieldId("excludeGlobs")}
                  name="excludeGlobs"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  className={fieldClass}
                  style={fieldStyle}
                />
              </label>
              <label
                htmlFor={fieldId("debounceMs")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerDebounceMs}
                <input
                  id={fieldId("debounceMs")}
                  name="debounceMs"
                  type="number"
                  min={25}
                  max={60000}
                  step={25}
                  defaultValue={250}
                  required
                  className={fieldClass}
                  style={fieldStyle}
                />
              </label>
            </>
          )}
          {triggerKind === "webhook" && (
            <>
              <label
                htmlFor={fieldId("path")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerPath}
                <input
                  id={fieldId("path")}
                  name="path"
                  type="text"
                  maxLength={128}
                  defaultValue="/hooks/workflow"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  className={fieldClass}
                  style={fieldStyle}
                />
              </label>
              <label
                htmlFor={fieldId("bindAddress")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerBindAddress}
                <input
                  id={fieldId("bindAddress")}
                  name="bindAddress"
                  type="text"
                  maxLength={64}
                  defaultValue="127.0.0.1"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  className={fieldClass}
                  style={fieldStyle}
                />
              </label>
              <label
                htmlFor={fieldId("port")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerPort}
                <input
                  id={fieldId("port")}
                  name="port"
                  type="number"
                  min={0}
                  max={65535}
                  step={1}
                  defaultValue={0}
                  required
                  className={fieldClass}
                  style={fieldStyle}
                />
              </label>
              <label
                htmlFor={fieldId("maxBodyBytes")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerMaxBodyBytes}
                <input
                  id={fieldId("maxBodyBytes")}
                  name="maxBodyBytes"
                  type="number"
                  min={256}
                  max={65536}
                  step={256}
                  defaultValue={16384}
                  required
                  className={fieldClass}
                  style={fieldStyle}
                />
              </label>
              <label
                htmlFor={fieldId("idempotencyHeader")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerIdempotencyHeader}
                <input
                  id={fieldId("idempotencyHeader")}
                  name="idempotencyHeader"
                  type="text"
                  maxLength={64}
                  defaultValue="x-kveria-idempotency-key"
                  autoComplete="off"
                  spellCheck={false}
                  className={fieldClass}
                  style={fieldStyle}
                />
              </label>
              <label
                htmlFor={fieldId("secret")}
                className="flex flex-col gap-0.5 text-[10px]"
              >
                {t.workflowTriggerSecret}
                <input
                  id={fieldId("secret")}
                  name="secret"
                  type="password"
                  minLength={16}
                  maxLength={256}
                  autoComplete="new-password"
                  required
                  className={fieldClass}
                  style={fieldStyle}
                />
              </label>
            </>
          )}
          <label
            htmlFor={fieldId("eventInputVariable")}
            className="flex flex-col gap-0.5 text-[10px]"
          >
            {t.workflowTriggerEventVariable}
            <input
              id={fieldId("eventInputVariable")}
              name="eventInputVariable"
              type="text"
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
              className={fieldClass}
              style={fieldStyle}
            />
          </label>
          <span className="text-[9px]" style={{ color: "var(--text-muted)" }}>
            {t.workflowTriggerLimits}
          </span>
          <button
            type="submit"
            data-testid="kveria-workflow-trigger-submit"
            disabled={triggerBusy || onCreateTrigger === undefined}
            className="kveria-btn w-fit px-2 py-0.5 text-[10px] font-semibold"
          >
            {triggerBusy ? t.workflowTriggerCreating : t.workflowTriggerCreate}
          </button>
        </form>
      </div>
    );
  };

  const inspectorBody =
    activeTab === "node"
      ? renderNodeInspector()
      : activeTab === "variables"
        ? renderVariablesInspector()
        : activeTab === "policy"
          ? renderPolicyInspector()
          : activeTab === "trace"
            ? renderTraceInspector()
            : activeTab === "triggers"
              ? renderTriggersInspector()
              : renderDslInspector();

  return (
    <div
      data-testid="kveria-workflow-panel"
      data-file-path={filePath ?? undefined}
      role="application"
      aria-label={`${t.workflowPanelLabel}: ${title}`}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="flex min-h-0 flex-1 flex-col overflow-hidden outline-none"
      style={{
        backgroundColor: "var(--surface-canvas)",
        color: "var(--text-primary)",
      }}
    >
      <div
        role="status"
        aria-live="polite"
        data-testid="kveria-workflow-announcer"
        className="sr-only"
      >
        {announcement}
      </div>
      {conflict !== null && conflict !== undefined && (
        <div
          role="alert"
          data-testid="kveria-workflow-conflict-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
          style={{
            borderColor: "var(--status-warning)",
            backgroundColor: "var(--surface-panel)",
          }}
        >
          <div className="min-w-52 flex-1">
            <span className="font-semibold">{t.workflowConflictTitle}</span>
            <span className="ml-1.5" style={{ color: "var(--text-muted)" }}>
              {t.workflowConflictBody}
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              data-testid="kveria-workflow-conflict-reload"
              onClick={onReloadFromDisk}
              className="kveria-btn px-2 py-0.5 text-[11px]"
            >
              {t.workflowConflictReload}
            </button>
            <button
              type="button"
              data-testid="kveria-workflow-conflict-overwrite"
              onClick={() => {
                void onOverwriteDisk?.();
              }}
              className="kveria-btn px-2 py-0.5 text-[11px]"
            >
              {t.workflowConflictOverwrite}
            </button>
            <button
              type="button"
              data-testid="kveria-workflow-conflict-save-copy"
              onClick={() => {
                void onSaveAsCopy?.();
              }}
              className="kveria-btn px-2 py-0.5 text-[11px]"
            >
              {t.workflowConflictSaveCopy}
            </button>
            <button
              type="button"
              data-testid="kveria-workflow-conflict-dismiss"
              onClick={onDismissConflict}
              className="kveria-btn px-2 py-0.5 text-[11px]"
            >
              {t.workflowConflictDismiss}
            </button>
          </div>
        </div>
      )}
      {deletedOnDisk && (
        <div
          role="alert"
          data-testid="kveria-workflow-deleted-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
          style={{
            borderColor: "var(--status-danger)",
            backgroundColor: "var(--surface-panel)",
          }}
        >
          <div>
            <span className="font-semibold">{t.workflowDeletedTitle}</span>
            <span className="ml-1.5" style={{ color: "var(--text-muted)" }}>
              {t.workflowDeletedBody}
            </span>
          </div>
          <button
            type="button"
            data-testid="kveria-workflow-deleted-save-back"
            onClick={() => {
              void onSaveDeletedBack?.();
            }}
            className="kveria-btn px-2 py-0.5 text-[11px]"
          >
            {t.workflowDeletedSaveBack}
          </button>
        </div>
      )}
      {(status === "loading" ||
        status === "unsupported" ||
        status === "error" ||
        saveError !== null ||
        actionError !== null ||
        connectionError !== null) && (
        <div
          role="alert"
          data-testid={
            connectionError !== null
              ? "kveria-workflow-connection-error"
              : "kveria-workflow-status-banner"
          }
          className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
          style={{
            borderColor:
              connectionError !== null ||
              saveError !== null ||
              actionError !== null ||
              status === "error"
                ? "var(--status-danger)"
                : "var(--border-subtle)",
            backgroundColor: "var(--surface-panel)",
            color:
              connectionError !== null ||
              saveError !== null ||
              actionError !== null ||
              status === "error"
                ? "var(--status-danger)"
                : "var(--text-secondary)",
          }}
        >
          <span>
            {status === "loading"
              ? t.workflowLoading
              : connectionError !== null
                ? connectionError
                : (saveError ??
                  actionError ??
                  statusMessage ??
                  t.workflowUnsupported)}
          </span>
          {connectionError !== null && (
            <button
              type="button"
              onClick={() => setConnectionError(null)}
              className="kveria-btn px-2 py-0.5 text-[10px]"
            >
              {t.workflowConflictDismiss}
            </button>
          )}
        </div>
      )}

      <div
        className="flex flex-wrap items-center gap-1.5 border-b px-2 py-1.5"
        style={{
          borderColor: "var(--border-subtle)",
          backgroundColor: "var(--surface-panel)",
        }}
      >
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold">{title}</span>
          {readOnly && (
            <span
              data-testid="kveria-workflow-readonly-badge"
              className="rounded border px-1.5 py-0.5 text-[9px]"
              style={{
                borderColor: "var(--border-subtle)",
                color: "var(--text-muted)",
              }}
            >
              {t.workflowReadOnlyBadge}
            </span>
          )}
          {dirty && (
            <span
              data-testid="kveria-workflow-dirty-badge"
              className="h-1.5 w-1.5 rounded-full"
              aria-label={t.workflowDirtyBadge}
              title={t.workflowDirtyBadge}
              style={{ backgroundColor: "var(--accent-primary)" }}
            />
          )}
          {saving && (
            <span
              data-testid="kveria-workflow-saving-badge"
              className="text-[10px]"
              style={{ color: "var(--text-muted)" }}
            >
              {t.workflowSavingBadge}
            </span>
          )}
        </div>
        <div
          role="toolbar"
          aria-label={t.workflowPanelLabel}
          className="flex flex-wrap items-center gap-1"
        >
          <button
            type="button"
            data-testid="kveria-workflow-run"
            disabled={!canRun}
            onClick={handleRun}
            title={
              runInputStatus.missing.length > 0
                ? t.workflowRunInputsRequiredHint
                : t.workflowRun
            }
            className="kveria-btn kveria-btn-primary px-2.5 py-1 text-[11px] font-semibold"
          >
            {t.workflowRun}
          </button>
          {controllableRun?.status === "running" && (
            <>
              <button
                type="button"
                data-testid="kveria-workflow-pause"
                disabled={onPauseRun === undefined}
                onClick={() => {
                  void onPauseRun?.(controllableRun.runId);
                }}
                className="kveria-btn px-2 py-1 text-[11px]"
              >
                {t.workflowPause}
              </button>
              <button
                type="button"
                data-testid="kveria-workflow-cancel"
                disabled={onCancelRun === undefined}
                onClick={() => {
                  void onCancelRun?.(controllableRun.runId);
                }}
                className="kveria-btn px-2 py-1 text-[11px]"
              >
                {t.workflowCancel}
              </button>
            </>
          )}
          {controllableRun?.status === "paused" && (
            <button
              type="button"
              data-testid="kveria-workflow-resume"
              disabled={onResumeRun === undefined}
              onClick={() => {
                void onResumeRun?.(controllableRun.runId);
              }}
              className="kveria-btn px-2 py-1 text-[11px]"
            >
              {t.workflowResume}
            </button>
          )}
          <button
            type="button"
            data-testid="kveria-workflow-save"
            disabled={readOnly || saving}
            onClick={handleSave}
            className="kveria-btn px-2 py-1 text-[11px]"
          >
            {saving ? t.workflowSaving : t.workflowSave}
          </button>
          <button
            type="button"
            data-testid="kveria-workflow-undo"
            aria-label={t.workflowUndo}
            title={history?.undoLabel ?? t.workflowUndo}
            disabled={readOnly || history?.canUndo !== true}
            onClick={handleUndo}
            className="kveria-btn px-2 py-1 text-[11px]"
          >
            {t.workflowUndo}
          </button>
          <button
            type="button"
            data-testid="kveria-workflow-redo"
            aria-label={t.workflowRedo}
            title={history?.redoLabel ?? t.workflowRedo}
            disabled={readOnly || history?.canRedo !== true}
            onClick={handleRedo}
            className="kveria-btn px-2 py-1 text-[11px]"
          >
            {t.workflowRedo}
          </button>
          <button
            type="button"
            data-testid="kveria-workflow-clear-cache"
            onClick={() => onClearCache?.()}
            className="kveria-btn px-2 py-1 text-[11px]"
          >
            {t.workflowClearCache}
          </button>
          <button
            type="button"
            data-testid="kveria-workflow-fit-view"
            onClick={() =>
              void reactFlow.fitView({ padding: 0.2, duration: 0 })
            }
            className="kveria-btn px-2 py-1 text-[11px]"
          >
            {t.workflowFitView}
          </button>
          <button
            type="button"
            data-testid="kveria-workflow-auto-layout"
            disabled={readOnly}
            onClick={handleAutoLayout}
            className="kveria-btn px-2 py-1 text-[11px]"
          >
            {t.workflowAutoLayout}
          </button>
          <button
            type="button"
            data-testid="kveria-workflow-templates-button"
            onClick={() => setTemplateGalleryOpen((prev) => !prev)}
            className="kveria-btn px-2 py-1 text-[11px]"
          >
            {t.workflowTemplates}
          </button>
        </div>
        <span
          className="ml-auto text-[10px]"
          style={{ color: "var(--text-muted)" }}
        >
          {document.nodes.length} nodes · {document.edges.length} edges
        </span>
      </div>

      {templateGalleryOpen && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label={t.workflowTemplateGalleryTitle}
          data-testid="kveria-workflow-template-gallery"
          className="flex flex-col gap-2 border-b p-2"
          style={{
            borderColor: "var(--border-subtle)",
            backgroundColor: "var(--surface-panel)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-xs font-semibold">
                {t.workflowTemplateGalleryTitle}
              </span>
              <span
                className="ml-2 text-[10px]"
                style={{ color: "var(--text-muted)" }}
              >
                {t.workflowTemplateGallerySubtitle}
              </span>
            </div>
            <button
              type="button"
              data-testid="kveria-workflow-template-close"
              onClick={() => setTemplateGalleryOpen(false)}
              className="kveria-btn px-2 py-0.5 text-[11px]"
            >
              {t.workflowTemplateClose}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {WORKFLOW_TEMPLATES.map((template) => (
              <div
                key={template.id}
                className="flex flex-col gap-1 rounded border p-2 text-[11px]"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold">
                    {localizedTemplateName(template, locale)}
                  </span>
                  <span
                    className="rounded px-1 py-0.5 text-[9px]"
                    style={{
                      backgroundColor: "var(--md-secondary-container)",
                      color: "var(--md-on-secondary-container)",
                    }}
                  >
                    {templateCategoryLabel(template.category, locale)}
                  </span>
                </div>
                <span style={{ color: "var(--text-muted)" }}>
                  {localizedTemplateDescription(template, locale)}
                </span>
                <button
                  type="button"
                  data-testid={`kveria-workflow-template-${template.id}`}
                  disabled={readOnly}
                  onClick={() => {
                    if (
                      applyCommand(
                        {
                          type: "document/replace",
                          document: template.document,
                        },
                        `Load template ${template.id}`,
                      )
                    ) {
                      setTemplateGalleryOpen(false);
                      setSelectedNodeIds([]);
                      setSelectedEdgeIds([]);
                    }
                  }}
                  className="kveria-btn mt-1 w-fit px-2 py-0.5 text-[10px] font-semibold"
                >
                  {t.workflowTemplateUse}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside
          aria-label={t.workflowPaletteTitle}
          className="flex w-48 shrink-0 flex-col gap-2 overflow-y-auto border-r p-2"
          style={{
            borderColor: "var(--border-subtle)",
            backgroundColor: "var(--surface-panel)",
          }}
        >
          <span className="text-xs font-semibold">
            {t.workflowPaletteTitle}
          </span>
          <input
            type="search"
            data-testid="kveria-workflow-palette-search"
            aria-label={t.workflowPaletteSearchPlaceholder}
            placeholder={t.workflowPaletteSearchPlaceholder}
            value={paletteQuery}
            onChange={(event) => setPaletteQuery(event.target.value)}
            className="min-h-7 rounded border px-1.5 py-0.5 text-[11px]"
            style={{
              backgroundColor: "var(--surface-canvas)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          />
          {paletteGroups.length === 0 && (
            <span
              className="text-[10px]"
              style={{ color: "var(--text-muted)" }}
            >
              {t.workflowPaletteEmpty}
            </span>
          )}
          {paletteGroups.map(([category, entries]) => (
            <div key={category} className="flex flex-col gap-1">
              <span
                className="text-[10px] font-semibold uppercase tracking-wide"
                style={{ color: "var(--text-muted)" }}
              >
                {paletteCategoryLabel(category, locale)}
              </span>
              {entries.map((entry) => (
                <button
                  key={entry.registration.type}
                  type="button"
                  data-testid={`kveria-workflow-palette-${entry.registration.type}`}
                  data-node-type={entry.registration.type}
                  disabled={readOnly}
                  title={entry.description}
                  onClick={() => addNode(entry.registration)}
                  className="kveria-btn flex flex-col items-start gap-0.5 px-1.5 py-1 text-left text-[10px]"
                >
                  <span className="font-semibold">{entry.label}</span>
                  <span
                    className="font-mono text-[9px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {entry.registration.type}
                  </span>
                </button>
              ))}
            </div>
          ))}
          <span
            className="mt-auto text-[9px]"
            style={{ color: "var(--text-muted)" }}
          >
            {t.workflowShortcutHint}
          </span>
        </aside>

        <div
          data-testid="kveria-workflow-flow"
          className="relative min-h-64 min-w-0 flex-1"
          style={{ backgroundColor: "var(--surface-canvas)" }}
        >
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={WORKFLOW_FLOW_NODE_TYPES}
            edgeTypes={WORKFLOW_FLOW_EDGE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={handleConnect}
            onSelectionChange={handleFlowSelectionChange}
            onNodeDragStart={() => {
              draggingNodeRef.current = true;
              dragStartPositionsRef.current = new Map(
                rfNodes.map((node) => [
                  node.id,
                  { x: node.position.x, y: node.position.y },
                ]),
              );
            }}
            onNodeDragStop={handleNodeDragStop}
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            elementsSelectable
            deleteKeyCode={null}
            fitView={false}
            minZoom={0.2}
            maxZoom={2}
            proOptions={{ hideAttribution: false }}
            aria-label={t.workflowGraphLabel}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={18}
              size={1}
              color="var(--border-subtle)"
            />
            <Controls showInteractive={false} />
            <MiniMap
              ariaLabel={t.workflowMinimapLabel}
              pannable
              zoomable
              nodeColor="var(--surface-elevated)"
              nodeStrokeColor="var(--border-subtle)"
              maskColor="var(--surface-panel)"
            />
          </ReactFlow>
        </div>

        <aside
          aria-label={t.workflowInspectorTitle}
          className="flex w-80 shrink-0 flex-col overflow-hidden border-l"
          style={{
            borderColor: "var(--border-subtle)",
            backgroundColor: "var(--surface-panel)",
          }}
        >
          <div
            role="tablist"
            aria-label={t.workflowInspectorTabsLabel}
            className="flex flex-wrap gap-1 border-b p-1.5"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            {(
              [
                ["node", t.workflowInspectorTabNode],
                ["variables", t.workflowInspectorTabVariables],
                ["policy", t.workflowInspectorTabPolicy],
                ["trace", t.workflowInspectorTabTrace],
                ["triggers", t.workflowTriggersTab],
                ["dsl", t.workflowInspectorTabDsl],
              ] as const
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={activeTab === tab}
                data-testid={`kveria-workflow-tab-${tab}`}
                onClick={() => setInspectorTab(tab)}
                className="kveria-pill-chip px-2 py-0.5 text-[10px] font-medium"
                data-active={activeTab === tab ? "true" : "false"}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{inspectorBody}</div>
          <div
            data-testid="kveria-workflow-validation-summary"
            className="border-t p-2 text-[10px]"
            style={{
              borderColor: "var(--border-subtle)",
              color: validation.valid
                ? "var(--status-success)"
                : "var(--status-danger)",
            }}
          >
            {validation.valid ? (
              <span>{t.workflowValidationOk}</span>
            ) : (
              <div className="flex flex-col gap-0.5">
                <span className="font-semibold">
                  {t.workflowValidationIssues}: {validation.issues.length}
                </span>
                <ul className="list-disc pl-4">
                  {validation.issues.slice(0, 6).map((item, index) => (
                    <li key={`${item.path}:${index}`}>
                      {formatWorkflowErrorMessage(
                        item.code,
                        locale,
                        item.message,
                      )}{" "}
                      <span style={{ color: "var(--text-muted)" }}>
                        ({item.path})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

/**
 * Portable React Flow workflow authoring panel with node palette, typed
 * connection validation, schema-driven inspector, variables/run-policy editors,
 * run controls, debug traces, DSL compiler, starter templates, and conflict UI.
 *
 * @param props Workflow document state, callbacks, and persistence hooks.
 * @returns Workflow authoring surface.
 */
export function WorkflowPanel(props: WorkflowPanelProps): ReactNode {
  return (
    <ReactFlowProvider>
      <WorkflowPanelInner {...props} />
    </ReactFlowProvider>
  );
}

/**
 * Creates a detached copy of a workflow document for optimistic UI previews.
 *
 * @param document Workflow document.
 * @returns JSON-cloned workflow document.
 */
export function cloneWorkflowDocument(
  document: WorkflowDocument,
): WorkflowDocument {
  return JSON.parse(JSON.stringify(document)) as WorkflowDocument;
}

/**
 * Checks whether two workflow documents serialize identically.
 *
 * @param left First document.
 * @param right Second document.
 * @returns `true` when snapshots match.
 */
export function areWorkflowDocumentsEqual(
  left: WorkflowDocument,
  right: WorkflowDocument,
): boolean {
  return snapshotWorkflowDocument(left) === snapshotWorkflowDocument(right);
}
