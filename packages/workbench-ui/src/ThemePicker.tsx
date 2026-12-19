import { THEME_MODES, type LocaleId, type ThemeMode } from "@kveria/core";
import { IconCheck } from "./Icons.tsx";

/** Props accepted by `ThemePicker`. */
export interface ThemePickerProps {
  readonly locale: LocaleId;
  readonly selectedTheme: ThemeMode | null;
  readonly labels: Readonly<Record<ThemeMode, string>>;
  readonly ariaLabel: string;
  readonly testIdPrefix?: string;
  readonly onSelectTheme: (theme: ThemeMode) => void;
}

/**
 * Visual theme selector rendering token-backed palette preview cards for every
 * built-in theme preset. Each option is a keyboard-accessible toggle button
 * exposing `aria-pressed` selection state and a stable `data-testid`.
 *
 * @param props Current selection, localized labels, test ID prefix, and change callback.
 * @returns Accessible visual theme picker group.
 */
export function ThemePicker({
  locale,
  selectedTheme,
  labels,
  ariaLabel,
  testIdPrefix = "kveria-theme-option",
  onSelectTheme,
}: ThemePickerProps) {
  return (
    <div
      className="kveria-theme-picker"
      role="group"
      aria-label={ariaLabel}
      lang={locale}
    >
      {THEME_MODES.map((theme) => {
        const selected = selectedTheme === theme;
        return (
          <button
            key={theme}
            type="button"
            data-testid={`${testIdPrefix}-${theme}`}
            data-theme-option={theme}
            aria-pressed={selected}
            onClick={() => onSelectTheme(theme)}
            className="kveria-theme-option"
          >
            <span
              className="kveria-theme-preview"
              data-preview-theme={theme}
              aria-hidden="true"
            >
              <span className="kveria-theme-preview-bar">
                <span
                  className="kveria-theme-preview-dot"
                  data-tone="surface"
                />
                <span className="kveria-theme-preview-dot" data-tone="panel" />
                <span
                  className="kveria-theme-preview-dot"
                  data-tone="primary"
                />
                <span className="kveria-theme-preview-dot" data-tone="accent" />
              </span>
              <span className="kveria-theme-preview-body">
                <span className="kveria-theme-preview-sidebar" />
                <span className="kveria-theme-preview-content">
                  <span
                    className="kveria-theme-preview-line"
                    data-tone="primary"
                  />
                  <span
                    className="kveria-theme-preview-line"
                    data-tone="text"
                  />
                  <span
                    className="kveria-theme-preview-line"
                    data-tone="muted"
                  />
                </span>
              </span>
            </span>
            <span className="kveria-theme-option-label">
              <span>{labels[theme]}</span>
              {selected && (
                <span className="kveria-theme-option-check" aria-hidden="true">
                  <IconCheck size={12} />
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
