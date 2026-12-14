import { useEffect, useId, useRef } from "react";
import type { LocaleId } from "@kveria/core";
import {
  describePluginCapabilityPlainLanguage,
  getWorkbenchTranslations,
} from "./i18n.ts";
import { IconPlug, IconShield } from "./Icons.tsx";
import type {
  InstalledPluginEntry,
  PluginConsentSummaryItemUi,
} from "./types.ts";

/** Props accepted by `PluginConsentDialog`. */
export interface PluginConsentDialogProps {
  readonly plugin: InstalledPluginEntry | null;
  readonly locale: LocaleId;
  readonly onApprove: (
    pluginId: string,
    capabilities?: readonly string[],
  ) => void;
  readonly onCancel: (pluginId: string) => void;
}

function resolveConsentItems(
  plugin: InstalledPluginEntry,
  locale: LocaleId,
): readonly PluginConsentSummaryItemUi[] {
  const newSet = new Set(plugin.capabilityDiff?.newCapabilities ?? []);
  const requested =
    plugin.capabilityDiff?.requestedCapabilities ?? plugin.capabilities;
  return requested.map((cap) => ({
    capability: cap,
    description: describePluginCapabilityPlainLanguage(
      cap,
      locale,
      plugin.networkAllow,
    ),
    isNew:
      newSet.has(cap) ||
      (plugin.consentSummary?.find((item) => item.capability === cap)?.isNew ??
        false),
  }));
}

/**
 * Native modal `<dialog>` presenting plain-language plugin capability consent
 * and highlighted `capability-escalation` permission diffs before activation.
 *
 * @param props Pending plugin descriptor, locale, and Approve / Cancel handlers.
 * @returns Native `<dialog>` modal when a plugin awaits consent, or `null`.
 */
export function PluginConsentDialog({
  plugin,
  locale,
  onApprove,
  onCancel,
}: PluginConsentDialogProps) {
  const t = getWorkbenchTranslations(locale);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const isOpen = plugin !== null;

  useEffect(() => {
    const el = dialogRef.current;
    if (el === null || typeof window === "undefined") {
      return;
    }
    if (isOpen) {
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
  }, [isOpen]);

  if (plugin === null) {
    return null;
  }

  const isEscalation =
    plugin.activationStatus === "escalation_paused" ||
    plugin.capabilityDiff?.reason === "capability-escalation";
  const items = resolveConsentItems(plugin, locale);
  const addedItems = items.filter((item) => item.isNew);
  const existingItems = items.filter((item) => !item.isNew);
  const requestedCapabilities =
    plugin.capabilityDiff?.requestedCapabilities ?? plugin.capabilities;
  const ssrOpenProp = typeof window === "undefined" ? { open: true } : {};

  return (
    <dialog
      ref={dialogRef}
      {...ssrOpenProp}
      aria-labelledby={titleId}
      data-testid="kveria-plugin-consent-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onCancel(plugin.id);
      }}
      className="kveria-consent-dialog mx-auto my-auto w-full max-w-lg overflow-hidden border p-0"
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
          <IconShield className="h-4 w-4" aria-hidden="true" />
          <h1 id={titleId} className="text-sm font-semibold">
            {isEscalation
              ? t.pluginConsentEscalationTitle
              : t.pluginConsentDialogTitle}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => onCancel(plugin.id)}
          className="kveria-btn min-h-7 min-w-6 px-2.5 py-1 text-xs"
        >
          {t.settingsCloseButton}
        </button>
      </header>

      <div className="space-y-3.5 p-5 text-xs">
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div className="flex items-center gap-2">
            <IconPlug className="h-4 w-4" aria-hidden="true" />
            <div>
              <div className="font-semibold">{plugin.name}</div>
              <div
                className="text-[11px]"
                style={{ color: "var(--text-muted)" }}
              >
                v{plugin.version} · {plugin.runtime} · {plugin.license}
              </div>
            </div>
          </div>
          {plugin.sha256.length > 0 && (
            <span
              className="rounded border px-1.5 py-0.5 font-mono text-[11px]"
              title={plugin.sha256}
              style={{
                backgroundColor: "var(--surface-code)",
                borderColor: "var(--border-subtle)",
              }}
            >
              {t.settingsPluginDigestLabel}: {plugin.sha256.slice(0, 12)}
            </span>
          )}
        </div>

        <p
          role={isEscalation ? "alert" : "status"}
          data-testid="kveria-consent-banner"
          className="rounded-lg border px-3 py-2"
          style={{
            backgroundColor: isEscalation
              ? "var(--surface-k5-highlight)"
              : "var(--surface-panel)",
            borderColor: isEscalation
              ? "var(--border-k5-highlight)"
              : "var(--border-subtle)",
          }}
        >
          {isEscalation
            ? t.pluginConsentEscalationBanner
            : t.pluginConsentInitialBanner}
        </p>

        {isEscalation && addedItems.length > 0 && (
          <section
            data-testid="kveria-consent-added-permissions"
            aria-label={t.pluginConsentAddedHeading}
            className="space-y-1.5"
          >
            <h2
              className="text-[11px] font-semibold tracking-wide uppercase"
              style={{ color: "var(--status-warning)" }}
            >
              {t.pluginConsentAddedHeading}
            </h2>
            <ul className="space-y-1.5">
              {addedItems.map((item) => (
                <li
                  key={item.capability}
                  className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                  style={{
                    backgroundColor: "var(--surface-k5-highlight)",
                    borderColor: "var(--border-k5-highlight)",
                  }}
                >
                  <span className="font-medium">{item.description}</span>
                  <span
                    className="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                    style={{
                      borderColor: "var(--status-warning)",
                      color: "var(--status-warning)",
                    }}
                  >
                    {t.pluginConsentNewBadge}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {isEscalation && existingItems.length > 0 && (
          <section
            data-testid="kveria-consent-previous-permissions"
            aria-label={t.pluginConsentPreviousHeading}
            className="space-y-1.5"
          >
            <h2
              className="text-[11px] font-semibold tracking-wide uppercase"
              style={{ color: "var(--text-muted)" }}
            >
              {t.pluginConsentPreviousHeading}
            </h2>
            <ul className="space-y-1">
              {existingItems.map((item) => (
                <li
                  key={item.capability}
                  className="rounded-lg border px-3 py-1.5"
                  style={{
                    backgroundColor: "var(--surface-panel)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-muted)",
                  }}
                >
                  {item.description}
                </li>
              ))}
            </ul>
          </section>
        )}

        {!isEscalation && (
          <section
            data-testid="kveria-consent-requested-permissions"
            aria-label={t.pluginConsentRequestedHeading}
            className="space-y-1.5"
          >
            <h2
              className="text-[11px] font-semibold tracking-wide uppercase"
              style={{ color: "var(--text-muted)" }}
            >
              {t.pluginConsentRequestedHeading}
            </h2>
            <ul className="space-y-1.5">
              {items.map((item) => (
                <li
                  key={item.capability}
                  className="rounded-lg border px-3 py-2"
                  style={{
                    backgroundColor: "var(--surface-panel)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <span className="font-medium">{item.description}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
          {t.pluginConsentOfflineNote}
        </p>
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
          data-testid="kveria-consent-cancel"
          onClick={() => onCancel(plugin.id)}
          className="kveria-btn min-h-8 px-3.5 py-1.5 text-xs font-medium"
        >
          {t.pluginConsentCancelButton}
        </button>
        <button
          type="button"
          data-testid="kveria-consent-approve"
          onClick={() => onApprove(plugin.id, requestedCapabilities)}
          className="kveria-btn kveria-btn-primary min-h-8 px-4 py-1.5 text-xs font-semibold"
        >
          {t.pluginConsentApproveButton}
        </button>
      </footer>
    </dialog>
  );
}
