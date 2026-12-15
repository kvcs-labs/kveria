import {
  getEffectiveOcrText,
  parsePageOrEntryIndex,
  type VisualAnnotationBbox,
  type VisualAnnotationEntry,
} from "@kveria/core";
import type {
  NormalizedBbox,
  ReaderPageItem,
  ReaderVisualAnchor,
} from "./types.ts";

/**
 * Converts a normalized object bounding box into the tuple form used by
 * `ReaderVisualAnchor` overlays.
 *
 * @param bbox Normalized `{ x, y, width, height }` bounding box.
 * @returns Normalized `[x, y, width, height]` tuple.
 */
export function normalizeBboxToTuple(
  bbox: VisualAnnotationBbox,
): NormalizedBbox {
  return [bbox.x, bbox.y, bbox.width, bbox.height];
}

/**
 * Resolves a `page_or_entry` descriptor (page label, archive entry path, or
 * numeric page) to a zero-based page index in `pages`.
 *
 * @param pages Loaded reader pages.
 * @param pageOrEntry Page label, archive entry path, or numeric page descriptor.
 * @returns Clamped zero-based page index.
 */
export function resolveReaderPageIndex(
  pages: readonly ReaderPageItem[],
  pageOrEntry: string,
): number {
  if (pages.length === 0) {
    return 0;
  }
  const normalized = pageOrEntry.trim().normalize("NFC");
  if (normalized.length > 0) {
    const exact = pages.findIndex(
      (page) => page.label.normalize("NFC") === normalized,
    );
    if (exact >= 0) {
      return exact;
    }
    const suffixMatches = pages
      .map((page, index) => ({ page, index }))
      .filter(({ page }) => {
        const label = page.label.replace(/\\/g, "/").normalize("NFC");
        const needle = normalized.replace(/\\/g, "/");
        return label.endsWith(`/${needle}`) || needle.endsWith(`/${label}`);
      });
    if (suffixMatches.length === 1 && suffixMatches[0] !== undefined) {
      return suffixMatches[0].index;
    }
  }
  const parsed = parsePageOrEntryIndex(pageOrEntry);
  return Math.max(0, Math.min(pages.length - 1, parsed));
}

/**
 * Computes a normalized `[0..1]` bounding box from two drag points in page
 * pixel or relative coordinates, returning `null` for degenerate selections.
 *
 * @param startX Drag start X coordinate.
 * @param startY Drag start Y coordinate.
 * @param endX Drag end X coordinate.
 * @param endY Drag end Y coordinate.
 * @param pageWidth Page width in the same coordinate space.
 * @param pageHeight Page height in the same coordinate space.
 * @returns Clamped normalized bounding box, or `null` if width/height are too small.
 */
export function computeNormalizedSelectionBbox(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  pageWidth: number,
  pageHeight: number,
): VisualAnnotationBbox | null {
  if (
    !Number.isFinite(startX) ||
    !Number.isFinite(startY) ||
    !Number.isFinite(endX) ||
    !Number.isFinite(endY) ||
    !Number.isFinite(pageWidth) ||
    !Number.isFinite(pageHeight) ||
    pageWidth <= 0 ||
    pageHeight <= 0
  ) {
    return null;
  }
  const x1 = Math.max(0, Math.min(1, startX / pageWidth));
  const y1 = Math.max(0, Math.min(1, startY / pageHeight));
  const x2 = Math.max(0, Math.min(1, endX / pageWidth));
  const y2 = Math.max(0, Math.min(1, endY / pageHeight));
  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);
  if (width < 0.002 || height < 0.002) {
    return null;
  }
  const round = (value: number): number =>
    Math.round(value * 1_000_000) / 1_000_000;
  return {
    x: round(left),
    y: round(top),
    width: round(Math.min(width, 1 - left)),
    height: round(Math.min(height, 1 - top)),
  };
}

/**
 * Returns a concise display transcript for a sidecar annotation preferring
 * verified/manual OCR text, then machine OCR text, then the margin note.
 *
 * @param entry Portable visual annotation entry.
 * @returns Human-readable excerpt string.
 */
export function getAnnotationDisplayExcerpt(
  entry: VisualAnnotationEntry,
): string {
  const ocr = getEffectiveOcrText(entry).trim();
  if (ocr.length > 0) {
    return ocr;
  }
  return entry.marginNote.trim();
}

/**
 * Builds a `ReaderVisualAnchor` from a portable sidecar annotation so manual
 * highlights and OCR edits render through the existing overlay pipeline.
 *
 * @param pages Loaded reader pages.
 * @param entry Portable visual annotation entry.
 * @param existing Optional existing reader anchor sharing the same `anchorId`.
 * @returns Reader visual anchor derived from the sidecar entry.
 */
export function buildReaderAnchorFromAnnotation(
  pages: readonly ReaderPageItem[],
  entry: VisualAnnotationEntry,
  existing?: ReaderVisualAnchor,
): ReaderVisualAnchor {
  const excerpt = getAnnotationDisplayExcerpt(entry);
  return {
    id: entry.anchorId,
    pageIndex:
      existing?.pageIndex ?? resolveReaderPageIndex(pages, entry.pageOrEntry),
    ...(existing?.spreadSide !== undefined
      ? { spreadSide: existing.spreadSide }
      : {}),
    bbox: normalizeBboxToTuple(entry.normalizedBbox),
    regionKind: existing?.regionKind ?? "visual-scene",
    epistemicKind:
      existing?.epistemicKind ??
      (entry.ocrProvenance === "none" ? "vlm-caption" : "ocr-verbatim"),
    transcriptExcerpt: excerpt.length > 0 ? excerpt : entry.anchorId,
    extractorId: existing?.extractorId ?? "portable-visual-annotation",
    extractorVersion: existing?.extractorVersion ?? "1",
  };
}

/**
 * Merges portable sidecar annotations into an existing visual anchor list
 * without dropping pre-existing generated anchors.
 *
 * @param pages Loaded reader pages.
 * @param anchors Existing visual anchors.
 * @param annotations Portable sidecar annotations.
 * @returns Merged anchor list with sidecar annotations reflected.
 */
export function mergeAnnotationsIntoReaderAnchors(
  pages: readonly ReaderPageItem[],
  anchors: readonly ReaderVisualAnchor[],
  annotations: readonly VisualAnnotationEntry[],
): ReaderVisualAnchor[] {
  const result = [...anchors];
  for (const entry of annotations) {
    const index = result.findIndex((anchor) => anchor.id === entry.anchorId);
    const existing = index >= 0 ? result[index] : undefined;
    const next = buildReaderAnchorFromAnnotation(pages, entry, existing);
    if (index >= 0) {
      result[index] = next;
    } else {
      result.push(next);
    }
  }
  return result;
}
