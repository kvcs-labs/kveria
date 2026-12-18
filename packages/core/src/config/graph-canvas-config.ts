/**
 * Shared typed Graph, Canvas, background and Ink appearance configuration.
 *
 * The module is dependency-free (part of `@kveria/core`) so user profiles can
 * persist validated configuration without introducing a dependency inversion
 * on `@kveria/canvas-surface`, VectoJS or React. Renderers, plugin manifests
 * and the Settings UI share these schemas, presets, bounds and resolvers.
 */

/** Allowlisted semantic theme color roles usable in `token:<role>` values. */
export const GRAPH_COLOR_TOKEN_ROLES = [
  "background",
  "surface",
  "surfaceElevated",
  "surfaceOverlay",
  "text",
  "textMuted",
  "accent",
  "onAccent",
  "border",
  "statusSuccess",
  "statusWarning",
  "statusDanger",
  "selection",
  "focusRing",
  "gridLine",
  "gridMajorLine",
  "particle",
  "particleHighlight",
] as const;

/** Semantic theme color role referenced by `token:<role>` configuration values. */
export type GraphColorTokenRole = (typeof GRAPH_COLOR_TOKEN_ROLES)[number];

/** Concrete theme paint values keyed by allowlisted semantic color role. */
export type GraphThemeColorTokens = Readonly<
  Record<GraphColorTokenRole, string>
>;

/**
 * Safe configuration color value.
 *
 * Accepted formats are strictly allowlisted: `token:<role>` references to
 * semantic theme roles, `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb(r, g, b)`
 * and `rgba(r, g, b, a)`. Arbitrary CSS expressions, `var()`, `url()`,
 * `expression()`, scripts and host paths are rejected.
 */
export type GraphConfigColor = string;

/** Semantic graph style roles resolved through theme tokens or safe colors. */
export const GRAPH_STYLE_ROLES = [
  "node.document",
  "node.evidence",
  "node.entity",
  "node.tag",
  "node.selection",
  "node.highlight",
  "edge.docLink",
  "edge.citation",
  "edge.assertion",
  "edge.identityLink",
  "edge.tag",
  "edge.validation.valid",
  "edge.validation.needsReview",
  "edge.validation.invalidated",
  "edge.highlight",
  "cluster.folder",
  "cluster.fileGroup",
  "cluster.default",
  "label.default",
  "label.muted",
  "label.cluster",
  "label.edge",
  "ink.pen",
  "ink.highlighter",
  "ink.eraser",
] as const;

/** Semantic visual role configurable globally or contributed by a plugin. */
export type GraphStyleRole = (typeof GRAPH_STYLE_ROLES)[number];

/** Allowed edge dash presets. */
export type GraphEdgeDashStyle =
  "solid" | "short_dash" | "dashed" | "dotted" | "long_dash";

/** Allowed edge dash preset identifiers. */
export const GRAPH_EDGE_DASH_STYLES: readonly GraphEdgeDashStyle[] = [
  "solid",
  "short_dash",
  "dashed",
  "dotted",
  "long_dash",
];

/** Concrete dash patterns keyed by {@link GraphEdgeDashStyle}. */
export const GRAPH_EDGE_DASH_PATTERNS: Readonly<
  Record<GraphEdgeDashStyle, readonly number[] | null>
> = {
  solid: null,
  short_dash: [3, 3],
  dashed: [5, 3],
  dotted: [2, 4],
  long_dash: [6, 4],
};

/** Bounded Graph node styling configuration. */
export interface GraphNodeStyleConfig {
  /** Base radius in world units for L0 document nodes. */
  readonly l0Size: number;
  /** Base radius in world units for L1 entity nodes. */
  readonly l1Size: number;
  /** Minimum clamped node radius in world units. */
  readonly minSize: number;
  /** Maximum clamped node radius in world units. */
  readonly maxSize: number;
  /** Degree-based radius growth factor (`0` disables degree scaling). */
  readonly degreeScale: number;
  /** Overall node opacity multiplier. */
  readonly opacity: number;
  /** Fill opacity for tinted/semantic non-document nodes. */
  readonly tintFillOpacity: number;
  /** Fill opacity for neutral document nodes. */
  readonly neutralFillOpacity: number;
  /** Node stroke width in world units. */
  readonly strokeWidth: number;
  /** Selected/active node stroke width in world units. */
  readonly activeStrokeWidth: number;
}

/** Partial patch for {@link GraphNodeStyleConfig}. */
export interface GraphNodeStyleConfigPatch {
  readonly l0Size?: number;
  readonly l1Size?: number;
  readonly minSize?: number;
  readonly maxSize?: number;
  readonly degreeScale?: number;
  readonly opacity?: number;
  readonly tintFillOpacity?: number;
  readonly neutralFillOpacity?: number;
  readonly strokeWidth?: number;
  readonly activeStrokeWidth?: number;
}

/** Bounded Graph edge styling configuration. */
export interface GraphEdgeStyleConfig {
  /** Default edge width in world units. */
  readonly width: number;
  /** Highlighted edge width in world units. */
  readonly highlightedWidth: number;
  /** Needs-review edge width in world units. */
  readonly needsReviewWidth: number;
  /** Default edge opacity. */
  readonly opacity: number;
  /** Highlighted edge opacity. */
  readonly highlightedOpacity: number;
  /** Dimmed (non-neighbor) edge opacity. */
  readonly dimmedOpacity: number;
  /** Invalidated edge opacity. */
  readonly invalidatedOpacity: number;
  /** Dash family applied to each semantic edge kind/status. */
  readonly dashes: Readonly<{
    readonly docLink: GraphEdgeDashStyle;
    readonly citation: GraphEdgeDashStyle;
    readonly assertion: GraphEdgeDashStyle;
    readonly identityLink: GraphEdgeDashStyle;
    readonly tag: GraphEdgeDashStyle;
    readonly needsReview: GraphEdgeDashStyle;
    readonly invalidated: GraphEdgeDashStyle;
  }>;
}

/** Partial patch for {@link GraphEdgeStyleConfig}. */
export interface GraphEdgeStyleConfigPatch {
  readonly width?: number;
  readonly highlightedWidth?: number;
  readonly needsReviewWidth?: number;
  readonly opacity?: number;
  readonly highlightedOpacity?: number;
  readonly dimmedOpacity?: number;
  readonly invalidatedOpacity?: number;
  readonly dashes?: Partial<GraphEdgeStyleConfig["dashes"]>;
}

/** Bounded Graph label and zoom-LOD configuration. */
export interface GraphLabelStyleConfig {
  /** Node label font size in CSS/world pixels. */
  readonly nodeSize: number;
  /** Cluster label font size in CSS/world pixels. */
  readonly clusterSize: number;
  /** Edge predicate label font size in CSS/world pixels. */
  readonly edgeSize: number;
  /** Maximum node label characters before ellipsis truncation. */
  readonly maxChars: number;
  /** Zoom below which labels collapse to the low LOD tier. */
  readonly lodLowZoom: number;
  /** Zoom at or above which edge predicates render at the high LOD tier. */
  readonly lodHighZoom: number;
}

/** Partial patch for {@link GraphLabelStyleConfig}. */
export interface GraphLabelStyleConfigPatch {
  readonly nodeSize?: number;
  readonly clusterSize?: number;
  readonly edgeSize?: number;
  readonly maxChars?: number;
  readonly lodLowZoom?: number;
  readonly lodHighZoom?: number;
}

/** Bounded Graph cluster hull styling configuration. */
export interface GraphClusterStyleConfig {
  /** Hull padding around member node positions in world units. */
  readonly padding: number;
  /** Hull corner radius in world units. */
  readonly cornerRadius: number;
  /** Fill opacity for tinted clusters. */
  readonly fillOpacity: number;
  /** Fill opacity for untinted neutral cluster hulls. */
  readonly neutralFillOpacity: number;
  /** Hull stroke opacity. */
  readonly strokeOpacity: number;
  /** Hull stroke width in world units. */
  readonly strokeWidth: number;
}

/** Partial patch for {@link GraphClusterStyleConfig}. */
export interface GraphClusterStyleConfigPatch {
  readonly padding?: number;
  readonly cornerRadius?: number;
  readonly fillOpacity?: number;
  readonly neutralFillOpacity?: number;
  readonly strokeOpacity?: number;
  readonly strokeWidth?: number;
}

/** Complete Graph semantic style configuration. */
export interface GraphStyleConfig {
  /** Semantic style role color values (theme token refs or safe colors). */
  readonly roles: Readonly<Record<GraphStyleRole, GraphConfigColor>>;
  /** Node sizing, opacity and stroke configuration. */
  readonly node: GraphNodeStyleConfig;
  /** Edge width, opacity and dash configuration. */
  readonly edge: GraphEdgeStyleConfig;
  /** Label sizing, truncation and zoom LOD thresholds. */
  readonly label: GraphLabelStyleConfig;
  /** Cluster hull geometry and opacity configuration. */
  readonly cluster: GraphClusterStyleConfig;
}

/** Partial patch for {@link GraphStyleConfig}. */
export interface GraphStyleConfigPatch {
  readonly roles?: Partial<Record<GraphStyleRole, GraphConfigColor>>;
  readonly node?: GraphNodeStyleConfigPatch;
  readonly edge?: GraphEdgeStyleConfigPatch;
  readonly label?: GraphLabelStyleConfigPatch;
  readonly cluster?: GraphClusterStyleConfigPatch;
}

/** Built-in Graph physics presets. */
export type GraphPhysicsPresetId = "balanced" | "compact" | "spacious" | "calm";

/** Ordered Graph physics preset identifiers used by pickers and tests. */
export const GRAPH_PHYSICS_PRESET_IDS: readonly GraphPhysicsPresetId[] = [
  "balanced",
  "compact",
  "spacious",
  "calm",
];

/** Bounded Graph physics configuration mapped to `ForceLayout2D`. */
export interface GraphPhysicsConfig {
  /** Active preset identifier or `"custom"` after manual tuning. */
  readonly preset: GraphPhysicsPresetId | "custom";
  /** Per-node repulsion magnitude. */
  readonly repulsion: number;
  /** Per-link resting distance in world units. */
  readonly linkDistance: number;
  /** Per-link spring stiffness in `[0, 1]`. */
  readonly linkStrength: number;
  /** Pull toward the origin. */
  readonly centerStrength: number;
  /** Per-node collision radius in world units (`0` disables collisions). */
  readonly collisionRadius: number;
  /** Collision overlap correction fraction per tick. */
  readonly collisionStrength: number;
  /** Per-tick velocity retention in `[0, 0.99]`. */
  readonly velocityDecay: number;
  /** Barnes-Hut opening angle `.theta`. */
  readonly theta: number;
  /** Simulation temperature decay per tick. */
  readonly alphaDecay: number;
  /** Simulation temperature settlement threshold. */
  readonly alphaMin: number;
  /** Deterministic initial-placement seed. */
  readonly seed: number;
  /** Maximum nodes simulated by the force layout (excess nodes stay static). */
  readonly maxSimulatedNodes: number;
}

/** Partial patch for {@link GraphPhysicsConfig}. */
export interface GraphPhysicsConfigPatch {
  readonly preset?: GraphPhysicsPresetId | "custom";
  readonly repulsion?: number;
  readonly linkDistance?: number;
  readonly linkStrength?: number;
  readonly centerStrength?: number;
  readonly collisionRadius?: number;
  readonly collisionStrength?: number;
  readonly velocityDecay?: number;
  readonly theta?: number;
  readonly alphaDecay?: number;
  readonly alphaMin?: number;
  readonly seed?: number;
  readonly maxSimulatedNodes?: number;
}

/** Allowed decorative Graph background compositions. */
export type GraphBackgroundPattern = "none" | "grid" | "decorative";

/** Allowed background motion / reduced-motion policy. */
export type GraphMotionPolicy = "system" | "reduce" | "full";

/** Bounded Graph background toggles, density and motion policy. */
export interface GraphBackgroundConfig {
  /** Background composition (`none`, `grid`, or `decorative`). */
  readonly pattern: GraphBackgroundPattern;
  /** Whether the world-aligned grid renders in `decorative` mode. */
  readonly showGrid: boolean;
  /** Whether decorative particles render in `decorative` mode. */
  readonly showParticles: boolean;
  /** Whether the decorative astrolabe/ring overlay renders. */
  readonly showAstrolabe: boolean;
  /** Overall background decoration opacity multiplier. */
  readonly opacity: number;
  /** World-space grid spacing in world units. */
  readonly gridSize: number;
  /** Every Nth grid line is rendered as a major line. */
  readonly majorGridEvery: number;
  /** Decorative particle count. */
  readonly particleCount: number;
  /** Base particle radius in CSS pixels. */
  readonly particleSize: number;
  /** Whether particles drift when motion is permitted. */
  readonly animateParticles: boolean;
  /** Whether pointer movement repels particles when motion is permitted. */
  readonly pointerRepulsion: boolean;
  /** Reduced-motion handling policy. */
  readonly motionPolicy: GraphMotionPolicy;
}

/** Partial patch for {@link GraphBackgroundConfig}. */
export interface GraphBackgroundConfigPatch {
  readonly pattern?: GraphBackgroundPattern;
  readonly showGrid?: boolean;
  readonly showParticles?: boolean;
  readonly showAstrolabe?: boolean;
  readonly opacity?: number;
  readonly gridSize?: number;
  readonly majorGridEvery?: number;
  readonly particleCount?: number;
  readonly particleSize?: number;
  readonly animateParticles?: boolean;
  readonly pointerRepulsion?: boolean;
  readonly motionPolicy?: GraphMotionPolicy;
}

/** Complete resolved Graph appearance, physics and background configuration. */
export interface GraphCanvasConfig {
  /** Configuration schema version. */
  readonly schemaVersion: 1;
  /** Semantic role colors and node/edge/label/cluster styling. */
  readonly styles: GraphStyleConfig;
  /** Force layout physics configuration. */
  readonly physics: GraphPhysicsConfig;
  /** Background composition, density and motion configuration. */
  readonly background: GraphBackgroundConfig;
}

/** Sparse user/profile patch for {@link GraphCanvasConfig}. */
export interface GraphCanvasConfigPatch {
  readonly schemaVersion?: 1;
  readonly styles?: GraphStyleConfigPatch;
  readonly physics?: GraphPhysicsConfigPatch;
  readonly background?: GraphBackgroundConfigPatch;
}

/** Declarative plugin node style default keyed by node type or semantic role. */
export interface PluginGraphNodeStyleDefault {
  /** Optional semantic style role the node type maps to. */
  readonly role?: GraphStyleRole;
  /** Safe color token reference or allowlisted color value. */
  readonly color?: GraphConfigColor;
  /** Node radius override in world units. */
  readonly size?: number;
  /** Node stroke width override in world units. */
  readonly strokeWidth?: number;
  /** Node opacity override in `[0.1, 1]`. */
  readonly opacity?: number;
}

/** Declarative plugin layout hint keyed by node type or semantic role. */
export interface PluginGraphLayoutHint {
  /** Optional semantic style role the layout hint maps to. */
  readonly role?: GraphStyleRole;
  /** Per-node repulsion hint. */
  readonly repulsion?: number;
  /** Per-link resting distance hint. */
  readonly linkDistance?: number;
  /** Per-link spring stiffness hint. */
  readonly linkStrength?: number;
  /** Pull-to-origin hint. */
  readonly centerStrength?: number;
  /** Per-node collision radius hint. */
  readonly collisionRadius?: number;
  /** Collision overlap correction hint. */
  readonly collisionStrength?: number;
  /** Cluster hull padding hint in world units. */
  readonly clusterPadding?: number;
}

/** Validated plugin-contributed graph style and layout defaults. */
export interface PluginGraphDefaults {
  /** Node style defaults keyed by entity type or semantic role. */
  readonly nodeStyleDefaults?: Readonly<
    Record<string, PluginGraphNodeStyleDefault>
  >;
  /** Layout hints keyed by entity type or semantic role. */
  readonly layoutHints?: Readonly<Record<string, PluginGraphLayoutHint>>;
}

/** Alias of {@link PluginGraphDefaults} used by runtime resolvers. */
export type GraphPluginDefaults = PluginGraphDefaults;

/** Resolved plugin node type style entry after precedence filtering. */
export interface ResolvedPluginNodeTypeStyle {
  /** Effective semantic role used as the node's base role. */
  readonly role: GraphStyleRole;
  /** Effective plugin color when not overridden by explicit user config. */
  readonly color?: GraphConfigColor;
  /** Effective node size when not overridden by explicit user config. */
  readonly size?: number;
  /** Effective stroke width when not overridden by explicit user config. */
  readonly strokeWidth?: number;
  /** Effective opacity when not overridden by explicit user config. */
  readonly opacity?: number;
}

/** Resolved plugin layout hint after precedence filtering. */
export interface ResolvedPluginLayoutHint {
  /** Optional semantic role associated with the hint. */
  readonly role?: GraphStyleRole;
  /** Effective repulsion hint. */
  readonly repulsion?: number;
  /** Effective link distance hint. */
  readonly linkDistance?: number;
  /** Effective link strength hint. */
  readonly linkStrength?: number;
  /** Effective center strength hint. */
  readonly centerStrength?: number;
  /** Effective collision radius hint. */
  readonly collisionRadius?: number;
  /** Effective collision strength hint. */
  readonly collisionStrength?: number;
  /** Effective cluster padding hint. */
  readonly clusterPadding?: number;
}

/** Options accepted by {@link resolveGraphCanvasConfig}. */
export interface ResolveGraphCanvasConfigOptions {
  /** Global user profile patch (highest persisted user precedence). */
  readonly user?: unknown;
  /** Ordered plugin-contributed defaults (lower precedence than user/vault/document). */
  readonly pluginDefaults?: readonly PluginGraphDefaults[];
  /** Optional vault-scoped override patch. */
  readonly vaultOverrides?: unknown;
  /** Optional document-scoped override patch. */
  readonly documentOverrides?: unknown;
  /** Optional per-entity explicit style overrides keyed by entity id. */
  readonly nodeOverrides?: Readonly<
    Record<string, PluginGraphNodeStyleDefault>
  >;
}

/** Fully resolved Graph configuration plus filtered plugin contributions. */
export interface ResolvedGraphCanvasConfig extends GraphCanvasConfig {
  /** Effective plugin node type style entries after precedence filtering. */
  readonly nodeTypeStyles: Readonly<
    Record<string, ResolvedPluginNodeTypeStyle>
  >;
  /** Effective plugin layout hints after explicit user config filtering. */
  readonly layoutHints: Readonly<Record<string, ResolvedPluginLayoutHint>>;
  /** Explicit per-entity style overrides keyed by entity id. */
  readonly entityOverrides: Readonly<
    Record<string, ResolvedPluginNodeTypeStyle>
  >;
  /** Stable deterministic key describing the resolved configuration. */
  readonly configKey: string;
}

/** Allowed Ink brush preset identifiers. */
export type InkBrushKind = "pen" | "highlighter" | "eraser";

/** Ordered Ink brush identifiers. */
export const INK_BRUSH_KINDS: readonly InkBrushKind[] = [
  "pen",
  "highlighter",
  "eraser",
];

/** Bounded Ink brush configuration. */
export interface InkBrushConfig {
  /** Safe brush color token/color value. */
  readonly color: GraphConfigColor;
  /** Brush diameter in CSS pixels. */
  readonly sizePx: number;
  /** Brush stroke opacity in `[0.05, 1]`. */
  readonly opacity: number;
}

/** Partial patch for {@link InkBrushConfig}. */
export interface InkBrushConfigPatch {
  readonly color?: GraphConfigColor;
  readonly sizePx?: number;
  readonly opacity?: number;
}

/** Global Ink brush defaults ready for Canvas annotation tooling. */
export interface InkConfig {
  /** Default active brush kind. */
  readonly activeBrush: InkBrushKind;
  /** Per-brush preset settings. */
  readonly brushes: Readonly<Record<InkBrushKind, InkBrushConfig>>;
}

/** Partial patch for {@link InkConfig}. */
export interface InkConfigPatch {
  readonly activeBrush?: InkBrushKind;
  readonly brushes?: Partial<Record<InkBrushKind, InkBrushConfigPatch>>;
}

/** Complete resolved Canvas/Ink configuration. */
export interface CanvasSurfaceConfig {
  /** Configuration schema version. */
  readonly schemaVersion: 1;
  /** World-space canvas grid spacing in pixels. */
  readonly gridSize: number;
  /** Whether the canvas grid is visible. */
  readonly showGrid: boolean;
  /** Whether canvas interactions snap to the grid. */
  readonly snapToGrid: boolean;
  /** Default canvas node width/height in pixels. */
  readonly defaultNodeSize: number;
  /** Safe default canvas node fill color. */
  readonly defaultNodeColor: GraphConfigColor;
  /** Safe default canvas background color. */
  readonly background: GraphConfigColor;
  /** Ink brush presets and default brush selection. */
  readonly ink: InkConfig;
}

/** Sparse user/profile patch for {@link CanvasSurfaceConfig}. */
export interface CanvasSurfaceConfigPatch {
  readonly schemaVersion?: 1;
  readonly gridSize?: number;
  readonly showGrid?: boolean;
  readonly snapToGrid?: boolean;
  readonly defaultNodeSize?: number;
  readonly defaultNodeColor?: GraphConfigColor;
  readonly background?: GraphConfigColor;
  readonly ink?: InkConfigPatch;
}

/** Validation result for a Graph configuration patch. */
export interface GraphCanvasConfigValidationResult {
  /** Whether validation succeeded without errors. */
  readonly valid: boolean;
  /** Human-readable validation errors. */
  readonly errors: readonly string[];
  /** Normalized safe patch (empty when invalid). */
  readonly value: GraphCanvasConfigPatch;
}

/** Validation result for a Canvas configuration patch. */
export interface CanvasSurfaceConfigValidationResult {
  /** Whether validation succeeded without errors. */
  readonly valid: boolean;
  /** Human-readable validation errors. */
  readonly errors: readonly string[];
  /** Normalized safe patch (empty when invalid). */
  readonly value: CanvasSurfaceConfigPatch;
}

/** Metadata bounds for a numeric Graph/Canvas configuration field. */
export interface GraphConfigNumberBound {
  /** Minimum accepted numeric value. */
  readonly min: number;
  /** Maximum accepted numeric value. */
  readonly max: number;
  /** Suggested UI increment. */
  readonly step: number;
  /** Whether the value must be an integer. */
  readonly integer?: boolean;
}

/** Numeric bounds shared by resolvers, IPC validation and Settings controls. */
export const GRAPH_CONFIG_BOUNDS = {
  node: {
    l0Size: { min: 4, max: 40, step: 1 },
    l1Size: { min: 4, max: 40, step: 1 },
    minSize: { min: 2, max: 32, step: 1 },
    maxSize: { min: 4, max: 64, step: 1 },
    degreeScale: { min: 0, max: 1, step: 0.05 },
    opacity: { min: 0.1, max: 1, step: 0.05 },
    tintFillOpacity: { min: 0, max: 1, step: 0.02 },
    neutralFillOpacity: { min: 0, max: 1, step: 0.05 },
    strokeWidth: { min: 0.2, max: 8, step: 0.1 },
    activeStrokeWidth: { min: 0.2, max: 10, step: 0.1 },
  },
  edge: {
    width: { min: 0.5, max: 6, step: 0.1 },
    highlightedWidth: { min: 0.5, max: 8, step: 0.1 },
    needsReviewWidth: { min: 0.5, max: 8, step: 0.1 },
    opacity: { min: 0.05, max: 1, step: 0.02 },
    highlightedOpacity: { min: 0.05, max: 1, step: 0.02 },
    dimmedOpacity: { min: 0.02, max: 1, step: 0.02 },
    invalidatedOpacity: { min: 0.05, max: 1, step: 0.02 },
  },
  label: {
    nodeSize: { min: 6, max: 24, step: 0.5 },
    clusterSize: { min: 6, max: 24, step: 0.5 },
    edgeSize: { min: 6, max: 24, step: 0.5 },
    maxChars: { min: 4, max: 80, step: 1, integer: true },
    lodLowZoom: { min: 0.1, max: 2, step: 0.05 },
    lodHighZoom: { min: 0.2, max: 6, step: 0.05 },
  },
  cluster: {
    padding: { min: 4, max: 120, step: 1 },
    cornerRadius: { min: 0, max: 40, step: 1 },
    fillOpacity: { min: 0, max: 1, step: 0.02 },
    neutralFillOpacity: { min: 0, max: 1, step: 0.05 },
    strokeOpacity: { min: 0, max: 1, step: 0.02 },
    strokeWidth: { min: 0.2, max: 5, step: 0.1 },
  },
  physics: {
    repulsion: { min: 40, max: 2000, step: 10 },
    linkDistance: { min: 16, max: 400, step: 2 },
    linkStrength: { min: 0, max: 1, step: 0.01 },
    centerStrength: { min: 0, max: 0.5, step: 0.005 },
    collisionRadius: { min: 0, max: 120, step: 1 },
    collisionStrength: { min: 0, max: 1, step: 0.05 },
    velocityDecay: { min: 0, max: 0.99, step: 0.01 },
    theta: { min: 0.1, max: 2, step: 0.05 },
    alphaDecay: { min: 0.001, max: 0.5, step: 0.001 },
    alphaMin: { min: 0.0001, max: 0.05, step: 0.0001 },
    seed: { min: 1, max: 2147483647, step: 1, integer: true },
    maxSimulatedNodes: { min: 16, max: 5000, step: 16, integer: true },
  },
  background: {
    opacity: { min: 0, max: 1, step: 0.05 },
    gridSize: { min: 8, max: 256, step: 1 },
    majorGridEvery: { min: 1, max: 24, step: 1, integer: true },
    particleCount: { min: 0, max: 200, step: 1, integer: true },
    particleSize: { min: 0.5, max: 8, step: 0.1 },
  },
  canvas: {
    gridSize: { min: 4, max: 256, step: 1 },
    defaultNodeSize: { min: 8, max: 128, step: 2 },
    inkSizePx: { min: 0.5, max: 64, step: 0.5 },
    inkOpacity: { min: 0.05, max: 1, step: 0.05 },
  },
  plugin: {
    nodeSize: { min: 4, max: 40, step: 1 },
    strokeWidth: { min: 0.2, max: 8, step: 0.1 },
    opacity: { min: 0.1, max: 1, step: 0.05 },
  },
} as const;

/** Built-in Graph physics presets. */
export const GRAPH_PHYSICS_PRESETS: Readonly<
  Record<GraphPhysicsPresetId, GraphPhysicsConfig>
> = {
  balanced: {
    preset: "balanced",
    repulsion: 420,
    linkDistance: 96,
    linkStrength: 0.34,
    centerStrength: 0.035,
    collisionRadius: 20,
    collisionStrength: 1,
    velocityDecay: 0.56,
    theta: 0.9,
    alphaDecay: 0.045,
    alphaMin: 0.001,
    seed: 1,
    maxSimulatedNodes: 2048,
  },
  compact: {
    preset: "compact",
    repulsion: 180,
    linkDistance: 58,
    linkStrength: 0.48,
    centerStrength: 0.06,
    collisionRadius: 16,
    collisionStrength: 1,
    velocityDecay: 0.62,
    theta: 0.9,
    alphaDecay: 0.055,
    alphaMin: 0.001,
    seed: 1,
    maxSimulatedNodes: 2048,
  },
  spacious: {
    preset: "spacious",
    repulsion: 720,
    linkDistance: 150,
    linkStrength: 0.26,
    centerStrength: 0.022,
    collisionRadius: 26,
    collisionStrength: 0.9,
    velocityDecay: 0.52,
    theta: 1,
    alphaDecay: 0.038,
    alphaMin: 0.0008,
    seed: 1,
    maxSimulatedNodes: 2048,
  },
  calm: {
    preset: "calm",
    repulsion: 480,
    linkDistance: 110,
    linkStrength: 0.3,
    centerStrength: 0.045,
    collisionRadius: 22,
    collisionStrength: 0.8,
    velocityDecay: 0.72,
    theta: 0.8,
    alphaDecay: 0.07,
    alphaMin: 0.002,
    seed: 1,
    maxSimulatedNodes: 2048,
  },
};

/** Default semantic role color values (theme-token driven). */
export const DEFAULT_GRAPH_STYLE_ROLES: Readonly<
  Record<GraphStyleRole, GraphConfigColor>
> = {
  "node.document": "token:surfaceOverlay",
  "node.evidence": "token:statusSuccess",
  "node.entity": "token:accent",
  "node.tag": "token:statusWarning",
  "node.selection": "token:selection",
  "node.highlight": "token:accent",
  "edge.docLink": "token:textMuted",
  "edge.citation": "token:textMuted",
  "edge.assertion": "token:textMuted",
  "edge.identityLink": "token:textMuted",
  "edge.tag": "token:textMuted",
  "edge.validation.valid": "token:textMuted",
  "edge.validation.needsReview": "token:statusWarning",
  "edge.validation.invalidated": "token:statusDanger",
  "edge.highlight": "token:accent",
  "cluster.folder": "token:border",
  "cluster.fileGroup": "token:accent",
  "cluster.default": "token:surfaceOverlay",
  "label.default": "token:text",
  "label.muted": "token:textMuted",
  "label.cluster": "token:textMuted",
  "label.edge": "token:textMuted",
  "ink.pen": "token:text",
  "ink.highlighter": "token:accent",
  "ink.eraser": "token:textMuted",
};

/** Default resolved Graph configuration (balanced physics, decorative background). */
export const DEFAULT_GRAPH_CANVAS_CONFIG: GraphCanvasConfig = {
  schemaVersion: 1,
  styles: {
    roles: { ...DEFAULT_GRAPH_STYLE_ROLES },
    node: {
      l0Size: 13,
      l1Size: 11,
      minSize: 4,
      maxSize: 40,
      degreeScale: 0,
      opacity: 1,
      tintFillOpacity: 0.24,
      neutralFillOpacity: 1,
      strokeWidth: 1.5,
      activeStrokeWidth: 2.4,
    },
    edge: {
      width: 1.4,
      highlightedWidth: 2.2,
      needsReviewWidth: 1.8,
      opacity: 0.72,
      highlightedOpacity: 0.95,
      dimmedOpacity: 0.22,
      invalidatedOpacity: 0.48,
      dashes: {
        docLink: "solid",
        citation: "long_dash",
        assertion: "solid",
        identityLink: "long_dash",
        tag: "short_dash",
        needsReview: "dashed",
        invalidated: "dotted",
      },
    },
    label: {
      nodeSize: 10.5,
      clusterSize: 9.5,
      edgeSize: 8.5,
      maxChars: 22,
      lodLowZoom: 0.6,
      lodHighZoom: 1.15,
    },
    cluster: {
      padding: 28,
      cornerRadius: 18,
      fillOpacity: 0.08,
      neutralFillOpacity: 0.35,
      strokeOpacity: 0.45,
      strokeWidth: 1.2,
    },
  },
  physics: { ...GRAPH_PHYSICS_PRESETS.balanced },
  background: {
    pattern: "decorative",
    showGrid: true,
    showParticles: true,
    showAstrolabe: false,
    opacity: 1,
    gridSize: 32,
    majorGridEvery: 4,
    particleCount: 24,
    particleSize: 1.4,
    animateParticles: true,
    pointerRepulsion: true,
    motionPolicy: "system",
  },
};

/** Default sparse Graph profile patch (empty: built-ins and plugins apply). */
export const DEFAULT_GRAPH_CANVAS_CONFIG_PATCH: GraphCanvasConfigPatch = {};

/** Default resolved Canvas/Ink configuration. */
export const DEFAULT_CANVAS_SURFACE_CONFIG: CanvasSurfaceConfig = {
  schemaVersion: 1,
  gridSize: 24,
  showGrid: true,
  snapToGrid: false,
  defaultNodeSize: 48,
  defaultNodeColor: "token:surfaceElevated",
  background: "token:background",
  ink: {
    activeBrush: "pen",
    brushes: {
      pen: { color: "token:text", sizePx: 2, opacity: 1 },
      highlighter: { color: "token:accent", sizePx: 14, opacity: 0.35 },
      eraser: { color: "token:surfaceElevated", sizePx: 18, opacity: 1 },
    },
  },
};

/** Default sparse Canvas profile patch (empty: built-ins apply). */
export const DEFAULT_CANVAS_SURFACE_CONFIG_PATCH: CanvasSurfaceConfigPatch = {};

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_COLOR_RE =
  /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;
const RGBA_COLOR_RE =
  /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(0|1|0?\.\d+)\s*\)$/i;
const SAFE_PLUGIN_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const GRAPH_STYLE_ROLE_SET: ReadonlySet<string> = new Set(GRAPH_STYLE_ROLES);
const GRAPH_COLOR_TOKEN_ROLE_SET: ReadonlySet<string> = new Set(
  GRAPH_COLOR_TOKEN_ROLES,
);
const GRAPH_PHYSICS_PRESET_SET: ReadonlySet<string> = new Set(
  GRAPH_PHYSICS_PRESET_IDS,
);
const GRAPH_EDGE_DASH_STYLE_SET: ReadonlySet<string> = new Set(
  GRAPH_EDGE_DASH_STYLES,
);
const GRAPH_BACKGROUND_PATTERN_SET: ReadonlySet<string> = new Set([
  "none",
  "grid",
  "decorative",
]);
const GRAPH_MOTION_POLICY_SET: ReadonlySet<string> = new Set([
  "system",
  "reduce",
  "full",
]);
const INK_BRUSH_KIND_SET: ReadonlySet<string> = new Set(INK_BRUSH_KINDS);

function describeUnknown(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return value === null ? "null" : typeof value;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasForbiddenKeyDeep(value: unknown, depth = 0): boolean {
  if (depth > 12 || !isPlainRecord(value)) {
    return false;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      return true;
    }
    if (hasForbiddenKeyDeep(child, depth + 1)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a value is a safe allowlisted Graph configuration color.
 *
 * @param value Candidate color value.
 * @returns `true` when the value is a safe `token:<role>`, hex, `rgb()` or `rgba()` color.
 */
export function isValidGraphConfigColor(
  value: unknown,
): value is GraphConfigColor {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 64) {
    return false;
  }
  if (trimmed.startsWith("token:")) {
    return GRAPH_COLOR_TOKEN_ROLE_SET.has(trimmed.slice("token:".length));
  }
  if (HEX_COLOR_RE.test(trimmed)) {
    return true;
  }
  const rgb = RGB_COLOR_RE.exec(trimmed);
  if (rgb !== null) {
    return [rgb[1], rgb[2], rgb[3]].every((part) => {
      const channel = Number(part);
      return Number.isInteger(channel) && channel >= 0 && channel <= 255;
    });
  }
  const rgba = RGBA_COLOR_RE.exec(trimmed);
  if (rgba !== null) {
    const channelsValid = [rgba[1], rgba[2], rgba[3]].every((part) => {
      const channel = Number(part);
      return Number.isInteger(channel) && channel >= 0 && channel <= 255;
    });
    const alpha = Number(rgba[4]);
    return channelsValid && Number.isFinite(alpha) && alpha >= 0 && alpha <= 1;
  }
  return false;
}

/**
 * Normalizes a safe configuration color value, returning `undefined` when unsafe.
 *
 * @param value Candidate color value.
 * @returns Trimmed safe color value or `undefined`.
 */
export function normalizeGraphConfigColor(
  value: unknown,
): GraphConfigColor | undefined {
  if (!isValidGraphConfigColor(value)) {
    return undefined;
  }
  return value.trim();
}

/**
 * Resolves a safe configuration color value against concrete theme paint tokens.
 *
 * @param value Safe `token:<role>` reference or allowlisted color value.
 * @param tokens Concrete theme paint values keyed by semantic role.
 * @returns Concrete RGB/hex color string, falling back to the accent token when unavailable.
 */
export function resolveGraphConfigColor(
  value: GraphConfigColor,
  tokens: GraphThemeColorTokens,
): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("token:")) {
    const role = trimmed.slice("token:".length) as GraphColorTokenRole;
    return tokens[role] ?? tokens.accent;
  }
  return trimmed;
}

function normalizeBoundPatch(
  value: unknown,
  bound: GraphConfigNumberBound,
): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  const clamped = Math.max(bound.min, Math.min(bound.max, value));
  return bound.integer === true
    ? Math.round(clamped)
    : Math.round(clamped * 10000) / 10000;
}

function normalizeRolePatch(
  raw: unknown,
): Partial<Record<GraphStyleRole, GraphConfigColor>> | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const result: Partial<Record<GraphStyleRole, GraphConfigColor>> = {};
  let hasAny = false;
  for (const [role, value] of Object.entries(raw)) {
    if (!GRAPH_STYLE_ROLE_SET.has(role)) {
      continue;
    }
    const color = normalizeGraphConfigColor(value);
    if (color !== undefined) {
      result[role as GraphStyleRole] = color;
      hasAny = true;
    }
  }
  return hasAny ? result : undefined;
}

const NODE_PATCH_FIELDS: readonly (keyof GraphNodeStyleConfigPatch)[] = [
  "l0Size",
  "l1Size",
  "minSize",
  "maxSize",
  "degreeScale",
  "opacity",
  "tintFillOpacity",
  "neutralFillOpacity",
  "strokeWidth",
  "activeStrokeWidth",
];

function normalizeNodePatch(
  raw: unknown,
): GraphNodeStyleConfigPatch | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const result: Record<string, number> = {};
  for (const field of NODE_PATCH_FIELDS) {
    const value = normalizeBoundPatch(
      raw[field],
      GRAPH_CONFIG_BOUNDS.node[field],
    );
    if (value !== undefined) {
      result[field] = value;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

const EDGE_NUMERIC_FIELDS: readonly Exclude<
  keyof GraphEdgeStyleConfigPatch,
  "dashes"
>[] = [
  "width",
  "highlightedWidth",
  "needsReviewWidth",
  "opacity",
  "highlightedOpacity",
  "dimmedOpacity",
  "invalidatedOpacity",
];

function normalizeDashPatch(
  raw: unknown,
): Partial<GraphEdgeStyleConfig["dashes"]> | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const result: Record<string, GraphEdgeDashStyle> = {};
  for (const key of [
    "docLink",
    "citation",
    "assertion",
    "identityLink",
    "tag",
    "needsReview",
    "invalidated",
  ] as const) {
    const value = raw[key];
    if (typeof value === "string" && GRAPH_EDGE_DASH_STYLE_SET.has(value)) {
      result[key] = value as GraphEdgeDashStyle;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function normalizeEdgePatch(
  raw: unknown,
): GraphEdgeStyleConfigPatch | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const result: Record<string, unknown> = {};
  for (const field of EDGE_NUMERIC_FIELDS) {
    const value = normalizeBoundPatch(
      raw[field],
      GRAPH_CONFIG_BOUNDS.edge[field],
    );
    if (value !== undefined) {
      result[field] = value;
    }
  }
  const dashes = normalizeDashPatch(raw.dashes);
  if (dashes !== undefined) {
    result.dashes = dashes;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

const LABEL_PATCH_FIELDS: readonly (keyof GraphLabelStyleConfigPatch)[] = [
  "nodeSize",
  "clusterSize",
  "edgeSize",
  "maxChars",
  "lodLowZoom",
  "lodHighZoom",
];

function normalizeLabelPatch(
  raw: unknown,
): GraphLabelStyleConfigPatch | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const result: Record<string, number> = {};
  for (const field of LABEL_PATCH_FIELDS) {
    const value = normalizeBoundPatch(
      raw[field],
      GRAPH_CONFIG_BOUNDS.label[field],
    );
    if (value !== undefined) {
      result[field] = value;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

const CLUSTER_PATCH_FIELDS: readonly (keyof GraphClusterStyleConfigPatch)[] = [
  "padding",
  "cornerRadius",
  "fillOpacity",
  "neutralFillOpacity",
  "strokeOpacity",
  "strokeWidth",
];

function normalizeClusterPatch(
  raw: unknown,
): GraphClusterStyleConfigPatch | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const result: Record<string, number> = {};
  for (const field of CLUSTER_PATCH_FIELDS) {
    const value = normalizeBoundPatch(
      raw[field],
      GRAPH_CONFIG_BOUNDS.cluster[field],
    );
    if (value !== undefined) {
      result[field] = value;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function normalizeStylePatch(raw: unknown): GraphStyleConfigPatch | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const roles = normalizeRolePatch(raw.roles);
  const node = normalizeNodePatch(raw.node);
  const edge = normalizeEdgePatch(raw.edge);
  const label = normalizeLabelPatch(raw.label);
  const cluster = normalizeClusterPatch(raw.cluster);
  if (
    roles === undefined &&
    node === undefined &&
    edge === undefined &&
    label === undefined &&
    cluster === undefined
  ) {
    return undefined;
  }
  return {
    ...(roles !== undefined ? { roles } : {}),
    ...(node !== undefined ? { node } : {}),
    ...(edge !== undefined ? { edge } : {}),
    ...(label !== undefined ? { label } : {}),
    ...(cluster !== undefined ? { cluster } : {}),
  };
}

const PHYSICS_PATCH_FIELDS: readonly Exclude<
  keyof GraphPhysicsConfigPatch,
  "preset"
>[] = [
  "repulsion",
  "linkDistance",
  "linkStrength",
  "centerStrength",
  "collisionRadius",
  "collisionStrength",
  "velocityDecay",
  "theta",
  "alphaDecay",
  "alphaMin",
  "seed",
  "maxSimulatedNodes",
];

function normalizePhysicsPatch(
  raw: unknown,
): GraphPhysicsConfigPatch | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const result: Record<string, number | string> = {};
  if (raw.preset === "custom" || typeof raw.preset === "string") {
    if (raw.preset === "custom" || GRAPH_PHYSICS_PRESET_SET.has(raw.preset)) {
      result.preset = raw.preset;
    }
  }
  for (const field of PHYSICS_PATCH_FIELDS) {
    const value = normalizeBoundPatch(
      raw[field],
      GRAPH_CONFIG_BOUNDS.physics[field],
    );
    if (value !== undefined) {
      result[field] = value;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function normalizeBackgroundPatch(
  raw: unknown,
): GraphBackgroundConfigPatch | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const result: Record<string, unknown> = {};
  if (
    typeof raw.pattern === "string" &&
    GRAPH_BACKGROUND_PATTERN_SET.has(raw.pattern)
  ) {
    result.pattern = raw.pattern;
  }
  for (const field of [
    "showGrid",
    "showParticles",
    "showAstrolabe",
    "animateParticles",
    "pointerRepulsion",
  ] as const) {
    if (typeof raw[field] === "boolean") {
      result[field] = raw[field];
    }
  }
  if (
    typeof raw.motionPolicy === "string" &&
    GRAPH_MOTION_POLICY_SET.has(raw.motionPolicy)
  ) {
    result.motionPolicy = raw.motionPolicy;
  }
  const opacity = normalizeBoundPatch(
    raw.opacity,
    GRAPH_CONFIG_BOUNDS.background.opacity,
  );
  if (opacity !== undefined) {
    result.opacity = opacity;
  }
  const gridSize = normalizeBoundPatch(
    raw.gridSize,
    GRAPH_CONFIG_BOUNDS.background.gridSize,
  );
  if (gridSize !== undefined) {
    result.gridSize = gridSize;
  }
  const majorGridEvery = normalizeBoundPatch(
    raw.majorGridEvery,
    GRAPH_CONFIG_BOUNDS.background.majorGridEvery,
  );
  if (majorGridEvery !== undefined) {
    result.majorGridEvery = majorGridEvery;
  }
  const particleCount = normalizeBoundPatch(
    raw.particleCount,
    GRAPH_CONFIG_BOUNDS.background.particleCount,
  );
  if (particleCount !== undefined) {
    result.particleCount = particleCount;
  }
  const particleSize = normalizeBoundPatch(
    raw.particleSize,
    GRAPH_CONFIG_BOUNDS.background.particleSize,
  );
  if (particleSize !== undefined) {
    result.particleSize = particleSize;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Leniently normalizes a raw Graph configuration patch, dropping unsafe or
 * malformed fields and clamping bounded numbers.
 *
 * @param raw Raw partial Graph configuration object.
 * @returns Safe sparse Graph configuration patch.
 */
export function normalizeGraphCanvasConfigPatch(
  raw: unknown,
): GraphCanvasConfigPatch {
  if (!isPlainRecord(raw) || hasForbiddenKeyDeep(raw)) {
    return {};
  }
  const styles = normalizeStylePatch(raw.styles);
  const physics = normalizePhysicsPatch(raw.physics);
  const background = normalizeBackgroundPatch(raw.background);
  if (
    styles === undefined &&
    physics === undefined &&
    background === undefined
  ) {
    return {};
  }
  return {
    schemaVersion: 1,
    ...(styles !== undefined ? { styles } : {}),
    ...(physics !== undefined ? { physics } : {}),
    ...(background !== undefined ? { background } : {}),
  };
}

function validateKnownKeys(
  raw: unknown,
  label: string,
  errors: string[],
): Record<string, unknown> | null {
  if (!isPlainRecord(raw)) {
    errors.push(`${label} must be a plain object.`);
    return null;
  }
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) {
      errors.push(`${label} contains forbidden key "${key}".`);
    }
  }
  return raw;
}

function validateBoundStrict(
  raw: unknown,
  bound: GraphConfigNumberBound,
  label: string,
  errors: string[],
): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    errors.push(`${label} must be a finite number.`);
    return undefined;
  }
  if (raw < bound.min || raw > bound.max) {
    errors.push(`${label} must be between ${bound.min} and ${bound.max}.`);
    return undefined;
  }
  if (bound.integer === true && !Number.isInteger(raw)) {
    errors.push(`${label} must be an integer.`);
    return undefined;
  }
  return raw;
}

function validateColorStrict(
  raw: unknown,
  label: string,
  errors: string[],
): GraphConfigColor | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const color = normalizeGraphConfigColor(raw);
  if (color === undefined) {
    errors.push(
      `${label} must be a safe token:<role>, #hex, rgb() or rgba() color.`,
    );
    return undefined;
  }
  return color;
}

/**
 * Strictly validates a Graph configuration patch for IPC boundaries.
 *
 * Unlike {@link normalizeGraphCanvasConfigPatch}, out-of-range numbers and
 * unsafe color/expression values produce errors instead of being clamped.
 *
 * @param raw Raw partial Graph configuration object.
 * @returns Validation result with errors and validated patch.
 */
export function validateGraphCanvasConfigPatch(
  raw: unknown,
): GraphCanvasConfigValidationResult {
  const errors: string[] = [];
  if (!isPlainRecord(raw)) {
    return {
      valid: false,
      errors: ["graph configuration must be a plain object."],
      value: {},
    };
  }
  if (hasForbiddenKeyDeep(raw)) {
    return {
      valid: false,
      errors: ["graph configuration contains forbidden prototype key."],
      value: {},
    };
  }
  const value: {
    schemaVersion?: 1;
    styles?: GraphStyleConfigPatch;
    physics?: GraphPhysicsConfigPatch;
    background?: GraphBackgroundConfigPatch;
  } = {};

  if (raw.styles !== undefined) {
    const stylesRec = validateKnownKeys(raw.styles, "graph.styles", errors);
    if (stylesRec !== null) {
      const styles: {
        roles?: Partial<Record<GraphStyleRole, GraphConfigColor>>;
        node?: GraphNodeStyleConfigPatch;
        edge?: GraphEdgeStyleConfigPatch;
        label?: GraphLabelStyleConfigPatch;
        cluster?: GraphClusterStyleConfigPatch;
      } = {};
      if (stylesRec.roles !== undefined) {
        const rolesRec = validateKnownKeys(
          stylesRec.roles,
          "graph.styles.roles",
          errors,
        );
        if (rolesRec !== null) {
          const roles: Partial<Record<GraphStyleRole, GraphConfigColor>> = {};
          for (const [role, rawColor] of Object.entries(rolesRec)) {
            if (!GRAPH_STYLE_ROLE_SET.has(role)) {
              errors.push(`Unsupported graph style role: "${role}".`);
              continue;
            }
            const color = validateColorStrict(
              rawColor,
              `graph.styles.roles["${role}"]`,
              errors,
            );
            if (color !== undefined) {
              roles[role as GraphStyleRole] = color;
            }
          }
          if (Object.keys(roles).length > 0) {
            styles.roles = roles;
          }
        }
      }
      if (stylesRec.node !== undefined) {
        const nodeRec = validateKnownKeys(
          stylesRec.node,
          "graph.styles.node",
          errors,
        );
        if (nodeRec !== null) {
          const node: Record<string, number> = {};
          for (const field of NODE_PATCH_FIELDS) {
            const validated = validateBoundStrict(
              nodeRec[field],
              GRAPH_CONFIG_BOUNDS.node[field],
              `graph.styles.node.${field}`,
              errors,
            );
            if (validated !== undefined) {
              node[field] = validated;
            }
          }
          if (Object.keys(node).length > 0) {
            styles.node = node;
          }
        }
      }
      if (stylesRec.edge !== undefined) {
        const edgeRec = validateKnownKeys(
          stylesRec.edge,
          "graph.styles.edge",
          errors,
        );
        if (edgeRec !== null) {
          const edge: Record<string, unknown> = {};
          for (const field of EDGE_NUMERIC_FIELDS) {
            const validated = validateBoundStrict(
              edgeRec[field],
              GRAPH_CONFIG_BOUNDS.edge[field],
              `graph.styles.edge.${field}`,
              errors,
            );
            if (validated !== undefined) {
              edge[field] = validated;
            }
          }
          if (edgeRec.dashes !== undefined) {
            const dashRec = validateKnownKeys(
              edgeRec.dashes,
              "graph.styles.edge.dashes",
              errors,
            );
            if (dashRec !== null) {
              const dashes: Record<string, GraphEdgeDashStyle> = {};
              for (const key of [
                "docLink",
                "citation",
                "assertion",
                "identityLink",
                "tag",
                "needsReview",
                "invalidated",
              ] as const) {
                const rawDash = dashRec[key];
                if (rawDash === undefined) {
                  continue;
                }
                if (
                  typeof rawDash !== "string" ||
                  !GRAPH_EDGE_DASH_STYLE_SET.has(rawDash)
                ) {
                  errors.push(
                    `Unsupported graph.styles.edge.dashes.${key}: "${describeUnknown(rawDash)}".`,
                  );
                  continue;
                }
                dashes[key] = rawDash as GraphEdgeDashStyle;
              }
              if (Object.keys(dashes).length > 0) {
                edge.dashes = dashes;
              }
            }
          }
          if (Object.keys(edge).length > 0) {
            styles.edge = edge;
          }
        }
      }
      if (stylesRec.label !== undefined) {
        const labelRec = validateKnownKeys(
          stylesRec.label,
          "graph.styles.label",
          errors,
        );
        if (labelRec !== null) {
          const label: Record<string, number> = {};
          for (const field of LABEL_PATCH_FIELDS) {
            const validated = validateBoundStrict(
              labelRec[field],
              GRAPH_CONFIG_BOUNDS.label[field],
              `graph.styles.label.${field}`,
              errors,
            );
            if (validated !== undefined) {
              label[field] = validated;
            }
          }
          if (Object.keys(label).length > 0) {
            styles.label = label;
          }
        }
      }
      if (stylesRec.cluster !== undefined) {
        const clusterRec = validateKnownKeys(
          stylesRec.cluster,
          "graph.styles.cluster",
          errors,
        );
        if (clusterRec !== null) {
          const cluster: Record<string, number> = {};
          for (const field of CLUSTER_PATCH_FIELDS) {
            const validated = validateBoundStrict(
              clusterRec[field],
              GRAPH_CONFIG_BOUNDS.cluster[field],
              `graph.styles.cluster.${field}`,
              errors,
            );
            if (validated !== undefined) {
              cluster[field] = validated;
            }
          }
          if (Object.keys(cluster).length > 0) {
            styles.cluster = cluster;
          }
        }
      }
      if (Object.keys(styles).length > 0) {
        value.styles = styles;
      }
    }
  }

  if (raw.physics !== undefined) {
    const physicsRec = validateKnownKeys(raw.physics, "graph.physics", errors);
    if (physicsRec !== null) {
      const physics: Record<string, number | string> = {};
      if (physicsRec.preset !== undefined) {
        if (
          typeof physicsRec.preset !== "string" ||
          (physicsRec.preset !== "custom" &&
            !GRAPH_PHYSICS_PRESET_SET.has(physicsRec.preset))
        ) {
          errors.push(
            `Unsupported graph.physics.preset: "${describeUnknown(physicsRec.preset)}".`,
          );
        } else {
          physics.preset = physicsRec.preset;
        }
      }
      for (const field of PHYSICS_PATCH_FIELDS) {
        const validated = validateBoundStrict(
          physicsRec[field],
          GRAPH_CONFIG_BOUNDS.physics[field],
          `graph.physics.${field}`,
          errors,
        );
        if (validated !== undefined) {
          physics[field] = validated;
        }
      }
      if (Object.keys(physics).length > 0) {
        value.physics = physics;
      }
    }
  }

  if (raw.background !== undefined) {
    const backgroundRec = validateKnownKeys(
      raw.background,
      "graph.background",
      errors,
    );
    if (backgroundRec !== null) {
      const background: Record<string, unknown> = {};
      if (backgroundRec.pattern !== undefined) {
        if (
          typeof backgroundRec.pattern !== "string" ||
          !GRAPH_BACKGROUND_PATTERN_SET.has(backgroundRec.pattern)
        ) {
          errors.push(
            `Unsupported graph.background.pattern: "${describeUnknown(backgroundRec.pattern)}".`,
          );
        } else {
          background.pattern = backgroundRec.pattern;
        }
      }
      if (backgroundRec.motionPolicy !== undefined) {
        if (
          typeof backgroundRec.motionPolicy !== "string" ||
          !GRAPH_MOTION_POLICY_SET.has(backgroundRec.motionPolicy)
        ) {
          errors.push(
            `Unsupported graph.background.motionPolicy: "${describeUnknown(backgroundRec.motionPolicy)}".`,
          );
        } else {
          background.motionPolicy = backgroundRec.motionPolicy;
        }
      }
      for (const field of [
        "showGrid",
        "showParticles",
        "showAstrolabe",
        "animateParticles",
        "pointerRepulsion",
      ] as const) {
        const rawBool = backgroundRec[field];
        if (rawBool === undefined) {
          continue;
        }
        if (typeof rawBool !== "boolean") {
          errors.push(`graph.background.${field} must be a boolean.`);
        } else {
          background[field] = rawBool;
        }
      }
      for (const field of [
        "opacity",
        "gridSize",
        "majorGridEvery",
        "particleCount",
        "particleSize",
      ] as const) {
        const validated = validateBoundStrict(
          backgroundRec[field],
          GRAPH_CONFIG_BOUNDS.background[field],
          `graph.background.${field}`,
          errors,
        );
        if (validated !== undefined) {
          background[field] = validated;
        }
      }
      if (Object.keys(background).length > 0) {
        value.background = background;
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, value: {} };
  }
  return {
    valid: true,
    errors: [],
    value: { schemaVersion: 1, ...value },
  };
}

function mergePhysicsConfig(
  base: GraphPhysicsConfig,
  patch: GraphPhysicsConfigPatch | undefined,
): GraphPhysicsConfig {
  if (patch === undefined) {
    return base;
  }
  const numericKeys = PHYSICS_PATCH_FIELDS;
  const hasNumericPatch = numericKeys.some((key) => patch[key] !== undefined);
  let next: GraphPhysicsConfig =
    patch.preset !== undefined && patch.preset !== "custom"
      ? { ...GRAPH_PHYSICS_PRESETS[patch.preset] }
      : { ...base };
  for (const key of numericKeys) {
    const value = patch[key];
    if (value !== undefined) {
      (next as unknown as Record<string, unknown>)[key] = value;
    }
  }
  if (patch.preset !== undefined && !hasNumericPatch) {
    next = { ...next, preset: patch.preset };
    return next;
  }
  const matched = GRAPH_PHYSICS_PRESET_IDS.find((presetId) => {
    const preset = GRAPH_PHYSICS_PRESETS[presetId];
    return numericKeys.every((key) => preset[key] === next[key]);
  });
  return {
    ...next,
    preset: matched ?? "custom",
  };
}

function mergeStyleConfig(
  base: GraphStyleConfig,
  patch: GraphStyleConfigPatch | undefined,
): GraphStyleConfig {
  if (patch === undefined) {
    return base;
  }
  const roles =
    patch.roles !== undefined
      ? {
          ...base.roles,
          ...patch.roles,
        }
      : base.roles;
  const node =
    patch.node !== undefined ? { ...base.node, ...patch.node } : base.node;
  let edge: GraphEdgeStyleConfig = base.edge;
  if (patch.edge !== undefined) {
    const dashPatch = patch.edge.dashes ?? {};
    edge = {
      ...base.edge,
      ...patch.edge,
      dashes: {
        docLink: dashPatch.docLink ?? base.edge.dashes.docLink,
        citation: dashPatch.citation ?? base.edge.dashes.citation,
        assertion: dashPatch.assertion ?? base.edge.dashes.assertion,
        identityLink: dashPatch.identityLink ?? base.edge.dashes.identityLink,
        tag: dashPatch.tag ?? base.edge.dashes.tag,
        needsReview: dashPatch.needsReview ?? base.edge.dashes.needsReview,
        invalidated: dashPatch.invalidated ?? base.edge.dashes.invalidated,
      },
    };
  }
  const label =
    patch.label !== undefined ? { ...base.label, ...patch.label } : base.label;
  const cluster =
    patch.cluster !== undefined
      ? { ...base.cluster, ...patch.cluster }
      : base.cluster;
  const normalizedLabel = normalizeLabelPatch(label) ?? base.label;
  const mergedLabelInput: {
    nodeSize: number;
    clusterSize: number;
    edgeSize: number;
    maxChars: number;
    lodLowZoom: number;
    lodHighZoom: number;
  } = {
    ...base.label,
    ...normalizedLabel,
  };
  if (mergedLabelInput.lodHighZoom <= mergedLabelInput.lodLowZoom) {
    mergedLabelInput.lodHighZoom = Math.min(
      GRAPH_CONFIG_BOUNDS.label.lodHighZoom.max,
      mergedLabelInput.lodLowZoom + 0.05,
    );
    if (mergedLabelInput.lodHighZoom <= mergedLabelInput.lodLowZoom) {
      mergedLabelInput.lodLowZoom = Math.max(
        GRAPH_CONFIG_BOUNDS.label.lodLowZoom.min,
        mergedLabelInput.lodHighZoom - 0.05,
      );
    }
  }
  const mergedLabel: GraphLabelStyleConfig = mergedLabelInput;
  const minSize = Math.min(node.minSize, node.maxSize);
  const maxSize = Math.max(node.minSize, node.maxSize);
  return {
    roles,
    node: { ...node, minSize, maxSize },
    edge,
    label: mergedLabel,
    cluster,
  };
}

/**
 * Returns a copy of a Graph physics preset configuration.
 *
 * @param preset Built-in preset identifier.
 * @returns Bounded preset configuration.
 */
export function getGraphPhysicsPreset(
  preset: GraphPhysicsPresetId,
): GraphPhysicsConfig {
  return { ...GRAPH_PHYSICS_PRESETS[preset] };
}

/**
 * Resolves a full Graph configuration with deterministic precedence:
 * built-in defaults < theme tokens (default token refs) < plugin defaults <
 * global user profile < vault overrides < document overrides < entity overrides.
 *
 * Plugin defaults are filtered so they can never override explicitly provided
 * user, vault, document or entity preferences.
 *
 * @param options Layered configuration option inputs.
 * @returns Resolved Graph configuration with filtered plugin contributions.
 */
export function resolveGraphCanvasConfig(
  options: ResolveGraphCanvasConfigOptions = {},
): ResolvedGraphCanvasConfig {
  const pluginDefaultsList = options.pluginDefaults ?? [];
  const userPatch = normalizeGraphCanvasConfigPatch(options.user);
  const vaultPatch = normalizeGraphCanvasConfigPatch(options.vaultOverrides);
  const documentPatch = normalizeGraphCanvasConfigPatch(
    options.documentOverrides,
  );
  const higherPatches = [userPatch, vaultPatch, documentPatch];

  const explicitRoleColors = new Set<GraphStyleRole>();
  const explicitNodeFields = new Set<keyof GraphNodeStyleConfigPatch>();
  const explicitPhysicsFields = new Set<
    Exclude<keyof GraphPhysicsConfig, "preset">
  >();
  let explicitClusterPadding = false;
  for (const patch of higherPatches) {
    if (patch.styles?.roles !== undefined) {
      for (const role of Object.keys(patch.styles.roles)) {
        explicitRoleColors.add(role as GraphStyleRole);
      }
    }
    if (patch.styles?.node !== undefined) {
      for (const field of Object.keys(
        patch.styles.node,
      ) as (keyof GraphNodeStyleConfigPatch)[]) {
        explicitNodeFields.add(field);
      }
    }
    if (patch.styles?.cluster?.padding !== undefined) {
      explicitClusterPadding = true;
    }
    if (patch.physics !== undefined) {
      for (const field of PHYSICS_PATCH_FIELDS) {
        if (patch.physics[field] !== undefined) {
          explicitPhysicsFields.add(field);
        }
      }
    }
  }

  const pluginRolePatch: Partial<Record<GraphStyleRole, GraphConfigColor>> = {};
  const pluginNodeStyles: Record<string, PluginGraphNodeStyleDefault> = {};
  const pluginLayoutHints: Record<string, PluginGraphLayoutHint> = {};
  for (const plugin of pluginDefaultsList) {
    if (plugin.nodeStyleDefaults !== undefined) {
      for (const [key, entry] of Object.entries(plugin.nodeStyleDefaults)) {
        pluginNodeStyles[key] = entry;
        if (GRAPH_STYLE_ROLE_SET.has(key) && entry.color !== undefined) {
          pluginRolePatch[key as GraphStyleRole] = entry.color;
        } else if (
          entry.role !== undefined &&
          key === entry.role &&
          entry.color !== undefined
        ) {
          pluginRolePatch[entry.role] = entry.color;
        }
      }
    }
    if (plugin.layoutHints !== undefined) {
      for (const [key, entry] of Object.entries(plugin.layoutHints)) {
        pluginLayoutHints[key] = entry;
      }
    }
  }

  let resolved: GraphCanvasConfig = {
    schemaVersion: 1,
    styles: mergeStyleConfig(DEFAULT_GRAPH_CANVAS_CONFIG.styles, {
      ...(Object.keys(pluginRolePatch).length > 0
        ? { roles: pluginRolePatch }
        : {}),
    }),
    physics: mergePhysicsConfig(DEFAULT_GRAPH_CANVAS_CONFIG.physics, undefined),
    background: { ...DEFAULT_GRAPH_CANVAS_CONFIG.background },
  };
  resolved = {
    ...resolved,
    physics: mergePhysicsConfig(resolved.physics, userPatch.physics),
  };
  resolved = {
    ...resolved,
    styles: mergeStyleConfig(resolved.styles, userPatch.styles),
    background: {
      ...resolved.background,
      ...(userPatch.background ?? {}),
    },
    physics: resolved.physics,
  };
  resolved = {
    ...resolved,
    styles: mergeStyleConfig(resolved.styles, vaultPatch.styles),
    physics: mergePhysicsConfig(resolved.physics, vaultPatch.physics),
    background: {
      ...resolved.background,
      ...(vaultPatch.background ?? {}),
    },
  };
  resolved = {
    ...resolved,
    styles: mergeStyleConfig(resolved.styles, documentPatch.styles),
    physics: mergePhysicsConfig(resolved.physics, documentPatch.physics),
    background: {
      ...resolved.background,
      ...(documentPatch.background ?? {}),
    },
  };

  const nodeTypeStyles: Record<string, ResolvedPluginNodeTypeStyle> = {};
  const sortedNodeKeys = Object.keys(pluginNodeStyles).sort();
  const anyExplicitNodeSize =
    explicitNodeFields.has("l0Size") ||
    explicitNodeFields.has("l1Size") ||
    explicitNodeFields.has("minSize") ||
    explicitNodeFields.has("maxSize");
  for (const key of sortedNodeKeys) {
    const entry = pluginNodeStyles[key];
    if (entry === undefined) {
      continue;
    }
    const role: GraphStyleRole =
      entry.role ??
      (GRAPH_STYLE_ROLE_SET.has(key)
        ? (key as GraphStyleRole)
        : inferNodeStyleRole(key));
    const style: {
      role: GraphStyleRole;
      color?: GraphConfigColor;
      size?: number;
      strokeWidth?: number;
      opacity?: number;
    } = { role };
    if (entry.color !== undefined && !explicitRoleColors.has(role)) {
      style.color = entry.color;
    }
    if (entry.size !== undefined && !anyExplicitNodeSize) {
      style.size = entry.size;
    }
    if (
      entry.strokeWidth !== undefined &&
      !explicitNodeFields.has("strokeWidth") &&
      !explicitNodeFields.has("activeStrokeWidth")
    ) {
      style.strokeWidth = entry.strokeWidth;
    }
    if (entry.opacity !== undefined && !explicitNodeFields.has("opacity")) {
      style.opacity = entry.opacity;
    }
    if (
      style.color !== undefined ||
      style.size !== undefined ||
      style.strokeWidth !== undefined ||
      style.opacity !== undefined
    ) {
      nodeTypeStyles[key] = style;
    }
  }

  const layoutHints: Record<string, ResolvedPluginLayoutHint> = {};
  for (const key of Object.keys(pluginLayoutHints).sort()) {
    const rawHint = pluginLayoutHints[key];
    if (rawHint === undefined) {
      continue;
    }
    const hint: {
      role?: GraphStyleRole;
      repulsion?: number;
      linkDistance?: number;
      linkStrength?: number;
      centerStrength?: number;
      collisionRadius?: number;
      collisionStrength?: number;
      clusterPadding?: number;
    } = {};
    if (rawHint.role !== undefined) {
      hint.role = rawHint.role;
    }
    const physicsHintFields: readonly Exclude<
      keyof PluginGraphLayoutHint,
      "role" | "clusterPadding"
    >[] = [
      "repulsion",
      "linkDistance",
      "linkStrength",
      "centerStrength",
      "collisionRadius",
      "collisionStrength",
    ];
    for (const field of physicsHintFields) {
      const value = rawHint[field];
      if (value !== undefined && !explicitPhysicsFields.has(field)) {
        hint[field] = value;
      }
    }
    if (rawHint.clusterPadding !== undefined && !explicitClusterPadding) {
      hint.clusterPadding = rawHint.clusterPadding;
    }
    if (Object.keys(hint).length > 0) {
      layoutHints[key] = hint;
    }
  }

  const entityOverrides: Record<string, ResolvedPluginNodeTypeStyle> = {};
  if (options.nodeOverrides !== undefined) {
    for (const key of Object.keys(options.nodeOverrides).sort()) {
      const entry = options.nodeOverrides[key];
      if (entry === undefined) {
        continue;
      }
      const role = entry.role ?? "node.entity";
      const style: {
        role: GraphStyleRole;
        color?: GraphConfigColor;
        size?: number;
        strokeWidth?: number;
        opacity?: number;
      } = { role };
      if (entry.color !== undefined) {
        style.color = entry.color;
      }
      if (entry.size !== undefined) {
        style.size = entry.size;
      }
      if (entry.strokeWidth !== undefined) {
        style.strokeWidth = entry.strokeWidth;
      }
      if (entry.opacity !== undefined) {
        style.opacity = entry.opacity;
      }
      entityOverrides[key] = style;
    }
  }

  const configKey = JSON.stringify({
    styles: resolved.styles,
    physics: resolved.physics,
    background: resolved.background,
    nodeTypeStyles,
    layoutHints,
    entityOverrides,
  });
  return {
    ...resolved,
    nodeTypeStyles,
    layoutHints,
    entityOverrides,
    configKey,
  };
}

function inferNodeStyleRole(key: string): GraphStyleRole {
  const lower = key.toLowerCase();
  if (lower.includes("evidence")) {
    return "node.evidence";
  }
  if (lower.includes("tag")) {
    return "node.tag";
  }
  if (
    lower.includes("document") ||
    lower.includes("note") ||
    lower.includes("media")
  ) {
    return "node.document";
  }
  return "node.entity";
}

/**
 * Resolves the effective node radius for a layer/degree/entity style.
 *
 * @param input Layer, degree, entity type and optional entity id.
 * @param config Resolved Graph configuration.
 * @returns Clamped node radius in world units.
 */
export function resolveGraphNodeRadius(
  input: {
    readonly layer: "L0" | "L1";
    readonly degree: number;
    readonly entityType?: string;
    readonly entityId?: string;
  },
  config: ResolvedGraphCanvasConfig | GraphCanvasConfig,
): number {
  const nodeConfig = config.styles.node;
  const resolved =
    "nodeTypeStyles" in config || "entityOverrides" in config
      ? (config as ResolvedGraphCanvasConfig)
      : null;
  const entityOverride =
    resolved?.entityOverrides !== undefined && input.entityId !== undefined
      ? resolved.entityOverrides[input.entityId]
      : undefined;
  const nodeTypeStyle = resolved?.nodeTypeStyles;
  const role: GraphStyleRole =
    entityOverride?.role ??
    (input.entityType !== undefined
      ? (nodeTypeStyle?.[input.entityType]?.role ??
        inferNodeStyleRole(input.entityType))
      : input.layer === "L1"
        ? "node.entity"
        : "node.document");
  const typeStyle =
    entityOverride ??
    (input.entityType !== undefined
      ? (nodeTypeStyle?.[input.entityType] ??
        nodeTypeStyle?.[role] ??
        undefined)
      : nodeTypeStyle?.[role]);
  const baseSize =
    typeStyle?.size ??
    (input.layer === "L1" ? nodeConfig.l1Size : nodeConfig.l0Size);
  const degree = Number.isFinite(input.degree) ? Math.max(0, input.degree) : 0;
  const growth =
    nodeConfig.degreeScale > 0
      ? 1 + nodeConfig.degreeScale * Math.min(1, Math.sqrt(degree) / 8)
      : 1;
  const radius = baseSize * growth;
  return Math.max(nodeConfig.minSize, Math.min(nodeConfig.maxSize, radius));
}

/** Partial patch for {@link CanvasSurfaceConfig}. */
function normalizeInkBrushPatch(raw: unknown): InkBrushConfigPatch | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const result: {
    color?: GraphConfigColor;
    sizePx?: number;
    opacity?: number;
  } = {};
  const color = normalizeGraphConfigColor(raw.color);
  if (color !== undefined) {
    result.color = color;
  }
  const sizePx = normalizeBoundPatch(
    raw.sizePx,
    GRAPH_CONFIG_BOUNDS.canvas.inkSizePx,
  );
  if (sizePx !== undefined) {
    result.sizePx = sizePx;
  }
  const opacity = normalizeBoundPatch(
    raw.opacity,
    GRAPH_CONFIG_BOUNDS.canvas.inkOpacity,
  );
  if (opacity !== undefined) {
    result.opacity = opacity;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function normalizeInkPatch(raw: unknown): InkConfigPatch | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const result: {
    activeBrush?: InkBrushKind;
    brushes?: Partial<Record<InkBrushKind, InkBrushConfigPatch>>;
  } = {};
  if (
    typeof raw.activeBrush === "string" &&
    INK_BRUSH_KIND_SET.has(raw.activeBrush)
  ) {
    result.activeBrush = raw.activeBrush as InkBrushKind;
  }
  if (isPlainRecord(raw.brushes)) {
    const brushes: Partial<Record<InkBrushKind, InkBrushConfigPatch>> = {};
    let hasAny = false;
    for (const kind of INK_BRUSH_KINDS) {
      const brushPatch = normalizeInkBrushPatch(raw.brushes[kind]);
      if (brushPatch !== undefined) {
        brushes[kind] = brushPatch;
        hasAny = true;
      }
    }
    if (hasAny) {
      result.brushes = brushes;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Leniently normalizes a raw Canvas/Ink configuration patch.
 *
 * @param raw Raw partial Canvas configuration object.
 * @returns Safe sparse Canvas/Ink configuration patch.
 */
export function normalizeCanvasSurfaceConfigPatch(
  raw: unknown,
): CanvasSurfaceConfigPatch {
  if (!isPlainRecord(raw) || hasForbiddenKeyDeep(raw)) {
    return {};
  }
  const result: {
    gridSize?: number;
    showGrid?: boolean;
    snapToGrid?: boolean;
    defaultNodeSize?: number;
    defaultNodeColor?: GraphConfigColor;
    background?: GraphConfigColor;
    ink?: InkConfigPatch;
  } = {};
  const gridSize = normalizeBoundPatch(
    raw.gridSize,
    GRAPH_CONFIG_BOUNDS.canvas.gridSize,
  );
  if (gridSize !== undefined) {
    result.gridSize = gridSize;
  }
  if (typeof raw.showGrid === "boolean") {
    result.showGrid = raw.showGrid;
  }
  if (typeof raw.snapToGrid === "boolean") {
    result.snapToGrid = raw.snapToGrid;
  }
  const defaultNodeSize = normalizeBoundPatch(
    raw.defaultNodeSize,
    GRAPH_CONFIG_BOUNDS.canvas.defaultNodeSize,
  );
  if (defaultNodeSize !== undefined) {
    result.defaultNodeSize = defaultNodeSize;
  }
  const defaultNodeColor = normalizeGraphConfigColor(raw.defaultNodeColor);
  if (defaultNodeColor !== undefined) {
    result.defaultNodeColor = defaultNodeColor;
  }
  const background = normalizeGraphConfigColor(raw.background);
  if (background !== undefined) {
    result.background = background;
  }
  const ink = normalizeInkPatch(raw.ink);
  if (ink !== undefined) {
    result.ink = ink;
  }
  return Object.keys(result).length > 0 ? { schemaVersion: 1, ...result } : {};
}

/**
 * Strictly validates a Canvas/Ink configuration patch for IPC boundaries.
 *
 * @param raw Raw partial Canvas configuration object.
 * @returns Validation result with errors and validated patch.
 */
export function validateCanvasSurfaceConfigPatch(
  raw: unknown,
): CanvasSurfaceConfigValidationResult {
  const errors: string[] = [];
  if (!isPlainRecord(raw)) {
    return {
      valid: false,
      errors: ["canvas configuration must be a plain object."],
      value: {},
    };
  }
  if (hasForbiddenKeyDeep(raw)) {
    return {
      valid: false,
      errors: ["canvas configuration contains forbidden prototype key."],
      value: {},
    };
  }
  const value: {
    gridSize?: number;
    showGrid?: boolean;
    snapToGrid?: boolean;
    defaultNodeSize?: number;
    defaultNodeColor?: GraphConfigColor;
    background?: GraphConfigColor;
    ink?: InkConfigPatch;
  } = {};
  for (const field of ["gridSize", "defaultNodeSize"] as const) {
    const validated = validateBoundStrict(
      raw[field],
      GRAPH_CONFIG_BOUNDS.canvas[field],
      `canvas.${field}`,
      errors,
    );
    if (validated !== undefined) {
      value[field] = validated;
    }
  }
  for (const field of ["showGrid", "snapToGrid"] as const) {
    const rawBool = raw[field];
    if (rawBool === undefined) {
      continue;
    }
    if (typeof rawBool !== "boolean") {
      errors.push(`canvas.${field} must be a boolean.`);
    } else {
      value[field] = rawBool;
    }
  }
  for (const field of ["defaultNodeColor", "background"] as const) {
    const color = validateColorStrict(raw[field], `canvas.${field}`, errors);
    if (color !== undefined) {
      value[field] = color;
    }
  }
  if (raw.ink !== undefined) {
    const inkRec = validateKnownKeys(raw.ink, "canvas.ink", errors);
    if (inkRec !== null) {
      const ink: {
        activeBrush?: InkBrushKind;
        brushes?: Partial<Record<InkBrushKind, InkBrushConfigPatch>>;
      } = {};
      if (inkRec.activeBrush !== undefined) {
        if (
          typeof inkRec.activeBrush !== "string" ||
          !INK_BRUSH_KIND_SET.has(inkRec.activeBrush)
        ) {
          errors.push(
            `Unsupported canvas.ink.activeBrush: "${describeUnknown(inkRec.activeBrush)}".`,
          );
        } else {
          ink.activeBrush = inkRec.activeBrush as InkBrushKind;
        }
      }
      if (inkRec.brushes !== undefined) {
        const brushesRec = validateKnownKeys(
          inkRec.brushes,
          "canvas.ink.brushes",
          errors,
        );
        if (brushesRec !== null) {
          const brushes: Partial<Record<InkBrushKind, InkBrushConfigPatch>> =
            {};
          for (const kind of INK_BRUSH_KINDS) {
            const rawBrush = brushesRec[kind];
            if (rawBrush === undefined) {
              continue;
            }
            const brushRec = validateKnownKeys(
              rawBrush,
              `canvas.ink.brushes.${kind}`,
              errors,
            );
            if (brushRec === null) {
              continue;
            }
            const brush: {
              color?: GraphConfigColor;
              sizePx?: number;
              opacity?: number;
            } = {};
            const color = validateColorStrict(
              brushRec.color,
              `canvas.ink.brushes.${kind}.color`,
              errors,
            );
            if (color !== undefined) {
              brush.color = color;
            }
            const sizePx = validateBoundStrict(
              brushRec.sizePx,
              GRAPH_CONFIG_BOUNDS.canvas.inkSizePx,
              `canvas.ink.brushes.${kind}.sizePx`,
              errors,
            );
            if (sizePx !== undefined) {
              brush.sizePx = sizePx;
            }
            const opacity = validateBoundStrict(
              brushRec.opacity,
              GRAPH_CONFIG_BOUNDS.canvas.inkOpacity,
              `canvas.ink.brushes.${kind}.opacity`,
              errors,
            );
            if (opacity !== undefined) {
              brush.opacity = opacity;
            }
            if (Object.keys(brush).length > 0) {
              brushes[kind] = brush;
            }
          }
          if (Object.keys(brushes).length > 0) {
            ink.brushes = brushes;
          }
        }
      }
      if (Object.keys(ink).length > 0) {
        value.ink = ink;
      }
    }
  }
  if (errors.length > 0) {
    return { valid: false, errors, value: {} };
  }
  return {
    valid: true,
    errors: [],
    value: { schemaVersion: 1, ...value },
  };
}

/**
 * Merges a Canvas/Ink configuration patch into an existing patch.
 *
 * @param base Existing sparse patch.
 * @param patch Partial patch to merge.
 * @returns New merged sparse patch.
 */
export function mergeCanvasSurfaceConfigPatch(
  base: CanvasSurfaceConfigPatch | undefined,
  patch: CanvasSurfaceConfigPatch,
): CanvasSurfaceConfigPatch {
  const normalizedBase = normalizeCanvasSurfaceConfigPatch(base ?? {});
  const normalizedPatch = normalizeCanvasSurfaceConfigPatch(patch);
  if (
    normalizedPatch.schemaVersion === 1 &&
    Object.keys(normalizedPatch).length === 1
  ) {
    return normalizedPatch;
  }
  const inkBase = normalizedBase.ink;
  const inkPatch = normalizedPatch.ink;
  const mergedInk: InkConfigPatch | undefined =
    inkBase === undefined && inkPatch === undefined
      ? undefined
      : {
          ...(inkBase ?? {}),
          ...(inkPatch ?? {}),
          ...(inkBase?.brushes !== undefined || inkPatch?.brushes !== undefined
            ? {
                brushes: {
                  ...(inkBase?.brushes ?? {}),
                  ...(inkPatch?.brushes ?? {}),
                },
              }
            : {}),
        };
  return normalizeCanvasSurfaceConfigPatch({
    ...normalizedBase,
    ...normalizedPatch,
    ...(mergedInk !== undefined ? { ink: mergedInk } : {}),
  });
}

/**
 * Resolves full Canvas/Ink configuration with deterministic precedence:
 * built-in defaults < user profile < vault overrides < document overrides.
 *
 * @param options Layered Canvas patch inputs.
 * @returns Resolved Canvas/Ink configuration.
 */
export function resolveCanvasSurfaceConfig(
  options: {
    readonly user?: unknown;
    readonly vaultOverrides?: unknown;
    readonly documentOverrides?: unknown;
  } = {},
): CanvasSurfaceConfig {
  const patches = [
    normalizeCanvasSurfaceConfigPatch(options.user),
    normalizeCanvasSurfaceConfigPatch(options.vaultOverrides),
    normalizeCanvasSurfaceConfigPatch(options.documentOverrides),
  ];
  let gridSize = DEFAULT_CANVAS_SURFACE_CONFIG.gridSize;
  let showGrid = DEFAULT_CANVAS_SURFACE_CONFIG.showGrid;
  let snapToGrid = DEFAULT_CANVAS_SURFACE_CONFIG.snapToGrid;
  let defaultNodeSize = DEFAULT_CANVAS_SURFACE_CONFIG.defaultNodeSize;
  let defaultNodeColor = DEFAULT_CANVAS_SURFACE_CONFIG.defaultNodeColor;
  let background = DEFAULT_CANVAS_SURFACE_CONFIG.background;
  let activeBrush = DEFAULT_CANVAS_SURFACE_CONFIG.ink.activeBrush;
  const brushes: Record<InkBrushKind, InkBrushConfig> = {
    pen: { ...DEFAULT_CANVAS_SURFACE_CONFIG.ink.brushes.pen },
    highlighter: {
      ...DEFAULT_CANVAS_SURFACE_CONFIG.ink.brushes.highlighter,
    },
    eraser: { ...DEFAULT_CANVAS_SURFACE_CONFIG.ink.brushes.eraser },
  };
  for (const patch of patches) {
    if (patch.gridSize !== undefined) {
      gridSize = patch.gridSize;
    }
    if (patch.showGrid !== undefined) {
      showGrid = patch.showGrid;
    }
    if (patch.snapToGrid !== undefined) {
      snapToGrid = patch.snapToGrid;
    }
    if (patch.defaultNodeSize !== undefined) {
      defaultNodeSize = patch.defaultNodeSize;
    }
    if (patch.defaultNodeColor !== undefined) {
      defaultNodeColor = patch.defaultNodeColor;
    }
    if (patch.background !== undefined) {
      background = patch.background;
    }
    if (patch.ink?.activeBrush !== undefined) {
      activeBrush = patch.ink.activeBrush;
    }
    if (patch.ink?.brushes !== undefined) {
      for (const kind of INK_BRUSH_KINDS) {
        const brushPatch = patch.ink.brushes[kind];
        if (brushPatch !== undefined) {
          brushes[kind] = { ...brushes[kind], ...brushPatch };
        }
      }
    }
  }
  return {
    schemaVersion: 1,
    gridSize,
    showGrid,
    snapToGrid,
    defaultNodeSize,
    defaultNodeColor,
    background,
    ink: { activeBrush, brushes },
  };
}

/**
 * Merges a Graph configuration patch into an existing sparse patch.
 *
 * @param base Existing sparse Graph patch.
 * @param patch Partial Graph patch to merge.
 * @returns New merged sparse Graph patch.
 */
export function mergeGraphCanvasConfigPatch(
  base: GraphCanvasConfigPatch | undefined,
  patch: GraphCanvasConfigPatch,
): GraphCanvasConfigPatch {
  const normalizedBase = normalizeGraphCanvasConfigPatch(base ?? {});
  const normalizedPatch = normalizeGraphCanvasConfigPatch(patch);
  if (
    normalizedPatch.schemaVersion === 1 &&
    Object.keys(normalizedPatch).length === 1
  ) {
    return normalizedPatch;
  }
  const baseStyles = normalizedBase.styles ?? {};
  const patchStyles = normalizedPatch.styles ?? {};
  const styles: GraphStyleConfigPatch = {
    ...baseStyles,
    ...patchStyles,
    ...(baseStyles.roles !== undefined || patchStyles.roles !== undefined
      ? { roles: { ...(baseStyles.roles ?? {}), ...(patchStyles.roles ?? {}) } }
      : {}),
    ...(baseStyles.node !== undefined || patchStyles.node !== undefined
      ? { node: { ...(baseStyles.node ?? {}), ...(patchStyles.node ?? {}) } }
      : {}),
    ...(baseStyles.edge !== undefined || patchStyles.edge !== undefined
      ? {
          edge: {
            ...(baseStyles.edge ?? {}),
            ...(patchStyles.edge ?? {}),
            ...(baseStyles.edge?.dashes !== undefined ||
            patchStyles.edge?.dashes !== undefined
              ? {
                  dashes: {
                    ...(baseStyles.edge?.dashes ?? {}),
                    ...(patchStyles.edge?.dashes ?? {}),
                  },
                }
              : {}),
          },
        }
      : {}),
    ...(baseStyles.label !== undefined || patchStyles.label !== undefined
      ? { label: { ...(baseStyles.label ?? {}), ...(patchStyles.label ?? {}) } }
      : {}),
    ...(baseStyles.cluster !== undefined || patchStyles.cluster !== undefined
      ? {
          cluster: {
            ...(baseStyles.cluster ?? {}),
            ...(patchStyles.cluster ?? {}),
          },
        }
      : {}),
  };
  return normalizeGraphCanvasConfigPatch({
    ...normalizedBase,
    ...normalizedPatch,
    ...(Object.keys(styles).length > 0 ? { styles } : {}),
    ...(normalizedBase.physics !== undefined ||
    normalizedPatch.physics !== undefined
      ? {
          physics: {
            ...(normalizedBase.physics ?? {}),
            ...(normalizedPatch.physics ?? {}),
          },
        }
      : {}),
    ...(normalizedBase.background !== undefined ||
    normalizedPatch.background !== undefined
      ? {
          background: {
            ...(normalizedBase.background ?? {}),
            ...(normalizedPatch.background ?? {}),
          },
        }
      : {}),
  });
}

function validatePluginKey(
  key: string,
  label: string,
  errors: string[],
): boolean {
  if (
    !SAFE_PLUGIN_KEY_RE.test(key) ||
    key.includes("..") ||
    key.includes("/") ||
    key.includes("\\")
  ) {
    errors.push(`${label} has unsafe key "${key}".`);
    return false;
  }
  return true;
}

/**
 * Validates plugin-contributed node style defaults and layout hints.
 *
 * @param rawNodeStyleDefaults Raw `nodeStyleDefaults` manifest contribution.
 * @param rawLayoutHints Raw `layoutHints` manifest contribution.
 * @returns Validation errors and normalized safe contributions.
 */
export function validatePluginGraphDefaults(
  rawNodeStyleDefaults: unknown,
  rawLayoutHints: unknown,
): {
  readonly errors: readonly string[];
  readonly nodeStyleDefaults: Readonly<
    Record<string, PluginGraphNodeStyleDefault>
  >;
  readonly layoutHints: Readonly<Record<string, PluginGraphLayoutHint>>;
} {
  const errors: string[] = [];
  const nodeStyleDefaults: Record<string, PluginGraphNodeStyleDefault> = {};
  const layoutHints: Record<string, PluginGraphLayoutHint> = {};
  if (rawNodeStyleDefaults !== undefined) {
    const rec = validateKnownKeys(
      rawNodeStyleDefaults,
      "nodeStyleDefaults",
      errors,
    );
    if (rec !== null) {
      for (const [key, raw] of Object.entries(rec)) {
        if (!validatePluginKey(key, "nodeStyleDefaults", errors)) {
          continue;
        }
        if (!isPlainRecord(raw)) {
          errors.push(`nodeStyleDefaults["${key}"] must be an object.`);
          continue;
        }
        const entry: {
          role?: GraphStyleRole;
          color?: GraphConfigColor;
          size?: number;
          strokeWidth?: number;
          opacity?: number;
        } = {};
        if (raw.role !== undefined) {
          if (
            typeof raw.role !== "string" ||
            !GRAPH_STYLE_ROLE_SET.has(raw.role)
          ) {
            errors.push(
              `nodeStyleDefaults["${key}"].role must be a known graph style role.`,
            );
          } else {
            entry.role = raw.role as GraphStyleRole;
          }
        }
        const color = validateColorStrict(
          raw.color,
          `nodeStyleDefaults["${key}"].color`,
          errors,
        );
        if (color !== undefined) {
          entry.color = color;
        }
        const size = validateBoundStrict(
          raw.size,
          GRAPH_CONFIG_BOUNDS.plugin.nodeSize,
          `nodeStyleDefaults["${key}"].size`,
          errors,
        );
        if (size !== undefined) {
          entry.size = size;
        }
        const strokeWidth = validateBoundStrict(
          raw.strokeWidth,
          GRAPH_CONFIG_BOUNDS.plugin.strokeWidth,
          `nodeStyleDefaults["${key}"].strokeWidth`,
          errors,
        );
        if (strokeWidth !== undefined) {
          entry.strokeWidth = strokeWidth;
        }
        const opacity = validateBoundStrict(
          raw.opacity,
          GRAPH_CONFIG_BOUNDS.plugin.opacity,
          `nodeStyleDefaults["${key}"].opacity`,
          errors,
        );
        if (opacity !== undefined) {
          entry.opacity = opacity;
        }
        if (Object.keys(entry).length > 0) {
          nodeStyleDefaults[key] = entry;
        }
      }
    }
  }
  if (rawLayoutHints !== undefined) {
    const rec = validateKnownKeys(rawLayoutHints, "layoutHints", errors);
    if (rec !== null) {
      for (const [key, raw] of Object.entries(rec)) {
        if (!validatePluginKey(key, "layoutHints", errors)) {
          continue;
        }
        if (!isPlainRecord(raw)) {
          errors.push(`layoutHints["${key}"] must be an object.`);
          continue;
        }
        const entry: {
          role?: GraphStyleRole;
          repulsion?: number;
          linkDistance?: number;
          linkStrength?: number;
          centerStrength?: number;
          collisionRadius?: number;
          collisionStrength?: number;
          clusterPadding?: number;
        } = {};
        if (raw.role !== undefined) {
          if (
            typeof raw.role !== "string" ||
            !GRAPH_STYLE_ROLE_SET.has(raw.role)
          ) {
            errors.push(
              `layoutHints["${key}"].role must be a known graph style role.`,
            );
          } else {
            entry.role = raw.role as GraphStyleRole;
          }
        }
        for (const field of [
          "repulsion",
          "linkDistance",
          "linkStrength",
          "centerStrength",
          "collisionRadius",
          "collisionStrength",
        ] as const) {
          const validated = validateBoundStrict(
            raw[field],
            GRAPH_CONFIG_BOUNDS.physics[field],
            `layoutHints["${key}"].${field}`,
            errors,
          );
          if (validated !== undefined) {
            entry[field] = validated;
          }
        }
        const clusterPadding = validateBoundStrict(
          raw.clusterPadding,
          GRAPH_CONFIG_BOUNDS.cluster.padding,
          `layoutHints["${key}"].clusterPadding`,
          errors,
        );
        if (clusterPadding !== undefined) {
          entry.clusterPadding = clusterPadding;
        }
        if (Object.keys(entry).length > 0) {
          layoutHints[key] = entry;
        }
      }
    }
  }
  return { errors, nodeStyleDefaults, layoutHints };
}
