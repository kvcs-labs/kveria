import type { LocaleId, ProfileConfig, VaultCoverageTier } from "@kveria/core";
import { getWorkbenchTranslations } from "./i18n.ts";
import {
  QcceEvidenceControls,
  getEvidenceStatusLabel,
} from "./QcceEvidenceControls.tsx";
import { DEFAULT_QCCE_MAX_CARDS } from "./qcce-helpers.ts";
import type {
  EvidenceCard,
  EvidenceFilter,
  RecoveryActionId,
} from "./types.ts";

/** Props accepted by `EvidenceCardListItem`. */
export interface EvidenceCardListItemProps {
  readonly locale: LocaleId;
  readonly card: EvidenceCard;
  readonly onJumpToCard: (cardId: string) => void;
  readonly onRunRecovery?: (action: RecoveryActionId) => void;
}

/**
 * Renders a single grounded, relocated, stale, or L0-keyword `EvidenceCard`
 * with K-5 SHA-256 fingerprint, verbatim quote, span/anchor target indicator,
 * and one-click jump action.
 *
 * @param props Locale, card payload, and jump/recovery handlers.
 * @returns Accessible evidence card `<article>`.
 */
export function EvidenceCardListItem({
  locale,
  card,
  onJumpToCard,
  onRunRecovery,
}: EvidenceCardListItemProps) {
  const t = getWorkbenchTranslations(locale);
  const digestPrefix = card.quoteSha256.slice(0, 12);
  const statusText = getEvidenceStatusLabel(card.status, locale);
  const targetText =
    card.targetKind === "visual"
      ? t.evidenceTargetVisual
      : t.evidenceTargetNote;
  const originLabel =
    card.origin === "l0-fts5"
      ? t.qcceCoverageL0Tag
      : card.origin === "qcce-l1"
        ? t.qcceCoverageL1Tag
        : null;

  return (
    <article
      data-testid={`kveria-evidence-card-${card.id}`}
      data-evidence-status={card.status}
      data-evidence-origin={card.origin ?? "qcce-l1"}
      className="space-y-2.5 rounded-lg border p-3.5"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">{card.title}</h3>
          <span
            data-status={card.status}
            className="kveria-status-badge rounded border px-2 py-0.5 text-[11px] font-semibold"
          >
            {statusText}
          </span>
          <span
            className="rounded border px-2 py-0.5 text-[11px]"
            style={{
              borderColor: "var(--border-subtle)",
              color: "var(--text-muted)",
            }}
          >
            {targetText}
          </span>
          {originLabel !== null && (
            <span
              className="rounded border px-2 py-0.5 text-[11px] font-medium"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor:
                  card.origin === "l0-fts5"
                    ? "var(--border-k5-highlight)"
                    : "var(--border-subtle)",
                color: "var(--text-muted)",
              }}
            >
              {originLabel}
            </span>
          )}
        </div>

        <span
          className="rounded border px-2 py-0.5 font-mono text-[11px]"
          title={card.quoteSha256}
          aria-label={`${t.evidenceHashLabel}: ${card.quoteSha256}`}
          style={{
            backgroundColor: "var(--surface-code)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {t.evidenceHashLabel}: {digestPrefix}
        </span>
      </div>

      {card.previousPath !== undefined && (
        <div
          className="rounded border px-2.5 py-1 text-[11px]"
          style={{
            backgroundColor: "var(--surface-k5-highlight)",
            borderColor: "var(--border-k5-highlight)",
          }}
        >
          {t.evidenceMovedFromPrefix}: <code>{card.previousPath}</code>
        </div>
      )}

      <blockquote
        className="border-l-2 pl-3 text-xs italic"
        style={{
          borderColor: "var(--accent-primary)",
          color: "var(--text-primary)",
        }}
      >
        {card.quote}
      </blockquote>

      <div
        className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
        style={{ color: "var(--text-muted)" }}
      >
        <code>{card.sourcePath}</code>
        {card.k5Span !== undefined && (
          <code className="font-mono text-[10px]">
            [{card.k5Span.charStart}..{card.k5Span.charEnd}]
          </code>
        )}
        {card.visualAnchorUri !== undefined && (
          <code className="truncate font-mono text-[10px]">
            {card.visualAnchorUri}
          </code>
        )}
      </div>

      {card.status === "stale" && (
        <p
          className="rounded border px-2.5 py-1.5 text-xs"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-k5-highlight)",
          }}
        >
          {t.evidenceStaleGuidance}
        </p>
      )}

      {card.status === "relocated" && (
        <p
          className="rounded border px-2.5 py-1.5 text-xs"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-k5-highlight)",
          }}
        >
          {t.evidenceRelocatedGuidance}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          data-testid={`kveria-evidence-jump-${card.id}`}
          aria-label={`${t.evidenceJumpActionPrefix}: ${card.title}`}
          onClick={() => onJumpToCard(card.id)}
          className="min-h-7 min-w-6 rounded border px-3 py-1 text-xs font-semibold"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--accent-primary)",
          }}
        >
          {t.evidenceJumpActionPrefix}: {card.title}
        </button>

        {card.status === "relocated" && onRunRecovery !== undefined && (
          <button
            type="button"
            aria-label={`${t.evidenceLocateInlineButton}: ${card.title}`}
            onClick={() => onRunRecovery("locate-moved-folder")}
            className="min-h-7 min-w-6 rounded border px-2.5 py-1 text-xs"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            {t.evidenceLocateInlineButton}
          </button>
        )}

        {card.status === "stale" && onRunRecovery !== undefined && (
          <button
            type="button"
            aria-label={`${t.evidenceVerifyInlineButton}: ${card.title}`}
            onClick={() => onRunRecovery("verify-citations")}
            className="min-h-7 min-w-6 rounded border px-2.5 py-1 text-xs"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            {t.evidenceVerifyInlineButton}
          </button>
        )}
      </div>
    </article>
  );
}

/** Props accepted by `EvidenceInspector`. */
export interface EvidenceInspectorProps {
  readonly locale: LocaleId;
  readonly cards: readonly EvidenceCard[];
  readonly activeFilter: EvidenceFilter;
  readonly onFilterChange: (filter: EvidenceFilter) => void;
  readonly onJumpToCard: (cardId: string) => void;
  readonly onRunRecovery: (action: RecoveryActionId) => void;
  readonly qcceQuery?: string;
  readonly qcceAsOfInput?: string;
  readonly qcceMaxCards?: number;
  readonly qcceLoading?: boolean;
  readonly qcceError?: string | null;
  readonly qcceLastQuery?: string | null;
  readonly qcceCoverageTier?: VaultCoverageTier | null;
  readonly qcceDegradedToL0KeywordOnly?: boolean;
  readonly qcceL0FallbackNotice?: string | null;
  readonly qcceLocalQueryCostUsd?: number;
  readonly qcceAsOfCommitSeq?: number | null;
  readonly profile?: ProfileConfig | null;
  readonly airGapped?: boolean;
  readonly onQcceQueryChange?: (query: string) => void;
  readonly onQcceAsOfInputChange?: (asOf: string) => void;
  readonly onQcceMaxCardsChange?: (maxCards: number) => void;
  readonly onRunQcceQuery?: (overrides?: {
    readonly question?: string;
    readonly asOfInput?: string;
    readonly maxCards?: number;
  }) => Promise<unknown> | void;
  readonly onResetQcceQuery?: () => void;
  readonly onSynthesizeWithAi?: () => void;
  readonly qcceUnextractedHitCount?: number;
  readonly qcceExtractHitEstimateBadge?: string | null;
  readonly qcceExtractHitEstimating?: boolean;
  readonly qcceExtractHitsLoading?: boolean;
  readonly qcceExtractPromptDismissed?: boolean;
  readonly onQcceAnswerNowFromL0?: () => void;
  readonly onQcceExtractHitDocs?: () => void;
  readonly onQcceDismissExtractPrompt?: () => void;
}

/**
 * QCCE Evidence Inspector listing grounded, relocated, and stale `EvidenceCard`
 * citations with local `$0` QCCE query controls, honest L0 fallback disclosure,
 * Option 4A progressive-disclosure query filters, AI synthesis handoff, K-5
 * SHA-256 fingerprints, verbatim quotes, status filters, one-click source jumps,
 * and inline calm recovery triggers.
 *
 * @param props Evidence cards, active filter, optional QCCE query controls, and jump/recovery handlers.
 * @returns Accessible evidence inspector panel.
 */
export function EvidenceInspector({
  locale,
  cards,
  activeFilter,
  onFilterChange,
  onJumpToCard,
  onRunRecovery,
  qcceQuery = "",
  qcceAsOfInput = "",
  qcceMaxCards = DEFAULT_QCCE_MAX_CARDS,
  qcceLoading = false,
  qcceError = null,
  qcceLastQuery = null,
  qcceCoverageTier = null,
  qcceDegradedToL0KeywordOnly = false,
  qcceL0FallbackNotice = null,
  qcceLocalQueryCostUsd = 0,
  qcceAsOfCommitSeq = null,
  profile = null,
  airGapped = false,
  onQcceQueryChange,
  onQcceAsOfInputChange,
  onQcceMaxCardsChange,
  onRunQcceQuery,
  onResetQcceQuery,
  onSynthesizeWithAi,
  qcceUnextractedHitCount = 0,
  qcceExtractHitEstimateBadge = null,
  qcceExtractHitEstimating = false,
  qcceExtractHitsLoading = false,
  qcceExtractPromptDismissed = false,
  onQcceAnswerNowFromL0,
  onQcceExtractHitDocs,
  onQcceDismissExtractPrompt,
}: EvidenceInspectorProps) {
  const t = getWorkbenchTranslations(locale);

  const filters: readonly {
    readonly id: EvidenceFilter;
    readonly label: string;
    readonly count: number;
  }[] = [
    { id: "all", label: t.evidenceFilterAll, count: cards.length },
    {
      id: "grounded",
      label: t.evidenceFilterGrounded,
      count: cards.filter((c) => c.status === "grounded").length,
    },
    {
      id: "relocated",
      label: t.evidenceFilterRelocated,
      count: cards.filter((c) => c.status === "relocated").length,
    },
    {
      id: "stale",
      label: t.evidenceFilterStale,
      count: cards.filter((c) => c.status === "stale").length,
    },
  ];

  const visibleCards =
    activeFilter === "all"
      ? cards
      : cards.filter((card) => card.status === activeFilter);

  return (
    <section
      aria-label={t.evidenceSectionTitle}
      data-testid="kveria-evidence-inspector"
      className="space-y-4 rounded-lg border p-4"
      style={{
        backgroundColor: "var(--surface-panel)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">{t.evidenceSectionTitle}</h2>
          <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
            {t.evidenceSectionSubtitle}
          </p>
        </div>

        <div
          role="group"
          aria-label={t.evidenceFilterAriaLabel}
          className="flex flex-wrap gap-1.5"
        >
          {filters.map((filter) => {
            const pressed = activeFilter === filter.id;
            return (
              <button
                key={filter.id}
                type="button"
                aria-pressed={pressed}
                onClick={() => onFilterChange(filter.id)}
                className="min-h-7 min-w-6 rounded border px-2.5 py-1 text-xs font-medium"
                style={{
                  backgroundColor: pressed
                    ? "var(--accent-primary)"
                    : "var(--surface-elevated)",
                  borderColor: pressed
                    ? "var(--accent-primary)"
                    : "var(--border-subtle)",
                  color: pressed ? "oklch(99% 0 0)" : "var(--text-primary)",
                }}
              >
                {filter.label} ({filter.count})
              </button>
            );
          })}
        </div>
      </div>

      {onRunQcceQuery !== undefined && (
        <QcceEvidenceControls
          locale={locale}
          query={qcceQuery}
          asOfInput={qcceAsOfInput}
          maxCards={qcceMaxCards}
          loading={qcceLoading}
          error={qcceError}
          lastQuery={qcceLastQuery}
          coverageTier={qcceCoverageTier}
          degradedToL0KeywordOnly={qcceDegradedToL0KeywordOnly}
          l0FallbackNotice={qcceL0FallbackNotice}
          localQueryCostUsd={qcceLocalQueryCostUsd}
          asOfCommitSeq={qcceAsOfCommitSeq}
          cards={visibleCards}
          profile={profile}
          airGapped={airGapped}
          onQueryChange={onQcceQueryChange ?? (() => undefined)}
          onAsOfInputChange={onQcceAsOfInputChange ?? (() => undefined)}
          onMaxCardsChange={onQcceMaxCardsChange ?? (() => undefined)}
          onSearch={onRunQcceQuery}
          onReset={onResetQcceQuery}
          onSynthesizeWithAi={onSynthesizeWithAi}
          unextractedHitCount={qcceUnextractedHitCount}
          extractHitEstimateBadge={qcceExtractHitEstimateBadge}
          extractHitEstimating={qcceExtractHitEstimating}
          extractHitsLoading={qcceExtractHitsLoading}
          extractPromptDismissed={qcceExtractPromptDismissed}
          onAnswerNowFromL0={onQcceAnswerNowFromL0}
          onExtractHitDocs={onQcceExtractHitDocs}
          onDismissExtractPrompt={onQcceDismissExtractPrompt}
        />
      )}

      {visibleCards.length === 0 ? (
        <div
          role="status"
          className="rounded border p-4 text-xs"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-muted)",
          }}
        >
          <p className="font-medium">
            {qcceLastQuery !== null
              ? t.qcceEmptyQueryResult.replace("{query}", qcceLastQuery)
              : t.evidenceEmptyFilter}
          </p>
          {qcceLastQuery !== null && (
            <p className="mt-1 text-[11px]">{t.qcceEmptyQueryHint}</p>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {visibleCards.map((card) => (
            <EvidenceCardListItem
              key={card.id}
              locale={locale}
              card={card}
              onJumpToCard={onJumpToCard}
              onRunRecovery={onRunRecovery}
            />
          ))}
        </div>
      )}
    </section>
  );
}
