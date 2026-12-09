import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { LocaleId, ThemeMode } from "@kveria/core";
import { getWorkbenchTranslations } from "./i18n.ts";
import type {
  AgentRuntimePreference,
  InstalledPluginEntry,
  PluginFaultStatus,
  PrivacyCostSettings,
} from "./types.ts";

/** Props accepted by `SettingsDialog`. */
export interface SettingsDialogProps {
  readonly open: boolean;
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly privacyCost: PrivacyCostSettings;
  readonly plugins: readonly InstalledPluginEntry[];
  readonly pluginNotice: string | null;
  readonly pluginError: string | null;
  readonly onClose: () => void;
  readonly onSelectLocale: (locale: LocaleId) => void;
  readonly onSelectTheme: (theme: ThemeMode) => void;
  readonly onUpdatePrivacyCost: (patch: Partial<PrivacyCostSettings>) => void;
  readonly onTogglePlugin: (pluginId: string) => void;
  readonly onImportKvpkg: (bundlePathOrName: string) => void;
  readonly onDismissPluginBanner: () => void;
}

function getFaultStatusLabel(
  status: PluginFaultStatus,
  locale: LocaleId,
): string {
  const t = getWorkbenchTranslations(locale);
  switch (status) {
    case "healthy":
      return t.settingsPluginFaultHealthy;
    case "degraded":
      return t.settingsPluginFaultDegraded;
    case "disabled":
      return t.settingsPluginFaultDisabled;
  }
}

/**
 * Native modal `<dialog>` housing language/theme preferences, Air-Gapped &
 * per-turn cost governance controls, and the sandboxed Plugin Manager with
 * local `.kvpkg` package import.
 *
 * Follows Modern Web Guidance for `<dialog>`: opens via `showModal()` on client
 * transitions, uses `aria-labelledby` pointing to an `<h1>`, omits redundant
 * `role="dialog"` / `aria-modal` / manual focus traps, enables `closedby="any"`,
 * and handles native `close` / `cancel` events.
 *
 * @param props Dialog visibility, preferences, plugin list, and callbacks.
 * @returns Native `<dialog>` settings and plugin manager surface.
 */
export function SettingsDialog({
  open,
  locale,
  theme,
  privacyCost,
  plugins,
  pluginNotice,
  pluginError,
  onClose,
  onSelectLocale,
  onSelectTheme,
  onUpdatePrivacyCost,
  onTogglePlugin,
  onImportKvpkg,
  onDismissPluginBanner,
}: SettingsDialogProps) {
  const t = getWorkbenchTranslations(locale);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const titleId = useId();
  const localeSelectId = useId();
  const themeSelectId = useId();
  const airGapLabelId = useId();
  const airGapSwitchId = useId();
  const confirmUsdId = useId();
  const turnCapUsdId = useId();
  const runtimeSelectId = useId();
  const kvpkgInputId = useId();
  const kvpkgPickerId = useId();

  const [kvpkgPathInput, setKvpkgPathInput] = useState("");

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

  const handleKvpkgSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    onImportKvpkg(kvpkgPathInput);
    setKvpkgPathInput("");
  };

  const ssrOpenProp =
    typeof window === "undefined" && open ? { open: true } : {};

  return (
    <dialog
      ref={dialogRef}
      {...ssrOpenProp}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby={titleId}
      data-testid="kveria-settings-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (open) {
          onClose();
        }
      }}
      className="kveria-settings-dialog mx-auto my-auto max-h-[85vh] w-full max-w-3xl overflow-hidden rounded-xl border p-0 shadow-xl"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <header className="flex shrink-0 items-center justify-between gap-4 border-b px-6 py-4">
        <h1 id={titleId} className="text-lg font-bold">
          {t.settingsDialogTitle}
        </h1>
        <button
          type="button"
          autoFocus
          onClick={onClose}
          className="min-h-7 min-w-6 rounded border px-3 py-1 text-xs font-semibold"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {t.settingsCloseButton}
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-6 text-xs">
        <section
          aria-label={t.settingsAppearanceSection}
          className="space-y-3 rounded-lg border p-4"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <h2 className="text-sm font-semibold">
            {t.settingsAppearanceSection}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor={localeSelectId}
                className="mb-1 block font-medium"
              >
                {t.settingsLocaleLabel}
              </label>
              <select
                id={localeSelectId}
                value={locale}
                onChange={(event) =>
                  onSelectLocale(event.target.value as LocaleId)
                }
                className="min-h-8 w-full rounded border px-2.5 py-1 text-xs"
                style={{
                  backgroundColor: "var(--surface-canvas)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              >
                <option value="en">English (en)</option>
                <option value="zh-CN">简体中文 (zh-CN)</option>
              </select>
            </div>

            <div>
              <label htmlFor={themeSelectId} className="mb-1 block font-medium">
                {t.settingsThemeLabel}
              </label>
              <select
                id={themeSelectId}
                value={theme}
                onChange={(event) =>
                  onSelectTheme(event.target.value as ThemeMode)
                }
                className="min-h-8 w-full rounded border px-2.5 py-1 text-xs"
                style={{
                  backgroundColor: "var(--surface-canvas)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              >
                <option value="system">{t.settingsThemeSystem}</option>
                <option value="light">{t.settingsThemeLight}</option>
                <option value="dark">{t.settingsThemeDark}</option>
              </select>
            </div>
          </div>
        </section>

        <section
          aria-label={t.settingsPrivacySection}
          className="space-y-3 rounded-lg border p-4"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <h2 className="text-sm font-semibold">{t.settingsPrivacySection}</h2>

          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded border p-3"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="space-y-0.5">
              <label
                id={airGapLabelId}
                htmlFor={airGapSwitchId}
                className="block font-semibold"
              >
                {t.settingsAirGapLabel}
              </label>
              <p style={{ color: "var(--text-muted)" }}>
                {t.settingsAirGapDescription}
              </p>
            </div>
            <button
              id={airGapSwitchId}
              type="button"
              role="switch"
              aria-checked={privacyCost.airGapped}
              aria-labelledby={airGapLabelId}
              onClick={() =>
                onUpdatePrivacyCost({ airGapped: !privacyCost.airGapped })
              }
              className="min-h-7 min-w-12 rounded border px-3 py-1 text-xs font-semibold"
              style={{
                backgroundColor: privacyCost.airGapped
                  ? "var(--accent-primary)"
                  : "var(--surface-elevated)",
                borderColor: privacyCost.airGapped
                  ? "var(--accent-primary)"
                  : "var(--border-subtle)",
                color: privacyCost.airGapped
                  ? "oklch(99% 0 0)"
                  : "var(--text-primary)",
              }}
            >
              {privacyCost.airGapped ? "ON" : "OFF"}
            </button>
          </div>

          {privacyCost.airGapped && (
            <p
              role="status"
              data-testid="kveria-airgap-notice"
              className="rounded border px-3 py-2 text-xs"
              style={{
                backgroundColor: "var(--surface-k5-highlight)",
                borderColor: "var(--border-k5-highlight)",
              }}
            >
              {t.settingsAirGapActiveNotice}
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor={confirmUsdId} className="mb-1 block font-medium">
                {t.settingsConfirmThresholdLabel}
              </label>
              <input
                id={confirmUsdId}
                type="number"
                min="0"
                step="0.05"
                value={privacyCost.confirmationThresholdUsd}
                onChange={(event) => {
                  const parsed = Number.parseFloat(event.target.value);
                  if (Number.isFinite(parsed) && parsed >= 0) {
                    onUpdatePrivacyCost({ confirmationThresholdUsd: parsed });
                  }
                }}
                className="min-h-8 w-full rounded border px-2.5 py-1 text-xs"
                style={{
                  backgroundColor: "var(--surface-canvas)",
                  borderColor: "var(--border-subtle)",
                }}
              />
            </div>

            <div>
              <label htmlFor={turnCapUsdId} className="mb-1 block font-medium">
                {t.settingsTurnCapLabel}
              </label>
              <input
                id={turnCapUsdId}
                type="number"
                min="0.05"
                step="0.05"
                value={privacyCost.perTurnCapUsd}
                onChange={(event) => {
                  const parsed = Number.parseFloat(event.target.value);
                  if (Number.isFinite(parsed) && parsed > 0) {
                    onUpdatePrivacyCost({ perTurnCapUsd: parsed });
                  }
                }}
                className="min-h-8 w-full rounded border px-2.5 py-1 text-xs"
                style={{
                  backgroundColor: "var(--surface-canvas)",
                  borderColor: "var(--border-subtle)",
                }}
              />
            </div>

            <div>
              <label
                htmlFor={runtimeSelectId}
                className="mb-1 block font-medium"
              >
                {t.settingsAgentRuntimeLabel}
              </label>
              <select
                id={runtimeSelectId}
                value={privacyCost.agentRuntime}
                onChange={(event) =>
                  onUpdatePrivacyCost({
                    agentRuntime: event.target.value as AgentRuntimePreference,
                  })
                }
                className="min-h-8 w-full rounded border px-2.5 py-1 text-xs"
                style={{
                  backgroundColor: "var(--surface-canvas)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <option value="built-in">{t.settingsRuntimeBuiltIn}</option>
                <option value="external-acp">
                  {t.settingsRuntimeExternalAcp}
                </option>
              </select>
            </div>
          </div>
        </section>

        <section
          aria-label={t.settingsPluginsSection}
          className="space-y-3 rounded-lg border p-4"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <h2 className="text-sm font-semibold">{t.settingsPluginsSection}</h2>

          {pluginNotice !== null && (
            <div
              role="status"
              aria-live="polite"
              data-testid="kveria-plugin-notice"
              className="flex items-center justify-between gap-2 rounded border px-3 py-2 text-xs"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--accent-primary)",
              }}
            >
              <span>{pluginNotice}</span>
              <button
                type="button"
                onClick={onDismissPluginBanner}
                className="min-h-6 min-w-6 rounded border px-2 py-0.5 text-[11px]"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                {t.recoveryDismissBanner}
              </button>
            </div>
          )}

          {pluginError !== null && (
            <div
              role="alert"
              data-testid="kveria-plugin-error"
              className="flex items-center justify-between gap-2 rounded border px-3 py-2 text-xs"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--status-danger)",
                color: "var(--status-danger)",
              }}
            >
              <span>{pluginError}</span>
              <button
                type="button"
                onClick={onDismissPluginBanner}
                className="min-h-6 min-w-6 rounded border px-2 py-0.5 text-[11px]"
                style={{ borderColor: "var(--status-danger)" }}
              >
                {t.recoveryDismissBanner}
              </button>
            </div>
          )}

          <div className="space-y-2.5">
            {plugins.map((plugin) => (
              <article
                key={plugin.id}
                data-testid={`kveria-plugin-entry-${plugin.id}`}
                className="space-y-2 rounded border p-3"
                style={{
                  backgroundColor: "var(--surface-panel)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{plugin.name}</span>
                    <span
                      className="rounded border px-1.5 py-0.5 text-[11px]"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      v{plugin.version}
                    </span>
                    <span
                      className="rounded border px-1.5 py-0.5 text-[11px]"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      {t.settingsPluginRuntimeLabel}: {plugin.runtime}
                    </span>
                    <span
                      className="rounded border px-1.5 py-0.5 text-[11px]"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      {t.settingsPluginLicenseLabel}: {plugin.license}
                    </span>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={plugin.enabled}
                    aria-label={`${t.settingsPluginTogglePrefix}: ${plugin.name}`}
                    onClick={() => onTogglePlugin(plugin.id)}
                    className="min-h-7 min-w-12 rounded border px-2.5 py-1 text-xs font-semibold"
                    style={{
                      backgroundColor: plugin.enabled
                        ? "var(--accent-primary)"
                        : "var(--surface-elevated)",
                      borderColor: plugin.enabled
                        ? "var(--accent-primary)"
                        : "var(--border-subtle)",
                      color: plugin.enabled
                        ? "oklch(99% 0 0)"
                        : "var(--text-primary)",
                    }}
                  >
                    {plugin.enabled ? "ON" : "OFF"}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span
                    className="rounded border px-1.5 py-0.5 font-mono"
                    title={plugin.sha256}
                    style={{
                      backgroundColor: "var(--surface-code)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    {t.settingsPluginDigestLabel}: {plugin.sha256.slice(0, 12)}
                  </span>
                  <span
                    data-fault-status={plugin.faultStatus}
                    className="rounded border px-1.5 py-0.5 font-medium"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    {getFaultStatusLabel(plugin.faultStatus, locale)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span style={{ color: "var(--text-muted)" }}>
                    {t.settingsPluginCapabilitiesLabel}:
                  </span>
                  {plugin.capabilities.map((cap) => (
                    <span
                      key={cap}
                      className="rounded border px-1.5 py-0.5 font-mono"
                      style={{
                        backgroundColor: "var(--surface-elevated)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      {cap}
                    </span>
                  ))}
                </div>
              </article>
            ))}
          </div>

          <form
            onSubmit={handleKvpkgSubmit}
            className="space-y-2 rounded border p-3"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="font-semibold">{t.settingsImportKvpkgHeading}</div>
            <label htmlFor={kvpkgInputId} className="block text-[11px]">
              {t.settingsImportKvpkgPathLabel}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id={kvpkgInputId}
                type="text"
                value={kvpkgPathInput}
                onChange={(event) => setKvpkgPathInput(event.target.value)}
                placeholder={t.settingsImportKvpkgPathPlaceholder}
                className="min-h-8 min-w-48 flex-1 rounded border px-2.5 py-1 text-xs"
                style={{
                  backgroundColor: "var(--surface-canvas)",
                  borderColor: "var(--border-subtle)",
                }}
              />
              <button
                type="submit"
                className="min-h-8 min-w-6 rounded border px-3 py-1 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--surface-elevated)",
                  borderColor: "var(--accent-primary)",
                }}
              >
                {t.settingsImportKvpkgButton}
              </button>
              <span className="kveria-file-picker-wrap inline-flex">
                <label
                  htmlFor={kvpkgPickerId}
                  className="min-h-8 min-w-6 cursor-pointer rounded border px-3 py-1.5 text-xs"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  {t.settingsImportKvpkgPickerLabel}
                </label>
                <input
                  id={kvpkgPickerId}
                  type="file"
                  accept=".kvpkg"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file !== undefined) {
                      onImportKvpkg(file.name);
                    }
                    event.target.value = "";
                  }}
                />
              </span>
            </div>
          </form>
        </section>
      </div>
    </dialog>
  );
}
