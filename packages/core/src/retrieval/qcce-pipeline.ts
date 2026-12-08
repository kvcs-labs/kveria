import { createHash } from "node:crypto";

/** Candidate evidence record stored inside the QCCE index. */
export interface QcceCandidateRecord {
  readonly id: string;
  readonly sourceId: string;
  readonly commitSeq: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly quoteHash: string;
  readonly excerpt: string;
  readonly tags: readonly string[];
  readonly neighborIds?: readonly string[];
}

/** Grounded evidence card emitted by the 5-stage QCCE pipeline. */
export interface EvidenceCard {
  readonly id: string;
  readonly sourceId: string;
  readonly commitSeq: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly quoteHash: string;
  readonly excerpt: string;
  readonly score: number;
  readonly viaNeighborExpansion: boolean;
}

/** Execution parameters for `runQccePipeline`. */
export interface QcceQueryInput {
  readonly query: string;
  readonly maxCommitSeq: number;
  readonly topK: number;
  readonly maxContextBytes: number;
  readonly corpus: readonly QcceCandidateRecord[];
}

/** Output structure including packed evidence cards and explicit rejection counters (K-5 / K-7). */
export interface QccePipelineResult {
  readonly anchors: readonly string[];
  readonly cards: readonly EvidenceCard[];
  readonly rejectedUngroundedCount: number;
  readonly rejectedOutOfHorizonCount: number;
  readonly totalPackedBytes: number;
}

/**
 * Computes a deterministic SHA-256 quote hash for KVCS evidence spans.
 *
 * @param text Excerpt text covered by `[startOffset, endOffset)`.
 * @returns Lowercase hexadecimal SHA-256 digest.
 */
export function computeQuoteHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function isGroundedRecord(record: QcceCandidateRecord): boolean {
  return (
    record.sourceId.trim().length > 0 &&
    Number.isInteger(record.startOffset) &&
    Number.isInteger(record.endOffset) &&
    record.startOffset >= 0 &&
    record.endOffset > record.startOffset &&
    record.quoteHash.trim().toLowerCase() === computeQuoteHash(record.excerpt)
  );
}

/** Stage 1: Extract normalized query anchor terms. */
function extractAnchors(query: string): string[] {
  const seen = new Set<string>();
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9_-]+/g)
    .filter((token) => token.length >= 2);
  for (const token of tokens) {
    seen.add(token);
  }
  return [...seen];
}

function scoreCandidate(
  record: QcceCandidateRecord,
  anchors: readonly string[],
): number {
  if (anchors.length === 0) {
    return 1;
  }
  const haystack = `${record.excerpt} ${record.tags.join(" ")}`.toLowerCase();
  let hits = 0;
  for (const anchor of anchors) {
    if (haystack.includes(anchor)) {
      hits += 1;
    }
  }
  return hits;
}

/**
 * Executes the 5-stage QCCE (Query-Conditioned Context Extraction) pipeline while
 * strictly enforcing KVCS K-5 (evidence span + hash grounding) and K-7 (horizon cutoff).
 *
 * Stages:
 * 1. `extractAnchors`: Tokenize normalized query anchors.
 * 2. `recallCandidates`: Filter corpus for valid grounding & horizon bounds, rejecting explicitly.
 * 3. `rerankAndPrune`: Score and rank top-K candidates.
 * 4. `expandOneHopNeighbors`: Pull safe in-horizon 1-hop supporting neighbors.
 * 5. `packEvidenceCards`: Pack cards within `maxContextBytes`.
 *
 * Time Complexity: O(C log C + E), where C is corpus size and E is expanded neighbor edges.
 * Space Complexity: O(C) for lookup maps and ranked candidates.
 *
 * @param input Query, horizon boundary, budget, and candidate corpus.
 * @returns Packed evidence cards alongside explicit ungrounded and out-of-horizon rejection counts.
 */
export function runQccePipeline(input: QcceQueryInput): QccePipelineResult {
  const anchors = extractAnchors(input.query);
  const safeTopK = Math.max(1, input.topK);
  const safeMaxBytes = Math.max(64, input.maxContextBytes);

  let rejectedUngroundedCount = 0;
  let rejectedOutOfHorizonCount = 0;

  const validById = new Map<string, QcceCandidateRecord>();
  const recalled: Array<{ record: QcceCandidateRecord; score: number }> = [];

  // Stage 2: Grounding & horizon filtering (no silent drops).
  for (const record of input.corpus) {
    if (!isGroundedRecord(record)) {
      rejectedUngroundedCount += 1;
      continue;
    }
    if (record.commitSeq > input.maxCommitSeq) {
      rejectedOutOfHorizonCount += 1;
      continue;
    }
    validById.set(record.id, record);
    const score = scoreCandidate(record, anchors);
    if (score > 0 || anchors.length === 0) {
      recalled.push({ record, score });
    }
  }

  // Stage 3: Rerank and prune to top-K.
  recalled.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.record.id.localeCompare(b.record.id);
  });
  const topSeeds = recalled.slice(0, safeTopK);

  // Stage 4: 1-hop neighbor expansion bounded strictly by valid horizon records.
  const selectedIds = new Set<string>();
  const expanded: Array<{
    record: QcceCandidateRecord;
    score: number;
    viaNeighborExpansion: boolean;
  }> = [];

  for (const item of topSeeds) {
    if (!selectedIds.has(item.record.id)) {
      selectedIds.add(item.record.id);
      expanded.push({
        record: item.record,
        score: item.score,
        viaNeighborExpansion: false,
      });
    }
    for (const neighborId of item.record.neighborIds ?? []) {
      if (selectedIds.has(neighborId)) {
        continue;
      }
      const neighbor = validById.get(neighborId);
      if (neighbor !== undefined) {
        selectedIds.add(neighborId);
        expanded.push({
          record: neighbor,
          score: Math.max(0.5, item.score * 0.5),
          viaNeighborExpansion: true,
        });
      }
    }
  }

  // Stage 5: Budgeted packing of evidence cards.
  const cards: EvidenceCard[] = [];
  let totalPackedBytes = 0;
  for (const entry of expanded) {
    const excerptBytes = Buffer.byteLength(entry.record.excerpt, "utf8");
    if (totalPackedBytes + excerptBytes > safeMaxBytes) {
      continue;
    }
    totalPackedBytes += excerptBytes;
    cards.push({
      id: entry.record.id,
      sourceId: entry.record.sourceId,
      commitSeq: entry.record.commitSeq,
      startOffset: entry.record.startOffset,
      endOffset: entry.record.endOffset,
      quoteHash: entry.record.quoteHash,
      excerpt: entry.record.excerpt,
      score: entry.score,
      viaNeighborExpansion: entry.viaNeighborExpansion,
    });
  }

  return {
    anchors,
    cards,
    rejectedUngroundedCount,
    rejectedOutOfHorizonCount,
    totalPackedBytes,
  };
}
