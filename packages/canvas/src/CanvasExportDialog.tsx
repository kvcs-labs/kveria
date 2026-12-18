import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { LocaleId } from "@kveria/core";
import { exportCanvasDocument } from "./export.ts";
import {
  CANVAS_EXPORT_FORMATS,
  type CanvasExportFormat,
  type CanvasExportResult,
} from "./export-types.ts";
import type { CanvasDocument } from "./types.ts";
import {
  getCanvasTranslations,
  type CanvasTranslationCatalog,
} from "./i18n.ts";

/** Explicit selection ids passed from the Canvas Panel to the export dialog. */
export interface CanvasExportSelectionInput {
  readonly nodeIds: readonly string[];
  readonly edgeIds: readonly string[];
  readonly strokeIds: readonly string[];
}

/** Save request emitted by the export dialog after serialization succeeds. */
export interface CanvasPanelExportRequest {
  readonly fileName: string;
  readonly format: CanvasExportFormat;
  readonly content: string;
  readonly encoding: "utf8" | "base64";
  readonly warnings: readonly string[];
}

/** Save response returned by the host bridge for an export request. */
export interface CanvasPanelExportResponse {
  readonly ok: boolean;
  readonly filePath?: string;
  readonly fileName?: string;
  readonly renamed?: boolean;
  readonly code?: string | undefined;
  readonly error?: string | null;
}

/** Props accepted by {@link CanvasExportDialog}. */
export interface CanvasExportDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly document: CanvasDocument;
  readonly locale: LocaleId;
  readonly title?: string | null;
  readonly selection: CanvasExportSelectionInput;
  readonly defaultTheme: "light" | "dark";
  readonly onExport: (
    request: CanvasPanelExportRequest,
  ) => Promise<CanvasPanelExportResponse>;
}

const EXPORT_EXTENSIONS: Readonly<Record<CanvasExportFormat, string>> = {
  kvcanvas: ".kvcanvas",
  canvas: ".canvas",
  markdown: ".md",
  mermaid: ".mmd",
  svg: ".svg",
  png: ".png",
};

/**
 * Resolves a localized Canvas export error message from a structured code.
 *
 * @param code Machine-readable error code.
 * @param t Active Canvas translation catalog.
 * @param fallback Optional fallback error message.
 * @returns Localized error text.
 */
export function resolveCanvasExportErrorText(
  code: string | undefined,
  t: CanvasTranslationCatalog,
  fallback?: string | null,
): string {
  switch (code) {
    case "EMPTY_CANVAS":
      return t.canvasExportErrorEmptyCanvas;
    case "EMPTY_SELECTION":
      return t.canvasExportErrorEmptySelection;
    case "EXPORT_TOO_LARGE":
    case "FILE_TOO_LARGE":
    case "LIMIT_EXCEEDED":
      return t.canvasExportErrorTooLarge;
    case "RASTER_UNAVAILABLE":
      return t.canvasExportErrorRasterUnavailable;
    case "UNSUPPORTED_EXPORT_FORMAT":
      return t.canvasExportErrorUnsupported;
    case "EXPORT_UNAVAILABLE":
      return t.canvasExportErrorUnavailable;
    case "VAULT_SCOPE_VIOLATION":
    case "INVALID_PATH":
      return t.canvasExportErrorPath;
    case "SOURCE_READ_ONLY":
      return t.canvasExportErrorReadOnly;
    case "EXPORT_TARGET_IS_SOURCE":
      return t.canvasExportErrorSourceConflict;
    case "FILE_EXISTS":
      return t.canvasExportErrorExists;
    case "INVALID_PAYLOAD":
    case "INVALID_DOCUMENT":
    case "INVALID_COLOR":
      return t.canvasExportErrorInvalid;
    default:
      return fallback !== undefined && fallback !== null && fallback.length > 0
        ? fallback
        : t.canvasExportErrorFallback;
  }
}

function errorCodeOf(error: unknown): string | undefined {
  if (error !== null && typeof error === "object") {
    const code = (error as { readonly code?: unknown }).code;
    if (typeof code === "string") {
      return code;
    }
  }
  return undefined;
}

function formatExtension(format: CanvasExportFormat): string {
  return EXPORT_EXTENSIONS[format];
}

function ensureExtension(fileName: string, format: CanvasExportFormat): string {
  const extension = formatExtension(format);
  const trimmed = fileName.trim();
  const base = trimmed.length > 0 ? trimmed : "canvas-export";
  return base.toLowerCase().endsWith(extension) ? base : `${base}${extension}`;
}

function defaultExportName(
  document: CanvasDocument,
  title: string | null | undefined,
): string {
  const candidate =
    document.title !== undefined && document.title.trim().length > 0
      ? document.title
      : title !== undefined && title !== null && title.trim().length > 0
        ? title
        : "Canvas";
  return (
    candidate
      .replace(/\.kvcanvas$/i, "")
      .replace(/[\\/:*?"<>|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 96) || "Canvas"
  );
}

/**
 * Native modal export dialog with scope/format/theme/background/scale options
 * and explicit fidelity warnings previewed before writing.
 *
 * @param props Dialog state, document snapshot, selection and export callback.
 * @returns Native `<dialog>` modal when mounted.
 */
export function CanvasExportDialog({
  open,
  onOpenChange,
  document,
  locale,
  title,
  selection,
  defaultTheme,
  onExport,
}: CanvasExportDialogProps): ReactNode {
  const t = getCanvasTranslations(locale);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [format, setFormat] = useState<CanvasExportFormat>("markdown");
  const [scope, setScope] = useState<"canvas" | "selection">("canvas");
  const [theme, setTheme] = useState<"light" | "dark">(defaultTheme);
  const [background, setBackground] = useState<"theme" | "transparent">(
    "theme",
  );
  const [scale, setScale] = useState<1 | 2>(1);
  const [fileName, setFileName] = useState("Canvas");
  const fileNameTouchedRef = useRef(false);
  const [preview, setPreview] = useState<CanvasExportResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectionCount =
    selection.nodeIds.length +
    selection.edgeIds.length +
    selection.strokeIds.length;
  const selectionInput = useMemo(
    () => ({
      nodeIds: [...selection.nodeIds],
      edgeIds: [...selection.edgeIds],
      strokeIds: [...selection.strokeIds],
    }),
    [
      selection.nodeIds.join("|"),
      selection.edgeIds.join("|"),
      selection.strokeIds.join("|"),
    ],
  );
  const selectionKey = `${selection.nodeIds.join("|")}::${selection.edgeIds.join("|")}::${selection.strokeIds.join("|")}`;
  const documentKey = useMemo(() => JSON.stringify(document), [document]);

  useEffect(() => {
    const el = dialogRef.current;
    if (el === null) {
      return;
    }
    if (open) {
      setFormat("markdown");
      setScope("canvas");
      setTheme(defaultTheme);
      setBackground("theme");
      setScale(1);
      setFileName(defaultExportName(document, title));
      fileNameTouchedRef.current = false;
      setPreview(null);
      setPreviewError(null);
      setError(null);
      setBusy(false);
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
  }, [open, defaultTheme]);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setPreviewBusy(true);
    setPreviewError(null);
    if (scope === "selection" && selectionCount === 0) {
      setPreview(null);
      setPreviewError(t.canvasExportErrorEmptySelection);
      setPreviewBusy(false);
      return;
    }
    void (async () => {
      try {
        const result = await exportCanvasDocument(document, {
          format,
          scope,
          selection: selectionInput,
          theme,
          background,
          scale,
        });
        if (cancelled) {
          return;
        }
        setPreview(result);
        if (!fileNameTouchedRef.current) {
          setFileName(
            result.fileName.replace(
              new RegExp(
                `${formatExtension(format).replace(".", "\\.")}$`,
                "i",
              ),
              "",
            ),
          );
        }
      } catch (exportError: unknown) {
        if (cancelled) {
          return;
        }
        setPreview(null);
        setPreviewError(
          resolveCanvasExportErrorText(
            errorCodeOf(exportError),
            t,
            exportError instanceof Error ? exportError.message : undefined,
          ),
        );
      } finally {
        if (!cancelled) {
          setPreviewBusy(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    open,
    format,
    scope,
    theme,
    background,
    scale,
    selectionKey,
    selectionCount,
    documentKey,
  ]);

  const needsSnapshotOptions = format === "svg" || format === "png";
  const showPreviewWarnings =
    preview !== null &&
    (preview.warnings.length > 0 ||
      preview.unsupportedNodes.length > 0 ||
      preview.skippedNodes.length > 0);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy) {
      return;
    }
    if (scope === "selection" && selectionCount === 0) {
      setError(t.canvasExportErrorEmptySelection);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await exportCanvasDocument(document, {
        format,
        scope,
        selection: selectionInput,
        theme,
        background,
        scale,
      });
      const finalName = ensureExtension(
        fileName.trim().length > 0 ? fileName : result.fileName,
        format,
      );
      const response = await onExport({
        fileName: finalName,
        format,
        content: result.content,
        encoding: result.encoding,
        warnings: result.warnings,
      });
      if (!response.ok) {
        setError(
          resolveCanvasExportErrorText(response.code, t, response.error),
        );
        return;
      }
      onOpenChange(false);
    } catch (exportError: unknown) {
      setError(
        resolveCanvasExportErrorText(
          errorCodeOf(exportError),
          t,
          exportError instanceof Error ? exportError.message : undefined,
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  const ssrOpenProp =
    typeof window === "undefined" && open ? { open: true } : {};
  const fidelityLabel =
    preview?.fidelity === "lossless"
      ? t.canvasExportFidelityLossless
      : preview?.fidelity === "lossy"
        ? t.canvasExportFidelityLossy
        : t.canvasExportFidelitySnapshot;
  const summary =
    preview !== null
      ? t.canvasExportSummary
          .replace("{format}", preview.format)
          .replace("{fidelity}", fidelityLabel)
          .replace("{bytes}", `${preview.byteLength} B`)
      : previewBusy
        ? t.canvasExportBusy
        : "";

  return (
    <dialog
      ref={dialogRef}
      {...ssrOpenProp}
      {...({ closedby: "any" } as Record<string, string>)}
      id="kveria-canvas-export-dialog"
      aria-labelledby="kveria-canvas-export-dialog-title"
      data-testid="kveria-canvas-export-dialog"
      data-export-format={format}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) {
          onOpenChange(false);
        }
      }}
      onClose={() => {
        if (open && !busy) {
          onOpenChange(false);
        }
      }}
      className="kveria-palette-dialog mx-auto mt-12 max-h-[84vh] w-full max-w-xl overflow-hidden border p-0"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <form
        noValidate
        onSubmit={(event) => void submit(event)}
        className="flex max-h-[84vh] flex-col"
      >
        <header
          className="border-b px-4 py-3"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <h2
            id="kveria-canvas-export-dialog-title"
            className="text-sm font-semibold"
          >
            {t.canvasExportDialogTitle}
          </h2>
          <p
            className="mt-1 text-[11px]"
            style={{ color: "var(--text-muted)" }}
          >
            {t.canvasExportDialogDescription}
          </p>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3 text-[11px]">
          <fieldset>
            <legend className="mb-1.5 font-semibold">
              {t.canvasExportScopeLegend}
            </legend>
            <div className="flex flex-wrap gap-3">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="radio"
                  name="kveria-canvas-export-scope"
                  value="canvas"
                  data-testid="kveria-canvas-export-scope-canvas"
                  checked={scope === "canvas"}
                  disabled={busy}
                  onChange={() => setScope("canvas")}
                />
                {t.canvasExportScopeCanvas}
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="radio"
                  name="kveria-canvas-export-scope"
                  value="selection"
                  data-testid="kveria-canvas-export-scope-selection"
                  checked={scope === "selection"}
                  disabled={busy}
                  onChange={() => setScope("selection")}
                />
                {t.canvasExportScopeSelection} ({selectionCount})
              </label>
            </div>
            <p className="mt-1" style={{ color: "var(--text-muted)" }}>
              {t.canvasExportScopeSelectionHint}
            </p>
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-semibold">
                {t.canvasExportFormatLegend}
              </span>
              <select
                data-testid="kveria-canvas-export-format"
                value={format}
                disabled={busy}
                onChange={(event) => {
                  const next = event.target.value as CanvasExportFormat;
                  setFormat(next);
                  setError(null);
                }}
                className="min-h-8 w-full rounded-lg border px-2 py-1 text-xs"
                style={{
                  backgroundColor: "var(--surface-canvas)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              >
                {CANVAS_EXPORT_FORMATS.map((item) => (
                  <option key={item} value={item}>
                    {item === "kvcanvas"
                      ? t.canvasExportFormatKvCanvas
                      : item === "canvas"
                        ? t.canvasExportFormatCanvas
                        : item === "markdown"
                          ? t.canvasExportFormatMarkdown
                          : item === "mermaid"
                            ? t.canvasExportFormatMermaid
                            : item === "svg"
                              ? t.canvasExportFormatSvg
                              : t.canvasExportFormatPng}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block font-semibold">
                {t.canvasExportFileNameLabel}
              </span>
              <input
                type="text"
                data-testid="kveria-canvas-export-file-name"
                value={fileName}
                disabled={busy}
                placeholder={t.canvasExportFileNamePlaceholder}
                onChange={(event) => {
                  fileNameTouchedRef.current = true;
                  setFileName(event.target.value);
                }}
                className="min-h-8 w-full rounded-lg border px-2 py-1 text-xs"
                style={{
                  backgroundColor: "var(--surface-canvas)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              />
            </label>
          </div>

          {needsSnapshotOptions && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block font-semibold">
                  {t.canvasExportThemeLegend}
                </span>
                <select
                  data-testid="kveria-canvas-export-theme"
                  value={theme}
                  disabled={busy}
                  onChange={(event) =>
                    setTheme(event.target.value === "dark" ? "dark" : "light")
                  }
                  className="min-h-8 w-full rounded-lg border px-2 py-1 text-xs"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  <option value="light">{t.canvasExportThemeLight}</option>
                  <option value="dark">{t.canvasExportThemeDark}</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block font-semibold">
                  {t.canvasExportBackgroundLegend}
                </span>
                <select
                  data-testid="kveria-canvas-export-background"
                  value={background}
                  disabled={busy}
                  onChange={(event) =>
                    setBackground(
                      event.target.value === "transparent"
                        ? "transparent"
                        : "theme",
                    )
                  }
                  className="min-h-8 w-full rounded-lg border px-2 py-1 text-xs"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                >
                  <option value="theme">{t.canvasExportBackgroundTheme}</option>
                  <option value="transparent">
                    {t.canvasExportBackgroundTransparent}
                  </option>
                </select>
              </label>
              {format === "png" && (
                <label className="block">
                  <span className="mb-1 block font-semibold">
                    {t.canvasExportScaleLegend}
                  </span>
                  <select
                    data-testid="kveria-canvas-export-scale"
                    value={String(scale)}
                    disabled={busy}
                    onChange={(event) =>
                      setScale(event.target.value === "2" ? 2 : 1)
                    }
                    className="min-h-8 w-full rounded-lg border px-2 py-1 text-xs"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  >
                    <option value="1">{t.canvasExportScale1x}</option>
                    <option value="2">{t.canvasExportScale2x}</option>
                  </select>
                </label>
              )}
            </div>
          )}

          <section
            data-testid="kveria-canvas-export-preview"
            className="rounded-lg border p-2.5"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {t.canvasExportWarningsTitle}
              </span>
              <span data-testid="kveria-canvas-export-summary">{summary}</span>
            </div>
            {previewBusy && (
              <p className="mt-1" style={{ color: "var(--text-muted)" }}>
                {t.canvasExportBusy}
              </p>
            )}
            {!previewBusy && previewError !== null && (
              <p
                role="alert"
                data-testid="kveria-canvas-export-preview-error"
                className="mt-1"
                style={{ color: "var(--status-danger)" }}
              >
                {previewError}
              </p>
            )}
            {!previewBusy &&
              previewError === null &&
              preview !== null &&
              !showPreviewWarnings && (
                <p className="mt-1" style={{ color: "var(--text-muted)" }}>
                  {t.canvasExportNoWarnings}
                </p>
              )}
            {!previewBusy &&
              previewError === null &&
              preview !== null &&
              showPreviewWarnings && (
                <div data-testid="kveria-canvas-export-warnings">
                  <p className="mt-1 font-medium">
                    {t.canvasExportWhatWillBeLost}
                  </p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {preview.warnings.map((warning, index) => (
                      <li key={`${index}:${warning}`}>{warning}</li>
                    ))}
                  </ul>
                  {preview.unsupportedNodes.length > 0 && (
                    <p
                      data-testid="kveria-canvas-export-unsupported"
                      className="mt-1"
                      style={{ color: "var(--status-warning)" }}
                    >
                      {t.canvasExportSkippedNodes.replace(
                        "{count}",
                        String(preview.unsupportedNodes.length),
                      )}
                    </p>
                  )}
                </div>
              )}
          </section>

          {error !== null && (
            <div
              role="alert"
              data-testid="kveria-canvas-export-error"
              className="rounded-lg border px-2.5 py-2"
              style={{
                borderColor: "var(--status-danger)",
                color: "var(--status-danger)",
                backgroundColor: "var(--surface-panel)",
              }}
            >
              {error}
            </div>
          )}
        </div>

        <footer
          className="flex items-center justify-end gap-2 border-t px-4 py-2.5"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <button
            type="button"
            data-testid="kveria-canvas-export-cancel"
            disabled={busy}
            onClick={() => onOpenChange(false)}
            className="kveria-btn px-3 py-1 text-[11px]"
          >
            {t.canvasExportCancel}
          </button>
          <button
            type="submit"
            data-testid="kveria-canvas-export-confirm"
            disabled={busy || previewBusy}
            className="kveria-btn kveria-btn-primary px-3 py-1 text-[11px] font-semibold"
          >
            {busy ? t.canvasExportBusy : t.canvasExportConfirm}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
