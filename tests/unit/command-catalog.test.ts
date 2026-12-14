import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DialogueEntry } from "@kveria/core";
import {
  HARNESS_SCHEMA_VERSION,
  type HarnessDatabase,
  openHarnessDatabase,
} from "@kveria/storage";
import {
  type CommandDefinition,
  type CompactCommandResult,
  type CompactContextProvider,
  type CoreCommandContext,
  createCommandCatalog,
  createCommandRegistry,
  createDefaultCommandCatalog,
  evaluateGoalBudget,
  type ForkCommandResult,
  formatGoalForZone2,
  type GoalCommandResult,
  parseSlashCommandInput,
  type RewindCommandResult,
  type SessionCommandResult,
  tokenizeSlashCommand,
} from "@kveria/agent";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-commands-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createTestContext(
  db: HarnessDatabase,
  options?: {
    readonly vaultId?: string;
    readonly initialSessionId?: string | null;
    readonly compactContextProvider?: CompactContextProvider;
  },
): {
  readonly context: CoreCommandContext;
  readonly getSelectedSessionId: () => string | null;
  readonly setSelectedSessionId: (id: string | null) => void;
} {
  let activeSessionId: string | null = options?.initialSessionId ?? null;
  let seq = 0;
  const context: CoreCommandContext = {
    harnessDatabase: db,
    vaultId: options?.vaultId ?? "vault-alpha",
    getActiveSessionId: () => activeSessionId,
    onSelectSession: (sessionId) => {
      activeSessionId = sessionId;
    },
    compactContextProvider: options?.compactContextProvider,
    createId: (prefix) => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
    nowIso: () => {
      seq += 1;
      return `2026-12-14T12:00:${String(seq).padStart(2, "0")}.000Z`;
    },
  };

  return {
    context,
    getSelectedSessionId: () => activeSessionId,
    setSelectedSessionId: (id) => {
      activeSessionId = id;
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Command Catalog, Closed-Schema Parser, and Core Session/Goal Commands (KVR-0042)", () => {
  test("tokenizeSlashCommand handles quotes, escapes, flags, negations, negative numbers, and syntax errors", () => {
    const ok = tokenizeSlashCommand(
      `/goal set "Ship \\"ADR-0012\\" now" 'item two' --max-turns=5 -m 0.25 --no-dry-run -- -1`,
    );
    expect(ok.ok).toBe(true);
    if (!ok.ok) {
      return;
    }
    expect(ok.commandName).toBe("goal");
    expect(ok.positionals).toEqual([
      "set",
      'Ship "ADR-0012" now',
      "item two",
      "0.25",
      "-1",
    ]);
    expect(ok.flags["max-turns"]).toBe("5");
    expect(ok.flags.m).toBe(true);
    expect(ok.flags["dry-run"]).toBe(false);

    expect(tokenizeSlashCommand("goal status").ok).toBe(false);
    expect(tokenizeSlashCommand("/").ok).toBe(false);
    expect(tokenizeSlashCommand('/fork "unclosed').ok).toBe(false);
    expect(tokenizeSlashCommand("/fork --no-flag=true").ok).toBe(false);
    expect(tokenizeSlashCommand("/fork -abc").ok).toBe(false);
  });

  test("parseSlashCommandInput and CommandCatalog enforce closed schemas, surface visibility, and extensibility", async () => {
    const catalog = createDefaultCommandCatalog();

    // Closed-schema parsing with quoted args and flags.
    const parsedFork = parseSlashCommandInput(
      catalog,
      `/fork 2 --title "Branch \\"B\\"" --no-select`,
      "chat",
    );
    expect(parsedFork.ok).toBe(true);
    if (parsedFork.ok) {
      expect(parsedFork.commandName).toBe("fork");
      expect(parsedFork.args).toEqual({
        turn: "2",
        title: 'Branch "B"',
        select: false,
      });
    }

    // Reject unknown flags, unknown subcommands, out-of-range values, and unknown GUI fields.
    const unknownFlag = catalog.parse("/fork --bogus 1", "cli");
    expect(unknownFlag.ok).toBe(false);
    if (!unknownFlag.ok) {
      expect(unknownFlag.errors[0]?.code).toBe("UNKNOWN_FLAG");
    }

    const badRange = catalog.parse("/compact execute --budget 10", "chat");
    expect(badRange.ok).toBe(false);
    if (!badRange.ok) {
      expect(badRange.errors[0]?.code).toBe("OUT_OF_RANGE");
    }

    const badSub = catalog.parse("/session destroy", "cli");
    expect(badSub.ok).toBe(false);
    if (!badSub.ok) {
      expect(badSub.errors[0]?.code).toBe("UNKNOWN_SUBCOMMAND");
    }

    const badGui = catalog.validate({
      command: "goal",
      subcommand: "set",
      args: { objective: "Valid", unknownKey: 123 },
      surface: "palette",
    });
    expect(badGui.ok).toBe(false);
    if (!badGui.ok) {
      expect(badGui.errors[0]?.code).toBe("UNKNOWN_FLAG");
    }

    // Handler must NEVER run when schema validation or surface checks fail.
    const registry = createCommandRegistry<
      { readonly flag: boolean },
      string
    >();
    let executedCount = 0;
    const customCmd: CommandDefinition<{ readonly flag: boolean }, string> = {
      name: "skills",
      aliases: ["skill"],
      description: "On-demand SKILL.md loader hook (KVR-0043 extension point).",
      category: "extensions",
      surfaces: ["chat", "cli"],
      mutatesDiskFiles: false,
      subcommands: [
        {
          name: "load",
          description: "Load a declared skill guide.",
          args: [
            {
              name: "name",
              type: "string",
              description: "Skill identifier.",
              required: true,
              positionalIndex: 0,
              flag: "name",
            },
          ],
          handler(args) {
            executedCount += 1;
            return `loaded:${String(args.name)}`;
          },
        },
      ],
    };
    registry.register(customCmd);

    // Surface visibility blocked on `"palette"`.
    const blockedSurface = await registry.execute(
      "/skills load kvcs",
      { flag: true },
      "palette",
    );
    expect(blockedSurface.ok).toBe(false);
    expect(executedCount).toBe(0);

    // Missing required subcommand rejected without executing handler.
    const missingSub = await registry.execute(
      "/skills",
      { flag: true },
      "chat",
    );
    expect(missingSub.ok).toBe(false);
    if (!missingSub.ok) {
      expect(missingSub.errors[0]?.code).toBe("MISSING_SUBCOMMAND");
    }
    expect(executedCount).toBe(0);

    // Valid alias execution succeeds.
    const validRun = await registry.execute(
      "/skill load kvcs",
      { flag: true },
      "cli",
    );
    expect(validRun.ok).toBe(true);
    if (validRun.ok) {
      expect(validRun.commandName).toBe("skills");
      expect(validRun.invokedName).toBe("skill");
      expect(validRun.subcommand).toBe("load");
      expect(validRun.result).toBe("loaded:kvcs");
    }
    expect(executedCount).toBe(1);

    // Extensibility via clone + extraCommands (simulating KVR-0043 /mcp + /skills).
    const extended = createDefaultCommandCatalog({
      extraCommands: [
        {
          name: "mcp",
          description: "Manage capability-gated MCP client connections.",
          category: "extensions",
          surfaces: ["chat", "palette", "cli"],
          mutatesDiskFiles: false,
          args: [],
          handler: () => ({
            command: "session",
            action: "list",
            mutatesDiskFiles: false,
            activeSessionId: null,
            summary: "stub",
          }),
        },
      ],
    });
    expect(extended.has("mcp", "palette")).toBe(true);
    expect(catalog.has("mcp")).toBe(false);

    // Registration rejects collisions & invalid schemas.
    const duplicateCatalog = createCommandCatalog();
    expect(() =>
      duplicateCatalog.register({
        name: "bad-enum",
        description: "Invalid enum",
        category: "system",
        surfaces: ["cli"],
        mutatesDiskFiles: false,
        args: [{ name: "mode", type: "enum", description: "Missing values" }],
        handler: () => "never",
      }),
    ).toThrow();
  });

  test("provides surface-filtered autocomplete and Command Palette descriptors", () => {
    const catalog = createDefaultCommandCatalog();
    catalog.register({
      name: "cli-only",
      description: "CLI diagnostic helper",
      category: "system",
      surfaces: ["cli"],
      mutatesDiskFiles: false,
      args: [],
      handler: () => ({
        command: "session",
        action: "list",
        mutatesDiskFiles: false,
        activeSessionId: null,
        summary: "cli",
      }),
    });

    const chatTop = catalog.autocomplete("/", { surface: "chat" });
    expect(chatTop.map((s) => s.commandName)).toEqual([
      "compact",
      "fork",
      "goal",
      "rewind",
      "session",
    ]);

    const cliTop = catalog.autocomplete("/cli", { surface: "cli" });
    expect(cliTop.map((s) => s.commandName)).toEqual(["cli-only"]);

    const sessionSubs = catalog.autocomplete("/session r", { surface: "chat" });
    expect(sessionSubs.map((s) => s.subcommand)).toEqual(["rename", "resume"]);

    const paletteItems = catalog.toCommandPaletteDescriptors("palette");
    expect(paletteItems.some((item) => item.id === "cli-only")).toBe(false);
    expect(paletteItems.some((item) => item.id === "session:create")).toBe(
      true,
    );
    expect(paletteItems.some((item) => item.id === "goal:set")).toBe(true);
    expect(paletteItems.some((item) => item.id === "rewind")).toBe(true);
    expect(
      paletteItems.find((item) => item.id === "rewind")?.mutatesDiskFiles,
    ).toBe(false);
  });

  test("/session, /fork, and /rewind operate on harness.sqlite without mutating disk files", async () => {
    const dir = makeTempDir();
    const notePath = join(dir, "vault-note.md");
    const originalNoteContent =
      "# Immutable Vault Note\n\nOriginal disk text.\n";
    writeFileSync(notePath, originalNoteContent, "utf8");

    const db = await openHarnessDatabase({ filename: ":memory:" });
    try {
      expect(HARNESS_SCHEMA_VERSION).toBe(3);
      const catalog = createDefaultCommandCatalog();
      const { context, getSelectedSessionId } = createTestContext(db);

      // 1. /session create
      const createdRes = await catalog.execute(
        `/session create "Architecture Review"`,
        context,
        "chat",
      );
      expect(createdRes.ok).toBe(true);
      if (!createdRes.ok) {
        return;
      }
      const createPayload = createdRes.result as SessionCommandResult;
      const primaryId = createPayload.session!.id;
      expect(createPayload.action).toBe("create");
      expect(getSelectedSessionId()).toBe(primaryId);

      // Append 3 turns to primary session.
      db.appendTurn({
        id: "turn-1",
        sessionId: primaryId,
        role: "user",
        contentPreview: "Inspect vault layout",
        createdAt: "2026-12-14T12:01:00.000Z",
      });
      db.appendTurn({
        id: "turn-2",
        sessionId: primaryId,
        role: "assistant",
        contentPreview: "Identified 3 core modules",
        touchedPaths: [notePath],
        createdAt: "2026-12-14T12:02:00.000Z",
      });
      db.appendTurn({
        id: "turn-3",
        sessionId: primaryId,
        role: "user",
        contentPreview: "Draft follow-up plan",
        createdAt: "2026-12-14T12:03:00.000Z",
      });

      // 2. /session rename & /session list
      const renameRes = await catalog.execute(
        `/session rename "Renamed Architecture"`,
        context,
        "cli",
      );
      expect(renameRes.ok).toBe(true);
      expect(db.getSession(primaryId)?.title).toBe("Renamed Architecture");

      const listRes = await catalog.execute("/session", context, "chat");
      expect(listRes.ok).toBe(true);
      if (listRes.ok) {
        const listed = listRes.result as SessionCommandResult;
        expect(listed.action).toBe("list");
        expect(listed.sessions).toHaveLength(1);
        expect(listed.sessions![0]?.turnCount).toBe(3);
        expect(listed.sessions![0]?.isActive).toBe(true);
      }

      // 3. /fork at turn 2 (zero-copy parent_id branch)
      const forkRes = await catalog.execute(
        `/fork 2 --title "Branch from Turn 2"`,
        context,
        "chat",
      );
      expect(forkRes.ok).toBe(true);
      if (!forkRes.ok) {
        return;
      }
      const forkPayload = forkRes.result as ForkCommandResult;
      expect(forkPayload.zeroCopy).toBe(true);
      expect(forkPayload.mutatesDiskFiles).toBe(false);
      expect(forkPayload.sourceSessionId).toBe(primaryId);
      expect(forkPayload.forkedAtTurnId).toBe("turn-2");
      expect(forkPayload.session.forkedFromSessionId).toBe(primaryId);
      expect(getSelectedSessionId()).toBe(forkPayload.activeSessionId);
      expect(
        db.getSessionLineage(forkPayload.activeSessionId).map((t) => t.id),
      ).toEqual(["turn-1", "turn-2"]);

      // 4. /session switch back to primary, then /rewind to turn 1 (and 0)
      const switchRes = await catalog.execute(
        {
          command: "session",
          subcommand: "switch",
          args: { sessionId: primaryId },
        },
        context,
        "palette",
      );
      expect(switchRes.ok).toBe(true);
      expect(getSelectedSessionId()).toBe(primaryId);

      // Simulate a disk edit made during turn-2/3 to prove /rewind never rolls back disk files.
      const diskAfterEdit = `${originalNoteContent}\nAppended user edit.\n`;
      writeFileSync(notePath, diskAfterEdit, "utf8");

      const rewindRes = await catalog.execute("/rewind 1", context, "chat");
      expect(rewindRes.ok).toBe(true);
      if (!rewindRes.ok) {
        return;
      }
      const rewindPayload = rewindRes.result as RewindCommandResult;
      expect(rewindPayload.mutatesDiskFiles).toBe(false);
      expect(rewindPayload.scope).toBe("dialogue_context_only");
      expect(rewindPayload.dialogueOnlyNotice.toLowerCase()).toContain(
        "no files on disk",
      );
      expect(rewindPayload.previousHeadTurnId).toBe("turn-3");
      expect(rewindPayload.newHeadTurnId).toBe("turn-1");
      expect(db.getTurn("turn-3")).toBeDefined();
      expect(readFileSync(notePath, "utf8")).toBe(diskAfterEdit);

      // Rewind to 0 resets headTurnId to null without deleting turns.
      const rewindRoot = await catalog.execute("/rewind 0", context, "cli");
      expect(rewindRoot.ok).toBe(true);
      expect(db.getSession(primaryId)?.headTurnId).toBeNull();
      expect(db.getTurn("turn-1")).toBeDefined();

      // 5. /session resume selects most recent session when omitted.
      const resumeRes = await catalog.execute(
        "/session resume",
        context,
        "cli",
      );
      expect(resumeRes.ok).toBe(true);
      if (resumeRes.ok) {
        const payload = resumeRes.result as SessionCommandResult;
        expect(payload.action).toBe("resume");
        expect(payload.activeSessionId).toBe(primaryId);
      }
    } finally {
      db.close();
    }
  });

  test("/compact inspects Three-Zone metrics and executes Option 3A head truncation with ContextRef & coldWriteWarning", async () => {
    const db = await openHarnessDatabase({ filename: ":memory:" });
    try {
      const catalog = createDefaultCommandCatalog();
      const entries: DialogueEntry[] = [
        {
          id: "t1",
          role: "user",
          content: "First turn: ".repeat(12),
          touchedPaths: ["notes/alpha.md"],
        },
        {
          id: "t2",
          role: "assistant",
          content: "Second turn response: ".repeat(12),
          producedCommits: ["commit-10"],
        },
        {
          id: "t3",
          role: "user",
          content: "Third turn: ".repeat(8),
        },
        {
          id: "t4",
          role: "assistant",
          content: "Fourth turn response.",
        },
      ];

      let compactedCallbackCalled = false;
      let latestSurviving: readonly DialogueEntry[] = entries;

      const provider: CompactContextProvider = {
        getMetrics(sessionId) {
          return {
            zone1Bytes: 2048,
            zone2Bytes: 512,
            zone3Bytes: 1024,
            totalBytes: 3584,
            dialogueBudgetBytes: 4096,
            zone1Sha256: "a".repeat(64),
            cachedTokens: 1800,
            promptTokens: 2000,
            cacheHitRatio: 0.9,
            compactionCount: 0,
            persistedContextRef: db.listContextRefs(sessionId).at(-1),
          };
        },
        getDialogueEntries: () => latestSurviving,
        onCompacted(payload) {
          compactedCallbackCalled = true;
          latestSurviving = payload.survivingEntries;
        },
      };

      const { context } = createTestContext(db, {
        initialSessionId: "s-compact",
        compactContextProvider: provider,
      });

      db.createSession({
        id: "s-compact",
        vaultId: "vault-alpha",
        title: "Compaction test",
        runtimeKind: "builtin",
      });
      for (const entry of entries) {
        db.appendTurn({
          id: entry.id,
          sessionId: "s-compact",
          role: entry.role,
          contentPreview: entry.content,
          touchedPaths: entry.touchedPaths,
          producedCommits: entry.producedCommits,
        });
      }

      // Inspect metrics first.
      const inspectRes = await catalog.execute("/compact", context, "chat");
      expect(inspectRes.ok).toBe(true);
      if (!inspectRes.ok) {
        return;
      }
      const inspectPayload = inspectRes.result as CompactCommandResult;
      expect(inspectPayload.action).toBe("inspect");
      expect(inspectPayload.compacted).toBe(false);
      expect(inspectPayload.coldWriteWarning).toBeNull();
      expect(inspectPayload.metrics.cacheHitRatio).toBe(0.9);
      expect(inspectPayload.metrics.zone1Bytes).toBe(2048);

      // Execute explicit Option 3A compaction with a tight budget.
      const execRes = await catalog.execute(
        "/compact execute --budget 180",
        context,
        "chat",
      );
      expect(execRes.ok).toBe(true);
      if (!execRes.ok) {
        return;
      }
      const execPayload = execRes.result as CompactCommandResult;
      expect(execPayload.action).toBe("execute");
      expect(execPayload.compacted).toBe(true);
      expect(execPayload.truncatedCount).toBeGreaterThan(0);
      expect(execPayload.freedBytes).toBeGreaterThan(0);
      expect(execPayload.contextRef).toBeDefined();
      expect(execPayload.contextRef?.kind).toBe("head-truncation");
      expect(execPayload.persistedContextRef).toBeDefined();
      expect(execPayload.compactionLog).toBeDefined();
      expect(execPayload.coldWriteWarning).not.toBeNull();
      expect(execPayload.coldWriteWarning).toContain("cold");
      expect(compactedCallbackCalled).toBe(true);
      expect(latestSurviving.length).toBeLessThan(entries.length);
      expect(db.listContextRefs("s-compact")).toHaveLength(1);
      expect(db.listCompactionLogs("s-compact")).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  test("/goal lifecycle, evaluateGoalBudget, and formatGoalForZone2 enforce budget guardrails and Zone 2 projection", async () => {
    const db = await openHarnessDatabase({ filename: ":memory:" });
    try {
      const catalog = createDefaultCommandCatalog();
      const { context } = createTestContext(db, { initialSessionId: "s-goal" });
      db.createSession({
        id: "s-goal",
        vaultId: "vault-alpha",
        title: "Goal Session",
        runtimeKind: "builtin",
      });

      // 1. /goal set
      const setRes = await catalog.execute(
        `/goal set "Ship Command Catalog" --item "Write parser" --item "Write tests" --max-turns 2 --max-cost 0.10`,
        context,
        "chat",
      );
      expect(setRes.ok).toBe(true);
      if (!setRes.ok) {
        return;
      }
      const setPayload = setRes.result as GoalCommandResult;
      expect(setPayload.action).toBe("set");
      expect(setPayload.goal?.status).toBe("active");
      expect(setPayload.goal?.checklist).toHaveLength(2);
      expect(setPayload.budgetEvaluation?.allowed).toBe(true);
      expect(setPayload.zone2Projection).toContain(
        "goal_objective: Ship Command Catalog",
      );
      expect(setPayload.zone2Projection).toContain(
        "- [ ] (item-1) Write parser",
      );

      // 2. /goal check item-1 + increment 1 turn and $0.04 cost
      const check1 = await catalog.execute(
        "/goal check item-1 --add-turns 1 --add-cost 0.04",
        context,
        "chat",
      );
      expect(check1.ok).toBe(true);
      if (!check1.ok) {
        return;
      }
      const check1Payload = check1.result as GoalCommandResult;
      expect(check1Payload.goal?.checklist[0]?.done).toBe(true);
      expect(check1Payload.goal?.turnsUsed).toBe(1);
      expect(check1Payload.goal?.spentCostUsd).toBe(0.04);
      expect(check1Payload.budgetEvaluation?.allowed).toBe(true);
      expect(check1Payload.budgetEvaluation?.remainingTurns).toBe(1);
      expect(check1Payload.zone2Projection).toContain(
        "- [x] (item-1) Write parser",
      );

      // Pre-flight budget evaluation rejects exceeding maxTurns or maxCostUsd.
      const overTurns = evaluateGoalBudget(check1Payload.goal!, {
        additionalTurns: 2,
      });
      expect(overTurns.allowed).toBe(false);
      expect(overTurns.reasonCode).toBe("max_turns_reached");
      expect(overTurns.effectiveStatus).toBe("paused_budget");

      const overCost = evaluateGoalBudget(check1Payload.goal!, {
        additionalCostUsd: 0.08,
      });
      expect(overCost.allowed).toBe(false);
      expect(overCost.reasonCode).toBe("max_cost_reached");
      expect(overCost.effectiveStatus).toBe("paused_budget");

      // 3. Hitting turn cap transitions goal to paused_budget and clears Zone 2 projection.
      const hitCap = await catalog.execute(
        "/goal check --add-turns 1",
        context,
        "cli",
      );
      expect(hitCap.ok).toBe(true);
      if (!hitCap.ok) {
        return;
      }
      const hitCapPayload = hitCap.result as GoalCommandResult;
      expect(hitCapPayload.goal?.status).toBe("paused_budget");
      expect(hitCapPayload.zone2Projection).toBe("");
      expect(
        formatGoalForZone2(hitCapPayload.goal, { includeInactive: true }),
      ).toContain("goal_status: paused_budget");

      // Attempting to resume without raising maxTurns fails cleanly.
      const blockedResume = await catalog.execute(
        "/goal resume",
        context,
        "chat",
      );
      expect(blockedResume.ok).toBe(false);

      // Resuming with higher maxTurns restores active status and Zone 2 projection.
      const resumed = await catalog.execute(
        "/goal resume --max-turns 5",
        context,
        "chat",
      );
      expect(resumed.ok).toBe(true);
      if (!resumed.ok) {
        return;
      }
      const resumedPayload = resumed.result as GoalCommandResult;
      expect(resumedPayload.goal?.status).toBe("active");
      expect(resumedPayload.goal?.maxTurns).toBe(5);
      expect(resumedPayload.zone2Projection).toContain(
        "goal_budget_turns: 2/5",
      );

      // 4. Pause for approval & cancel clear active Zone 2 projection.
      const paused = await catalog.execute(
        `/goal pause "Need approval for schema edit"`,
        context,
        "palette",
      );
      expect(paused.ok).toBe(true);
      if (paused.ok) {
        const p = paused.result as GoalCommandResult;
        expect(p.goal?.status).toBe("paused_approval");
        expect(p.zone2Projection).toBe("");
      }

      const cancelled = await catalog.execute("/goal cancel", context, "cli");
      expect(cancelled.ok).toBe(true);
      if (cancelled.ok) {
        const c = cancelled.result as GoalCommandResult;
        expect(c.goal?.status).toBe("cancelled");
        expect(c.zone2Projection).toBe("");
      }

      // Cancelled goals cannot be resumed.
      const resumeCancelled = await catalog.execute(
        "/goal resume",
        context,
        "cli",
      );
      expect(resumeCancelled.ok).toBe(false);

      // Free-only maxCostUsd = 0 check.
      const freeGoal = db.upsertSessionGoal({
        sessionId: "s-goal",
        objective: "Free local check",
        maxCostUsd: 0,
        spentCostUsd: 0,
        status: "active",
      });
      expect(
        evaluateGoalBudget(freeGoal, { additionalCostUsd: 0 }).allowed,
      ).toBe(true);
      expect(
        evaluateGoalBudget(freeGoal, { additionalCostUsd: 0.001 }).allowed,
      ).toBe(false);
    } finally {
      db.close();
    }
  });

  test("rejects prototype-pollution keys (__proto__, constructor, prototype) across tokenizer, parser, structured validation, and registration", () => {
    const catalog = createDefaultCommandCatalog();

    // 1. Slash tokenizer & parser reject forbidden command names and flags.
    for (const badSlash of [
      "/__proto__",
      "/constructor",
      "/prototype",
      "/fork --constructor=polluted",
      "/fork --prototype polluted",
      "/fork --__proto__=polluted",
      "/fork --no-constructor",
      "/fork --no-prototype",
    ]) {
      const tok = tokenizeSlashCommand(badSlash);
      expect(tok.ok).toBe(false);
      const parsed = catalog.parse(badSlash, "chat");
      expect(parsed.ok).toBe(false);
    }

    // 2. Structured GUI/Palette args reject __proto__ (including JSON-parsed), constructor, and prototype.
    const jsonProtoArgs = JSON.parse(
      '{"__proto__":{"polluted":true}}',
    ) as Record<string, unknown>;
    for (const badArgs of [
      jsonProtoArgs,
      { constructor: "polluted" },
      { prototype: "polluted" },
      { title: "ok", constructor: "polluted" },
    ]) {
      const validated = catalog.validate({
        command: "fork",
        args: badArgs,
        surface: "palette",
      });
      expect(validated.ok).toBe(false);
      if (!validated.ok) {
        expect(
          validated.errors.some((err) => err.code === "VALIDATION_FAILED"),
        ).toBe(true);
      }
    }

    // 3. CommandCatalog.register rejects forbidden command, alias, subcommand, and field keys.
    const ext = createCommandCatalog();
    for (const forbidden of ["__proto__", "constructor", "prototype"]) {
      expect(() =>
        ext.register({
          name: forbidden,
          description: "Forbidden command name",
          category: "system",
          surfaces: ["cli"],
          mutatesDiskFiles: false,
          args: [],
          handler: () => "never",
        }),
      ).toThrow();

      expect(() =>
        ext.register({
          name: `safe-${forbidden}`,
          aliases: [forbidden],
          description: "Forbidden alias",
          category: "system",
          surfaces: ["cli"],
          mutatesDiskFiles: false,
          args: [],
          handler: () => "never",
        }),
      ).toThrow();

      expect(() =>
        ext.register({
          name: `safe-field-${forbidden}`,
          description: "Forbidden field name",
          category: "system",
          surfaces: ["cli"],
          mutatesDiskFiles: false,
          args: [
            {
              name: forbidden,
              type: "string",
              description: "Forbidden field",
            },
          ],
          handler: () => "never",
        }),
      ).toThrow();

      expect(() =>
        ext.register({
          name: `safe-flag-${forbidden}`,
          description: "Forbidden flag name",
          category: "system",
          surfaces: ["cli"],
          mutatesDiskFiles: false,
          args: [
            {
              name: "safeField",
              flag: forbidden,
              type: "string",
              description: "Forbidden flag",
            },
          ],
          handler: () => "never",
        }),
      ).toThrow();

      expect(() =>
        ext.register({
          name: `safe-flag-alias-${forbidden}`,
          description: "Forbidden flag alias",
          category: "system",
          surfaces: ["cli"],
          mutatesDiskFiles: false,
          args: [
            {
              name: "safeField",
              flag: "safe",
              aliases: [forbidden],
              type: "string",
              description: "Forbidden flag alias",
            },
          ],
          handler: () => "never",
        }),
      ).toThrow();
    }

    // Verify Object.prototype was not polluted.
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });
});
