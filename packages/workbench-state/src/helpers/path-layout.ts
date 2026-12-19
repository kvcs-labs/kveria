import type { VaultFileGroup, VaultItemCustomization } from "@kveria/core";
import { closeTabOrLeaf, collectLeaves, findLeafById } from "@kveria/panel-wm";
import type {
  LayoutNode,
  PanelTabItem,
  WorkspaceLayoutState,
} from "@kveria/panel-wm";
import type {
  NoteBufferEntry,
  PendingJumpLocation,
  WorkbenchState,
} from "../store-types.ts";
import type { VaultExplorerNode } from "../types.ts";

/**
 * Builds note-name, path remapping, layout pruning, and vault-state helper
 * closures shared by portable workbench state slices.
 *
 * @param deps Cross-module tree helper dependencies.
 * @returns Path, layout, and rename helper collection.
 */
export function createPathLayoutHelpers(deps: {
  readonly findFirstNoteInTree: (
    nodes: readonly VaultExplorerNode[],
  ) => VaultExplorerNode | null;
}) {
  const { findFirstNoteInTree } = deps;
  function normalizeNoteNameInput(
    rawName: string,
    genericFile = false,
  ): string {
    const trimmed = rawName.trim().split(/[\\/]/).pop()?.trim() ?? "";
    if (trimmed.length === 0) {
      return genericFile ? "untitled.txt" : "Untitled.md";
    }
    if (genericFile) {
      return trimmed;
    }
    if (/\.(md|markdown|txt)$/i.test(trimmed)) {
      return trimmed;
    }
    return `${trimmed}.md`;
  }

  function isAbsoluteFilesystemPath(candidate: string): boolean {
    const trimmed = candidate.trim();
    return trimmed.startsWith("/") || /^[A-Za-z]:[\\/]/.test(trimmed);
  }

  function rewriteRenamedPathKey(
    candidate: string,
    oldPath: string,
    newPath: string,
    isDirectory: boolean,
  ): string {
    if (candidate === oldPath) {
      return newPath;
    }
    if (!isDirectory) {
      return candidate;
    }
    if (candidate.startsWith(`${oldPath}/`)) {
      return `${newPath}${candidate.slice(oldPath.length)}`;
    }
    if (candidate.startsWith(`${oldPath}\\`)) {
      return `${newPath}${candidate.slice(oldPath.length).replace(/\\/g, "/")}`;
    }
    return candidate;
  }

  function isPathInsideScope(
    candidate: string,
    targetPath: string,
    isDirectory: boolean,
  ): boolean {
    if (candidate === targetPath) {
      return true;
    }
    if (!isDirectory) {
      return false;
    }
    return (
      candidate.startsWith(`${targetPath}/`) ||
      candidate.startsWith(`${targetPath}\\`)
    );
  }

  function remapTabNotePath(
    tab: PanelTabItem,
    oldPath: string,
    newPath: string,
    isDirectory: boolean,
  ): PanelTabItem {
    if (
      (tab.kind !== "notes" && tab.kind !== "canvas") ||
      tab.notePath === undefined
    ) {
      return tab;
    }
    const mappedPath = rewriteRenamedPathKey(
      tab.notePath,
      oldPath,
      newPath,
      isDirectory,
    );
    if (mappedPath === tab.notePath) {
      return tab;
    }
    const nextTitle = mappedPath.split(/[\\/]/).pop() ?? tab.title;
    const nextKey =
      tab.key === `note:${tab.notePath}`
        ? `note:${mappedPath}`
        : tab.key === `canvas:${tab.notePath}`
          ? `canvas:${mappedPath}`
          : tab.key;
    return {
      ...tab,
      key: nextKey,
      title: nextTitle,
      notePath: mappedPath,
    };
  }

  function remapLayoutNodePaths(
    node: LayoutNode,
    oldPath: string,
    newPath: string,
    isDirectory: boolean,
  ): LayoutNode {
    if (node.type === "split") {
      const nextFirst = remapLayoutNodePaths(
        node.first,
        oldPath,
        newPath,
        isDirectory,
      );
      const nextSecond = remapLayoutNodePaths(
        node.second,
        oldPath,
        newPath,
        isDirectory,
      );
      if (nextFirst === node.first && nextSecond === node.second) {
        return node;
      }
      return {
        ...node,
        first: nextFirst,
        second: nextSecond,
      };
    }

    let changed = false;
    let nextActiveKey = node.activeTabKey;
    const nextTabs = node.tabs.map((tab) => {
      const mapped = remapTabNotePath(tab, oldPath, newPath, isDirectory);
      if (mapped !== tab) {
        changed = true;
        if (node.activeTabKey === tab.key) {
          nextActiveKey = mapped.key;
        }
      }
      return mapped;
    });

    if (!changed) {
      return node;
    }
    return {
      ...node,
      tabs: nextTabs,
      activeTabKey: nextActiveKey,
    };
  }

  function remapWorkspaceLayoutPaths(
    layout: WorkspaceLayoutState,
    oldPath: string,
    newPath: string,
    isDirectory: boolean,
  ): WorkspaceLayoutState {
    const nextRoot = remapLayoutNodePaths(
      layout.root,
      oldPath,
      newPath,
      isDirectory,
    );
    let floatingChanged = false;
    const nextFloating = layout.floatingPanels.map((panel) => {
      const mappedTab = remapTabNotePath(
        panel.tab,
        oldPath,
        newPath,
        isDirectory,
      );
      if (mappedTab !== panel.tab) {
        floatingChanged = true;
        return { ...panel, tab: mappedTab };
      }
      return panel;
    });
    let scratchpadChanged = false;
    let nextActiveScratchKey = layout.activeScratchpadTabKey;
    const nextScratch = layout.scratchpadTabs.map((tab) => {
      const mapped = remapTabNotePath(tab, oldPath, newPath, isDirectory);
      if (mapped !== tab) {
        scratchpadChanged = true;
        if (layout.activeScratchpadTabKey === tab.key) {
          nextActiveScratchKey = mapped.key;
        }
      }
      return mapped;
    });
    if (nextRoot === layout.root && !floatingChanged && !scratchpadChanged) {
      return layout;
    }
    return {
      ...layout,
      root: nextRoot,
      ...(floatingChanged ? { floatingPanels: nextFloating } : {}),
      ...(scratchpadChanged
        ? {
            scratchpadTabs: nextScratch,
            activeScratchpadTabKey: nextActiveScratchKey,
          }
        : {}),
    };
  }

  function pruneLayoutNodeNotePaths(
    node: LayoutNode,
    removedPath: string,
    isDirectory: boolean,
  ): LayoutNode {
    if (node.type === "split") {
      return {
        ...node,
        first: pruneLayoutNodeNotePaths(node.first, removedPath, isDirectory),
        second: pruneLayoutNodeNotePaths(node.second, removedPath, isDirectory),
      };
    }
    const nextTabs = node.tabs.filter(
      (tab) =>
        tab.notePath === undefined ||
        !isPathInsideScope(tab.notePath, removedPath, isDirectory),
    );
    if (nextTabs.length === node.tabs.length) {
      return node;
    }
    if (nextTabs.length === 0) {
      const fallbackTab: PanelTabItem = {
        key: "notes",
        kind: "notes",
        title: "Notes",
        closable: false,
      };
      return {
        ...node,
        tabs: [fallbackTab],
        activeTabKey: fallbackTab.key,
      };
    }
    const activeStillExists = nextTabs.some((t) => t.key === node.activeTabKey);
    return {
      ...node,
      tabs: nextTabs,
      activeTabKey: activeStillExists ? node.activeTabKey : nextTabs[0]!.key,
    };
  }

  function pruneWorkspaceLayoutNotePaths(
    layout: WorkspaceLayoutState,
    removedPath: string,
    isDirectory: boolean,
  ): WorkspaceLayoutState {
    return {
      ...layout,
      root: pruneLayoutNodeNotePaths(layout.root, removedPath, isDirectory),
      scratchpadTabs: layout.scratchpadTabs.filter(
        (tab) =>
          tab.notePath === undefined ||
          !isPathInsideScope(tab.notePath, removedPath, isDirectory),
      ),
      floatingPanels: layout.floatingPanels.filter(
        (fp) =>
          fp.tab.notePath === undefined ||
          !isPathInsideScope(fp.tab.notePath, removedPath, isDirectory),
      ),
    };
  }

  function removeNodeByPathFromTree(
    nodes: readonly VaultExplorerNode[],
    targetPath: string,
  ): readonly VaultExplorerNode[] {
    const out: VaultExplorerNode[] = [];
    for (const node of nodes) {
      if (node.path === targetPath) {
        continue;
      }
      if (node.children !== undefined) {
        out.push({
          ...node,
          children: removeNodeByPathFromTree(node.children, targetPath),
        });
      } else {
        out.push(node);
      }
    }
    return out;
  }

  function removePathsFromVaultState(
    prev: WorkbenchState,
    removedPath: string,
    isDirectory: boolean,
    nextExplorerSources: readonly VaultExplorerNode[],
  ): Partial<WorkbenchState> {
    const nextBuffers: Record<string, NoteBufferEntry> = {};
    for (const [key, buf] of Object.entries(prev.noteBuffersByPath)) {
      if (!isPathInsideScope(key, removedPath, isDirectory)) {
        nextBuffers[key] = buf;
      }
    }
    const nextCustomizations: Record<string, VaultItemCustomization> = {};
    for (const [key, custom] of Object.entries(prev.itemCustomizations)) {
      if (!isPathInsideScope(key, removedPath, isDirectory)) {
        nextCustomizations[key] = custom;
      }
    }
    const nextGroups: readonly VaultFileGroup[] = prev.fileGroups.map(
      (group: VaultFileGroup) => ({
        ...group,
        memberPaths: group.memberPaths.filter(
          (mp: string) => !isPathInsideScope(mp, removedPath, isDirectory),
        ),
      }),
    );
    const nextCanvasDocuments: Record<
      string,
      WorkbenchState["canvasDocumentsByPath"][string]
    > = {};
    for (const [key, entry] of Object.entries(
      prev.canvasDocumentsByPath ?? {},
    )) {
      if (!isPathInsideScope(key, removedPath, isDirectory)) {
        nextCanvasDocuments[key] = entry;
      }
    }
    const nextWorkflowDocuments: Record<
      string,
      WorkbenchState["workflowDocumentsByPath"][string]
    > = {};
    for (const [key, entry] of Object.entries(
      prev.workflowDocumentsByPath ?? {},
    )) {
      if (!isPathInsideScope(key, removedPath, isDirectory)) {
        nextWorkflowDocuments[key] = entry;
      }
    }
    const nextWorkflowHistory: Record<
      string,
      WorkbenchState["workflowHistoryByPath"][string]
    > = {};
    for (const [key, entry] of Object.entries(
      prev.workflowHistoryByPath ?? {},
    )) {
      if (!isPathInsideScope(key, removedPath, isDirectory)) {
        nextWorkflowHistory[key] = entry;
      }
    }
    const nextWorkflowRuns: Record<
      string,
      WorkbenchState["workflowRunsByPath"][string]
    > = {};
    for (const [key, entry] of Object.entries(prev.workflowRunsByPath ?? {})) {
      if (!isPathInsideScope(key, removedPath, isDirectory)) {
        nextWorkflowRuns[key] = entry;
      }
    }
    const nextLayout = pruneWorkspaceLayoutNotePaths(
      prev.workspaceLayout,
      removedPath,
      isDirectory,
    );

    const activeWasRemoved =
      prev.activeNotePath !== null &&
      isPathInsideScope(prev.activeNotePath, removedPath, isDirectory);
    const fallbackNote = activeWasRemoved
      ? findFirstNoteInTree(nextExplorerSources)
      : null;
    const fallbackBuffer =
      fallbackNote !== null ? nextBuffers[fallbackNote.path] : undefined;

    return {
      noteBuffersByPath: nextBuffers,
      canvasDocumentsByPath: nextCanvasDocuments,
      workflowDocumentsByPath: nextWorkflowDocuments,
      workflowHistoryByPath: nextWorkflowHistory,
      workflowRunsByPath: nextWorkflowRuns,
      itemCustomizations: nextCustomizations,
      fileGroups: nextGroups,
      workspaceLayout: nextLayout,
      ...(activeWasRemoved
        ? {
            activeNotePath: fallbackNote?.path ?? null,
            activeExplorerNodeId: fallbackNote?.id ?? null,
            activeDocumentText:
              fallbackBuffer?.text ?? fallbackNote?.documentText ?? "",
            lastSavedDocumentText:
              fallbackBuffer?.lastSavedText ?? fallbackNote?.documentText ?? "",
            noteDirty: fallbackBuffer?.dirty ?? false,
            noteSaveNotice: null,
          }
        : {}),
      ...(prev.profile !== null
        ? {
            profile: {
              ...prev.profile,
              itemCustomizations: nextCustomizations,
              fileGroups: nextGroups,
            },
          }
        : {}),
    };
  }

  function remapRenamedVaultState(
    prev: WorkbenchState,
    oldPath: string,
    newPath: string,
    isDirectory: boolean,
  ): Pick<
    WorkbenchState,
    | "noteBuffersByPath"
    | "canvasDocumentsByPath"
    | "workflowDocumentsByPath"
    | "workflowHistoryByPath"
    | "workflowRunsByPath"
    | "workflowActiveRunIdByPath"
    | "itemCustomizations"
    | "fileGroups"
    | "workspaceLayout"
    | "layoutHistory"
  > & {
    readonly activeNotePath?: string;
    readonly pendingJumpLocation?: PendingJumpLocation;
    readonly profile?: WorkbenchState["profile"];
  } {
    const nextBuffers: Record<
      string,
      WorkbenchState["noteBuffersByPath"][string]
    > = {};
    for (const [key, buf] of Object.entries(prev.noteBuffersByPath)) {
      const mapped = rewriteRenamedPathKey(key, oldPath, newPath, isDirectory);
      nextBuffers[mapped] = buf;
    }
    const nextCustomizations: Record<string, VaultItemCustomization> = {};
    for (const [key, custom] of Object.entries(prev.itemCustomizations)) {
      const mapped = rewriteRenamedPathKey(key, oldPath, newPath, isDirectory);
      nextCustomizations[mapped] = custom;
    }
    const nextGroups: readonly VaultFileGroup[] = prev.fileGroups.map(
      (group: VaultFileGroup) => ({
        ...group,
        memberPaths: group.memberPaths.map((mp: string) =>
          rewriteRenamedPathKey(mp, oldPath, newPath, isDirectory),
        ),
      }),
    );
    const mappedActiveNotePath =
      prev.activeNotePath !== null
        ? rewriteRenamedPathKey(
            prev.activeNotePath,
            oldPath,
            newPath,
            isDirectory,
          )
        : null;
    const nextWorkspaceLayout = remapWorkspaceLayoutPaths(
      prev.workspaceLayout,
      oldPath,
      newPath,
      isDirectory,
    );
    const nextCanvasDocuments: Record<
      string,
      WorkbenchState["canvasDocumentsByPath"][string]
    > = {};
    for (const [key, entry] of Object.entries(
      prev.canvasDocumentsByPath ?? {},
    )) {
      const mapped = rewriteRenamedPathKey(key, oldPath, newPath, isDirectory);
      nextCanvasDocuments[mapped] = entry;
    }
    const nextWorkflowDocuments: Record<
      string,
      WorkbenchState["workflowDocumentsByPath"][string]
    > = {};
    for (const [key, entry] of Object.entries(
      prev.workflowDocumentsByPath ?? {},
    )) {
      const mapped = rewriteRenamedPathKey(key, oldPath, newPath, isDirectory);
      nextWorkflowDocuments[mapped] = entry;
    }
    const nextWorkflowHistory: Record<
      string,
      WorkbenchState["workflowHistoryByPath"][string]
    > = {};
    for (const [key, entry] of Object.entries(
      prev.workflowHistoryByPath ?? {},
    )) {
      const mapped = rewriteRenamedPathKey(key, oldPath, newPath, isDirectory);
      nextWorkflowHistory[mapped] = entry;
    }
    const nextWorkflowRuns: Record<
      string,
      WorkbenchState["workflowRunsByPath"][string]
    > = {};
    for (const [key, entry] of Object.entries(prev.workflowRunsByPath ?? {})) {
      const mapped = rewriteRenamedPathKey(key, oldPath, newPath, isDirectory);
      nextWorkflowRuns[mapped] = entry;
    }
    const nextWorkflowActiveRunIds: Record<string, string | null> = {};
    for (const [key, entry] of Object.entries(
      prev.workflowActiveRunIdByPath ?? {},
    )) {
      const mapped = rewriteRenamedPathKey(key, oldPath, newPath, isDirectory);
      nextWorkflowActiveRunIds[mapped] = entry;
    }
    const mappedJumpPath =
      prev.pendingJumpLocation !== null
        ? rewriteRenamedPathKey(
            prev.pendingJumpLocation.notePath,
            oldPath,
            newPath,
            isDirectory,
          )
        : null;
    return {
      ...(mappedActiveNotePath !== null &&
      mappedActiveNotePath !== prev.activeNotePath
        ? { activeNotePath: mappedActiveNotePath }
        : {}),
      ...(mappedJumpPath !== null &&
      prev.pendingJumpLocation !== null &&
      mappedJumpPath !== prev.pendingJumpLocation.notePath
        ? {
            pendingJumpLocation: {
              ...prev.pendingJumpLocation,
              notePath: mappedJumpPath,
            },
          }
        : {}),
      noteBuffersByPath: nextBuffers,
      canvasDocumentsByPath: nextCanvasDocuments,
      workflowDocumentsByPath: nextWorkflowDocuments,
      workflowHistoryByPath: nextWorkflowHistory,
      workflowRunsByPath: nextWorkflowRuns,
      workflowActiveRunIdByPath: nextWorkflowActiveRunIds,
      itemCustomizations: nextCustomizations,
      fileGroups: nextGroups,
      workspaceLayout: nextWorkspaceLayout,
      layoutHistory:
        nextWorkspaceLayout !== prev.workspaceLayout
          ? { ...prev.layoutHistory, present: nextWorkspaceLayout }
          : prev.layoutHistory,
      ...(prev.profile !== null
        ? {
            profile: {
              ...prev.profile,
              itemCustomizations: nextCustomizations,
              fileGroups: nextGroups,
            },
          }
        : {}),
    };
  }

  function isFileMissingError(error: unknown): boolean {
    if (error !== null && typeof error === "object") {
      const code = (error as { readonly code?: unknown }).code;
      if (code === "FILE_NOT_FOUND" || code === "ENOENT") {
        return true;
      }
      const msg = (error as { readonly message?: unknown }).message;
      if (
        typeof msg === "string" &&
        /not found|enoent|no such file/i.test(msg)
      ) {
        return true;
      }
    }
    return false;
  }

  function buildConflictCopyFileName(notePath: string): string {
    const baseName = notePath.split(/[\\/]/).pop()?.trim() || "note.md";
    const dotIdx = baseName.lastIndexOf(".");
    if (dotIdx > 0) {
      return `${baseName.slice(0, dotIdx)}.conflict${baseName.slice(dotIdx)}`;
    }
    return `${baseName}.conflict`;
  }

  function isStandardNoteExtension(fileName: string): boolean {
    const lower = fileName.toLowerCase();
    return (
      lower.endsWith(".md") ||
      lower.endsWith(".markdown") ||
      lower.endsWith(".txt")
    );
  }

  function findNodeByIdInTree(
    nodes: readonly VaultExplorerNode[],
    nodeId: string,
  ): VaultExplorerNode | null {
    for (const node of nodes) {
      if (node.id === nodeId) {
        return node;
      }
      if (node.children !== undefined) {
        const nested = findNodeByIdInTree(node.children, nodeId);
        if (nested !== null) {
          return nested;
        }
      }
    }
    return null;
  }

  function resolveVaultExternalPath(
    state: WorkbenchState,
    sourceRefId: string,
    rawPathOrRel: string | undefined,
  ): string | null {
    if (rawPathOrRel === undefined) {
      return null;
    }
    const normalizedInput = rawPathOrRel.trim().replace(/\\/g, "/");
    if (normalizedInput.length === 0) {
      return null;
    }
    if (
      Object.hasOwn(state.noteBuffersByPath, normalizedInput) ||
      state.activeNotePath === normalizedInput
    ) {
      return normalizedInput;
    }
    for (const leaf of collectLeaves(state.workspaceLayout.root)) {
      for (const tab of leaf.tabs) {
        if (tab.kind === "notes" && tab.notePath === normalizedInput) {
          return normalizedInput;
        }
      }
    }

    if (
      normalizedInput.startsWith("/") ||
      /^[A-Za-z]:\//.test(normalizedInput) ||
      normalizedInput.startsWith("$KVERIA_VAULT_PATH") ||
      normalizedInput.startsWith("memory://")
    ) {
      return normalizedInput;
    }

    const rel = normalizedInput.replace(/^(\.\/|\/)+/, "");
    if (rel.length === 0) {
      return null;
    }
    const exactNode = findNodeByIdInTree(
      state.explorerSources,
      `node:${sourceRefId}:${rel}`,
    );
    if (exactNode !== null) {
      return exactNode.path;
    }

    const rootNode = state.explorerSources.find(
      (node) => node.sourceRefId === sourceRefId && node.parentId === null,
    );
    if (rootNode !== undefined && !rootNode.path.startsWith("./")) {
      return `${rootNode.path.replace(/[\\/]+$/, "")}/${rel}`;
    }

    const mountResolved = state.vaultMountReport?.sources.find(
      (src) =>
        src.sourceRefId === sourceRefId && src.resolvedPath !== undefined,
    )?.resolvedPath;
    if (mountResolved !== undefined) {
      return `${mountResolved.replace(/[\\/]+$/, "")}/${rel}`;
    }

    const manifestSource = state.activeVault?.sources.find(
      (src) => src.id === sourceRefId,
    );
    if (
      manifestSource !== undefined &&
      (manifestSource.rootUri.startsWith("/") ||
        /^[A-Za-z]:[\\/]/.test(manifestSource.rootUri) ||
        manifestSource.rootUri.startsWith("$KVERIA_VAULT_PATH"))
    ) {
      return `${manifestSource.rootUri.replace(/[\\/]+$/, "")}/${rel}`;
    }

    const openMatches = new Set<string>();
    const suffix = `/${rel}`;
    for (const key of Object.keys(state.noteBuffersByPath)) {
      if (key === rel || key.endsWith(suffix)) {
        openMatches.add(key);
      }
    }
    if (
      state.activeNotePath !== null &&
      (state.activeNotePath === rel || state.activeNotePath.endsWith(suffix))
    ) {
      openMatches.add(state.activeNotePath);
    }
    for (const leaf of collectLeaves(state.workspaceLayout.root)) {
      for (const tab of leaf.tabs) {
        if (
          tab.kind === "notes" &&
          tab.notePath !== undefined &&
          (tab.notePath === rel || tab.notePath.endsWith(suffix))
        ) {
          openMatches.add(tab.notePath);
        }
      }
    }
    if (openMatches.size === 1) {
      return [...openMatches][0]!;
    }

    return rel;
  }

  function collectLayoutNotePaths(layout: WorkspaceLayoutState): Set<string> {
    const openPaths = new Set<string>();
    for (const leaf of collectLeaves(layout.root)) {
      for (const tab of leaf.tabs) {
        if (tab.kind === "notes" && tab.notePath !== undefined) {
          openPaths.add(tab.notePath);
        }
      }
    }
    for (const panel of layout.floatingPanels) {
      if (panel.tab.kind === "notes" && panel.tab.notePath !== undefined) {
        openPaths.add(panel.tab.notePath);
      }
    }
    for (const tab of layout.scratchpadTabs) {
      if (tab.kind === "notes" && tab.notePath !== undefined) {
        openPaths.add(tab.notePath);
      }
    }
    return openPaths;
  }

  function collectOpenNotePaths(state: WorkbenchState): Set<string> {
    const openPaths = collectLayoutNotePaths(state.workspaceLayout);
    for (const key of Object.keys(state.noteBuffersByPath)) {
      openPaths.add(key);
    }
    if (state.activeNotePath !== null) {
      openPaths.add(state.activeNotePath);
    }
    return openPaths;
  }

  function clearSoleNoteTabInLeaf(
    node: LayoutNode,
    notePath: string,
    explicitTabKey?: string,
    explicitLeafId?: string,
  ): LayoutNode {
    if (node.type === "split") {
      const nextFirst = clearSoleNoteTabInLeaf(
        node.first,
        notePath,
        explicitTabKey,
        explicitLeafId,
      );
      const nextSecond = clearSoleNoteTabInLeaf(
        node.second,
        notePath,
        explicitTabKey,
        explicitLeafId,
      );
      return nextFirst === node.first && nextSecond === node.second
        ? node
        : { ...node, first: nextFirst, second: nextSecond };
    }
    if (explicitLeafId !== undefined && node.id !== explicitLeafId) {
      return node;
    }
    let changed = false;
    let nextActiveKey = node.activeTabKey;
    const nextTabs = node.tabs.map((tab) => {
      const matches =
        tab.kind === "notes" &&
        (explicitTabKey !== undefined
          ? tab.key === explicitTabKey
          : tab.notePath === notePath);
      if (matches) {
        changed = true;
        const { notePath: _omitted, ...rest } = tab;
        const resetKey = "tab-notes";
        if (node.activeTabKey === tab.key) {
          nextActiveKey = resetKey;
        }
        return {
          ...rest,
          key: resetKey,
          title: "Knowledge View",
        };
      }
      return tab;
    });
    return changed
      ? { ...node, tabs: nextTabs, activeTabKey: nextActiveKey }
      : node;
  }

  function removeDeletedPathFromLayout(
    layout: WorkspaceLayoutState,
    notePath: string,
    explicitTabKey?: string,
    explicitLeafId?: string,
  ): WorkspaceLayoutState {
    let nextLayout = layout;
    const hasExplicitTarget =
      explicitTabKey !== undefined || explicitLeafId !== undefined;
    const leaves = collectLeaves(nextLayout.root);
    for (const leaf of leaves) {
      if (explicitLeafId !== undefined && leaf.id !== explicitLeafId) {
        continue;
      }
      const matchingTabs = leaf.tabs.filter(
        (tab) =>
          tab.kind === "notes" &&
          (explicitTabKey !== undefined
            ? tab.key === explicitTabKey
            : tab.notePath === notePath),
      );
      for (const matchTab of matchingTabs) {
        const currentLeaves = collectLeaves(nextLayout.root);
        const currentLeaf = findLeafById(nextLayout.root, leaf.id);
        if (
          currentLeaf !== null &&
          (currentLeaf.tabs.length > 1 || currentLeaves.length > 1)
        ) {
          nextLayout = closeTabOrLeaf(nextLayout, leaf.id, matchTab.key);
        }
      }
    }

    const cleanedRoot = clearSoleNoteTabInLeaf(
      nextLayout.root,
      notePath,
      explicitTabKey,
      explicitLeafId,
    );
    if (hasExplicitTarget) {
      return cleanedRoot === nextLayout.root
        ? nextLayout
        : { ...nextLayout, root: cleanedRoot };
    }

    const nextFloating = nextLayout.floatingPanels.filter(
      (panel) =>
        !(panel.tab.kind === "notes" && panel.tab.notePath === notePath),
    );
    const nextScratch = nextLayout.scratchpadTabs.filter(
      (tab) => !(tab.kind === "notes" && tab.notePath === notePath),
    );
    const nextActiveScratch = nextScratch.some(
      (t) => t.key === nextLayout.activeScratchpadTabKey,
    )
      ? nextLayout.activeScratchpadTabKey
      : (nextScratch[0]?.key ?? null);

    return {
      ...nextLayout,
      root: cleanedRoot,
      floatingPanels: nextFloating,
      scratchpadTabs: nextScratch,
      activeScratchpadTabKey: nextActiveScratch,
    };
  }

  function findParentFolderInTree(
    nodes: readonly VaultExplorerNode[],
    targetNodeId: string,
  ): VaultExplorerNode | null {
    for (const node of nodes) {
      if (node.kind === "folder" && node.children !== undefined) {
        if (node.children.some((child) => child.id === targetNodeId)) {
          return node;
        }
        const nested = findParentFolderInTree(node.children, targetNodeId);
        if (nested !== null) {
          return nested;
        }
      }
    }
    return null;
  }

  function findFolderByPathInTree(
    nodes: readonly VaultExplorerNode[],
    dirPath: string,
  ): VaultExplorerNode | null {
    for (const node of nodes) {
      if (node.kind === "folder" && node.path === dirPath) {
        return node;
      }
      if (node.children !== undefined) {
        const nested = findFolderByPathInTree(node.children, dirPath);
        if (nested !== null) {
          return nested;
        }
      }
    }
    return null;
  }

  function findRootFolderForSource(
    nodes: readonly VaultExplorerNode[],
    sourceRefId: string,
  ): VaultExplorerNode | null {
    for (const node of nodes) {
      if (node.kind === "folder" && node.sourceRefId === sourceRefId) {
        return node;
      }
    }
    return null;
  }

  function insertChildNodeIntoFolder(
    nodes: readonly VaultExplorerNode[],
    targetFolderId: string,
    childNode: VaultExplorerNode,
  ): readonly VaultExplorerNode[] {
    return nodes.map((node) => {
      if (node.id === targetFolderId && node.kind === "folder") {
        return {
          ...node,
          expanded: true,
          children: [...(node.children ?? []), childNode],
        };
      }
      if (node.children !== undefined) {
        return {
          ...node,
          children: insertChildNodeIntoFolder(
            node.children,
            targetFolderId,
            childNode,
          ),
        };
      }
      return node;
    });
  }

  function computeSourceRelativePath(
    sourceRootUri: string,
    folderPath: string,
    itemName: string,
  ): string {
    const cleanRoot = sourceRootUri.replace(/[\\/]+$/, "");
    const cleanFolder = folderPath.replace(/[\\/]+$/, "");
    if (cleanFolder === cleanRoot || cleanFolder.length === 0) {
      return itemName;
    }
    if (
      cleanFolder.startsWith(`${cleanRoot}/`) ||
      cleanFolder.startsWith(`${cleanRoot}\\`)
    ) {
      const sub = cleanFolder.slice(cleanRoot.length + 1).replace(/\\/g, "/");
      return sub.length === 0 ? itemName : `${sub}/${itemName}`;
    }
    return itemName;
  }

  function updateNodeRenameInTree(
    nodes: readonly VaultExplorerNode[],
    oldPath: string,
    newPath: string,
    newName: string,
  ): readonly VaultExplorerNode[] {
    return nodes.map((node) => {
      if (node.path === oldPath) {
        const updatedChildren =
          node.kind === "folder" && node.children !== undefined
            ? rewriteDescendantPaths(node.children, oldPath, newPath)
            : node.children;
        return {
          ...node,
          name: newName,
          path: newPath,
          ...(updatedChildren !== undefined
            ? { children: updatedChildren }
            : {}),
        };
      }
      if (node.children !== undefined) {
        return {
          ...node,
          children: updateNodeRenameInTree(
            node.children,
            oldPath,
            newPath,
            newName,
          ),
        };
      }
      return node;
    });
  }

  function rewriteDescendantPaths(
    nodes: readonly VaultExplorerNode[],
    oldPrefix: string,
    newPrefix: string,
  ): readonly VaultExplorerNode[] {
    return nodes.map((node) => {
      const nextPath = node.path.startsWith(oldPrefix)
        ? `${newPrefix}${node.path.slice(oldPrefix.length)}`
        : node.path;
      return {
        ...node,
        path: nextPath,
        ...(node.children !== undefined
          ? {
              children: rewriteDescendantPaths(
                node.children,
                oldPrefix,
                newPrefix,
              ),
            }
          : {}),
      };
    });
  }

  function collectBlankTabTakenNames(
    explorerSources: readonly VaultExplorerNode[],
    noteBuffersByPath: Readonly<Record<string, NoteBufferEntry>>,
    workspaceLayout: WorkspaceLayoutState,
  ): Set<string> {
    const taken = new Set<string>();
    const addBasename = (rawPath: string | undefined): void => {
      if (rawPath === undefined) {
        return;
      }
      const base = rawPath.split(/[\\/]/).pop()?.trim();
      if (base !== undefined && base.length > 0) {
        taken.add(base.toLowerCase());
      }
    };
    const visitExplorer = (nodes: readonly VaultExplorerNode[]): void => {
      for (const node of nodes) {
        taken.add(node.name.toLowerCase());
        addBasename(node.path);
        if (node.children !== undefined && node.children.length > 0) {
          visitExplorer(node.children);
        }
      }
    };
    visitExplorer(explorerSources);

    for (const pathKey of Object.keys(noteBuffersByPath)) {
      addBasename(pathKey);
    }

    for (const leaf of collectLeaves(workspaceLayout.root)) {
      for (const tab of leaf.tabs) {
        taken.add(tab.key.toLowerCase());
        taken.add(tab.title.toLowerCase());
        addBasename(tab.notePath);
      }
    }
    for (const tab of workspaceLayout.scratchpadTabs) {
      taken.add(tab.key.toLowerCase());
      taken.add(tab.title.toLowerCase());
      addBasename(tab.notePath);
    }
    for (const panel of workspaceLayout.floatingPanels) {
      taken.add(panel.tab.key.toLowerCase());
      taken.add(panel.tab.title.toLowerCase());
      addBasename(panel.tab.notePath);
    }
    return taken;
  }

  function resolveCreatedBlankNotePath(
    noteName: string,
    state: WorkbenchState,
  ): string | null {
    const suffixForward = `/${noteName}`.toLowerCase();
    const suffixBackward = `\\${noteName}`.toLowerCase();
    const matchesName = (candidate: string): boolean => {
      const lower = candidate.toLowerCase();
      return (
        lower === noteName.toLowerCase() ||
        lower.endsWith(suffixForward) ||
        lower.endsWith(suffixBackward)
      );
    };
    for (const pathKey of Object.keys(state.noteBuffersByPath)) {
      if (matchesName(pathKey)) {
        return pathKey;
      }
    }
    const visitExplorer = (
      nodes: readonly VaultExplorerNode[],
    ): string | null => {
      for (const node of nodes) {
        if (node.kind === "note" && matchesName(node.path)) {
          return node.path;
        }
        if (node.children !== undefined) {
          const nested = visitExplorer(node.children);
          if (nested !== null) {
            return nested;
          }
        }
      }
      return null;
    };
    const fromExplorer = visitExplorer(state.explorerSources);
    if (fromExplorer !== null) {
      return fromExplorer;
    }
    return state.activeNotePath;
  }

  return {
    normalizeNoteNameInput,
    isAbsoluteFilesystemPath,
    rewriteRenamedPathKey,
    isPathInsideScope,
    remapTabNotePath,
    remapLayoutNodePaths,
    remapWorkspaceLayoutPaths,
    pruneLayoutNodeNotePaths,
    pruneWorkspaceLayoutNotePaths,
    removeNodeByPathFromTree,
    removePathsFromVaultState,
    remapRenamedVaultState,
    isFileMissingError,
    buildConflictCopyFileName,
    isStandardNoteExtension,
    findNodeByIdInTree,
    resolveVaultExternalPath,
    collectLayoutNotePaths,
    collectOpenNotePaths,
    clearSoleNoteTabInLeaf,
    removeDeletedPathFromLayout,
    findParentFolderInTree,
    findFolderByPathInTree,
    findRootFolderForSource,
    insertChildNodeIntoFolder,
    computeSourceRelativePath,
    updateNodeRenameInTree,
    rewriteDescendantPaths,
    collectBlankTabTakenNames,
    resolveCreatedBlankNotePath,
  };
}
