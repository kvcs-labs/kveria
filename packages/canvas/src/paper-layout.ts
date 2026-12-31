/**
 * Document-level paper background template and paged layout helpers persisted
 * under `document.extensions["kveria.paper"]`.
 */
import {
  CANVAS_PAGE_DIMENSIONS,
  DEFAULT_CANVAS_PAGE_GAP,
  getCanvasPageRects,
  type CanvasPageLayoutMode,
  type CanvasPaperTemplate,
} from "@kveria/canvas-surface";
import type { CanvasExtensionBag } from "./types.ts";

/** Extension key storing per-document paper template and paging configuration. */
export const CANVAS_PAPER_EXTENSION_KEY = "kveria.paper" as const;

/** Supported paper background template identifiers. */
export const CANVAS_PAPER_TEMPLATES: readonly CanvasPaperTemplate[] = [
  "grid",
  "dot-grid",
  "ruled",
  "cornell",
  "blank",
] as const;

/** Supported document page layout modes. */
export const CANVAS_PAGE_LAYOUT_MODES: readonly CanvasPageLayoutMode[] = [
  "infinite",
  "a4",
  "letter",
] as const;

/** Hard upper bound on pages per paged Canvas document. */
export const MAX_CANVAS_PAGES = 200;

/** Distance from the bottom of the last page that triggers auto-append. */
export const AUTO_APPEND_PAGE_MARGIN = 140;

/** Persisted paper background and pagination configuration. */
export interface CanvasDocumentPaperConfig {
  readonly template: CanvasPaperTemplate;
  readonly layout: CanvasPageLayoutMode;
  readonly pageCount: number;
}

/** Default document paper configuration (infinite grid canvas). */
export const DEFAULT_CANVAS_DOCUMENT_PAPER: CanvasDocumentPaperConfig = {
  template: "grid",
  layout: "infinite",
  pageCount: 1,
};

const TEMPLATE_SET: ReadonlySet<string> = new Set(CANVAS_PAPER_TEMPLATES);
const LAYOUT_SET: ReadonlySet<string> = new Set(CANVAS_PAGE_LAYOUT_MODES);

/**
 * Clamps and validates a partial paper configuration.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param input Optional partial paper config.
 * @returns Validated paper config.
 */
export function clampCanvasPaperConfig(
  input?: Partial<CanvasDocumentPaperConfig>,
): CanvasDocumentPaperConfig {
  const template: CanvasPaperTemplate =
    input?.template !== undefined && TEMPLATE_SET.has(input.template)
      ? input.template
      : DEFAULT_CANVAS_DOCUMENT_PAPER.template;
  const layout: CanvasPageLayoutMode =
    input?.layout !== undefined && LAYOUT_SET.has(input.layout)
      ? input.layout
      : DEFAULT_CANVAS_DOCUMENT_PAPER.layout;
  const rawCount = input?.pageCount;
  const pageCount =
    typeof rawCount === "number" && Number.isFinite(rawCount)
      ? Math.max(1, Math.min(MAX_CANVAS_PAGES, Math.round(rawCount)))
      : 1;
  return { template, layout, pageCount };
}

/**
 * Reads `document.extensions["kveria.paper"]`, returning defaults when absent
 * or malformed.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param extensions Optional document extension bag.
 * @returns Validated paper config.
 */
export function readCanvasPaperConfig(
  extensions?: CanvasExtensionBag,
): CanvasDocumentPaperConfig {
  if (extensions === undefined || typeof extensions !== "object") {
    return DEFAULT_CANVAS_DOCUMENT_PAPER;
  }
  const raw = extensions[CANVAS_PAPER_EXTENSION_KEY];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return DEFAULT_CANVAS_DOCUMENT_PAPER;
  }
  const record = raw as Readonly<Record<string, unknown>>;
  return clampCanvasPaperConfig({
    ...(typeof record.template === "string"
      ? { template: record.template as CanvasPaperTemplate }
      : {}),
    ...(typeof record.layout === "string"
      ? { layout: record.layout as CanvasPageLayoutMode }
      : {}),
    ...(typeof record.pageCount === "number"
      ? { pageCount: record.pageCount }
      : {}),
  });
}

/**
 * Returns `true` when content extending to `maxContentY` approaches the bottom
 * of the final page and a new page should be auto-appended.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param config Active document paper configuration.
 * @param maxContentY Lowest world Y coordinate touched by the new content.
 * @returns `true` if a page should be appended.
 */
export function shouldAutoAppendCanvasPage(
  config: CanvasDocumentPaperConfig,
  maxContentY: number,
): boolean {
  if (
    config.layout === "infinite" ||
    config.pageCount >= MAX_CANVAS_PAGES ||
    !Number.isFinite(maxContentY)
  ) {
    return false;
  }
  const dims = CANVAS_PAGE_DIMENSIONS[config.layout];
  const lastPageY =
    (config.pageCount - 1) * (dims.height + DEFAULT_CANVAS_PAGE_GAP);
  return maxContentY >= lastPageY + dims.height - AUTO_APPEND_PAGE_MARGIN;
}

export { getCanvasPageRects, CANVAS_PAGE_DIMENSIONS, DEFAULT_CANVAS_PAGE_GAP };
export type { CanvasPageLayoutMode, CanvasPaperTemplate };
