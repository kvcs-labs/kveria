import {
  formatTrailingAgentContext,
  type CompiledThreeZoneContext,
} from "./context/three-zone.ts";
import {
  AgentRuntimeError,
  type AgentBudgetPolicy,
  type AgentProviderConfig,
  type AgentTurnUsage,
  type ProviderPricingConfig,
  type StratifiedCostEstimate,
  type StratifiedCostTier,
} from "./agent-contracts.ts";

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
  /** Optional measured provider usage for this turn or compiled snapshot. */
  readonly measuredUsage?: AgentTurnUsage;
  /** Optional measured usage from the previous turn/step to calibrate prefix-cache reuse. */
  readonly previousUsage?: AgentTurnUsage;
}

/** Inputs accepted by `calculateMeasuredTurnCost`. */
export interface MeasuredTurnCostInput {
  /** Target provider configuration including deployment kind and pricing table. */
  readonly provider: AgentProviderConfig;
  /** Provider-reported usage counters when returned by `/chat/completions`. */
  readonly usage?: AgentTurnUsage;
  /** Fallback pre-flight estimate used when the provider omits usage counters. */
  readonly fallbackEstimate: StratifiedCostEstimate;
}

/** Detailed USD and token breakdown computed from measured provider cache telemetry. */
export interface MeasuredTurnCostBreakdown {
  /** Total measured (or fallback-estimated) USD spend for this step or turn. */
  readonly totalUsd: number;
  /** Uncached prompt input USD spend. */
  readonly uncachedInputUsd: number;
  /** Cached prompt read USD spend. */
  readonly cachedReadUsd: number;
  /** Cache creation/write USD spend. */
  readonly cacheWriteUsd: number;
  /** Generated output USD spend. */
  readonly outputUsd: number;
  /** Measured USD saved by prompt-cache hits relative to uncached input pricing. */
  readonly cacheHitSavingsUsd: number;
  /** Prompt token count used in cost calculation. */
  readonly promptTokens: number;
  /** Measured cached read token count. */
  readonly cachedTokens: number;
  /** Measured cache write/creation token count. */
  readonly cacheWriteTokens: number;
  /** Uncached prompt token count (`promptTokens - cachedTokens - cacheWriteTokens`). */
  readonly uncachedTokens: number;
  /** Generated completion token count. */
  readonly completionTokens: number;
  /** Measured cache read ratio (`cachedTokens / promptTokens`) in `[0, 1]`. */
  readonly cacheReadRatio: number;
  /** Whether provider-reported usage counters were used instead of fallback estimate. */
  readonly usedMeasuredUsage: boolean;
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

function toNonNegativeCount(value: number | undefined): number {
  if (value !== undefined && Number.isFinite(value) && value >= 0) {
    return value;
  }
  return 0;
}

function isValidNonNegativeRate(value: number | undefined): boolean {
  return value === undefined || (Number.isFinite(value) && value >= 0);
}

function validateProviderPricing(
  provider: AgentProviderConfig,
): ProviderPricingConfig {
  const pricing = provider.pricing;
  if (pricing === undefined) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      `Cloud provider "${provider.id}" requires a pricing table for cost governance.`,
    );
  }
  if (
    !Number.isFinite(pricing.inputUsdPerMillion) ||
    pricing.inputUsdPerMillion < 0 ||
    !Number.isFinite(pricing.outputUsdPerMillion) ||
    pricing.outputUsdPerMillion < 0 ||
    !isValidNonNegativeRate(pricing.cachedInputUsdPerMillion) ||
    !isValidNonNegativeRate(pricing.cacheWriteInputUsdPerMillion)
  ) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      `Provider "${provider.id}" contains invalid negative or non-finite pricing rates.`,
    );
  }
  return pricing;
}

function computeTokenUsdComponents(
  pricing: ProviderPricingConfig,
  uncachedTokens: number,
  cachedReadTokens: number,
  cacheWriteTokens: number,
  outputTokens: number,
): {
  readonly uncachedInputUsd: number;
  readonly cachedReadUsd: number;
  readonly cacheWriteUsd: number;
  readonly outputUsd: number;
  readonly inputTotalUsd: number;
} {
  const cachedInputRate =
    pricing.cachedInputUsdPerMillion ?? pricing.inputUsdPerMillion;
  const cacheWriteRate =
    pricing.cacheWriteInputUsdPerMillion ?? pricing.inputUsdPerMillion;
  const uncachedInputUsd =
    (uncachedTokens * pricing.inputUsdPerMillion) / 1_000_000;
  const cachedReadUsd = (cachedReadTokens * cachedInputRate) / 1_000_000;
  const cacheWriteUsd = (cacheWriteTokens * cacheWriteRate) / 1_000_000;
  const outputUsd = (outputTokens * pricing.outputUsdPerMillion) / 1_000_000;
  return {
    uncachedInputUsd,
    cachedReadUsd,
    cacheWriteUsd,
    outputUsd,
    inputTotalUsd: uncachedInputUsd + cachedReadUsd + cacheWriteUsd,
  };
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
 * Three-Zone context, provider pricing table, and measured or Zone 1 cache telemetry.
 *
 * Time Complexity: O(N), where N is total characters across Zone 1, 2, and 3.
 * Space Complexity: O(1).
 *
 * @param input Three-Zone context, prior Zone 1 digest, optional measured telemetry, provider, and thresholds.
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
  const agentContextText = formatTrailingAgentContext(
    input.compiledContext.trailingAgentContext,
  );
  const zone2Tokens =
    estimateUtf8Tokens(input.compiledContext.zone2SemiStaticSnapshot) +
    estimateUtf8Tokens(agentContextText);

  const dialogue = input.compiledContext.zone3AppendOnlyDialogue;
  const lastIsUser = dialogue.at(-1)?.role === "user";
  let zone3Tokens = 0;
  let historicalDialogueTokens = 0;
  for (let i = 0; i < dialogue.length; i += 1) {
    const entry = dialogue[i];
    if (entry === undefined) {
      continue;
    }
    const entryTokens =
      estimateUtf8Tokens(entry.role) + estimateUtf8Tokens(entry.content) + 4;
    zone3Tokens += entryTokens;
    if (!lastIsUser || i < dialogue.length - 1) {
      historicalDialogueTokens += entryTokens;
    }
  }
  const extraTokens =
    input.extraInputText !== undefined
      ? estimateUtf8Tokens(input.extraInputText)
      : 0;

  const heuristicInputTokens =
    zone1Tokens + zone2Tokens + zone3Tokens + extraTokens;
  const estimatedInputTokens =
    input.measuredUsage?.promptTokens !== undefined &&
    Number.isFinite(input.measuredUsage.promptTokens) &&
    input.measuredUsage.promptTokens >= 0
      ? input.measuredUsage.promptTokens
      : heuristicInputTokens;
  const estimatedOutputTokens = Math.floor(input.maxOutputTokens);

  const zone1CacheHit =
    input.previousZone1Sha256 !== undefined &&
    input.previousZone1Sha256 === input.compiledContext.zone1Sha256 &&
    zone1Tokens > 0 &&
    input.provider.featureFlags.prefixCacheHint;

  const directCached =
    input.measuredUsage?.cachedPromptTokens ??
    input.compiledContext.cachedTokens;
  const directCacheWrite =
    input.measuredUsage?.cacheCreationPromptTokens ??
    input.compiledContext.cacheWriteTokens;

  let estimatedCachedTokens: number;
  let estimatedCacheWriteTokens = 0;
  let estimatedCachedZone1Tokens: number;
  let measuredCacheReadRatio: number | undefined;
  let cacheEstimateSource: "measured" | "heuristic" = "heuristic";

  if (
    directCached !== undefined &&
    Number.isFinite(directCached) &&
    directCached >= 0
  ) {
    estimatedCachedTokens = Math.min(estimatedInputTokens, directCached);
    estimatedCacheWriteTokens = Math.min(
      Math.max(0, estimatedInputTokens - estimatedCachedTokens),
      toNonNegativeCount(directCacheWrite),
    );
    estimatedCachedZone1Tokens = Math.min(zone1Tokens, estimatedCachedTokens);
    measuredCacheReadRatio =
      estimatedInputTokens > 0
        ? Math.min(1, estimatedCachedTokens / estimatedInputTokens)
        : 0;
    cacheEstimateSource = "measured";
  } else if (
    zone1CacheHit &&
    input.previousUsage?.cachedPromptTokens !== undefined &&
    Number.isFinite(input.previousUsage.cachedPromptTokens) &&
    input.previousUsage.cachedPromptTokens > 0
  ) {
    const reusablePrefixTokens = Math.min(
      estimatedInputTokens,
      zone1Tokens + historicalDialogueTokens,
    );
    estimatedCachedTokens = Math.min(
      reusablePrefixTokens,
      Math.max(zone1Tokens, input.previousUsage.cachedPromptTokens),
    );
    estimatedCachedZone1Tokens = Math.min(zone1Tokens, estimatedCachedTokens);
    const prevPrompt = input.previousUsage.promptTokens;
    measuredCacheReadRatio =
      input.previousUsage.cacheReadRatio ??
      (prevPrompt !== undefined && Number.isFinite(prevPrompt) && prevPrompt > 0
        ? Math.min(1, input.previousUsage.cachedPromptTokens / prevPrompt)
        : undefined);
    cacheEstimateSource = "measured";
  } else {
    estimatedCachedZone1Tokens = zone1CacheHit ? zone1Tokens : 0;
    estimatedCachedTokens = estimatedCachedZone1Tokens;
  }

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
      estimatedCachedTokens,
      estimatedCacheWriteTokens,
      measuredCacheReadRatio,
      cacheEstimateSource,
    };
  }

  const validPricing = validateProviderPricing(input.provider);

  const uncachedInputTokens = Math.max(
    0,
    estimatedInputTokens - estimatedCachedTokens - estimatedCacheWriteTokens,
  );
  const { inputTotalUsd, outputUsd } = computeTokenUsdComponents(
    validPricing,
    uncachedInputTokens,
    estimatedCachedTokens,
    estimatedCacheWriteTokens,
    estimatedOutputTokens,
  );

  const estimatedMinUsd = roundUsd(inputTotalUsd);
  const estimatedWorstCaseUsd = roundUsd(inputTotalUsd + outputUsd);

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
    estimatedCachedTokens,
    estimatedCacheWriteTokens,
    measuredCacheReadRatio,
    cacheEstimateSource,
  };
}

/**
 * Calculates actual step or turn USD spend directly from provider-reported
 * `cached_tokens`, cache-write tokens, uncached prompt tokens, and completion tokens.
 * Falls back to `fallbackEstimate.estimatedMinUsd` when the provider omits usage counters.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param input Provider pricing config, measured `AgentTurnUsage`, and fallback estimate.
 * @returns Breakdown of measured token buckets and USD spend.
 * @throws {AgentRuntimeError} With `INVALID_CONFIG` if metered cloud pricing is missing or invalid.
 */
export function calculateMeasuredTurnCost(
  input: MeasuredTurnCostInput,
): MeasuredTurnCostBreakdown {
  const { provider, usage, fallbackEstimate } = input;
  const hasPrompt =
    usage?.promptTokens !== undefined &&
    Number.isFinite(usage.promptTokens) &&
    usage.promptTokens >= 0;
  const hasCompletion =
    usage?.completionTokens !== undefined &&
    Number.isFinite(usage.completionTokens) &&
    usage.completionTokens >= 0;

  if (
    provider.pricing === undefined &&
    (provider.kind === "local" || provider.kind === "intranet")
  ) {
    const promptTokens = hasPrompt
      ? toNonNegativeCount(usage?.promptTokens)
      : 0;
    const cachedTokens = Math.min(
      promptTokens,
      toNonNegativeCount(usage?.cachedPromptTokens),
    );
    const cacheWriteTokens = Math.min(
      Math.max(0, promptTokens - cachedTokens),
      toNonNegativeCount(usage?.cacheCreationPromptTokens),
    );
    const uncachedTokens = Math.max(
      0,
      promptTokens - cachedTokens - cacheWriteTokens,
    );
    const completionTokens = hasCompletion
      ? toNonNegativeCount(usage?.completionTokens)
      : 0;
    return {
      totalUsd: 0,
      uncachedInputUsd: 0,
      cachedReadUsd: 0,
      cacheWriteUsd: 0,
      outputUsd: 0,
      cacheHitSavingsUsd: 0,
      promptTokens,
      cachedTokens,
      cacheWriteTokens,
      uncachedTokens,
      completionTokens,
      cacheReadRatio:
        promptTokens > 0 ? Math.min(1, cachedTokens / promptTokens) : 0,
      usedMeasuredUsage: hasPrompt || hasCompletion,
    };
  }

  const pricing = validateProviderPricing(provider);

  if (hasPrompt || hasCompletion) {
    const promptTokens = toNonNegativeCount(usage?.promptTokens);
    const cachedTokens = Math.min(
      promptTokens,
      toNonNegativeCount(usage?.cachedPromptTokens),
    );
    const cacheWriteTokens = Math.min(
      Math.max(0, promptTokens - cachedTokens),
      toNonNegativeCount(usage?.cacheCreationPromptTokens),
    );
    const uncachedTokens = Math.max(
      0,
      promptTokens - cachedTokens - cacheWriteTokens,
    );
    const completionTokens = toNonNegativeCount(usage?.completionTokens);
    const components = computeTokenUsdComponents(
      pricing,
      uncachedTokens,
      cachedTokens,
      cacheWriteTokens,
      completionTokens,
    );
    const cachedInputRate =
      pricing.cachedInputUsdPerMillion ?? pricing.inputUsdPerMillion;
    const cacheHitSavingsUsd =
      cachedTokens > 0 && pricing.inputUsdPerMillion > cachedInputRate
        ? roundUsd(
            (cachedTokens * (pricing.inputUsdPerMillion - cachedInputRate)) /
              1_000_000,
          )
        : 0;
    return {
      totalUsd: roundUsd(components.inputTotalUsd + components.outputUsd),
      uncachedInputUsd: roundUsd(components.uncachedInputUsd),
      cachedReadUsd: roundUsd(components.cachedReadUsd),
      cacheWriteUsd: roundUsd(components.cacheWriteUsd),
      outputUsd: roundUsd(components.outputUsd),
      cacheHitSavingsUsd,
      promptTokens,
      cachedTokens,
      cacheWriteTokens,
      uncachedTokens,
      completionTokens,
      cacheReadRatio:
        promptTokens > 0 ? Math.min(1, cachedTokens / promptTokens) : 0,
      usedMeasuredUsage: true,
    };
  }

  const fallbackPromptTokens = fallbackEstimate.estimatedInputTokens;
  const fallbackCachedTokens = Math.min(
    fallbackPromptTokens,
    fallbackEstimate.estimatedCachedTokens ??
      fallbackEstimate.estimatedCachedZone1Tokens,
  );
  const fallbackCacheWriteTokens = Math.min(
    Math.max(0, fallbackPromptTokens - fallbackCachedTokens),
    fallbackEstimate.estimatedCacheWriteTokens ?? 0,
  );
  const fallbackUncachedTokens = Math.max(
    0,
    fallbackPromptTokens - fallbackCachedTokens - fallbackCacheWriteTokens,
  );

  return {
    totalUsd: roundUsd(fallbackEstimate.estimatedMinUsd),
    uncachedInputUsd: roundUsd(fallbackEstimate.estimatedMinUsd),
    cachedReadUsd: 0,
    cacheWriteUsd: 0,
    outputUsd: 0,
    cacheHitSavingsUsd: 0,
    promptTokens: fallbackPromptTokens,
    cachedTokens: fallbackCachedTokens,
    cacheWriteTokens: fallbackCacheWriteTokens,
    uncachedTokens: fallbackUncachedTokens,
    completionTokens: 0,
    cacheReadRatio:
      fallbackPromptTokens > 0
        ? Math.min(1, fallbackCachedTokens / fallbackPromptTokens)
        : 0,
    usedMeasuredUsage: false,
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
