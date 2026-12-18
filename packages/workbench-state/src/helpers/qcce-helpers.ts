import { parseKveriaAnchorUri, type ProfileConfig } from "@kveria/core";
import { utf8ByteLength } from "@kveria/editor";
import type { EvidenceCard } from "../types.ts";

/** Default maximum number of QCCE evidence cards requested per query (Option 4A). */
export const DEFAULT_QCCE_MAX_CARDS = 20;

/** Minimum allowed `maxCards` query bound. */
export const MIN_QCCE_MAX_CARDS = 1;

/** Maximum allowed `maxCards` query bound. */
export const MAX_QCCE_MAX_CARDS = 100;

/**
 * Clamps the requested maximum evidence card count to `[1, 100]`, defaulting to `20`.
 *
 * @param value Candidate max results value.
 * @returns Bounded integer card limit.
 */
export function clampQcceMaxCards(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_QCCE_MAX_CARDS;
  }
  return Math.max(
    MIN_QCCE_MAX_CARDS,
    Math.min(MAX_QCCE_MAX_CARDS, Math.floor(value)),
  );
}

/**
 * Parses a plain-language "Point in time (As-of)" input into either a revision
 * sequence number (`maxRevealOrdinal`) or a timestamp string (`asOf`).
 *
 * @param raw User-entered point-in-time value.
 * @returns Normalized `{ asOf, maxRevealOrdinal }` pair (`null` when empty/latest).
 */
export function parseAsOfInput(raw: string): {
  readonly asOf: string | null;
  readonly maxRevealOrdinal: number | null;
} {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { asOf: null, maxRevealOrdinal: null };
  }
  if (/^\d+$/.test(trimmed)) {
    return {
      asOf: null,
      maxRevealOrdinal: Number.parseInt(trimmed, 10),
    };
  }
  return {
    asOf: trimmed,
    maxRevealOrdinal: null,
  };
}

/**
 * Determines whether a configured provider endpoint resolves locally (loopback
 * or local runtime) so synthesis badges can honestly display `$0 Local`.
 *
 * @param endpointUrl Configured provider endpoint URL.
 * @returns `true` when the provider runs locally without cloud spend.
 */
export function isLocalProviderEndpoint(
  endpointUrl: string | undefined,
): boolean {
  if (endpointUrl === undefined) {
    return true;
  }
  const trimmed = endpointUrl.trim().toLowerCase();
  if (trimmed.length === 0) {
    return true;
  }
  return (
    trimmed.startsWith("http://127.0.0.1") ||
    trimmed.startsWith("http://localhost") ||
    trimmed.startsWith("https://127.0.0.1") ||
    trimmed.startsWith("https://localhost") ||
    trimmed.startsWith("http://[::1]") ||
    trimmed.includes("ollama") ||
    trimmed.startsWith("local://")
  );
}

/**
 * Estimates prompt token overhead and approximate cost for synthesizing a list
 * of grounded `EvidenceCard`s without invoking any network or LLM API.
 *
 * @param cards Evidence cards selected for AI synthesis.
 * @param profile Active user profile (containing configured LLM providers).
 * @param airGapped Whether Air-Gapped mode blocks external cloud calls.
 * @returns Token count, estimated USD cost (`0` for local/air-gapped), and locality flag.
 */
export function estimateEvidenceSynthesis(
  cards: readonly EvidenceCard[],
  profile: ProfileConfig | null,
  airGapped: boolean,
): {
  readonly estimatedTokens: number;
  readonly estimatedCostUsd: number;
  readonly isLocalProvider: boolean;
} {
  let payloadText = "";
  for (const card of cards) {
    payloadText += `${card.title}\n${card.sourcePath}\n${card.quote}\n`;
  }
  const baseOverheadTokens = 240;
  const contentTokens = Math.ceil(utf8ByteLength(payloadText) / 4);
  const estimatedTokens = Math.max(120, contentTokens + baseOverheadTokens);

  const activeProvider =
    profile?.providers.find((p) => p.id === profile.activeProviderId) ??
    profile?.providers[0];
  const isLocalProvider =
    airGapped ||
    activeProvider === undefined ||
    isLocalProviderEndpoint(activeProvider.endpointUrl);

  const estimatedCostUsd = isLocalProvider
    ? 0
    : Number(((estimatedTokens / 1_000_000) * 3.0).toFixed(4));

  return {
    estimatedTokens,
    estimatedCostUsd,
    isLocalProvider,
  };
}

/**
 * Formats a deterministic prompt preview containing only the user question and
 * grounded citations ready for explicit review in the Agent Multiplexer.
 *
 * @param query User search question.
 * @param cards Grounded or L0 fallback evidence cards.
 * @returns Plain-text prompt preview string.
 */
export function buildSynthesisPromptPreview(
  query: string,
  cards: readonly EvidenceCard[],
): string {
  const cleanQuery = query.trim();
  const header =
    cleanQuery.length > 0
      ? `Question: ${cleanQuery}`
      : "Task: Summarize the grounded evidence citations below.";
  const citations = cards.map((card, index) => {
    const location =
      card.targetKind === "visual"
        ? (card.visualAnchorUri ??
          `${card.sourcePath}#page=${(card.pageIndex ?? 0) + 1}`)
        : card.k5Span !== undefined
          ? `${card.sourcePath} [${card.k5Span.charStart}..${card.k5Span.charEnd}]`
          : card.sourcePath;
    return `[${index + 1}] ${card.title} (${location})\n"${card.quote}"`;
  });
  return [header, "", ...citations].join("\n");
}

/**
 * Safely parses a `kveria://anchor/...` visual URI into its anchor ID and
 * 0-based page index when numeric.
 *
 * @param rawUri Candidate `kveria://anchor/...` URI string.
 * @returns Parsed anchor metadata or `null` if invalid.
 */
export function parseVisualAnchorTarget(rawUri: string): {
  readonly docId: string;
  readonly anchorId?: string;
  readonly pageIndex?: number;
} | null {
  try {
    const parsed = parseKveriaAnchorUri(rawUri);
    const trimmedPage = parsed.pageOrEntry.trim();
    let pageIndex: number | undefined;
    if (/^\d+$/.test(trimmedPage)) {
      pageIndex = Math.max(0, Number.parseInt(trimmedPage, 10) - 1);
    } else {
      const digits = /(\d+)(?:\.[^.]+)?$/.exec(trimmedPage);
      if (digits?.[1] !== undefined) {
        pageIndex = Math.max(0, Number.parseInt(digits[1], 10) - 1);
      }
    }
    return {
      docId: parsed.docId,
      ...(parsed.anchorId !== undefined ? { anchorId: parsed.anchorId } : {}),
      ...(pageIndex !== undefined ? { pageIndex } : {}),
    };
  } catch {
    return null;
  }
}
