import type {
  CanvasAgentSelectionSummary,
  CanvasDocument,
  CanvasExportFormat,
  CanvasLinkedViewBinding,
} from "@kveria/canvas/core";
import type {
  AgentProviderConfig,
  DocMediaKind,
  ExplorerViewMode,
  FindUnusedVaultAttachmentsResult,
  LlmProviderBinding,
  LocaleId,
  PluginGraphLayoutHint,
  PluginGraphNodeStyleDefault,
  ProfileAppearanceConfig,
  ProfileAvatarConfig,
  ProfileConfig,
  ProfileEditorBehaviorConfig,
  SafeAttachmentMimeType,
  SourceRef,
  SourceRefAccessMode,
  ThemeMode,
  VaultAttachmentStorageMode,
  VaultCoverageTier,
  VaultFileGroup,
  VaultGrepMatch,
  VaultGrepMode,
  VaultItemCustomization,
  VaultLinkUpdatePolicy,
  VaultManifest,
  VaultNewFilePlacement,
  VisualAnchorPreview,
  VisualAnnotationEntry,
  VisualAnnotationInput,
  VisualAnnotationSidecar,
  WorkspaceWmConfig,
} from "@kveria/core";
import type {
  GraphProjectRequest,
  GraphProjectResponse,
} from "@kveria/vault-graph";
import type { K5CitationSpan } from "@kveria/editor";
import type {
  PluginCanvasNodeContribution,
  PluginThemeContribution,
} from "@kveria/plugin-sdk";
import type {
  EbookDocument,
  EbookParseErrorCode,
  ReaderPageItem,
  ReadingDirection,
} from "@kveria/reader";
import type {
  L1ExtractionBatchPlan,
  L1ExtractionJobResult,
} from "@kveria/retrieval";
import type {
  ContextInspectPromptRevisionItem,
  ContextInspectSessionRequest,
  ContextInspectSessionResult,
  ContextInspectSessionTotals,
  ContextInspectSnapshotRefSummary,
  ContextInspectSnapshotRequest,
  ContextInspectSnapshotResult,
  ContextInspectSnapshotToolCallSummary,
  ContextRollbackRevisionRequest,
  ContextRollbackRevisionResult,
  TurnStartContextTelemetry,
} from "@kveria/agent";
import type {
  CompactionLogRecord,
  RedactedContextSnapshot,
} from "@kveria/storage";
import type {
  WorkflowCancelRunResult,
  WorkflowDocument,
  WorkflowJsonValue,
  WorkflowListRunsResult,
  WorkflowPauseRunResult,
  WorkflowResumeRunResult,
  WorkflowRunRecord,
  WorkflowRuntimeEvent,
  WorkflowStartRunResult,
  WorkflowValidateRequest,
  WorkflowValidateResult,
  WorkflowTriggerCancelRunsResult,
  WorkflowTriggerCreateRequest,
  WorkflowTriggerCreateResult,
  WorkflowTriggerDeleteResult,
  WorkflowTriggerListEventsRequest,
  WorkflowTriggerListEventsResult,
  WorkflowTriggerListRequest,
  WorkflowTriggerListResult,
  WorkflowTriggerStateResult,
} from "@kveria/workflow/core";

export type {
  ContextInspectPromptRevisionItem,
  ContextInspectSessionRequest,
  ContextInspectSessionResult,
  ContextInspectSessionTotals,
  ContextInspectSnapshotRefSummary,
  ContextInspectSnapshotRequest,
  ContextInspectSnapshotResult,
  ContextInspectSnapshotToolCallSummary,
  ContextRollbackRevisionRequest,
  ContextRollbackRevisionResult,
};
export type AgentContextSnapshotUi = RedactedContextSnapshot;
export type AgentContextCompactionLogUi = CompactionLogRecord;

/** Kind of node rendered inside the Vault Explorer tree. */
export type ExplorerNodeKind =
  "folder" | "note" | "media" | "canvas" | "workflow";

/** Synchronization health status of a Vault source or node. */
export type ExplorerSourceStatus =
  "synced" | "relocated" | "missing" | "stale" | "offline";

/** Local mount resolution state for a Vault `SourceRef` on the active device. */
export type VaultMountState =
  "resolved" | "unmapped" | "offline_on_device" | "missing_on_disk";

/** Origin of the effective location used to resolve a Vault `SourceRef`. */
export type VaultMountOriginKind =
  "vault-relative" | "local-override" | "manifest" | "offline-override";

/** Machine-local mount override persisted in `$KVERIA_STATE_PATH/vault-mounts.json`. */
export interface VaultSourceMountOverrideUi {
  readonly localRootUriOrPath?: string;
  readonly offlineOnDevice?: boolean;
  readonly updatedAt: string;
}

/** Resolved mount descriptor for a single `SourceRef` on this device. */
export interface ResolvedVaultSourceMountUi {
  readonly sourceRefId: string;
  readonly label: string;
  readonly manifestRootUri: string;
  readonly state: VaultMountState;
  readonly origin: VaultMountOriginKind;
  readonly resolvedPath?: string;
  readonly override?: VaultSourceMountOverrideUi;
  readonly reason?: string;
}

/** Structured mount resolution summary returned for the active Vault. */
export interface VaultMountStatusReportUi {
  readonly vaultId: string;
  readonly vaultBaseDir: string;
  readonly mountsFilePath: string;
  readonly sources: readonly ResolvedVaultSourceMountUi[];
  readonly resolvedCount: number;
  readonly unmappedCount: number;
  readonly offlineOnDeviceCount: number;
  readonly missingOnDiskCount: number;
  readonly needsMapping: boolean;
  readonly unresolvedCount: number;
  readonly unresolvedSources: readonly ResolvedVaultSourceMountUi[];
  readonly offlineSources: readonly ResolvedVaultSourceMountUi[];
}

/** Hierarchical file or folder entry displayed in `VaultExplorer`. */
export interface VaultExplorerNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly path: string;
  readonly kind: ExplorerNodeKind;
  readonly status: ExplorerSourceStatus;
  readonly sourceRefId: string;
  readonly access?: SourceRefAccessMode;
  readonly previousPath?: string;
  readonly expanded?: boolean;
  readonly documentText?: string;
  readonly readerPageIndex?: number;
  readonly readerAnchorId?: string;
  readonly docId?: string;
  readonly children?: readonly VaultExplorerNode[];
}

/** Normalized file/folder descriptor accepted when dropping or adding items. */
export interface DroppedFileEntry {
  readonly name: string;
  readonly path?: string;
  readonly isDirectory?: boolean;
  readonly textContent?: string;
}

/** One absolute filesystem path resolved from a dropped OS `File`. */
export interface DroppedImportEntry {
  readonly path: string;
  readonly name?: string;
}

/** Request for saving a Vault Graph view as a validated `.kvcanvas` file. */
export interface SaveGraphViewCanvasRequestUi {
  /** Saved view materialization mode. */
  readonly mode: "snapshot" | "linked";
  /** Normalized `.kvcanvas` file name inside the active Vault folder. */
  readonly fileName: string;
  /** Human-readable view title. */
  readonly title: string;
  /** Validated `.kvcanvas` document to persist. */
  readonly document: CanvasDocument;
}

/** Result returned by saving a Vault Graph view as a `.kvcanvas` file. */
export interface SaveGraphViewCanvasResultUi {
  /** Whether saving and opening succeeded. */
  readonly ok: boolean;
  /** Final Vault path (possibly renamed on collision). */
  readonly filePath?: string;
  /** Whether a name collision produced a renamed copy. */
  readonly renamed?: boolean;
  /** Optional localized/sanitized error. */
  readonly error?: string | null;
}

/** Request for exporting a Canvas document through the host bridge. */
export interface CanvasExportSaveRequestUi {
  /** Suggested collision-safe Vault file name including matching extension. */
  readonly fileName: string;
  /** Export format identifier. */
  readonly format: CanvasExportFormat;
  /** UTF-8 text or base64-encoded binary content. */
  readonly content: string;
  /** Content encoding. */
  readonly encoding: "utf8" | "base64";
  /** Optional source `.kvcanvas` path that must remain untouched. */
  readonly sourcePath?: string | null;
  /** Explicit fidelity warning strings surfaced before writing. */
  readonly warnings?: readonly string[];
}

/** Result returned after exporting a Canvas document through the host bridge. */
export interface CanvasExportSaveResultUi {
  /** Whether the file was written. */
  readonly ok: boolean;
  /** Final Vault path when successful (possibly collision-renamed). */
  readonly filePath?: string;
  /** Final file name when successful. */
  readonly fileName?: string;
  /** Whether collision handling renamed the requested file. */
  readonly renamed?: boolean;
  /** Machine-readable error code when failed. */
  readonly code?: string;
  /** Localized or sanitized error message when failed. */
  readonly error?: string | null;
}

/** Machine-readable per-item failures surfaced by dropped-item import. */
export type VaultImportDroppedItemErrorCodeUi =
  | "INVALID_PATH"
  | "NOT_FOUND"
  | "UNREADABLE"
  | "UNSUPPORTED_TYPE"
  | "FILE_TOO_LARGE"
  | "LIMIT_EXCEEDED"
  | "READ_ONLY"
  | "FAILED";

/** Structured metadata for one regular file copied into the active Vault. */
export interface VaultImportedFileItemUi {
  readonly kind: "file";
  readonly sourcePath: string;
  readonly originalName: string;
  readonly fileName: string;
  readonly filePath: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly byteSize: number;
  readonly sha256: string;
  readonly collided: boolean;
  readonly hiddenByGlob?: boolean;
  readonly globWarning?: string;
}

/** Structured metadata for one folder attached as an external SourceRef. */
export interface VaultAttachedFolderItemUi {
  readonly kind: "folder";
  readonly sourcePath: string;
  readonly source: SourceRef;
}

/** Structured per-item error returned by dropped-item import. */
export interface VaultImportDroppedItemErrorUi {
  readonly path?: string;
  readonly name?: string;
  readonly code: VaultImportDroppedItemErrorCodeUi;
  readonly message: string;
}

/** Request payload accepted by the preload dropped-item import bridge. */
export interface VaultImportDroppedItemsRequestUi {
  readonly vaultId?: string;
  readonly items: readonly DroppedImportEntry[];
  readonly parentDir?: string;
  readonly sourceRefId?: string;
  readonly activePath?: string;
  readonly activeSourceRefId?: string;
  readonly viewKind?: VaultCreationViewKindUi;
  readonly placement?: VaultNewFilePlacement;
  readonly folderAccess?: SourceRefAccessMode;
}

/** Response returned by the preload dropped-item import bridge. */
export interface VaultImportDroppedItemsResultUi {
  readonly vaultId: string;
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
  readonly imported: readonly VaultImportedFileItemUi[];
  readonly attached: readonly VaultAttachedFolderItemUi[];
  readonly errors: readonly VaultImportDroppedItemErrorUi[];
  readonly fellBackToDefault?: boolean;
  readonly fallbackReason?: VaultTargetFallbackReasonUi;
}

/** Explorer view context passed to Vault file/folder creation target resolution. */
export type VaultCreationViewKindUi =
  "tree" | "clusters" | "graph" | "file-group";

/** Browser-safe union describing why `resolveVaultCreationTarget` chose the destination folder. */
export type VaultTargetFallbackReasonUi =
  | "none"
  | "always-default"
  | "virtual-view"
  | "unselected"
  | "read-only-context"
  | "offline-context";

/** Options controlling note/file creation behavior and File Group auto-membership. */
export interface CreateVaultNoteOptions {
  readonly genericFile?: boolean;
  readonly autoRenameOnCollision?: boolean;
  readonly placement?: VaultNewFilePlacement;
  readonly fileGroupId?: string | null;
}

/** Options controlling folder creation behavior and collision auto-increment. */
export interface CreateVaultFolderOptions {
  readonly autoRenameOnCollision?: boolean;
  readonly placement?: VaultNewFilePlacement;
}

/** Structured non-blocking notice/warning surfaced after creating or renaming a Vault item. */
export interface CreationWarningBanner {
  readonly reason: "glob-hidden" | "read-only-fallback";
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly filePath: string;
  readonly detail?: string;
}

/** Calm status toast summarizing incoming-link updates after rename or move. */
export interface VaultLinkUpdateToast {
  readonly id: string;
  readonly action: "rename" | "move" | "copy";
  readonly itemName: string;
  readonly rewrittenFileCount: number;
  readonly rewrittenLinkCount: number;
  readonly skippedReadOnlyCount: number;
}

/** Pending confirmation state when trashing a non-empty folder or falling back when OS Trash is unavailable. */
export interface PendingTrashConfirmation {
  readonly itemPath: string;
  readonly itemName: string;
  readonly isDirectory: boolean;
  readonly reason: "non_empty_folder" | "trash_unavailable";
  readonly entryCount?: number;
  readonly confirmedNonEmpty?: boolean;
  readonly errorMessage?: string;
}

/** Pending confirmation state before detaching a `SourceRef` folder from the Vault manifest. */
export interface PendingDetachSourceConfirmation {
  readonly sourceRefId: string;
  readonly label: string;
  readonly rootPath: string;
}

/** Pending Move / Copy / Cancel prompt when dragging an item onto a folder in a different `SourceRef`. */
export interface PendingCrossSourceMovePrompt {
  readonly itemPath: string;
  readonly itemName: string;
  readonly isDirectory: boolean;
  readonly originSourceRefId: string;
  readonly originReadOnly: boolean;
  readonly targetDirPath: string;
  readonly targetFolderName: string;
  readonly targetSourceRefId: string;
}

/** Pending prompt when `linkUpdatePolicy === "ask"` and incoming links exist for a rename or move. */
export interface PendingLinkUpdatePrompt {
  readonly action: "rename" | "move";
  readonly itemPath: string;
  readonly itemName: string;
  readonly newName?: string;
  readonly targetDirPath?: string;
  readonly targetSourceRefId?: string;
  readonly pendingFileCount: number;
  readonly pendingLinkCount: number;
  readonly skippedReadOnlyCount: number;
}

/** Verification status of an `EvidenceCard`. */
export type EvidenceStatus = "grounded" | "relocated" | "stale";

/** Active status filter applied in `EvidenceInspector`. */
export type EvidenceFilter = "all" | EvidenceStatus;

/** Modality of the evidence citation target. */
export type EvidenceTargetKind = "note" | "visual";

/** Active search tier inside the unified search dialog (`Mod+Shift+F` vs `Ctrl+K`). */
export type VaultSearchTier = "grep" | "qcce";

/** Origin layer that produced an `EvidenceCard`. */
export type EvidenceOriginTier = "qcce-l1" | "l0-fts5";

/** Grounded, relocated, or stale QCCE/K-5 evidence card rendered in `EvidenceInspector`. */
export interface EvidenceCard {
  readonly id: string;
  readonly title: string;
  readonly targetKind: EvidenceTargetKind;
  readonly status: EvidenceStatus;
  readonly sourceId: string;
  readonly sourceRefId?: string;
  readonly sourcePath: string;
  readonly previousPath?: string;
  readonly quote: string;
  readonly quoteSha256: string;
  readonly k5Span?: K5CitationSpan;
  readonly visualAnchorId?: string;
  readonly visualAnchorUri?: string;
  readonly pageIndex?: number;
  readonly docTitle?: string;
  readonly verificationReason?: string;
  readonly origin?: EvidenceOriginTier;
  readonly hopDistance?: number;
  readonly revealOrdinal?: number;
  readonly commitId?: string;
}

/** Normalized QCCE evidence search summary stored in renderer state. */
export interface QcceQueryResultSummary {
  readonly question: string;
  readonly cards: readonly EvidenceCard[];
  readonly coverageTier: VaultCoverageTier;
  readonly degradedToL0KeywordOnly: boolean;
  readonly l0FallbackNotice: string | null;
  readonly localQueryCostUsd: number;
  readonly asOfCommitSeq: number;
  readonly headCommitSeq: number;
  readonly horizon: string | number | null;
}

/** Grounded evidence synthesis prompt queued for explicit user confirmation (never auto-sent). */
export interface PendingSynthesisContext {
  readonly id: string;
  readonly query: string;
  readonly createdAt: string;
  readonly cards: readonly EvidenceCard[];
  readonly coverageTier: VaultCoverageTier;
  readonly degradedToL0KeywordOnly: boolean;
  readonly asOfCommitSeq: number;
  readonly estimatedTokens: number;
  readonly estimatedCostUsd: number;
  readonly isLocalProvider: boolean;
  readonly promptPreview: string;
}

/** Supported one-click recovery actions exposed by `RecoveryBar`. */
export type RecoveryActionId =
  "locate-moved-folder" | "rebuild-cache" | "verify-citations";

/** Interactive agent runtime preference configurable in `SettingsDialog`. */
export type AgentRuntimePreference = "built-in" | "external-acp";

/** Approval resolution decision forwarded to `kveria:agent:resolveApproval`. */
export type AgentChatApprovalDecision =
  "approve_once" | "allow_session" | "deny";

/** Operation classification for an inline Option 3A approval gate card. */
export type AgentChatApprovalOperationKind =
  "vault_write" | "prompt_proposal" | "process_spawn" | "external_network";

/**
 * Two-tier trust boundary rendered on unified approval cards:
 * Vault-confined Local MCP tools vs. external ACP agent host access.
 */
export type AgentChatApprovalTrustBoundary =
  "vault-confined-mcp" | "external-agent-host-access";

/** Bounded preview/diff summary rendered on inline approval cards. */
export interface AgentChatApprovalPreview {
  readonly summary: string;
  readonly added?: number;
  readonly updated?: number;
  readonly removed?: number;
}

/** Explicit active Canvas selection context mirrored in workbench state. */
export interface CanvasAgentContextUi {
  readonly filePath: string;
  readonly title?: string;
  readonly sourceRefId?: string;
  readonly selection: CanvasAgentSelectionSummary;
}

/** Undo snapshot for the most recent Agent-originated canvas file change. */
export interface CanvasAgentUndoEntryUi {
  readonly previousDocument: CanvasDocument;
  readonly label: string;
  readonly changedNodeIds: readonly string[];
  readonly timestamp: string;
}

/** Browser-safe mirror of `AgentApprovalRequest` tracked inside an assistant turn. */
export interface AgentChatApprovalItem {
  readonly approvalId: string;
  readonly runId: string;
  readonly turnId: number;
  readonly operationKind: AgentChatApprovalOperationKind;
  readonly capability: string;
  readonly trustBoundary?: AgentChatApprovalTrustBoundary;
  readonly toolCallId?: string;
  readonly toolName?: string;
  readonly summary: string;
  readonly target?: string;
  readonly argumentsPreview?: Readonly<Record<string, unknown>>;
  readonly preview?: AgentChatApprovalPreview;
  readonly status: "pending" | "resolved";
  readonly decision?: AgentChatApprovalDecision;
  readonly resolving?: boolean;
  readonly error?: string;
}

/** Tool execution card rendered inside an assistant turn transcript. */
export interface AgentChatToolCallItem {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly step: number;
  readonly argumentsJson: string;
  readonly status: "running" | "ok" | "error" | "denied";
  readonly outputPreview?: string;
  readonly durationMs?: number;
}

/** Grounded citation chip/card attached to an assistant response turn. */
export interface AgentChatCitationItem {
  readonly id: string;
  readonly title: string;
  readonly sourcePath: string;
  readonly quote: string;
  readonly quoteSha256: string;
  readonly charStart?: number;
  readonly charEnd?: number;
  readonly docId?: string;
  readonly blockId?: string | null;
  readonly evidenceCardId?: string;
}

/** Honest billing classification mirrored from `harness.sqlite` and stream events. */
export type AgentChatBillingMode =
  "api" | "subscription" | "acp-reported" | "local-free" | "intranet-free";

/** Browser-safe mirror of `AcpQuotaSummary` for honest ACP billing badges. */
export interface AgentChatQuotaSummary {
  readonly mode: "subscription-quota" | "local-free" | "intranet-free";
  readonly displayBadge: string;
  readonly estimatedContextTokens: number;
  readonly agentReportedUsedTokens?: number;
  readonly agentReportedContextSize?: number;
  readonly agentReportedCachedTokens?: number;
  readonly agentReportedInputTokens?: number;
  readonly agentReportedOutputTokens?: number;
  readonly agentReportedCostUsd?: number;
}

/** Pre-flight token and USD cost estimate surfaced per turn and in composer. */
export interface AgentChatCostEstimate {
  readonly tier: "local-free" | "inline-badge" | "confirmation-required";
  readonly displayBadge: string;
  readonly billingMode?: AgentChatBillingMode;
  readonly estimatedInputTokens: number;
  readonly estimatedCachedZone1Tokens?: number;
  readonly estimatedOutputTokens: number;
  readonly estimatedMinUsd: number;
  readonly estimatedWorstCaseUsd: number;
  readonly zone1Sha256?: string;
  readonly zone1CacheHit?: boolean;
}

/** Measured token and USD usage telemetry emitted after provider completion. */
export interface AgentChatUsageActual {
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly totalTokens?: number;
  readonly cachedTokens?: number;
  readonly cacheReadRatio?: number;
  readonly estimatedActualUsd?: number;
  readonly cumulativeSessionUsd?: number;
  readonly billingMode?: AgentChatBillingMode;
  readonly quotaSummary?: AgentChatQuotaSummary;
}

/** Single message turn rendered inside `AgentChatPanel`. */
export interface AgentChatTurnMessage {
  readonly id: string;
  readonly runId?: string;
  readonly turnId: number;
  readonly role: "user" | "assistant" | "system";
  readonly runtimeKind?: AgentRuntimePreference;
  readonly billingMode?: AgentChatBillingMode;
  readonly quotaSummary?: AgentChatQuotaSummary;
  readonly content: string;
  readonly thinkingText?: string;
  readonly streaming: boolean;
  readonly costEstimate?: AgentChatCostEstimate;
  readonly usageActual?: AgentChatUsageActual;
  readonly toolCalls: readonly AgentChatToolCallItem[];
  readonly approvals: readonly AgentChatApprovalItem[];
  readonly citations: readonly AgentChatCitationItem[];
  readonly degradedToL0Fts5?: boolean;
  readonly fallbackReason?: string;
  readonly statusBanner?: string;
  readonly errorMessage?: string;
  readonly timestamp: string;
}

/** Summary entry for an agent session displayed in the session switcher. */
export interface AgentSessionSummaryItem {
  readonly id: string;
  readonly vaultId?: string;
  readonly title: string;
  readonly runtimeKind: string;
  readonly parentSessionId?: string;
  readonly forkedAtTurnIndex?: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly activeRunId?: string;
  readonly activeRunStatus?: "running" | "awaiting_approval";
  readonly turnCount?: number;
}

/** Complete isolated state for one Agent Chat session. */
export interface AgentChatSessionState {
  readonly sessionId: string;
  readonly title: string;
  readonly parentSessionId?: string;
  readonly forkedAtTurnIndex?: number;
  readonly runtimeKind: string;
  readonly providerId: string;
  readonly model: string;
  readonly providerCustomized?: boolean;
  readonly status: "idle" | "running" | "awaiting_approval" | "error";
  readonly activeRunId: string | null;
  readonly messages: readonly AgentChatTurnMessage[];
  readonly activeGoal?: string;
  readonly activeSkills: readonly string[];
  readonly compactedNotice?: string;
  readonly cumulativeSessionUsd: number;
  readonly lastError: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Per-session frontend state for the two-layer Context Inspector. */
export interface AgentContextInspectUiState {
  readonly loading: boolean;
  readonly error: string | null;
  readonly session: ContextInspectSessionResult | null;
  readonly selectedTurnId: string | null;
  readonly snapshot: ContextInspectSnapshotResult | null;
  readonly snapshotLoading: boolean;
  readonly rollbackBusyRevisionId: string | null;
  readonly rollbackNotice: string | null;
  readonly rollbackError: string | null;
}

/** Browser-safe union of all 11 `AgentRunnerStreamEvent` payloads from `kveria:agent:event`. */
export type AgentRunnerStreamEventUi =
  | {
      readonly type: "turn_start";
      readonly runId: string;
      readonly vaultId: string;
      readonly sessionId: string;
      readonly turnId: number;
      readonly questionPreview: string;
      readonly providerId: string;
      readonly model: string;
      readonly runtimeKind?: "builtin" | "acp";
      readonly contextTelemetry?: TurnStartContextTelemetry;
      readonly timestamp: string;
    }
  | {
      readonly type: "cost_estimate";
      readonly runId: string;
      readonly vaultId: string;
      readonly sessionId: string;
      readonly turnId: number;
      readonly costEstimate: AgentChatCostEstimate;
      readonly timestamp: string;
    }
  | {
      readonly type: "text_delta";
      readonly runId: string;
      readonly vaultId: string;
      readonly sessionId: string;
      readonly turnId: number;
      readonly delta: string;
      readonly timestamp: string;
    }
  | {
      readonly type: "thinking_delta";
      readonly runId: string;
      readonly vaultId: string;
      readonly sessionId: string;
      readonly turnId: number;
      readonly delta: string;
      readonly ephemeral: true;
      readonly timestamp: string;
    }
  | {
      readonly type: "tool_call";
      readonly runId: string;
      readonly vaultId: string;
      readonly sessionId: string;
      readonly turnId: number;
      readonly toolCall: {
        readonly id: string;
        readonly name: string;
        readonly argumentsJson: string;
      };
      readonly step: number;
      readonly timestamp: string;
    }
  | {
      readonly type: "approval_required";
      readonly runId: string;
      readonly vaultId: string;
      readonly sessionId: string;
      readonly turnId: number;
      readonly approval: {
        readonly approvalId: string;
        readonly sessionId?: string;
        readonly turnId: number;
        readonly operationKind: AgentChatApprovalOperationKind;
        readonly capability: string;
        readonly trustBoundary?: AgentChatApprovalTrustBoundary;
        readonly toolCallId?: string;
        readonly toolName?: string;
        readonly summary: string;
        readonly target?: string;
        readonly argumentsPreview?: Readonly<Record<string, unknown>>;
        readonly preview?: AgentChatApprovalPreview;
      };
      readonly timestamp: string;
    }
  | {
      readonly type: "tool_result";
      readonly runId: string;
      readonly vaultId: string;
      readonly sessionId: string;
      readonly turnId: number;
      readonly toolCallId: string;
      readonly toolName: string;
      readonly status: "ok" | "error" | "denied";
      readonly outputPreview: string;
      readonly durationMs: number;
      readonly blobSha256?: string;
      readonly timestamp: string;
    }
  | {
      readonly type: "citations";
      readonly runId: string;
      readonly vaultId: string;
      readonly sessionId: string;
      readonly turnId: number;
      readonly evidenceCards: readonly {
        readonly id: string;
        readonly sourceId: string;
        readonly commitSeq: number;
        readonly startOffset: number;
        readonly endOffset: number;
        readonly quoteHash: string;
        readonly excerpt: string;
        readonly score?: number;
        readonly viaNeighborExpansion?: boolean;
      }[];
      readonly l0Spans?: readonly {
        readonly docId: string;
        readonly relativePath: string;
        readonly charStart: number;
        readonly charEnd: number;
        readonly quote: string;
        readonly quoteSha256: string;
      }[];
      readonly timestamp: string;
    }
  | {
      readonly type: "usage_actual";
      readonly runId: string;
      readonly vaultId: string;
      readonly sessionId: string;
      readonly turnId: number;
      readonly usage?: {
        readonly promptTokens?: number;
        readonly completionTokens?: number;
        readonly totalTokens?: number;
        readonly cachedPromptTokens?: number;
      };
      readonly estimatedActualUsd?: number;
      readonly cumulativeSessionUsd?: number;
      readonly cachedTokens?: number;
      readonly cacheReadRatio?: number;
      readonly billingMode?: AgentChatBillingMode;
      readonly quotaSummary?: AgentChatQuotaSummary;
      readonly timestamp: string;
    }
  | {
      readonly type: "turn_end";
      readonly runId: string;
      readonly vaultId: string;
      readonly sessionId: string;
      readonly turnId: number;
      readonly answer: string;
      readonly degradedToL0Fts5: boolean;
      readonly fallbackReason?: string;
      readonly statusBanner?: string;
      readonly toolLoopSteps: number;
      readonly zone1Sha256: string;
      readonly zone1CacheHit: boolean;
      readonly runtimeKind?: "builtin" | "acp";
      readonly adapterId?: string;
      readonly billingMode?: AgentChatBillingMode;
      readonly cachedTokens?: number;
      readonly actualCostUsd?: number;
      readonly cacheHitSavingsUsd?: number;
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly spilledBlobCount?: number;
      readonly timestamp: string;
    }
  | {
      readonly type: "error";
      readonly runId: string;
      readonly vaultId: string;
      readonly sessionId: string;
      readonly turnId: number;
      readonly code: string;
      readonly message: string;
      readonly retryable: boolean;
      readonly aborted: boolean;
      readonly timestamp: string;
    };

/** Privacy and cost governance configuration stored in workbench state. */
export interface PrivacyCostSettings {
  readonly airGapped: boolean;
  readonly confirmationThresholdUsd: number;
  readonly perTurnCapUsd: number;
  readonly agentRuntime: AgentRuntimePreference;
}

/** Supported sandboxed execution runtimes for Kveria plugins. */
export type PluginRuntimeKind =
  "worker" | "js-utility" | "wasm" | "mcp" | "sidecar" | "remote" | "native";

/** Supported plugin license identifiers displayed in the plugin manager. */
export type PluginLicenseKind = string;

/** Current fault-isolation status of an installed plugin. */
export type PluginFaultStatus = "healthy" | "degraded" | "disabled";

/** Lifecycle activation status pill value for an installed plugin. */
export type PluginActivationStatus =
  "active" | "disabled" | "consent_required" | "escalation_paused" | "error";

/** Plain-language summary item for a plugin capability in consent dialogs. */
export interface PluginConsentSummaryItemUi {
  readonly capability: string;
  readonly description: string;
  readonly isNew: boolean;
}

/** Capability diff payload rendered when initial consent or escalation triggers. */
export interface PluginCapabilityDiffUi {
  readonly reason: "initial-consent" | "capability-escalation";
  readonly previouslyApprovedCapabilities: readonly string[];
  readonly newCapabilities: readonly string[];
  readonly requestedCapabilities: readonly string[];
}

/** Sanitized plugin failure record surfaced in the UI. */
export interface PluginRuntimeErrorUi {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly timestamp?: string;
}

/** Metadata descriptor for a plugin managed inside `SettingsDialog`. */
export interface InstalledPluginEntry {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly runtime: PluginRuntimeKind;
  readonly license: PluginLicenseKind;
  readonly sha256: string;
  readonly capabilities: readonly string[];
  readonly faultStatus: PluginFaultStatus;
  readonly enabled: boolean;
  readonly sourceBundleName?: string;
  readonly activationStatus?: PluginActivationStatus;
  readonly consentSummary?: readonly PluginConsentSummaryItemUi[];
  readonly capabilityDiff?: PluginCapabilityDiffUi;
  readonly grantedCapabilities?: readonly string[];
  readonly networkAllow?: readonly string[];
  readonly vaultEnabled?: boolean;
  readonly error?: PluginRuntimeErrorUi;
}

/** Structured plugin item returned by `kveria:plugin:list` and lifecycle actions. */
export interface BridgePluginListItem {
  readonly pluginId: string;
  readonly name: string;
  readonly version: string;
  readonly runtime: PluginRuntimeKind;
  readonly license: string;
  readonly bundleSha256: string;
  readonly manifestSha256: string;
  readonly trustLevel: string;
  readonly enabled: boolean;
  readonly status: PluginActivationStatus;
  readonly lifecycleState: "disabled" | "pending-consent" | "active" | "error";
  readonly runtimeHealth: string;
  readonly requestedCapabilities: readonly string[];
  readonly grantedCapabilities: readonly string[];
  readonly networkAllow?: readonly string[];
  readonly consentSummary: readonly PluginConsentSummaryItemUi[];
  readonly capabilityDiff?: PluginCapabilityDiffUi;
  readonly vaultEnabled?: boolean;
  readonly activeVaultId?: string;
  readonly error?: PluginRuntimeErrorUi;
  readonly updatedAt: string;
}

/** Shared result shape returned by `enablePlugin`, `grantPluginCapabilities`, and `retryPlugin`. */
export interface BridgePluginActionResult {
  readonly pluginId: string;
  readonly status: PluginActivationStatus;
  readonly consentSummary?: readonly PluginConsentSummaryItemUi[];
  readonly capabilityDiff?: PluginCapabilityDiffUi;
  readonly error?: PluginRuntimeErrorUi;
  readonly plugin: BridgePluginListItem;
}

/** UI mirror of a plugin `LlmProvider` contribution. */
export interface PluginLlmProviderContributionUi {
  readonly id: string;
  readonly label: string;
  readonly kind?: "local" | "intranet" | "cloud";
  readonly baseUrl?: string;
  readonly models: readonly string[];
  readonly method?: string;
}

/** UI mirror of a plugin Canvas projection RPC descriptor. */
export interface PluginCanvasProjectionDescriptorUi {
  readonly method?: string;
  readonly timeoutMs?: number;
  readonly maxPayloadBytes?: number;
}

/** UI mirror of a plugin `FileViewer / CustomPanel` contribution. */
export interface PluginFileViewerContributionUi {
  readonly id: string;
  readonly label: string;
  readonly extensions: readonly string[];
  readonly panelKind: "file-viewer" | "custom-panel" | "canvas-projection";
  readonly readOnly?: boolean;
  readonly method?: string;
  readonly projection?: PluginCanvasProjectionDescriptorUi;
}

/** UI mirror of a plugin `Ingestor` contribution. */
export interface PluginIngestorContributionUi {
  readonly id: string;
  readonly label?: string;
  readonly extensions: readonly string[];
  readonly mediaTypes: readonly string[];
}

/** UI mirror of a plugin `Tool` contribution. */
export interface PluginToolContributionUi {
  readonly name: string;
  readonly description: string;
  readonly requiredCapabilities: readonly string[];
}

/** Active plugin `LlmProvider` entry returned by `getActivePluginContributions`. */
export interface ActivePluginLlmProviderEntryUi {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly pluginVersion: string;
  readonly runtime: PluginRuntimeKind;
  readonly provider: PluginLlmProviderContributionUi;
  readonly offlineMode: boolean;
}

/** Active plugin `FileViewer` entry returned by `getActivePluginContributions`. */
export interface ActivePluginFileViewerEntryUi {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly pluginVersion: string;
  readonly runtime: PluginRuntimeKind;
  readonly viewer: PluginFileViewerContributionUi;
  readonly allowedSourceRefIds?: readonly string[];
}

/** Active plugin `Ingestor` entry returned by `getActivePluginContributions`. */
export interface ActivePluginIngestorEntryUi {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly pluginVersion: string;
  readonly runtime: PluginRuntimeKind;
  readonly ingestor: PluginIngestorContributionUi;
  readonly allowedSourceRefIds?: readonly string[];
}

/** Active plugin `Tool` entry returned by `getActivePluginContributions`. */
export interface ActivePluginToolEntryUi {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly pluginVersion: string;
  readonly runtime: PluginRuntimeKind;
  readonly tool: PluginToolContributionUi;
  readonly grantedCapabilities: readonly string[];
  readonly allowedSourceRefIds?: readonly string[];
}

/** Plugin motion config field descriptor mirrored in workbench state. */
export interface PluginMotionConfigFieldUi {
  readonly key: string;
  readonly kind:
    "string" | "text" | "number" | "integer" | "boolean" | "select" | "json";
  readonly label: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly defaultValue?: unknown;
  readonly options?: readonly {
    readonly value: string;
    readonly label: string;
  }[];
  readonly min?: number;
  readonly max?: number;
  readonly placeholder?: string;
}

/** Plugin motion node descriptor mirrored in workbench state. */
export interface PluginMotionNodeDescriptorUi {
  readonly type: string;
  readonly typeVersion: number;
  readonly label: string;
  readonly description?: string;
  readonly category?: string;
  readonly icon?: string;
  readonly configSchema: {
    readonly fields: readonly PluginMotionConfigFieldUi[];
  };
  readonly defaultConfig?: Readonly<Record<string, unknown>>;
  readonly requiredCapabilities: readonly string[];
  readonly role?: "generator" | "behavior" | "both";
  readonly executor: {
    readonly method: string;
    readonly timeoutMs?: number;
    readonly maxConcurrency?: number;
    readonly maxPayloadBytes?: number;
    readonly maxCallsPerSecond?: number;
    readonly cancelMethod?: string;
  };
  readonly exportCapabilities?: readonly {
    readonly format: string;
    readonly kind?: string;
    readonly serializer?: string;
  }[];
  readonly agentTool?: {
    readonly description?: string;
    readonly callable?: boolean;
    readonly readOnly?: boolean;
  };
  readonly status?: "stable" | "preview" | "deprecated";
}

/** Active plugin motion node entry returned by `getActivePluginContributions`. */
export interface ActivePluginMotionNodeEntryUi {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly pluginVersion: string;
  readonly runtime: PluginRuntimeKind;
  readonly node: PluginMotionNodeDescriptorUi;
  readonly grantedCapabilities: readonly string[];
  readonly allowedSourceRefIds?: readonly string[];
}

/** Request forwarded to `invokePluginMotionNode` through the host bridge. */
export interface PluginInvokeMotionNodeRequestUi {
  readonly pluginId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly mode?: "generator" | "behavior";
  readonly nodeId: string;
  readonly timeMs: number;
  readonly frame: number;
  readonly fps: number;
  readonly durationMs: number;
  readonly seed?: number;
  readonly config?: Readonly<Record<string, unknown>>;
  readonly dtMs?: number;
  readonly actor?: Readonly<Record<string, unknown>>;
  readonly world?: Readonly<Record<string, unknown>>;
  readonly events?: readonly unknown[];
  readonly vaultId?: string;
  readonly sessionId?: string;
  readonly sourceRefId?: string;
  readonly approvedCapabilities?: readonly string[];
  readonly timeoutMs?: number;
}

/** Bounded response returned by `invokePluginMotionNode` through the host bridge. */
export interface PluginInvokeMotionNodeResultUi {
  readonly output?: Readonly<{
    readonly nodes: readonly unknown[];
    readonly edges: readonly unknown[];
    readonly strokes: readonly unknown[];
    readonly tracks?: readonly unknown[];
  }>;
  readonly usage?: Readonly<Record<string, unknown>>;
  readonly state?: Readonly<Record<string, unknown>>;
  readonly action?: Readonly<Record<string, unknown>>;
  readonly actions?: readonly Readonly<Record<string, unknown>>[];
  readonly events?: readonly Readonly<{
    readonly name: string;
    readonly payload?: unknown;
  }>[];
}

/** UI mirror of a validated token-only plugin theme contribution. */
export type PluginThemeContributionUi = PluginThemeContribution;

/** Active validated token-only plugin theme entry returned by `getActivePluginContributions`. */
export interface ActivePluginThemeEntryUi {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly pluginVersion: string;
  readonly runtime: PluginRuntimeKind;
  readonly theme: PluginThemeContribution;
  readonly grantedCapabilities: readonly string[];
  readonly allowedSourceRefIds?: readonly string[];
}

/** UI mirror of a validated plugin Canvas node contribution. */
export type PluginCanvasNodeContributionUi = PluginCanvasNodeContribution;

/** Active plugin Canvas node entry returned by `getActivePluginContributions`. */
export interface ActivePluginCanvasNodeEntryUi {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly pluginVersion: string;
  readonly runtime: PluginRuntimeKind;
  readonly node: PluginCanvasNodeContributionUi;
  readonly grantedCapabilities: readonly string[];
  readonly allowedSourceRefIds?: readonly string[];
}

/** Aggregated active plugin contributions catalog exposed to the workbench. */
/** Active Graph/Canvas defaults contributed by one plugin. */
export interface ActivePluginGraphDefaultsEntryUi {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly pluginVersion: string;
  readonly nodeStyleDefaults?: Readonly<
    Record<string, PluginGraphNodeStyleDefault>
  >;
  readonly layoutHints?: Readonly<Record<string, PluginGraphLayoutHint>>;
}

/** Aggregated active plugin contributions catalog exposed to the workbench. */
export interface ActivePluginContributionsUi {
  readonly llmProviders: readonly ActivePluginLlmProviderEntryUi[];
  readonly fileViewers: readonly ActivePluginFileViewerEntryUi[];
  readonly ingestors: readonly ActivePluginIngestorEntryUi[];
  readonly tools: readonly ActivePluginToolEntryUi[];
  readonly graphDefaults?: readonly ActivePluginGraphDefaultsEntryUi[];
  /** Active plugin Canvas node type definitions when provided by the host. */
  readonly canvasNodes?: readonly ActivePluginCanvasNodeEntryUi[];
  /** Active plugin motion/generator node entries when provided by the host. */
  readonly motionNodes?: readonly ActivePluginMotionNodeEntryUi[];
  /** Active validated token-only plugin theme entries when granted `ui:theme`. */
  readonly themes?: readonly ActivePluginThemeEntryUi[];
}

/** Hint describing an installed but inactive or confined plugin viewer. */
export interface PluginViewerAvailabilityHintUi {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly viewerId: string;
  readonly viewerLabel: string;
  readonly extensions: readonly string[];
  readonly state: "disabled" | "pending-consent" | "active" | "error";
  readonly reason: "disabled" | "pending-consent" | "error" | "source-confined";
  readonly errorMessage?: string;
}

/** Recursive node in a sanitized `"structured-tree"` viewer payload. */
export interface PluginStructuredTreeNodeUi {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly children?: readonly PluginStructuredTreeNodeUi[];
}

/** Sanitized viewer payload returned by `renderPluginFileViewer`. */
export type PluginViewerRenderPayloadUi =
  | {
      readonly kind: "markdown";
      readonly title?: string;
      readonly markdown: string;
      readonly summary?: string;
    }
  | {
      readonly kind: "svg-scene";
      readonly title?: string;
      readonly svg: string;
      readonly width?: number;
      readonly height?: number;
      readonly summary?: string;
    }
  | {
      readonly kind: "structured-tree";
      readonly title?: string;
      readonly root: PluginStructuredTreeNodeUi;
      readonly summary?: string;
    }
  | {
      readonly kind: "text";
      readonly title?: string;
      readonly text: string;
      readonly summary?: string;
    };

/** Response returned by `renderPluginFileViewer`. */
export interface PluginRenderFileViewerResultUi {
  readonly pluginId: string;
  readonly viewerId: string;
  readonly panelKind: "file-viewer" | "custom-panel";
  readonly payload: PluginViewerRenderPayloadUi;
}

/** Response returned by `projectPluginCanvas`. */
export interface PluginProjectCanvasResultUi {
  readonly pluginId: string;
  readonly viewerId: string;
  readonly binding: CanvasLinkedViewBinding;
  readonly document: CanvasDocument;
  readonly warnings?: readonly string[];
}

/** Bounded verified plugin Canvas sandbox renderer asset returned by IPC. */
export interface PluginReadCanvasNodeRendererResultUi {
  readonly pluginId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly entry: string;
  readonly sha256: string;
  /** Verified HTML mirrored for diagnostics; iframes mount `url` under strict CSP. */
  readonly html: string;
  /** Canonical `kveria-plugin-asset://` URL serving the verified renderer entry. */
  readonly url: string;
}

/** Eight navigation sections rendered inside `SettingsDialog`. */
export type SettingsSectionId =
  | "appearance"
  | "graph"
  | "editor"
  | "hotkeys"
  | "privacy"
  | "providers"
  | "plugins"
  | "hardware";

/** Non-sensitive credential metadata mirrored from host `CredentialVault`. */
export interface CredentialMetadataUi {
  readonly keyRef: string;
  readonly profileId: string;
  readonly providerId?: string;
  readonly headerName: string;
  readonly scheme: "Bearer" | "Raw";
  readonly label?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Request payload forwarded to host `kveria:credential:store`. */
export interface CredentialStoreRequestUi {
  readonly profileId?: string;
  readonly keyRef: string;
  readonly secret: string;
  readonly providerId?: string;
  readonly label?: string;
  readonly headerName?: string;
  readonly scheme?: "Bearer" | "Raw";
}

/** Non-sensitive store response returned by `kveria:credential:store`. */
export interface CredentialStoreResultUi {
  readonly entry: CredentialMetadataUi;
}

/** Response returned by `kveria:credential:delete`. */
export interface CredentialDeleteResultUi {
  readonly keyRef: string;
  readonly deleted: boolean;
}

/** Response returned by `kveria:credential:list`. */
export interface CredentialListResultUi {
  readonly entries: readonly CredentialMetadataUi[];
}

/** Runtime GPU feature status summary returned by `kveria:app:getGpuStatus`. */
export interface GpuStatusSummary {
  readonly hardwareAccelerationEnabled: boolean;
  readonly compositing: string;
  readonly webgl: string;
  readonly videoDecode: string;
  readonly vulkan: string;
  readonly platform: string;
  readonly switchesApplied: readonly string[];
}

/** Allowlisted MCP tool summary rendered in Settings diagnostics. */
export interface McpStatusToolSummaryUi {
  readonly name: string;
  readonly qualifiedName?: string;
  readonly capability?: string;
  readonly readOnly?: boolean;
  readonly destructive?: boolean;
}

/** Redacted recent MCP error summary rendered in Settings diagnostics. */
export interface McpStatusErrorSummaryUi {
  readonly source: "local-mcp" | "mcp-client";
  readonly code: string;
  readonly summary: string;
  readonly serverId?: string;
  readonly occurredAt?: string;
}

/** Local MCP server status rendered in Settings diagnostics. */
export interface McpLocalServerStatusUi {
  readonly status: "disabled" | "running" | "error" | "unavailable";
  readonly enabled: boolean;
  readonly transport: "stdio" | "none";
  readonly vaultId?: string;
  readonly clientId?: string;
  readonly readOnly: boolean;
  readonly allowlistedCapabilities: readonly string[];
  readonly allowlistedTools: readonly McpStatusToolSummaryUi[];
  readonly recentErrors: readonly McpStatusErrorSummaryUi[];
}

/** Attached `/mcp` client connection status rendered in Settings diagnostics. */
export interface McpClientConnectionStatusUi {
  readonly id: string;
  readonly displayName: string;
  readonly transport: "stdio" | "remote" | "custom";
  readonly protocol?: "streamable-http" | "sse";
  readonly status: "connected" | "disconnected" | "error";
  readonly target: string;
  readonly capability: string;
  readonly attachedAt: string;
  readonly allowlistedTools: readonly McpStatusToolSummaryUi[];
  readonly recentErrors: readonly McpStatusErrorSummaryUi[];
}

/** Bounded redacted MCP telemetry snapshot returned by `kveria:mcp:status`. */
export interface McpStatusResultUi {
  readonly generatedAt: string;
  readonly globalEnabled: boolean;
  readonly airGapped: boolean;
  readonly localServer: McpLocalServerStatusUi;
  readonly connections: readonly McpClientConnectionStatusUi[];
  readonly connectionsTruncated: boolean;
  readonly recentErrors: readonly McpStatusErrorSummaryUi[];
  readonly recentErrorsTruncated: boolean;
}

/** Parsed Markdown heading outline item shown in `DocumentInspectorPanel`. */
export interface NoteHeadingOutlineItem {
  readonly level: number;
  readonly text: string;
  readonly lineNumber: number;
  readonly utf16Offset: number;
}

export type {
  GraphCommitSummary,
  GraphLayerMode,
  GraphProjectRequest,
  GraphProjectResponse,
  GraphProjectionCacheStatus,
  GraphProjectionCluster,
  GraphProjectionCounts,
  GraphProjectionEdge,
  GraphProjectionEdgeKind,
  GraphProjectionEvidence,
  GraphProjectionLayer,
  GraphProjectionNode,
  GraphProjectionNodeKind,
  GraphProjectionQuery,
  GraphProjectionSnapshot,
  GraphProjectionTmsStatus,
  GraphProvenanceTarget,
} from "@kveria/vault-graph";

/** Coalesced filesystem action emitted by `onVaultExternalChange`. */
export type VaultExternalChangeActionUi = "modified" | "added" | "removed";

/** Coalesced filesystem change item carried inside `VaultExternalChangeEventUi`. */
export interface VaultExternalChangeItemUi {
  readonly sourceRefId: string;
  readonly canonicalPath: string;
  readonly action: VaultExternalChangeActionUi;
  readonly osFileId: string | null;
  readonly firstTimestampMs: number;
  readonly lastTimestampMs: number;
}

/** Reconciliation action kind reported inside `VaultExternalChangeReconcileUi`. */
export type VaultExternalReconcileActionKindUi =
  | "unchanged"
  | "added"
  | "edited"
  | "relocated"
  | "moved-and-edited"
  | "source-offline"
  | "missing-pending"
  | "retracted"
  | "restored";

/** Per-document change entry produced by `reconcileVault` and forwarded over IPC. */
export interface VaultExternalReconcileChangeItemUi {
  readonly action: VaultExternalReconcileActionKindUi;
  readonly docId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly previousSourceRefId?: string;
  readonly previousRelativePath?: string;
  readonly oldPath?: string;
  readonly newPath?: string;
}

/** Explicit relocated path pair summary optionally carried in external-change payloads. */
export interface VaultExternalRelocationPairUi {
  readonly oldPath: string;
  readonly newPath: string;
  readonly sourceRefId: string;
  readonly previousSourceRefId?: string;
  readonly docId: string;
  readonly movedAndEdited?: boolean;
}

/** Reconciliation summary attached to `VaultExternalChangeEventUi`. */
export interface VaultExternalChangeReconcileUi {
  readonly vaultId?: string;
  readonly dryRun?: boolean;
  readonly offlineSourceIds?: readonly string[];
  readonly changes?: readonly VaultExternalReconcileChangeItemUi[];
  readonly relocated?: readonly VaultExternalRelocationPairUi[];
}

/** Push event emitted on `kveria:vault:externalChange` after coalesced watcher reconciliation. */
export interface VaultExternalChangeEventUi {
  readonly vaultId: string;
  readonly events: readonly VaultExternalChangeItemUi[];
  readonly affectedSourceRefIds: readonly string[];
  readonly reconcile?: VaultExternalChangeReconcileUi;
  readonly timestamp: string;
}

/** UI scope descriptor for scoped/batch L1 semantic extraction flows. */
export interface L1ExtractionScopeUi {
  readonly kind:
    "vault" | "source" | "folder" | "group" | "docs" | "query-hits";
  readonly label: string;
  readonly sourceRefId?: string;
  readonly parentDir?: string;
  readonly itemPaths?: readonly string[];
  readonly docIds?: readonly string[];
}

/** IPC scope filter accepted by `kveria:vault:extractPlan` and `kveria:vault:extractRun`. */
export interface VaultExtractScopeRequestUi {
  readonly sourceRefId?: string;
  readonly parentDir?: string;
  readonly itemPaths?: readonly string[];
  readonly docIds?: readonly string[];
}

/** Request payload for `kveria:vault:extractPlan`. */
export interface VaultExtractPlanRequestUi {
  readonly vaultId: string;
  readonly scope?: VaultExtractScopeRequestUi;
  readonly provider?: AgentProviderConfig;
}

/** Response returned by `kveria:vault:extractPlan`. */
export interface VaultExtractPlanResponseUi {
  readonly vaultId: string;
  readonly plan: L1ExtractionBatchPlan;
  readonly providerConfigured: boolean;
  readonly autoExtractPolicy: {
    readonly allowed: boolean;
    readonly reason:
      | "allowed_local_free"
      | "disabled_by_policy"
      | "blocked_paid_or_cloud_provider";
    readonly isFreeLocalModel: boolean;
  };
}

/** Request payload for `kveria:vault:extractRun`. */
export interface VaultExtractRunRequestUi extends VaultExtractPlanRequestUi {
  readonly confirmed: boolean;
  readonly trigger?: "batch" | "on-demand";
  readonly maxBudgetUsd?: number;
}

/** Response returned by `kveria:vault:extractRun`. */
export interface VaultExtractRunResponseUi extends L1ExtractionJobResult {
  readonly vaultId: string;
}

/** Structural subset of the Electron preload bridge accessed safely in browser code. */
export interface KveriaRendererBridge {
  readonly resolvePaths?: () => Promise<{
    readonly paths: {
      readonly configHome: string;
      readonly dataHome: string;
      readonly stateHome: string;
      readonly cacheHome: string;
      readonly profilesDir: string;
      readonly defaultVaultsDir: string;
      readonly pluginsDir: string;
      readonly logsDir: string;
    };
    readonly isFirstLaunch: boolean;
  }>;
  readonly completeOnboarding?: (input: {
    readonly locale: LocaleId;
    readonly theme: ThemeMode;
    readonly createQuickstart: boolean;
    readonly vaultName?: string;
    readonly vaultRootUri?: string;
    readonly createdAt?: string;
    readonly avatar?: ProfileAvatarConfig;
  }) => Promise<{
    readonly paths: { readonly profilesDir: string };
    readonly profile: ProfileConfig;
    readonly quickstartVault: VaultManifest | null;
  }>;
  readonly openVault?: (request: {
    readonly vaultIdOrPath: string;
  }) => Promise<{
    readonly manifest: VaultManifest;
    readonly manifestPath: string;
    readonly mountReport?: VaultMountStatusReportUi;
  }>;
  readonly createQuickstartVault?: (request?: {
    readonly name?: string;
    readonly rootUri?: string;
    readonly createdAt?: string;
    readonly seedIfEmpty?: boolean;
  }) => Promise<{
    readonly manifest: VaultManifest;
    readonly manifestPath: string;
  }>;
  readonly createVault?: (request: {
    readonly name: string;
    readonly rootPath?: string;
    readonly id?: string;
    readonly initialNoteName?: string;
    readonly initialNoteContent?: string;
    readonly createdAt?: string;
  }) => Promise<{
    readonly manifest: VaultManifest;
    readonly manifestPath: string;
    readonly rootDir: string;
    readonly initialNotePath: string;
  }>;
  readonly scanVaultTree?: (request?: {
    readonly vaultId?: string;
    readonly maxDepth?: number;
  }) => Promise<{
    readonly vaultId: string;
    readonly nodes: readonly VaultExplorerNode[];
    readonly mountReport?: VaultMountStatusReportUi;
  }>;
  readonly readNote?: (request: {
    readonly vaultId?: string;
    readonly filePath: string;
  }) => Promise<{
    readonly vaultId: string;
    readonly filePath: string;
    readonly content: string;
    readonly byteSize: number;
    readonly mtimeMs: number;
    readonly sha256?: string;
  }>;
  readonly saveNote?: (request: {
    readonly vaultId?: string;
    readonly filePath: string;
    readonly content: string;
    readonly expectedSha256?: string;
    readonly reconcile?: boolean;
  }) => Promise<{
    readonly ok?: boolean;
    readonly conflict?: boolean;
    readonly code?: "SAVE_CONFLICT";
    readonly reason?: "hash_mismatch" | "file_missing";
    readonly vaultId: string;
    readonly filePath: string;
    readonly byteSize?: number;
    readonly sha256?: string;
    readonly currentSha256?: string | null;
    readonly diskExists?: boolean;
    readonly reconciled: boolean;
  }>;
  readonly readCanvas?: (request: {
    readonly vaultId?: string;
    readonly filePath: string;
  }) => Promise<{
    readonly vaultId: string;
    readonly filePath: string;
    readonly content: string;
    readonly byteSize: number;
    readonly mtimeMs: number;
    readonly sha256: string;
    readonly readOnly?: boolean;
    readonly sourceRefId?: string;
  }>;
  readonly saveCanvas?: (request: {
    readonly vaultId?: string;
    readonly filePath: string;
    readonly content: string;
    readonly expectedSha256?: string;
    readonly reconcile?: boolean;
  }) => Promise<{
    readonly ok?: boolean;
    readonly conflict?: boolean;
    readonly code?: "SAVE_CONFLICT";
    readonly reason?: "hash_mismatch" | "file_missing";
    readonly vaultId: string;
    readonly filePath: string;
    readonly byteSize?: number;
    readonly sha256?: string;
    readonly currentSha256?: string | null;
    readonly diskExists?: boolean;
    readonly reconciled?: boolean;
  }>;
  readonly createCanvas?: (request: {
    readonly vaultId?: string;
    readonly parentDir?: string;
    readonly sourceRefId?: string;
    readonly activePath?: string;
    readonly activeSourceRefId?: string;
    readonly viewKind?: VaultCreationViewKindUi;
    readonly placement?: VaultNewFilePlacement;
    readonly fileName: string;
    readonly content?: string;
    readonly overwrite?: boolean;
    readonly autoRenameOnCollision?: boolean;
  }) => Promise<{
    readonly vaultId: string;
    readonly filePath: string;
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly hiddenByGlob?: boolean;
    readonly globWarning?: string;
    readonly fellBackToDefault?: boolean;
    readonly fallbackReason?: VaultTargetFallbackReasonUi;
  }>;
  readonly exportCanvas?: (request: {
    readonly vaultId?: string;
    readonly format: CanvasExportFormat;
    readonly fileName: string;
    readonly content: string;
    readonly encoding: "utf8" | "base64";
    readonly sourcePath?: string;
    readonly activePath?: string;
    readonly viewKind?: VaultCreationViewKindUi;
    readonly placement?: VaultNewFilePlacement;
    readonly overwrite?: boolean;
    readonly autoRenameOnCollision?: boolean;
  }) => Promise<{
    readonly vaultId: string;
    readonly filePath: string;
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly fileName: string;
    readonly format: CanvasExportFormat;
    readonly byteSize: number;
    readonly sha256: string;
    readonly renamed: boolean;
  }>;
  readonly importCanvas?: (request: {
    readonly vaultId?: string;
    readonly filePath: string;
  }) => Promise<{
    readonly vaultId: string;
    readonly filePath: string;
    readonly sourceSha256: string;
    readonly content: string;
    readonly warnings: readonly string[];
    readonly suggestedFileName: string;
  }>;
  readonly createNote?: (request: {
    readonly vaultId?: string;
    readonly parentDir?: string;
    readonly sourceRefId?: string;
    readonly activePath?: string;
    readonly activeSourceRefId?: string;
    readonly viewKind?: VaultCreationViewKindUi;
    readonly placement?: VaultNewFilePlacement;
    readonly fileName: string;
    readonly content?: string;
    readonly overwrite?: boolean;
    readonly genericFile?: boolean;
    readonly autoRenameOnCollision?: boolean;
  }) => Promise<{
    readonly vaultId: string;
    readonly filePath: string;
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly hiddenByGlob?: boolean;
    readonly globWarning?: string;
    readonly fellBackToDefault?: boolean;
    readonly fallbackReason?: VaultTargetFallbackReasonUi;
  }>;
  readonly createFolder?: (request: {
    readonly vaultId?: string;
    readonly parentDir?: string;
    readonly sourceRefId?: string;
    readonly activePath?: string;
    readonly activeSourceRefId?: string;
    readonly viewKind?: VaultCreationViewKindUi;
    readonly placement?: VaultNewFilePlacement;
    readonly folderName: string;
    readonly autoRenameOnCollision?: boolean;
  }) => Promise<{
    readonly vaultId: string;
    readonly folderPath: string;
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly hiddenByGlob?: boolean;
    readonly globWarning?: string;
    readonly fellBackToDefault?: boolean;
    readonly fallbackReason?: VaultTargetFallbackReasonUi;
  }>;
  readonly attachVaultSource?: (request: {
    readonly vaultId?: string;
    readonly rootUri: string;
    readonly label?: string;
    readonly sourceRefId?: string;
    readonly access: SourceRefAccessMode;
    readonly includeGlobs?: readonly string[];
    readonly excludeGlobs?: readonly string[];
  }) => Promise<{
    readonly manifest: VaultManifest;
    readonly manifestPath: string;
    readonly source: SourceRef;
    readonly homeSourceCreated?: boolean;
  }>;
  readonly importVaultDroppedItems?: (
    request: VaultImportDroppedItemsRequestUi,
  ) => Promise<VaultImportDroppedItemsResultUi>;
  readonly getPathForFile?: (file: File) => string | null;
  readonly detachVaultSource?: (request: {
    readonly vaultId?: string;
    readonly sourceRefId: string;
  }) => Promise<{
    readonly manifest: VaultManifest;
    readonly manifestPath: string;
    readonly detachedSourceId: string;
    readonly detachedRootPath?: string;
    readonly remainingSourceCount: number;
  }>;
  readonly updateVaultSettings?: (request: {
    readonly vaultId?: string;
    readonly newFilePlacement?: VaultNewFilePlacement;
    readonly defaultTargetSourceId?: string;
    readonly linkUpdatePolicy?: VaultLinkUpdatePolicy;
  }) => Promise<{
    readonly manifest: VaultManifest;
    readonly manifestPath: string;
  }>;
  readonly renameVaultItem?: (request: {
    readonly vaultId?: string;
    readonly itemPath: string;
    readonly newName: string;
    readonly linkPolicy?: "always" | "never";
  }) => Promise<{
    readonly ok?: boolean;
    readonly requiresConfirmation?: boolean;
    readonly reason?: "link_update_prompt";
    readonly pendingFileCount?: number;
    readonly pendingLinkCount?: number;
    readonly vaultId: string;
    readonly oldPath: string;
    readonly newPath: string;
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly isDirectory: boolean;
    readonly rewrittenLinksCount: number;
    readonly rewrittenFiles?: number;
    readonly skippedReadOnlyCount?: number;
    readonly hiddenByGlob?: boolean;
    readonly globWarning?: string;
  }>;
  readonly trashVaultItem?: (request: {
    readonly vaultId?: string;
    readonly itemPath: string;
    readonly confirmedNonEmpty?: boolean;
    readonly allowPermanentDeleteFallback?: boolean;
  }) => Promise<{
    readonly ok: boolean;
    readonly vaultId: string;
    readonly itemPath: string;
    readonly sourceRefId?: string;
    readonly relativePath?: string;
    readonly isDirectory: boolean;
    readonly trashed: boolean;
    readonly permanentlyDeleted: boolean;
    readonly requiresConfirmation?: boolean;
    readonly reason?: "non_empty_folder" | "trash_unavailable";
    readonly entryCount?: number;
    readonly errorMessage?: string;
  }>;
  readonly moveVaultItem?: (request: {
    readonly vaultId?: string;
    readonly itemPath: string;
    readonly targetDirPath?: string;
    readonly targetSourceRefId?: string;
    readonly targetFileName?: string;
    readonly mode: "move" | "copy";
    readonly linkPolicy?: "always" | "never";
  }) => Promise<{
    readonly ok?: boolean;
    readonly requiresConfirmation?: boolean;
    readonly reason?: "link_update_prompt";
    readonly pendingFileCount?: number;
    readonly pendingLinkCount?: number;
    readonly vaultId: string;
    readonly mode: "move" | "copy";
    readonly oldPath: string;
    readonly newPath: string;
    readonly oldSourceRefId: string;
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly isDirectory: boolean;
    readonly rewrittenFileCount: number;
    readonly rewrittenLinkCount: number;
    readonly skippedReadOnlyCount: number;
    readonly hiddenByGlob?: boolean;
    readonly globWarning?: string;
  }>;
  readonly saveAttachment?: (request: {
    readonly vaultId?: string;
    readonly activeNotePath?: string;
    readonly activeSourceRefId?: string;
    readonly fileName?: string;
    readonly mimeType?: string;
    readonly dataBase64: string;
    readonly isClipboardPaste?: boolean;
    readonly altText?: string;
    readonly storageMode?: VaultAttachmentStorageMode;
  }) => Promise<{
    readonly vaultId: string;
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly filePath: string;
    readonly fileName: string;
    readonly sha256: string;
    readonly byteSize: number;
    readonly mimeType: SafeAttachmentMimeType;
    readonly linkTarget: string;
    readonly markdown: string;
    readonly mediaUrl: string;
    readonly deduplicated: boolean;
    readonly fellBackToManagedHome: boolean;
    readonly manifestUpdated: boolean;
    readonly manifest?: VaultManifest;
    readonly docId?: string;
    readonly registeredL0: boolean;
  }>;
  readonly findUnusedAttachments?: (request?: {
    readonly vaultId?: string;
  }) => Promise<FindUnusedVaultAttachmentsResult>;
  readonly updateVaultAttachmentSettings?: (request: {
    readonly vaultId?: string;
    readonly attachmentStorageMode?: VaultAttachmentStorageMode;
    readonly compressOversizedImages?: boolean;
  }) => Promise<{
    readonly manifest: VaultManifest;
    readonly manifestPath: string;
  }>;
  readonly readVisualDocument?: (request: {
    readonly vaultId?: string;
    readonly docId?: string;
    readonly filePath?: string;
  }) => Promise<{
    readonly vaultId: string;
    readonly docId: string;
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly filePath: string;
    readonly title: string;
    readonly mediaKind: DocMediaKind;
    readonly annotations: readonly VisualAnnotationEntry[];
    readonly sidecar: VisualAnnotationSidecar;
    readonly pages: readonly ReaderPageItem[];
    readonly readingDirection?: ReadingDirection;
    readonly book?: EbookDocument;
    readonly ebookErrorCode?: EbookParseErrorCode;
    readonly errorMessage?: string;
  }>;
  readonly readAnnotations?: (request: {
    readonly vaultId?: string;
    readonly docId: string;
  }) => Promise<{
    readonly vaultId: string;
    readonly docId: string;
    readonly exists: boolean;
    readonly sidecar: VisualAnnotationSidecar;
    readonly annotations: readonly VisualAnnotationEntry[];
  }>;
  readonly upsertAnnotation?: (request: {
    readonly vaultId?: string;
    readonly docId: string;
    readonly annotation: VisualAnnotationInput;
  }) => Promise<{
    readonly vaultId: string;
    readonly docId: string;
    readonly sidecar: VisualAnnotationSidecar;
    readonly annotations: readonly VisualAnnotationEntry[];
  }>;
  readonly applyUserOcrCorrection?: (request: {
    readonly vaultId?: string;
    readonly docId: string;
    readonly anchorId: string;
    readonly userCorrectedText: string;
  }) => Promise<{
    readonly vaultId: string;
    readonly docId: string;
    readonly sidecar: VisualAnnotationSidecar;
    readonly annotations: readonly VisualAnnotationEntry[];
  }>;
  readonly applyMachineOcr?: (request: {
    readonly vaultId?: string;
    readonly docId: string;
    readonly anchorId: string;
    readonly machineOcrText: string;
    readonly cropSha256?: string;
  }) => Promise<{
    readonly vaultId: string;
    readonly docId: string;
    readonly sidecar: VisualAnnotationSidecar;
    readonly annotations: readonly VisualAnnotationEntry[];
  }>;
  readonly deleteAnnotation?: (request: {
    readonly vaultId?: string;
    readonly docId: string;
    readonly anchorId: string;
  }) => Promise<{
    readonly vaultId: string;
    readonly docId: string;
    readonly sidecar: VisualAnnotationSidecar;
    readonly annotations: readonly VisualAnnotationEntry[];
  }>;
  readonly exportCompanionNote?: (request: {
    readonly vaultId?: string;
    readonly docId: string;
    readonly title?: string;
    readonly sourcePath?: string;
    readonly fileName?: string;
    readonly activePath?: string;
    readonly activeSourceRefId?: string;
    readonly parentDir?: string;
    readonly sourceRefId?: string;
    readonly placement?: VaultNewFilePlacement;
    readonly overwrite?: boolean;
    readonly autoRenameOnCollision?: boolean;
    readonly includeMachineOcrWhenVerified?: boolean;
  }) => Promise<{
    readonly vaultId: string;
    readonly docId: string;
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly filePath: string;
    readonly fileName: string;
    readonly sha256: string;
    readonly byteSize: number;
    readonly content: string;
    readonly annotationCount: number;
    readonly collided: boolean;
    readonly fellBackToDefault: boolean;
    readonly fallbackReason: VaultTargetFallbackReasonUi;
    readonly hiddenByGlob: boolean;
    readonly globWarning?: string;
  }>;
  readonly resolveAnchorPreview?: (request: {
    readonly vaultId?: string;
    readonly uri: string;
  }) => Promise<VisualAnchorPreview>;
  readonly vaultGrep?: (request: {
    readonly vaultId?: string;
    readonly pattern: string;
    readonly mode?: VaultGrepMode;
    readonly caseSensitive?: boolean;
    readonly wholeWord?: boolean;
    readonly sourceId?: string;
    readonly includeGlobs?: readonly string[];
    readonly excludeGlobs?: readonly string[];
    readonly maxMatches?: number;
    readonly offset?: number;
    readonly contextLines?: number;
  }) => Promise<{
    readonly vaultId: string;
    readonly pattern: string;
    readonly mode: VaultGrepMode;
    readonly caseSensitive: boolean;
    readonly matches: readonly VaultGrepMatch[];
    readonly totalMatches: number;
    readonly truncated: boolean;
    readonly offset?: number;
    readonly hasMore?: boolean;
    readonly searchedFiles: number;
    readonly skippedBinaryFiles: number;
    readonly skippedOversizeFiles: number;
  }>;
  readonly vaultExtractPlan?: (
    request: VaultExtractPlanRequestUi,
  ) => Promise<VaultExtractPlanResponseUi>;
  readonly vaultExtractRun?: (
    request: VaultExtractRunRequestUi,
  ) => Promise<VaultExtractRunResponseUi>;
  readonly projectGraph?: (
    request?: GraphProjectRequest,
  ) => Promise<GraphProjectResponse>;
  readonly queryQcce?: (request: {
    readonly vaultId: string;
    readonly question: string;
    readonly maxRevealOrdinal?: number | null;
    readonly asOf?: string | null;
    readonly maxCards?: number;
    readonly maxContextBytes?: number;
    readonly hops?: number;
    readonly scopeFilter?: string | null;
    readonly includeStructuralHubs?: boolean;
    readonly includeReviewFlagged?: boolean;
    readonly ftsLimit?: number;
    readonly locale?: LocaleId;
  }) => Promise<{
    readonly vaultId: string;
    readonly qcce?: {
      readonly stateHash?: string;
      readonly cards?: readonly {
        readonly assertionId: string;
        readonly predicate: string;
        readonly subjectId: string;
        readonly objectRef: string;
        readonly subjectLabel: string | null;
        readonly objectLabel: string | null;
        readonly commitId: string;
        readonly revealOrdinal: number;
        readonly docId: string;
        readonly blockId: string | null;
        readonly charStart: number;
        readonly charEnd: number;
        readonly quote: string;
        readonly quoteSha256: string;
        readonly hopDistance: number;
        readonly needsReview: boolean;
        readonly reviewReasons: readonly string[];
      }[];
      readonly ftsMatchedDocIds?: readonly string[];
      readonly coverage?: {
        readonly tier: VaultCoverageTier;
        readonly includesUnextractedHits?: boolean;
        readonly unextractedMatchedDocIds?: readonly string[];
        readonly disclosure?: { readonly message?: string };
      };
    };
    readonly ftsHits?: readonly {
      readonly chunkId: string;
      readonly docId: string;
      readonly chunkIndex: number;
      readonly content: string;
      readonly tags: readonly string[];
      readonly rank: number;
    }[];
    readonly evidenceCards?: readonly EvidenceCard[];
    readonly coverageTier?: VaultCoverageTier;
    readonly degradedToL0KeywordOnly?: boolean;
    readonly l0FallbackNotice?: string | null;
    readonly localQueryCostUsd?: number;
    readonly asOfCommitSeq?: number;
    readonly headCommitSeq?: number;
    readonly horizon?: string | number | null;
    readonly unextractedMatchedDocIds?: readonly string[];
    readonly l1ExtractPlan?: L1ExtractionBatchPlan | null;
  }>;
  readonly openDialogPath?: (request: {
    readonly mode: "open-folder" | "open-files" | "open-vault" | "open-kvpkg";
    readonly title?: string;
    readonly defaultPath?: string;
    readonly allowMultiple?: boolean;
  }) => Promise<{
    readonly canceled: boolean;
    readonly filePaths: readonly string[];
  }>;
  readonly openExternalUrl?: (request: {
    readonly url: string;
  }) => Promise<{ readonly opened: boolean }>;
  readonly getProfile?: (request?: { readonly profileId?: string }) => Promise<{
    readonly profile: ProfileConfig | null;
    readonly activeVault: {
      readonly manifest: VaultManifest;
      readonly manifestPath: string;
      readonly mountReport?: VaultMountStatusReportUi;
    } | null;
    readonly vaultRestore?: {
      readonly attempted: boolean;
      readonly restored: boolean;
      readonly failureReason?:
        | "manifest_missing"
        | "manifest_invalid"
        | "manifest_unreadable"
        | "manifest_id_mismatch";
    };
    readonly paths: { readonly profilesDir: string };
    readonly isFirstLaunch: boolean;
  }>;
  readonly updateProfile?: (request: {
    readonly profileId?: string;
    readonly locale?: LocaleId;
    readonly theme?: ThemeMode;
    readonly vimPreviewEnabled?: boolean;
    readonly appearance?: Partial<ProfileAppearanceConfig>;
    readonly editorBehavior?: Partial<ProfileEditorBehaviorConfig>;
    readonly workspaceWm?: Partial<WorkspaceWmConfig>;
    readonly avatar?: ProfileAvatarConfig;
    readonly itemCustomizations?: Readonly<
      Record<string, VaultItemCustomization>
    >;
    readonly fileGroups?: readonly VaultFileGroup[];
    readonly explorerViewMode?: ExplorerViewMode;
    readonly keymapOverrides?: Readonly<Record<string, string>>;
    readonly hardwareAcceleration?: boolean;
    readonly airGapped?: boolean;
    readonly recentVaultIds?: readonly string[];
    readonly providers?: readonly LlmProviderBinding[];
    readonly activeProviderId?: string | null;
  }) => Promise<{
    readonly profile: ProfileConfig;
  }>;
  readonly storeCredential?: (
    request: CredentialStoreRequestUi,
  ) => Promise<CredentialStoreResultUi>;
  readonly deleteCredential?: (request: {
    readonly keyRef: string;
  }) => Promise<CredentialDeleteResultUi>;
  readonly listCredentials?: (request?: {
    readonly profileId?: string;
  }) => Promise<CredentialListResultUi>;
  readonly getGpuStatus?: () => Promise<GpuStatusSummary>;
  readonly getMcpStatus?: (request?: {
    readonly serverId?: string;
  }) => Promise<McpStatusResultUi>;
  readonly popoutPanel?: (request: {
    readonly panel:
      | "explorer"
      | "notes"
      | "graph"
      | "reader"
      | "evidence"
      | "agents"
      | "inspector"
      | "canvas"
      | "workflow"
      | "terminal";
    readonly title: string;
    readonly notePath?: string;
    readonly agentSessionId?: string;
    readonly width?: number;
    readonly height?: number;
  }) => Promise<{
    readonly windowId: string;
    readonly nativeWindowed: boolean;
  }>;
  readonly dockBackPanel?: (request: {
    readonly windowId: string;
    readonly panel:
      | "explorer"
      | "notes"
      | "graph"
      | "reader"
      | "evidence"
      | "agents"
      | "inspector"
      | "canvas"
      | "workflow"
      | "terminal";
    readonly title: string;
    readonly notePath?: string;
    readonly agentSessionId?: string;
    readonly restoreToLayout?: boolean;
  }) => Promise<{
    readonly windowId: string;
    readonly dockedBack: boolean;
  }>;
  readonly minimizeWindow?: () => Promise<{
    readonly ok: boolean;
    readonly maximized?: boolean;
  }>;
  readonly toggleMaximizeWindow?: () => Promise<{
    readonly ok: boolean;
    readonly maximized?: boolean;
  }>;
  readonly closeWindow?: () => Promise<{
    readonly ok: boolean;
    readonly maximized?: boolean;
  }>;
  readonly getWindowState?: () => Promise<{
    readonly maximized: boolean;
    readonly frameless: boolean;
    readonly fullscreen?: boolean;
    readonly fullScreen?: boolean;
  }>;
  readonly setWindowFullscreen?: (fullscreen: boolean) => Promise<{
    readonly ok: boolean;
    readonly fullscreen?: boolean;
  }>;
  readonly toggleWindowFullscreen?: () => Promise<{
    readonly ok: boolean;
    readonly fullscreen?: boolean;
  }>;
  readonly relocateVaultSource?: (request: {
    readonly vaultIdOrPath: string;
    readonly sourceRefId: string;
    readonly nextRootUri: string;
  }) => Promise<unknown>;
  readonly getVaultMountStatus?: (request?: {
    readonly vaultId?: string;
  }) => Promise<VaultMountStatusReportUi>;
  readonly setVaultMountOverride?: (request: {
    readonly vaultId?: string;
    readonly sourceRefId: string;
    readonly localRootUriOrPath?: string;
    readonly offlineOnDevice?: boolean;
    readonly clearOverride?: boolean;
  }) => Promise<{
    readonly vaultId: string;
    readonly sourceRefId: string;
    readonly mountsFilePath: string;
    readonly cleared: boolean;
    readonly override?: VaultSourceMountOverrideUi;
    readonly mountReport: VaultMountStatusReportUi;
  }>;
  readonly runDoctor?: (request: {
    readonly vaultId: string;
    readonly checkHorizons?: boolean;
    readonly checkCharCutoffs?: boolean;
  }) => Promise<unknown>;
  readonly installLocalPlugin?: (request: {
    readonly bundlePath: string;
    readonly expectedBundleSha256?: string;
    readonly overwrite?: boolean;
  }) => Promise<unknown>;
  readonly listPlugins?: (request?: {
    readonly profileId?: string;
    readonly vaultId?: string;
  }) => Promise<{
    readonly profileId: string;
    readonly vaultId?: string;
    readonly globalPluginsEnabled: boolean;
    readonly airGapped: boolean;
    readonly plugins: readonly BridgePluginListItem[];
  }>;
  readonly enablePlugin?: (request: {
    readonly pluginId: string;
    readonly scope?: "profile" | "vault";
    readonly profileId?: string;
    readonly vaultId?: string;
  }) => Promise<BridgePluginActionResult>;
  readonly disablePlugin?: (request: {
    readonly pluginId: string;
    readonly scope?: "profile" | "vault";
    readonly profileId?: string;
    readonly vaultId?: string;
  }) => Promise<{
    readonly pluginId: string;
    readonly status: PluginActivationStatus;
    readonly runtimeHealth: string;
    readonly plugin: BridgePluginListItem;
  }>;
  readonly grantPluginCapabilities?: (request: {
    readonly pluginId: string;
    readonly capabilities?: readonly string[];
    readonly expectedManifestSha256?: string;
    readonly autoActivate?: boolean;
    readonly allowedSourceRefIds?: readonly string[];
    readonly allowedVaultIds?: readonly string[];
    readonly profileId?: string;
  }) => Promise<BridgePluginActionResult>;
  readonly retryPlugin?: (request: {
    readonly pluginId: string;
    readonly profileId?: string;
  }) => Promise<BridgePluginActionResult>;
  readonly getActivePluginContributions?: (request?: {
    readonly vaultId?: string;
    readonly extension?: string;
    readonly sourceRefId?: string;
  }) => Promise<{
    readonly vaultId?: string;
    readonly catalog: ActivePluginContributionsUi;
    readonly viewerHints: readonly PluginViewerAvailabilityHintUi[];
  }>;
  readonly renderPluginFileViewer?: (request: {
    readonly pluginId: string;
    readonly viewerId: string;
    readonly filePath: string;
    readonly vaultId?: string;
    readonly sourceRefId?: string;
    readonly timeoutMs?: number;
  }) => Promise<PluginRenderFileViewerResultUi>;
  readonly projectPluginCanvas?: (request: {
    readonly pluginId: string;
    readonly viewerId: string;
    readonly filePath: string;
    readonly vaultId?: string;
    readonly sourceRefId?: string;
    readonly params?: Readonly<Record<string, unknown>>;
    readonly mode?: "linked" | "snapshot";
    readonly timeoutMs?: number;
  }) => Promise<PluginProjectCanvasResultUi>;
  readonly readPluginCanvasNodeRenderer?: (request: {
    readonly pluginId: string;
    readonly nodeType: string;
    readonly typeVersion: number;
  }) => Promise<PluginReadCanvasNodeRendererResultUi>;
  readonly invokePluginMotionNode?: (
    request: PluginInvokeMotionNodeRequestUi,
  ) => Promise<PluginInvokeMotionNodeResultUi>;
  readonly openPty?: (request: {
    readonly command: string;
    readonly args?: readonly string[];
    readonly cwd?: string;
    readonly cols?: number;
    readonly rows?: number;
    readonly title?: string;
  }) => Promise<{
    readonly sessionId: string;
    readonly pid: number;
    readonly command: string;
    readonly cwd: string;
    readonly cols: number;
    readonly rows: number;
    readonly createdAt: string;
  }>;
  readonly writePty?: (request: {
    readonly sessionId: string;
    readonly data: string;
  }) => Promise<void>;
  readonly resizePty?: (request: {
    readonly sessionId: string;
    readonly cols: number;
    readonly rows: number;
  }) => Promise<void>;
  readonly closePty?: (request: {
    readonly sessionId: string;
  }) => Promise<{ readonly sessionId: string; readonly closed: boolean }>;
  readonly setPtyApproval?: (request: {
    readonly approved: boolean;
  }) => Promise<{ readonly approved: boolean }>;
  readonly startAgentRun?: (request: {
    readonly vaultId?: string;
    readonly sessionId?: string;
    readonly title?: string;
    readonly question: string;
    readonly runtimeKind?: "builtin" | "acp";
    readonly provider?: AgentProviderConfig;
    readonly acp?: {
      readonly adapterId?: string;
      readonly cwd?: string;
      readonly vaultWriteGrant?: "allow" | "prompt" | "deny";
      readonly mcpReadOnly?: boolean;
      readonly allowedSourceRefIds?: readonly string[];
    };
    readonly canvasContext?: {
      readonly filePath?: string;
      readonly sourceRefId?: string;
      readonly relativePath?: string;
      readonly selection?: {
        readonly nodeIds?: readonly string[];
        readonly edgeIds?: readonly string[];
        readonly strokeIds?: readonly string[];
        readonly summary?: string;
      };
    };
    readonly maxOutputTokens?: number;
    readonly temperature?: number;
    readonly allowDegradedFallback?: boolean;
    readonly enableBuiltInTools?: boolean;
    readonly stream?: boolean;
    readonly l0SpanTopK?: number;
    readonly l0SpanBudgetBytes?: number;
    readonly locale?: LocaleId;
    readonly activeSkillNames?: readonly string[];
    readonly autoMatchSkills?: boolean;
  }) => Promise<{
    readonly runId: string;
    readonly sessionId: string;
    readonly vaultId: string;
    readonly status: "running";
    readonly startedAt: string;
  }>;
  readonly cancelAgentRun?: (request: { readonly runId: string }) => Promise<{
    readonly runId: string;
    readonly cancelled: boolean;
  }>;
  readonly resolveAgentApproval?: (request: {
    readonly runId: string;
    readonly approvalId: string;
    readonly decision: AgentChatApprovalDecision;
  }) => Promise<{
    readonly runId: string;
    readonly approvalId: string;
    readonly decision: AgentChatApprovalDecision;
    readonly resolved: boolean;
  }>;
  readonly listAgentSessions?: (request?: {
    readonly vaultId?: string;
  }) => Promise<{
    readonly vaultId: string;
    readonly sessions: readonly AgentSessionSummaryItem[];
  }>;
  readonly getAgentSessionHistory?: (request: {
    readonly vaultId?: string;
    readonly sessionId: string;
    readonly limit?: number;
  }) => Promise<{
    readonly vaultId: string;
    readonly session: {
      readonly id: string;
      readonly title: string;
      readonly runtimeKind: string;
      readonly createdAt: string;
      readonly updatedAt: string;
    };
    readonly turns: readonly {
      readonly id: string;
      readonly role: "user" | "assistant" | "system";
      readonly contentPreview: string;
      readonly createdAt: string;
    }[];
    readonly decisions: readonly {
      readonly id: string;
      readonly turnId: string;
      readonly status: string;
      readonly title: string;
      readonly rationale: string;
      readonly createdAt: string;
    }[];
    readonly toolCalls: readonly {
      readonly id: string;
      readonly turnId: string;
      readonly toolName: string;
      readonly callId: string;
      readonly status: "ok" | "error" | "denied";
      readonly durationMs: number;
      readonly outputPreview: string;
      readonly createdAt: string;
    }[];
    readonly activeRun?: {
      readonly runId: string;
      readonly status: "running" | "awaiting_approval";
      readonly pendingApprovalIds: readonly string[];
    };
  }>;
  readonly inspectContextSession?: (
    request: ContextInspectSessionRequest,
  ) => Promise<ContextInspectSessionResult>;
  readonly inspectContextSnapshot?: (
    request: ContextInspectSnapshotRequest,
  ) => Promise<ContextInspectSnapshotResult>;
  readonly rollbackPromptRevision?: (
    request: ContextRollbackRevisionRequest,
  ) => Promise<ContextRollbackRevisionResult>;
  readonly readWorkflow?: (request: {
    readonly vaultId?: string;
    readonly filePath: string;
  }) => Promise<{
    readonly vaultId: string;
    readonly filePath: string;
    readonly content: string;
    readonly byteSize: number;
    readonly mtimeMs: number;
    readonly sha256: string;
    readonly readOnly: boolean;
    readonly sourceRefId: string;
  }>;
  readonly saveWorkflow?: (request: {
    readonly vaultId?: string;
    readonly filePath: string;
    readonly content: string;
    readonly expectedSha256?: string;
    readonly reconcile?: boolean;
  }) => Promise<{
    readonly ok?: boolean;
    readonly conflict?: boolean;
    readonly code?: "SAVE_CONFLICT";
    readonly reason?: "hash_mismatch" | "file_missing";
    readonly vaultId: string;
    readonly filePath: string;
    readonly byteSize?: number;
    readonly sha256?: string;
    readonly currentSha256?: string | null;
    readonly diskExists?: boolean;
    readonly reconciled?: boolean;
  }>;
  readonly createWorkflow?: (request: {
    readonly vaultId?: string;
    readonly parentDir?: string;
    readonly sourceRefId?: string;
    readonly activePath?: string;
    readonly activeSourceRefId?: string;
    readonly viewKind?: VaultCreationViewKindUi;
    readonly placement?: VaultNewFilePlacement;
    readonly fileName: string;
    readonly content?: string;
    readonly overwrite?: boolean;
    readonly autoRenameOnCollision?: boolean;
  }) => Promise<{
    readonly vaultId: string;
    readonly filePath: string;
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly hiddenByGlob?: boolean;
    readonly globWarning?: string;
    readonly fellBackToDefault?: boolean;
    readonly fallbackReason?: VaultTargetFallbackReasonUi;
  }>;
  readonly validateWorkflow?: (
    request: WorkflowValidateRequest,
  ) => Promise<WorkflowValidateResult>;
  readonly createWorkflowDocument?: (request: {
    readonly document: unknown;
  }) => Promise<{ readonly document: WorkflowDocument }>;
  readonly runWorkflow?: (request: {
    readonly document: unknown;
    readonly inputs?: Readonly<Record<string, WorkflowJsonValue>>;
    readonly seed?: number;
    readonly invalidateNodeIds?: readonly string[];
    readonly useCache?: boolean;
    readonly documentSha256?: string;
  }) => Promise<WorkflowStartRunResult>;
  readonly cancelWorkflowRun?: (request: {
    readonly runId: string;
  }) => Promise<WorkflowCancelRunResult>;
  readonly pauseWorkflowRun?: (request: {
    readonly runId: string;
  }) => Promise<WorkflowPauseRunResult>;
  readonly resumeWorkflowRun?: (request: {
    readonly runId: string;
    readonly fromFailedNode?: boolean;
    readonly invalidateNodeIds?: readonly string[];
    readonly document?: unknown;
  }) => Promise<WorkflowResumeRunResult>;
  readonly getWorkflowRun?: (request: {
    readonly runId: string;
    readonly logLimit?: number;
    readonly traceLimit?: number;
  }) => Promise<{ readonly run: WorkflowRunRecord | null }>;
  readonly listWorkflowRuns?: (request?: {
    readonly workflowId?: string;
    readonly limit?: number;
  }) => Promise<WorkflowListRunsResult>;
  readonly listWorkflowTriggers?: (
    request?: WorkflowTriggerListRequest,
  ) => Promise<WorkflowTriggerListResult>;
  readonly createWorkflowTrigger?: (
    request: WorkflowTriggerCreateRequest,
  ) => Promise<WorkflowTriggerCreateResult>;
  readonly pauseWorkflowTrigger?: (request: {
    readonly triggerId: string;
  }) => Promise<WorkflowTriggerStateResult>;
  readonly resumeWorkflowTrigger?: (request: {
    readonly triggerId: string;
  }) => Promise<WorkflowTriggerStateResult>;
  readonly deleteWorkflowTrigger?: (request: {
    readonly triggerId: string;
  }) => Promise<WorkflowTriggerDeleteResult>;
  readonly listWorkflowTriggerEvents?: (
    request?: WorkflowTriggerListEventsRequest,
  ) => Promise<WorkflowTriggerListEventsResult>;
  readonly cancelWorkflowTriggerRuns?: (request: {
    readonly triggerId: string;
  }) => Promise<WorkflowTriggerCancelRunsResult>;
  readonly onWorkflowEvent?: (
    listener: (event: WorkflowRuntimeEvent) => void,
  ) => () => void;
  readonly onAgentEvent?: (
    listener: (event: AgentRunnerStreamEventUi) => void,
  ) => () => void;
  readonly onPtyData?: (
    listener: (event: {
      readonly sessionId: string;
      readonly data: string;
    }) => void,
  ) => () => void;
  readonly onPtyExit?: (
    listener: (event: {
      readonly sessionId: string;
      readonly exitCode: number;
      readonly signal?: number;
    }) => void,
  ) => () => void;
  readonly onPanelDockedBack?: (
    listener: (event: {
      readonly windowId: string;
      readonly panel:
        | "explorer"
        | "notes"
        | "graph"
        | "reader"
        | "evidence"
        | "agents"
        | "inspector"
        | "canvas"
        | "workflow"
        | "terminal";
      readonly title: string;
      readonly notePath?: string;
      readonly agentSessionId?: string;
      readonly restoreToLayout: boolean;
    }) => void,
  ) => () => void;
  readonly onWindowMaximizeChanged?: (
    listener: (event: { readonly maximized: boolean }) => void,
  ) => () => void;
  readonly onVaultExternalChange?: (
    listener: (event: VaultExternalChangeEventUi) => void,
  ) => () => void;
  readonly onVaultWatcherStatus?: (
    listener: (event: {
      readonly vaultId: string;
      readonly statuses: readonly {
        readonly sourceRefId: string;
        readonly rootDir: string;
        readonly canonicalRoot?: string;
        readonly state: "watching" | "degraded" | "offline";
        readonly reason?: "tree_too_large" | "watcher_error" | "source_offline";
        readonly fileCount?: number;
        readonly maxWatchedFiles?: number;
        readonly errorMessage?: string;
      }[];
      readonly timestamp: string;
    }) => void,
  ) => () => void;
}

/** Portable shorthand for the renderer bridge contract consumed by state. */
export type KveriaBridge = KveriaRendererBridge;

/**
 * Injectable host boundary used by `@kveria/workbench-state` so state logic
 * never reads Electron preload globals directly. Desktop wiring supplies the
 * bridge resolver and optional browser side effects at store creation time.
 */
export interface WorkbenchHost {
  /**
   * Resolves the active renderer bridge, if running inside a host shell.
   *
   * @returns Optional renderer bridge.
   */
  readonly getBridge?: () => KveriaBridge | undefined;
  /**
   * Optional profile persistence hook overriding `bridge.updateProfile`.
   *
   * @param patch Profile patch to persist.
   * @returns Persistence promise or synchronous completion.
   */
  readonly persistProfilePatch?: (
    patch: Parameters<NonNullable<KveriaRendererBridge["updateProfile"]>>[0],
  ) => Promise<void> | void;
  /**
   * Optional clipboard writer used when copying citation anchor links.
   *
   * @param text Text to place on the host clipboard.
   * @returns Clipboard write promise or synchronous completion.
   */
  readonly writeClipboardText?: (text: string) => Promise<void> | void;
}
