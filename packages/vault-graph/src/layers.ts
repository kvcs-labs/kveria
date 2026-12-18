import {
  Entity,
  type A11yAttributes,
  type IRenderer,
  type Scene,
} from "@vectojs/core";
import {
  GRAPH_EDGE_DASH_PATTERNS,
  PRESET_ACCENT_HEX_MAP,
  type AccentSeedId,
  type GraphCanvasConfig,
  type GraphEdgeDashStyle,
  type GraphStyleRole,
  type ResolvedGraphCanvasConfig,
  type VaultItemCustomization,
} from "@kveria/core";
import type {
  CanvasLayer,
  CanvasLayerContext,
  CanvasTheme,
  CanvasViewport,
  ViewportBounds,
} from "@kveria/canvas-surface";
import { computeLabelLodTier } from "./graph-data.ts";
import { resolveGraphRoleColor, resolveGraphThemeColor } from "./theme.ts";
import type { VaultGraphRuntime } from "./runtime.ts";
import type {
  PositionedGraphCluster,
  PositionedGraphEdge,
  PositionedGraphNode,
} from "./types.ts";

/** Stable layer identifiers registered by the Vault Graph surface. */
export const VAULT_GRAPH_LAYER_IDS = {
  clusters: "graph-clusters",
  edges: "graph-edges",
  nodes: "graph-nodes",
  labels: "graph-labels",
} as const;

const MAX_LABEL_METRIC_ENTRIES = 4096;
const labelWidthCache = new Map<string, number>();
let measureContext: CanvasRenderingContext2D | null = null;
let measureContextChecked = false;

interface CachedGraphImage {
  readonly image: HTMLImageElement;
  loaded: boolean;
  failed: boolean;
}

const imageCache = new Map<string, CachedGraphImage>();

/**
 * Clears cached canvas label metrics and loaded raster icons for deterministic
 * tests.
 */
export function clearGraphDrawingCaches(): void {
  labelWidthCache.clear();
  imageCache.clear();
}

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureContextChecked) {
    return measureContext;
  }
  measureContextChecked = true;
  try {
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(8, 8);
      const context = canvas.getContext("2d");
      if (context !== null) {
        measureContext = context as unknown as CanvasRenderingContext2D;
        return measureContext;
      }
    }
  } catch {
    // Fall through.
  }
  try {
    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (context !== null) {
        measureContext = context;
        return measureContext;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function measureTextWidth(text: string, font: string): number {
  const key = `${font}\u0000${text}`;
  const cached = labelWidthCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  let width: number | null = null;
  const context = getMeasureContext();
  if (context !== null) {
    try {
      context.font = font;
      const measured = context.measureText(text).width;
      if (Number.isFinite(measured) && measured >= 0) {
        width = measured;
      }
    } catch {
      width = null;
    }
  }
  if (width === null) {
    const match = /(\d+(?:\.\d+)?)px/.exec(font);
    const size = match !== null ? Number(match[1]) : 12;
    width = [...text].length * size * 0.56;
  }
  if (labelWidthCache.size >= MAX_LABEL_METRIC_ENTRIES) {
    labelWidthCache.clear();
  }
  labelWidthCache.set(key, width);
  return width;
}

function parseHexColor(color: string): {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
} | null {
  const trimmed = color.trim();
  const match = /^#([0-9a-f]{3,8})$/i.exec(trimmed);
  if (match === null) {
    return null;
  }
  const hex = match[1] ?? "";
  if (hex.length === 3 || hex.length === 4) {
    const r = Number.parseInt(`${hex[0]}${hex[0]}`, 16);
    const g = Number.parseInt(`${hex[1]}${hex[1]}`, 16);
    const b = Number.parseInt(`${hex[2]}${hex[2]}`, 16);
    const a =
      hex.length === 4 ? Number.parseInt(`${hex[3]}${hex[3]}`, 16) / 255 : 1;
    return { r, g, b, a };
  }
  if (hex.length === 6 || hex.length === 8) {
    const r = Number.parseInt(hex.slice(0, 2), 16);
    const g = Number.parseInt(hex.slice(2, 4), 16);
    const b = Number.parseInt(hex.slice(4, 6), 16);
    const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  return null;
}

function parseRgbColor(color: string): {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
} | null {
  const match = /^rgba?\(([^)]+)\)$/i.exec(color.trim());
  if (match === null) {
    return null;
  }
  const body = match[1] ?? "";
  const parts = body.includes(",")
    ? body.split(",").map((part) => part.trim())
    : body
        .replace(/\//g, " ")
        .split(/\s+/)
        .filter((part) => part.length > 0);
  if (parts.length < 3) {
    return null;
  }
  const r = Number(parts[0]);
  const g = Number(parts[1]);
  const b = Number(parts[2]);
  const a = parts[3] !== undefined ? Number(parts[3]) : 1;
  if (
    !Number.isFinite(r) ||
    !Number.isFinite(g) ||
    !Number.isFinite(b) ||
    !Number.isFinite(a)
  ) {
    return null;
  }
  return { r, g, b, a };
}

function withAlpha(color: string, alpha: number): string {
  const safeAlpha = Math.max(0, Math.min(1, alpha));
  const parsed = parseHexColor(color) ?? parseRgbColor(color);
  if (parsed === null) {
    return color;
  }
  const r = Math.round(Math.max(0, Math.min(255, parsed.r)));
  const g = Math.round(Math.max(0, Math.min(255, parsed.g)));
  const b = Math.round(Math.max(0, Math.min(255, parsed.b)));
  const a = Math.round(parsed.a * safeAlpha * 1000) / 1000;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * Resolves an accent seed or hex tint token to a concrete canvas color.
 *
 * @param tint Preset accent seed, `#rrggbb` hex color, or `default`.
 * @param theme Resolved canvas theme used for fallback mapping when needed.
 * @returns Concrete color string, or `null` for the `default`/invalid tint.
 */
export function resolveGraphTintColor(
  tint: AccentSeedId | "default",
  theme: CanvasTheme,
): string | null {
  if (tint === "default") {
    return null;
  }
  const preset = (PRESET_ACCENT_HEX_MAP as Readonly<Record<string, string>>)[
    tint
  ];
  if (preset !== undefined) {
    return preset;
  }
  if (/^#[0-9a-f]{3,8}$/i.test(tint)) {
    return tint;
  }
  return theme.paint.accent;
}

function uiFont(theme: CanvasTheme, sizePx: number, weight?: number): string {
  return `${weight !== undefined ? `${weight} ` : ""}${sizePx}px ${theme.fonts.uiFamily}`;
}

function roleColor(
  config: Pick<GraphCanvasConfig, "styles">,
  role: GraphStyleRole,
  theme: CanvasTheme,
): string {
  return resolveGraphRoleColor(role, config, theme);
}

function edgeDashPattern(style: GraphEdgeDashStyle): readonly number[] | null {
  return GRAPH_EDGE_DASH_PATTERNS[style];
}

function resolveNodeRole(
  config: ResolvedGraphCanvasConfig,
  node: PositionedGraphNode,
): GraphStyleRole {
  const entityId = String(node.entity.id);
  const typeStyle =
    config.entityOverrides[entityId] ??
    config.nodeTypeStyles[node.entity.type] ??
    config.nodeTypeStyles[
      node.entity.type === "Evidence"
        ? "node.evidence"
        : node.entity.type === "Tag"
          ? "node.tag"
          : node.layer === "L1"
            ? "node.entity"
            : "node.document"
    ];
  if (typeStyle?.role !== undefined) {
    return typeStyle.role;
  }
  if (node.entity.type === "Evidence") {
    return "node.evidence";
  }
  if (node.entity.type === "Tag") {
    return "node.tag";
  }
  return node.layer === "L1" ? "node.entity" : "node.document";
}

function fillCenteredText(
  renderer: IRenderer,
  text: string,
  centerX: number,
  baselineY: number,
  font: string,
  color: string,
): void {
  const width = measureTextWidth(text, font);
  renderer.fillText(text, centerX - width / 2, baselineY, font, color);
}

function drawDashedLine(
  renderer: IRenderer,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width: number,
  pattern: readonly number[],
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (length <= 0.0001) {
    return;
  }
  const unitX = dx / length;
  const unitY = dy / length;
  renderer.beginPath();
  let position = 0;
  let patternIndex = 0;
  let drawing = true;
  while (position < length) {
    const raw = pattern[patternIndex % pattern.length] ?? 0;
    const segmentLength = Math.max(0.5, raw);
    const end = Math.min(length, position + segmentLength);
    if (drawing) {
      renderer.moveTo(x1 + unitX * position, y1 + unitY * position);
      renderer.lineTo(x1 + unitX * end, y1 + unitY * end);
    }
    position = end;
    patternIndex += 1;
    drawing = !drawing;
  }
  renderer.stroke(color, width);
}

function drawDashedCircle(
  renderer: IRenderer,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  width: number,
  pattern: readonly number[],
): void {
  if (radius <= 0) {
    return;
  }
  const circumference = 2 * Math.PI * radius;
  let position = 0;
  let patternIndex = 0;
  let drawing = true;
  while (position < circumference) {
    const raw = pattern[patternIndex % pattern.length] ?? 0;
    const segment = Math.max(0.5, raw);
    const end = Math.min(circumference, position + segment);
    if (drawing) {
      const startAngle = (position / circumference) * Math.PI * 2 - Math.PI / 2;
      const endAngle = (end / circumference) * Math.PI * 2 - Math.PI / 2;
      renderer.beginPath();
      renderer.arc(cx, cy, radius, startAngle, endAngle, false);
      renderer.stroke(color, width);
    }
    position = end;
    patternIndex += 1;
    drawing = !drawing;
  }
}

function boundsIntersect(a: ViewportBounds, b: ViewportBounds): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

function nodeWorldBounds(node: PositionedGraphNode): ViewportBounds {
  const pad = node.radius + 6;
  return {
    x: node.x - pad,
    y: node.y - pad,
    width: pad * 2,
    height: pad * 2,
  };
}

function edgeWorldBounds(edge: PositionedGraphEdge): ViewportBounds {
  const minX = Math.min(edge.x1, edge.x2) - 12;
  const minY = Math.min(edge.y1, edge.y2) - 12;
  return {
    x: minX,
    y: minY,
    width: Math.max(edge.x1, edge.x2) + 12 - minX,
    height: Math.max(edge.y1, edge.y2) + 12 - minY,
  };
}

function clusterWorldBounds(cluster: PositionedGraphCluster): ViewportBounds {
  return {
    x: cluster.x - 8,
    y: cluster.y - 8,
    width: cluster.width + 16,
    height: cluster.height + 16,
  };
}

function computeProjectionBounds(
  runtime: VaultGraphRuntime,
): ViewportBounds | null {
  const projection = runtime.getProjection();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of projection.nodes) {
    minX = Math.min(minX, node.x - node.radius);
    minY = Math.min(minY, node.y - node.radius);
    maxX = Math.max(maxX, node.x + node.radius);
    maxY = Math.max(maxY, node.y + node.radius);
  }
  for (const cluster of projection.clusters) {
    minX = Math.min(minX, cluster.x);
    minY = Math.min(minY, cluster.y);
    maxX = Math.max(maxX, cluster.x + cluster.width);
    maxY = Math.max(maxY, cluster.y + cluster.height);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return null;
  }
  return {
    x: minX - 16,
    y: minY - 16,
    width: Math.max(1, maxX - minX + 32),
    height: Math.max(1, maxY - minY + 32),
  };
}

type DrawEntityLayer = "clusters" | "edges" | "nodes" | "labels";

abstract class GraphLayerEntity extends Entity {
  protected readonly runtime: VaultGraphRuntime;
  protected theme: CanvasTheme | null = null;
  protected viewport: CanvasViewport | null = null;
  protected readonly layerKind: DrawEntityLayer;

  constructor(
    runtime: VaultGraphRuntime,
    layerKind: DrawEntityLayer,
    id: string,
  ) {
    super(id);
    this.runtime = runtime;
    this.layerKind = layerKind;
    this.interactive = false;
    this.a11yProjection = "never";
    this.a11yHidden = true;
  }

  setTheme(theme: CanvasTheme): void {
    this.theme = theme;
  }

  setViewport(viewport: CanvasViewport): void {
    this.viewport = viewport;
  }

  override getA11yAttributes(): A11yAttributes {
    return {
      tag: "div",
      role: "presentation",
      pointerEvents: "none",
    };
  }

  override getBounds(): ViewportBounds | null {
    return null;
  }

  override isPointInside(): boolean {
    return false;
  }

  override render(renderer: IRenderer): void {
    const theme = this.theme;
    const viewport = this.viewport ?? this.runtime.viewport;
    if (theme === null || viewport.width <= 0 || viewport.height <= 0) {
      return;
    }
    const visibleWorld = viewport.getVisibleWorldBounds();
    const cullBounds: ViewportBounds = {
      x: visibleWorld.x - 32 / viewport.zoom,
      y: visibleWorld.y - 32 / viewport.zoom,
      width: visibleWorld.width + 64 / viewport.zoom,
      height: visibleWorld.height + 64 / viewport.zoom,
    };
    renderer.save();
    renderer.translate(viewport.panX, viewport.panY);
    renderer.scale(viewport.zoom, viewport.zoom);
    this.paint(renderer, theme, viewport, cullBounds);
    renderer.restore();
    renderer.flush();
  }

  protected abstract paint(
    renderer: IRenderer,
    theme: CanvasTheme,
    viewport: CanvasViewport,
    cullBounds: ViewportBounds,
  ): void;
}

class GraphClusterEntity extends GraphLayerEntity {
  constructor(runtime: VaultGraphRuntime) {
    super(runtime, "clusters", VAULT_GRAPH_LAYER_IDS.clusters);
  }

  protected override paint(
    renderer: IRenderer,
    theme: CanvasTheme,
    viewport: CanvasViewport,
    cullBounds: ViewportBounds,
  ): void {
    const projection = this.runtime.getProjection();
    if (projection.clusters.length === 0) {
      return;
    }
    const config = this.runtime.getGraphConfig();
    const clusterStyle = config.styles.cluster;
    const labelStyle = config.styles.label;
    const lodTier = computeLabelLodTier(viewport.zoom, labelStyle);
    for (const cluster of projection.clusters) {
      if (!boundsIntersect(clusterWorldBounds(cluster), cullBounds)) {
        continue;
      }
      const tint = resolveGraphTintColor(
        cluster.colorToken ?? "default",
        theme,
      );
      const fill =
        tint !== null
          ? withAlpha(tint, clusterStyle.fillOpacity)
          : cluster.kind === "file_group"
            ? withAlpha(
                roleColor(config, "cluster.fileGroup", theme),
                clusterStyle.fillOpacity,
              )
            : withAlpha(
                roleColor(config, "cluster.default", theme),
                clusterStyle.neutralFillOpacity,
              );
      const stroke =
        tint !== null
          ? withAlpha(tint, clusterStyle.strokeOpacity)
          : withAlpha(
              roleColor(
                config,
                cluster.kind === "file_group"
                  ? "cluster.fileGroup"
                  : "cluster.folder",
                theme,
              ),
              clusterStyle.strokeOpacity,
            );
      const strokeWidth = clusterStyle.strokeWidth;
      renderer.beginPath();
      renderer.roundRect(
        cluster.x,
        cluster.y,
        cluster.width,
        cluster.height,
        clusterStyle.cornerRadius,
      );
      renderer.fill(fill);
      if (cluster.kind === "folder") {
        const dashPattern = [4, 4];
        const x = cluster.x;
        const y = cluster.y;
        const right = cluster.x + cluster.width;
        const bottom = cluster.y + cluster.height;
        drawDashedLine(
          renderer,
          x,
          y,
          right,
          y,
          stroke,
          strokeWidth,
          dashPattern,
        );
        drawDashedLine(
          renderer,
          right,
          y,
          right,
          bottom,
          stroke,
          strokeWidth,
          dashPattern,
        );
        drawDashedLine(
          renderer,
          right,
          bottom,
          x,
          bottom,
          stroke,
          strokeWidth,
          dashPattern,
        );
        drawDashedLine(
          renderer,
          x,
          bottom,
          x,
          y,
          stroke,
          strokeWidth,
          dashPattern,
        );
      } else {
        renderer.stroke(stroke, strokeWidth);
      }
      if (lodTier !== "low") {
        renderer.fillText(
          cluster.label,
          cluster.x + 10,
          cluster.y + 14,
          uiFont(theme, labelStyle.clusterSize, 600),
          roleColor(config, "label.cluster", theme),
        );
      }
    }
  }
}

class GraphEdgeEntity extends GraphLayerEntity {
  constructor(runtime: VaultGraphRuntime) {
    super(runtime, "edges", VAULT_GRAPH_LAYER_IDS.edges);
  }

  protected override paint(
    renderer: IRenderer,
    theme: CanvasTheme,
    viewport: CanvasViewport,
    cullBounds: ViewportBounds,
  ): void {
    const projection = this.runtime.getProjection();
    const config = this.runtime.getGraphConfig();
    const edgeStyle = config.styles.edge;
    const labelStyle = config.styles.label;
    const hoveredId = this.runtime.getHoveredEntityId();
    const lodTier = computeLabelLodTier(viewport.zoom, labelStyle);
    for (const edge of projection.edges) {
      if (!boundsIntersect(edgeWorldBounds(edge), cullBounds)) {
        continue;
      }
      const isHighlighted =
        hoveredId !== null &&
        (edge.sourceId === hoveredId || edge.targetId === hoveredId);
      const isDimmed = hoveredId !== null && !isHighlighted;
      const isInvalidated = edge.tmsStatus === "INVALIDATED";
      const isNeedsReview = edge.tmsStatus === "NEEDS_REVIEW";
      const role: GraphStyleRole = isInvalidated
        ? "edge.validation.invalidated"
        : isNeedsReview
          ? "edge.validation.needsReview"
          : isHighlighted
            ? "edge.highlight"
            : edge.edgeKind === "tagged"
              ? "edge.tag"
              : edge.edgeKind === "citation"
                ? "edge.citation"
                : edge.edgeKind === "identity_link"
                  ? "edge.identityLink"
                  : edge.edgeKind === "assertion"
                    ? "edge.assertion"
                    : edge.edgeKind === "doc_link"
                      ? "edge.docLink"
                      : "edge.validation.valid";
      const baseColor = roleColor(config, role, theme);
      const alpha = isDimmed
        ? edgeStyle.dimmedOpacity
        : isInvalidated
          ? edgeStyle.invalidatedOpacity
          : isHighlighted
            ? edgeStyle.highlightedOpacity
            : edgeStyle.opacity;
      const color = withAlpha(baseColor, alpha);
      const width = isHighlighted
        ? edgeStyle.highlightedWidth
        : isNeedsReview
          ? edgeStyle.needsReviewWidth
          : edgeStyle.width;
      const dashStyle = isInvalidated
        ? edgeStyle.dashes.invalidated
        : isNeedsReview
          ? edgeStyle.dashes.needsReview
          : edge.edgeKind === "tagged"
            ? edgeStyle.dashes.tag
            : edge.edgeKind === "citation"
              ? edgeStyle.dashes.citation
              : edge.edgeKind === "identity_link"
                ? edgeStyle.dashes.identityLink
                : edge.edgeKind === "doc_link"
                  ? edgeStyle.dashes.docLink
                  : edgeStyle.dashes.assertion;
      const dashPattern = edgeDashPattern(dashStyle);
      if (dashPattern !== null) {
        drawDashedLine(
          renderer,
          edge.x1,
          edge.y1,
          edge.x2,
          edge.y2,
          color,
          width,
          dashPattern,
        );
      } else {
        renderer.beginPath();
        renderer.moveTo(edge.x1, edge.y1);
        renderer.lineTo(edge.x2, edge.y2);
        renderer.stroke(color, width);
      }
      const midX = (edge.x1 + edge.x2) / 2;
      const midY = (edge.y1 + edge.y2) / 2;
      if (isInvalidated) {
        const danger = withAlpha(
          roleColor(config, "edge.validation.invalidated", theme),
          isDimmed ? 0.25 : 0.85,
        );
        renderer.beginPath();
        renderer.moveTo(midX - 5, midY - 5);
        renderer.lineTo(midX + 5, midY + 5);
        renderer.moveTo(midX + 5, midY - 5);
        renderer.lineTo(midX - 5, midY + 5);
        renderer.stroke(danger, 1.6);
      }
      if (lodTier === "high") {
        const labelColor = isInvalidated
          ? roleColor(config, "edge.validation.invalidated", theme)
          : isNeedsReview
            ? roleColor(config, "edge.validation.needsReview", theme)
            : roleColor(config, "label.edge", theme);
        const font = uiFont(theme, labelStyle.edgeSize);
        fillCenteredText(
          renderer,
          edge.predicate,
          midX,
          midY - 4,
          font,
          withAlpha(labelColor, isDimmed ? 0.3 : 0.9),
        );
        if (isInvalidated) {
          const widthPx = measureTextWidth(edge.predicate, font);
          renderer.beginPath();
          renderer.moveTo(midX - widthPx / 2, midY - 7);
          renderer.lineTo(midX + widthPx / 2, midY - 7);
          renderer.stroke(withAlpha(labelColor, isDimmed ? 0.3 : 0.85), 1);
        }
      }
    }
  }
}

function getOrLoadImage(
  dataUrl: string,
  runtime: VaultGraphRuntime,
): HTMLImageElement | null {
  const cached = imageCache.get(dataUrl);
  if (cached !== undefined) {
    return cached.loaded ? cached.image : null;
  }
  if (typeof Image === "undefined") {
    return null;
  }
  try {
    const image = new Image();
    const entry: CachedGraphImage = { image, loaded: false, failed: false };
    imageCache.set(dataUrl, entry);
    image.onload = () => {
      entry.loaded = true;
      runtime.requestRedraw("graph-image-loaded");
    };
    image.onerror = () => {
      entry.failed = true;
    };
    image.src = dataUrl;
    return null;
  } catch {
    return null;
  }
}

class GraphNodeEntity extends GraphLayerEntity {
  constructor(runtime: VaultGraphRuntime) {
    super(runtime, "nodes", VAULT_GRAPH_LAYER_IDS.nodes);
  }

  protected override paint(
    renderer: IRenderer,
    theme: CanvasTheme,
    viewport: CanvasViewport,
    cullBounds: ViewportBounds,
  ): void {
    const projection = this.runtime.getProjection();
    const config = this.runtime.getGraphConfig();
    const nodeStyle = config.styles.node;
    const hoveredId = this.runtime.getHoveredEntityId();
    const keyboardFocusedId = this.runtime.getKeyboardFocusedEntityId();
    const focusedId = this.runtime.getFilters().focusedEntityId;
    const activeNodeId = this.runtime.getActiveNodeId();
    const hoverNeighbors =
      hoveredId !== null ? this.runtime.getNeighborIds(hoveredId) : null;
    void viewport;
    for (const node of projection.nodes) {
      if (!boundsIntersect(nodeWorldBounds(node), cullBounds)) {
        continue;
      }
      const entityId = String(node.entity.id);
      const isActive =
        (node.targetNodeId !== undefined &&
          node.targetNodeId === activeNodeId) ||
        entityId === focusedId;
      const isHoveredOrNeighbor =
        hoveredId !== null &&
        (entityId === hoveredId || hoverNeighbors?.has(entityId) === true);
      const isDimmed = hoveredId !== null && !isHoveredOrNeighbor;
      const role = resolveNodeRole(config, node);
      const typeStyle =
        config.entityOverrides[entityId] ??
        config.nodeTypeStyles[node.entity.type] ??
        config.nodeTypeStyles[role];
      const effectiveOpacity =
        (isDimmed ? 0.35 : 1) * nodeStyle.opacity * (typeStyle?.opacity ?? 1);
      const tintColor = resolveGraphTintColor(node.tint, theme);
      const styleColor =
        typeStyle?.color !== undefined
          ? resolveGraphThemeColor(typeStyle.color, theme)
          : null;
      const roleFill = roleColor(config, role, theme);
      const fillBase = isActive
        ? roleColor(config, "node.selection", theme)
        : (tintColor ?? styleColor ?? roleFill);
      const strokeBase = isActive
        ? roleColor(config, "node.highlight", theme)
        : (tintColor ?? styleColor ?? roleColor(config, role, theme));
      const fillAlpha = isDimmed
        ? 0.35
        : !isActive &&
            (tintColor !== null ||
              styleColor !== null ||
              role !== "node.document")
          ? nodeStyle.tintFillOpacity
          : nodeStyle.neutralFillOpacity;
      if (isActive) {
        renderer.fillCircle(
          node.x,
          node.y,
          node.radius + 6,
          withAlpha(
            roleColor(config, "node.highlight", theme),
            0.16 * effectiveOpacity,
          ),
          1,
        );
      }
      renderer.fillCircle(
        node.x,
        node.y,
        isActive ? node.radius + 2 : node.radius,
        withAlpha(fillBase, fillAlpha * (isDimmed ? 1 : 1)),
        1,
      );
      const strokeColor = withAlpha(strokeBase, effectiveOpacity);
      const strokeWidth = isActive
        ? nodeStyle.activeStrokeWidth
        : (typeStyle?.strokeWidth ?? nodeStyle.strokeWidth);
      if (node.layer === "L1") {
        drawDashedCircle(
          renderer,
          node.x,
          node.y,
          isActive ? node.radius + 2 : node.radius,
          strokeColor,
          strokeWidth,
          [3, 2],
        );
      } else {
        renderer.beginPath();
        renderer.arc(
          node.x,
          node.y,
          isActive ? node.radius + 2 : node.radius,
          0,
          Math.PI * 2,
        );
        renderer.stroke(strokeColor, strokeWidth);
      }
      const customization: VaultItemCustomization | undefined =
        node.itemPath !== undefined
          ? this.runtime.getItemCustomization(node.itemPath)
          : undefined;
      if (
        customization?.iconKind === "emoji" &&
        customization.iconValue !== undefined
      ) {
        fillCenteredText(
          renderer,
          customization.iconValue,
          node.x,
          node.y + 4,
          uiFont(theme, 12),
          roleColor(config, "label.default", theme),
        );
      } else if (
        customization?.iconKind === "image" &&
        customization.iconValue !== undefined
      ) {
        const image = getOrLoadImage(customization.iconValue, this.runtime);
        if (image !== null) {
          renderer.drawImage(image, node.x - 7, node.y - 7, 14, 14);
        }
      }
      if (node.pinned) {
        renderer.fillCircle(
          node.x + node.radius * 0.72,
          node.y - node.radius * 0.72,
          4,
          roleColor(config, "node.highlight", theme),
          1,
        );
        renderer.beginPath();
        renderer.arc(
          node.x + node.radius * 0.72,
          node.y - node.radius * 0.72,
          4,
          0,
          Math.PI * 2,
        );
        renderer.stroke(theme.paint.background, 1.2);
      }
      if (entityId === keyboardFocusedId) {
        renderer.beginPath();
        renderer.arc(node.x, node.y, node.radius + 7, 0, Math.PI * 2);
        renderer.stroke(theme.paint.focusRing, 2);
      }
    }
  }
}

class GraphLabelEntity extends GraphLayerEntity {
  constructor(runtime: VaultGraphRuntime) {
    super(runtime, "labels", VAULT_GRAPH_LAYER_IDS.labels);
  }

  protected override paint(
    renderer: IRenderer,
    theme: CanvasTheme,
    viewport: CanvasViewport,
    cullBounds: ViewportBounds,
  ): void {
    const projection = this.runtime.getProjection();
    const config = this.runtime.getGraphConfig();
    const labelStyle = config.styles.label;
    const lodTier = computeLabelLodTier(viewport.zoom, labelStyle);
    const hoveredId = this.runtime.getHoveredEntityId();
    const focusedId = this.runtime.getFilters().focusedEntityId;
    const activeNodeId = this.runtime.getActiveNodeId();
    const hoverNeighbors =
      hoveredId !== null ? this.runtime.getNeighborIds(hoveredId) : null;
    for (const node of projection.nodes) {
      const entityId = String(node.entity.id);
      const isActive =
        (node.targetNodeId !== undefined &&
          node.targetNodeId === activeNodeId) ||
        entityId === focusedId;
      const isHoveredOrNeighbor =
        hoveredId !== null &&
        (entityId === hoveredId || hoverNeighbors?.has(entityId) === true);
      if (lodTier === "low" && !isActive && !isHoveredOrNeighbor) {
        continue;
      }
      if (!boundsIntersect(nodeWorldBounds(node), cullBounds)) {
        continue;
      }
      const isDimmed = hoveredId !== null && !isHoveredOrNeighbor;
      const maxChars = labelStyle.maxChars;
      const label =
        node.label.length > maxChars
          ? `${node.label.slice(0, Math.max(1, maxChars - 1))}…`
          : node.label;
      fillCenteredText(
        renderer,
        label,
        node.x,
        node.y + node.radius + 13,
        uiFont(theme, labelStyle.nodeSize, isActive ? 700 : 500),
        withAlpha(
          roleColor(config, "label.default", theme),
          isDimmed ? 0.35 : 1,
        ),
      );
    }
  }
}

abstract class BaseGraphLayer implements CanvasLayer {
  public readonly id: string;
  public readonly order: number;
  public readonly hitTestPriority: number;
  public readonly interactive: boolean;
  public visible = true;
  public readonly entity: GraphLayerEntity;
  private readonly runtime: VaultGraphRuntime;
  private readonly drawKind: DrawEntityLayer;
  private mountedScene: Scene | null = null;

  constructor(
    runtime: VaultGraphRuntime,
    drawKind: DrawEntityLayer,
    id: string,
    order: number,
    hitTestPriority: number,
    interactive: boolean,
  ) {
    this.runtime = runtime;
    this.drawKind = drawKind;
    this.id = id;
    this.order = order;
    this.hitTestPriority = hitTestPriority;
    this.interactive = interactive;
    this.entity = this.createEntity();
  }

  private createEntity(): GraphLayerEntity {
    switch (this.drawKind) {
      case "clusters":
        return new GraphClusterEntity(this.runtime);
      case "edges":
        return new GraphEdgeEntity(this.runtime);
      case "nodes":
        return new GraphNodeEntity(this.runtime);
      case "labels":
        return new GraphLabelEntity(this.runtime);
    }
  }

  public mount(scene: Scene, context: CanvasLayerContext): void {
    this.entity.setViewport(context.viewport);
    this.entity.setTheme(context.theme);
    if (this.mountedScene === scene) {
      return;
    }
    if (this.mountedScene !== null) {
      this.mountedScene.remove(this.entity);
    }
    scene.add(this.entity);
    this.mountedScene = scene;
  }

  public unmount(scene: Scene): void {
    if (this.mountedScene === scene) {
      scene.remove(this.entity);
      this.mountedScene = null;
    }
  }

  public getWorldBounds(): ViewportBounds | null {
    return computeProjectionBounds(this.runtime);
  }

  public updateTheme(theme: CanvasTheme): void {
    this.entity.setTheme(theme);
  }

  public updateViewport(viewport: CanvasViewport): void {
    this.entity.setViewport(viewport);
  }

  public dispose(): void {
    this.entity.destroy();
    this.mountedScene = null;
  }
}

class GraphClusterLayer extends BaseGraphLayer {
  constructor(runtime: VaultGraphRuntime) {
    super(runtime, "clusters", VAULT_GRAPH_LAYER_IDS.clusters, 0, 10, false);
  }
}

class GraphEdgeLayer extends BaseGraphLayer {
  constructor(runtime: VaultGraphRuntime) {
    super(runtime, "edges", VAULT_GRAPH_LAYER_IDS.edges, 10, 20, true);
  }
}

class GraphNodeLayer extends BaseGraphLayer {
  constructor(runtime: VaultGraphRuntime) {
    super(runtime, "nodes", VAULT_GRAPH_LAYER_IDS.nodes, 20, 30, true);
  }
}

class GraphLabelLayer extends BaseGraphLayer {
  constructor(runtime: VaultGraphRuntime) {
    super(runtime, "labels", VAULT_GRAPH_LAYER_IDS.labels, 30, 40, false);
  }
}

/**
 * Creates the VectoJS-compatible canvas layers for a Vault Graph runtime in
 * deterministic draw order: cluster hulls, edges, nodes, then labels.
 *
 * @param runtime Graph runtime providing projection and live interaction state.
 * @returns Ordered canvas layers ready for `CanvasSurface`.
 */
export function createVaultGraphLayers(
  runtime: VaultGraphRuntime,
): CanvasLayer[] {
  return [
    new GraphClusterLayer(runtime),
    new GraphEdgeLayer(runtime),
    new GraphNodeLayer(runtime),
    new GraphLabelLayer(runtime),
  ];
}
