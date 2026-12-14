import { describe, expect, test } from "bun:test";
import {
  attachThreeZoneCacheTelemetry,
  buildOpenAiMessagesFromThreeZone,
  compactDialogueZone,
  compileThreeZoneContext,
  computeQuoteHash,
  runQccePipeline,
  ThreeZoneInvariantError,
  validateZone1PeerInvariance,
  type DialogueEntry,
} from "@kveria/core";

describe("Three-Zone Context Compiler & QCCE Retrieval", () => {
  test("keeps Zone 1 SHA-256 byte-identical across turns and compacts Zone 3 via whole-span head truncation", () => {
    const rules = ["You are Kveria.", "Never invent ungrounded citations."];
    const m1: DialogueEntry = {
      id: "m1",
      role: "user",
      content: "Summarize architecture",
    };
    const m2: DialogueEntry = {
      id: "m2",
      role: "tool",
      content: "x".repeat(300),
    };
    const m3: DialogueEntry = {
      id: "m3",
      role: "assistant",
      content: "Summary grounded.",
    };

    const turn1 = compileThreeZoneContext({
      frozenSystemRules: rules,
      semiStaticFacts: [{ key: "vault", value: "quickstart" }],
      dialogue: [m1, m2],
      dialogueBudgetBytes: 120,
    });

    const turn2 = compileThreeZoneContext({
      frozenSystemRules: rules,
      semiStaticFacts: [
        { key: "vault", value: "quickstart" },
        { key: "horizon", value: "42" },
      ],
      dialogue: [m1, m2, m3],
      dialogueBudgetBytes: 120,
    });

    expect(turn1.zone1Sha256).toBe(turn2.zone1Sha256);
    expect(turn1.appliedCompactionTier).toBeGreaterThanOrEqual(1);
    expect(turn1.compactionStrategy).toBe("head-truncation");
    expect(turn2.compactionStrategy).toBe("head-truncation");
    expect(turn2.totalZone3Bytes).toBeLessThanOrEqual(120);
    expect(turn2.zone3AppendOnlyDialogue).toEqual([m3]);
    expect(turn2.truncatedHeadCount).toBe(2);
  });

  test("serializes Option 1A (ephemeral trailing Zone 2) so historical prefix stays 100% byte-identical across turns", () => {
    const rules = [
      "You are Kveria.",
      "Preserve deterministic citations across turns.",
    ];
    const u1: DialogueEntry = {
      id: "u1",
      role: "user",
      content: "What is Wheel-TS?",
    };
    const a1: DialogueEntry = {
      id: "a1",
      role: "assistant",
      content: "Wheel-TS partitions prompts into three prefix-cached zones.",
    };
    const u2: DialogueEntry = {
      id: "u2",
      role: "user",
      content: "Where does Zone 2 go?",
    };
    const a2: DialogueEntry = {
      id: "a2",
      role: "assistant",
      content: "Zone 2 is appended inside the trailing user message.",
    };
    const u3: DialogueEntry = {
      id: "u3",
      role: "user",
      content: "Does history stay cached?",
    };

    const compiledTurn2 = compileThreeZoneContext({
      frozenSystemRules: rules,
      semiStaticFacts: [
        { key: "turn", value: "2" },
        { key: "cursor_note", value: "adr-0011.md" },
      ],
      dialogue: [u1, a1, u2],
      dialogueBudgetBytes: 4096,
    });
    const messagesTurn2 = buildOpenAiMessagesFromThreeZone(compiledTurn2);

    const compiledTurn3 = compileThreeZoneContext({
      frozenSystemRules: rules,
      semiStaticFacts: [
        { key: "turn", value: "3" },
        { key: "cursor_note", value: "wheel-ts.md" },
        { key: "extra_fact", value: "mutated-every-turn" },
      ],
      dialogue: [u1, a1, u2, a2, u3],
      dialogueBudgetBytes: 4096,
    });
    const messagesTurn3 = buildOpenAiMessagesFromThreeZone(compiledTurn3);

    // Strictly one system message (Zone 1 only), never a second system message for Zone 2.
    expect(messagesTurn2.filter((m) => m.role === "system")).toHaveLength(1);
    expect(messagesTurn3.filter((m) => m.role === "system")).toHaveLength(1);

    // Zone 2 must appear ONLY in the trailing user message.
    const trailing2 = messagesTurn2.at(-1)!;
    const trailing3 = messagesTurn3.at(-1)!;
    expect(trailing2.role).toBe("user");
    expect(trailing2.content).toContain("Where does Zone 2 go?");
    expect(trailing2.content).toContain("cursor_note: adr-0011.md");
    expect(trailing3.role).toBe("user");
    expect(trailing3.content).toContain("Does history stay cached?");
    expect(trailing3.content).toContain("cursor_note: wheel-ts.md");

    // Prefix up to end of turn 1 (`[system, u1, a1]`) must be 100% byte-identical.
    const prefixTurn2Bytes = Buffer.from(
      JSON.stringify(messagesTurn2.slice(0, 3)),
      "utf8",
    );
    const prefixTurn3Bytes = Buffer.from(
      JSON.stringify(messagesTurn3.slice(0, 3)),
      "utf8",
    );
    expect(prefixTurn3Bytes.equals(prefixTurn2Bytes)).toBe(true);
    expect(
      messagesTurn3
        .slice(0, -1)
        .some((m) => (m.content ?? "").includes("adr-0011.md")),
    ).toBe(false);
  });

  test("enforces peer-invariant Zone 1 and moves per-agent identity into trailing user message", () => {
    const sharedRules = [
      "You are a grounded research assistant.",
      "Respect user role boundaries and cite evidence.",
    ];

    const peerA = compileThreeZoneContext({
      frozenSystemRules: sharedRules,
      semiStaticFacts: [{ key: "vault", value: "main" }],
      dialogue: [{ id: "u1", role: "user", content: "Inspect diff" }],
      dialogueBudgetBytes: 2048,
      agentContext: {
        agentId: "worker-alpha",
        role: "worker-core",
        sessionId: "sess-101",
        worktree: ".worktrees/kvr-0033",
      },
    });
    const peerB = compileThreeZoneContext({
      frozenSystemRules: sharedRules,
      semiStaticFacts: [{ key: "vault", value: "main" }],
      dialogue: [{ id: "u1", role: "user", content: "Inspect diff" }],
      dialogueBudgetBytes: 2048,
      agentContext: {
        agentId: "reviewer-beta",
        role: "reviewer",
        sessionId: "sess-202",
        worktree: ".worktrees/review-01",
      },
    });

    expect(peerA.zone1Sha256).toBe(peerB.zone1Sha256);
    expect(peerA.zone1FrozenSystemPrefix).toBe(peerB.zone1FrozenSystemPrefix);

    const msgsA = buildOpenAiMessagesFromThreeZone(peerA);
    const msgsB = buildOpenAiMessagesFromThreeZone(peerB);
    expect(msgsA[0]).toEqual(msgsB[0]);
    expect(msgsA[0]!.role).toBe("system");
    expect(msgsA.at(-1)!.content).toContain("agent_id: worker-alpha");
    expect(msgsA.at(-1)!.content).toContain("role: worker-core");
    expect(msgsB.at(-1)!.content).toContain("agent_id: reviewer-beta");
    expect(msgsB.at(-1)!.content).toContain("role: reviewer");

    const invalidCases: Array<{
      rules: string[];
      agentContext?: { agentId?: string; role?: string };
    }> = [
      { rules: ["agent_id: worker-alpha"] },
      { rules: ["role: reviewer"] },
      { rules: ["sessionId: sess-99"] },
      { rules: ["worktree: /tmp/wt-1"] },
      { rules: ["Now: 2026-12-14T10:15:13Z"] },
      { rules: ["Template {{agentId}} is invalid"] },
      {
        rules: ["Running as worker-alpha today"],
        agentContext: { agentId: "worker-alpha", role: "worker-core" },
      },
    ];

    for (const testCase of invalidCases) {
      expect(() =>
        validateZone1PeerInvariance(testCase.rules, testCase.agentContext),
      ).toThrow(ThreeZoneInvariantError);
      expect(() =>
        compileThreeZoneContext({
          frozenSystemRules: testCase.rules,
          semiStaticFacts: [],
          dialogue: [],
          dialogueBudgetBytes: 512,
          agentContext: testCase.agentContext,
        }),
      ).toThrow(ThreeZoneInvariantError);
    }
  });

  test("performs zero mid-history rewrites during compaction and drops only whole head spans", () => {
    const entries: DialogueEntry[] = [
      { id: "u1", role: "user", content: "Read alpha note" },
      { id: "t1", role: "tool", content: `alpha:${"a".repeat(140)}` },
      { id: "a1", role: "assistant", content: "Alpha summarized." },
      { id: "u2", role: "user", content: "Read beta note" },
      { id: "t2", role: "tool", content: `beta:${"b".repeat(140)}` },
      { id: "a2", role: "assistant", content: "Beta summarized." },
      { id: "u3", role: "user", content: "Final question" },
    ];

    // Budget fits [u2, t2, a2, u3] or [a2, u3], forcing head drop without mutating surviving entries.
    const compacted = compactDialogueZone(entries, 240);
    expect(compacted.compactionStrategy).toBe("head-truncation");
    expect(compacted.truncatedCount).toBeGreaterThan(0);
    expect(compacted.totalBytes).toBeLessThanOrEqual(240);

    // Every surviving entry must match the original entry byte-for-byte (no pruned placeholders or folded summaries).
    for (const kept of compacted.entries) {
      const original = entries.find((item) => item.id === kept.id);
      expect(original).toBeDefined();
      expect(kept.content).toBe(original!.content);
      expect(kept.content).not.toContain("[pruned tool output]");
      expect(kept.content).not.toContain("Tier-2 Folded Turns");
      expect(kept.content).not.toContain("Tier-3 Handoff");
    }

    // Surviving entries must form a contiguous suffix of the original dialogue.
    expect(compacted.entries).toEqual(entries.slice(compacted.truncatedCount));
  });

  test("attaches measured cached_tokens telemetry onto CompiledThreeZoneContext cleanly", () => {
    const compiled = compileThreeZoneContext({
      frozenSystemRules: ["Immutable protocol rule."],
      semiStaticFacts: [{ key: "mode", value: "strict" }],
      dialogue: [
        { id: "u1", role: "user", content: "Explain cache telemetry" },
      ],
      dialogueBudgetBytes: 1024,
    });
    expect(compiled.cachedTokens).toBeUndefined();
    expect(compiled.cacheReadRatio).toBeUndefined();

    const updated = attachThreeZoneCacheTelemetry(compiled, {
      promptTokens: 200,
      cachedTokens: 150,
      cacheWriteTokens: 25,
    });
    expect(updated.zone1Sha256).toBe(compiled.zone1Sha256);
    expect(updated.cachedTokens).toBe(150);
    expect(updated.cacheWriteTokens).toBe(25);
    expect(updated.cacheReadRatio).toBe(0.75);
  });

  test("enforces KVCS K-5 grounding and K-7 horizon cutoff explicitly", () => {
    const excerpt1 =
      "Doyle TMS tracks dependency justifications across commits.";
    const excerpt2 = "Neighbor node explaining QCCE 5-stage recall.";
    const futureExcerpt = "Post-horizon record must never appear.";

    const result = runQccePipeline({
      query: "Doyle TMS commits",
      maxCommitSeq: 10,
      topK: 2,
      maxContextBytes: 1024,
      corpus: [
        {
          id: "c1",
          sourceId: "src-arch",
          commitSeq: 5,
          startOffset: 0,
          endOffset: excerpt1.length,
          quoteHash: computeQuoteHash(excerpt1),
          excerpt: excerpt1,
          tags: ["doyle", "tms"],
          neighborIds: ["c2", "c-future"],
        },
        {
          id: "c2",
          sourceId: "src-arch",
          commitSeq: 8,
          startOffset: 10,
          endOffset: 10 + excerpt2.length,
          quoteHash: computeQuoteHash(excerpt2),
          excerpt: excerpt2,
          tags: ["qcce"],
        },
        {
          id: "c-future",
          sourceId: "src-arch",
          commitSeq: 15,
          startOffset: 0,
          endOffset: futureExcerpt.length,
          quoteHash: computeQuoteHash(futureExcerpt),
          excerpt: futureExcerpt,
          tags: ["doyle"],
        },
        {
          id: "c-bad",
          sourceId: "",
          commitSeq: 2,
          startOffset: 0,
          endOffset: 0,
          quoteHash: "",
          excerpt: "Ungrounded item",
          tags: ["doyle"],
        },
      ],
    });

    expect(result.cards.map((card) => card.id)).toEqual(["c1", "c2"]);
    expect(result.rejectedUngroundedCount).toBe(1);
    expect(result.rejectedOutOfHorizonCount).toBe(1);
  });
});
