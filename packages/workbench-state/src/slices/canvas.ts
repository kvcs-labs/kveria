import {
  CANVAS_LIMITS,
  createEmptyCanvasDocument,
  decodeCanvasLinkedViewMetadata,
  decodeCanvasSavedGraphViewMetadata,
  diffCanvasDocuments,
  parseCanvasDocument,
  serializeCanvasDocument,
  snapshotCanvasDocument,
  validateCanvasDocument,
} from "@kveria/canvas/core";
import type {
  CanvasDocument,
  CanvasLinkedViewBinding,
} from "@kveria/canvas/core";
import {
  refreshLinkedGraphViewDocument,
  type GraphEvidenceCard,
  type GraphProjectionSnapshot,
  type GraphSavedViewVaultContext,
} from "@kveria/vault-graph";
import { ensurePanelVisible, focusTabInLeaf } from "@kveria/panel-wm";
import type { PanelTabItem } from "@kveria/panel-wm";
import { getSourceRefAccess } from "@kveria/core";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import { getWorkbenchTranslations } from "../helpers/i18n.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { CanvasDocumentEntry, WorkbenchState } from "../store-types.ts";
import type {
  CanvasExportSaveRequestUi,
  CanvasExportSaveResultUi,
  VaultExplorerNode,
} from "../types.ts";

type CanvasSlice = Pick<
  WorkbenchState,
  | "createNewCanvas"
  | "openCanvasFile"
  | "setCanvasDocument"
  | "setCanvasSelectionSummary"
  | "askAgentAboutCanvasSelection"
  | "setCanvasAgentContext"
  | "clearCanvasAgentContext"
  | "undoCanvasAgentChange"
  | "clearCanvasAgentHighlight"
  | "saveCanvasFile"
  | "reloadCanvasFile"
  | "resolveCanvasConflictReloadFromDisk"
  | "resolveCanvasConflictOverwriteDisk"
  | "resolveCanvasConflictSaveAsCopy"
  | "saveDeletedCanvasBackToDisk"
  | "dismissCanvasConflict"
  | "openCanvasPanel"
  | "saveGraphViewAsCanvas"
  | "exportCanvas"
  | "refreshSavedGraphView"
  | "refreshLinkedCanvasView"
  | "handleCanvasExternalChange"
>;

function canvasTitleFromPath(filePath: string, fallback = "Canvas"): string {
  const baseName = filePath.trim().split(/[\\/]/).pop()?.trim() ?? "";
  if (baseName.length === 0) {
    return fallback;
  }
  return baseName.replace(/\.kvcanvas$/i, "") || fallback;
}

function normalizeCanvasFileName(raw: string): string {
  const cleaned = raw.trim().split(/[\\/]/).pop()?.trim() ?? "";
  const base = cleaned.length > 0 ? cleaned : "Untitled.kvcanvas";
  return base.toLowerCase().endsWith(".kvcanvas") ? base : `${base}.kvcanvas`;
}

function posixDirname(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  return idx > 0 ? filePath.slice(0, idx) : "";
}

function resolveCanvasIdForPath(filePath: string): string {
  const slug = canvasTitleFromPath(filePath)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return `canvas-${slug.length > 0 ? slug : "untitled"}`;
}

function findLinkedCanvasSourcePath(
  explorerSources: readonly VaultExplorerNode[],
  binding: CanvasLinkedViewBinding,
): string | null {
  const normalizedRel = binding.relativePath.replace(/\\/g, "/");
  let rootCandidate: string | null = null;
  let suffixCandidate: string | null = null;
  const visit = (nodes: readonly VaultExplorerNode[]): void => {
    for (const node of nodes) {
      if (node.sourceRefId === binding.sourceRefId) {
        const normalizedPath = node.path.replace(/\\/g, "/");
        if (
          rootCandidate === null &&
          node.kind === "folder" &&
          node.parentId === null
        ) {
          rootCandidate = `${normalizedPath.replace(/\/+$/, "")}/${normalizedRel}`;
        }
        if (
          suffixCandidate === null &&
          normalizedPath.endsWith(`/${normalizedRel}`)
        ) {
          suffixCandidate = node.path;
        }
      }
      if (node.children !== undefined) {
        visit(node.children);
      }
    }
  };
  visit(explorerSources);
  return rootCandidate ?? suffixCandidate;
}

function safeCanvasShaOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value)
    ? value.toLowerCase()
    : undefined;
}

function insertCanvasNodeIntoTree(
  nodes: readonly VaultExplorerNode[],
  node: VaultExplorerNode,
  parentDir: string | undefined,
): readonly VaultExplorerNode[] {
  const targetFolder =
    parentDir !== undefined
      ? nodes.find(
          (item) =>
            item.kind === "folder" &&
            (item.path === parentDir ||
              parentDir.startsWith(`${item.path}/`) ||
              item.path.endsWith(`/${parentDir}`)),
        )
      : undefined;
  if (targetFolder !== undefined) {
    const attach = (
      list: readonly VaultExplorerNode[],
    ): readonly VaultExplorerNode[] =>
      list.map((item) => {
        if (item.id === targetFolder.id) {
          return {
            ...item,
            expanded: true,
            children: [
              ...(item.children ?? []),
              { ...node, parentId: item.id },
            ],
          };
        }
        if (item.children !== undefined) {
          return { ...item, children: attach(item.children) };
        }
        return item;
      });
    return attach(nodes);
  }
  const firstFolder = nodes.find((item) => item.kind === "folder");
  if (firstFolder !== undefined) {
    return nodes.map((item) =>
      item.id === firstFolder.id
        ? {
            ...item,
            expanded: true,
            children: [
              ...(item.children ?? []),
              { ...node, parentId: item.id },
            ],
          }
        : item,
    );
  }
  return [...nodes, { ...node, parentId: null }];
}

/**
 * Manages `.kvcanvas` persistence, conflict recovery, tab opening, and
 * external watcher reconciliation for the active Vault.
 *
 * Runtime-only Canvas state (viewport, tool mode, drag) is intentionally kept
 * outside this slice and outside the persisted document.
 *
 * @param ctx Shared workbench slice context.
 * @returns Portable Canvas persistence actions.
 */
export function createCanvasSlice(ctx: WorkbenchSliceContext): CanvasSlice {
  const {
    allocateBufferId,
    get,
    getBridge,
    refreshExplorerTreeNonDestructive,
    resolveVaultExternalPath,
    set,
  } = ctx;

  const lastCompletedCanvasSaveByPath = new Map<
    string,
    { readonly sha256: string; readonly content: string }
  >();

  const toGraphEvidenceCard = (card: {
    readonly id: string;
    readonly title: string;
    readonly status: "grounded" | "relocated" | "stale";
    readonly sourceId: string;
    readonly sourcePath: string;
    readonly quote: string;
    readonly quoteSha256: string;
    readonly k5Span?: {
      readonly docId?: string;
      readonly blockId?: string | null;
      readonly charStart?: number;
      readonly charEnd?: number;
    };
  }): GraphEvidenceCard => ({
    id: card.id,
    title: card.title,
    status: card.status,
    sourceId: card.sourceId,
    sourcePath: card.sourcePath,
    quote: card.quote,
    quoteSha256: card.quoteSha256,
    ...(card.k5Span !== undefined
      ? {
          k5Span: {
            ...(card.k5Span.docId !== undefined
              ? { docId: card.k5Span.docId }
              : {}),
            ...(card.k5Span.blockId !== undefined
              ? { blockId: card.k5Span.blockId }
              : {}),
            ...(card.k5Span.charStart !== undefined
              ? { charStart: card.k5Span.charStart }
              : {}),
            ...(card.k5Span.charEnd !== undefined
              ? { charEnd: card.k5Span.charEnd }
              : {}),
          },
        }
      : {}),
  });

  const buildGraphSavedViewContext = (
    state: WorkbenchState,
    projection: GraphProjectionSnapshot | null,
  ): GraphSavedViewVaultContext => ({
    locale: state.locale,
    explorerNodes: state.explorerSources,
    fileGroups: state.fileGroups,
    itemCustomizations: state.itemCustomizations,
    evidenceCards: state.evidenceCards.map((card) => toGraphEvidenceCard(card)),
    activeNotePath: state.activeNotePath,
    activeDocumentText: state.activeDocumentText,
    activeNodeId: state.activeExplorerNodeId,
    projection,
  });

  const resolveLinkedProjection = async (
    state: WorkbenchState,
    binding: {
      readonly layerMode: "l0_only" | "l1_only" | "l0_l1";
      readonly focusNodeId: string | null;
      readonly depth: number;
      readonly includeInvalidated: boolean;
      readonly asOfCommitSeq?: number;
      readonly asOfTimestamp?: string;
      readonly horizon?: number | null;
    },
  ): Promise<GraphProjectionSnapshot | null> => {
    let projection = state.graphProjection;
    const bridge = getBridge();
    if (bridge?.projectGraph !== undefined && state.activeVault !== null) {
      try {
        const response = await bridge.projectGraph({
          vaultId: state.activeVault.id,
          layerMode: binding.layerMode,
          focusNodeId: binding.focusNodeId,
          depth: binding.depth,
          includeInvalidated: binding.includeInvalidated,
          ...(binding.asOfCommitSeq !== undefined
            ? { asOfCommitSeq: binding.asOfCommitSeq }
            : {}),
          ...(binding.asOfTimestamp !== undefined
            ? { asOfTimestamp: binding.asOfTimestamp }
            : {}),
          ...(binding.horizon !== undefined
            ? { horizon: binding.horizon }
            : {}),
          ...(state.fileGroups.length > 0
            ? { fileGroups: state.fileGroups }
            : {}),
          autoWarmCache: true,
        });
        projection = response.projection;
      } catch {
        // Fall back to the current in-memory projection on transient errors.
      }
    }
    return projection;
  };

  const materializeLinkedDocument = async (
    document: CanvasDocument,
    state: WorkbenchState,
  ): Promise<CanvasDocument> => {
    const decoded = decodeCanvasSavedGraphViewMetadata(document);
    if (decoded.status !== "valid" || decoded.metadata.mode !== "linked") {
      return document;
    }
    const projection = await resolveLinkedProjection(
      state,
      decoded.metadata.binding,
    );
    try {
      const refreshed = refreshLinkedGraphViewDocument(
        document,
        buildGraphSavedViewContext(state, projection),
        new Date().toISOString(),
      );
      return refreshed?.document ?? document;
    } catch {
      return document;
    }
  };

  const readCanvasFromBridge = async (
    vaultId: string,
    filePath: string,
  ): Promise<{
    readonly snapshot: string;
    readonly document: CanvasDocument;
    readonly sha256?: string;
    readonly readOnly: boolean;
    readonly sourceRefId?: string;
    readonly status: "ready" | "unsupported" | "error";
    readonly error: string | null;
  } | null> => {
    const bridge = getBridge();
    if (bridge?.readCanvas === undefined) {
      return null;
    }
    try {
      const res = await bridge.readCanvas({ vaultId, filePath });
      const parsed = parseCanvasDocument(res.content);
      if (!parsed.valid || parsed.document === null) {
        return {
          snapshot: "",
          document: createEmptyCanvasDocument({
            id: resolveCanvasIdForPath(res.filePath),
          }),
          ...(safeCanvasShaOrUndefined(res.sha256) !== undefined
            ? { sha256: safeCanvasShaOrUndefined(res.sha256) }
            : {}),
          readOnly: true,
          ...(res.sourceRefId !== undefined
            ? { sourceRefId: res.sourceRefId }
            : {}),
          status: "unsupported",
          error: parsed.errors[0] ?? "Unsupported .kvcanvas schema.",
        };
      }
      const snapshot = snapshotCanvasDocument(parsed.document);
      return {
        snapshot,
        document: parsed.document,
        ...(safeCanvasShaOrUndefined(res.sha256) !== undefined
          ? { sha256: safeCanvasShaOrUndefined(res.sha256) }
          : {}),
        readOnly: res.readOnly === true,
        ...(res.sourceRefId !== undefined
          ? { sourceRefId: res.sourceRefId }
          : {}),
        status: "ready",
        error: null,
      };
    } catch (error: unknown) {
      if (ctx.isFileMissingError(error)) {
        return null;
      }
      throw error;
    }
  };

  const activeCanvasTab = (state: WorkbenchState): PanelTabItem | undefined => {
    const leaves = collectWorkspaceLeaves(state.workspaceLayout.root);
    const focusedLeaf = leaves.find(
      (item) => item.id === state.workspaceLayout.focusedLeafId,
    );
    const ordered = [
      ...(focusedLeaf !== undefined ? [focusedLeaf] : []),
      ...leaves.filter((item) => item.id !== focusedLeaf?.id),
    ];
    for (const currentLeaf of ordered) {
      const active = currentLeaf.tabs.find(
        (tab) => tab.key === currentLeaf.activeTabKey,
      );
      if (active?.kind === "canvas" && active.notePath !== undefined) {
        return active;
      }
    }
    for (const currentLeaf of ordered) {
      const canvasTab = currentLeaf.tabs.find(
        (tab) => tab.kind === "canvas" && tab.notePath !== undefined,
      );
      if (canvasTab !== undefined) {
        return canvasTab;
      }
    }
    return undefined;
  };

  const writeCanvasToDisk = async (
    filePath: string,
    document: CanvasDocument,
    options: {
      readonly expectedSha256?: string | undefined;
      readonly forceUnconditional?: boolean;
    },
  ): Promise<boolean> => {
    const state = get();
    const existing = state.canvasDocumentsByPath[filePath];
    const bridge = getBridge();
    const serialized = serializeCanvasDocument(document);
    if (bridge?.saveCanvas !== undefined && state.activeVault !== null) {
      try {
        const saveRes = await bridge.saveCanvas({
          vaultId: state.activeVault.id,
          filePath,
          content: serialized,
          ...(!options.forceUnconditional &&
          options.expectedSha256 !== undefined
            ? { expectedSha256: options.expectedSha256 }
            : {}),
          reconcile: true,
        });
        if (saveRes?.conflict === true || saveRes?.ok === false) {
          const currentSha256 = saveRes.currentSha256 ?? null;
          const completed = lastCompletedCanvasSaveByPath.get(filePath);
          if (
            completed !== undefined &&
            currentSha256 !== null &&
            completed.sha256 === currentSha256 &&
            completed.content === serialized
          ) {
            set((prev) => ({
              canvasDocumentsByPath: {
                ...prev.canvasDocumentsByPath,
                [filePath]: {
                  ...(prev.canvasDocumentsByPath[filePath] ?? {
                    document,
                    dirty: false,
                    saving: false,
                    readOnly: false,
                    status: "ready",
                    error: null,
                  }),
                  document,
                  dirty: false,
                  saving: false,
                  status: "ready",
                  error: null,
                  lastSavedSnapshot: snapshotCanvasDocument(document),
                  lastSavedSha256: completed.sha256,
                  deletedOnDisk: false,
                  conflict: undefined,
                },
              },
            }));
            return true;
          }
          if (
            saveRes.diskExists === false ||
            saveRes.reason === "file_missing"
          ) {
            set((prev) => {
              const entry = prev.canvasDocumentsByPath[filePath];
              if (entry === undefined) {
                return prev;
              }
              return {
                canvasDocumentsByPath: {
                  ...prev.canvasDocumentsByPath,
                  [filePath]: {
                    ...entry,
                    saving: false,
                    deletedOnDisk: true,
                    error: null,
                    conflict: undefined,
                  },
                },
              };
            });
            return false;
          }
          const diskSnapshot = await readCanvasFromBridge(
            state.activeVault.id,
            filePath,
          ).catch(() => null);
          set((prev) => {
            const entry = prev.canvasDocumentsByPath[filePath];
            if (entry === undefined) {
              return prev;
            }
            return {
              canvasDocumentsByPath: {
                ...prev.canvasDocumentsByPath,
                [filePath]: {
                  ...entry,
                  saving: false,
                  error: null,
                  conflict: {
                    detectedAt: new Date().toISOString(),
                    source: "save-conflict",
                    diskExists: true,
                    diskSha256: currentSha256 ?? diskSnapshot?.sha256 ?? null,
                    diskText: null,
                  },
                },
              },
            };
          });
          return false;
        }
        const nextSha =
          safeCanvasShaOrUndefined(saveRes?.sha256) ??
          (typeof saveRes?.sha256 === "string" ? saveRes.sha256 : undefined);
        if (nextSha !== undefined) {
          lastCompletedCanvasSaveByPath.set(filePath, {
            sha256: nextSha,
            content: serialized,
          });
        }
        set((prev) => {
          const entry = prev.canvasDocumentsByPath[filePath];
          const nextSnapshot = snapshotCanvasDocument(document);
          return {
            recoveryError: null,
            noteSaveNotice: getWorkbenchTranslations(prev.locale)
              .headerSavedBadge,
            canvasDocumentsByPath: {
              ...prev.canvasDocumentsByPath,
              [filePath]: {
                ...(entry ?? {
                  document,
                  readOnly: false,
                  status: "ready",
                  error: null,
                  dirty: false,
                  saving: false,
                }),
                document,
                dirty: false,
                saving: false,
                status: "ready",
                error: null,
                lastSavedSnapshot: nextSnapshot,
                ...(nextSha !== undefined ? { lastSavedSha256: nextSha } : {}),
                deletedOnDisk: false,
                conflict: undefined,
                ...(entry?.bufferId !== undefined
                  ? { bufferId: entry.bufferId }
                  : { bufferId: allocateBufferId() }),
              },
            },
          };
        });
        return true;
      } catch (error: unknown) {
        set((prev) => {
          const entry = prev.canvasDocumentsByPath[filePath];
          return {
            ...(entry !== undefined
              ? {
                  canvasDocumentsByPath: {
                    ...prev.canvasDocumentsByPath,
                    [filePath]: {
                      ...entry,
                      saving: false,
                      error: sanitizeUserErrorMessage(error, prev.locale),
                    },
                  },
                }
              : {}),
          };
        });
        return false;
      }
    }
    // In-memory / mock-bridge fallback for unit tests without canvas IPC.
    void existing;
    set((prev) => {
      const entry = prev.canvasDocumentsByPath[filePath];
      return {
        recoveryError: null,
        canvasDocumentsByPath: {
          ...prev.canvasDocumentsByPath,
          [filePath]: {
            ...(entry ?? {
              document,
              readOnly: false,
              status: "ready",
              error: null,
              dirty: false,
              saving: false,
              bufferId: allocateBufferId(),
            }),
            document,
            dirty: false,
            saving: false,
            status: "ready",
            error: null,
            lastSavedSnapshot: snapshotCanvasDocument(document),
            deletedOnDisk: false,
            conflict: undefined,
          },
        },
      };
    });
    return true;
  };

  return {
    createNewCanvas: async (
      fileName = "Untitled.kvcanvas",
      parentDir,
      sourceRefId,
      options,
    ) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const normalizedName = normalizeCanvasFileName(fileName);
      const title = canvasTitleFromPath(normalizedName);
      let document: CanvasDocument;
      if (options?.content !== undefined) {
        const parsed = parseCanvasDocument(options.content);
        document =
          parsed.valid && parsed.document !== null
            ? parsed.document
            : createEmptyCanvasDocument({
                id: resolveCanvasIdForPath(normalizedName),
                title,
              });
      } else {
        document = createEmptyCanvasDocument({
          id: `${resolveCanvasIdForPath(normalizedName)}-${Date.now().toString(36)}`.slice(
            0,
            CANVAS_LIMITS.maxIdLength,
          ),
          title,
        });
      }
      const serialized = serializeCanvasDocument(document);
      const snapshot = snapshotCanvasDocument(document);
      const bridge = getBridge();

      if (bridge?.createCanvas !== undefined && state.activeVault !== null) {
        try {
          const res = await bridge.createCanvas({
            vaultId: state.activeVault.id,
            fileName: normalizedName,
            content: serialized,
            autoRenameOnCollision: true,
            ...(parentDir !== undefined ? { parentDir } : {}),
            ...(sourceRefId !== undefined ? { sourceRefId } : {}),
            ...(parentDir === undefined &&
            sourceRefId === undefined &&
            state.activeNotePath !== null &&
            state.activeNotePath.startsWith("/")
              ? { activePath: state.activeNotePath }
              : {}),
            viewKind: "tree",
            placement: "active-folder",
          });
          const readBack =
            bridge.readCanvas !== undefined
              ? await readCanvasFromBridge(state.activeVault.id, res.filePath)
              : null;
          const finalDocument = readBack?.document ?? document;
          const finalSnapshot =
            readBack?.snapshot ?? snapshotCanvasDocument(finalDocument);
          const finalSha = readBack?.sha256;
          let nextExplorerSources: readonly VaultExplorerNode[] =
            state.explorerSources;
          if (bridge.scanVaultTree !== undefined) {
            try {
              const scanned = await bridge.scanVaultTree({
                vaultId: state.activeVault.id,
              });
              nextExplorerSources = scanned.nodes;
            } catch {
              // Keep existing tree on transient scan failure.
            }
          } else {
            const nodeId = `node:${res.sourceRefId}:${res.relativePath}`;
            nextExplorerSources = insertCanvasNodeIntoTree(
              state.explorerSources,
              {
                id: nodeId,
                parentId: null,
                name: normalizedName,
                path: res.filePath,
                kind: "canvas",
                status: "synced",
                sourceRefId: res.sourceRefId,
              },
              parentDir,
            );
          }
          const matchingNode =
            nextExplorerSources.length > 0
              ? findNodeForPath(nextExplorerSources, res.filePath)
              : null;
          set((prev) => {
            if (prev.activeVault?.id !== state.activeVault?.id) {
              return prev;
            }
            const tab = buildCanvasTab(res.filePath, title);
            const layout = ensurePanelVisible(prev.workspaceLayout, "canvas", {
              key: tab.key,
              title: tab.title,
              notePath: tab.notePath,
              closable: true,
            });
            const warning =
              res.hiddenByGlob === true
                ? {
                    reason: "glob-hidden" as const,
                    sourceRefId: res.sourceRefId,
                    relativePath: res.relativePath,
                    filePath: res.filePath,
                    ...(res.globWarning !== undefined
                      ? { detail: res.globWarning }
                      : {}),
                  }
                : res.fallbackReason === "read-only-context" ||
                    res.fallbackReason === "offline-context"
                  ? {
                      reason: "read-only-fallback" as const,
                      sourceRefId: res.sourceRefId,
                      relativePath: res.relativePath,
                      filePath: res.filePath,
                    }
                  : null;
            return {
              explorerSources: nextExplorerSources,
              ...(matchingNode !== null
                ? { activeExplorerNodeId: matchingNode.id }
                : {}),
              creationWarning: warning,
              lastCreatedItemPath: res.filePath,
              workspaceLayout: layout,
              layoutHistory: {
                ...prev.layoutHistory,
                present: layout,
              },
              canvasDocumentsByPath: {
                ...prev.canvasDocumentsByPath,
                [res.filePath]: {
                  document: finalDocument,
                  dirty: false,
                  saving: false,
                  readOnly: false,
                  status: readBack?.status ?? "ready",
                  error: readBack?.error ?? null,
                  lastSavedSnapshot: finalSnapshot,
                  ...(finalSha !== undefined
                    ? { lastSavedSha256: finalSha }
                    : {}),
                  sourceRefId: res.sourceRefId,
                  bufferId: allocateBufferId(),
                },
              },
            };
          });
          return true;
        } catch (error: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(error, state.locale),
          });
          return false;
        }
      }

      // In-memory fallback when no createCanvas host bridge is available.
      const defaultSource = state.activeVault.sources.find(
        (src) => getSourceRefAccess(src) === "read-write",
      );
      const resolvedSourceRefId = sourceRefId ?? defaultSource?.id ?? "notes";
      const dir =
        parentDir ??
        `${state.activeVault.sources[0]?.rootUri ?? "vault"}/notes`;
      const filePath = `${dir.replace(/[\\/]+$/, "")}/${normalizedName}`;
      const nodeId = `node:${resolvedSourceRefId}:${normalizedName}`;
      const nextExplorerSources = insertCanvasNodeIntoTree(
        state.explorerSources,
        {
          id: nodeId,
          parentId: null,
          name: normalizedName,
          path: filePath,
          kind: "canvas",
          status: "synced",
          sourceRefId: resolvedSourceRefId,
        },
        parentDir,
      );
      set((prev) => {
        const tab = buildCanvasTab(filePath, title);
        const layout = ensurePanelVisible(prev.workspaceLayout, "canvas", {
          key: tab.key,
          title: tab.title,
          notePath: tab.notePath,
          closable: true,
        });
        return {
          explorerSources: nextExplorerSources,
          activeExplorerNodeId: nodeId,
          workspaceLayout: layout,
          layoutHistory: { ...prev.layoutHistory, present: layout },
          canvasDocumentsByPath: {
            ...prev.canvasDocumentsByPath,
            [filePath]: {
              document,
              dirty: true,
              saving: false,
              readOnly: false,
              status: "ready",
              error: null,
              lastSavedSnapshot: snapshot,
              sourceRefId: resolvedSourceRefId,
              bufferId: allocateBufferId(),
            },
          },
        };
      });
      return true;
    },

    openCanvasFile: async (filePath, options) => {
      const state = get();
      const existing = state.canvasDocumentsByPath[filePath];
      const title = canvasTitleFromPath(
        filePath,
        state.locale === "zh-CN" ? "画布" : "Canvas",
      );
      const loadingEntry: CanvasDocumentEntry = existing ?? {
        document: createEmptyCanvasDocument({
          id: resolveCanvasIdForPath(filePath),
          title,
        }),
        dirty: false,
        saving: false,
        readOnly: options?.readOnly === true,
        status: "loading",
        error: null,
        ...(options?.sourceRefId !== undefined
          ? { sourceRefId: options.sourceRefId }
          : {}),
        bufferId: allocateBufferId(),
      };
      if (existing === undefined || options?.reload === true) {
        set((prev) => ({
          canvasDocumentsByPath: {
            ...prev.canvasDocumentsByPath,
            [filePath]: loadingEntry,
          },
        }));
      }
      let shouldLoad =
        existing === undefined ||
        existing.status === "loading" ||
        options?.reload === true;
      if (existing !== undefined && existing.status === "ready") {
        shouldLoad = false;
      }
      if (shouldLoad && state.activeVault !== null) {
        const bridge = getBridge();
        if (bridge?.readCanvas !== undefined) {
          try {
            const res = await bridge.readCanvas({
              vaultId: state.activeVault.id,
              filePath,
            });
            const parsed = parseCanvasDocument(res.content);
            if (!parsed.valid || parsed.document === null) {
              set((prev) => {
                const entry = prev.canvasDocumentsByPath[filePath];
                return {
                  canvasDocumentsByPath: {
                    ...prev.canvasDocumentsByPath,
                    [filePath]: {
                      ...(entry ?? loadingEntry),
                      status: "unsupported",
                      readOnly: true,
                      error:
                        parsed.errors[0] ?? "Unsupported .kvcanvas schema.",
                    },
                  },
                };
              });
            } else {
              const parsedDocument = await materializeLinkedDocument(
                parsed.document,
                get(),
              );
              const snapshot = snapshotCanvasDocument(parsedDocument);
              set((prev) => {
                const entry = prev.canvasDocumentsByPath[filePath];
                return {
                  canvasDocumentsByPath: {
                    ...prev.canvasDocumentsByPath,
                    [filePath]: {
                      ...(entry ?? loadingEntry),
                      document: parsedDocument,
                      dirty: false,
                      saving: false,
                      readOnly:
                        options?.readOnly === true || res.readOnly === true,
                      status: "ready",
                      error: null,
                      lastSavedSnapshot: snapshot,
                      lastSavedSha256:
                        safeCanvasShaOrUndefined(res.sha256) ?? res.sha256,
                      deletedOnDisk: false,
                      conflict: undefined,
                      ...(res.sourceRefId !== undefined
                        ? { sourceRefId: res.sourceRefId }
                        : options?.sourceRefId !== undefined
                          ? { sourceRefId: options.sourceRefId }
                          : {}),
                    },
                  },
                };
              });
            }
          } catch (error: unknown) {
            if (!ctx.isFileMissingError(error)) {
              set((prev) => {
                const entry = prev.canvasDocumentsByPath[filePath];
                return {
                  canvasDocumentsByPath: {
                    ...prev.canvasDocumentsByPath,
                    [filePath]: {
                      ...(entry ?? loadingEntry),
                      status: "error",
                      error: sanitizeUserErrorMessage(error, prev.locale),
                    },
                  },
                };
              });
            } else {
              set((prev) => {
                const entry = prev.canvasDocumentsByPath[filePath];
                if (entry === undefined) {
                  return prev;
                }
                return {
                  canvasDocumentsByPath: {
                    ...prev.canvasDocumentsByPath,
                    [filePath]: {
                      ...entry,
                      status: "ready",
                      error: null,
                      deletedOnDisk: true,
                    },
                  },
                };
              });
            }
          }
        } else if (existing === undefined) {
          set((prev) => {
            const entry = prev.canvasDocumentsByPath[filePath];
            if (entry === undefined) {
              return prev;
            }
            return {
              canvasDocumentsByPath: {
                ...prev.canvasDocumentsByPath,
                [filePath]: {
                  ...entry,
                  status: "ready",
                  error: null,
                  lastSavedSnapshot: snapshotCanvasDocument(entry.document),
                },
              },
            };
          });
        }
      } else if (existing === undefined && state.activeVault === null) {
        set((prev) => {
          const entry = prev.canvasDocumentsByPath[filePath];
          if (entry === undefined) {
            return prev;
          }
          return {
            canvasDocumentsByPath: {
              ...prev.canvasDocumentsByPath,
              [filePath]: {
                ...entry,
                status: "ready",
                error: null,
              },
            },
          };
        });
      }
      set((prev) => {
        const tab = buildCanvasTab(filePath, title);
        const layout = ensurePanelVisible(prev.workspaceLayout, "canvas", {
          key: tab.key,
          title: tab.title,
          notePath: tab.notePath,
          closable: true,
        });
        const matchingNode = findNodeForPath(prev.explorerSources, filePath);
        return {
          workspaceLayout: layout,
          layoutHistory: { ...prev.layoutHistory, present: layout },
          ...(matchingNode !== null
            ? { activeExplorerNodeId: matchingNode.id }
            : {}),
        };
      });
      const latestForOpen = get().canvasDocumentsByPath[filePath];
      if (
        !shouldLoad &&
        latestForOpen !== undefined &&
        latestForOpen.dirty !== true &&
        latestForOpen.status === "ready" &&
        get().activeVault !== null
      ) {
        const decoded = decodeCanvasSavedGraphViewMetadata(
          latestForOpen.document,
        );
        if (decoded.status === "valid" && decoded.metadata.mode === "linked") {
          await get().refreshSavedGraphView(filePath);
        }
      }
      return true;
    },

    setCanvasDocument: (filePath, document) => {
      const snapshot = snapshotCanvasDocument(document);
      set((prev) => {
        const existing = prev.canvasDocumentsByPath[filePath];
        const lastSavedSnapshot =
          existing?.lastSavedSnapshot ??
          (existing?.dirty === false
            ? snapshotCanvasDocument(existing.document)
            : undefined);
        const nextEntry: CanvasDocumentEntry = {
          ...(existing ?? {
            dirty: false,
            saving: false,
            readOnly: false,
            status: "ready" as const,
            error: null,
            bufferId: allocateBufferId(),
          }),
          document,
          dirty:
            lastSavedSnapshot === undefined
              ? (existing?.dirty ?? true)
              : snapshot !== lastSavedSnapshot,
          status: existing?.status === "unsupported" ? "unsupported" : "ready",
          error: existing?.error ?? null,
          ...(lastSavedSnapshot !== undefined ? { lastSavedSnapshot } : {}),
          ...(existing?.bufferId !== undefined
            ? { bufferId: existing.bufferId }
            : { bufferId: allocateBufferId() }),
        };
        return {
          canvasDocumentsByPath: {
            ...prev.canvasDocumentsByPath,
            [filePath]: nextEntry,
          },
        };
      });
    },

    setCanvasSelectionSummary: (filePath, selection) => {
      set((prev) => {
        const existing = prev.canvasSelectionByPath[filePath];
        if (
          existing !== undefined &&
          existing.summary === selection.summary &&
          existing.nodeIds.join("|") === selection.nodeIds.join("|") &&
          existing.edgeIds.join("|") === selection.edgeIds.join("|") &&
          existing.strokeIds.join("|") === selection.strokeIds.join("|")
        ) {
          return prev;
        }
        return {
          canvasSelectionByPath: {
            ...prev.canvasSelectionByPath,
            [filePath]: selection,
          },
        };
      });
    },

    askAgentAboutCanvasSelection: (filePath, selection, options) => {
      const state = get();
      const existingTab = activeCanvasTab(state);
      const title =
        options?.title ??
        (existingTab?.notePath === filePath ? existingTab.title : undefined) ??
        canvasTitleFromPath(
          filePath,
          state.locale === "zh-CN" ? "画布" : "Canvas",
        );
      const sourceRefId =
        options?.sourceRefId ??
        state.canvasDocumentsByPath[filePath]?.sourceRefId;
      const context = {
        filePath,
        title,
        ...(sourceRefId !== undefined ? { sourceRefId } : {}),
        selection,
      };
      set((prev) => {
        const nextLayout = ensurePanelVisible(prev.workspaceLayout, "agents");
        return {
          canvasAgentContext: context,
          activeTabId: "agents",
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
        };
      });
    },

    setCanvasAgentContext: (context) => {
      set({ canvasAgentContext: context });
    },

    clearCanvasAgentContext: () => {
      set({ canvasAgentContext: null });
    },

    undoCanvasAgentChange: async (filePath) => {
      const state = get();
      const undoStack = state.canvasAgentUndoByPath[filePath] ?? [];
      const undoEntry = undoStack[undoStack.length - 1];
      const entry = state.canvasDocumentsByPath[filePath];
      if (undoEntry === undefined || entry === undefined || entry.readOnly) {
        return false;
      }
      set((prev) => {
        const remaining = (prev.canvasAgentUndoByPath[filePath] ?? []).slice(
          0,
          -1,
        );
        const nextUndo = { ...prev.canvasAgentUndoByPath };
        if (remaining.length === 0) {
          delete nextUndo[filePath];
        } else {
          nextUndo[filePath] = remaining;
        }
        const nextHighlights = { ...prev.canvasAgentHighlightByPath };
        delete nextHighlights[filePath];
        return {
          canvasAgentUndoByPath: nextUndo,
          canvasAgentHighlightByPath: nextHighlights,
        };
      });
      get().setCanvasDocument(filePath, undoEntry.previousDocument);
      const ok = await get().saveCanvasFile(
        filePath,
        undoEntry.previousDocument,
      );
      if (!ok) {
        set((prev) => ({
          canvasAgentUndoByPath: {
            ...prev.canvasAgentUndoByPath,
            [filePath]: [
              ...(prev.canvasAgentUndoByPath[filePath] ?? []),
              undoEntry,
            ],
          },
        }));
      }
      return ok;
    },

    clearCanvasAgentHighlight: (filePath) => {
      set((prev) => {
        if (prev.canvasAgentHighlightByPath[filePath] === undefined) {
          return prev;
        }
        const nextHighlights = { ...prev.canvasAgentHighlightByPath };
        delete nextHighlights[filePath];
        return { canvasAgentHighlightByPath: nextHighlights };
      });
    },

    saveCanvasFile: async (filePath, document) => {
      const state = get();
      const targetPath = filePath ?? activeCanvasTab(state)?.notePath ?? null;
      if (targetPath === null) {
        return false;
      }
      const existing = state.canvasDocumentsByPath[targetPath];
      if (existing?.readOnly === true) {
        set((prev) => ({
          canvasDocumentsByPath: {
            ...prev.canvasDocumentsByPath,
            [targetPath]: {
              ...existing,
              error: sanitizeUserErrorMessage(
                { code: "SOURCE_READ_ONLY" },
                prev.locale,
              ),
            },
          },
        }));
        return false;
      }
      const nextDocument = document ?? existing?.document;
      if (nextDocument === undefined) {
        return false;
      }
      set((prev) => {
        const entry = prev.canvasDocumentsByPath[targetPath];
        return entry === undefined
          ? prev
          : {
              canvasDocumentsByPath: {
                ...prev.canvasDocumentsByPath,
                [targetPath]: { ...entry, saving: true, error: null },
              },
            };
      });
      const expectedSha256 = existing?.lastSavedSha256;
      const ok = await writeCanvasToDisk(targetPath, nextDocument, {
        expectedSha256,
      });
      if (!ok) {
        set((prev) => {
          const entry = prev.canvasDocumentsByPath[targetPath];
          return entry === undefined
            ? prev
            : {
                canvasDocumentsByPath: {
                  ...prev.canvasDocumentsByPath,
                  [targetPath]: { ...entry, saving: false },
                },
              };
        });
      }
      return ok;
    },

    reloadCanvasFile: async (filePath) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const bridge = getBridge();
      if (bridge?.readCanvas === undefined) {
        return false;
      }
      try {
        const res = await bridge.readCanvas({
          vaultId: state.activeVault.id,
          filePath,
        });
        const parsed = parseCanvasDocument(res.content);
        if (!parsed.valid || parsed.document === null) {
          set((prev) => {
            const entry = prev.canvasDocumentsByPath[filePath];
            return entry === undefined
              ? prev
              : {
                  canvasDocumentsByPath: {
                    ...prev.canvasDocumentsByPath,
                    [filePath]: {
                      ...entry,
                      status: "unsupported",
                      readOnly: true,
                      error:
                        parsed.errors[0] ?? "Unsupported .kvcanvas schema.",
                    },
                  },
                };
          });
          return false;
        }
        const parsedDocument = await materializeLinkedDocument(
          parsed.document,
          get(),
        );
        const snapshot = snapshotCanvasDocument(parsedDocument);
        set((prev) => {
          const entry = prev.canvasDocumentsByPath[filePath];
          return {
            recoveryError: null,
            canvasDocumentsByPath: {
              ...prev.canvasDocumentsByPath,
              [filePath]: {
                ...(entry ?? {
                  document: parsedDocument,
                  readOnly: res.readOnly === true,
                  status: "ready",
                  error: null,
                  dirty: false,
                  saving: false,
                  bufferId: allocateBufferId(),
                }),
                document: parsedDocument,
                dirty: false,
                saving: false,
                readOnly: entry?.readOnly === true || res.readOnly === true,
                status: "ready",
                error: null,
                lastSavedSnapshot: snapshot,
                lastSavedSha256:
                  safeCanvasShaOrUndefined(res.sha256) ?? res.sha256,
                deletedOnDisk: false,
                conflict: undefined,
                ...(res.sourceRefId !== undefined
                  ? { sourceRefId: res.sourceRefId }
                  : {}),
                ...(entry?.bufferId !== undefined
                  ? { bufferId: entry.bufferId }
                  : { bufferId: allocateBufferId() }),
              },
            },
          };
        });
        return true;
      } catch (error: unknown) {
        if (ctx.isFileMissingError(error)) {
          set((prev) => {
            const entry = prev.canvasDocumentsByPath[filePath];
            return entry === undefined
              ? prev
              : {
                  canvasDocumentsByPath: {
                    ...prev.canvasDocumentsByPath,
                    [filePath]: {
                      ...entry,
                      deletedOnDisk: true,
                      status: "ready",
                      error: null,
                    },
                  },
                };
          });
        } else {
          set((prev) => {
            const entry = prev.canvasDocumentsByPath[filePath];
            return entry === undefined
              ? prev
              : {
                  recoveryError: sanitizeUserErrorMessage(error, prev.locale),
                };
          });
        }
        return false;
      }
    },

    resolveCanvasConflictReloadFromDisk: async (filePath) =>
      await get().reloadCanvasFile(filePath),

    resolveCanvasConflictOverwriteDisk: async (filePath) => {
      const state = get();
      const entry = state.canvasDocumentsByPath[filePath];
      if (entry === undefined || entry.readOnly) {
        return false;
      }
      const targetPath =
        entry.lastSavedSha256 === undefined ? filePath : filePath;
      void targetPath;
      set((prev) => ({
        canvasDocumentsByPath: {
          ...prev.canvasDocumentsByPath,
          [filePath]: { ...entry, saving: true, error: null },
        },
      }));
      const ok = await writeCanvasToDisk(filePath, entry.document, {
        forceUnconditional: true,
      });
      if (!ok) {
        set((prev) => {
          const latest = prev.canvasDocumentsByPath[filePath];
          return latest === undefined
            ? prev
            : {
                canvasDocumentsByPath: {
                  ...prev.canvasDocumentsByPath,
                  [filePath]: { ...latest, saving: false },
                },
              };
        });
      }
      return ok;
    },

    resolveCanvasConflictSaveAsCopy: async (filePath) => {
      const state = get();
      const entry = state.canvasDocumentsByPath[filePath];
      if (entry === undefined || state.activeVault === null) {
        return false;
      }
      const bridge = getBridge();
      const baseName = filePath.split(/[\\/]/).pop() ?? "canvas.kvcanvas";
      const dotIdx = baseName.lastIndexOf(".");
      const copyName =
        dotIdx > 0
          ? `${baseName.slice(0, dotIdx)}.conflict${baseName.slice(dotIdx)}`
          : `${baseName}.conflict.kvcanvas`;
      const parentDir = posixDirname(filePath);
      const serialized = serializeCanvasDocument(entry.document);
      if (bridge?.createCanvas !== undefined) {
        try {
          const res = await bridge.createCanvas({
            vaultId: state.activeVault.id,
            fileName: copyName,
            content: serialized,
            autoRenameOnCollision: true,
            ...(parentDir.length > 0 ? { parentDir } : {}),
            ...(entry.sourceRefId !== undefined
              ? { sourceRefId: entry.sourceRefId }
              : {}),
            activePath: filePath,
            viewKind: "tree",
            placement: "active-folder",
          });
          if (bridge.readCanvas !== undefined) {
            const readBack = await readCanvasFromBridge(
              state.activeVault.id,
              res.filePath,
            );
            set((prev) => ({
              canvasDocumentsByPath: {
                ...prev.canvasDocumentsByPath,
                [res.filePath]: {
                  document: readBack?.document ?? entry.document,
                  dirty: false,
                  saving: false,
                  readOnly: false,
                  status: readBack?.status ?? "ready",
                  error: readBack?.error ?? null,
                  lastSavedSnapshot:
                    readBack?.snapshot ??
                    snapshotCanvasDocument(entry.document),
                  ...(readBack?.sha256 !== undefined
                    ? { lastSavedSha256: readBack.sha256 }
                    : {}),
                  sourceRefId: res.sourceRefId,
                  bufferId: allocateBufferId(),
                },
              },
            }));
          }
          await get().reloadCanvasFile(filePath);
          await get().openCanvasFile(res.filePath);
          return true;
        } catch (error: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(error, state.locale),
          });
          return false;
        }
      }
      const copyPath =
        parentDir.length > 0 ? `${parentDir}/${copyName}` : copyName;
      const snapshot = snapshotCanvasDocument(entry.document);
      set((prev) => ({
        canvasDocumentsByPath: {
          ...prev.canvasDocumentsByPath,
          [filePath]: {
            ...entry,
            dirty: false,
            saving: false,
            conflict: undefined,
            deletedOnDisk: false,
            lastSavedSnapshot:
              entry.lastSavedSnapshot ?? snapshotCanvasDocument(entry.document),
          },
          [copyPath]: {
            document: entry.document,
            dirty: false,
            saving: false,
            readOnly: false,
            status: "ready",
            error: null,
            lastSavedSnapshot: snapshot,
            bufferId: allocateBufferId(),
          },
        },
      }));
      await get().openCanvasFile(copyPath);
      return true;
    },

    saveDeletedCanvasBackToDisk: async (filePath) => {
      const state = get();
      const entry = state.canvasDocumentsByPath[filePath];
      if (entry === undefined || entry.readOnly) {
        return false;
      }
      set((prev) => ({
        canvasDocumentsByPath: {
          ...prev.canvasDocumentsByPath,
          [filePath]: { ...entry, saving: true, error: null },
        },
      }));
      const ok = await writeCanvasToDisk(filePath, entry.document, {
        forceUnconditional: true,
      });
      if (!ok) {
        set((prev) => {
          const latest = prev.canvasDocumentsByPath[filePath];
          return latest === undefined
            ? prev
            : {
                canvasDocumentsByPath: {
                  ...prev.canvasDocumentsByPath,
                  [filePath]: { ...latest, saving: false },
                },
              };
        });
      }
      return ok;
    },

    dismissCanvasConflict: (filePath) => {
      set((prev) => {
        const entry = prev.canvasDocumentsByPath[filePath];
        if (entry === undefined) {
          return prev;
        }
        return {
          canvasDocumentsByPath: {
            ...prev.canvasDocumentsByPath,
            [filePath]: { ...entry, conflict: undefined },
          },
        };
      });
    },

    openCanvasPanel: async (options) => {
      if (options?.filePath !== undefined && options.filePath !== null) {
        await get().openCanvasFile(options.filePath);
        return;
      }
      const state = get();
      const existingTab = activeCanvasTab(state);
      if (existingTab?.notePath !== undefined) {
        const leaf = collectWorkspaceLeaves(state.workspaceLayout.root).find(
          (item) => item.tabs.some((tab) => tab.key === existingTab.key),
        );
        if (leaf !== undefined) {
          const nextLayout = focusTabInLeaf(
            state.workspaceLayout,
            leaf.id,
            existingTab.key,
          );
          set({
            workspaceLayout: nextLayout,
            layoutHistory: {
              ...state.layoutHistory,
              present: nextLayout,
            },
          });
        }
        return;
      }
      await get().createNewCanvas("Untitled.kvcanvas");
    },

    saveGraphViewAsCanvas: async (request) => {
      const state = get();
      if (state.activeVault === null) {
        return {
          ok: false,
          error: sanitizeUserErrorMessage(
            { code: "INVALID_PATH" },
            state.locale,
          ),
        };
      }
      const normalizedName = normalizeCanvasFileName(request.fileName);
      const title = request.title.trim() || canvasTitleFromPath(normalizedName);
      let serialized: string;
      try {
        serialized = serializeCanvasDocument(request.document);
      } catch (error: unknown) {
        return {
          ok: false,
          error: sanitizeUserErrorMessage(error, state.locale),
        };
      }
      const bridge = getBridge();
      if (bridge?.createCanvas !== undefined) {
        try {
          const res = await bridge.createCanvas({
            vaultId: state.activeVault.id,
            fileName: normalizedName,
            content: serialized,
            autoRenameOnCollision: true,
            ...(state.activeNotePath !== null &&
            state.activeNotePath.startsWith("/")
              ? { activePath: state.activeNotePath }
              : {}),
            viewKind: "tree",
            placement: "active-folder",
          });
          const readBack =
            bridge.readCanvas !== undefined
              ? await readCanvasFromBridge(state.activeVault.id, res.filePath)
              : null;
          const finalDocument = readBack?.document ?? request.document;
          const finalSnapshot =
            readBack?.snapshot ?? snapshotCanvasDocument(finalDocument);
          const finalBasename =
            res.filePath.split(/[\\/]/).pop() ?? normalizedName;
          const renamed =
            finalBasename.toLowerCase() !== normalizedName.toLowerCase();
          let nextExplorerSources: readonly VaultExplorerNode[] =
            state.explorerSources;
          if (bridge.scanVaultTree !== undefined) {
            try {
              const scanned = await bridge.scanVaultTree({
                vaultId: state.activeVault.id,
              });
              nextExplorerSources = scanned.nodes;
            } catch {
              // Keep existing tree on transient scan failure.
            }
          } else {
            nextExplorerSources = insertCanvasNodeIntoTree(
              state.explorerSources,
              {
                id: `node:${res.sourceRefId}:${res.relativePath}`,
                parentId: null,
                name: finalBasename,
                path: res.filePath,
                kind: "canvas",
                status: "synced",
                sourceRefId: res.sourceRefId,
              },
              undefined,
            );
          }
          const matchingNode = findNodeForPath(
            nextExplorerSources,
            res.filePath,
          );
          set((prev) => {
            if (prev.activeVault?.id !== state.activeVault?.id) {
              return prev;
            }
            const tab = buildCanvasTab(res.filePath, title);
            const layout = ensurePanelVisible(prev.workspaceLayout, "canvas", {
              key: tab.key,
              title: tab.title,
              notePath: tab.notePath,
              closable: true,
            });
            return {
              explorerSources: nextExplorerSources,
              ...(matchingNode !== null
                ? { activeExplorerNodeId: matchingNode.id }
                : {}),
              lastCreatedItemPath: res.filePath,
              workspaceLayout: layout,
              layoutHistory: { ...prev.layoutHistory, present: layout },
              canvasDocumentsByPath: {
                ...prev.canvasDocumentsByPath,
                [res.filePath]: {
                  document: finalDocument,
                  dirty: false,
                  saving: false,
                  readOnly: false,
                  status: readBack?.status ?? "ready",
                  error: readBack?.error ?? null,
                  lastSavedSnapshot: finalSnapshot,
                  ...(readBack?.sha256 !== undefined
                    ? { lastSavedSha256: readBack.sha256 }
                    : {}),
                  sourceRefId: res.sourceRefId,
                  bufferId: allocateBufferId(),
                },
              },
            };
          });
          return { ok: true, filePath: res.filePath, renamed };
        } catch (error: unknown) {
          return {
            ok: false,
            error: sanitizeUserErrorMessage(error, state.locale),
          };
        }
      }
      const defaultSource = state.activeVault.sources.find(
        (src) => getSourceRefAccess(src) === "read-write",
      );
      const resolvedSourceRefId = defaultSource?.id ?? "notes";
      const dir = `${state.activeVault.sources[0]?.rootUri ?? "vault"}/notes`;
      const filePath = `${dir.replace(/[\\/]+$/, "")}/${normalizedName}`;
      const nodeId = `node:${resolvedSourceRefId}:${normalizedName}`;
      const nextExplorerSources = insertCanvasNodeIntoTree(
        state.explorerSources,
        {
          id: nodeId,
          parentId: null,
          name: normalizedName,
          path: filePath,
          kind: "canvas",
          status: "synced",
          sourceRefId: resolvedSourceRefId,
        },
        undefined,
      );
      set((prev) => {
        const tab = buildCanvasTab(filePath, title);
        const layout = ensurePanelVisible(prev.workspaceLayout, "canvas", {
          key: tab.key,
          title: tab.title,
          notePath: tab.notePath,
          closable: true,
        });
        return {
          explorerSources: nextExplorerSources,
          activeExplorerNodeId: nodeId,
          lastCreatedItemPath: filePath,
          workspaceLayout: layout,
          layoutHistory: { ...prev.layoutHistory, present: layout },
          canvasDocumentsByPath: {
            ...prev.canvasDocumentsByPath,
            [filePath]: {
              document: request.document,
              dirty: false,
              saving: false,
              readOnly: false,
              status: "ready",
              error: null,
              lastSavedSnapshot: snapshotCanvasDocument(request.document),
              sourceRefId: resolvedSourceRefId,
              bufferId: allocateBufferId(),
            },
          },
        };
      });
      return { ok: true, filePath, renamed: false };
    },

    exportCanvas: async (
      request: CanvasExportSaveRequestUi,
    ): Promise<CanvasExportSaveResultUi> => {
      const state = get();
      if (state.activeVault === null) {
        return {
          ok: false,
          code: "VAULT_NOT_FOUND",
          error: null,
        };
      }
      const bridge = getBridge();
      if (bridge?.exportCanvas === undefined) {
        return {
          ok: false,
          code: "EXPORT_UNAVAILABLE",
          error: null,
        };
      }
      try {
        const res = await bridge.exportCanvas({
          vaultId: state.activeVault.id,
          format: request.format,
          fileName: request.fileName,
          content: request.content,
          encoding: request.encoding,
          autoRenameOnCollision: true,
          ...(request.sourcePath !== undefined && request.sourcePath !== null
            ? { sourcePath: request.sourcePath }
            : {}),
          ...(state.activeNotePath !== null &&
          state.activeNotePath.startsWith("/")
            ? { activePath: state.activeNotePath }
            : {}),
          viewKind: "tree",
          placement: "active-folder",
        });
        let nextExplorerSources: readonly VaultExplorerNode[] =
          state.explorerSources;
        if (bridge.scanVaultTree !== undefined) {
          try {
            const scanned = await bridge.scanVaultTree({
              vaultId: state.activeVault.id,
            });
            nextExplorerSources = scanned.nodes;
          } catch {
            // Keep existing tree on transient scan failure.
          }
        } else if (res.relativePath.toLowerCase().endsWith(".kvcanvas")) {
          nextExplorerSources = insertCanvasNodeIntoTree(
            state.explorerSources,
            {
              id: `node:${res.sourceRefId}:${res.relativePath}`,
              parentId: null,
              name: res.fileName,
              path: res.filePath,
              kind: "canvas",
              status: "synced",
              sourceRefId: res.sourceRefId,
            },
            undefined,
          );
        }
        set({ explorerSources: nextExplorerSources });
        return {
          ok: true,
          filePath: res.filePath,
          fileName: res.fileName,
          renamed: res.renamed,
        };
      } catch (error: unknown) {
        const rawCode =
          error !== null && typeof error === "object"
            ? (error as { readonly code?: unknown }).code
            : undefined;
        return {
          ok: false,
          ...(typeof rawCode === "string" ? { code: rawCode } : {}),
          error: sanitizeUserErrorMessage(error, state.locale),
        };
      }
    },

    refreshSavedGraphView: async (filePath) => {
      const state = get();
      const entry = state.canvasDocumentsByPath[filePath];
      if (entry === undefined || state.activeVault === null) {
        return false;
      }
      const decoded = decodeCanvasSavedGraphViewMetadata(entry.document);
      if (decoded.status !== "valid" || decoded.metadata.mode !== "linked") {
        return false;
      }
      try {
        const bridge = getBridge();
        if (bridge?.scanVaultTree !== undefined && state.activeVault !== null) {
          try {
            await refreshExplorerTreeNonDestructive(
              bridge,
              state.activeVault.id,
            );
          } catch {
            // Keep current explorer tree when a rescan fails.
          }
        }
        const refreshed = await materializeLinkedDocument(
          entry.document,
          get(),
        );
        set((prev) => {
          if (prev.activeVault?.id !== state.activeVault?.id) {
            return prev;
          }
          const latest = prev.canvasDocumentsByPath[filePath];
          if (latest === undefined) {
            return prev;
          }
          return {
            canvasDocumentsByPath: {
              ...prev.canvasDocumentsByPath,
              [filePath]: {
                ...latest,
                document: refreshed,
                dirty: false,
                saving: false,
                error: null,
                lastSavedSnapshot: snapshotCanvasDocument(refreshed),
              },
            },
          };
        });
        return true;
      } catch (error: unknown) {
        set((prev) => {
          const latest = prev.canvasDocumentsByPath[filePath];
          if (latest === undefined) {
            return prev;
          }
          return {
            canvasDocumentsByPath: {
              ...prev.canvasDocumentsByPath,
              [filePath]: {
                ...latest,
                error: sanitizeUserErrorMessage(error, prev.locale),
              },
            },
          };
        });
        return false;
      }
    },

    refreshLinkedCanvasView: async (filePath) => {
      const state = get();
      const entry = state.canvasDocumentsByPath[filePath];
      if (entry === undefined || state.activeVault === null) {
        return false;
      }
      const decoded = decodeCanvasLinkedViewMetadata(entry.document);
      if (decoded.status !== "valid" || decoded.metadata.mode !== "linked") {
        return false;
      }
      const binding = decoded.metadata.binding;
      const t = getWorkbenchTranslations(state.locale);
      const setEntryError = (message: string | null): void => {
        set((prev) => {
          const latest = prev.canvasDocumentsByPath[filePath];
          if (latest === undefined) {
            return prev;
          }
          return {
            canvasDocumentsByPath: {
              ...prev.canvasDocumentsByPath,
              [filePath]: { ...latest, error: message },
            },
          };
        });
      };
      if (entry.dirty) {
        setEntryError(t.canvasLinkedViewRefreshDirty);
        return false;
      }
      const bridge = getBridge();
      if (bridge?.projectPluginCanvas === undefined) {
        setEntryError(t.canvasLinkedViewRefreshFailed);
        return false;
      }
      const sourcePath = findLinkedCanvasSourcePath(
        state.explorerSources,
        binding,
      );
      if (sourcePath === null) {
        setEntryError(t.canvasLinkedViewSourceUnavailable);
        return false;
      }
      const beforeSnapshot = snapshotCanvasDocument(entry.document);
      try {
        const result = await bridge.projectPluginCanvas({
          pluginId: binding.pluginId,
          viewerId: binding.viewerId,
          filePath: sourcePath,
          vaultId: state.activeVault.id,
          sourceRefId: binding.sourceRefId,
          params: binding.params,
          mode: "linked",
        });
        const validated = validateCanvasDocument(result.document);
        if (!validated.valid || validated.document === null) {
          throw new Error(
            validated.errors[0] ?? "Invalid refreshed canvas projection.",
          );
        }
        const latestState = get();
        if (latestState.activeVault?.id !== state.activeVault.id) {
          return false;
        }
        const latestEntry = latestState.canvasDocumentsByPath[filePath];
        if (
          latestEntry === undefined ||
          snapshotCanvasDocument(latestEntry.document) !== beforeSnapshot
        ) {
          setEntryError(t.canvasLinkedViewRefreshFailed);
          return false;
        }
        setEntryError(null);
        get().setCanvasDocument(filePath, validated.document);
        if (latestEntry.readOnly) {
          return true;
        }
        return await get().saveCanvasFile(filePath, validated.document);
      } catch (error: unknown) {
        setEntryError(
          sanitizeUserErrorMessage(error, state.locale) ??
            t.canvasLinkedViewRefreshFailed,
        );
        return false;
      }
    },

    handleCanvasExternalChange: async (event) => {
      const initial = get();
      if (
        initial.activeVault === null ||
        event.vaultId !== initial.activeVault.id
      ) {
        return;
      }
      const vaultId = initial.activeVault.id;
      const bridge = getBridge();
      const removedPaths = new Set<string>();
      for (const ev of event.events) {
        if (ev.action === "removed") {
          const resolved = resolveVaultExternalPath(
            initial,
            ev.sourceRefId,
            ev.canonicalPath,
          );
          if (resolved !== null) {
            removedPaths.add(resolved);
          }
        }
      }
      for (const item of event.reconcile?.changes ?? []) {
        if (item.action === "retracted" || item.action === "missing-pending") {
          const resolved = resolveVaultExternalPath(
            initial,
            item.sourceRefId,
            item.relativePath,
          );
          if (resolved !== null) {
            removedPaths.add(resolved);
          }
        }
      }
      const modifiedPaths = new Set<string>();
      for (const ev of event.events) {
        if (ev.action === "modified" || ev.action === "added") {
          const resolved = resolveVaultExternalPath(
            initial,
            ev.sourceRefId,
            ev.canonicalPath,
          );
          if (resolved !== null && !removedPaths.has(resolved)) {
            modifiedPaths.add(resolved);
          }
        }
      }
      for (const item of event.reconcile?.changes ?? []) {
        if (
          item.action === "edited" ||
          item.action === "restored" ||
          item.action === "moved-and-edited" ||
          item.action === "relocated"
        ) {
          const resolved = resolveVaultExternalPath(
            initial,
            item.sourceRefId,
            item.relativePath,
          );
          if (resolved !== null && !removedPaths.has(resolved)) {
            modifiedPaths.add(resolved);
          }
        }
      }
      for (const removedPath of removedPaths) {
        const entry = get().canvasDocumentsByPath[removedPath];
        if (entry === undefined) {
          continue;
        }
        set((prev) => {
          const latest = prev.canvasDocumentsByPath[removedPath];
          if (latest === undefined) {
            return prev;
          }
          return {
            canvasDocumentsByPath: {
              ...prev.canvasDocumentsByPath,
              [removedPath]: {
                ...latest,
                deletedOnDisk: true,
                conflict: undefined,
              },
            },
          };
        });
      }
      for (const modPath of modifiedPaths) {
        const current = get();
        if (current.activeVault?.id !== vaultId) {
          return;
        }
        const entry = current.canvasDocumentsByPath[modPath];
        if (entry === undefined) {
          continue;
        }
        if (bridge?.readCanvas === undefined) {
          if (entry.dirty) {
            set((prev) => {
              const latest = prev.canvasDocumentsByPath[modPath];
              if (latest === undefined) {
                return prev;
              }
              return {
                canvasDocumentsByPath: {
                  ...prev.canvasDocumentsByPath,
                  [modPath]: {
                    ...latest,
                    conflict: {
                      detectedAt: new Date().toISOString(),
                      source: "external-change",
                      diskExists: true,
                      diskSha256: null,
                    },
                  },
                },
              };
            });
          }
          continue;
        }
        try {
          const res = await bridge.readCanvas({ vaultId, filePath: modPath });
          const parsed = parseCanvasDocument(res.content);
          if (!parsed.valid || parsed.document === null) {
            continue;
          }
          const parsedDocument = await materializeLinkedDocument(
            parsed.document,
            get(),
          );
          const nextSnapshot = snapshotCanvasDocument(parsedDocument);
          set((prev) => {
            if (prev.activeVault?.id !== vaultId) {
              return prev;
            }
            const latest = prev.canvasDocumentsByPath[modPath];
            if (latest === undefined) {
              return prev;
            }
            const isUnchangedEcho =
              latest.deletedOnDisk !== true &&
              latest.conflict === undefined &&
              latest.lastSavedSnapshot === nextSnapshot &&
              latest.lastSavedSha256 === res.sha256;
            if (!latest.dirty) {
              if (isUnchangedEcho) {
                return prev;
              }
              const agentRunActive = Object.values(
                prev.agentSessionStatesById,
              ).some(
                (session) =>
                  session.status === "running" ||
                  session.status === "awaiting_approval",
              );
              const agentChanges = agentRunActive
                ? diffCanvasDocuments(latest.document, parsedDocument).changes
                : [];
              const changedNodeIds = agentChanges
                .filter((change) => change.kind === "node")
                .map((change) => change.id)
                .slice(0, 100);
              return {
                canvasDocumentsByPath: {
                  ...prev.canvasDocumentsByPath,
                  [modPath]: {
                    ...latest,
                    document: parsedDocument,
                    dirty: false,
                    saving: false,
                    status: "ready",
                    error: null,
                    lastSavedSnapshot: nextSnapshot,
                    lastSavedSha256: res.sha256,
                    deletedOnDisk: false,
                    conflict: undefined,
                  },
                },
                ...(agentRunActive
                  ? {
                      canvasAgentUndoByPath: {
                        ...prev.canvasAgentUndoByPath,
                        [modPath]: [
                          ...(prev.canvasAgentUndoByPath[modPath] ?? []),
                          {
                            previousDocument: latest.document,
                            label:
                              prev.locale === "zh-CN"
                                ? "撤销 Agent 画布更改"
                                : "Undo Agent canvas change",
                            changedNodeIds,
                            timestamp: new Date().toISOString(),
                          },
                        ].slice(-20),
                      },
                      canvasAgentHighlightByPath: {
                        ...prev.canvasAgentHighlightByPath,
                        [modPath]: changedNodeIds,
                      },
                    }
                  : {}),
              };
            }
            if (
              latest.lastSavedSha256 !== undefined &&
              res.sha256 === latest.lastSavedSha256
            ) {
              return prev;
            }
            return {
              canvasDocumentsByPath: {
                ...prev.canvasDocumentsByPath,
                [modPath]: {
                  ...latest,
                  deletedOnDisk: false,
                  conflict: {
                    detectedAt: new Date().toISOString(),
                    source: "external-change",
                    diskExists: true,
                    diskSha256: res.sha256,
                    diskText: res.content,
                  },
                },
              },
            };
          });
        } catch (error: unknown) {
          if (ctx.isFileMissingError(error)) {
            set((prev) => {
              const latest = prev.canvasDocumentsByPath[modPath];
              if (latest === undefined) {
                return prev;
              }
              return {
                canvasDocumentsByPath: {
                  ...prev.canvasDocumentsByPath,
                  [modPath]: { ...latest, deletedOnDisk: true },
                },
              };
            });
          }
        }
      }
      if (bridge?.scanVaultTree !== undefined) {
        try {
          await refreshExplorerTreeNonDestructive(bridge, vaultId);
        } catch {
          // Keep current explorer tree on transient scan failure.
        }
      }
    },
  };
}

function buildCanvasTab(filePath: string, title: string): PanelTabItem {
  return {
    key: `canvas:${filePath}`,
    kind: "canvas",
    title,
    notePath: filePath,
    closable: true,
  };
}

function findNodeForPath(
  nodes: readonly VaultExplorerNode[],
  filePath: string,
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.path === filePath) {
      return node;
    }
    if (node.children !== undefined) {
      const found = findNodeForPath(node.children, filePath);
      if (found !== null) {
        return found;
      }
    }
  }
  return null;
}

interface WorkspaceLeafLike {
  readonly id: string;
  readonly tabs: readonly PanelTabItem[];
  readonly activeTabKey: string;
}

function collectWorkspaceLeaves(
  node: WorkbenchState["workspaceLayout"]["root"],
): WorkspaceLeafLike[] {
  if (node.type === "leaf") {
    return [node];
  }
  return [
    ...collectWorkspaceLeaves(node.first),
    ...collectWorkspaceLeaves(node.second),
  ];
}
