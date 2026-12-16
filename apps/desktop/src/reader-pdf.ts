import {
  MAX_PDF_INPUT_BYTES,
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
  readonly maxBytes?: number;
}

/**
 * Reads a fetch response body as bytes while enforcing a hard byte limit,
 * rejecting oversized `Content-Length` headers before consuming the stream.
 *
 * @param response Successful fetch response for a PDF document.
 * @param maxBytes Inclusive maximum number of bytes allowed.
 * @returns Collected PDF bytes within the configured limit.
 * @throws {Error} If the declared or streamed body exceeds `maxBytes`.
 */
async function readBoundedResponseBytes(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(
        `PDF document exceeds the ${maxBytes}-byte read limit (${declared} bytes).`,
      );
    }
  }
  if (response.body === null) {
    return new Uint8Array(0);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value === undefined) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Ignore stream cancellation errors after exceeding the limit.
        }
        throw new Error(
          `PDF document exceeds the ${maxBytes}-byte read limit.`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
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
  const maxBytes =
    options.maxBytes !== undefined &&
    Number.isSafeInteger(options.maxBytes) &&
    options.maxBytes > 0
      ? options.maxBytes
      : MAX_PDF_INPUT_BYTES;
  const bytes = await readBoundedResponseBytes(response, maxBytes);
  const adapter =
    options.adapter ??
    createPdfJsRenderAdapter({
      workerSrc: resolvePdfWorkerSrc(options.baseUri),
    });
  return adapter.loadDocument(bytes);
}
