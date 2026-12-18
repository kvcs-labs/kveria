import type {
  ActivePluginContributionsUi,
  ActivePluginFileViewerEntryUi,
  PluginViewerAvailabilityHintUi,
} from "@kveria/workbench-state";

/** File extensions handled natively by Kveria's core Markdown/text editor. */
export const CORE_WORKBENCH_TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  ".md",
  ".markdown",
  ".mdx",
  ".txt",
  ".json",
  ".jsonc",
  ".yaml",
  ".yml",
  ".toml",
  ".csv",
  ".tsv",
  ".py",
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".ts",
  ".tsx",
  ".css",
  ".scss",
  ".html",
  ".htm",
  ".xml",
  ".sql",
  ".sh",
  ".bash",
  ".fish",
  ".zsh",
  ".rs",
  ".go",
  ".cpp",
  ".cc",
  ".c",
  ".h",
  ".hpp",
  ".java",
  ".kt",
  ".rb",
  ".lua",
  ".nix",
  ".ini",
  ".conf",
  ".env",
  ".log",
]);

/** File extensions handled natively by Kveria's core multimodal media reader. */
export const CORE_WORKBENCH_MEDIA_EXTENSIONS: ReadonlySet<string> = new Set([
  ".pdf",
  ".epub",
  ".mobi",
  ".azw3",
  ".azw",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".cbz",
  ".cbr",
  ".cbt",
  ".bmp",
  ".ico",
]);

/** Classification outcome for a file opened in a workbench viewer/editor tab. */
export type PluginViewerResolution =
  | {
      readonly mode: "core-note";
    }
  | {
      readonly mode: "plugin-viewer";
      readonly extension: string;
      readonly fileName: string;
      readonly entry: ActivePluginFileViewerEntryUi;
    }
  | {
      readonly mode: "unsupported-fallback";
      readonly extension: string;
      readonly fileName: string;
      readonly hint?: PluginViewerAvailabilityHintUi;
    };

/**
 * Extracts a normalized lowercase dot-prefixed file extension (e.g., `".excalidraw"`)
 * from a file path or filename, returning `""` when absent.
 *
 * Time Complexity: O(L) where L is path length.
 * Space Complexity: O(L).
 *
 * @param filePath File path or basename.
 * @returns Lowercase extension including leading dot, or `""`.
 */
export function extractFileExtensionLower(filePath: string): string {
  const fileName = filePath.trim().split(/[\\/]/).pop() ?? "";
  const dotIdx = fileName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === fileName.length - 1) {
    return "";
  }
  return fileName.slice(dotIdx).toLowerCase();
}

/**
 * Resolves whether an opened workbench file should render in Kveria's core
 * note/text editor, an active plugin `FileViewer / CustomPanel` contribution,
 * or the unsupported-format fallback card.
 *
 * Time Complexity: O(V + H), where V is active viewers and H is inactive hints.
 * Space Complexity: O(1).
 *
 * @param filePath Opened Vault file path, if any.
 * @param contributions Active plugin contribution catalog.
 * @param viewerHints Installed inactive or source-confined viewer hints.
 * @param sourceRefId Optional SourceRef ID owning `filePath` for confinement checks.
 * @returns Deterministic `PluginViewerResolution` descriptor.
 */
export function resolvePluginViewerTarget(
  filePath: string | null | undefined,
  contributions: ActivePluginContributionsUi,
  viewerHints: readonly PluginViewerAvailabilityHintUi[],
  sourceRefId?: string,
): PluginViewerResolution {
  if (typeof filePath !== "string" || filePath.trim().length === 0) {
    return { mode: "core-note" };
  }

  const fileName = filePath.trim().split(/[\\/]/).pop() ?? filePath;
  const extension = extractFileExtensionLower(fileName);
  if (extension.length === 0) {
    return { mode: "core-note" };
  }

  const matchingActiveViewers = contributions.fileViewers.filter((entry) =>
    entry.viewer.extensions.some((ext) => ext.toLowerCase() === extension),
  );
  const allowedViewer = matchingActiveViewers.find(
    (entry) =>
      entry.allowedSourceRefIds === undefined ||
      sourceRefId === undefined ||
      entry.allowedSourceRefIds.includes(sourceRefId),
  );
  if (allowedViewer !== undefined) {
    return {
      mode: "plugin-viewer",
      extension,
      fileName,
      entry: allowedViewer,
    };
  }

  if (
    CORE_WORKBENCH_TEXT_EXTENSIONS.has(extension) ||
    CORE_WORKBENCH_MEDIA_EXTENSIONS.has(extension)
  ) {
    return { mode: "core-note" };
  }

  const confinedActive = matchingActiveViewers[0];
  const hint: PluginViewerAvailabilityHintUi | undefined =
    confinedActive !== undefined
      ? {
          pluginId: confinedActive.pluginId,
          pluginName: confinedActive.pluginName,
          viewerId: confinedActive.viewer.id,
          viewerLabel: confinedActive.viewer.label,
          extensions: confinedActive.viewer.extensions,
          state: "active",
          reason: "source-confined",
        }
      : viewerHints.find((item) =>
          item.extensions.some((ext) => ext.toLowerCase() === extension),
        );

  return {
    mode: "unsupported-fallback",
    extension,
    fileName,
    ...(hint !== undefined ? { hint } : {}),
  };
}
