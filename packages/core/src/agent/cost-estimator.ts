import type { CompiledThreeZoneContext } from "../context/three-zone.ts";
import {
  AgentRuntimeError,
  type AgentBudgetPolicy,
  type AgentProviderConfig,
  type StratifiedCostEstimate,
  type StratifiedCostTier,
} from "./types.ts";

const MICRO_USD_SCALE = 1_000_000;

/** Inputs accepted by `estimateAgentTurnCost`. */
export interface EstimateAgentTurnCostInput {
  /** Compiled Wheel-TS Three-Zone context for the prospective turn. */
  readonly compiledContext: CompiledThreeZoneContext;
  /** Zone 1 SHA-256 digest from the previous successful turn, if any. */
  readonly previousZone1Sha256?: string;
  /** Target provider configuration including deployment kind and pricing table. */
  readonly provider: AgentProviderConfig;
  /** Maximum completion tokens requested for this turn. */
  readonly maxOutputTokens: number;
  /** USD threshold at or above which explicit user confirmation is required. */
  readonly confirmationThresholdUsd: number;
  /** Marks multi-document/batch builds that require confirmation when metered. */
  readonly isBatchBuild?: boolean;
  /** Optional extra input text (such as tool schemas) included in the token budget. */
  readonly extraInputText?: string;
}

function roundUsd(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value * MICRO_USD_SCALE) / MICRO_USD_SCALE;
}

function formatUsdAmount(value: number): string {
  const safe = roundUsd(value);
  if (safe === 0) {
    return "$0.00";
  }
  if (safe < 0.0001) {
    return `$${safe.toFixed(6)}`;
  }
  if (safe < 0.1) {
    return `$${safe.toFixed(4)}`;
  }
  return `$${safe.toFixed(2)}`;
}

/**
 * Estimates token count deterministically from UTF-8 byte length using a
 * 4-bytes-per-token ceiling heuristic (`Math.ceil(utf8Bytes / 4)`).
 *
 * Time Complexity: O(N), where N is the string length in code units.
 * Space Complexity: O(1).
 *
 * @param text UTF-8 text to estimate.
 * @returns Non-negative integer estimated token count.
 */
export function estimateUtf8Tokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  const utf8Bytes = Buffer.byteLength(text, "utf8");
  return Math.ceil(utf8Bytes / 4);
}

/**
 * Computes a stratified pre-flight token and USD cost estimate from a compiled
 * Three-Zone context, provider pricing table, and Zone 1 prefix-cache state.
 *
 * Time Complexity: O(N), where N is total characters across Zone 1, 2, and 3.
 * Space Complexity: O(1).
 *
 * @param input Three-Zone context, prior Zone 1 digest, provider, and thresholds.
 * @returns Stratified cost estimate with UX tier and formatted badge string.
 * @throws {AgentRuntimeError} With `INVALID_CONFIG` if token limits or pricing are invalid.
 */
export function estimateAgentTurnCost(
  input: EstimateAgentTurnCostInput,
): StratifiedCostEstimate {
  if (!Number.isFinite(input.maxOutputTokens) || input.maxOutputTokens < 0) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      "maxOutputTokens must be a finite non-negative number.",
    );
  }
  if (
    !Number.isFinite(input.confirmationThresholdUsd) ||
    input.confirmationThresholdUsd < 0
  ) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      "confirmationThresholdUsd must be a finite non-negative number.",
    );
  }

  const zone1Tokens = estimateUtf8Tokens(
    input.compiledContext.zone1FrozenSystemPrefix,
  );
  const zone2Tokens = estimateUtf8Tokens(
    input.compiledContext.zone2SemiStaticSnapshot,
  );
  let zone3Tokens = 0;
  for (const entry of input.compiledContext.zone3AppendOnlyDialogue) {
    zone3Tokens +=
      estimateUtf8Tokens(entry.role) + estimateUtf8Tokens(entry.content) + 4;
  }
  const extraTokens =
    input.extraInputText !== undefined
      ? estimateUtf8Tokens(input.extraInputText)
      : 0;

  const estimatedInputTokens =
    zone1Tokens + zone2Tokens + zone3Tokens + extraTokens;
  const estimatedOutputTokens = Math.floor(input.maxOutputTokens);

  const zone1CacheHit =
    input.previousZone1Sha256 !== undefined &&
    input.previousZone1Sha256 === input.compiledContext.zone1Sha256 &&
    zone1Tokens > 0 &&
    input.provider.featureFlags.prefixCacheHint;
  const estimatedCachedZone1Tokens = zone1CacheHit ? zone1Tokens : 0;

  const pricing = input.provider.pricing;
  if (
    pricing === undefined &&
    (input.provider.kind === "local" || input.provider.kind === "intranet")
  ) {
    return {
      tier: "local-free",
      displayBadge: "$0 (Local / Intranet)",
      estimatedInputTokens,
      estimatedCachedZone1Tokens,
      estimatedOutputTokens,
      estimatedMinUsd: 0,
      estimatedWorstCaseUsd: 0,
      zone1Sha256: input.compiledContext.zone1Sha256,
      zone1CacheHit,
    };
  }

  if (pricing === undefined) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      `Cloud provider "${input.provider.id}" requires a pricing table for cost governance.`,
    );
  }

  if (
    !Number.isFinite(pricing.inputUsdPerMillion) ||
    pricing.inputUsdPerMillion < 0 ||
    !Number.isFinite(pricing.outputUsdPerMillion) ||
    pricing.outputUsdPerMillion < 0 ||
    (pricing.cachedInputUsdPerMillion !== undefined &&
      (!Number.isFinite(pricing.cachedInputUsdPerMillion) ||
        pricing.cachedInputUsdPerMillion < 0))
  ) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      `Provider "${input.provider.id}" contains invalid negative or non-finite pricing rates.`,
    );
  }

  const uncachedInputTokens = Math.max(
    0,
    estimatedInputTokens - estimatedCachedZone1Tokens,
  );
  const cachedInputRate =
    pricing.cachedInputUsdPerMillion ?? pricing.inputUsdPerMillion;

  const inputUsd =
    (uncachedInputTokens * pricing.inputUsdPerMillion +
      estimatedCachedZone1Tokens * cachedInputRate) /
    1_000_000;
  const worstCaseOutputUsd =
    (estimatedOutputTokens * pricing.outputUsdPerMillion) / 1_000_000;

  const estimatedMinUsd = roundUsd(inputUsd);
  const estimatedWorstCaseUsd = roundUsd(inputUsd + worstCaseOutputUsd);

  let tier: StratifiedCostTier = "inline-badge";
  if (
    input.isBatchBuild === true ||
    (estimatedWorstCaseUsd > 0 &&
      estimatedWorstCaseUsd >= input.confirmationThresholdUsd)
  ) {
    tier = "confirmation-required";
  }

  const displayBadge = `~${formatUsdAmount(estimatedMinUsd)}–${formatUsdAmount(estimatedWorstCaseUsd)}`;

  return {
    tier,
    displayBadge,
    estimatedInputTokens,
    estimatedCachedZone1Tokens,
    estimatedOutputTokens,
    estimatedMinUsd,
    estimatedWorstCaseUsd,
    zone1Sha256: input.compiledContext.zone1Sha256,
    zone1CacheHit,
  };
}

/**
 * Enforces hard per-turn and cumulative per-session USD caps before any
 * outbound network request is initiated.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param estimate Pre-flight stratified cost estimate for the current turn.
 * @param cumulativeSessionUsd Spend already accrued earlier in the session.
 * @param policy Active budget policy containing optional hard spend ceilings.
 * @throws {AgentRuntimeError} With `BUDGET_CAP_EXCEEDED` or `INVALID_CONFIG`.
 */
export function assertWithinBudgetCaps(
  estimate: StratifiedCostEstimate,
  cumulativeSessionUsd: number,
  policy: AgentBudgetPolicy,
): void {
  if (
    !Number.isFinite(estimate.estimatedWorstCaseUsd) ||
    estimate.estimatedWorstCaseUsd < 0
  ) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      "estimate.estimatedWorstCaseUsd must be a finite non-negative number.",
    );
  }
  if (!Number.isFinite(cumulativeSessionUsd) || cumulativeSessionUsd < 0) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      "cumulativeSessionUsd must be a finite non-negative number.",
    );
  }

  if (policy.perTurnUsdCap !== undefined) {
    if (!Number.isFinite(policy.perTurnUsdCap) || policy.perTurnUsdCap < 0) {
      throw new AgentRuntimeError(
        "INVALID_CONFIG",
        "perTurnUsdCap must be a finite non-negative number.",
      );
    }
    if (estimate.estimatedWorstCaseUsd > policy.perTurnUsdCap) {
      throw new AgentRuntimeError(
        "BUDGET_CAP_EXCEEDED",
        `Estimated turn cost ${formatUsdAmount(estimate.estimatedWorstCaseUsd)} exceeds per-turn cap ${formatUsdAmount(policy.perTurnUsdCap)}.`,
      );
    }
  }

  if (policy.perSessionUsdCap !== undefined) {
    if (
      !Number.isFinite(policy.perSessionUsdCap) ||
      policy.perSessionUsdCap < 0
    ) {
      throw new AgentRuntimeError(
        "INVALID_CONFIG",
        "perSessionUsdCap must be a finite non-negative number.",
      );
    }
    const projectedSessionUsd = roundUsd(
      cumulativeSessionUsd + estimate.estimatedWorstCaseUsd,
    );
    if (projectedSessionUsd > policy.perSessionUsdCap) {
      throw new AgentRuntimeError(
        "BUDGET_CAP_EXCEEDED",
        `Projected session cost ${formatUsdAmount(projectedSessionUsd)} exceeds per-session cap ${formatUsdAmount(policy.perSessionUsdCap)}.`,
      );
    }
  }
}
