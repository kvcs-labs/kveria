import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import {
  isSafeRasterImageDataUrl,
  isValidHexColor,
  type AccentSeedId,
  type ExplorerViewMode,
  type LocaleId,
  type SourceRefAccessMode,
  type VaultFileGroup,
  type VaultItemCustomization,
  type VaultNewFilePlacement,
} from "@kveria/core";
import { ACCENT_SEED_LIST, EmojiAvatarPicker } from "./EmojiAvatarPicker.tsx";
import { getWorkbenchTranslations } from "./i18n.ts";
import {
  IconBoxes,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconEdit,
  IconFileText,
  IconFolder,
  IconFolderOpen,
  IconImage,
  IconListTree,
  IconPlus,
  IconSparkles,
  IconTag,
  IconTrash,
  IconUpload,
} from "./Icons.tsx";
import {
  getKveriaBridge,
  type CreateVaultFolderOptions,
  type CreateVaultNoteOptions,
  type CreationWarningBanner,
  type DroppedFileEntry,
  type EvidenceCard,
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
const EXPLORER_VIEW_MODES: readonly ExplorerViewMode[] = [
  "tree",
  "clusters",
] as const;

/** MIME type carrying internal Kveria panel/explorer drag-to-dock descriptors. */
export const KVERIA_PANEL_DRAG_MIME = "application/x-kveria-panel-tab";

type ScopedTransitionHost = HTMLElement & {
  startViewTransition?: (callback: () => void) => {
    readonly ready: Promise<void>;
  };
};

function runScopedViewTransition(
  scopeEl: ScopedTransitionHost | null,
  update: () => void,
): void {
  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (
    reducedMotion ||
    scopeEl === null ||
    typeof HTMLElement === "undefined" ||
    !("startViewTransition" in HTMLElement.prototype) ||
    typeof scopeEl.startViewTransition !== "function"
  ) {
    update();
    return;
  }
  const transition = scopeEl.startViewTransition(() => {
    update();
  });
  transition.ready.catch(() => {});
}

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

function flattenLeafAndFolderNodes(
  nodes: readonly VaultExplorerNode[],
): readonly VaultExplorerNode[] {
  const out: VaultExplorerNode[] = [];
  const walk = (items: readonly VaultExplorerNode[]): void => {
    for (const item of items) {
      out.push(item);
      if (item.children !== undefined && item.children.length > 0) {
        walk(item.children);
      }
    }
  };
  walk(nodes);
  return out;
}

/** Props accepted by `VaultExplorer`. */
export interface VaultExplorerProps {
  readonly locale: LocaleId;
  readonly vaultName: string;
  readonly nodes: readonly VaultExplorerNode[];
  readonly searchQuery: string;
  readonly activeNodeId: string | null;
  readonly viewMode?: ExplorerViewMode;
  readonly itemCustomizations?: Readonly<
    Record<string, VaultItemCustomization>
  >;
  readonly fileGroups?: readonly VaultFileGroup[];
  readonly activeFileGroupId?: string | null;
  readonly newFilePlacement?: VaultNewFilePlacement;
  readonly sourceAccessById?: Readonly<Record<string, SourceRefAccessMode>>;
  readonly creationWarning?: CreationWarningBanner | null;
  readonly lastCreatedItemPath?: string | null;
  readonly evidenceCards?: readonly EvidenceCard[];
  readonly activeNotePath?: string | null;
  readonly activeDocumentText?: string;
  readonly onSearchChange: (query: string) => void;
  readonly onToggleFolder: (folderId: string) => void;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onLocateMissingSource: (sourceNodeId: string) => void;
  readonly onIngestFiles: (files: readonly DroppedFileEntry[]) => void;
  readonly onCreateNote?: (
    fileName: string,
    options?: CreateVaultNoteOptions,
  ) => Promise<boolean> | void;
  readonly onCreateFile?: (
    fileName: string,
    options?: CreateVaultNoteOptions,
  ) => Promise<boolean> | void;
  readonly onCreateFolder?: (
    folderName: string,
    options?: CreateVaultFolderOptions,
  ) => Promise<boolean> | void;
  readonly onRenameItem?: (
    oldPath: string,
    newName: string,
  ) => Promise<boolean> | void;
  readonly onAttachFolder?: (input: {
    readonly rootUri: string;
    readonly access: SourceRefAccessMode;
    readonly label?: string;
  }) => Promise<unknown> | void;
  readonly onChangeNewFilePlacement?: (
    placement: VaultNewFilePlacement,
  ) => void;
  readonly onSelectFileGroup?: (groupId: string | null) => void;
  readonly onDismissCreationWarning?: () => void;
  readonly onOpenVault?: () => Promise<boolean> | void;
  readonly onOpenMapFolders?: () => void;
  readonly onChangeViewMode?: (mode: ExplorerViewMode) => void;
  readonly onUpdateItemCustomization?: (
    itemPath: string,
    next: VaultItemCustomization | null,
  ) => void;
  readonly onCreateFileGroup?: (input: {
    readonly name: string;
    readonly colorToken: AccentSeedId;
    readonly iconEmoji?: string;
  }) => void;
  readonly onToggleFileGroupCollapsed?: (groupId: string) => void;
  readonly onToggleGroupMembership?: (
    groupId: string,
    itemPath: string,
  ) => void;
  readonly onDeleteFileGroup?: (groupId: string) => void;
  readonly onSelectEvidenceCard?: (cardId: string) => void;
  readonly onFindUnusedAttachments?: () => void;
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
    case "offline":
      return t.statusOffline;
  }
}

/**
 * Accessible decluttered Vault Explorer supporting:
 * - **Tree** mode with Notion-style emoji/image icons, accent tags, group assignment,
 *   `+ New Note`, `+ New Folder`, search filtering, and drag-active-only dropzone overlay.
 * - **Clusters** mode aggregating files from separate `SourceRef` directories into
 *   user-defined virtual groups.
 *
 * @param props Explorer state, customization maps, groups, and callbacks.
 * @returns Accessible sidebar explorer panel.
 */
export function VaultExplorer({
  locale,
  vaultName,
  nodes,
  searchQuery,
  activeNodeId,
  viewMode,
  itemCustomizations = {},
  fileGroups = [],
  activeFileGroupId = null,
  newFilePlacement = "active-folder",
  sourceAccessById = {},
  creationWarning = null,
  lastCreatedItemPath = null,
  onSearchChange,
  onToggleFolder,
  onSelectNode,
  onLocateMissingSource,
  onIngestFiles,
  onCreateNote,
  onCreateFile,
  onCreateFolder,
  onRenameItem,
  onAttachFolder,
  onChangeNewFilePlacement,
  onSelectFileGroup,
  onDismissCreationWarning,
  onOpenVault,
  onOpenMapFolders,
  onChangeViewMode,
  onUpdateItemCustomization,
  onCreateFileGroup,
  onToggleFileGroupCollapsed,
  onToggleGroupMembership,
  onDeleteFileGroup,
  onFindUnusedAttachments,
}: VaultExplorerProps) {
  const t = getWorkbenchTranslations(locale);
  const searchInputId = useId();
  const manualPathInputId = useId();
  const filePickerInputId = useId();
  const newNoteInputId = useId();
  const newFileInputId = useId();
  const newFolderInputId = useId();
  const placementSelectId = useId();
  const newGroupNameId = useId();
  const newGroupEmojiId = useId();
  const newGroupColorId = useId();

  const explorerBodyRef = useRef<HTMLDivElement | null>(null);
  const modeTabRefs = useRef<
    Partial<Record<ExplorerViewMode, HTMLButtonElement | null>>
  >({});
  const inlineRenameInputRef = useRef<HTMLInputElement | null>(null);
  const cancelRenameOnBlurRef = useRef(false);
  const pendingInlineRenameRef = useRef(false);

  const [uncontrolledViewMode, setUncontrolledViewMode] =
    useState<ExplorerViewMode>(viewMode === "clusters" ? "clusters" : "tree");
  const resolvedMode = viewMode ?? uncontrolledViewMode;
  const activeViewMode: "tree" | "clusters" =
    resolvedMode === "clusters" ? "clusters" : "tree";

  const [dragActive, setDragActive] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualPath, setManualPath] = useState("");
  const [attachAccess, setAttachAccess] =
    useState<SourceRefAccessMode>("read-write");
  const [createMode, setCreateMode] = useState<
    "none" | "note" | "file" | "folder"
  >("none");
  const [createName, setCreateName] = useState("");
  const [pendingTargetGroupId, setPendingTargetGroupId] = useState<
    string | null
  >(null);

  const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);

  const [customizeNodeId, setCustomizeNodeId] = useState<string | null>(null);
  const [groupsPopoverNodeId, setGroupsPopoverNodeId] = useState<string | null>(
    null,
  );

  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupEmoji, setNewGroupEmoji] = useState("🗂️");
  const [newGroupColor, setNewGroupColor] = useState<AccentSeedId>("indigo");

  const visibleNodes = filterExplorerTree(nodes, searchQuery);
  const flatVisibleNodes = useMemo(
    () => flattenLeafAndFolderNodes(visibleNodes),
    [visibleNodes],
  );
  const flatAllNodes = useMemo(() => flattenLeafAndFolderNodes(nodes), [nodes]);
  const nodeByPath = useMemo(() => {
    const map = new Map<string, VaultExplorerNode>();
    for (const item of flatAllNodes) {
      map.set(item.path, item);
    }
    return map;
  }, [flatAllNodes]);

  const assignedPaths = useMemo(() => {
    const set = new Set<string>();
    for (const group of fileGroups) {
      for (const mp of group.memberPaths) {
        set.add(mp);
      }
    }
    return set;
  }, [fileGroups]);

  const ungroupedNodes = useMemo(
    () =>
      flatVisibleNodes.filter(
        (item) => item.kind !== "folder" && !assignedPaths.has(item.path),
      ),
    [flatVisibleNodes, assignedPaths],
  );

  const effectiveTargetGroupId =
    pendingTargetGroupId ??
    (activeViewMode === "clusters" ? activeFileGroupId : null);
  const effectiveTargetGroup = useMemo(
    () =>
      effectiveTargetGroupId !== null
        ? fileGroups.find((g) => g.id === effectiveTargetGroupId)
        : undefined,
    [effectiveTargetGroupId, fileGroups],
  );

  useEffect(() => {
    if (!pendingInlineRenameRef.current) {
      return;
    }
    const targetNode =
      (lastCreatedItemPath !== null
        ? nodeByPath.get(lastCreatedItemPath)
        : undefined) ??
      (activeNodeId !== null
        ? flatAllNodes.find((item) => item.id === activeNodeId)
        : undefined);
    if (targetNode !== undefined && targetNode.parentId !== null) {
      pendingInlineRenameRef.current = false;
      setRenamingNodeId(targetNode.id);
      setRenameDraft(targetNode.name);
      setRenameError(null);
    }
  }, [lastCreatedItemPath, activeNodeId, nodeByPath, flatAllNodes]);

  useEffect(() => {
    if (renamingNodeId !== null && inlineRenameInputRef.current !== null) {
      inlineRenameInputRef.current.focus();
      inlineRenameInputRef.current.select();
    }
  }, [renamingNodeId]);

  const switchViewMode = (nextMode: ExplorerViewMode): void => {
    if (nextMode === activeViewMode) {
      return;
    }
    runScopedViewTransition(explorerBodyRef.current, () => {
      if (onChangeViewMode !== undefined) {
        onChangeViewMode(nextMode);
      } else {
        setUncontrolledViewMode(nextMode);
      }
    });
  };

  const handleModeTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    let targetIndex = -1;
    if (event.key === "ArrowRight") {
      targetIndex = (index + 1) % EXPLORER_VIEW_MODES.length;
    } else if (event.key === "ArrowLeft") {
      targetIndex =
        (index - 1 + EXPLORER_VIEW_MODES.length) % EXPLORER_VIEW_MODES.length;
    } else if (event.key === "Home") {
      targetIndex = 0;
    } else if (event.key === "End") {
      targetIndex = EXPLORER_VIEW_MODES.length - 1;
    }
    if (targetIndex < 0) {
      return;
    }
    event.preventDefault();
    const targetMode = EXPLORER_VIEW_MODES[targetIndex]!;
    switchViewMode(targetMode);
    modeTabRefs.current[targetMode]?.focus();
  };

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

  const KNOWN_MANUAL_FILE_EXT_RE =
    /\.(md|markdown|txt|json|jsonc|ts|tsx|js|jsx|py|rs|go|cbz|cbr|pdf|png|jpe?g|webp|gif|svg|ya?ml|toml|html|css|mermaid)$/i;

  const handleManualSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = manualPath.trim();
    if (trimmed.length === 0) {
      return;
    }
    const basename = trimmed.split(/[\\/]/).filter(Boolean).pop() ?? trimmed;
    const isDir =
      trimmed.endsWith("/") ||
      trimmed.endsWith("\\") ||
      !basename.includes(".") ||
      (onAttachFolder !== undefined &&
        !KNOWN_MANUAL_FILE_EXT_RE.test(basename));
    if (isDir && onAttachFolder !== undefined) {
      void onAttachFolder({
        rootUri: trimmed,
        access: attachAccess,
        label: basename,
      });
    } else {
      onIngestFiles([
        {
          name: basename,
          path: trimmed,
          isDirectory: isDir,
        },
      ]);
    }
    setManualPath("");
    setManualOpen(false);
  };

  const executeCreateAction = (
    mode: "note" | "file" | "folder",
    rawInput: string,
    openInlineRename: boolean,
  ): void => {
    const trimmed = rawInput.trim();
    const autoRename = openInlineRename || trimmed.length === 0;
    const defaultName =
      mode === "note"
        ? "Untitled.md"
        : mode === "file"
          ? "untitled.txt"
          : "Untitled";
    const resolvedName = trimmed.length > 0 ? trimmed : defaultName;
    if (autoRename) {
      pendingInlineRenameRef.current = true;
    }

    const groupOpt =
      pendingTargetGroupId !== null
        ? { fileGroupId: pendingTargetGroupId }
        : {};

    let createPromise: Promise<boolean | undefined> | boolean | undefined;
    if (mode === "note") {
      createPromise = onCreateNote?.(resolvedName, {
        autoRenameOnCollision: autoRename,
        ...groupOpt,
      }) as Promise<boolean | undefined> | boolean | undefined;
    } else if (mode === "file") {
      const createFileFn = onCreateFile ?? onCreateNote;
      createPromise = createFileFn?.(resolvedName, {
        genericFile: true,
        autoRenameOnCollision: autoRename,
        ...groupOpt,
      }) as Promise<boolean | undefined> | boolean | undefined;
    } else {
      createPromise = onCreateFolder?.(resolvedName, {
        autoRenameOnCollision: autoRename,
      }) as Promise<boolean | undefined> | boolean | undefined;
    }
    if (autoRename) {
      void Promise.resolve(createPromise)
        .then((ok) => {
          if (ok === false) {
            pendingInlineRenameRef.current = false;
          }
        })
        .catch(() => {
          pendingInlineRenameRef.current = false;
        });
    }
    setCreateName("");
    setCreateMode("none");
    setPendingTargetGroupId(null);
  };

  const handleCreateSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (createMode === "none") {
      return;
    }
    const trimmed = createName.trim();
    executeCreateAction(createMode, trimmed, trimmed.length === 0);
  };

  const getSiblingNamesForNode = (targetNode: VaultExplorerNode): string[] => {
    if (targetNode.parentId === null) {
      return nodes
        .filter((item) => item.id !== targetNode.id)
        .map((item) => item.name);
    }
    const parentNode = flatAllNodes.find(
      (item) => item.id === targetNode.parentId,
    );
    return (parentNode?.children ?? [])
      .filter((item) => item.id !== targetNode.id)
      .map((item) => item.name);
  };

  const validateInlineRename = (
    node: VaultExplorerNode,
    candidate: string,
  ): string | null => {
    const trimmed = candidate.trim();
    if (trimmed.length === 0) {
      return t.explorerRenameEmptyError;
    }
    if (
      trimmed === "." ||
      trimmed === ".." ||
      trimmed.includes("/") ||
      trimmed.includes("\\") ||
      trimmed.includes("..") ||
      /[<>:"|?*]/.test(trimmed)
    ) {
      return t.explorerRenameInvalidCharsError;
    }
    if (trimmed === node.name) {
      return null;
    }
    const siblings = getSiblingNamesForNode(node);
    if (siblings.some((sib) => sib.toLowerCase() === trimmed.toLowerCase())) {
      return t.explorerRenameCollisionError;
    }
    return null;
  };

  const startInlineRename = (node: VaultExplorerNode): void => {
    cancelRenameOnBlurRef.current = false;
    setRenamingNodeId(node.id);
    setRenameDraft(node.name);
    setRenameError(null);
  };

  const cancelInlineRename = (): void => {
    cancelRenameOnBlurRef.current = true;
    setRenamingNodeId(null);
    setRenameDraft("");
    setRenameError(null);
  };

  const commitInlineRename = async (
    node: VaultExplorerNode,
    fromBlur = false,
  ): Promise<void> => {
    if (fromBlur && cancelRenameOnBlurRef.current) {
      cancelRenameOnBlurRef.current = false;
      return;
    }
    const trimmed = renameDraft.trim();
    if (trimmed === node.name) {
      setRenamingNodeId(null);
      setRenameError(null);
      return;
    }
    const validationError = validateInlineRename(node, trimmed);
    if (validationError !== null) {
      if (fromBlur) {
        setRenamingNodeId(null);
        setRenameDraft("");
        setRenameError(null);
      } else {
        setRenameError(validationError);
      }
      return;
    }
    setRenamingNodeId(null);
    setRenameError(null);
    if (onRenameItem !== undefined) {
      await onRenameItem(node.path, trimmed);
    }
  };

  const handleCreateGroupSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = newGroupName.trim();
    if (trimmed.length === 0) {
      return;
    }
    onCreateFileGroup?.({
      name: trimmed,
      colorToken: newGroupColor,
      ...(newGroupEmoji.trim().length > 0
        ? { iconEmoji: newGroupEmoji.trim() }
        : {}),
    });
    setNewGroupName("");
    setNewGroupOpen(false);
  };

  const handleBrowseFolderAttach = async (): Promise<void> => {
    const bridge = getKveriaBridge();
    if (bridge?.openDialogPath === undefined) {
      return;
    }
    try {
      const res = await bridge.openDialogPath({ mode: "open-folder" });
      if (!res.canceled && res.filePaths.length > 0) {
        if (onAttachFolder !== undefined) {
          for (const fp of res.filePaths) {
            const label = fp.split(/[\\/]/).filter(Boolean).pop() ?? fp;
            await onAttachFolder({
              rootUri: fp,
              access: attachAccess,
              label,
            });
          }
        } else {
          const entries: DroppedFileEntry[] = res.filePaths.map((fp) => ({
            name: fp.split(/[\\/]/).filter(Boolean).pop() ?? fp,
            path: fp,
            isDirectory: true,
          }));
          onIngestFiles(entries);
        }
        setManualOpen(false);
      }
    } catch {
      // Keep manual attach form open cleanly on dialog cancellation/error.
    }
  };

  const handleAddFolderOrFileClick = (): void => {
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

  const renderItemLeadingIcon = (
    node: VaultExplorerNode,
    isExpanded: boolean,
    customization: VaultItemCustomization | undefined,
  ) => {
    if (
      customization?.iconKind === "image" &&
      customization.iconValue !== undefined &&
      isSafeRasterImageDataUrl(customization.iconValue)
    ) {
      return (
        <img
          src={customization.iconValue}
          alt=""
          className="h-3.5 w-3.5 shrink-0 rounded-sm object-cover"
        />
      );
    }
    if (
      customization?.iconValue !== undefined &&
      customization.iconValue.length > 0
    ) {
      return (
        <span
          aria-hidden="true"
          data-testid={`kveria-item-custom-emoji-${node.id}`}
          className="inline-flex shrink-0 text-xs leading-none"
        >
          {customization.iconValue}
        </span>
      );
    }
    if (node.kind === "folder") {
      return (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {isExpanded ? <IconFolderOpen size={14} /> : <IconFolder size={14} />}
        </span>
      );
    }
    return (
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
    );
  };

  const renderNode = (node: VaultExplorerNode, depth: number) => {
    const isFolder = node.kind === "folder";
    const isExpanded = Boolean(node.expanded);
    const isSelected = activeNodeId === node.id;
    const statusLabel = getStatusBadgeLabel(node.status, locale);
    const indentPx = depth * 12;
    const customization = itemCustomizations[node.path];
    const customTint =
      customization?.colorToken !== undefined &&
      customization.colorToken !== "default"
        ? customization.colorToken
        : undefined;
    const isCustomizing = customizeNodeId === node.id;
    const isGrouping = groupsPopoverNodeId === node.id;
    const isRenaming = renamingNodeId === node.id;
    const effectiveAccess = node.access ?? sourceAccessById[node.sourceRefId];
    const isReadOnlyRoot =
      node.parentId === null && effectiveAccess === "read-only";
    const canRenameNode =
      onRenameItem !== undefined &&
      node.parentId !== null &&
      effectiveAccess !== "read-only";

    return (
      <li key={node.id} className="space-y-1">
        <div
          data-testid={`kveria-explorer-row-${node.id}`}
          data-kveria-tint={customTint}
          className="kveria-explorer-row flex flex-wrap items-center justify-between gap-1 rounded-lg px-1.5 py-1 transition-colors"
          style={{
            paddingLeft: `${indentPx + 6}px`,
            ...(customTint !== undefined && isValidHexColor(customTint)
              ? ({ "--kveria-tint-color": customTint } as CSSProperties)
              : {}),
            backgroundColor: isSelected
              ? "var(--md-primary-container)"
              : undefined,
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
              renderItemLeadingIcon(node, isExpanded, customization)
            )}
            {isRenaming ? (
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-1.5">
                  {isFolder &&
                    renderItemLeadingIcon(node, isExpanded, customization)}
                  <input
                    ref={inlineRenameInputRef}
                    type="text"
                    aria-label={t.explorerRenameInputLabel}
                    data-testid="kveria-explorer-inline-rename-input"
                    value={renameDraft}
                    onChange={(event) => {
                      const nextVal = event.target.value;
                      setRenameDraft(nextVal);
                      setRenameError(validateInlineRename(node, nextVal));
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void commitInlineRename(node, false);
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        cancelInlineRename();
                      }
                    }}
                    onBlur={() => {
                      void commitInlineRename(node, true);
                    }}
                    className="min-h-6 w-full min-w-0 rounded border px-1.5 py-0.5 text-xs"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor:
                        renameError !== null
                          ? "var(--status-danger)"
                          : "var(--accent-primary)",
                      color: "var(--text-primary)",
                    }}
                  />
                </div>
                {renameError !== null && (
                  <p
                    role="alert"
                    data-testid="kveria-explorer-inline-rename-error"
                    className="text-[10px]"
                    style={{ color: "var(--status-danger)" }}
                  >
                    {renameError}
                  </p>
                )}
              </div>
            ) : (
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
                  event.dataTransfer.setData(
                    KVERIA_PANEL_DRAG_MIME,
                    dragPayload,
                  );
                  event.dataTransfer.setData("text/plain", dragPayload);
                }}
                onKeyDown={(event) => {
                  if (event.key === "F2" && canRenameNode) {
                    event.preventDefault();
                    startInlineRename(node);
                  }
                }}
                onClick={() =>
                  isFolder ? onToggleFolder(node.id) : onSelectNode(node.id)
                }
                className="inline-flex min-h-6 min-w-6 flex-1 items-center gap-1.5 truncate text-left text-xs font-medium"
                title={node.path}
              >
                {isFolder &&
                  renderItemLeadingIcon(node, isExpanded, customization)}
                <span className="truncate">{node.name}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1">
            {isReadOnlyRoot && (
              <span
                data-testid={`kveria-explorer-readonly-badge-${node.id}`}
                className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                style={{
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-muted)",
                }}
              >
                {t.explorerReadOnlyBadge}
              </span>
            )}
            {customTint !== undefined && (
              <span
                className="kveria-swatch-dot"
                data-swatch={customTint}
                style={
                  isValidHexColor(customTint)
                    ? { backgroundColor: customTint }
                    : undefined
                }
                aria-hidden="true"
              />
            )}
            <div
              className="kveria-explorer-row-actions flex items-center gap-0.5"
              data-open={isCustomizing || isGrouping ? "true" : "false"}
            >
              {canRenameNode && !isRenaming && (
                <button
                  type="button"
                  data-testid={`kveria-explorer-rename-${node.id}`}
                  aria-label={t.explorerRenameAction}
                  title={`${t.explorerRenameAction}: ${node.name} (F2)`}
                  onClick={() => startInlineRename(node)}
                  className="kveria-btn min-h-6 min-w-6 px-1 py-0.5 text-[10px]"
                >
                  <IconEdit size={11} />
                </button>
              )}
              {onUpdateItemCustomization !== undefined && (
                <button
                  type="button"
                  data-testid={`kveria-explorer-customize-${node.id}`}
                  aria-label={t.explorerCustomizeTitle}
                  aria-expanded={isCustomizing}
                  title={`${t.explorerCustomizeTitle}: ${node.name}`}
                  onClick={() => {
                    setGroupsPopoverNodeId(null);
                    setCustomizeNodeId((prev) =>
                      prev === node.id ? null : node.id,
                    );
                  }}
                  className="kveria-btn min-h-6 min-w-6 px-1 py-0.5 text-[10px]"
                >
                  <IconSparkles size={11} />
                </button>
              )}
              {!isFolder && onToggleGroupMembership !== undefined && (
                <button
                  type="button"
                  data-testid={`kveria-explorer-groups-${node.id}`}
                  aria-label={t.explorerAssignGroupsTitle}
                  aria-expanded={isGrouping}
                  title={`${t.explorerAssignGroupsTitle}: ${node.name}`}
                  onClick={() => {
                    setCustomizeNodeId(null);
                    setGroupsPopoverNodeId((prev) =>
                      prev === node.id ? null : node.id,
                    );
                  }}
                  className="kveria-btn min-h-6 min-w-6 px-1 py-0.5 text-[10px]"
                >
                  <IconTag size={11} />
                </button>
              )}
            </div>
            {node.status !== "synced" && (
              <span
                data-status={node.status}
                className="kveria-status-badge rounded border px-1.5 py-0.5 text-[10px] font-semibold"
              >
                {statusLabel}
              </span>
            )}
          </div>
        </div>

        {isCustomizing && onUpdateItemCustomization !== undefined && (
          <div style={{ paddingLeft: `${indentPx + 10}px` }}>
            <EmojiAvatarPicker
              locale={locale}
              mode="item-icon"
              selectedEmoji={
                customization?.iconKind === "emoji"
                  ? customization.iconValue
                  : undefined
              }
              selectedImageDataUrl={
                customization?.iconKind === "image"
                  ? customization.iconValue
                  : undefined
              }
              accentSeed={customization?.colorToken ?? "default"}
              allowDefaultAccent
              onSelectEmoji={(emoji) =>
                onUpdateItemCustomization(node.path, {
                  ...customization,
                  iconKind: "emoji",
                  iconValue: emoji,
                })
              }
              onSelectImage={(dataUrl) =>
                onUpdateItemCustomization(node.path, {
                  ...customization,
                  iconKind: "image",
                  iconValue: dataUrl,
                })
              }
              onSelectAccent={(colorToken) =>
                onUpdateItemCustomization(node.path, {
                  ...customization,
                  colorToken,
                })
              }
              onReset={() => {
                onUpdateItemCustomization(node.path, null);
                setCustomizeNodeId(null);
              }}
            />
          </div>
        )}

        {isGrouping && onToggleGroupMembership !== undefined && (
          <div
            data-testid={`kveria-explorer-groups-popover-${node.id}`}
            className="space-y-1 rounded-xl border p-2 text-xs"
            style={{
              marginLeft: `${indentPx + 10}px`,
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="text-[11px] font-semibold">
              {t.explorerAssignGroupsTitle}
            </div>
            {fileGroups.length === 0 ? (
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                {t.explorerNoGroupsYet}
              </p>
            ) : (
              <ul className="space-y-1">
                {fileGroups.map((group) => {
                  const isMember = group.memberPaths.includes(node.path);
                  return (
                    <li key={group.id}>
                      <button
                        type="button"
                        data-testid={`kveria-assign-group-${group.id}-${node.id}`}
                        aria-pressed={isMember}
                        onClick={() =>
                          onToggleGroupMembership(group.id, node.path)
                        }
                        className="kveria-btn w-full justify-between px-2 py-1 text-[11px]"
                        style={{
                          backgroundColor: isMember
                            ? "var(--md-primary-container)"
                            : "var(--surface-elevated)",
                          borderColor: isMember
                            ? "var(--accent-primary)"
                            : "var(--border-subtle)",
                        }}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className="kveria-swatch-dot"
                            data-swatch={group.colorToken}
                            aria-hidden="true"
                          />
                          {group.iconEmoji !== undefined && (
                            <span aria-hidden="true">{group.iconEmoji}</span>
                          )}
                          <span>{group.name}</span>
                        </span>
                        {isMember && <IconCheck size={12} />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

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

        {node.status === "offline" && onOpenMapFolders !== undefined && (
          <div style={{ paddingLeft: `${indentPx + 12}px` }}>
            <button
              type="button"
              data-testid={`kveria-explorer-map-source-${node.id}`}
              aria-label={`${t.mapFoldersOpenButton}: ${node.name}`}
              onClick={() => onOpenMapFolders()}
              className="kveria-btn min-h-6 min-w-6 px-2 py-0.5 text-[11px] font-medium"
              style={{
                borderColor: "var(--border-subtle)",
                color: "var(--text-muted)",
              }}
            >
              {t.mapFoldersLocateButton}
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

  const renderClustersMode = () => {
    const queryNeedle = searchQuery.trim().toLowerCase();
    return (
      <div data-testid="kveria-explorer-clusters-panel" className="space-y-2.5">
        {onCreateFileGroup !== undefined && (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-testid="kveria-clusters-new-group"
              aria-expanded={newGroupOpen}
              onClick={() => setNewGroupOpen((prev) => !prev)}
              className="kveria-btn kveria-btn-tonal px-2.5 py-1 text-[11px] font-semibold"
            >
              <IconPlus size={12} />
              <span>{t.clustersNewGroupButton}</span>
            </button>
          </div>
        )}

        {newGroupOpen && onCreateFileGroup !== undefined && (
          <form
            onSubmit={handleCreateGroupSubmit}
            data-testid="kveria-clusters-create-form"
            className="space-y-2 rounded-xl border p-2.5"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div>
              <label
                htmlFor={newGroupNameId}
                className="mb-1 block text-[11px] font-medium"
              >
                {t.clustersGroupNameLabel}
              </label>
              <input
                id={newGroupNameId}
                data-testid="kveria-clusters-name-input"
                type="text"
                value={newGroupName}
                onChange={(event) => setNewGroupName(event.target.value)}
                placeholder={t.clustersGroupNamePlaceholder}
                className="min-h-7 w-full rounded border px-2 py-1 text-xs"
                style={{
                  backgroundColor: "var(--surface-canvas)",
                  borderColor: "var(--border-subtle)",
                }}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor={newGroupEmojiId}
                  className="mb-1 block text-[11px] font-medium"
                >
                  {t.clustersGroupEmojiLabel}
                </label>
                <input
                  id={newGroupEmojiId}
                  data-testid="kveria-clusters-emoji-input"
                  type="text"
                  maxLength={12}
                  value={newGroupEmoji}
                  onChange={(event) => setNewGroupEmoji(event.target.value)}
                  className="min-h-7 w-full rounded border px-2 py-1 text-xs"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                  }}
                />
              </div>
              <div>
                <label
                  htmlFor={newGroupColorId}
                  className="mb-1 block text-[11px] font-medium"
                >
                  {t.clustersGroupColorLabel}
                </label>
                <select
                  id={newGroupColorId}
                  data-testid="kveria-clusters-color-select"
                  value={newGroupColor}
                  onChange={(event) =>
                    setNewGroupColor(event.target.value as AccentSeedId)
                  }
                  className="min-h-7 w-full rounded border px-2 py-1 text-xs"
                  style={{
                    backgroundColor: "var(--surface-canvas)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  {ACCENT_SEED_LIST.map((seed) => (
                    <option key={seed} value={seed}>
                      {seed}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex gap-1.5">
              <button
                type="submit"
                data-testid="kveria-clusters-create-submit"
                className="kveria-btn kveria-btn-primary px-2.5 py-1 text-[11px] font-semibold"
              >
                {t.clustersGroupCreateSubmit}
              </button>
              <button
                type="button"
                onClick={() => setNewGroupOpen(false)}
                className="kveria-btn px-2 py-1 text-[11px]"
              >
                {t.explorerManualCancel}
              </button>
            </div>
          </form>
        )}

        {fileGroups.map((group) => {
          const members = group.memberPaths
            .map((mp) => nodeByPath.get(mp))
            .filter((item): item is VaultExplorerNode => {
              if (item === undefined) {
                return false;
              }
              if (queryNeedle.length === 0) {
                return true;
              }
              return (
                item.name.toLowerCase().includes(queryNeedle) ||
                item.path.toLowerCase().includes(queryNeedle)
              );
            });
          const isCollapsed = Boolean(group.collapsed);
          const isActiveGroup = activeFileGroupId === group.id;

          return (
            <div
              key={group.id}
              data-testid={`kveria-cluster-group-${group.id}`}
              data-active={isActiveGroup ? "true" : "false"}
              data-kveria-tint={group.colorToken}
              className="kveria-explorer-row space-y-1.5 rounded-xl border p-2"
              style={{
                borderColor: isActiveGroup
                  ? "var(--accent-primary)"
                  : "var(--border-subtle)",
              }}
            >
              <div className="flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => {
                    onSelectFileGroup?.(group.id);
                    onToggleFileGroupCollapsed?.(group.id);
                  }}
                  className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-left font-semibold"
                >
                  {isCollapsed ? (
                    <IconChevronRight size={13} />
                  ) : (
                    <IconChevronDown size={13} />
                  )}
                  <span
                    className="kveria-swatch-dot"
                    data-swatch={group.colorToken}
                    aria-hidden="true"
                  />
                  {group.iconEmoji !== undefined && (
                    <span aria-hidden="true">{group.iconEmoji}</span>
                  )}
                  <span className="truncate">{group.name}</span>
                  <span
                    className="rounded-full px-1.5 text-[10px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {members.length}
                  </span>
                </button>
                {(onCreateNote !== undefined || onCreateFile !== undefined) && (
                  <button
                    type="button"
                    data-testid={`kveria-cluster-new-note-${group.id}`}
                    aria-label={`${t.explorerNewNoteButton}: ${group.name}`}
                    onClick={() => {
                      onSelectFileGroup?.(group.id);
                      setPendingTargetGroupId(group.id);
                      setCreateMode("note");
                      setCreateName("");
                    }}
                    className="kveria-btn min-h-6 px-1.5 py-0.5 text-[10px] font-medium"
                  >
                    {t.explorerClusterNewNoteButton}
                  </button>
                )}
                {onDeleteFileGroup !== undefined && (
                  <button
                    type="button"
                    aria-label={`${t.clustersDeleteGroup}: ${group.name}`}
                    onClick={() => onDeleteFileGroup(group.id)}
                    className="kveria-btn min-h-6 min-w-6 px-1 py-0.5 text-[10px]"
                  >
                    <IconTrash size={11} />
                  </button>
                )}
              </div>

              {!isCollapsed &&
                (members.length === 0 ? (
                  <p
                    className="pl-4 text-[11px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {t.clustersEmptyGroup}
                  </p>
                ) : (
                  <ul className="space-y-1 pl-3">
                    {members.map((member) => (
                      <li
                        key={member.id}
                        className="flex items-center justify-between gap-1"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectNode(member.id)}
                          className="inline-flex min-w-0 flex-1 items-center gap-1.5 truncate text-left text-xs font-medium"
                        >
                          {renderItemLeadingIcon(
                            member,
                            false,
                            itemCustomizations[member.path],
                          )}
                          <span className="truncate">{member.name}</span>
                        </button>
                        {onToggleGroupMembership !== undefined && (
                          <button
                            type="button"
                            aria-label={`${t.clustersUnassignItem}: ${member.name}`}
                            onClick={() =>
                              onToggleGroupMembership(group.id, member.path)
                            }
                            className="kveria-btn min-h-6 px-1.5 py-0.5 text-[10px]"
                          >
                            ×
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                ))}
            </div>
          );
        })}

        <div className="space-y-1.5 pt-1">
          <div
            className="text-[11px] font-semibold"
            style={{ color: "var(--text-muted)" }}
          >
            {t.clustersUngroupedHeading} ({ungroupedNodes.length})
          </div>
          {ungroupedNodes.length === 0 ? (
            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              {t.explorerNoMatches}
            </p>
          ) : (
            <ul className="space-y-1">
              {ungroupedNodes.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-1 rounded-lg border px-2 py-1"
                  style={{
                    borderColor: "var(--border-subtle)",
                    backgroundColor: "var(--surface-elevated)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectNode(item.id)}
                    className="inline-flex min-w-0 flex-1 items-center gap-1.5 truncate text-left text-xs font-medium"
                  >
                    {renderItemLeadingIcon(
                      item,
                      false,
                      itemCustomizations[item.path],
                    )}
                    <span className="truncate">{item.name}</span>
                  </button>
                  {fileGroups.length > 0 &&
                    onToggleGroupMembership !== undefined && (
                      <select
                        aria-label={`${t.clustersAssignToGroupLabel}: ${item.name}`}
                        value=""
                        onChange={(event) => {
                          if (event.target.value.length > 0) {
                            onToggleGroupMembership(
                              event.target.value,
                              item.path,
                            );
                          }
                        }}
                        className="rounded border px-1 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: "var(--surface-canvas)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        <option value="">+ {t.explorerAssignGroups}</option>
                        {fileGroups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.iconEmoji ? `${g.iconEmoji} ` : ""}
                            {g.name}
                          </option>
                        ))}
                      </select>
                    )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  };

  const modeTabs: readonly {
    readonly id: "tree" | "clusters";
    readonly label: string;
    readonly icon: typeof IconListTree;
  }[] = [
    { id: "tree", label: t.explorerModeTree, icon: IconListTree },
    { id: "clusters", label: t.explorerModeClusters, icon: IconBoxes },
  ];

  return (
    <section
      aria-label={t.explorerSectionLabel}
      data-testid="kveria-vault-explorer"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex h-full min-h-0 flex-col gap-2.5 text-xs"
    >
      <div
        role="tablist"
        aria-label={t.explorerModeTabsLabel}
        data-testid="kveria-explorer-mode-tablist"
        className="kveria-segmented-tabs"
      >
        {modeTabs.map((tab, index) => {
          const Icon = tab.icon;
          const selected = activeViewMode === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                modeTabRefs.current[tab.id] = el;
              }}
              role="tab"
              type="button"
              data-testid={`kveria-explorer-mode-${tab.id}`}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => switchViewMode(tab.id)}
              onKeyDown={(event) => handleModeTabKeyDown(event, index)}
              className="inline-flex min-h-6 flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
              style={{
                backgroundColor: selected
                  ? "var(--md-surface-container-lowest)"
                  : "transparent",
                color: selected ? "var(--text-primary)" : "var(--text-muted)",
              }}
            >
              <Icon size={12} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {onCreateNote !== undefined && (
          <button
            type="button"
            data-testid="kveria-explorer-new-note"
            aria-expanded={createMode === "note"}
            onClick={() => {
              setPendingTargetGroupId(
                activeViewMode === "clusters" ? activeFileGroupId : null,
              );
              setCreateMode((prev) => (prev === "note" ? "none" : "note"));
              setCreateName("");
            }}
            className="kveria-btn kveria-btn-tonal px-2 py-1 text-[11px] font-semibold"
          >
            <IconPlus size={12} />
            <span>{t.explorerNewNoteButton}</span>
          </button>
        )}
        {(onCreateFile !== undefined || onCreateNote !== undefined) && (
          <button
            type="button"
            data-testid="kveria-explorer-new-file"
            aria-expanded={createMode === "file"}
            onClick={() => {
              setPendingTargetGroupId(
                activeViewMode === "clusters" ? activeFileGroupId : null,
              );
              setCreateMode((prev) => (prev === "file" ? "none" : "file"));
              setCreateName("");
            }}
            className="kveria-btn px-2 py-1 text-[11px] font-medium"
          >
            {t.explorerNewFileButton}
          </button>
        )}
        {onCreateFolder !== undefined && (
          <button
            type="button"
            data-testid="kveria-explorer-new-folder"
            aria-expanded={createMode === "folder"}
            onClick={() => {
              setPendingTargetGroupId(null);
              setCreateMode((prev) => (prev === "folder" ? "none" : "folder"));
              setCreateName("");
            }}
            className="kveria-btn px-2 py-1 text-[11px] font-medium"
          >
            {t.explorerNewFolderButton}
          </button>
        )}
        <button
          type="button"
          data-testid="kveria-explorer-add-source"
          aria-expanded={manualOpen}
          title={t.explorerAddButton}
          onClick={() => {
            handleAddFolderOrFileClick();
          }}
          className="kveria-btn ml-auto px-2 py-1 text-[11px] font-medium"
        >
          <IconUpload size={11} />
          <span>{t.explorerLinkPathButton}</span>
        </button>
      </div>

      {onChangeNewFilePlacement !== undefined && (
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <label
            htmlFor={placementSelectId}
            className="shrink-0 font-medium"
            style={{ color: "var(--text-muted)" }}
          >
            {t.explorerPlacementLabel}
          </label>
          <select
            id={placementSelectId}
            data-testid="kveria-explorer-placement-select"
            value={newFilePlacement}
            onChange={(event) =>
              onChangeNewFilePlacement(
                event.target.value as VaultNewFilePlacement,
              )
            }
            className="min-h-6 min-w-0 flex-1 rounded border px-1.5 py-0.5 text-[11px]"
            style={{
              backgroundColor: "var(--surface-canvas)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            <option value="active-folder">
              {t.explorerPlacementActiveFolder}
            </option>
            <option value="always-default">
              {t.explorerPlacementAlwaysDefault}
            </option>
          </select>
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
            htmlFor={
              createMode === "note"
                ? newNoteInputId
                : createMode === "file"
                  ? newFileInputId
                  : newFolderInputId
            }
            className="block text-[11px] font-medium"
          >
            {createMode === "note"
              ? t.explorerNewNoteLabel
              : createMode === "file"
                ? t.explorerNewFileLabel
                : t.explorerNewFolderLabel}
          </label>
          {createMode !== "folder" && effectiveTargetGroup !== undefined && (
            <p
              data-testid="kveria-explorer-group-target-hint"
              className="text-[10px] font-medium"
              style={{ color: "var(--accent-primary)" }}
            >
              {t.explorerGroupAutoAttachHint.replace(
                "{group}",
                effectiveTargetGroup.name,
              )}
            </p>
          )}
          <input
            id={
              createMode === "note"
                ? newNoteInputId
                : createMode === "file"
                  ? newFileInputId
                  : newFolderInputId
            }
            type="text"
            value={createName}
            onChange={(event) => setCreateName(event.target.value)}
            placeholder={
              createMode === "note"
                ? t.explorerNewNotePlaceholder
                : createMode === "file"
                  ? t.explorerNewFilePlaceholder
                  : t.explorerNewFolderPlaceholder
            }
            className="min-h-7 w-full rounded border px-2 py-1 text-xs"
            style={{
              backgroundColor: "var(--surface-canvas)",
              borderColor: "var(--border-subtle)",
            }}
          />
          <div className="flex flex-wrap gap-1.5">
            <button
              type="submit"
              className="kveria-btn kveria-btn-primary px-2.5 py-1 text-[11px] font-semibold"
            >
              {t.explorerCreateSubmit}
            </button>
            <button
              type="button"
              data-testid="kveria-explorer-quick-untitled"
              onClick={() => executeCreateAction(createMode, "", true)}
              className="kveria-btn px-2 py-1 text-[11px] font-medium"
            >
              {t.explorerQuickUntitledButton}
            </button>
            <button
              type="button"
              onClick={() => {
                setCreateMode("none");
                setPendingTargetGroupId(null);
              }}
              className="kveria-btn px-2 py-1 text-[11px]"
            >
              {t.explorerManualCancel}
            </button>
          </div>
        </form>
      )}

      {manualOpen && (
        <form
          onSubmit={handleManualSubmit}
          data-testid="kveria-explorer-manual-form"
          className="space-y-2 rounded-lg border p-2"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <fieldset
            data-testid="kveria-attach-access-fieldset"
            className="space-y-1.5 rounded border p-1.5"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <legend className="px-1 text-[10px] font-semibold">
              {t.explorerAttachAccessLegend}
            </legend>
            <label className="flex cursor-pointer items-start gap-1.5 text-[11px]">
              <input
                type="radio"
                name="kveria-attach-access"
                value="read-write"
                data-testid="kveria-attach-access-read-write"
                checked={attachAccess === "read-write"}
                onChange={() => setAttachAccess("read-write")}
              />
              <span>
                <span className="block font-semibold">
                  {t.explorerAttachAccessReadWrite}
                </span>
                <span
                  className="block text-[10px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {t.explorerAttachAccessReadWriteHint}
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-1.5 text-[11px]">
              <input
                type="radio"
                name="kveria-attach-access"
                value="read-only"
                data-testid="kveria-attach-access-read-only"
                checked={attachAccess === "read-only"}
                onChange={() => setAttachAccess("read-only")}
              />
              <span>
                <span className="block font-semibold">
                  {t.explorerAttachAccessReadOnly}
                </span>
                <span
                  className="block text-[10px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {t.explorerAttachAccessReadOnlyHint}
                </span>
              </span>
            </label>
          </fieldset>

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
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="submit"
              className="kveria-btn kveria-btn-primary min-h-6 min-w-6 px-2.5 py-1 text-[11px] font-semibold"
            >
              {t.explorerManualSubmit}
            </button>
            {getKveriaBridge()?.openDialogPath !== undefined && (
              <button
                type="button"
                data-testid="kveria-attach-browse-folder"
                onClick={() => {
                  void handleBrowseFolderAttach();
                }}
                className="kveria-btn min-h-6 px-2 py-1 text-[11px]"
              >
                {t.explorerAttachBrowseFolderButton}
              </button>
            )}
            <span className="kveria-file-picker-wrap inline-flex">
              <label
                htmlFor={filePickerInputId}
                onClick={handlePickerLabelClick}
                className="kveria-btn min-h-6 min-w-6 cursor-pointer px-2 py-1 text-[11px]"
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

      {creationWarning !== null && (
        <div
          role={creationWarning.reason === "glob-hidden" ? "alert" : "status"}
          aria-live="polite"
          data-testid="kveria-creation-warning-banner"
          className="space-y-1 rounded-lg border px-2.5 py-2 text-[11px]"
          style={{
            backgroundColor: "var(--surface-k5-highlight)",
            borderColor: "var(--border-k5-highlight)",
          }}
        >
          <p className="font-medium">
            {creationWarning.reason === "glob-hidden"
              ? t.explorerCreationWarningGlobHidden
                  .replace("{path}", creationWarning.relativePath)
                  .replace("{source}", creationWarning.sourceRefId)
              : t.explorerCreationWarningReadOnlyFallback
                  .replace("{path}", creationWarning.relativePath)
                  .replace("{source}", creationWarning.sourceRefId)}
          </p>
          {creationWarning.detail !== undefined && (
            <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>
              {creationWarning.detail}
            </p>
          )}
          <p
            className="truncate font-mono text-[10px]"
            style={{ color: "var(--text-muted)" }}
            title={creationWarning.filePath}
          >
            {t.explorerCreationWarningLocationLabel}: {creationWarning.filePath}
          </p>
          {onDismissCreationWarning !== undefined && (
            <button
              type="button"
              data-testid="kveria-creation-warning-dismiss"
              onClick={onDismissCreationWarning}
              className="kveria-btn min-h-5 px-2 py-0.5 text-[10px]"
            >
              {t.recoveryDismissBanner}
            </button>
          )}
        </div>
      )}

      <div>
        <label htmlFor={searchInputId} className="sr-only">
          {t.explorerSearchLabel}
        </label>
        <input
          id={searchInputId}
          type="search"
          aria-label={t.explorerSearchLabel}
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

      {dragActive && (
        <div
          data-testid="kveria-explorer-dropzone"
          data-drag-active="true"
          aria-label={t.explorerDropzoneLabel}
          className="space-y-1.5 rounded-xl border-2 border-dashed p-3 text-center"
          style={{
            borderColor: "var(--accent-primary)",
            backgroundColor: "var(--surface-k5-highlight)",
          }}
        >
          <div className="flex justify-center">
            <IconUpload size={18} />
          </div>
          <p className="text-xs font-semibold">{t.explorerDropOverlayTitle}</p>
          <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
            {t.explorerDropzoneHint}
          </p>
        </div>
      )}

      <div
        ref={explorerBodyRef}
        className="kveria-explorer-view-body min-h-0 flex-1 overflow-y-auto"
      >
        {activeViewMode === "tree" && (
          <>
            {visibleNodes.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                {t.explorerNoMatches}
              </p>
            ) : (
              <ul className="space-y-0.5">
                {visibleNodes.map((node) => renderNode(node, 0))}
              </ul>
            )}
          </>
        )}

        {activeViewMode === "clusters" && renderClustersMode()}
      </div>

      <div
        data-testid="kveria-explorer-vault-switcher"
        className="mt-auto flex flex-wrap items-center justify-between gap-1.5 border-t pt-2"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold"
            style={{
              backgroundColor: "var(--md-primary-container)",
              color: "var(--md-on-primary-container)",
            }}
          >
            {vaultName.slice(0, 2).toUpperCase()}
          </span>
          <span className="truncate font-semibold">{vaultName}</span>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          {onOpenMapFolders !== undefined && (
            <button
              type="button"
              data-testid="kveria-explorer-map-folders"
              aria-label={t.mapFoldersOpenButton}
              title={t.mapFoldersOpenButton}
              onClick={() => onOpenMapFolders()}
              className="kveria-btn shrink-0 px-2 py-0.5 text-[11px] font-medium"
            >
              {t.mapFoldersManageButton}
            </button>
          )}
          {onFindUnusedAttachments !== undefined && (
            <button
              type="button"
              data-testid="kveria-explorer-unused-attachments"
              title={t.settingsFindUnusedAttachmentsButton}
              onClick={onFindUnusedAttachments}
              className="kveria-btn shrink-0 px-2 py-0.5 text-[11px] font-medium"
            >
              {t.explorerUnusedAttachmentsButton}
            </button>
          )}
          {onOpenVault !== undefined && (
            <button
              type="button"
              data-testid="kveria-explorer-open-vault"
              aria-label={`${t.explorerVaultSwitcherLabel}: ${t.explorerOpenVaultButton}`}
              onClick={() => void onOpenVault()}
              className="kveria-btn shrink-0 px-2 py-0.5 text-[11px] font-medium"
            >
              {t.explorerOpenVaultButton}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
