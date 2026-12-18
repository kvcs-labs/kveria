import type { ReactNode } from "react";
import type { CanvasDocument } from "@kveria/canvas/core";
import type {
  AccentSeedId,
  DocLocatorStatus,
  DocMediaKind,
  LocaleId,
  ProjectionCoverageTier,
  VaultFileGroup,
  VaultItemCustomization,
} from "@kveria/core";

/** Layer visibility mode for the 2D Graph Panel (`kveria:graph:project`). */
export type GraphLayerMode = "l0_only" | "l1_only" | "l0_l1";

/** Projection layer tag carried by semantic graph nodes and edges. */
export type GraphProjectionLayer = "L0" | "L1";

/** Semantic node kind in a projected Vault graph (zero physical folder nodes). */
export type GraphProjectionNodeKind = "document" | "entity";

/** Semantic edge kind in a projected Vault graph. */
export type GraphProjectionEdgeKind =
  "doc_link" | "citation" | "assertion" | "identity_link";

/** Honest Doyle TMS status rendered on semantic graph edges. */
export type GraphProjectionTmsStatus = "VALID" | "NEEDS_REVIEW" | "INVALIDATED";

/** Cache fulfillment outcome reported by `kveria:graph:project`. */
export type GraphProjectionCacheStatus = "hit" | "miss" | "stale" | "bypassed";

/** Grounded K-5 provenance span attached to an L1 edge. */
export interface GraphProjectionEvidence {
  /** Document identifier containing the evidence span. */
  readonly docId: string | null;
  /** Block identifier inside the source document. */
  readonly blockId: string | null;
  /** Inclusive UTF-16 start offset of the quoted span. */
  readonly charStart: number | null;
  /** Exclusive UTF-16 end offset of the quoted span. */
  readonly charEnd: number | null;
  /** Exact quoted source text. */
  readonly quote: string | null;
  /** SHA-256 digest of the quoted text. */
  readonly quoteSha256: string | null;
}

/** Cluster hull metadata grouping Vault documents without folder nodes. */
export interface GraphProjectionCluster {
  /** Stable cluster identifier (`folder:*` or `group:*`). */
  readonly clusterId: string;
  /** Cluster source kind. */
  readonly kind: "folder" | "file_group";
  /** Human-readable cluster label. */
  readonly label: string;
  /** Optional accent seed tint for the cluster. */
  readonly colorToken: AccentSeedId | null;
  /** Member projected node identifiers. */
  readonly memberNodeIds: readonly string[];
}

/** Projected L0 document or L1 entity node consumed by the graph panel. */
export interface GraphProjectionNode {
  /** Stable projected node identifier. */
  readonly id: string;
  /** Layer the node belongs to. */
  readonly layer: GraphProjectionLayer;
  /** Semantic node kind. */
  readonly kind: GraphProjectionNodeKind;
  /** Display label. */
  readonly label: string;
  /** Optional entity type for L1 entities. */
  readonly entityType: string | null;
  /** Optional source document identifier. */
  readonly docId: string | null;
  /** Optional normalized Vault-relative path. */
  readonly canonicalPath: string | null;
  /** Optional media kind for document nodes. */
  readonly mediaKind: DocMediaKind | null;
  /** Optional document locator status. */
  readonly docStatus: DocLocatorStatus | null;
  /** Optional scope identifier. */
  readonly scopeId: string | null;
  /** Optional primary cluster identifier. */
  readonly clusterId: string | null;
  /** All cluster identifiers associated with the node. */
  readonly clusterIds: readonly string[];
  /** Optional KVCS commit identifier. */
  readonly commitId: string | null;
  /** Optional reveal ordinal in the commit sequence. */
  readonly revealOrdinal: number | null;
  /** Node degree reported by the projection. */
  readonly degree: number;
  /** Optional hop distance from a local focus center. */
  readonly hopDistance: number | null;
  /** Projection-specific metadata map. */
  readonly metadata: Readonly<Record<string, unknown>>;
}

/** Projected L0 link or L1 assertion/citation edge consumed by the graph panel. */
export interface GraphProjectionEdge {
  /** Stable projected edge identifier. */
  readonly id: string;
  /** Layer the edge belongs to. */
  readonly layer: GraphProjectionLayer;
  /** Semantic edge kind. */
  readonly kind: GraphProjectionEdgeKind;
  /** Source projected node identifier. */
  readonly sourceId: string;
  /** Target projected node identifier. */
  readonly targetId: string;
  /** Edge predicate label. */
  readonly predicate: string;
  /** Honest TMS status for the edge. */
  readonly tmsStatus: GraphProjectionTmsStatus;
  /** Optional epistemic status string. */
  readonly epistemicStatus: string | null;
  /** Optional scope identifier. */
  readonly scopeId: string | null;
  /** Optional KVCS commit identifier. */
  readonly commitId: string | null;
  /** Optional reveal ordinal in the commit sequence. */
  readonly revealOrdinal: number | null;
  /** Optional source document identifier. */
  readonly docId: string | null;
  /** Optional grounded provenance evidence. */
  readonly evidence: GraphProjectionEvidence | null;
  /** Projection-specific metadata map. */
  readonly metadata: Readonly<Record<string, unknown>>;
}

/** Aggregate node, edge, and TMS status counts for a graph projection. */
export interface GraphProjectionCounts {
  /** Total nodes known to the projection. */
  readonly totalNodes: number;
  /** Total edges known to the projection. */
  readonly totalEdges: number;
  /** Nodes returned after filtering. */
  readonly returnedNodes: number;
  /** Edges returned after filtering. */
  readonly returnedEdges: number;
  /** L0 document node count. */
  readonly l0DocumentNodes: number;
  /** L0 link edge count. */
  readonly l0LinkEdges: number;
  /** L1 entity node count. */
  readonly l1EntityNodes: number;
  /** L1 assertion edge count. */
  readonly l1AssertionEdges: number;
  /** Valid assertion edge count. */
  readonly validAssertions: number;
  /** Needs-review assertion edge count. */
  readonly needsReviewAssertions: number;
  /** Invalidated assertion edge count. */
  readonly invalidatedAssertions: number;
  /** Invalidated assertion edges hidden by default. */
  readonly hiddenInvalidatedCount: number;
}

/** Browser-safe semantic projection payload mirrored from `@kveria/storage`. */
export interface GraphProjectionSnapshot {
  /** Projected nodes. */
  readonly nodes: readonly GraphProjectionNode[];
  /** Projected edges. */
  readonly edges: readonly GraphProjectionEdge[];
  /** Projected cluster metadata. */
  readonly clusters: readonly GraphProjectionCluster[];
  /** Aggregate counts. */
  readonly counts: GraphProjectionCounts;
  /** Head commit sequence number. */
  readonly headCommitSeq: number;
  /** Head commit identifier. */
  readonly headCommitId: string | null;
  /** As-of commit sequence used for the projection. */
  readonly asOfCommitSeq: number;
  /** As-of commit identifier used for the projection. */
  readonly asOfCommitId: string | null;
  /** Optional as-of timestamp used for the projection. */
  readonly asOfTimestamp: string | null;
  /** State hash of the projected ledger state. */
  readonly stateHash: string;
  /** Whether the projection was truncated by limits. */
  readonly truncated: boolean;
  /** Whether the projection degraded to a fallback mode. */
  readonly degraded: boolean;
  /** Whether only the L0 layer was projected. */
  readonly l0Only: boolean;
  /** Effective projection coverage tier. */
  readonly coverage: ProjectionCoverageTier;
  /** Whether the projection was served from cache. */
  readonly fromCache: boolean;
  /** Cache fulfillment outcome. */
  readonly cacheStatus: GraphProjectionCacheStatus;
  /** Optional local focus center node identifier. */
  readonly centerNodeId: string | null;
  /** Optional local hop radius. */
  readonly hops: number | null;
}

/** Commit summary entry returned alongside a graph projection. */
export interface GraphCommitSummary {
  /** Monotonic commit sequence number. */
  readonly commitSeq: number;
  /** Stable commit identifier. */
  readonly commitId: string;
  /** Reveal ordinal associated with the commit. */
  readonly revealOrdinal: number;
  /** Commit stage label. */
  readonly stage: string;
  /** ISO-8601 creation timestamp. */
  readonly createdAt: string;
}

/** Interactive query controls synchronized between the graph panel and store. */
export interface GraphProjectionQuery {
  /** Active layer visibility mode. */
  readonly layerMode: GraphLayerMode;
  /** Optional local focus node identifier. */
  readonly focusNodeId: string | null;
  /** Local hop depth. */
  readonly depth: number;
  /** Whether invalidated edges are included. */
  readonly includeInvalidated: boolean;
  /** Optional as-of commit sequence. */
  readonly asOfCommitSeq?: number;
  /** Optional as-of timestamp. */
  readonly asOfTimestamp?: string;
  /** Optional reveal horizon. */
  readonly horizon?: number | null;
}

/** Provenance jump target emitted when activating an L1 node or edge. */
export interface GraphProvenanceTarget {
  /** Human-readable target label. */
  readonly label: string;
  /** Optional document identifier. */
  readonly docId: string | null;
  /** Optional Vault-relative canonical path. */
  readonly canonicalPath: string | null;
  /** Optional grounded provenance evidence. */
  readonly evidence: GraphProjectionEvidence | null;
  /** Optional KVCS commit identifier. */
  readonly commitId: string | null;
  /** Optional TMS status. */
  readonly tmsStatus?: GraphProjectionTmsStatus;
  /** Optional edge predicate. */
  readonly predicate?: string;
}

/** Request payload accepted by `kveria:graph:project`. */
export interface GraphProjectRequest {
  /** Optional Vault identifier override. */
  readonly vaultId?: string;
  /** Optional layer visibility mode. */
  readonly layerMode?: GraphLayerMode;
  /** Optional local focus node identifier. */
  readonly focusNodeId?: string | null;
  /** Optional local hop depth. */
  readonly depth?: number;
  /** Whether invalidated edges should be included. */
  readonly includeInvalidated?: boolean;
  /** Whether needs-review edges should be included. */
  readonly includeNeedsReview?: boolean;
  /** Whether identity links should be included. */
  readonly includeIdentityLinks?: boolean;
  /** Whether grounding edges should be included. */
  readonly includeGroundingEdges?: boolean;
  /** Optional as-of commit sequence. */
  readonly asOfCommitSeq?: number;
  /** Optional as-of timestamp. */
  readonly asOfTimestamp?: string;
  /** Optional reveal horizon. */
  readonly horizon?: number | null;
  /** Optional maximum reveal ordinal. */
  readonly maxRevealOrdinal?: number | null;
  /** Optional maximum character end offset. */
  readonly maxCharEnd?: number | null;
  /** Optional scope filter identifier. */
  readonly scopeFilter?: string | null;
  /** Optional node limit. */
  readonly maxNodes?: number;
  /** Optional edge limit. */
  readonly maxEdges?: number;
  /** Whether to warm the projection cache automatically. */
  readonly autoWarmCache?: boolean;
  /** Optional FileGroup definitions included in the request. */
  readonly fileGroups?: readonly VaultFileGroup[];
}

/** Response returned by `kveria:graph:project`. */
export interface GraphProjectResponse {
  /** Vault identifier the projection belongs to. */
  readonly vaultId: string;
  /** Layer visibility mode used for the response. */
  readonly layerMode: GraphLayerMode;
  /** Semantic graph projection snapshot. */
  readonly projection: GraphProjectionSnapshot;
  /** Commit summaries available for as-of selection. */
  readonly commits: readonly GraphCommitSummary[];
}

/** Minimal explorer node fields consumed by the Vault Graph Panel. */
export interface GraphExplorerNode {
  /** Stable explorer node identifier. */
  readonly id: string;
  /** Parent explorer node identifier, or `null` for roots. */
  readonly parentId: string | null;
  /** Display name. */
  readonly name: string;
  /** Vault-relative path. */
  readonly path: string;
  /** Explorer node kind. */
  readonly kind: "folder" | "note" | "media" | "canvas" | "workflow";
  /** Synchronization status of the source. */
  readonly status: string;
  /** Source reference identifier. */
  readonly sourceRefId: string;
  /** Optional document identifier. */
  readonly docId?: string;
  /** Optional document text used for local link extraction. */
  readonly documentText?: string;
  /** Optional child explorer nodes. */
  readonly children?: readonly GraphExplorerNode[];
}

/** Minimal K-5 citation span fields consumed from evidence cards. */
export interface GraphEvidenceSpan {
  /** Optional document identifier. */
  readonly docId?: string;
  /** Optional block identifier. */
  readonly blockId?: string | null;
  /** Optional inclusive start offset. */
  readonly charStart?: number;
  /** Optional exclusive end offset. */
  readonly charEnd?: number;
}

/** Minimal evidence card fields consumed by the Vault Graph Panel. */
export interface GraphEvidenceCard {
  /** Stable evidence card identifier. */
  readonly id: string;
  /** Card title. */
  readonly title: string;
  /** Grounding status. */
  readonly status: "grounded" | "relocated" | "stale";
  /** Source document identifier. */
  readonly sourceId: string;
  /** Vault-relative source path. */
  readonly sourcePath: string;
  /** Exact quoted evidence text. */
  readonly quote: string;
  /** SHA-256 digest of the quoted text. */
  readonly quoteSha256: string;
  /** Optional structured K-5 citation span. */
  readonly k5Span?: GraphEvidenceSpan;
}

/** Renderer-independent semantic graph entity owned by the Vault Graph package. */
export interface GraphEntity {
  /** Stable entity identifier. */
  readonly id: string;
  /** Entity type label (`Note`, `Media`, `Tag`, `Evidence`, or domain type). */
  readonly type: string;
  /** Localized labels keyed by locale id (with `""` fallback). */
  readonly labels: Readonly<Record<string, string>>;
  /** Optional source identifier. */
  readonly source?: string;
  /** Optional confidence score. */
  readonly confidence?: number;
}

/** Renderer-independent semantic graph fact owned by the Vault Graph package. */
export interface GraphFact {
  /** Source entity identifier. */
  readonly source: string;
  /** Target entity identifier. */
  readonly target: string;
  /** Relationship predicate. */
  readonly predicate: string;
  /** Optional provenance source identifier. */
  readonly provenance?: string;
}

/** Complete renderer-independent semantic graph data. */
export interface GraphData {
  /** Semantic entities. */
  readonly entities: readonly GraphEntity[];
  /** Semantic facts connecting entities. */
  readonly facts: readonly GraphFact[];
}

/** Zoom-level Level of Detail tier governing node and edge label visibility. */
export type GraphLabelLodTier = "low" | "medium" | "high";

/** Semantic edge metadata preserved alongside semantic facts. */
export interface GraphEdgeSemanticMeta {
  /** Layer the edge belongs to. */
  readonly layer: GraphProjectionLayer;
  /** Semantic edge kind. */
  readonly edgeKind: GraphProjectionEdgeKind | "tagged";
  /** Honest TMS status for the edge. */
  readonly tmsStatus: GraphProjectionTmsStatus;
  /** Optional KVCS commit identifier. */
  readonly commitId: string | null;
  /** Optional document identifier. */
  readonly docId: string | null;
  /** Optional Vault-relative canonical path. */
  readonly canonicalPath: string | null;
  /** Optional grounded provenance evidence. */
  readonly evidence: GraphProjectionEvidence | null;
}

/** Semantic node metadata preserved alongside semantic entities. */
export interface GraphNodeSemanticMeta {
  /** Layer the node belongs to. */
  readonly layer: GraphProjectionLayer;
  /** Optional media kind. */
  readonly mediaKind: string | null;
  /** Optional Vault-relative canonical path. */
  readonly canonicalPath: string | null;
  /** Optional document identifier. */
  readonly docId: string | null;
  /** Optional scope identifier. */
  readonly scopeId: string | null;
  /** Optional KVCS commit identifier. */
  readonly commitId: string | null;
  /** Default cluster tint derived from folders or FileGroups. */
  readonly clusterColorToken: AccentSeedId | null;
}

/** Output returned by {@link buildVaultKnowledgeGraphData}. */
export interface BuiltVaultKnowledgeGraph {
  /** Renderer-independent graph data. */
  readonly graphData: GraphData;
  /** Cluster hull metadata. */
  readonly clusters: readonly GraphProjectionCluster[];
  /** Mapping from entity identifier to explorer node identifier. */
  readonly explorerNodeIdByEntityId: ReadonlyMap<string, string>;
  /** Mapping from entity identifier to evidence card identifier. */
  readonly evidenceCardIdByEntityId: ReadonlyMap<string, string>;
  /** Mapping from entity identifier to Vault-relative path. */
  readonly pathByEntityId: ReadonlyMap<string, string>;
  /** Semantic node metadata by entity identifier. */
  readonly nodeMetaByEntityId: ReadonlyMap<string, GraphNodeSemanticMeta>;
  /** Semantic edge metadata by fact index. */
  readonly edgeMetaByFactIndex: readonly GraphEdgeSemanticMeta[];
}

/** Positioned 2D node produced by the layout engine and scene projection. */
export interface PositionedGraphNode {
  /** Semantic entity rendered by this node. */
  readonly entity: GraphEntity;
  /** Resolved display label. */
  readonly label: string;
  /** World-space X coordinate. */
  readonly x: number;
  /** World-space Y coordinate. */
  readonly y: number;
  /** World-space node radius. */
  readonly radius: number;
  /** Layer the node belongs to. */
  readonly layer: GraphProjectionLayer;
  /** Optional media kind. */
  readonly mediaKind?: string | null;
  /** Optional explorer node target identifier. */
  readonly targetNodeId?: string;
  /** Optional evidence card target identifier. */
  readonly targetEvidenceId?: string;
  /** Optional explorer path key for customization lookup. */
  readonly itemPath?: string;
  /** Optional Vault-relative canonical path. */
  readonly canonicalPath?: string | null;
  /** Optional document identifier. */
  readonly docId?: string | null;
  /** Optional scope identifier. */
  readonly scopeId?: string | null;
  /** Optional KVCS commit identifier. */
  readonly commitId?: string | null;
  /** Resolved tint token or hex color. */
  readonly tint: AccentSeedId | "default";
  /** Whether the node has a pinned layout position. */
  readonly pinned: boolean;
}

/** Positioned 2D edge produced by the layout engine and scene projection. */
export interface PositionedGraphEdge {
  /** Stable edge key. */
  readonly key: string;
  /** Source node identifier. */
  readonly sourceId: string;
  /** Target node identifier. */
  readonly targetId: string;
  /** Source world-space X coordinate. */
  readonly x1: number;
  /** Source world-space Y coordinate. */
  readonly y1: number;
  /** Target world-space X coordinate. */
  readonly x2: number;
  /** Target world-space Y coordinate. */
  readonly y2: number;
  /** Edge predicate label. */
  readonly predicate: string;
  /** Layer the edge belongs to. */
  readonly layer: GraphProjectionLayer;
  /** Semantic edge kind or `tagged`. */
  readonly edgeKind: GraphProjectionEdgeKind | "tagged";
  /** Honest TMS status. */
  readonly tmsStatus: GraphProjectionTmsStatus;
  /** Optional KVCS commit identifier. */
  readonly commitId: string | null;
  /** Optional document identifier. */
  readonly docId: string | null;
  /** Optional Vault-relative canonical path. */
  readonly canonicalPath: string | null;
  /** Optional grounded provenance evidence. */
  readonly evidence: GraphProjectionEvidence | null;
}

/** Positioned 2D cluster hull rendered behind nodes without creating folder nodes. */
export interface PositionedGraphCluster {
  /** Stable cluster identifier. */
  readonly clusterId: string;
  /** Cluster source kind. */
  readonly kind: "folder" | "file_group";
  /** Human-readable cluster label. */
  readonly label: string;
  /** Optional accent seed tint. */
  readonly colorToken: AccentSeedId | null;
  /** Member node identifiers. */
  readonly memberNodeIds: readonly string[];
  /** Hull left edge in world units. */
  readonly x: number;
  /** Hull top edge in world units. */
  readonly y: number;
  /** Hull width in world units. */
  readonly width: number;
  /** Hull height in world units. */
  readonly height: number;
  /** Hull centroid X coordinate. */
  readonly cx: number;
  /** Hull centroid Y coordinate. */
  readonly cy: number;
}

/** Props passed to an injected item customization picker. */
export interface GraphCustomizationPickerProps {
  /** Active locale. */
  readonly locale: LocaleId;
  /** Currently selected emoji icon, if any. */
  readonly selectedEmoji?: string;
  /** Currently selected raster image data URL, if any. */
  readonly selectedImageDataUrl?: string;
  /** Currently selected accent seed or `default`. */
  readonly accentSeed: AccentSeedId | "default";
  /** Whether the neutral default accent is allowed. */
  readonly allowDefaultAccent: boolean;
  /** Callback invoked when an emoji icon is chosen. */
  readonly onSelectEmoji: (emoji: string) => void;
  /** Callback invoked when a raster image data URL is chosen. */
  readonly onSelectImage: (dataUrl: string) => void;
  /** Callback invoked when an accent seed or `default` is chosen. */
  readonly onSelectAccent: (accent: AccentSeedId | "default") => void;
  /** Callback invoked when customization is reset. */
  readonly onReset: () => void;
}

/** Request emitted by the save-graph-view dialog to persist a `.kvcanvas` view. */
export interface SaveGraphViewRequest {
  /** Snapshot copy or linked live-materialized mode. */
  readonly mode: "snapshot" | "linked";
  /** Normalized `.kvcanvas` file name inside the active Vault folder. */
  readonly fileName: string;
  /** Human-readable view title. */
  readonly title: string;
  /** Validated `.kvcanvas` document to persist. */
  readonly document: CanvasDocument;
}

/** Result returned by the host persistence bridge for saved graph views. */
export interface SaveGraphViewResult {
  /** Whether the view was persisted and opened. */
  readonly ok: boolean;
  /** Final Vault file path (may differ after collision auto-rename). */
  readonly filePath?: string;
  /** Whether a collision caused the view to be saved under a renamed file. */
  readonly renamed?: boolean;
  /** Optional localized/sanitized error message. */
  readonly error?: string | null;
}

/** Props accepted by `VaultGraphView`. */
export interface VaultGraphViewProps {
  /** Active locale. */
  readonly locale: LocaleId;
  /** Explorer nodes for the active Vault. */
  readonly nodes: readonly GraphExplorerNode[];
  /** File groups for cluster aggregation. */
  readonly fileGroups: readonly VaultFileGroup[];
  /** Per-item icon/color customizations. */
  readonly itemCustomizations: Readonly<Record<string, VaultItemCustomization>>;
  /** Evidence cards shown as L1 citations. */
  readonly evidenceCards: readonly GraphEvidenceCard[];
  /** Active note path for L0 local graph fallback. */
  readonly activeNotePath: string | null;
  /** Active note text buffer for local link extraction. */
  readonly activeDocumentText: string;
  /** Active explorer node identifier. */
  readonly activeNodeId: string | null;
  /** Selects/opens a target explorer node. */
  readonly onSelectNode: (
    nodeId: string,
    options?: { readonly openInNewTab?: boolean },
  ) => void;
  /** Selects an evidence card target. */
  readonly onSelectEvidenceCard?: (cardId: string) => void;
  /** Splits a node into a right-hand pane. */
  readonly onSplitNodeRight?: (nodeId: string) => void;
  /** Splits a node into a bottom pane. */
  readonly onSplitNodeDown?: (nodeId: string) => void;
  /** Pops a node out into a floating panel. */
  readonly onPopOutNode?: (nodeId: string) => void;
  /** Updates item icon/color customization. */
  readonly onUpdateItemCustomization?: (
    itemPath: string,
    next: VaultItemCustomization | null,
  ) => void;
  /** Toggles FileGroup membership for an item path. */
  readonly onToggleGroupMembership?: (
    groupId: string,
    itemPath: string,
  ) => void;
  /** Optional backend semantic projection snapshot. */
  readonly projection?: GraphProjectionSnapshot | null;
  /** Commit summaries for as-of selection. */
  readonly commits?: readonly GraphCommitSummary[];
  /** Whether projection loading is in progress. */
  readonly projectionLoading?: boolean;
  /** Optional projection error message. */
  readonly projectionError?: string | null;
  /** Optional query controls from the store. */
  readonly graphQuery?: Partial<GraphProjectionQuery>;
  /** Emits query control updates to the store. */
  readonly onProjectionQueryChange?: (
    patch: Partial<GraphProjectionQuery>,
  ) => void;
  /** Jumps to provenance for an activated node or edge. */
  readonly onJumpToProvenance?: (
    target: GraphProvenanceTarget,
    options?: { readonly openInNewTab?: boolean },
  ) => void;
  /** Optional resolved Graph appearance, physics and background configuration. */
  readonly graphConfig?:
    | import("@kveria/core").GraphCanvasConfig
    | import("@kveria/core").GraphCanvasConfigPatch;
  /** Optional ordered plugin-contributed Graph style/layout defaults. */
  readonly pluginGraphDefaults?: readonly import("@kveria/core").PluginGraphDefaults[];
  /** Optional vault-level Graph configuration overrides. */
  readonly vaultGraphOverrides?: import("@kveria/core").GraphCanvasConfigPatch;
  /** Optional document-level Graph configuration overrides. */
  readonly documentGraphOverrides?: import("@kveria/core").GraphCanvasConfigPatch;
  /** Optional per-entity explicit Graph style overrides. */
  readonly graphNodeOverrides?: Readonly<
    Record<string, import("@kveria/core").PluginGraphNodeStyleDefault>
  >;
  /** Optional host-provided item customization picker renderer. */
  readonly renderCustomizationPicker?: (
    props: GraphCustomizationPickerProps,
  ) => ReactNode;
  /** Controlled visibility for the save-graph-view dialog. */
  readonly saveDialogOpen?: boolean;
  /** Called when the save-graph-view dialog should open or close. */
  readonly onSaveDialogOpenChange?: (open: boolean) => void;
  /** Persists the requested saved graph view as a validated `.kvcanvas`. */
  readonly onSaveGraphView?: (
    request: SaveGraphViewRequest,
  ) => Promise<SaveGraphViewResult> | SaveGraphViewResult;
}
