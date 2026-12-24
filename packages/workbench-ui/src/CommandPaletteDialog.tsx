import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { fuzzyMatchItems, type LocaleId } from "@kveria/core";
import {
  getWorkbenchTranslations,
  type CommandPaletteMode,
} from "@kveria/workbench-state";
import { renderHighlightedPositions } from "./fuzzy-highlight.tsx";
import { IconCommand, IconSearch } from "./Icons.tsx";

/** Executable entry listed inside `CommandPaletteDialog`. */
export interface CommandPaletteActionItem {
  readonly id: string;
  readonly label: string;
  readonly category: "action" | "note" | "tab";
  readonly shortcut?: string;
  readonly keywords?: string;
  readonly path?: string;
  readonly onExecute: (options?: { readonly openInNewTab?: boolean }) => void;
}

/** Props accepted by `CommandPaletteDialog`. */
export interface CommandPaletteDialogProps {
  readonly open: boolean;
  readonly locale: LocaleId;
  readonly mode?: CommandPaletteMode;
  readonly initialQuery?: string;
  readonly items: readonly CommandPaletteActionItem[];
  readonly onClose: () => void;
  readonly onSwitchToExactGrep?: (initialQuery: string) => void;
  readonly onSwitchToAskVault?: (initialQuery: string) => void;
}

/**
 * Native modal `<dialog>` Command Palette (`Mod+Shift+P` / `Mod+P`) providing
 * fuzzy substring filtering, ArrowUp/Down/Enter keyboard navigation, and instant
 * execution of workbench commands, tab jumps, and Vault note quick-open.
 *
 * @param props Visibility, locale, item catalog, and close handler.
 * @returns Native `<dialog>` Command Palette overlay.
 */
export function CommandPaletteDialog({
  open,
  locale,
  mode = "commands",
  initialQuery = "",
  items,
  onClose,
  onSwitchToExactGrep,
  onSwitchToAskVault,
}: CommandPaletteDialogProps) {
  const t = getWorkbenchTranslations(locale);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const titleId = useId();
  const inputId = useId();

  const [query, setQuery] = useState(initialQuery);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const el = dialogRef.current;
    if (el === null || typeof window === "undefined") {
      return;
    }
    if (open) {
      setQuery(initialQuery);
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
  }, [open, initialQuery]);

  const scopedItems = useMemo(() => {
    if (mode !== "quick-open") {
      return items;
    }
    const noteItems = items.filter((item) => item.category === "note");
    return noteItems.length > 0 ? noteItems : items;
  }, [items, mode]);

  const filteredItems = useMemo(() => {
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      return scopedItems.map((item) => ({
        item,
        labelPositions: [] as readonly number[],
        pathPositions: [] as readonly number[],
      }));
    }

    const ranked = fuzzyMatchItems(scopedItems, trimmed, {
      selector: (item) => {
        const displayLabel = item.label.normalize();
        const extra =
          mode === "quick-open"
            ? (item.path ?? item.keywords ?? "").normalize()
            : (item.keywords ?? "").normalize();
        return extra.length > 0 ? `${displayLabel}\n${extra}` : displayLabel;
      },
      extended: true,
      casing: "smart-case",
      limit: 100,
    });

    return ranked.map((entry) => {
      const displayLabel = entry.item.label.normalize();
      const labelLen = displayLabel.length;
      const labelPositions: number[] = [];
      const pathPositions: number[] = [];
      const rawPath = mode === "quick-open" ? entry.item.path : undefined;
      const normalizedPath =
        rawPath !== undefined && rawPath.length > 0
          ? rawPath.normalize()
          : undefined;
      const pathStart = labelLen + 1;
      const pathLen = normalizedPath?.length ?? 0;

      for (const pos of entry.positions) {
        if (pos < labelLen) {
          labelPositions.push(pos);
        } else if (
          normalizedPath !== undefined &&
          pos >= pathStart &&
          pos < pathStart + pathLen
        ) {
          pathPositions.push(pos - pathStart);
        }
      }
      return {
        item: entry.item,
        labelPositions,
        pathPositions,
      };
    });
  }, [scopedItems, query, mode]);

  const clampedIndex =
    filteredItems.length === 0
      ? 0
      : Math.max(0, Math.min(filteredItems.length - 1, activeIndex));

  const executeItem = (
    item: CommandPaletteActionItem | undefined,
    openInNewTab = false,
  ): void => {
    if (item === undefined) {
      return;
    }
    onClose();
    item.onExecute(openInNewTab ? { openInNewTab: true } : undefined);
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (filteredItems.length === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filteredItems.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(
        (prev) => (prev - 1 + filteredItems.length) % filteredItems.length,
      );
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(filteredItems.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const openInNewTab = event.shiftKey || event.metaKey || event.ctrlKey;
      executeItem(filteredItems[clampedIndex]?.item, openInNewTab);
    }
  };

  const categoryLabel = (category: CommandPaletteActionItem["category"]) => {
    switch (category) {
      case "note":
        return t.commandPaletteCategoryNote;
      case "tab":
        return t.commandPaletteCategoryTab;
      case "action":
      default:
        return t.commandPaletteCategoryAction;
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
      data-testid="kveria-command-palette"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (open) {
          onClose();
        }
      }}
      className="kveria-palette-dialog mx-auto mt-16 max-h-[70vh] w-full max-w-xl overflow-hidden border p-0"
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
          <IconCommand size={15} />
          <span>
            {mode === "quick-open"
              ? t.commandPaletteQuickOpenTitle
              : t.commandPaletteTitle}
          </span>
        </h1>
        <div className="flex flex-wrap items-center gap-1.5">
          {mode === "quick-open" &&
            (onSwitchToExactGrep !== undefined ||
              onSwitchToAskVault !== undefined) && (
              <div
                role="group"
                aria-label={t.searchTierGroupLabel}
                className="flex items-center gap-1 rounded-full border p-0.5"
                style={{
                  backgroundColor: "var(--surface-panel)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <span
                  data-active="true"
                  className="kveria-pill-chip px-2.5 py-0.5 text-[11px] font-medium"
                >
                  {t.searchTierQuickOpen}
                </span>
                {onSwitchToExactGrep !== undefined && (
                  <button
                    type="button"
                    data-testid="kveria-palette-tier-grep"
                    onClick={() => {
                      onClose();
                      onSwitchToExactGrep(query);
                    }}
                    className="kveria-pill-chip border-transparent px-2.5 py-0.5 text-[11px] font-medium"
                  >
                    {t.searchTierExactText}
                  </button>
                )}
                {onSwitchToAskVault !== undefined && (
                  <button
                    type="button"
                    data-testid="kveria-palette-tier-qcce"
                    onClick={() => {
                      onClose();
                      onSwitchToAskVault(query);
                    }}
                    className="kveria-pill-chip border-transparent px-2.5 py-0.5 text-[11px] font-medium"
                  >
                    {t.searchTierAskVault}
                  </button>
                )}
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

      <div
        className="border-b px-4 py-2.5"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <label htmlFor={inputId} className="sr-only">
          {t.commandPaletteSearchLabel}
        </label>
        <div className="flex items-center gap-2">
          <IconSearch size={15} />
          <input
            ref={inputRef}
            id={inputId}
            type="search"
            role="combobox"
            aria-expanded={filteredItems.length > 0}
            aria-controls={`${inputId}-listbox`}
            aria-activedescendant={
              filteredItems[clampedIndex] !== undefined
                ? `${inputId}-option-${clampedIndex}`
                : undefined
            }
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder={
              mode === "quick-open"
                ? t.commandPaletteQuickOpenPlaceholder
                : t.commandPaletteSearchPlaceholder
            }
            className="min-h-8 w-full rounded-lg border px-3 py-1.5 text-xs"
            style={{
              backgroundColor: "var(--surface-canvas)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          />
        </div>
      </div>

      <ul
        id={`${inputId}-listbox`}
        role="listbox"
        aria-label={t.commandPaletteTitle}
        className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2 text-xs"
      >
        {filteredItems.length === 0 ? (
          <li
            className="px-3 py-4 text-center"
            style={{ color: "var(--text-muted)" }}
          >
            {t.commandPaletteEmpty}
          </li>
        ) : (
          filteredItems.map((entry, idx) => {
            const { item, labelPositions, pathPositions } = entry;
            const isActive = idx === clampedIndex;
            const displayLabel = item.label.normalize();
            const displayPath = item.path?.normalize();
            return (
              <li
                key={item.id}
                className="flex items-center gap-1 rounded-lg"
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
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => executeItem(item, false)}
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition-colors"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          borderColor: "var(--border-subtle)",
                          color: isActive
                            ? "var(--md-on-primary-container)"
                            : "var(--text-muted)",
                        }}
                      >
                        {categoryLabel(item.category)}
                      </span>
                      <span className="truncate font-medium">
                        {renderHighlightedPositions(
                          displayLabel,
                          labelPositions,
                        )}
                      </span>
                    </span>
                    {mode === "quick-open" && displayPath !== undefined && (
                      <span
                        className="truncate pl-1 text-[10px]"
                        style={{
                          color: isActive
                            ? "var(--md-on-primary-container)"
                            : "var(--text-muted)",
                        }}
                      >
                        {renderHighlightedPositions(displayPath, pathPositions)}
                      </span>
                    )}
                  </span>
                  {item.shortcut !== undefined && (
                    <kbd
                      className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                      style={{
                        backgroundColor: "var(--surface-panel)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      {item.shortcut}
                    </kbd>
                  )}
                </button>
                {mode === "quick-open" && item.category === "note" && (
                  <button
                    type="button"
                    data-testid={`kveria-quick-open-new-tab-${item.id}`}
                    onClick={() => executeItem(item, true)}
                    className="kveria-btn mr-1.5 shrink-0 px-2 py-1 text-[10px] font-medium"
                  >
                    {t.commandPaletteNewTabButton}
                  </button>
                )}
              </li>
            );
          })
        )}
      </ul>
      {mode === "quick-open" && (
        <footer
          className="border-t px-4 py-1.5 text-[10px]"
          style={{
            borderColor: "var(--border-subtle)",
            color: "var(--text-muted)",
          }}
        >
          {t.commandPaletteQuickOpenHint}
        </footer>
      )}
    </dialog>
  );
}
