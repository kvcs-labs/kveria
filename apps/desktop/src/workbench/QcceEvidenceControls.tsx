import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import type { LocaleId, ProfileConfig, VaultCoverageTier } from "@kveria/core";
import { getWorkbenchTranslations } from "./i18n.ts";
import { InlineL1ExtractionPrompt } from "./InlineL1ExtractionPrompt.tsx";
import { IconSearch, IconShield, IconSparkles } from "./Icons.tsx";
import {
  DEFAULT_QCCE_MAX_CARDS,
  MAX_QCCE_MAX_CARDS,
  MIN_QCCE_MAX_CARDS,
  clampQcceMaxCards,
  estimateEvidenceSynthesis,
} from "./qcce-helpers.ts";
import type { EvidenceCard, EvidenceStatus } from "./types.ts";

/** Props accepted by `QcceEvidenceControls`. */
export interface QcceEvidenceControlsProps {
  readonly locale: LocaleId;
  readonly query: string;
  readonly asOfInput: string;
  readonly maxCards: number;
  readonly loading: boolean;
  readonly error: string | null;
  readonly lastQuery: string | null;
  readonly coverageTier: VaultCoverageTier | null;
  readonly degradedToL0KeywordOnly: boolean;
  readonly l0FallbackNotice: string | null;
  readonly localQueryCostUsd: number;
  readonly asOfCommitSeq: number | null;
  readonly cards: readonly EvidenceCard[];
  readonly profile: ProfileConfig | null;
  readonly airGapped: boolean;
  readonly onQueryChange: (query: string) => void;
  readonly onAsOfInputChange: (asOf: string) => void;
  readonly onMaxCardsChange: (maxCards: number) => void;
  readonly onSearch: (overrides?: {
    readonly question?: string;
    readonly asOfInput?: string;
    readonly maxCards?: number;
  }) => Promise<unknown> | void;
  readonly onReset?: () => void;
  readonly onSynthesizeWithAi?: () => void;
  readonly unextractedHitCount?: number;
  readonly extractHitEstimateBadge?: string | null;
  readonly extractHitEstimating?: boolean;
  readonly extractHitsLoading?: boolean;
  readonly extractPromptDismissed?: boolean;
  readonly onAnswerNowFromL0?: () => void;
  readonly onExtractHitDocs?: () => void;
  readonly onDismissExtractPrompt?: () => void;
  readonly autoFocusInput?: boolean;
  readonly defaultFilterOpen?: boolean;
  readonly inputRef?: RefObject<HTMLInputElement | null>;
  readonly filterOpen?: boolean;
  readonly onFilterOpenChange?: (open: boolean) => void;
}

function formatTemplate(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  let out = template;
  for (const [key, value] of Object.entries(values)) {
    out = out.replaceAll(`{${key}}`, String(value));
  }
  return out;
}

/**
 * Resolves the localized label for an `EvidenceStatus` badge.
 *
 * @param status Evidence verification status.
 * @param locale Active workbench locale.
 * @returns Localized status label.
 */
export function getEvidenceStatusLabel(
  status: EvidenceStatus,
  locale: LocaleId,
): string {
  const t = getWorkbenchTranslations(locale);
  switch (status) {
    case "grounded":
      return t.evidenceStatusGrounded;
    case "relocated":
      return t.evidenceStatusRelocated;
    case "stale":
      return t.evidenceStatusStale;
  }
}

/**
 * Shared QCCE Evidence Search controls featuring:
 * - Natural-language query input with `$0 · Local Query` zero-spend indicator
 * - Progressive-disclosure Option 4A filter popover (`Point in time (As-of)` & `Max results`)
 * - Honest L0 fallback banner when only FTS5 keyword matches exist
 * - Top `"Synthesize with AI"` opt-in handoff bar (never auto-calls paid LLMs)
 *
 * @param props Query state, coverage telemetry, and search/synthesis handlers.
 * @returns Accessible QCCE search controls bar and banners.
 */
export function QcceEvidenceControls({
  locale,
  query,
  asOfInput,
  maxCards,
  loading,
  error,
  lastQuery,
  coverageTier,
  degradedToL0KeywordOnly,
  l0FallbackNotice,
  localQueryCostUsd,
  asOfCommitSeq,
  cards,
  profile,
  airGapped,
  onQueryChange,
  onAsOfInputChange,
  onMaxCardsChange,
  onSearch,
  onReset,
  onSynthesizeWithAi,
  unextractedHitCount = 0,
  extractHitEstimateBadge = null,
  extractHitEstimating = false,
  extractHitsLoading = false,
  extractPromptDismissed = false,
  onAnswerNowFromL0,
  onExtractHitDocs,
  onDismissExtractPrompt,
  autoFocusInput = false,
  defaultFilterOpen = false,
  inputRef,
  filterOpen: controlledFilterOpen,
  onFilterOpenChange,
}: QcceEvidenceControlsProps) {
  const t = getWorkbenchTranslations(locale);
  const inputId = useId();
  const popoverId = useId();
  const asOfInputId = useId();
  const maxCardsInputId = useId();
  const filterButtonRef = useRef<HTMLButtonElement | null>(null);
  const [internalFilterOpen, setInternalFilterOpen] =
    useState(defaultFilterOpen);
  const filterOpen = controlledFilterOpen ?? internalFilterOpen;

  const updateFilterOpen = (next: boolean): void => {
    if (controlledFilterOpen === undefined) {
      setInternalFilterOpen(next);
    }
    onFilterOpenChange?.(next);
  };

  const hasNonDefaultFilters =
    asOfInput.trim().length > 0 || maxCards !== DEFAULT_QCCE_MAX_CARDS;
  const estimate = estimateEvidenceSynthesis(cards, profile, airGapped);
  const estimateText = estimate.isLocalProvider
    ? formatTemplate(t.qcceSynthesizeLocalEstimate, {
        tokens: estimate.estimatedTokens,
      })
    : formatTemplate(t.qcceSynthesizeCloudEstimate, {
        tokens: estimate.estimatedTokens,
        cost: estimate.estimatedCostUsd.toFixed(4),
      });

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void onSearch({ question: query, asOfInput, maxCards });
  };

  const handlePopoverKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape" && filterOpen) {
      event.preventDefault();
      event.stopPropagation();
      updateFilterOpen(false);
      filterButtonRef.current?.focus();
    }
  };

  const showL0Banner = degradedToL0KeywordOnly || coverageTier === "L0_INDEXED";
  const showL1PartialBanner =
    !showL0Banner &&
    coverageTier === "L1_PARTIAL" &&
    l0FallbackNotice !== null &&
    l0FallbackNotice.trim().length > 0;

  return (
    <div className="space-y-2.5">
      <form onSubmit={handleSubmit} className="space-y-2">
        <label htmlFor={inputId} className="sr-only">
          {t.qcceQueryLabel}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex min-w-52 flex-1 items-center">
            <span
              className="pointer-events-none absolute left-2.5"
              style={{ color: "var(--text-muted)" }}
            >
              <IconSearch size={14} />
            </span>
            <input
              ref={inputRef}
              id={inputId}
              type="search"
              autoFocus={autoFocusInput}
              data-testid="kveria-qcce-query-input"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder={t.qcceQueryPlaceholder}
              className="min-h-8 w-full rounded-lg border py-1.5 pl-8 pr-3 text-xs"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          </div>

          <button
            type="submit"
            data-testid="kveria-qcce-query-submit"
            disabled={loading || query.trim().length === 0}
            className="kveria-btn kveria-btn-primary min-h-8 px-3 py-1 text-xs font-semibold"
          >
            {loading ? t.qcceQuerySearching : t.qcceQuerySubmitButton}
          </button>

          <div className="relative" onKeyDown={handlePopoverKeyDown}>
            <button
              ref={filterButtonRef}
              type="button"
              data-testid="kveria-qcce-filter-toggle"
              aria-expanded={filterOpen}
              aria-controls={popoverId}
              aria-haspopup="true"
              data-active={hasNonDefaultFilters ? "true" : "false"}
              onClick={() => updateFilterOpen(!filterOpen)}
              className="kveria-pill-chip min-h-8 text-xs font-medium"
            >
              <span>{t.qcceFilterToggleButton}</span>
              {hasNonDefaultFilters && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: "var(--accent-primary)" }}
                />
              )}
            </button>

            {filterOpen && (
              <div
                id={popoverId}
                role="region"
                aria-label={t.qcceFilterPopoverLabel}
                data-testid="kveria-qcce-filter-popover"
                className="absolute right-0 top-full z-40 mt-1.5 w-72 space-y-2.5 rounded-xl border p-3 text-xs shadow-lg"
                style={{
                  backgroundColor: "var(--surface-elevated)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              >
                <div className="space-y-1">
                  <label
                    htmlFor={asOfInputId}
                    className="block text-[11px] font-semibold"
                  >
                    {t.qcceFilterAsOfLabel}
                  </label>
                  <input
                    id={asOfInputId}
                    type="text"
                    data-testid="kveria-qcce-as-of-input"
                    value={asOfInput}
                    onChange={(event) => onAsOfInputChange(event.target.value)}
                    placeholder={t.qcceFilterAsOfPlaceholder}
                    className="min-h-7 w-full rounded border px-2 py-1 text-xs"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <p
                    className="text-[10px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {t.qcceFilterAsOfHint}
                  </p>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={maxCardsInputId}
                    className="block text-[11px] font-semibold"
                  >
                    {t.qcceFilterMaxResultsLabel}
                  </label>
                  <input
                    id={maxCardsInputId}
                    type="number"
                    min={MIN_QCCE_MAX_CARDS}
                    max={MAX_QCCE_MAX_CARDS}
                    data-testid="kveria-qcce-max-cards-input"
                    value={maxCards}
                    onChange={(event) => {
                      const parsed = Number.parseInt(event.target.value, 10);
                      onMaxCardsChange(
                        Number.isNaN(parsed)
                          ? DEFAULT_QCCE_MAX_CARDS
                          : clampQcceMaxCards(parsed),
                      );
                    }}
                    className="min-h-7 w-full rounded border px-2 py-1 text-xs"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    data-testid="kveria-qcce-filter-reset"
                    onClick={() => {
                      onAsOfInputChange("");
                      onMaxCardsChange(DEFAULT_QCCE_MAX_CARDS);
                      if (query.trim().length > 0) {
                        void onSearch({
                          question: query,
                          asOfInput: "",
                          maxCards: DEFAULT_QCCE_MAX_CARDS,
                        });
                      }
                      updateFilterOpen(false);
                    }}
                    className="kveria-btn px-2 py-1 text-[11px]"
                  >
                    {t.qcceFilterResetButton}
                  </button>
                  <button
                    type="button"
                    data-testid="kveria-qcce-filter-apply"
                    onClick={() => {
                      updateFilterOpen(false);
                      if (query.trim().length > 0) {
                        void onSearch({ question: query, asOfInput, maxCards });
                      }
                    }}
                    className="kveria-btn kveria-btn-primary px-2.5 py-1 text-[11px] font-semibold"
                  >
                    {t.qcceFilterApplyButton}
                  </button>
                </div>
              </div>
            )}
          </div>

          {onReset !== undefined && lastQuery !== null && (
            <button
              type="button"
              data-testid="kveria-qcce-reset-button"
              onClick={onReset}
              className="kveria-btn min-h-8 px-2.5 py-1 text-xs"
            >
              {t.qcceQueryResetButton}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="kveria-qcce-local-cost-badge"
              data-cost-usd={String(localQueryCostUsd)}
              title={t.qcceLocalCostTooltip}
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--status-success)",
                color: "var(--status-success)",
              }}
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: "var(--status-success)" }}
              />
              <span>{t.qcceLocalCostBadge}</span>
            </span>

            {lastQuery !== null && asOfCommitSeq !== null && (
              <span
                data-testid="kveria-qcce-meta-summary"
                className="text-[11px]"
                style={{ color: "var(--text-muted)" }}
              >
                {formatTemplate(t.qcceMetaSummaryFormat, {
                  count: cards.length,
                  seq: asOfCommitSeq,
                })}
              </span>
            )}
          </div>

          {onSynthesizeWithAi !== undefined && (
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="kveria-qcce-synthesis-estimate"
                className="text-[11px]"
                style={{ color: "var(--text-muted)" }}
              >
                {estimateText}
                {airGapped ? ` · ${t.qcceSynthesizeAirGappedNote}` : ""}
              </span>
              <button
                type="button"
                data-testid="kveria-qcce-synthesize-button"
                disabled={loading || cards.length === 0}
                onClick={onSynthesizeWithAi}
                className="kveria-btn kveria-btn-tonal min-h-7 px-2.5 py-1 text-xs font-semibold"
              >
                <IconSparkles size={13} />
                <span>{t.qcceSynthesizeButton}</span>
              </button>
            </div>
          )}
        </div>
      </form>

      {error !== null && (
        <div
          role="alert"
          data-testid="kveria-qcce-error"
          className="rounded-lg border px-3 py-2 text-xs font-medium"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--status-danger)",
            color: "var(--status-danger)",
          }}
        >
          {error}
        </div>
      )}

      {showL0Banner && (
        <div
          role="status"
          data-testid="kveria-qcce-l0-banner"
          data-coverage-tier={coverageTier ?? "L0_INDEXED"}
          className="flex flex-wrap items-start gap-2 rounded-lg border px-3 py-2 text-xs"
          style={{
            backgroundColor: "var(--surface-k5-highlight)",
            borderColor: "var(--border-k5-highlight)",
            color: "var(--text-primary)",
          }}
        >
          <span
            className="mt-0.5 shrink-0"
            style={{ color: "var(--status-warning)" }}
          >
            <IconShield size={14} />
          </span>
          <div className="space-y-0.5">
            <div className="font-semibold">{t.qcceL0FallbackBanner}</div>
            {l0FallbackNotice !== null &&
              l0FallbackNotice !== t.qcceL0FallbackBanner && (
                <p
                  className="text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {l0FallbackNotice}
                </p>
              )}
          </div>
        </div>
      )}

      {showL1PartialBanner && (
        <div
          role="status"
          data-testid="kveria-qcce-l1-partial-banner"
          data-coverage-tier={coverageTier}
          className="rounded-lg border px-3 py-1.5 text-xs"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-k5-highlight)",
            color: "var(--text-primary)",
          }}
        >
          <span className="font-medium">{t.qcceL1PartialBanner}</span>
        </div>
      )}

      {unextractedHitCount > 0 &&
        onAnswerNowFromL0 !== undefined &&
        onExtractHitDocs !== undefined && (
          <InlineL1ExtractionPrompt
            locale={locale}
            hitDocCount={unextractedHitCount}
            estimateBadge={extractHitEstimateBadge}
            estimating={extractHitEstimating}
            extracting={extractHitsLoading}
            dismissed={extractPromptDismissed}
            onAnswerNow={onAnswerNowFromL0}
            onExtractHits={onExtractHitDocs}
            {...(onDismissExtractPrompt !== undefined
              ? { onDismiss: onDismissExtractPrompt }
              : {})}
          />
        )}
    </div>
  );
}
