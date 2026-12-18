import type { ExplorerNodeKind } from "../types.ts";

/** File extensions rendered by the multimodal/visual reader instead of the notes editor. */
export const MEDIA_EXTENSIONS: ReadonlySet<string> = new Set([
  "cbz",
  "cbr",
  "pdf",
  "epub",
  "mobi",
  "azw3",
  "azw",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "svg",
  "gif",
  "avif",
]);

/**
 * Infers whether a file name represents visual reader media or a text/Markdown note
 * using pure string extension inspection (zero `node:path` imports).
 *
 * @param fileName File or path string.
 * @returns `"media"` for image/CBZ/PDF extensions; `"note"` otherwise.
 */
export function inferExplorerKindFromName(
  fileName: string,
): Exclude<ExplorerNodeKind, "folder"> {
  const cleanName = fileName.trim().split(/[\\/]/).pop() ?? "";
  const dotIdx = cleanName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === cleanName.length - 1) {
    return "note";
  }
  const ext = cleanName.slice(dotIdx + 1).toLowerCase();
  if (ext === "kvcanvas") {
    return "canvas";
  }
  if (ext === "kvflow") {
    return "workflow";
  }
  return MEDIA_EXTENSIONS.has(ext) ? "media" : "note";
}
