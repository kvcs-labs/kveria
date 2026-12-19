import { configureWorkbenchUiHost } from "@kveria/workbench-ui";
import { getKveriaBridge, openExternalUrlSafely } from "./types.ts";

configureWorkbenchUiHost({
  getBridge: getKveriaBridge,
  openExternalUrl: openExternalUrlSafely,
});

export * from "@kveria/workbench-ui";
export * from "@kveria/workbench-state";
export { getKveriaBridge, openExternalUrlSafely } from "./types.ts";
export {
  VaultGraphView,
  buildVaultKnowledgeGraphData,
  computeDeterministic2dGraphLayout,
  computeLabelLodTier,
  getVaultGraphTranslations,
  isValidCompleteAsOfTimestamp,
  type BuiltVaultKnowledgeGraph,
  type GraphCustomizationPickerProps,
  type GraphData,
  type GraphEdgeSemanticMeta,
  type GraphEntity,
  type GraphEvidenceCard,
  type GraphExplorerNode,
  type GraphFact,
  type GraphLabelLodTier,
  type GraphNodeSemanticMeta,
  type PositionedGraphCluster,
  type PositionedGraphEdge,
  type PositionedGraphNode,
  type VaultGraphViewProps,
} from "@kveria/vault-graph";
export {
  CanvasPanel,
  getCanvasTranslations,
  type CanvasPanelConflictState,
  type CanvasPanelProps,
  type CanvasPanelStatus,
} from "@kveria/canvas";
export {
  WorkflowPanel,
  getWorkflowUiTranslations,
  type WorkflowPanelConflict,
  type WorkflowPanelHistory,
  type WorkflowPanelProps,
  type WorkflowPanelStatus,
} from "@kveria/workflow/ui";
