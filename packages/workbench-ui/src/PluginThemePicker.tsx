import type { LocaleId } from "@kveria/core";
import type {
  ActivePluginThemeEntryUi,
  PluginThemeContributionUi,
} from "@kveria/workbench-state";
import { IconCheck } from "./Icons.tsx";

/** Localized labels consumed by the plugin theme picker. */
export interface PluginThemePickerLabels {
  readonly sourceFormat: string;
  readonly appearanceLight: string;
  readonly appearanceDark: string;
  readonly appearanceBoth: string;
}

/** Props accepted by `PluginThemePicker`. */
export interface PluginThemePickerProps {
  readonly locale: LocaleId;
  readonly selectedSelectionId?: string;
  readonly entries: readonly ActivePluginThemeEntryUi[];
  readonly labels: PluginThemePickerLabels;
  readonly ariaLabel: string;
  readonly testIdPrefix?: string;
  readonly onSelectPluginTheme: (selectionId: string) => void;
}

function formatTemplate(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  let result = template;
  for (const [key, value] of Object.entries(values)) {
    result = result.replace(`{${key}}`, value);
  }
  return result;
}

function previewTokens(
  theme: PluginThemeContributionUi,
): PluginThemeContributionUi["light"] | PluginThemeContributionUi["dark"] {
  if (theme.appearance === "dark") {
    return theme.dark ?? theme.light;
  }
  return theme.light ?? theme.dark;
}

function appearanceLabel(
  appearance: PluginThemeContributionUi["appearance"],
  labels: PluginThemePickerLabels,
): string {
  if (appearance === "light") {
    return labels.appearanceLight;
  }
  if (appearance === "dark") {
    return labels.appearanceDark;
  }
  return labels.appearanceBoth;
}

/**
 * Renders a keyboard-accessible list of active validated plugin-contributed
 * token-only themes with color swatches, localized source badge, and
 * `aria-pressed` selection state. Preview swatches use only validated color
 * tokens from the host catalog (no raw CSS or plugin markup).
 *
 * @param props Active theme entries, localized labels, selection, and callback.
 * @returns Accessible plugin theme picker group.
 */
export function PluginThemePicker({
  locale,
  selectedSelectionId,
  entries,
  labels,
  ariaLabel,
  testIdPrefix = "kveria-plugin-theme-option",
  onSelectPluginTheme,
}: PluginThemePickerProps) {
  return (
    <div
      className="kveria-theme-picker"
      role="group"
      aria-label={ariaLabel}
      lang={locale}
      data-testid="kveria-plugin-theme-picker"
    >
      {entries.map((entry) => {
        const selectionId = `plugin:${entry.pluginId}:${entry.theme.id}`;
        const selected = selectedSelectionId === selectionId;
        const tokens = previewTokens(entry.theme);
        const sourceLabel = formatTemplate(labels.sourceFormat, {
          plugin: entry.pluginName,
        });
        return (
          <button
            key={selectionId}
            type="button"
            data-testid={`${testIdPrefix}-${selectionId}`}
            data-theme-option={selectionId}
            data-plugin-theme-id={entry.theme.id}
            data-plugin-id={entry.pluginId}
            aria-pressed={selected}
            onClick={() => onSelectPluginTheme(selectionId)}
            className="kveria-theme-option kveria-plugin-theme-option"
          >
            <span
              className="kveria-theme-preview"
              data-preview-theme="plugin"
              aria-hidden="true"
            >
              <span className="kveria-theme-preview-bar">
                <span
                  className="kveria-theme-preview-dot"
                  style={{
                    backgroundColor:
                      tokens?.surfaces?.window ?? "var(--md-surface)",
                  }}
                />
                <span
                  className="kveria-theme-preview-dot"
                  style={{
                    backgroundColor:
                      tokens?.surfaces?.panel ?? "var(--md-surface-container)",
                  }}
                />
                <span
                  className="kveria-theme-preview-dot"
                  style={{
                    backgroundColor:
                      tokens?.accent?.primary ?? "var(--md-primary)",
                  }}
                />
                <span
                  className="kveria-theme-preview-dot"
                  style={{
                    backgroundColor:
                      tokens?.accent?.container ??
                      "var(--md-secondary-container)",
                  }}
                />
              </span>
              <span
                className="kveria-theme-preview-body"
                style={{
                  backgroundColor:
                    tokens?.surfaces?.canvas ?? "var(--md-surface-container)",
                }}
              >
                <span
                  className="kveria-theme-preview-sidebar"
                  style={{
                    backgroundColor:
                      tokens?.surfaces?.panel ??
                      "var(--md-surface-container-low)",
                  }}
                />
                <span
                  className="kveria-theme-preview-content"
                  style={{
                    backgroundColor:
                      tokens?.surfaces?.elevated ??
                      "var(--md-surface-container-lowest)",
                  }}
                >
                  <span
                    className="kveria-theme-preview-line"
                    data-tone="primary"
                    style={{
                      backgroundColor:
                        tokens?.accent?.primary ?? "var(--md-primary)",
                    }}
                  />
                  <span
                    className="kveria-theme-preview-line"
                    data-tone="text"
                    style={{
                      backgroundColor:
                        tokens?.text?.primary ?? "var(--md-on-surface)",
                    }}
                  />
                  <span
                    className="kveria-theme-preview-line"
                    data-tone="muted"
                    style={{
                      backgroundColor:
                        tokens?.text?.muted ?? "var(--md-on-surface-variant)",
                    }}
                  />
                </span>
              </span>
            </span>
            <span className="kveria-theme-option-label">
              <span>{entry.theme.name}</span>
              {selected && (
                <span className="kveria-theme-option-check" aria-hidden="true">
                  <IconCheck size={12} />
                </span>
              )}
            </span>
            <span className="kveria-plugin-theme-meta">
              <span
                className="kveria-plugin-theme-source"
                data-testid={`${testIdPrefix}-source-${selectionId}`}
              >
                {sourceLabel}
              </span>
              <span className="kveria-plugin-theme-appearance">
                {appearanceLabel(entry.theme.appearance, labels)}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
