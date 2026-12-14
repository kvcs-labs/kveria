import { createTranslator, type TranslationKey } from "../i18n/index.ts";

/** Lifecycle state of a tracked document locator inside a Vault. */
export type DocLocatorStatus =
  "active" | "offline" | "missing-pending" | "retracted";

/** Broad media classification stored on a document locator record. */
export type DocMediaKind = "text" | "image" | "pdf" | "comic" | "other";

/** Coverage tier describing how much semantic extraction exists in the Vault. */
export type ProjectionCoverageTier = "L0_ONLY" | "L1_PARTIAL" | "L1_COMPLETE";

/** Explicit 3-tier cold-start L0/L1 availability state of a Vault. */
export type VaultCoverageTier = "L0_INDEXED" | "L1_PARTIAL" | "L1_COMPLETE";

/** Structured machine-readable disclosure code for UI and i18n rendering. */
export type CoverageDisclosureCode =
  | "COVERAGE_L0_INDEXED"
  | "COVERAGE_L1_PARTIAL"
  | "COVERAGE_L1_COMPLETE"
  | "COVERAGE_QUERY_INCLUDES_UNEXTRACTED";

/** Reason why a document is or is not eligible for default L1 LLM extraction. */
export type L1EligibilityReason =
  | "eligible"
  | "excluded_raw_code"
  | "excluded_spreadsheet"
  | "excluded_extension"
  | "unsupported_media_kind"
  | "empty_or_unchunked"
  | "retracted";

/** Metadata key inside `vault_meta` tracking extracted document content SHA-256 hashes. */
export const L1_EXTRACTED_DOCS_META_KEY = "kveria.l1.extracted_docs.v1";

/** Default lowercase raw code extensions excluded from L1 LLM extraction. */
export const DEFAULT_L1_EXCLUDED_CODE_EXTENSIONS: readonly string[] = [
  ".bash",
  ".c",
  ".cc",
  ".cjs",
  ".cpp",
  ".cs",
  ".cts",
  ".cxx",
  ".fish",
  ".go",
  ".h",
  ".hpp",
  ".hxx",
  ".java",
  ".js",
  ".jsx",
  ".kt",
  ".kts",
  ".mjs",
  ".mts",
  ".php",
  ".ps1",
  ".py",
  ".pyi",
  ".pyw",
  ".rb",
  ".rs",
  ".sh",
  ".sql",
  ".swift",
  ".ts",
  ".tsx",
  ".zsh",
];

/** Default lowercase spreadsheet extensions excluded from L1 LLM extraction. */
export const DEFAULT_L1_EXCLUDED_SPREADSHEET_EXTENSIONS: readonly string[] = [
  ".ods",
  ".xls",
  ".xlsb",
  ".xlsm",
  ".xlsx",
];

/** Combined default extensions excluded from L1 LLM extraction (still L0-indexed). */
export const DEFAULT_L1_EXCLUDED_EXTENSIONS: readonly string[] = [
  ...DEFAULT_L1_EXCLUDED_CODE_EXTENSIONS,
  ...DEFAULT_L1_EXCLUDED_SPREADSHEET_EXTENSIONS,
].sort();

const CODE_EXTENSION_SET = new Set<string>(DEFAULT_L1_EXCLUDED_CODE_EXTENSIONS);
const SPREADSHEET_EXTENSION_SET = new Set<string>(
  DEFAULT_L1_EXCLUDED_SPREADSHEET_EXTENSIONS,
);

/** Optional overrides controlling which document extensions or media kinds enter L1 extraction. */
export interface L1EligibilityPolicy {
  /** Lowercase extensions (with leading dot) explicitly opted into L1 extraction. */
  readonly includeExtensions?: readonly string[];
  /** Additional lowercase extensions (with leading dot) to exclude from L1 extraction. */
  readonly excludeExtensions?: readonly string[];
  /** Allows non-`"text"` media kinds (such as PDF/image transcripts) to enter L1 extraction. */
  readonly allowNonTextMediaKinds?: boolean;
}

/** Input document descriptor evaluated by `classifyL1Eligibility`. */
export interface L1EligibilityInput {
  /** Vault-relative path or canonical path of the document. */
  readonly relativePath: string;
  /** Broad media classification stored on the locator or scanned entry. */
  readonly mediaKind: DocMediaKind;
  /** Optional locator lifecycle status (`"retracted"` documents are always excluded). */
  readonly status?: DocLocatorStatus;
  /** Optional indexed chunk count; zero-chunk empty files do not require LLM extraction. */
  readonly chunkCount?: number;
  /** Optional policy overrides for custom inclusions or exclusions. */
  readonly policy?: L1EligibilityPolicy;
}

/** Classification result describing whether a document enters L1 extraction. */
export interface L1EligibilityResult {
  /** Whether the document is eligible for L1 semantic extraction. */
  readonly eligible: boolean;
  /** Structured eligibility or exclusion reason code. */
  readonly reason: L1EligibilityReason;
  /** Normalized lowercase file extension (or `""` if none). */
  readonly extension: string;
}

/** Summary record for a document excluded from L1 extraction by policy or media kind. */
export interface ExcludedL1Document {
  /** Stable document identifier. */
  readonly docId: string;
  /** Source reference identifier. */
  readonly sourceRefId: string;
  /** Source-relative POSIX path. */
  readonly relativePath: string;
  /** Broad media kind (`"text"`, `"other"`, etc.). */
  readonly mediaKind: DocMediaKind;
  /** Lowercase extension (or `""`). */
  readonly extension: string;
  /** Structured exclusion reason. */
  readonly reason: Exclude<L1EligibilityReason, "eligible">;
}

/** Plain-language and i18n-keyed honest coverage disclosure attached to results and Zone 2. */
export interface VaultCoverageDisclosure {
  /** Machine-readable disclosure code. */
  readonly code: CoverageDisclosureCode;
  /** Active 3-tier Vault coverage level. */
  readonly tier: VaultCoverageTier;
  /** Concise status badge string suitable for UI and Zone 2 headers. */
  readonly badgeLabel: string;
  /** Plain-language honest disclosure explaining what is indexed vs. extracted. */
  readonly message: string;
  /** Typed i18n catalog key for localized UI rendering. */
  readonly i18nKey: TranslationKey;
  /** Named interpolation parameters corresponding to `i18nKey`. */
  readonly i18nParams: Readonly<Record<string, string | number>>;
}

/** Complete 3-tier L0/L1 coverage report for a Vault. */
export interface VaultCoverageReport {
  /** Overall 3-tier Vault coverage classification (`L0_INDEXED`, `L1_PARTIAL`, `L1_COMPLETE`). */
  readonly tier: VaultCoverageTier;
  /** Equivalent `ProjectionCoverageTier` (`L0_ONLY`, `L1_PARTIAL`, `L1_COMPLETE`). */
  readonly projectionCoverage: ProjectionCoverageTier;
  /** Total active/offline L0-indexed documents in the Vault. */
  readonly l0Count: number;
  /** Count of L0-indexed documents eligible for L1 extraction. */
  readonly l1EligibleCount: number;
  /** Count of L1-eligible documents that have up-to-date L1 extraction. */
  readonly l1Count: number;
  /** Count of L0-indexed documents excluded from L1 extraction by default (code/spreadsheets/etc.). */
  readonly excludedCount: number;
  /** Count of L1-eligible documents still awaiting L1 extraction. */
  readonly pendingL1Count: number;
  /** Count of pending documents explicitly flagged as needing L1 extraction. */
  readonly llmExtractionNeededCount: number;
  /** Deterministically sorted list of L1-extracted document IDs. */
  readonly l1ExtractedDocIds: readonly string[];
  /** Deterministically sorted list of L1-eligible document IDs pending extraction. */
  readonly pendingL1DocIds: readonly string[];
  /** Deterministically sorted list of excluded documents with structured reasons. */
  readonly excludedDocs: readonly ExcludedL1Document[];
  /** Plain-language honest disclosure for cold-start transparency. */
  readonly disclosure: VaultCoverageDisclosure;
}

/** Query-scoped coverage attribution combining Vault tier and hit-level extraction state. */
export interface QueryCoverageMetadata {
  /** Full Vault-level 3-tier coverage snapshot. */
  readonly vaultCoverage: VaultCoverageReport;
  /** Active 3-tier Vault coverage level. */
  readonly tier: VaultCoverageTier;
  /** Sorted document IDs matched by the query (FTS5, QCCE cards, or L0 spans). */
  readonly matchedDocIds: readonly string[];
  /** Matched document IDs that already have up-to-date L1 extraction. */
  readonly extractedMatchedDocIds: readonly string[];
  /** Matched L1-eligible document IDs that have NOT yet been L1-extracted. */
  readonly unextractedMatchedDocIds: readonly string[];
  /** Matched document IDs excluded from L1 extraction by default (raw code/spreadsheets). */
  readonly excludedMatchedDocIds: readonly string[];
  /** True when the query touched unextracted or L0-only documents. */
  readonly includesUnextractedHits: boolean;
  /** Honest disclosure tailored to the query hit set and Vault state. */
  readonly disclosure: VaultCoverageDisclosure;
}

function normalizeExtension(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, "/");
  const slashIdx = normalized.lastIndexOf("/");
  const dotIdx = normalized.lastIndexOf(".");
  if (dotIdx === -1 || dotIdx < slashIdx || dotIdx === normalized.length - 1) {
    return "";
  }
  return normalized.slice(dotIdx).toLowerCase();
}

function normalizeExtList(
  extensions: readonly string[] | undefined,
): Set<string> {
  const out = new Set<string>();
  if (extensions === undefined) {
    return out;
  }
  for (const ext of extensions) {
    const trimmed = ext.trim().toLowerCase();
    if (trimmed.length === 0) {
      continue;
    }
    out.add(trimmed.startsWith(".") ? trimmed : `.${trimmed}`);
  }
  return out;
}

/**
 * Converts a `VaultCoverageTier` (`"L0_INDEXED" | "L1_PARTIAL" | "L1_COMPLETE"`)
 * into the `ProjectionCoverageTier` persisted in KVCS SQLite projection caches.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param tier 3-tier retrieval coverage state.
 * @returns Corresponding `ProjectionCoverageTier` value.
 */
export function toProjectionCoverageTier(
  tier: VaultCoverageTier,
): ProjectionCoverageTier {
  switch (tier) {
    case "L0_INDEXED":
      return "L0_ONLY";
    case "L1_PARTIAL":
      return "L1_PARTIAL";
    case "L1_COMPLETE":
      return "L1_COMPLETE";
  }
}

/**
 * Converts a `ProjectionCoverageTier` (`"L0_ONLY" | "L1_PARTIAL" | "L1_COMPLETE"`)
 * into a `VaultCoverageTier`.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param tier Projection coverage tier from KVCS graph projection.
 * @returns Corresponding `VaultCoverageTier` value.
 */
export function fromProjectionCoverageTier(
  tier: ProjectionCoverageTier,
): VaultCoverageTier {
  switch (tier) {
    case "L0_ONLY":
      return "L0_INDEXED";
    case "L1_PARTIAL":
      return "L1_PARTIAL";
    case "L1_COMPLETE":
      return "L1_COMPLETE";
  }
}

/**
 * Classifies whether a document is eligible for default L1 LLM extraction.
 * Raw code files (`.py`, `.js`, `.jsx`, `.ts`, `.tsx`, `.cpp`, `.c`, `.h`, etc.)
 * and spreadsheets (`.xlsx`, `.xls`, etc.) remain L0-indexed and are excluded
 * from L1 extraction by default unless explicitly opted in via `policy.includeExtensions`.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param input Document path, media kind, optional status/chunkCount, and policy overrides.
 * @returns Structured eligibility determination and normalized extension.
 */
export function classifyL1Eligibility(
  input: L1EligibilityInput,
): L1EligibilityResult {
  const extension = normalizeExtension(input.relativePath);
  if (input.status === "retracted") {
    return {
      eligible: false,
      reason: "retracted",
      extension,
    };
  }

  const includeOverride = normalizeExtList(input.policy?.includeExtensions);
  const customExclude = normalizeExtList(input.policy?.excludeExtensions);
  const explicitlyIncluded =
    extension.length > 0 && includeOverride.has(extension);

  if (!explicitlyIncluded && extension.length > 0) {
    if (SPREADSHEET_EXTENSION_SET.has(extension)) {
      return {
        eligible: false,
        reason: "excluded_spreadsheet",
        extension,
      };
    }
    if (CODE_EXTENSION_SET.has(extension)) {
      return {
        eligible: false,
        reason: "excluded_raw_code",
        extension,
      };
    }
    if (customExclude.has(extension)) {
      return {
        eligible: false,
        reason: "excluded_extension",
        extension,
      };
    }
  }

  if (
    input.mediaKind !== "text" &&
    !explicitlyIncluded &&
    input.policy?.allowNonTextMediaKinds !== true
  ) {
    return {
      eligible: false,
      reason: "unsupported_media_kind",
      extension,
    };
  }

  if (input.chunkCount !== undefined && input.chunkCount <= 0) {
    return {
      eligible: false,
      reason: "empty_or_unchunked",
      extension,
    };
  }

  return {
    eligible: true,
    reason: "eligible",
    extension,
  };
}

/**
 * Builds an honest plain-language and i18n-keyed coverage disclosure from
 * Vault counts and optional unextracted query hit counts.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param input Counts, tier, and optional query hit breakdown.
 * @returns Structured `VaultCoverageDisclosure`.
 */
export function buildCoverageDisclosure(input: {
  readonly tier: VaultCoverageTier;
  readonly l0Count: number;
  readonly l1EligibleCount: number;
  readonly l1Count: number;
  readonly excludedCount: number;
  readonly pendingL1Count: number;
  readonly unextractedHitCount?: number;
  readonly locale?: "en" | "zh-CN";
}): VaultCoverageDisclosure {
  const t = createTranslator(input.locale ?? "en");

  const badgeKey: TranslationKey =
    input.tier === "L0_INDEXED"
      ? "coverageL0IndexedBadge"
      : input.tier === "L1_PARTIAL"
        ? "coverageL1PartialBadge"
        : "coverageL1CompleteBadge";
  const badgeParams = {
    l0Count: input.l0Count,
    l1EligibleCount: input.l1EligibleCount,
    l1Count: input.l1Count,
    excludedCount: input.excludedCount,
    pendingL1Count: input.pendingL1Count,
  };
  const badgeLabel = t(badgeKey, badgeParams);

  if (
    input.unextractedHitCount !== undefined &&
    input.unextractedHitCount > 0
  ) {
    const i18nKey: TranslationKey = "coverageQueryUnextractedMessage";
    const i18nParams = {
      ...badgeParams,
      unextractedHitCount: input.unextractedHitCount,
    };
    return {
      code: "COVERAGE_QUERY_INCLUDES_UNEXTRACTED",
      tier: input.tier,
      badgeLabel,
      message: t(i18nKey, i18nParams),
      i18nKey,
      i18nParams,
    };
  }

  switch (input.tier) {
    case "L0_INDEXED": {
      const i18nKey: TranslationKey = "coverageL0IndexedMessage";
      return {
        code: "COVERAGE_L0_INDEXED",
        tier: input.tier,
        badgeLabel,
        message: t(i18nKey, badgeParams),
        i18nKey,
        i18nParams: badgeParams,
      };
    }
    case "L1_PARTIAL": {
      const i18nKey: TranslationKey = "coverageL1PartialMessage";
      return {
        code: "COVERAGE_L1_PARTIAL",
        tier: input.tier,
        badgeLabel,
        message: t(i18nKey, badgeParams),
        i18nKey,
        i18nParams: badgeParams,
      };
    }
    case "L1_COMPLETE": {
      const i18nKey: TranslationKey = "coverageL1CompleteMessage";
      return {
        code: "COVERAGE_L1_COMPLETE",
        tier: input.tier,
        badgeLabel,
        message: t(i18nKey, badgeParams),
        i18nKey,
        i18nParams: badgeParams,
      };
    }
  }
}

/**
 * Formats coverage telemetry into a deterministic single-line Zone 2 snapshot value
 * without embedding timestamps or per-agent identity.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param coverage Vault or query coverage metadata.
 * @returns Compact human-readable coverage disclosure line for Zone 2.
 */
export function formatCoverageDisclosureForZone2(
  coverage: VaultCoverageReport | QueryCoverageMetadata,
): string {
  const vault = "vaultCoverage" in coverage ? coverage.vaultCoverage : coverage;
  return `[${vault.tier}] code=${coverage.disclosure.code} l0=${vault.l0Count} l1_eligible=${vault.l1EligibleCount} l1_extracted=${vault.l1Count} excluded=${vault.excludedCount} pending=${vault.pendingL1Count} | ${coverage.disclosure.message}`;
}
