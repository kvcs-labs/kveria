import { useEffect, useId, useRef } from "react";
import type { LocaleId } from "@kveria/core";
import type { L1ExtractionBatchPlan } from "@kveria/retrieval";
import { getWorkbenchTranslations } from "@kveria/workbench-state";
import { IconShield, IconSparkles } from "./Icons.tsx";

/** Props accepted by `L1ExtractionConsentDialog`. */
export interface L1ExtractionConsentDialogProps {
  /** Whether the native modal dialog is open. */
  readonly open: boolean;
  /** Active workbench locale. */
  readonly locale: LocaleId;
  /** Human-readable scope label (`"Folder: notes/archive"`, group name, etc.). */
  readonly scopeLabel: string;
  /** Upfront dry-run plan with eligible/excluded counts and USD estimate. */
  readonly plan: L1ExtractionBatchPlan | null;
  /** True while the upfront plan is being computed. */
  readonly loading: boolean;
  /** True while an approved extraction job is executing. */
  readonly running?: boolean;
  /** Localized load/execution error message. */
  readonly error: string | null;
  /** False when no LLM provider is configured for paid extraction. */
  readonly providerConfigured?: boolean;
  /** True when the selected cloud provider is blocked by Air-Gapped mode. */
  readonly airGapBlocked?: boolean;
  /** Human-readable provider label included in the localized Air-Gap notice. */
  readonly airGapBlockedProvider?: string;
  /** Current opt-in local-only auto-extract toggle state. */
  readonly autoExtractLocalOnly?: boolean;
  /** Toggle handler; disabled automatically for paid/cloud providers. */
  readonly onAutoExtractLocalOnlyChange?: (enabled: boolean) => void;
  /** Confirms the displayed upfront cost and starts extraction. */
  readonly onConfirm: () => void;
  /** Cancels and closes without spending tokens. */
  readonly onCancel: () => void;
  /** Optional retry handler when plan estimation failed. */
  readonly onRetry?: () => void;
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

function excludedReasonLabel(
  reason: string,
  t: ReturnType<typeof getWorkbenchTranslations>,
): string {
  if (reason === "excluded_raw_code") {
    return t.l1ExtractExcludedReasonCode;
  }
  if (reason === "excluded_spreadsheet") {
    return t.l1ExtractExcludedReasonSpreadsheet;
  }
  return t.l1ExtractExcludedReasonOther;
}

/**
 * Accessible native `<dialog>` consent surface for scoped/batch L1 semantic
 * extraction. Displays scoped eligible/excluded document counts, the upfront
 * `$` estimate, excluded files, and an opt-in auto-extract toggle restricted
 * strictly to free local/intranet models (zero surprise cost).
 *
 * @param props Dialog state, upfront plan, provider flags, and consent handlers.
 * @returns Native `<dialog>` modal when open, otherwise `null`.
 */
export function L1ExtractionConsentDialog({
  open,
  locale,
  scopeLabel,
  plan,
  loading,
  running = false,
  error,
  providerConfigured = true,
  airGapBlocked = false,
  airGapBlockedProvider,
  autoExtractLocalOnly = false,
  onAutoExtractLocalOnlyChange,
  onConfirm,
  onCancel,
  onRetry,
}: L1ExtractionConsentDialogProps) {
  const t = getWorkbenchTranslations(locale);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const el = dialogRef.current;
    if (el === null || typeof window === "undefined") {
      return;
    }
    if (open) {
      if (
        el.open &&
        typeof el.matches === "function" &&
        !el.matches(":modal")
      ) {
        el.close();
      }
      if (!el.open) {
        if (typeof el.showModal === "function") {
          el.showModal();
        } else {
          el.setAttribute("open", "");
        }
      }
    } else if (el.open) {
      if (typeof el.close === "function") {
        el.close();
      } else {
        el.removeAttribute("open");
      }
    }
  }, [open]);

  if (!open) {
    return null;
  }

  const isFreeLocalModel = plan?.isFreeLocalModel === true;
  const canAutoExtract = isFreeLocalModel;
  const busy = loading || running;
  const noEligibleDocs = plan !== null && plan.totalDocuments === 0;
  const providerMissing =
    providerConfigured === false && plan?.isFreeLocalModel !== true;
  const confirmDisabled =
    busy || plan === null || noEligibleDocs || providerMissing || airGapBlocked;
  const airGapBlockedMessage = airGapBlocked
    ? t.l1ExtractAirGapBlocked.replace(
        "{provider}",
        airGapBlockedProvider ?? plan?.providerId ?? "cloud",
      )
    : null;
  const ssrOpenProp = typeof window === "undefined" ? { open: true } : {};
  const excludedDocs = plan?.excludedDocuments ?? [];
  const providerText =
    plan !== null
      ? `${plan.providerId} · ${plan.model} (${plan.providerKind})`
      : "—";
  const estimateText =
    plan !== null
      ? plan.isFreeLocalModel
        ? t.l1ExtractLocalFreeBadge
        : formatTemplate(t.l1ExtractPaidBadgeFormat, {
            min: plan.estimatedMinUsd.toFixed(4),
            max: plan.estimatedWorstCaseUsd.toFixed(4),
          })
      : "—";

  return (
    <dialog
      ref={dialogRef}
      {...ssrOpenProp}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      data-testid="kveria-l1-extract-consent-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      className="kveria-consent-dialog mx-auto my-auto w-full max-w-xl overflow-hidden border p-0"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <header
        className="flex items-center justify-between border-b px-5 py-3.5"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex items-center gap-2">
          <IconSparkles className="h-4 w-4" aria-hidden="true" />
          <h1 id={titleId} className="text-sm font-semibold">
            {t.l1ExtractDialogTitle}
          </h1>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="kveria-btn min-h-7 min-w-6 px-2.5 py-1 text-xs"
        >
          {t.l1ExtractCancelButton}
        </button>
      </header>

      <div className="space-y-3.5 p-5 text-xs">
        <p id={descriptionId} style={{ color: "var(--text-muted)" }}>
          {t.l1ExtractDialogDescription}
        </p>

        <dl
          className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div>
            <dt className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              {t.l1ExtractScopeLabel}
            </dt>
            <dd data-testid="kveria-l1-extract-scope" className="font-semibold">
              {scopeLabel}
            </dd>
          </div>
          <div>
            <dt className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              {t.l1ExtractProviderLabel}
            </dt>
            <dd
              data-testid="kveria-l1-extract-provider"
              className="font-mono text-[11px]"
            >
              {providerText}
            </dd>
          </div>
          <div>
            <dt className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              {t.l1ExtractEligibleCountLabel}
            </dt>
            <dd
              data-testid="kveria-l1-extract-eligible-count"
              className="font-semibold"
            >
              {plan !== null
                ? String(plan.totalDocuments)
                : loading
                  ? "…"
                  : "0"}
            </dd>
          </div>
          <div>
            <dt className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              {t.l1ExtractExcludedCountLabel}
            </dt>
            <dd
              data-testid="kveria-l1-extract-excluded-count"
              className="font-semibold"
            >
              {plan !== null ? String(plan.excludedCount) : loading ? "…" : "0"}
            </dd>
          </div>
        </dl>

        <div
          role="status"
          data-testid="kveria-l1-extract-estimate"
          data-cost-usd={
            plan !== null ? String(plan.estimatedWorstCaseUsd) : undefined
          }
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5"
          style={{
            backgroundColor: "var(--surface-k5-highlight)",
            borderColor: "var(--border-k5-highlight)",
          }}
        >
          <div>
            <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              {t.l1ExtractEstimateLabel}
            </div>
            <div
              data-testid="kveria-l1-extract-badge"
              className="text-base font-bold"
            >
              {loading ? t.l1ExtractPromptEstimatingLabel : estimateText}
            </div>
          </div>
          <span
            className="shrink-0"
            aria-hidden="true"
            style={{ color: "var(--status-success)" }}
          >
            <IconShield className="h-4 w-4" />
          </span>
        </div>

        {plan !== null && (
          <p
            data-testid="kveria-l1-extract-cost-note"
            className="text-[11px]"
            style={{ color: "var(--text-muted)" }}
          >
            {plan.isFreeLocalModel
              ? t.l1ExtractCostLocalNote
              : t.l1ExtractCostPaidNote}
          </p>
        )}

        {airGapBlockedMessage !== null && (
          <p
            role="alert"
            data-testid="kveria-l1-extract-airgap-blocked"
            data-error-code="AIR_GAP_BLOCKED"
            className="rounded-lg border px-3 py-2"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--status-warning)",
              color: "var(--status-warning)",
            }}
          >
            {airGapBlockedMessage}
          </p>
        )}

        {providerMissing && (
          <p
            role="alert"
            data-testid="kveria-l1-extract-no-provider"
            className="rounded-lg border px-3 py-2"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--status-danger)",
              color: "var(--status-danger)",
            }}
          >
            {t.l1ExtractNoProviderNote}
          </p>
        )}

        {noEligibleDocs && (
          <p
            role="status"
            data-testid="kveria-l1-extract-empty"
            className="rounded-lg border px-3 py-2"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-muted)",
            }}
          >
            {t.l1ExtractEmptyPlanNote}
          </p>
        )}

        <section
          aria-label={t.l1ExtractExcludedHeading}
          data-testid="kveria-l1-extract-excluded-list"
          className="space-y-1.5"
        >
          <h2
            className="text-[11px] font-semibold tracking-wide uppercase"
            style={{ color: "var(--text-muted)" }}
          >
            {t.l1ExtractExcludedHeading}
          </h2>
          {excludedDocs.length === 0 ? (
            <p style={{ color: "var(--text-muted)" }}>
              {t.l1ExtractExcludedEmpty}
            </p>
          ) : (
            <ul className="max-h-32 space-y-1 overflow-y-auto">
              {excludedDocs.slice(0, 30).map((doc) => (
                <li
                  key={doc.docId}
                  className="flex items-center justify-between gap-2 rounded border px-2.5 py-1"
                  style={{
                    backgroundColor: "var(--surface-panel)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <code className="truncate text-[11px]">
                    {doc.relativePath}
                  </code>
                  <span
                    className="shrink-0 text-[10px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {excludedReasonLabel(doc.reason, t)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {onAutoExtractLocalOnlyChange !== undefined && (
          <div
            className="flex items-start justify-between gap-3 rounded-lg border p-3"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="space-y-0.5">
              <div className="font-semibold">{t.l1ExtractAutoToggleLabel}</div>
              <p style={{ color: "var(--text-muted)" }}>
                {t.l1ExtractAutoToggleDescription}
              </p>
              {!canAutoExtract && (
                <p
                  data-testid="kveria-l1-extract-auto-disabled-note"
                  style={{ color: "var(--status-warning)" }}
                >
                  {t.l1ExtractAutoDisabledPaidNote}
                </p>
              )}
            </div>
            <button
              type="button"
              role="switch"
              data-testid="kveria-l1-extract-auto-local-toggle"
              aria-label={t.l1ExtractAutoToggleLabel}
              aria-checked={canAutoExtract && autoExtractLocalOnly}
              disabled={!canAutoExtract || !providerConfigured}
              onClick={() =>
                onAutoExtractLocalOnlyChange(!autoExtractLocalOnly)
              }
              className="min-h-7 min-w-12 rounded-full border px-3 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor:
                  canAutoExtract && autoExtractLocalOnly
                    ? "var(--accent-primary)"
                    : "var(--surface-elevated)",
                borderColor:
                  canAutoExtract && autoExtractLocalOnly
                    ? "var(--accent-primary)"
                    : "var(--border-subtle)",
                color:
                  canAutoExtract && autoExtractLocalOnly
                    ? "var(--md-on-primary)"
                    : "var(--text-primary)",
              }}
            >
              {canAutoExtract && autoExtractLocalOnly
                ? t.settingsStateOn
                : t.settingsStateOff}
            </button>
          </div>
        )}

        {error !== null && (
          <div
            role="alert"
            data-testid="kveria-l1-extract-error"
            className="rounded-lg border px-3 py-2"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--status-danger)",
              color: "var(--status-danger)",
            }}
          >
            <p>{error}</p>
            {onRetry !== undefined && (
              <button
                type="button"
                onClick={onRetry}
                className="kveria-btn mt-2 min-h-7 px-2.5 py-1 text-[11px]"
              >
                {t.l1ExtractRetryButton}
              </button>
            )}
          </div>
        )}
      </div>

      <footer
        className="flex items-center justify-end gap-2 border-t px-5 py-3"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <button
          type="button"
          autoFocus
          data-testid="kveria-l1-extract-cancel"
          onClick={onCancel}
          disabled={running}
          className="kveria-btn min-h-8 px-3.5 py-1.5 text-xs font-medium"
        >
          {t.l1ExtractCancelButton}
        </button>
        <button
          type="button"
          data-testid="kveria-l1-extract-confirm"
          onClick={onConfirm}
          disabled={confirmDisabled}
          className="kveria-btn kveria-btn-primary min-h-8 px-4 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
        >
          {running
            ? t.l1ExtractRunningLabel
            : plan !== null
              ? formatTemplate(t.l1ExtractConfirmCountFormat, {
                  count: plan.totalDocuments,
                })
              : t.l1ExtractConfirmButton}
        </button>
      </footer>
    </dialog>
  );
}
