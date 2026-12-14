import type { EditorView } from "@codemirror/view";
import {
  MAX_ATTACHMENT_BINARY_BYTES,
  resolveSafeAttachmentType,
  type SafeAttachmentMimeType,
} from "@kveria/core";

/** Default byte threshold above which pasted raster bitmaps are compressed to WebP (512 KiB). */
export const DEFAULT_IMAGE_COMPRESSION_THRESHOLD_BYTES = 512 * 1024;

/** Default lossy WebP encoding quality for oversized clipboard bitmaps. */
export const DEFAULT_WEBP_COMPRESSION_QUALITY = 0.85;

/** Normalized attachment payload produced by `@kveria/editor` paste/drop handlers. */
export interface EditorAttachmentInput {
  readonly bytes: Uint8Array;
  readonly mimeType: SafeAttachmentMimeType;
  readonly fileName?: string;
  readonly isClipboardPaste: boolean;
  readonly altText?: string;
  readonly originalByteSize: number;
  readonly compressedToWebp: boolean;
}

/** Saved attachment response returned by host/store back to `@kveria/editor`. */
export interface EditorAttachmentSaveResult {
  readonly markdown: string;
  readonly linkTarget: string;
  readonly previewUrl?: string;
  readonly fileName: string;
  readonly deduplicated?: boolean;
}

/** Callback signature invoked when an image or attachment is pasted or dropped in `MarkdownEditor`. */
export type EditorPasteOrDropAttachmentHandler = (
  attachment: EditorAttachmentInput,
) => Promise<EditorAttachmentSaveResult | null>;

/** Optional image URL resolver mapping relative links (`./assets/...`) to displayable URLs. */
export type EditorImageUrlResolver = (rawSrc: string) => string | null;

/** Options controlling client-side WebP compression for oversized clipboard bitmaps. */
export interface WebpCompressionOptions {
  readonly bytes: Uint8Array;
  readonly mimeType: SafeAttachmentMimeType;
  readonly fileName?: string;
  readonly enabled: boolean;
  readonly thresholdBytes?: number;
  readonly quality?: number;
  readonly compressor?: (
    bytes: Uint8Array,
    mimeType: SafeAttachmentMimeType,
    quality: number,
  ) => Promise<Uint8Array | null>;
}

/** Outcome of attempting client-side WebP compression. */
export interface WebpCompressionResult {
  readonly bytes: Uint8Array;
  readonly mimeType: SafeAttachmentMimeType;
  readonly fileName?: string;
  readonly compressedToWebp: boolean;
}

const COMPRESSIBLE_BITMAP_MIMES: ReadonlySet<SafeAttachmentMimeType> = new Set([
  "image/png",
  "image/jpeg",
  "image/bmp",
]);

function replaceExtensionWithWebp(fileName: string): string {
  const dotIdx = fileName.lastIndexOf(".");
  if (dotIdx <= 0) {
    return `${fileName}.webp`;
  }
  return `${fileName.slice(0, dotIdx)}.webp`;
}

async function encodeBitmapToWebpViaCanvas(
  bytes: Uint8Array,
  mimeType: SafeAttachmentMimeType,
  quality: number,
): Promise<Uint8Array | null> {
  if (
    typeof document === "undefined" ||
    typeof createImageBitmap !== "function" ||
    typeof Blob === "undefined"
  ) {
    return null;
  }

  let bitmap: ImageBitmap | undefined;
  try {
    const copied = new Uint8Array(bytes.byteLength);
    copied.set(bytes);
    const inputBlob = new Blob([copied.buffer], { type: mimeType });
    bitmap = await createImageBitmap(inputBlob);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, bitmap.width);
    canvas.height = Math.max(1, bitmap.height);
    const ctx = canvas.getContext("2d");
    if (ctx === null || typeof canvas.toBlob !== "function") {
      return null;
    }
    ctx.drawImage(bitmap, 0, 0);
    const webpBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), "image/webp", quality);
    });
    if (webpBlob === null || webpBlob.size === 0) {
      return null;
    }
    const arrayBuffer = await webpBlob.arrayBuffer();
    return new Uint8Array(arrayBuffer);
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

/**
 * Optionally compresses oversized raster bitmaps (`png`, `jpeg`, `bmp`) into
 * `image/webp` using the browser `<canvas>.toBlob('image/webp', quality)` API
 * with zero native C++ dependencies. Falls back to lossless pass-through when
 * disabled, below threshold, non-raster/animated, or running in headless tests.
 *
 * @param options Source bytes, MIME type, enabled flag, threshold, and optional compressor stub.
 * @returns Compressed WebP payload or original pass-through payload.
 */
export async function compressOversizedBitmapToWebp(
  options: WebpCompressionOptions,
): Promise<WebpCompressionResult> {
  const thresholdBytes =
    options.thresholdBytes ?? DEFAULT_IMAGE_COMPRESSION_THRESHOLD_BYTES;
  const quality = options.quality ?? DEFAULT_WEBP_COMPRESSION_QUALITY;

  if (
    !options.enabled ||
    options.bytes.byteLength <= thresholdBytes ||
    !COMPRESSIBLE_BITMAP_MIMES.has(options.mimeType)
  ) {
    return {
      bytes: options.bytes,
      mimeType: options.mimeType,
      ...(options.fileName !== undefined ? { fileName: options.fileName } : {}),
      compressedToWebp: false,
    };
  }

  const compressFn = options.compressor ?? encodeBitmapToWebpViaCanvas;
  const compressed = await compressFn(options.bytes, options.mimeType, quality);
  if (
    compressed === null ||
    compressed.byteLength === 0 ||
    compressed.byteLength >= options.bytes.byteLength
  ) {
    return {
      bytes: options.bytes,
      mimeType: options.mimeType,
      ...(options.fileName !== undefined ? { fileName: options.fileName } : {}),
      compressedToWebp: false,
    };
  }

  const nextFileName =
    options.fileName !== undefined
      ? replaceExtensionWithWebp(options.fileName)
      : undefined;

  return {
    bytes: compressed,
    mimeType: "image/webp",
    ...(nextFileName !== undefined ? { fileName: nextFileName } : {}),
    compressedToWebp: true,
  };
}

/** Minimal File-like surface accepted from browser clipboard/drag events or unit tests. */
export interface EditorTransferFileLike {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Minimal DataTransfer-like surface accepted from browser events or unit tests. */
export interface EditorDataTransferLike {
  readonly files?: ArrayLike<EditorTransferFileLike> | null;
  readonly items?: ArrayLike<{
    readonly kind?: string;
    readonly type?: string;
    getAsFile?: () => EditorTransferFileLike | null;
  }> | null;
}

/**
 * Extracts supported image and media files from a browser `DataTransfer`
 * (`clipboardData` or drag-and-drop `dataTransfer`), ignoring unsupported items.
 *
 * @param dataTransfer Browser `DataTransfer` or test stub.
 * @returns Filtered list of supported attachment files.
 */
export function extractAttachmentFilesFromDataTransfer(
  dataTransfer: EditorDataTransferLike | null | undefined,
): readonly EditorTransferFileLike[] {
  if (dataTransfer === null || dataTransfer === undefined) {
    return [];
  }
  const collected: EditorTransferFileLike[] = [];
  if (dataTransfer.files !== undefined && dataTransfer.files !== null) {
    for (let i = 0; i < dataTransfer.files.length; i += 1) {
      const file = dataTransfer.files[i];
      if (
        file !== undefined &&
        resolveSafeAttachmentType(file.type, file.name) !== null
      ) {
        collected.push(file);
      }
    }
  }
  if (
    collected.length === 0 &&
    dataTransfer.items !== undefined &&
    dataTransfer.items !== null
  ) {
    for (let i = 0; i < dataTransfer.items.length; i += 1) {
      const item = dataTransfer.items[i];
      if (item === undefined || item.kind !== "file") {
        continue;
      }
      const file = item.getAsFile?.();
      if (
        file !== null &&
        file !== undefined &&
        resolveSafeAttachmentType(file.type || item.type, file.name) !== null
      ) {
        collected.push(file);
      }
    }
  }
  return collected;
}

/**
 * Reads a `File` / `EditorTransferFileLike`, verifies safe attachment MIME &
 * byte bounds, and applies optional oversized bitmap WebP compression.
 *
 * @param file Transfer file descriptor.
 * @param options Paste origin, WebP compression toggle, and threshold overrides.
 * @returns Normalized `EditorAttachmentInput` or `null` if invalid/unsupported.
 */
export async function prepareEditorAttachmentInput(
  file: EditorTransferFileLike,
  options: {
    readonly isClipboardPaste: boolean;
    readonly compressOversizedImages?: boolean;
    readonly compressionThresholdBytes?: number;
    readonly compressor?: WebpCompressionOptions["compressor"];
  },
): Promise<EditorAttachmentInput | null> {
  const resolvedType = resolveSafeAttachmentType(file.type, file.name);
  if (resolvedType === null) {
    return null;
  }
  if (file.size <= 0 || file.size > MAX_ATTACHMENT_BINARY_BYTES) {
    return null;
  }
  const buffer = await file.arrayBuffer();
  const rawBytes = new Uint8Array(buffer);
  if (
    rawBytes.byteLength === 0 ||
    rawBytes.byteLength > MAX_ATTACHMENT_BINARY_BYTES
  ) {
    return null;
  }

  const compression = await compressOversizedBitmapToWebp({
    bytes: rawBytes,
    mimeType: resolvedType.mimeType,
    fileName: file.name || undefined,
    enabled: options.compressOversizedImages === true,
    thresholdBytes: options.compressionThresholdBytes,
    compressor: options.compressor,
  });

  return {
    bytes: compression.bytes,
    mimeType: compression.mimeType,
    ...(compression.fileName !== undefined
      ? { fileName: compression.fileName }
      : {}),
    isClipboardPaste: options.isClipboardPaste,
    originalByteSize: rawBytes.byteLength,
    compressedToWebp: compression.compressedToWebp,
  };
}

/**
 * Inserts one or more Markdown attachment embeds (`![alt](...)`) into a
 * CodeMirror `EditorView` at the specified position or active selection.
 *
 * @param view Target CodeMirror `EditorView`.
 * @param markdownLinks Rendered Markdown embed strings.
 * @param targetPos Optional explicit UTF-16 insertion offset (e.g., drop target).
 * @returns Combined inserted text or `""` when empty.
 */
export function insertMarkdownAttachmentsInView(
  view: EditorView,
  markdownLinks: readonly string[],
  targetPos?: number,
): string {
  if (markdownLinks.length === 0) {
    return "";
  }
  const joined = markdownLinks.join("\n");
  const main = view.state.selection.main;
  const from =
    targetPos !== undefined
      ? Math.max(0, Math.min(view.state.doc.length, targetPos))
      : main.from;
  const to = targetPos !== undefined ? from : main.to;
  const nextCaret = from + joined.length;
  view.dispatch({
    changes: { from, to, insert: joined },
    selection: { anchor: nextCaret, head: nextCaret },
  });
  return joined;
}

/**
 * Processes pasted or dropped image/media files from a CodeMirror `paste` or
 * `drop` event, saving them via `onSaveAttachment` and inserting the resulting
 * portable Markdown links into `view`.
 *
 * @param options Editor view, DataTransfer payload, paste flag, and save callback.
 * @returns Summary indicating whether attachment files were handled and inserted.
 */
export async function processEditorAttachmentTransfer(options: {
  readonly view: EditorView;
  readonly dataTransfer: EditorDataTransferLike | null | undefined;
  readonly isClipboardPaste: boolean;
  readonly targetPos?: number;
  readonly compressOversizedImages?: boolean;
  readonly compressionThresholdBytes?: number;
  readonly compressor?: WebpCompressionOptions["compressor"];
  readonly onSaveAttachment: EditorPasteOrDropAttachmentHandler;
}): Promise<{
  readonly handled: boolean;
  readonly insertedLinks: readonly string[];
}> {
  const files = extractAttachmentFilesFromDataTransfer(options.dataTransfer);
  if (files.length === 0) {
    return { handled: false, insertedLinks: [] };
  }

  const insertedLinks: string[] = [];
  for (const file of files) {
    const input = await prepareEditorAttachmentInput(file, {
      isClipboardPaste: options.isClipboardPaste,
      compressOversizedImages: options.compressOversizedImages,
      compressionThresholdBytes: options.compressionThresholdBytes,
      compressor: options.compressor,
    });
    if (input === null) {
      continue;
    }
    const saved = await options.onSaveAttachment(input);
    if (saved !== null && saved.markdown.length > 0) {
      insertedLinks.push(saved.markdown);
    }
  }

  if (insertedLinks.length > 0) {
    insertMarkdownAttachmentsInView(
      options.view,
      insertedLinks,
      options.targetPos,
    );
  }

  return { handled: true, insertedLinks };
}
