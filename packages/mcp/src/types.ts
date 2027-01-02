import type {
  CapabilityGrantMode,
  EnvMap,
  LocaleId,
  VaultGrepMatch,
  VaultGrepMode,
  VaultManifest,
  VaultNewFilePlacement,
} from "@kveria/core";
import type {
  FuzzyVaultFileMatch,
  GroundedEvidenceCard,
} from "@kveria/retrieval";
import type {
  KvcsVaultLedger,
  VaultCreationViewKind,
  VaultDatabase,
} from "@kveria/storage";

/** Machine-readable error codes emitted by Kveria Local MCP tools and ACL gates. */
export type KveriaMcpErrorCode =
  | "CAPABILITY_DENIED"
  | "CAPABILITY_PROMPT_REQUIRED"
  | "INVALID_ARGUMENT"
  | "INVALID_COMMAND"
  | "AIR_GAPPED_BLOCKED"
  | "DOMAIN_NOT_ALLOWED"
  | "BINARY_NOT_ALLOWED"
  | "SERVER_ALREADY_ATTACHED"
  | "TRANSPORT_ERROR"
  | "CONNECTION_TIMEOUT"
  | "HORIZON_VIOLATION"
  | "SCOPE_FORBIDDEN"
  | "SOURCE_READ_ONLY"
  | "NOT_FOUND"
  | "GROUNDING_FAILED"
  | "PATH_TRAVERSAL"
  | "SENSITIVE_PATH"
  | "SYMLINK_ESCAPE"
  | "PROPOSAL_REJECTED"
  | "APPROVAL_REQUIRED"
  | "CONFLICT"
  | "INVALID_CANVAS"
  | "UNKNOWN_NODE_TYPE"
  | "INVALID_NODE_DATA"
  | "INVALID_PORT"
  | "UNSAFE_CONTENT"
  | "LIMIT_EXCEEDED"
  | "EXPORT_FAILED"
  | "UNSUPPORTED_TOOL"
  | "PERSISTENCE_FAILED"
  | "APPROVAL_DENIED"
  | "CANCELLED"
  | "TIMEOUT"
  | "BUDGET_EXCEEDED"
  | "INTERNAL_ERROR";

/** Structured error thrown when an MCP request fails capability, grounding, or path checks. */
export class KveriaMcpError extends Error {
  /** Machine-readable failure code. */
  readonly code: KveriaMcpErrorCode;
  /** Optional structured diagnostic context safe to expose to callers. */
  readonly details?: Readonly<Record<string, unknown>>;

  /**
   * Constructs a `KveriaMcpError`.
   *
   * @param code Stable machine-readable error code.
   * @param message Human-readable diagnostic message.
   * @param details Optional structured diagnostic metadata.
   * @param options Optional standard `ErrorOptions` (for example `cause`).
   */
  constructor(
    code: KveriaMcpErrorCode,
    message: string,
    details?: Readonly<Record<string, unknown>>,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "KveriaMcpError";
    this.code = code;
    this.details = details;
  }
}

/** Vault-scoped capability lattice and horizon ACL bound to a Local MCP session. */
export interface KveriaMcpVaultAcl {
  /** Target Vault identifier bound to this MCP session. */
  readonly vaultId: string;
  /** Optional explicit list of allowed Vault IDs (defaults to `[vaultId]`). */
  readonly allowedVaultIds?: readonly string[];
  /** Expected 64-character lowercase SHA-256 hex digest of the active manifest/plugin binding. */
  readonly manifestSha256: string;
  /**
   * Capabilities declared in the manifest (`boolean` shorthand or explicit capability list).
   * Defaults to `["vault:read", "vault:write"]` when omitted.
   */
  readonly manifestDeclared?: readonly string[] | boolean;
  /**
   * Manifest SHA-256 verification status (`boolean` shorthand or actual computed digest).
   * Defaults to `true` (matching `manifestSha256`) when omitted.
   */
  readonly manifestHashVerified?: boolean | string;
  /** Global plugin/MCP capability kill-switch (Layer 3 of the capability lattice). */
  readonly globalPluginsEnabled: boolean;
  /** Per-capability profile grant posture (`"allow" | "prompt" | "deny"`). */
  readonly profileGrants: Readonly<Record<string, CapabilityGrantMode>>;
  /** Runtime sandbox verification status (Layer 6; defaults to `true`). */
  readonly runtimeSandboxPassed?: boolean;
  /** Optional allowlist of `SourceRef.id` values accessible within the Vault. */
  readonly allowedSourceRefIds?: readonly string[];
  /** Optional upper-bound KVCS `revealOrdinal` horizon ceiling enforced on all reads. */
  readonly maxRevealOrdinal?: number | null;
  /** Optional upper-bound `YYYY-MM-DD` effective-date ceiling enforced on all reads. */
  readonly asOf?: string | null;
  /** Optional byte ceiling per `vault_read_span` call (capped at `65536`). */
  readonly maxSpanBytes?: number;
  /** Explicit flag permitting `kvcs_propose_assertion` alongside `vault:write`. */
  readonly allowProposals?: boolean;
  /** Stable identifier of the connected MCP client or ACP adapter. */
  readonly clientId: string;
}

/** Input payload accepted by `kvcs_query_closure`. */
export interface McpQueryClosureInput {
  /** Natural-language or keyword research question. */
  readonly question: string;
  /** Optional requested `revealOrdinal` horizon (clamped to `acl.maxRevealOrdinal`). */
  readonly maxRevealOrdinal?: number | null;
  /** Optional requested `YYYY-MM-DD` date filter (clamped to `acl.asOf`). */
  readonly asOf?: string | null;
  /** Optional KVCS scope identifier filter. */
  readonly scopeFilter?: string | null;
  /** Graph expansion hop count (default `2`, clamped to `1..6`). */
  readonly hops?: number;
  /** Maximum number of D-RR packed evidence cards (default `8`, max `64`). */
  readonly maxCards?: number;
  /** Maximum UTF-8 byte budget for returned evidence cards (default `4096`). */
  readonly maxContextBytes?: number;
  /** Whether to include assertions flagged for TMS review (default `false`). */
  readonly includeReviewFlagged?: boolean;
}

/** Grounded QCCE closure query result returned by `kvcs_query_closure`. */
export interface McpQueryClosureResult {
  /** Active Vault identifier. */
  readonly vaultId: string;
  /** Deterministic KVCS state hash at the effective horizon. */
  readonly stateHash: string;
  /** Effective `maxRevealOrdinal` horizon applied after ACL clamping. */
  readonly effectiveMaxRevealOrdinal: number | null;
  /** Effective `asOf` date applied after ACL clamping. */
  readonly effectiveAsOf: string | null;
  /** K-5 grounded, D-RR packed evidence cards. */
  readonly cards: readonly GroundedEvidenceCard[];
  /** Total closure candidates inspected before filtering. */
  readonly totalCandidateCount: number;
  /** Candidates rejected due to missing or invalid K-5 grounding. */
  readonly rejectedUngroundedCount: number;
  /** Candidates rejected by mega-hub structural predicate pruning. */
  readonly rejectedHubCount: number;
  /** Candidates rejected due to TMS invalidation, retraction, or review policy. */
  readonly rejectedInvalidatedCount: number;
  /** Candidates rejected by Vault `allowedSourceRefIds` ACL confinement. */
  readonly rejectedAclCount: number;
  /** Candidates hidden because they lie beyond the effective horizon. */
  readonly rejectedOutOfHorizonCount: number;
  /** Total UTF-8 bytes across packed evidence card quotes. */
  readonly totalPackedBytes: number;
  /** Document IDs matched by FTS5 seed recall within ACL scope. */
  readonly ftsMatchedDocIds: readonly string[];
}

/** Input payload accepted by `kvcs_get_evidence`. */
export interface McpGetEvidenceInput {
  /** Specific KVCS assertion ID to inspect. */
  readonly assertionId?: string;
  /** Specific Vault document ID whose grounded assertions should be returned. */
  readonly docId?: string;
  /** Specific chunk/block ID filter. */
  readonly blockId?: string;
  /** Optional requested `revealOrdinal` horizon (clamped to `acl.maxRevealOrdinal`). */
  readonly maxRevealOrdinal?: number | null;
  /** Optional requested `YYYY-MM-DD` date filter (clamped to `acl.asOf`). */
  readonly asOf?: string | null;
  /** Optional KVCS scope identifier filter. */
  readonly scopeFilter?: string | null;
  /** Whether to include review-flagged assertions (default `false`). */
  readonly includeReviewFlagged?: boolean;
}

/** Single K-5 verified evidence entry returned by `kvcs_get_evidence`. */
export interface McpEvidenceRecord {
  /** KVCS assertion identifier. */
  readonly assertionId: string;
  /** Owning KVCS scope identifier. */
  readonly scopeId: string;
  /** Subject entity identifier. */
  readonly subjectId: string;
  /** Assertion predicate name. */
  readonly predicate: string;
  /** Target entity ID or literal value reference. */
  readonly objectRef: string;
  /** Current epistemic status (`"asserted"`, `"hypothetical"`, etc.). */
  readonly epistemicStatus: string;
  /** Commit ID that introduced or last transitioned the assertion. */
  readonly commitId: string;
  /** Reveal ordinal of the visible assertion. */
  readonly revealOrdinal: number;
  /** Grounded document identifier. */
  readonly docId: string;
  /** Owning `SourceRef.id` when resolved from `doc_locators`, or `null`. */
  readonly sourceRefId: string | null;
  /** Source-relative POSIX path when resolved from `doc_locators`, or `null`. */
  readonly relativePath: string | null;
  /** Grounded block/chunk identifier, or `null`. */
  readonly blockId: string | null;
  /** Inclusive start offset in UTF-16 code units. */
  readonly charStart: number;
  /** Exclusive end offset in UTF-16 code units. */
  readonly charEnd: number;
  /** Exact verbatim grounded quote. */
  readonly quote: string;
  /** Lowercase SHA-256 hex digest of `quote`. */
  readonly quoteSha256: string;
  /** Optional effective start date (`YYYY-MM-DD`). */
  readonly effectiveFrom: string | null;
  /** Optional effective end date (`YYYY-MM-DD`). */
  readonly effectiveTo: string | null;
  /** Whether the assertion currently carries a TMS review flag. */
  readonly needsReview: boolean;
}

/** Horizon-safe K-5 evidence lookup result returned by `kvcs_get_evidence`. */
export interface McpGetEvidenceResult {
  /** Active Vault identifier. */
  readonly vaultId: string;
  /** Deterministic KVCS state hash at the effective horizon. */
  readonly stateHash: string;
  /** Effective `maxRevealOrdinal` horizon applied after ACL clamping. */
  readonly effectiveMaxRevealOrdinal: number | null;
  /** Effective `asOf` date applied after ACL clamping. */
  readonly effectiveAsOf: string | null;
  /** Verified in-horizon evidence records. */
  readonly evidence: readonly McpEvidenceRecord[];
  /** Number of matching assertions hidden because they exceed the effective horizon. */
  readonly hiddenOutOfHorizonCount: number;
  /** Number of matching assertions withheld by `allowedSourceRefIds` ACL confinement. */
  readonly rejectedAclCount: number;
}

/** Input payload accepted by `kvcs_propose_assertion`. */
export interface McpProposeAssertionInput {
  /** Target KVCS scope identifier (defaults to `"scope:main"`). */
  readonly scopeId?: string;
  /** Proposed subject entity identifier. */
  readonly subjectId: string;
  /** Proposed assertion predicate. */
  readonly predicate: string;
  /** Proposed object entity ID or literal reference. */
  readonly objectRef: string;
  /** Grounded document identifier in `doc_locators`. */
  readonly docId: string;
  /** Grounded chunk identifier in `source_chunks`. */
  readonly blockId: string;
  /** Inclusive start character offset within the document or chunk. */
  readonly charStart: number;
  /** Exclusive end character offset within the document or chunk. */
  readonly charEnd: number;
  /** Verbatim quote text matching `[charStart, charEnd)` in `blockId`. */
  readonly quote: string;
  /** Lowercase SHA-256 hex digest of `quote`. */
  readonly quoteSha256: string;
  /** Optional effective start date (`YYYY-MM-DD`). */
  readonly effectiveFrom?: string | null;
  /** Optional effective end date (`YYYY-MM-DD`). */
  readonly effectiveTo?: string | null;
  /** Optional human-readable rationale for staging/review. */
  readonly rationale?: string;
}

/** Ground-truth-verified assertion proposal staged for host/user review. */
export interface McpAssertionProposal {
  /** Deterministic or UUID proposal identifier. */
  readonly proposalId: string;
  /** Target Vault identifier. */
  readonly vaultId: string;
  /** Proposing MCP client identifier. */
  readonly clientId: string;
  /** Target KVCS scope identifier. */
  readonly scopeId: string;
  /** Subject entity identifier. */
  readonly subjectId: string;
  /** Assertion predicate. */
  readonly predicate: string;
  /** Object entity ID or literal reference. */
  readonly objectRef: string;
  /** Grounded document identifier. */
  readonly docId: string;
  /** Owning `SourceRef.id` from `doc_locators`. */
  readonly sourceRefId: string;
  /** Grounded chunk/block identifier. */
  readonly blockId: string;
  /** Inclusive start character offset. */
  readonly charStart: number;
  /** Exclusive end character offset. */
  readonly charEnd: number;
  /** Verified verbatim quote text. */
  readonly quote: string;
  /** Verified lowercase SHA-256 hex digest of `quote`. */
  readonly quoteSha256: string;
  /** Optional effective start date. */
  readonly effectiveFrom?: string | null;
  /** Optional effective end date. */
  readonly effectiveTo?: string | null;
  /** Optional rationale provided by the proposing agent. */
  readonly rationale?: string;
  /** ISO-8601 UTC timestamp when the proposal was verified and staged. */
  readonly createdAt: string;
}

/** Host review or staging decision returned by `kvcs_propose_assertion`. */
export interface McpProposalDecision {
  /** Proposal disposition (`"staged"`, `"accepted"`, or `"rejected"`). */
  readonly status: "staged" | "accepted" | "rejected";
  /** Proposal identifier matching `McpAssertionProposal.proposalId`. */
  readonly proposalId: string;
  /** Optional human-readable decision reason. */
  readonly reason?: string;
  /** Confirms `quote`, offsets, and `quoteSha256` matched `source_chunks` in SQLite. */
  readonly verifiedGroundTruth: true;
  /** Target Vault identifier. */
  readonly vaultId: string;
  /** Grounded document identifier. */
  readonly docId: string;
  /** Grounded chunk/block identifier. */
  readonly blockId: string;
  /** Inclusive start offset. */
  readonly charStart: number;
  /** Exclusive end offset. */
  readonly charEnd: number;
  /** Verified lowercase SHA-256 hex digest of the quote. */
  readonly quoteSha256: string;
}

/** Input payload accepted by `vault_read_span`. */
export interface McpReadSpanInput {
  /** Target `SourceRef.id` declared in the Vault manifest. */
  readonly sourceRefId: string;
  /** Relative POSIX path inside the `SourceRef` root directory. */
  readonly relativePath: string;
  /** Non-negative UTF-8 byte offset to begin reading (default `0`). */
  readonly byteOffset?: number;
  /** Maximum UTF-8 bytes to read (clamped to `Math.min(acl.maxSpanBytes ?? 65536, 65536)`). */
  readonly maxBytes?: number;
}

/** Exact UTF-8 bounded span read result returned by `vault_read_span`. */
export interface McpReadSpanResult {
  /** Active Vault identifier. */
  readonly vaultId: string;
  /** Resolved `SourceRef.id`. */
  readonly sourceRefId: string;
  /** Normalized source-relative path. */
  readonly relativePath: string;
  /** Decoded UTF-8 text within the bounded byte window. */
  readonly text: string;
  /** Inclusive start offset in UTF-16 code units from the start of the file. */
  readonly charStart: number;
  /** Exclusive end offset in UTF-16 code units from the start of the file. */
  readonly charEnd: number;
  /** Inclusive start byte offset aligned on a UTF-8 codepoint boundary. */
  readonly byteStart: number;
  /** Exclusive end byte offset aligned on a UTF-8 codepoint boundary. */
  readonly byteEnd: number;
  /** Total file size in bytes. */
  readonly totalBytes: number;
  /** Lowercase SHA-256 hex digest of `text`. */
  readonly quoteSha256: string;
}

/** Input payload accepted by `vault_grep`. */
export interface McpVaultGrepInput {
  /** Optional Vault ID, directory, or manifest path verified against the bound Vault. */
  readonly vaultPath?: string;
  /** Literal substring or ReDoS-safe regex pattern to search for. */
  readonly pattern: string;
  /** Matching mode (`"literal"` by default, or `"regex"`). */
  readonly mode?: VaultGrepMode;
  /** Whether matching is case-sensitive (default `false`). */
  readonly caseSensitive?: boolean;
  /** Whether matches must start and end on Unicode word boundaries (default `false`). */
  readonly wholeWord?: boolean;
  /** Optional `SourceRef.id` filter within ACL scope. */
  readonly sourceId?: string;
  /** Optional ad-hoc include glob filters (source-relative POSIX paths). */
  readonly includeGlobs?: readonly string[];
  /** Optional ad-hoc exclude glob filters (source-relative POSIX paths). */
  readonly excludeGlobs?: readonly string[];
  /** Maximum matches returned (default `100`, capped at `500`). */
  readonly maxMatches?: number;
}

/** Lexical/regex grep result returned by `vault_grep`. */
export interface McpVaultGrepResult {
  /** Active Vault identifier. */
  readonly vaultId: string;
  /** Search pattern executed. */
  readonly pattern: string;
  /** Matching mode applied. */
  readonly mode: VaultGrepMode;
  /** Whether case-sensitive matching was enforced. */
  readonly caseSensitive: boolean;
  /** Deterministically sorted matches within allowed `SourceRef` roots. */
  readonly matches: readonly VaultGrepMatch[];
  /** Total matches found before capping. */
  readonly totalMatches: number;
  /** Whether results were truncated by `maxMatches`. */
  readonly truncated: boolean;
  /** Number of confined non-binary text files searched. */
  readonly searchedFiles: number;
  /** Number of binary files skipped. */
  readonly skippedBinaryFiles: number;
  /** Number of files exceeding 4 MiB skipped. */
  readonly skippedOversizeFiles: number;
}

/** Input payload accepted by `vault_fuzzy_find`. */
export interface McpVaultFuzzyFindInput {
  /** Fuzzy or `fzf` extended-syntax query string. */
  readonly query: string;
  /** Optional `SourceRef.id` filter within ACL scope. */
  readonly sourceId?: string;
  /** Maximum ranked file entries returned (default `50`, capped at `200`). */
  readonly maxResults?: number;
}

/** Fuzzy file discovery result returned by `vault_fuzzy_find`. */
export interface McpVaultFuzzyFindResult {
  /** Active Vault identifier. */
  readonly vaultId: string;
  /** Query string executed. */
  readonly query: string;
  /** Ranked file matches within allowed `SourceRef` roots. */
  readonly matches: readonly FuzzyVaultFileMatch[];
  /** Total confined files evaluated. */
  readonly totalCandidates: number;
  /** Whether results were truncated by `maxResults`. */
  readonly truncated: boolean;
}

/** Input payload accepted by `vault_create_note`. */
export interface McpVaultCreateNoteInput {
  /** Optional explicit `SourceRef.id` target (must be `"read-write"`). */
  readonly sourceRefId?: string;
  /** Optional explicit parent directory inside an allowed writable `SourceRef`. */
  readonly parentDir?: string;
  /** Optional active file or folder path for context-first placement. */
  readonly activePath?: string;
  /** Optional active `SourceRef.id` for context-first placement. */
  readonly activeSourceRefId?: string;
  /** Active Explorer view mode (`"tree"` by default). */
  readonly viewKind?: VaultCreationViewKind;
  /** Placement policy override (`"active-folder"` | `"always-default"`). */
  readonly placement?: VaultNewFilePlacement;
  /** Target filename (appends `.md` unless `genericFile: true`). */
  readonly fileName: string;
  /** Optional UTF-8 note content. */
  readonly content?: string;
  /** When `true`, preserves exact filename/extension (e.g. `.excalidraw`). */
  readonly genericFile?: boolean;
  /** When `true`, auto-increments colliding filenames (`Untitled 1.md`). */
  readonly autoRenameOnCollision?: boolean;
  /** When `true`, permits overwriting an existing file (default `false`). */
  readonly overwrite?: boolean;
}

/** Creation outcome returned by `vault_create_note`. */
export interface McpVaultCreateNoteResult {
  /** Active Vault identifier. */
  readonly vaultId: string;
  /** Resolved writable `SourceRef.id`. */
  readonly sourceRefId: string;
  /** Canonical absolute filesystem path of the created note or file. */
  readonly filePath: string;
  /** Normalized POSIX path relative to the `SourceRef` root. */
  readonly relativePath: string;
  /** `true` when `includeGlobs`/`excludeGlobs` will hide the created file. */
  readonly hiddenByGlob: boolean;
  /** Human-readable warning when `hiddenByGlob` is `true`. */
  readonly globWarning?: string;
  /** `true` when creation fell back from the active context to `defaultTargetSourceId`. */
  readonly fellBackToDefault: boolean;
}

/** Structured host approval request for Canvas Agent write tools invoked over Local MCP. */
export interface McpCanvasWriteApprovalRequest {
  /** Requested Canvas write tool name (`canvas_add_nodes`, etc.). */
  readonly toolName: string;
  /** Required capability (`"vault:write"`). */
  readonly capability: "vault:write";
  /** Operation classification (`"vault_write"`). */
  readonly operationKind: "vault_write";
  /** Explicit Vault-relative canvas path argument when supplied. */
  readonly canvasPath?: string;
  /** Explicit SourceRef id argument when supplied. */
  readonly sourceRefId?: string;
  /** Localized concise approval summary when available. */
  readonly summary?: string;
  /** Bounded preview/diff summary for multi-node or large changes. */
  readonly preview?: {
    readonly summary: string;
    readonly added?: number;
    readonly updated?: number;
    readonly removed?: number;
  };
  /** Validated/bounded arguments preview for host policy inspection. */
  readonly arguments: Readonly<Record<string, unknown>>;
}

/**
 * Host approval callback required before any Local MCP canvas write tool may
 * mutate a `.kvcanvas` file. When omitted, canvas writes fail closed with
 * `APPROVAL_REQUIRED` so external ACP agents cannot bypass host approval by
 * direct MCP invocation.
 */
export type McpCanvasWriteApprovalHandler = (
  request: McpCanvasWriteApprovalRequest,
) => Promise<boolean> | boolean;

/** Callback invoked when `kvcs_propose_assertion` verifies a valid grounded proposal. */
export type McpProposalHandler = (
  proposal: McpAssertionProposal,
) => Promise<McpProposalDecision> | McpProposalDecision;

/** Configuration options accepted by `createKveriaMcpServer` and `startKveriaMcpStdioServer`. */
export interface KveriaMcpServerOptions {
  /** Validated Vault manifest governing source roots and horizon metadata. */
  readonly manifest: VaultManifest;
  /** Absolute directory containing the Vault manifest file. */
  readonly vaultDir: string;
  /** Open `VaultDatabase` handle for locator, chunk, and FTS5 lookups. */
  readonly database: VaultDatabase;
  /** Open `KvcsVaultLedger` handle for WASM projection and QCCE closure. */
  readonly ledger: KvcsVaultLedger;
  /** Vault-scoped capability lattice and horizon ACL. */
  readonly acl: KveriaMcpVaultAcl;
  /** Optional host callback receiving verified assertion proposals without mutating SQLite. */
  readonly onProposal?: McpProposalHandler;
  /** Optional environment variable map used to resolve `$KVERIA_*` and `$HOME` source URIs. */
  readonly env?: EnvMap;
  /** Optional custom `SourceRef.rootUri` resolver overriding default XDG/file URI resolution. */
  readonly rootResolver?: (rootUri: string) => string;
  /** Optional opt-in flag exposing `vault_create_note` on the MCP server (default `false`). */
  readonly enableFileWriteTools?: boolean;
  /** Expose the shared Canvas Agent read/write tool protocol over Local MCP (default `true`). */
  readonly enableCanvasTools?: boolean;
  /** Expose canvas write tool registrations (defaults to `true`; still approval-gated). */
  readonly enableCanvasWriteTools?: boolean;
  /** Host approval callback required for canvas write tool calls; absent means fail closed. */
  readonly onCanvasWriteApproval?: McpCanvasWriteApprovalHandler;
  /** Locale used for localized canvas approval summaries/errors (default `"en"`). */
  readonly canvasLocale?: LocaleId;
  /** Expose workflow list/validate/run/get/cancel tools over Local MCP (default `true`). */
  readonly enableWorkflowTools?: boolean;
  /** Optional pre-created durable workflow runtime for workflow MCP tools. */
  readonly workflowRuntime?: import("@kveria/workflow").WorkflowRuntime;
  /** Optional lazy workflow runtime factory. */
  readonly workflowRuntimeFactory?: () =>
    | Promise<import("@kveria/workflow").WorkflowRuntime>
    | import("@kveria/workflow").WorkflowRuntime;
  /** Host approval callback required for side-effectful workflow runs; absent fails closed. */
  readonly onWorkflowApproval?: import("./workflow-tools.ts").McpWorkflowApprovalHandler;
  /** Optional explicit host workflow capability allowlist override. */
  readonly workflowCapabilities?: readonly string[];
  /** Optional host-level workflow budget caps that overrides cannot exceed. */
  readonly workflowBudgetCaps?: import("@kveria/workflow").WorkflowToolBudgetOverride;
  /** Optional explicit bounded active canvas selection context for in-process hosts. */
  readonly canvasContext?: {
    readonly sourceRefId?: string;
    readonly relativePath?: string;
    readonly nodeIds?: readonly string[];
    readonly edgeIds?: readonly string[];
    readonly strokeIds?: readonly string[];
    readonly summary?: string;
  };
}
