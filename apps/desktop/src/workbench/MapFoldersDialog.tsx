import { useEffect, useId, useRef } from "react";
import type { LocaleId } from "@kveria/core";
import { getWorkbenchTranslations } from "./i18n.ts";
import { IconFolder, IconFolderOpen } from "./Icons.tsx";
import type {
  ResolvedVaultSourceMountUi,
  VaultMountStatusReportUi,
} from "./types.ts";

/** Props accepted by `MapFoldersDialog`. */
export interface MapFoldersDialogProps {
  readonly open: boolean;
  readonly locale: LocaleId;
  readonly vaultName: string;
  readonly mountReport: VaultMountStatusReportUi | null;
  readonly busySourceId: string | null;
  readonly error: string | null;
  readonly onLocateFolder: (sourceRefId: string) => void;
  readonly onKeepOffline: (sourceRefId: string) => void;
  readonly onKeepAllOffline: () => void;
  readonly onClearOverride: (sourceRefId: string) => void;
  readonly onClose: () => void;
}

/**
 * Formats a `SourceRef.rootUri` into a calm, readable location hint without
 * exposing confusing URI noise.
 *
 * @param manifestRootUri Raw `rootUri` declared in `*.vault.jsonc`.
 * @returns Clean human-friendly location hint string.
 */
export function formatManifestRootHint(manifestRootUri: string): string {
  const trimmed = manifestRootUri.trim();
  if (trimmed.length === 0) {
    return "./";
  }
  if (trimmed.startsWith("file://")) {
    try {
      const parsed = new URL(trimmed);
      const decoded = decodeURIComponent(parsed.pathname);
      if (parsed.hostname.length > 0 && parsed.hostname !== "localhost") {
        return `${parsed.hostname}${decoded}`;
      }
      if (/^\/[A-Za-z]:(?:\/|$)/.test(decoded)) {
        return decoded.slice(1);
      }
      return decoded || trimmed;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function getMountStateBadge(
  mount: ResolvedVaultSourceMountUi,
  locale: LocaleId,
): {
  readonly label: string;
  readonly statusAttr: string;
} {
  const t = getWorkbenchTranslations(locale);
  switch (mount.state) {
    case "unmapped":
      return { label: t.mapFoldersStateUnmapped, statusAttr: "missing" };
    case "missing_on_disk":
      return { label: t.mapFoldersStateMissing, statusAttr: "missing" };
    case "offline_on_device":
      return { label: t.mapFoldersStateOffline, statusAttr: "offline" };
    case "resolved":
      return mount.origin === "local-override"
        ? { label: t.mapFoldersStateMapped, statusAttr: "synced" }
        : { label: t.mapFoldersStateResolved, statusAttr: "synced" };
  }
}

/**
 * Single consolidated native modal `<dialog>` allowing users to map external
 * `SourceRef` folders onto local directories on this device or mark them as
 * intentionally offline without editing the shared `*.vault.jsonc` manifest.
 *
 * @param props Modal visibility, mount report, busy/error state, and action handlers.
 * @returns Native `<dialog>` modal when open, or `null` when closed.
 */
export function MapFoldersDialog({
  open,
  locale,
  vaultName,
  mountReport,
  busySourceId,
  error,
  onLocateFolder,
  onKeepOffline,
  onKeepAllOffline,
  onClearOverride,
  onClose,
}: MapFoldersDialogProps) {
  const t = getWorkbenchTranslations(locale);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const descId = useId();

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

  if (!open) {
    return null;
  }

  const allSources = mountReport?.sources ?? [];
  const unresolvedSources = allSources.filter(
    (s) => s.state === "unmapped" || s.state === "missing_on_disk",
  );
  const managedSources = allSources.filter(
    (s) =>
      s.state === "offline_on_device" ||
      (s.state === "resolved" && s.origin === "local-override"),
  );
  const fallbackSources =
    unresolvedSources.length === 0 && managedSources.length === 0
      ? allSources
      : managedSources;

  const ssrOpenProp = typeof window === "undefined" ? { open: true } : {};

  const renderSourceRow = (mount: ResolvedVaultSourceMountUi) => {
    const badge = getMountStateBadge(mount, locale);
    const isAnyBusy = busySourceId !== null;
    const isUnresolved =
      mount.state === "unmapped" || mount.state === "missing_on_disk";
    const isOffline = mount.state === "offline_on_device";
    const isLocalOverride = mount.origin === "local-override";

    return (
      <li
        key={mount.sourceRefId}
        data-testid={`kveria-map-folder-row-${mount.sourceRefId}`}
        data-mount-state={mount.state}
        className="space-y-2 rounded-xl border p-3"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: isUnresolved
            ? "var(--border-k5-highlight)"
            : "var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <span
              aria-hidden="true"
              className="mt-0.5 inline-flex shrink-0"
              style={{ color: "var(--text-muted)" }}
            >
              <IconFolder size={15} />
            </span>
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold">{mount.label}</span>
                <span
                  className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                  style={{
                    backgroundColor: "var(--surface-code)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-muted)",
                  }}
                >
                  {mount.sourceRefId}
                </span>
              </div>
              <div
                className="truncate text-[11px]"
                style={{ color: "var(--text-muted)" }}
                title={mount.manifestRootUri}
              >
                {t.mapFoldersManifestHintLabel}:{" "}
                <span className="font-mono">
                  {formatManifestRootHint(mount.manifestRootUri)}
                </span>
              </div>
              {mount.override?.localRootUriOrPath !== undefined &&
                !isOffline && (
                  <div
                    className="truncate text-[11px]"
                    style={{ color: "var(--text-muted)" }}
                    title={
                      mount.resolvedPath ?? mount.override.localRootUriOrPath
                    }
                  >
                    {t.mapFoldersLocalOverrideLabel}:{" "}
                    <span className="font-mono">
                      {mount.resolvedPath ?? mount.override.localRootUriOrPath}
                    </span>
                  </div>
                )}
            </div>
          </div>

          <span
            data-status={badge.statusAttr}
            data-testid={`kveria-map-folder-state-${mount.sourceRefId}`}
            className="kveria-status-badge shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold"
          >
            {badge.label}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={isAnyBusy}
            data-testid={`kveria-map-locate-${mount.sourceRefId}`}
            onClick={() => onLocateFolder(mount.sourceRefId)}
            className={
              isUnresolved
                ? "kveria-btn kveria-btn-primary min-h-7 px-3 py-1 text-xs font-semibold"
                : "kveria-btn min-h-7 px-3 py-1 text-xs font-medium"
            }
          >
            <IconFolderOpen size={13} />
            <span>
              {isLocalOverride
                ? t.mapFoldersChangeButton
                : t.mapFoldersLocateButton}
            </span>
          </button>

          {!isOffline && (
            <button
              type="button"
              disabled={isAnyBusy}
              data-testid={`kveria-map-offline-${mount.sourceRefId}`}
              onClick={() => onKeepOffline(mount.sourceRefId)}
              className="kveria-btn min-h-7 px-3 py-1 text-xs font-medium"
            >
              {t.mapFoldersKeepOfflineButton}
            </button>
          )}

          {(isOffline || isLocalOverride) && (
            <button
              type="button"
              disabled={isAnyBusy}
              data-testid={`kveria-map-clear-${mount.sourceRefId}`}
              onClick={() => onClearOverride(mount.sourceRefId)}
              className="kveria-btn min-h-7 px-2.5 py-1 text-[11px]"
              style={{ color: "var(--text-muted)" }}
            >
              {t.mapFoldersClearOverrideButton}
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <dialog
      ref={dialogRef}
      {...ssrOpenProp}
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="kveria-map-folders-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="kveria-map-folders-dialog mx-auto my-auto w-full max-w-2xl overflow-hidden border p-0"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <header
        className="flex items-center justify-between gap-2 border-b px-5 py-3.5"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <IconFolderOpen size={16} aria-hidden="true" />
          <div className="min-w-0">
            <h1 id={titleId} className="truncate text-sm font-semibold">
              {t.mapFoldersDialogTitle}
            </h1>
            <p
              className="truncate text-[11px]"
              style={{ color: "var(--text-muted)" }}
            >
              {vaultName}
            </p>
          </div>
        </div>
        <button
          type="button"
          data-testid="kveria-map-folders-header-close"
          onClick={onClose}
          className="kveria-btn min-h-7 min-w-6 px-2.5 py-1 text-xs"
        >
          {t.settingsCloseButton}
        </button>
      </header>

      <div className="max-h-[70vh] space-y-4 overflow-y-auto p-5 text-xs">
        <p
          id={descId}
          className="rounded-lg border px-3 py-2.5 leading-relaxed"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          {t.mapFoldersDialogSubtitle}
        </p>

        {error !== null && (
          <div
            role="alert"
            data-testid="kveria-map-folders-error"
            className="rounded-lg border px-3 py-2 text-xs"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--status-danger)",
              color: "var(--status-danger)",
            }}
          >
            {error}
          </div>
        )}

        {unresolvedSources.length > 0 && (
          <section
            aria-label={t.mapFoldersUnresolvedSection}
            data-testid="kveria-map-folders-unresolved-section"
            className="space-y-2"
          >
            <h2
              className="text-[11px] font-semibold tracking-wide uppercase"
              style={{ color: "var(--text-muted)" }}
            >
              {t.mapFoldersUnresolvedSection} ({unresolvedSources.length})
            </h2>
            <ul className="space-y-2">
              {unresolvedSources.map(renderSourceRow)}
            </ul>
          </section>
        )}

        {fallbackSources.length > 0 ? (
          <section
            aria-label={t.mapFoldersManagedSection}
            data-testid="kveria-map-folders-managed-section"
            className="space-y-2"
          >
            <h2
              className="text-[11px] font-semibold tracking-wide uppercase"
              style={{ color: "var(--text-muted)" }}
            >
              {t.mapFoldersManagedSection}
            </h2>
            <ul className="space-y-2">
              {fallbackSources.map(renderSourceRow)}
            </ul>
          </section>
        ) : (
          unresolvedSources.length === 0 && (
            <p
              role="status"
              data-testid="kveria-map-folders-empty-ready"
              className="rounded-lg border px-3 py-2.5 text-xs"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-muted)",
              }}
            >
              {t.mapFoldersEmptyReady}
            </p>
          )
        )}

        <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
          {t.mapFoldersDeviceNote}
        </p>
      </div>

      <footer
        className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div>
          {unresolvedSources.length > 0 && (
            <button
              type="button"
              disabled={busySourceId !== null}
              data-testid="kveria-map-keep-all-offline"
              onClick={onKeepAllOffline}
              className="kveria-btn min-h-8 px-3.5 py-1.5 text-xs font-medium"
            >
              {t.mapFoldersKeepAllOfflineButton}
            </button>
          )}
        </div>
        <button
          type="button"
          autoFocus
          data-testid="kveria-map-folders-close"
          onClick={onClose}
          className="kveria-btn kveria-btn-tonal min-h-8 px-4 py-1.5 text-xs font-semibold"
        >
          {t.mapFoldersDoneButton}
        </button>
      </footer>
    </dialog>
  );
}
