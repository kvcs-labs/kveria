import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  THEME_MODES,
  createTranslator,
  getSourceRefAccess,
  resolveKeybindings,
  type SourceRefAccessMode,
  type VaultManifest,
} from "@kveria/core";
import {
  collectLeaves,
  findLeafById,
  type PanelKind,
  type PanelTabItem,
} from "@kveria/panel-wm";
import {
  MarkdownEditor,
  StreamdownMathView,
  createInitialVimState,
  getEditorTranslations,
  utf8OffsetToUtf16,
  verifyK5CitationSpan,
  type VimPreviewState,
} from "@kveria/editor";
import {
  attachLinkedCanvasView,
  createEmptyCanvasDocument,
  decodeCanvasLinkedViewMetadata,
  normalizeCanvasPluginMotionDescriptors,
  serializeCanvasDocument,
  type CanvasLinkedViewBinding,
  type CanvasLinkedViewFacts,
  type CanvasPluginMotionHost,
} from "@kveria/canvas/core";
import {
  createEmptyWorkflowDocument,
  WORKFLOW_TEMPLATES,
  type WorkflowTriggerRecord,
} from "@kveria/workflow/core";
import {
  ResizeDivider,
  WorkspaceCompositor,
  formatLeafTabDisplayTitle,
  type FloatingWindowParams,
} from "./layout/index.ts";
import { EbookReader, MultimodalReader } from "@kveria/reader";
import type { WorkbenchState } from "./store.ts";
import { AgentTerminalDrawer } from "@kveria/terminal";
import {
  AgentChatPanel,
  CanvasPanel,
  CommandPaletteDialog,
  ContextInspectorPanel,
  DocumentInspectorPanel,
  DropImportStatusBanner,
  EvidenceInspector,
  ExternalDropOverlay,
  EmojiAvatarPicker,
  IconBookOpen,
  IconClose,
  IconCommand,
  IconExternalWindow,
  IconFileText,
  FileTypeIcon,
  IconFolder,
  IconFolderOpen,
  IconInspector,
  IconLayers,
  IconNetwork,
  IconPalette,
  IconPlus,
  IconSave,
  IconSearch,
  IconSettings,
  IconShield,
  IconSidebar,
  IconSplitHorizontal,
  IconSplitVertical,
  IconTerminal,
  IconUndo,
  IconWindowMaximize,
  IconWindowMinimize,
  IconWindowRestore,
  IconWorkflow,
  L1ExtractionConsentDialog,
  LinkUpdateToastBanner,
  MapFoldersDialog,
  NoteSyncBanner,
  PluginCustomPanelViewer,
  ProfileAvatarBadge,
  RecoveryBar,
  SettingsDialog,
  VaultExplorer,
  VaultFileOpsDialogs,
  VaultGraphView,
  VaultGrepDialog,
  WorkflowPanel,
  computeNoteStatistics,
  dispatchDroppedFiles,
  getCanvasTranslations,
  getKveriaBridge,
  getWorkflowUiTranslations,
  getVaultGraphTranslations,
  getWorkbenchTranslations,
  openExternalUrlSafely,
  resolveActivePluginThemeState,
  resolveActiveExtractionProvider,
  resolvePluginViewerTarget,
  useExternalFileDrop,
  type ActivePluginFileViewerEntryUi,
  type CanvasPanelStatus,
  type CommandPaletteActionItem,
  type DroppedFileEntry,
  type VaultExplorerNode,
} from "./workbench/index.ts";
import { PluginCanvasProjectionSurface } from "./plugin-canvas-projection.tsx";
import {
  buildWorkbenchPluginCanvasRegistry,
  createWorkbenchPluginCanvasMediaResolver,
  createWorkbenchPluginCanvasSandboxHost,
} from "./plugin-canvas-runtime.ts";

function linkedProjectionFileName(
  relativePath: string,
  mode: "linked" | "snapshot",
): string {
  const base =
    relativePath
      .split("/")
      .pop()
      ?.replace(/\.[^.]+$/, "")
      .replace(/[^A-Za-z0-9._ -]+/g, "-")
      .trim()
      .slice(0, 96) || "canvas";
  return `${base}.${mode === "snapshot" ? "snapshot" : "linked"}.kvcanvas`;
}

function resolveLinkedCanvasSourcePath(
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

/** Props accepted by the portable hybrid `CanvasWorkbenchSurface`. */
interface CanvasWorkbenchSurfaceProps {
  readonly state: WorkbenchState;
  readonly filePath: string | null;
  readonly title: string;
}

function resolveCanvasWorkbenchStatus(
  entry: WorkbenchState["canvasDocumentsByPath"][string] | undefined,
): CanvasPanelStatus {
  if (entry === undefined) {
    return "loading";
  }
  switch (entry.status) {
    case "ready":
      return "ready";
    case "unsupported":
      return "unsupported";
    case "error":
      return "error";
    default:
      return "loading";
  }
}

/**
 * Desktop composition wrapper binding a portable `CanvasPanel` to workbench
 * state persistence, conflict actions, and Vault resource navigation.
 */
function CanvasWorkbenchSurface({
  state,
  filePath,
  title,
}: CanvasWorkbenchSurfaceProps): ReactNode {
  const entry =
    filePath !== null ? state.canvasDocumentsByPath[filePath] : undefined;
  const openCanvasFile = state.openCanvasFile;
  useEffect(() => {
    if (filePath === null || entry !== undefined) {
      return;
    }
    if (state.hydrated && state.activeVault !== null) {
      void openCanvasFile(filePath);
    }
  }, [filePath, entry, state.hydrated, state.activeVault, openCanvasFile]);
  const document =
    entry?.document ??
    createEmptyCanvasDocument({
      id: "canvas-pending",
      title,
    });
  const status = resolveCanvasWorkbenchStatus(entry);
  const conflict = entry?.conflict;
  const explorerNode =
    filePath !== null
      ? findExplorerNodeByPath(state.explorerSources, filePath)
      : null;
  const motionHost = useMemo<CanvasPluginMotionHost>(() => {
    const entries = state.activePluginContributions.motionNodes ?? [];
    return {
      nodes: normalizeCanvasPluginMotionDescriptors(entries),
      invoke: async (request) => {
        const bridge = getKveriaBridge();
        if (bridge?.invokePluginMotionNode === undefined) {
          throw new Error("Plugin motion host is unavailable.");
        }
        return await bridge.invokePluginMotionNode(request);
      },
    };
  }, [state.activePluginContributions.motionNodes]);
  const pluginCanvasRuntime = useMemo(
    () =>
      buildWorkbenchPluginCanvasRegistry(
        state.activePluginContributions.canvasNodes ?? [],
      ),
    [state.activePluginContributions.canvasNodes],
  );
  const pluginCanvasSandboxHost = useMemo(
    () =>
      createWorkbenchPluginCanvasSandboxHost({
        conversion: pluginCanvasRuntime,
        vaultId: state.activeVault?.id ?? null,
        explorerSources: state.explorerSources,
        vaultMountReport: state.vaultMountReport,
        activeVaultSources: state.activeVault?.sources,
      }),
    [
      pluginCanvasRuntime,
      state.activeVault?.id,
      state.activeVault?.sources,
      state.explorerSources,
      state.vaultMountReport,
    ],
  );
  const pluginCanvasMediaResolver = useMemo(
    () =>
      createWorkbenchPluginCanvasMediaResolver({
        conversion: pluginCanvasRuntime,
        vaultId: state.activeVault?.id ?? null,
        explorerSources: state.explorerSources,
        vaultMountReport: state.vaultMountReport,
        activeVaultSources: state.activeVault?.sources,
      }),
    [
      pluginCanvasRuntime,
      state.activeVault?.id,
      state.activeVault?.sources,
      state.explorerSources,
      state.vaultMountReport,
    ],
  );
  const decodedLinkedView = useMemo(
    () => decodeCanvasLinkedViewMetadata(document),
    [document],
  );
  const linkedViewMetadata =
    decodedLinkedView.status === "valid" ? decodedLinkedView.metadata : null;
  const linkedBindingKey =
    linkedViewMetadata !== null
      ? JSON.stringify(linkedViewMetadata.binding)
      : "";
  const [linkedFacts, setLinkedFacts] = useState<
    CanvasLinkedViewFacts | undefined
  >(undefined);
  const [linkedRefreshing, setLinkedRefreshing] = useState(false);
  useEffect(() => {
    if (linkedViewMetadata === null || state.activeVault === null) {
      setLinkedFacts(undefined);
      return;
    }
    let cancelled = false;
    const binding = linkedViewMetadata.binding;
    const viewerEntry = state.activePluginContributions.fileViewers.find(
      (item) =>
        item.pluginId === binding.pluginId &&
        item.viewer.id === binding.viewerId,
    );
    const sourceRefAllowed =
      viewerEntry === undefined ||
      viewerEntry.allowedSourceRefIds === undefined ||
      viewerEntry.allowedSourceRefIds.includes(binding.sourceRefId);
    const pluginActive = viewerEntry !== undefined && sourceRefAllowed;
    const projectionAvailable =
      pluginActive && viewerEntry.viewer.panelKind === "canvas-projection";
    const applyFacts = (
      sourceExists: boolean,
      sourceSha256?: string | null,
    ): void => {
      if (cancelled) {
        return;
      }
      setLinkedFacts({
        sourceExists,
        ...(sourceSha256 !== undefined ? { sourceSha256 } : {}),
        pluginActive,
        projectionAvailable,
      });
    };
    const sourcePath = resolveLinkedCanvasSourcePath(
      state.explorerSources,
      binding,
    );
    if (sourcePath === null) {
      applyFacts(false, null);
      return () => {
        cancelled = true;
      };
    }
    const bridge = getKveriaBridge();
    if (bridge?.readNote === undefined) {
      applyFacts(true);
      return () => {
        cancelled = true;
      };
    }
    void bridge
      .readNote({ vaultId: state.activeVault.id, filePath: sourcePath })
      .then(
        (res) => {
          applyFacts(
            true,
            typeof res.sha256 === "string" ? res.sha256 : undefined,
          );
        },
        () => {
          applyFacts(false, null);
        },
      );
    return () => {
      cancelled = true;
    };
    // linkedBindingKey captures the binding identity deterministically.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    linkedBindingKey,
    state.activeVault?.id,
    state.activePluginContributions.fileViewers,
    state.explorerSources,
  ]);
  return (
    <CanvasPanel
      filePath={filePath}
      title={title}
      document={document}
      locale={state.locale}
      canvasConfig={state.appearance.canvas}
      graphConfig={state.appearance.graph}
      motionHost={motionHost}
      nodeRegistry={pluginCanvasRuntime.registry}
      sandboxHost={pluginCanvasSandboxHost}
      resolveMediaUrl={pluginCanvasMediaResolver}
      status={status}
      statusMessage={entry?.error ?? null}
      readOnly={
        entry?.readOnly === true || explorerNode?.access === "read-only"
      }
      dirty={entry?.dirty === true}
      saving={entry?.saving === true}
      conflict={conflict ?? null}
      deletedOnDisk={entry?.deletedOnDisk === true}
      saveError={
        linkedViewMetadata === null &&
        entry?.error !== null &&
        entry?.error !== undefined &&
        entry.status === "ready"
          ? entry.error
          : null
      }
      {...(linkedViewMetadata !== null
        ? {
            linkedView: {
              ...(linkedFacts !== undefined ? { facts: linkedFacts } : {}),
              refreshing: linkedRefreshing,
              ...(entry?.error !== null && entry?.error !== undefined
                ? { errorMessage: entry.error }
                : {}),
              onRefresh: async () => {
                if (filePath === null || linkedRefreshing) {
                  return;
                }
                setLinkedRefreshing(true);
                try {
                  await state.refreshLinkedCanvasView(filePath);
                } finally {
                  setLinkedRefreshing(false);
                }
              },
              onSaveSnapshot: async (current, metadata) => {
                const attached = attachLinkedCanvasView(current, {
                  mode: "snapshot",
                  binding: metadata.binding,
                });
                const content = serializeCanvasDocument(attached);
                await state.createNewCanvas(
                  linkedProjectionFileName(
                    metadata.binding.relativePath,
                    "snapshot",
                  ),
                  undefined,
                  metadata.binding.sourceRefId,
                  { content },
                );
              },
              onSaveLinkedView: async (current, metadata) => {
                const attached = attachLinkedCanvasView(current, {
                  mode: "linked",
                  binding: metadata.binding,
                });
                const content = serializeCanvasDocument(attached);
                await state.createNewCanvas(
                  linkedProjectionFileName(
                    metadata.binding.relativePath,
                    "linked",
                  ),
                  undefined,
                  metadata.binding.sourceRefId,
                  { content },
                );
              },
            },
          }
        : {})}
      {...(explorerNode !== null
        ? {
            defaultReference: {
              sourceRefId: explorerNode.sourceRefId,
              path: explorerNode.name,
            },
          }
        : {})}
      onChange={(nextDocument) => {
        if (filePath !== null) {
          state.setCanvasDocument(filePath, nextDocument);
        }
      }}
      onRequestSave={async (nextDocument) => {
        if (filePath !== null) {
          await state.saveCanvasFile(filePath, nextDocument);
        }
      }}
      onReloadFromDisk={() => {
        if (filePath !== null) {
          void state.resolveCanvasConflictReloadFromDisk(filePath);
        }
      }}
      onOverwriteDisk={async () => {
        if (filePath !== null) {
          await state.resolveCanvasConflictOverwriteDisk(filePath);
        }
      }}
      onSaveAsCopy={async () => {
        if (filePath !== null) {
          await state.resolveCanvasConflictSaveAsCopy(filePath);
        }
      }}
      onSaveDeletedBack={async () => {
        if (filePath !== null) {
          await state.saveDeletedCanvasBackToDisk(filePath);
        }
      }}
      onDismissConflict={() => {
        if (filePath !== null) {
          state.dismissCanvasConflict(filePath);
        }
      }}
      onRefreshSavedGraphView={() => {
        if (filePath !== null) {
          void state.refreshSavedGraphView(filePath);
        }
      }}
      exportDialogOpen={state.canvasExportDialogOpen}
      onExportDialogOpenChange={(open) => {
        state.setCanvasExportDialogOpen(open);
      }}
      onExportCanvas={async (request) => {
        return await state.exportCanvas({
          ...request,
          sourcePath: filePath,
        });
      }}
      highlightedNodeIds={
        filePath !== null
          ? (state.canvasAgentHighlightByPath[filePath] ?? [])
          : []
      }
      agentUndoAvailable={
        filePath !== null &&
        (state.canvasAgentUndoByPath[filePath]?.length ?? 0) > 0
      }
      {...(filePath !== null &&
      (state.canvasAgentUndoByPath[filePath]?.length ?? 0) > 0
        ? {
            agentUndoLabel:
              state.canvasAgentUndoByPath[filePath]![
                state.canvasAgentUndoByPath[filePath]!.length - 1
              ]!.label,
          }
        : {})}
      onUndoAgentChange={async () => {
        if (filePath !== null) {
          await state.undoCanvasAgentChange(filePath);
        }
      }}
      onSelectionChange={(selection) => {
        if (filePath !== null) {
          state.setCanvasSelectionSummary(filePath, selection);
        }
      }}
      onAskAgentAboutSelection={(selection) => {
        if (filePath !== null) {
          state.askAgentAboutCanvasSelection(filePath, selection, {
            ...(title.length > 0 ? { title } : {}),
            ...(entry?.sourceRefId !== undefined
              ? { sourceRefId: entry.sourceRefId }
              : {}),
          });
        }
      }}
      onImportCanvas={async (imported) => {
        const baseName =
          imported.fileName.trim().length > 0
            ? imported.fileName
            : "Imported.canvas";
        const targetName = baseName.toLowerCase().endsWith(".canvas")
          ? `${baseName.slice(0, -".canvas".length)}.kvcanvas`
          : baseName.toLowerCase().endsWith(".kvcanvas")
            ? baseName
            : `${baseName}.kvcanvas`;
        try {
          const ok = await state.createNewCanvas(
            targetName,
            undefined,
            undefined,
            { content: serializeCanvasDocument(imported.document) },
          );
          return ok
            ? { ok: true, fileName: targetName }
            : { ok: false, error: null, code: "IMPORT_FAILED" };
        } catch {
          return { ok: false, error: null, code: "IMPORT_FAILED" };
        }
      }}
      onOpenResource={(reference) => {
        const direct = findExplorerNodeByPath(
          state.explorerSources,
          reference.path,
        );
        if (direct !== null) {
          state.selectExplorerNode(direct.id);
          return;
        }
        const match = flattenLeafNodes(state.explorerSources).find(
          (node) =>
            node.sourceRefId === reference.sourceRefId &&
            (node.path.replace(/\\/g, "/").endsWith(`/${reference.path}`) ||
              node.name === reference.path.split("/").pop()),
        );
        if (match !== undefined) {
          state.selectExplorerNode(match.id);
        }
      }}
    />
  );
}

/** Props accepted by the portable hybrid `WorkflowWorkbenchSurface`. */
interface WorkflowWorkbenchSurfaceProps {
  readonly state: WorkbenchState;
  readonly filePath: string | null;
  readonly title: string;
}

function resolveWorkflowWorkbenchStatus(
  entry: WorkbenchState["workflowDocumentsByPath"][string] | undefined,
): "loading" | "ready" | "error" | "unsupported" {
  if (entry === undefined) {
    return "loading";
  }
  return entry.status;
}

/**
 * Desktop composition wrapper binding the portable React Flow `WorkflowPanel`
 * to workbench-state `.kvflow` persistence, canonical history, run controls,
 * trace state, and conflict recovery.
 */
function WorkflowWorkbenchSurface({
  state,
  filePath,
  title,
}: WorkflowWorkbenchSurfaceProps): ReactNode {
  const entry =
    filePath !== null ? state.workflowDocumentsByPath[filePath] : undefined;
  const openWorkflowFile = state.openWorkflowFile;
  useEffect(() => {
    if (filePath === null || entry !== undefined) {
      return;
    }
    if (state.hydrated && state.activeVault !== null) {
      void openWorkflowFile(filePath);
    }
  }, [filePath, entry, state.hydrated, state.activeVault, openWorkflowFile]);
  useEffect(() => {
    if (
      filePath !== null &&
      entry !== undefined &&
      entry.status === "ready" &&
      state.activeVault !== null
    ) {
      void state.refreshWorkflowRuns(filePath);
    }
    // Refresh persisted runs whenever the opened workflow document changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, entry?.document.id, state.activeVault?.id]);
  const document =
    entry?.document ??
    createEmptyWorkflowDocument({
      id: "workflow-pending",
      name: title,
    });
  const [triggers, setTriggers] = useState<readonly WorkflowTriggerRecord[]>(
    [],
  );
  const workflowIdForTriggers = entry?.document.id ?? null;
  const refreshTriggers = async (): Promise<boolean> => {
    const bridge = getKveriaBridge();
    if (
      workflowIdForTriggers === null ||
      bridge?.listWorkflowTriggers === undefined
    ) {
      setTriggers([]);
      return false;
    }
    try {
      const res = await bridge.listWorkflowTriggers({
        workflowId: workflowIdForTriggers,
      });
      setTriggers(res.triggers);
      return true;
    } catch {
      return false;
    }
  };
  useEffect(() => {
    if (
      filePath === null ||
      entry?.status !== "ready" ||
      state.activeVault === null
    ) {
      setTriggers([]);
      return;
    }
    let cancelled = false;
    const bridge = getKveriaBridge();
    if (bridge?.listWorkflowTriggers === undefined) {
      setTriggers([]);
      return;
    }
    void bridge
      .listWorkflowTriggers({ workflowId: document.id })
      .then((res) => {
        if (!cancelled) {
          setTriggers(res.triggers);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTriggers([]);
        }
      });
    return () => {
      cancelled = true;
    };
    // Refresh triggers when the active document or Vault changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, entry?.status, entry?.document.id, state.activeVault?.id]);
  const explorerNode =
    filePath !== null
      ? findExplorerNodeByPath(state.explorerSources, filePath)
      : null;
  return (
    <WorkflowPanel
      filePath={filePath}
      title={title}
      document={document}
      locale={state.locale}
      status={resolveWorkflowWorkbenchStatus(entry)}
      statusMessage={entry?.error ?? null}
      readOnly={
        entry?.readOnly === true || explorerNode?.access === "read-only"
      }
      dirty={entry?.dirty === true}
      saving={entry?.saving === true}
      conflict={entry?.conflict ?? null}
      deletedOnDisk={entry?.deletedOnDisk === true}
      saveError={
        entry?.error !== null &&
        entry?.error !== undefined &&
        entry.status === "ready"
          ? entry.error
          : null
      }
      actionError={
        filePath !== null
          ? (state.workflowActionErrorByPath[filePath] ?? null)
          : null
      }
      history={
        filePath !== null ? state.workflowHistoryByPath[filePath] : undefined
      }
      runs={filePath !== null ? (state.workflowRunsByPath[filePath] ?? []) : []}
      activeRunId={
        filePath !== null
          ? (state.workflowActiveRunIdByPath[filePath] ?? null)
          : null
      }
      runEventsById={state.workflowRunEventsById}
      triggers={triggers}
      onRefreshTriggers={async () => {
        await refreshTriggers();
      }}
      onCreateTrigger={async (input) => {
        const bridge = getKveriaBridge();
        if (bridge?.createWorkflowTrigger === undefined) {
          throw new Error("Workflow trigger bridge is unavailable.");
        }
        const result = await bridge.createWorkflowTrigger({
          document,
          kind: input.kind,
          ...(input.name !== undefined ? { name: input.name } : {}),
          config: input.config,
        });
        await refreshTriggers();
        return result;
      }}
      onPauseTrigger={async (triggerId) => {
        const bridge = getKveriaBridge();
        if (bridge?.pauseWorkflowTrigger === undefined) {
          return false;
        }
        await bridge.pauseWorkflowTrigger({ triggerId });
        return await refreshTriggers();
      }}
      onResumeTrigger={async (triggerId) => {
        const bridge = getKveriaBridge();
        if (bridge?.resumeWorkflowTrigger === undefined) {
          return false;
        }
        await bridge.resumeWorkflowTrigger({ triggerId });
        return await refreshTriggers();
      }}
      onDeleteTrigger={async (triggerId) => {
        const bridge = getKveriaBridge();
        if (bridge?.deleteWorkflowTrigger === undefined) {
          return false;
        }
        await bridge.deleteWorkflowTrigger({ triggerId });
        return await refreshTriggers();
      }}
      onCancelTriggerRuns={async (triggerId) => {
        const bridge = getKveriaBridge();
        if (bridge?.cancelWorkflowTriggerRuns === undefined) {
          return false;
        }
        await bridge.cancelWorkflowTriggerRuns({ triggerId });
        return await refreshTriggers();
      }}
      onApplyCommand={(command, label) =>
        filePath !== null
          ? state.applyWorkflowCommand(filePath, command, label)
          : false
      }
      onUndo={() =>
        filePath !== null ? state.undoWorkflowCommand(filePath) : false
      }
      onRedo={() =>
        filePath !== null ? state.redoWorkflowCommand(filePath) : false
      }
      onSave={async (nextDocument) => {
        if (filePath !== null) {
          await state.saveWorkflowFile(filePath, nextDocument);
        }
      }}
      onImportDsl={(source) =>
        filePath !== null
          ? state.applyWorkflowDsl(filePath, source)
          : {
              ok: false,
              document: null,
              canonicalJson: null,
              errors: [
                {
                  code: "DSL_VALIDATION_ERROR",
                  message: "Workflow file path is unavailable.",
                  line: 1,
                  column: 1,
                },
              ],
              warnings: [],
            }
      }
      onReloadFromDisk={() => {
        if (filePath !== null) {
          void state.resolveWorkflowConflictReloadFromDisk(filePath);
        }
      }}
      onOverwriteDisk={async () => {
        if (filePath !== null) {
          await state.resolveWorkflowConflictOverwriteDisk(filePath);
        }
      }}
      onSaveAsCopy={async () => {
        if (filePath !== null) {
          await state.resolveWorkflowConflictSaveAsCopy(filePath);
        }
      }}
      onSaveDeletedBack={async () => {
        if (filePath !== null) {
          await state.saveDeletedWorkflowBackToDisk(filePath);
        }
      }}
      onDismissConflict={() => {
        if (filePath !== null) {
          state.dismissWorkflowConflict(filePath);
        }
      }}
      onRun={async (inputs) =>
        filePath !== null
          ? await state.startWorkflowRun(filePath, inputs)
          : null
      }
      onCancelRun={async (runId) => await state.cancelWorkflowRun(runId)}
      onPauseRun={async (runId) => await state.pauseWorkflowRun(runId)}
      onResumeRun={async (runId) => await state.resumeWorkflowRun(runId)}
      onRetryNode={async (runId, nodeId) =>
        filePath !== null
          ? await state.retryWorkflowNode(filePath, runId, nodeId)
          : false
      }
      onRunFromHere={async (nodeId) =>
        filePath !== null
          ? await state.runWorkflowFromHere(filePath, nodeId)
          : null
      }
      onClearCache={(nodeIds) => {
        if (filePath !== null) {
          state.clearWorkflowCache(filePath, nodeIds);
        }
      }}
      onRefreshRuns={async () =>
        filePath !== null ? await state.refreshWorkflowRuns(filePath) : false
      }
    />
  );
}

/** Props accepted by `WorkbenchShell`. */
export interface WorkbenchShellProps {
  readonly state: WorkbenchState;
}

function matchesShortcutChord(
  event: globalThis.KeyboardEvent,
  chord: string,
): boolean {
  const parts = chord
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return false;
  }

  let needMod = false;
  let needCtrl = false;
  let needAlt = false;
  let needShift = false;
  let needMeta = false;
  let keyToken = "";

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "mod" || lower === "cmdorctrl") {
      needMod = true;
    } else if (lower === "ctrl" || lower === "control") {
      needCtrl = true;
    } else if (lower === "alt" || lower === "option") {
      needAlt = true;
    } else if (lower === "shift") {
      needShift = true;
    } else if (lower === "meta" || lower === "cmd" || lower === "super") {
      needMeta = true;
    } else {
      keyToken = part.toLowerCase();
    }
  }

  if (keyToken.length === 0) {
    return false;
  }

  const hasMod = event.ctrlKey || event.metaKey;
  if (needMod && !hasMod) {
    return false;
  }
  if (!needMod && !needCtrl && !needMeta && (event.ctrlKey || event.metaKey)) {
    return false;
  }
  if (needCtrl && !event.ctrlKey) {
    return false;
  }
  if (needMeta && !event.metaKey) {
    return false;
  }
  if (event.altKey !== needAlt) {
    return false;
  }
  if (event.shiftKey !== needShift) {
    return false;
  }

  return event.key.toLowerCase() === keyToken;
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  const element = target as {
    readonly tagName?: string;
    readonly isContentEditable?: boolean;
    readonly closest?: (selector: string) => unknown;
  } | null;
  if (element === null || typeof element !== "object") {
    return false;
  }
  if (
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT" ||
    element.isContentEditable === true
  ) {
    return true;
  }
  if (typeof element.closest === "function") {
    return (
      element.closest(
        '[contenteditable="true"], [role="textbox"], [role="combobox"], [role="listbox"], [role="menu"]',
      ) !== null
    );
  }
  return false;
}

function hasOpenModalSurface(): boolean {
  if (
    typeof document === "undefined" ||
    typeof document.querySelector !== "function"
  ) {
    return false;
  }
  try {
    if (
      document.querySelector(
        'dialog[open], [role="dialog"], [role="alertdialog"]',
      ) !== null
    ) {
      return true;
    }
  } catch {
    return true;
  }
  try {
    if (document.querySelector("[popover]:popover-open") !== null) {
      return true;
    }
  } catch {
    // Ignore unsupported popover selector in non-browser test environments.
  }
  return false;
}

function isActiveReaderTab(state: WorkbenchState): boolean {
  const focused =
    findLeafById(
      state.workspaceLayout.root,
      state.workspaceLayout.focusedLeafId,
    ) ??
    collectLeaves(state.workspaceLayout.root)[0] ??
    null;
  if (focused === null) {
    return false;
  }
  const activeTab = focused.tabs.find(
    (tab) => tab.key === focused.activeTabKey,
  );
  return activeTab?.kind === "reader";
}

function findExplorerNodeByPath(
  nodes: readonly VaultExplorerNode[],
  targetPath: string,
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.path === targetPath) {
      return node;
    }
    if (node.children !== undefined) {
      const match = findExplorerNodeByPath(node.children, targetPath);
      if (match !== null) {
        return match;
      }
    }
  }
  return null;
}

function flattenLeafNodes(
  nodes: readonly VaultExplorerNode[],
): readonly VaultExplorerNode[] {
  const out: VaultExplorerNode[] = [];
  for (const node of nodes) {
    if (node.kind !== "folder") {
      out.push(node);
    }
    if (node.children !== undefined) {
      out.push(...flattenLeafNodes(node.children));
    }
  }
  return out;
}

function buildSourceAccessById(
  vault: VaultManifest | null,
): Readonly<Record<string, SourceRefAccessMode>> {
  if (vault === null) {
    return {};
  }
  const map: Record<string, SourceRefAccessMode> = {};
  for (const src of vault.sources) {
    map[src.id] = getSourceRefAccess(src);
  }
  return map;
}

function countExplorerWarnings(nodes: readonly VaultExplorerNode[]): number {
  let count = 0;
  for (const node of nodes) {
    if (node.status !== "synced" && node.status !== "offline") {
      count += 1;
    }
    if (node.children !== undefined) {
      count += countExplorerWarnings(node.children);
    }
  }
  return count;
}

function renderPanelKindIcon(kind: PanelKind): ReactNode {
  switch (kind) {
    case "graph":
      return <IconNetwork size={13} />;
    case "canvas":
      return <IconPalette size={13} />;
    case "workflow":
      return <IconWorkflow size={13} />;
    case "reader":
      return <IconBookOpen size={13} />;
    case "evidence":
      return <IconShield size={13} />;
    case "terminal":
      return <IconTerminal size={13} />;
    case "agents":
      return <IconLayers size={13} />;
    case "explorer":
      return <IconFolder size={13} />;
    case "inspector":
      return <IconInspector size={13} />;
    case "notes":
    default:
      return <IconFileText size={13} />;
  }
}

interface ReaderSurfaceProps {
  readonly state: WorkbenchState;
  readonly isFullscreen: boolean;
  readonly onToggleFullscreen: () => void;
}

function ReaderSurface({
  state,
  isFullscreen,
  onToggleFullscreen,
}: ReaderSurfaceProps): ReactNode {
  const ebookMode =
    state.readerBook !== null || state.readerEbookErrorCode !== null;
  if (ebookMode) {
    return (
      <EbookReader
        key={state.readerDocId ?? state.readerSourcePath ?? "ebook"}
        locale={state.locale}
        book={state.readerBook}
        title={state.readerSourcePath?.split(/[\\/]/).pop() ?? undefined}
        chapterIndex={state.readerBookChapterIndex}
        errorMessage={state.readerErrorMessage}
        isFullscreen={isFullscreen}
        onToggleFullscreen={onToggleFullscreen}
        onChapterChange={(chapterIndex) =>
          state.setReaderBookChapterIndex(chapterIndex)
        }
      />
    );
  }
  return (
    <MultimodalReader
      locale={state.locale}
      docId={state.readerDocId ?? undefined}
      sourcePath={state.readerSourcePath ?? undefined}
      pages={state.readerPages}
      anchors={state.readerAnchors}
      annotations={state.readerAnnotations}
      bookmarks={state.readerBookmarks}
      currentPage={state.readerCurrentPage}
      zoomPercent={state.readerZoomPercent}
      readingDirection={state.readerDirection}
      twoPageSpread={state.readerTwoPageSpread}
      activeVisualAnchorId={state.activeVisualAnchorId}
      pdfDocument={state.readerPdfDocument}
      errorMessage={state.readerErrorMessage}
      notice={state.readerNotice}
      pendingHighlight={state.readerPendingHighlight}
      isFullscreen={isFullscreen}
      onToggleFullscreen={onToggleFullscreen}
      onPageChange={(page) => state.setReaderCurrentPage(page)}
      onZoomChange={(zoom) => state.setReaderZoomPercent(zoom)}
      onDirectionChange={(dir) => state.setReaderDirection(dir)}
      onToggleTwoPageSpread={(spread) => state.setReaderTwoPageSpread(spread)}
      onSelectVisualAnchor={(anchorId) =>
        state.setActiveVisualAnchorId(anchorId)
      }
      onAddBookmark={(bm) => state.addVisualBookmark(bm)}
      onRemoveBookmark={(bmId) => state.removeVisualBookmark(bmId)}
      onJumpToBookmark={(bm) => state.jumpToVisualBookmark(bm.id)}
      onSaveAnnotation={async (input) => {
        await state.saveReaderAnnotation(input);
      }}
      onDeleteAnnotation={async (anchorId) => {
        await state.deleteReaderAnnotation(anchorId);
      }}
      onApplyUserOcrCorrection={async (anchorId, userCorrectedText) => {
        await state.applyReaderUserOcrCorrection(anchorId, userCorrectedText);
      }}
      onApplyMachineOcr={async (anchorId, machineOcrText) => {
        await state.applyReaderMachineOcr(anchorId, machineOcrText);
      }}
      onExportCompanionNote={async (options) => {
        await state.exportReaderCompanionNote(options);
      }}
      onCopyAnchorLink={async (uri) => {
        await state.copyReaderAnchorLink(uri);
      }}
    />
  );
}

/**
 * Obsidian-style 4-zone frameless Kveria workbench shell:
 * 1. Frameless top titlebar (`-webkit-app-region: drag`) with single unified
 *    document/panel tab strip (`Tab 1 x | Tab 2 x | +`) and OS window controls (`_`, `[]`, `X`).
 * 2. Narrow `44px` Left Icon Ribbon (`Files/Clusters`, `Search/Grep`, `2D Graph`,
 *    `Command Palette`, `Scratchpad`, `Terminal`, bottom `Profile Avatar` & `Settings`).
 * 3. Collapsible decluttered Left Explorer + Right Document Inspector.
 * 4. Borderless full-page/split workspace canvas (`@kveria/panel-wm`) + `24px` bottom Status Bar.
 *
 * @param props Current Zustand workbench state snapshot.
 * @returns Accessible 4-zone React workbench tree.
 */
export function WorkbenchShell({ state }: WorkbenchShellProps) {
  const t = createTranslator(state.locale);
  const uxT = getWorkbenchTranslations(state.locale);
  const pluginThemeState = resolveActivePluginThemeState(
    state.appearance.themeId,
    state.activePluginContributions.themes,
  );
  const canvasT = getCanvasTranslations(state.locale);
  const workflowT = getWorkflowUiTranslations(state.locale);
  const graphT = getVaultGraphTranslations(state.locale);
  const edT = getEditorTranslations(state.locale);
  const dropImportActions = {
    importDroppedEntries: state.importDroppedEntries,
    ingestDroppedFiles: state.ingestDroppedFiles,
  };
  const handleImportExternalFiles = (
    files: readonly File[],
  ): Promise<boolean> => dispatchDroppedFiles(dropImportActions, files);
  const handleImportExternalPaths =
    getKveriaBridge()?.importVaultDroppedItems !== undefined
      ? (entries: readonly DroppedFileEntry[]) =>
          state.importDroppedEntries(entries)
      : undefined;
  const dropImport = useExternalFileDrop({
    onDropFiles: (files) => {
      void handleImportExternalFiles(files);
    },
  });

  const [windowMaximized, setWindowMaximized] = useState(false);
  const [windowFullscreen, setWindowFullscreen] = useState(false);
  const windowFullscreenRef = useRef(false);
  windowFullscreenRef.current = windowFullscreen;
  const nativeFullscreenRequestSeqRef = useRef(0);
  const readerFullscreenActive =
    state.readerFullscreen && isActiveReaderTab(state);
  const wasReaderFullscreenRef = useRef(readerFullscreenActive);
  const wasReaderFullscreenFocusRef = useRef(readerFullscreenActive);
  const previousWindowFullscreenRef = useRef(false);
  const readerFullscreenToggledNativeRef = useRef(false);
  const [vimStatus, setVimStatus] = useState<VimPreviewState>(() =>
    createInitialVimState(state.vimPreviewEnabled),
  );
  const [jumpToRequest, setJumpToRequest] = useState<{
    readonly offset: number;
    readonly length?: number;
    readonly seq: number;
  } | null>(null);
  const [emptyActionMode, setEmptyActionMode] = useState<
    "none" | "create-vault" | "open-folder" | "open-manifest"
  >("none");
  const [emptyInputValue, setEmptyInputValue] = useState("");

  const topbarTabRefs = useRef<Map<string, HTMLButtonElement | null>>(
    new Map(),
  );
  const shellColumnsRef = useRef<HTMLDivElement | null>(null);
  const ptyCallbacksRef = useRef({
    appendOutput: state.appendPtySessionOutput,
    markExited: state.markPtySessionExited,
  });
  ptyCallbacksRef.current = {
    appendOutput: state.appendPtySessionOutput,
    markExited: state.markPtySessionExited,
  };

  useEffect(() => {
    setVimStatus(createInitialVimState(state.vimPreviewEnabled));
  }, [state.vimPreviewEnabled]);

  const applyNativeWindowFullscreen = (target: boolean): void => {
    const bridge = getKveriaBridge();
    const previous = windowFullscreenRef.current;
    const requestSeq = ++nativeFullscreenRequestSeqRef.current;
    windowFullscreenRef.current = target;
    setWindowFullscreen(target);
    if (bridge?.setWindowFullscreen !== undefined) {
      void bridge
        .setWindowFullscreen(target)
        .then((res) => {
          if (requestSeq !== nativeFullscreenRequestSeqRef.current) {
            return;
          }
          const next =
            typeof res.fullscreen === "boolean" ? res.fullscreen : target;
          windowFullscreenRef.current = next;
          setWindowFullscreen(next);
        })
        .catch(() => {
          if (requestSeq !== nativeFullscreenRequestSeqRef.current) {
            return;
          }
          windowFullscreenRef.current = target;
          setWindowFullscreen(target);
        });
      return;
    }
    if (bridge?.toggleWindowFullscreen !== undefined && target !== previous) {
      void bridge
        .toggleWindowFullscreen()
        .then((res) => {
          if (requestSeq !== nativeFullscreenRequestSeqRef.current) {
            return;
          }
          const next =
            typeof res.fullscreen === "boolean" ? res.fullscreen : target;
          windowFullscreenRef.current = next;
          setWindowFullscreen(next);
        })
        .catch(() => {
          if (requestSeq !== nativeFullscreenRequestSeqRef.current) {
            return;
          }
          windowFullscreenRef.current = previous;
          setWindowFullscreen(previous);
        });
    }
  };

  const toggleNativeWindowFullscreen = (): void => {
    applyNativeWindowFullscreen(!windowFullscreenRef.current);
  };
  const toggleNativeWindowFullscreenRef = useRef<() => void>(
    toggleNativeWindowFullscreen,
  );
  toggleNativeWindowFullscreenRef.current = toggleNativeWindowFullscreen;

  useEffect(() => {
    const wasReaderFullscreen = wasReaderFullscreenRef.current;
    if (readerFullscreenActive && !wasReaderFullscreen) {
      previousWindowFullscreenRef.current = windowFullscreenRef.current;
      const bridge = getKveriaBridge();
      if (
        bridge?.setWindowFullscreen === undefined &&
        bridge?.toggleWindowFullscreen !== undefined &&
        previousWindowFullscreenRef.current
      ) {
        readerFullscreenToggledNativeRef.current = false;
      } else {
        readerFullscreenToggledNativeRef.current =
          bridge?.setWindowFullscreen === undefined &&
          bridge?.toggleWindowFullscreen !== undefined &&
          !previousWindowFullscreenRef.current;
        applyNativeWindowFullscreen(true);
      }
    } else if (!readerFullscreenActive && wasReaderFullscreen) {
      const restore = previousWindowFullscreenRef.current;
      if (
        readerFullscreenToggledNativeRef.current ||
        getKveriaBridge()?.setWindowFullscreen !== undefined
      ) {
        applyNativeWindowFullscreen(restore);
      }
      readerFullscreenToggledNativeRef.current = false;
    }
    wasReaderFullscreenRef.current = readerFullscreenActive;
  }, [readerFullscreenActive]);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const wasReaderFullscreen = wasReaderFullscreenFocusRef.current;
    if (readerFullscreenActive && !wasReaderFullscreen) {
      const readerSurface = document.querySelector<HTMLElement>(
        '[data-testid="kveria-reader-fullscreen-surface"] [data-testid="kveria-ebook-reader"], [data-testid="kveria-reader-fullscreen-surface"] [data-testid="kveria-multimodal-reader"]',
      );
      readerSurface?.focus();
    } else if (!readerFullscreenActive && wasReaderFullscreen) {
      const toggle = document.querySelector<HTMLElement>(
        '[data-testid="kveria-ebook-toggle-fullscreen"], [data-testid="kveria-reader-toggle-fullscreen"]',
      );
      toggle?.focus();
    }
    wasReaderFullscreenFocusRef.current = readerFullscreenActive;
  }, [readerFullscreenActive]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const bridge = getKveriaBridge();
    if (bridge === undefined) {
      return;
    }
    const initialRequestSeq = nativeFullscreenRequestSeqRef.current;
    void bridge.getWindowState?.().then((winState) => {
      setWindowMaximized(winState.maximized);
      if (initialRequestSeq !== nativeFullscreenRequestSeqRef.current) {
        return;
      }
      const nextFullscreen =
        winState.fullscreen === true || winState.fullScreen === true;
      windowFullscreenRef.current = nextFullscreen;
      setWindowFullscreen(nextFullscreen);
    });
    const unsubMax = bridge.onWindowMaximizeChanged?.((event) => {
      setWindowMaximized(event.maximized);
    });
    const unsubData = bridge.onPtyData?.((event) => {
      ptyCallbacksRef.current.appendOutput(event.sessionId, event.data);
    });
    const unsubExit = bridge.onPtyExit?.((event) => {
      ptyCallbacksRef.current.markExited(
        event.sessionId,
        event.exitCode,
        event.signal,
      );
    });
    const unsubAgentEvent = bridge.onAgentEvent?.((event) => {
      stateActionsRef.current.handleAgentStreamEvent(event);
    });
    const unsubVaultExternalChange = bridge.onVaultExternalChange?.((event) => {
      void stateActionsRef.current.handleVaultExternalChange(event);
    });
    const unsubWorkflowEvent = bridge.onWorkflowEvent?.((event) => {
      stateActionsRef.current.handleWorkflowEvent(event);
    });
    const unsubDockBack = bridge.onPanelDockedBack?.((event) => {
      const current = stateActionsRef.current;
      if (event.restoreToLayout) {
        current.dockFloatingWorkspacePanelBack(
          event.windowId,
          undefined,
          "center",
          {
            key:
              event.notePath !== undefined
                ? `note:${event.notePath}`
                : event.agentSessionId !== undefined
                  ? `agents:${event.agentSessionId}`
                  : `tab-${event.panel}`,
            kind: event.panel,
            title: event.title,
            ...(event.notePath !== undefined
              ? { notePath: event.notePath }
              : {}),
            ...(event.agentSessionId !== undefined
              ? { agentSessionId: event.agentSessionId }
              : {}),
            closable: true,
          },
        );
      } else {
        current.dismissFloatingWorkspacePanel(event.windowId);
      }
    });
    return () => {
      unsubMax?.();
      unsubData?.();
      unsubExit?.();
      unsubAgentEvent?.();
      unsubVaultExternalChange?.();
      unsubDockBack?.();
      unsubWorkflowEvent?.();
    };
  }, []);

  const l1ExtractionAirGapBlocked = useMemo(() => {
    if (!state.privacyCostSettings.airGapped) {
      return null;
    }
    try {
      const { preset } = resolveActiveExtractionProvider(
        state.profile,
        state.activePluginContributions,
        state.agentSelectedProviderId,
        true,
      );
      return preset.kind === "cloud"
        ? { blocked: true as const, provider: preset.label }
        : null;
    } catch {
      return null;
    }
  }, [
    state.privacyCostSettings.airGapped,
    state.profile,
    state.activePluginContributions,
    state.agentSelectedProviderId,
  ]);

  const resolvedBindings = useMemo(() => {
    try {
      return resolveKeybindings(state.keymapOverrides);
    } catch {
      return resolveKeybindings({});
    }
  }, [state.keymapOverrides]);

  const shortcutForCommand = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of resolvedBindings) {
      map.set(entry.commandId, entry.chord);
    }
    return map;
  }, [resolvedBindings]);

  const vaultSearchShortcut =
    shortcutForCommand.get("workbench.vaultSearch") ?? "Mod+Shift+F";
  const qcceSearchShortcut =
    shortcutForCommand.get("workbench.qcceSearch") ?? "Mod+Shift+K";

  const stateActionsRef = useRef(state);
  stateActionsRef.current = state;

  const lastConsumedJumpSeqRef = useRef(0);

  useEffect(() => {
    const pending = state.pendingJumpLocation;
    if (pending === null || pending.seq === lastConsumedJumpSeqRef.current) {
      return;
    }
    if (
      state.activeNotePath !== null &&
      state.activeNotePath !== pending.notePath
    ) {
      return;
    }
    lastConsumedJumpSeqRef.current = pending.seq;
    const utf16Offset = utf8OffsetToUtf16(
      state.activeDocumentText,
      pending.utf8ByteOffset,
    );
    setJumpToRequest((prev) => ({
      offset: utf16Offset,
      ...(pending.matchLength !== undefined && pending.matchLength > 0
        ? { length: pending.matchLength }
        : {}),
      seq: Math.max((prev?.seq ?? 0) + 1, pending.seq),
    }));
  }, [
    state.pendingJumpLocation,
    state.activeNotePath,
    state.activeDocumentText,
  ]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const onWindowKeyDown = (event: globalThis.KeyboardEvent): void => {
      const current = stateActionsRef.current;
      if (
        current.settingsOpen ||
        current.commandPaletteOpen ||
        current.vaultGrepOpen ||
        current.mapFoldersDialogOpen ||
        current.isFirstLaunch
      ) {
        return;
      }
      const paletteChord =
        shortcutForCommand.get("workbench.commandPalette") ?? "Mod+Shift+P";
      const quickOpenChord =
        shortcutForCommand.get("workbench.quickOpen") ?? "Mod+P";
      const vaultSearchChord =
        shortcutForCommand.get("workbench.vaultSearch") ?? "Mod+Shift+F";
      const qcceSearchChord =
        shortcutForCommand.get("workbench.qcceSearch") ?? "Mod+Shift+K";
      const sidebarChord =
        shortcutForCommand.get("workbench.toggleSidebar") ?? "Mod+B";
      const terminalChord =
        shortcutForCommand.get("workbench.toggleAgentTerminal") ?? "Mod+`";
      const readerFullscreenChord =
        shortcutForCommand.get("workbench.toggleReaderFullscreen") ?? "F11";
      const extraModalOpen =
        current.l1ExtractDialogOpen ||
        current.pendingConsentPluginId !== null ||
        current.pendingTrashConfirmation !== null ||
        current.pendingDetachConfirmation !== null ||
        current.pendingCrossSourceMovePrompt !== null ||
        current.pendingLinkUpdatePrompt !== null ||
        hasOpenModalSurface();

      if (
        !extraModalOpen &&
        event.key === "Escape" &&
        current.readerFullscreen &&
        !isEditableKeyboardTarget(event.target)
      ) {
        event.preventDefault();
        current.exitReaderFullscreen();
        return;
      }
      if (
        !extraModalOpen &&
        (matchesShortcutChord(event, "F11") ||
          (readerFullscreenChord !== "F11" &&
            matchesShortcutChord(event, readerFullscreenChord)))
      ) {
        event.preventDefault();
        if (current.readerFullscreen) {
          current.exitReaderFullscreen();
        } else if (isActiveReaderTab(current)) {
          current.enterReaderFullscreen();
        } else {
          toggleNativeWindowFullscreenRef.current();
        }
        return;
      }
      const claimedNonTerminalChords = new Set(
        resolvedBindings
          .filter((binding) => binding.when !== "terminal")
          .map((binding) => binding.chord),
      );

      if (matchesShortcutChord(event, paletteChord)) {
        event.preventDefault();
        current.setCommandPaletteOpen(true, "commands");
        return;
      }
      if (matchesShortcutChord(event, quickOpenChord)) {
        event.preventDefault();
        current.setCommandPaletteOpen(true, "quick-open");
        return;
      }
      if (matchesShortcutChord(event, vaultSearchChord)) {
        event.preventDefault();
        current.setVaultSearchTier("grep");
        current.setVaultGrepOpen(true);
        return;
      }
      if (matchesShortcutChord(event, qcceSearchChord)) {
        event.preventDefault();
        current.openQcceSearchDialog();
        return;
      }
      if (matchesShortcutChord(event, sidebarChord)) {
        event.preventDefault();
        current.toggleSidebar();
        return;
      }
      if (matchesShortcutChord(event, terminalChord)) {
        event.preventDefault();
        current.toggleAgentTerminal();
        return;
      }
      const targetEl = event.target as {
        closest?: (sel: string) => unknown;
      } | null;
      const inTerminal =
        typeof targetEl?.closest === "function" &&
        targetEl.closest('[data-testid="kveria-agent-terminal"], .xterm') !==
          null;
      if (
        !claimedNonTerminalChords.has("Mod+O") &&
        matchesShortcutChord(event, "Mod+O")
      ) {
        event.preventDefault();
        current.setCommandPaletteOpen(true, "quick-open");
        return;
      }
      if (
        !inTerminal &&
        !claimedNonTerminalChords.has("Mod+K") &&
        matchesShortcutChord(event, "Mod+K")
      ) {
        event.preventDefault();
        current.openQcceSearchDialog();
        return;
      }
      if (matchesShortcutChord(event, "Mod+G")) {
        event.preventDefault();
        current.openGraphPanel();
        return;
      }
      if (matchesShortcutChord(event, "Mod+S")) {
        const focusedLeafForSave = findLeafById(
          current.workspaceLayout.root,
          current.workspaceLayout.focusedLeafId,
        );
        const activeTabForSave = focusedLeafForSave?.tabs.find(
          (tab) => tab.key === focusedLeafForSave.activeTabKey,
        );
        if (
          activeTabForSave?.kind === "canvas" &&
          activeTabForSave.notePath !== undefined
        ) {
          event.preventDefault();
          void current.saveCanvasFile(activeTabForSave.notePath);
          return;
        }
        if (
          activeTabForSave?.kind === "workflow" &&
          activeTabForSave.notePath !== undefined
        ) {
          event.preventDefault();
          void current.saveWorkflowFile(activeTabForSave.notePath);
          return;
        }
        if (current.activeVault !== null) {
          event.preventDefault();
          void current.saveActiveNote();
        }
        return;
      }
      if (matchesShortcutChord(event, "Mod+,")) {
        event.preventDefault();
        current.setSettingsOpen(true);
        return;
      }
      const wmModPressed =
        current.workspaceWm.modKey === "Alt" ? event.altKey : event.metaKey;
      if (wmModPressed && event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        current.toggleWorkspaceScratchpad();
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [resolvedBindings, shortcutForCommand]);

  const commandPaletteItems = useMemo<
    readonly CommandPaletteActionItem[]
  >(() => {
    const cycleTheme = () => {
      const idx = THEME_MODES.indexOf(state.theme);
      const next = THEME_MODES[(idx + 1) % THEME_MODES.length] ?? "system";
      state.selectTheme(next);
    };

    const actions: CommandPaletteActionItem[] = [
      {
        id: "cmd-tab-notes",
        label: uxT.commandCmdSwitchNotes,
        category: "tab",
        keywords: "notes markdown knowledge",
        onExecute: () => state.setActiveTab("notes"),
      },
      {
        id: "cmd-tab-graph",
        label: uxT.ribbonGraph,
        category: "tab",
        shortcut: "Mod+G",
        keywords: "graph 2d network nodes",
        onExecute: () => state.openGraphPanel(),
      },
      {
        id: "cmd-tab-canvas",
        label: canvasT.canvasPanelLabel,
        category: "tab",
        keywords: "canvas hybrid ink draw diagram nodes",
        onExecute: () => {
          void state.openCanvasPanel();
        },
      },
      {
        id: "cmd-tab-workflow",
        label: workflowT.workflowPanelLabel,
        category: "tab",
        keywords: "workflow kvflow react flow editor authoring",
        onExecute: () => {
          void state.openWorkflowPanel();
        },
      },
      {
        id: "cmd-new-workflow",
        label: `${state.locale === "zh-CN" ? "新建工作流" : "New Workflow"}`,
        category: "action",
        keywords: "create workflow kvflow editor automate",
        onExecute: () => {
          void state.createNewWorkflow("Untitled.kvflow");
        },
      },
      ...WORKFLOW_TEMPLATES.map((template) => ({
        id: `cmd-workflow-template-${template.id}`,
        label: `${workflowT.workflowTemplates}: ${
          state.locale === "zh-CN" ? template.nameZhCn : template.name
        }`,
        category: "action" as const,
        keywords: `workflow template kvflow ${template.category} ${template.id}`,
        onExecute: () => {
          void state.createWorkflowFromTemplate(template.id);
        },
      })),
      {
        id: "cmd-new-canvas",
        label: `${state.locale === "zh-CN" ? "新建画布" : "New Canvas"}`,
        category: "action",
        keywords: "create canvas kvcanvas ink diagram",
        onExecute: () => {
          void state.createNewCanvas("Untitled.kvcanvas");
        },
      },
      {
        id: "cmd-export-canvas",
        label: canvasT.canvasActionExport,
        category: "action",
        keywords: "export canvas svg png markdown mermaid json canvas kvcanvas",
        onExecute: () => {
          void state.openCanvasPanel();
          state.setCanvasExportDialogOpen(true);
        },
      },
      {
        id: "cmd-save-graph-view",
        label: graphT.graphSaveAction,
        category: "action",
        keywords: "save graph view canvas snapshot linked kvcanvas",
        onExecute: () => {
          state.openGraphPanel();
          state.setGraphSaveDialogOpen(true);
        },
      },
      {
        id: "cmd-tab-reader",
        label: uxT.commandCmdSwitchReader,
        category: "tab",
        keywords: "reader cbz pdf comic",
        onExecute: () => state.setActiveTab("reader"),
      },
      {
        id: "cmd-tab-evidence",
        label: uxT.commandCmdSwitchEvidence,
        category: "tab",
        keywords: "qcce evidence citations k5",
        onExecute: () => state.setActiveTab("evidence"),
      },
      {
        id: "cmd-tab-agents",
        label: uxT.commandCmdSwitchAgents,
        category: "tab",
        keywords: "agents acp multiplexer",
        onExecute: () => state.setActiveTab("agents"),
      },
      {
        id: "cmd-new-note",
        label: uxT.commandCmdNewNote,
        category: "action",
        keywords: "create note markdown",
        onExecute: () => {
          void (async () => {
            if (state.activeVault === null) {
              await state.openQuickstartVaultAsync();
            }
            await state.createNewNote("Untitled.md", undefined, undefined, {
              autoRenameOnCollision: true,
            });
          })();
        },
      },
      {
        id: "cmd-save-note",
        label: uxT.commandCmdSaveNote,
        category: "action",
        shortcut: "Mod+S",
        keywords: "save write disk",
        onExecute: () => {
          void state.saveActiveNote();
        },
      },
      {
        id: "cmd-open-folder",
        label: uxT.commandCmdOpenFolderVault,
        category: "action",
        keywords: "open vault folder",
        onExecute: () => {
          void state.openFolderAsVault();
        },
      },
      {
        id: "cmd-toggle-theme",
        label: uxT.commandCmdToggleTheme,
        category: "action",
        keywords: "theme light dark system appearance",
        onExecute: cycleTheme,
      },
      {
        id: "cmd-toggle-sidebar",
        label: uxT.commandCmdToggleSidebar,
        category: "action",
        shortcut: shortcutForCommand.get("workbench.toggleSidebar") ?? "Mod+B",
        keywords: "sidebar explorer left",
        onExecute: () => state.toggleSidebar(),
      },
      {
        id: "cmd-toggle-inspector",
        label: uxT.commandCmdToggleInspector,
        category: "action",
        keywords:
          "document inspector outline backlinks properties right sidebar",
        onExecute: () => state.toggleInspector(),
      },
      {
        id: "cmd-open-context-inspector",
        label: uxT.commandCmdOpenContextInspector,
        category: "action",
        keywords:
          "context inspector tokens zone cache audit compaction prompt revision redact",
        onExecute: () => state.openContextInspectorPanel(),
      },
      {
        id: "cmd-toggle-vim",
        label: uxT.commandCmdToggleVim,
        category: "action",
        keywords: "vim modal editor",
        onExecute: () => state.setVimPreviewEnabled(!state.vimPreviewEnabled),
      },
      {
        id: "cmd-toggle-live-preview",
        label: uxT.commandCmdToggleLivePreview,
        category: "action",
        keywords: "live preview markdown",
        onExecute: () => state.toggleLivePreview(),
      },
      {
        id: "cmd-toggle-terminal",
        label: uxT.commandCmdToggleTerminal,
        category: "action",
        shortcut:
          shortcutForCommand.get("workbench.toggleAgentTerminal") ?? "Mod+`",
        keywords: "terminal pty drawer",
        onExecute: () => state.toggleAgentTerminal(),
      },
      {
        id: "cmd-toggle-reader-fullscreen",
        label: uxT.commandCmdToggleReaderFullscreen,
        category: "action",
        shortcut:
          shortcutForCommand.get("workbench.toggleReaderFullscreen") ?? "F11",
        keywords: "fullscreen reading immersive focus ebook pdf comic",
        onExecute: () => {
          const current = stateActionsRef.current;
          if (current.readerFullscreen) {
            current.exitReaderFullscreen();
          } else {
            current.enterReaderFullscreen();
          }
        },
      },
      {
        id: "cmd-vault-grep",
        label: uxT.commandCmdVaultGrep,
        category: "action",
        shortcut: vaultSearchShortcut,
        keywords: "grep search regex find vault",
        onExecute: () => {
          state.setVaultSearchTier("grep");
          state.setVaultGrepOpen(true);
        },
      },
      {
        id: "cmd-qcce-search",
        label: uxT.commandCmdQcceSearch,
        category: "action",
        shortcut: qcceSearchShortcut,
        keywords: "qcce evidence ask vault semantic search k5",
        onExecute: () => state.openQcceSearchDialog(),
      },
      {
        id: "cmd-open-settings",
        label: uxT.commandCmdOpenSettings,
        category: "action",
        shortcut: "Mod+,",
        keywords: "settings plugins fonts hotkeys",
        onExecute: () => state.setSettingsOpen(true),
      },
      {
        id: "cmd-map-folders",
        label: uxT.commandCmdMapFolders,
        category: "action",
        keywords: "map folders offline device mount source",
        onExecute: () => state.openMapFoldersDialog(),
      },
      {
        id: "cmd-find-unused-attachments",
        label: uxT.commandCmdFindUnusedAttachments,
        category: "action",
        keywords: "attachments images unused assets cleanup maintenance",
        onExecute: () => {
          state.setSettingsSection("editor");
          state.setSettingsOpen(true);
          void state.findUnusedAttachments();
        },
      },
    ];

    const leafNodes = flattenLeafNodes(state.explorerSources);
    for (const node of leafNodes) {
      actions.push({
        id: `note-${node.id}`,
        label: node.name,
        path: node.path,
        category: "note",
        keywords: `${node.path} ${node.kind}`,
        onExecute: (execOptions) =>
          state.selectExplorerNode(node.id, execOptions),
      });
    }

    return actions;
  }, [state, uxT, shortcutForCommand, vaultSearchShortcut, qcceSearchShortcut]);

  const activeNoteTitle = useMemo(() => {
    if (state.activeNotePath === null) {
      return undefined;
    }
    return state.activeNotePath.split(/[\\/]/).pop();
  }, [state.activeNotePath]);

  const allLeaves = useMemo(
    () => collectLeaves(state.workspaceLayout.root),
    [state.workspaceLayout.root],
  );
  const totalLeaves = allLeaves.length;
  const focusedLeaf =
    findLeafById(
      state.workspaceLayout.root,
      state.workspaceLayout.focusedLeafId,
    ) ??
    allLeaves[0] ??
    null;

  const noteStats = useMemo(
    () => computeNoteStatistics(state.activeDocumentText),
    [state.activeDocumentText],
  );

  const citationVerification = useMemo(() => {
    if (state.activeCitationSpan === null) {
      return null;
    }
    return verifyK5CitationSpan(
      state.activeDocumentText,
      state.activeCitationSpan,
    );
  }, [state.activeCitationSpan, state.activeDocumentText]);

  const sourceAccessById = useMemo(
    () => buildSourceAccessById(state.activeVault),
    [state.activeVault],
  );

  const warningCount = useMemo(
    () => countExplorerWarnings(state.explorerSources),
    [state.explorerSources],
  );

  const vimBadgeText =
    !vimStatus.enabled || vimStatus.mode === "disabled"
      ? edT.vimModeStandard
      : vimStatus.mode === "insert"
        ? edT.vimModeInsert
        : vimStatus.mode === "command"
          ? `${edT.vimModeCommand} ${vimStatus.commandBuffer}`
          : edT.vimModeNormal;

  useEffect(() => {
    const activeBuffer =
      state.activeNotePath !== null
        ? state.noteBuffersByPath[state.activeNotePath]
        : undefined;
    if (
      !state.editorBehavior.autoSave ||
      !state.noteDirty ||
      state.activeVault === null ||
      activeBuffer?.externalConflict !== undefined ||
      activeBuffer?.deletedOnDisk === true ||
      getKveriaBridge()?.saveNote === undefined
    ) {
      return;
    }
    const timer = setTimeout(() => {
      void stateActionsRef.current.saveActiveNote();
    }, 900);
    return () => clearTimeout(timer);
  }, [
    state.editorBehavior.autoSave,
    state.noteDirty,
    state.activeDocumentText,
    state.activeNotePath,
    state.activeVault,
    state.noteBuffersByPath,
  ]);

  const handleEmptyFolderAction = async (): Promise<void> => {
    const bridge = getKveriaBridge();
    if (bridge?.openDialogPath !== undefined) {
      await state.openFolderAsVault();
      return;
    }
    setEmptyActionMode((prev) =>
      prev === "open-folder" ? "none" : "open-folder",
    );
    setEmptyInputValue("$KVERIA_VAULT_PATH/research-notes");
  };

  const handleEmptyOpenManifestAction = async (): Promise<void> => {
    const bridge = getKveriaBridge();
    if (bridge?.openDialogPath !== undefined) {
      await state.openVaultFromDisk();
      return;
    }
    setEmptyActionMode((prev) =>
      prev === "open-manifest" ? "none" : "open-manifest",
    );
    setEmptyInputValue("quickstart");
  };

  const handleEmptyFormSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    const trimmed = emptyInputValue.trim();
    if (trimmed.length === 0) {
      return;
    }
    if (emptyActionMode === "create-vault") {
      await state.createNewVault(trimmed);
    } else if (emptyActionMode === "open-folder") {
      await state.openFolderAsVault(trimmed);
    } else if (emptyActionMode === "open-manifest") {
      const opened = await state.openVaultFromDisk(trimmed);
      if (!opened) {
        await state.openQuickstartVaultAsync(trimmed);
      }
    }
    setEmptyActionMode("none");
    setEmptyInputValue("");
  };

  const handleTopbarTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    if (focusedLeaf === null || focusedLeaf.tabs.length === 0) {
      return;
    }
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % focusedLeaf.tabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex =
        (index - 1 + focusedLeaf.tabs.length) % focusedLeaf.tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = focusedLeaf.tabs.length - 1;
    }
    if (nextIndex === null) {
      return;
    }
    const nextTab = focusedLeaf.tabs[nextIndex];
    if (nextTab === undefined) {
      return;
    }
    event.preventDefault();
    state.focusWorkspaceLeafTab(focusedLeaf.id, nextTab.key);
    topbarTabRefs.current.get(nextTab.key)?.focus();
  };

  const handleMinimizeClick = (): void => {
    void getKveriaBridge()?.minimizeWindow?.();
  };

  const handleMaximizeClick = (): void => {
    const bridge = getKveriaBridge();
    if (bridge?.toggleMaximizeWindow !== undefined) {
      void bridge.toggleMaximizeWindow().then((res) => {
        if (typeof res.maximized === "boolean") {
          setWindowMaximized(res.maximized);
        } else {
          setWindowMaximized((prev) => !prev);
        }
      });
    } else {
      setWindowMaximized((prev) => !prev);
    }
  };

  const handleCloseClick = (): void => {
    const bridge = getKveriaBridge();
    if (bridge?.closeWindow !== undefined) {
      void bridge.closeWindow();
    } else if (
      typeof window !== "undefined" &&
      typeof window.close === "function"
    ) {
      window.close();
    }
  };

  const showRecoveryPanel =
    state.recoveryBarOpen ||
    state.recoveryNotice !== null ||
    state.recoveryError !== null;

  return (
    <div
      data-testid="kveria-workbench-shell"
      data-reader-fullscreen={readerFullscreenActive ? "true" : "false"}
      onDragEnter={dropImport.handlers.onDragEnter}
      onDragOver={dropImport.handlers.onDragOver}
      onDragLeave={dropImport.handlers.onDragLeave}
      onDrop={dropImport.handlers.onDrop}
      className="relative flex h-screen min-h-screen flex-col overflow-hidden"
      style={{
        backgroundColor: "var(--surface-canvas)",
        color: "var(--text-primary)",
      }}
    >
      {dropImport.active && <ExternalDropOverlay locale={state.locale} />}
      {pluginThemeState.fallback && (
        <div
          role="status"
          aria-live="polite"
          data-testid="kveria-plugin-theme-warning"
          className="border-b px-3 py-1.5 text-xs"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--status-warning)",
            color: "var(--status-warning)",
          }}
        >
          {uxT.settingsPluginThemeFallbackWarning}
        </div>
      )}
      {/* ZONE 1: Frameless Titlebar + Unified Single Tab Strip + Window Controls */}
      {!readerFullscreenActive && (
        <header
          data-testid="kveria-frameless-titlebar"
          className="kveria-titlebar"
        >
          <div className="kveria-titlebar-nodrag flex items-center gap-1">
            <button
              type="button"
              data-testid="kveria-toggle-sidebar"
              aria-label={uxT.headerToggleSidebar}
              aria-expanded={state.sidebarOpen}
              title={uxT.headerToggleSidebar}
              onClick={() => state.toggleSidebar()}
              className="kveria-win-ctrl"
            >
              <IconSidebar size={15} />
            </button>
          </div>

          {focusedLeaf !== null && (
            <div className="kveria-titlebar-nodrag flex min-w-0 items-center gap-1 overflow-x-auto">
              <div
                role="tablist"
                aria-orientation="horizontal"
                aria-label={uxT.wmPaneTabsLabel}
                data-testid="kveria-unified-tablist"
                className="flex items-center gap-1"
              >
                {focusedLeaf.tabs.map((tab, index) => {
                  const selected = focusedLeaf.activeTabKey === tab.key;
                  const displayTitle = formatLeafTabDisplayTitle(
                    tab,
                    state.locale,
                  );
                  const isTabDirty =
                    (tab.kind === "notes" &&
                      (tab.notePath !== undefined
                        ? state.noteBuffersByPath[tab.notePath]?.dirty === true
                        : state.noteDirty)) ||
                    (tab.kind === "canvas" &&
                      tab.notePath !== undefined &&
                      state.canvasDocumentsByPath[tab.notePath]?.dirty ===
                        true) ||
                    (tab.kind === "workflow" &&
                      tab.notePath !== undefined &&
                      state.workflowDocumentsByPath[tab.notePath]?.dirty ===
                        true);
                  const canClose =
                    focusedLeaf.tabs.length > 1 && tab.closable !== false;

                  return (
                    <div
                      key={tab.key}
                      className="inline-flex items-center rounded-md"
                    >
                      <button
                        ref={(el) => {
                          if (el === null) {
                            topbarTabRefs.current.delete(tab.key);
                          } else {
                            topbarTabRefs.current.set(tab.key, el);
                          }
                        }}
                        id={`kveria-tab-${tab.key}`}
                        role="tab"
                        type="button"
                        aria-selected={selected}
                        tabIndex={selected ? 0 : -1}
                        data-testid={`kveria-topbar-tab-${tab.key}`}
                        onClick={() =>
                          state.focusWorkspaceLeafTab(focusedLeaf.id, tab.key)
                        }
                        onKeyDown={(event) =>
                          handleTopbarTabKeyDown(event, index)
                        }
                        className="kveria-topbar-tab"
                      >
                        <span
                          aria-hidden="true"
                          className="shrink-0 opacity-90"
                        >
                          {tab.kind === "notes" &&
                          (tab.notePath ?? tab.title).match(
                            /\.[a-zA-Z0-9]+$/,
                          ) !== null ? (
                            <FileTypeIcon
                              filePath={tab.notePath ?? tab.title}
                              size={13}
                            />
                          ) : (
                            renderPanelKindIcon(tab.kind)
                          )}
                        </span>
                        <span className="truncate">{displayTitle}</span>
                        {isTabDirty && (
                          <span
                            aria-label={uxT.headerUnsavedBadge}
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: "var(--accent-primary)" }}
                          />
                        )}
                      </button>
                      {canClose && (
                        <button
                          type="button"
                          data-testid={`kveria-topbar-close-tab-${tab.key}`}
                          aria-label={`${uxT.wmCloseTab}: ${displayTitle}`}
                          title={`${uxT.wmCloseTab}: ${displayTitle}`}
                          onClick={() =>
                            state.closeWorkspaceTabOrLeaf(
                              focusedLeaf.id,
                              tab.key,
                            )
                          }
                          className="kveria-win-ctrl ml-0.5 h-6 w-5 min-w-5"
                        >
                          <IconClose size={11} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                data-testid="kveria-topbar-new-tab"
                aria-label={uxT.topbarNewTab}
                title={uxT.topbarNewTab}
                onClick={() => state.openNewBlankTab()}
                className="kveria-win-ctrl h-7 w-7"
              >
                <IconPlus size={13} />
              </button>

              {totalLeaves === 1 && state.activeVault !== null && (
                <div
                  role="toolbar"
                  aria-label={uxT.wmPaneActionsLabel}
                  className="ml-1 flex items-center gap-0.5 border-l pl-1.5"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <button
                    type="button"
                    data-testid={`kveria-wm-split-right-${focusedLeaf.id}`}
                    aria-label={uxT.wmSplitRight}
                    title={uxT.wmSplitRight}
                    onClick={() =>
                      state.splitWorkspaceLeaf(focusedLeaf.id, "horizontal")
                    }
                    className="kveria-win-ctrl h-7 w-7"
                  >
                    <IconSplitHorizontal size={13} />
                  </button>
                  <button
                    type="button"
                    data-testid={`kveria-wm-split-down-${focusedLeaf.id}`}
                    aria-label={uxT.wmSplitDown}
                    title={uxT.wmSplitDown}
                    onClick={() =>
                      state.splitWorkspaceLeaf(focusedLeaf.id, "vertical")
                    }
                    className="kveria-win-ctrl h-7 w-7"
                  >
                    <IconSplitVertical size={13} />
                  </button>
                  <button
                    type="button"
                    data-testid={`kveria-wm-popout-${focusedLeaf.id}`}
                    aria-label={uxT.wmPopOutFloating}
                    title={uxT.wmPopOutFloating}
                    onClick={() => {
                      void state.popOutWorkspaceTab(focusedLeaf.id);
                    }}
                    className="kveria-win-ctrl h-7 w-7"
                  >
                    <IconExternalWindow size={13} />
                  </button>
                  {state.layoutHistory.past.length > 0 && (
                    <button
                      type="button"
                      data-testid={`kveria-wm-undo-${focusedLeaf.id}`}
                      aria-label={uxT.wmUndoLayout}
                      title={uxT.wmUndoLayout}
                      onClick={() => state.undoWorkspaceLayout()}
                      className="kveria-win-ctrl h-7 w-7"
                    >
                      <IconUndo size={13} />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="h-full min-w-6 flex-1" />

          <div className="kveria-titlebar-nodrag flex items-center gap-1">
            <button
              type="button"
              data-testid="kveria-toggle-inspector"
              aria-label={uxT.headerToggleInspector}
              aria-expanded={state.inspectorOpen}
              title={uxT.headerToggleInspector}
              onClick={() => state.toggleInspector()}
              className="kveria-win-ctrl"
            >
              <IconInspector size={15} />
            </button>

            <div
              role="group"
              aria-label={t("appTitle")}
              className="ml-1 flex items-center gap-0.5 border-l pl-1.5"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <button
                type="button"
                data-testid="kveria-window-minimize"
                aria-label={uxT.windowMinimize}
                title={uxT.windowMinimize}
                onClick={handleMinimizeClick}
                className="kveria-win-ctrl"
              >
                <IconWindowMinimize size={13} />
              </button>
              <button
                type="button"
                data-testid="kveria-window-maximize"
                aria-label={
                  windowMaximized ? uxT.windowRestore : uxT.windowMaximize
                }
                title={windowMaximized ? uxT.windowRestore : uxT.windowMaximize}
                aria-pressed={windowMaximized}
                onClick={handleMaximizeClick}
                className="kveria-win-ctrl"
              >
                {windowMaximized ? (
                  <IconWindowRestore size={12} />
                ) : (
                  <IconWindowMaximize size={12} />
                )}
              </button>
              <button
                type="button"
                data-testid="kveria-window-close"
                aria-label={uxT.windowClose}
                title={uxT.windowClose}
                onClick={handleCloseClick}
                className="kveria-win-ctrl kveria-win-ctrl-close"
              >
                <IconClose size={13} />
              </button>
            </div>
          </div>
        </header>
      )}

      {/* BODY: Zone 2 Ribbon + Zone 3 Explorer + Zone 4 Workspace + Inspector */}
      <div
        ref={shellColumnsRef}
        className="kveria-shell-columns flex min-h-0 flex-1 overflow-hidden"
      >
        {/* ZONE 2: 44px Left Icon Ribbon */}
        {!readerFullscreenActive && (
          <nav
            aria-label={uxT.ribbonLabel}
            data-testid="kveria-left-ribbon"
            className="kveria-ribbon shrink-0"
          >
            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                data-testid="kveria-ribbon-files"
                aria-label={uxT.ribbonFiles}
                aria-pressed={state.sidebarOpen}
                title={uxT.ribbonFiles}
                onClick={() => state.toggleSidebar()}
                className="kveria-ribbon-btn"
              >
                <IconFolder size={16} />
              </button>

              <button
                type="button"
                data-testid="kveria-ribbon-search"
                aria-label={uxT.ribbonSearch}
                title={`${uxT.ribbonSearch} (${vaultSearchShortcut})`}
                onClick={() => {
                  state.setVaultSearchTier("grep");
                  state.setVaultGrepOpen(true);
                }}
                className="kveria-ribbon-btn"
              >
                <IconSearch size={16} />
              </button>

              <button
                type="button"
                data-testid="kveria-ribbon-graph"
                aria-label={uxT.ribbonGraph}
                data-active={state.activeTabId === "graph" ? "true" : "false"}
                title={`${uxT.ribbonGraph} (Mod+G)`}
                onClick={() => state.openGraphPanel()}
                className="kveria-ribbon-btn"
              >
                <IconNetwork size={16} />
              </button>

              <button
                type="button"
                data-testid="kveria-ribbon-canvas"
                aria-label={canvasT.canvasPanelLabel}
                data-active={
                  focusedLeaf?.tabs.find(
                    (tab) => tab.key === focusedLeaf.activeTabKey,
                  )?.kind === "canvas"
                    ? "true"
                    : "false"
                }
                title={canvasT.canvasPanelLabel}
                onClick={() => {
                  void state.openCanvasPanel();
                }}
                className="kveria-ribbon-btn"
              >
                <IconPalette size={16} />
              </button>

              <button
                type="button"
                data-testid="kveria-ribbon-workflow"
                aria-label={workflowT.workflowPanelLabel}
                data-active={
                  focusedLeaf?.tabs.find(
                    (tab) => tab.key === focusedLeaf.activeTabKey,
                  )?.kind === "workflow"
                    ? "true"
                    : "false"
                }
                title={workflowT.workflowPanelLabel}
                onClick={() => {
                  void state.openWorkflowPanel();
                }}
                className="kveria-ribbon-btn"
              >
                <IconWorkflow size={16} />
              </button>

              <button
                type="button"
                data-testid="kveria-ribbon-palette"
                aria-label={uxT.ribbonPalette}
                title={uxT.ribbonPalette}
                onClick={() => state.setCommandPaletteOpen(true, "commands")}
                className="kveria-ribbon-btn"
              >
                <IconCommand size={16} />
              </button>

              <button
                type="button"
                data-testid="kveria-header-scratchpad-toggle"
                aria-label={uxT.ribbonScratchpad}
                aria-expanded={state.workspaceLayout.scratchpadOpen}
                title={uxT.ribbonScratchpad}
                onClick={() => state.toggleWorkspaceScratchpad()}
                className="kveria-ribbon-btn"
              >
                <IconLayers size={16} />
              </button>

              <button
                type="button"
                data-testid="kveria-ribbon-terminal"
                aria-label={uxT.ribbonTerminal}
                aria-expanded={state.agentTerminalOpen}
                title={uxT.ribbonTerminal}
                onClick={() => state.toggleAgentTerminal()}
                className="kveria-ribbon-btn"
              >
                <IconTerminal size={16} />
              </button>
            </div>

            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                data-testid="kveria-header-profile-avatar"
                aria-label={uxT.profileAvatarButtonLabel}
                aria-haspopup="dialog"
                title={uxT.profileAvatarButtonLabel}
                onClick={() => state.setSettingsOpen(true, "appearance")}
                className="kveria-ribbon-btn"
              >
                <ProfileAvatarBadge avatar={state.avatar} size="sm" />
              </button>

              <button
                type="button"
                data-testid="kveria-ribbon-settings"
                aria-label={uxT.ribbonSettings}
                aria-haspopup="dialog"
                title={uxT.ribbonSettings}
                onClick={() => state.setSettingsOpen(true)}
                className="kveria-ribbon-btn"
              >
                <IconSettings size={16} />
              </button>
            </div>
          </nav>
        )}

        {/* ZONE 3: Decluttered Left Explorer */}
        {!readerFullscreenActive && state.sidebarOpen && (
          <>
            <aside
              aria-label={t("workbenchSidebarTitle")}
              className="kveria-explorer-sidebar flex min-h-0 min-w-48 shrink-0 flex-col border-r p-2.5 text-sm"
              style={{
                width: `${state.workspaceLayout.sidebarRatio * 100}%`,
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
              }}
            >
              {state.activeVault === null ? (
                <div className="space-y-2 p-1">
                  <h2 className="text-xs font-semibold">
                    {t("workbenchSidebarTitle")}
                  </h2>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                    {t("workbenchEmptyTitle")}
                  </p>
                </div>
              ) : (
                <VaultExplorer
                  locale={state.locale}
                  vaultName={state.activeVault.name}
                  nodes={state.explorerSources}
                  searchQuery={state.explorerSearchQuery}
                  activeNodeId={state.activeExplorerNodeId}
                  viewMode={state.explorerViewMode}
                  itemCustomizations={state.itemCustomizations}
                  fileGroups={state.fileGroups}
                  activeFileGroupId={state.activeFileGroupId}
                  newFilePlacement={
                    state.activeVault.newFilePlacement ?? "active-folder"
                  }
                  sourceAccessById={sourceAccessById}
                  creationWarning={state.creationWarning}
                  lastCreatedItemPath={state.lastCreatedItemPath}
                  evidenceCards={state.evidenceCards}
                  activeNotePath={state.activeNotePath}
                  activeDocumentText={state.activeDocumentText}
                  onSearchChange={(query) =>
                    state.setExplorerSearchQuery(query)
                  }
                  onToggleFolder={(folderId) =>
                    state.toggleExplorerFolder(folderId)
                  }
                  onSelectNode={(nodeId) => state.selectExplorerNode(nodeId)}
                  onLocateMissingSource={(sourceNodeId) => {
                    void state.runRecoveryAction("locate-moved-folder", {
                      sourceNodeId,
                    });
                  }}
                  onIngestFiles={(files) => state.ingestDroppedFiles(files)}
                  onImportExternalFiles={handleImportExternalFiles}
                  onImportPaths={handleImportExternalPaths}
                  onCreateNote={(fileName, options) =>
                    state.createNewNote(fileName, undefined, undefined, options)
                  }
                  onCreateFile={(fileName, options) =>
                    state.createNewFile(fileName, undefined, undefined, options)
                  }
                  onCreateFolder={(folderName, options) =>
                    state.createNewFolder(
                      folderName,
                      undefined,
                      undefined,
                      options,
                    )
                  }
                  onRenameItem={(oldPath, newName) =>
                    state.renameVaultItem(oldPath, newName)
                  }
                  onTrashItem={(itemPath) => state.trashVaultItem(itemPath)}
                  onDetachSource={(sourceRefId) =>
                    state.requestDetachVaultSource(sourceRefId)
                  }
                  onMoveOrCopyItem={(input) => state.moveOrCopyVaultItem(input)}
                  onPromptCrossSourceMove={(prompt) =>
                    state.requestCrossSourceMovePrompt(prompt)
                  }
                  onAttachFolder={(input) => state.attachExternalFolder(input)}
                  onChangeNewFilePlacement={(placement) => {
                    void state.updateVaultSettings({
                      newFilePlacement: placement,
                    });
                  }}
                  onSelectFileGroup={(groupId) =>
                    state.setActiveFileGroupId(groupId)
                  }
                  onDismissCreationWarning={() =>
                    state.dismissCreationWarning()
                  }
                  onOpenVault={() => state.openVaultFromDisk()}
                  onOpenMapFolders={() => state.openMapFoldersDialog()}
                  onChangeViewMode={(mode) => state.setExplorerViewMode(mode)}
                  onUpdateItemCustomization={(itemPath, next) =>
                    state.updateItemCustomization(itemPath, next)
                  }
                  onCreateFileGroup={(input) => state.createFileGroup(input)}
                  onToggleFileGroupCollapsed={(groupId) =>
                    state.toggleFileGroupCollapsed(groupId)
                  }
                  onToggleGroupMembership={(groupId, itemPath) =>
                    state.toggleFileGroupMembership(groupId, itemPath)
                  }
                  onDeleteFileGroup={(groupId) =>
                    state.deleteFileGroup(groupId)
                  }
                  onSelectEvidenceCard={(cardId) =>
                    state.jumpToEvidenceCard(cardId)
                  }
                  onFindUnusedAttachments={() => {
                    state.setSettingsSection("editor");
                    state.setSettingsOpen(true);
                    void state.findUnusedAttachments();
                  }}
                />
              )}
            </aside>
            <ResizeDivider
              orientation="vertical"
              ratio={state.workspaceLayout.sidebarRatio}
              minRatio={0.12}
              maxRatio={0.4}
              ariaLabel={uxT.wmResizeLeftSidebar}
              testId="kveria-left-sidebar-divider"
              containerRef={shellColumnsRef}
              onRatioChange={(nextRatio, recordHistory) =>
                state.resizeSidebarRatio(nextRatio, recordHistory)
              }
            />
          </>
        )}

        {/* ZONE 4: Main Borderless Workspace Canvas */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <DropImportStatusBanner
            locale={state.locale}
            notice={state.dropImportNotice}
            error={state.dropImportError}
            onDismiss={() => state.dismissDropImportStatus()}
          />
          {readerFullscreenActive ? (
            <div
              data-testid="kveria-reader-fullscreen-surface"
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <h1 className="sr-only">{t("appTitle")}</h1>
              <ReaderSurface
                state={state}
                isFullscreen={true}
                onToggleFullscreen={() => state.exitReaderFullscreen()}
              />
            </div>
          ) : state.activeVault === null ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <div className="kveria-card max-w-xl p-6">
                <h1 className="text-lg font-bold">
                  {t("workbenchEmptyTitle")}
                </h1>
                <p
                  className="mt-2 text-sm"
                  style={{ color: "var(--text-muted)" }}
                >
                  {t("workbenchEmptyBody", { profileDir: state.profileDir })}
                </p>
                {state.vaultRestoreNotice !== null && (
                  <div
                    role="status"
                    aria-live="polite"
                    data-testid="kveria-vault-restore-notice"
                    className="mt-3 flex items-start justify-between gap-2 rounded-lg border p-3 text-xs"
                    style={{
                      backgroundColor: "var(--surface-elevated)",
                      borderColor: "var(--accent-primary)",
                    }}
                  >
                    <span>{state.vaultRestoreNotice}</span>
                    <button
                      type="button"
                      data-testid="kveria-vault-restore-notice-dismiss"
                      onClick={() => state.dismissVaultRestoreNotice()}
                      className="kveria-btn shrink-0 px-2.5 py-1 text-[11px]"
                    >
                      {uxT.vaultRestoreDismissButton}
                    </button>
                  </div>
                )}
                <div className="mt-4 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => state.openQuickstartVault()}
                    className="kveria-btn kveria-btn-primary min-h-8 min-w-6 px-4 py-1.5 text-sm font-semibold"
                  >
                    {t("workbenchCreateQuickstartButton")}
                  </button>
                  <button
                    type="button"
                    data-testid="kveria-empty-open-folder"
                    onClick={() => {
                      void handleEmptyFolderAction();
                    }}
                    className="kveria-btn kveria-btn-tonal min-h-8 min-w-6 px-3.5 py-1.5 text-sm font-medium"
                  >
                    <IconFolderOpen size={15} />
                    <span>{uxT.emptyOpenLocalFolderButton}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="kveria-empty-create-vault"
                    onClick={() => {
                      setEmptyActionMode((prev) =>
                        prev === "create-vault" ? "none" : "create-vault",
                      );
                      setEmptyInputValue("");
                    }}
                    className="kveria-btn min-h-8 min-w-6 px-3.5 py-1.5 text-sm"
                  >
                    {uxT.emptyCreateVaultButton}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleEmptyOpenManifestAction();
                    }}
                    className="kveria-btn min-h-8 min-w-6 px-3.5 py-1.5 text-sm"
                  >
                    {t("workbenchOpenVaultButton")}
                  </button>
                </div>

                {(state.profile?.recentVaultIds.length ?? 0) > 0 && (
                  <div
                    data-testid="kveria-empty-recent-vaults"
                    className="mt-4"
                  >
                    <p className="text-xs font-semibold">
                      {uxT.workbenchRecentVaultsTitle}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {state.profile?.recentVaultIds.map((vaultId) => (
                        <button
                          key={vaultId}
                          type="button"
                          data-testid={`kveria-empty-recent-vault-${vaultId}`}
                          aria-label={uxT.workbenchOpenRecentVaultLabel.replace(
                            "{vaultId}",
                            vaultId,
                          )}
                          onClick={() => {
                            void state.openVaultFromDisk(vaultId);
                          }}
                          className="kveria-btn min-h-7 px-3 py-1 text-xs"
                        >
                          {vaultId}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {emptyActionMode !== "none" && (
                  <form
                    onSubmit={(event) => {
                      void handleEmptyFormSubmit(event);
                    }}
                    data-testid="kveria-empty-action-form"
                    className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border p-3 text-xs"
                    style={{
                      backgroundColor: "var(--surface-panel)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <label
                      htmlFor="kveria-empty-action-input"
                      className="sr-only"
                    >
                      {emptyActionMode === "open-folder"
                        ? uxT.emptyOpenFolderPlaceholder
                        : emptyActionMode === "open-manifest"
                          ? uxT.emptyOpenManifestPlaceholder
                          : uxT.emptyCreateVaultPlaceholder}
                    </label>
                    <input
                      id="kveria-empty-action-input"
                      type="text"
                      value={emptyInputValue}
                      onChange={(event) =>
                        setEmptyInputValue(event.target.value)
                      }
                      placeholder={
                        emptyActionMode === "open-folder"
                          ? uxT.emptyOpenFolderPlaceholder
                          : emptyActionMode === "open-manifest"
                            ? uxT.emptyOpenManifestPlaceholder
                            : uxT.emptyCreateVaultPlaceholder
                      }
                      className="min-h-8 min-w-56 flex-1 rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    />
                    <button
                      type="submit"
                      className="kveria-btn kveria-btn-primary px-3.5 py-1.5 text-xs font-semibold"
                    >
                      {emptyActionMode === "open-folder"
                        ? uxT.emptyOpenFolderSubmit
                        : emptyActionMode === "open-manifest"
                          ? uxT.emptyOpenManifestSubmit
                          : uxT.emptyCreateVaultSubmit}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmptyActionMode("none")}
                      className="kveria-btn px-3 py-1.5 text-xs"
                    >
                      {uxT.explorerManualCancel}
                    </button>
                  </form>
                )}
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <h1 className="sr-only">
                {activeNoteTitle ?? state.activeVault.name ?? t("appTitle")}
              </h1>
              {showRecoveryPanel && (
                <div
                  className="border-b p-2"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <RecoveryBar
                    locale={state.locale}
                    notice={state.recoveryNotice}
                    error={state.recoveryError}
                    onRunAction={(action) => {
                      void state.runRecoveryAction(action);
                    }}
                    onManageDeviceFolders={() => state.openMapFoldersDialog()}
                    onDismissBanner={() => state.dismissRecoveryBanner()}
                  />
                </div>
              )}

              <WorkspaceCompositor
                locale={state.locale}
                layout={state.workspaceLayout}
                canUndo={state.layoutHistory.past.length > 0}
                modKey={state.workspaceWm.modKey}
                enableDragToDock={state.workspaceWm.enableDragToDock}
                hideSingleLeafHeader
                onResizeSplit={(splitId, nextRatio, recordHistory) =>
                  state.resizeWorkspaceSplit(splitId, nextRatio, recordHistory)
                }
                onSplitLeaf={(leafId, axis, tab, position) =>
                  state.splitWorkspaceLeaf(leafId, axis, tab, position)
                }
                onDockTab={(targetLeafId, tab, zone, sourceLeafId) =>
                  state.dockTabIntoWorkspaceLeaf(
                    targetLeafId,
                    tab,
                    zone,
                    sourceLeafId,
                  )
                }
                onDropExplorerNode={(nodeId, targetLeafId, zone) =>
                  state.openExplorerNodeInLeaf(nodeId, targetLeafId, zone)
                }
                onFocusTab={(leafId, tabKey) =>
                  state.focusWorkspaceLeafTab(leafId, tabKey)
                }
                onCloseTabOrLeaf={(leafId, tabKey) =>
                  state.closeWorkspaceTabOrLeaf(leafId, tabKey)
                }
                onMoveOrSwapTab={(fromLeafId, toLeafId, tabKey) =>
                  state.moveOrSwapWorkspaceLeafTab(fromLeafId, toLeafId, tabKey)
                }
                onToggleZoom={(leafId) => state.toggleWorkspaceZoomLeaf(leafId)}
                onPopOutTab={(leafId, tabKey) =>
                  state.popOutWorkspaceTab(leafId, tabKey)
                }
                onDockFloatingBack={(floatingId, targetLeafId, zone) =>
                  state.dockFloatingWorkspacePanelBack(
                    floatingId,
                    targetLeafId,
                    zone,
                  )
                }
                onUpdateFloatingBounds={(floatingId, bounds) =>
                  state.updateFloatingWorkspacePanelBounds(floatingId, bounds)
                }
                onToggleScratchpad={(open) =>
                  state.toggleWorkspaceScratchpad(open)
                }
                onSelectScratchpadTab={(tabKey) =>
                  state.selectWorkspaceScratchpadTab(tabKey)
                }
                onSendToScratchpad={(leafId, tabKey) =>
                  state.sendWorkspaceTabToScratchpad(leafId, tabKey)
                }
                onRecallFromScratchpad={(tabKey, targetLeafId, zone) =>
                  state.recallWorkspaceScratchpadTab(tabKey, targetLeafId, zone)
                }
                onUndoLayout={() => state.undoWorkspaceLayout()}
                renderPanel={(tab: PanelTabItem, hostId: string): ReactNode => {
                  if (tab.kind === "notes") {
                    const resolvedNotePath =
                      tab.notePath ?? state.activeNotePath;
                    const matchedExplorerNode =
                      resolvedNotePath !== null
                        ? findExplorerNodeByPath(
                            state.explorerSources,
                            resolvedNotePath,
                          )
                        : undefined;
                    const pluginViewerResolution = resolvePluginViewerTarget(
                      resolvedNotePath,
                      state.activePluginContributions,
                      state.pluginViewerHints,
                      matchedExplorerNode?.sourceRefId,
                    );
                    if (
                      resolvedNotePath !== null &&
                      pluginViewerResolution.mode === "plugin-viewer" &&
                      pluginViewerResolution.entry.viewer.panelKind ===
                        "canvas-projection"
                    ) {
                      return (
                        <PluginCanvasProjectionSurface
                          filePath={resolvedNotePath}
                          title={
                            tab.title ??
                            resolvedNotePath.split(/[\\/]/).pop() ??
                            "Canvas"
                          }
                          entry={pluginViewerResolution.entry}
                          sourceRefId={matchedExplorerNode?.sourceRefId ?? null}
                          state={state}
                        />
                      );
                    }
                    if (
                      resolvedNotePath !== null &&
                      pluginViewerResolution.mode !== "core-note"
                    ) {
                      return (
                        <PluginCustomPanelViewer
                          filePath={resolvedNotePath}
                          vaultId={state.activeVault?.id ?? null}
                          sourceRefId={matchedExplorerNode?.sourceRefId ?? null}
                          locale={state.locale}
                          theme={state.theme}
                          resolution={pluginViewerResolution}
                          onOpenPluginManager={() =>
                            state.setSettingsOpen(true, "plugins")
                          }
                        />
                      );
                    }
                    const tabBuffer =
                      resolvedNotePath !== null
                        ? state.noteBuffersByPath[resolvedNotePath]
                        : undefined;
                    const explorerFallback = matchedExplorerNode?.documentText;
                    const tabDocumentText =
                      tabBuffer?.text ??
                      (resolvedNotePath === state.activeNotePath ||
                      tab.notePath === undefined
                        ? state.activeDocumentText
                        : (explorerFallback ?? state.activeDocumentText));
                    const resolvedTitle =
                      tab.notePath?.split(/[\\/]/).pop() ?? activeNoteTitle;
                    const isReadingMode =
                      state.editorBehavior.defaultViewMode === "reading";
                    const syncBanner =
                      resolvedNotePath !== null ? (
                        <NoteSyncBanner
                          locale={state.locale}
                          noteTitle={
                            resolvedTitle ??
                            resolvedNotePath.split(/[\\/]/).pop() ??
                            "Note"
                          }
                          deletedOnDisk={tabBuffer?.deletedOnDisk === true}
                          conflict={tabBuffer?.externalConflict}
                          localText={tabDocumentText}
                          saving={state.savingNote}
                          onToggleDiff={() => {
                            void state.toggleNoteConflictDiff(resolvedNotePath);
                          }}
                          onReloadFromDisk={() => {
                            void state.resolveNoteConflictReloadFromDisk(
                              resolvedNotePath,
                            );
                          }}
                          onOverwriteDisk={() => {
                            void state.resolveNoteConflictOverwriteDisk(
                              resolvedNotePath,
                            );
                          }}
                          onSaveAsCopy={() => {
                            void state.resolveNoteConflictSaveAsCopy(
                              resolvedNotePath,
                            );
                          }}
                          onSaveDeletedBack={() => {
                            void state.saveDeletedNoteBackToDisk(
                              resolvedNotePath,
                            );
                          }}
                          onCloseDeletedTab={() => {
                            state.closeDeletedNoteTab(
                              resolvedNotePath,
                              tab.key,
                              hostId,
                            );
                          }}
                        />
                      ) : null;
                    return (
                      <div className="flex min-h-0 flex-1 flex-col">
                        {syncBanner}
                        {isReadingMode ? (
                          <>
                            <div
                              data-testid="kveria-reading-mode-banner"
                              className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1 text-xs"
                              style={{
                                backgroundColor:
                                  "var(--md-secondary-container)",
                                borderColor: "var(--border-subtle)",
                                color: "var(--md-on-secondary-container)",
                              }}
                            >
                              <span className="inline-flex items-center gap-1.5 font-medium">
                                <IconBookOpen size={13} />
                                <span>{uxT.editorReadingModeBadge}</span>
                              </span>
                              <button
                                type="button"
                                data-testid="kveria-reading-exit-button"
                                onClick={() =>
                                  state.updateEditorBehavior({
                                    defaultViewMode: "live-preview",
                                  })
                                }
                                className="kveria-btn px-2.5 py-0.5 text-[11px] font-medium"
                              >
                                {t("workbenchTabNotes")}
                              </button>
                            </div>
                            <StreamdownMathView
                              markdown={tabDocumentText}
                              locale={state.locale}
                              theme={state.theme}
                              noteTitle={resolvedTitle}
                              showInlineTitle={
                                state.editorBehavior.showInlineTitle
                              }
                              resolveImageUrl={(rawSrc) =>
                                state.resolveEditorImageUrl(
                                  tab.notePath ?? state.activeNotePath,
                                  rawSrc,
                                )
                              }
                              onOpenExternalUrl={openExternalUrlSafely}
                            />
                          </>
                        ) : (
                          <>
                            <div className="flex items-center justify-between gap-2 px-4 pt-1">
                              <span
                                className="text-[11px]"
                                style={{ color: "var(--text-muted)" }}
                              >
                                {uxT.editorSlashHint}
                              </span>
                              <button
                                type="button"
                                data-testid="kveria-notes-reading-toggle"
                                onClick={() =>
                                  state.updateEditorBehavior({
                                    defaultViewMode: "reading",
                                  })
                                }
                                className="kveria-btn px-2 py-0.5 text-[11px] font-medium"
                              >
                                <IconBookOpen size={12} />
                                <span>
                                  {uxT.editorReadingModeSwitchToReading}
                                </span>
                              </button>
                            </div>
                            <MarkdownEditor
                              value={tabDocumentText}
                              documentKey={
                                tabBuffer?.bufferId ?? resolvedNotePath
                              }
                              locale={state.locale}
                              livePreviewEnabled={state.livePreviewEnabled}
                              vimEnabled={state.vimPreviewEnabled}
                              showLineNumbers={
                                state.editorBehavior.showLineNumbers
                              }
                              spellcheck={state.editorBehavior.spellcheck}
                              autoPairBrackets={
                                state.editorBehavior.autoPairBrackets
                              }
                              tabSize={state.editorBehavior.tabSize}
                              showInlineTitle={
                                state.editorBehavior.showInlineTitle
                              }
                              noteTitle={resolvedTitle}
                              jumpToRequest={jumpToRequest}
                              activeCitation={state.activeCitationSpan}
                              compressOversizedImages={
                                state.compressOversizedImages
                              }
                              onPasteOrDropAttachment={(attachment) =>
                                state.savePastedOrDroppedAttachment(
                                  tab.notePath ?? state.activeNotePath,
                                  attachment,
                                )
                              }
                              resolveImageUrl={(rawSrc) =>
                                state.resolveEditorImageUrl(
                                  tab.notePath ?? state.activeNotePath,
                                  rawSrc,
                                )
                              }
                              resolveAnchorPreview={(uri) =>
                                state.resolveAnchorPreview(uri)
                              }
                              onJumpToAnchor={(uri) => {
                                void state.jumpToVisualAnchorUri(uri);
                              }}
                              onChange={(nextText) =>
                                state.setNoteBufferText(
                                  tab.notePath ?? state.activeNotePath,
                                  nextText,
                                )
                              }
                              onToggleLivePreview={(enabled) =>
                                state.setLivePreviewEnabled(enabled)
                              }
                              onToggleVim={(enabled) =>
                                state.setVimPreviewEnabled(enabled)
                              }
                              onCursorUtf8OffsetChange={(offset) =>
                                state.setCursorUtf8Offset(offset)
                              }
                              onVimStatusChange={(nextVim) =>
                                setVimStatus(nextVim)
                              }
                            />
                          </>
                        )}
                      </div>
                    );
                  }
                  if (tab.kind === "canvas") {
                    return (
                      <>
                        <h1 className="sr-only">{canvasT.canvasPanelLabel}</h1>
                        <CanvasWorkbenchSurface
                          state={state}
                          filePath={tab.notePath ?? null}
                          title={tab.title}
                        />
                      </>
                    );
                  }
                  if (tab.kind === "workflow") {
                    return (
                      <>
                        <h1 className="sr-only">
                          {workflowT.workflowPanelLabel}
                        </h1>
                        <WorkflowWorkbenchSurface
                          state={state}
                          filePath={tab.notePath ?? null}
                          title={tab.title}
                        />
                      </>
                    );
                  }
                  if (tab.kind === "graph") {
                    return (
                      <>
                        <h1 className="sr-only">{uxT.ribbonGraph}</h1>
                        <VaultGraphView
                          locale={state.locale}
                          nodes={state.explorerSources}
                          fileGroups={state.fileGroups}
                          itemCustomizations={state.itemCustomizations}
                          graphConfig={state.appearance.graph}
                          pluginGraphDefaults={
                            state.activePluginContributions.graphDefaults ?? []
                          }
                          evidenceCards={state.evidenceCards}
                          activeNotePath={state.activeNotePath}
                          activeDocumentText={state.activeDocumentText}
                          activeNodeId={state.activeExplorerNodeId}
                          onSelectNode={(nodeId, opts) =>
                            state.selectExplorerNode(nodeId, opts)
                          }
                          onSelectEvidenceCard={(cardId) =>
                            state.jumpToEvidenceCard(cardId)
                          }
                          onSplitNodeRight={(nodeId) =>
                            state.openExplorerNodeInSplit(nodeId, "horizontal")
                          }
                          onSplitNodeDown={(nodeId) =>
                            state.openExplorerNodeInSplit(nodeId, "vertical")
                          }
                          onPopOutNode={(nodeId) => {
                            void state.popOutExplorerNode(nodeId);
                          }}
                          onUpdateItemCustomization={(itemPath, next) =>
                            state.updateItemCustomization(itemPath, next)
                          }
                          onToggleGroupMembership={(groupId, itemPath) =>
                            state.toggleFileGroupMembership(groupId, itemPath)
                          }
                          renderCustomizationPicker={(picker) => (
                            <EmojiAvatarPicker
                              locale={picker.locale}
                              mode="item-icon"
                              selectedEmoji={picker.selectedEmoji}
                              selectedImageDataUrl={picker.selectedImageDataUrl}
                              accentSeed={picker.accentSeed}
                              allowDefaultAccent={picker.allowDefaultAccent}
                              onSelectEmoji={picker.onSelectEmoji}
                              onSelectImage={picker.onSelectImage}
                              onSelectAccent={picker.onSelectAccent}
                              onReset={picker.onReset}
                            />
                          )}
                          projection={state.graphProjection}
                          commits={state.graphCommits}
                          projectionLoading={state.graphLoading}
                          projectionError={state.graphError}
                          graphQuery={state.graphQuery}
                          onProjectionQueryChange={(patch) => {
                            void state.projectVaultGraph(patch);
                          }}
                          onJumpToProvenance={(target, opts) =>
                            state.jumpToGraphProvenance(target, opts)
                          }
                          saveDialogOpen={state.graphSaveDialogOpen}
                          onSaveDialogOpenChange={(open) =>
                            state.setGraphSaveDialogOpen(open)
                          }
                          onSaveGraphView={(request) =>
                            state.saveGraphViewAsCanvas(request)
                          }
                        />
                      </>
                    );
                  }
                  if (tab.kind === "reader") {
                    return (
                      <>
                        <h1 className="sr-only">{t("appTitle")}</h1>
                        <ReaderSurface
                          state={state}
                          isFullscreen={readerFullscreenActive}
                          onToggleFullscreen={() => {
                            if (state.readerFullscreen) {
                              state.exitReaderFullscreen();
                            } else {
                              state.enterReaderFullscreen();
                            }
                          }}
                        />
                      </>
                    );
                  }
                  if (tab.kind === "evidence") {
                    return (
                      <>
                        <h1 className="sr-only">{uxT.evidenceSectionTitle}</h1>
                        <EvidenceInspector
                          locale={state.locale}
                          cards={state.evidenceCards}
                          activeFilter={state.evidenceFilter}
                          onFilterChange={(filter) =>
                            state.setEvidenceFilter(filter)
                          }
                          onJumpToCard={(cardId) =>
                            state.jumpToEvidenceCard(cardId)
                          }
                          onRunRecovery={(action) => {
                            void state.runRecoveryAction(action);
                          }}
                          qcceQuery={state.qcceQuery}
                          qcceAsOfInput={state.qcceAsOfInput}
                          qcceMaxCards={state.qcceMaxCards}
                          qcceLoading={state.qcceLoading}
                          qcceError={state.qcceError}
                          qcceLastQuery={state.qcceLastQuery}
                          qcceCoverageTier={state.qcceCoverageTier}
                          qcceDegradedToL0KeywordOnly={
                            state.qcceDegradedToL0KeywordOnly
                          }
                          qcceL0FallbackNotice={state.qcceL0FallbackNotice}
                          qcceLocalQueryCostUsd={state.qcceLocalQueryCostUsd}
                          qcceAsOfCommitSeq={state.qcceAsOfCommitSeq}
                          profile={state.profile}
                          airGapped={state.privacyCostSettings.airGapped}
                          onQcceQueryChange={(q) => state.setQcceQuery(q)}
                          onQcceAsOfInputChange={(asOf) =>
                            state.setQcceAsOfInput(asOf)
                          }
                          onQcceMaxCardsChange={(max) =>
                            state.setQcceMaxCards(max)
                          }
                          onRunQcceQuery={(overrides) =>
                            state.runQcceQuery(overrides)
                          }
                          onResetQcceQuery={() => state.resetQcceQuery()}
                          onSynthesizeWithAi={() =>
                            state.handoffEvidenceToAgentSynthesis()
                          }
                          qcceUnextractedHitCount={
                            state.qcceUnextractedMatchedDocIds.length
                          }
                          qcceExtractHitEstimateBadge={
                            state.l1HitExtractPlan?.displayBadge ?? null
                          }
                          qcceExtractHitEstimating={state.l1ExtractHitsLoading}
                          qcceExtractHitsLoading={state.l1ExtractHitsLoading}
                          qcceExtractPromptDismissed={
                            state.l1ExtractPromptDismissed
                          }
                          onQcceAnswerNowFromL0={() =>
                            state.answerQcceHitsFromL0Now()
                          }
                          onQcceExtractHitDocs={() => {
                            void state.extractQcceHitDocs();
                          }}
                          onQcceDismissExtractPrompt={() =>
                            state.dismissQcceExtractPrompt()
                          }
                        />
                      </>
                    );
                  }
                  if (tab.kind === "terminal") {
                    return (
                      <AgentTerminalDrawer
                        locale={state.locale}
                        theme={state.theme}
                        monoFontFamily={state.appearance.monoFontFamily}
                        monoFontSizePx={state.appearance.monoFontSizePx}
                        capabilityApproved={state.ptyCapabilityApproved}
                        sessions={state.ptySessions}
                        activeSessionId={state.activePtySessionId}
                        notice={state.ptyNotice}
                        error={state.ptyError}
                        onToggleCapabilityApproval={(approved) =>
                          state.setPtyCapabilityApproved(approved)
                        }
                        onStartSession={(input) => state.openPtySession(input)}
                        onSelectSession={(sessionId) =>
                          state.selectPtySession(sessionId)
                        }
                        onWriteSession={(sessionId, data) =>
                          state.writePtySession(sessionId, data)
                        }
                        onResizeSession={(sessionId, cols, rows) =>
                          state.resizePtySession(sessionId, cols, rows)
                        }
                        onClearOutput={(sessionId) =>
                          state.clearPtySessionOutput(sessionId)
                        }
                        onCloseSession={(sessionId) =>
                          state.closePtySession(sessionId)
                        }
                        onHideDrawer={() =>
                          state.toggleWorkspaceScratchpad(false)
                        }
                        onDismissBanner={() => state.dismissPtyBanner()}
                      />
                    );
                  }
                  if (tab.kind === "explorer" && state.activeVault !== null) {
                    return (
                      <VaultExplorer
                        locale={state.locale}
                        vaultName={state.activeVault.name}
                        nodes={state.explorerSources}
                        searchQuery={state.explorerSearchQuery}
                        activeNodeId={state.activeExplorerNodeId}
                        viewMode={state.explorerViewMode}
                        itemCustomizations={state.itemCustomizations}
                        fileGroups={state.fileGroups}
                        activeFileGroupId={state.activeFileGroupId}
                        newFilePlacement={
                          state.activeVault.newFilePlacement ?? "active-folder"
                        }
                        sourceAccessById={sourceAccessById}
                        creationWarning={state.creationWarning}
                        lastCreatedItemPath={state.lastCreatedItemPath}
                        onSearchChange={(query) =>
                          state.setExplorerSearchQuery(query)
                        }
                        onToggleFolder={(folderId) =>
                          state.toggleExplorerFolder(folderId)
                        }
                        onSelectNode={(nodeId) =>
                          state.selectExplorerNode(nodeId)
                        }
                        onLocateMissingSource={(sourceNodeId) => {
                          void state.runRecoveryAction("locate-moved-folder", {
                            sourceNodeId,
                          });
                        }}
                        onIngestFiles={(files) =>
                          state.ingestDroppedFiles(files)
                        }
                        onImportExternalFiles={handleImportExternalFiles}
                        onImportPaths={handleImportExternalPaths}
                        onCreateNote={(fileName, options) =>
                          state.createNewNote(
                            fileName,
                            undefined,
                            undefined,
                            options,
                          )
                        }
                        onCreateFile={(fileName, options) =>
                          state.createNewFile(
                            fileName,
                            undefined,
                            undefined,
                            options,
                          )
                        }
                        onCreateFolder={(folderName, options) =>
                          state.createNewFolder(
                            folderName,
                            undefined,
                            undefined,
                            options,
                          )
                        }
                        onRenameItem={(oldPath, newName) =>
                          state.renameVaultItem(oldPath, newName)
                        }
                        onTrashItem={(itemPath) =>
                          state.trashVaultItem(itemPath)
                        }
                        onDetachSource={(sourceRefId) =>
                          state.requestDetachVaultSource(sourceRefId)
                        }
                        onMoveOrCopyItem={(input) =>
                          state.moveOrCopyVaultItem(input)
                        }
                        onPromptCrossSourceMove={(prompt) =>
                          state.requestCrossSourceMovePrompt(prompt)
                        }
                        onAttachFolder={(input) =>
                          state.attachExternalFolder(input)
                        }
                        onChangeNewFilePlacement={(placement) => {
                          void state.updateVaultSettings({
                            newFilePlacement: placement,
                          });
                        }}
                        onSelectFileGroup={(groupId) =>
                          state.setActiveFileGroupId(groupId)
                        }
                        onDismissCreationWarning={() =>
                          state.dismissCreationWarning()
                        }
                        onOpenVault={() => state.openVaultFromDisk()}
                        onOpenMapFolders={() => state.openMapFoldersDialog()}
                        onChangeViewMode={(mode) =>
                          state.setExplorerViewMode(mode)
                        }
                        onUpdateItemCustomization={(itemPath, next) =>
                          state.updateItemCustomization(itemPath, next)
                        }
                        onCreateFileGroup={(input) =>
                          state.createFileGroup(input)
                        }
                        onToggleFileGroupCollapsed={(groupId) =>
                          state.toggleFileGroupCollapsed(groupId)
                        }
                        onToggleGroupMembership={(groupId, itemPath) =>
                          state.toggleFileGroupMembership(groupId, itemPath)
                        }
                        onDeleteFileGroup={(groupId) =>
                          state.deleteFileGroup(groupId)
                        }
                        onFindUnusedAttachments={() => {
                          state.setSettingsSection("editor");
                          state.setSettingsOpen(true);
                          void state.findUnusedAttachments();
                        }}
                        onExtractL1Scope={(scope) => {
                          void state.openL1ExtractConsent(scope);
                        }}
                      />
                    );
                  }
                  if (tab.kind === "inspector") {
                    return (
                      <ContextInspectorPanel
                        state={state}
                        sessionId={tab.agentSessionId}
                        variant="panel"
                      />
                    );
                  }
                  return (
                    <AgentChatPanel
                      state={state}
                      sessionId={tab.agentSessionId}
                      leafId={hostId}
                    />
                  );
                }}
              />
            </div>
          )}

          {!readerFullscreenActive && state.agentTerminalOpen && (
            <AgentTerminalDrawer
              locale={state.locale}
              theme={state.theme}
              monoFontFamily={state.appearance.monoFontFamily}
              monoFontSizePx={state.appearance.monoFontSizePx}
              capabilityApproved={state.ptyCapabilityApproved}
              sessions={state.ptySessions}
              activeSessionId={state.activePtySessionId}
              notice={state.ptyNotice}
              error={state.ptyError}
              onToggleCapabilityApproval={(approved) =>
                state.setPtyCapabilityApproved(approved)
              }
              onStartSession={(input) => state.openPtySession(input)}
              onSelectSession={(sessionId) => state.selectPtySession(sessionId)}
              onWriteSession={(sessionId, data) =>
                state.writePtySession(sessionId, data)
              }
              onResizeSession={(sessionId, cols, rows) =>
                state.resizePtySession(sessionId, cols, rows)
              }
              onClearOutput={(sessionId) =>
                state.clearPtySessionOutput(sessionId)
              }
              onCloseSession={(sessionId) => state.closePtySession(sessionId)}
              onHideDrawer={() => state.toggleAgentTerminal()}
              onDismissBanner={() => state.dismissPtyBanner()}
            />
          )}
        </main>

        {!readerFullscreenActive && state.inspectorOpen && (
          <>
            <ResizeDivider
              orientation="vertical"
              ratio={state.workspaceLayout.inspectorRatio}
              minRatio={0.12}
              maxRatio={0.4}
              invertDelta
              ariaLabel={uxT.wmResizeRightInspector}
              testId="kveria-right-inspector-divider"
              containerRef={shellColumnsRef}
              onRatioChange={(nextRatio, recordHistory) =>
                state.resizeInspectorRatio(nextRatio, recordHistory)
              }
            />
            <DocumentInspectorPanel
              locale={state.locale}
              activeVault={state.activeVault}
              activeTabId={state.activeTabId}
              documentText={
                state.activeTabId === "reader" ? "" : state.activeDocumentText
              }
              activeNotePath={
                state.activeTabId === "reader"
                  ? state.readerSourcePath
                  : state.activeNotePath
              }
              explorerSources={state.explorerSources}
              evidenceCards={state.evidenceCards}
              groundedCardCount={state.groundedCardCount}
              widthStyle={`${state.workspaceLayout.inspectorRatio * 100}%`}
              onSelectHeading={(offset) => {
                state.setActiveTab("notes");
                setJumpToRequest((prev) => ({
                  offset,
                  seq: (prev?.seq ?? 0) + 1,
                }));
              }}
              onJumpToEvidenceCard={(cardId) =>
                state.jumpToEvidenceCard(cardId)
              }
              onOpenBacklink={(sourcePath) => {
                const sourceNode = findExplorerNodeByPath(
                  state.explorerSources,
                  sourcePath,
                );
                if (sourceNode !== null) {
                  state.selectExplorerNode(sourceNode.id);
                }
              }}
            />
          </>
        )}
      </div>

      {/* 24px Quiet Bottom Status Bar */}
      {!readerFullscreenActive && (
        <footer
          role="contentinfo"
          aria-label={uxT.statusBarLabel}
          data-testid="kveria-status-bar"
          className="kveria-statusbar"
        >
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              data-testid="kveria-status-vault-health"
              aria-expanded={showRecoveryPanel}
              onClick={() => state.toggleRecoveryBar()}
              className="kveria-statusbar-item"
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor:
                    warningCount > 0
                      ? "var(--status-warning)"
                      : "var(--status-success)",
                }}
              />
              <span>
                {warningCount > 0
                  ? uxT.statusVaultWarningsFormat.replace(
                      "{count}",
                      String(warningCount),
                    )
                  : uxT.statusVaultReady}
              </span>
            </button>

            {state.privacyCostSettings.airGapped && (
              <button
                type="button"
                data-testid="kveria-header-airgap-badge"
                onClick={() => state.setSettingsOpen(true, "privacy")}
                className="kveria-statusbar-item font-semibold"
                style={{ color: "var(--status-warning)" }}
              >
                <IconShield size={11} />
                <span>{uxT.settingsAirGapHeaderBadge}</span>
              </button>
            )}
          </div>

          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              data-testid="kveria-header-qcce-badge"
              aria-label={uxT.statusBacklinksFormat.replace(
                "{count}",
                String(state.groundedCardCount),
              )}
              title={uxT.statusBacklinksFormat.replace(
                "{count}",
                String(state.groundedCardCount),
              )}
              onClick={() => state.setActiveTab("evidence")}
              className="kveria-statusbar-item"
            >
              <IconShield size={12} />
              <span className="sr-only">
                {uxT.statusBacklinksFormat.replace(
                  "{count}",
                  String(state.groundedCardCount),
                )}
              </span>
            </button>

            <span data-testid="kveria-status-word-count">
              {uxT.statusWordsFormat.replace(
                "{count}",
                String(noteStats.words),
              )}{" "}
              ·{" "}
              {uxT.statusCharsFormat.replace(
                "{count}",
                String(noteStats.chars),
              )}
            </span>

            <span data-testid="kveria-k5-offset" className="sr-only">
              {edT.k5ByteOffsetLabel}: {state.cursorUtf8Offset}
            </span>

            {citationVerification !== null &&
              (citationVerification.valid ? (
                <span
                  data-testid="kveria-k5-badge"
                  data-status="verified"
                  className="kveria-statusbar-item font-semibold"
                  style={{ color: "var(--accent-primary)" }}
                >
                  {edT.k5VerifiedBadge}
                </span>
              ) : (
                <span
                  data-testid="kveria-k5-badge"
                  data-status="mismatch"
                  className="kveria-statusbar-item font-semibold"
                  style={{ color: "var(--status-danger)" }}
                >
                  {edT.k5MismatchBadge}
                </span>
              ))}

            <button
              type="button"
              data-testid="kveria-vim-badge"
              aria-pressed={state.vimPreviewEnabled}
              onClick={() =>
                state.setVimPreviewEnabled(!state.vimPreviewEnabled)
              }
              className="kveria-statusbar-item"
            >
              {vimBadgeText}
            </button>

            {state.activeVault !== null && state.noteSaveNotice !== null && (
              <span
                role="status"
                aria-live="polite"
                data-testid="kveria-note-sync-notice"
                className="kveria-statusbar-item"
                style={{ color: "var(--accent-primary)" }}
              >
                {state.noteSaveNotice}
              </span>
            )}

            {state.activeVault !== null && (
              <button
                type="button"
                data-testid="kveria-header-save-note"
                data-dirty={state.noteDirty ? "true" : "false"}
                onClick={() => {
                  void state.saveActiveNote();
                }}
                className="kveria-statusbar-item font-medium"
                style={{
                  color: state.noteDirty
                    ? "var(--accent-primary)"
                    : "var(--text-muted)",
                }}
              >
                <IconSave size={11} />
                <span>
                  {state.noteDirty
                    ? uxT.headerUnsavedBadge
                    : uxT.headerSavedBadge}
                </span>
              </button>
            )}
          </div>
        </footer>
      )}

      <CommandPaletteDialog
        open={state.commandPaletteOpen}
        locale={state.locale}
        mode={state.commandPaletteMode}
        items={commandPaletteItems}
        onClose={() => state.setCommandPaletteOpen(false)}
        onSwitchToExactGrep={(q) => {
          state.setVaultSearchTier("grep");
          state.setVaultGrepQuery(q);
          state.setVaultGrepOpen(true);
        }}
        onSwitchToAskVault={(q) => state.openQcceSearchDialog(q)}
      />

      <VaultGrepDialog
        open={state.vaultGrepOpen}
        locale={state.locale}
        query={state.vaultGrepQuery}
        mode={state.vaultGrepMode}
        caseSensitive={state.vaultGrepCaseSensitive}
        wholeWord={state.vaultGrepWholeWord}
        sourceId={state.vaultGrepSourceId}
        availableSources={
          state.activeVault?.sources.map((src) => ({
            id: src.id,
            label: src.label,
          })) ?? []
        }
        includeGlobs={state.vaultGrepIncludeGlobs}
        excludeGlobs={state.vaultGrepExcludeGlobs}
        maxMatches={state.vaultGrepMaxMatches}
        contextLines={state.vaultGrepContextLines}
        history={state.vaultGrepHistory}
        pinnedQuery={state.vaultGrepPinnedQuery}
        loading={state.vaultGrepLoading}
        loadingMore={state.vaultGrepLoadingMore}
        error={state.vaultGrepError}
        result={state.vaultGrepResult}
        onClose={() => state.setVaultGrepOpen(false)}
        onQueryChange={(query) => state.setVaultGrepQuery(query)}
        onModeChange={(mode) => state.setVaultGrepMode(mode)}
        onCaseSensitiveChange={(cs) => state.setVaultGrepCaseSensitive(cs)}
        onWholeWordChange={(ww) => state.setVaultGrepWholeWord(ww)}
        onSourceIdChange={(srcId) => state.setVaultGrepSourceId(srcId)}
        onIncludeGlobsChange={(globs) => state.setVaultGrepIncludeGlobs(globs)}
        onExcludeGlobsChange={(globs) => state.setVaultGrepExcludeGlobs(globs)}
        onMaxMatchesChange={(max) => state.setVaultGrepMaxMatches(max)}
        onContextLinesChange={(ctx) => state.setVaultGrepContextLines(ctx)}
        onClearHistory={() => state.clearVaultGrepHistory()}
        onPinResults={() => state.pinVaultGrepResults()}
        onLoadMore={() => state.loadMoreVaultGrepMatches()}
        onSearch={(overrides) => state.runVaultGrep(overrides)}
        onSelectMatch={(match, openInNewTab) =>
          state.jumpToVaultGrepMatch(match, openInNewTab)
        }
        searchTier={state.vaultSearchTier}
        onSearchTierChange={(tier) => state.setVaultSearchTier(tier)}
        onOpenQuickOpen={() => state.setCommandPaletteOpen(true, "quick-open")}
        qcceQuery={state.qcceQuery}
        qcceAsOfInput={state.qcceAsOfInput}
        qcceMaxCards={state.qcceMaxCards}
        qcceLoading={state.qcceLoading}
        qcceError={state.qcceError}
        qcceLastQuery={state.qcceLastQuery}
        qcceCoverageTier={state.qcceCoverageTier}
        qcceDegradedToL0KeywordOnly={state.qcceDegradedToL0KeywordOnly}
        qcceL0FallbackNotice={state.qcceL0FallbackNotice}
        qcceLocalQueryCostUsd={state.qcceLocalQueryCostUsd}
        qcceAsOfCommitSeq={state.qcceAsOfCommitSeq}
        qcceCards={state.evidenceCards}
        profile={state.profile}
        airGapped={state.privacyCostSettings.airGapped}
        onQcceQueryChange={(q) => state.setQcceQuery(q)}
        onQcceAsOfInputChange={(asOf) => state.setQcceAsOfInput(asOf)}
        onQcceMaxCardsChange={(max) => state.setQcceMaxCards(max)}
        onRunQcceQuery={(overrides) => state.runQcceQuery(overrides)}
        onJumpToEvidenceCard={(cardId) => state.jumpToEvidenceCard(cardId)}
        onSynthesizeWithAi={() => state.handoffEvidenceToAgentSynthesis()}
        qcceUnextractedHitCount={state.qcceUnextractedMatchedDocIds.length}
        qcceExtractHitEstimateBadge={
          state.l1HitExtractPlan?.displayBadge ?? null
        }
        qcceExtractHitEstimating={state.l1ExtractHitsLoading}
        qcceExtractHitsLoading={state.l1ExtractHitsLoading}
        qcceExtractPromptDismissed={state.l1ExtractPromptDismissed}
        onQcceAnswerNowFromL0={() => state.answerQcceHitsFromL0Now()}
        onQcceExtractHitDocs={() => {
          void state.extractQcceHitDocs();
        }}
        onQcceDismissExtractPrompt={() => state.dismissQcceExtractPrompt()}
      />

      {state.vaultGrepPinnedResult !== null &&
        state.vaultGrepPinnedResult.matches.length > 0 && (
          <aside
            data-testid="kveria-vault-grep-pinned-panel"
            aria-label={uxT.vaultGrepPinnedTitle
              .replace("{query}", state.vaultGrepPinnedQuery ?? "")
              .replace(
                "{count}",
                String(state.vaultGrepPinnedResult.matches.length),
              )}
            className="fixed right-3 bottom-8 z-30 flex max-h-56 w-80 flex-col overflow-hidden rounded-lg border shadow-lg"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            <div
              className="flex items-center justify-between gap-2 border-b px-2.5 py-1.5 text-[11px] font-semibold"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <span className="truncate">
                {uxT.vaultGrepPinnedTitle
                  .replace("{query}", state.vaultGrepPinnedQuery ?? "")
                  .replace(
                    "{count}",
                    String(state.vaultGrepPinnedResult.matches.length),
                  )}
              </span>
              <button
                type="button"
                data-testid="kveria-vault-grep-unpin"
                onClick={() => state.clearPinnedVaultGrepResults()}
                className="shrink-0 text-[10px] underline opacity-75 hover:opacity-100"
                style={{ color: "var(--text-muted)" }}
              >
                {uxT.vaultGrepUnpinResults}
              </button>
            </div>
            <ul className="min-h-0 flex-1 divide-y overflow-y-auto text-[11px]">
              {state.vaultGrepPinnedResult.matches.map((match, idx) => (
                <li
                  key={`${match.sourceRefId}:${match.relativePath}:${match.line}:${match.column}:${idx}`}
                >
                  <button
                    type="button"
                    onClick={() => state.jumpToVaultGrepMatch(match, false)}
                    className="flex w-full flex-col gap-0.5 px-2.5 py-1.5 text-left hover:opacity-90"
                  >
                    <span className="truncate font-medium">
                      {match.relativePath}:{match.line}:{match.column}
                    </span>
                    <span
                      className="truncate font-mono text-[10px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {match.lineText}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        )}

      <SettingsDialog
        open={state.settingsOpen}
        activeSection={state.settingsSection}
        locale={state.locale}
        theme={state.theme}
        appearance={state.appearance}
        avatar={state.avatar}
        editorBehavior={state.editorBehavior}
        vimPreviewEnabled={state.vimPreviewEnabled}
        keymapOverrides={state.keymapOverrides}
        workspaceWm={state.workspaceWm}
        hardwareAcceleration={state.hardwareAcceleration}
        hardwareAccelerationRestartRequired={
          state.hardwareAccelerationRestartRequired
        }
        gpuStatus={state.gpuStatus}
        mcpStatus={state.mcpStatus}
        mcpStatusLoading={state.mcpStatusLoading}
        mcpStatusError={state.mcpStatusError}
        onRefreshMcpStatus={() => {
          void state.refreshMcpStatus();
        }}
        privacyCost={state.privacyCostSettings}
        plugins={state.installedPlugins}
        activeContributions={state.activePluginContributions}
        activeVaultId={state.activeVault?.id ?? null}
        newFilePlacement={
          state.activeVault?.newFilePlacement ?? "active-folder"
        }
        defaultTargetSourceId={state.activeVault?.defaultTargetSourceId ?? null}
        linkUpdatePolicy={state.activeVault?.linkUpdatePolicy ?? "always"}
        pendingConsentPluginId={state.pendingConsentPluginId}
        pluginNotice={state.pluginNotice}
        pluginError={state.pluginError}
        onClose={() => state.setSettingsOpen(false)}
        onSelectSection={(section) => state.setSettingsSection(section)}
        onSelectLocale={(locale) => state.selectLocale(locale)}
        onSelectTheme={(theme) => state.selectTheme(theme)}
        onSelectPluginTheme={(selectionId) =>
          state.selectPluginTheme(selectionId)
        }
        onUpdateAppearance={(patch) => state.updateAppearance(patch)}
        pluginGraphDefaults={
          state.activePluginContributions.graphDefaults ?? []
        }
        onUpdateGraphConfig={(patch) => state.updateGraphConfig(patch)}
        onResetGraphConfig={() => state.resetGraphConfig()}
        onUpdateCanvasConfig={(patch) => state.updateCanvasConfig(patch)}
        onResetCanvasConfig={() => state.resetCanvasConfig()}
        onUpdateAvatar={(nextAvatar) => state.updateAvatar(nextAvatar)}
        onUpdateEditorBehavior={(patch) => state.updateEditorBehavior(patch)}
        onUpdateVaultSettings={(patch) => state.updateVaultSettings(patch)}
        onToggleVimPreview={(enabled) => state.setVimPreviewEnabled(enabled)}
        onUpdateKeymapOverrides={(overrides) =>
          state.updateKeymapOverrides(overrides)
        }
        onUpdateWorkspaceWm={(patch) => state.updateWorkspaceWm(patch)}
        onToggleHardwareAcceleration={(enabled) => {
          void state.setHardwareAcceleration(enabled);
        }}
        onRunVaultDoctor={() => {
          void state.runRecoveryAction("verify-citations");
        }}
        onUpdatePrivacyCost={(patch) => state.updatePrivacyCostSettings(patch)}
        providers={state.profile?.providers ?? []}
        activeProviderId={state.profile?.activeProviderId ?? null}
        credentialRefs={state.credentialRefs}
        providerNotice={state.providerNotice}
        providerError={state.providerError}
        onSaveProvider={(binding, options) =>
          state.saveProviderBinding(binding, options)
        }
        onRemoveProvider={(providerId) =>
          state.removeProviderBinding(providerId)
        }
        onSelectActiveProvider={(providerId) =>
          state.selectActiveProvider(providerId)
        }
        onStoreCredential={(input) => state.storeProviderCredential(input)}
        onDeleteCredential={(keyRef) => state.deleteProviderCredential(keyRef)}
        onClearProviderFeedback={() => state.clearProviderFeedback()}
        onTogglePlugin={(pluginId) => {
          void state.togglePluginEnabled(pluginId);
        }}
        onTogglePluginVault={(pluginId, enabledInVault) => {
          void state.togglePluginVaultOverride(pluginId, enabledInVault);
        }}
        onRetryPlugin={(pluginId) => {
          void state.retryPlugin(pluginId);
        }}
        onReviewPluginConsent={(pluginId) =>
          state.openPluginConsentDialog(pluginId)
        }
        onApprovePluginConsent={(pluginId, capabilities) => {
          void state.approvePluginConsent(pluginId, capabilities);
        }}
        onCancelPluginConsent={(pluginId) => {
          void state.cancelPluginConsent(pluginId);
        }}
        onImportKvpkg={(bundlePathOrName) => {
          void state.importLocalKvpkgPlugin(bundlePathOrName);
        }}
        onDismissPluginBanner={() => state.dismissPluginBanner()}
        attachmentStorageMode={state.attachmentStorageMode}
        compressOversizedImages={state.compressOversizedImages}
        unusedAttachmentsReport={state.unusedAttachmentsReport}
        unusedAttachmentsScanning={state.unusedAttachmentsScanning}
        unusedAttachmentsError={state.unusedAttachmentsError}
        onUpdateAttachmentSettings={(patch) =>
          state.updateVaultAttachmentSettings(patch)
        }
        onFindUnusedAttachments={() => state.findUnusedAttachments()}
      />

      <MapFoldersDialog
        open={state.mapFoldersDialogOpen}
        locale={state.locale}
        vaultName={state.activeVault?.name ?? t("appTitle")}
        mountReport={state.vaultMountReport}
        busySourceId={state.mapFoldersBusySourceId}
        error={state.mapFoldersError}
        onLocateFolder={(sourceRefId) => {
          void state.locateMountSourceFolder(sourceRefId);
        }}
        onKeepOffline={(sourceRefId) => {
          void state.keepMountSourceOffline(sourceRefId);
        }}
        onKeepAllOffline={() => {
          void state.keepAllUnresolvedSourcesOffline();
        }}
        onClearOverride={(sourceRefId) => {
          void state.clearMountSourceOverride(sourceRefId);
        }}
        onClose={() => state.closeMapFoldersDialog()}
      />

      <L1ExtractionConsentDialog
        open={state.l1ExtractDialogOpen}
        locale={state.locale}
        scopeLabel={
          state.l1ExtractScope?.label ??
          getWorkbenchTranslations(state.locale).l1ExtractScopeVaultLabel
        }
        plan={state.l1ExtractPlan}
        loading={state.l1ExtractPlanLoading}
        running={state.l1ExtractRunning}
        error={state.l1ExtractPlanError ?? state.l1ExtractError}
        providerConfigured={state.l1ExtractProviderConfigured}
        airGapBlocked={l1ExtractionAirGapBlocked !== null}
        {...(l1ExtractionAirGapBlocked !== null
          ? { airGapBlockedProvider: l1ExtractionAirGapBlocked.provider }
          : {})}
        autoExtractLocalOnly={state.l1AutoExtractLocalOnly}
        onAutoExtractLocalOnlyChange={(enabled) =>
          state.setL1AutoExtractLocalOnly(enabled)
        }
        onConfirm={() => {
          void state.confirmL1Extract();
        }}
        onCancel={() => state.closeL1ExtractConsent()}
        onRetry={() => {
          void state.retryL1ExtractPlan();
        }}
      />

      <VaultFileOpsDialogs
        locale={state.locale}
        pendingTrash={state.pendingTrashConfirmation}
        pendingDetach={state.pendingDetachConfirmation}
        pendingCrossMove={state.pendingCrossSourceMovePrompt}
        pendingLinkPrompt={state.pendingLinkUpdatePrompt}
        onResolveTrash={(confirmed) => {
          void state.resolvePendingTrashConfirmation(confirmed);
        }}
        onResolveDetach={(confirmed) => {
          void state.resolvePendingDetachConfirmation(confirmed);
        }}
        onResolveCrossMove={(decision) => {
          void state.resolvePendingCrossSourceMove(decision);
        }}
        onResolveLinkPrompt={(decision) => {
          void state.resolvePendingLinkUpdatePrompt(decision);
        }}
      />

      <LinkUpdateToastBanner
        locale={state.locale}
        toast={state.linkUpdateToast}
        suppressedByModal={
          state.settingsOpen ||
          state.commandPaletteOpen ||
          state.vaultGrepOpen ||
          state.mapFoldersDialogOpen ||
          state.pendingTrashConfirmation !== null ||
          state.pendingDetachConfirmation !== null ||
          state.pendingCrossSourceMovePrompt !== null ||
          state.pendingLinkUpdatePrompt !== null
        }
        onDismiss={() => state.dismissLinkUpdateToast()}
      />
    </div>
  );
}

/** Props accepted by `FloatingWindowShell`. */
export interface FloatingWindowShellProps {
  readonly state: WorkbenchState;
  readonly params: FloatingWindowParams;
}

/**
 * Focused single-panel surface rendered when Electron opens a detached
 * `BrowserWindow` via `?floating=1&panel=...&title=...`.
 *
 * @param props Current workbench state and parsed floating window parameters.
 * @returns Sandboxed focused floating panel layout with Close / Dock Back controls.
 */
export function FloatingWindowShell({
  state,
  params,
}: FloatingWindowShellProps) {
  const uxT = getWorkbenchTranslations(state.locale);
  const floatingDropImportActions = {
    importDroppedEntries: state.importDroppedEntries,
    ingestDroppedFiles: state.ingestDroppedFiles,
  };
  const handleFloatingImportExternalFiles = (
    files: readonly File[],
  ): Promise<boolean> => dispatchDroppedFiles(floatingDropImportActions, files);
  const handleFloatingImportExternalPaths =
    getKveriaBridge()?.importVaultDroppedItems !== undefined
      ? (entries: readonly DroppedFileEntry[]) =>
          state.importDroppedEntries(entries)
      : undefined;
  const floatingDropImport = useExternalFileDrop({
    onDropFiles: (files) => {
      void handleFloatingImportExternalFiles(files);
    },
  });

  const loadNotePathIntoBuffer = state.loadNotePathIntoBuffer;
  const floatingStateRef = useRef(state);
  floatingStateRef.current = state;
  const [floatingReaderFullscreen, setFloatingReaderFullscreen] =
    useState(false);
  const [floatingWindowFullscreen, setFloatingWindowFullscreen] =
    useState(false);
  const floatingWindowFullscreenRef = useRef(false);
  floatingWindowFullscreenRef.current = floatingWindowFullscreen;
  const floatingReaderFullscreenActive =
    params.panel === "reader" && floatingReaderFullscreen;
  const floatingWasReaderFullscreenRef = useRef(floatingReaderFullscreenActive);
  const floatingPreviousWindowFullscreenRef = useRef(false);
  const floatingToggledNativeRef = useRef(false);

  const applyFloatingNativeWindowFullscreen = (target: boolean): void => {
    const bridge = getKveriaBridge();
    const previous = floatingWindowFullscreenRef.current;
    floatingWindowFullscreenRef.current = target;
    setFloatingWindowFullscreen(target);
    if (bridge?.setWindowFullscreen !== undefined) {
      void bridge
        .setWindowFullscreen(target)
        .then((res) => {
          const next =
            typeof res.fullscreen === "boolean" ? res.fullscreen : target;
          floatingWindowFullscreenRef.current = next;
          setFloatingWindowFullscreen(next);
        })
        .catch(() => {
          floatingWindowFullscreenRef.current = target;
          setFloatingWindowFullscreen(target);
        });
      return;
    }
    if (bridge?.toggleWindowFullscreen !== undefined && target !== previous) {
      void bridge
        .toggleWindowFullscreen()
        .then((res) => {
          const next =
            typeof res.fullscreen === "boolean" ? res.fullscreen : target;
          floatingWindowFullscreenRef.current = next;
          setFloatingWindowFullscreen(next);
        })
        .catch(() => {
          floatingWindowFullscreenRef.current = previous;
          setFloatingWindowFullscreen(previous);
        });
    }
  };

  const toggleFloatingNativeWindowFullscreen = (): void => {
    applyFloatingNativeWindowFullscreen(!floatingWindowFullscreenRef.current);
  };
  const toggleFloatingNativeWindowFullscreenRef = useRef<() => void>(
    toggleFloatingNativeWindowFullscreen,
  );
  toggleFloatingNativeWindowFullscreenRef.current =
    toggleFloatingNativeWindowFullscreen;

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const bridge = getKveriaBridge();
    if (bridge === undefined) {
      return;
    }
    void bridge.getWindowState?.().then((winState) => {
      const nextFullscreen =
        winState.fullscreen === true || winState.fullScreen === true;
      floatingWindowFullscreenRef.current = nextFullscreen;
      setFloatingWindowFullscreen(nextFullscreen);
    });
  }, []);

  useEffect(() => {
    const wasReaderFullscreen = floatingWasReaderFullscreenRef.current;
    if (floatingReaderFullscreenActive && !wasReaderFullscreen) {
      floatingPreviousWindowFullscreenRef.current =
        floatingWindowFullscreenRef.current;
      const bridge = getKveriaBridge();
      if (
        bridge?.setWindowFullscreen === undefined &&
        bridge?.toggleWindowFullscreen !== undefined &&
        floatingPreviousWindowFullscreenRef.current
      ) {
        floatingToggledNativeRef.current = false;
      } else {
        floatingToggledNativeRef.current =
          bridge?.setWindowFullscreen === undefined &&
          bridge?.toggleWindowFullscreen !== undefined &&
          !floatingPreviousWindowFullscreenRef.current;
        applyFloatingNativeWindowFullscreen(true);
      }
    } else if (!floatingReaderFullscreenActive && wasReaderFullscreen) {
      const restore = floatingPreviousWindowFullscreenRef.current;
      if (
        floatingToggledNativeRef.current ||
        getKveriaBridge()?.setWindowFullscreen !== undefined
      ) {
        applyFloatingNativeWindowFullscreen(restore);
      }
      floatingToggledNativeRef.current = false;
    }
    floatingWasReaderFullscreenRef.current = floatingReaderFullscreenActive;
  }, [floatingReaderFullscreenActive]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const onFloatingKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (
        event.key === "Escape" &&
        floatingReaderFullscreenActive &&
        !isEditableKeyboardTarget(event.target) &&
        !hasOpenModalSurface()
      ) {
        event.preventDefault();
        setFloatingReaderFullscreen(false);
        return;
      }
      if (matchesShortcutChord(event, "F11") && !hasOpenModalSurface()) {
        event.preventDefault();
        if (params.panel === "reader") {
          setFloatingReaderFullscreen((prev) => !prev);
        } else {
          toggleFloatingNativeWindowFullscreenRef.current();
        }
      }
    };
    window.addEventListener("keydown", onFloatingKeyDown);
    return () => window.removeEventListener("keydown", onFloatingKeyDown);
  }, [floatingReaderFullscreenActive, params.panel]);

  useEffect(() => {
    if (params.panel === "notes" && params.notePath !== undefined) {
      void loadNotePathIntoBuffer(params.notePath);
    }
  }, [
    params.panel,
    params.notePath,
    state.hydrated,
    state.activeVault,
    loadNotePathIntoBuffer,
  ]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const bridge = getKveriaBridge();
    if (bridge === undefined) {
      return;
    }
    const unsubAgent =
      params.panel === "agents"
        ? bridge.onAgentEvent?.((event) => {
            floatingStateRef.current.handleAgentStreamEvent(event);
          })
        : undefined;
    const unsubExternal =
      params.panel === "notes" ||
      params.panel === "canvas" ||
      params.panel === "workflow"
        ? bridge.onVaultExternalChange?.((event) => {
            void floatingStateRef.current.handleVaultExternalChange(event);
          })
        : undefined;
    const unsubWorkflow =
      params.panel === "workflow"
        ? bridge.onWorkflowEvent?.((event) => {
            floatingStateRef.current.handleWorkflowEvent(event);
          })
        : undefined;
    return () => {
      unsubAgent?.();
      unsubExternal?.();
      unsubWorkflow?.();
    };
  }, [params.panel]);

  const notifyMainAndClose = async (
    restoreToLayout: boolean,
  ): Promise<void> => {
    const bridge = getKveriaBridge();
    if (bridge?.dockBackPanel !== undefined && params.windowId !== undefined) {
      try {
        await bridge.dockBackPanel({
          windowId: params.windowId,
          panel: params.panel,
          title: params.title,
          ...(params.notePath !== undefined
            ? { notePath: params.notePath }
            : {}),
          ...(params.agentSessionId !== undefined
            ? { agentSessionId: params.agentSessionId }
            : {}),
          restoreToLayout,
        });
      } catch {
        // Proceed with closing window even if IPC target already closed.
      }
    }
    if (typeof window !== "undefined" && typeof window.close === "function") {
      window.close();
    }
  };

  const floatingNotePath = params.notePath ?? state.activeNotePath;
  const floatingExplorerNode =
    floatingNotePath !== null
      ? findExplorerNodeByPath(state.explorerSources, floatingNotePath)
      : undefined;
  const floatingPluginResolution = resolvePluginViewerTarget(
    floatingNotePath,
    state.activePluginContributions,
    state.pluginViewerHints,
    floatingExplorerNode?.sourceRefId,
  );
  const floatingBuffer =
    floatingNotePath !== null
      ? state.noteBuffersByPath[floatingNotePath]
      : undefined;
  const floatingBufferText =
    floatingNotePath !== null
      ? (floatingBuffer?.text ??
        floatingExplorerNode?.documentText ??
        state.activeDocumentText)
      : state.activeDocumentText;
  const floatingNoteTitle =
    params.notePath?.split(/[\\/]/).pop() ?? params.title;

  return (
    <div
      data-testid="kveria-detached-floating-shell"
      data-panel={params.panel}
      data-reader-fullscreen={floatingReaderFullscreenActive ? "true" : "false"}
      onDragEnter={floatingDropImport.handlers.onDragEnter}
      onDragOver={floatingDropImport.handlers.onDragOver}
      onDragLeave={floatingDropImport.handlers.onDragLeave}
      onDrop={floatingDropImport.handlers.onDrop}
      className="relative flex min-h-screen flex-col"
      style={{
        backgroundColor: "var(--surface-canvas)",
        color: "var(--text-primary)",
      }}
    >
      {floatingDropImport.active && (
        <ExternalDropOverlay locale={state.locale} />
      )}
      {!floatingReaderFullscreenActive && (
        <header className="kveria-titlebar justify-between">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="rounded border px-1.5 py-0.5 text-[10px] font-semibold"
              style={{
                backgroundColor: "var(--md-secondary-container)",
                borderColor: "var(--border-subtle)",
                color: "var(--md-on-secondary-container)",
              }}
            >
              {uxT.wmFloatingWindowBadge}
            </span>
            <h1 className="truncate text-sm font-semibold">{params.title}</h1>
          </div>
          <div className="kveria-titlebar-nodrag flex items-center gap-1.5">
            <button
              type="button"
              data-testid="kveria-detached-dock-back"
              onClick={() => {
                void notifyMainAndClose(true);
              }}
              className="kveria-btn kveria-btn-tonal px-2.5 py-1 text-xs font-medium"
            >
              {uxT.wmDockBack}
            </button>
            <button
              type="button"
              data-testid="kveria-detached-close"
              onClick={() => {
                void notifyMainAndClose(false);
              }}
              className="kveria-btn px-2.5 py-1 text-xs font-medium"
            >
              {uxT.wmFloatingClose}
            </button>
          </div>
        </header>
      )}

      <main
        className={
          params.panel === "agents" ||
          params.panel === "graph" ||
          params.panel === "canvas" ||
          params.panel === "workflow" ||
          floatingReaderFullscreenActive
            ? "flex min-h-0 flex-1 flex-col overflow-hidden"
            : "flex min-h-0 flex-1 flex-col p-4"
        }
      >
        <DropImportStatusBanner
          locale={state.locale}
          notice={state.dropImportNotice}
          error={state.dropImportError}
          onDismiss={() => state.dismissDropImportStatus()}
        />
        {params.panel === "notes" &&
          floatingNotePath !== null &&
          floatingPluginResolution.mode === "plugin-viewer" &&
          floatingPluginResolution.entry.viewer.panelKind ===
            "canvas-projection" && (
            <PluginCanvasProjectionSurface
              filePath={floatingNotePath}
              title={floatingNoteTitle}
              entry={floatingPluginResolution.entry}
              sourceRefId={floatingExplorerNode?.sourceRefId ?? null}
              state={state}
            />
          )}
        {params.panel === "notes" &&
          floatingNotePath !== null &&
          floatingPluginResolution.mode !== "core-note" &&
          !(
            floatingPluginResolution.mode === "plugin-viewer" &&
            floatingPluginResolution.entry.viewer.panelKind ===
              "canvas-projection"
          ) && (
            <PluginCustomPanelViewer
              filePath={floatingNotePath}
              vaultId={state.activeVault?.id ?? null}
              sourceRefId={floatingExplorerNode?.sourceRefId ?? null}
              locale={state.locale}
              theme={state.theme}
              resolution={floatingPluginResolution}
              onOpenPluginManager={() => state.setSettingsOpen(true, "plugins")}
            />
          )}
        {params.panel === "notes" &&
          (floatingNotePath === null ||
            floatingPluginResolution.mode === "core-note") && (
            <>
              {floatingNotePath !== null && (
                <NoteSyncBanner
                  locale={state.locale}
                  noteTitle={floatingNoteTitle}
                  deletedOnDisk={floatingBuffer?.deletedOnDisk === true}
                  conflict={floatingBuffer?.externalConflict}
                  localText={floatingBufferText}
                  saving={state.savingNote}
                  onToggleDiff={() => {
                    void state.toggleNoteConflictDiff(floatingNotePath);
                  }}
                  onReloadFromDisk={() => {
                    void state.resolveNoteConflictReloadFromDisk(
                      floatingNotePath,
                    );
                  }}
                  onOverwriteDisk={() => {
                    void state.resolveNoteConflictOverwriteDisk(
                      floatingNotePath,
                    );
                  }}
                  onSaveAsCopy={() => {
                    void state.resolveNoteConflictSaveAsCopy(floatingNotePath);
                  }}
                  onSaveDeletedBack={() => {
                    void state.saveDeletedNoteBackToDisk(floatingNotePath);
                  }}
                  onCloseDeletedTab={() => {
                    state.closeDeletedNoteTab(floatingNotePath);
                  }}
                />
              )}
              {state.editorBehavior.defaultViewMode === "reading" ? (
                <StreamdownMathView
                  markdown={floatingBufferText}
                  locale={state.locale}
                  theme={state.theme}
                  noteTitle={floatingNoteTitle}
                  showInlineTitle={state.editorBehavior.showInlineTitle}
                  resolveImageUrl={(rawSrc) =>
                    state.resolveEditorImageUrl(floatingNotePath, rawSrc)
                  }
                  onOpenExternalUrl={openExternalUrlSafely}
                />
              ) : (
                <MarkdownEditor
                  value={floatingBufferText}
                  documentKey={floatingBuffer?.bufferId ?? floatingNotePath}
                  locale={state.locale}
                  livePreviewEnabled={state.livePreviewEnabled}
                  vimEnabled={state.vimPreviewEnabled}
                  showLineNumbers={state.editorBehavior.showLineNumbers}
                  spellcheck={state.editorBehavior.spellcheck}
                  autoPairBrackets={state.editorBehavior.autoPairBrackets}
                  tabSize={state.editorBehavior.tabSize}
                  showInlineTitle={state.editorBehavior.showInlineTitle}
                  noteTitle={
                    params.notePath?.split(/[\\/]/).pop() ?? params.title
                  }
                  activeCitation={state.activeCitationSpan}
                  compressOversizedImages={state.compressOversizedImages}
                  onPasteOrDropAttachment={(attachment) =>
                    state.savePastedOrDroppedAttachment(
                      floatingNotePath,
                      attachment,
                    )
                  }
                  resolveImageUrl={(rawSrc) =>
                    state.resolveEditorImageUrl(floatingNotePath, rawSrc)
                  }
                  resolveAnchorPreview={(uri) =>
                    state.resolveAnchorPreview(uri)
                  }
                  onJumpToAnchor={(uri) => {
                    void state.jumpToVisualAnchorUri(uri);
                  }}
                  onChange={(nextText) =>
                    state.setNoteBufferText(floatingNotePath, nextText)
                  }
                  onToggleLivePreview={(enabled) =>
                    state.setLivePreviewEnabled(enabled)
                  }
                  onToggleVim={(enabled) => state.setVimPreviewEnabled(enabled)}
                  onCursorUtf8OffsetChange={(offset) =>
                    state.setCursorUtf8Offset(offset)
                  }
                />
              )}
            </>
          )}
        {params.panel === "graph" && (
          <VaultGraphView
            locale={state.locale}
            nodes={state.explorerSources}
            fileGroups={state.fileGroups}
            itemCustomizations={state.itemCustomizations}
            graphConfig={state.appearance.graph}
            pluginGraphDefaults={
              state.activePluginContributions.graphDefaults ?? []
            }
            evidenceCards={state.evidenceCards}
            activeNotePath={state.activeNotePath}
            activeDocumentText={state.activeDocumentText}
            activeNodeId={state.activeExplorerNodeId}
            onSelectNode={(nodeId, opts) =>
              state.selectExplorerNode(nodeId, opts)
            }
            onSelectEvidenceCard={(cardId) => state.jumpToEvidenceCard(cardId)}
            onUpdateItemCustomization={(itemPath, next) =>
              state.updateItemCustomization(itemPath, next)
            }
            onToggleGroupMembership={(groupId, itemPath) =>
              state.toggleFileGroupMembership(groupId, itemPath)
            }
            renderCustomizationPicker={(picker) => (
              <EmojiAvatarPicker
                locale={picker.locale}
                mode="item-icon"
                selectedEmoji={picker.selectedEmoji}
                selectedImageDataUrl={picker.selectedImageDataUrl}
                accentSeed={picker.accentSeed}
                allowDefaultAccent={picker.allowDefaultAccent}
                onSelectEmoji={picker.onSelectEmoji}
                onSelectImage={picker.onSelectImage}
                onSelectAccent={picker.onSelectAccent}
                onReset={picker.onReset}
              />
            )}
            projection={state.graphProjection}
            commits={state.graphCommits}
            projectionLoading={state.graphLoading}
            projectionError={state.graphError}
            graphQuery={state.graphQuery}
            onProjectionQueryChange={(patch) => {
              void state.projectVaultGraph(patch);
            }}
            onJumpToProvenance={(target, opts) =>
              state.jumpToGraphProvenance(target, opts)
            }
            saveDialogOpen={state.graphSaveDialogOpen}
            onSaveDialogOpenChange={(open) =>
              state.setGraphSaveDialogOpen(open)
            }
            onSaveGraphView={(request) => state.saveGraphViewAsCanvas(request)}
          />
        )}
        {params.panel === "canvas" && (
          <CanvasWorkbenchSurface
            state={state}
            filePath={params.notePath ?? null}
            title={params.title}
          />
        )}
        {params.panel === "workflow" && (
          <WorkflowWorkbenchSurface
            state={state}
            filePath={params.notePath ?? null}
            title={params.title}
          />
        )}
        {params.panel === "reader" && (
          <ReaderSurface
            state={state}
            isFullscreen={floatingReaderFullscreenActive}
            onToggleFullscreen={() => {
              setFloatingReaderFullscreen((prev) => !prev);
            }}
          />
        )}
        {params.panel === "evidence" && (
          <EvidenceInspector
            locale={state.locale}
            cards={state.evidenceCards}
            activeFilter={state.evidenceFilter}
            onFilterChange={(filter) => state.setEvidenceFilter(filter)}
            onJumpToCard={(cardId) => state.jumpToEvidenceCard(cardId)}
            onRunRecovery={(action) => {
              void state.runRecoveryAction(action);
            }}
            qcceQuery={state.qcceQuery}
            qcceAsOfInput={state.qcceAsOfInput}
            qcceMaxCards={state.qcceMaxCards}
            qcceLoading={state.qcceLoading}
            qcceError={state.qcceError}
            qcceLastQuery={state.qcceLastQuery}
            qcceCoverageTier={state.qcceCoverageTier}
            qcceDegradedToL0KeywordOnly={state.qcceDegradedToL0KeywordOnly}
            qcceL0FallbackNotice={state.qcceL0FallbackNotice}
            qcceLocalQueryCostUsd={state.qcceLocalQueryCostUsd}
            qcceAsOfCommitSeq={state.qcceAsOfCommitSeq}
            profile={state.profile}
            airGapped={state.privacyCostSettings.airGapped}
            onQcceQueryChange={(q) => state.setQcceQuery(q)}
            onQcceAsOfInputChange={(asOf) => state.setQcceAsOfInput(asOf)}
            onQcceMaxCardsChange={(max) => state.setQcceMaxCards(max)}
            onRunQcceQuery={(overrides) => state.runQcceQuery(overrides)}
            onResetQcceQuery={() => state.resetQcceQuery()}
            onSynthesizeWithAi={() => state.handoffEvidenceToAgentSynthesis()}
            qcceUnextractedHitCount={state.qcceUnextractedMatchedDocIds.length}
            qcceExtractHitEstimateBadge={
              state.l1HitExtractPlan?.displayBadge ?? null
            }
            qcceExtractHitEstimating={state.l1ExtractHitsLoading}
            qcceExtractHitsLoading={state.l1ExtractHitsLoading}
            qcceExtractPromptDismissed={state.l1ExtractPromptDismissed}
            onQcceAnswerNowFromL0={() => state.answerQcceHitsFromL0Now()}
            onQcceExtractHitDocs={() => {
              void state.extractQcceHitDocs();
            }}
            onQcceDismissExtractPrompt={() => state.dismissQcceExtractPrompt()}
          />
        )}
        {params.panel === "terminal" && (
          <AgentTerminalDrawer
            locale={state.locale}
            theme={state.theme}
            monoFontFamily={state.appearance.monoFontFamily}
            monoFontSizePx={state.appearance.monoFontSizePx}
            capabilityApproved={state.ptyCapabilityApproved}
            sessions={state.ptySessions}
            activeSessionId={state.activePtySessionId}
            notice={state.ptyNotice}
            error={state.ptyError}
            onToggleCapabilityApproval={(approved) =>
              state.setPtyCapabilityApproved(approved)
            }
            onStartSession={(input) => state.openPtySession(input)}
            onSelectSession={(sessionId) => state.selectPtySession(sessionId)}
            onWriteSession={(sessionId, data) =>
              state.writePtySession(sessionId, data)
            }
            onResizeSession={(sessionId, cols, rows) =>
              state.resizePtySession(sessionId, cols, rows)
            }
            onClearOutput={(sessionId) =>
              state.clearPtySessionOutput(sessionId)
            }
            onCloseSession={(sessionId) => state.closePtySession(sessionId)}
            onHideDrawer={() => {
              void notifyMainAndClose(false);
            }}
            onDismissBanner={() => state.dismissPtyBanner()}
          />
        )}
        {params.panel === "agents" && (
          <AgentChatPanel state={state} sessionId={params.agentSessionId} />
        )}
        {params.panel === "inspector" && (
          <ContextInspectorPanel
            state={state}
            sessionId={params.agentSessionId}
            variant="panel"
          />
        )}
        {params.panel === "explorer" && state.activeVault !== null && (
          <VaultExplorer
            locale={state.locale}
            vaultName={state.activeVault.name}
            nodes={state.explorerSources}
            searchQuery={state.explorerSearchQuery}
            activeNodeId={state.activeExplorerNodeId}
            viewMode={state.explorerViewMode}
            itemCustomizations={state.itemCustomizations}
            fileGroups={state.fileGroups}
            activeFileGroupId={state.activeFileGroupId}
            newFilePlacement={
              state.activeVault.newFilePlacement ?? "active-folder"
            }
            sourceAccessById={buildSourceAccessById(state.activeVault)}
            creationWarning={state.creationWarning}
            lastCreatedItemPath={state.lastCreatedItemPath}
            evidenceCards={state.evidenceCards}
            activeNotePath={state.activeNotePath}
            activeDocumentText={state.activeDocumentText}
            onSearchChange={(query) => state.setExplorerSearchQuery(query)}
            onToggleFolder={(folderId) => state.toggleExplorerFolder(folderId)}
            onSelectNode={(nodeId) => state.selectExplorerNode(nodeId)}
            onLocateMissingSource={(sourceNodeId) => {
              void state.runRecoveryAction("locate-moved-folder", {
                sourceNodeId,
              });
            }}
            onIngestFiles={(files) => state.ingestDroppedFiles(files)}
            onImportExternalFiles={handleFloatingImportExternalFiles}
            onImportPaths={handleFloatingImportExternalPaths}
            onCreateNote={(fileName, options) =>
              state.createNewNote(fileName, undefined, undefined, options)
            }
            onCreateFile={(fileName, options) =>
              state.createNewFile(fileName, undefined, undefined, options)
            }
            onCreateFolder={(folderName, options) =>
              state.createNewFolder(folderName, undefined, undefined, options)
            }
            onRenameItem={(oldPath, newName) =>
              state.renameVaultItem(oldPath, newName)
            }
            onTrashItem={(itemPath) => state.trashVaultItem(itemPath)}
            onDetachSource={(sourceRefId) =>
              state.requestDetachVaultSource(sourceRefId)
            }
            onMoveOrCopyItem={(input) => state.moveOrCopyVaultItem(input)}
            onPromptCrossSourceMove={(prompt) =>
              state.requestCrossSourceMovePrompt(prompt)
            }
            onAttachFolder={(input) => state.attachExternalFolder(input)}
            onChangeNewFilePlacement={(placement) => {
              void state.updateVaultSettings({
                newFilePlacement: placement,
              });
            }}
            onSelectFileGroup={(groupId) => state.setActiveFileGroupId(groupId)}
            onDismissCreationWarning={() => state.dismissCreationWarning()}
            onChangeViewMode={(mode) => state.setExplorerViewMode(mode)}
            onUpdateItemCustomization={(itemPath, next) =>
              state.updateItemCustomization(itemPath, next)
            }
            onCreateFileGroup={(input) => state.createFileGroup(input)}
            onToggleFileGroupCollapsed={(groupId) =>
              state.toggleFileGroupCollapsed(groupId)
            }
            onToggleGroupMembership={(groupId, itemPath) =>
              state.toggleFileGroupMembership(groupId, itemPath)
            }
            onDeleteFileGroup={(groupId) => state.deleteFileGroup(groupId)}
            onSelectEvidenceCard={(cardId) => state.jumpToEvidenceCard(cardId)}
            onFindUnusedAttachments={() => {
              state.setSettingsSection("editor");
              state.setSettingsOpen(true);
              void state.findUnusedAttachments();
            }}
          />
        )}
      </main>
      <VaultFileOpsDialogs
        locale={state.locale}
        pendingTrash={state.pendingTrashConfirmation}
        pendingDetach={state.pendingDetachConfirmation}
        pendingCrossMove={state.pendingCrossSourceMovePrompt}
        pendingLinkPrompt={state.pendingLinkUpdatePrompt}
        onResolveTrash={(confirmed) => {
          void state.resolvePendingTrashConfirmation(confirmed);
        }}
        onResolveDetach={(confirmed) => {
          void state.resolvePendingDetachConfirmation(confirmed);
        }}
        onResolveCrossMove={(decision) => {
          void state.resolvePendingCrossSourceMove(decision);
        }}
        onResolveLinkPrompt={(decision) => {
          void state.resolvePendingLinkUpdatePrompt(decision);
        }}
      />
      <LinkUpdateToastBanner
        locale={state.locale}
        toast={state.linkUpdateToast}
        suppressedByModal={
          state.pendingTrashConfirmation !== null ||
          state.pendingDetachConfirmation !== null ||
          state.pendingCrossSourceMovePrompt !== null ||
          state.pendingLinkUpdatePrompt !== null
        }
        onDismiss={() => state.dismissLinkUpdateToast()}
      />
    </div>
  );
}
