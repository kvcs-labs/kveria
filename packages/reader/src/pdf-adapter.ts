/** Default maximum number of PDF pages exposed to the Reader for a single document. */
export const MAX_PDF_PAGE_COUNT = 500;

/** Maximum PDF input byte size accepted by host metadata and renderer fetch paths (256 MiB). */
export const MAX_PDF_INPUT_BYTES = 256 * 1024 * 1024;

/** Dimensions and scale metadata produced when rendering a PDF page to `<canvas>`. */
export interface PdfPageRenderResult {
  readonly pageNumber: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
}

/** Handle to an open PDF document capable of rendering individual pages on demand. */
export interface PdfDocumentHandle {
  readonly pageCount: number;
  renderPage: (
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale: number,
  ) => Promise<PdfPageRenderResult>;
  destroy: () => Promise<void>;
}

/** Abstraction over PDF rasterization backends (e.g. `pdfjs-dist` in browser). */
export interface PdfRenderAdapter {
  loadDocument: (data: Uint8Array | ArrayBuffer) => Promise<PdfDocumentHandle>;
}

/** Minimal runtime subset of `pdfjs-dist` consumed by `createPdfJsRenderAdapter`. */
export interface PdfJsModuleLike {
  readonly GlobalWorkerOptions?: {
    workerSrc: string;
  };
  readonly getDocument: (params: { readonly data: Uint8Array }) => {
    readonly promise: Promise<{
      readonly numPages: number;
      getPage: (pageNumber: number) => Promise<{
        getViewport: (options: { readonly scale: number }) => {
          readonly width: number;
          readonly height: number;
        };
        render: (params: {
          readonly canvas: HTMLCanvasElement;
          readonly viewport: {
            readonly width: number;
            readonly height: number;
          };
        }) => {
          readonly promise: Promise<void>;
          readonly cancel?: () => void;
        };
        cleanup?: () => void;
      }>;
      destroy?: () => Promise<void>;
    }>;
    readonly destroy?: () => Promise<void>;
  };
}

/** Configuration accepted by `createPdfJsRenderAdapter`. */
export interface PdfJsAdapterOptions {
  readonly workerSrc?: string;
  readonly loadPdfJs?: () => Promise<PdfJsModuleLike>;
}

async function defaultLoadPdfJs(): Promise<PdfJsModuleLike> {
  const mod = await import("pdfjs-dist");
  return mod as unknown as PdfJsModuleLike;
}

function toPdfBytes(data: Uint8Array | ArrayBuffer): Uint8Array {
  return data instanceof Uint8Array
    ? new Uint8Array(data)
    : new Uint8Array(data);
}

/**
 * Clamps an actual PDF page count to the bounded Reader page window.
 *
 * @param pageCount Raw page count reported by the PDF parser.
 * @param maxPageCount Inclusive maximum number of pages exposed to the Reader.
 * @returns Integer in `[1, maxPageCount]`.
 * @throws {RangeError} If `pageCount` or `maxPageCount` is not a positive integer.
 */
export function clampPdfPageCount(
  pageCount: number,
  maxPageCount: number = MAX_PDF_PAGE_COUNT,
): number {
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw new RangeError(
      `PDF pageCount must be a positive integer, got ${pageCount}.`,
    );
  }
  if (!Number.isInteger(maxPageCount) || maxPageCount < 1) {
    throw new RangeError(
      `PDF maxPageCount must be a positive integer, got ${maxPageCount}.`,
    );
  }
  return Math.min(pageCount, maxPageCount);
}

/**
 * Reads the actual page count of a PDF document through `pdfjs-dist` without
 * rendering pages (used by Electron main-process metadata lookup).
 *
 * @param data Raw PDF bytes.
 * @param options Optional `pdfjs-dist` loader override for Node/Bun callers.
 * @returns Actual PDF page count.
 * @throws {Error} If the PDF cannot be parsed or reports no pages.
 */
export async function readPdfPageCount(
  data: Uint8Array | ArrayBuffer,
  options: Pick<PdfJsAdapterOptions, "loadPdfJs"> = {},
): Promise<number> {
  const loader = options.loadPdfJs ?? defaultLoadPdfJs;
  const pdfjs = await loader();
  const loadingTask = pdfjs.getDocument({ data: toPdfBytes(data) });
  try {
    const pdfDoc = await loadingTask.promise;
    const pageCount = pdfDoc.numPages;
    if (!Number.isInteger(pageCount) || pageCount < 1) {
      throw new Error(`Invalid PDF page count: ${String(pageCount)}.`);
    }
    return pageCount;
  } finally {
    try {
      await loadingTask.destroy?.();
    } catch {
      // Ignore cleanup failures after metadata extraction.
    }
  }
}

/**
 * Creates a browser/Electron-safe `PdfRenderAdapter` backed by a lazy dynamic
 * `import("pdfjs-dist")` so SSR (`renderToStaticMarkup`) and Bun unit tests
 * never evaluate browser-only `DOMMatrix`/`canvas` globals at module import time.
 *
 * @param options Optional worker URL override or custom `pdfjs-dist` loader for testing.
 * @returns `PdfRenderAdapter` instance.
 */
export function createPdfJsRenderAdapter(
  options: PdfJsAdapterOptions = {},
): PdfRenderAdapter {
  const loader = options.loadPdfJs ?? defaultLoadPdfJs;

  return {
    async loadDocument(
      data: Uint8Array | ArrayBuffer,
    ): Promise<PdfDocumentHandle> {
      const pdfjs = await loader();
      if (
        options.workerSrc !== undefined &&
        pdfjs.GlobalWorkerOptions !== undefined
      ) {
        pdfjs.GlobalWorkerOptions.workerSrc = options.workerSrc;
      }

      const bytes = toPdfBytes(data);
      const loadingTask = pdfjs.getDocument({ data: bytes });
      const pdfDoc = await loadingTask.promise;
      const activeRenders = new WeakMap<
        HTMLCanvasElement,
        { cancel?: () => void }
      >();
      const renderSeqByCanvas = new WeakMap<HTMLCanvasElement, number>();

      return {
        pageCount: pdfDoc.numPages,
        async renderPage(
          pageNumber: number,
          canvas: HTMLCanvasElement,
          scale: number,
        ): Promise<PdfPageRenderResult> {
          if (
            !Number.isInteger(pageNumber) ||
            pageNumber < 1 ||
            pageNumber > pdfDoc.numPages
          ) {
            throw new RangeError(
              `PDF pageNumber ${pageNumber} is out of bounds [1, ${pdfDoc.numPages}].`,
            );
          }
          if (!Number.isFinite(scale) || scale <= 0) {
            throw new RangeError(`PDF render scale must be > 0, got ${scale}.`);
          }

          const nextToken = (renderSeqByCanvas.get(canvas) ?? 0) + 1;
          renderSeqByCanvas.set(canvas, nextToken);
          activeRenders.get(canvas)?.cancel?.();

          const page = await pdfDoc.getPage(pageNumber);
          if (renderSeqByCanvas.get(canvas) !== nextToken) {
            page.cleanup?.();
            return {
              pageNumber,
              width: canvas.width,
              height: canvas.height,
              scale,
            };
          }
          const viewport = page.getViewport({ scale });
          const width = Math.max(1, Math.ceil(viewport.width));
          const height = Math.max(1, Math.ceil(viewport.height));
          canvas.width = width;
          canvas.height = height;

          const renderTask = page.render({ canvas, viewport });
          const activeEntry = { cancel: () => renderTask.cancel?.() };
          activeRenders.set(canvas, activeEntry);
          try {
            await renderTask.promise;
          } finally {
            if (activeRenders.get(canvas) === activeEntry) {
              activeRenders.delete(canvas);
              page.cleanup?.();
            }
          }

          return {
            pageNumber,
            width,
            height,
            scale,
          };
        },
        async destroy(): Promise<void> {
          await loadingTask.destroy?.();
          if (loadingTask.destroy === undefined) {
            await pdfDoc.destroy?.();
          }
        },
      };
    },
  };
}
