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
        }) => { readonly promise: Promise<void> };
        cleanup?: () => void;
      }>;
      destroy?: () => Promise<void>;
    }>;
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

      const bytes =
        data instanceof Uint8Array
          ? new Uint8Array(data)
          : new Uint8Array(data);
      const loadingTask = pdfjs.getDocument({ data: bytes });
      const pdfDoc = await loadingTask.promise;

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

          const page = await pdfDoc.getPage(pageNumber);
          const viewport = page.getViewport({ scale });
          const width = Math.max(1, Math.ceil(viewport.width));
          const height = Math.max(1, Math.ceil(viewport.height));
          canvas.width = width;
          canvas.height = height;

          await page.render({ canvas, viewport }).promise;
          page.cleanup?.();

          return {
            pageNumber,
            width,
            height,
            scale,
          };
        },
        async destroy(): Promise<void> {
          await pdfDoc.destroy?.();
        },
      };
    },
  };
}
