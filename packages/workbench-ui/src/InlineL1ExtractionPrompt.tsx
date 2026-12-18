import type { LocaleId } from "@kveria/core";
import { getWorkbenchTranslations } from "@kveria/workbench-state";
import { IconClose, IconSparkles } from "./Icons.tsx";

/** Props accepted by `InlineL1ExtractionPrompt`. */
export interface InlineL1ExtractionPromptProps {
  /** Active workbench locale. */
  readonly locale: LocaleId;
  /** Count of matched query documents lacking up-to-date L1 extraction. */
  readonly hitDocCount: number;
  /** Upfront estimate badge for extracting the hit documents (e.g. `$0 (Local / Intranet)`). */
  readonly estimateBadge: string | null;
  /** True while the upfront hit-document estimate is loading. */
  readonly estimating?: boolean;
  /** True while hit-document extraction is being triggered. */
  readonly extracting?: boolean;
  /** Hides the prompt without running extraction. */
  readonly dismissed?: boolean;
  /** Choose instant `$0` L0 span answer without extraction. */
  readonly onAnswerNow: () => void;
  /** Open consent flow to extract the matched hit documents. */
  readonly onExtractHits: () => void;
  /** Optional dismiss handler. */
  readonly onDismiss?: () => void;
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
 * Inline query-triggered L1 extraction prompt shown when QCCE evidence search
 * or AI synthesis hits unextracted documents. Offers an instant `$0` L0 span
 * answer vs. extracting the `N` hit documents with an upfront `$` estimate.
 *
 * @param props Hit count, estimate badge, loading flags, and choice handlers.
 * @returns Inline prompt section, or `null` when no unextracted hits exist.
 */
export function InlineL1ExtractionPrompt({
  locale,
  hitDocCount,
  estimateBadge,
  estimating = false,
  extracting = false,
  dismissed = false,
  onAnswerNow,
  onExtractHits,
  onDismiss,
}: InlineL1ExtractionPromptProps) {
  const t = getWorkbenchTranslations(locale);
  if (hitDocCount <= 0 || dismissed) {
    return null;
  }

  const title = formatTemplate(t.l1ExtractPromptTitleFormat, {
    count: hitDocCount,
  });
  const estimateText = estimating
    ? t.l1ExtractPromptEstimatingLabel
    : (estimateBadge ?? t.l1ExtractLocalFreeBadge);
  const extractLabel = formatTemplate(t.l1ExtractPromptExtractButton, {
    count: hitDocCount,
    estimate: estimateText,
  });

  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="kveria-l1-extract-inline-prompt"
      data-hit-count={String(hitDocCount)}
      className="space-y-2 rounded-lg border px-3 py-2.5 text-xs"
      style={{
        backgroundColor: "var(--surface-k5-highlight)",
        borderColor: "var(--border-k5-highlight)",
        color: "var(--text-primary)",
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <span
            className="mt-0.5 shrink-0"
            style={{ color: "var(--status-warning)" }}
            aria-hidden="true"
          >
            <IconSparkles size={14} />
          </span>
          <div className="space-y-0.5">
            <div className="font-semibold">{title}</div>
            <p style={{ color: "var(--text-muted)" }}>
              {t.l1ExtractPromptBody}
            </p>
          </div>
        </div>
        {onDismiss !== undefined && (
          <button
            type="button"
            data-testid="kveria-l1-extract-prompt-dismiss"
            aria-label={t.l1ExtractPromptDismissLabel}
            title={t.l1ExtractPromptDismissLabel}
            onClick={onDismiss}
            className="kveria-btn min-h-6 min-w-6 px-1.5 py-0.5 text-[11px]"
          >
            <IconClose size={12} />
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="kveria-l1-extract-answer-now"
          disabled={extracting}
          onClick={onAnswerNow}
          className="kveria-btn min-h-7 px-2.5 py-1 text-[11px] font-semibold"
        >
          {t.l1ExtractPromptAnswerNowButton}
        </button>
        <button
          type="button"
          data-testid="kveria-l1-extract-hits-button"
          disabled={extracting || estimating}
          onClick={onExtractHits}
          className="kveria-btn kveria-btn-primary min-h-7 px-2.5 py-1 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
        >
          {extracting ? t.l1ExtractRunningLabel : extractLabel}
        </button>
      </div>
    </section>
  );
}
