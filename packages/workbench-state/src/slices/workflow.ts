import {
  applyWorkflowCommand as applyWorkflowCommandCore,
  compileWorkflowDsl,
  createEmptyWorkflowDocument,
  findWorkflowTemplate,
  parseWorkflowDocument,
  resolveWorkflowRunPolicy,
  serializeWorkflowDocument,
  snapshotWorkflowDocument,
  WorkflowHistory,
  type WorkflowCommand,
  type WorkflowDocument,
  type WorkflowDslCompileResult,
  type WorkflowJsonValue,
  type WorkflowRunRecord,
  type WorkflowRuntimeEvent,
  type WorkflowRunStatus,
} from "@kveria/workflow/core";
import { ensurePanelVisible, focusTabInLeaf } from "@kveria/panel-wm";
import type { PanelTabItem } from "@kveria/panel-wm";
import { getSourceRefAccess } from "@kveria/core";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type {
  CreateWorkflowDocumentUiOptions,
  OpenWorkflowFileOptions,
  WorkflowDocumentEntry,
  WorkflowDocumentConflictUi,
  WorkflowHistoryStatusUi,
  WorkbenchState,
} from "../store-types.ts";
import type {
  VaultExplorerNode,
  VaultExternalChangeEventUi,
} from "../types.ts";

type WorkflowSlice = Pick<
  WorkbenchState,
  | "createNewWorkflow"
  | "createWorkflowFromTemplate"
  | "openWorkflowFile"
  | "setWorkflowDocument"
  | "applyWorkflowCommand"
  | "undoWorkflowCommand"
  | "redoWorkflowCommand"
  | "applyWorkflowDsl"
  | "saveWorkflowFile"
  | "reloadWorkflowFile"
  | "resolveWorkflowConflictReloadFromDisk"
  | "resolveWorkflowConflictOverwriteDisk"
  | "resolveWorkflowConflictSaveAsCopy"
  | "saveDeletedWorkflowBackToDisk"
  | "dismissWorkflowConflict"
  | "openWorkflowPanel"
  | "refreshWorkflowRuns"
  | "startWorkflowRun"
  | "cancelWorkflowRun"
  | "pauseWorkflowRun"
  | "resumeWorkflowRun"
  | "retryWorkflowNode"
  | "runWorkflowFromHere"
  | "clearWorkflowCache"
  | "refreshWorkflowRun"
  | "handleWorkflowEvent"
  | "handleWorkflowExternalChange"
>;

const MAX_STORED_RUN_EVENTS = 400;

function workflowTitleFromPath(
  filePath: string,
  fallback = "Workflow",
): string {
  const baseName = filePath.trim().split(/[\\/]/).pop()?.trim() ?? "";
  if (baseName.length === 0) {
    return fallback;
  }
  return baseName.replace(/\.kvflow$/i, "") || fallback;
}

function normalizeWorkflowFileName(raw: string): string {
  const cleaned = raw.trim().split(/[\\/]/).pop()?.trim() ?? "";
  const base = cleaned.length > 0 ? cleaned : "Untitled.kvflow";
  return base.toLowerCase().endsWith(".kvflow") ? base : `${base}.kvflow`;
}

function posixDirname(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  return idx > 0 ? filePath.slice(0, idx) : "";
}

function resolveWorkflowIdForPath(filePath: string): string {
  const slug = workflowTitleFromPath(filePath)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return `workflow-${slug.length > 0 ? slug : "untitled"}`;
}

function safeWorkflowShaOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value)
    ? value.toLowerCase()
    : undefined;
}

function insertWorkflowNodeIntoTree(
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

function buildWorkflowTab(filePath: string, title: string): PanelTabItem {
  return {
    key: `workflow:${filePath}`,
    kind: "workflow",
    title,
    notePath: filePath,
    closable: true,
  };
}

function historySummary(history: WorkflowHistory): WorkflowHistoryStatusUi {
  return {
    canUndo: history.canUndo(),
    canRedo: history.canRedo(),
    undoLabel: history.undoLabel(),
    redoLabel: history.redoLabel(),
  };
}

function emptyRunRecord(
  runId: string,
  document: WorkflowDocument,
  seed: number,
  startedAt: string,
  inputs: Readonly<Record<string, WorkflowJsonValue>>,
): WorkflowRunRecord {
  return {
    runId,
    workflowId: document.id,
    workflowName: document.name,
    documentSha256: "",
    engineVersion: document.engineVersion,
    status: "running",
    seed,
    inputs,
    variables: {},
    policy: resolveWorkflowRunPolicy(document.runPolicy),
    startedAt,
    updatedAt: startedAt,
    finishedAt: null,
    durationMs: 0,
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
    error: null,
    output: null,
    nodeTraces: [],
    logs: [],
    checkpoint: null,
  };
}

function terminalStatusForEvent(
  event: WorkflowRuntimeEvent,
): WorkflowRunStatus | null {
  switch (event.type) {
    case "run_completed":
      return "completed";
    case "run_failed":
      return "failed";
    case "run_cancelled":
      return "cancelled";
    case "run_paused":
      return "paused";
    case "run_started":
    case "run_resumed":
      return "running";
    default:
      return null;
  }
}

/**
 * Manages `.kvflow` persistence, canonical command history, DSL import,
 * template creation, conflict recovery, and headless run orchestration state.
 *
 * @param ctx Shared workbench slice context.
 * @returns Portable workflow state actions.
 */
export function createWorkflowSlice(ctx: WorkbenchSliceContext): WorkflowSlice {
  const {
    allocateBufferId,
    get,
    getBridge,
    isFileMissingError,
    refreshExplorerTreeNonDestructive,
    resolveVaultExternalPath,
    set,
  } = ctx;

  const histories = new Map<string, WorkflowHistory>();
  const lastCompletedSaveByPath = new Map<
    string,
    { readonly sha256: string; readonly content: string }
  >();
  const runPathById = new Map<string, string>();

  const activeWorkflowTab = (
    state: WorkbenchState,
  ): PanelTabItem | undefined => {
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
      if (active?.kind === "workflow" && active.notePath !== undefined) {
        return active;
      }
    }
    for (const currentLeaf of ordered) {
      const workflowTab = currentLeaf.tabs.find(
        (tab) => tab.kind === "workflow" && tab.notePath !== undefined,
      );
      if (workflowTab !== undefined) {
        return workflowTab;
      }
    }
    return undefined;
  };

  const ensureHistory = (
    filePath: string,
    document: WorkflowDocument,
  ): WorkflowHistory => {
    let history = histories.get(filePath);
    if (history === undefined) {
      history = new WorkflowHistory(document);
      histories.set(filePath, history);
    }
    return history;
  };

  const resetHistory = (
    filePath: string,
    document: WorkflowDocument,
  ): WorkflowHistoryStatusUi => {
    const history = new WorkflowHistory(document);
    histories.set(filePath, history);
    return historySummary(history);
  };

  const readWorkflowFromBridge = async (
    vaultId: string,
    filePath: string,
  ): Promise<{
    readonly snapshot: string;
    readonly document: WorkflowDocument;
    readonly sha256?: string;
    readonly readOnly: boolean;
    readonly sourceRefId?: string;
    readonly status: "ready" | "unsupported";
    readonly error: string | null;
    readonly rawContent: string;
  } | null> => {
    const bridge = getBridge();
    if (bridge?.readWorkflow === undefined) {
      return null;
    }
    try {
      const res = await bridge.readWorkflow({ vaultId, filePath });
      const parsed = parseWorkflowDocument(res.content);
      if (!parsed.valid || parsed.document === null) {
        return {
          snapshot: "",
          document: createEmptyWorkflowDocument({
            id: resolveWorkflowIdForPath(res.filePath),
            name: workflowTitleFromPath(res.filePath),
          }),
          ...(safeWorkflowShaOrUndefined(res.sha256) !== undefined
            ? { sha256: safeWorkflowShaOrUndefined(res.sha256) }
            : {}),
          readOnly: true,
          ...(res.sourceRefId !== undefined
            ? { sourceRefId: res.sourceRefId }
            : {}),
          status: "unsupported",
          error: parsed.errors[0] ?? "Unsupported .kvflow schema.",
          rawContent: res.content,
        };
      }
      return {
        snapshot: snapshotWorkflowDocument(parsed.document),
        document: parsed.document,
        ...(safeWorkflowShaOrUndefined(res.sha256) !== undefined
          ? { sha256: safeWorkflowShaOrUndefined(res.sha256) }
          : {}),
        readOnly: res.readOnly === true,
        ...(res.sourceRefId !== undefined
          ? { sourceRefId: res.sourceRefId }
          : {}),
        status: "ready",
        error: null,
        rawContent: res.content,
      };
    } catch (error: unknown) {
      if (isFileMissingError(error)) {
        return null;
      }
      throw error;
    }
  };

  const writeWorkflowToDisk = async (
    filePath: string,
    document: WorkflowDocument,
    options: {
      readonly expectedSha256?: string | undefined;
      readonly forceUnconditional?: boolean;
    } = {},
  ): Promise<boolean> => {
    const state = get();
    const bridge = getBridge();
    let serialized: string;
    try {
      serialized = serializeWorkflowDocument(document);
    } catch (error: unknown) {
      set((prev) => ({
        workflowActionErrorByPath: {
          ...prev.workflowActionErrorByPath,
          [filePath]: sanitizeUserErrorMessage(error, prev.locale),
        },
      }));
      return false;
    }
    const snapshot = snapshotWorkflowDocument(document);
    if (bridge?.saveWorkflow !== undefined && state.activeVault !== null) {
      try {
        const saveRes = await bridge.saveWorkflow({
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
          const completed = lastCompletedSaveByPath.get(filePath);
          if (
            completed !== undefined &&
            currentSha256 !== null &&
            completed.sha256 === currentSha256 &&
            completed.content === serialized
          ) {
            set((prev) => ({
              workflowDocumentsByPath: {
                ...prev.workflowDocumentsByPath,
                [filePath]: {
                  ...(prev.workflowDocumentsByPath[filePath] ?? {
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
                  lastSavedSnapshot: snapshot,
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
              const entry = prev.workflowDocumentsByPath[filePath];
              if (entry === undefined) {
                return prev;
              }
              return {
                workflowDocumentsByPath: {
                  ...prev.workflowDocumentsByPath,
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
          const diskSnapshot = await readWorkflowFromBridge(
            state.activeVault.id,
            filePath,
          ).catch(() => null);
          set((prev) => {
            const entry = prev.workflowDocumentsByPath[filePath];
            if (entry === undefined) {
              return prev;
            }
            return {
              workflowDocumentsByPath: {
                ...prev.workflowDocumentsByPath,
                [filePath]: {
                  ...entry,
                  saving: false,
                  error: null,
                  conflict: {
                    detectedAt: new Date().toISOString(),
                    source: "save-conflict",
                    diskExists: true,
                    diskSha256: currentSha256 ?? diskSnapshot?.sha256 ?? null,
                    diskText:
                      diskSnapshot !== null ? diskSnapshot.rawContent : null,
                  },
                },
              },
            };
          });
          return false;
        }
        const nextSha =
          safeWorkflowShaOrUndefined(saveRes?.sha256) ??
          (typeof saveRes?.sha256 === "string" ? saveRes.sha256 : undefined);
        if (nextSha !== undefined) {
          lastCompletedSaveByPath.set(filePath, {
            sha256: nextSha,
            content: serialized,
          });
        }
        set((prev) => {
          const entry = prev.workflowDocumentsByPath[filePath];
          return {
            recoveryError: null,
            workflowActionErrorByPath: {
              ...prev.workflowActionErrorByPath,
              [filePath]: null,
            },
            workflowDocumentsByPath: {
              ...prev.workflowDocumentsByPath,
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
                lastSavedSnapshot: snapshot,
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
          const entry = prev.workflowDocumentsByPath[filePath];
          return {
            ...(entry !== undefined
              ? {
                  workflowDocumentsByPath: {
                    ...prev.workflowDocumentsByPath,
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
    set((prev) => {
      const entry = prev.workflowDocumentsByPath[filePath];
      return {
        recoveryError: null,
        workflowActionErrorByPath: {
          ...prev.workflowActionErrorByPath,
          [filePath]: null,
        },
        workflowDocumentsByPath: {
          ...prev.workflowDocumentsByPath,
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
            lastSavedSnapshot: snapshot,
            deletedOnDisk: false,
            conflict: undefined,
          },
        },
      };
    });
    return true;
  };

  const findPathForRun = (
    state: WorkbenchState,
    runId: string,
  ): string | null => {
    const mapped = runPathById.get(runId);
    if (mapped !== undefined) {
      return mapped;
    }
    for (const [filePath, runs] of Object.entries(state.workflowRunsByPath)) {
      if (runs.some((run) => run.runId === runId)) {
        runPathById.set(runId, filePath);
        return filePath;
      }
    }
    for (const [filePath, runIdValue] of Object.entries(
      state.workflowActiveRunIdByPath,
    )) {
      if (runIdValue === runId) {
        runPathById.set(runId, filePath);
        return filePath;
      }
    }
    return null;
  };

  return {
    createNewWorkflow: async (
      fileName = "Untitled.kvflow",
      parentDir,
      sourceRefId,
      options?: CreateWorkflowDocumentUiOptions,
    ) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const normalizedName = normalizeWorkflowFileName(fileName);
      const title = workflowTitleFromPath(
        normalizedName,
        state.locale === "zh-CN" ? "工作流" : "Workflow",
      );
      let document: WorkflowDocument;
      if (options?.content !== undefined) {
        const parsed = parseWorkflowDocument(options.content);
        document =
          parsed.valid && parsed.document !== null
            ? parsed.document
            : createEmptyWorkflowDocument({
                id: resolveWorkflowIdForPath(normalizedName),
                name: options.title ?? title,
              });
      } else {
        document = createEmptyWorkflowDocument({
          id: resolveWorkflowIdForPath(normalizedName),
          name: options?.title ?? title,
        });
      }
      const serialized = serializeWorkflowDocument(document);
      const snapshot = snapshotWorkflowDocument(document);
      const bridge = getBridge();

      if (bridge?.createWorkflow !== undefined && state.activeVault !== null) {
        try {
          const res = await bridge.createWorkflow({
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
            bridge.readWorkflow !== undefined
              ? await readWorkflowFromBridge(state.activeVault.id, res.filePath)
              : null;
          const finalDocument = readBack?.document ?? document;
          const finalSnapshot =
            readBack?.snapshot ?? snapshotWorkflowDocument(finalDocument);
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
            nextExplorerSources = insertWorkflowNodeIntoTree(
              state.explorerSources,
              {
                id: `node:${res.sourceRefId}:${res.relativePath}`,
                parentId: null,
                name: normalizedName,
                path: res.filePath,
                kind: "workflow",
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
            const tab = buildWorkflowTab(
              res.filePath,
              state.locale === "zh-CN" ? "工作流" : title,
            );
            const layout = ensurePanelVisible(
              prev.workspaceLayout,
              "workflow",
              {
                key: tab.key,
                title: tab.title,
                notePath: tab.notePath,
                closable: true,
              },
            );
            return {
              explorerSources: nextExplorerSources,
              ...(matchingNode !== null
                ? { activeExplorerNodeId: matchingNode.id }
                : {}),
              lastCreatedItemPath: res.filePath,
              workspaceLayout: layout,
              layoutHistory: { ...prev.layoutHistory, present: layout },
              workflowDocumentsByPath: {
                ...prev.workflowDocumentsByPath,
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
              workflowHistoryByPath: {
                ...prev.workflowHistoryByPath,
                [res.filePath]: resetHistory(res.filePath, finalDocument),
              },
              workflowActionErrorByPath: {
                ...prev.workflowActionErrorByPath,
                [res.filePath]: null,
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

      const defaultSource = state.activeVault.sources.find(
        (src) => getSourceRefAccess(src) === "read-write",
      );
      const resolvedSourceRefId = sourceRefId ?? defaultSource?.id ?? "notes";
      const dir =
        parentDir ??
        `${state.activeVault.sources[0]?.rootUri ?? "vault"}/notes`;
      const filePath = `${dir.replace(/[\\/]+$/, "")}/${normalizedName}`;
      const nodeId = `node:${resolvedSourceRefId}:${normalizedName}`;
      const nextExplorerSources = insertWorkflowNodeIntoTree(
        state.explorerSources,
        {
          id: nodeId,
          parentId: null,
          name: normalizedName,
          path: filePath,
          kind: "workflow",
          status: "synced",
          sourceRefId: resolvedSourceRefId,
        },
        parentDir,
      );
      set((prev) => {
        const tab = buildWorkflowTab(filePath, title);
        const layout = ensurePanelVisible(prev.workspaceLayout, "workflow", {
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
          workflowDocumentsByPath: {
            ...prev.workflowDocumentsByPath,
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
          workflowHistoryByPath: {
            ...prev.workflowHistoryByPath,
            [filePath]: resetHistory(filePath, document),
          },
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [filePath]: null,
          },
        };
      });
      return true;
    },

    createWorkflowFromTemplate: async (templateId, fileName, parentDir) => {
      const template = findWorkflowTemplate(templateId);
      if (template === undefined) {
        set((prev) => ({
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [templateId]: `Unknown workflow template "${templateId}".`,
          },
        }));
        return false;
      }
      const targetFileName =
        fileName !== undefined && fileName.trim().length > 0
          ? fileName
          : `${template.id}.kvflow`;
      return await get().createNewWorkflow(
        targetFileName,
        parentDir,
        undefined,
        {
          content: serializeWorkflowDocument(template.document),
          title: template.name,
        },
      );
    },

    openWorkflowFile: async (
      filePath: string,
      options?: OpenWorkflowFileOptions,
    ) => {
      const state = get();
      const existing = state.workflowDocumentsByPath[filePath];
      const title = workflowTitleFromPath(
        filePath,
        state.locale === "zh-CN" ? "工作流" : "Workflow",
      );
      const loadingEntry: WorkflowDocumentEntry = existing ?? {
        document: createEmptyWorkflowDocument({
          id: resolveWorkflowIdForPath(filePath),
          name: title,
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
          workflowDocumentsByPath: {
            ...prev.workflowDocumentsByPath,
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
        if (bridge?.readWorkflow !== undefined) {
          try {
            const res = await readWorkflowFromBridge(
              state.activeVault.id,
              filePath,
            );
            if (res !== null) {
              const snapshot = res.snapshot;
              set((prev) => {
                const entry = prev.workflowDocumentsByPath[filePath];
                return {
                  workflowDocumentsByPath: {
                    ...prev.workflowDocumentsByPath,
                    [filePath]: {
                      ...(entry ?? loadingEntry),
                      document: res.document,
                      dirty: false,
                      saving: false,
                      readOnly:
                        options?.readOnly === true || res.readOnly === true,
                      status: res.status,
                      error: res.error,
                      ...(res.status === "ready"
                        ? { lastSavedSnapshot: snapshot }
                        : {}),
                      ...(res.sha256 !== undefined
                        ? { lastSavedSha256: res.sha256 }
                        : {}),
                      deletedOnDisk: false,
                      conflict: undefined,
                      ...(res.sourceRefId !== undefined
                        ? { sourceRefId: res.sourceRefId }
                        : options?.sourceRefId !== undefined
                          ? { sourceRefId: options.sourceRefId }
                          : {}),
                    },
                  },
                  workflowHistoryByPath: {
                    ...prev.workflowHistoryByPath,
                    [filePath]: resetHistory(filePath, res.document),
                  },
                  workflowActionErrorByPath: {
                    ...prev.workflowActionErrorByPath,
                    [filePath]: null,
                  },
                };
              });
            } else {
              set((prev) => {
                const entry = prev.workflowDocumentsByPath[filePath];
                if (entry === undefined) {
                  return prev;
                }
                return {
                  workflowDocumentsByPath: {
                    ...prev.workflowDocumentsByPath,
                    [filePath]: {
                      ...entry,
                      status: "ready",
                      error: null,
                      deletedOnDisk: true,
                      lastSavedSnapshot: snapshotWorkflowDocument(
                        entry.document,
                      ),
                    },
                  },
                };
              });
            }
          } catch (error: unknown) {
            if (!isFileMissingError(error)) {
              set((prev) => {
                const entry = prev.workflowDocumentsByPath[filePath];
                return {
                  workflowDocumentsByPath: {
                    ...prev.workflowDocumentsByPath,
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
                const entry = prev.workflowDocumentsByPath[filePath];
                if (entry === undefined) {
                  return prev;
                }
                return {
                  workflowDocumentsByPath: {
                    ...prev.workflowDocumentsByPath,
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
            const entry = prev.workflowDocumentsByPath[filePath];
            if (entry === undefined) {
              return prev;
            }
            return {
              workflowDocumentsByPath: {
                ...prev.workflowDocumentsByPath,
                [filePath]: {
                  ...entry,
                  status: "ready",
                  error: null,
                  lastSavedSnapshot: snapshotWorkflowDocument(entry.document),
                },
              },
            };
          });
        }
      } else if (existing === undefined && state.activeVault === null) {
        set((prev) => {
          const entry = prev.workflowDocumentsByPath[filePath];
          if (entry === undefined) {
            return prev;
          }
          return {
            workflowDocumentsByPath: {
              ...prev.workflowDocumentsByPath,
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
        const tab = buildWorkflowTab(filePath, title);
        const layout = ensurePanelVisible(prev.workspaceLayout, "workflow", {
          key: tab.key,
          title: tab.title,
          notePath: tab.notePath,
          closable: true,
        });
        const matchingNode = findNodeForPath(prev.explorerSources, filePath);
        const existingEntry = prev.workflowDocumentsByPath[filePath];
        return {
          workspaceLayout: layout,
          layoutHistory: { ...prev.layoutHistory, present: layout },
          ...(matchingNode !== null
            ? { activeExplorerNodeId: matchingNode.id }
            : {}),
          ...(existingEntry !== undefined &&
          prev.workflowHistoryByPath[filePath] === undefined
            ? {
                workflowHistoryByPath: {
                  ...prev.workflowHistoryByPath,
                  [filePath]: resetHistory(filePath, existingEntry.document),
                },
              }
            : {}),
        };
      });
      return true;
    },

    setWorkflowDocument: (filePath, document, options) => {
      const snapshot = snapshotWorkflowDocument(document);
      set((prev) => {
        const existing = prev.workflowDocumentsByPath[filePath];
        const lastSavedSnapshot =
          existing?.lastSavedSnapshot ??
          (existing?.dirty === false && existing?.status === "ready"
            ? snapshotWorkflowDocument(existing.document)
            : undefined);
        const nextEntry: WorkflowDocumentEntry = {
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
        const previousHistory = histories.get(filePath);
        const shouldReset =
          options?.resetHistory === true ||
          previousHistory === undefined ||
          (existing !== undefined &&
            snapshotWorkflowDocument(previousHistory.getDocument()) !==
              snapshotWorkflowDocument(existing.document));
        const nextHistorySummary = shouldReset
          ? resetHistory(filePath, document)
          : (() => {
              previousHistory?.reset(document);
              return previousHistory !== undefined
                ? historySummary(previousHistory)
                : resetHistory(filePath, document);
            })();
        return {
          workflowDocumentsByPath: {
            ...prev.workflowDocumentsByPath,
            [filePath]: nextEntry,
          },
          workflowHistoryByPath: {
            ...prev.workflowHistoryByPath,
            [filePath]: nextHistorySummary,
          },
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [filePath]: null,
          },
        };
      });
    },

    applyWorkflowCommand: (filePath, command: WorkflowCommand, label) => {
      const state = get();
      const entry = state.workflowDocumentsByPath[filePath];
      if (entry === undefined || entry.readOnly) {
        return false;
      }
      const history = ensureHistory(filePath, entry.document);
      if (
        snapshotWorkflowDocument(history.getDocument()) !==
        snapshotWorkflowDocument(entry.document)
      ) {
        history.reset(entry.document);
      }
      let next: WorkflowDocument;
      try {
        next = history.execute(command, label);
      } catch (error: unknown) {
        set((prev) => ({
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [filePath]:
              error instanceof Error
                ? error.message
                : "Workflow command failed.",
          },
        }));
        return false;
      }
      const snapshot = snapshotWorkflowDocument(next);
      set((prev) => {
        const latest = prev.workflowDocumentsByPath[filePath];
        if (latest === undefined) {
          return prev;
        }
        const lastSavedSnapshot =
          latest.lastSavedSnapshot ??
          (latest.dirty === false && latest.status === "ready"
            ? snapshotWorkflowDocument(latest.document)
            : undefined);
        return {
          workflowDocumentsByPath: {
            ...prev.workflowDocumentsByPath,
            [filePath]: {
              ...latest,
              document: next,
              dirty:
                lastSavedSnapshot === undefined
                  ? true
                  : snapshot !== lastSavedSnapshot,
              status: "ready",
            },
          },
          workflowHistoryByPath: {
            ...prev.workflowHistoryByPath,
            [filePath]: historySummary(history),
          },
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [filePath]: null,
          },
        };
      });
      return true;
    },

    undoWorkflowCommand: (filePath) => {
      const state = get();
      const entry = state.workflowDocumentsByPath[filePath];
      const history = histories.get(filePath);
      if (entry === undefined || history === undefined || entry.readOnly) {
        return false;
      }
      if (
        snapshotWorkflowDocument(history.getDocument()) !==
        snapshotWorkflowDocument(entry.document)
      ) {
        return false;
      }
      const next = history.undo();
      if (next === null) {
        return false;
      }
      const snapshot = snapshotWorkflowDocument(next);
      set((prev) => {
        const latest = prev.workflowDocumentsByPath[filePath];
        if (latest === undefined) {
          return prev;
        }
        return {
          workflowDocumentsByPath: {
            ...prev.workflowDocumentsByPath,
            [filePath]: {
              ...latest,
              document: next,
              dirty:
                latest.lastSavedSnapshot === undefined
                  ? true
                  : snapshot !== latest.lastSavedSnapshot,
            },
          },
          workflowHistoryByPath: {
            ...prev.workflowHistoryByPath,
            [filePath]: historySummary(history),
          },
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [filePath]: null,
          },
        };
      });
      return true;
    },

    redoWorkflowCommand: (filePath) => {
      const state = get();
      const entry = state.workflowDocumentsByPath[filePath];
      const history = histories.get(filePath);
      if (entry === undefined || history === undefined || entry.readOnly) {
        return false;
      }
      if (
        snapshotWorkflowDocument(history.getDocument()) !==
        snapshotWorkflowDocument(entry.document)
      ) {
        return false;
      }
      const next = history.redo();
      if (next === null) {
        return false;
      }
      const snapshot = snapshotWorkflowDocument(next);
      set((prev) => {
        const latest = prev.workflowDocumentsByPath[filePath];
        if (latest === undefined) {
          return prev;
        }
        return {
          workflowDocumentsByPath: {
            ...prev.workflowDocumentsByPath,
            [filePath]: {
              ...latest,
              document: next,
              dirty:
                latest.lastSavedSnapshot === undefined
                  ? true
                  : snapshot !== latest.lastSavedSnapshot,
            },
          },
          workflowHistoryByPath: {
            ...prev.workflowHistoryByPath,
            [filePath]: historySummary(history),
          },
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [filePath]: null,
          },
        };
      });
      return true;
    },

    applyWorkflowDsl: (
      filePath: string,
      source: string,
    ): WorkflowDslCompileResult => {
      const result = compileWorkflowDsl(source);
      const state = get();
      const entry = state.workflowDocumentsByPath[filePath];
      if (entry === undefined) {
        return result;
      }
      if (!result.ok || result.document === null) {
        const first = result.errors[0];
        set((prev) => ({
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [filePath]:
              first !== undefined
                ? `${first.code} (line ${first.line}, column ${first.column}): ${first.message}`
                : "Workflow DSL compilation failed.",
          },
        }));
        return result;
      }
      if (entry.readOnly) {
        set((prev) => ({
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [filePath]: "Workflow document is read-only.",
          },
        }));
        return result;
      }
      const history = ensureHistory(filePath, entry.document);
      if (
        snapshotWorkflowDocument(history.getDocument()) !==
        snapshotWorkflowDocument(entry.document)
      ) {
        history.reset(entry.document);
      }
      const next = history.execute(
        { type: "document/replace", document: result.document },
        "Import workflow DSL",
      );
      const snapshot = snapshotWorkflowDocument(next);
      set((prev) => {
        const latest = prev.workflowDocumentsByPath[filePath];
        if (latest === undefined) {
          return prev;
        }
        return {
          workflowDocumentsByPath: {
            ...prev.workflowDocumentsByPath,
            [filePath]: {
              ...latest,
              document: next,
              dirty:
                latest.lastSavedSnapshot === undefined
                  ? true
                  : snapshot !== latest.lastSavedSnapshot,
              status: "ready",
            },
          },
          workflowHistoryByPath: {
            ...prev.workflowHistoryByPath,
            [filePath]: historySummary(history),
          },
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [filePath]: null,
          },
        };
      });
      return result;
    },

    saveWorkflowFile: async (filePath, document) => {
      const state = get();
      const targetPath = filePath ?? activeWorkflowTab(state)?.notePath ?? null;
      if (targetPath === null) {
        return false;
      }
      const initialEntry = state.workflowDocumentsByPath[targetPath];
      if (initialEntry === undefined || initialEntry.readOnly) {
        return false;
      }
      if (
        document !== undefined &&
        snapshotWorkflowDocument(document) !==
          snapshotWorkflowDocument(initialEntry.document)
      ) {
        get().setWorkflowDocument(targetPath, document);
      }
      const entry = get().workflowDocumentsByPath[targetPath];
      if (entry === undefined || entry.readOnly) {
        return false;
      }
      set((prev) => {
        const latest = prev.workflowDocumentsByPath[targetPath];
        return latest === undefined
          ? prev
          : {
              workflowDocumentsByPath: {
                ...prev.workflowDocumentsByPath,
                [targetPath]: { ...latest, saving: true, error: null },
              },
            };
      });
      const ok = await writeWorkflowToDisk(targetPath, entry.document, {
        ...(entry.lastSavedSha256 !== undefined
          ? { expectedSha256: entry.lastSavedSha256 }
          : {}),
      });
      if (!ok) {
        set((prev) => {
          const latest = prev.workflowDocumentsByPath[targetPath];
          return latest === undefined
            ? prev
            : {
                workflowDocumentsByPath: {
                  ...prev.workflowDocumentsByPath,
                  [targetPath]: { ...latest, saving: false },
                },
              };
        });
      }
      return ok;
    },

    reloadWorkflowFile: async (filePath) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const bridge = getBridge();
      if (bridge?.readWorkflow === undefined) {
        return false;
      }
      try {
        const res = await bridge.readWorkflow({
          vaultId: state.activeVault.id,
          filePath,
        });
        const parsed = parseWorkflowDocument(res.content);
        if (!parsed.valid || parsed.document === null) {
          set((prev) => {
            const entry = prev.workflowDocumentsByPath[filePath];
            return entry === undefined
              ? prev
              : {
                  workflowDocumentsByPath: {
                    ...prev.workflowDocumentsByPath,
                    [filePath]: {
                      ...entry,
                      status: "unsupported",
                      readOnly: true,
                      error: parsed.errors[0] ?? "Unsupported .kvflow schema.",
                    },
                  },
                };
          });
          return false;
        }
        const parsedDocument = parsed.document;
        const snapshot = snapshotWorkflowDocument(parsedDocument);
        set((prev) => {
          const entry = prev.workflowDocumentsByPath[filePath];
          return {
            recoveryError: null,
            workflowDocumentsByPath: {
              ...prev.workflowDocumentsByPath,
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
                  safeWorkflowShaOrUndefined(res.sha256) ?? res.sha256,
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
            workflowHistoryByPath: {
              ...prev.workflowHistoryByPath,
              [filePath]: resetHistory(filePath, parsedDocument),
            },
            workflowActionErrorByPath: {
              ...prev.workflowActionErrorByPath,
              [filePath]: null,
            },
          };
        });
        return true;
      } catch (error: unknown) {
        if (isFileMissingError(error)) {
          set((prev) => {
            const entry = prev.workflowDocumentsByPath[filePath];
            return entry === undefined
              ? prev
              : {
                  workflowDocumentsByPath: {
                    ...prev.workflowDocumentsByPath,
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
          set((prev) => ({
            workflowActionErrorByPath: {
              ...prev.workflowActionErrorByPath,
              [filePath]: sanitizeUserErrorMessage(error, prev.locale),
            },
          }));
        }
        return false;
      }
    },

    resolveWorkflowConflictReloadFromDisk: async (filePath) =>
      await get().reloadWorkflowFile(filePath),

    resolveWorkflowConflictOverwriteDisk: async (filePath) => {
      const state = get();
      const entry = state.workflowDocumentsByPath[filePath];
      if (entry === undefined || entry.readOnly) {
        return false;
      }
      set((prev) => ({
        workflowDocumentsByPath: {
          ...prev.workflowDocumentsByPath,
          [filePath]: { ...entry, saving: true, error: null },
        },
      }));
      const ok = await writeWorkflowToDisk(filePath, entry.document, {
        forceUnconditional: true,
      });
      if (!ok) {
        set((prev) => {
          const latest = prev.workflowDocumentsByPath[filePath];
          return latest === undefined
            ? prev
            : {
                workflowDocumentsByPath: {
                  ...prev.workflowDocumentsByPath,
                  [filePath]: { ...latest, saving: false },
                },
              };
        });
      }
      return ok;
    },

    resolveWorkflowConflictSaveAsCopy: async (filePath) => {
      const state = get();
      const entry = state.workflowDocumentsByPath[filePath];
      if (entry === undefined || state.activeVault === null) {
        return false;
      }
      const bridge = getBridge();
      const baseName = filePath.split(/[\\/]/).pop() ?? "workflow.kvflow";
      const dotIdx = baseName.lastIndexOf(".");
      const copyName =
        dotIdx > 0
          ? `${baseName.slice(0, dotIdx)}.conflict${baseName.slice(dotIdx)}`
          : `${baseName}.conflict.kvflow`;
      const parentDir = posixDirname(filePath);
      const serialized = serializeWorkflowDocument(entry.document);
      if (bridge?.createWorkflow !== undefined) {
        try {
          const res = await bridge.createWorkflow({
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
          if (bridge.readWorkflow !== undefined) {
            const readBack = await readWorkflowFromBridge(
              state.activeVault.id,
              res.filePath,
            );
            set((prev) => ({
              workflowDocumentsByPath: {
                ...prev.workflowDocumentsByPath,
                [res.filePath]: {
                  document: readBack?.document ?? entry.document,
                  dirty: false,
                  saving: false,
                  readOnly: false,
                  status: readBack?.status ?? "ready",
                  error: readBack?.error ?? null,
                  lastSavedSnapshot:
                    readBack?.snapshot ??
                    snapshotWorkflowDocument(entry.document),
                  ...(readBack?.sha256 !== undefined
                    ? { lastSavedSha256: readBack.sha256 }
                    : {}),
                  sourceRefId: res.sourceRefId,
                  bufferId: allocateBufferId(),
                },
              },
              workflowHistoryByPath: {
                ...prev.workflowHistoryByPath,
                [res.filePath]: resetHistory(
                  res.filePath,
                  readBack?.document ?? entry.document,
                ),
              },
            }));
          }
          await get().reloadWorkflowFile(filePath);
          await get().openWorkflowFile(res.filePath);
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
      const snapshot = snapshotWorkflowDocument(entry.document);
      set((prev) => ({
        workflowDocumentsByPath: {
          ...prev.workflowDocumentsByPath,
          [filePath]: {
            ...entry,
            dirty: false,
            saving: false,
            conflict: undefined,
            deletedOnDisk: false,
            lastSavedSnapshot:
              entry.lastSavedSnapshot ??
              snapshotWorkflowDocument(entry.document),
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
        workflowHistoryByPath: {
          ...prev.workflowHistoryByPath,
          [copyPath]: resetHistory(copyPath, entry.document),
        },
      }));
      await get().openWorkflowFile(copyPath);
      return true;
    },

    saveDeletedWorkflowBackToDisk: async (filePath) => {
      const state = get();
      const entry = state.workflowDocumentsByPath[filePath];
      if (entry === undefined || entry.readOnly) {
        return false;
      }
      set((prev) => ({
        workflowDocumentsByPath: {
          ...prev.workflowDocumentsByPath,
          [filePath]: { ...entry, saving: true, error: null },
        },
      }));
      const ok = await writeWorkflowToDisk(filePath, entry.document, {
        forceUnconditional: true,
      });
      if (!ok) {
        set((prev) => {
          const latest = prev.workflowDocumentsByPath[filePath];
          return latest === undefined
            ? prev
            : {
                workflowDocumentsByPath: {
                  ...prev.workflowDocumentsByPath,
                  [filePath]: { ...latest, saving: false },
                },
              };
        });
      }
      return ok;
    },

    dismissWorkflowConflict: (filePath) => {
      set((prev) => {
        const entry = prev.workflowDocumentsByPath[filePath];
        if (entry === undefined) {
          return prev;
        }
        return {
          workflowDocumentsByPath: {
            ...prev.workflowDocumentsByPath,
            [filePath]: { ...entry, conflict: undefined },
          },
        };
      });
    },

    openWorkflowPanel: async (options) => {
      if (options?.filePath !== undefined && options.filePath !== null) {
        await get().openWorkflowFile(options.filePath);
        return;
      }
      const state = get();
      const existingTab = activeWorkflowTab(state);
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
      await get().createNewWorkflow("Untitled.kvflow");
    },

    refreshWorkflowRuns: async (filePath) => {
      const state = get();
      const entry = state.workflowDocumentsByPath[filePath];
      if (entry === undefined) {
        return false;
      }
      const bridge = getBridge();
      if (bridge?.listWorkflowRuns === undefined) {
        return false;
      }
      try {
        const res = await bridge.listWorkflowRuns({
          workflowId: entry.document.id,
          limit: 50,
        });
        for (const run of res.runs) {
          runPathById.set(run.runId, filePath);
        }
        set((prev) => ({
          workflowRunsByPath: {
            ...prev.workflowRunsByPath,
            [filePath]: res.runs,
          },
        }));
        return true;
      } catch (error: unknown) {
        set((prev) => ({
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [filePath]: sanitizeUserErrorMessage(error, prev.locale),
          },
        }));
        return false;
      }
    },

    startWorkflowRun: async (filePath, inputs) => {
      const state = get();
      const entry = state.workflowDocumentsByPath[filePath];
      if (entry === undefined) {
        return null;
      }
      const bridge = getBridge();
      if (bridge?.runWorkflow === undefined) {
        set((prev) => ({
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [filePath]: "Workflow runtime bridge is unavailable.",
          },
        }));
        return null;
      }
      const pendingInvalidation =
        state.workflowPendingInvalidationByPath[filePath] ?? [];
      const invalidateAll = pendingInvalidation.includes("*");
      const invalidateNodeIds = pendingInvalidation.filter(
        (nodeId) => nodeId !== "*",
      );
      try {
        const res = await bridge.runWorkflow({
          document: entry.document,
          ...(inputs !== undefined ? { inputs } : {}),
          ...(invalidateNodeIds.length > 0 ? { invalidateNodeIds } : {}),
          ...(invalidateAll ? { useCache: false } : {}),
        });
        runPathById.set(res.runId, filePath);
        const placeholder = emptyRunRecord(
          res.runId,
          entry.document,
          res.seed,
          res.startedAt,
          inputs ?? {},
        );
        set((prev) => {
          const existingRuns = prev.workflowRunsByPath[filePath] ?? [];
          const filtered = existingRuns.filter(
            (run) => run.runId !== res.runId,
          );
          return {
            workflowRunsByPath: {
              ...prev.workflowRunsByPath,
              [filePath]: [placeholder, ...filtered],
            },
            workflowActiveRunIdByPath: {
              ...prev.workflowActiveRunIdByPath,
              [filePath]: res.runId,
            },
            workflowRunEventsById: {
              ...prev.workflowRunEventsById,
              [res.runId]: [],
            },
            workflowPendingInvalidationByPath: {
              ...prev.workflowPendingInvalidationByPath,
              [filePath]: [],
            },
            workflowActionErrorByPath: {
              ...prev.workflowActionErrorByPath,
              [filePath]: null,
            },
          };
        });
        return res.runId;
      } catch (error: unknown) {
        set((prev) => ({
          workflowActionErrorByPath: {
            ...prev.workflowActionErrorByPath,
            [filePath]: sanitizeUserErrorMessage(error, prev.locale),
          },
        }));
        return null;
      }
    },

    cancelWorkflowRun: async (runId) => {
      const bridge = getBridge();
      if (bridge?.cancelWorkflowRun === undefined) {
        return false;
      }
      try {
        const res = await bridge.cancelWorkflowRun({ runId });
        await get().refreshWorkflowRun(runId);
        return res.cancelled === true || res.status === "cancelled";
      } catch (error: unknown) {
        const path = findPathForRun(get(), runId);
        if (path !== null) {
          set((prev) => ({
            workflowActionErrorByPath: {
              ...prev.workflowActionErrorByPath,
              [path]: sanitizeUserErrorMessage(error, prev.locale),
            },
          }));
        }
        return false;
      }
    },

    pauseWorkflowRun: async (runId) => {
      const bridge = getBridge();
      if (bridge?.pauseWorkflowRun === undefined) {
        return false;
      }
      try {
        const res = await bridge.pauseWorkflowRun({ runId });
        await get().refreshWorkflowRun(runId);
        return res.paused === true || res.status === "paused";
      } catch (error: unknown) {
        const path = findPathForRun(get(), runId);
        if (path !== null) {
          set((prev) => ({
            workflowActionErrorByPath: {
              ...prev.workflowActionErrorByPath,
              [path]: sanitizeUserErrorMessage(error, prev.locale),
            },
          }));
        }
        return false;
      }
    },

    resumeWorkflowRun: async (runId, options) => {
      const bridge = getBridge();
      if (bridge?.resumeWorkflowRun === undefined) {
        return false;
      }
      const state = get();
      const path = findPathForRun(state, runId);
      const pending =
        path !== null
          ? (state.workflowPendingInvalidationByPath[path] ?? [])
          : [];
      const invalidateFromOptions = options?.invalidateNodeIds ?? [];
      const invalidateAll = pending.includes("*");
      const invalidateNodeIds = [
        ...new Set([
          ...invalidateFromOptions,
          ...pending.filter((nodeId) => nodeId !== "*"),
          ...(invalidateAll && path !== null
            ? (get().workflowDocumentsByPath[path]?.document.nodes ?? []).map(
                (node) => node.id,
              )
            : []),
        ]),
      ];
      try {
        const res = await bridge.resumeWorkflowRun({
          runId,
          ...(options?.fromFailedNode !== undefined
            ? { fromFailedNode: options.fromFailedNode }
            : {}),
          ...(invalidateNodeIds.length > 0 ? { invalidateNodeIds } : {}),
          ...(options?.document !== undefined
            ? { document: options.document }
            : {}),
        });
        if (path !== null) {
          runPathById.set(runId, path);
          set((prev) => ({
            workflowActiveRunIdByPath: {
              ...prev.workflowActiveRunIdByPath,
              [path]: runId,
            },
            workflowPendingInvalidationByPath: {
              ...prev.workflowPendingInvalidationByPath,
              [path]: [],
            },
            workflowActionErrorByPath: {
              ...prev.workflowActionErrorByPath,
              [path]: null,
            },
          }));
        }
        await get().refreshWorkflowRun(res.runId);
        return true;
      } catch (error: unknown) {
        if (path !== null) {
          set((prev) => ({
            workflowActionErrorByPath: {
              ...prev.workflowActionErrorByPath,
              [path]: sanitizeUserErrorMessage(error, prev.locale),
            },
          }));
        }
        return false;
      }
    },

    retryWorkflowNode: async (filePath, runId, nodeId) => {
      const state = get();
      const entry = state.workflowDocumentsByPath[filePath];
      if (entry === undefined) {
        return false;
      }
      const run = (state.workflowRunsByPath[filePath] ?? []).find(
        (item) => item.runId === runId,
      );
      if (run?.status === "failed") {
        return await get().resumeWorkflowRun(runId, {
          fromFailedNode: true,
          invalidateNodeIds: [nodeId],
          document: entry.document,
        });
      }
      get().clearWorkflowCache(filePath, [nodeId]);
      const nextRunId = await get().startWorkflowRun(
        filePath,
        run?.inputs ?? {},
      );
      return nextRunId !== null;
    },

    runWorkflowFromHere: async (filePath, nodeId) => {
      const entry = get().workflowDocumentsByPath[filePath];
      if (entry === undefined) {
        return null;
      }
      const reachable = new Set<string>([nodeId]);
      const queue = [nodeId];
      while (queue.length > 0) {
        const current = queue.shift() as string;
        for (const edge of entry.document.edges) {
          if (edge.source === current && !reachable.has(edge.target)) {
            reachable.add(edge.target);
            queue.push(edge.target);
          }
        }
      }
      set((prev) => ({
        workflowPendingInvalidationByPath: {
          ...prev.workflowPendingInvalidationByPath,
          [filePath]: [...reachable],
        },
      }));
      return await get().startWorkflowRun(filePath);
    },

    clearWorkflowCache: (filePath, nodeIds) => {
      set((prev) => ({
        workflowPendingInvalidationByPath: {
          ...prev.workflowPendingInvalidationByPath,
          [filePath]:
            nodeIds !== undefined && nodeIds.length > 0 ? [...nodeIds] : ["*"],
        },
        workflowActionErrorByPath: {
          ...prev.workflowActionErrorByPath,
          [filePath]: null,
        },
      }));
    },

    refreshWorkflowRun: async (runId) => {
      const bridge = getBridge();
      if (bridge?.getWorkflowRun === undefined) {
        return;
      }
      try {
        const res = await bridge.getWorkflowRun({ runId });
        if (res.run === null) {
          return;
        }
        const run = res.run;
        const state = get();
        const path = findPathForRun(state, runId);
        if (path === null) {
          return;
        }
        runPathById.set(runId, path);
        set((prev) => {
          const existingRuns = prev.workflowRunsByPath[path] ?? [];
          const hasRun = existingRuns.some((item) => item.runId === runId);
          const nextRuns = hasRun
            ? existingRuns.map((item) => (item.runId === runId ? run : item))
            : [run, ...existingRuns];
          return {
            workflowRunsByPath: {
              ...prev.workflowRunsByPath,
              [path]: nextRuns,
            },
          };
        });
      } catch {
        // Run refresh is best-effort; streamed events remain authoritative.
      }
    },

    handleWorkflowEvent: (event) => {
      const state = get();
      const path = findPathForRun(state, event.runId);
      const status = terminalStatusForEvent(event);
      set((prev) => {
        const existingEvents = prev.workflowRunEventsById[event.runId] ?? [];
        const nextEvents = [...existingEvents, event];
        if (nextEvents.length > MAX_STORED_RUN_EVENTS) {
          nextEvents.splice(0, nextEvents.length - MAX_STORED_RUN_EVENTS);
        }
        const baseState: Partial<WorkbenchState> = {
          workflowRunEventsById: {
            ...prev.workflowRunEventsById,
            [event.runId]: nextEvents,
          },
        };
        if (path === null || status === null) {
          return baseState;
        }
        const runs = prev.workflowRunsByPath[path] ?? [];
        const nextRuns = runs.map((run) => {
          if (run.runId !== event.runId) {
            return run;
          }
          const updatedAt = event.timestamp;
          return {
            ...run,
            status,
            updatedAt,
            ...(status === "completed" ||
            status === "failed" ||
            status === "cancelled"
              ? { finishedAt: updatedAt }
              : { finishedAt: null }),
            ...(event.type === "run_completed"
              ? {
                  durationMs: event.durationMs,
                  usage: event.usage,
                }
              : event.type === "run_failed" || event.type === "run_cancelled"
                ? {
                    durationMs: event.durationMs,
                    usage: event.usage,
                    error: event.error,
                  }
                : {}),
          } satisfies WorkflowRunRecord;
        });
        return {
          ...baseState,
          workflowRunsByPath: {
            ...prev.workflowRunsByPath,
            [path]: nextRuns,
          },
        };
      });
      if (
        event.type === "run_completed" ||
        event.type === "run_failed" ||
        event.type === "run_cancelled" ||
        event.type === "run_paused"
      ) {
        void get()
          .refreshWorkflowRun(event.runId)
          .catch(() => undefined);
      }
    },

    handleWorkflowExternalChange: async (event: VaultExternalChangeEventUi) => {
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
      const modifiedPaths = new Set<string>();
      for (const item of event.events) {
        const resolved = resolveVaultExternalPath(
          initial,
          item.sourceRefId,
          item.canonicalPath,
        );
        if (resolved === null) {
          continue;
        }
        const isWorkflowPath =
          resolved.toLowerCase().endsWith(".kvflow") ||
          initial.workflowDocumentsByPath[resolved] !== undefined;
        if (!isWorkflowPath) {
          continue;
        }
        if (item.action === "removed") {
          removedPaths.add(resolved);
        } else if (item.action === "modified" || item.action === "added") {
          modifiedPaths.add(resolved);
        }
      }
      for (const item of event.reconcile?.changes ?? []) {
        if (item.action !== "retracted" && item.action !== "missing-pending") {
          continue;
        }
        const resolved = resolveVaultExternalPath(
          initial,
          item.sourceRefId,
          item.relativePath,
        );
        if (
          resolved !== null &&
          initial.workflowDocumentsByPath[resolved] !== undefined
        ) {
          removedPaths.add(resolved);
        }
      }
      for (const filePath of removedPaths) {
        const entry = get().workflowDocumentsByPath[filePath];
        if (entry === undefined) {
          continue;
        }
        set((prev) => {
          const latest = prev.workflowDocumentsByPath[filePath];
          return latest === undefined
            ? prev
            : {
                workflowDocumentsByPath: {
                  ...prev.workflowDocumentsByPath,
                  [filePath]: { ...latest, deletedOnDisk: true },
                },
              };
        });
      }
      for (const filePath of modifiedPaths) {
        if (removedPaths.has(filePath)) {
          continue;
        }
        const entry = get().workflowDocumentsByPath[filePath];
        if (entry === undefined) {
          continue;
        }
        if (bridge?.readWorkflow !== undefined) {
          try {
            const res = await bridge.readWorkflow({
              vaultId,
              filePath,
            });
            const parsed = parseWorkflowDocument(res.content);
            if (!parsed.valid || parsed.document === null) {
              continue;
            }
            const externalDocument = parsed.document;
            const nextSnapshot = snapshotWorkflowDocument(externalDocument);
            set((prev) => {
              if (prev.activeVault?.id !== vaultId) {
                return prev;
              }
              const latest = prev.workflowDocumentsByPath[filePath];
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
                return {
                  workflowDocumentsByPath: {
                    ...prev.workflowDocumentsByPath,
                    [filePath]: {
                      ...latest,
                      document: externalDocument,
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
                  workflowHistoryByPath: {
                    ...prev.workflowHistoryByPath,
                    [filePath]: resetHistory(filePath, externalDocument),
                  },
                };
              }
              if (
                latest.lastSavedSha256 !== undefined &&
                res.sha256 === latest.lastSavedSha256
              ) {
                return prev;
              }
              return {
                workflowDocumentsByPath: {
                  ...prev.workflowDocumentsByPath,
                  [filePath]: {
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
            if (isFileMissingError(error)) {
              set((prev) => {
                const latest = prev.workflowDocumentsByPath[filePath];
                if (latest === undefined) {
                  return prev;
                }
                return {
                  workflowDocumentsByPath: {
                    ...prev.workflowDocumentsByPath,
                    [filePath]: { ...latest, deletedOnDisk: true },
                  },
                };
              });
            }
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

/**
 * Returns the canonical conflict marker used when exporting a conflict copy.
 *
 * @param filePath Source workflow file path.
 * @returns Conflict marker string for diagnostics.
 */
export function describeWorkflowConflictSource(
  conflict: WorkflowDocumentConflictUi | undefined,
): "external-change" | "save-conflict" | null {
  return conflict?.source ?? null;
}

/**
 * Computes the canonical set of workflow node ids reachable from a node.
 *
 * @param document Workflow document.
 * @param nodeId Starting node identifier.
 * @returns Reachable node id set including the starting node.
 */
export function collectWorkflowDownstreamNodeIds(
  document: WorkflowDocument,
  nodeId: string,
): ReadonlySet<string> {
  const reachable = new Set<string>([nodeId]);
  const queue = [nodeId];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const edge of document.edges) {
      if (edge.source === current && !reachable.has(edge.target)) {
        reachable.add(edge.target);
        queue.push(edge.target);
      }
    }
  }
  return reachable;
}

/** Applies a command directly for pure unit tests without a store. */
export function applyWorkflowCommandForState(
  document: WorkflowDocument,
  command: WorkflowCommand,
): WorkflowDocument {
  return applyWorkflowCommandCore(document, command);
}
