import type { LocaleId } from "@kveria/core";
import { getWorkbenchTranslations } from "./i18n.ts";
import type {
  EvidenceCard,
  EvidenceFilter,
  EvidenceStatus,
  RecoveryActionId,
} from "./types.ts";

/** Props accepted by `EvidenceInspector`. */
export interface EvidenceInspectorProps {
  readonly locale: LocaleId;
  readonly cards: readonly EvidenceCard[];
  readonly activeFilter: EvidenceFilter;
  readonly onFilterChange: (filter: EvidenceFilter) => void;
  readonly onJumpToCard: (cardId: string) => void;
  readonly onRunRecovery: (action: RecoveryActionId) => void;
}

function getEvidenceStatusLabel(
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
 * QCCE Evidence Inspector listing grounded, relocated, and stale `EvidenceCard`
 * citations with K-5 SHA-256 fingerprints, verbatim quotes, status filters,
 * one-click source jumps (note K-5 highlight or visual reader anchor), and
 * inline calm recovery triggers.
 *
 * @param props Evidence cards, active filter, and jump/recovery handlers.
 * @returns Accessible evidence inspector panel.
 */
export function EvidenceInspector({
  locale,
  cards,
  activeFilter,
  onFilterChange,
  onJumpToCard,
  onRunRecovery,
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

      {visibleCards.length === 0 ? (
        <p
          role="status"
          className="rounded border p-4 text-xs"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-muted)",
          }}
        >
          {t.evidenceEmptyFilter}
        </p>
      ) : (
        <div className="space-y-3">
          {visibleCards.map((card) => {
            const digestPrefix = card.quoteSha256.slice(0, 12);
            const statusText = getEvidenceStatusLabel(card.status, locale);
            const targetText =
              card.targetKind === "visual"
                ? t.evidenceTargetVisual
                : t.evidenceTargetNote;

            return (
              <article
                key={card.id}
                data-testid={`kveria-evidence-card-${card.id}`}
                data-evidence-status={card.status}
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
                    {t.evidenceMovedFromPrefix}:{" "}
                    <code>{card.previousPath}</code>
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
                  className="text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  <code>{card.sourcePath}</code>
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

                  {card.status === "relocated" && (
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

                  {card.status === "stale" && (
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
          })}
        </div>
      )}
    </section>
  );
}
