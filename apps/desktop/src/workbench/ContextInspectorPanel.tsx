import { useEffect, useId, useMemo } from "react";
import type { CitedNoteSpan, CompactionAction } from "@kveria/storage";
import type { LocaleId } from "@kveria/core";
import type { WorkbenchState } from "../store.ts";
import { getWorkbenchTranslations } from "./i18n.ts";
import {
  IconCheck,
  IconClose,
  IconCpu,
  IconRefresh,
  IconShield,
} from "./Icons.tsx";
import type {
  AgentChatCitationItem,
  AgentContextInspectUiState,
  AgentContextSnapshotUi,
  ContextInspectPromptRevisionItem,
} from "./types.ts";

/** Props accepted by `ContextInspectorPanel`. */
export interface ContextInspectorPanelProps {
  readonly state: WorkbenchState;
  readonly sessionId?: string;
  readonly variant?: "panel" | "popover";
  readonly onJumpToCitation?: (citation: AgentChatCitationItem) => void;
  readonly onOpenStandalonePanel?: () => void;
  readonly onClosePopover?: () => void;
}

const EMPTY_INSPECTION: AgentContextInspectUiState = {
  loading: false,
  error: null,
  session: null,
  selectedTurnId: null,
  snapshot: null,
  snapshotLoading: false,
  rollbackBusyRevisionId: null,
  rollbackNotice: null,
  rollbackError: null,
};

function formatUsd(value: number | null): string {
  return value === null ? "—" : `$${value.toFixed(4)}`;
}

function sumNullableNumbers(values: readonly (number | null)[]): number | null {
  let total = 0;
  let seen = false;
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) {
      total += value;
      seen = true;
    }
  }
  return seen ? Math.round(total * 1_000_000) / 1_000_000 : null;
}

function getCompactionActionLabel(
  action: CompactionAction,
  locale: LocaleId,
): string {
  const t = getWorkbenchTranslations(locale);
  switch (action) {
    case "compact":
      return t.contextInspectorCompactionActionCompact;
    case "spill":
      return t.contextInspectorCompactionActionSpill;
    case "truncate":
      return t.contextInspectorCompactionActionTruncate;
    case "none":
    default:
      return t.contextInspectorCompactionActionNone;
  }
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

function getCitedSpans(
  snapshots: readonly AgentContextSnapshotUi[],
): readonly CitedNoteSpan[] {
  const byKey = new Map<string, CitedNoteSpan>();
  for (const snapshot of snapshots) {
    for (const span of snapshot.citedSpans) {
      const key = `${span.docId}\0${span.charStart}\0${span.charEnd}\0${span.sha256}`;
      if (!byKey.has(key)) {
        byKey.set(key, span);
      }
    }
  }
  return [...byKey.values()];
}

function isAcpSnapshot(snapshot: AgentContextSnapshotUi | null): boolean {
  return (
    snapshot !== null &&
    (snapshot.runtimeKind === "acp" || snapshot.adapterId !== null)
  );
}

function ZoneMeter(props: {
  readonly testId: string;
  readonly label: string;
  readonly bytes: number;
  readonly budgetBytes: number | null;
  readonly locale: LocaleId;
}) {
  const { testId, label, bytes, budgetBytes, locale } = props;
  const t = getWorkbenchTranslations(locale);
  const id = useId();
  const max =
    budgetBytes !== null && budgetBytes > 0 ? budgetBytes : Math.max(bytes, 1);
  const value = Math.min(Math.max(bytes, 0), max);
  const valueText =
    budgetBytes !== null && budgetBytes > 0
      ? formatTemplate(t.contextInspectorZoneBytesFormat, {
          used: bytes,
          budget: budgetBytes,
        })
      : formatTemplate(t.contextInspectorZoneUnbudgeted, { used: bytes });
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        <span
          className="font-mono text-[10px]"
          style={{ color: "var(--text-muted)" }}
        >
          {valueText}
        </span>
      </div>
      <progress
        id={id}
        data-testid={testId}
        max={max}
        value={value}
        aria-label={`${label}: ${valueText}`}
        className="h-2 w-full"
        style={{ accentColor: "var(--accent-primary)" }}
      />
    </div>
  );
}

function RevisionCard(props: {
  readonly revision: ContextInspectPromptRevisionItem;
  readonly locale: LocaleId;
  readonly redactContent: boolean;
  readonly busy: boolean;
  readonly canRollback: boolean;
  readonly onRollback: (revisionSha256: string) => void;
}) {
  const { revision, locale, redactContent, busy, canRollback, onRollback } =
    props;
  const t = getWorkbenchTranslations(locale);
  const shortSha = revision.sha256.slice(0, 12);
  const addedLines = revision.diffSummary.addedLines ?? [];
  const removedLines = revision.diffSummary.removedLines ?? [];
  const hasLineDiff =
    !redactContent && (addedLines.length > 0 || removedLines.length > 0);
  const rationaleText = redactContent
    ? revision.rationale.length > 0
      ? "[REDACTED]"
      : ""
    : revision.rationale;

  return (
    <article
      data-testid={`kveria-context-revision-${revision.sha256}`}
      className="space-y-1.5 rounded-lg border p-2.5 text-[11px]"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <code className="font-mono font-semibold" title={revision.sha256}>
          {shortSha}
        </code>
        <div className="flex flex-wrap items-center gap-1">
          {revision.isActive && (
            <span
              data-testid={`kveria-context-revision-active-${revision.sha256}`}
              className="kveria-pill-chip text-[10px]"
            >
              {t.contextInspectorRevisionActiveBadge}
            </span>
          )}
          {revision.isPinnedToSession && (
            <span
              data-testid={`kveria-context-revision-pinned-${revision.sha256}`}
              className="kveria-pill-chip text-[10px]"
            >
              {t.contextInspectorRevisionPinnedBadge}
            </span>
          )}
          {revision.isPendingBoundary && (
            <span
              data-testid={`kveria-context-revision-pending-${revision.sha256}`}
              className="kveria-pill-chip text-[10px]"
            >
              {t.contextInspectorRevisionPendingBadge}
            </span>
          )}
          <span
            className="rounded border px-1.5 py-0.5 text-[10px]"
            style={{
              borderColor: "var(--border-subtle)",
              color: "var(--text-muted)",
            }}
          >
            {revision.status} · {revision.authorKind}
          </span>
        </div>
      </div>
      {rationaleText.length > 0 && (
        <p style={{ color: "var(--text-muted)" }}>{rationaleText}</p>
      )}
      <div
        className="flex flex-wrap items-center gap-2 text-[10px]"
        style={{ color: "var(--text-muted)" }}
      >
        <span>
          {t.contextInspectorRevisionParent}:{" "}
          <code>
            {revision.parentRevisionSha256 !== null
              ? revision.parentRevisionSha256.slice(0, 12)
              : t.contextInspectorRevisionNone}
          </code>
        </span>
        <span>
          {formatTemplate(t.contextInspectorRevisionDiffFormat, {
            added: revision.diffSummary.addedCount,
            removed: revision.diffSummary.removedCount,
            unchanged: revision.diffSummary.unchangedCount,
          })}
        </span>
        <span>{revision.compiledBytes} B</span>
      </div>
      <details
        data-testid={`kveria-context-revision-diff-${revision.sha256}`}
        className="rounded border px-2 py-1.5"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <summary className="cursor-pointer text-[11px] font-medium">
          {t.contextInspectorRevisionParent} diff
        </summary>
        {hasLineDiff ? (
          <div className="mt-1.5 space-y-1 font-mono text-[10px]">
            {removedLines.map((line, index) => (
              <div
                key={`removed-${index}`}
                data-testid={`kveria-context-revision-removed-${index}`}
                style={{ color: "var(--status-danger)" }}
              >
                - {line}
              </div>
            ))}
            {addedLines.map((line, index) => (
              <div
                key={`added-${index}`}
                data-testid={`kveria-context-revision-added-${index}`}
                style={{ color: "var(--status-success)" }}
              >
                + {line}
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-1.5 space-y-1">
            {redactContent ? (
              <p
                data-testid={`kveria-context-revision-rules-hidden-${revision.sha256}`}
                className="text-[10px]"
                style={{ color: "var(--text-muted)" }}
              >
                {t.contextInspectorRevisionRulesHidden}
              </p>
            ) : (
              <pre className="whitespace-pre-wrap font-mono text-[10px]">
                {revision.rules.join("\n")}
              </pre>
            )}
          </div>
        )}
      </details>
      {revision.status === "approved" && canRollback && (
        <button
          type="button"
          data-testid={`kveria-context-revision-rollback-${revision.sha256}`}
          disabled={busy}
          onClick={() => onRollback(revision.sha256)}
          className="kveria-btn px-2 py-0.5 text-[10px] font-semibold"
        >
          {t.contextInspectorRevisionRollback}
        </button>
      )}
    </article>
  );
}

/**
 * Two-layer **Context Inspector** surfaced from the Agent Panel usage/status
 * badge popover and as a standalone `@kveria/panel-wm` panel:
 *
 * - **Layer 1 (default)**: Plain-language cited note spans, estimated vs.
 *   actual cost, and cache-hit savings for both Built-in Agent and ACP.
 * - **Layer 2 (expandable audit)**: Built-in Zone 1a / 1b / 2 / 3 byte meters
 *   against budgets, `zone1Sha256`, pinned prompt revision diffs and rollback,
 *   per-turn compaction timeline, local estimate vs. provider-reported
 *   `cached_tokens`, and a collapsed raw prompt preview. ACP sessions show an
 *   honest Vault/MCP activity summary instead of fabricated byte telemetry.
 * - **Redact Content toggle**: Fail-closed server-side redaction toggle with a
 *   display-side guard for screen sharing and bug reports.
 *
 * @param props Workbench store state, target session, and popover callbacks.
 * @returns Accessible two-layer Context Inspector section.
 */
export function ContextInspectorPanel({
  state,
  sessionId,
  variant = "panel",
  onJumpToCitation,
  onOpenStandalonePanel,
  onClosePopover,
}: ContextInspectorPanelProps) {
  const t = getWorkbenchTranslations(state.locale);
  const effectiveSessionId = sessionId ?? state.activeAgentSessionId;
  const inspection =
    state.contextInspectBySessionId[effectiveSessionId] ?? EMPTY_INSPECTION;
  const redactContent = state.contextInspectRedactContent;
  const loadContextInspection = state.loadContextInspection;

  useEffect(() => {
    void loadContextInspection(effectiveSessionId);
  }, [effectiveSessionId, loadContextInspection]);

  const sessionResult = inspection.session;
  const snapshots = useMemo(
    () => sessionResult?.snapshots ?? [],
    [sessionResult],
  );
  const selectedTurnId =
    inspection.selectedTurnId ??
    snapshots[snapshots.length - 1]?.turnId ??
    null;
  const selectedSnapshot =
    (inspection.snapshot?.snapshot.turnId === selectedTurnId
      ? inspection.snapshot.snapshot
      : snapshots.find((snapshot) => snapshot.turnId === selectedTurnId)) ??
    snapshots[snapshots.length - 1] ??
    null;
  const snapshotResult =
    inspection.snapshot?.snapshot.turnId === selectedTurnId
      ? inspection.snapshot
      : null;
  const runtimeIsAcp =
    isAcpSnapshot(selectedSnapshot) ||
    snapshots.some((snapshot) => snapshot.runtimeKind === "acp");
  const localeId = useId();

  const costSummary = useMemo(() => {
    const estimatedCostUsd = sumNullableNumbers(
      snapshots.map((snapshot) => snapshot.estimatedCostUsd),
    );
    const actualCostUsd = sumNullableNumbers(
      snapshots.map((snapshot) => snapshot.actualCostUsd),
    );
    const cacheHitSavingsUsd = sumNullableNumbers(
      snapshots.map((snapshot) => snapshot.cacheHitSavingsUsd),
    );
    const reportedInputTokens = sumNullableNumbers(
      snapshots.map((snapshot) => snapshot.inputTokens),
    );
    const reportedCachedTokens = sumNullableNumbers(
      snapshots.map((snapshot) => snapshot.cachedTokens),
    );
    const reportedOutputTokens = sumNullableNumbers(
      snapshots.map((snapshot) => snapshot.outputTokens),
    );
    const hasLocalFree = snapshots.some(
      (snapshot) =>
        snapshot.billingMode === "local-free" ||
        snapshot.billingMode === "intranet-free",
    );
    return {
      estimatedCostUsd,
      actualCostUsd,
      cacheHitSavingsUsd,
      reportedInputTokens,
      reportedCachedTokens,
      reportedOutputTokens,
      hasLocalFree,
    };
  }, [snapshots]);

  const citedSpans = useMemo(() => getCitedSpans(snapshots), [snapshots]);

  const jumpToSpan = (span: CitedNoteSpan): void => {
    const citation: AgentChatCitationItem = {
      id: `ctx-${span.docId}-${span.charStart}-${span.charEnd}`,
      title: span.title,
      sourcePath: span.title,
      quote: "",
      quoteSha256: span.sha256,
      charStart: span.charStart,
      charEnd: span.charEnd,
      docId: span.docId,
    };
    if (onJumpToCitation !== undefined) {
      onJumpToCitation(citation);
    } else {
      state.jumpToAgentCitation(citation);
    }
  };

  const estimatedCostDisplay =
    costSummary.estimatedCostUsd !== null
      ? formatUsd(costSummary.estimatedCostUsd)
      : costSummary.hasLocalFree
        ? t.contextInspectorLocalFree
        : t.contextInspectorNotReported;

  let actualCostDisplay = t.contextInspectorNoCostData;
  if (runtimeIsAcp) {
    actualCostDisplay =
      costSummary.actualCostUsd !== null
        ? formatUsd(costSummary.actualCostUsd)
        : t.contextInspectorAcpManaged;
  } else if (costSummary.actualCostUsd !== null) {
    actualCostDisplay = formatUsd(costSummary.actualCostUsd);
  } else if (costSummary.hasLocalFree) {
    actualCostDisplay = t.contextInspectorLocalFree;
  }

  const cacheSavingsDisplay =
    costSummary.cacheHitSavingsUsd !== null
      ? formatUsd(costSummary.cacheHitSavingsUsd)
      : runtimeIsAcp
        ? t.contextInspectorAcpManaged
        : t.contextInspectorNotReported;

  const cacheTokensText =
    costSummary.reportedInputTokens !== null ||
    costSummary.reportedCachedTokens !== null
      ? formatTemplate(t.contextInspectorCachedTokensFormat, {
          cached: costSummary.reportedCachedTokens ?? 0,
          input: costSummary.reportedInputTokens ?? 0,
        })
      : t.contextInspectorNotReported;

  const cacheRatioPercent =
    costSummary.reportedInputTokens !== null &&
    costSummary.reportedInputTokens > 0 &&
    costSummary.reportedCachedTokens !== null
      ? Math.round(
          (costSummary.reportedCachedTokens / costSummary.reportedInputTokens) *
            1000,
        ) / 10
      : null;

  const pinnedRevisionSha =
    sessionResult?.pinnedPromptRevisionSha256 ??
    selectedSnapshot?.pinnedRevisionId ??
    null;
  const activeRevisionSha = sessionResult?.activePromptRevisionSha256 ?? null;
  const pendingRevisionSha =
    sessionResult?.pendingBoundaryRevisionSha256 ?? null;
  const promptRevisions = sessionResult?.promptRevisions ?? [];
  const compactionLogs = sessionResult?.compactionLogs ?? [];
  const rawPreview = snapshotResult?.snapshot.rawPreview ?? null;

  const layer1Id = `${localeId}-layer1`;
  const layer2Title = `${localeId}-layer2-title`;

  return (
    <section
      aria-label={t.contextInspectorTitle}
      data-testid="kveria-context-inspector"
      data-variant={variant}
      className={
        variant === "popover"
          ? "space-y-3 text-xs"
          : "min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs"
      }
      style={
        variant === "popover"
          ? { color: "var(--text-primary)" }
          : {
              backgroundColor: "var(--surface-panel)",
              color: "var(--text-primary)",
            }
      }
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">{t.contextInspectorTitle}</h2>
          <span
            data-testid="kveria-context-runtime-badge"
            className="kveria-pill-chip text-[10px] font-medium"
          >
            <IconCpu size={11} />
            <span>
              {runtimeIsAcp
                ? t.contextInspectorRuntimeAcp
                : t.contextInspectorRuntimeBuiltin}
            </span>
          </span>
          <span
            data-testid="kveria-context-redact-state"
            className="kveria-pill-chip text-[10px] font-medium"
            style={{
              borderColor: redactContent
                ? "var(--status-success)"
                : "var(--status-warning)",
              color: redactContent
                ? "var(--status-success)"
                : "var(--status-warning)",
            }}
          >
            <IconShield size={11} />
            <span>
              {redactContent
                ? t.contextInspectorRedactedOn
                : t.contextInspectorRedactedOff}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            role="switch"
            aria-checked={redactContent}
            data-testid="kveria-context-redact-toggle"
            onClick={() => {
              void state.setContextInspectRedactContent(
                !redactContent,
                effectiveSessionId,
              );
            }}
            className="kveria-pill-chip min-h-7 text-[11px] font-medium"
            style={{
              borderColor: redactContent
                ? "var(--accent-primary)"
                : "var(--border-subtle)",
            }}
          >
            <span aria-hidden="true">{redactContent ? "●" : "○"}</span>
            <span>{t.contextInspectorRedactToggle}</span>
          </button>
          <button
            type="button"
            aria-label={t.contextInspectorRefresh}
            title={t.contextInspectorRefresh}
            data-testid="kveria-context-refresh"
            onClick={() => {
              void state.loadContextInspection(effectiveSessionId);
            }}
            className="kveria-btn min-h-7 px-2 py-1 text-[11px]"
          >
            <IconRefresh size={12} />
          </button>
          {onOpenStandalonePanel !== undefined && (
            <button
              type="button"
              data-testid="kveria-context-open-standalone"
              onClick={onOpenStandalonePanel}
              className="kveria-btn min-h-7 px-2 py-1 text-[11px] font-medium"
            >
              {t.contextInspectorOpenStandalone}
            </button>
          )}
          {onClosePopover !== undefined && (
            <button
              type="button"
              aria-label={t.contextInspectorClose}
              title={t.contextInspectorClose}
              data-testid="kveria-context-close-popover"
              onClick={onClosePopover}
              className="kveria-btn min-h-7 px-2 py-1 text-[11px]"
            >
              <IconClose size={12} />
            </button>
          )}
        </div>
      </header>

      {inspection.error !== null && (
        <p
          role="alert"
          data-testid="kveria-context-error"
          className="rounded-lg border px-2.5 py-1.5 text-[11px]"
          style={{
            borderColor: "var(--status-danger)",
            color: "var(--status-danger)",
          }}
        >
          {inspection.error}
        </p>
      )}

      {inspection.loading && sessionResult === null ? (
        <p
          data-testid="kveria-context-loading"
          role="status"
          style={{ color: "var(--text-muted)" }}
        >
          {t.contextInspectorLoading}
        </p>
      ) : sessionResult === null ? (
        <p
          data-testid="kveria-context-empty"
          style={{ color: "var(--text-muted)" }}
        >
          {t.contextInspectorEmpty}
        </p>
      ) : (
        <>
          <section
            aria-labelledby={layer1Id}
            data-testid="kveria-context-layer1"
            className="kveria-card space-y-2.5 p-3"
          >
            <div>
              <h3 id={layer1Id} className="text-xs font-semibold">
                {t.contextInspectorLayer1Title}
              </h3>
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                {t.contextInspectorLayer1Subtitle}
              </p>
            </div>

            <dl className="grid grid-cols-3 gap-2 text-[11px]">
              <div
                data-testid="kveria-context-estimated-cost"
                className="rounded border p-2"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <dt style={{ color: "var(--text-muted)" }}>
                  {t.contextInspectorEstimatedCost}
                </dt>
                <dd className="font-mono font-semibold">
                  {estimatedCostDisplay}
                </dd>
              </div>
              <div
                data-testid="kveria-context-actual-cost"
                className="rounded border p-2"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <dt style={{ color: "var(--text-muted)" }}>
                  {t.contextInspectorActualCost}
                </dt>
                <dd className="font-mono font-semibold">{actualCostDisplay}</dd>
                {runtimeIsAcp && (
                  <div
                    data-testid="kveria-context-acp-billing-badge"
                    className="text-[10px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {t.contextInspectorAcpReportedUsage}
                  </div>
                )}
              </div>
              <div
                data-testid="kveria-context-cache-savings"
                className="rounded border p-2"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <dt style={{ color: "var(--text-muted)" }}>
                  {t.contextInspectorCacheSavings}
                </dt>
                <dd className="font-mono font-semibold">
                  {cacheSavingsDisplay}
                </dd>
              </div>
            </dl>

            <div
              data-testid="kveria-context-cache-tokens"
              className="text-[11px]"
              style={{ color: "var(--text-muted)" }}
            >
              {cacheTokensText}
              {cacheRatioPercent !== null && (
                <>
                  {" · "}
                  {formatTemplate(t.contextInspectorCacheRatioFormat, {
                    percent: cacheRatioPercent,
                  })}
                </>
              )}
            </div>

            <div className="space-y-1.5">
              <h4 className="text-[11px] font-semibold">
                {formatTemplate(t.contextInspectorCitedSpansHeading, {
                  count: citedSpans.length,
                })}
              </h4>
              {citedSpans.length === 0 ? (
                <p
                  className="text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {t.contextInspectorCitedSpansEmpty}
                </p>
              ) : (
                <ul className="space-y-1">
                  {citedSpans.map((span, index) => (
                    <li
                      key={`${span.docId}-${span.charStart}-${span.charEnd}-${index}`}
                      data-testid={`kveria-context-cited-span-${index}`}
                      className="flex flex-wrap items-center justify-between gap-1.5 rounded border px-2 py-1 text-[11px]"
                      style={{
                        backgroundColor: "var(--surface-elevated)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        <strong>{span.title}</strong>
                        <code className="ml-1.5 font-mono text-[10px] opacity-75">
                          [{span.charStart}..{span.charEnd}]
                        </code>
                        <code className="ml-1.5 font-mono text-[10px] opacity-60">
                          {span.sha256.slice(0, 10)}
                        </code>
                      </span>
                      <button
                        type="button"
                        data-testid={`kveria-context-cited-span-jump-${index}`}
                        onClick={() => jumpToSpan(span)}
                        className="kveria-btn px-2 py-0.5 text-[10px] font-semibold"
                      >
                        {t.agentCitationJumpButton}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <details
            aria-labelledby={layer2Title}
            data-testid="kveria-context-layer2"
            className="kveria-card space-y-2.5 p-3"
          >
            <summary className="cursor-pointer space-y-0.5">
              <span id={layer2Title} className="block text-xs font-semibold">
                {t.contextInspectorLayer2Title}
              </span>
              <span
                className="block text-[11px]"
                style={{ color: "var(--text-muted)" }}
              >
                {t.contextInspectorLayer2Subtitle}
              </span>
            </summary>

            <div className="mt-2.5 space-y-3">
              {snapshots.length > 0 && (
                <div
                  role="group"
                  aria-label={t.contextInspectorTurnSelectorLabel}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {snapshots.map((snapshot, index) => {
                    const selected = snapshot.turnId === selectedTurnId;
                    return (
                      <button
                        key={snapshot.id}
                        type="button"
                        data-testid={`kveria-context-turn-${index + 1}`}
                        data-turn-id={snapshot.turnId}
                        aria-pressed={selected}
                        onClick={() => {
                          void state.selectContextInspectTurn(
                            snapshot.turnId,
                            effectiveSessionId,
                          );
                        }}
                        className="kveria-pill-chip text-[10px] font-medium"
                        data-active={selected ? "true" : "false"}
                      >
                        {formatTemplate(t.contextInspectorTurnButtonFormat, {
                          turn: index + 1,
                        })}
                      </button>
                    );
                  })}
                  {inspection.snapshotLoading && (
                    <span
                      role="status"
                      className="text-[10px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {t.contextInspectorLoading}
                    </span>
                  )}
                </div>
              )}

              {runtimeIsAcp ? (
                <section
                  aria-label={t.contextInspectorAcpActivityHeading}
                  data-testid="kveria-context-acp-activity"
                  className="space-y-1.5 rounded-lg border p-2.5 text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-elevated)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <p
                    data-testid="kveria-context-acp-layer2-notice"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {t.contextInspectorAcpLayer2Notice}
                  </p>
                  <h4 className="font-semibold">
                    {t.contextInspectorAcpActivityHeading}
                  </h4>
                  <div>
                    {t.contextInspectorAcpAdapterLabel}:{" "}
                    <code>{selectedSnapshot?.adapterId ?? "—"}</code>
                  </div>
                  <div>
                    {formatTemplate(t.contextInspectorAcpTouchedDocsFormat, {
                      count: citedSpans.length,
                    })}
                  </div>
                  <div>
                    {formatTemplate(t.contextInspectorAcpToolActivityFormat, {
                      count: snapshotResult?.toolCalls.length ?? 0,
                    })}
                  </div>
                  <div>
                    {t.contextInspectorProviderCachedTokens}:{" "}
                    <code>
                      {selectedSnapshot?.cachedTokens !== null &&
                      selectedSnapshot?.cachedTokens !== undefined
                        ? selectedSnapshot.cachedTokens
                        : t.contextInspectorNotReported}
                    </code>
                  </div>
                </section>
              ) : (
                <>
                  <section
                    aria-label={t.contextInspectorZoneMetersHeading}
                    data-testid="kveria-context-zone-meters"
                    className="space-y-2 rounded-lg border p-2.5"
                    style={{
                      backgroundColor: "var(--surface-elevated)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <h4 className="text-[11px] font-semibold">
                      {t.contextInspectorZoneMetersHeading}
                    </h4>
                    {selectedSnapshot !== null ? (
                      <>
                        <ZoneMeter
                          testId="kveria-context-zone1a-meter"
                          label={t.contextInspectorZone1a}
                          bytes={selectedSnapshot.zone1aBytes}
                          budgetBytes={selectedSnapshot.zone1BudgetBytes}
                          locale={state.locale}
                        />
                        <ZoneMeter
                          testId="kveria-context-zone1b-meter"
                          label={t.contextInspectorZone1b}
                          bytes={selectedSnapshot.zone1bBytes}
                          budgetBytes={selectedSnapshot.zone1BudgetBytes}
                          locale={state.locale}
                        />
                        <ZoneMeter
                          testId="kveria-context-zone2-meter"
                          label={t.contextInspectorZone2}
                          bytes={selectedSnapshot.zone2Bytes}
                          budgetBytes={selectedSnapshot.zone2BudgetBytes}
                          locale={state.locale}
                        />
                        <ZoneMeter
                          testId="kveria-context-zone3-meter"
                          label={t.contextInspectorZone3}
                          bytes={selectedSnapshot.zone3Bytes}
                          budgetBytes={selectedSnapshot.zone3BudgetBytes}
                          locale={state.locale}
                        />
                        <div
                          className="text-[10px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {t.contextInspectorZone1Sha}:{" "}
                          <code
                            data-testid="kveria-context-zone1-sha256"
                            className="break-all font-mono"
                          >
                            {selectedSnapshot.zone1Sha256 ??
                              t.contextInspectorNotReported}
                          </code>
                        </div>
                      </>
                    ) : (
                      <p
                        className="text-[11px]"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {t.contextInspectorNotReported}
                      </p>
                    )}
                  </section>

                  <section
                    aria-label={t.contextInspectorRevisionHeading}
                    data-testid="kveria-context-revisions"
                    className="space-y-2"
                  >
                    <h4 className="text-[11px] font-semibold">
                      {t.contextInspectorRevisionHeading}
                    </h4>
                    <dl className="grid gap-1 text-[10px]">
                      <div className="flex flex-wrap gap-1.5">
                        <dt style={{ color: "var(--text-muted)" }}>
                          {t.contextInspectorPinnedRevision}:
                        </dt>
                        <dd>
                          <code
                            data-testid="kveria-context-pinned-revision"
                            title={pinnedRevisionSha ?? undefined}
                          >
                            {pinnedRevisionSha !== null
                              ? pinnedRevisionSha.slice(0, 12)
                              : t.contextInspectorRevisionNone}
                          </code>
                        </dd>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <dt style={{ color: "var(--text-muted)" }}>
                          {t.contextInspectorActiveRevision}:
                        </dt>
                        <dd>
                          <code data-testid="kveria-context-active-revision">
                            {activeRevisionSha !== null
                              ? activeRevisionSha.slice(0, 12)
                              : t.contextInspectorRevisionNone}
                          </code>
                        </dd>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <dt style={{ color: "var(--text-muted)" }}>
                          {t.contextInspectorPendingRevision}:
                        </dt>
                        <dd>
                          <code data-testid="kveria-context-pending-revision">
                            {pendingRevisionSha !== null
                              ? pendingRevisionSha.slice(0, 12)
                              : t.contextInspectorRevisionNone}
                          </code>
                        </dd>
                      </div>
                    </dl>

                    {inspection.rollbackNotice !== null && (
                      <p
                        role="status"
                        data-testid="kveria-context-rollback-notice"
                        className="flex items-center gap-1 rounded border px-2 py-1 text-[11px]"
                        style={{
                          borderColor: "var(--status-success)",
                          color: "var(--status-success)",
                        }}
                      >
                        <IconCheck size={11} />
                        <span>{inspection.rollbackNotice}</span>
                      </p>
                    )}
                    {inspection.rollbackError !== null && (
                      <p
                        role="alert"
                        data-testid="kveria-context-rollback-error"
                        className="rounded border px-2 py-1 text-[11px]"
                        style={{
                          borderColor: "var(--status-danger)",
                          color: "var(--status-danger)",
                        }}
                      >
                        {inspection.rollbackError}
                      </p>
                    )}

                    {promptRevisions.length === 0 ? (
                      <p
                        className="text-[11px]"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {t.contextInspectorRevisionNone}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {promptRevisions.map((revision) => (
                          <RevisionCard
                            key={revision.sha256}
                            revision={revision}
                            locale={state.locale}
                            redactContent={redactContent}
                            busy={
                              inspection.rollbackBusyRevisionId ===
                              revision.sha256
                            }
                            canRollback={
                              revision.status === "approved" &&
                              !(revision.isActive && revision.isPinnedToSession)
                            }
                            onRollback={(revisionSha256) => {
                              void state.rollbackContextPromptRevision(
                                revisionSha256,
                                effectiveSessionId,
                              );
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </section>

                  <section
                    aria-label={t.contextInspectorCompactionTimelineHeading}
                    className="space-y-1.5"
                  >
                    <h4 className="text-[11px] font-semibold">
                      {t.contextInspectorCompactionTimelineHeading}
                    </h4>
                    {compactionLogs.length === 0 ? (
                      <p
                        className="text-[11px]"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {t.contextInspectorCompactionEmpty}
                      </p>
                    ) : (
                      <ol
                        data-testid="kveria-context-compaction-timeline"
                        className="space-y-1.5 text-[11px]"
                      >
                        {compactionLogs.map((log) => (
                          <li
                            key={log.id}
                            data-testid={`kveria-context-compaction-${log.id}`}
                            className="rounded border p-2"
                            style={{
                              backgroundColor: "var(--surface-elevated)",
                              borderColor: "var(--border-subtle)",
                            }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="font-semibold">
                                {getCompactionActionLabel(
                                  log.compactionAction,
                                  state.locale,
                                )}
                              </span>
                              <code className="font-mono text-[10px] opacity-75">
                                {log.turnId}
                              </code>
                            </div>
                            <div
                              className="text-[10px]"
                              style={{ color: "var(--text-muted)" }}
                            >
                              {formatTemplate(
                                t.contextInspectorCompactionSummaryFormat,
                                {
                                  before: log.bytesBefore,
                                  after: log.bytesAfter,
                                  freed: log.freedBytes,
                                },
                              )}
                            </div>
                            <div
                              className="text-[10px]"
                              style={{ color: "var(--text-muted)" }}
                            >
                              Z1 {log.zone1Bytes} B · Z2 {log.zone2Bytes} B · Z3{" "}
                              {log.zone3Bytes} B · spills {log.spilledBlobCount}
                              {log.cachedTokens !== null
                                ? ` · cached ${log.cachedTokens}`
                                : ""}
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </section>
                </>
              )}

              <section
                aria-label={t.contextInspectorCacheComparisonHeading}
                className="space-y-1.5"
              >
                <h4 className="text-[11px] font-semibold">
                  {t.contextInspectorCacheComparisonHeading}
                </h4>
                <dl
                  data-testid="kveria-context-cache-comparison"
                  className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]"
                >
                  <div>
                    <dt style={{ color: "var(--text-muted)" }}>
                      {t.contextInspectorEstimatedInputTokens}
                    </dt>
                    <dd
                      data-testid="kveria-context-estimated-input-tokens"
                      className="font-mono"
                    >
                      {selectedSnapshot?.estimatedInputTokens ?? 0}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ color: "var(--text-muted)" }}>
                      {t.contextInspectorProviderCachedTokens}
                    </dt>
                    <dd
                      data-testid="kveria-context-provider-cached-tokens"
                      className="font-mono"
                    >
                      {selectedSnapshot?.cachedTokens ??
                        t.contextInspectorNotReported}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ color: "var(--text-muted)" }}>
                      {t.contextInspectorProviderInputTokens}
                    </dt>
                    <dd className="font-mono">
                      {selectedSnapshot?.inputTokens ??
                        t.contextInspectorNotReported}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ color: "var(--text-muted)" }}>
                      {t.contextInspectorProviderOutputTokens}
                    </dt>
                    <dd className="font-mono">
                      {selectedSnapshot?.outputTokens ??
                        t.contextInspectorNotReported}
                    </dd>
                  </div>
                </dl>
              </section>

              <section
                aria-label={t.contextInspectorSnapshotMetadataHeading}
                data-testid="kveria-context-snapshot-metadata"
                className="space-y-1.5 text-[11px]"
              >
                <h4 className="font-semibold">
                  {t.contextInspectorSnapshotMetadataHeading}
                </h4>
                {selectedSnapshot !== null && (
                  <div
                    className="space-y-1"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {runtimeIsAcp ? (
                      <div data-testid="kveria-context-acp-no-byte-telemetry">
                        {t.contextInspectorAcpNoByteTelemetry}
                      </div>
                    ) : (
                      <div data-testid="kveria-context-byte-counts">
                        {formatTemplate(t.contextInspectorByteCountsFormat, {
                          bytes: selectedSnapshot.zone1Bytes,
                          hash:
                            selectedSnapshot.zone1Sha256?.slice(0, 16) ??
                            t.contextInspectorNotReported,
                        })}
                      </div>
                    )}
                    <div>
                      {t.contextInspectorCitedSpansHeading.replace(
                        "{count}",
                        String(selectedSnapshot.citedSpans.length),
                      )}
                    </div>
                    <div>
                      {t.contextInspectorToolCallsHeading.replace(
                        "{count}",
                        String(snapshotResult?.toolCalls.length ?? 0),
                      )}
                      {snapshotResult !== null &&
                        snapshotResult.toolCalls.length > 0 && (
                          <span>
                            {": "}
                            {snapshotResult.toolCalls
                              .map((toolCall) => toolCall.toolName)
                              .join(", ")}
                          </span>
                        )}
                    </div>
                    <div>
                      {t.contextInspectorContextRefsHeading.replace(
                        "{count}",
                        String(snapshotResult?.contextRefs.length ?? 0),
                      )}
                    </div>
                  </div>
                )}
              </section>

              <section className="space-y-1.5">
                <h4 className="text-[11px] font-semibold">
                  {t.contextInspectorRawTextHeading}
                </h4>
                {redactContent ? (
                  <p
                    data-testid="kveria-context-raw-redacted"
                    className="text-[11px]"
                    style={{ color: "var(--status-success)" }}
                  >
                    {t.contextInspectorRawTextRedacted}
                  </p>
                ) : rawPreview !== null && rawPreview !== undefined ? (
                  <p
                    data-testid="kveria-context-raw-available"
                    className="text-[11px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {t.contextInspectorRawTextCollapsedHint}
                  </p>
                ) : (
                  <p
                    data-testid="kveria-context-raw-missing"
                    className="text-[11px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {t.contextInspectorRawTextMissing}
                  </p>
                )}
                {!redactContent &&
                  rawPreview !== null &&
                  rawPreview !== undefined && (
                    <details
                      data-testid="kveria-context-raw-preview"
                      className="rounded border p-2 text-[11px]"
                      style={{
                        backgroundColor: "var(--surface-elevated)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <summary className="cursor-pointer font-medium">
                        {t.contextInspectorRawTextHeading} ·{" "}
                        {t.contextInspectorRawTextCollapsedHint}
                      </summary>
                      <div className="mt-2 space-y-2">
                        {rawPreview.compiledPromptText !== undefined && (
                          <div>
                            <div className="font-semibold">
                              compiledPromptText
                            </div>
                            <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[10px]">
                              {rawPreview.compiledPromptText}
                            </pre>
                          </div>
                        )}
                        {(
                          [
                            ["zone1aText", rawPreview.zone1aText],
                            ["zone1bText", rawPreview.zone1bText],
                            ["zone2Text", rawPreview.zone2Text],
                            ["zone3Text", rawPreview.zone3Text],
                          ] as const
                        ).map(([label, text]) => (
                          <div key={label}>
                            <div className="font-semibold">{label}</div>
                            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[10px]">
                              {text}
                            </pre>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
              </section>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
