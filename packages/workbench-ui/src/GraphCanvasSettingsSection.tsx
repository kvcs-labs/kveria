import { useEffect, useId, useState, type ReactNode } from "react";
import {
  getGraphPhysicsPreset,
  GRAPH_CONFIG_BOUNDS,
  GRAPH_EDGE_DASH_STYLES,
  INK_BRUSH_KINDS,
  isValidGraphConfigColor,
  type CanvasSurfaceConfig,
  type CanvasSurfaceConfigPatch,
  type GraphBackgroundConfigPatch,
  type GraphBackgroundPattern,
  type GraphCanvasConfigPatch,
  type GraphClusterStyleConfigPatch,
  type GraphConfigColor,
  type GraphConfigNumberBound,
  type GraphEdgeDashStyle,
  type GraphEdgeStyleConfigPatch,
  type GraphLabelStyleConfigPatch,
  type GraphMotionPolicy,
  type GraphNodeStyleConfigPatch,
  type GraphPhysicsConfigPatch,
  type GraphPhysicsPresetId,
  type GraphStyleRole,
  type InkBrushKind,
  type LocaleId,
  type ResolvedGraphCanvasConfig,
} from "@kveria/core";
import { getWorkbenchTranslations } from "@kveria/workbench-state";

/** Props accepted by {@link GraphCanvasSettingsSection}. */
export interface GraphCanvasSettingsSectionProps {
  /** Active UI locale. */
  readonly locale: LocaleId;
  /** Effective resolved Graph configuration. */
  readonly graphConfig: ResolvedGraphCanvasConfig;
  /** Effective resolved Canvas/Ink configuration. */
  readonly canvasConfig: CanvasSurfaceConfig;
  /** Commits a sparse Graph configuration patch. */
  readonly onUpdateGraphConfig: (patch: GraphCanvasConfigPatch) => void;
  /** Resets Graph overrides to built-in/plugin defaults. */
  readonly onResetGraphConfig: () => void;
  /** Commits a sparse Canvas/Ink configuration patch. */
  readonly onUpdateCanvasConfig: (patch: CanvasSurfaceConfigPatch) => void;
  /** Resets Canvas/Ink overrides to built-in defaults. */
  readonly onResetCanvasConfig: () => void;
}

const TOKEN_CSS_VARIABLES: Readonly<Record<string, string>> = {
  background: "var(--surface-canvas)",
  surface: "var(--surface-panel)",
  surfaceElevated: "var(--surface-elevated)",
  surfaceOverlay: "var(--md-surface-container-high)",
  text: "var(--text-primary)",
  textMuted: "var(--text-muted)",
  accent: "var(--accent-primary)",
  onAccent: "var(--md-on-primary)",
  border: "var(--border-subtle)",
  statusSuccess: "var(--status-success)",
  statusWarning: "var(--status-warning)",
  statusDanger: "var(--status-danger)",
  selection: "var(--canvas-selection)",
  focusRing: "var(--canvas-focus-ring)",
  gridLine: "var(--canvas-grid-line)",
  gridMajorLine: "var(--canvas-grid-major-line)",
  particle: "var(--canvas-particle)",
  particleHighlight: "var(--canvas-particle-highlight)",
};

/**
 * Converts a validated configuration color into a safe CSS color value for
 * swatch previews without introducing arbitrary CSS expressions.
 *
 * @param value Safe `token:<role>` or allowlisted color literal.
 * @returns Safe CSS color string.
 */
export function graphConfigColorToCssPreview(value: GraphConfigColor): string {
  if (value.startsWith("token:")) {
    const role = value.slice("token:".length);
    return TOKEN_CSS_VARIABLES[role] ?? "var(--accent-primary)";
  }
  return value;
}

function formatNumberValue(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : String(Number(value.toFixed(4)));
}

interface BoundedNumberFieldProps {
  readonly label: string;
  readonly value: number;
  readonly bound: GraphConfigNumberBound;
  readonly testId: string;
  readonly locale: LocaleId;
  readonly onCommit: (value: number) => void;
}

function BoundedNumberField({
  label,
  value,
  bound,
  testId,
  locale,
  onCommit,
}: BoundedNumberFieldProps): ReactNode {
  const t = getWorkbenchTranslations(locale);
  const inputId = useId();
  const [draft, setDraft] = useState(formatNumberValue(value));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDraft(formatNumberValue(value));
    setError(null);
  }, [value]);
  const rangeLabel = t.settingsGraphValueRange
    .replace("{min}", String(bound.min))
    .replace("{max}", String(bound.max));
  const invalidMessage = t.settingsGraphValueInvalid
    .replace("{min}", String(bound.min))
    .replace("{max}", String(bound.max));
  const commitNumeric = (raw: string): void => {
    setDraft(raw);
    const parsed = Number(raw.trim());
    if (
      raw.trim().length === 0 ||
      !Number.isFinite(parsed) ||
      parsed < bound.min ||
      parsed > bound.max
    ) {
      setError(invalidMessage);
      return;
    }
    if (bound.integer === true && !Number.isInteger(parsed)) {
      setError(invalidMessage);
      return;
    }
    setError(null);
    onCommit(parsed);
  };
  return (
    <div className="space-y-1">
      <label htmlFor={inputId} className="block font-medium">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          type="range"
          min={bound.min}
          max={bound.max}
          step={bound.step}
          value={value}
          aria-label={`${label} slider`}
          data-testid={`${testId}-range`}
          onChange={(event) => {
            const parsed = Number(event.target.value);
            setError(null);
            setDraft(formatNumberValue(parsed));
            onCommit(parsed);
          }}
          className="min-w-0 flex-1"
        />
        <input
          id={inputId}
          type="number"
          inputMode="decimal"
          min={bound.min}
          max={bound.max}
          step={bound.step}
          value={draft}
          aria-invalid={error !== null}
          aria-describedby={`${inputId}-hint${error !== null ? ` ${inputId}-error` : ""}`}
          data-testid={testId}
          onChange={(event) => commitNumeric(event.target.value)}
          onBlur={() => {
            setDraft(formatNumberValue(value));
            setError(null);
          }}
          className="min-h-8 w-24 rounded-lg border px-2 py-1 text-xs"
          style={{
            backgroundColor: "var(--surface-canvas)",
            borderColor:
              error !== null ? "var(--status-danger)" : "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        />
      </div>
      <p
        id={`${inputId}-hint`}
        className="text-[10px]"
        style={{ color: "var(--text-muted)" }}
      >
        {rangeLabel}
      </p>
      {error !== null && (
        <p
          id={`${inputId}-error`}
          role="alert"
          data-testid={`${testId}-error`}
          className="text-[10px]"
          style={{ color: "var(--status-danger)" }}
        >
          {error}
        </p>
      )}
    </div>
  );
}

interface ColorFieldProps {
  readonly label: string;
  readonly value: GraphConfigColor;
  readonly testId: string;
  readonly locale: LocaleId;
  readonly hint?: string;
  readonly onCommit: (value: GraphConfigColor) => void;
}

function ColorField({
  label,
  value,
  testId,
  locale,
  hint,
  onCommit,
}: ColorFieldProps): ReactNode {
  const t = getWorkbenchTranslations(locale);
  const inputId = useId();
  const listId = useId();
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setDraft(value);
    setInvalid(false);
  }, [value]);
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;
  return (
    <div className="space-y-1">
      <label htmlFor={inputId} className="block font-medium">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          data-testid={`${testId}-swatch`}
          className="inline-block h-5 w-5 shrink-0 rounded-full border"
          style={{
            backgroundColor: invalid
              ? "var(--surface-elevated)"
              : graphConfigColorToCssPreview(value),
            borderColor: "var(--border-subtle)",
          }}
        />
        <input
          id={inputId}
          type="text"
          list={listId}
          value={draft}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={invalid}
          aria-describedby={`${hintId}${invalid ? ` ${errorId}` : ""}`}
          data-testid={testId}
          onChange={(event) => {
            const next = event.target.value;
            setDraft(next);
            if (isValidGraphConfigColor(next)) {
              setInvalid(false);
              onCommit(next.trim());
            } else {
              setInvalid(true);
            }
          }}
          onBlur={() => {
            setDraft(value);
            setInvalid(false);
          }}
          className="min-h-8 w-full rounded-lg border px-2.5 py-1 font-mono text-xs"
          style={{
            backgroundColor: "var(--surface-canvas)",
            borderColor: invalid
              ? "var(--status-danger)"
              : "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        />
        <datalist id={listId}>
          <option value="token:accent" />
          <option value="token:text" />
          <option value="token:textMuted" />
          <option value="token:surfaceOverlay" />
          <option value="token:border" />
          <option value="token:statusSuccess" />
          <option value="token:statusWarning" />
          <option value="token:statusDanger" />
        </datalist>
      </div>
      <p
        id={hintId}
        className="text-[10px]"
        style={{ color: "var(--text-muted)" }}
      >
        {hint ?? t.settingsGraphColorHint}
      </p>
      {invalid && (
        <p
          id={errorId}
          role="alert"
          data-testid={`${testId}-error`}
          className="text-[10px]"
          style={{ color: "var(--status-danger)" }}
        >
          {t.settingsGraphColorInvalid}
        </p>
      )}
    </div>
  );
}

interface SelectFieldProps {
  readonly label: string;
  readonly value: string;
  readonly testId: string;
  readonly options: readonly {
    readonly value: string;
    readonly label: string;
  }[];
  readonly onCommit: (value: string) => void;
}

function SelectField({
  label,
  value,
  testId,
  options,
  onCommit,
}: SelectFieldProps): ReactNode {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block font-medium">
        {label}
      </label>
      <select
        id={id}
        value={value}
        data-testid={testId}
        onChange={(event) => onCommit(event.target.value)}
        className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
        style={{
          backgroundColor: "var(--surface-canvas)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-primary)",
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

interface SwitchFieldProps {
  readonly label: string;
  readonly checked: boolean;
  readonly testId: string;
  readonly locale: LocaleId;
  readonly onToggle: (next: boolean) => void;
}

function SwitchField({
  label,
  checked,
  testId,
  locale,
  onToggle,
}: SwitchFieldProps): ReactNode {
  const t = getWorkbenchTranslations(locale);
  const labelId = useId();
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5"
      style={{
        backgroundColor: "var(--surface-panel)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <span id={labelId} className="font-medium">
        {label}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        data-testid={testId}
        onClick={() => onToggle(!checked)}
        className="min-h-7 min-w-12 rounded-full border px-3 py-1 text-xs font-semibold"
        style={{
          backgroundColor: checked
            ? "var(--accent-primary)"
            : "var(--surface-elevated)",
          borderColor: checked
            ? "var(--accent-primary)"
            : "var(--border-subtle)",
          color: checked ? "var(--md-on-primary)" : "var(--text-primary)",
        }}
      >
        {checked ? t.settingsStateOn : t.settingsStateOff}
      </button>
    </div>
  );
}

function SectionHeading({
  children,
  testId,
}: {
  readonly children: ReactNode;
  readonly testId?: string;
}): ReactNode {
  return (
    <h3
      className="border-b pb-1.5 text-xs font-semibold uppercase tracking-wide"
      style={{
        borderColor: "var(--border-subtle)",
        color: "var(--text-muted)",
      }}
      {...(testId !== undefined ? { "data-testid": testId } : {})}
    >
      {children}
    </h3>
  );
}

/**
 * Settings section for global Graph, Canvas, background and Ink configuration.
 *
 * Renders accessible bounded sliders/number inputs, allowlisted color inputs
 * with validation feedback, presets, switches and reset controls. No arbitrary
 * CSS or executable expressions are accepted.
 *
 * @param props Resolved configuration, callbacks and active locale.
 * @returns Settings section markup.
 */
export function GraphCanvasSettingsSection({
  locale,
  graphConfig,
  canvasConfig,
  onUpdateGraphConfig,
  onResetGraphConfig,
  onUpdateCanvasConfig,
  onResetCanvasConfig,
}: GraphCanvasSettingsSectionProps): ReactNode {
  const t = getWorkbenchTranslations(locale);
  const bounds = GRAPH_CONFIG_BOUNDS;
  const updateNode = (patch: GraphNodeStyleConfigPatch): void =>
    onUpdateGraphConfig({ styles: { node: patch } });
  const updateEdge = (patch: GraphEdgeStyleConfigPatch): void =>
    onUpdateGraphConfig({ styles: { edge: patch } });
  const updateLabel = (patch: GraphLabelStyleConfigPatch): void =>
    onUpdateGraphConfig({ styles: { label: patch } });
  const updateCluster = (patch: GraphClusterStyleConfigPatch): void =>
    onUpdateGraphConfig({ styles: { cluster: patch } });
  const updatePhysics = (patch: GraphPhysicsConfigPatch): void =>
    onUpdateGraphConfig({ physics: patch });
  const updateBackground = (patch: GraphBackgroundConfigPatch): void =>
    onUpdateGraphConfig({ background: patch });
  const updateRole = (role: GraphStyleRole, color: GraphConfigColor): void =>
    onUpdateGraphConfig({ styles: { roles: { [role]: color } } });
  const renderRoleColor = (
    role: GraphStyleRole,
    label: string,
    testId: string,
  ): ReactNode => (
    <ColorField
      key={role}
      locale={locale}
      label={label}
      value={graphConfig.styles.roles[role]}
      testId={testId}
      onCommit={(color) => updateRole(role, color)}
    />
  );
  const dashOptions = GRAPH_EDGE_DASH_STYLES.map((style) => ({
    value: style,
    label:
      style === "solid"
        ? t.settingsGraphDashSolid
        : style === "short_dash"
          ? t.settingsGraphDashShortDash
          : style === "dashed"
            ? t.settingsGraphDashDashed
            : style === "dotted"
              ? t.settingsGraphDashDotted
              : t.settingsGraphDashLongDash,
  }));
  const physicsPreset = graphConfig.physics.preset;
  const presetOptions: readonly {
    readonly value: string;
    readonly label: string;
  }[] = [
    { value: "balanced", label: t.settingsGraphPresetBalanced },
    { value: "compact", label: t.settingsGraphPresetCompact },
    { value: "spacious", label: t.settingsGraphPresetSpacious },
    { value: "calm", label: t.settingsGraphPresetCalm },
    { value: "custom", label: t.settingsGraphPresetCustom },
  ];
  const backgroundPatternOptions = [
    { value: "none", label: t.settingsGraphBackgroundPatternNone },
    { value: "grid", label: t.settingsGraphBackgroundPatternGrid },
    { value: "decorative", label: t.settingsGraphBackgroundPatternDecorative },
  ];
  const motionPolicyOptions = [
    { value: "system", label: t.settingsGraphMotionSystem },
    { value: "reduce", label: t.settingsGraphMotionReduce },
    { value: "full", label: t.settingsGraphMotionFull },
  ];
  const inkBrushOptions = INK_BRUSH_KINDS.map((kind) => ({
    value: kind,
    label:
      kind === "pen"
        ? t.settingsGraphInkBrushPen
        : kind === "highlighter"
          ? t.settingsGraphInkBrushHighlighter
          : t.settingsGraphInkBrushEraser,
  }));
  const inkBrushLabel = (kind: InkBrushKind): string =>
    kind === "pen"
      ? t.settingsGraphInkBrushPen
      : kind === "highlighter"
        ? t.settingsGraphInkBrushHighlighter
        : t.settingsGraphInkBrushEraser;
  const previewSummary = t.settingsGraphPreviewSummary
    .replace(
      "{preset}",
      presetOptions.find((option) => option.value === physicsPreset)?.label ??
        physicsPreset,
    )
    .replace(
      "{pattern}",
      backgroundPatternOptions.find(
        (option) => option.value === graphConfig.background.pattern,
      )?.label ?? graphConfig.background.pattern,
    )
    .replace(
      "{lodLow}",
      formatNumberValue(graphConfig.styles.label.lodLowZoom),
    );

  return (
    <section
      data-testid="kveria-settings-section-graph"
      aria-label={t.settingsGraphSection}
      className="kveria-card space-y-5 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold">{t.settingsGraphSection}</h2>
          <p
            className="max-w-3xl text-[11px]"
            style={{ color: "var(--text-muted)" }}
          >
            {t.settingsGraphIntro}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="kveria-graph-reset"
            className="kveria-btn px-2.5 py-1 text-xs font-medium"
            onClick={() => {
              onResetGraphConfig();
              onResetCanvasConfig();
            }}
          >
            {t.settingsGraphResetAll}
          </button>
        </div>
      </div>

      <div
        className="rounded-lg border p-3"
        data-testid="kveria-graph-preview"
        data-graph-preview-preset={physicsPreset}
        data-graph-preview-pattern={graphConfig.background.pattern}
        aria-label={t.settingsGraphPreviewLabel}
        role="group"
      >
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{t.settingsGraphPreviewLabel}</span>
          <span
            data-testid="kveria-graph-preview-summary"
            className="text-[10px]"
            style={{ color: "var(--text-muted)" }}
          >
            {previewSummary}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              "node.document",
              "node.evidence",
              "node.entity",
              "node.tag",
              "edge.citation",
              "edge.validation.needsReview",
              "edge.validation.invalidated",
              "cluster.fileGroup",
            ] as const
          ).map((role) => (
            <span
              key={role}
              title={role}
              data-testid={`kveria-graph-preview-${role}`}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full border text-[9px] font-semibold"
              style={{
                backgroundColor: graphConfigColorToCssPreview(
                  graphConfig.styles.roles[role],
                ),
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="kveria-graph-reset-graph"
          className="kveria-btn px-2.5 py-1 text-xs font-medium"
          onClick={() => onResetGraphConfig()}
        >
          {t.settingsGraphResetGraph}
        </button>
        <button
          type="button"
          data-testid="kveria-canvas-reset"
          className="kveria-btn px-2.5 py-1 text-xs font-medium"
          onClick={() => onResetCanvasConfig()}
        >
          {t.settingsGraphResetCanvas}
        </button>
      </div>

      <div className="space-y-3">
        <SectionHeading>{t.settingsGraphPhysicsHeading}</SectionHeading>
        <div className="max-w-xs">
          <SelectField
            label={t.settingsGraphPresetLabel}
            value={physicsPreset}
            testId="kveria-graph-physics-preset-select"
            options={presetOptions}
            onCommit={(next) => {
              if (next === "custom") {
                return;
              }
              const preset = getGraphPhysicsPreset(
                next as GraphPhysicsPresetId,
              );
              updatePhysics({ ...preset });
            }}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphPhysicsRepulsion}
            value={graphConfig.physics.repulsion}
            bound={bounds.physics.repulsion}
            testId="kveria-graph-physics-repulsion"
            onCommit={(value) =>
              updatePhysics({ preset: "custom", repulsion: value })
            }
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphPhysicsLinkDistance}
            value={graphConfig.physics.linkDistance}
            bound={bounds.physics.linkDistance}
            testId="kveria-graph-physics-link-distance"
            onCommit={(value) =>
              updatePhysics({
                preset: "custom",
                linkDistance: value,
              })
            }
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphPhysicsLinkStrength}
            value={graphConfig.physics.linkStrength}
            bound={bounds.physics.linkStrength}
            testId="kveria-graph-physics-link-strength"
            onCommit={(value) =>
              updatePhysics({ preset: "custom", linkStrength: value })
            }
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphPhysicsCenterStrength}
            value={graphConfig.physics.centerStrength}
            bound={bounds.physics.centerStrength}
            testId="kveria-graph-physics-center-strength"
            onCommit={(value) =>
              updatePhysics({ preset: "custom", centerStrength: value })
            }
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphPhysicsCollisionRadius}
            value={graphConfig.physics.collisionRadius}
            bound={bounds.physics.collisionRadius}
            testId="kveria-graph-physics-collision-radius"
            onCommit={(value) =>
              updatePhysics({ preset: "custom", collisionRadius: value })
            }
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphPhysicsCollisionStrength}
            value={graphConfig.physics.collisionStrength}
            bound={bounds.physics.collisionStrength}
            testId="kveria-graph-physics-collision-strength"
            onCommit={(value) =>
              updatePhysics({
                preset: "custom",
                collisionStrength: value,
              })
            }
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphPhysicsVelocityDecay}
            value={graphConfig.physics.velocityDecay}
            bound={bounds.physics.velocityDecay}
            testId="kveria-graph-physics-velocity-decay"
            onCommit={(value) =>
              updatePhysics({ preset: "custom", velocityDecay: value })
            }
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphPhysicsTheta}
            value={graphConfig.physics.theta}
            bound={bounds.physics.theta}
            testId="kveria-graph-physics-theta"
            onCommit={(value) =>
              updatePhysics({ preset: "custom", theta: value })
            }
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphPhysicsAlphaDecay}
            value={graphConfig.physics.alphaDecay}
            bound={bounds.physics.alphaDecay}
            testId="kveria-graph-physics-alpha-decay"
            onCommit={(value) =>
              updatePhysics({ preset: "custom", alphaDecay: value })
            }
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphPhysicsAlphaMin}
            value={graphConfig.physics.alphaMin}
            bound={bounds.physics.alphaMin}
            testId="kveria-graph-physics-alpha-min"
            onCommit={(value) =>
              updatePhysics({ preset: "custom", alphaMin: value })
            }
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphPhysicsSeed}
            value={graphConfig.physics.seed}
            bound={bounds.physics.seed}
            testId="kveria-graph-physics-seed"
            onCommit={(value) =>
              updatePhysics({ preset: "custom", seed: value })
            }
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphPhysicsMaxNodes}
            value={graphConfig.physics.maxSimulatedNodes}
            bound={bounds.physics.maxSimulatedNodes}
            testId="kveria-graph-physics-max-nodes"
            onCommit={(value) =>
              updatePhysics({
                preset: "custom",
                maxSimulatedNodes: value,
              })
            }
          />
        </div>
      </div>

      <div className="space-y-3">
        <SectionHeading>{t.settingsGraphNodeHeading}</SectionHeading>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {renderRoleColor(
            "node.document",
            t.settingsGraphColorNodeDocument,
            "kveria-graph-color-node-document",
          )}
          {renderRoleColor(
            "node.evidence",
            t.settingsGraphColorNodeEvidence,
            "kveria-graph-color-node-evidence",
          )}
          {renderRoleColor(
            "node.entity",
            t.settingsGraphColorNodeEntity,
            "kveria-graph-color-node-entity",
          )}
          {renderRoleColor(
            "node.tag",
            t.settingsGraphColorNodeTag,
            "kveria-graph-color-node-tag",
          )}
          {renderRoleColor(
            "node.selection",
            t.settingsGraphColorNodeSelection,
            "kveria-graph-color-node-selection",
          )}
          {renderRoleColor(
            "node.highlight",
            t.settingsGraphColorNodeHighlight,
            "kveria-graph-color-node-highlight",
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphNodeL0Size}
            value={graphConfig.styles.node.l0Size}
            bound={bounds.node.l0Size}
            testId="kveria-graph-node-l0-size"
            onCommit={(value) => updateNode({ l0Size: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphNodeL1Size}
            value={graphConfig.styles.node.l1Size}
            bound={bounds.node.l1Size}
            testId="kveria-graph-node-l1-size"
            onCommit={(value) => updateNode({ l1Size: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphNodeMinSize}
            value={graphConfig.styles.node.minSize}
            bound={bounds.node.minSize}
            testId="kveria-graph-node-min-size"
            onCommit={(value) => updateNode({ minSize: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphNodeMaxSize}
            value={graphConfig.styles.node.maxSize}
            bound={bounds.node.maxSize}
            testId="kveria-graph-node-max-size"
            onCommit={(value) => updateNode({ maxSize: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphNodeDegreeScale}
            value={graphConfig.styles.node.degreeScale}
            bound={bounds.node.degreeScale}
            testId="kveria-graph-node-degree-scale"
            onCommit={(value) => updateNode({ degreeScale: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphNodeOpacity}
            value={graphConfig.styles.node.opacity}
            bound={bounds.node.opacity}
            testId="kveria-graph-node-opacity"
            onCommit={(value) => updateNode({ opacity: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphNodeTintFillOpacity}
            value={graphConfig.styles.node.tintFillOpacity}
            bound={bounds.node.tintFillOpacity}
            testId="kveria-graph-node-tint-fill-opacity"
            onCommit={(value) => updateNode({ tintFillOpacity: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphNodeNeutralFillOpacity}
            value={graphConfig.styles.node.neutralFillOpacity}
            bound={bounds.node.neutralFillOpacity}
            testId="kveria-graph-node-neutral-fill-opacity"
            onCommit={(value) => updateNode({ neutralFillOpacity: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphNodeStrokeWidth}
            value={graphConfig.styles.node.strokeWidth}
            bound={bounds.node.strokeWidth}
            testId="kveria-graph-node-stroke-width"
            onCommit={(value) => updateNode({ strokeWidth: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphNodeActiveStrokeWidth}
            value={graphConfig.styles.node.activeStrokeWidth}
            bound={bounds.node.activeStrokeWidth}
            testId="kveria-graph-node-active-stroke-width"
            onCommit={(value) => updateNode({ activeStrokeWidth: value })}
          />
        </div>
      </div>

      <div className="space-y-3">
        <SectionHeading>{t.settingsGraphEdgeHeading}</SectionHeading>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {renderRoleColor(
            "edge.docLink",
            t.settingsGraphColorEdgeDocLink,
            "kveria-graph-color-edge-doc-link",
          )}
          {renderRoleColor(
            "edge.citation",
            t.settingsGraphColorEdgeCitation,
            "kveria-graph-color-edge-citation",
          )}
          {renderRoleColor(
            "edge.assertion",
            t.settingsGraphColorEdgeAssertion,
            "kveria-graph-color-edge-assertion",
          )}
          {renderRoleColor(
            "edge.identityLink",
            t.settingsGraphColorEdgeIdentityLink,
            "kveria-graph-color-edge-identity-link",
          )}
          {renderRoleColor(
            "edge.tag",
            t.settingsGraphColorEdgeTag,
            "kveria-graph-color-edge-tag",
          )}
          {renderRoleColor(
            "edge.validation.valid",
            t.settingsGraphColorEdgeValid,
            "kveria-graph-color-edge-valid",
          )}
          {renderRoleColor(
            "edge.validation.needsReview",
            t.settingsGraphColorEdgeNeedsReview,
            "kveria-graph-color-edge-needs-review",
          )}
          {renderRoleColor(
            "edge.validation.invalidated",
            t.settingsGraphColorEdgeInvalidated,
            "kveria-graph-color-edge-invalidated",
          )}
          {renderRoleColor(
            "edge.highlight",
            t.settingsGraphColorEdgeHighlight,
            "kveria-graph-color-edge-highlight",
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphEdgeWidth}
            value={graphConfig.styles.edge.width}
            bound={bounds.edge.width}
            testId="kveria-graph-edge-width"
            onCommit={(value) => updateEdge({ width: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphEdgeHighlightedWidth}
            value={graphConfig.styles.edge.highlightedWidth}
            bound={bounds.edge.highlightedWidth}
            testId="kveria-graph-edge-highlighted-width"
            onCommit={(value) => updateEdge({ highlightedWidth: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphEdgeNeedsReviewWidth}
            value={graphConfig.styles.edge.needsReviewWidth}
            bound={bounds.edge.needsReviewWidth}
            testId="kveria-graph-edge-needs-review-width"
            onCommit={(value) => updateEdge({ needsReviewWidth: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphEdgeOpacity}
            value={graphConfig.styles.edge.opacity}
            bound={bounds.edge.opacity}
            testId="kveria-graph-edge-opacity"
            onCommit={(value) => updateEdge({ opacity: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphEdgeHighlightedOpacity}
            value={graphConfig.styles.edge.highlightedOpacity}
            bound={bounds.edge.highlightedOpacity}
            testId="kveria-graph-edge-highlighted-opacity"
            onCommit={(value) => updateEdge({ highlightedOpacity: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphEdgeDimmedOpacity}
            value={graphConfig.styles.edge.dimmedOpacity}
            bound={bounds.edge.dimmedOpacity}
            testId="kveria-graph-edge-dimmed-opacity"
            onCommit={(value) => updateEdge({ dimmedOpacity: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphEdgeInvalidatedOpacity}
            value={graphConfig.styles.edge.invalidatedOpacity}
            bound={bounds.edge.invalidatedOpacity}
            testId="kveria-graph-edge-invalidated-opacity"
            onCommit={(value) => updateEdge({ invalidatedOpacity: value })}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SelectField
            label={t.settingsGraphEdgeDashDocLink}
            value={graphConfig.styles.edge.dashes.docLink}
            testId="kveria-graph-edge-dash-doc-link"
            options={dashOptions}
            onCommit={(value) =>
              updateEdge({ dashes: { docLink: value as GraphEdgeDashStyle } })
            }
          />
          <SelectField
            label={t.settingsGraphEdgeDashCitation}
            value={graphConfig.styles.edge.dashes.citation}
            testId="kveria-graph-edge-dash-citation"
            options={dashOptions}
            onCommit={(value) =>
              updateEdge({ dashes: { citation: value as GraphEdgeDashStyle } })
            }
          />
          <SelectField
            label={t.settingsGraphEdgeDashAssertion}
            value={graphConfig.styles.edge.dashes.assertion}
            testId="kveria-graph-edge-dash-assertion"
            options={dashOptions}
            onCommit={(value) =>
              updateEdge({
                dashes: { assertion: value as GraphEdgeDashStyle },
              })
            }
          />
          <SelectField
            label={t.settingsGraphEdgeDashIdentityLink}
            value={graphConfig.styles.edge.dashes.identityLink}
            testId="kveria-graph-edge-dash-identity-link"
            options={dashOptions}
            onCommit={(value) =>
              updateEdge({
                dashes: { identityLink: value as GraphEdgeDashStyle },
              })
            }
          />
          <SelectField
            label={t.settingsGraphEdgeDashTag}
            value={graphConfig.styles.edge.dashes.tag}
            testId="kveria-graph-edge-dash-tag"
            options={dashOptions}
            onCommit={(value) =>
              updateEdge({ dashes: { tag: value as GraphEdgeDashStyle } })
            }
          />
          <SelectField
            label={t.settingsGraphEdgeDashNeedsReview}
            value={graphConfig.styles.edge.dashes.needsReview}
            testId="kveria-graph-edge-dash-needs-review"
            options={dashOptions}
            onCommit={(value) =>
              updateEdge({
                dashes: { needsReview: value as GraphEdgeDashStyle },
              })
            }
          />
          <SelectField
            label={t.settingsGraphEdgeDashInvalidated}
            value={graphConfig.styles.edge.dashes.invalidated}
            testId="kveria-graph-edge-dash-invalidated"
            options={dashOptions}
            onCommit={(value) =>
              updateEdge({
                dashes: { invalidated: value as GraphEdgeDashStyle },
              })
            }
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphLabelNodeSize}
            value={graphConfig.styles.label.nodeSize}
            bound={bounds.label.nodeSize}
            testId="kveria-graph-label-node-size"
            onCommit={(value) => updateLabel({ nodeSize: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphLabelClusterSize}
            value={graphConfig.styles.label.clusterSize}
            bound={bounds.label.clusterSize}
            testId="kveria-graph-label-cluster-size"
            onCommit={(value) => updateLabel({ clusterSize: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphLabelEdgeSize}
            value={graphConfig.styles.label.edgeSize}
            bound={bounds.label.edgeSize}
            testId="kveria-graph-label-edge-size"
            onCommit={(value) => updateLabel({ edgeSize: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphLabelMaxChars}
            value={graphConfig.styles.label.maxChars}
            bound={bounds.label.maxChars}
            testId="kveria-graph-label-max-chars"
            onCommit={(value) => updateLabel({ maxChars: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphLodLowZoom}
            value={graphConfig.styles.label.lodLowZoom}
            bound={bounds.label.lodLowZoom}
            testId="kveria-graph-lod-low-zoom"
            onCommit={(value) => updateLabel({ lodLowZoom: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphLodHighZoom}
            value={graphConfig.styles.label.lodHighZoom}
            bound={bounds.label.lodHighZoom}
            testId="kveria-graph-lod-high-zoom"
            onCommit={(value) => updateLabel({ lodHighZoom: value })}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {renderRoleColor(
            "label.default",
            t.settingsGraphColorLabelDefault,
            "kveria-graph-color-label-default",
          )}
          {renderRoleColor(
            "label.muted",
            t.settingsGraphColorLabelMuted,
            "kveria-graph-color-label-muted",
          )}
          {renderRoleColor(
            "label.cluster",
            t.settingsGraphColorLabelCluster,
            "kveria-graph-color-label-cluster",
          )}
          {renderRoleColor(
            "label.edge",
            t.settingsGraphColorLabelEdge,
            "kveria-graph-color-label-edge",
          )}
        </div>
      </div>

      <div className="space-y-3">
        <SectionHeading>{t.settingsGraphClusterHeading}</SectionHeading>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {renderRoleColor(
            "cluster.folder",
            t.settingsGraphColorClusterFolder,
            "kveria-graph-color-cluster-folder",
          )}
          {renderRoleColor(
            "cluster.fileGroup",
            t.settingsGraphColorClusterFileGroup,
            "kveria-graph-color-cluster-file-group",
          )}
          {renderRoleColor(
            "cluster.default",
            t.settingsGraphColorClusterDefault,
            "kveria-graph-color-cluster-default",
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphClusterPadding}
            value={graphConfig.styles.cluster.padding}
            bound={bounds.cluster.padding}
            testId="kveria-graph-cluster-padding"
            onCommit={(value) => updateCluster({ padding: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphClusterCornerRadius}
            value={graphConfig.styles.cluster.cornerRadius}
            bound={bounds.cluster.cornerRadius}
            testId="kveria-graph-cluster-corner-radius"
            onCommit={(value) => updateCluster({ cornerRadius: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphClusterFillOpacity}
            value={graphConfig.styles.cluster.fillOpacity}
            bound={bounds.cluster.fillOpacity}
            testId="kveria-graph-cluster-fill-opacity"
            onCommit={(value) => updateCluster({ fillOpacity: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphClusterNeutralFillOpacity}
            value={graphConfig.styles.cluster.neutralFillOpacity}
            bound={bounds.cluster.neutralFillOpacity}
            testId="kveria-graph-cluster-neutral-fill-opacity"
            onCommit={(value) => updateCluster({ neutralFillOpacity: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphClusterStrokeOpacity}
            value={graphConfig.styles.cluster.strokeOpacity}
            bound={bounds.cluster.strokeOpacity}
            testId="kveria-graph-cluster-stroke-opacity"
            onCommit={(value) => updateCluster({ strokeOpacity: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphClusterStrokeWidth}
            value={graphConfig.styles.cluster.strokeWidth}
            bound={bounds.cluster.strokeWidth}
            testId="kveria-graph-cluster-stroke-width"
            onCommit={(value) => updateCluster({ strokeWidth: value })}
          />
        </div>
      </div>

      <div className="space-y-3">
        <SectionHeading>{t.settingsGraphBackgroundHeading}</SectionHeading>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <SelectField
            label={t.settingsGraphBackgroundPattern}
            value={graphConfig.background.pattern}
            testId="kveria-graph-background-pattern"
            options={backgroundPatternOptions}
            onCommit={(value) =>
              updateBackground({
                pattern: value as GraphBackgroundPattern,
              })
            }
          />
          <SelectField
            label={t.settingsGraphBackgroundMotionPolicy}
            value={graphConfig.background.motionPolicy}
            testId="kveria-graph-motion-policy"
            options={motionPolicyOptions}
            onCommit={(value) =>
              updateBackground({ motionPolicy: value as GraphMotionPolicy })
            }
          />
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          <SwitchField
            locale={locale}
            label={t.settingsGraphBackgroundShowGrid}
            checked={graphConfig.background.showGrid}
            testId="kveria-graph-background-show-grid"
            onToggle={(value) => updateBackground({ showGrid: value })}
          />
          <SwitchField
            locale={locale}
            label={t.settingsGraphBackgroundShowParticles}
            checked={graphConfig.background.showParticles}
            testId="kveria-graph-background-show-particles"
            onToggle={(value) => updateBackground({ showParticles: value })}
          />
          <SwitchField
            locale={locale}
            label={t.settingsGraphBackgroundShowAstrolabe}
            checked={graphConfig.background.showAstrolabe}
            testId="kveria-graph-background-show-astrolabe"
            onToggle={(value) => updateBackground({ showAstrolabe: value })}
          />
          <SwitchField
            locale={locale}
            label={t.settingsGraphBackgroundAnimateParticles}
            checked={graphConfig.background.animateParticles}
            testId="kveria-graph-background-animate-particles"
            onToggle={(value) => updateBackground({ animateParticles: value })}
          />
          <SwitchField
            locale={locale}
            label={t.settingsGraphBackgroundPointerRepulsion}
            checked={graphConfig.background.pointerRepulsion}
            testId="kveria-graph-background-pointer-repulsion"
            onToggle={(value) => updateBackground({ pointerRepulsion: value })}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphBackgroundOpacity}
            value={graphConfig.background.opacity}
            bound={bounds.background.opacity}
            testId="kveria-graph-background-opacity"
            onCommit={(value) => updateBackground({ opacity: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphBackgroundGridSize}
            value={graphConfig.background.gridSize}
            bound={bounds.background.gridSize}
            testId="kveria-graph-background-grid-size"
            onCommit={(value) => updateBackground({ gridSize: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphBackgroundMajorGridEvery}
            value={graphConfig.background.majorGridEvery}
            bound={bounds.background.majorGridEvery}
            testId="kveria-graph-background-major-grid-every"
            onCommit={(value) => updateBackground({ majorGridEvery: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphBackgroundParticleCount}
            value={graphConfig.background.particleCount}
            bound={bounds.background.particleCount}
            testId="kveria-graph-background-particle-count"
            onCommit={(value) => updateBackground({ particleCount: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphBackgroundParticleSize}
            value={graphConfig.background.particleSize}
            bound={bounds.background.particleSize}
            testId="kveria-graph-background-particle-size"
            onCommit={(value) => updateBackground({ particleSize: value })}
          />
        </div>
      </div>

      <div className="space-y-3">
        <SectionHeading>{t.settingsGraphCanvasHeading}</SectionHeading>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphCanvasGridSize}
            value={canvasConfig.gridSize}
            bound={bounds.canvas.gridSize}
            testId="kveria-canvas-grid-size"
            onCommit={(value) => onUpdateCanvasConfig({ gridSize: value })}
          />
          <BoundedNumberField
            locale={locale}
            label={t.settingsGraphCanvasDefaultNodeSize}
            value={canvasConfig.defaultNodeSize}
            bound={bounds.canvas.defaultNodeSize}
            testId="kveria-canvas-default-node-size"
            onCommit={(value) =>
              onUpdateCanvasConfig({ defaultNodeSize: value })
            }
          />
          <ColorField
            locale={locale}
            label={t.settingsGraphCanvasDefaultNodeColor}
            value={canvasConfig.defaultNodeColor}
            testId="kveria-canvas-default-node-color"
            onCommit={(value) =>
              onUpdateCanvasConfig({ defaultNodeColor: value })
            }
          />
          <ColorField
            locale={locale}
            label={t.settingsGraphCanvasBackground}
            value={canvasConfig.background}
            testId="kveria-canvas-background"
            onCommit={(value) => onUpdateCanvasConfig({ background: value })}
          />
          <SwitchField
            locale={locale}
            label={t.settingsGraphCanvasShowGrid}
            checked={canvasConfig.showGrid}
            testId="kveria-canvas-show-grid"
            onToggle={(value) => onUpdateCanvasConfig({ showGrid: value })}
          />
          <SwitchField
            locale={locale}
            label={t.settingsGraphCanvasSnapToGrid}
            checked={canvasConfig.snapToGrid}
            testId="kveria-canvas-snap-to-grid"
            onToggle={(value) => onUpdateCanvasConfig({ snapToGrid: value })}
          />
        </div>
        <div className="max-w-xs">
          <SelectField
            label={t.settingsGraphInkActiveBrush}
            value={canvasConfig.ink.activeBrush}
            testId="kveria-ink-active-brush"
            options={inkBrushOptions}
            onCommit={(value) =>
              onUpdateCanvasConfig({
                ink: { activeBrush: value as InkBrushKind },
              })
            }
          />
        </div>
        {INK_BRUSH_KINDS.map((kind) => {
          const brush = canvasConfig.ink.brushes[kind];
          const brushLabel = inkBrushLabel(kind);
          const brushName = t.settingsGraphInkSize.replace(
            "{brush}",
            brushLabel,
          );
          const brushOpacityName = t.settingsGraphInkOpacity.replace(
            "{brush}",
            brushLabel,
          );
          return (
            <div key={kind} className="space-y-2">
              <h4 className="text-xs font-semibold">{brushLabel}</h4>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <ColorField
                  locale={locale}
                  label={
                    kind === "pen"
                      ? t.settingsGraphInkColorPen
                      : kind === "highlighter"
                        ? t.settingsGraphInkColorHighlighter
                        : t.settingsGraphInkColorEraser
                  }
                  value={brush.color}
                  testId={`kveria-ink-${kind}-color`}
                  onCommit={(color) =>
                    onUpdateCanvasConfig({
                      ink: { brushes: { [kind]: { color } } },
                    })
                  }
                />
                <BoundedNumberField
                  locale={locale}
                  label={brushName}
                  value={brush.sizePx}
                  bound={bounds.canvas.inkSizePx}
                  testId={`kveria-ink-${kind}-size`}
                  onCommit={(sizePx) =>
                    onUpdateCanvasConfig({
                      ink: { brushes: { [kind]: { sizePx } } },
                    })
                  }
                />
                <BoundedNumberField
                  locale={locale}
                  label={brushOpacityName}
                  value={brush.opacity}
                  bound={bounds.canvas.inkOpacity}
                  testId={`kveria-ink-${kind}-opacity`}
                  onCommit={(opacity) =>
                    onUpdateCanvasConfig({
                      ink: { brushes: { [kind]: { opacity } } },
                    })
                  }
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
