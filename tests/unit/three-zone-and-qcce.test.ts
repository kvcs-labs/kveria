import { describe, expect, test } from "bun:test";
import {
  compileThreeZoneContext,
  computeQuoteHash,
  runQccePipeline,
} from "@kveria/core";

describe("Three-Zone Context Compiler & QCCE Retrieval", () => {
  test("keeps Zone 1 SHA-256 byte-identical across turns and compacts Zone 3", () => {
    const rules = ["You are Kveria.", "Never invent ungrounded citations."];
    const turn1 = compileThreeZoneContext({
      frozenSystemRules: rules,
      semiStaticFacts: [{ key: "vault", value: "quickstart" }],
      dialogue: [
        { id: "m1", role: "user", content: "Summarize architecture" },
        { id: "m2", role: "tool", content: "x".repeat(300) },
      ],
      dialogueBudgetBytes: 120,
    });

    const turn2 = compileThreeZoneContext({
      frozenSystemRules: rules,
      semiStaticFacts: [
        { key: "vault", value: "quickstart" },
        { key: "horizon", value: "42" },
      ],
      dialogue: [
        { id: "m1", role: "user", content: "Summarize architecture" },
        { id: "m2", role: "tool", content: "x".repeat(300) },
        { id: "m3", role: "assistant", content: "Summary grounded." },
      ],
      dialogueBudgetBytes: 120,
    });

    expect(turn1.zone1Sha256).toBe(turn2.zone1Sha256);
    expect(turn1.appliedCompactionTier).toBeGreaterThanOrEqual(1);
    expect(turn2.totalZone3Bytes).toBeLessThanOrEqual(120);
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
