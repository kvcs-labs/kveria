import {
  useId,
  useState,
  type DragEvent,
  type FormEvent,
  type MouseEvent,
} from "react";
import type { LocaleId } from "@kveria/core";
import { getWorkbenchTranslations } from "./i18n.ts";
import {
  IconChevronDown,
  IconChevronRight,
  IconFileText,
  IconFolder,
  IconFolderOpen,
  IconImage,
  IconPlus,
} from "./Icons.tsx";
import {
  getKveriaBridge,
  type DroppedFileEntry,
  type ExplorerNodeKind,
  type ExplorerSourceStatus,
  type VaultExplorerNode,
} from "./types.ts";

const MEDIA_EXTENSIONS: ReadonlySet<string> = new Set([
  "cbz",
  "cbr",
  "pdf",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "svg",
  "gif",
  "avif",
]);

const MAX_BROWSER_READ_BYTES = 2 * 1024 * 1024;

/** MIME type carrying internal Kveria panel/explorer drag-to-dock descriptors. */
export const KVERIA_PANEL_DRAG_MIME = "application/x-kveria-panel-tab";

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
  return MEDIA_EXTENSIONS.has(ext) ? "media" : "note";
}

/**
 * Filters a hierarchical `VaultExplorerNode` tree by case-insensitive substring
 * match against node names or paths, preserving matching ancestor folders.
 *
 * @param nodes Tree nodes to filter.
 * @param query Search query string.
 * @returns Filtered tree retaining ancestor containers of matching nodes.
 */
export function filterExplorerTree(
  nodes: readonly VaultExplorerNode[],
  query: string,
): readonly VaultExplorerNode[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return nodes;
  }
  const results: VaultExplorerNode[] = [];
  for (const node of nodes) {
    const selfMatches =
      node.name.toLowerCase().includes(needle) ||
      node.path.toLowerCase().includes(needle);
    const filteredChildren =
      node.children !== undefined
        ? filterExplorerTree(node.children, query)
        : [];
    if (selfMatches || filteredChildren.length > 0) {
      results.push({
        ...node,
        expanded: filteredChildren.length > 0 ? true : node.expanded,
        ...(node.children !== undefined
          ? {
              children:
                selfMatches && filteredChildren.length === 0
                  ? node.children
                  : filteredChildren,
            }
          : {}),
      });
    }
  }
  return results;
}

/** Props accepted by `VaultExplorer`. */
export interface VaultExplorerProps {
  readonly locale: LocaleId;
  readonly vaultName: string;
  readonly nodes: readonly VaultExplorerNode[];
  readonly searchQuery: string;
  readonly activeNodeId: string | null;
  readonly onSearchChange: (query: string) => void;
  readonly onToggleFolder: (folderId: string) => void;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onLocateMissingSource: (sourceNodeId: string) => void;
  readonly onIngestFiles: (files: readonly DroppedFileEntry[]) => void;
  readonly onCreateNote?: (fileName: string) => Promise<boolean> | void;
  readonly onCreateFolder?: (folderName: string) => Promise<boolean> | void;
  readonly onOpenVault?: () => Promise<boolean> | void;
}

function getStatusBadgeLabel(
  status: ExplorerSourceStatus,
  locale: LocaleId,
): string {
  const t = getWorkbenchTranslations(locale);
  switch (status) {
    case "synced":
      return t.statusSynced;
    case "relocated":
      return t.statusRelocated;
    case "missing":
      return t.statusMissing;
    case "stale":
      return t.statusStale;
  }
}

/**
 * Accessible multi-source Vault Explorer tree supporting `+ New Note`, `+ New Folder`,
 * `Open Vault`, search filtering, collapsible folders, status badges
 * (`Synced`, `Relocated`, `Missing`, `Stale`), HTML5 drag-and-drop, native Electron
 * OS picker, and browser `File.text()` ingestion.
 *
 * @param props Explorer state and interaction callbacks.
 * @returns Accessible sidebar explorer panel.
 */
export function VaultExplorer({
  locale,
  vaultName,
  nodes,
  searchQuery,
  activeNodeId,
  onSearchChange,
  onToggleFolder,
  onSelectNode,
  onLocateMissingSource,
  onIngestFiles,
  onCreateNote,
  onCreateFolder,
  onOpenVault,
}: VaultExplorerProps) {
  const t = getWorkbenchTranslations(locale);
  const searchInputId = useId();
  const manualPathInputId = useId();
  const filePickerInputId = useId();
  const newNoteInputId = useId();
  const newFolderInputId = useId();

  const [dragActive, setDragActive] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualPath, setManualPath] = useState("");
  const [createMode, setCreateMode] = useState<"none" | "note" | "folder">(
    "none",
  );
  const [createName, setCreateName] = useState("");

  const visibleNodes = filterExplorerTree(nodes, searchQuery);

  const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (event.dataTransfer?.types?.includes(KVERIA_PANEL_DRAG_MIME)) {
      return;
    }
    event.preventDefault();
    if (!dragActive) {
      setDragActive(true);
    }
  };

  const handleDragEnter = (event: DragEvent<HTMLDivElement>): void => {
    if (event.dataTransfer?.types?.includes(KVERIA_PANEL_DRAG_MIME)) {
      return;
    }
    event.preventDefault();
    setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragActive(false);
    const droppedFiles = event.dataTransfer?.files;
    if (droppedFiles === undefined || droppedFiles.length === 0) {
      return;
    }
    void (async () => {
      const entries: DroppedFileEntry[] = [];
      for (let i = 0; i < droppedFiles.length; i += 1) {
        const file = droppedFiles[i];
        if (file !== undefined && file.name.trim().length > 0) {
          const isDirectory = !file.name.includes(".") && file.size === 0;
          let textContent: string | undefined;
          if (
            !isDirectory &&
            inferExplorerKindFromName(file.name) === "note" &&
            file.size <= MAX_BROWSER_READ_BYTES &&
            typeof file.text === "function"
          ) {
            try {
              textContent = await file.text();
            } catch {
              textContent = undefined;
            }
          }
          entries.push({
            name: file.name.trim(),
            isDirectory,
            ...(textContent !== undefined ? { textContent } : {}),
          });
        }
      }
      if (entries.length > 0) {
        onIngestFiles(entries);
      }
    })();
  };

  const handleManualSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = manualPath.trim();
    if (trimmed.length === 0) {
      return;
    }
    const basename = trimmed.split(/[\\/]/).filter(Boolean).pop() ?? trimmed;
    const isDir = trimmed.endsWith("/") || !basename.includes(".");
    onIngestFiles([
      {
        name: basename,
        path: trimmed,
        isDirectory: isDir,
      },
    ]);
    setManualPath("");
    setManualOpen(false);
  };

  const handleCreateSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = createName.trim();
    if (trimmed.length === 0) {
      return;
    }
    if (createMode === "note") {
      void onCreateNote?.(trimmed);
    } else if (createMode === "folder") {
      void onCreateFolder?.(trimmed);
    }
    setCreateName("");
    setCreateMode("none");
  };

  const handleAddFolderOrFileClick = async (): Promise<void> => {
    const bridge = getKveriaBridge();
    if (bridge?.openDialogPath !== undefined) {
      try {
        const res = await bridge.openDialogPath({ mode: "open-folder" });
        if (!res.canceled && res.filePaths.length > 0) {
          const entries: DroppedFileEntry[] = res.filePaths.map((fp) => ({
            name: fp.split(/[\\/]/).filter(Boolean).pop() ?? fp,
            path: fp,
            isDirectory: true,
          }));
          onIngestFiles(entries);
          return;
        }
      } catch {
        // Fall back cleanly to manual path entry form.
      }
    }
    setManualOpen((prev) => !prev);
  };

  const handlePickerLabelClick = (
    event: MouseEvent<HTMLLabelElement>,
  ): void => {
    const bridge = getKveriaBridge();
    if (bridge?.openDialogPath === undefined) {
      return;
    }
    event.preventDefault();
    void (async () => {
      try {
        const res = await bridge.openDialogPath!({
          mode: "open-files",
          allowMultiple: true,
        });
        if (res.canceled || res.filePaths.length === 0) {
          return;
        }
        const entries: DroppedFileEntry[] = res.filePaths.map((fp) => ({
          name: fp.split(/[\\/]/).filter(Boolean).pop() ?? fp,
          path: fp,
          isDirectory: false,
        }));
        onIngestFiles(entries);
      } catch {
        // Ignore picker cancellation/unavailable.
      }
    })();
  };

  const renderNode = (node: VaultExplorerNode, depth: number) => {
    const isFolder = node.kind === "folder";
    const isExpanded = Boolean(node.expanded);
    const isSelected = activeNodeId === node.id;
    const statusLabel = getStatusBadgeLabel(node.status, locale);
    const indentPx = depth * 12;

    return (
      <li key={node.id} className="space-y-1">
        <div
          className="flex flex-wrap items-center justify-between gap-1 rounded-lg px-1.5 py-1 transition-colors"
          style={{
            paddingLeft: `${indentPx + 6}px`,
            backgroundColor: isSelected
              ? "var(--md-primary-container)"
              : "transparent",
            color: isSelected
              ? "var(--md-on-primary-container)"
              : "var(--text-primary)",
          }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {isFolder ? (
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-label={`${isExpanded ? t.explorerCollapseFolder : t.explorerExpandFolder}: ${node.name}`}
                onClick={() => onToggleFolder(node.id)}
                className="kveria-btn min-h-6 min-w-6 px-1 text-xs font-semibold"
              >
                {isExpanded ? (
                  <IconChevronDown size={13} />
                ) : (
                  <IconChevronRight size={13} />
                )}
              </button>
            ) : (
              <span
                aria-hidden="true"
                className="inline-flex min-w-4 items-center justify-center"
                style={{ color: "var(--text-muted)" }}
              >
                {node.kind === "media" ? (
                  <IconImage size={14} />
                ) : (
                  <IconFileText size={14} />
                )}
              </span>
            )}
            <button
              type="button"
              draggable={!isFolder}
              data-explorer-node-id={node.id}
              aria-current={isSelected ? "true" : undefined}
              onDragStart={(event) => {
                if (isFolder) {
                  return;
                }
                const dragPayload = JSON.stringify({
                  source: "explorer",
                  nodeId: node.id,
                  kind: node.kind === "media" ? "reader" : "notes",
                  title: node.name,
                  notePath: node.path,
                });
                event.dataTransfer.effectAllowed = "copyMove";
                event.dataTransfer.setData(KVERIA_PANEL_DRAG_MIME, dragPayload);
                event.dataTransfer.setData("text/plain", dragPayload);
              }}
              onClick={() =>
                isFolder ? onToggleFolder(node.id) : onSelectNode(node.id)
              }
              className="inline-flex min-h-6 min-w-6 flex-1 items-center gap-1.5 truncate text-left text-xs font-medium"
              title={node.path}
            >
              {isFolder && (
                <span aria-hidden="true" className="inline-flex shrink-0">
                  {isExpanded ? (
                    <IconFolderOpen size={14} />
                  ) : (
                    <IconFolder size={14} />
                  )}
                </span>
              )}
              <span className="truncate">{node.name}</span>
            </button>
          </div>
          <span
            data-status={node.status}
            className="kveria-status-badge rounded border px-1.5 py-0.5 text-[10px] font-semibold"
          >
            {statusLabel}
          </span>
        </div>

        {node.status === "missing" && (
          <div style={{ paddingLeft: `${indentPx + 12}px` }}>
            <button
              type="button"
              aria-label={`${t.locateMovedFolder}: ${node.name}`}
              onClick={() => onLocateMissingSource(node.id)}
              className="kveria-btn min-h-6 min-w-6 px-2 py-0.5 text-[11px] font-medium"
              style={{
                borderColor: "var(--border-k5-highlight)",
              }}
            >
              {t.locateMovedFolder}
            </button>
          </div>
        )}

        {isFolder &&
          isExpanded &&
          node.children !== undefined &&
          node.children.length > 0 && (
            <ul className="space-y-1">
              {node.children.map((child) => renderNode(child, depth + 1))}
            </ul>
          )}
      </li>
    );
  };

  return (
    <section
      aria-label={t.explorerSectionLabel}
      data-testid="kveria-vault-explorer"
      className="space-y-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="truncate font-semibold">{vaultName}</div>
        {onOpenVault !== undefined && (
          <button
            type="button"
            data-testid="kveria-explorer-open-vault"
            onClick={() => void onOpenVault()}
            className="kveria-btn px-2 py-0.5 text-[11px] font-medium"
          >
            {t.explorerOpenVaultButton}
          </button>
        )}
      </div>

      {(onCreateNote !== undefined || onCreateFolder !== undefined) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {onCreateNote !== undefined && (
            <button
              type="button"
              data-testid="kveria-explorer-new-note"
              aria-expanded={createMode === "note"}
              onClick={() => {
                setCreateMode((prev) => (prev === "note" ? "none" : "note"));
                setCreateName("");
              }}
              className="kveria-btn kveria-btn-tonal px-2.5 py-1 text-[11px] font-semibold"
            >
              <IconPlus size={12} />
              <span>{t.explorerNewNoteButton}</span>
            </button>
          )}
          {onCreateFolder !== undefined && (
            <button
              type="button"
              data-testid="kveria-explorer-new-folder"
              aria-expanded={createMode === "folder"}
              onClick={() => {
                setCreateMode((prev) =>
                  prev === "folder" ? "none" : "folder",
                );
                setCreateName("");
              }}
              className="kveria-btn px-2.5 py-1 text-[11px] font-medium"
            >
              {t.explorerNewFolderButton}
            </button>
          )}
        </div>
      )}

      {createMode !== "none" && (
        <form
          onSubmit={handleCreateSubmit}
          data-testid="kveria-explorer-create-form"
          className="space-y-1.5 rounded-lg border p-2"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <label
            htmlFor={createMode === "note" ? newNoteInputId : newFolderInputId}
            className="block text-[11px] font-medium"
          >
            {createMode === "note"
              ? t.explorerNewNoteLabel
              : t.explorerNewFolderLabel}
          </label>
          <input
            id={createMode === "note" ? newNoteInputId : newFolderInputId}
            type="text"
            value={createName}
            onChange={(event) => setCreateName(event.target.value)}
            placeholder={
              createMode === "note"
                ? t.explorerNewNotePlaceholder
                : t.explorerNewFolderPlaceholder
            }
            className="min-h-7 w-full rounded border px-2 py-1 text-xs"
            style={{
              backgroundColor: "var(--surface-canvas)",
              borderColor: "var(--border-subtle)",
            }}
          />
          <div className="flex gap-1.5">
            <button
              type="submit"
              className="kveria-btn kveria-btn-primary px-2.5 py-1 text-[11px] font-semibold"
            >
              {t.explorerCreateSubmit}
            </button>
            <button
              type="button"
              onClick={() => setCreateMode("none")}
              className="kveria-btn px-2 py-1 text-[11px]"
            >
              {t.explorerManualCancel}
            </button>
          </div>
        </form>
      )}

      <div>
        <label
          htmlFor={searchInputId}
          className="mb-1 block text-[11px] font-medium"
          style={{ color: "var(--text-muted)" }}
        >
          {t.explorerSearchLabel}
        </label>
        <input
          id={searchInputId}
          type="search"
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={t.explorerSearchPlaceholder}
          className="min-h-7 w-full rounded-lg border px-2.5 py-1 text-xs"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        />
      </div>

      <div
        data-testid="kveria-explorer-dropzone"
        data-drag-active={dragActive ? "true" : "false"}
        aria-label={t.explorerDropzoneLabel}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="space-y-2 rounded-xl border border-dashed p-2.5"
        style={{
          borderColor: dragActive
            ? "var(--accent-primary)"
            : "var(--border-subtle)",
          backgroundColor: dragActive
            ? "var(--surface-k5-highlight)"
            : "var(--surface-elevated)",
        }}
      >
        <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
          {t.explorerDropzoneHint}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-expanded={manualOpen}
            onClick={() => {
              void handleAddFolderOrFileClick();
            }}
            className="kveria-btn min-h-6 min-w-6 px-2.5 py-1 text-[11px] font-semibold"
          >
            {t.explorerAddButton}
          </button>
          <span className="kveria-file-picker-wrap inline-flex">
            <label
              htmlFor={filePickerInputId}
              onClick={handlePickerLabelClick}
              className="kveria-btn min-h-6 min-w-6 cursor-pointer px-2.5 py-1 text-[11px]"
            >
              {t.explorerFilePickerLabel}
            </label>
            <input
              id={filePickerInputId}
              type="file"
              multiple
              className="sr-only"
              onChange={(event) => {
                const fileList = event.target.files;
                if (fileList === null || fileList.length === 0) {
                  return;
                }
                const pickedFiles = Array.from(fileList);
                event.target.value = "";
                void (async () => {
                  const entries: DroppedFileEntry[] = [];
                  for (const file of pickedFiles) {
                    let textContent: string | undefined;
                    if (
                      inferExplorerKindFromName(file.name) === "note" &&
                      file.size <= MAX_BROWSER_READ_BYTES &&
                      typeof file.text === "function"
                    ) {
                      try {
                        textContent = await file.text();
                      } catch {
                        textContent = undefined;
                      }
                    }
                    entries.push({
                      name: file.name,
                      isDirectory: false,
                      ...(textContent !== undefined ? { textContent } : {}),
                    });
                  }
                  if (entries.length > 0) {
                    onIngestFiles(entries);
                  }
                })();
              }}
            />
          </span>
        </div>

        {manualOpen && (
          <form onSubmit={handleManualSubmit} className="space-y-1.5 pt-1">
            <label
              htmlFor={manualPathInputId}
              className="block text-[11px] font-medium"
            >
              {t.explorerManualPathLabel}
            </label>
            <input
              id={manualPathInputId}
              type="text"
              value={manualPath}
              onChange={(event) => setManualPath(event.target.value)}
              placeholder={t.explorerManualPathPlaceholder}
              className="min-h-7 w-full rounded border px-2 py-1 text-xs"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
              }}
            />
            <div className="flex gap-1.5">
              <button
                type="submit"
                className="kveria-btn kveria-btn-primary min-h-6 min-w-6 px-2.5 py-1 text-[11px] font-semibold"
              >
                {t.explorerManualSubmit}
              </button>
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="kveria-btn min-h-6 min-w-6 px-2 py-1 text-[11px]"
              >
                {t.explorerManualCancel}
              </button>
            </div>
          </form>
        )}
      </div>

      {visibleNodes.length === 0 ? (
        <p className="text-xs" style={{ color: "var(--text-muted)" }}>
          {t.explorerNoMatches}
        </p>
      ) : (
        <ul className="space-y-1">
          {visibleNodes.map((node) => renderNode(node, 0))}
        </ul>
      )}
    </section>
  );
}
