import {
  createPdfJsRenderAdapter,
  type PdfDocumentHandle,
  type PdfRenderAdapter,
} from "@kveria/reader";

/** Bundled `pdfjs-dist` module worker filename staged beside the desktop entry HTML. */
export const PDF_WORKER_FILENAME = "pdf.worker.min.mjs";

/** Options accepted by `loadPdfDocumentFromSource`. */
export interface LoadPdfDocumentOptions {
  readonly baseUri?: string;
  readonly fetchImpl?: typeof fetch;
  readonly adapter?: PdfRenderAdapter;
}

/**
 * Resolves the module worker URL for `pdfjs-dist` relative to the renderer
 * document base so the worker works in both Electron `file://` production
 * bundles and the HTTP Playwright E2E harness under strict CSP.
 *
 * @param baseUri Optional document base URI override for deterministic tests.
 * @returns Absolute worker URL when a base URI is available, otherwise a relative fallback.
 */
export function resolvePdfWorkerSrc(baseUri?: string): string {
  const candidateBase =
    baseUri ??
    (typeof document !== "undefined" && document.baseURI.length > 0
      ? document.baseURI
      : undefined) ??
    (typeof location !== "undefined" && location.href.length > 0
      ? location.href
      : undefined);
  if (candidateBase !== undefined) {
    try {
      return new URL(`./${PDF_WORKER_FILENAME}`, candidateBase).toString();
    } catch {
      // Fall through to relative worker path for non-URL test runtimes.
    }
  }
  return `./${PDF_WORKER_FILENAME}`;
}

/**
 * Fetches PDF bytes from a scoped media URL (`kveria-media://` or same-origin
 * fixture URL) and opens them through the lazy `pdfjs-dist` adapter.
 *
 * @param src Scoped PDF media URL.
 * @param options Optional base URI, fetch implementation, or render adapter override.
 * @returns Open `PdfDocumentHandle` that should be destroyed when the active document changes.
 * @throws {Error} If fetching the PDF fails or `pdfjs-dist` cannot parse it.
 */
export async function loadPdfDocumentFromSource(
  src: string,
  options: LoadPdfDocumentOptions = {},
): Promise<PdfDocumentHandle> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch API is unavailable for PDF document loading.");
  }
  const response = await fetchImpl(src);
  if (!response.ok) {
    throw new Error(
      `Unable to fetch PDF document (${response.status} ${response.statusText}).`,
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const adapter =
    options.adapter ??
    createPdfJsRenderAdapter({
      workerSrc: resolvePdfWorkerSrc(options.baseUri),
    });
  return adapter.loadDocument(bytes);
}
