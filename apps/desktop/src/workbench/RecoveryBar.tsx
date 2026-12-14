import type { LocaleId } from "@kveria/core";
import { getWorkbenchTranslations } from "./i18n.ts";
import type { RecoveryActionId } from "./types.ts";

/** Props accepted by `RecoveryBar`. */
export interface RecoveryBarProps {
  readonly locale: LocaleId;
  readonly notice: string | null;
  readonly error: string | null;
  readonly onRunAction: (action: RecoveryActionId) => void;
  readonly onManageDeviceFolders?: () => void;
  readonly onDismissBanner: () => void;
}

/**
 * Calm plain-language one-click Vault repair strip providing
 * `Locate Moved Folder`, `Rebuild Search & Thumbnail Cache`, and
 * `Verify Grounded Citations`, along with localized `role="status"` /
 * sanitized `role="alert"` banners.
 *
 * @param props Recovery banner state and action callbacks.
 * @returns Accessible recovery strip element.
 */
export function RecoveryBar({
  locale,
  notice,
  error,
  onRunAction,
  onManageDeviceFolders,
  onDismissBanner,
}: RecoveryBarProps) {
  const t = getWorkbenchTranslations(locale);

  return (
    <section
      aria-label={t.recoveryRegionLabel}
      data-testid="kveria-recovery-bar"
      className="space-y-2.5 rounded-lg border p-3 text-xs"
      style={{
        backgroundColor: "var(--surface-panel)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{t.recoveryHeading}</span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onRunAction("locate-moved-folder")}
            className="min-h-7 min-w-6 rounded border px-2.5 py-1 text-xs font-medium"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            {t.recoveryLocateFolderButton}
          </button>
          {onManageDeviceFolders !== undefined && (
            <button
              type="button"
              data-testid="kveria-recovery-manage-folders"
              onClick={() => onManageDeviceFolders()}
              className="min-h-7 min-w-6 rounded border px-2.5 py-1 text-xs font-medium"
              style={{
                backgroundColor: "var(--surface-elevated)",
                borderColor: "var(--border-subtle)",
              }}
            >
              {t.mapFoldersManageButton}
            </button>
          )}
          <button
            type="button"
            onClick={() => onRunAction("rebuild-cache")}
            className="min-h-7 min-w-6 rounded border px-2.5 py-1 text-xs font-medium"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            {t.recoveryRebuildCacheButton}
          </button>
          <button
            type="button"
            onClick={() => onRunAction("verify-citations")}
            className="min-h-7 min-w-6 rounded border px-2.5 py-1 text-xs font-semibold"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--accent-primary)",
            }}
          >
            {t.recoveryVerifyCitationsButton}
          </button>
        </div>
      </div>

      {notice !== null && (
        <div
          role="status"
          aria-live="polite"
          data-testid="kveria-recovery-notice"
          className="flex items-center justify-between gap-2 rounded border px-3 py-2 text-xs"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--accent-primary)",
          }}
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={onDismissBanner}
            className="min-h-6 min-w-6 rounded border px-2 py-0.5 text-[11px]"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            {t.recoveryDismissBanner}
          </button>
        </div>
      )}

      {error !== null && (
        <div
          role="alert"
          data-testid="kveria-recovery-error"
          className="flex items-center justify-between gap-2 rounded border px-3 py-2 text-xs"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--status-danger)",
            color: "var(--status-danger)",
          }}
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={onDismissBanner}
            className="min-h-6 min-w-6 rounded border px-2 py-0.5 text-[11px]"
            style={{ borderColor: "var(--status-danger)" }}
          >
            {t.recoveryDismissBanner}
          </button>
        </div>
      )}
    </section>
  );
}
