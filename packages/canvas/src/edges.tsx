import type { ReactNode } from "react";
import {
  BaseEdge,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  type EdgeProps,
  type EdgeTypes,
} from "@xyflow/react";
import {
  readCanvasGeneratedProvenance,
  readCanvasMotionFrameExtension,
} from "./motion.ts";
import type { CanvasEdge } from "./types.ts";

/** Data attached to every Canvas React Flow edge. */
export interface CanvasFlowEdgeData extends Record<string, unknown> {
  /** Canonical or derived Canvas edge record. */
  readonly documentEdge: CanvasEdge;
  /** Resolved React Flow path type key. */
  readonly pathType: string;
  /** Optional derived draw-on progress in `[0, 1]`. */
  readonly drawProgress?: number;
  /** Whether this edge is live-generated and therefore read-only. */
  readonly generatedLive?: boolean;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.max(0, Math.min(1, value));
}

/**
 * Custom Canvas edge path renderer supporting deterministic `drawProgress`
 * previews via normalized SVG `pathLength` plus a sane label/arrow layout.
 *
 * @param props React Flow edge props.
 * @returns Base edge with label, optional partial dash progress and test attrs.
 */
export function CanvasMotionEdge(props: EdgeProps): ReactNode {
  const {
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    style,
    markerEnd,
    markerStart,
    label,
    labelStyle,
    labelShowBg,
    labelBgStyle,
    labelBgPadding,
    labelBgBorderRadius,
    interactionWidth,
    data,
  } = props;
  const info = data as CanvasFlowEdgeData | undefined;
  const pathType = info?.pathType ?? "default";
  const pathResult =
    pathType === "straight"
      ? getStraightPath({
          sourceX,
          sourceY,
          targetX,
          targetY,
        })
      : pathType === "step" || pathType === "smoothstep"
        ? getSmoothStepPath({
            sourceX,
            sourceY,
            sourcePosition,
            targetX,
            targetY,
            targetPosition,
            borderRadius: pathType === "step" ? 0 : 8,
          })
        : getBezierPath({
            sourceX,
            sourceY,
            sourcePosition,
            targetX,
            targetY,
            targetPosition,
          });
  const path = pathResult[0];
  const labelX = pathResult[1];
  const labelY = pathResult[2];
  const rawProgress =
    info?.drawProgress ??
    readCanvasMotionFrameExtension(info?.documentEdge?.extensions)
      ?.drawProgress;
  const progress =
    typeof rawProgress === "number" ? clamp01(rawProgress) : undefined;
  const generatedLive =
    info?.generatedLive === true ||
    readCanvasGeneratedProvenance(info?.documentEdge?.extensions)?.mode ===
      "live";
  const pathStyle =
    progress !== undefined && progress < 1
      ? { ...style, strokeDasharray: `${progress} 1` }
      : style;
  return (
    <BaseEdge
      id={id}
      path={path}
      label={label}
      labelX={labelX}
      labelY={labelY}
      labelStyle={labelStyle}
      labelShowBg={labelShowBg}
      labelBgStyle={labelBgStyle}
      labelBgPadding={labelBgPadding}
      labelBgBorderRadius={labelBgBorderRadius}
      markerEnd={markerEnd}
      markerStart={markerStart}
      interactionWidth={interactionWidth}
      pathLength={1}
      style={pathStyle}
      data-edge-id={id}
      data-draw-progress={progress !== undefined ? String(progress) : undefined}
      data-generated-live={generatedLive ? "true" : undefined}
    />
  );
}

/** Stable React Flow edge type map for all Canvas edge routing kinds. */
export const CANVAS_FLOW_EDGE_TYPES: EdgeTypes = {
  default: CanvasMotionEdge,
  straight: CanvasMotionEdge,
  step: CanvasMotionEdge,
  smoothstep: CanvasMotionEdge,
  bezier: CanvasMotionEdge,
};
