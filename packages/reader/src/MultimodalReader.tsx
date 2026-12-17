import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  applyUserOcrCorrection,
  buildKveriaAnchorUri,
  normalizeVisualAnnotationEntry,
  type LocaleId,
  type VisualAnnotationBbox,
  type VisualAnnotationEntry,
  type VisualAnnotationInput,
  type VisualAnnotationOcrProvenance,
} from "@kveria/core";
import {
  computeNormalizedSelectionBbox,
  mergeAnnotationsIntoReaderAnchors,
} from "./annotations.ts";
import {
  getReaderTranslations,
  type ReaderTranslationCatalog,
} from "./i18n.ts";
import { svgToSafeDataUrl } from "./media-sanitizer.ts";
import {
  clampZoomPercent,
  computeOverlayCssRect,
  computeSpreadSlots,
  validateNormalizedBbox,
} from "./overlay-geometry.ts";
import type { PdfDocumentHandle } from "./pdf-adapter.ts";
import type {
  NormalizedBbox,
  ReaderPageItem,
  ReaderVisualAnchor,
  ReadingDirection,
  VisualBookmark,
} from "./types.ts";

/** Props accepted by `MultimodalReader`. */
export interface MultimodalReaderProps {
  readonly locale: LocaleId;
  readonly title?: string;
  readonly docId?: string;
  readonly sourcePath?: string;
  readonly pages: readonly ReaderPageItem[];
  readonly anchors?: readonly ReaderVisualAnchor[];
  readonly annotations?: readonly VisualAnnotationEntry[];
  readonly bookmarks?: readonly VisualBookmark[];
  readonly currentPage?: number;
  readonly zoomPercent?: number;
  readonly readingDirection?: ReadingDirection;
  readonly twoPageSpread?: boolean;
  readonly activeVisualAnchorId?: string | null;
  readonly pdfDocument?: PdfDocumentHandle | null;
  readonly errorMessage?: string | null;
  readonly notice?: string | null;
  readonly pendingHighlight?: {
    readonly pageIndex: number;
    readonly bbox: NormalizedBbox;
  } | null;
  readonly isFullscreen?: boolean;
  readonly onToggleFullscreen?: () => void;
  readonly onPageChange?: (pageIndex: number) => void;
  readonly onZoomChange?: (zoomPercent: number) => void;
  readonly onDirectionChange?: (direction: ReadingDirection) => void;
  readonly onToggleTwoPageSpread?: (twoPageSpread: boolean) => void;
  readonly onSelectVisualAnchor?: (anchorId: string | null) => void;
  readonly onAddBookmark?: (bookmark: VisualBookmark) => void;
  readonly onRemoveBookmark?: (bookmarkId: string) => void;
  readonly onJumpToBookmark?: (bookmark: VisualBookmark) => void;
  readonly onSaveAnnotation?: (
    input: VisualAnnotationInput,
  ) => void | Promise<void>;
  readonly onDeleteAnnotation?: (anchorId: string) => void | Promise<void>;
  readonly onApplyUserOcrCorrection?: (
    anchorId: string,
    userCorrectedText: string,
  ) => void | Promise<void>;
  readonly onApplyMachineOcr?: (
    anchorId: string,
    machineOcrText: string,
  ) => void | Promise<void>;
  readonly onExportCompanionNote?: (options?: {
    readonly title?: string;
  }) => void | Promise<void>;
  readonly onCopyAnchorLink?: (uri: string) => void | Promise<void>;
}

function provenanceLabel(
  provenance: VisualAnnotationOcrProvenance,
  t: ReaderTranslationCatalog,
): string {
  if (provenance === "user-verified-ocr") {
    return t.provenanceUserVerified;
  }
  if (provenance === "machine-ocr") {
    return t.provenanceMachine;
  }
  return t.provenanceNone;
}

function makeLocalAnchorId(pageIndex: number): string {
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `anc-${pageIndex + 1}-${suffix}`;
}

function bboxFromTuple(bbox: NormalizedBbox): VisualAnnotationBbox {
  return {
    x: bbox[0],
    y: bbox[1],
    width: bbox[2],
    height: bbox[3],
  };
}

function pageDescriptor(
  page: ReaderPageItem | undefined,
  pageIndex: number,
): string {
  const label = page?.label.trim() ?? "";
  return label.length > 0 ? label : String(pageIndex + 1);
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
      className="block h-full w-full object-contain"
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
  docId,
  pages,
  anchors = [],
  annotations,
  bookmarks,
  currentPage,
  zoomPercent,
  readingDirection,
  twoPageSpread,
  activeVisualAnchorId,
  pdfDocument = null,
  errorMessage = null,
  notice = null,
  pendingHighlight = null,
  isFullscreen = false,
  onToggleFullscreen,
  onPageChange,
  onZoomChange,
  onDirectionChange,
  onToggleTwoPageSpread,
  onSelectVisualAnchor,
  onAddBookmark,
  onRemoveBookmark,
  onJumpToBookmark,
  onSaveAnnotation,
  onDeleteAnnotation,
  onApplyUserOcrCorrection,
  onApplyMachineOcr,
  onExportCompanionNote,
  onCopyAnchorLink,
}: MultimodalReaderProps) {
  const t = getReaderTranslations(locale);
  const sectionRef = useRef<HTMLElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const wasFullscreenRef = useRef(isFullscreen);

  useEffect(() => {
    const wasFullscreen = wasFullscreenRef.current;
    if (isFullscreen && !wasFullscreen) {
      sectionRef.current?.focus();
    } else if (!isFullscreen && wasFullscreen) {
      toggleRef.current?.focus();
    }
    wasFullscreenRef.current = isFullscreen;
  }, [isFullscreen]);

  const [localPage, setLocalPage] = useState(0);
  const [localZoom, setLocalZoom] = useState(100);
  const [localDirection, setLocalDirection] = useState<ReadingDirection>("rtl");
  const [localSpread, setLocalSpread] = useState(false);
  const [localAnchorId, setLocalAnchorId] = useState<string | null>(null);
  const [localBookmarks, setLocalBookmarks] = useState<
    readonly VisualBookmark[]
  >([]);
  const [localAnnotations, setLocalAnnotations] = useState<
    readonly VisualAnnotationEntry[]
  >(annotations ?? []);
  const [drawMode, setDrawMode] = useState(false);
  const [draftBbox, setDraftBbox] = useState<{
    readonly pageIndex: number;
    readonly bbox: VisualAnnotationBbox;
  } | null>(null);
  const [marginDraft, setMarginDraft] = useState("");
  const [ocrDraft, setOcrDraft] = useState("");
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const drawStartRef = useRef<{
    readonly pageIndex: number;
    readonly x: number;
    readonly y: number;
  } | null>(null);

  useEffect(() => {
    if (annotations !== undefined) {
      setLocalAnnotations(annotations);
    }
  }, [annotations]);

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
  const effectiveNotice = notice ?? localNotice;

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

  const mergedAnchors = useMemo(
    () => mergeAnnotationsIntoReaderAnchors(pages, anchors, localAnnotations),
    [pages, anchors, localAnnotations],
  );

  const activeAnchor = useMemo(
    () => mergedAnchors.find((item) => item.id === effectiveAnchorId) ?? null,
    [mergedAnchors, effectiveAnchorId],
  );

  const activeAnnotation = useMemo(
    () =>
      localAnnotations.find((item) => item.anchorId === effectiveAnchorId) ??
      null,
    [localAnnotations, effectiveAnchorId],
  );

  useEffect(() => {
    setMarginDraft(activeAnnotation?.marginNote ?? "");
    setOcrDraft(activeAnnotation?.userCorrectedText ?? "");
  }, [
    activeAnnotation?.anchorId,
    activeAnnotation?.updatedAt,
    activeAnnotation?.marginNote,
    activeAnnotation?.userCorrectedText,
  ]);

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

  const upsertLocalAnnotationEntry = (entry: VisualAnnotationEntry): void => {
    setLocalAnnotations((prev) => [
      ...prev.filter((item) => item.anchorId !== entry.anchorId),
      entry,
    ]);
  };

  const saveAnnotationInput = (
    input: VisualAnnotationInput,
    existing?: VisualAnnotationEntry,
  ): VisualAnnotationEntry | null => {
    const nowIso = new Date().toISOString();
    let optimistic: VisualAnnotationEntry;
    try {
      optimistic = normalizeVisualAnnotationEntry(
        existing !== undefined
          ? {
              ...existing,
              ...input,
              createdAt: existing.createdAt,
              updatedAt: nowIso,
              machineOcrText: input.machineOcrText ?? existing.machineOcrText,
              userCorrectedText:
                input.userCorrectedText ?? existing.userCorrectedText,
              pageSha256: input.pageSha256 ?? existing.pageSha256,
              cropSha256: input.cropSha256 ?? existing.cropSha256,
              color: input.color ?? existing.color,
              marginNote: input.marginNote ?? existing.marginNote,
            }
          : input,
        nowIso,
      );
    } catch {
      setLocalNotice(t.annotationEditorHeading);
      return null;
    }
    upsertLocalAnnotationEntry(optimistic);
    if (onSaveAnnotation !== undefined) {
      void Promise.resolve(onSaveAnnotation(input)).catch(() => {
        setLocalNotice(t.annotationEditorHeading);
      });
    }
    setLocalNotice(null);
    return optimistic;
  };

  const handleSaveMarginNote = (): void => {
    if (activeAnnotation !== null) {
      const input: VisualAnnotationInput = {
        anchorId: activeAnnotation.anchorId,
        pageOrEntry: activeAnnotation.pageOrEntry,
        normalizedBbox: activeAnnotation.normalizedBbox,
        marginNote: marginDraft,
      };
      saveAnnotationInput(input, activeAnnotation);
      return;
    }
    if (activeAnchor === null) {
      return;
    }
    const page = pages[activeAnchor.pageIndex];
    const input: VisualAnnotationInput = {
      anchorId: activeAnchor.id,
      pageOrEntry: pageDescriptor(page, activeAnchor.pageIndex),
      normalizedBbox: bboxFromTuple(activeAnchor.bbox),
      marginNote: marginDraft,
    };
    saveAnnotationInput(input);
  };

  const handleSaveUserOcrCorrection = (nextText: string): void => {
    if (activeAnnotation !== null) {
      const updated = applyUserOcrCorrection(activeAnnotation, {
        userCorrectedText: nextText,
      });
      upsertLocalAnnotationEntry(updated);
      if (onApplyUserOcrCorrection !== undefined) {
        void Promise.resolve(
          onApplyUserOcrCorrection(activeAnnotation.anchorId, nextText),
        ).catch(() => setLocalNotice(t.annotationEditorHeading));
      } else if (onSaveAnnotation !== undefined) {
        void Promise.resolve(
          onSaveAnnotation({
            anchorId: activeAnnotation.anchorId,
            pageOrEntry: activeAnnotation.pageOrEntry,
            normalizedBbox: activeAnnotation.normalizedBbox,
            userCorrectedText: nextText,
          }),
        ).catch(() => setLocalNotice(t.annotationEditorHeading));
      }
      setOcrDraft(nextText);
      setLocalNotice(null);
      return;
    }
    if (activeAnchor === null) {
      return;
    }
    const page = pages[activeAnchor.pageIndex];
    const input: VisualAnnotationInput = {
      anchorId: activeAnchor.id,
      pageOrEntry: pageDescriptor(page, activeAnchor.pageIndex),
      normalizedBbox: bboxFromTuple(activeAnchor.bbox),
      machineOcrText:
        activeAnchor.epistemicKind === "ocr-verbatim"
          ? activeAnchor.transcriptExcerpt
          : "",
      userCorrectedText: nextText,
    };
    saveAnnotationInput(input);
    setOcrDraft(nextText);
  };

  const handleDeleteActiveAnnotation = (): void => {
    if (activeAnchor === null) {
      return;
    }
    const targetId = activeAnchor.id;
    setLocalAnnotations((prev) =>
      prev.filter((item) => item.anchorId !== targetId),
    );
    if (onDeleteAnnotation !== undefined) {
      void Promise.resolve(onDeleteAnnotation(targetId)).catch(() =>
        setLocalNotice(t.annotationEditorHeading),
      );
    }
    selectAnchor(null);
  };

  const handleCopyActiveAnchorLink = (): void => {
    if (activeAnchor === null || docId === undefined) {
      return;
    }
    const pageOrEntry =
      activeAnnotation?.pageOrEntry ??
      pageDescriptor(pages[activeAnchor.pageIndex], activeAnchor.pageIndex);
    let uri: string;
    try {
      uri = buildKveriaAnchorUri({
        docId,
        pageOrEntry,
        normalizedBbox:
          activeAnnotation?.normalizedBbox ?? bboxFromTuple(activeAnchor.bbox),
        anchorId: activeAnchor.id,
      });
    } catch {
      return;
    }
    if (onCopyAnchorLink !== undefined) {
      void Promise.resolve(onCopyAnchorLink(uri)).catch(() => {});
    } else if (
      typeof navigator !== "undefined" &&
      navigator.clipboard !== undefined &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      void navigator.clipboard.writeText(uri).catch(() => {});
    }
    setLocalNotice(t.copyAnchorLinkSuccess);
  };

  const relativePointFromPointer = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): { readonly x: number; readonly y: number } | null => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  };

  const handleDrawPointerDown = (
    pageIndex: number,
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    if (!drawMode) {
      return;
    }
    const point = relativePointFromPointer(event);
    if (point === null) {
      return;
    }
    event.preventDefault();
    drawStartRef.current = { pageIndex, x: point.x, y: point.y };
    setDraftBbox({
      pageIndex,
      bbox: { x: point.x, y: point.y, width: 0, height: 0 },
    });
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handleDrawPointerMove = (
    pageIndex: number,
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    const start = drawStartRef.current;
    if (!drawMode || start === null || start.pageIndex !== pageIndex) {
      return;
    }
    const point = relativePointFromPointer(event);
    if (point === null) {
      return;
    }
    const bbox = computeNormalizedSelectionBbox(
      start.x,
      start.y,
      point.x,
      point.y,
      1,
      1,
    );
    if (bbox !== null) {
      setDraftBbox({ pageIndex, bbox });
    }
  };

  const handleDrawPointerUp = (
    pageIndex: number,
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    const start = drawStartRef.current;
    drawStartRef.current = null;
    setDraftBbox(null);
    if (!drawMode || start === null || start.pageIndex !== pageIndex) {
      return;
    }
    const point = relativePointFromPointer(event);
    if (point === null) {
      return;
    }
    const bbox = computeNormalizedSelectionBbox(
      start.x,
      start.y,
      point.x,
      point.y,
      1,
      1,
    );
    if (bbox === null) {
      return;
    }
    const anchorId = makeLocalAnchorId(pageIndex);
    const input: VisualAnnotationInput = {
      anchorId,
      pageOrEntry: pageDescriptor(pages[pageIndex], pageIndex),
      normalizedBbox: bbox,
      marginNote: "",
      machineOcrText: "",
      userCorrectedText: "",
    };
    saveAnnotationInput(input);
    selectAnchor(anchorId);
    setDrawMode(false);
  };

  const handleDrawPointerCancel = (): void => {
    drawStartRef.current = null;
    setDraftBbox(null);
  };

  const handleExportCompanionNote = (): void => {
    if (onExportCompanionNote !== undefined) {
      void Promise.resolve(onExportCompanionNote()).catch(() =>
        setLocalNotice(t.annotationEditorHeading),
      );
      return;
    }
    setLocalNotice(t.exportCompanionNote);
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
    () =>
      mergedAnchors.filter((anchor) => visiblePageSet.has(anchor.pageIndex)),
    [mergedAnchors, visiblePageSet],
  );

  const fullscreenLabel = isFullscreen ? t.fullscreenExit : t.fullscreenEnter;

  return (
    <section
      ref={sectionRef}
      aria-label={title ?? t.readerAriaLabel}
      data-testid="kveria-multimodal-reader"
      data-direction={effectiveDirection}
      data-fullscreen={isFullscreen ? "true" : "false"}
      tabIndex={0}
      className={
        isFullscreen
          ? "kveria-reader-shell flex min-h-0 flex-1 flex-col overflow-hidden rounded-none border-0"
          : "kveria-reader-shell rounded-lg border"
      }
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <div
        role="toolbar"
        aria-label={t.toolbarAriaLabel}
        className="kveria-reader-toolbar flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2 text-xs"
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
          data-testid="kveria-reader-toggle-draw"
          aria-pressed={drawMode}
          disabled={pages.length === 0}
          onClick={() => {
            setDrawMode((prev) => !prev);
            setDraftBbox(null);
            drawStartRef.current = null;
          }}
          className="ml-auto rounded border border-indigo-500 px-2 py-1 font-semibold disabled:opacity-50"
        >
          {drawMode ? t.cancelDraw : t.drawHighlight}
        </button>

        <button
          type="button"
          data-testid="kveria-reader-export-companion"
          onClick={handleExportCompanionNote}
          className="rounded border px-2 py-1 font-semibold"
        >
          {t.exportCompanionNote}
        </button>

        <button
          type="button"
          onClick={handleAddBookmark}
          className="rounded border px-2 py-1 font-semibold"
        >
          {t.addBookmark}
        </button>

        <button
          ref={toggleRef}
          type="button"
          data-testid="kveria-reader-toggle-fullscreen"
          aria-pressed={isFullscreen}
          aria-label={fullscreenLabel}
          title={fullscreenLabel}
          onClick={() => onToggleFullscreen?.()}
          className="rounded border px-2 py-1 font-semibold"
        >
          {fullscreenLabel}
        </button>
      </div>

      {drawMode && (
        <div
          data-testid="kveria-reader-draw-hint"
          className="border-b px-3 py-1.5 text-xs"
          style={{ color: "var(--text-muted)" }}
        >
          {t.drawHint}
        </div>
      )}

      {effectiveNotice !== null && effectiveNotice.length > 0 && (
        <div
          role="status"
          data-testid="kveria-reader-notice"
          className="border-b px-3 py-1.5 text-xs font-medium"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          {effectiveNotice}
        </div>
      )}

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

      <div
        className={
          isFullscreen
            ? "grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden p-4"
            : "grid grid-cols-1 gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_20rem]"
        }
      >
        <div
          data-testid="kveria-reader-stage"
          className={
            isFullscreen
              ? "min-h-0 flex-1 overflow-auto rounded border p-4"
              : "min-h-96 overflow-auto rounded border p-4"
          }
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
                const pageAnchors = mergedAnchors.filter(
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
                    {page.mimeType === "application/pdf" ? (
                      pdfDocument !== null ? (
                        <PdfCanvasSlot
                          pdfDocument={pdfDocument}
                          pageNumber={page.pageIndex + 1}
                          scale={effectiveZoom / 100}
                          label={page.label}
                        />
                      ) : (
                        <div
                          data-testid="kveria-reader-pdf-unavailable"
                          role="img"
                          aria-label={`${page.label}: ${t.pdfUnavailable}`}
                          className="flex h-full w-full items-center justify-center p-4 text-center text-xs"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {t.pdfUnavailable}
                        </div>
                      )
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

                    {pendingHighlight !== null &&
                      pendingHighlight.pageIndex === page.pageIndex && (
                        <div
                          data-testid="kveria-reader-pending-highlight"
                          role="img"
                          aria-label={t.pendingRegionLabel}
                          className="pointer-events-none absolute rounded-sm border-2 border-amber-500"
                          style={{
                            left: `${pendingHighlight.bbox[0] * 100}%`,
                            top: `${pendingHighlight.bbox[1] * 100}%`,
                            width: `${pendingHighlight.bbox[2] * 100}%`,
                            height: `${pendingHighlight.bbox[3] * 100}%`,
                            backgroundColor: "rgba(245, 158, 11, 0.16)",
                          }}
                        />
                      )}

                    {drawMode && (
                      <div
                        data-testid="kveria-reader-draw-surface"
                        className="absolute inset-0 cursor-crosshair"
                        onPointerDown={(event) =>
                          handleDrawPointerDown(page.pageIndex, event)
                        }
                        onPointerMove={(event) =>
                          handleDrawPointerMove(page.pageIndex, event)
                        }
                        onPointerUp={(event) =>
                          handleDrawPointerUp(page.pageIndex, event)
                        }
                        onPointerCancel={handleDrawPointerCancel}
                      />
                    )}

                    {draftBbox !== null &&
                      draftBbox.pageIndex === page.pageIndex && (
                        <div
                          data-testid="kveria-reader-draft-region"
                          className="pointer-events-none absolute rounded-sm border-2 border-indigo-500"
                          style={{
                            left: `${draftBbox.bbox.x * 100}%`,
                            top: `${draftBbox.bbox.y * 100}%`,
                            width: `${draftBbox.bbox.width * 100}%`,
                            height: `${draftBbox.bbox.height * 100}%`,
                            backgroundColor: "rgba(99, 102, 241, 0.18)",
                          }}
                        />
                      )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {!isFullscreen && (
          <aside
            aria-label={t.inspectorAriaLabel}
            data-testid="kveria-reader-inspector"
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

                  <div
                    data-testid="kveria-reader-annotation-editor"
                    className="space-y-2 border-t pt-2"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <h3 className="font-semibold">
                      {t.annotationEditorHeading}
                    </h3>
                    {onApplyMachineOcr !== undefined &&
                      activeAnnotation !== null &&
                      activeAnnotation.machineOcrText.length > 0 && (
                        <button
                          type="button"
                          data-testid="kveria-reader-reapply-machine-ocr"
                          onClick={() => {
                            void Promise.resolve(
                              onApplyMachineOcr(
                                activeAnnotation.anchorId,
                                activeAnnotation.machineOcrText,
                              ),
                            ).catch(() =>
                              setLocalNotice(t.annotationEditorHeading),
                            );
                          }}
                          className="rounded border px-2 py-1 text-[11px] font-medium"
                        >
                          {t.reapplyMachineOcr}
                        </button>
                      )}
                    <div
                      data-testid="kveria-reader-ocr-provenance"
                      data-provenance={
                        activeAnnotation?.ocrProvenance ??
                        (activeAnchor.epistemicKind === "ocr-verbatim"
                          ? "machine-ocr"
                          : "none")
                      }
                      className="text-[11px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {t.ocrProvenanceLabel}:{" "}
                      {provenanceLabel(
                        activeAnnotation?.ocrProvenance ??
                          (activeAnchor.epistemicKind === "ocr-verbatim"
                            ? "machine-ocr"
                            : "none"),
                        t,
                      )}
                    </div>

                    {activeAnnotation !== null &&
                      activeAnnotation.machineOcrText.length > 0 && (
                        <div className="space-y-1">
                          <div
                            className="text-[11px] font-medium"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {t.machineOcrLabel}
                          </div>
                          <pre
                            data-testid="kveria-reader-machine-ocr"
                            className="max-h-24 overflow-auto whitespace-pre-wrap rounded border p-1.5 font-mono text-[11px]"
                            style={{
                              borderColor: "var(--border-subtle)",
                              backgroundColor: "var(--surface-canvas)",
                            }}
                          >
                            {activeAnnotation.machineOcrText}
                          </pre>
                        </div>
                      )}

                    <div className="space-y-1">
                      <label
                        htmlFor="kveria-reader-margin-note"
                        className="block text-[11px] font-medium"
                      >
                        {t.marginNoteLabel}
                      </label>
                      <textarea
                        id="kveria-reader-margin-note"
                        data-testid="kveria-reader-margin-note"
                        value={marginDraft}
                        onChange={(event) => setMarginDraft(event.target.value)}
                        placeholder={t.marginNotePlaceholder}
                        rows={2}
                        className="w-full rounded border p-1.5 text-xs"
                        style={{
                          backgroundColor: "var(--surface-canvas)",
                          borderColor: "var(--border-subtle)",
                          color: "var(--text-primary)",
                        }}
                      />
                      <button
                        type="button"
                        data-testid="kveria-reader-save-margin"
                        onClick={handleSaveMarginNote}
                        className="rounded border px-2 py-1 font-medium"
                      >
                        {t.saveAnnotation}
                      </button>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="kveria-reader-user-ocr"
                        className="block text-[11px] font-medium"
                      >
                        {t.userOcrLabel}
                      </label>
                      <textarea
                        id="kveria-reader-user-ocr"
                        data-testid="kveria-reader-user-ocr"
                        value={ocrDraft}
                        onChange={(event) => setOcrDraft(event.target.value)}
                        placeholder={t.userOcrPlaceholder}
                        rows={2}
                        className="w-full rounded border p-1.5 text-xs"
                        style={{
                          backgroundColor: "var(--surface-canvas)",
                          borderColor: "var(--border-subtle)",
                          color: "var(--text-primary)",
                        }}
                      />
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          data-testid="kveria-reader-save-ocr"
                          onClick={() => handleSaveUserOcrCorrection(ocrDraft)}
                          className="rounded border px-2 py-1 font-medium"
                        >
                          {t.saveOcrCorrection}
                        </button>
                        <button
                          type="button"
                          data-testid="kveria-reader-clear-ocr"
                          onClick={() => handleSaveUserOcrCorrection("")}
                          disabled={ocrDraft.length === 0}
                          className="rounded border px-2 py-1 font-medium disabled:opacity-50"
                        >
                          {t.clearOcrCorrection}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        data-testid="kveria-reader-copy-anchor"
                        disabled={docId === undefined}
                        onClick={handleCopyActiveAnchorLink}
                        className="rounded border px-2 py-1 font-medium disabled:opacity-50"
                      >
                        {t.copyAnchorLink}
                      </button>
                      <button
                        type="button"
                        data-testid="kveria-reader-delete-annotation"
                        disabled={activeAnnotation === null}
                        onClick={handleDeleteActiveAnnotation}
                        className="rounded border px-2 py-1 font-medium disabled:opacity-50"
                      >
                        {t.deleteAnnotation}
                      </button>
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
        )}
      </div>
    </section>
  );
}
