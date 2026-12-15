import {
  compactDialogueZone,
  type ContextRef,
  type DialogueEntry,
  persistCompactionToHarness,
} from "@kveria/core";
import type { HarnessSessionRecord, HarnessTurnRecord } from "@kveria/storage";
import {
  CommandCatalog,
  CommandExecutionError,
  createCommandCatalog,
} from "./catalog.ts";
import { createGoalCommandDefinition, formatGoalForZone2 } from "./goal.ts";
import { createMcpCommandDefinition } from "./mcp.ts";
import { createSkillsCommandDefinition } from "./skills.ts";
import {
  currentTimestamp,
  getOptionalActiveSessionId,
  nextCommandId,
  requireSession,
  resolveTargetSessionId,
  resolveTurnTarget,
} from "./helpers.ts";
import type {
  CommandDefinition,
  CompactCommandResult,
  CompactInspectMetrics,
  CoreCommandContext,
  CoreCommandResult,
  ForkCommandResult,
  RewindCommandResult,
  SessionCommandResult,
  SessionListItem,
} from "./types.ts";

const DEFAULT_DIALOGUE_BUDGET_BYTES = 32 * 1024;
const REWIND_DIALOGUE_ONLY_NOTICE =
  "Dialogue context pointer moved only. No files on disk or KVCS commits were modified or rolled back.";

function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

function lineageToDialogueEntries(
  lineage: readonly HarnessTurnRecord[],
): DialogueEntry[] {
  return lineage.map((turn) => ({
    id: turn.id,
    role: turn.role === "system" ? "user" : turn.role,
    content: turn.contentPreview,
    blobSha256: turn.contentBlobSha256 ?? undefined,
    byteLength: turn.contentByteLength,
    touchedPaths: turn.touchedPaths,
    producedCommits: turn.producedCommits,
  }));
}

function parseStoredContextRef(refJson: string): ContextRef | undefined {
  try {
    const parsed: unknown = JSON.parse(refJson);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      ((parsed as { kind?: unknown }).kind === "head-truncation" ||
        (parsed as { kind?: unknown }).kind === "runtime-handoff") &&
      typeof (parsed as { spanSha256?: unknown }).spanSha256 === "string"
    ) {
      return parsed as ContextRef;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function computeDatabaseCompactMetrics(
  context: CoreCommandContext,
  session: HarnessSessionRecord,
  lineage: readonly HarnessTurnRecord[],
): CompactInspectMetrics {
  const logs = context.harnessDatabase.listCompactionLogs(session.id);
  const refs = context.harnessDatabase.listContextRefs(session.id);
  const latestLog = logs.at(-1);
  const latestRef = refs.at(-1);

  let zone1Bytes = latestLog?.zone1Bytes ?? 0;
  if (session.pinnedPromptRevisionSha256 !== null) {
    const revision = context.harnessDatabase.getPromptRevision(
      session.pinnedPromptRevisionSha256,
    );
    if (revision !== undefined) {
      zone1Bytes = revision.zone1aBytes + revision.zone1bBytes;
    }
  }

  const latestTurn = lineage.at(-1);
  const goalText = formatGoalForZone2(
    context.harnessDatabase.getSessionGoal(session.id),
  );
  const snapshotBytes =
    latestTurn?.zone2Snapshot !== null &&
    latestTurn?.zone2Snapshot !== undefined
      ? utf8Bytes(latestTurn.zone2Snapshot)
      : (latestLog?.zone2Bytes ?? 0);
  const zone2Bytes =
    snapshotBytes + (goalText.length > 0 ? utf8Bytes(goalText) : 0);

  let zone3Bytes = 0;
  for (const turn of lineage) {
    const previewBytes = Math.max(
      turn.contentByteLength,
      utf8Bytes(turn.contentPreview),
    );
    zone3Bytes += previewBytes + utf8Bytes(turn.role) + 4;
  }

  const activeContextRef =
    latestRef !== undefined
      ? parseStoredContextRef(latestRef.refJson)
      : undefined;

  return {
    zone1Bytes,
    zone2Bytes,
    zone3Bytes,
    totalBytes: zone1Bytes + zone2Bytes + zone3Bytes,
    dialogueBudgetBytes: DEFAULT_DIALOGUE_BUDGET_BYTES,
    zone1Sha256: session.pinnedPromptRevisionSha256 ?? undefined,
    cachedTokens: latestLog?.cachedTokens ?? null,
    promptTokens: null,
    cacheHitRatio: null,
    activeContextRef,
    persistedContextRef: latestRef,
    compactionCount: logs.length,
  };
}

/**
 * Creates the schema-validated `/session` command definition supporting
 * `create`, `list`, `switch`, `resume`, and `rename` over `harness.sqlite`.
 *
 * @returns `CommandDefinition` for `/session`.
 */
export function createSessionCommandDefinition(): CommandDefinition<
  CoreCommandContext,
  SessionCommandResult
> {
  return {
    name: "session",
    description:
      "Create, list, switch, resume, or rename agent sessions in harness.sqlite.",
    category: "session",
    surfaces: ["chat", "palette", "cli"],
    mutatesDiskFiles: false,
    defaultSubcommand: "list",
    usage: "/session <create|list|switch|resume|rename> [options]",
    examples: [
      '/session create "Research vault architecture"',
      "/session list",
      "/session switch sess-123",
      "/session resume",
      '/session rename "Updated title"',
    ],
    subcommands: [
      {
        name: "create",
        description: "Create a new session in harness.sqlite and select it.",
        args: [
          {
            name: "title",
            type: "string",
            description: "Optional human-readable session title.",
            positionalIndex: 0,
            flag: "title",
            shortFlag: "t",
            placeholder: "Session title",
          },
          {
            name: "id",
            type: "string",
            description: "Optional explicit session identifier.",
            flag: "id",
          },
          {
            name: "runtimeKind",
            type: "string",
            description:
              "Runtime identifier (defaults to context default or 'builtin').",
            flag: "runtime",
            shortFlag: "r",
          },
          {
            name: "select",
            type: "boolean",
            description: "Select the newly created session as active.",
            flag: "select",
            defaultValue: true,
          },
        ],
        handler(args, context) {
          const sessionId =
            typeof args.id === "string"
              ? args.id
              : nextCommandId(context, "sess");
          const title =
            typeof args.title === "string" ? args.title : "New session";
          const runtimeKind =
            typeof args.runtimeKind === "string"
              ? args.runtimeKind
              : (context.defaultRuntimeKind ?? "builtin");
          const shouldSelect = args.select !== false;

          const created = context.harnessDatabase.createSession({
            id: sessionId,
            vaultId: context.vaultId,
            title,
            runtimeKind,
            createdAt: currentTimestamp(context),
          });

          if (shouldSelect) {
            context.onSelectSession?.(created.id);
          }

          const activeSessionId = shouldSelect
            ? created.id
            : getOptionalActiveSessionId(context);

          return {
            command: "session",
            action: "create",
            mutatesDiskFiles: false,
            activeSessionId,
            session: created,
            turnCount: 0,
            summary: `Created session '${created.id}' (${created.title || "untitled"}).`,
          };
        },
      },
      {
        name: "list",
        description: "List sessions ordered newest-first with turn counts.",
        args: [
          {
            name: "allVaults",
            type: "boolean",
            description:
              "Include sessions from all vaults in this harness database.",
            flag: "all-vaults",
            shortFlag: "a",
            defaultValue: false,
          },
        ],
        handler(args, context) {
          const allVaults = args.allVaults === true;
          const records = context.harnessDatabase.listSessions(
            allVaults ? undefined : context.vaultId,
          );
          const activeSessionId = getOptionalActiveSessionId(context);
          const items: SessionListItem[] = records.map((session) => ({
            session,
            isActive: session.id === activeSessionId,
            turnCount: context.harnessDatabase.getSessionLineage(session.id)
              .length,
          }));

          return {
            command: "session",
            action: "list",
            mutatesDiskFiles: false,
            activeSessionId,
            sessions: items,
            summary:
              items.length === 0
                ? `No sessions found for vault '${context.vaultId}'.`
                : `Found ${items.length} session(s).`,
          };
        },
      },
      {
        name: "switch",
        description: "Switch the active surface to an existing session ID.",
        args: [
          {
            name: "sessionId",
            type: "string",
            description: "Target session ID to activate.",
            required: true,
            positionalIndex: 0,
            flag: "session",
            shortFlag: "s",
            placeholder: "session-id",
          },
        ],
        handler(args, context) {
          const sessionId = String(args.sessionId);
          const session = requireSession(context, sessionId);
          const turnCount = context.harnessDatabase.getSessionLineage(
            session.id,
          ).length;
          context.onSelectSession?.(session.id);

          return {
            command: "session",
            action: "switch",
            mutatesDiskFiles: false,
            activeSessionId: session.id,
            session,
            turnCount,
            summary: `Switched active session to '${session.id}' (${turnCount} turn(s)).`,
          };
        },
      },
      {
        name: "resume",
        description:
          "Resume a specific session ID or the most recently updated session.",
        args: [
          {
            name: "sessionId",
            type: "string",
            description:
              "Optional session ID to resume (defaults to most recent session in vault).",
            positionalIndex: 0,
            flag: "session",
            shortFlag: "s",
            placeholder: "session-id",
          },
        ],
        handler(args, context) {
          let target: HarnessSessionRecord | undefined;
          if (typeof args.sessionId === "string") {
            target = requireSession(context, args.sessionId);
          } else {
            const candidates = context.harnessDatabase.listSessions(
              context.vaultId,
            );
            target = candidates[0];
            if (target === undefined) {
              throw new CommandExecutionError(
                `No existing session found to resume in vault '${context.vaultId}'.`,
                "VALIDATION_FAILED",
                "sessionId",
              );
            }
          }

          const turnCount = context.harnessDatabase.getSessionLineage(
            target.id,
          ).length;
          context.onSelectSession?.(target.id);

          return {
            command: "session",
            action: "resume",
            mutatesDiskFiles: false,
            activeSessionId: target.id,
            session: target,
            turnCount,
            summary: `Resumed session '${target.id}' (${turnCount} turn(s)).`,
          };
        },
      },
      {
        name: "rename",
        description: "Rename the active or specified session.",
        args: [
          {
            name: "title",
            type: "string",
            description: "New non-empty session title.",
            required: true,
            positionalIndex: 0,
            flag: "title",
            shortFlag: "t",
            placeholder: "New title",
          },
          {
            name: "sessionId",
            type: "string",
            description: "Target session ID (defaults to active session).",
            flag: "session",
            shortFlag: "s",
          },
        ],
        handler(args, context) {
          const sessionId = resolveTargetSessionId(context, args.sessionId);
          const title = String(args.title);
          try {
            const updated = context.harnessDatabase.renameSession(
              sessionId,
              title,
              currentTimestamp(context),
            );
            const turnCount = context.harnessDatabase.getSessionLineage(
              updated.id,
            ).length;
            return {
              command: "session",
              action: "rename",
              mutatesDiskFiles: false,
              activeSessionId: getOptionalActiveSessionId(context),
              session: updated,
              turnCount,
              summary: `Renamed session '${updated.id}' to '${updated.title}'.`,
            };
          } catch (error: unknown) {
            throw new CommandExecutionError(
              error instanceof Error ? error.message : String(error),
              "VALIDATION_FAILED",
              "sessionId",
            );
          }
        },
      },
    ],
  };
}

/**
 * Creates the schema-validated `/fork` command definition performing a
 * zero-copy branch via `parent_id` / `head_turn_id` in `harness.sqlite`.
 *
 * @returns `CommandDefinition` for `/fork`.
 */
export function createForkCommandDefinition(): CommandDefinition<
  CoreCommandContext,
  ForkCommandResult
> {
  return {
    name: "fork",
    description:
      "Create a zero-copy branch from the current head or a specific turn via parent_id.",
    category: "session",
    surfaces: ["chat", "palette", "cli"],
    mutatesDiskFiles: false,
    usage: '/fork [turn] [--title "..."] [--session <id>]',
    examples: [
      "/fork",
      '/fork 2 --title "Alternative approach"',
      "/fork turn-42 --no-select",
    ],
    args: [
      {
        name: "turn",
        type: "string",
        description:
          "Optional turn ID or 1-based turn index to fork from (defaults to current head; 0 forks an empty head).",
        positionalIndex: 0,
        flag: "turn",
        shortFlag: "k",
        placeholder: "turn-or-index",
      },
      {
        name: "title",
        type: "string",
        description: "Optional title for the forked session.",
        flag: "title",
        shortFlag: "t",
        placeholder: "Branch title",
      },
      {
        name: "sessionId",
        type: "string",
        description: "Source session ID to fork (defaults to active session).",
        flag: "session",
        shortFlag: "s",
      },
      {
        name: "newSessionId",
        type: "string",
        description: "Optional explicit ID for the forked session.",
        flag: "id",
      },
      {
        name: "select",
        type: "boolean",
        description: "Switch active surface to the newly forked session.",
        flag: "select",
        defaultValue: true,
      },
    ],
    handler(args, context) {
      const sourceSessionId = resolveTargetSessionId(context, args.sessionId);
      const source = requireSession(context, sourceSessionId);
      const lineage = context.harnessDatabase.getSessionLineage(source.id);

      const atTurnId =
        typeof args.turn === "string"
          ? resolveTurnTarget(lineage, args.turn, true)
          : source.headTurnId;

      const newSessionId =
        typeof args.newSessionId === "string"
          ? args.newSessionId
          : nextCommandId(context, "fork");

      const defaultTitle =
        source.title.trim().length > 0
          ? `${source.title} (fork)`
          : `Fork of ${source.id}`;
      const title = typeof args.title === "string" ? args.title : defaultTitle;

      const forked = context.harnessDatabase.forkSession({
        sourceSessionId: source.id,
        newSessionId,
        atTurnId,
        title,
        createdAt: currentTimestamp(context),
      });

      const shouldSelect = args.select !== false;
      if (shouldSelect) {
        context.onSelectSession?.(forked.id);
      }
      const activeSessionId = shouldSelect
        ? forked.id
        : (getOptionalActiveSessionId(context) ?? source.id);

      return {
        command: "fork",
        mutatesDiskFiles: false,
        zeroCopy: true,
        sourceSessionId: source.id,
        forkedAtTurnId: forked.headTurnId,
        activeSessionId,
        session: forked,
        summary: `Forked session '${source.id}' -> '${forked.id}' at turn ${forked.headTurnId ?? "root (empty)"} (zero-copy).`,
      };
    },
  };
}

/**
 * Creates the schema-validated `/rewind` command definition.
 * Moves `head_turn_id` back to an ancestor turn (or `null` for `0`) for
 * dialogue context ONLY — never mutates or rolls back disk files.
 *
 * @returns `CommandDefinition` for `/rewind`.
 */
export function createRewindCommandDefinition(): CommandDefinition<
  CoreCommandContext,
  RewindCommandResult
> {
  return {
    name: "rewind",
    description:
      "Move session dialogue head back to an earlier turn without modifying any files on disk.",
    category: "session",
    surfaces: ["chat", "palette", "cli"],
    mutatesDiskFiles: false,
    usage: "/rewind <turn> [--session <id>]",
    examples: ["/rewind 2", "/rewind turn-1", "/rewind 0"],
    args: [
      {
        name: "turn",
        type: "string",
        description:
          "Target ancestor turn ID or 1-based index (use 0 to rewind before the first turn).",
        required: true,
        positionalIndex: 0,
        flag: "turn",
        shortFlag: "k",
        placeholder: "turn-or-index",
      },
      {
        name: "sessionId",
        type: "string",
        description: "Target session ID (defaults to active session).",
        flag: "session",
        shortFlag: "s",
      },
    ],
    handler(args, context) {
      const sessionId = resolveTargetSessionId(context, args.sessionId);
      const before = requireSession(context, sessionId);
      const lineage = context.harnessDatabase.getSessionLineage(before.id);
      const targetTurnId = resolveTurnTarget(lineage, String(args.turn), true);

      const updated = context.harnessDatabase.rewindSession({
        sessionId: before.id,
        targetTurnId,
        updatedAt: currentTimestamp(context),
      });

      const activeSessionId = getOptionalActiveSessionId(context) ?? updated.id;

      return {
        command: "rewind",
        mutatesDiskFiles: false,
        scope: "dialogue_context_only",
        dialogueOnlyNotice: REWIND_DIALOGUE_ONLY_NOTICE,
        sessionId: updated.id,
        previousHeadTurnId: before.headTurnId,
        newHeadTurnId: updated.headTurnId,
        activeSessionId,
        session: updated,
        summary: `Rewound dialogue context for '${updated.id}' to ${updated.headTurnId ?? "root (empty)"}. ${REWIND_DIALOGUE_ONLY_NOTICE}`,
      };
    },
  };
}

/**
 * Creates the schema-validated `/compact` command definition supporting
 * `inspect` (Zone 1/2/3 byte usage & cache telemetry) and `execute`
 * (Option 3A whole-span head truncation + `ContextRef` persistence + cold-write notice).
 *
 * @returns `CommandDefinition` for `/compact`.
 */
export function createCompactCommandDefinition(): CommandDefinition<
  CoreCommandContext,
  CompactCommandResult
> {
  return {
    name: "compact",
    description:
      "Inspect Three-Zone byte usage & cache telemetry or trigger explicit Option 3A head truncation.",
    category: "context",
    surfaces: ["chat", "palette", "cli"],
    mutatesDiskFiles: false,
    defaultSubcommand: "inspect",
    usage: "/compact [inspect|execute] [--budget <bytes>] [--session <id>]",
    examples: [
      "/compact",
      "/compact inspect",
      "/compact execute",
      "/compact execute --budget 4096",
    ],
    subcommands: [
      {
        name: "inspect",
        description:
          "Show Zone 1/2/3 byte usage, dialogue budget, cache hit ratio, and ContextRef state.",
        args: [
          {
            name: "sessionId",
            type: "string",
            description: "Target session ID (defaults to active session).",
            positionalIndex: 0,
            flag: "session",
            shortFlag: "s",
          },
        ],
        handler(args, context) {
          const sessionId = resolveTargetSessionId(context, args.sessionId);
          const session = requireSession(context, sessionId);
          const lineage = context.harnessDatabase.getSessionLineage(session.id);
          const metrics =
            context.compactContextProvider?.getMetrics(session.id) ??
            computeDatabaseCompactMetrics(context, session, lineage);

          const ratioDisplay =
            metrics.cacheHitRatio === null
              ? "n/a"
              : `${(metrics.cacheHitRatio * 100).toFixed(1)}%`;

          return {
            command: "compact",
            action: "inspect",
            mutatesDiskFiles: false,
            sessionId: session.id,
            compacted: false,
            truncatedCount: 0,
            freedBytes: 0,
            metrics,
            contextRef: metrics.activeContextRef,
            persistedContextRef: metrics.persistedContextRef,
            coldWriteWarning: null,
            summary: `Zone bytes for '${session.id}': Z1=${metrics.zone1Bytes}B, Z2=${metrics.zone2Bytes}B, Z3=${metrics.zone3Bytes}B (total=${metrics.totalBytes}B, budget=${metrics.dialogueBudgetBytes}B, cacheHit=${ratioDisplay}).`,
          };
        },
      },
      {
        name: "execute",
        aliases: ["run"],
        description:
          "Run explicit Option 3A head truncation on Zone 3 dialogue, persist ContextRef, and emit cold-write warning.",
        args: [
          {
            name: "targetBytes",
            type: "int",
            description:
              "Optional target Zone 3 dialogue byte budget (min 64).",
            positionalIndex: 0,
            flag: "budget",
            shortFlag: "b",
            min: 64,
          },
          {
            name: "sessionId",
            type: "string",
            description: "Target session ID (defaults to active session).",
            flag: "session",
            shortFlag: "s",
          },
        ],
        handler(args, context) {
          const sessionId = resolveTargetSessionId(context, args.sessionId);
          const session = requireSession(context, sessionId);
          const lineage = context.harnessDatabase.getSessionLineage(session.id);
          const baseMetrics =
            context.compactContextProvider?.getMetrics(session.id) ??
            computeDatabaseCompactMetrics(context, session, lineage);

          const entries =
            context.compactContextProvider?.getDialogueEntries?.(session.id) ??
            lineageToDialogueEntries(lineage);

          let currentEntryBytes = 0;
          for (const entry of entries) {
            currentEntryBytes +=
              utf8Bytes(entry.role) + utf8Bytes(entry.content) + 4;
          }

          const explicitBudget =
            typeof args.targetBytes === "number" ? args.targetBytes : undefined;
          const budgetToUse =
            explicitBudget !== undefined
              ? explicitBudget
              : currentEntryBytes > baseMetrics.dialogueBudgetBytes
                ? baseMetrics.dialogueBudgetBytes
                : entries.length >= 2
                  ? Math.max(64, Math.floor(currentEntryBytes / 2))
                  : baseMetrics.dialogueBudgetBytes;

          const compacted = compactDialogueZone(entries, budgetToUse, {
            sessionId: session.id,
            zone1Sha256:
              baseMetrics.zone1Sha256 ??
              session.pinnedPromptRevisionSha256 ??
              undefined,
            priorContextRef: baseMetrics.activeContextRef,
          });

          if (
            compacted.truncatedCount === 0 ||
            compacted.contextRef === undefined
          ) {
            return {
              command: "compact",
              action: "execute",
              mutatesDiskFiles: false,
              sessionId: session.id,
              compacted: false,
              truncatedCount: 0,
              freedBytes: 0,
              metrics: baseMetrics,
              contextRef: baseMetrics.activeContextRef,
              persistedContextRef: baseMetrics.persistedContextRef,
              coldWriteWarning: null,
              summary: `No turns truncated for session '${session.id}' (dialogue fits within ${budgetToUse}B budget).`,
            };
          }

          let persistedContextRef = baseMetrics.persistedContextRef;
          let compactionLog;
          let compactionCount = baseMetrics.compactionCount;

          if (session.headTurnId !== null) {
            const existingLogs = context.harnessDatabase.listCompactionLogs(
              session.id,
            );
            const recordIdSeed =
              context.createId !== undefined
                ? context.createId("cmp")
                : `${session.headTurnId}-${compacted.contextRef.spanSha256.slice(0, 12)}-${existingLogs.length + 1}`;
            const persisted = persistCompactionToHarness({
              harnessDatabase: context.harnessDatabase,
              sessionId: session.id,
              turnId: session.headTurnId,
              contextRef: compacted.contextRef,
              zone1Bytes: baseMetrics.zone1Bytes,
              zone2Bytes: baseMetrics.zone2Bytes,
              zone3Bytes: compacted.totalBytes,
              cachedTokens: baseMetrics.cachedTokens,
              droppedFromTurnId: compacted.truncatedHeadEntries[0]?.id,
              droppedToTurnId: compacted.truncatedHeadEntries.at(-1)?.id,
              recordIdSeed,
            });
            persistedContextRef = persisted.contextRefRecord;
            compactionLog = persisted.compactionLogRecord;
            compactionCount = existingLogs.length + 1;
          }

          context.compactContextProvider?.onCompacted?.({
            sessionId: session.id,
            survivingEntries: compacted.entries,
            contextRef: compacted.contextRef,
            freedBytes: compacted.freedBytes,
          });

          const updatedMetrics: CompactInspectMetrics = {
            ...baseMetrics,
            zone3Bytes: compacted.totalBytes,
            totalBytes:
              baseMetrics.zone1Bytes +
              baseMetrics.zone2Bytes +
              compacted.totalBytes,
            activeContextRef: compacted.contextRef,
            persistedContextRef,
            compactionCount,
          };

          const coldWriteWarning =
            `Option 3A head truncation dropped ${compacted.truncatedCount} older turn(s) ` +
            `(${compacted.freedBytes} bytes) and emitted a ContextRef; the next provider request ` +
            "will incur a cold prefix cache write for the updated Zone 3 boundary.";

          return {
            command: "compact",
            action: "execute",
            mutatesDiskFiles: false,
            sessionId: session.id,
            compacted: true,
            truncatedCount: compacted.truncatedCount,
            freedBytes: compacted.freedBytes,
            metrics: updatedMetrics,
            contextRef: compacted.contextRef,
            persistedContextRef,
            compactionLog,
            coldWriteWarning,
            summary: `Compacted '${session.id}': truncated ${compacted.truncatedCount} head turn(s), freed ${compacted.freedBytes}B. ${coldWriteWarning}`,
          };
        },
      },
    ],
  };
}

/**
 * Returns the canonical `v0.1.0` core command definitions (`/session`, `/fork`,
 * `/rewind`, `/compact`, `/goal`).
 *
 * @returns Ordered readonly array of core `CommandDefinition` entries.
 */
export function createCoreCommandDefinitions(): readonly CommandDefinition<
  CoreCommandContext,
  CoreCommandResult
>[] {
  return [
    createSessionCommandDefinition(),
    createForkCommandDefinition(),
    createRewindCommandDefinition(),
    createCompactCommandDefinition(),
    createGoalCommandDefinition(),
  ];
}

/**
 * Returns the `KVR-0043` extension command definitions (`/mcp`, `/skills`).
 *
 * @returns Ordered readonly array of extension `CommandDefinition` entries.
 */
export function createExtensionCommandDefinitions(): readonly CommandDefinition<
  CoreCommandContext,
  CoreCommandResult
>[] {
  return [createMcpCommandDefinition(), createSkillsCommandDefinition()];
}

/** Options accepted by `createDefaultCommandCatalog`. */
export interface CreateDefaultCommandCatalogOptions<
  TContext = CoreCommandContext,
  TResult = CoreCommandResult,
> {
  /**
   * When `true`, also registers extension commands (`/mcp`, `/skills`).
   * Defaults to `false` so core command lists stay backward compatible.
   */
  readonly includeExtensions?: boolean;
  /** Additional command definitions registered onto the catalog. */
  readonly extraCommands?: readonly CommandDefinition<TContext, TResult>[];
}

/**
 * Creates a `CommandCatalog` pre-populated with all core `v0.1.0` session and
 * goal commands (`/session`, `/fork`, `/rewind`, `/compact`, `/goal`), plus
 * optional extension commands (`includeExtensions` or `extraCommands`).
 *
 * @param options Optional extension inclusion flag and extra commands.
 * @returns Schema-validated `CommandCatalog`.
 */
export function createDefaultCommandCatalog<
  TContext = CoreCommandContext,
  TResult = CoreCommandResult,
>(
  options?: CreateDefaultCommandCatalogOptions<TContext, TResult>,
): CommandCatalog<TContext, TResult> {
  const catalog = createCommandCatalog<TContext, TResult>();
  for (const def of createCoreCommandDefinitions()) {
    catalog.register(def as unknown as CommandDefinition<TContext, TResult>);
  }
  if (options?.includeExtensions === true) {
    for (const def of createExtensionCommandDefinitions()) {
      catalog.register(def as unknown as CommandDefinition<TContext, TResult>);
    }
  }
  if (options?.extraCommands !== undefined) {
    catalog.registerMany(options.extraCommands);
  }
  return catalog;
}

/**
 * Creates the full Built-in Agent `CommandCatalog` containing core session/goal
 * commands (`/session`, `/fork`, `/rewind`, `/compact`, `/goal`) AND extension
 * commands (`/mcp`, `/skills`).
 *
 * @param options Optional additional custom commands to register.
 * @returns Schema-validated `CommandCatalog` with core and extension commands.
 */
export function createBuiltInAgentCommandCatalog<
  TContext = CoreCommandContext,
  TResult = CoreCommandResult,
>(
  options?: Pick<
    CreateDefaultCommandCatalogOptions<TContext, TResult>,
    "extraCommands"
  >,
): CommandCatalog<TContext, TResult> {
  return createDefaultCommandCatalog<TContext, TResult>({
    includeExtensions: true,
    extraCommands: options?.extraCommands,
  });
}
