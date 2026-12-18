import { useEffect, useId, useRef, useState } from "react";
import type { LocaleId } from "@kveria/core";
import {
  getWorkbenchTranslations,
  type PendingCrossSourceMovePrompt,
  type PendingDetachSourceConfirmation,
  type PendingLinkUpdatePrompt,
  type PendingTrashConfirmation,
  type VaultLinkUpdateToast,
} from "@kveria/workbench-state";
import { IconCheck, IconClose, IconFolder, IconTrash } from "./Icons.tsx";

function useNativeModalDialog(
  dialogRef: { readonly current: HTMLDialogElement | null },
  open: boolean,
): void {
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
  }, [dialogRef, open]);
}

/** Props accepted by `VaultFileOpsDialogs`. */
export interface VaultFileOpsDialogsProps {
  readonly locale: LocaleId;
  readonly pendingTrash: PendingTrashConfirmation | null;
  readonly pendingDetach: PendingDetachSourceConfirmation | null;
  readonly pendingCrossMove: PendingCrossSourceMovePrompt | null;
  readonly pendingLinkPrompt: PendingLinkUpdatePrompt | null;
  readonly onResolveTrash: (confirmed: boolean) => void;
  readonly onResolveDetach: (confirmed: boolean) => void;
  readonly onResolveCrossMove: (decision: "move" | "copy" | "cancel") => void;
  readonly onResolveLinkPrompt: (
    decision: "always" | "never" | "cancel",
  ) => void;
}

/**
 * Native modal `<dialog>` suite for Explorer file/source safety confirmations:
 * 1. OS Trash non-empty folder or Trash-unavailable permanent delete fallback;
 * 2. Manifest-only `SourceRef` detach confirmation;
 * 3. Cross-`SourceRef` drag-and-drop Move / Copy / Cancel prompt;
 * 4. Incoming-link rewrite confirmation when `linkUpdatePolicy === "ask"`.
 *
 * @param props Active pending prompt states and resolution callbacks.
 * @returns Native `<dialog>` modals when any prompt is open, or `null`.
 */
export function VaultFileOpsDialogs({
  locale,
  pendingTrash,
  pendingDetach,
  pendingCrossMove,
  pendingLinkPrompt,
  onResolveTrash,
  onResolveDetach,
  onResolveCrossMove,
  onResolveLinkPrompt,
}: VaultFileOpsDialogsProps) {
  const t = getWorkbenchTranslations(locale);
  const trashDialogRef = useRef<HTMLDialogElement | null>(null);
  const detachDialogRef = useRef<HTMLDialogElement | null>(null);
  const crossMoveDialogRef = useRef<HTMLDialogElement | null>(null);
  const linkPromptDialogRef = useRef<HTMLDialogElement | null>(null);

  const trashTitleId = useId();
  const detachTitleId = useId();
  const crossMoveTitleId = useId();
  const linkPromptTitleId = useId();

  useNativeModalDialog(trashDialogRef, pendingTrash !== null);
  useNativeModalDialog(detachDialogRef, pendingDetach !== null);
  useNativeModalDialog(crossMoveDialogRef, pendingCrossMove !== null);
  useNativeModalDialog(linkPromptDialogRef, pendingLinkPrompt !== null);

  const ssrOpenProp = typeof window === "undefined" ? { open: true } : {};

  return (
    <>
      {pendingTrash !== null && (
        <dialog
          ref={trashDialogRef}
          {...ssrOpenProp}
          {...({ closedby: "any" } as Record<string, string>)}
          aria-labelledby={trashTitleId}
          data-testid="kveria-trash-confirm-dialog"
          onCancel={(event) => {
            event.preventDefault();
            onResolveTrash(false);
          }}
          className="kveria-consent-dialog mx-auto my-auto w-full max-w-md border p-5"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <IconTrash size={16} />
              <h1 id={trashTitleId} className="text-sm font-bold">
                {(pendingTrash.reason === "trash_unavailable"
                  ? t.explorerTrashUnavailableTitle
                  : t.explorerTrashDialogTitle
                ).replace("{name}", pendingTrash.itemName)}
              </h1>
            </div>
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              {pendingTrash.reason === "trash_unavailable"
                ? t.explorerTrashUnavailableBody
                : t.explorerTrashNonEmptyBody.replace(
                    "{count}",
                    String(pendingTrash.entryCount ?? 0),
                  )}
            </p>
            <p
              className="truncate rounded border px-2 py-1 font-mono text-[11px]"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-muted)",
              }}
              title={pendingTrash.itemPath}
            >
              {pendingTrash.itemPath}
            </p>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                autoFocus
                data-testid="kveria-trash-cancel-btn"
                onClick={() => onResolveTrash(false)}
                className="kveria-btn min-h-7 px-3 py-1 text-xs font-medium"
              >
                {t.explorerManualCancel}
              </button>
              <button
                type="button"
                data-testid="kveria-trash-confirm-btn"
                onClick={() => onResolveTrash(true)}
                className="kveria-btn min-h-7 px-3 py-1 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--status-danger)",
                  borderColor: "var(--status-danger)",
                  color: "var(--md-on-primary)",
                }}
              >
                {pendingTrash.reason === "trash_unavailable"
                  ? t.explorerTrashPermanentButton
                  : t.explorerTrashConfirmButton}
              </button>
            </div>
          </div>
        </dialog>
      )}

      {pendingDetach !== null && (
        <dialog
          ref={detachDialogRef}
          {...ssrOpenProp}
          {...({ closedby: "any" } as Record<string, string>)}
          aria-labelledby={detachTitleId}
          data-testid="kveria-detach-confirm-dialog"
          onCancel={(event) => {
            event.preventDefault();
            onResolveDetach(false);
          }}
          className="kveria-consent-dialog mx-auto my-auto w-full max-w-md border p-5"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <IconFolder size={16} />
              <h1 id={detachTitleId} className="text-sm font-bold">
                {t.explorerDetachDialogTitle.replace(
                  "{name}",
                  pendingDetach.label,
                )}
              </h1>
            </div>
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              {t.explorerDetachDialogBody}
            </p>
            <p
              className="truncate rounded border px-2 py-1 font-mono text-[11px]"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-muted)",
              }}
              title={pendingDetach.rootPath}
            >
              {pendingDetach.rootPath}
            </p>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                autoFocus
                data-testid="kveria-detach-cancel-btn"
                onClick={() => onResolveDetach(false)}
                className="kveria-btn min-h-7 px-3 py-1 text-xs font-medium"
              >
                {t.explorerManualCancel}
              </button>
              <button
                type="button"
                data-testid="kveria-detach-confirm-btn"
                onClick={() => onResolveDetach(true)}
                className="kveria-btn kveria-btn-primary min-h-7 px-3 py-1 text-xs font-semibold"
              >
                {t.explorerDetachConfirmButton}
              </button>
            </div>
          </div>
        </dialog>
      )}

      {pendingCrossMove !== null && (
        <dialog
          ref={crossMoveDialogRef}
          {...ssrOpenProp}
          {...({ closedby: "any" } as Record<string, string>)}
          aria-labelledby={crossMoveTitleId}
          data-testid="kveria-cross-source-move-dialog"
          onCancel={(event) => {
            event.preventDefault();
            onResolveCrossMove("cancel");
          }}
          className="kveria-consent-dialog mx-auto my-auto w-full max-w-md border p-5"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          <div className="space-y-3">
            <h1 id={crossMoveTitleId} className="text-sm font-bold">
              {t.explorerCrossMoveDialogTitle.replace(
                "{name}",
                pendingCrossMove.itemName,
              )}
            </h1>
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              {t.explorerCrossMoveDialogBody
                .replace("{name}", pendingCrossMove.itemName)
                .replace("{target}", pendingCrossMove.targetFolderName)
                .replace("{targetSource}", pendingCrossMove.targetSourceRefId)
                .replace("{originSource}", pendingCrossMove.originSourceRefId)}
            </p>
            {pendingCrossMove.originReadOnly && (
              <p
                data-testid="kveria-cross-source-readonly-note"
                className="rounded border px-2.5 py-2 text-xs"
                style={{
                  backgroundColor: "var(--surface-k5-highlight)",
                  borderColor: "var(--border-k5-highlight)",
                }}
              >
                {t.explorerCrossMoveReadOnlyNote.replace(
                  "{originSource}",
                  pendingCrossMove.originSourceRefId,
                )}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                autoFocus={pendingCrossMove.originReadOnly}
                data-testid="kveria-cross-source-cancel-btn"
                onClick={() => onResolveCrossMove("cancel")}
                className="kveria-btn min-h-7 px-3 py-1 text-xs font-medium"
              >
                {t.explorerManualCancel}
              </button>
              <button
                type="button"
                data-testid="kveria-cross-source-copy-btn"
                onClick={() => onResolveCrossMove("copy")}
                className="kveria-btn kveria-btn-tonal min-h-7 px-3 py-1 text-xs font-semibold"
              >
                {t.explorerCrossMoveCopyButton}
              </button>
              <button
                type="button"
                disabled={pendingCrossMove.originReadOnly}
                autoFocus={!pendingCrossMove.originReadOnly}
                data-testid="kveria-cross-source-move-btn"
                onClick={() => onResolveCrossMove("move")}
                className="kveria-btn kveria-btn-primary min-h-7 px-3 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t.explorerCrossMoveMoveButton}
              </button>
            </div>
          </div>
        </dialog>
      )}

      {pendingLinkPrompt !== null && (
        <dialog
          ref={linkPromptDialogRef}
          {...ssrOpenProp}
          {...({ closedby: "any" } as Record<string, string>)}
          aria-labelledby={linkPromptTitleId}
          data-testid="kveria-link-update-prompt-dialog"
          onCancel={(event) => {
            event.preventDefault();
            onResolveLinkPrompt("cancel");
          }}
          className="kveria-consent-dialog mx-auto my-auto w-full max-w-md border p-5"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          <div className="space-y-3">
            <h1 id={linkPromptTitleId} className="text-sm font-bold">
              {t.explorerLinkPromptDialogTitle.replace(
                "{name}",
                pendingLinkPrompt.itemName,
              )}
            </h1>
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              {t.explorerLinkPromptDialogBody
                .replace("{links}", String(pendingLinkPrompt.pendingLinkCount))
                .replace("{files}", String(pendingLinkPrompt.pendingFileCount))}
            </p>
            {pendingLinkPrompt.skippedReadOnlyCount > 0 && (
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                {t.explorerLinkPromptReadOnlyNote.replace(
                  "{count}",
                  String(pendingLinkPrompt.skippedReadOnlyCount),
                )}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                data-testid="kveria-link-prompt-cancel-btn"
                onClick={() => onResolveLinkPrompt("cancel")}
                className="kveria-btn min-h-7 px-3 py-1 text-xs font-medium"
              >
                {t.explorerManualCancel}
              </button>
              <button
                type="button"
                data-testid="kveria-link-prompt-skip-btn"
                onClick={() => onResolveLinkPrompt("never")}
                className="kveria-btn min-h-7 px-3 py-1 text-xs font-medium"
              >
                {t.explorerLinkPromptSkipButton}
              </button>
              <button
                type="button"
                autoFocus
                data-testid="kveria-link-prompt-update-btn"
                onClick={() => onResolveLinkPrompt("always")}
                className="kveria-btn kveria-btn-primary min-h-7 px-3 py-1 text-xs font-semibold"
              >
                {t.explorerLinkPromptUpdateButton}
              </button>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}

/** Props accepted by `LinkUpdateToastBanner`. */
export interface LinkUpdateToastBannerProps {
  readonly locale: LocaleId;
  readonly toast: VaultLinkUpdateToast | null;
  readonly suppressedByModal?: boolean;
  readonly onDismiss: () => void;
}

/**
 * Calm non-intrusive status toast summarizing incoming-link updates (and any
 * read-only folder skips) after a file rename or move. Pauses auto-dismissal
 * while focused or hovered and remains keyboard-dismissible.
 *
 * @param props Active locale, toast payload, modal suppression flag, and dismiss callback.
 * @returns Accessible status toast region when active, or `null`.
 */
export function LinkUpdateToastBanner({
  locale,
  toast,
  suppressedByModal = false,
  onDismiss,
}: LinkUpdateToastBannerProps) {
  const t = getWorkbenchTranslations(locale);
  const [paused, setPaused] = useState(false);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (toast === null || paused || suppressedByModal) {
      return;
    }
    const timer = setTimeout(() => {
      onDismissRef.current();
    }, 6500);
    return () => clearTimeout(timer);
  }, [toast, paused, suppressedByModal]);

  useEffect(() => {
    if (toast === null || suppressedByModal || typeof window === "undefined") {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onDismissRef.current();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [toast, suppressedByModal]);

  if (toast === null || suppressedByModal) {
    return (
      <div
        role="region"
        aria-label={t.explorerNotificationsRegionLabel}
        className="pointer-events-none fixed right-4 bottom-8 z-50"
      />
    );
  }

  const title =
    toast.action === "rename"
      ? t.explorerLinkToastRenamedTitle.replace("{name}", toast.itemName)
      : toast.action === "copy"
        ? t.explorerLinkToastCopiedTitle.replace("{name}", toast.itemName)
        : t.explorerLinkToastMovedTitle.replace("{name}", toast.itemName);

  const summary =
    toast.rewrittenLinkCount > 0
      ? t.explorerLinkToastSummary
          .replace("{links}", String(toast.rewrittenLinkCount))
          .replace("{files}", String(toast.rewrittenFileCount))
      : t.explorerLinkToastZeroSummary;

  return (
    <div
      role="region"
      aria-label={t.explorerNotificationsRegionLabel}
      className="pointer-events-none fixed right-4 bottom-8 z-50 max-w-sm"
    >
      <div
        role="status"
        aria-live="polite"
        data-testid="kveria-link-update-toast"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocusCapture={() => setPaused(true)}
        onBlurCapture={() => setPaused(false)}
        className="pointer-events-auto flex items-start gap-2.5 rounded-xl border p-3 shadow-lg"
        style={{
          backgroundColor: "var(--surface-elevated)",
          borderColor: "var(--border-subtle)",
          borderInlineStart: "4px solid var(--status-success)",
          color: "var(--text-primary)",
        }}
      >
        <span
          aria-hidden="true"
          className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
          style={{
            backgroundColor: "var(--md-primary-container)",
            color: "var(--status-success)",
          }}
        >
          <IconCheck size={12} />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5 text-xs">
          <p className="truncate font-semibold">{title}</p>
          <p style={{ color: "var(--text-muted)" }}>{summary}</p>
          {toast.skippedReadOnlyCount > 0 && (
            <p
              data-testid="kveria-link-update-toast-readonly"
              className="text-[11px]"
              style={{ color: "var(--status-warning)" }}
            >
              {t.explorerLinkToastReadOnlySkipped.replace(
                "{count}",
                String(toast.skippedReadOnlyCount),
              )}
            </p>
          )}
        </div>
        <button
          type="button"
          data-testid="kveria-link-update-toast-close"
          aria-label={t.explorerLinkToastCloseButton}
          onClick={onDismiss}
          className="kveria-btn min-h-6 min-w-6 shrink-0 p-1"
        >
          <IconClose size={12} />
        </button>
      </div>
    </div>
  );
}
