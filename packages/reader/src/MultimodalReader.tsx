import { useEffect, useMemo, useRef, useState } from "react";
import type { LocaleId } from "@kveria/core";
import { getReaderTranslations } from "./i18n.ts";
import { svgToSafeDataUrl } from "./media-sanitizer.ts";
import {
  clampZoomPercent,
  computeOverlayCssRect,
  computeSpreadSlots,
  validateNormalizedBbox,
} from "./overlay-geometry.ts";
import type { PdfDocumentHandle } from "./pdf-adapter.ts";
import type {
  ReaderPageItem,
  ReaderVisualAnchor,
  ReadingDirection,
  VisualBookmark,
} from "./types.ts";

/** Props accepted by `MultimodalReader`. */
export interface MultimodalReaderProps {
  readonly locale: LocaleId;
  readonly title?: string;
  readonly pages: readonly ReaderPageItem[];
  readonly anchors?: readonly ReaderVisualAnchor[];
  readonly bookmarks?: readonly VisualBookmark[];
  readonly currentPage?: number;
  readonly zoomPercent?: number;
  readonly readingDirection?: ReadingDirection;
  readonly twoPageSpread?: boolean;
  readonly activeVisualAnchorId?: string | null;
  readonly pdfDocument?: PdfDocumentHandle | null;
  readonly errorMessage?: string | null;
  readonly onPageChange?: (pageIndex: number) => void;
  readonly onZoomChange?: (zoomPercent: number) => void;
  readonly onDirectionChange?: (direction: ReadingDirection) => void;
  readonly onToggleTwoPageSpread?: (twoPageSpread: boolean) => void;
  readonly onSelectVisualAnchor?: (anchorId: string | null) => void;
  readonly onAddBookmark?: (bookmark: VisualBookmark) => void;
  readonly onRemoveBookmark?: (bookmarkId: string) => void;
  readonly onJumpToBookmark?: (bookmark: VisualBookmark) => void;
}

interface PdfCanvasSlotProps {
  readonly pdfDocument: PdfDocumentHandle;
  readonly pageNumber: number;
  readonly scale: number;
  readonly label: string;
}

function PdfCanvasSlot({
  pdfDocument,
  pageNumber,
  scale,
  label,
}: PdfCanvasSlotProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || canvasRef.current === null) {
      return;
    }
    let cancelled = false;
    const canvas = canvasRef.current;

    void pdfDocument.renderPage(pageNumber, canvas, scale).catch(() => {
      if (cancelled) {
        return;
      }
    });

    return () => {
      cancelled = true;
    };
  }, [pdfDocument, pageNumber, scale]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="kveria-reader-pdf-canvas"
      aria-label={label}
      className="block h-full w-full"
    />
  );
}

/**
 * Accessible React 19 L0 multimodal visual reader supporting images, sanitized SVG
 * pages, CBZ archive pages, lazy `pdfjs-dist` PDF canvas rendering, RTL/LTR two-page
 * spreads, vertical scroll, zoom (`50%`–`300%`), `VisualRegionAnchor` overlays with
 * strict `OCR Verbatim` vs `AI Visual Description (Inferred)` epistemic badges, and
 * manual visual bookmarks.
 *
 * Strictly CSP-compliant (`DEFAULT_DESKTOP_CSP`): zero runtime `<style>` injection,
 * zero `dangerouslySetInnerHTML`, zero `node:*` imports.
 *
 * @param props Reader state and event handlers.
 * @returns Accessible toolbar, zoomable media stage, and evidence/bookmark inspector.
 */
export function MultimodalReader({
  locale,
  title,
  pages,
  anchors = [],
  bookmarks,
  currentPage,
  zoomPercent,
  readingDirection,
  twoPageSpread,
  activeVisualAnchorId,
  pdfDocument = null,
  errorMessage = null,
  onPageChange,
  onZoomChange,
  onDirectionChange,
  onToggleTwoPageSpread,
  onSelectVisualAnchor,
  onAddBookmark,
  onRemoveBookmark,
  onJumpToBookmark,
}: MultimodalReaderProps) {
  const t = getReaderTranslations(locale);

  const [localPage, setLocalPage] = useState(0);
  const [localZoom, setLocalZoom] = useState(100);
  const [localDirection, setLocalDirection] = useState<ReadingDirection>("rtl");
  const [localSpread, setLocalSpread] = useState(false);
  const [localAnchorId, setLocalAnchorId] = useState<string | null>(null);
  const [localBookmarks, setLocalBookmarks] = useState<
    readonly VisualBookmark[]
  >([]);

  const rawPage = currentPage ?? localPage;
  const effectivePage =
    pages.length === 0
      ? 0
      : Math.max(0, Math.min(pages.length - 1, Math.trunc(rawPage)));
  const effectiveZoom = clampZoomPercent(zoomPercent ?? localZoom);
  const effectiveDirection = readingDirection ?? localDirection;
  const effectiveSpread = twoPageSpread ?? localSpread;
  const effectiveAnchorId =
    activeVisualAnchorId !== undefined ? activeVisualAnchorId : localAnchorId;
  const effectiveBookmarks = bookmarks ?? localBookmarks;

  const spreadSlots = useMemo(
    () =>
      computeSpreadSlots(
        pages.length,
        effectivePage,
        effectiveDirection,
        effectiveSpread,
      ),
    [pages.length, effectivePage, effectiveDirection, effectiveSpread],
  );

  const activeAnchor = useMemo(
    () => anchors.find((item) => item.id === effectiveAnchorId) ?? null,
    [anchors, effectiveAnchorId],
  );

  const setPage = (nextPage: number): void => {
    const clamped =
      pages.length === 0
        ? 0
        : Math.max(0, Math.min(pages.length - 1, Math.trunc(nextPage)));
    if (onPageChange !== undefined) {
      onPageChange(clamped);
    } else {
      setLocalPage(clamped);
    }
  };

  const setZoom = (nextZoom: number): void => {
    const clamped = clampZoomPercent(nextZoom);
    if (onZoomChange !== undefined) {
      onZoomChange(clamped);
    } else {
      setLocalZoom(clamped);
    }
  };

  const setDirection = (nextDirection: ReadingDirection): void => {
    if (onDirectionChange !== undefined) {
      onDirectionChange(nextDirection);
    } else {
      setLocalDirection(nextDirection);
    }
  };

  const toggleSpread = (): void => {
    const next = !effectiveSpread;
    if (onToggleTwoPageSpread !== undefined) {
      onToggleTwoPageSpread(next);
    } else {
      setLocalSpread(next);
    }
  };

  const selectAnchor = (anchorId: string | null): void => {
    if (onSelectVisualAnchor !== undefined) {
      onSelectVisualAnchor(anchorId);
    } else {
      setLocalAnchorId(anchorId);
    }
  };

  const handleAddBookmark = (): void => {
    const pageItem = pages[effectivePage];
    const bookmarkLabel =
      activeAnchor !== null
        ? `${t.pageLabel} ${effectivePage + 1}: ${activeAnchor.transcriptExcerpt.slice(0, 32)}`
        : `${t.pageLabel} ${effectivePage + 1}${pageItem ? ` — ${pageItem.label}` : ""}`;
    const uniqueSuffix =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const newBookmark: VisualBookmark = {
      id: `bm-${effectivePage}-${uniqueSuffix}`,
      pageIndex: effectivePage,
      label: bookmarkLabel,
      createdAt: new Date().toISOString(),
      ...(activeAnchor !== null ? { bbox: activeAnchor.bbox } : {}),
    };
    if (onAddBookmark !== undefined) {
      onAddBookmark(newBookmark);
    } else {
      setLocalBookmarks((prev) => [...prev, newBookmark]);
    }
  };

  const handleRemoveBookmark = (bookmarkId: string): void => {
    if (onRemoveBookmark !== undefined) {
      onRemoveBookmark(bookmarkId);
    } else {
      setLocalBookmarks((prev) => prev.filter((bm) => bm.id !== bookmarkId));
    }
  };

  const handleJumpBookmark = (bookmark: VisualBookmark): void => {
    if (onJumpToBookmark !== undefined) {
      onJumpToBookmark(bookmark);
    } else {
      setPage(bookmark.pageIndex);
    }
  };

  const pageStep =
    effectiveSpread && effectiveDirection !== "vertical-scroll" ? 2 : 1;

  const isMultiSpreadRow =
    effectiveDirection !== "vertical-scroll" &&
    effectiveSpread &&
    spreadSlots.length > 1;

  const stageLayoutClass =
    effectiveDirection === "vertical-scroll"
      ? "mx-auto flex w-max min-w-full flex-col items-center gap-4"
      : isMultiSpreadRow
        ? effectiveDirection === "rtl"
          ? "mx-auto flex w-max flex-row-reverse items-start gap-4"
          : "mx-auto flex w-max flex-row items-start gap-4"
        : "mx-auto flex w-max min-w-full flex-col items-center gap-4";

  const visiblePageSet = useMemo(
    () => new Set(spreadSlots.map((slot) => slot.pageIndex)),
    [spreadSlots],
  );
  const visibleAnchors = useMemo(
    () => anchors.filter((anchor) => visiblePageSet.has(anchor.pageIndex)),
    [anchors, visiblePageSet],
  );

  return (
    <section
      aria-label={title ?? t.readerAriaLabel}
      data-testid="kveria-multimodal-reader"
      data-direction={effectiveDirection}
      className="kveria-reader-shell rounded-lg border"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <div
        role="toolbar"
        aria-label={t.toolbarAriaLabel}
        className="kveria-reader-toolbar flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={pages.length === 0 || effectivePage <= 0}
            onClick={() => setPage(effectivePage - pageStep)}
            className="rounded border px-2 py-1 font-medium disabled:opacity-50"
          >
            {t.prevPage}
          </button>
          <span
            data-testid="kveria-reader-page-indicator"
            className="px-2 font-mono"
          >
            {t.pageLabel} {pages.length === 0 ? 0 : effectivePage + 1} /{" "}
            {pages.length}
          </span>
          <button
            type="button"
            disabled={pages.length === 0 || effectivePage >= pages.length - 1}
            onClick={() => setPage(effectivePage + pageStep)}
            className="rounded border px-2 py-1 font-medium disabled:opacity-50"
          >
            {t.nextPage}
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom(effectiveZoom - 25)}
            className="rounded border px-2 py-1 font-medium"
          >
            {t.zoomOut}
          </button>
          <button
            type="button"
            data-testid="kveria-reader-zoom-reset"
            onClick={() => setZoom(100)}
            className="rounded border px-2 py-1 font-mono"
          >
            {effectiveZoom}%
          </button>
          <button
            type="button"
            onClick={() => setZoom(effectiveZoom + 25)}
            className="rounded border px-2 py-1 font-medium"
          >
            {t.zoomIn}
          </button>
        </div>

        <div
          role="group"
          aria-label={t.directionGroupLabel}
          className="flex items-center gap-1"
        >
          {(
            [
              ["rtl", t.directionRtl],
              ["ltr", t.directionLtr],
              ["vertical-scroll", t.directionVertical],
            ] as const
          ).map(([dir, label]) => (
            <button
              key={dir}
              type="button"
              aria-pressed={effectiveDirection === dir}
              onClick={() => setDirection(dir)}
              className="rounded border px-2 py-1 font-medium"
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          aria-pressed={effectiveSpread}
          onClick={toggleSpread}
          className="rounded border px-2 py-1 font-medium"
        >
          {t.twoPageSpread}
        </button>

        <button
          type="button"
          onClick={handleAddBookmark}
          className="ml-auto rounded border px-2 py-1 font-semibold"
        >
          {t.addBookmark}
        </button>
      </div>

      {errorMessage !== null && errorMessage.length > 0 && (
        <div
          role="alert"
          data-testid="kveria-reader-error"
          className="border-b px-3 py-2 text-xs font-medium"
          style={{
            borderColor: "var(--border-subtle)",
            color: "var(--status-danger)",
          }}
        >
          {errorMessage}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div
          data-testid="kveria-reader-stage"
          className="min-h-96 overflow-auto rounded border p-4"
          style={{
            backgroundColor: "var(--surface-canvas)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {pages.length === 0 ? (
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              {t.emptyReader}
            </p>
          ) : (
            <div className={stageLayoutClass}>
              {spreadSlots.map((slot) => {
                const page = pages[slot.pageIndex];
                if (page === undefined) {
                  return null;
                }
                const baseWidth = page.width ?? 480;
                const baseHeight = page.height ?? 680;
                const frameWidthPx = Math.round(
                  (baseWidth * effectiveZoom) / 100,
                );
                const pageAnchors = anchors.filter(
                  (anchor) =>
                    anchor.pageIndex === page.pageIndex &&
                    validateNormalizedBbox(anchor.bbox),
                );
                const safeImageSrc =
                  page.svgContent !== undefined
                    ? svgToSafeDataUrl(page.svgContent)
                    : page.src;

                return (
                  <div
                    key={`${page.pageIndex}-${slot.spreadSide}`}
                    data-testid="kveria-reader-page-frame"
                    data-page-index={page.pageIndex}
                    data-spread-side={slot.spreadSide}
                    className="relative shrink-0 overflow-hidden rounded border shadow-sm"
                    style={{
                      width: `${frameWidthPx}px`,
                      aspectRatio: `${baseWidth} / ${baseHeight}`,
                      backgroundColor: "var(--surface-elevated)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    {page.mimeType === "application/pdf" &&
                    pdfDocument !== null ? (
                      <PdfCanvasSlot
                        pdfDocument={pdfDocument}
                        pageNumber={page.pageIndex + 1}
                        scale={effectiveZoom / 100}
                        label={page.label}
                      />
                    ) : (
                      <img
                        src={safeImageSrc}
                        alt={page.label}
                        draggable={false}
                        className="block h-full w-full select-none object-contain"
                      />
                    )}

                    {pageAnchors.map((anchor) => {
                      const isActive = anchor.id === effectiveAnchorId;
                      const rect = computeOverlayCssRect(anchor.bbox);
                      return (
                        <button
                          key={anchor.id}
                          type="button"
                          data-testid="kveria-visual-anchor-overlay"
                          data-anchor-id={anchor.id}
                          data-epistemic={anchor.epistemicKind}
                          data-active={isActive ? "true" : "false"}
                          aria-pressed={isActive}
                          aria-label={`${anchor.regionKind}: ${anchor.transcriptExcerpt}`}
                          onClick={() => selectAnchor(anchor.id)}
                          className={
                            isActive
                              ? "kveria-reader-anchor-overlay kveria-reader-anchor-active absolute rounded-sm border-2"
                              : "kveria-reader-anchor-overlay absolute rounded-sm border-2"
                          }
                          style={{
                            left: rect.left,
                            top: rect.top,
                            width: rect.width,
                            height: rect.height,
                          }}
                        />
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <aside
          aria-label={t.inspectorAriaLabel}
          className="flex flex-col gap-4 rounded border p-3 text-xs"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div>
            <h2 className="text-sm font-semibold">{t.inspectorTitle}</h2>
            {activeAnchor === null ? (
              <p className="mt-2" style={{ color: "var(--text-muted)" }}>
                {t.noActiveAnchor}
              </p>
            ) : (
              <div
                data-testid="kveria-reader-active-inspector"
                className="mt-2 space-y-2 rounded border p-2.5"
                style={{
                  backgroundColor: "var(--surface-elevated)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <span
                  data-testid="kveria-reader-epistemic-badge"
                  data-epistemic={activeAnchor.epistemicKind}
                  className="kveria-reader-epistemic-badge inline-block rounded border px-2 py-0.5 font-semibold"
                >
                  {activeAnchor.epistemicKind === "ocr-verbatim"
                    ? t.epistemicOcrVerbatim
                    : t.epistemicVlmCaption}
                </span>
                <blockquote className="border-l-2 pl-2 text-xs leading-relaxed">
                  {activeAnchor.transcriptExcerpt}
                </blockquote>
                <div
                  className="space-y-0.5 text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  <div>
                    {t.regionLabel}: {activeAnchor.regionKind}
                  </div>
                  <div>
                    {t.extractorLabel}: {activeAnchor.extractorId}
                    {activeAnchor.extractorVersion !== undefined
                      ? `@${activeAnchor.extractorVersion}`
                      : ""}
                  </div>
                </div>
              </div>
            )}
          </div>

          {visibleAnchors.length > 0 && (
            <div>
              <h3 className="font-semibold">{t.anchorsHeading}</h3>
              <ul className="mt-1.5 space-y-1">
                {visibleAnchors.map((anchor) => {
                  const selected = anchor.id === effectiveAnchorId;
                  return (
                    <li key={anchor.id}>
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => selectAnchor(anchor.id)}
                        className="w-full rounded border px-2 py-1 text-left"
                        style={{
                          backgroundColor: selected
                            ? "var(--surface-k5-highlight)"
                            : "var(--surface-elevated)",
                          borderColor: selected
                            ? "var(--border-k5-highlight)"
                            : "var(--border-subtle)",
                        }}
                      >
                        <div className="font-semibold">
                          {anchor.epistemicKind === "ocr-verbatim"
                            ? t.epistemicOcrVerbatim
                            : t.epistemicVlmCaption}
                        </div>
                        <div className="truncate opacity-80">
                          {anchor.transcriptExcerpt}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div>
            <h3 className="font-semibold">{t.bookmarksHeading}</h3>
            {effectiveBookmarks.length === 0 ? (
              <p className="mt-1" style={{ color: "var(--text-muted)" }}>
                {t.noBookmarks}
              </p>
            ) : (
              <ul
                data-testid="kveria-reader-bookmarks"
                className="mt-1.5 space-y-1.5"
              >
                {effectiveBookmarks.map((bm) => (
                  <li
                    key={bm.id}
                    className="flex items-center justify-between gap-2 rounded border px-2 py-1"
                    style={{
                      backgroundColor: "var(--surface-elevated)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => handleJumpBookmark(bm)}
                      className="min-w-0 flex-1 truncate text-left font-medium"
                      title={bm.label}
                    >
                      {bm.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveBookmark(bm.id)}
                      aria-label={`${t.deleteBookmark}: ${bm.label}`}
                      className="rounded border px-1.5 py-0.5"
                    >
                      {t.deleteBookmark}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
