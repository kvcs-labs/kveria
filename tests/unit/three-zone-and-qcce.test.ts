import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  attachThreeZoneCacheTelemetry,
  boundAndSpillZone3Observation,
  boundZone3ObservationSync,
  buildContextRef,
  buildOpenAiMessagesFromThreeZone,
  compactDialogueZone,
  compileThreeZoneContext,
  computeQuoteHash,
  createTurnObservationBudget,
  DEFAULT_OBSERVATION_SPILL_THRESHOLD_BYTES,
  extractAndStripThinkingBlocks,
  formatZone1aToolSchemas,
  MAX_CONTEXT_REF_BYTES,
  parseStructuredObservation,
  resolveHarnessStoragePaths,
  runQccePipeline,
  ThreeZoneInvariantError,
  validateZone1PeerInvariance,
  type DialogueEntry,
  type Zone1ToolSchemaDescriptor,
} from "@kveria/core";
import { createVaultBlobStore } from "@kveria/storage";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-three-zone-"));
  tempDirs.push(dir);
  return dir;
}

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

  test("bounds oversized observations at write time in pure memory and spills > 4 KiB payloads to VaultBlobStore", async () => {
    const oversizedUtf8 = `${"漢字テスト🚀".repeat(500)}END_MARKER`;
    expect(Buffer.byteLength(oversizedUtf8, "utf8")).toBeGreaterThan(
      DEFAULT_OBSERVATION_SPILL_THRESHOLD_BYTES,
    );

    // 1. Pure-memory mode (no VaultBlobStore): deterministic write-time bounding & immutable entry.
    const pureMem = boundZone3ObservationSync({
      id: "tool-pure-1",
      role: "tool",
      rawContent: oversizedUtf8,
      toolName: "read_note",
      callId: "call_mem_1",
      status: "ok",
      durationMs: 14,
    });
    expect(pureMem.spilled).toBe(false);
    expect(pureMem.truncated).toBe(true);
    expect(pureMem.writtenBytes).toBeLessThanOrEqual(
      DEFAULT_OBSERVATION_SPILL_THRESHOLD_BYTES,
    );
    expect(Object.isFrozen(pureMem.entry)).toBe(true);
    expect(pureMem.entry.truncated).toBe(true);
    expect(pureMem.entry.blobSha256).toBeUndefined();
    expect(pureMem.entry.preview?.includes("\uFFFD")).toBe(false);

    const parsedPure = parseStructuredObservation(pureMem.entry.content);
    expect(parsedPure).toBeDefined();
    expect(parsedPure?.role).toBe("tool");
    expect(parsedPure?.toolName).toBe("read_note");
    expect(parsedPure?.callId).toBe("call_mem_1");
    expect(parsedPure?.status).toBe("ok");
    expect(parsedPure?.durationMs).toBe(14);
    expect(parsedPure?.truncated).toBe(true);
    expect(parsedPure?.byteLength).toBe(
      Buffer.byteLength(oversizedUtf8, "utf8"),
    );
    expect(parsedPure?.digestSha256).toBe(pureMem.contentSha256);
    expect(parsedPure?.preview.includes("\uFFFD")).toBe(false);

    // 2. VaultBlobStore mode under $KVERIA_DATA_PATH/vaults/<vaultId>/blobs/: full payload spills & round-trips.
    const dataHome = makeTempDataDir();
    const paths = resolveHarnessStoragePaths("vault-alpha", {
      KVERIA_DATA_PATH: dataHome,
    });
    const blobStore = createVaultBlobStore({ blobsDir: paths.blobsDir });

    const spilled = await boundAndSpillZone3Observation({
      id: "tool-spilled-1",
      role: "tool",
      rawContent: oversizedUtf8,
      toolName: "search_vault",
      callId: "call_spill_1",
      status: "ok",
      durationMs: 22,
      blobStore,
    });

    expect(spilled.spilled).toBe(true);
    expect(spilled.truncated).toBe(true);
    expect(spilled.blobSha256).toBeDefined();
    expect(spilled.entry.blobSha256).toBe(spilled.blobSha256);
    expect(spilled.writtenBytes).toBeLessThanOrEqual(
      DEFAULT_OBSERVATION_SPILL_THRESHOLD_BYTES,
    );
    expect(Object.isFrozen(spilled.entry)).toBe(true);

    const parsedSpilled = parseStructuredObservation(spilled.entry.content);
    expect(parsedSpilled?.blobSha256).toBe(spilled.blobSha256);
    expect(parsedSpilled?.byteLength).toBe(
      Buffer.byteLength(oversizedUtf8, "utf8"),
    );

    const recovered = await blobStore.getText(spilled.blobSha256!);
    expect(recovered).toBe(oversizedUtf8);
  });

  test("enforces per-turn cumulative observation cap and strips thinking/reasoning from entries, blobs, and ContextRef", async () => {
    const dataHome = makeTempDataDir();
    const blobStore = createVaultBlobStore({
      blobsDir: join(dataHome, "blobs"),
    });
    const turnBudget = createTurnObservationBudget(2400);

    // First 1800-byte observation fits under 4096 and under 2400 turn cap.
    const first = await boundAndSpillZone3Observation({
      id: "t-obs-1",
      role: "tool",
      rawContent: {
        result: "alpha-".repeat(250),
        thinking: "SECRET_TOOL_THINKING_1",
        reasoning_content: "SECRET_REASONING_1",
      },
      toolName: "fetch_a",
      callId: "c1",
      status: "ok",
      remainingTurnBytes: turnBudget.remainingBytes,
      blobStore,
    });
    turnBudget.consume(first.writtenBytes);
    expect(first.truncated).toBe(false);
    expect(first.entry.content).not.toContain("SECRET_TOOL_THINKING_1");
    expect(first.entry.content).not.toContain("SECRET_REASONING_1");

    // Second 1800-byte observation exceeds remaining turn budget -> forced write-time spill & bound.
    const second = await boundAndSpillZone3Observation({
      id: "t-obs-2",
      role: "tool",
      rawContent: {
        result: "beta-".repeat(300),
        reasoning: "SECRET_REASONING_2",
      },
      toolName: "fetch_b",
      callId: "c2",
      status: "ok",
      remainingTurnBytes: turnBudget.remainingBytes,
      blobStore,
    });
    turnBudget.consume(second.writtenBytes);
    expect(second.truncated).toBe(true);
    expect(second.spilled).toBe(true);
    expect(second.writtenBytes).toBeLessThanOrEqual(900);

    const spilledBody = await blobStore.getText(second.blobSha256!);
    expect(spilledBody).not.toContain("SECRET_REASONING_2");

    // Dirty assistant entry with thinking fields and <think> tags must never enter ContextRef or Zone 3.
    const dirtyAssistant = {
      id: "a-dirty",
      role: "assistant" as const,
      content:
        "<think>HIDDEN_CHAIN_OF_THOUGHT</think>\nVisible grounded summary.",
      thinking: "TOP_SECRET_THINKING_PROP",
      reasoning_content: "TOP_SECRET_REASONING_CONTENT",
      reasoning: "TOP_SECRET_REASONING_PROP",
    } as DialogueEntry;

    const compiled = compileThreeZoneContext({
      frozenSystemRules: ["Immutable rule."],
      semiStaticFacts: [{ key: "vault", value: "alpha" }],
      dialogue: [
        { id: "u1", role: "user", content: "Run tools" },
        first.entry,
        second.entry,
        dirtyAssistant,
        { id: "u2", role: "user", content: "Next question" },
      ],
      dialogueBudgetBytes: 220,
    });

    expect(compiled.appliedCompactionTier).toBe(1);
    expect(compiled.contextRef).toBeDefined();
    expect(compiled.contextRef!.blobSha256s).toContain(second.blobSha256!);
    expect(compiled.contextRef!.toolNames).toContain("fetch_a");
    expect(compiled.contextRef!.toolNames).toContain("fetch_b");
    expect(compiled.contextRef!.refJson).not.toContain(
      "HIDDEN_CHAIN_OF_THOUGHT",
    );
    expect(compiled.contextRef!.refJson).not.toContain(
      "TOP_SECRET_THINKING_PROP",
    );
    expect(compiled.contextRef!.refJson).not.toContain(
      "TOP_SECRET_REASONING_CONTENT",
    );
    expect(compiled.contextRef!.refJson).not.toContain(
      "TOP_SECRET_REASONING_PROP",
    );
    expect(compiled.zone3AppendOnlyDialogue.at(-1)?.content).toBe(
      "Next question",
    );
  });

  test("enforces deterministic <= 12 KiB ContextRef ceiling and preserves single-cold-write prefix post-compaction", () => {
    const hugeHeadEntries: DialogueEntry[] = [];
    for (let i = 0; i < 300; i += 1) {
      const hex = i.toString(16).padStart(64, "a");
      hugeHeadEntries.push({
        id: `entry-${i}`,
        role: i % 3 === 0 ? "user" : i % 3 === 1 ? "tool" : "assistant",
        toolName: `tool_identifier_${i}`,
        blobSha256: hex,
        touchedPaths: [`notes/section-${i}/document-${i}.md`],
        producedCommits: [`commit-${i}`],
        content: `Payload ${i}: ${"detail ".repeat(40)}`,
      });
    }

    const refA = buildContextRef({
      truncatedHeadEntries: hugeHeadEntries,
      sessionId: "sess-deterministic",
      zone1Sha256: "b".repeat(64),
    });
    const refB = buildContextRef({
      truncatedHeadEntries: hugeHeadEntries,
      sessionId: "sess-deterministic",
      zone1Sha256: "b".repeat(64),
    });

    expect(refA.refJson).toBe(refB.refJson);
    expect(refA.byteLength).toBe(Buffer.byteLength(refA.refJson, "utf8"));
    expect(refA.byteLength).toBeLessThanOrEqual(MAX_CONTEXT_REF_BYTES);
    expect(refA.span.truncatedCount).toBe(300);
    expect(refA.blobSha256s.length).toBeGreaterThan(0);

    // Single-cold-write + pure tail-append post-compaction prefix preservation.
    const rules = ["You are Kveria.", "Cite verified evidence only."];
    const turns: DialogueEntry[] = [
      { id: "u1", role: "user", content: "Turn 1 prompt with extra text" },
      { id: "a1", role: "assistant", content: "Turn 1 answer with extra text" },
      { id: "u2", role: "user", content: "Turn 2 prompt" },
      { id: "a2", role: "assistant", content: "Turn 2 answer" },
      { id: "u3", role: "user", content: "Turn 3 prompt" },
    ];

    const turn3Compiled = compileThreeZoneContext({
      frozenSystemRules: rules,
      semiStaticFacts: [{ key: "rev", value: "3" }],
      dialogue: turns,
      dialogueBudgetBytes: 120,
      sessionId: "sess-cold-write",
    });
    expect(turn3Compiled.appliedCompactionTier).toBe(1);
    expect(turn3Compiled.contextRef).toBeDefined();
    const msgsTurn3 = buildOpenAiMessagesFromThreeZone(turn3Compiled);

    // Turn 4 resumes pure tail-append from surviving entries + priorContextRef.
    const turn4Dialogue: DialogueEntry[] = [
      ...turn3Compiled.zone3AppendOnlyDialogue,
      { id: "a3", role: "assistant", content: "Turn 3 answer" },
      { id: "u4", role: "user", content: "Turn 4 follow-up" },
    ];
    const turn4Compiled = compileThreeZoneContext({
      frozenSystemRules: rules,
      semiStaticFacts: [{ key: "rev", value: "4" }],
      dialogue: turn4Dialogue,
      dialogueBudgetBytes: 512,
      sessionId: "sess-cold-write",
      priorContextRef: turn3Compiled.contextRef,
    });
    expect(turn4Compiled.appliedCompactionTier).toBe(0);
    expect(turn4Compiled.contextRef?.refJson).toBe(
      turn3Compiled.contextRef?.refJson,
    );
    const msgsTurn4 = buildOpenAiMessagesFromThreeZone(turn4Compiled);

    // Prefix [system, contextRef, ...survivingHistoryBeforeTrailingUser] must be 100% byte-identical.
    const sharedPrefixLen = msgsTurn3.length - 1;
    expect(sharedPrefixLen).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(msgsTurn4.slice(0, sharedPrefixLen))).toBe(
      JSON.stringify(msgsTurn3.slice(0, sharedPrefixLen)),
    );
  });

  test("strips <think>/<thinking> blocks in O(N) linear time on adversarial unclosed inputs", () => {
    const adversarial = "<think>a".repeat(1250);
    expect(adversarial.length).toBe(10_000);

    const startMs = performance.now();
    const unclosedResult = extractAndStripThinkingBlocks(adversarial);
    const elapsedMs = performance.now() - startMs;

    expect(elapsedMs).toBeLessThan(20);
    expect(unclosedResult.cleanText).toBe(adversarial);
    expect(unclosedResult.thinkingText).toBe("");

    // Case-insensitive <THINK> and <Thinking> paired blocks still strip cleanly alongside an unclosed trailing <think>.
    const mixed =
      "head <THINK>secret one</THINK> middle <Thinking>secret two</thinking> tail <think>unclosed";
    const mixedResult = extractAndStripThinkingBlocks(mixed);
    expect(mixedResult.thinkingText).toBe("secret one\n\nsecret two");
    expect(mixedResult.cleanText).toBe("head  middle  tail <think>unclosed");
  });

  test("splits Zone 1 into deterministic Zone 1a (protocol + tool schemas) and Zone 1b (versioned policy) with peer invariance on both", () => {
    const protocolRules = [
      "You are Kveria.",
      "Ground all answers in verified Vault citations.",
    ];
    const toolA: Zone1ToolSchemaDescriptor = {
      name: "search_vault",
      description: "Search Vault chunks via QCCE",
      parametersSchema: {
        type: "object",
        properties: {
          query: { type: "string" },
          topK: { type: "integer" },
        },
        required: ["query"],
      },
    };
    const toolB: Zone1ToolSchemaDescriptor = {
      name: "read_note",
      description: "Read a Vault note span",
      parametersSchema: {
        type: "object",
        required: ["docId"],
        properties: {
          docId: { type: "string" },
          role: { type: "string" },
        },
      },
    };
    const toolAReorderedKeys: Zone1ToolSchemaDescriptor = {
      name: "search_vault",
      description: "Search Vault chunks via QCCE",
      parametersSchema: {
        required: ["query"],
        properties: {
          topK: { type: "integer" },
          query: { type: "string" },
        },
        type: "object",
      },
    };

    const compiledV1 = compileThreeZoneContext({
      zone1aProtocolRules: protocolRules,
      zone1aToolSchemas: [toolA, toolB],
      zone1bPolicyRules: ["Prefer concise bullet summaries."],
      semiStaticFacts: [{ key: "vault", value: "alpha" }],
      dialogue: [{ id: "u1", role: "user", content: "Summarize ADR-0011" }],
      dialogueBudgetBytes: 1024,
      agentContext: { agentId: "worker-1", role: "worker-core" },
    });

    const compiledV2Peer = compileThreeZoneContext({
      zone1aProtocolRules: protocolRules,
      zone1aToolSchemas: [toolB, toolAReorderedKeys],
      zone1bPolicyRules: [
        "Prefer concise bullet summaries.",
        "Always include commit sequence numbers.",
      ],
      zone1bRevisionSha256: "a".repeat(64),
      semiStaticFacts: [{ key: "vault", value: "alpha" }],
      dialogue: [{ id: "u1", role: "user", content: "Summarize ADR-0011" }],
      dialogueBudgetBytes: 1024,
      agentContext: { agentId: "reviewer-9", role: "reviewer" },
    });

    // Zone 1a bytes & digest stay 100% identical across Zone 1b policy updates and tool key/array orderings.
    expect(compiledV1.zone1aProtocolPrefix).toBe(
      compiledV2Peer.zone1aProtocolPrefix,
    );
    expect(compiledV1.zone1aSha256).toBe(compiledV2Peer.zone1aSha256);
    expect(compiledV1.zone1aByteLength).toBe(compiledV2Peer.zone1aByteLength);
    expect(formatZone1aToolSchemas([toolA, toolB])).toBe(
      formatZone1aToolSchemas([toolB, toolAReorderedKeys]),
    );

    // Zone 1b changes independently while Zone 1 system prefix starts with exact Zone 1a bytes.
    expect(compiledV1.zone1bSha256).not.toBe(compiledV2Peer.zone1bSha256);
    expect(compiledV1.zone1Sha256).not.toBe(compiledV2Peer.zone1Sha256);
    expect(compiledV2Peer.zone1bRevisionSha256).toBe("a".repeat(64));
    expect(
      compiledV1.zone1FrozenSystemPrefix.startsWith(
        compiledV1.zone1aProtocolPrefix,
      ),
    ).toBe(true);
    expect(
      compiledV2Peer.zone1FrozenSystemPrefix.startsWith(
        compiledV2Peer.zone1aProtocolPrefix,
      ),
    ).toBe(true);

    // Peer invariance is enforced on BOTH Zone 1a and Zone 1b (and tool schema leaks).
    expect(() =>
      validateZone1PeerInvariance(
        protocolRules,
        { agentId: "worker-1", role: "worker-core" },
        ["role: worker-core"],
      ),
    ).toThrow(ThreeZoneInvariantError);

    expect(() =>
      compileThreeZoneContext({
        zone1aProtocolRules: protocolRules,
        zone1bPolicyRules: ["Pinned at 2026-12-14T12:00:00Z"],
        semiStaticFacts: [],
        dialogue: [],
        dialogueBudgetBytes: 512,
      }),
    ).toThrow(ThreeZoneInvariantError);

    expect(() =>
      compileThreeZoneContext({
        zone1aProtocolRules: protocolRules,
        zone1aToolSchemas: [
          {
            name: "leaky_tool",
            description: "Runs for {{agentId}}",
            parametersSchema: { type: "object" },
          },
        ],
        zone1bPolicyRules: ["Clean policy"],
        semiStaticFacts: [],
        dialogue: [],
        dialogueBudgetBytes: 512,
      }),
    ).toThrow(ThreeZoneInvariantError);
  });
});
