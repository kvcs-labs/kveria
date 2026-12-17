import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";
import type { LocaleId, SourceRefAccessMode } from "@kveria/core";
import { IconUpload } from "./Icons.tsx";
import { inferExplorerKindFromName } from "./file-kind.ts";
import { getWorkbenchTranslations } from "./i18n.ts";
import {
  getKveriaBridge,
  type DroppedFileEntry,
  type KveriaRendererBridge,
  type VaultImportDroppedItemErrorUi,
} from "./types.ts";

/** MIME type carrying internal Kveria panel/explorer drag-to-dock descriptors. */
export const KVERIA_PANEL_DRAG_MIME = "application/x-kveria-panel-tab";

/** MIME type carrying internal Explorer tree item drag-and-drop descriptors. */
export const KVERIA_EXPLORER_ITEM_DRAG_MIME =
  "application/x-kveria-explorer-item";

/** Maximum text size read by the legacy in-memory drop fallback (2 MiB). */
export const MAX_BROWSER_READ_BYTES = 2 * 1024 * 1024;

/** Minimal `DataTransfer` surface consumed by drop-detection helpers. */
export interface DropDataTransferLike {
  readonly types?: ArrayLike<string> | null;
  readonly files?: ArrayLike<File> | null;
  readonly items?: ArrayLike<{
    readonly kind?: string;
    readonly type?: string;
    getAsFile?: () => File | null;
  }> | null;
  dropEffect?: string;
}

function listDataTransferTypes(
  dataTransfer: DropDataTransferLike | null | undefined,
): readonly string[] {
  if (
    dataTransfer === null ||
    dataTransfer === undefined ||
    dataTransfer.types === undefined ||
    dataTransfer.types === null
  ) {
    return [];
  }
  try {
    return Array.from(dataTransfer.types);
  } catch {
    return [];
  }
}

/**
 * Returns `true` when a drag carries Kveria's internal panel/explorer MIME
 * types, which must never trigger OS file import or the external drop overlay.
 *
 * @param dataTransfer Drag event `DataTransfer` or test stub.
 * @returns Whether the drag originated inside Kveria.
 */
export function isInternalKveriaDrag(
  dataTransfer: DropDataTransferLike | null | undefined,
): boolean {
  const types = listDataTransferTypes(dataTransfer);
  return (
    types.includes(KVERIA_PANEL_DRAG_MIME) ||
    types.includes(KVERIA_EXPLORER_ITEM_DRAG_MIME)
  );
}

function countTransferFiles(
  dataTransfer: DropDataTransferLike | null | undefined,
): number {
  if (dataTransfer === null || dataTransfer === undefined) {
    return 0;
  }
  const fileCount = dataTransfer.files?.length ?? 0;
  if (fileCount > 0) {
    return fileCount;
  }
  const items = dataTransfer.items;
  if (items === undefined || items === null) {
    return 0;
  }
  let count = 0;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item?.kind === "file") {
      count += 1;
    }
  }
  return count;
}

/**
 * Detects an external OS file/folder drag while explicitly ignoring internal
 * Kveria panel/Explorer drags.
 *
 * @param dataTransfer Drag event `DataTransfer` or test stub.
 * @returns `true` when at least one external file is being dragged.
 */
export function isExternalFileDrag(
  dataTransfer: DropDataTransferLike | null | undefined,
): boolean {
  if (isInternalKveriaDrag(dataTransfer)) {
    return false;
  }
  const types = listDataTransferTypes(dataTransfer);
  if (types.includes("Files")) {
    return true;
  }
  return countTransferFiles(dataTransfer) > 0;
}

/**
 * Extracts `File` objects from a drop `DataTransfer`, supporting both
 * `dataTransfer.files` and `dataTransfer.items` for directory drops.
 *
 * @param dataTransfer Drag event `DataTransfer` or test stub.
 * @returns Extracted browser `File` instances.
 */
export function extractDroppedFiles(
  dataTransfer: DropDataTransferLike | null | undefined,
): readonly File[] {
  if (dataTransfer === null || dataTransfer === undefined) {
    return [];
  }
  const files: File[] = [];
  if (dataTransfer.files !== undefined && dataTransfer.files !== null) {
    for (let i = 0; i < dataTransfer.files.length; i += 1) {
      const file = dataTransfer.files[i];
      if (file !== undefined && file !== null) {
        files.push(file);
      }
    }
  }
  if (
    files.length === 0 &&
    dataTransfer.items !== undefined &&
    dataTransfer.items !== null
  ) {
    for (let i = 0; i < dataTransfer.items.length; i += 1) {
      const item = dataTransfer.items[i];
      if (item?.kind !== "file") {
        continue;
      }
      const file = item.getAsFile?.();
      if (file !== undefined && file !== null) {
        files.push(file);
      }
    }
  }
  return files;
}

/**
 * Resolves real absolute OS paths for dropped `File` objects using the
 * sandboxed preload `getPathForFile` bridge. Returns `null` only when the
 * bridge or path API is unavailable (legacy demo/browser fallback mode).
 *
 * @param files Dropped browser `File` objects.
 * @param bridge Optional preload bridge override (defaults to `window.kveria`).
 * @returns Resolved entries or `null` when path resolution is unavailable.
 */
export function resolveDroppedFileEntries(
  files: readonly File[],
  bridge: KveriaRendererBridge | undefined = getKveriaBridge(),
): readonly DroppedFileEntry[] | null {
  const getPath = bridge?.getPathForFile;
  if (getPath === undefined) {
    return null;
  }
  const entries: DroppedFileEntry[] = [];
  for (const file of files) {
    const rawName =
      typeof file.name === "string" && file.name.trim().length > 0
        ? file.name.trim()
        : "dropped-item";
    let resolved: string | null;
    try {
      resolved = getPath(file);
    } catch {
      resolved = null;
    }
    const trimmedPath = typeof resolved === "string" ? resolved.trim() : "";
    entries.push({
      name: rawName,
      isDirectory: false,
      ...(trimmedPath.length > 0 ? { path: trimmedPath } : {}),
    });
  }
  return entries;
}

/**
 * Legacy in-memory fallback used only when the Electron path/import bridge is
 * unavailable (browser demo and legacy unit tests). Reads small text notes and
 * preserves the historical zero-size/extensionless directory heuristic.
 *
 * @param files Dropped browser `File` objects.
 * @param options Whether to infer folders with the legacy heuristic.
 * @returns Entries compatible with `ingestDroppedFiles`.
 */
export async function readLegacyDroppedEntries(
  files: readonly File[],
  options: { readonly inferDirectories?: boolean } = {},
): Promise<readonly DroppedFileEntry[]> {
  const inferDirectories = options.inferDirectories === true;
  const entries: DroppedFileEntry[] = [];
  for (const file of files) {
    if (file === undefined || file.name.trim().length === 0) {
      continue;
    }
    const isDirectory =
      inferDirectories && !file.name.includes(".") && file.size === 0;
    let textContent: string | undefined;
    if (
      !isDirectory &&
      inferExplorerKindFromName(file.name) === "note" &&
      file.size <= MAX_BROWSER_READ_BYTES &&
      typeof file.text === "function"
    ) {
      try {
        textContent = await file.text();
      } catch {
        textContent = undefined;
      }
    }
    entries.push({
      name: file.name.trim(),
      isDirectory,
      ...(textContent !== undefined ? { textContent } : {}),
    });
  }
  return entries;
}

/** Callbacks required to dispatch dropped files into the workbench store. */
export interface DropImportStoreActions {
  readonly importDroppedEntries: (
    entries: readonly DroppedFileEntry[],
    options?: { readonly folderAccess?: SourceRefAccessMode },
  ) => Promise<boolean>;
  readonly ingestDroppedFiles: (files: readonly DroppedFileEntry[]) => void;
}

/**
 * Resolves dropped `File` objects through the preload bridge and dispatches a
 * persistent Vault import, falling back to the legacy in-memory ingest only
 * when the bridge import/path API is unavailable.
 *
 * @param actions Store import and legacy ingest callbacks.
 * @param files Dropped browser `File` objects.
 * @param bridge Optional preload bridge override.
 * @returns Whether the persistent import completed without errors.
 */
export async function dispatchDroppedFiles(
  actions: DropImportStoreActions,
  files: readonly File[],
  bridge: KveriaRendererBridge | undefined = getKveriaBridge(),
): Promise<boolean> {
  if (files.length === 0) {
    return false;
  }
  const canImportPersistently =
    bridge?.importVaultDroppedItems !== undefined &&
    bridge.getPathForFile !== undefined;
  if (canImportPersistently) {
    const entries = resolveDroppedFileEntries(files, bridge);
    if (entries !== null) {
      return await actions.importDroppedEntries(entries);
    }
  }
  const legacyEntries = await readLegacyDroppedEntries(files, {
    inferDirectories: true,
  });
  if (legacyEntries.length > 0) {
    actions.ingestDroppedFiles(legacyEntries);
  }
  return false;
}

/** Transition result returned by `ExternalDropTracker` handlers. */
export interface DropTrackerTransition {
  readonly handled: boolean;
  readonly activeChanged: boolean;
}

/**
 * Pure flicker-free drag-depth state machine backing `useExternalFileDrop`.
 * Child `dragenter`/`dragleave` pairs keep `active` true until the final
 * pointer exit, while internal Kveria drags are ignored and Escape/drop clear.
 */
export class ExternalDropTracker {
  private depth = 0;
  private active = false;

  /** Whether an external file drag is currently active. */
  get isActive(): boolean {
    return this.active;
  }

  /** Current nested drag-enter depth counter. */
  get dragDepth(): number {
    return this.depth;
  }

  /**
   * Handles a `dragenter` event.
   *
   * @param dataTransfer Event transfer payload.
   * @returns Handled flag and whether active state changed.
   */
  onDragEnter(
    dataTransfer: DropDataTransferLike | null | undefined,
  ): DropTrackerTransition {
    if (!isExternalFileDrag(dataTransfer)) {
      return { handled: false, activeChanged: false };
    }
    this.depth += 1;
    const nextActive = true;
    const changed = nextActive !== this.active;
    this.active = nextActive;
    return { handled: true, activeChanged: changed };
  }

  /**
   * Handles a `dragover` event.
   *
   * @param dataTransfer Event transfer payload.
   * @returns Handled flag and whether active state changed.
   */
  onDragOver(
    dataTransfer: DropDataTransferLike | null | undefined,
  ): DropTrackerTransition {
    if (!isExternalFileDrag(dataTransfer)) {
      return { handled: false, activeChanged: false };
    }
    const changed = !this.active;
    this.active = true;
    return { handled: true, activeChanged: changed };
  }

  /**
   * Handles a `dragleave` event, decrementing depth without flickering.
   *
   * @param dataTransfer Event transfer payload.
   * @returns Handled flag and whether active state changed.
   */
  onDragLeave(
    dataTransfer: DropDataTransferLike | null | undefined,
  ): DropTrackerTransition {
    if (isInternalKveriaDrag(dataTransfer)) {
      return { handled: false, activeChanged: false };
    }
    if (this.depth <= 0) {
      return { handled: false, activeChanged: false };
    }
    this.depth -= 1;
    const changed = this.depth === 0 && this.active;
    if (this.depth === 0) {
      this.active = false;
    }
    return { handled: true, activeChanged: changed };
  }

  /**
   * Handles a `drop` event and clears drag state.
   *
   * @param dataTransfer Event transfer payload.
   * @returns Handled flag and whether active state changed.
   */
  onDrop(
    dataTransfer: DropDataTransferLike | null | undefined,
  ): DropTrackerTransition {
    if (!isExternalFileDrag(dataTransfer)) {
      return { handled: false, activeChanged: false };
    }
    const changed = this.active || this.depth > 0;
    this.depth = 0;
    this.active = false;
    return { handled: true, activeChanged: changed };
  }

  /**
   * Clears active drag state (Escape, window drop cleanup, dragend).
   *
   * @returns Whether active state changed.
   */
  clear(): boolean {
    const changed = this.active || this.depth > 0;
    this.depth = 0;
    this.active = false;
    return changed;
  }
}

/** Options accepted by `useExternalFileDrop`. */
export interface UseExternalFileDropOptions {
  readonly onDropFiles: (files: readonly File[]) => void;
  readonly stopPropagationOnDrop?: boolean;
}

/** Event handlers and drag-active state returned by `useExternalFileDrop`. */
export interface ExternalFileDropController {
  readonly active: boolean;
  readonly clear: () => void;
  readonly handlers: {
    readonly onDragEnter: (event: DragEvent<HTMLElement>) => void;
    readonly onDragOver: (event: DragEvent<HTMLElement>) => void;
    readonly onDragLeave: (event: DragEvent<HTMLElement>) => void;
    readonly onDrop: (event: DragEvent<HTMLElement>) => void;
  };
}

/**
 * Hook managing flicker-free external OS file drag tracking with a depth
 * counter, Escape/window-drop cleanup, and internal Kveria drag exclusion.
 *
 * @param options Drop callback and propagation behavior.
 * @returns Drag-active flag, clear helper, and React drag event handlers.
 */
export function useExternalFileDrop(
  options: UseExternalFileDropOptions,
): ExternalFileDropController {
  const [active, setActive] = useState(false);
  const trackerRef = useRef<ExternalDropTracker | null>(null);
  if (trackerRef.current === null) {
    trackerRef.current = new ExternalDropTracker();
  }
  const tracker = trackerRef.current;
  const onDropFilesRef = useRef(options.onDropFiles);
  onDropFilesRef.current = options.onDropFiles;
  const stopPropagationRef = useRef(options.stopPropagationOnDrop === true);
  stopPropagationRef.current = options.stopPropagationOnDrop === true;

  const clear = useCallback(() => {
    if (tracker.clear()) {
      setActive(false);
    }
  }, [tracker]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        clear();
      }
    };
    const handleWindowDrop = (): void => {
      clear();
    };
    const handleDragEnd = (): void => {
      clear();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("drop", handleWindowDrop, true);
    window.addEventListener("dragend", handleDragEnd, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("drop", handleWindowDrop, true);
      window.removeEventListener("dragend", handleDragEnd, true);
    };
  }, [clear]);

  const onDragEnter = (event: DragEvent<HTMLElement>): void => {
    const dt = event.dataTransfer as DropDataTransferLike | null;
    const transition = tracker.onDragEnter(dt);
    if (!transition.handled) {
      return;
    }
    event.preventDefault();
    if (transition.activeChanged) {
      setActive(tracker.isActive);
    }
  };

  const onDragOver = (event: DragEvent<HTMLElement>): void => {
    const dt = event.dataTransfer as DropDataTransferLike | null;
    const transition = tracker.onDragOver(dt);
    if (!transition.handled) {
      return;
    }
    event.preventDefault();
    if (dt !== null) {
      try {
        dt.dropEffect = "copy";
      } catch {
        // Synthetic drag events may expose a read-only dropEffect.
      }
    }
    if (transition.activeChanged) {
      setActive(tracker.isActive);
    }
  };

  const onDragLeave = (event: DragEvent<HTMLElement>): void => {
    const dt = event.dataTransfer as DropDataTransferLike | null;
    const transition = tracker.onDragLeave(dt);
    if (!transition.handled) {
      return;
    }
    event.preventDefault();
    if (transition.activeChanged) {
      setActive(tracker.isActive);
    }
  };

  const onDrop = (event: DragEvent<HTMLElement>): void => {
    const dt = event.dataTransfer as DropDataTransferLike | null;
    const transition = tracker.onDrop(dt);
    if (!transition.handled) {
      return;
    }
    event.preventDefault();
    if (stopPropagationRef.current) {
      event.stopPropagation();
    }
    if (transition.activeChanged) {
      setActive(false);
    }
    const files = extractDroppedFiles(dt);
    if (files.length > 0) {
      onDropFilesRef.current(files);
    }
  };

  return {
    active,
    clear,
    handlers: { onDragEnter, onDragOver, onDragLeave, onDrop },
  };
}

/**
 * Builds a localized success summary for imported files and attached folders.
 *
 * @param locale Active UI locale.
 * @param importedCount Number of regular files copied into the Vault.
 * @param attachedCount Number of folders attached as SourceRefs.
 * @returns Localized summary or `null` when nothing succeeded.
 */
export function buildDropImportSuccessMessage(
  locale: LocaleId,
  importedCount: number,
  attachedCount: number,
): string | null {
  if (importedCount <= 0 && attachedCount <= 0) {
    return null;
  }
  const t = getWorkbenchTranslations(locale);
  if (importedCount > 0 && attachedCount > 0) {
    return t.dropImportSuccessMixed
      .replace("{files}", String(importedCount))
      .replace("{folders}", String(attachedCount));
  }
  if (importedCount > 0) {
    return t.dropImportSuccessFiles.replace("{count}", String(importedCount));
  }
  return t.dropImportSuccessFolders.replace("{count}", String(attachedCount));
}

function messageForDropImportErrorCode(code: string, locale: LocaleId): string {
  const t = getWorkbenchTranslations(locale);
  switch (code) {
    case "INVALID_PATH":
      return t.dropImportErrorInvalid;
    case "NOT_FOUND":
    case "UNREADABLE":
      return t.dropImportErrorNotFound;
    case "UNSUPPORTED_TYPE":
      return t.dropImportErrorUnsupported;
    case "FILE_TOO_LARGE":
    case "LIMIT_EXCEEDED":
      return t.dropImportErrorTooLarge;
    case "READ_ONLY":
    case "SOURCE_READ_ONLY":
      return t.dropImportErrorReadOnly;
    case "VAULT_NOT_FOUND":
      return t.dropImportErrorNoVault;
    case "VAULT_SCOPE_VIOLATION":
    case "INVALID_PAYLOAD":
      return t.dropImportErrorInvalid;
    default:
      return t.dropImportErrorFallback;
  }
}

/**
 * Summarizes per-item import failures into unique localized messages.
 *
 * @param locale Active UI locale.
 * @param errors Structured per-item errors.
 * @returns Localized error summary or `null` when there are no errors.
 */
export function summarizeDropImportErrors(
  locale: LocaleId,
  errors: readonly VaultImportDroppedItemErrorUi[],
): string | null {
  if (errors.length === 0) {
    return null;
  }
  const seen = new Set<string>();
  const messages: string[] = [];
  for (const error of errors) {
    const message = messageForDropImportErrorCode(error.code, locale);
    if (!seen.has(message)) {
      seen.add(message);
      messages.push(message);
    }
  }
  return messages.join(" ");
}

/**
 * Maps an IPC/preload import rejection into a calm localized error message.
 *
 * @param error Raw thrown error from the bridge.
 * @param locale Active UI locale.
 * @returns Localized error message.
 */
export function localizeDropImportBridgeError(
  error: unknown,
  locale: LocaleId,
): string {
  const t = getWorkbenchTranslations(locale);
  const code =
    typeof error === "object" &&
    error !== null &&
    typeof (error as { readonly code?: unknown }).code === "string"
      ? (error as { readonly code: string }).code
      : "";
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  const combined = `${code} ${message}`;
  if (combined.includes("SOURCE_READ_ONLY")) {
    return t.dropImportErrorReadOnly;
  }
  if (combined.includes("VAULT_NOT_FOUND")) {
    return t.dropImportErrorNoVault;
  }
  if (
    combined.includes("FILE_TOO_LARGE") ||
    combined.includes("LIMIT_EXCEEDED")
  ) {
    return t.dropImportErrorTooLarge;
  }
  if (
    combined.includes("INVALID_PAYLOAD") ||
    combined.includes("VAULT_SCOPE_VIOLATION")
  ) {
    return t.dropImportErrorInvalid;
  }
  if (combined.includes("UNSUPPORTED_TYPE")) {
    return t.dropImportErrorUnsupported;
  }
  return t.dropImportErrorFallback;
}

/** Props accepted by `ExternalDropOverlay`. */
export interface ExternalDropOverlayProps {
  readonly locale: LocaleId;
  readonly testId?: string;
}

/**
 * Full-surface localized drag-active overlay shown while external OS files or
 * folders hover over the workbench. Pointer events remain pass-through so the
 * active drop target receives the drop.
 *
 * @param props Locale and optional test id override.
 * @returns Accessible overlay element.
 */
export function ExternalDropOverlay({
  locale,
  testId = "kveria-drop-overlay",
}: ExternalDropOverlayProps) {
  const t = getWorkbenchTranslations(locale);
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={t.dropOverlayTitle}
      data-testid={testId}
      data-drag-active="true"
      className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center p-6"
      style={{
        backgroundColor:
          "color-mix(in srgb, var(--surface-canvas) 82%, transparent)",
      }}
    >
      <div
        className="flex max-w-md flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-6 py-5 text-center shadow-lg"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--accent-primary)",
          color: "var(--text-primary)",
        }}
      >
        <IconUpload size={26} />
        <p className="text-sm font-semibold">{t.dropOverlayTitle}</p>
        <p className="text-xs" style={{ color: "var(--text-muted)" }}>
          {t.dropOverlayHint}
        </p>
      </div>
    </div>
  );
}

/** Props accepted by `DropImportStatusBanner`. */
export interface DropImportStatusBannerProps {
  readonly locale: LocaleId;
  readonly notice: string | null;
  readonly error: string | null;
  readonly onDismiss: () => void;
}

/**
 * Calm localized status/alert banner summarizing dropped file/folder imports.
 *
 * @param props Locale, notice/error copy, and dismiss callback.
 * @returns Banner element or `null` when idle.
 */
export function DropImportStatusBanner({
  locale,
  notice,
  error,
  onDismiss,
}: DropImportStatusBannerProps) {
  if (notice === null && error === null) {
    return null;
  }
  const t = getWorkbenchTranslations(locale);
  return (
    <section
      aria-label={t.dropImportStatusRegionLabel}
      data-testid="kveria-drop-import-status"
      className="flex flex-col gap-1.5 border-b px-3 py-2 text-xs"
      style={{
        borderColor: "var(--border-subtle)",
        backgroundColor: "var(--surface-panel)",
      }}
    >
      {notice !== null && (
        <div
          role="status"
          aria-live="polite"
          data-testid="kveria-drop-import-notice"
          className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--accent-primary)",
          }}
        >
          <span>{notice}</span>
          <button
            type="button"
            data-testid="kveria-drop-import-dismiss"
            onClick={onDismiss}
            className="kveria-btn shrink-0 px-2 py-0.5 text-[11px]"
          >
            {t.recoveryDismissBanner}
          </button>
        </div>
      )}
      {error !== null && (
        <div
          role="alert"
          data-testid="kveria-drop-import-error"
          className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--status-danger)",
            color: "var(--status-danger)",
          }}
        >
          <span>{error}</span>
          <button
            type="button"
            data-testid="kveria-drop-import-error-dismiss"
            onClick={onDismiss}
            className="kveria-btn shrink-0 px-2 py-0.5 text-[11px]"
          >
            {t.recoveryDismissBanner}
          </button>
        </div>
      )}
    </section>
  );
}
