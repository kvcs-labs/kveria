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
  VaultGrepMatch,
  VaultGrepMode,
  VaultGrepResult,
} from "@kveria/core";
import { renderGrepLineHighlight } from "./fuzzy-highlight.tsx";
import { getWorkbenchTranslations } from "./i18n.ts";
import { IconSearch } from "./Icons.tsx";

/** Props accepted by `VaultGrepDialog`. */
export interface VaultGrepDialogProps {
  readonly open: boolean;
  readonly locale: LocaleId;
  readonly query: string;
  readonly mode: VaultGrepMode;
  readonly caseSensitive: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly result: VaultGrepResult | null;
  readonly onClose: () => void;
  readonly onQueryChange: (query: string) => void;
  readonly onModeChange: (mode: VaultGrepMode) => void;
  readonly onCaseSensitiveChange: (caseSensitive: boolean) => void;
  readonly onSearch: (overrides?: {
    readonly pattern?: string;
    readonly mode?: VaultGrepMode;
    readonly caseSensitive?: boolean;
  }) => Promise<void> | Promise<VaultGrepResult | null> | void;
  readonly onSelectMatch: (
    match: VaultGrepMatch,
    openInNewTab?: boolean,
  ) => void;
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
 * Native modal `<dialog>` for global Vault lexical/regex grep (`Mod+Shift+F`),
 * supporting literal/regex mode toggles, case-sensitivity toggle, bounded match
 * diagnostics, and click/keyboard jump-to-location (document + line + UTF-8 offset).
 *
 * @param props Visibility, search state, diagnostics, and handlers.
 * @returns Native `<dialog>` Vault Grep overlay.
 */
export function VaultGrepDialog({
  open,
  locale,
  query,
  mode,
  caseSensitive,
  loading,
  error,
  result,
  onClose,
  onQueryChange,
  onModeChange,
  onCaseSensitiveChange,
  onSearch,
  onSelectMatch,
}: VaultGrepDialogProps) {
  const t = getWorkbenchTranslations(locale);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const titleId = useId();
  const inputId = useId();
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const el = dialogRef.current;
    if (el === null || typeof window === "undefined") {
      return;
    }
    if (open) {
      setActiveIndex(0);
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
      inputRef.current?.focus();
    } else if (el.open) {
      if (typeof el.close === "function") {
        el.close();
      } else {
        el.removeAttribute("open");
      }
    }
  }, [open]);

  const matches = result?.matches ?? [];
  const clampedIndex =
    matches.length === 0
      ? 0
      : Math.max(0, Math.min(matches.length - 1, activeIndex));

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setActiveIndex(0);
    void onSearch({ pattern: query, mode, caseSensitive });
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

  return (
    <dialog
      ref={dialogRef}
      {...ssrOpenProp}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby={titleId}
      data-testid="kveria-vault-grep-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (open) {
          onClose();
        }
      }}
      className="kveria-palette-dialog mx-auto mt-12 max-h-[78vh] w-full max-w-2xl overflow-hidden border p-0"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <header
        className="flex items-center justify-between border-b px-4 py-3"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <h1
          id={titleId}
          className="flex items-center gap-2 text-sm font-semibold"
        >
          <IconSearch size={15} />
          <span>{t.vaultGrepTitle}</span>
        </h1>
        <button
          type="button"
          onClick={onClose}
          className="kveria-btn px-2.5 py-1 text-xs font-medium"
        >
          {t.settingsCloseButton}
        </button>
      </header>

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
            autoFocus
            data-testid="kveria-vault-grep-input"
            value={query}
            onChange={(event) => {
              const nextQuery = event.target.value;
              onQueryChange(nextQuery);
              setActiveIndex(0);
              void onSearch({ pattern: nextQuery, mode, caseSensitive });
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
              {result.skippedBinaryFiles > 0 || result.skippedOversizeFiles > 0
                ? ` · ${formatTemplate(t.vaultGrepSkippedFormat, {
                    binary: result.skippedBinaryFiles,
                    oversize: result.skippedOversizeFiles,
                  })}`
                : ""}
            </span>
          )}
        </div>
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
            className="px-3 py-6 text-center"
            style={{ color: "var(--text-muted)" }}
          >
            {t.vaultGrepNoMatches}
          </li>
        ) : (
          matches.map((match, idx) => {
            const isActive = idx === clampedIndex;
            const matchKey = `${match.sourceRefId}:${match.relativePath}:${match.line}:${match.column}:${match.utf8ByteOffset}`;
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
                  role="option"
                  aria-selected={isActive}
                  data-testid={`kveria-vault-grep-match-${idx}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => onSelectMatch(match, false)}
                  className="flex min-w-0 flex-1 flex-col gap-1 rounded-lg px-3 py-2 text-left"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="truncate font-semibold">
                      {match.sourceRefId}:{match.relativePath}
                    </span>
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
          })
        )}
      </ul>
    </dialog>
  );
}
