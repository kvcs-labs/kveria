import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { LocaleId } from "@kveria/core";
import type { CommandPaletteMode } from "../store.ts";
import { getWorkbenchTranslations } from "./i18n.ts";
import { IconCommand, IconSearch } from "./Icons.tsx";

/** Executable entry listed inside `CommandPaletteDialog`. */
export interface CommandPaletteActionItem {
  readonly id: string;
  readonly label: string;
  readonly category: "action" | "note" | "tab";
  readonly shortcut?: string;
  readonly keywords?: string;
  readonly onExecute: () => void;
}

/** Props accepted by `CommandPaletteDialog`. */
export interface CommandPaletteDialogProps {
  readonly open: boolean;
  readonly locale: LocaleId;
  readonly mode?: CommandPaletteMode;
  readonly initialQuery?: string;
  readonly items: readonly CommandPaletteActionItem[];
  readonly onClose: () => void;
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
    const needle = query.trim().toLowerCase();
    if (needle.length === 0) {
      return scopedItems;
    }
    return scopedItems.filter(
      (item) =>
        item.label.toLowerCase().includes(needle) ||
        (item.keywords?.toLowerCase().includes(needle) ?? false),
    );
  }, [scopedItems, query]);

  const clampedIndex =
    filteredItems.length === 0
      ? 0
      : Math.max(0, Math.min(filteredItems.length - 1, activeIndex));

  const executeItem = (item: CommandPaletteActionItem | undefined): void => {
    if (item === undefined) {
      return;
    }
    onClose();
    item.onExecute();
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
      executeItem(filteredItems[clampedIndex]);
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
        className="flex items-center justify-between border-b px-4 py-3"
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
        <button
          type="button"
          onClick={onClose}
          className="kveria-btn px-2.5 py-1 text-xs font-medium"
        >
          {t.settingsCloseButton}
        </button>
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
          filteredItems.map((item, idx) => {
            const isActive = idx === clampedIndex;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => executeItem(item)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition-colors"
                  style={{
                    backgroundColor: isActive
                      ? "var(--md-primary-container)"
                      : "transparent",
                    color: isActive
                      ? "var(--md-on-primary-container)"
                      : "var(--text-primary)",
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                      style={{
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-muted)",
                      }}
                    >
                      {categoryLabel(item.category)}
                    </span>
                    <span className="truncate font-medium">{item.label}</span>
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
              </li>
            );
          })
        )}
      </ul>
    </dialog>
  );
}
