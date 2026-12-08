import { createHash } from "node:crypto";

/** Semi-static metadata line inserted into Zone 2 without invalidating Zone 1. */
export interface SnapshotFact {
  readonly key: string;
  readonly value: string;
}

/** Single dialogue or tool-result message inside Zone 3. */
export interface DialogueEntry {
  readonly id: string;
  readonly role: "user" | "assistant" | "tool";
  readonly content: string;
  readonly important?: boolean;
}

/** Input structure accepted by the Wheel-TS Three-Zone context compiler. */
export interface ThreeZoneCompileInput {
  readonly frozenSystemRules: readonly string[];
  readonly semiStaticFacts: readonly SnapshotFact[];
  readonly dialogue: readonly DialogueEntry[];
  readonly dialogueBudgetBytes: number;
}

/** Compiled Three-Zone context output with deterministic Zone 1 prefix digest. */
export interface CompiledThreeZoneContext {
  readonly zone1FrozenSystemPrefix: string;
  readonly zone1Sha256: string;
  readonly zone1ByteLength: number;
  readonly zone2SemiStaticSnapshot: string;
  readonly zone3AppendOnlyDialogue: readonly DialogueEntry[];
  readonly appliedCompactionTier: 0 | 1 | 2 | 3;
  readonly totalZone3Bytes: number;
}

const COMPACTED_TOOL_PLACEHOLDER = "[pruned tool output]";

function byteLen(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

function measureEntries(entries: readonly DialogueEntry[]): number {
  let total = 0;
  for (const entry of entries) {
    total += byteLen(entry.role) + byteLen(entry.content) + 4;
  }
  return total;
}

function truncateToUtf8Bytes(input: string, maxBytes: number): string {
  if (maxBytes <= 0) {
    return "";
  }
  const raw = Buffer.from(input, "utf8");
  if (raw.byteLength <= maxBytes) {
    return input;
  }
  return raw.subarray(0, maxBytes).toString("utf8");
}

/**
 * Compacts Zone 3 dialogue turns deterministically across Wheel-TS Tiers 1–3
 * until the payload fits within `budgetBytes`.
 * - Tier 1: Prune verbose non-important tool outputs.
 * - Tier 2: Fold older dialogue turns into compact summary lines, keeping tail turns.
 * - Tier 3: Emit a structured single-card handoff summary bounded by `budgetBytes`.
 *
 * Time Complexity: O(N), where N is total characters across `entries`.
 * Space Complexity: O(N) for compacted output entries.
 *
 * @param entries Ordered dialogue turns.
 * @param budgetBytes Maximum UTF-8 byte budget allocated to Zone 3.
 * @returns Compacted entries alongside the highest compaction tier triggered (`0`–`3`).
 */
export function compactDialogueZone(
  entries: readonly DialogueEntry[],
  budgetBytes: number,
): {
  readonly entries: readonly DialogueEntry[];
  readonly tier: 0 | 1 | 2 | 3;
  readonly totalBytes: number;
} {
  const safeBudget = Math.max(64, budgetBytes);
  const initialBytes = measureEntries(entries);
  if (initialBytes <= safeBudget) {
    return { entries: [...entries], tier: 0, totalBytes: initialBytes };
  }

  // Tier 1: Prune oversized tool payloads first while retaining role markers.
  const tier1 = entries.map((entry) => {
    if (
      entry.role === "tool" &&
      !entry.important &&
      byteLen(entry.content) > 64
    ) {
      return { ...entry, content: COMPACTED_TOOL_PLACEHOLDER };
    }
    return entry;
  });
  const tier1Bytes = measureEntries(tier1);
  if (tier1Bytes <= safeBudget) {
    return { entries: tier1, tier: 1, totalBytes: tier1Bytes };
  }

  // Tier 2: Fold earlier turns into one summary record and keep the last 2 turns.
  const splitIndex = Math.max(0, tier1.length - 2);
  const head = tier1.slice(0, splitIndex);
  const tail = tier1.slice(splitIndex);
  const foldedSummary: DialogueEntry = {
    id: "tier2-folded-summary",
    role: "assistant",
    content: `[Tier-2 Folded Turns: ${head.length} earlier messages compressed]`,
  };
  const tier2 = head.length > 0 ? [foldedSummary, ...tail] : tail;
  const tier2Bytes = measureEntries(tier2);
  if (tier2Bytes <= safeBudget) {
    return { entries: tier2, tier: 2, totalBytes: tier2Bytes };
  }

  // Tier 3: Emit a bounded single handoff digest respecting exact byte budget.
  const latest = tier1.at(-1);
  const rawDigest = `[Tier-3 Handoff] turns=${entries.length}; latest=${latest?.id ?? "none"}`;
  const boundedDigest = truncateToUtf8Bytes(
    rawDigest,
    Math.max(16, safeBudget - 16),
  );
  const tier3: readonly DialogueEntry[] = [
    {
      id: "tier3-handoff",
      role: "assistant",
      content: boundedDigest,
    },
  ];
  return {
    entries: tier3,
    tier: 3,
    totalBytes: measureEntries(tier3),
  };
}

/**
 * Compiles prompt state into Wheel-TS Three Zones for KV prefix cache reuse.
 * Zone 1 (`zone1FrozenSystemPrefix`) and its `zone1Sha256` remain byte-identical
 * whenever `frozenSystemRules` do not change, regardless of Zone 2 or Zone 3 edits.
 *
 * Time Complexity: O(R + F + N), linear in rules, facts, and dialogue size.
 * Space Complexity: O(R + F + N).
 *
 * @param input Three-Zone compilation inputs and Zone 3 budget.
 * @returns Deterministic Three-Zone prompt assembly.
 */
export function compileThreeZoneContext(
  input: ThreeZoneCompileInput,
): CompiledThreeZoneContext {
  const zone1FrozenSystemPrefix = input.frozenSystemRules.join("\n");
  const zone1Sha256 = createHash("sha256")
    .update(zone1FrozenSystemPrefix, "utf8")
    .digest("hex");
  const zone1ByteLength = byteLen(zone1FrozenSystemPrefix);

  const sortedFacts = [...input.semiStaticFacts].sort((a, b) =>
    a.key.localeCompare(b.key),
  );
  const zone2SemiStaticSnapshot = sortedFacts
    .map((fact) => `${fact.key}: ${fact.value}`)
    .join("\n");

  const compacted = compactDialogueZone(
    input.dialogue,
    input.dialogueBudgetBytes,
  );

  return {
    zone1FrozenSystemPrefix,
    zone1Sha256,
    zone1ByteLength,
    zone2SemiStaticSnapshot,
    zone3AppendOnlyDialogue: compacted.entries,
    appliedCompactionTier: compacted.tier,
    totalZone3Bytes: compacted.totalBytes,
  };
}
