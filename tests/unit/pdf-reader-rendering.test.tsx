import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MAX_PDF_PAGE_COUNT,
  MultimodalReader,
  clampPdfPageCount,
  readPdfPageCount,
  type PdfDocumentHandle,
  type PdfJsModuleLike,
  type PdfRenderAdapter,
} from "@kveria/reader";
import {
  PDF_WORKER_FILENAME,
  loadPdfDocumentFromSource,
  resolvePdfWorkerSrc,
} from "../../apps/desktop/src/reader-pdf.ts";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";

const FIXTURE_PDF_PATH = new URL(
  "../fixtures/sample-3-page.pdf",
  import.meta.url,
);
const FIXTURE_PDF_BYTES = new Uint8Array(readFileSync(FIXTURE_PDF_PATH));

const originalFetch = globalThis.fetch;
const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

function makeFakeHandle(pageCount: number): PdfDocumentHandle {
  return {
    pageCount,
    renderPage(pageNumber, _canvas, scale) {
      return Promise.resolve({
        pageNumber,
        width: 300 * scale,
        height: 400 * scale,
        scale,
      });
    },
    destroy() {
      return Promise.resolve();
    },
  };
}

function readFetchInputUrl(input: string | URL | Request): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  return input.url;
}

describe("Desktop PDF canvas rendering integration", () => {
  test("1. resolvePdfWorkerSrc resolves production file:// and E2E HTTP worker URLs", () => {
    expect(resolvePdfWorkerSrc("http://127.0.0.1:4179/")).toBe(
      `http://127.0.0.1:4179/${PDF_WORKER_FILENAME}`,
    );
    expect(resolvePdfWorkerSrc("https://kveria.test:4179/index.html")).toBe(
      `https://kveria.test:4179/${PDF_WORKER_FILENAME}`,
    );
    expect(resolvePdfWorkerSrc("file:///opt/kveria/dist/index.html")).toBe(
      `file:///opt/kveria/dist/${PDF_WORKER_FILENAME}`,
    );
  });

  test("2. loadPdfDocumentFromSource fetches bytes and wires the lazy adapter", async () => {
    const fetchedUrls: string[] = [];
    let receivedBytes: Uint8Array | null = null;
    const handle = makeFakeHandle(3);
    const adapter: PdfRenderAdapter = {
      loadDocument(data) {
        receivedBytes =
          data instanceof Uint8Array
            ? new Uint8Array(data)
            : new Uint8Array(data);
        return Promise.resolve(handle);
      },
    };

    const loaded = await loadPdfDocumentFromSource(
      "kveria-media://vault/media/paper.pdf",
      {
        adapter,
        fetchImpl: ((input: string | URL | Request) => {
          fetchedUrls.push(readFetchInputUrl(input));
          return Promise.resolve(
            new Response(FIXTURE_PDF_BYTES, {
              status: 200,
              headers: { "Content-Type": "application/pdf" },
            }),
          );
        }) as unknown as typeof fetch,
      },
    );

    expect(fetchedUrls).toEqual(["kveria-media://vault/media/paper.pdf"]);
    expect(receivedBytes === null ? null : Array.from(receivedBytes)).toEqual(
      Array.from(FIXTURE_PDF_BYTES),
    );
    expect(loaded).toBe(handle);

    let failure: unknown;
    try {
      await loadPdfDocumentFromSource(
        "kveria-media://vault/media/missing.pdf",
        {
          adapter,
          fetchImpl: (() =>
            Promise.resolve(
              new Response("missing", {
                status: 404,
                statusText: "Not Found",
              }),
            )) as unknown as typeof fetch,
        },
      );
    } catch (error: unknown) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("404");

    // Oversized PDF responses reject both via Content-Length and streamed body limits.
    let oversizedFailure: unknown;
    try {
      await loadPdfDocumentFromSource("kveria-media://vault/media/huge.pdf", {
        adapter,
        maxBytes: 8,
        fetchImpl: (() =>
          Promise.resolve(
            new Response(FIXTURE_PDF_BYTES, {
              status: 200,
              headers: {
                "Content-Type": "application/pdf",
                "Content-Length": String(FIXTURE_PDF_BYTES.byteLength),
              },
            }),
          )) as unknown as typeof fetch,
      });
    } catch (error: unknown) {
      oversizedFailure = error;
    }
    expect(oversizedFailure).toBeInstanceOf(Error);
    expect((oversizedFailure as Error).message).toContain("8-byte read limit");

    let streamedFailure: unknown;
    try {
      await loadPdfDocumentFromSource(
        "kveria-media://vault/media/streamed-huge.pdf",
        {
          adapter,
          maxBytes: 8,
          fetchImpl: (() => {
            const body = new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(FIXTURE_PDF_BYTES.subarray(0, 5));
                controller.enqueue(FIXTURE_PDF_BYTES.subarray(5, 12));
                controller.close();
              },
            });
            return Promise.resolve(
              new Response(body, {
                status: 200,
                headers: { "Content-Type": "application/pdf" },
              }),
            );
          }) as unknown as typeof fetch,
        },
      );
    } catch (error: unknown) {
      streamedFailure = error;
    }
    expect(streamedFailure).toBeInstanceOf(Error);
    expect((streamedFailure as Error).message).toContain("8-byte read limit");
  });

  test("3. readPdfPageCount reads metadata and clampPdfPageCount enforces the reader cap", async () => {
    let destroyed = 0;
    const mockPdfJs: PdfJsModuleLike = {
      getDocument: () => ({
        promise: Promise.resolve({
          numPages: 7,
          getPage: () => {
            throw new Error("getPage should not be called for page count.");
          },
        }),
        destroy: () => {
          destroyed += 1;
          return Promise.resolve();
        },
      }),
    };

    expect(
      await readPdfPageCount(FIXTURE_PDF_BYTES, {
        loadPdfJs: () => Promise.resolve(mockPdfJs),
      }),
    ).toBe(7);
    expect(destroyed).toBe(1);
    expect(clampPdfPageCount(3)).toBe(3);
    expect(clampPdfPageCount(MAX_PDF_PAGE_COUNT + 20)).toBe(MAX_PDF_PAGE_COUNT);
    expect(() => clampPdfPageCount(0)).toThrow(RangeError);
    expect(() => clampPdfPageCount(Number.NaN)).toThrow(RangeError);
  });

  test("4. MultimodalReader renders a canvas for PDF handles and a safe placeholder without one", () => {
    const pages = [
      {
        pageIndex: 0,
        label: "paper.pdf #1",
        mimeType: "application/pdf",
        src: "kveria-media://vault/media/paper.pdf",
      },
    ] as const;

    const withoutHandle = renderToStaticMarkup(
      <MultimodalReader locale="en" pages={pages} pdfDocument={null} />,
    );
    expect(withoutHandle).toContain(
      'data-testid="kveria-reader-pdf-unavailable"',
    );
    expect(withoutHandle).toContain("PDF preview unavailable.");
    expect(withoutHandle).not.toContain("<img");

    const withHandle = renderToStaticMarkup(
      <MultimodalReader
        locale="en"
        pages={pages}
        pdfDocument={makeFakeHandle(1)}
      />,
    );
    expect(withHandle).toContain('data-testid="kveria-reader-pdf-canvas"');
    expect(withHandle).not.toContain("<img");
  });

  test("5. workbench store loads a PDF handle on open, disposes it on document switch, and degrades on failure", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    const requests: string[] = [];
    globalThis.fetch = ((input: string | URL | Request) => {
      requests.push(readFetchInputUrl(input));
      return Promise.resolve(
        new Response(FIXTURE_PDF_BYTES, {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        }),
      );
    }) as unknown as typeof fetch;

    const pdfPages = [
      {
        pageIndex: 0,
        label: "paper.pdf #1",
        mimeType: "application/pdf",
        src: "kveria-media://quickstart-vault/media/paper.pdf",
      },
      {
        pageIndex: 1,
        label: "paper.pdf #2",
        mimeType: "application/pdf",
        src: "kveria-media://quickstart-vault/media/paper.pdf",
      },
      {
        pageIndex: 2,
        label: "paper.pdf #3",
        mimeType: "application/pdf",
        src: "kveria-media://quickstart-vault/media/paper.pdf",
      },
    ];

    (globalThis as { window?: unknown }).window = {
      kveria: {
        readVisualDocument: async (request: { readonly docId?: string }) => {
          if (request.docId === "doc:pdf") {
            return Promise.resolve({
              vaultId: "quickstart-vault",
              docId: "doc:pdf",
              sourceRefId: "media",
              relativePath: "media/paper.pdf",
              filePath: "/virtual/media/paper.pdf",
              title: "paper",
              mediaKind: "pdf",
              annotations: [],
              sidecar: {
                schemaVersion: 1,
                docId: "doc:pdf",
                annotations: [],
              },
              pages: pdfPages,
            });
          }
          return Promise.resolve({
            vaultId: "quickstart-vault",
            docId: "doc:image",
            sourceRefId: "media",
            relativePath: "media/scan.png",
            filePath: "/virtual/media/scan.png",
            title: "scan",
            mediaKind: "image",
            annotations: [],
            sidecar: {
              schemaVersion: 1,
              docId: "doc:image",
              annotations: [],
            },
            pages: [
              {
                pageIndex: 0,
                label: "scan.png",
                mimeType: "image/png",
                src: "kveria-media://quickstart-vault/media/scan.png",
              },
            ],
          });
        },
      },
    };

    expect(
      await store.getState().openReaderVisualDocument({ docId: "doc:pdf" }),
    ).toBe(true);
    expect(store.getState().readerPages).toHaveLength(3);
    expect(requests).toEqual([
      "kveria-media://quickstart-vault/media/paper.pdf",
    ]);
    const handle = store.getState().readerPdfDocument;
    expect(handle).not.toBeNull();
    expect(handle?.pageCount).toBe(3);

    let destroyed = 0;
    const originalDestroy = handle!.destroy.bind(handle!);
    (handle as { destroy: () => Promise<void> }).destroy = async () => {
      destroyed += 1;
      await originalDestroy();
    };
    expect(
      await store.getState().openReaderVisualDocument({ docId: "doc:image" }),
    ).toBe(true);
    expect(destroyed).toBe(1);
    expect(store.getState().readerPdfDocument).toBeNull();
    expect(store.getState().readerPages).toHaveLength(1);

    globalThis.fetch = (() =>
      Promise.resolve(
        new Response("missing", {
          status: 404,
          statusText: "Not Found",
        }),
      )) as unknown as typeof fetch;
    expect(
      await store.getState().openReaderVisualDocument({ docId: "doc:pdf" }),
    ).toBe(true);
    expect(store.getState().readerPdfDocument).toBeNull();
    expect(store.getState().readerPages).toHaveLength(3);
    expect(store.getState().readerErrorMessage).toBe(
      "Unable to render this PDF document.",
    );
  });
});
