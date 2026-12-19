import {
  useEffect,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { CANVAS_ACTOR_LIMITS, CANVAS_BEHAVIOR_DSL_LANGUAGE } from "./limits.ts";
import type { CanvasTranslationCatalog } from "./i18n.ts";
import {
  parseCanvasBehaviorProgram,
  type CanvasBehaviorDiagnostic,
} from "./actor-behavior-dsl.ts";
import type {
  CanvasActorStateSnapshot,
  CanvasActorDiagnostic,
} from "./canvas-actors.ts";
import {
  listCanvasPluginMotionNodes,
  pluginMotionDescriptorAllowsMode,
  type CanvasPluginMotionHost,
  type CanvasPluginMotionNodeDescriptor,
} from "./plugin-motion-host.ts";
import type {
  CanvasActorAction,
  CanvasActorBehavior,
  CanvasActorConfig,
  CanvasActorControl,
  CanvasActorDslBehavior,
  CanvasActorNodeProperty,
  CanvasActorPluginBehavior,
  CanvasActorWorldConfig,
  CanvasJsonValue,
  CanvasNode,
} from "./types.ts";

/** Result returned after an actor/world document edit attempt. */
export interface CanvasActorCommitResult {
  readonly ok: boolean;
  readonly error?: string;
}

/** Props for the selected-node actor inspector section. */
export interface CanvasActorInspectorProps {
  readonly node: CanvasNode;
  readonly actor?: CanvasActorConfig | undefined;
  readonly allNodes: readonly CanvasNode[];
  readonly diagnostics: readonly CanvasActorDiagnostic[];
  readonly motionHost?: CanvasPluginMotionHost;
  readonly readOnly: boolean;
  readonly labels: CanvasTranslationCatalog;
  readonly onCommitActor: (
    nodeId: string,
    actor: CanvasActorConfig | null,
  ) => CanvasActorCommitResult;
}

/** Props for the actor world settings and bounded debug panel. */
export interface CanvasActorWorldPanelProps {
  readonly worldConfig?: CanvasActorWorldConfig;
  readonly snapshot: CanvasActorStateSnapshot | null;
  readonly diagnostics: readonly CanvasActorDiagnostic[];
  readonly pluginErrors: Readonly<Record<string, string>>;
  readonly defaultTickRate: number;
  readonly readOnly: boolean;
  readonly labels: CanvasTranslationCatalog;
  readonly onCommitWorld: (
    config: CanvasActorWorldConfig | null,
  ) => CanvasActorCommitResult;
  readonly onReset: () => void;
}

const ACTOR_ACTION_TYPES = [
  "node.show",
  "node.hide",
  "node.toggle",
  "node.setProperty",
  "node.setData",
  "node.clearOverride",
  "group.expand",
  "group.collapse",
  "group.toggle",
  "timeline.play",
  "timeline.pause",
  "timeline.toggle",
  "timeline.seek",
  "timeline.gotoFrame",
  "world.set",
  "world.toggle",
  "world.increment",
  "event.emit",
  "generator.rerun",
  "camera.focus",
] as const;

type EditableActionType = (typeof ACTOR_ACTION_TYPES)[number];

const NODE_PROPERTIES: readonly CanvasActorNodeProperty[] = [
  "position.x",
  "position.y",
  "rotation",
  "scale",
  "opacity",
  "visible",
  "fill",
  "stroke",
  "textColor",
  "width",
  "height",
  "fontSize",
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonObject(
  raw: string,
):
  | { readonly ok: true; readonly value: Record<string, CanvasJsonValue> }
  | { readonly ok: false } {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isPlainObject(parsed)) {
      return { ok: false };
    }
    return { ok: true, value: parsed as Record<string, CanvasJsonValue> };
  } catch {
    return { ok: false };
  }
}

function parseOptionalNumber(raw: string): number | null | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function descriptorKey(descriptor: CanvasPluginMotionNodeDescriptor): string {
  return `${descriptor.pluginId}|${descriptor.type}|${descriptor.typeVersion}`;
}

function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? {}, null, 2);
  } catch {
    return "{}";
  }
}

function readActionTarget(action: CanvasActorAction): string {
  return "target" in action ? action.target : "self";
}

function readBehaviorSeed(behavior: CanvasActorBehavior | undefined): string {
  return String(behavior?.seed ?? 1);
}

function actionSeedDefaults(action: CanvasActorAction): {
  readonly target: string;
  readonly property: CanvasActorNodeProperty;
  readonly value: string;
  readonly patch: string;
  readonly name: string;
  readonly payload: string;
  readonly timeMs: string;
  readonly frame: string;
  readonly delta: string;
  readonly zoom: string;
  readonly durationMs: string;
} {
  return {
    target: readActionTarget(action),
    property: action.type === "node.setProperty" ? action.property : "opacity",
    value:
      action.type === "node.setProperty"
        ? String(action.value)
        : action.type === "world.set"
          ? typeof action.value === "string"
            ? action.value
            : JSON.stringify(action.value)
          : "",
    patch: action.type === "node.setData" ? formatJson(action.patch) : "{}",
    name:
      action.type === "world.set" ||
      action.type === "world.toggle" ||
      action.type === "world.increment" ||
      action.type === "event.emit"
        ? action.name
        : "",
    payload:
      action.type === "event.emit" && action.payload !== undefined
        ? formatJson(action.payload)
        : "",
    timeMs: action.type === "timeline.seek" ? String(action.timeMs) : "",
    frame: action.type === "timeline.gotoFrame" ? String(action.frame) : "",
    delta: action.type === "world.increment" ? String(action.delta) : "",
    zoom:
      action.type === "camera.focus" && action.zoom !== undefined
        ? String(action.zoom)
        : "",
    durationMs:
      action.type === "camera.focus" && action.durationMs !== undefined
        ? String(action.durationMs)
        : "",
  };
}

function buildDefaultAction(type: EditableActionType): CanvasActorAction {
  switch (type) {
    case "node.show":
    case "node.hide":
    case "node.toggle":
    case "node.clearOverride":
    case "group.expand":
    case "group.collapse":
    case "group.toggle":
    case "generator.rerun":
      return { type, target: "self" };
    case "node.setProperty":
      return {
        type,
        target: "self",
        property: "opacity",
        value: 1,
      };
    case "node.setData":
      return { type, target: "self", patch: {} };
    case "timeline.play":
    case "timeline.pause":
    case "timeline.toggle":
      return { type };
    case "timeline.seek":
      return { type, timeMs: 0 };
    case "timeline.gotoFrame":
      return { type, frame: 0 };
    case "world.set":
      return { type, name: "value", value: 0 };
    case "world.toggle":
      return { type, name: "value" };
    case "world.increment":
      return { type, name: "value", delta: 1 };
    case "event.emit":
      return { type, name: "event" };
    case "camera.focus":
      return { type, target: "self" };
  }
}

interface ControlEditorProps {
  readonly index: number;
  readonly control: CanvasActorControl;
  readonly node: CanvasNode;
  readonly allNodes: readonly CanvasNode[];
  readonly readOnly: boolean;
  readonly labels: CanvasTranslationCatalog;
  readonly onUpdate: (
    index: number,
    control: CanvasActorControl,
  ) => CanvasActorCommitResult;
  readonly onRemove: (index: number) => void;
}

function ControlEditor(props: ControlEditorProps): ReactNode {
  const { index, control, allNodes, readOnly, labels, onUpdate, onRemove } =
    props;
  const [id, setId] = useState(control.id);
  const [label, setLabel] = useState(control.label);
  const [kind, setKind] = useState<"button" | "toggle">(
    control.kind === "toggle" ? "toggle" : "button",
  );
  const [stateVariable, setStateVariable] = useState(
    control.stateVariable ?? "",
  );
  const defaults = actionSeedDefaults(control.action);
  const [actionType, setActionType] = useState<string>(control.action.type);
  const [target, setTarget] = useState(defaults.target);
  const [property, setProperty] = useState<CanvasActorNodeProperty>(
    defaults.property,
  );
  const [value, setValue] = useState(defaults.value);
  const [patch, setPatch] = useState(defaults.patch);
  const [name, setName] = useState(defaults.name);
  const [payload, setPayload] = useState(defaults.payload);
  const [timeMs, setTimeMs] = useState(defaults.timeMs);
  const [frame, setFrame] = useState(defaults.frame);
  const [delta, setDelta] = useState(defaults.delta);
  const [zoom, setZoom] = useState(defaults.zoom);
  const [durationMs, setDurationMs] = useState(defaults.durationMs);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setId(control.id);
    setLabel(control.label);
    setKind(control.kind === "toggle" ? "toggle" : "button");
    setStateVariable(control.stateVariable ?? "");
    const nextDefaults = actionSeedDefaults(control.action);
    setActionType(control.action.type);
    setTarget(nextDefaults.target);
    setProperty(nextDefaults.property);
    setValue(nextDefaults.value);
    setPatch(nextDefaults.patch);
    setName(nextDefaults.name);
    setPayload(nextDefaults.payload);
    setTimeMs(nextDefaults.timeMs);
    setFrame(nextDefaults.frame);
    setDelta(nextDefaults.delta);
    setZoom(nextDefaults.zoom);
    setDurationMs(nextDefaults.durationMs);
    setError(null);
  }, [control]);

  const buildAction = (
    overrides?: Partial<{
      readonly actionType: string;
      readonly target: string;
      readonly property: CanvasActorNodeProperty;
      readonly value: string;
      readonly patch: string;
      readonly name: string;
      readonly payload: string;
      readonly timeMs: string;
      readonly frame: string;
      readonly delta: string;
      readonly zoom: string;
      readonly durationMs: string;
    }>,
  ): { readonly action?: CanvasActorAction; readonly error?: string } => {
    const type = overrides?.actionType ?? actionType;
    const tgt = overrides?.target ?? target;
    const prop = overrides?.property ?? property;
    const val = overrides?.value ?? value;
    const patchRaw = overrides?.patch ?? patch;
    const nm = overrides?.name ?? name;
    const payloadRaw = overrides?.payload ?? payload;
    const timeRaw = overrides?.timeMs ?? timeMs;
    const frameRaw = overrides?.frame ?? frame;
    const deltaRaw = overrides?.delta ?? delta;
    const zoomRaw = overrides?.zoom ?? zoom;
    const durationRaw = overrides?.durationMs ?? durationMs;
    if (type === "sequence") {
      return { action: control.action };
    }
    if (
      type === "node.show" ||
      type === "node.hide" ||
      type === "node.toggle" ||
      type === "node.clearOverride" ||
      type === "group.expand" ||
      type === "group.collapse" ||
      type === "group.toggle" ||
      type === "generator.rerun"
    ) {
      return { action: { type, target: tgt } };
    }
    if (type === "node.setProperty") {
      let parsed: string | number | boolean;
      if (prop === "visible") {
        if (val === "true" || val === "1") {
          parsed = true;
        } else if (val === "false" || val === "0") {
          parsed = false;
        } else {
          return { error: labels.canvasActorActionInvalid };
        }
      } else if (prop === "fill" || prop === "stroke" || prop === "textColor") {
        parsed = val;
      } else {
        const numberValue = Number(val);
        if (!Number.isFinite(numberValue)) {
          return { error: labels.canvasActorActionInvalid };
        }
        parsed = numberValue;
      }
      return {
        action: { type, target: tgt, property: prop, value: parsed },
      };
    }
    if (type === "node.setData") {
      const parsed = parseJsonObject(patchRaw);
      if (!parsed.ok) {
        return { error: labels.canvasActorActionInvalid };
      }
      return { action: { type, target: tgt, patch: parsed.value } };
    }
    if (
      type === "timeline.play" ||
      type === "timeline.pause" ||
      type === "timeline.toggle"
    ) {
      return { action: { type } };
    }
    if (type === "timeline.seek") {
      const parsed = Number(timeRaw);
      if (!Number.isFinite(parsed)) {
        return { error: labels.canvasActorActionInvalid };
      }
      return { action: { type, timeMs: parsed } };
    }
    if (type === "timeline.gotoFrame") {
      const parsed = Number(frameRaw);
      if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
        return { error: labels.canvasActorActionInvalid };
      }
      return { action: { type, frame: parsed } };
    }
    if (type === "world.set") {
      let parsed: CanvasJsonValue;
      try {
        parsed = JSON.parse(val) as CanvasJsonValue;
      } catch {
        parsed = val;
      }
      return { action: { type, name: nm, value: parsed } };
    }
    if (type === "world.toggle") {
      return { action: { type, name: nm } };
    }
    if (type === "world.increment") {
      const parsedDelta = Number(deltaRaw);
      if (!Number.isFinite(parsedDelta)) {
        return { error: labels.canvasActorActionInvalid };
      }
      return { action: { type, name: nm, delta: parsedDelta } };
    }
    if (type === "event.emit") {
      let parsedPayload: CanvasJsonValue | undefined;
      if (payloadRaw.trim().length > 0) {
        try {
          const candidate = JSON.parse(payloadRaw) as unknown;
          if (
            candidate === null ||
            typeof candidate === "string" ||
            typeof candidate === "number" ||
            typeof candidate === "boolean" ||
            Array.isArray(candidate) ||
            isPlainObject(candidate)
          ) {
            parsedPayload = candidate as CanvasJsonValue;
          } else {
            return { error: labels.canvasActorActionInvalid };
          }
        } catch {
          return { error: labels.canvasActorActionInvalid };
        }
      }
      return {
        action: {
          type,
          name: nm,
          ...(parsedPayload !== undefined ? { payload: parsedPayload } : {}),
        },
      };
    }
    if (type === "camera.focus") {
      const parsedZoom = parseOptionalNumber(zoomRaw);
      const parsedDuration = parseOptionalNumber(durationRaw);
      if (parsedZoom === null || parsedDuration === null) {
        return { error: labels.canvasActorActionInvalid };
      }
      return {
        action: {
          type,
          target: tgt,
          ...(parsedZoom !== undefined ? { zoom: parsedZoom } : {}),
          ...(parsedDuration !== undefined
            ? { durationMs: parsedDuration }
            : {}),
        },
      };
    }
    return { error: labels.canvasActorActionInvalid };
  };

  const commit = (
    overrides?: Partial<{
      readonly id: string;
      readonly label: string;
      readonly kind: "button" | "toggle";
      readonly stateVariable: string;
      readonly actionType: string;
      readonly target: string;
      readonly property: CanvasActorNodeProperty;
      readonly value: string;
      readonly patch: string;
      readonly name: string;
      readonly payload: string;
      readonly timeMs: string;
      readonly frame: string;
      readonly delta: string;
      readonly zoom: string;
      readonly durationMs: string;
    }>,
  ): void => {
    if (readOnly) {
      return;
    }
    const built = buildAction(overrides);
    if (built.action === undefined) {
      setError(built.error ?? labels.canvasActorActionInvalid);
      return;
    }
    const next: CanvasActorControl = {
      id: overrides?.id ?? id,
      label: overrides?.label ?? label,
      kind: overrides?.kind ?? kind,
      action: built.action,
      ...((overrides?.stateVariable ?? stateVariable).trim().length > 0
        ? { stateVariable: (overrides?.stateVariable ?? stateVariable).trim() }
        : {}),
    };
    const result = onUpdate(index, next);
    if (!result.ok) {
      setError(result.error ?? labels.canvasActorControlInvalid);
      return;
    }
    setError(null);
  };

  const rowId = `kveria-canvas-actor-control-${index}`;
  const actionId = `${rowId}-action`;
  const targetIds = Array.from(
    new Set(["self", ...allNodes.map((node) => node.id), target]),
  );
  const inputClass =
    "min-h-6 rounded border px-1 py-0.5 text-[11px] disabled:opacity-60";
  const inputStyle = {
    backgroundColor: "var(--surface-canvas)",
    borderColor: "var(--border-subtle)",
    color: "var(--text-primary)",
  } as const;
  const textKeyDown = (
    event: ReactKeyboardEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >,
  ): void => {
    if (event.key === "Enter") {
      event.currentTarget.blur();
    }
    if (event.key !== "Escape") {
      event.stopPropagation();
    }
  };

  return (
    <div
      data-testid={rowId}
      data-control-id={control.id}
      role="group"
      aria-label={`${labels.canvasActorActionLabel}: ${control.label}`}
      className="flex flex-col gap-1 rounded border p-1.5"
      style={{ borderColor: "var(--border-subtle)" }}
    >
      <div className="flex flex-wrap items-end gap-1.5">
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorControlIdLabel}
          </span>
          <input
            type="text"
            data-testid={`${rowId}-id`}
            aria-label={labels.canvasActorControlIdLabel}
            value={id}
            disabled={readOnly}
            onChange={(event) => setId(event.target.value)}
            onBlur={() => commit({ id })}
            onKeyDown={textKeyDown}
            className={`${inputClass} nodrag nowheel nopan`}
            style={inputStyle}
          />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorControlLabelLabel}
          </span>
          <input
            type="text"
            data-testid={`${rowId}-label`}
            aria-label={labels.canvasActorControlLabelLabel}
            value={label}
            disabled={readOnly}
            onChange={(event) => setLabel(event.target.value)}
            onBlur={() => commit({ label })}
            onKeyDown={textKeyDown}
            className={`${inputClass} nodrag nowheel nopan`}
            style={inputStyle}
          />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorControlKindLabel}
          </span>
          <select
            data-testid={`${rowId}-kind`}
            aria-label={labels.canvasActorControlKindLabel}
            value={kind}
            disabled={readOnly}
            onChange={(event) => {
              const nextKind =
                event.target.value === "toggle" ? "toggle" : "button";
              setKind(nextKind);
              commit({ kind: nextKind });
            }}
            className={`${inputClass} nodrag nowheel nopan`}
            style={inputStyle}
          >
            <option value="button">
              {labels.canvasActorControlKindButton}
            </option>
            <option value="toggle">
              {labels.canvasActorControlKindToggle}
            </option>
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorControlStateVariableLabel}
          </span>
          <input
            type="text"
            data-testid={`${rowId}-state-variable`}
            aria-label={labels.canvasActorControlStateVariableLabel}
            value={stateVariable}
            disabled={readOnly}
            onChange={(event) => setStateVariable(event.target.value)}
            onBlur={() => commit({ stateVariable })}
            onKeyDown={textKeyDown}
            className={`${inputClass} nodrag nowheel nopan`}
            style={inputStyle}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-1.5">
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorActionTypeLabel}
          </span>
          <select
            data-testid={`${actionId}-type`}
            aria-label={labels.canvasActorActionTypeLabel}
            value={actionType}
            disabled={readOnly}
            onBlur={() => commit()}
            onChange={(event) => {
              const nextType = event.target.value;
              setActionType(nextType);
              if (
                (ACTOR_ACTION_TYPES as readonly string[]).includes(nextType)
              ) {
                const defaultsNext = actionSeedDefaults(
                  buildDefaultAction(nextType as EditableActionType),
                );
                setTarget(defaultsNext.target);
                setProperty(defaultsNext.property);
                setValue(defaultsNext.value);
                setPatch(defaultsNext.patch);
                setName(defaultsNext.name);
                setPayload(defaultsNext.payload);
                setTimeMs(defaultsNext.timeMs);
                setFrame(defaultsNext.frame);
                setDelta(defaultsNext.delta);
                setZoom(defaultsNext.zoom);
                setDurationMs(defaultsNext.durationMs);
              }
            }}
            className={`${inputClass} nodrag nowheel nopan`}
            style={inputStyle}
          >
            {actionType === "sequence" && (
              <option value="sequence">sequence</option>
            )}
            {ACTOR_ACTION_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </label>
        {(actionType === "node.show" ||
          actionType === "node.hide" ||
          actionType === "node.toggle" ||
          actionType === "node.setProperty" ||
          actionType === "node.setData" ||
          actionType === "node.clearOverride" ||
          actionType === "group.expand" ||
          actionType === "group.collapse" ||
          actionType === "group.toggle" ||
          actionType === "generator.rerun" ||
          actionType === "camera.focus") && (
          <label className="flex flex-col gap-0.5 text-[10px]">
            <span style={{ color: "var(--text-muted)" }}>
              {labels.canvasActorActionTargetLabel}
            </span>
            <select
              data-testid={`${actionId}-target`}
              aria-label={labels.canvasActorActionTargetLabel}
              value={target}
              disabled={readOnly}
              onChange={(event) => setTarget(event.target.value)}
              onBlur={() => commit()}
              className={`${inputClass} nodrag nowheel nopan`}
              style={inputStyle}
            >
              {targetIds.map((targetId) => (
                <option key={targetId} value={targetId}>
                  {targetId === "self"
                    ? labels.canvasActorActionTargetSelf
                    : targetId}
                </option>
              ))}
            </select>
          </label>
        )}
        {actionType === "node.setProperty" && (
          <>
            <label className="flex flex-col gap-0.5 text-[10px]">
              <span style={{ color: "var(--text-muted)" }}>
                {labels.canvasActorActionPropertyLabel}
              </span>
              <select
                data-testid={`${actionId}-property`}
                aria-label={labels.canvasActorActionPropertyLabel}
                value={property}
                disabled={readOnly}
                onChange={(event) =>
                  setProperty(event.target.value as CanvasActorNodeProperty)
                }
                onBlur={() => commit()}
                className={`${inputClass} nodrag nowheel nopan`}
                style={inputStyle}
              >
                {NODE_PROPERTIES.map((prop) => (
                  <option key={prop} value={prop}>
                    {prop}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-0.5 text-[10px]">
              <span style={{ color: "var(--text-muted)" }}>
                {labels.canvasActorActionValueLabel}
              </span>
              <input
                type="text"
                data-testid={`${actionId}-value`}
                aria-label={labels.canvasActorActionValueLabel}
                value={value}
                disabled={readOnly}
                onChange={(event) => setValue(event.target.value)}
                onBlur={() => commit()}
                onKeyDown={textKeyDown}
                className={`${inputClass} nodrag nowheel nopan`}
                style={inputStyle}
              />
            </label>
          </>
        )}
        {actionType === "node.setData" && (
          <label className="flex flex-col gap-0.5 text-[10px]">
            <span style={{ color: "var(--text-muted)" }}>
              {labels.canvasActorActionPayloadLabel}
            </span>
            <textarea
              data-testid={`${actionId}-patch`}
              aria-label={labels.canvasActorActionPayloadLabel}
              value={patch}
              rows={2}
              spellCheck={false}
              disabled={readOnly}
              onChange={(event) => setPatch(event.target.value)}
              onBlur={() => commit()}
              className={`${inputClass} nodrag nowheel nopan min-w-48 font-mono`}
              style={inputStyle}
            />
          </label>
        )}
        {(actionType === "world.set" ||
          actionType === "world.toggle" ||
          actionType === "world.increment" ||
          actionType === "event.emit") && (
          <label className="flex flex-col gap-0.5 text-[10px]">
            <span style={{ color: "var(--text-muted)" }}>
              {labels.canvasActorActionNameLabel}
            </span>
            <input
              type="text"
              data-testid={`${actionId}-name`}
              aria-label={labels.canvasActorActionNameLabel}
              value={name}
              disabled={readOnly}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => commit()}
              onKeyDown={textKeyDown}
              className={`${inputClass} nodrag nowheel nopan`}
              style={inputStyle}
            />
          </label>
        )}
        {actionType === "world.set" && (
          <label className="flex flex-col gap-0.5 text-[10px]">
            <span style={{ color: "var(--text-muted)" }}>
              {labels.canvasActorActionValueLabel}
            </span>
            <input
              type="text"
              data-testid={`${actionId}-value`}
              aria-label={labels.canvasActorActionValueLabel}
              value={value}
              disabled={readOnly}
              onChange={(event) => setValue(event.target.value)}
              onBlur={() => commit()}
              onKeyDown={textKeyDown}
              className={`${inputClass} nodrag nowheel nopan`}
              style={inputStyle}
            />
          </label>
        )}
        {actionType === "world.increment" && (
          <label className="flex flex-col gap-0.5 text-[10px]">
            <span style={{ color: "var(--text-muted)" }}>
              {labels.canvasActorActionDeltaLabel}
            </span>
            <input
              type="number"
              step="any"
              data-testid={`${actionId}-delta`}
              aria-label={labels.canvasActorActionDeltaLabel}
              value={delta}
              disabled={readOnly}
              onChange={(event) => setDelta(event.target.value)}
              onBlur={() => commit()}
              onKeyDown={textKeyDown}
              className={`${inputClass} nodrag nowheel nopan w-20`}
              style={inputStyle}
            />
          </label>
        )}
        {actionType === "event.emit" && (
          <label className="flex flex-col gap-0.5 text-[10px]">
            <span style={{ color: "var(--text-muted)" }}>
              {labels.canvasActorActionPayloadLabel}
            </span>
            <textarea
              data-testid={`${actionId}-payload`}
              aria-label={labels.canvasActorActionPayloadLabel}
              value={payload}
              rows={2}
              spellCheck={false}
              disabled={readOnly}
              onChange={(event) => setPayload(event.target.value)}
              onBlur={() => commit()}
              className={`${inputClass} nodrag nowheel nopan min-w-48 font-mono`}
              style={inputStyle}
            />
          </label>
        )}
        {actionType === "timeline.seek" && (
          <label className="flex flex-col gap-0.5 text-[10px]">
            <span style={{ color: "var(--text-muted)" }}>
              {labels.canvasActorActionTimeMsLabel}
            </span>
            <input
              type="number"
              data-testid={`${actionId}-time-ms`}
              aria-label={labels.canvasActorActionTimeMsLabel}
              value={timeMs}
              disabled={readOnly}
              onChange={(event) => setTimeMs(event.target.value)}
              onBlur={() => commit()}
              onKeyDown={textKeyDown}
              className={`${inputClass} nodrag nowheel nopan w-24`}
              style={inputStyle}
            />
          </label>
        )}
        {actionType === "timeline.gotoFrame" && (
          <label className="flex flex-col gap-0.5 text-[10px]">
            <span style={{ color: "var(--text-muted)" }}>
              {labels.canvasActorActionFrameLabel}
            </span>
            <input
              type="number"
              data-testid={`${actionId}-frame`}
              aria-label={labels.canvasActorActionFrameLabel}
              value={frame}
              disabled={readOnly}
              onChange={(event) => setFrame(event.target.value)}
              onBlur={() => commit()}
              onKeyDown={textKeyDown}
              className={`${inputClass} nodrag nowheel nopan w-24`}
              style={inputStyle}
            />
          </label>
        )}
        {actionType === "camera.focus" && (
          <>
            <label className="flex flex-col gap-0.5 text-[10px]">
              <span style={{ color: "var(--text-muted)" }}>
                {labels.canvasActorActionZoomLabel}
              </span>
              <input
                type="number"
                step="any"
                data-testid={`${actionId}-zoom`}
                aria-label={labels.canvasActorActionZoomLabel}
                value={zoom}
                disabled={readOnly}
                onChange={(event) => setZoom(event.target.value)}
                onBlur={() => commit()}
                onKeyDown={textKeyDown}
                className={`${inputClass} nodrag nowheel nopan w-20`}
                style={inputStyle}
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[10px]">
              <span style={{ color: "var(--text-muted)" }}>
                {labels.canvasActorActionDurationLabel}
              </span>
              <input
                type="number"
                step="any"
                data-testid={`${actionId}-duration`}
                aria-label={labels.canvasActorActionDurationLabel}
                value={durationMs}
                disabled={readOnly}
                onChange={(event) => setDurationMs(event.target.value)}
                onBlur={() => commit()}
                onKeyDown={textKeyDown}
                className={`${inputClass} nodrag nowheel nopan w-24`}
                style={inputStyle}
              />
            </label>
          </>
        )}
        <button
          type="button"
          data-testid={`${rowId}-apply`}
          disabled={readOnly}
          onClick={() => commit()}
          className="kveria-btn px-2 py-0.5 text-[10px]"
        >
          {labels.canvasActorControlApply}
        </button>
        <button
          type="button"
          data-testid={`${rowId}-remove`}
          disabled={readOnly}
          onClick={() => onRemove(index)}
          className="kveria-btn px-2 py-0.5 text-[10px]"
        >
          {labels.canvasActorControlRemove}
        </button>
      </div>
      {actionType === "sequence" && (
        <span
          role="alert"
          className="text-[10px]"
          style={{ color: "var(--status-warning)" }}
        >
          {labels.canvasActorActionUnsupported}
        </span>
      )}
      {error !== null && (
        <span
          role="alert"
          data-testid={`${rowId}-error`}
          className="text-[10px]"
          style={{ color: "var(--status-danger)" }}
        >
          {error}
        </span>
      )}
    </div>
  );
}

/**
 * Accessible inspector panel for editing the selected node's actor extension:
 * enabled/tags/state/lifecycle/behavior and strict form-based controls.
 *
 * @param props Selected node, actor config, diagnostics, host and commit callback.
 * @returns Actor inspector React subtree.
 */
export function CanvasActorInspector(
  props: CanvasActorInspectorProps,
): ReactNode {
  const {
    node,
    actor,
    allNodes,
    diagnostics,
    motionHost,
    readOnly,
    labels,
    onCommitActor,
  } = props;
  const rawActor = actor as unknown as Record<string, unknown> | undefined;
  const [error, setError] = useState<string | null>(null);
  const [tagsDraft, setTagsDraft] = useState((actor?.tags ?? []).join(", "));
  const [stateDraft, setStateDraft] = useState(formatJson(actor?.state ?? {}));
  const [spawnDraft, setSpawnDraft] = useState(
    actor?.lifecycle?.spawnAtMs !== undefined
      ? String(actor.lifecycle.spawnAtMs)
      : "",
  );
  const [despawnDraft, setDespawnDraft] = useState(
    actor?.lifecycle?.despawnAtMs !== undefined
      ? String(actor.lifecycle.despawnAtMs)
      : "",
  );
  const [programDraft, setProgramDraft] = useState(
    actor?.behavior?.engine === "dsl" ? actor.behavior.program : "",
  );
  const [seedDraft, setSeedDraft] = useState(readBehaviorSeed(actor?.behavior));
  const [pluginConfigDraft, setPluginConfigDraft] = useState(
    actor?.behavior?.engine === "plugin"
      ? formatJson(actor.behavior.config ?? {})
      : "{}",
  );
  const [behaviorDiagnostics, setBehaviorDiagnostics] = useState<
    readonly CanvasBehaviorDiagnostic[]
  >([]);

  useEffect(() => {
    setTagsDraft((actor?.tags ?? []).join(", "));
    setStateDraft(formatJson(actor?.state ?? {}));
    setSpawnDraft(
      actor?.lifecycle?.spawnAtMs !== undefined
        ? String(actor.lifecycle.spawnAtMs)
        : "",
    );
    setDespawnDraft(
      actor?.lifecycle?.despawnAtMs !== undefined
        ? String(actor.lifecycle.despawnAtMs)
        : "",
    );
    setProgramDraft(
      actor?.behavior?.engine === "dsl" ? actor.behavior.program : "",
    );
    setSeedDraft(readBehaviorSeed(actor?.behavior));
    setPluginConfigDraft(
      actor?.behavior?.engine === "plugin"
        ? formatJson(actor.behavior.config ?? {})
        : "{}",
    );
    setBehaviorDiagnostics([]);
    setError(null);
  }, [actor, node.id]);

  const commit = (next: CanvasActorConfig | null): boolean => {
    if (readOnly) {
      return false;
    }
    const result = onCommitActor(node.id, next);
    if (!result.ok) {
      setError(result.error ?? labels.canvasActorActorInvalid);
      return false;
    }
    setError(null);
    return true;
  };

  const patchActor = (
    patch: Record<string, unknown>,
    remove?: string,
  ): boolean => {
    const base: Record<string, unknown> = actor
      ? { ...(rawActor ?? {}) }
      : { schemaVersion: 1 };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) {
        delete base[key];
      } else {
        base[key] = value;
      }
    }
    if (remove !== undefined) {
      delete base[remove];
    }
    return commit(base as unknown as CanvasActorConfig);
  };

  const patchActorResult = (
    patch: Record<string, unknown>,
    remove?: string,
  ): CanvasActorCommitResult => {
    const base: Record<string, unknown> = actor
      ? { ...(rawActor ?? {}) }
      : { schemaVersion: 1 };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) {
        delete base[key];
      } else {
        base[key] = value;
      }
    }
    if (remove !== undefined) {
      delete base[remove];
    }
    if (readOnly) {
      return { ok: false, error: labels.canvasActorActorInvalid };
    }
    const result = onCommitActor(node.id, base as unknown as CanvasActorConfig);
    if (!result.ok) {
      const message = result.error ?? labels.canvasActorActorInvalid;
      setError(message);
      return { ok: false, error: message };
    }
    setError(null);
    return { ok: true };
  };

  const checkProgram = (raw: string): boolean => {
    const parsed = parseCanvasBehaviorProgram(raw);
    setBehaviorDiagnostics(parsed.diagnostics);
    if (!parsed.ok) {
      setError(labels.canvasActorBehaviorInvalid);
      return false;
    }
    return true;
  };

  if (actor === undefined) {
    return (
      <section
        data-testid="kveria-canvas-actor-inspector"
        aria-label={labels.canvasActorInspectorLabel}
        className="flex flex-col gap-1 border-b px-2 py-1.5 text-[11px]"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <span className="font-semibold" style={{ color: "var(--text-muted)" }}>
          {labels.canvasActorInspectorLabel}
        </span>
        <div className="flex items-center gap-1.5">
          <span style={{ color: "var(--text-muted)" }}>
            {node.id} · {node.type}
          </span>
          <button
            type="button"
            data-testid="kveria-canvas-actor-add-config"
            disabled={readOnly}
            onClick={() =>
              commit({
                schemaVersion: 1,
                enabled: true,
              })
            }
            className="kveria-btn kveria-btn-primary px-2 py-0.5 text-[10px] font-semibold"
          >
            {labels.canvasActorAddConfig}
          </button>
        </div>
        {error !== null && (
          <span
            role="alert"
            data-testid="kveria-canvas-actor-error"
            className="text-[10px]"
            style={{ color: "var(--status-danger)" }}
          >
            {error}
          </span>
        )}
      </section>
    );
  }

  const behavior = actor.behavior;
  const behaviorEngine = behavior === undefined ? "none" : behavior.engine;
  const descriptors = listCanvasPluginMotionNodes(motionHost).filter(
    (descriptor) => pluginMotionDescriptorAllowsMode(descriptor, "behavior"),
  );
  const selectedPluginDescriptor =
    behavior?.engine === "plugin"
      ? descriptors.find(
          (descriptor) =>
            descriptor.pluginId === behavior.pluginId &&
            descriptor.type === behavior.nodeType &&
            descriptor.typeVersion === behavior.typeVersion,
        )
      : undefined;
  const pluginConfigObject: Record<string, unknown> =
    behavior?.engine === "plugin" && isPlainObject(behavior.config)
      ? (behavior.config as Record<string, unknown>)
      : {};
  const inputClass =
    "min-h-6 rounded border px-1 py-0.5 text-[11px] disabled:opacity-60";
  const inputStyle = {
    backgroundColor: "var(--surface-canvas)",
    borderColor: "var(--border-subtle)",
    color: "var(--text-primary)",
  } as const;
  const keepKeys = (
    event: ReactKeyboardEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >,
  ): void => {
    if (event.key === "Enter") {
      event.currentTarget.blur();
    }
    if (event.key !== "Escape") {
      event.stopPropagation();
    }
  };

  const commitTags = (): void => {
    const tags = tagsDraft
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    patchActor({ tags });
  };
  const commitState = (): void => {
    const parsed = parseJsonObject(stateDraft);
    if (!parsed.ok) {
      setError(labels.canvasActorStateInvalid);
      return;
    }
    patchActor({ state: parsed.value });
  };
  const commitLifecycle = (): void => {
    const spawn = parseOptionalNumber(spawnDraft);
    const despawn = parseOptionalNumber(despawnDraft);
    if (spawn === null || despawn === null) {
      setError(labels.canvasActorActorInvalid);
      return;
    }
    if (spawn === undefined && despawn === undefined) {
      patchActor({}, "lifecycle");
      return;
    }
    patchActor({
      lifecycle: {
        ...(spawn !== undefined ? { spawnAtMs: spawn } : {}),
        ...(despawn !== undefined ? { despawnAtMs: despawn } : {}),
      },
    });
  };
  const commitSeed = (nextBehavior: CanvasActorBehavior): boolean => {
    const parsed = Number(seedDraft);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0) {
      setError(labels.canvasActorPluginFieldInvalid);
      return false;
    }
    const withSeed = { ...nextBehavior, seed: parsed };
    return patchActor({ behavior: withSeed });
  };
  const commitProgram = (): void => {
    if (behavior?.engine !== "dsl") {
      return;
    }
    if (!checkProgram(programDraft)) {
      return;
    }
    const parsed = Number(seedDraft);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0) {
      setError(labels.canvasActorPluginFieldInvalid);
      return;
    }
    const next: CanvasActorDslBehavior = {
      ...behavior,
      engine: "dsl",
      language: CANVAS_BEHAVIOR_DSL_LANGUAGE,
      program: programDraft,
      seed: parsed,
    };
    patchActor({ behavior: next });
  };
  const commitPluginConfig = (): boolean => {
    if (behavior?.engine !== "plugin") {
      return false;
    }
    const parsed = parseJsonObject(pluginConfigDraft);
    if (!parsed.ok) {
      setError(labels.canvasActorPluginJsonInvalid);
      return false;
    }
    const next: CanvasActorPluginBehavior = {
      ...behavior,
      engine: "plugin",
      pluginId: behavior.pluginId,
      nodeType: behavior.nodeType,
      typeVersion: behavior.typeVersion,
      config: parsed.value,
    };
    return commitSeed(next);
  };
  const rebuildBehavior = (engine: "dsl" | "plugin"): void => {
    if (engine === "dsl") {
      const existing = behavior?.engine === "dsl" ? behavior : undefined;
      const next: CanvasActorDslBehavior = {
        engine: "dsl",
        language: CANVAS_BEHAVIOR_DSL_LANGUAGE,
        program: existing?.program ?? "",
        ...(existing?.seed !== undefined ? { seed: existing.seed } : {}),
      };
      setBehaviorDiagnostics([]);
      patchActor({ behavior: next });
      return;
    }
    const existing = behavior?.engine === "plugin" ? behavior : undefined;
    const descriptor =
      descriptors.find(
        (item) =>
          existing !== undefined &&
          item.pluginId === existing.pluginId &&
          item.type === existing.nodeType &&
          item.typeVersion === existing.typeVersion,
      ) ?? descriptors[0];
    if (descriptor === undefined) {
      setError(labels.canvasActorPluginUnavailable);
      return;
    }
    const next: CanvasActorPluginBehavior = {
      engine: "plugin",
      pluginId: descriptor.pluginId,
      nodeType: descriptor.type,
      typeVersion: descriptor.typeVersion,
      config: {
        ...((descriptor.defaultConfig as Record<string, CanvasJsonValue>) ??
          {}),
      },
      ...(existing?.seed !== undefined ? { seed: existing.seed } : {}),
    };
    patchActor({ behavior: next });
  };

  const updateControls = (
    nextControls: readonly CanvasActorControl[],
  ): boolean => patchActor({ controls: nextControls });
  const controls = actor.controls ?? [];

  return (
    <section
      data-testid="kveria-canvas-actor-inspector"
      aria-label={labels.canvasActorInspectorLabel}
      className="flex flex-col gap-1.5 border-b px-2 py-1.5 text-[11px]"
      style={{
        backgroundColor: "var(--surface-panel)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold" style={{ color: "var(--text-muted)" }}>
          {labels.canvasActorInspectorLabel}
        </span>
        <span data-testid="kveria-canvas-actor-node-id">{node.id}</span>
        <label className="inline-flex items-center gap-1">
          <input
            type="checkbox"
            data-testid="kveria-canvas-actor-enabled"
            aria-label={labels.canvasActorEnabledLabel}
            checked={actor.enabled !== false}
            disabled={readOnly}
            onChange={(event) => patchActor({ enabled: event.target.checked })}
            className="nodrag nowheel nopan"
          />
          <span>{labels.canvasActorEnabledLabel}</span>
        </label>
        <button
          type="button"
          data-testid="kveria-canvas-actor-remove-config"
          disabled={readOnly}
          onClick={() => commit(null)}
          className="kveria-btn px-2 py-0.5 text-[10px]"
        >
          {labels.canvasActorRemoveConfig}
        </button>
      </div>
      <div className="flex flex-wrap items-start gap-1.5">
        <label className="flex min-w-48 flex-1 flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorTagsLabel}
          </span>
          <input
            type="text"
            data-testid="kveria-canvas-actor-tags"
            aria-label={labels.canvasActorTagsLabel}
            placeholder={labels.canvasActorTagsPlaceholder}
            value={tagsDraft}
            disabled={readOnly}
            onChange={(event) => setTagsDraft(event.target.value)}
            onBlur={commitTags}
            onKeyDown={keepKeys}
            className={`${inputClass} nodrag nowheel nopan`}
            style={inputStyle}
          />
        </label>
        <label className="flex min-w-48 flex-1 flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorInitialStateLabel}
          </span>
          <textarea
            data-testid="kveria-canvas-actor-initial-state"
            aria-label={labels.canvasActorInitialStateLabel}
            value={stateDraft}
            rows={2}
            spellCheck={false}
            disabled={readOnly}
            onChange={(event) => setStateDraft(event.target.value)}
            onBlur={commitState}
            onKeyDown={(event) => {
              if (event.key !== "Escape") {
                event.stopPropagation();
              }
            }}
            className={`${inputClass} nodrag nowheel nopan w-full font-mono`}
            style={inputStyle}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-1.5">
        <span style={{ color: "var(--text-muted)" }}>
          {labels.canvasActorLifecycleLabel}
        </span>
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorSpawnAtLabel}
          </span>
          <input
            type="number"
            data-testid="kveria-canvas-actor-spawn-at"
            aria-label={labels.canvasActorSpawnAtLabel}
            value={spawnDraft}
            disabled={readOnly}
            onChange={(event) => setSpawnDraft(event.target.value)}
            onBlur={commitLifecycle}
            onKeyDown={keepKeys}
            className={`${inputClass} nodrag nowheel nopan w-24`}
            style={inputStyle}
          />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorDespawnAtLabel}
          </span>
          <input
            type="number"
            data-testid="kveria-canvas-actor-despawn-at"
            aria-label={labels.canvasActorDespawnAtLabel}
            value={despawnDraft}
            disabled={readOnly}
            onChange={(event) => setDespawnDraft(event.target.value)}
            onBlur={commitLifecycle}
            onKeyDown={keepKeys}
            className={`${inputClass} nodrag nowheel nopan w-24`}
            style={inputStyle}
          />
        </label>
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="inline-flex items-center gap-1">
            <span style={{ color: "var(--text-muted)" }}>
              {labels.canvasActorBehaviorLabel}
            </span>
            <select
              data-testid="kveria-canvas-actor-behavior-engine"
              aria-label={labels.canvasActorBehaviorLabel}
              value={behaviorEngine}
              disabled={readOnly}
              onChange={(event) => {
                const next = event.target.value;
                if (next === "none") {
                  setBehaviorDiagnostics([]);
                  patchActor({}, "behavior");
                } else if (next === "dsl" || next === "plugin") {
                  rebuildBehavior(next);
                }
              }}
              className={`${inputClass} nodrag nowheel nopan`}
              style={inputStyle}
            >
              <option value="none">{labels.canvasActorBehaviorNone}</option>
              <option value="dsl">{labels.canvasActorBehaviorDsl}</option>
              <option value="plugin">{labels.canvasActorBehaviorPlugin}</option>
            </select>
          </label>
          {behavior !== undefined && (
            <label className="inline-flex items-center gap-1">
              <span style={{ color: "var(--text-muted)" }}>
                {labels.canvasActorSeedLabel}
              </span>
              <input
                type="number"
                min={0}
                step={1}
                data-testid="kveria-canvas-actor-seed"
                aria-label={labels.canvasActorSeedLabel}
                value={seedDraft}
                disabled={readOnly}
                onChange={(event) => setSeedDraft(event.target.value)}
                onBlur={() => {
                  if (behavior.engine === "dsl") {
                    commitProgram();
                  } else {
                    commitSeed(behavior);
                  }
                }}
                onKeyDown={keepKeys}
                className={`${inputClass} nodrag nowheel nopan w-20`}
                style={inputStyle}
              />
            </label>
          )}
        </div>
        {behavior?.engine === "dsl" && (
          <div className="flex flex-col gap-0.5">
            <span style={{ color: "var(--text-muted)" }}>
              {labels.canvasActorBehaviorProgramLabel}
            </span>
            <textarea
              data-testid="kveria-canvas-actor-behavior-program"
              aria-label={labels.canvasActorBehaviorProgramLabel}
              value={programDraft}
              rows={3}
              spellCheck={false}
              disabled={readOnly}
              onChange={(event) => setProgramDraft(event.target.value)}
              onBlur={commitProgram}
              onKeyDown={(event) => {
                if (event.key !== "Escape") {
                  event.stopPropagation();
                }
              }}
              className={`${inputClass} nodrag nowheel nopan min-h-12 w-full resize-y p-1 font-mono`}
              style={inputStyle}
            />
            {behaviorDiagnostics.length > 0 && (
              <div
                data-testid="kveria-canvas-actor-behavior-diagnostics"
                role="alert"
                className="text-[10px]"
                style={{ color: "var(--status-danger)" }}
              >
                {behaviorDiagnostics
                  .map(
                    (item) =>
                      `${item.code}: ${item.message}${item.line > 0 ? ` (${item.line}:${item.column})` : ""}`,
                  )
                  .join(" | ")}
              </div>
            )}
          </div>
        )}
        {behavior?.engine === "plugin" && (
          <div className="flex flex-col gap-1">
            <label className="flex flex-wrap items-center gap-1">
              <span style={{ color: "var(--text-muted)" }}>
                {labels.canvasActorPluginDescriptorLabel}
              </span>
              <select
                data-testid="kveria-canvas-actor-plugin-descriptor"
                aria-label={labels.canvasActorPluginDescriptorLabel}
                value={
                  selectedPluginDescriptor !== undefined
                    ? descriptorKey(selectedPluginDescriptor)
                    : ""
                }
                disabled={readOnly}
                onChange={(event) => {
                  const descriptor = descriptors.find(
                    (item) => descriptorKey(item) === event.target.value,
                  );
                  if (descriptor === undefined) {
                    return;
                  }
                  const next: CanvasActorPluginBehavior = {
                    engine: "plugin",
                    pluginId: descriptor.pluginId,
                    nodeType: descriptor.type,
                    typeVersion: descriptor.typeVersion,
                    config: {
                      ...((descriptor.defaultConfig as Record<
                        string,
                        CanvasJsonValue
                      >) ?? {}),
                    },
                    ...(behavior.seed !== undefined
                      ? { seed: behavior.seed }
                      : {}),
                  };
                  patchActor({ behavior: next });
                }}
                className={`${inputClass} nodrag nowheel nopan`}
                style={inputStyle}
              >
                {selectedPluginDescriptor === undefined && (
                  <option value="">
                    {behavior.pluginId}/{behavior.nodeType}@
                    {behavior.typeVersion}
                  </option>
                )}
                {descriptors.map((descriptor) => (
                  <option
                    key={descriptorKey(descriptor)}
                    value={descriptorKey(descriptor)}
                  >
                    {descriptor.label} ({descriptor.pluginId}/{descriptor.type}@
                    {descriptor.typeVersion})
                  </option>
                ))}
              </select>
            </label>
            {selectedPluginDescriptor === undefined ? (
              <span
                data-testid="kveria-canvas-actor-plugin-status"
                role="status"
                className="text-[10px]"
                style={{ color: "var(--status-warning)" }}
              >
                {motionHost === undefined
                  ? labels.canvasActorPluginUnavailable
                  : labels.canvasActorPluginNotFound}
              </span>
            ) : (
              <span
                data-testid="kveria-canvas-actor-plugin-status"
                role="status"
                className="text-[10px]"
                style={{ color: "var(--text-muted)" }}
              >
                {selectedPluginDescriptor.label}
                {selectedPluginDescriptor.description !== undefined
                  ? ` — ${selectedPluginDescriptor.description}`
                  : ""}
              </span>
            )}
            {selectedPluginDescriptor !== undefined && (
              <div
                data-testid="kveria-canvas-actor-plugin-fields"
                className="flex flex-wrap items-end gap-1.5"
              >
                {selectedPluginDescriptor.configSchema.fields.length === 0 ? (
                  <span style={{ color: "var(--text-muted)" }}>
                    {labels.canvasActorPluginSchemaEmpty}
                  </span>
                ) : (
                  selectedPluginDescriptor.configSchema.fields.map((field) => {
                    const currentValue =
                      field.key in pluginConfigObject
                        ? pluginConfigObject[field.key]
                        : field.defaultValue;
                    const commitField = (nextValue: unknown): void => {
                      const next: CanvasActorPluginBehavior = {
                        ...behavior,
                        config: {
                          ...(pluginConfigObject as Record<
                            string,
                            CanvasJsonValue
                          >),
                          [field.key]: nextValue as CanvasJsonValue,
                        },
                      };
                      patchActor({ behavior: next });
                    };
                    if (field.kind === "boolean") {
                      return (
                        <label
                          key={field.key}
                          className="inline-flex items-center gap-1 text-[10px]"
                        >
                          <input
                            type="checkbox"
                            data-testid={`kveria-canvas-actor-plugin-field-${field.key}`}
                            aria-label={field.label}
                            checked={currentValue === true}
                            disabled={readOnly}
                            onChange={(event) =>
                              commitField(event.target.checked)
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
                          className="flex flex-col gap-0.5 text-[10px]"
                        >
                          <span>{field.label}</span>
                          <select
                            data-testid={`kveria-canvas-actor-plugin-field-${field.key}`}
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
                              commitField(event.target.value)
                            }
                            className={`${inputClass} nodrag nowheel nopan`}
                            style={inputStyle}
                          >
                            {(field.options ?? []).map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      );
                    }
                    if (field.kind === "number" || field.kind === "integer") {
                      return (
                        <label
                          key={field.key}
                          className="flex flex-col gap-0.5 text-[10px]"
                        >
                          <span>{field.label}</span>
                          <input
                            type="number"
                            data-testid={`kveria-canvas-actor-plugin-field-${field.key}`}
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
                              const parsed = Number(event.currentTarget.value);
                              if (
                                event.currentTarget.value.trim().length === 0 ||
                                !Number.isFinite(parsed) ||
                                (field.kind === "integer" &&
                                  !Number.isInteger(parsed)) ||
                                (field.min !== undefined &&
                                  parsed < field.min) ||
                                (field.max !== undefined && parsed > field.max)
                              ) {
                                setError(labels.canvasActorPluginFieldInvalid);
                                return;
                              }
                              commitField(parsed);
                            }}
                            onKeyDown={keepKeys}
                            className={`${inputClass} nodrag nowheel nopan w-24`}
                            style={inputStyle}
                          />
                        </label>
                      );
                    }
                    if (field.kind === "json" || field.kind === "text") {
                      return (
                        <label
                          key={field.key}
                          className="flex flex-col gap-0.5 text-[10px]"
                        >
                          <span>{field.label}</span>
                          <textarea
                            data-testid={`kveria-canvas-actor-plugin-field-${field.key}`}
                            aria-label={field.label}
                            defaultValue={
                              field.kind === "json"
                                ? formatJson(currentValue ?? null)
                                : typeof currentValue === "string"
                                  ? currentValue
                                  : currentValue !== undefined
                                    ? String(currentValue)
                                    : ""
                            }
                            rows={2}
                            spellCheck={false}
                            disabled={readOnly}
                            onBlur={(event) => {
                              const raw = event.currentTarget.value;
                              if (field.kind === "text") {
                                commitField(raw);
                                return;
                              }
                              try {
                                commitField(JSON.parse(raw) as unknown);
                              } catch {
                                setError(labels.canvasActorPluginJsonInvalid);
                              }
                            }}
                            onKeyDown={(event) => {
                              if (event.key !== "Escape") {
                                event.stopPropagation();
                              }
                            }}
                            className={`${inputClass} nodrag nowheel nopan min-w-48 font-mono`}
                            style={inputStyle}
                          />
                        </label>
                      );
                    }
                    return (
                      <label
                        key={field.key}
                        className="flex flex-col gap-0.5 text-[10px]"
                      >
                        <span>{field.label}</span>
                        <input
                          type="text"
                          data-testid={`kveria-canvas-actor-plugin-field-${field.key}`}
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
                            commitField(event.currentTarget.value)
                          }
                          onKeyDown={keepKeys}
                          className={`${inputClass} nodrag nowheel nopan`}
                          style={inputStyle}
                        />
                      </label>
                    );
                  })
                )}
              </div>
            )}
            <label className="flex flex-col gap-0.5 text-[10px]">
              <span style={{ color: "var(--text-muted)" }}>
                {labels.canvasActorPluginConfigLabel}
              </span>
              <textarea
                data-testid="kveria-canvas-actor-plugin-config"
                aria-label={labels.canvasActorPluginConfigLabel}
                value={pluginConfigDraft}
                rows={2}
                spellCheck={false}
                disabled={readOnly}
                onChange={(event) => setPluginConfigDraft(event.target.value)}
                onBlur={() => {
                  commitPluginConfig();
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") {
                    event.stopPropagation();
                  }
                }}
                className={`${inputClass} nodrag nowheel nopan min-h-10 w-full resize-y font-mono`}
                style={inputStyle}
              />
            </label>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1.5">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorControlsLabel}
          </span>
          <button
            type="button"
            data-testid="kveria-canvas-actor-control-add"
            disabled={
              readOnly ||
              controls.length >= CANVAS_ACTOR_LIMITS.maxControlsPerNode
            }
            onClick={() => {
              const existing = new Set(controls.map((item) => item.id));
              let ordinal = controls.length + 1;
              let nextId = `control-${ordinal}`;
              while (existing.has(nextId)) {
                ordinal += 1;
                nextId = `control-${ordinal}`;
              }
              updateControls([
                ...controls,
                {
                  id: nextId,
                  label: `Control ${ordinal}`,
                  kind: "button",
                  action: { type: "event.emit", name: "control.click" },
                },
              ]);
            }}
            className="kveria-btn px-2 py-0.5 text-[10px]"
          >
            {labels.canvasActorControlAdd}
          </button>
        </div>
        <div
          data-testid="kveria-canvas-actor-controls"
          className="flex flex-col gap-1"
        >
          {controls.map((control, index) => (
            <ControlEditor
              key={`${index}-${control.id}`}
              index={index}
              control={control}
              node={node}
              allNodes={allNodes}
              readOnly={readOnly}
              labels={labels}
              onUpdate={(controlIndex, nextControl) => {
                const nextControls = controls.map((item, itemIndex) =>
                  itemIndex === controlIndex ? nextControl : item,
                );
                return patchActorResult({ controls: nextControls });
              }}
              onRemove={(controlIndex) =>
                updateControls(
                  controls.filter((_, itemIndex) => itemIndex !== controlIndex),
                )
              }
            />
          ))}
        </div>
      </div>
      {error !== null && (
        <span
          role="alert"
          data-testid="kveria-canvas-actor-error"
          className="text-[10px]"
          style={{ color: "var(--status-danger)" }}
        >
          {error}
        </span>
      )}
      <div
        data-testid="kveria-canvas-actor-inspector-diagnostics"
        role="status"
        className="text-[10px]"
        style={{ color: "var(--text-muted)" }}
      >
        {diagnostics.length === 0
          ? labels.canvasActorDiagnosticsEmpty
          : diagnostics
              .map(
                (item) =>
                  `${item.code}${item.nodeId !== undefined ? ` @${item.nodeId}` : ""}: ${item.message}`,
              )
              .join(" | ")}
      </div>
    </section>
  );
}

/**
 * Bounded actor world settings and runtime state/debug panel with reset.
 *
 * @param props World config, runtime snapshot/diagnostics and commit callbacks.
 * @returns Actor world debug panel React subtree.
 */
export function CanvasActorWorldPanel(
  props: CanvasActorWorldPanelProps,
): ReactNode {
  const {
    worldConfig,
    snapshot,
    diagnostics,
    pluginErrors,
    defaultTickRate,
    readOnly,
    labels,
    onCommitWorld,
    onReset,
  } = props;
  const rawWorld = worldConfig as unknown as
    Record<string, unknown> | undefined;
  const defaultTickRateValue = worldConfig?.tickRate ?? defaultTickRate;
  const [tickRateDraft, setTickRateDraft] = useState(
    String(defaultTickRateValue),
  );
  const [variablesDraft, setVariablesDraft] = useState(
    formatJson(worldConfig?.variables ?? {}),
  );
  const [maxActionsDraft, setMaxActionsDraft] = useState(
    worldConfig?.maxActionsPerTick !== undefined
      ? String(worldConfig.maxActionsPerTick)
      : "",
  );
  const [maxEventsDraft, setMaxEventsDraft] = useState(
    worldConfig?.maxEventsPerTick !== undefined
      ? String(worldConfig.maxEventsPerTick)
      : "",
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTickRateDraft(String(worldConfig?.tickRate ?? defaultTickRate));
    setVariablesDraft(formatJson(worldConfig?.variables ?? {}));
    setMaxActionsDraft(
      worldConfig?.maxActionsPerTick !== undefined
        ? String(worldConfig.maxActionsPerTick)
        : "",
    );
    setMaxEventsDraft(
      worldConfig?.maxEventsPerTick !== undefined
        ? String(worldConfig.maxEventsPerTick)
        : "",
    );
    setError(null);
  }, [worldConfig, defaultTickRate]);

  const commitWorld = (): void => {
    if (readOnly) {
      return;
    }
    const tickRate = Number(tickRateDraft);
    if (
      !Number.isInteger(tickRate) ||
      tickRate < CANVAS_ACTOR_LIMITS.minTickRate ||
      tickRate > CANVAS_ACTOR_LIMITS.maxTickRate
    ) {
      setError(labels.canvasActorWorldInvalid);
      return;
    }
    const parsedVariables = parseJsonObject(variablesDraft);
    if (!parsedVariables.ok) {
      setError(labels.canvasActorWorldVariablesInvalid);
      return;
    }
    let maxActionsPerTick: number | undefined;
    if (maxActionsDraft.trim().length > 0) {
      const parsed = Number(maxActionsDraft);
      if (
        !Number.isInteger(parsed) ||
        parsed < 1 ||
        parsed > CANVAS_ACTOR_LIMITS.maxActionsPerTick
      ) {
        setError(labels.canvasActorWorldInvalid);
        return;
      }
      maxActionsPerTick = parsed;
    }
    let maxEventsPerTick: number | undefined;
    if (maxEventsDraft.trim().length > 0) {
      const parsed = Number(maxEventsDraft);
      if (
        !Number.isInteger(parsed) ||
        parsed < 1 ||
        parsed > CANVAS_ACTOR_LIMITS.maxEventsPerTick
      ) {
        setError(labels.canvasActorWorldInvalid);
        return;
      }
      maxEventsPerTick = parsed;
    }
    const next: Record<string, unknown> = {
      ...(rawWorld ?? {}),
      schemaVersion: 1,
      tickRate,
      variables: parsedVariables.value,
      ...(maxActionsPerTick !== undefined ? { maxActionsPerTick } : {}),
      ...(maxEventsPerTick !== undefined ? { maxEventsPerTick } : {}),
    };
    if (maxActionsPerTick === undefined) {
      delete next.maxActionsPerTick;
    }
    if (maxEventsPerTick === undefined) {
      delete next.maxEventsPerTick;
    }
    const result = onCommitWorld(next as unknown as CanvasActorWorldConfig);
    if (!result.ok) {
      setError(result.error ?? labels.canvasActorWorldInvalid);
      return;
    }
    setError(null);
  };

  const inputClass =
    "min-h-6 rounded border px-1 py-0.5 text-[11px] disabled:opacity-60";
  const inputStyle = {
    backgroundColor: "var(--surface-canvas)",
    borderColor: "var(--border-subtle)",
    color: "var(--text-primary)",
  } as const;
  const combinedDiagnostics: Array<{
    readonly code: string;
    readonly message: string;
    readonly nodeId?: string;
  }> = [
    ...diagnostics.map((item) => ({
      code: item.code,
      message: item.message,
      ...(item.nodeId !== undefined ? { nodeId: item.nodeId } : {}),
    })),
    ...Object.entries(pluginErrors).map(([nodeId, message]) => ({
      code: "ACTOR_PLUGIN_BEHAVIOR_ERROR",
      message,
      nodeId,
    })),
  ];
  let statePreview = "";
  if (snapshot !== null) {
    try {
      statePreview = JSON.stringify(
        {
          tick: snapshot.tick,
          timeMs: snapshot.timeMs,
          tickRate: snapshot.tickRate,
          initialized: snapshot.initialized,
          activeActorIds: snapshot.activeActorIds,
          states: snapshot.states,
          world: snapshot.world,
          overrides: snapshot.overrides,
          pendingEvents: snapshot.pendingEvents,
          actionLogCount: snapshot.actionLogCount,
          actionLog: snapshot.actionLog.slice(-16),
          effectCount: snapshot.effectCount,
          diagnostics: snapshot.diagnostics.slice(-16),
        },
        null,
        2,
      );
      if (statePreview.length > 16384) {
        statePreview = `${statePreview.slice(0, 16384)}…`;
      }
    } catch {
      statePreview = "{}";
    }
  }

  return (
    <section
      data-testid="kveria-canvas-actor-panel"
      aria-label={labels.canvasActorPanelLabel}
      className="flex flex-col gap-1.5 border-b px-2 py-1.5 text-[11px]"
      style={{
        backgroundColor: "var(--surface-panel)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold" style={{ color: "var(--text-muted)" }}>
          {labels.canvasActorPanelLabel}
        </span>
        <span
          data-testid="kveria-canvas-actor-tick"
          data-tick={String(snapshot?.tick ?? -1)}
          data-time-ms={String(snapshot?.timeMs ?? 0)}
          data-tick-rate={String(snapshot?.tickRate ?? defaultTickRateValue)}
          data-active-actors={String(snapshot?.activeActorIds.length ?? 0)}
          className="tabular-nums"
          style={{ color: "var(--text-muted)" }}
        >
          {`tick ${snapshot?.tick ?? -1} · ${Math.round(snapshot?.timeMs ?? 0)}ms`}
        </span>
        <button
          type="button"
          data-testid="kveria-canvas-actor-reset"
          onClick={onReset}
          className="kveria-btn px-2 py-0.5 text-[10px]"
        >
          {labels.canvasActorReset}
        </button>
      </div>
      <div className="flex flex-wrap items-end gap-1.5">
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorTickRateLabel}
          </span>
          <input
            type="number"
            min={CANVAS_ACTOR_LIMITS.minTickRate}
            max={CANVAS_ACTOR_LIMITS.maxTickRate}
            step={1}
            data-testid="kveria-canvas-actor-tick-rate"
            aria-label={labels.canvasActorTickRateLabel}
            value={tickRateDraft}
            disabled={readOnly}
            onChange={(event) => setTickRateDraft(event.target.value)}
            onBlur={commitWorld}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.currentTarget.blur();
              }
              if (event.key !== "Escape") {
                event.stopPropagation();
              }
            }}
            className={`${inputClass} nodrag nowheel nopan w-16`}
            style={inputStyle}
          />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorMaxActionsLabel}
          </span>
          <input
            type="number"
            min={1}
            max={CANVAS_ACTOR_LIMITS.maxActionsPerTick}
            step={1}
            data-testid="kveria-canvas-actor-max-actions"
            aria-label={labels.canvasActorMaxActionsLabel}
            value={maxActionsDraft}
            disabled={readOnly}
            onChange={(event) => setMaxActionsDraft(event.target.value)}
            onBlur={commitWorld}
            onKeyDown={(event) => {
              if (event.key !== "Escape") {
                event.stopPropagation();
              }
            }}
            className={`${inputClass} nodrag nowheel nopan w-16`}
            style={inputStyle}
          />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorMaxEventsLabel}
          </span>
          <input
            type="number"
            min={1}
            max={CANVAS_ACTOR_LIMITS.maxEventsPerTick}
            step={1}
            data-testid="kveria-canvas-actor-max-events"
            aria-label={labels.canvasActorMaxEventsLabel}
            value={maxEventsDraft}
            disabled={readOnly}
            onChange={(event) => setMaxEventsDraft(event.target.value)}
            onBlur={commitWorld}
            onKeyDown={(event) => {
              if (event.key !== "Escape") {
                event.stopPropagation();
              }
            }}
            className={`${inputClass} nodrag nowheel nopan w-16`}
            style={inputStyle}
          />
        </label>
        <label className="flex min-w-56 flex-1 flex-col gap-0.5 text-[10px]">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorWorldVariablesLabel}
          </span>
          <textarea
            data-testid="kveria-canvas-actor-world-variables"
            aria-label={labels.canvasActorWorldVariablesLabel}
            value={variablesDraft}
            rows={2}
            spellCheck={false}
            disabled={readOnly}
            onChange={(event) => setVariablesDraft(event.target.value)}
            onBlur={commitWorld}
            onKeyDown={(event) => {
              if (event.key !== "Escape") {
                event.stopPropagation();
              }
            }}
            className={`${inputClass} nodrag nowheel nopan w-full font-mono`}
            style={inputStyle}
          />
        </label>
      </div>
      {error !== null && (
        <span
          role="alert"
          data-testid="kveria-canvas-actor-world-error"
          className="text-[10px]"
          style={{ color: "var(--status-danger)" }}
        >
          {error}
        </span>
      )}
      <div className="flex flex-wrap items-start gap-2">
        <div className="flex min-w-56 flex-1 flex-col gap-0.5">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorStateLabel}
          </span>
          <pre
            data-testid="kveria-canvas-actor-state"
            aria-label={labels.canvasActorStateLabel}
            className="m-0 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded border p-1 font-mono text-[10px]"
            style={{
              backgroundColor: "var(--surface-canvas)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            {statePreview}
          </pre>
        </div>
        <div className="flex min-w-56 flex-1 flex-col gap-0.5">
          <span style={{ color: "var(--text-muted)" }}>
            {labels.canvasActorDiagnosticsLabel}
          </span>
          <div
            data-testid="kveria-canvas-actor-diagnostics"
            role="status"
            className="max-h-32 overflow-auto rounded border p-1 text-[10px]"
            style={{
              backgroundColor: "var(--surface-canvas)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-muted)",
            }}
          >
            {combinedDiagnostics.length === 0
              ? labels.canvasActorDiagnosticsEmpty
              : combinedDiagnostics.map((item, index) => (
                  <div
                    key={`diag-${index}`}
                    data-testid={`kveria-canvas-actor-diagnostic-${index}`}
                    data-diagnostic-code={item.code}
                    style={{ color: "var(--status-warning)" }}
                  >
                    {`${item.code}${item.nodeId !== undefined ? ` @${item.nodeId}` : ""}: ${item.message}`}
                  </div>
                ))}
          </div>
        </div>
      </div>
    </section>
  );
}
