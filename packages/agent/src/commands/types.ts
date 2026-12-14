import type { ContextRef, DialogueEntry } from "@kveria/core";
import type {
  CompactionLogRecord,
  ContextRefRecord,
  HarnessDatabase,
  HarnessSessionRecord,
  SessionGoalRecord,
  SessionGoalStatus,
} from "@kveria/storage";
import type { SkillCatalog } from "../skills/catalog.ts";
import type {
  DiscoverSkillsOptions,
  SkillDescriptor,
  SkillDiscoveryDiagnostic,
  SkillSummary,
} from "../skills/types.ts";

/** UI or CLI surface where a catalog command can be discovered and executed. */
export type CommandSurface = "chat" | "palette" | "cli";

/** Functional category grouping commands in autocomplete and the Command Palette. */
export type CommandCategory =
  "session" | "context" | "goal" | "extensions" | "system";

/** Supported closed-schema argument value types. */
export type CommandArgType = "string" | "int" | "number" | "boolean" | "enum";

/** Machine-readable validation error codes produced by the closed command schema. */
export type CommandValidationErrorCode =
  | "SYNTAX_ERROR"
  | "UNKNOWN_COMMAND"
  | "UNKNOWN_SUBCOMMAND"
  | "MISSING_SUBCOMMAND"
  | "UNKNOWN_FLAG"
  | "UNEXPECTED_POSITIONAL"
  | "MISSING_REQUIRED"
  | "INVALID_TYPE"
  | "OUT_OF_RANGE"
  | "INVALID_ENUM"
  | "DUPLICATE_ARGUMENT"
  | "CONFLICTING_ARGUMENTS"
  | "VALIDATION_FAILED";

/** Field-level validation failure reported without executing the command handler. */
export interface CommandValidationError {
  /** Field, flag, or token identifier associated with the validation failure. */
  readonly field: string;
  /** Machine-readable validation error classification. */
  readonly code: CommandValidationErrorCode;
  /** Plain-language explanation suitable for Desktop Chat, Palette, and CLI. */
  readonly message: string;
}

/** Closed-schema definition for a single positional or flag argument. */
export interface CommandArgFieldSchema {
  /** Canonical argument property name passed to the validated handler. */
  readonly name: string;
  /** Closed primitive or enum type enforced before execution. */
  readonly type: CommandArgType;
  /** Human-readable description displayed in `/` hints and palette forms. */
  readonly description: string;
  /** Whether the argument must be supplied when invoking the command. */
  readonly required?: boolean;
  /** Zero-based positional index (after command and optional subcommand). */
  readonly positionalIndex?: number;
  /** Long CLI/slash flag name without leading `--` (for example `"title"`). */
  readonly flag?: string;
  /** Single-character short flag name without leading `-` (for example `"t"`). */
  readonly shortFlag?: string;
  /** Alternative flag names without leading `--`. */
  readonly aliases?: readonly string[];
  /** Optional default value injected when omitted. */
  readonly defaultValue?: string | number | boolean | readonly string[];
  /** Example placeholder shown in autocomplete UI. */
  readonly placeholder?: string;
  /** Inclusive minimum bound for `"int"` and `"number"` fields. */
  readonly min?: number;
  /** Inclusive maximum bound for `"int"` and `"number"` fields. */
  readonly max?: number;
  /** Minimum character length for `"string"` fields after optional trimming. */
  readonly minLength?: number;
  /** Maximum character length for `"string"` fields after optional trimming. */
  readonly maxLength?: number;
  /** Whether blank strings are permitted (default `false`). */
  readonly allowEmpty?: boolean;
  /** Whether leading/trailing whitespace is trimmed on `"string"` values (default `true`). */
  readonly trim?: boolean;
  /** Optional anchored validation pattern for `"string"` fields. */
  readonly pattern?: RegExp;
  /** Closed set of permitted values when `type === "enum"`. */
  readonly values?: readonly string[];
  /** Allows repeating a `--flag` to collect a `readonly string[]`. */
  readonly multiple?: boolean;
}

/** Cross-field validation hook invoked after individual field parsing passes. */
export type CommandSchemaValidator = (
  args: Readonly<Record<string, unknown>>,
) => readonly CommandValidationError[];

/** Invocation metadata delivered to a validated command handler. */
export interface CommandExecutionMeta {
  /** Canonical command name without leading `/`. */
  readonly commandName: string;
  /** Exact name or alias entered by the caller. */
  readonly invokedName: string;
  /** Resolved canonical subcommand name, when applicable. */
  readonly subcommand?: string;
  /** Surface from which the command was invoked. */
  readonly surface: CommandSurface;
  /** Raw slash input string when invoked via text parsing. */
  readonly rawInput?: string;
}

/** Handler function invoked only after closed-schema validation succeeds. */
export type CommandHandler<TContext, TResult> = (
  args: Readonly<Record<string, unknown>>,
  context: TContext,
  meta: CommandExecutionMeta,
) => Promise<TResult> | TResult;

/** Subcommand definition attached to a top-level command (for example `/session create`). */
export interface CommandSubcommandDefinition<
  TContext = CoreCommandContext,
  TResult = unknown,
> {
  /** Canonical subcommand identifier without spaces (for example `"create"`). */
  readonly name: string;
  /** Alternative subcommand aliases. */
  readonly aliases?: readonly string[];
  /** Plain-language summary of what this subcommand performs. */
  readonly description: string;
  /** Optional surface visibility override; inherits parent surfaces when omitted. */
  readonly surfaces?: readonly CommandSurface[];
  /** Optional override indicating whether this subcommand can modify disk files. */
  readonly mutatesDiskFiles?: boolean;
  /** Closed argument schema for this subcommand. */
  readonly args: readonly CommandArgFieldSchema[];
  /** Optional cross-field validation hook. */
  readonly validateArgs?: CommandSchemaValidator;
  /** Validated execution handler. */
  readonly handler: CommandHandler<TContext, TResult>;
}

/** Complete schema-validated command definition registered in `CommandCatalog`. */
export interface CommandDefinition<
  TContext = CoreCommandContext,
  TResult = unknown,
> {
  /** Canonical slash command name without leading `/` (for example `"fork"`). */
  readonly name: string;
  /** Alternative command aliases without leading `/`. */
  readonly aliases?: readonly string[];
  /** Plain-language description for `/` autocomplete, `Ctrl+K` palette, and CLI help. */
  readonly description: string;
  /** Logical category for grouping commands across surfaces. */
  readonly category: CommandCategory;
  /** Surfaces where this command is visible and executable. */
  readonly surfaces: readonly CommandSurface[];
  /** Explicit guarantee indicating whether executing this command mutates disk files. */
  readonly mutatesDiskFiles: boolean;
  /** Optional concise usage signature (for example `"/fork [turn] [--title \"...\"]"`). */
  readonly usage?: string;
  /** Optional example invocations shown in help/autocomplete. */
  readonly examples?: readonly string[];
  /** Optional subcommands when the command dispatches via an action verb. */
  readonly subcommands?: readonly CommandSubcommandDefinition<
    TContext,
    TResult
  >[];
  /** Optional default subcommand selected when no subcommand token is supplied. */
  readonly defaultSubcommand?: string;
  /** Closed argument schema when `subcommands` is omitted. */
  readonly args?: readonly CommandArgFieldSchema[];
  /** Optional cross-field validation hook when `subcommands` is omitted. */
  readonly validateArgs?: CommandSchemaValidator;
  /** Validated execution handler when `subcommands` is omitted. */
  readonly handler?: CommandHandler<TContext, TResult>;
}

/** Read-only metadata snapshot exposed for UI autocomplete and Command Palette rendering. */
export interface CommandDefinitionMetadata {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly description: string;
  readonly category: CommandCategory;
  readonly surfaces: readonly CommandSurface[];
  readonly mutatesDiskFiles: boolean;
  readonly usage: string;
  readonly examples: readonly string[];
  readonly defaultSubcommand?: string;
  readonly args: readonly CommandArgFieldSchema[];
  readonly subcommands: readonly {
    readonly name: string;
    readonly aliases: readonly string[];
    readonly description: string;
    readonly surfaces: readonly CommandSurface[];
    readonly mutatesDiskFiles: boolean;
    readonly args: readonly CommandArgFieldSchema[];
  }[];
}

/** Autocomplete entry emitted for Desktop Chat `/` and CLI `kveria chat`. */
export interface CommandAutocompleteSuggestion {
  /** Text inserted when accepting the suggestion (for example `"/fork"` or `"/session create"`). */
  readonly insertText: string;
  /** Canonical command name without leading `/`. */
  readonly commandName: string;
  /** Canonical subcommand name, when suggesting a subcommand. */
  readonly subcommand?: string;
  /** Concise display label. */
  readonly label: string;
  /** Plain-language command or subcommand description. */
  readonly description: string;
  /** Usage signature including positional and flag parameters. */
  readonly usage: string;
  /** Functional category. */
  readonly category: CommandCategory;
  /** Visibility surfaces. */
  readonly surfaces: readonly CommandSurface[];
  /** Command aliases. */
  readonly aliases: readonly string[];
  /** Closed schema fields applicable to this suggestion. */
  readonly args: readonly CommandArgFieldSchema[];
}

/** Structured descriptor rendered inside Desktop Command Palette (`Ctrl+K`). */
export interface CommandPaletteDescriptor {
  readonly id: string;
  readonly command: string;
  readonly commandName: string;
  readonly subcommand?: string;
  readonly label: string;
  readonly description: string;
  readonly category: CommandCategory;
  readonly keywords: string;
  readonly surfaces: readonly CommandSurface[];
  readonly mutatesDiskFiles: boolean;
  readonly requiresArgs: boolean;
  readonly args: readonly CommandArgFieldSchema[];
}

/** Result of tokenizing a slash command string without catalog schema lookup. */
export type SlashTokenizeResult =
  | {
      readonly ok: true;
      readonly commandName: string;
      readonly positionals: readonly string[];
      readonly flags: Readonly<
        Record<string, string | boolean | readonly string[]>
      >;
      readonly tokens: readonly ParsedSlashToken[];
    }
  | {
      readonly ok: false;
      readonly errors: readonly CommandValidationError[];
      readonly message: string;
    };

/** Individual typed token produced by `tokenizeSlashCommand`. */
export type ParsedSlashToken =
  | {
      readonly kind: "positional";
      readonly value: string;
      readonly quoted: boolean;
    }
  | {
      readonly kind: "flag";
      readonly name: string;
      readonly isShort: boolean;
      readonly inlineValue?: string;
      readonly negated: boolean;
    };

/** Result returned by `parseSlashCommandInput`. */
export type ParseSlashCommandResult =
  | {
      readonly ok: true;
      readonly commandName: string;
      readonly invokedName: string;
      readonly subcommand?: string;
      readonly args: Readonly<Record<string, unknown>>;
      readonly positionals: readonly string[];
      readonly flags: Readonly<
        Record<string, string | boolean | readonly string[]>
      >;
    }
  | {
      readonly ok: false;
      readonly commandName?: string;
      readonly subcommand?: string;
      readonly errors: readonly CommandValidationError[];
      readonly message: string;
    };

/** Structured invocation payload used by GUI forms, buttons, and Command Palette. */
export interface CommandInvocationInput {
  /** Command name or alias (with or without leading `/`). */
  readonly command: string;
  /** Optional subcommand name or alias. */
  readonly subcommand?: string;
  /** Structured argument map validated against the closed schema. */
  readonly args?: Readonly<Record<string, unknown>>;
  /** Calling surface (defaults to `"palette"`). */
  readonly surface?: CommandSurface;
}

/** Result returned by `CommandCatalog.validate`. */
export type CommandValidationResult =
  | {
      readonly ok: true;
      readonly commandName: string;
      readonly invokedName: string;
      readonly subcommand?: string;
      readonly args: Readonly<Record<string, unknown>>;
    }
  | {
      readonly ok: false;
      readonly commandName?: string;
      readonly subcommand?: string;
      readonly errors: readonly CommandValidationError[];
      readonly message: string;
    };

/** Result returned by `CommandCatalog.execute`. */
export type CommandExecutionOutcome<TResult = CoreCommandResult> =
  | {
      readonly ok: true;
      readonly commandName: string;
      readonly invokedName: string;
      readonly subcommand?: string;
      readonly mutatesDiskFiles: boolean;
      readonly result: TResult;
    }
  | {
      readonly ok: false;
      readonly commandName?: string;
      readonly subcommand?: string;
      readonly errors: readonly CommandValidationError[];
      readonly message: string;
    };

/** Three-Zone byte, cache-hit, and dialogue state provider wired into `/compact`. */
export interface CompactContextProvider {
  /** Returns live Three-Zone metrics and active `ContextRef` for the target session. */
  getMetrics(sessionId: string): CompactInspectMetrics | undefined;
  /** Returns ordered Zone 3 dialogue entries eligible for whole-span head truncation. */
  getDialogueEntries?(sessionId: string): readonly DialogueEntry[];
  /** Optional callback invoked after `/compact execute` truncates head entries. */
  onCompacted?(input: {
    readonly sessionId: string;
    readonly survivingEntries: readonly DialogueEntry[];
    readonly contextRef: ContextRef;
    readonly freedBytes: number;
  }): void;
}

/** Execution context injected into core `/session`, `/fork`, `/rewind`, `/compact`, and `/goal` handlers. */
export interface CoreCommandContext {
  /** Vault-scoped `harness.sqlite` persistence handle. */
  readonly harnessDatabase: HarnessDatabase;
  /** Active Vault identifier used to scope session creation and listing. */
  readonly vaultId: string;
  /** Currently active session identifier on the calling surface, if any. */
  readonly activeSessionId?: string | null;
  /** Optional dynamic accessor returning the latest active session identifier. */
  readonly getActiveSessionId?: () => string | null | undefined;
  /** Callback invoked whenever `/session` or `/fork` selects a new active session. */
  readonly onSelectSession?: (sessionId: string) => void;
  /** Default runtime kind assigned to newly created sessions (default `"builtin"`). */
  readonly defaultRuntimeKind?: string;
  /** Surface from which the command is invoked (default `"chat"`). */
  readonly surface?: CommandSurface;
  /** Optional Three-Zone context inspection/compaction state provider for `/compact`. */
  readonly compactContextProvider?: CompactContextProvider;
  /** Optional capability-gated MCP client manager used by `/mcp` handlers. */
  readonly mcpClientManager?: McpClientManagerLike;
  /** Optional on-demand `SKILL.md` catalog used by `/skills` handlers. */
  readonly skillCatalog?: SkillCatalog;
  /** Optional discovery options used when `/skills` initializes or refreshes a catalog. */
  readonly discoverSkillsOptions?: DiscoverSkillsOptions;
  /** Optional deterministic identifier generator used for sessions and compaction records. */
  readonly createId?: (prefix: string) => string;
  /** Optional ISO-8601 clock callback. */
  readonly nowIso?: () => string;
}

/** Structural MCP tool descriptor compatible with `@kveria/mcp` without package coupling. */
export interface McpDiscoveredToolLike {
  /** Attached MCP server identifier owning this tool. */
  readonly serverId: string;
  /** Raw tool name advertised by the MCP server. */
  readonly name: string;
  /** Collision-free qualified tool identifier (`mcp__<serverId>__<name>`). */
  readonly qualifiedName: string;
  /** Optional human-readable description provided by the MCP server. */
  readonly description?: string;
  /** JSON Schema object describing accepted arguments. */
  readonly inputSchema: Record<string, unknown>;
  /** Optional MCP tool hint annotations (`readOnlyHint`, `destructiveHint`, etc.). */
  readonly annotations?: Readonly<Record<string, unknown>>;
}

/** Structural attached MCP server snapshot compatible with `@kveria/mcp`. */
export interface McpAttachedServerInfoLike {
  /** Attached MCP server identifier. */
  readonly id: string;
  /** Human-readable server display name. */
  readonly displayName: string;
  /** Transport mechanism (`"stdio"`, `"remote"`, or `"custom"`). */
  readonly transportType: "stdio" | "remote" | "custom";
  /** Current connection status. */
  readonly status: "connected" | "disconnected" | "error";
  /** Sanitized command name or endpoint URL (without credentials). */
  readonly target: string;
  /** Resolved executable path on `PATH` for `stdio` servers, when resolved. */
  readonly resolvedCommand?: string;
  /** Capability gated by the security lattice (`"process:spawn"`, `"network:outbound"`, etc.). */
  readonly capability: string;
  /** ISO-8601 UTC timestamp when the server attached. */
  readonly attachedAt: string;
  /** Discovered tools exposed by this server. */
  readonly tools: readonly McpDiscoveredToolLike[];
  /** Server implementation metadata returned by MCP `initialize`, if reported. */
  readonly serverVersion?: {
    /** Server implementation name. */
    readonly name: string;
    /** Optional server implementation version string. */
    readonly version?: string;
  };
  /** Optional server instructions returned by MCP `initialize`. */
  readonly instructions?: string;
  /** Sorted list of environment variable names passed to `stdio` subprocesses. */
  readonly scrubbedEnvKeys?: readonly string[];
  /** Optional sanitized error diagnostic when `status === "error"`. */
  readonly lastError?: string;
}

/** Structural attachment input accepted by `McpClientManagerLike.attach`. */
export interface McpServerAttachmentInputLike {
  /** Unique lowercase identifier (`^[a-z0-9][a-z0-9._-]{0,63}$`) for this server. */
  readonly id: string;
  /** Optional human-readable display name. */
  readonly displayName?: string;
  /** Transport descriptor (`stdio` subprocess or `remote` HTTP/SSE endpoint). */
  readonly transport:
    | {
        /** Discriminator for stdio child-process MCP servers. */
        readonly type: "stdio";
        /** Executable command name or path. */
        readonly command: string;
        /** Optional CLI arguments passed with `shell: false`. */
        readonly args?: readonly string[];
        /** Explicit extra environment variable names allowlisted for this server. */
        readonly allowedEnvKeys?: readonly string[];
      }
    | {
        /** Discriminator for remote HTTP/SSE MCP servers. */
        readonly type: "remote";
        /** HTTP(S) endpoint URL. */
        readonly url: string;
        /** Remote transport protocol (`"streamable-http"` or `"sse"`). */
        readonly protocol?: "streamable-http" | "sse";
      };
  /** When `true`, detaches and replaces an existing server sharing `id`. */
  readonly replace?: boolean;
}

/** Structural MCP client status snapshot compatible with `@kveria/mcp`. */
export interface McpManagerStatusSnapshotLike {
  /** Number of currently tracked attached servers. */
  readonly attachedCount: number;
  /** Total number of discovered tools across tracked servers. */
  readonly totalToolCount: number;
  /** Whether global MCP/plugin execution is enabled. */
  readonly globalPluginsEnabled: boolean;
  /** Whether Air-Gapped intranet-only mode is active. */
  readonly airGappedIntranetOnly: boolean;
  /** Attached server snapshots sorted deterministically by `id`. */
  readonly servers: readonly McpAttachedServerInfoLike[];
}

/**
 * Structural interface satisfied by `@kveria/mcp`'s `McpClientManager` so
 * `@kveria/agent` remains strictly acyclic in the monorepo dependency DAG.
 */
export interface McpClientManagerLike {
  /**
   * Validates capability permissions, allowlists, and endpoints, then attaches
   * an external MCP server and discovers its tools.
   *
   * @param config Server attachment descriptor (`stdio` or `remote`).
   * @returns Attached server snapshot including discovered tools.
   */
  attach(
    config: McpServerAttachmentInputLike,
  ): Promise<McpAttachedServerInfoLike>;
  /**
   * Cleanly closes and detaches an attached MCP server by identifier.
   *
   * @param serverId Attached server identifier.
   * @returns Summary of detached server ID and removed tool count.
   */
  detach(serverId: string): Promise<{
    readonly id: string;
    readonly detached: boolean;
    readonly removedToolCount: number;
  }>;
  /**
   * Lists all attached MCP servers sorted deterministically by `id`.
   *
   * @returns Readonly array of attached server snapshots.
   */
  listServers(): readonly McpAttachedServerInfoLike[];
  /**
   * Returns metadata for a single attached MCP server, or `undefined`.
   *
   * @param serverId Attached server identifier.
   * @returns Server snapshot if attached, otherwise `undefined`.
   */
  getServer(serverId: string): McpAttachedServerInfoLike | undefined;
  /**
   * Returns discovered tools across all attached servers or a single server,
   * optionally refreshing via live `tools/list` RPC calls.
   *
   * @param options Optional server ID filter and live `refresh` toggle.
   * @returns Deterministically sorted array of discovered tool descriptors.
   */
  listTools(options?: {
    readonly serverId?: string;
    readonly refresh?: boolean;
  }): Promise<readonly McpDiscoveredToolLike[]>;
  /**
   * Returns a manager status snapshot across all attached servers or one server.
   *
   * @param serverId Optional server ID to inspect.
   * @returns Status snapshot with server counts, tool totals, and policy posture.
   */
  getStatus(serverId?: string): McpManagerStatusSnapshotLike;
}

/** Summary entry returned by `/session list`. */
export interface SessionListItem {
  readonly session: HarnessSessionRecord;
  readonly isActive: boolean;
  readonly turnCount: number;
}

/** Structured result produced by `/session` subcommands. */
export interface SessionCommandResult {
  readonly command: "session";
  readonly action: "create" | "list" | "switch" | "resume" | "rename";
  readonly mutatesDiskFiles: false;
  readonly activeSessionId: string | null;
  readonly session?: HarnessSessionRecord;
  readonly sessions?: readonly SessionListItem[];
  readonly turnCount?: number;
  readonly summary: string;
}

/** Structured result produced by `/fork`. */
export interface ForkCommandResult {
  readonly command: "fork";
  readonly mutatesDiskFiles: false;
  readonly zeroCopy: true;
  readonly sourceSessionId: string;
  readonly forkedAtTurnId: string | null;
  readonly activeSessionId: string;
  readonly session: HarnessSessionRecord;
  readonly summary: string;
}

/** Structured result produced by `/rewind`. */
export interface RewindCommandResult {
  readonly command: "rewind";
  /** Explicit guarantee that disk files and KVCS commits are untouched. */
  readonly mutatesDiskFiles: false;
  /** Explicit scope tag confirming dialogue-context-only pointer move. */
  readonly scope: "dialogue_context_only";
  /** Plain-language notice confirming files on disk were not modified. */
  readonly dialogueOnlyNotice: string;
  readonly sessionId: string;
  readonly previousHeadTurnId: string | null;
  readonly newHeadTurnId: string | null;
  readonly activeSessionId: string;
  readonly session: HarnessSessionRecord;
  readonly summary: string;
}

/** Live or persisted Three-Zone byte usage and prefix-cache telemetry snapshot. */
export interface CompactInspectMetrics {
  readonly zone1Bytes: number;
  readonly zone2Bytes: number;
  readonly zone3Bytes: number;
  readonly totalBytes: number;
  readonly dialogueBudgetBytes: number;
  readonly zone1Sha256?: string;
  readonly cachedTokens: number | null;
  readonly promptTokens: number | null;
  readonly cacheHitRatio: number | null;
  readonly activeContextRef?: ContextRef;
  readonly persistedContextRef?: ContextRefRecord;
  readonly compactionCount: number;
}

/** Structured result produced by `/compact`. */
export interface CompactCommandResult {
  readonly command: "compact";
  readonly action: "inspect" | "execute";
  readonly mutatesDiskFiles: false;
  readonly sessionId: string;
  readonly compacted: boolean;
  readonly truncatedCount: number;
  readonly freedBytes: number;
  readonly metrics: CompactInspectMetrics;
  readonly contextRef?: ContextRef;
  readonly persistedContextRef?: ContextRefRecord;
  readonly compactionLog?: CompactionLogRecord;
  /** Explicit cold-write warning emitted whenever head truncation drops turns. */
  readonly coldWriteWarning: string | null;
  readonly summary: string;
}

/** Budget evaluation result produced by `evaluateGoalBudget`. */
export interface GoalBudgetEvaluation {
  readonly allowed: boolean;
  readonly effectiveStatus: SessionGoalStatus;
  readonly reasonCode:
    "ok" | "goal_inactive" | "max_turns_reached" | "max_cost_reached";
  readonly reason: string;
  readonly projectedTurnsUsed: number;
  readonly projectedSpentCostUsd: number;
  readonly remainingTurns: number | null;
  readonly remainingCostUsd: number | null;
}

/** Structured result produced by `/goal` subcommands. */
export interface GoalCommandResult {
  readonly command: "goal";
  readonly action: "set" | "check" | "status" | "pause" | "resume" | "cancel";
  readonly mutatesDiskFiles: false;
  readonly sessionId: string;
  readonly goal: SessionGoalRecord | null;
  readonly budgetEvaluation: GoalBudgetEvaluation | null;
  readonly zone2Projection: string;
  readonly summary: string;
}

/** Structured result produced by `/mcp` subcommands. */
export interface McpCommandResult {
  readonly command: "mcp";
  readonly action: "list" | "attach" | "detach" | "tools" | "status";
  readonly mutatesDiskFiles: false;
  readonly server?: McpAttachedServerInfoLike;
  readonly servers?: readonly McpAttachedServerInfoLike[];
  readonly tools?: readonly McpDiscoveredToolLike[];
  readonly status?: McpManagerStatusSnapshotLike;
  readonly detachedId?: string;
  readonly removedToolCount?: number;
  readonly summary: string;
}

/** Structured result produced by `/skills` subcommands. */
export interface SkillsCommandResult {
  readonly command: "skills";
  readonly action: "list" | "show" | "use" | "clear";
  readonly mutatesDiskFiles: false;
  readonly sessionId: string | null;
  readonly skills?: readonly SkillSummary[];
  readonly skill?: SkillDescriptor;
  readonly activeSkills?: readonly SkillDescriptor[];
  readonly clearedCount?: number;
  readonly diagnostics?: readonly SkillDiscoveryDiagnostic[];
  readonly summary: string;
}

/** Union of built-in core and extension command results. */
export type CoreCommandResult =
  | SessionCommandResult
  | ForkCommandResult
  | RewindCommandResult
  | CompactCommandResult
  | GoalCommandResult
  | McpCommandResult
  | SkillsCommandResult;
