import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import type {
  LocaleId,
  ProfileConfig,
  VaultCoverageTier,
  VaultGrepMatch,
  VaultGrepMode,
  VaultGrepResult,
} from "@kveria/core";
import {
  DEFAULT_QCCE_MAX_CARDS,
  getWorkbenchTranslations,
  type EvidenceCard,
  type VaultSearchTier,
} from "@kveria/workbench-state";
import { EvidenceCardListItem } from "./EvidenceInspector.tsx";
import { renderGrepLineHighlight } from "./fuzzy-highlight.tsx";
import { IconSearch, IconSparkles } from "./Icons.tsx";
import { QcceEvidenceControls } from "./QcceEvidenceControls.tsx";

/** Props accepted by `VaultGrepDialog`. */
export interface VaultGrepDialogProps {
  readonly open: boolean;
  readonly locale: LocaleId;
  readonly query: string;
  readonly mode: VaultGrepMode;
  readonly caseSensitive: boolean;
  readonly wholeWord?: boolean;
  readonly sourceId?: string;
  readonly availableSources?: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
  }>;
  readonly includeGlobs?: string;
  readonly excludeGlobs?: string;
  readonly maxMatches?: number;
  readonly contextLines?: number;
  readonly history?: readonly string[];
  readonly pinnedQuery?: string | null;
  readonly loading: boolean;
  readonly loadingMore?: boolean;
  readonly error: string | null;
  readonly result: VaultGrepResult | null;
  readonly onClose: () => void;
  readonly onQueryChange: (query: string) => void;
  readonly onModeChange: (mode: VaultGrepMode) => void;
  readonly onCaseSensitiveChange: (caseSensitive: boolean) => void;
  readonly onWholeWordChange?: (wholeWord: boolean) => void;
  readonly onSourceIdChange?: (sourceId: string) => void;
  readonly onIncludeGlobsChange?: (globs: string) => void;
  readonly onExcludeGlobsChange?: (globs: string) => void;
  readonly onMaxMatchesChange?: (maxMatches: number) => void;
  readonly onContextLinesChange?: (contextLines: number) => void;
  readonly onClearHistory?: () => void;
  readonly onPinResults?: () => void;
  readonly onLoadMore?: () =>
    Promise<void> | Promise<VaultGrepResult | null> | void;
  readonly onSearch: (overrides?: {
    readonly pattern?: string;
    readonly mode?: VaultGrepMode;
    readonly caseSensitive?: boolean;
    readonly wholeWord?: boolean;
    readonly sourceId?: string;
    readonly includeGlobs?: string;
    readonly excludeGlobs?: string;
    readonly maxMatches?: number;
    readonly contextLines?: number;
    readonly recordHistory?: boolean;
  }) => Promise<void> | Promise<VaultGrepResult | null> | void;
  readonly onSelectMatch: (
    match: VaultGrepMatch,
    openInNewTab?: boolean,
  ) => void;
  readonly searchTier?: VaultSearchTier;
  readonly onSearchTierChange?: (tier: VaultSearchTier) => void;
  readonly onOpenQuickOpen?: () => void;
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
  readonly qcceCards?: readonly EvidenceCard[];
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
  readonly onJumpToEvidenceCard?: (cardId: string) => void;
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
 * Native modal `<dialog>` for the unified Vault Search surface (`Mod+Shift+F`
 * Exact Text Grep + `Ctrl+K` Ask Vault QCCE Evidence Search + Quick Open switch),
 * supporting literal/regex grep, case-sensitivity, bounded match diagnostics,
 * local `$0` QCCE retrieval, L0 fallback disclosure, Option 4A filters, AI
 * synthesis handoff, and click/keyboard jump-to-location.
 *
 * @param props Visibility, active tier, grep/QCCE state, and jump/synthesis handlers.
 * @returns Native `<dialog>` unified Vault Search overlay.
 */
export function VaultGrepDialog({
  open,
  locale,
  query,
  mode,
  caseSensitive,
  wholeWord = false,
  sourceId = "",
  availableSources = [],
  includeGlobs = "",
  excludeGlobs = "",
  maxMatches = 200,
  contextLines = 0,
  history = [],
  pinnedQuery = null,
  loading,
  loadingMore = false,
  error,
  result,
  onClose,
  onQueryChange,
  onModeChange,
  onCaseSensitiveChange,
  onWholeWordChange,
  onSourceIdChange,
  onIncludeGlobsChange,
  onExcludeGlobsChange,
  onMaxMatchesChange,
  onContextLinesChange,
  onClearHistory,
  onPinResults,
  onLoadMore,
  onSearch,
  onSelectMatch,
  searchTier = "grep",
  onSearchTierChange,
  onOpenQuickOpen,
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
  qcceCards = [],
  profile = null,
  airGapped = false,
  onQcceQueryChange,
  onQcceAsOfInputChange,
  onQcceMaxCardsChange,
  onRunQcceQuery,
  onJumpToEvidenceCard,
  onSynthesizeWithAi,
  qcceUnextractedHitCount = 0,
  qcceExtractHitEstimateBadge = null,
  qcceExtractHitEstimating = false,
  qcceExtractHitsLoading = false,
  qcceExtractPromptDismissed = false,
  onQcceAnswerNowFromL0,
  onQcceExtractHitDocs,
  onQcceDismissExtractPrompt,
}: VaultGrepDialogProps) {
  const t = getWorkbenchTranslations(locale);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const qcceInputRef = useRef<HTMLInputElement | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleId = useId();
  const inputId = useId();
  const [activeIndex, setActiveIndex] = useState(0);
  const [groupByFile, setGroupByFile] = useState(true);
  const [collapsedFiles, setCollapsedFiles] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [qcceFilterOpen, setQcceFilterOpen] = useState(false);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const el = dialogRef.current;
    if (el === null || typeof window === "undefined") {
      return;
    }
    if (open) {
      setActiveIndex(0);
      setQcceFilterOpen(false);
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
      if (searchTier === "qcce") {
        qcceInputRef.current?.focus();
      } else {
        inputRef.current?.focus();
      }
    } else {
      setQcceFilterOpen(false);
      if (el.open) {
        if (typeof el.close === "function") {
          el.close();
        } else {
          el.removeAttribute("open");
        }
      }
    }
  }, [open, searchTier]);

  const matches = result?.matches ?? [];
  const clampedIndex =
    matches.length === 0
      ? 0
      : Math.max(0, Math.min(matches.length - 1, activeIndex));

  const hasMoreMatches =
    result !== null &&
    (result.hasMore === true ||
      (result.truncated && matches.length < result.totalMatches));
  const remainingMatches =
    result !== null ? Math.max(0, result.totalMatches - matches.length) : 0;

  const groupedMatches: Array<{
    readonly fileKey: string;
    readonly label: string;
    readonly items: ReadonlyArray<{
      readonly match: VaultGrepMatch;
      readonly idx: number;
    }>;
  }> = [];
  if (groupByFile && matches.length > 0) {
    const bucketMap = new Map<
      string,
      {
        readonly fileKey: string;
        readonly label: string;
        items: Array<{ readonly match: VaultGrepMatch; readonly idx: number }>;
      }
    >();
    matches.forEach((match, idx) => {
      const fileKey = `${match.sourceRefId}:${match.relativePath}`;
      let bucket = bucketMap.get(fileKey);
      if (bucket === undefined) {
        bucket = { fileKey, label: fileKey, items: [] };
        bucketMap.set(fileKey, bucket);
        groupedMatches.push(bucket);
      }
      bucket.items.push({ match, idx });
    });
  }

  const toggleFileGroup = (fileKey: string): void => {
    setCollapsedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(fileKey)) {
        next.delete(fileKey);
      } else {
        next.add(fileKey);
      }
      return next;
    });
  };

  const renderMatchItem = (match: VaultGrepMatch, idx: number) => {
    const isActive = idx === clampedIndex;
    const matchKey = `${match.sourceRefId}:${match.relativePath}:${match.line}:${match.column}:${match.utf8ByteOffset}`;
    const hasBefore =
      match.beforeLines !== undefined && match.beforeLines.length > 0;
    const hasAfter =
      match.afterLines !== undefined && match.afterLines.length > 0;
    return (
      <li
        key={matchKey}
        className="flex items-stretch gap-1 rounded-lg"
        style={{
          backgroundColor: isActive
            ? "var(--md-primary-container)"
            : "transparent",
          color: isActive
            ? "var(--md-on-primary-container)"
            : "var(--text-primary)",
        }}
      >
        <button
          type="button"
          id={`${inputId}-option-${idx}`}
          role="option"
          aria-selected={isActive}
          data-testid={`kveria-vault-grep-match-${idx}`}
          onMouseEnter={() => setActiveIndex(idx)}
          onClick={() => onSelectMatch(match, false)}
          className="flex min-w-0 flex-1 flex-col gap-1 rounded-lg px-3 py-2 text-left"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            {!groupByFile && (
              <span className="truncate font-semibold">
                {match.sourceRefId}:{match.relativePath}
              </span>
            )}
            <span
              className="font-mono text-[10px]"
              style={{
                color: isActive
                  ? "var(--md-on-primary-container)"
                  : "var(--text-muted)",
              }}
            >
              {formatTemplate(t.vaultGrepLocationLabel, {
                line: match.line,
                col: match.column,
                byte: match.utf8ByteOffset,
              })}
            </span>
          </div>
          {hasBefore && (
            <div
              className="space-y-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] opacity-75"
              style={{
                backgroundColor: "var(--surface-canvas)",
                color: "var(--text-muted)",
              }}
            >
              {match.beforeLines!.map((ctxLine, ctxIdx) => (
                <div key={`b-${ctxIdx}`} className="truncate">
                  {ctxLine}
                </div>
              ))}
            </div>
          )}
          <code
            className="block truncate rounded px-1.5 py-0.5 font-mono text-[11px]"
            style={{
              backgroundColor: "var(--surface-panel)",
              color: "var(--text-primary)",
            }}
          >
            {renderGrepLineHighlight(
              match.lineText,
              match.column,
              match.matchLength,
            )}
          </code>
          {hasAfter && (
            <div
              className="space-y-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] opacity-75"
              style={{
                backgroundColor: "var(--surface-canvas)",
                color: "var(--text-muted)",
              }}
            >
              {match.afterLines!.map((ctxLine, ctxIdx) => (
                <div key={`a-${ctxIdx}`} className="truncate">
                  {ctxLine}
                </div>
              ))}
            </div>
          )}
        </button>
        <button
          type="button"
          data-testid={`kveria-vault-grep-new-tab-${idx}`}
          onClick={() => onSelectMatch(match, true)}
          className="kveria-btn my-1.5 mr-1.5 shrink-0 px-2 py-1 text-[10px] font-medium"
        >
          {t.vaultGrepOpenNewTab}
        </button>
      </li>
    );
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setActiveIndex(0);
    setCollapsedFiles(new Set());
    void onSearch({
      pattern: query,
      mode,
      caseSensitive,
      wholeWord,
      sourceId,
      includeGlobs,
      excludeGlobs,
      maxMatches,
      contextLines,
      recordHistory: true,
    });
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (matches.length === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % matches.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + matches.length) % matches.length);
    } else if (event.key === "Enter" && event.shiftKey) {
      const selected = matches[clampedIndex];
      if (selected !== undefined) {
        event.preventDefault();
        onSelectMatch(selected, true);
      }
    }
  };

  const ssrOpenProp =
    typeof window === "undefined" && open ? { open: true } : {};

  const showTierSwitcher =
    onSearchTierChange !== undefined || onOpenQuickOpen !== undefined;

  return (
    <dialog
      ref={dialogRef}
      {...ssrOpenProp}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby={titleId}
      data-testid="kveria-vault-grep-dialog"
      data-search-tier={searchTier}
      onCancel={(event) => {
        event.preventDefault();
        if (qcceFilterOpen) {
          setQcceFilterOpen(false);
          return;
        }
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && qcceFilterOpen) {
          event.preventDefault();
          event.stopPropagation();
          setQcceFilterOpen(false);
        }
      }}
      onClose={() => {
        if (open) {
          onClose();
        }
      }}
      className="kveria-palette-dialog mx-auto mt-12 max-h-[80vh] w-full max-w-2xl overflow-hidden border p-0"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <header
        className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <h1
          id={titleId}
          className="flex items-center gap-2 text-sm font-semibold"
        >
          {searchTier === "qcce" ? (
            <IconSparkles size={15} />
          ) : (
            <IconSearch size={15} />
          )}
          <span>
            {searchTier === "qcce" ? t.searchTierAskVault : t.vaultGrepTitle}
          </span>
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          {showTierSwitcher && (
            <div
              role="group"
              aria-label={t.searchTierGroupLabel}
              data-testid="kveria-search-tier-switcher"
              className="flex items-center gap-1 rounded-full border p-0.5"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
              }}
            >
              {onOpenQuickOpen !== undefined && (
                <button
                  type="button"
                  data-testid="kveria-search-tier-quick-open"
                  onClick={() => {
                    onClose();
                    onOpenQuickOpen();
                  }}
                  className="kveria-pill-chip border-transparent px-2.5 py-0.5 text-[11px] font-medium"
                >
                  {t.searchTierQuickOpen}
                </button>
              )}
              <button
                type="button"
                data-testid="kveria-search-tier-grep"
                aria-pressed={searchTier === "grep"}
                data-active={searchTier === "grep" ? "true" : "false"}
                onClick={() => onSearchTierChange?.("grep")}
                className="kveria-pill-chip px-2.5 py-0.5 text-[11px] font-medium"
              >
                {t.searchTierExactText}
              </button>
              <button
                type="button"
                data-testid="kveria-search-tier-qcce"
                aria-pressed={searchTier === "qcce"}
                data-active={searchTier === "qcce" ? "true" : "false"}
                onClick={() => onSearchTierChange?.("qcce")}
                className="kveria-pill-chip px-2.5 py-0.5 text-[11px] font-medium"
              >
                {t.searchTierAskVault}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="kveria-btn px-2.5 py-1 text-xs font-medium"
          >
            {t.settingsCloseButton}
          </button>
        </div>
      </header>

      {searchTier === "qcce" ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div
            className="border-b px-4 py-3"
            style={{ borderColor: "var(--border-subtle)" }}
          >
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
              cards={qcceCards}
              profile={profile}
              airGapped={airGapped}
              autoFocusInput
              inputRef={qcceInputRef}
              filterOpen={qcceFilterOpen}
              onFilterOpenChange={setQcceFilterOpen}
              onQueryChange={onQcceQueryChange ?? (() => undefined)}
              onAsOfInputChange={onQcceAsOfInputChange ?? (() => undefined)}
              onMaxCardsChange={onQcceMaxCardsChange ?? (() => undefined)}
              onSearch={onRunQcceQuery ?? (() => undefined)}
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
          </div>

          <div
            data-testid="kveria-qcce-dialog-results"
            className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3 text-xs"
          >
            {qcceLastQuery === null && qcceCards.length === 0 ? (
              <p
                className="px-3 py-6 text-center"
                style={{ color: "var(--text-muted)" }}
              >
                {t.qcceQueryPlaceholder}
              </p>
            ) : qcceCards.length === 0 ? (
              <div
                role="status"
                data-testid="kveria-qcce-empty"
                className="space-y-1 px-3 py-6 text-center"
                style={{ color: "var(--text-muted)" }}
              >
                <p className="font-medium">
                  {qcceLastQuery !== null
                    ? t.qcceEmptyQueryResult.replace("{query}", qcceLastQuery)
                    : t.evidenceEmptyFilter}
                </p>
                <p className="text-[11px]">{t.qcceEmptyQueryHint}</p>
              </div>
            ) : (
              qcceCards.map((card) => (
                <EvidenceCardListItem
                  key={card.id}
                  locale={locale}
                  card={card}
                  onJumpToCard={(cardId) => onJumpToEvidenceCard?.(cardId)}
                />
              ))
            )}
          </div>
        </div>
      ) : (
        <>
          <form
            onSubmit={handleSubmit}
            className="space-y-2 border-b px-4 py-2.5"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <label htmlFor={inputId} className="sr-only">
              {t.vaultGrepSearchLabel}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <IconSearch size={15} />
              <input
                ref={inputRef}
                id={inputId}
                type="search"
                role="combobox"
                aria-expanded={true}
                aria-controls={`${inputId}-listbox`}
                aria-activedescendant={
                  matches[clampedIndex] !== undefined
                    ? `${inputId}-option-${clampedIndex}`
                    : undefined
                }
                autoFocus
                data-testid="kveria-vault-grep-input"
                value={query}
                onChange={(event) => {
                  const nextQuery = event.target.value;
                  onQueryChange(nextQuery);
                  setActiveIndex(0);
                  if (debounceTimerRef.current !== null) {
                    clearTimeout(debounceTimerRef.current);
                    debounceTimerRef.current = null;
                  }
                  if (nextQuery.length === 0) {
                    void onSearch({ pattern: "", mode, caseSensitive });
                    return;
                  }
                  debounceTimerRef.current = setTimeout(() => {
                    debounceTimerRef.current = null;
                    void onSearch({
                      pattern: nextQuery,
                      mode,
                      caseSensitive,
                      wholeWord,
                      sourceId,
                      includeGlobs,
                      excludeGlobs,
                      maxMatches,
                      contextLines,
                    });
                  }, 180);
                }}
                onKeyDown={handleInputKeyDown}
                placeholder={t.vaultGrepSearchPlaceholder}
                className="min-h-8 min-w-48 flex-1 rounded-lg border px-3 py-1.5 text-xs"
                style={{
                  backgroundColor: "var(--surface-canvas)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              />
              <button
                type="submit"
                data-testid="kveria-vault-grep-submit"
                disabled={loading}
                className="kveria-btn kveria-btn-primary min-h-8 px-3 py-1 text-xs font-semibold"
              >
                {loading ? t.vaultGrepSearching : t.vaultGrepSearchButton}
              </button>
              {onPinResults !== undefined &&
                result !== null &&
                matches.length > 0 && (
                  <button
                    type="button"
                    data-testid="kveria-vault-grep-pin"
                    onClick={onPinResults}
                    className="kveria-btn kveria-btn-tonal min-h-8 px-2.5 py-1 text-xs font-medium"
                  >
                    {pinnedQuery === query
                      ? `${t.vaultGrepPinResults} ✓`
                      : t.vaultGrepPinResults}
                  </button>
                )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="kveria-vault-grep-mode-literal"
                  aria-pressed={mode === "literal"}
                  onClick={() => {
                    onModeChange("literal");
                    if (query.length > 0) {
                      void onSearch({
                        pattern: query,
                        mode: "literal",
                        caseSensitive,
                      });
                    }
                  }}
                  className="kveria-pill-chip text-[11px] font-medium"
                  data-active={mode === "literal" ? "true" : "false"}
                >
                  {t.vaultGrepModeLiteral}
                </button>
                <button
                  type="button"
                  data-testid="kveria-vault-grep-mode-regex"
                  aria-pressed={mode === "regex"}
                  onClick={() => {
                    onModeChange("regex");
                    if (query.length > 0) {
                      void onSearch({
                        pattern: query,
                        mode: "regex",
                        caseSensitive,
                      });
                    }
                  }}
                  className="kveria-pill-chip text-[11px] font-medium"
                  data-active={mode === "regex" ? "true" : "false"}
                >
                  {t.vaultGrepModeRegex}
                </button>
                <button
                  type="button"
                  data-testid="kveria-vault-grep-case-toggle"
                  aria-pressed={caseSensitive}
                  onClick={() => {
                    const nextCase = !caseSensitive;
                    onCaseSensitiveChange(nextCase);
                    if (query.length > 0) {
                      void onSearch({
                        pattern: query,
                        mode,
                        caseSensitive: nextCase,
                      });
                    }
                  }}
                  className="kveria-pill-chip text-[11px] font-medium"
                  data-active={caseSensitive ? "true" : "false"}
                >
                  {t.vaultGrepCaseSensitive}
                </button>
                {onWholeWordChange !== undefined && (
                  <button
                    type="button"
                    data-testid="kveria-vault-grep-whole-word"
                    aria-pressed={wholeWord}
                    onClick={() => {
                      const nextWord = !wholeWord;
                      onWholeWordChange(nextWord);
                      if (query.length > 0) {
                        void onSearch({
                          pattern: query,
                          mode,
                          caseSensitive,
                          wholeWord: nextWord,
                        });
                      }
                    }}
                    className="kveria-pill-chip text-[11px] font-medium"
                    data-active={wholeWord ? "true" : "false"}
                  >
                    {t.vaultGrepWholeWord}
                  </button>
                )}
                <button
                  type="button"
                  data-testid="kveria-vault-grep-group-toggle"
                  aria-pressed={groupByFile}
                  onClick={() => setGroupByFile((prev) => !prev)}
                  className="kveria-pill-chip text-[11px] font-medium"
                  data-active={groupByFile ? "true" : "false"}
                >
                  {t.vaultGrepGroupByFile}
                </button>
                {onMaxMatchesChange !== undefined && (
                  <label className="inline-flex items-center gap-1 text-[11px]">
                    <span style={{ color: "var(--text-muted)" }}>
                      {t.vaultGrepMaxMatchesLabel}
                    </span>
                    <select
                      data-testid="kveria-vault-grep-max-matches"
                      value={maxMatches}
                      onChange={(event) => {
                        const nextMax = Number(event.target.value);
                        onMaxMatchesChange(nextMax);
                        if (query.length > 0) {
                          void onSearch({
                            pattern: query,
                            mode,
                            caseSensitive,
                            maxMatches: nextMax,
                            contextLines,
                          });
                        }
                      }}
                      className="rounded border px-1.5 py-0.5 text-[11px]"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-primary)",
                      }}
                    >
                      {[50, 200, 500, 1000, 2000].map((val) => (
                        <option key={val} value={val}>
                          {val}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {onContextLinesChange !== undefined && (
                  <label className="inline-flex items-center gap-1 text-[11px]">
                    <span style={{ color: "var(--text-muted)" }}>
                      {t.vaultGrepContextLinesLabel}
                    </span>
                    <select
                      data-testid="kveria-vault-grep-context-lines"
                      value={contextLines}
                      onChange={(event) => {
                        const nextCtx = Number(event.target.value);
                        onContextLinesChange(nextCtx);
                        if (query.length > 0) {
                          void onSearch({
                            pattern: query,
                            mode,
                            caseSensitive,
                            maxMatches,
                            contextLines: nextCtx,
                          });
                        }
                      }}
                      className="rounded border px-1.5 py-0.5 text-[11px]"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-primary)",
                      }}
                    >
                      {[0, 1, 2, 3, 5].map((val) => (
                        <option key={val} value={val}>
                          {val}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {result !== null && (
                <span
                  data-testid="kveria-vault-grep-summary"
                  className="text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {formatTemplate(t.vaultGrepSummaryFormat, {
                    shown: result.matches.length,
                    files: result.searchedFiles,
                  })}
                  {result.truncated
                    ? ` · ${formatTemplate(t.vaultGrepTruncatedNote, {
                        shown: result.matches.length,
                        total: result.totalMatches,
                      })}`
                    : ""}
                  {result.skippedBinaryFiles > 0 ||
                  result.skippedOversizeFiles > 0
                    ? ` · ${formatTemplate(t.vaultGrepSkippedFormat, {
                        binary: result.skippedBinaryFiles,
                        oversize: result.skippedOversizeFiles,
                      })}`
                    : ""}
                </span>
              )}
            </div>

            {(onSourceIdChange !== undefined ||
              onIncludeGlobsChange !== undefined ||
              onExcludeGlobsChange !== undefined) && (
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {onSourceIdChange !== undefined && (
                  <label className="inline-flex items-center gap-1">
                    <span style={{ color: "var(--text-muted)" }}>
                      {t.vaultGrepSourceScopeLabel}
                    </span>
                    <select
                      data-testid="kveria-vault-grep-source-select"
                      value={sourceId}
                      onChange={(event) => {
                        const nextSrc = event.target.value;
                        onSourceIdChange(nextSrc);
                        if (query.length > 0) {
                          void onSearch({
                            pattern: query,
                            mode,
                            caseSensitive,
                            wholeWord,
                            sourceId: nextSrc,
                            includeGlobs,
                            excludeGlobs,
                            maxMatches,
                            contextLines,
                          });
                        }
                      }}
                      className="rounded border px-1.5 py-0.5 text-[11px]"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-primary)",
                      }}
                    >
                      <option value="">{t.vaultGrepAllSources}</option>
                      {availableSources.map((src) => (
                        <option key={src.id} value={src.id}>
                          {src.label} ({src.id})
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {onIncludeGlobsChange !== undefined && (
                  <label className="inline-flex min-w-32 flex-1 items-center gap-1">
                    <span style={{ color: "var(--text-muted)" }}>
                      {t.vaultGrepIncludeGlobsLabel}
                    </span>
                    <input
                      type="text"
                      data-testid="kveria-vault-grep-include-globs"
                      value={includeGlobs}
                      onChange={(event) =>
                        onIncludeGlobsChange(event.target.value)
                      }
                      placeholder={t.vaultGrepIncludeGlobsPlaceholder}
                      className="min-w-0 flex-1 rounded border px-2 py-0.5 font-mono text-[11px]"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-primary)",
                      }}
                    />
                  </label>
                )}
                {onExcludeGlobsChange !== undefined && (
                  <label className="inline-flex min-w-32 flex-1 items-center gap-1">
                    <span style={{ color: "var(--text-muted)" }}>
                      {t.vaultGrepExcludeGlobsLabel}
                    </span>
                    <input
                      type="text"
                      data-testid="kveria-vault-grep-exclude-globs"
                      value={excludeGlobs}
                      onChange={(event) =>
                        onExcludeGlobsChange(event.target.value)
                      }
                      placeholder={t.vaultGrepExcludeGlobsPlaceholder}
                      className="min-w-0 flex-1 rounded border px-2 py-0.5 font-mono text-[11px]"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-primary)",
                      }}
                    />
                  </label>
                )}
              </div>
            )}
            {history.length > 0 && (
              <div
                data-testid="kveria-vault-grep-history"
                className="flex flex-wrap items-center gap-1.5 text-[11px]"
              >
                <span style={{ color: "var(--text-muted)" }}>
                  {t.vaultGrepRecentSearches}
                </span>
                {history.slice(0, 6).map((item) => (
                  <button
                    key={item}
                    type="button"
                    data-testid={`kveria-vault-grep-history-${item}`}
                    onClick={() => {
                      onQueryChange(item);
                      setActiveIndex(0);
                      void onSearch({
                        pattern: item,
                        mode,
                        caseSensitive,
                        wholeWord,
                        sourceId,
                        includeGlobs,
                        excludeGlobs,
                        maxMatches,
                        contextLines,
                        recordHistory: true,
                      });
                    }}
                    className="kveria-pill-chip max-w-36 truncate text-[10px] font-medium"
                  >
                    {item}
                  </button>
                ))}
                {onClearHistory !== undefined && (
                  <button
                    type="button"
                    data-testid="kveria-vault-grep-history-clear"
                    onClick={onClearHistory}
                    className="px-1 text-[10px] underline opacity-75 hover:opacity-100"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {t.vaultGrepClearHistory}
                  </button>
                )}
              </div>
            )}
          </form>

          {error !== null && (
            <div
              role="alert"
              data-testid="kveria-vault-grep-error"
              className="border-b px-4 py-2 text-xs font-medium"
              style={{
                borderColor: "var(--border-subtle)",
                color: "var(--status-danger)",
              }}
            >
              {error}
            </div>
          )}

          <ul
            id={`${inputId}-listbox`}
            role="listbox"
            aria-label={t.vaultGrepTitle}
            className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2 text-xs"
          >
            {query.length === 0 && result === null ? (
              <li
                className="px-3 py-6 text-center"
                style={{ color: "var(--text-muted)" }}
              >
                {t.vaultGrepEmptyPrompt}
              </li>
            ) : matches.length === 0 ? (
              <li
                data-testid="kveria-vault-grep-empty"
                className="space-y-3 px-3 py-6 text-center"
                style={{ color: "var(--text-muted)" }}
              >
                <div>{t.vaultGrepNoMatches}</div>
                {onSearchTierChange !== undefined &&
                  query.trim().length > 0 && (
                    <button
                      type="button"
                      data-testid="kveria-vault-grep-ask-instead"
                      onClick={() => {
                        onSearchTierChange("qcce");
                        onQcceQueryChange?.(query);
                        void onRunQcceQuery?.({ question: query });
                      }}
                      className="kveria-btn kveria-btn-tonal inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
                    >
                      <IconSparkles size={13} />
                      <span>{t.searchAskInsteadButton}</span>
                    </button>
                  )}
              </li>
            ) : groupByFile ? (
              groupedMatches.map((group) => {
                const isCollapsed = collapsedFiles.has(group.fileKey);
                return (
                  <li
                    key={group.fileKey}
                    data-testid={`kveria-vault-grep-group-${group.fileKey}`}
                    className="space-y-1"
                  >
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleFileGroup(group.fileKey)}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] font-semibold"
                      style={{
                        backgroundColor: "var(--surface-panel)",
                        color: "var(--text-primary)",
                      }}
                    >
                      <span className="truncate">
                        {isCollapsed ? "▸" : "▾"} {group.label}
                      </span>
                      <span
                        className="shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px]"
                        style={{
                          backgroundColor: "var(--surface-canvas)",
                          color: "var(--text-muted)",
                        }}
                      >
                        {formatTemplate(t.vaultGrepFileMatchCount, {
                          count: group.items.length,
                        })}
                      </span>
                    </button>
                    {!isCollapsed && (
                      <ul className="space-y-1 pl-2">
                        {group.items.map(({ match, idx }) =>
                          renderMatchItem(match, idx),
                        )}
                      </ul>
                    )}
                  </li>
                );
              })
            ) : (
              matches.map((match, idx) => renderMatchItem(match, idx))
            )}
            {hasMoreMatches && onLoadMore !== undefined && (
              <li className="px-2 py-2 text-center">
                <button
                  type="button"
                  data-testid="kveria-vault-grep-load-more"
                  disabled={loading || loadingMore}
                  onClick={() => {
                    void onLoadMore();
                  }}
                  className="kveria-btn kveria-btn-tonal px-3 py-1.5 text-xs font-semibold"
                >
                  {loadingMore
                    ? t.vaultGrepLoadingMore
                    : formatTemplate(t.vaultGrepLoadMore, {
                        remaining: remainingMatches,
                      })}
                </button>
              </li>
            )}
          </ul>
        </>
      )}
    </dialog>
  );
}
