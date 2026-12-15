import { useMemo } from "react";
import type { LocaleId } from "@kveria/core";
import type { NoteConflictState } from "../store.ts";
import { getWorkbenchTranslations } from "./i18n.ts";

/** Line classification inside a non-destructive conflict diff comparison. */
export type ConflictDiffLineKind = "same" | "local" | "disk";

/** Single rendered line entry produced by `computeLineDiff`. */
export interface ConflictDiffLineEntry {
  readonly kind: ConflictDiffLineKind;
  readonly text: string;
  readonly localLine?: number;
  readonly diskLine?: number;
}

const MAX_LCS_MATRIX_CELLS = 40_000;

/** Maximum number of diff rows rendered inline before truncating with a calm notice. */
export const MAX_RENDERED_DIFF_LINES = 500;

/**
 * Computes a deterministic line-by-line diff between the local editor buffer
 * and the current disk version without mutating either input.
 *
 * Uses dynamic-programming LCS when `M * N <= 40_000`, falling back to a
 * linear prefix/suffix slice for oversized documents.
 *
 * Complexity: Time `O(min(M * N, 40_000))`, Space `O(min(M * N, 40_000))`.
 *
 * @param localText Current in-memory editor text.
 * @param diskText Latest text read from disk.
 * @returns Ordered `ConflictDiffLineEntry` sequence for inline display.
 */
export function computeLineDiff(
  localText: string,
  diskText: string,
): readonly ConflictDiffLineEntry[] {
  const localLines = localText.split(/\r?\n/);
  const diskLines = diskText.split(/\r?\n/);
  const m = localLines.length;
  const n = diskLines.length;

  if (m * n > MAX_LCS_MATRIX_CELLS) {
    return computeBoundedPrefixSuffixDiff(localLines, diskLines);
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );
  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j -= 1) {
      row[j] =
        localLines[i] === diskLines[j]
          ? nextRow[j + 1]! + 1
          : Math.max(nextRow[j]!, row[j + 1]!);
    }
  }

  const out: ConflictDiffLineEntry[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (localLines[i] === diskLines[j]) {
      out.push({
        kind: "same",
        text: localLines[i]!,
        localLine: i + 1,
        diskLine: j + 1,
      });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      out.push({
        kind: "local",
        text: localLines[i]!,
        localLine: i + 1,
      });
      i += 1;
    } else {
      out.push({
        kind: "disk",
        text: diskLines[j]!,
        diskLine: j + 1,
      });
      j += 1;
    }
  }
  while (i < m) {
    out.push({ kind: "local", text: localLines[i]!, localLine: i + 1 });
    i += 1;
  }
  while (j < n) {
    out.push({ kind: "disk", text: diskLines[j]!, diskLine: j + 1 });
    j += 1;
  }
  return out;
}

function computeBoundedPrefixSuffixDiff(
  localLines: readonly string[],
  diskLines: readonly string[],
): readonly ConflictDiffLineEntry[] {
  const minLen = Math.min(localLines.length, diskLines.length);
  let prefix = 0;
  while (prefix < minLen && localLines[prefix] === diskLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    localLines[localLines.length - 1 - suffix] ===
      diskLines[diskLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const out: ConflictDiffLineEntry[] = [];
  for (let i = 0; i < prefix; i += 1) {
    out.push({
      kind: "same",
      text: localLines[i]!,
      localLine: i + 1,
      diskLine: i + 1,
    });
  }
  for (let i = prefix; i < localLines.length - suffix; i += 1) {
    out.push({ kind: "local", text: localLines[i]!, localLine: i + 1 });
  }
  for (let j = prefix; j < diskLines.length - suffix; j += 1) {
    out.push({ kind: "disk", text: diskLines[j]!, diskLine: j + 1 });
  }
  for (let s = suffix; s > 0; s -= 1) {
    const localIdx = localLines.length - s;
    const diskIdx = diskLines.length - s;
    out.push({
      kind: "same",
      text: localLines[localIdx]!,
      localLine: localIdx + 1,
      diskLine: diskIdx + 1,
    });
  }
  return out;
}

/** Props accepted by `NoteSyncBanner`. */
export interface NoteSyncBannerProps {
  readonly locale: LocaleId;
  readonly noteTitle: string;
  readonly deletedOnDisk?: boolean;
  readonly conflict?: NoteConflictState;
  readonly localText: string;
  readonly saving?: boolean;
  readonly onToggleDiff: () => void;
  readonly onReloadFromDisk: () => void;
  readonly onOverwriteDisk: () => void;
  readonly onSaveAsCopy: () => void;
  readonly onSaveDeletedBack: () => void;
  readonly onCloseDeletedTab: () => void;
}

/**
 * Non-destructive editor banner handling two external sync states above the
 * Markdown editor:
 * 1. External deletion (`deletedOnDisk`): keeps the tab open with `[Save back to disk]` and `[Close]`.
 * 2. Dirty-tab conflict (`conflict`): pauses auto-save and offers `[Diff]`, `[Reload from disk]`, `[Overwrite disk]`, and `[Save as copy]`.
 *
 * @param props Current buffer sync state and resolution callbacks.
 * @returns Accessible alert banner element, or `null` when synchronized.
 */
export function NoteSyncBanner({
  locale,
  noteTitle,
  deletedOnDisk = false,
  conflict,
  localText,
  saving = false,
  onToggleDiff,
  onReloadFromDisk,
  onOverwriteDisk,
  onSaveAsCopy,
  onSaveDeletedBack,
  onCloseDeletedTab,
}: NoteSyncBannerProps) {
  const showDiff = conflict?.showDiff === true;
  const conflictDiskText = conflict?.diskText ?? null;

  const allDiffLines = useMemo(() => {
    if (!showDiff || conflictDiskText === null) {
      return [];
    }
    return computeLineDiff(localText, conflictDiskText);
  }, [showDiff, conflictDiskText, localText]);

  if (!deletedOnDisk && conflict === undefined) {
    return null;
  }
  const t = getWorkbenchTranslations(locale);

  if (deletedOnDisk) {
    return (
      <section
        role="alert"
        data-testid="kveria-note-deleted-banner"
        className="mx-3 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--status-danger)",
          color: "var(--text-primary)",
        }}
      >
        <div className="min-w-0 space-y-0.5">
          <p
            className="font-semibold"
            style={{ color: "var(--status-danger)" }}
          >
            {t.externalDeletedBannerTitle} · {noteTitle}
          </p>
          <p style={{ color: "var(--text-muted)" }}>
            {t.externalDeletedBannerBody}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="kveria-note-deleted-save-back"
            disabled={saving}
            onClick={onSaveDeletedBack}
            className="kveria-btn kveria-btn-tonal min-h-7 px-2.5 py-1 text-xs font-semibold"
            style={{
              borderColor: "var(--accent-primary)",
            }}
          >
            {t.externalDeletedSaveBackButton}
          </button>
          <button
            type="button"
            data-testid="kveria-note-deleted-close"
            onClick={onCloseDeletedTab}
            className="kveria-btn min-h-7 px-2.5 py-1 text-xs font-medium"
            style={{
              borderColor: "var(--status-danger)",
              color: "var(--status-danger)",
            }}
          >
            {t.externalDeletedCloseButton}
          </button>
        </div>
      </section>
    );
  }

  if (conflict === undefined) {
    return null;
  }

  const isDiffTruncated = allDiffLines.length > MAX_RENDERED_DIFF_LINES;
  const visibleDiffLines = isDiffTruncated
    ? allDiffLines.slice(0, MAX_RENDERED_DIFF_LINES)
    : allDiffLines;

  return (
    <section
      role="alert"
      data-testid="kveria-note-conflict-banner"
      className="mx-3 mt-2 space-y-2 rounded-lg border px-3 py-2 text-xs"
      style={{
        backgroundColor: "var(--surface-panel)",
        borderColor: "var(--status-warning)",
        color: "var(--text-primary)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p
            className="font-semibold"
            style={{ color: "var(--status-warning)" }}
          >
            {t.externalConflictBannerTitle} · {noteTitle}
          </p>
          <p style={{ color: "var(--text-muted)" }}>
            {t.externalConflictBannerBody}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="kveria-conflict-action-diff"
            aria-pressed={conflict.showDiff}
            onClick={onToggleDiff}
            className="kveria-btn min-h-7 px-2.5 py-1 text-xs font-medium"
            style={{
              borderColor: conflict.showDiff
                ? "var(--accent-primary)"
                : "var(--border-subtle)",
            }}
          >
            {t.externalConflictActionDiff}
          </button>
          <button
            type="button"
            data-testid="kveria-conflict-action-reload"
            onClick={onReloadFromDisk}
            className="kveria-btn min-h-7 px-2.5 py-1 text-xs font-medium"
          >
            {t.externalConflictActionReload}
          </button>
          <button
            type="button"
            data-testid="kveria-conflict-action-overwrite"
            disabled={saving}
            onClick={onOverwriteDisk}
            className="kveria-btn kveria-btn-tonal min-h-7 px-2.5 py-1 text-xs font-semibold"
            style={{
              borderColor: "var(--status-warning)",
            }}
          >
            {t.externalConflictActionOverwrite}
          </button>
          <button
            type="button"
            data-testid="kveria-conflict-action-save-copy"
            onClick={onSaveAsCopy}
            className="kveria-btn min-h-7 px-2.5 py-1 text-xs font-medium"
          >
            {t.externalConflictActionSaveCopy}
          </button>
        </div>
      </div>

      {conflict.showDiff && (
        <div
          role="region"
          aria-label={t.externalConflictDiffRegionLabel}
          data-testid="kveria-conflict-diff-view"
          className="max-h-56 overflow-auto rounded border p-2"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            fontFamily: "var(--kveria-font-mono)",
            fontSize: "var(--kveria-font-mono-size)",
          }}
        >
          <div
            className="mb-1.5 flex flex-wrap items-center gap-3 border-b pb-1 text-[11px]"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <span style={{ color: "var(--status-success)" }}>
              + {t.externalConflictDiffLocalLabel}
            </span>
            <span style={{ color: "var(--status-danger)" }}>
              - {t.externalConflictDiffDiskLabel}
            </span>
          </div>

          {conflict.diskText === null ? (
            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              {t.externalConflictDiffUnavailable}
            </p>
          ) : conflict.diskText === localText ? (
            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              {t.externalConflictDiffIdentical}
            </p>
          ) : (
            <div className="space-y-0.5">
              {visibleDiffLines.map((entry, idx) => {
                const marker =
                  entry.kind === "local"
                    ? "+"
                    : entry.kind === "disk"
                      ? "-"
                      : " ";
                const rowColor =
                  entry.kind === "local"
                    ? "var(--status-success)"
                    : entry.kind === "disk"
                      ? "var(--status-danger)"
                      : "var(--text-primary)";
                const lineNum =
                  entry.kind === "local"
                    ? entry.localLine
                    : entry.kind === "disk"
                      ? entry.diskLine
                      : entry.localLine;
                return (
                  <div
                    key={`${idx}-${entry.kind}-${lineNum ?? 0}`}
                    data-diff-kind={entry.kind}
                    className="flex gap-2 whitespace-pre-wrap break-words rounded px-1.5 py-0.5 text-[11px]"
                    style={{ color: rowColor }}
                  >
                    <span
                      className="w-7 shrink-0 select-none text-right"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {lineNum ?? ""}
                    </span>
                    <span className="w-3 shrink-0 select-none font-bold">
                      {marker}
                    </span>
                    <span className="min-w-0 flex-1">
                      {entry.text.length > 0 ? entry.text : " "}
                    </span>
                  </div>
                );
              })}
              {isDiffTruncated && (
                <p
                  data-testid="kveria-conflict-diff-truncated"
                  className="pt-1 text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {t.externalConflictDiffTruncatedNotice
                    .replace("{shown}", String(MAX_RENDERED_DIFF_LINES))
                    .replace("{total}", String(allDiffLines.length))}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
