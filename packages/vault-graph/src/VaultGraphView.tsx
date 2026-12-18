import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  PRESET_ACCENT_HEX_MAP,
  resolveGraphCanvasConfig,
  type AccentSeedId,
} from "@kveria/core";
import {
  CanvasAnnouncer,
  CanvasSemanticProjection,
  CanvasSurface,
  createCanvasSurfaceId,
  type CanvasSceneHost,
} from "@kveria/canvas-surface";
import {
  buildVaultKnowledgeGraphData,
  computeLabelLodTier,
  isValidCompleteAsOfTimestamp,
} from "./graph-data.ts";
import { getVaultGraphTranslations } from "./i18n.ts";
import {
  IconCheck,
  IconChevronDown,
  IconClose,
  IconCrosshair,
  IconExternalWindow,
  IconFileText,
  IconNetwork,
  IconPin,
  IconPlus,
  IconRefresh,
  IconSave,
  IconSearch,
  IconSparkles,
  IconSplitHorizontal,
  IconSplitVertical,
  IconTag,
  IconZoomIn,
  IconZoomOut,
} from "./icons.tsx";
import { createVaultGraphLayers } from "./layers.ts";
import { VaultGraphRuntime } from "./runtime.ts";
import { createSavedGraphViewDocument, graphCanvasId } from "./saved-view.ts";
import {
  buildGraphSemanticNodes,
  getVaultGraphTestRegistry,
  type VaultGraphNodeScreenPoint,
} from "./test-hooks.ts";
import {
  observeVaultGraphTheme,
  resolveVaultGraphBackgroundOptions,
  resolveVaultGraphTheme,
} from "./theme.ts";
import type {
  GraphCommitSummary,
  GraphCustomizationPickerProps,
  GraphExplorerNode,
  GraphProjectionSnapshot,
  GraphProjectionTmsStatus,
  GraphProjectionQuery,
  GraphProvenanceTarget,
  PositionedGraphCluster,
  PositionedGraphEdge,
  PositionedGraphNode,
  SaveGraphViewRequest,
  SaveGraphViewResult,
  VaultGraphViewProps,
} from "./types.ts";

interface ContextMenuState {
  readonly entityId: string;
  readonly clientX: number;
  readonly clientY: number;
}

interface SelectedProvenanceState {
  readonly kind: "node" | "edge";
  readonly title: string;
  readonly subtitle: string;
  readonly tmsStatus: GraphProjectionTmsStatus | null;
  readonly target: GraphProvenanceTarget;
}

function flattenExplorerNodes(
  nodes: readonly GraphExplorerNode[],
): readonly GraphExplorerNode[] {
  const out: GraphExplorerNode[] = [];
  const walk = (list: readonly GraphExplorerNode[]): void => {
    for (const item of list) {
      out.push(item);
      if (item.children !== undefined && item.children.length > 0) {
        walk(item.children);
      }
    }
  };
  walk(nodes);
  return out;
}

function resolveCoverageLabel(
  projection: GraphProjectionSnapshot | null | undefined,
  t: ReturnType<typeof getVaultGraphTranslations>,
): string {
  if (projection === undefined || projection === null) {
    return t.graphCoverageL0Only;
  }
  switch (projection.coverage) {
    case "L1_COMPLETE":
      return t.graphCoverageL1Complete;
    case "L1_PARTIAL":
      return t.graphCoverageL1Partial;
    case "L0_ONLY":
    default:
      return t.graphCoverageL0Only;
  }
}

const FALLBACK_EMOJIS: readonly string[] = [
  "📝",
  "📚",
  "🧠",
  "🔬",
  "🚀",
  "📊",
  "🧭",
  "✨",
  "🌿",
  "🎯",
];

function FallbackCustomizationPicker({
  selectedEmoji,
  accentSeed,
  allowDefaultAccent,
  onSelectEmoji,
  onSelectAccent,
  onReset,
}: GraphCustomizationPickerProps) {
  const accents = Object.keys(PRESET_ACCENT_HEX_MAP) as AccentSeedId[];
  return (
    <div data-testid="kveria-graph-customize-picker" className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {FALLBACK_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            data-testid={`kveria-graph-customize-emoji-${emoji}`}
            aria-pressed={selectedEmoji === emoji}
            onClick={() => onSelectEmoji(emoji)}
            className="kveria-pill-chip px-1.5 py-0.5 text-sm"
          >
            {emoji}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        {accents.map((accent) => (
          <button
            key={accent}
            type="button"
            data-testid={`kveria-graph-customize-accent-${accent}`}
            aria-label={`Accent ${accent}`}
            aria-pressed={accentSeed === accent}
            onClick={() => onSelectAccent(accent)}
            className="h-5 w-5 rounded-full border"
            style={{
              backgroundColor:
                PRESET_ACCENT_HEX_MAP[
                  accent as keyof typeof PRESET_ACCENT_HEX_MAP
                ],
              borderColor:
                accentSeed === accent
                  ? "var(--text-primary)"
                  : "var(--border-subtle)",
            }}
          />
        ))}
        {allowDefaultAccent && (
          <button
            type="button"
            data-testid="kveria-graph-customize-accent-default"
            aria-label="Default accent"
            aria-pressed={accentSeed === "default"}
            onClick={() => onSelectAccent("default")}
            className="kveria-pill-chip px-1.5 text-[10px]"
          >
            {accentSeed === "default" ? "✓" : "•"}
          </button>
        )}
      </div>
      {allowDefaultAccent && (
        <button
          type="button"
          onClick={onReset}
          className="kveria-btn px-2 py-0.5 text-[11px]"
        >
          Reset
        </button>
      )}
    </div>
  );
}

interface GraphSaveViewDialogProps {
  readonly open: boolean;
  readonly locale: VaultGraphViewProps["locale"];
  readonly defaultName: string;
  readonly summary: {
    readonly nodes: number;
    readonly edges: number;
    readonly clusters: number;
  };
  readonly onClose: () => void;
  readonly onSave: (
    mode: "snapshot" | "linked",
    fileName: string,
  ) => Promise<SaveGraphViewResult>;
}

function GraphSaveViewDialog({
  open,
  locale,
  defaultName,
  summary,
  onClose,
  onSave,
}: GraphSaveViewDialogProps): React.ReactNode {
  const t = getVaultGraphTranslations(locale);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const nameInputId = useId();
  const [mode, setMode] = useState<"snapshot" | "linked">("snapshot");
  const [fileName, setFileName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (el === null || typeof window === "undefined") {
      return;
    }
    if (open) {
      setMode("snapshot");
      setFileName(defaultName);
      setError(null);
      setBusy(false);
      if (
        el.open &&
        typeof el.matches === "function" &&
        !el.matches(":modal")
      ) {
        el.close();
      }
      if (!el.open) {
        if (typeof el.showModal === "function") {
          el.showModal();
        } else {
          el.setAttribute("open", "");
        }
      }
    } else if (el.open) {
      if (typeof el.close === "function") {
        el.close();
      } else {
        el.removeAttribute("open");
      }
    }
  }, [open, defaultName]);

  const ssrOpenProp =
    typeof window === "undefined" && open ? { open: true } : {};
  const summaryLabel = t.graphSaveSummaryFormat
    .replace("{nodes}", String(summary.nodes))
    .replace("{edges}", String(summary.edges))
    .replace("{clusters}", String(summary.clusters));

  return (
    <dialog
      ref={dialogRef}
      {...ssrOpenProp}
      {...({ closedby: "any" } as Record<string, string>)}
      id="kveria-graph-save-dialog"
      aria-labelledby={titleId}
      data-testid="kveria-graph-save-dialog"
      data-save-graph-mode={mode}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) {
          onClose();
        }
      }}
      onClose={() => {
        if (open && !busy) {
          onClose();
        }
      }}
      className="kveria-palette-dialog mx-auto mt-16 max-h-[80vh] w-full max-w-lg overflow-hidden border p-0"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = fileName.trim();
          if (trimmed.length === 0) {
            setError(t.graphSaveNameRequired);
            return;
          }
          setBusy(true);
          setError(null);
          void (async () => {
            try {
              const result = await onSave(mode, trimmed);
              if (!result.ok) {
                setError(result.error ?? t.graphSaveErrorFallback);
              }
            } catch (saveError: unknown) {
              setError(
                saveError instanceof Error
                  ? saveError.message
                  : t.graphSaveErrorFallback,
              );
            } finally {
              setBusy(false);
            }
          })();
        }}
        className="flex max-h-[80vh] flex-col"
      >
        <header
          className="border-b px-4 py-3"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <h2 id={titleId} className="text-sm font-semibold">
            {t.graphSaveDialogTitle}
          </h2>
          <p
            className="mt-1 text-[11px]"
            style={{ color: "var(--text-muted)" }}
          >
            {t.graphSaveDialogDescription}
          </p>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3">
          <fieldset>
            <legend className="mb-1.5 text-[11px] font-semibold">
              {t.graphSaveModeLegend}
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <label
                data-testid="kveria-graph-save-mode-snapshot-label"
                className="flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-[11px]"
                style={{
                  backgroundColor:
                    mode === "snapshot"
                      ? "var(--md-secondary-container)"
                      : "var(--surface-panel)",
                  borderColor:
                    mode === "snapshot"
                      ? "var(--accent-primary)"
                      : "var(--border-subtle)",
                }}
              >
                <input
                  type="radio"
                  name="kveria-graph-save-mode"
                  value="snapshot"
                  data-testid="kveria-graph-save-mode-snapshot"
                  checked={mode === "snapshot"}
                  disabled={busy}
                  onChange={() => setMode("snapshot")}
                  className="mt-0.5"
                />
                <span>
                  <strong className="block">{t.graphSaveModeSnapshot}</strong>
                  <span style={{ color: "var(--text-muted)" }}>
                    {t.graphSaveModeSnapshotDescription}
                  </span>
                </span>
              </label>
              <label
                data-testid="kveria-graph-save-mode-linked-label"
                className="flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-[11px]"
                style={{
                  backgroundColor:
                    mode === "linked"
                      ? "var(--md-secondary-container)"
                      : "var(--surface-panel)",
                  borderColor:
                    mode === "linked"
                      ? "var(--accent-primary)"
                      : "var(--border-subtle)",
                }}
              >
                <input
                  type="radio"
                  name="kveria-graph-save-mode"
                  value="linked"
                  data-testid="kveria-graph-save-mode-linked"
                  checked={mode === "linked"}
                  disabled={busy}
                  onChange={() => setMode("linked")}
                  className="mt-0.5"
                />
                <span>
                  <strong className="block">{t.graphSaveModeLinked}</strong>
                  <span style={{ color: "var(--text-muted)" }}>
                    {t.graphSaveModeLinkedDescription}
                  </span>
                </span>
              </label>
            </div>
          </fieldset>

          <label className="block text-[11px]" htmlFor={nameInputId}>
            <span className="mb-1 block font-semibold">
              {t.graphSaveNameLabel}
            </span>
            <input
              id={nameInputId}
              type="text"
              data-testid="kveria-graph-save-name"
              value={fileName}
              disabled={busy}
              placeholder={t.graphSaveNamePlaceholder}
              onChange={(event) => {
                setFileName(event.target.value);
                if (error !== null) {
                  setError(null);
                }
              }}
              className="min-h-8 w-full rounded-lg border px-2 py-1 text-xs"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          </label>

          <p
            data-testid="kveria-graph-save-summary"
            className="text-[11px] font-medium"
          >
            {summaryLabel}
          </p>
          <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
            {t.graphSaveTargetNote}
          </p>
          <p
            data-testid="kveria-graph-save-theme-note"
            className="text-[11px]"
            style={{ color: "var(--text-muted)" }}
          >
            {t.graphSaveThemeNote}
          </p>
          {error !== null && (
            <div
              role="alert"
              data-testid="kveria-graph-save-error"
              className="rounded-lg border px-2.5 py-2 text-[11px]"
              style={{
                borderColor: "var(--status-danger)",
                color: "var(--status-danger)",
                backgroundColor: "var(--surface-panel)",
              }}
            >
              {error}
            </div>
          )}
        </div>

        <footer
          className="flex items-center justify-end gap-2 border-t px-4 py-2.5"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <button
            type="button"
            data-testid="kveria-graph-save-cancel"
            disabled={busy}
            onClick={onClose}
            className="kveria-btn px-3 py-1 text-[11px]"
          >
            {t.graphSaveCancel}
          </button>
          <button
            type="submit"
            data-testid="kveria-graph-save-confirm"
            disabled={busy}
            className="kveria-btn kveria-btn-primary px-3 py-1 text-[11px] font-semibold"
          >
            {busy ? t.graphSaveSaving : t.graphSaveConfirm}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

/**
 * Full-page and split-capable 2D Vault Knowledge Graph Panel.
 *
 * Renders semantic L0/L1 nodes, honest TMS edges, folder/FileGroup hulls and
 * zoom-LOD labels through VectoJS `Entity` canvas layers hosted by
 * `@kveria/canvas-surface`, with an incremental deterministic
 * `ForceLayout2D` simulation and accessible semantic DOM/test projections.
 *
 * @param props Vault data, projection snapshot, customization callbacks and query controls.
 * @returns Interactive canvas-first 2D graph panel.
 */
export function VaultGraphView({
  locale,
  nodes,
  fileGroups,
  itemCustomizations,
  evidenceCards,
  activeNotePath,
  activeDocumentText,
  activeNodeId,
  onSelectNode,
  onSelectEvidenceCard,
  onSplitNodeRight,
  onSplitNodeDown,
  onPopOutNode,
  onUpdateItemCustomization,
  onToggleGroupMembership,
  projection = null,
  commits = [],
  projectionLoading = false,
  projectionError = null,
  graphQuery,
  onProjectionQueryChange,
  onJumpToProvenance,
  graphConfig,
  pluginGraphDefaults,
  vaultGraphOverrides,
  documentGraphOverrides,
  graphNodeOverrides,
  renderCustomizationPicker,
  saveDialogOpen,
  onSaveDialogOpenChange,
  onSaveGraphView,
}: VaultGraphViewProps) {
  const t = getVaultGraphTranslations(locale);

  const [internalSaveDialogOpen, setInternalSaveDialogOpen] = useState(false);
  const saveDialogVisible = saveDialogOpen ?? internalSaveDialogOpen;
  const setSaveDialogVisible = useCallback(
    (open: boolean): void => {
      if (onSaveDialogOpenChange !== undefined) {
        onSaveDialogOpenChange(open);
      } else {
        setInternalSaveDialogOpen(open);
      }
    },
    [onSaveDialogOpenChange],
  );
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const defaultSaveFileName =
    locale === "zh-CN"
      ? "Vault 图谱视图.kvcanvas"
      : "Vault Graph View.kvcanvas";

  const [filterText, setFilterText] = useState("");
  const [showOrphans, setShowOrphans] = useState(true);
  const [showTags, setShowTags] = useState(true);
  const [layerMode, setLayerMode] = useState<GraphProjectionQuery["layerMode"]>(
    graphQuery?.layerMode ?? "l0_l1",
  );
  const [showInvalidated, setShowInvalidated] = useState(
    graphQuery?.includeInvalidated ?? false,
  );
  const [scopeMode, setScopeMode] = useState<"global" | "local">(
    graphQuery?.focusNodeId ? "local" : "global",
  );
  const [localDepth, setLocalDepth] = useState<number>(graphQuery?.depth ?? 2);
  const [asOfOpen, setAsOfOpen] = useState(false);
  const [asOfCommitInput, setAsOfCommitInput] = useState<string>(
    graphQuery?.asOfCommitSeq !== undefined
      ? String(graphQuery.asOfCommitSeq)
      : "",
  );
  const [asOfTimestampInput, setAsOfTimestampInput] = useState<string>(
    graphQuery?.asOfTimestamp ?? "",
  );
  const [asOfHorizonInput, setAsOfHorizonInput] = useState<string>(
    graphQuery?.horizon !== undefined && graphQuery.horizon !== null
      ? String(graphQuery.horizon)
      : "",
  );
  const [focusedEntityId, setFocusedEntityId] = useState<string | null>(
    graphQuery?.focusNodeId ?? null,
  );
  const [selectedProvenance, setSelectedProvenance] =
    useState<SelectedProvenanceState | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [customizePath, setCustomizePath] = useState<string | null>(null);
  const [addToGroupSubmenuOpen, setAddToGroupSubmenuOpen] = useState(false);
  const [stateRevision, setStateRevision] = useState(0);
  const bumpState = useCallback(() => {
    setStateRevision((value) => value + 1);
  }, []);
  const [theme, setTheme] = useState(() => resolveVaultGraphTheme());
  const [zoomDisplay, setZoomDisplay] = useState(1);
  const resolvedGraphConfig = useMemo(
    () =>
      resolveGraphCanvasConfig({
        user: graphConfig,
        ...(pluginGraphDefaults !== undefined
          ? { pluginDefaults: pluginGraphDefaults }
          : {}),
        ...(vaultGraphOverrides !== undefined
          ? { vaultOverrides: vaultGraphOverrides }
          : {}),
        ...(documentGraphOverrides !== undefined
          ? { documentOverrides: documentGraphOverrides }
          : {}),
        ...(graphNodeOverrides !== undefined
          ? { nodeOverrides: graphNodeOverrides }
          : {}),
      }),
    [
      graphConfig,
      pluginGraphDefaults,
      vaultGraphOverrides,
      documentGraphOverrides,
      graphNodeOverrides,
    ],
  );
  const [surfaceId] = useState(() => createCanvasSurfaceId("vault-graph"));
  const hostRef = useRef<CanvasSceneHost | null>(null);
  const wakeRef = useRef<() => void>(() => undefined);
  const hostCleanupRef = useRef<(() => void) | null>(null);
  const [runtime] = useState(
    () =>
      new VaultGraphRuntime({
        built: buildVaultKnowledgeGraphData({
          locale,
          nodes,
          fileGroups,
          evidenceCards,
          activeNotePath,
          activeDocumentText,
          projection,
        }),
        locale,
        itemCustomizations,
        fileGroups,
        activeNodeId,
        activeNotePath,
        projection,
        graphConfig: resolvedGraphConfig,
        filters: {
          layerMode,
          showOrphans,
          showTags,
          showInvalidated,
          filterText,
          scopeMode,
          localDepth,
          focusedEntityId,
        },
        onDirty: (reason) => {
          hostRef.current?.markDirty(reason);
        },
        onStateChange: () => {
          bumpState();
        },
      }),
  );
  const [announcer] = useState(() => new CanvasAnnouncer());
  const [semanticProjection] = useState(
    () => new CanvasSemanticProjection({ announcer }),
  );

  const layers = useMemo(() => createVaultGraphLayers(runtime), [runtime]);
  const backgroundOptions = useMemo(
    () =>
      resolveVaultGraphBackgroundOptions(resolvedGraphConfig.background, theme),
    [resolvedGraphConfig.background, theme],
  );

  useEffect(() => {
    const changed = runtime.setGraphConfig(resolvedGraphConfig);
    if (changed) {
      setStateRevision((value) => value + 1);
      hostRef.current?.markDirty("graph-config");
      wakeRef.current();
    }
  }, [runtime, resolvedGraphConfig]);

  useEffect(() => {
    const stopObserving = observeVaultGraphTheme(() => {
      setTheme((previous) => {
        const next = resolveVaultGraphTheme();
        return previous.tokenKey === next.tokenKey ? previous : next;
      });
    });
    return stopObserving;
  }, []);

  useEffect(() => {
    const unsubscribe = runtime.viewport.subscribe(() => {
      setZoomDisplay(runtime.viewport.zoom);
    });
    return unsubscribe;
  }, [runtime]);

  useEffect(() => {
    return () => {
      runtime.dispose();
      announcer.dispose();
      semanticProjection.dispose();
    };
  }, [runtime, announcer, semanticProjection]);

  useEffect(() => {
    if (graphQuery?.layerMode !== undefined) {
      setLayerMode(graphQuery.layerMode);
    }
    if (graphQuery?.includeInvalidated !== undefined) {
      setShowInvalidated(graphQuery.includeInvalidated);
    }
    if (graphQuery?.depth !== undefined) {
      setLocalDepth(graphQuery.depth);
    }
    if (graphQuery?.focusNodeId !== undefined) {
      setFocusedEntityId(graphQuery.focusNodeId);
      setScopeMode(graphQuery.focusNodeId !== null ? "local" : "global");
    }
  }, [
    graphQuery?.layerMode,
    graphQuery?.includeInvalidated,
    graphQuery?.depth,
    graphQuery?.focusNodeId,
  ]);

  const built = useMemo(
    () =>
      buildVaultKnowledgeGraphData({
        locale,
        nodes,
        fileGroups,
        evidenceCards,
        activeNotePath,
        activeDocumentText,
        projection,
      }),
    [
      locale,
      nodes,
      fileGroups,
      evidenceCards,
      activeNotePath,
      activeDocumentText,
      projection,
    ],
  );

  const syncedProjection = useMemo(() => {
    runtime.syncInputs({
      built,
      locale,
      itemCustomizations,
      fileGroups,
      activeNodeId,
      activeNotePath,
      projection,
    });
    runtime.setFilters({
      layerMode,
      showOrphans,
      showTags,
      showInvalidated,
      filterText,
      scopeMode,
      localDepth,
      focusedEntityId,
    });
    return runtime.getProjection();
  }, [
    runtime,
    built,
    locale,
    itemCustomizations,
    fileGroups,
    activeNodeId,
    activeNotePath,
    projection,
    layerMode,
    showOrphans,
    showTags,
    showInvalidated,
    filterText,
    scopeMode,
    localDepth,
    focusedEntityId,
  ]);

  void stateRevision;
  const viewProjection = runtime.getProjection();

  useEffect(() => {
    hostRef.current?.markDirty("graph-projection");
    wakeRef.current();
  }, [syncedProjection, theme]);

  useEffect(() => {
    const semanticNodes = buildGraphSemanticNodes(runtime);
    semanticProjection.setNodes(semanticNodes);
    const focused = semanticProjection.getFocusedId();
    if (
      focused !== null &&
      !semanticNodes.some((node) => node.id === focused)
    ) {
      semanticProjection.blur();
    }
  }, [runtime, semanticProjection, viewProjection, stateRevision]);

  useEffect(() => {
    if (contextMenu === null && selectedProvenance === null && !asOfOpen) {
      return;
    }
    if (typeof window === "undefined") {
      return;
    }
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === "Escape") {
        setContextMenu(null);
        setAddToGroupSubmenuOpen(false);
        setSelectedProvenance(null);
        setAsOfOpen(false);
      }
    };
    const onDown = (event: globalThis.MouseEvent): void => {
      const target = event.target as HTMLElement | null;
      if (
        contextMenu !== null &&
        target?.closest('[data-testid="kveria-graph-context-menu"]') === null
      ) {
        setContextMenu(null);
        setAddToGroupSubmenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [contextMenu, selectedProvenance, asOfOpen]);

  const emitQueryChange = (patch: Partial<GraphProjectionQuery>): void => {
    onProjectionQueryChange?.(patch);
  };

  const handleLayerModeChange = (
    nextMode: GraphProjectionQuery["layerMode"],
  ): void => {
    setLayerMode(nextMode);
    emitQueryChange({ layerMode: nextMode });
  };

  const handleToggleInvalidated = (): void => {
    const next = !showInvalidated;
    setShowInvalidated(next);
    emitQueryChange({ includeInvalidated: next });
  };

  const handleScopeChange = (nextScope: "global" | "local"): void => {
    setScopeMode(nextScope);
    if (nextScope === "global") {
      setFocusedEntityId(null);
      emitQueryChange({ focusNodeId: null });
    } else {
      const targetCenter =
        focusedEntityId ?? runtime.getProjection().nodes[0]?.entity.id ?? null;
      const centerId = targetCenter !== null ? String(targetCenter) : null;
      setFocusedEntityId(centerId);
      emitQueryChange({ focusNodeId: centerId, depth: localDepth });
    }
  };

  const handleDepthChange = (nextDepth: number): void => {
    setLocalDepth(nextDepth);
    if (scopeMode === "local" || focusedEntityId !== null) {
      emitQueryChange({
        focusNodeId: focusedEntityId,
        depth: nextDepth,
      });
    }
  };

  const applyAsOfFilters = (
    commitStr: string,
    tsStr: string,
    horizonStr: string,
  ): void => {
    const trimmedCommit = commitStr.trim();
    const parsedCommit =
      trimmedCommit.length > 0 && /^\d+$/.test(trimmedCommit)
        ? Number(trimmedCommit)
        : undefined;
    const trimmedTs = tsStr.trim();
    const validTimestamp =
      trimmedTs.length > 0 && isValidCompleteAsOfTimestamp(trimmedTs)
        ? trimmedTs
        : undefined;
    const parsedHorizon =
      horizonStr.trim().length > 0 && /^\d+$/.test(horizonStr.trim())
        ? Number(horizonStr.trim())
        : null;
    emitQueryChange({
      asOfCommitSeq: parsedCommit,
      asOfTimestamp: validTimestamp,
      horizon: parsedHorizon,
    });
  };

  const resetAsOfFilters = (): void => {
    setAsOfCommitInput("");
    setAsOfTimestampInput("");
    setAsOfHorizonInput("");
    emitQueryChange({
      asOfCommitSeq: undefined,
      asOfTimestamp: undefined,
      horizon: null,
    });
  };

  const jumpToTargetProvenance = (
    target: GraphProvenanceTarget,
    openInNewTab = false,
  ): void => {
    if (onJumpToProvenance !== undefined) {
      onJumpToProvenance(target, { openInNewTab });
      return;
    }
    if (target.canonicalPath !== null) {
      const matching = flattenExplorerNodes(nodes).find(
        (item) =>
          item.kind !== "folder" &&
          (item.path === target.canonicalPath ||
            item.path.endsWith(`/${target.canonicalPath}`)),
      );
      if (matching !== undefined) {
        onSelectNode(matching.id, { openInNewTab });
      }
    }
  };

  const activateGraphNode = (
    node: PositionedGraphNode,
    openInNewTab = false,
  ): void => {
    if (node.targetNodeId !== undefined) {
      onSelectNode(node.targetNodeId, { openInNewTab });
      return;
    }
    if (node.targetEvidenceId !== undefined) {
      onSelectEvidenceCard?.(node.targetEvidenceId);
      return;
    }
    setSelectedProvenance({
      kind: "node",
      title: node.label,
      subtitle: `${node.entity.type} · ${node.layer}`,
      tmsStatus: null,
      target: {
        label: node.label,
        docId: node.docId ?? null,
        canonicalPath: node.canonicalPath ?? null,
        evidence: null,
        commitId: node.commitId ?? null,
      },
    });
  };

  const activateGraphEdge = (edge: PositionedGraphEdge): void => {
    const sourceNode = runtime
      .getProjection()
      .nodes.find((node) => String(node.entity.id) === edge.sourceId);
    const targetNode = runtime
      .getProjection()
      .nodes.find((node) => String(node.entity.id) === edge.targetId);
    const title = `${sourceNode?.label ?? edge.sourceId} —[${edge.predicate}]→ ${targetNode?.label ?? edge.targetId}`;
    setSelectedProvenance({
      kind: "edge",
      title,
      subtitle: `${edge.layer} · ${edge.edgeKind}`,
      tmsStatus: edge.tmsStatus,
      target: {
        label: title,
        docId: edge.docId,
        canonicalPath: edge.canonicalPath,
        evidence: edge.evidence,
        commitId: edge.commitId,
        tmsStatus: edge.tmsStatus,
        predicate: edge.predicate,
      },
    });
  };

  const activateSemanticId = (
    semanticId: string | null,
    openInNewTab = false,
  ): void => {
    if (semanticId === null) {
      return;
    }
    if (semanticId.startsWith("graph-node:")) {
      const node = runtime.findVisibleNode(
        semanticId.slice("graph-node:".length),
      );
      if (node !== undefined) {
        activateGraphNode(node, openInNewTab);
      }
      return;
    }
    if (semanticId.startsWith("graph-edge:")) {
      const edge = runtime.findVisibleEdge(
        semanticId.slice("graph-edge:".length),
      );
      if (edge !== undefined) {
        activateGraphEdge(edge);
      }
    }
  };

  const handleFitView = (): void => {
    runtime.fitView({ padding: 56, maxZoom: 1 });
    hostRef.current?.markDirty("graph-fit");
    wakeRef.current();
  };

  const handleReheat = (): void => {
    runtime.reheat({ alpha: 0.85, fit: true });
    hostRef.current?.markDirty("graph-reheat");
    wakeRef.current();
  };

  const registerHost = useCallback(
    (host: CanvasSceneHost): void => {
      hostRef.current = host;
      const canvas = host.canvas;
      const onWheelNative = (event: WheelEvent): void => {
        event.preventDefault();
        const rect = canvas.getBoundingClientRect();
        runtime.wheel(
          event.clientX - rect.left,
          event.clientY - rect.top,
          event.deltaY,
        );
      };
      canvas.addEventListener("wheel", onWheelNative, { passive: false });
      const registry = getVaultGraphTestRegistry();
      const unregister = registry.register(surfaceId, {
        getSnapshot: () => ({
          surfaceId,
          disposed: host.disposed || runtime.isDisposed,
          canvas: host.getTestSnapshot(),
          runtime: runtime.getTestSnapshot(),
          themeMode: host.theme.mode,
          themeKey: host.theme.tokenKey,
          reducedMotion: host.theme.reducedMotion,
        }),
        getNodeScreenPoint: (
          entityId: string,
        ): VaultGraphNodeScreenPoint | null => {
          const geometry = runtime.getNodeScreenGeometry(entityId);
          if (geometry === null) {
            return null;
          }
          return {
            x: geometry.x,
            y: geometry.y,
            radius: geometry.radius,
          };
        },
        getEdgeScreenPoints: (edgeKey: string) =>
          runtime.getEdgeScreenGeometry(edgeKey),
        markDirty: (reason?: string) => {
          host.markDirty(reason ?? "test");
        },
        flush: () => {
          host.renderNow();
        },
      });
      let rafId = 0;
      let lastTimestamp = 0;
      let disposed = false;
      const schedule = (): void => {
        if (disposed || rafId !== 0) {
          return;
        }
        if (typeof requestAnimationFrame !== "function") {
          return;
        }
        rafId = requestAnimationFrame(stepFrame);
      };
      const stepFrame = (time: number): void => {
        rafId = 0;
        if (disposed || host.disposed) {
          return;
        }
        const dt =
          lastTimestamp > 0
            ? Math.min(64, Math.max(0, time - lastTimestamp))
            : 16;
        lastTimestamp = time;
        const active = runtime.advance(dt);
        if (active || runtime.isAnimating) {
          host.markDirty("graph-animation");
          schedule();
        } else {
          lastTimestamp = 0;
        }
      };
      wakeRef.current = schedule;
      hostCleanupRef.current = () => {
        disposed = true;
        if (rafId !== 0 && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId);
        }
        rafId = 0;
        canvas.removeEventListener("wheel", onWheelNative);
        unregister();
        wakeRef.current = () => undefined;
        hostRef.current = null;
      };
      runtime.fitView({ padding: 56, maxZoom: 1 });
      host.markDirty("graph-ready");
      schedule();
    },
    [runtime, surfaceId],
  );

  const disposeHost = useCallback((host: CanvasSceneHost): void => {
    void host;
    hostCleanupRef.current?.();
    hostCleanupRef.current = null;
  }, []);

  const localPointFromEvent = (event: {
    readonly clientX: number;
    readonly clientY: number;
    readonly currentTarget: EventTarget & HTMLDivElement;
  }): { readonly x: number; readonly y: number } => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const handlePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    if (event.button !== 0) {
      return;
    }
    const point = localPointFromEvent(event);
    setContextMenu(null);
    setAddToGroupSubmenuOpen(false);
    const result = runtime.pointerDown(point.x, point.y, {
      pointerId: event.pointerId,
      button: event.button,
    });
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic events may lack pointer capture.
    }
    if (
      result.draggingNode ||
      result.panning ||
      result.target?.kind === "edge"
    ) {
      event.currentTarget.focus();
    }
    hostRef.current?.markDirty("graph-pointer-down");
  };

  const handlePointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    const point = localPointFromEvent(event);
    const result = runtime.pointerMove(point.x, point.y, event.pointerId);
    if (result.dragged || result.panned || result.moved) {
      hostRef.current?.markDirty("graph-pointer-move");
      if (result.dragged) {
        wakeRef.current();
      }
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const point = localPointFromEvent(event);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic capture failures.
    }
    const result = runtime.pointerUp(point.x, point.y, event.pointerId);
    if (result.pinnedNodeId !== null) {
      bumpState();
      wakeRef.current();
    }
    hostRef.current?.markDirty("graph-pointer-up");
    if (result.activateNodeId !== null) {
      const node = runtime.findVisibleNode(result.activateNodeId);
      if (node !== undefined) {
        activateGraphNode(node, event.ctrlKey || event.metaKey);
      }
    } else if (result.activateEdgeKey !== null) {
      const edge = runtime.findVisibleEdge(result.activateEdgeKey);
      if (edge !== undefined) {
        activateGraphEdge(edge);
      }
    }
  };

  const handlePointerCancel = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic capture failures.
    }
    runtime.pointerCancel(event.pointerId);
    hostRef.current?.markDirty("graph-pointer-cancel");
  };

  const handlePointerLeave = (): void => {
    runtime.setHoveredEntityId(null);
  };

  const handleContextMenu = (event: React.MouseEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const point = localPointFromEvent(event);
    const target = runtime.hitTest(point.x, point.y);
    if (target?.kind === "node") {
      const entityId = String(target.node.entity.id);
      setAddToGroupSubmenuOpen(false);
      setContextMenu({
        entityId,
        clientX: Math.max(12, event.clientX),
        clientY: Math.max(12, event.clientY),
      });
      event.currentTarget.focus();
    } else {
      setContextMenu(null);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (
      event.key.toLowerCase() === "f" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      handleFitView();
      return;
    }
    if (event.key === "Escape") {
      setContextMenu(null);
      setAddToGroupSubmenuOpen(false);
      setSelectedProvenance(null);
      setAsOfOpen(false);
      return;
    }
    if (
      event.key === "ArrowRight" ||
      event.key === "ArrowDown" ||
      event.key === "ArrowLeft" ||
      event.key === "ArrowUp" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      const result = semanticProjection.handleKey(event.key, {
        wrap: true,
        announce: true,
      });
      if (result.handled) {
        event.preventDefault();
        const focusedId = semanticProjection.getFocusedId();
        const entityId =
          focusedId !== null && focusedId.startsWith("graph-node:")
            ? focusedId.slice("graph-node:".length)
            : null;
        runtime.setKeyboardFocusedEntityId(entityId);
        if (entityId !== null) {
          const node = runtime.findVisibleNode(entityId);
          if (node !== undefined) {
            const screen = runtime.viewport.worldToScreen(node.x, node.y);
            if (
              screen.x < 0 ||
              screen.y < 0 ||
              screen.x > runtime.viewport.width ||
              screen.y > runtime.viewport.height
            ) {
              runtime.viewport.focusPoint(node.x, node.y, {
                animate: true,
                durationMs: 180,
              });
              wakeRef.current();
            }
          }
        }
        hostRef.current?.markDirty("graph-keyboard-focus");
      }
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      const result = semanticProjection.handleKey(event.key, {
        announce: false,
      });
      if (result.handled && result.activated !== null) {
        event.preventDefault();
        activateSemanticId(result.activated.id, event.ctrlKey || event.metaKey);
      }
      return;
    }
    if (
      event.key === "ContextMenu" ||
      (event.shiftKey && event.key === "F10")
    ) {
      const entityId = runtime.getKeyboardFocusedEntityId() ?? focusedEntityId;
      if (entityId !== null) {
        const geometry = runtime.getNodeScreenGeometry(entityId);
        const rect = event.currentTarget.getBoundingClientRect();
        event.preventDefault();
        if (geometry !== null) {
          setContextMenu({
            entityId,
            clientX: Math.max(12, rect.left + geometry.x),
            clientY: Math.max(12, rect.top + geometry.y),
          });
        }
      }
    }
  };

  const contextNode =
    contextMenu !== null
      ? (viewProjection.nodes.find(
          (item) => String(item.entity.id) === contextMenu.entityId,
        ) ?? null)
      : null;

  const customizeCurrent =
    customizePath !== null ? itemCustomizations[customizePath] : undefined;

  const asOfSummary =
    asOfCommitInput.trim().length > 0
      ? `#${asOfCommitInput.trim()}`
      : asOfTimestampInput.trim().length > 0
        ? asOfTimestampInput.trim()
        : asOfHorizonInput.trim().length > 0
          ? `H:${asOfHorizonInput.trim()}`
          : t.graphAsOfHead;

  const hasAsOfActive =
    asOfCommitInput.trim().length > 0 ||
    asOfTimestampInput.trim().length > 0 ||
    asOfHorizonInput.trim().length > 0;

  const hiddenInvalidatedCount = viewProjection.hiddenInvalidatedCount;
  const lodTier = computeLabelLodTier(
    zoomDisplay,
    resolvedGraphConfig.styles.label,
  );
  const entityCount = viewProjection.nodes.length;
  const factCount = viewProjection.edges.length;
  const statsLabel = t.graphStatsFormat
    .replace("{nodes}", String(entityCount))
    .replace("{edges}", String(factCount));
  const coverageLabel = resolveCoverageLabel(projection, t);

  const handleSaveGraphView = async (
    mode: "snapshot" | "linked",
    fileNameInput: string,
  ): Promise<SaveGraphViewResult> => {
    const normalizedRaw = fileNameInput.trim();
    if (normalizedRaw.length === 0) {
      return { ok: false, error: t.graphSaveNameRequired };
    }
    const baseName = normalizedRaw.split(/[\\/]/).pop()?.trim() ?? "";
    if (baseName.length === 0 || baseName === "." || baseName === "..") {
      return { ok: false, error: t.graphSaveNameRequired };
    }
    const fileName = baseName.toLowerCase().endsWith(".kvcanvas")
      ? baseName
      : `${baseName}.kvcanvas`;
    const title =
      fileName.replace(/\.kvcanvas$/i, "").trim() || t.graphSaveDialogTitle;
    if (onSaveGraphView === undefined) {
      return { ok: false, error: t.graphSaveErrorFallback };
    }
    try {
      const visibleProjection = runtime.getProjection();
      const saved = createSavedGraphViewDocument({
        mode,
        title,
        documentId: graphCanvasId("gv", `${title}:${fileName}`),
        context: {
          locale,
          explorerNodes: nodes,
          fileGroups,
          itemCustomizations,
          evidenceCards,
          activeNotePath,
          activeDocumentText,
          activeNodeId,
          projection,
        },
        capture: {
          nodes: visibleProjection.nodes,
          edges: visibleProjection.edges,
          clusters: visibleProjection.clusters,
        },
        filters: runtime.getFilters(),
        ...(graphQuery !== undefined ? { graphQuery } : {}),
        layoutSeed: runtime.getLayoutSeed(),
      });
      const request: SaveGraphViewRequest = {
        mode,
        fileName,
        title,
        document: saved.document,
      };
      const result = await onSaveGraphView(request);
      if (result.ok) {
        setSaveDialogVisible(false);
        setSaveNotice(
          result.renamed === true && result.filePath !== undefined
            ? t.graphSaveRenamedFormat.replace("{path}", result.filePath)
            : t.graphSaveSuccess,
        );
      }
      return result;
    } catch (saveError: unknown) {
      return {
        ok: false,
        error:
          saveError instanceof Error
            ? saveError.message
            : t.graphSaveErrorFallback,
      };
    }
  };

  const renderPicker = (props: GraphCustomizationPickerProps) => {
    if (renderCustomizationPicker !== undefined) {
      return renderCustomizationPicker(props);
    }
    return <FallbackCustomizationPicker {...props} />;
  };

  return (
    <div
      data-testid="kveria-vault-graph-view"
      aria-label={t.graphRegionLabel}
      className="flex h-full min-h-80 flex-1 flex-col overflow-hidden text-xs"
    >
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative flex items-center">
            <span
              className="pointer-events-none absolute left-2"
              style={{ color: "var(--text-muted)" }}
            >
              <IconSearch size={12} />
            </span>
            <input
              type="search"
              data-testid="kveria-graph-filter-input"
              aria-label={t.graphFilterPlaceholder}
              value={filterText}
              onChange={(event) => setFilterText(event.target.value)}
              placeholder={t.graphFilterPlaceholder}
              className="min-h-7 w-40 rounded-lg border pl-7 pr-2 py-1 text-xs"
              style={{
                backgroundColor: "var(--surface-elevated)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          </div>

          <div
            role="group"
            aria-label={t.graphLayerGroupLabel}
            className="inline-flex items-center rounded-lg border p-0.5"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <button
              type="button"
              data-testid="kveria-graph-layer-l0"
              aria-pressed={layerMode === "l0_only"}
              onClick={() => handleLayerModeChange("l0_only")}
              className="kveria-pill-chip text-[11px] font-medium"
              data-active={layerMode === "l0_only" ? "true" : "false"}
            >
              {t.graphLayerL0}
            </button>
            <button
              type="button"
              data-testid="kveria-graph-layer-l1"
              aria-pressed={layerMode === "l1_only"}
              onClick={() => handleLayerModeChange("l1_only")}
              className="kveria-pill-chip text-[11px] font-medium"
              data-active={layerMode === "l1_only" ? "true" : "false"}
            >
              {t.graphLayerL1}
            </button>
            <button
              type="button"
              data-testid="kveria-graph-layer-both"
              aria-pressed={layerMode === "l0_l1"}
              onClick={() => handleLayerModeChange("l0_l1")}
              className="kveria-pill-chip text-[11px] font-medium"
              data-active={layerMode === "l0_l1" ? "true" : "false"}
            >
              {t.graphLayerBoth}
            </button>
          </div>

          <div
            role="group"
            aria-label={t.graphScopeGlobal}
            className="inline-flex items-center rounded-lg border p-0.5"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <button
              type="button"
              data-testid="kveria-graph-scope-global"
              aria-pressed={scopeMode === "global"}
              onClick={() => handleScopeChange("global")}
              className="kveria-pill-chip text-[11px] font-medium"
              data-active={scopeMode === "global" ? "true" : "false"}
            >
              {t.graphScopeGlobal}
            </button>
            <button
              type="button"
              data-testid="kveria-graph-scope-local"
              aria-pressed={scopeMode === "local"}
              onClick={() => handleScopeChange("local")}
              className="kveria-pill-chip text-[11px] font-medium"
              data-active={scopeMode === "local" ? "true" : "false"}
            >
              {t.graphScopeLocal}
            </button>
            {scopeMode === "local" && (
              <div className="ml-1 flex items-center gap-0.5 pr-1">
                {[1, 2, 3].map((hops) => (
                  <button
                    key={hops}
                    type="button"
                    data-testid={`kveria-graph-depth-${hops}`}
                    aria-pressed={localDepth === hops}
                    onClick={() => handleDepthChange(hops)}
                    className="kveria-pill-chip px-1.5 text-[10px] font-semibold"
                    data-active={localDepth === hops ? "true" : "false"}
                  >
                    {t.graphDepthFormat.replace("{hops}", String(hops))}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="kveria-graph-toggle-orphans"
            aria-pressed={showOrphans}
            onClick={() => setShowOrphans((prev) => !prev)}
            className="kveria-pill-chip text-[11px] font-medium"
            data-active={showOrphans ? "true" : "false"}
          >
            {t.graphShowOrphans}
          </button>

          <button
            type="button"
            data-testid="kveria-graph-toggle-tags"
            aria-pressed={showTags}
            onClick={() => setShowTags((prev) => !prev)}
            className="kveria-pill-chip text-[11px] font-medium"
            data-active={showTags ? "true" : "false"}
          >
            {t.graphShowTags}
          </button>

          <button
            type="button"
            data-testid="kveria-graph-toggle-invalidated"
            aria-pressed={showInvalidated}
            onClick={handleToggleInvalidated}
            className="kveria-pill-chip text-[11px] font-medium"
            data-active={showInvalidated ? "true" : "false"}
          >
            <span>{t.graphShowInvalidated}</span>
            {hiddenInvalidatedCount > 0 && !showInvalidated && (
              <span className="ml-1 opacity-75">
                ({hiddenInvalidatedCount})
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="kveria-graph-asof-toggle"
            aria-expanded={asOfOpen}
            onClick={() => setAsOfOpen((prev) => !prev)}
            className="kveria-pill-chip inline-flex items-center gap-1 text-[11px] font-medium"
            data-active={hasAsOfActive || asOfOpen ? "true" : "false"}
          >
            <span>
              {t.graphAsOfButton}: {asOfSummary}
            </span>
            <IconChevronDown size={11} />
          </button>

          <span
            data-testid="kveria-graph-stats"
            className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
            style={{
              backgroundColor: "var(--md-secondary-container)",
              borderColor: "var(--border-subtle)",
              color: "var(--md-on-secondary-container)",
            }}
          >
            <IconNetwork size={12} />
            <span>
              {t.graphMode2d} · {statsLabel} · {coverageLabel}
            </span>
          </span>

          <span
            data-testid="kveria-graph-live-badge"
            className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--accent-primary)",
              color: "var(--accent-primary)",
            }}
          >
            {t.graphLiveBadge}
          </span>

          {focusedEntityId !== null && (
            <button
              type="button"
              data-testid="kveria-graph-clear-focus"
              onClick={() => {
                setFocusedEntityId(null);
                setScopeMode("global");
                emitQueryChange({ focusNodeId: null });
              }}
              className="kveria-btn kveria-btn-tonal px-2 py-0.5 text-[11px] font-semibold"
            >
              <span>{t.graphFocusedNeighborsNotice}</span>
              <span aria-hidden="true">·</span>
              <span>{t.graphClearFocus}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="kveria-graph-save-view"
            aria-label={t.graphSaveAction}
            title={t.graphSaveAction}
            onClick={() => setSaveDialogVisible(true)}
            className="kveria-btn min-h-7 px-2 py-1 text-[11px] font-medium"
          >
            <IconSave size={13} />
            <span className="hidden sm:inline">{t.graphSaveAction}</span>
          </button>
          <button
            type="button"
            data-testid="kveria-graph-zoom-out"
            aria-label={t.graphZoomOut}
            title={t.graphZoomOut}
            onClick={() => {
              runtime.zoomBy(0.85);
              hostRef.current?.markDirty("graph-zoom");
            }}
            className="kveria-btn min-h-7 min-w-7 px-1.5 py-1"
          >
            <IconZoomOut size={13} />
          </button>
          <span
            data-testid="kveria-graph-zoom-value"
            className="min-w-10 text-center font-mono text-[11px]"
            style={{ color: "var(--text-muted)" }}
          >
            {Math.round(zoomDisplay * 100)}%
          </span>
          <button
            type="button"
            data-testid="kveria-graph-zoom-in"
            aria-label={t.graphZoomIn}
            title={t.graphZoomIn}
            onClick={() => {
              runtime.zoomBy(1.18);
              hostRef.current?.markDirty("graph-zoom");
            }}
            className="kveria-btn min-h-7 min-w-7 px-1.5 py-1"
          >
            <IconZoomIn size={13} />
          </button>
          <button
            type="button"
            data-testid="kveria-graph-fit"
            aria-label={t.graphFitView}
            title={t.graphFitView}
            onClick={handleFitView}
            className="kveria-btn min-h-7 min-w-7 px-1.5 py-1"
          >
            <IconCrosshair size={13} />
          </button>
          <button
            type="button"
            data-testid="kveria-graph-reheat"
            aria-label={t.graphReheatLayout}
            title={t.graphReheatLayout}
            onClick={handleReheat}
            className="kveria-btn min-h-7 min-w-7 px-1.5 py-1"
          >
            <IconRefresh size={13} />
          </button>
        </div>
      </div>

      {asOfOpen && (
        <div
          data-testid="kveria-graph-asof-panel"
          className="flex flex-wrap items-center gap-3 border-b px-3 py-2 text-[11px]"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <label className="inline-flex items-center gap-1.5">
            <span style={{ color: "var(--text-muted)" }}>
              {t.graphAsOfCommitLabel}
            </span>
            <input
              type="number"
              min={0}
              max={projection?.headCommitSeq ?? 10000}
              data-testid="kveria-graph-asof-commit"
              value={asOfCommitInput}
              placeholder={String(projection?.headCommitSeq ?? 0)}
              onChange={(event) => {
                const next = event.target.value;
                setAsOfCommitInput(next);
                applyAsOfFilters(next, asOfTimestampInput, asOfHorizonInput);
              }}
              className="min-h-6 w-20 rounded border px-1.5 py-0.5 text-[11px]"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          </label>

          {commits.length > 0 && (
            <select
              aria-label={t.graphAsOfCommitLabel}
              data-testid="kveria-graph-asof-commit-select"
              value={asOfCommitInput}
              onChange={(event) => {
                const next = event.target.value;
                setAsOfCommitInput(next);
                applyAsOfFilters(next, asOfTimestampInput, asOfHorizonInput);
              }}
              className="min-h-6 rounded border px-1.5 py-0.5 text-[11px]"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              <option value="">{t.graphAsOfHead}</option>
              {commits.map((commit: GraphCommitSummary) => (
                <option key={commit.commitId} value={String(commit.commitSeq)}>
                  #{commit.commitSeq} · {commit.commitId} (
                  {commit.createdAt.slice(0, 10)})
                </option>
              ))}
            </select>
          )}

          <label className="inline-flex items-center gap-1.5">
            <span style={{ color: "var(--text-muted)" }}>
              {t.graphAsOfTimestampLabel}
            </span>
            <input
              type="text"
              data-testid="kveria-graph-asof-timestamp"
              value={asOfTimestampInput}
              placeholder="YYYY-MM-DD"
              onChange={(event) => {
                const next = event.target.value;
                setAsOfTimestampInput(next);
                if (isValidCompleteAsOfTimestamp(next)) {
                  applyAsOfFilters(asOfCommitInput, next, asOfHorizonInput);
                }
              }}
              className="min-h-6 w-28 rounded border px-1.5 py-0.5 text-[11px]"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          </label>

          <label className="inline-flex items-center gap-1.5">
            <span style={{ color: "var(--text-muted)" }}>
              {t.graphAsOfHorizonLabel}
            </span>
            <input
              type="number"
              min={0}
              data-testid="kveria-graph-asof-horizon"
              value={asOfHorizonInput}
              placeholder="—"
              onChange={(event) => {
                const next = event.target.value;
                setAsOfHorizonInput(next);
                applyAsOfFilters(asOfCommitInput, asOfTimestampInput, next);
              }}
              className="min-h-6 w-16 rounded border px-1.5 py-0.5 text-[11px]"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          </label>

          {hasAsOfActive && (
            <button
              type="button"
              data-testid="kveria-graph-asof-reset"
              onClick={resetAsOfFilters}
              className="kveria-btn px-2 py-0.5 text-[11px] font-medium"
            >
              {t.graphAsOfReset}
            </button>
          )}
        </div>
      )}

      {projectionError !== null && (
        <div
          role="alert"
          className="border-b px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: "var(--md-surface-container)",
            borderColor: "var(--border-subtle)",
            color: "var(--status-danger)",
          }}
        >
          {projectionError}
        </div>
      )}

      {saveNotice !== null && (
        <div
          role="status"
          data-testid="kveria-graph-save-notice"
          className="flex items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
            color: "var(--status-success)",
          }}
        >
          <span>{saveNotice}</span>
          <button
            type="button"
            aria-label={t.settingsCloseButton}
            onClick={() => setSaveNotice(null)}
            className="kveria-btn min-h-6 min-w-6 px-1"
          >
            <IconClose size={11} />
          </button>
        </div>
      )}

      {built.graphData.entities.length === 0 && !projectionLoading ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            {t.graphEmpty}
          </p>
        </div>
      ) : (
        <div className="kveria-graph-canvas relative flex min-h-0 flex-1 flex-col">
          <div
            data-testid="kveria-vault-graph-canvas"
            data-kveria-graph-surface-id={surfaceId}
            data-lod-tier={lodTier}
            data-graph-config-key={resolvedGraphConfig.configKey}
            data-graph-physics-preset={resolvedGraphConfig.physics.preset}
            data-graph-background-pattern={
              resolvedGraphConfig.background.pattern
            }
            data-graph-lod-low={resolvedGraphConfig.styles.label.lodLowZoom}
            data-graph-lod-high={resolvedGraphConfig.styles.label.lodHighZoom}
            role="application"
            aria-label={t.graphRegionLabel}
            tabIndex={0}
            className="relative min-h-64 w-full flex-1 select-none overflow-hidden outline-none"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onPointerLeave={handlePointerLeave}
            onContextMenu={handleContextMenu}
            onKeyDown={handleKeyDown}
          >
            <CanvasSurface
              id={surfaceId}
              className="absolute inset-0 h-full w-full"
              style={{ height: "100%", width: "100%" }}
              viewport={runtime.viewport}
              theme={theme}
              layers={layers}
              announcer={announcer}
              semanticProjection={semanticProjection}
              background={backgroundOptions}
              ariaLabel={t.graphRegionLabel}
              onHostReady={registerHost}
              onHostDispose={disposeHost}
            />
          </div>

          <div
            data-testid="kveria-graph-semantic-projection"
            role="group"
            aria-label={t.graphRegionLabel}
            className="sr-only"
          >
            <div data-testid="kveria-graph-cluster-layer">
              {viewProjection.clusters.map(
                (cluster: PositionedGraphCluster) => {
                  const tintToken = cluster.colorToken ?? "default";
                  return (
                    <div
                      key={cluster.clusterId}
                      data-testid={`kveria-graph-cluster-${cluster.clusterId}`}
                      data-cluster-kind={cluster.kind}
                      data-kveria-tint={tintToken}
                    >
                      {cluster.label}
                    </div>
                  );
                },
              )}
            </div>
            <div data-testid="kveria-graph-edge-layer">
              {viewProjection.edges.map((edge: PositionedGraphEdge) => (
                <button
                  key={edge.key}
                  type="button"
                  data-testid={`kveria-graph-edge-${edge.key}`}
                  data-graph-edge-key={edge.key}
                  data-tms-status={edge.tmsStatus}
                  data-edge-layer={edge.layer}
                  {...(edge.tmsStatus === "INVALIDATED"
                    ? { "data-invalidated-strikethrough": "true" }
                    : {})}
                  aria-label={`${edge.predicate} (${edge.tmsStatus})`}
                  onClick={() => activateGraphEdge(edge)}
                >
                  {edge.predicate}
                </button>
              ))}
            </div>
            <div data-testid="kveria-graph-node-layer">
              {viewProjection.nodes.map((node: PositionedGraphNode) => {
                const entityId = String(node.entity.id);
                const isActive =
                  (node.targetNodeId !== undefined &&
                    node.targetNodeId === activeNodeId) ||
                  entityId === focusedEntityId;
                return (
                  <button
                    key={entityId}
                    type="button"
                    data-testid={`kveria-graph-node-${entityId}`}
                    data-graph-node-id={entityId}
                    data-node-layer={node.layer}
                    data-pinned={node.pinned ? "true" : "false"}
                    data-node-radius={node.radius}
                    data-kveria-tint={node.tint}
                    aria-label={`${node.entity.type}: ${node.label}`}
                    aria-pressed={isActive}
                    onFocus={() => {
                      runtime.setKeyboardFocusedEntityId(entityId);
                      hostRef.current?.markDirty("graph-semantic-focus");
                      wakeRef.current();
                    }}
                    onBlur={() => {
                      if (runtime.getKeyboardFocusedEntityId() === entityId) {
                        runtime.setKeyboardFocusedEntityId(null);
                      }
                    }}
                    onClick={(event) =>
                      activateGraphNode(node, event.ctrlKey || event.metaKey)
                    }
                  >
                    {node.label}
                  </button>
                );
              })}
            </div>
            <div data-testid="kveria-graph-labels" data-lod-tier={lodTier}>
              {viewProjection.nodes.map((node: PositionedGraphNode) => (
                <span key={`label-${String(node.entity.id)}`}>
                  {node.label}
                </span>
              ))}
            </div>
          </div>

          <div
            data-testid="kveria-graph-legend"
            className="pointer-events-none absolute bottom-10 right-3 rounded-lg border px-2.5 py-2 text-[10.5px] shadow-sm"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            <div
              className="mb-1 text-[9.5px] font-bold uppercase tracking-wide"
              style={{ color: "var(--text-muted)" }}
            >
              {t.graphLegendHeading}
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-block h-0.5 w-5"
                  style={{ backgroundColor: "var(--md-outline)" }}
                />
                <span>{t.graphLegendValid}</span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-block w-5 border-t-2 border-dashed"
                  style={{ borderColor: "var(--status-warning)" }}
                />
                <span>{t.graphLegendNeedsReview}</span>
              </div>
              {(showInvalidated || hiddenInvalidatedCount > 0) && (
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="inline-block w-5 border-t-2 border-dotted"
                    style={{ borderColor: "var(--status-danger)" }}
                  />
                  <span className="line-through opacity-80">
                    {t.graphLegendInvalidated}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div
            className="pointer-events-none absolute bottom-2 left-3 rounded-md border px-2.5 py-1 text-[11px]"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-muted)",
            }}
          >
            {t.graphInteractionLegend}
          </div>

          {selectedProvenance !== null && (
            <aside
              aria-label={t.graphProvenanceTitle}
              data-testid="kveria-graph-provenance-card"
              className="absolute left-3 top-3 z-40 w-80 rounded-xl border p-3 shadow-lg"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div
                    className="text-[10px] font-bold uppercase tracking-wide"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {t.graphProvenanceTitle} · {selectedProvenance.subtitle}
                  </div>
                  <div className="mt-0.5 truncate text-xs font-semibold">
                    {selectedProvenance.title}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="kveria-graph-provenance-close"
                  aria-label={t.graphProvenanceClose}
                  onClick={() => setSelectedProvenance(null)}
                  className="kveria-btn min-h-6 min-w-6 px-1"
                >
                  <IconClose size={12} />
                </button>
              </div>

              {selectedProvenance.tmsStatus !== null && (
                <div className="mt-2 flex items-center gap-2">
                  <span
                    data-testid="kveria-graph-provenance-tms-badge"
                    className={
                      selectedProvenance.tmsStatus === "INVALIDATED"
                        ? "rounded-full border px-2 py-0.5 text-[10px] font-bold line-through"
                        : "rounded-full border px-2 py-0.5 text-[10px] font-bold"
                    }
                    style={{
                      borderColor:
                        selectedProvenance.tmsStatus === "INVALIDATED"
                          ? "var(--status-danger)"
                          : selectedProvenance.tmsStatus === "NEEDS_REVIEW"
                            ? "var(--status-warning)"
                            : "var(--status-success)",
                      color:
                        selectedProvenance.tmsStatus === "INVALIDATED"
                          ? "var(--status-danger)"
                          : selectedProvenance.tmsStatus === "NEEDS_REVIEW"
                            ? "var(--status-warning)"
                            : "var(--status-success)",
                    }}
                  >
                    {selectedProvenance.tmsStatus === "INVALIDATED"
                      ? t.graphProvenanceStatusInvalidated
                      : selectedProvenance.tmsStatus === "NEEDS_REVIEW"
                        ? t.graphProvenanceStatusNeedsReview
                        : t.graphProvenanceStatusValid}
                  </span>
                  {selectedProvenance.target.commitId !== null && (
                    <span
                      className="font-mono text-[10px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {t.graphProvenanceCommit}:{" "}
                      {selectedProvenance.target.commitId}
                    </span>
                  )}
                </div>
              )}

              <div
                className="mt-2 rounded-lg border p-2 text-[11px]"
                style={{
                  backgroundColor: "var(--surface-elevated)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                {selectedProvenance.target.evidence?.quote ? (
                  <p className="italic">
                    “{selectedProvenance.target.evidence.quote}”
                  </p>
                ) : (
                  <p style={{ color: "var(--text-muted)" }}>
                    {t.graphProvenanceNoQuote}
                  </p>
                )}
                {selectedProvenance.target.evidence?.charStart !== null &&
                  selectedProvenance.target.evidence?.charStart !==
                    undefined && (
                    <div
                      className="mt-1 font-mono text-[10px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {t.graphProvenanceSpan}:{" "}
                      {selectedProvenance.target.evidence.charStart}–
                      {selectedProvenance.target.evidence.charEnd ?? "?"}
                      {selectedProvenance.target.evidence.quoteSha256 !==
                        null &&
                        ` · ${selectedProvenance.target.evidence.quoteSha256.slice(0, 12)}`}
                    </div>
                  )}
              </div>

              {(selectedProvenance.target.canonicalPath !== null ||
                selectedProvenance.target.docId !== null) && (
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    data-testid="kveria-graph-provenance-jump"
                    onClick={() =>
                      jumpToTargetProvenance(selectedProvenance.target, false)
                    }
                    className="kveria-btn kveria-btn-primary px-2.5 py-1 text-[11px] font-semibold"
                  >
                    <IconFileText size={12} />
                    <span>{t.graphProvenanceJump}</span>
                  </button>
                </div>
              )}
            </aside>
          )}

          {customizePath !== null &&
            onUpdateItemCustomization !== undefined && (
              <div
                data-testid="kveria-graph-customize-popover"
                className="absolute right-3 top-3 z-50 w-72 rounded-xl border p-2.5 shadow-lg"
                style={{
                  backgroundColor: "var(--surface-panel)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold">
                    {customizePath.split(/[\\/]/).pop()}
                  </span>
                  <button
                    type="button"
                    aria-label={t.settingsCloseButton}
                    onClick={() => setCustomizePath(null)}
                    className="kveria-btn min-h-6 min-w-6 px-1"
                  >
                    <IconClose size={12} />
                  </button>
                </div>
                {renderPicker({
                  locale,
                  selectedEmoji:
                    customizeCurrent?.iconKind === "emoji"
                      ? customizeCurrent.iconValue
                      : undefined,
                  selectedImageDataUrl:
                    customizeCurrent?.iconKind === "image"
                      ? customizeCurrent.iconValue
                      : undefined,
                  accentSeed: customizeCurrent?.colorToken ?? "default",
                  allowDefaultAccent: true,
                  onSelectEmoji: (emoji) =>
                    onUpdateItemCustomization(customizePath, {
                      ...customizeCurrent,
                      iconKind: "emoji",
                      iconValue: emoji,
                    }),
                  onSelectImage: (dataUrl) =>
                    onUpdateItemCustomization(customizePath, {
                      ...customizeCurrent,
                      iconKind: "image",
                      iconValue: dataUrl,
                    }),
                  onSelectAccent: (colorToken) =>
                    onUpdateItemCustomization(customizePath, {
                      ...customizeCurrent,
                      colorToken,
                    }),
                  onReset: () => {
                    onUpdateItemCustomization(customizePath, null);
                    setCustomizePath(null);
                  },
                })}
              </div>
            )}

          {contextMenu !== null && contextNode !== null && (
            <div
              role="menu"
              aria-label={t.graphMenuLabel}
              data-testid="kveria-graph-context-menu"
              className="kveria-graph-context-menu"
              style={{
                left: `${contextMenu.clientX}px`,
                top: `${contextMenu.clientY}px`,
              }}
            >
              <div
                className="mb-1 border-b px-2 py-1 text-[10px] font-bold uppercase tracking-wide"
                style={{
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-muted)",
                }}
              >
                {contextNode.label}
              </div>

              {(contextNode.targetNodeId !== undefined ||
                contextNode.targetEvidenceId !== undefined) && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="kveria-graph-menu-open-tab"
                  onClick={() => {
                    activateGraphNode(contextNode, true);
                    setContextMenu(null);
                  }}
                  className="kveria-graph-menu-item"
                >
                  <IconFileText size={13} />
                  <span>{t.graphMenuOpenTab}</span>
                </button>
              )}

              {(contextNode.canonicalPath !== null &&
                contextNode.canonicalPath !== undefined) ||
              (contextNode.docId !== null &&
                contextNode.docId !== undefined) ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="kveria-graph-menu-jump-provenance"
                  onClick={() => {
                    jumpToTargetProvenance(
                      {
                        label: contextNode.label,
                        docId: contextNode.docId ?? null,
                        canonicalPath: contextNode.canonicalPath ?? null,
                        evidence: null,
                        commitId: contextNode.commitId ?? null,
                      },
                      false,
                    );
                    setContextMenu(null);
                  }}
                  className="kveria-graph-menu-item"
                >
                  <IconFileText size={13} />
                  <span>{t.graphMenuJumpProvenance}</span>
                </button>
              ) : null}

              {contextNode.targetNodeId !== undefined &&
                onSplitNodeRight !== undefined && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="kveria-graph-menu-split-right"
                    onClick={() => {
                      onSplitNodeRight(contextNode.targetNodeId!);
                      setContextMenu(null);
                    }}
                    className="kveria-graph-menu-item"
                  >
                    <IconSplitHorizontal size={13} />
                    <span>{t.graphMenuSplitRight}</span>
                  </button>
                )}

              {contextNode.targetNodeId !== undefined &&
                onSplitNodeDown !== undefined && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="kveria-graph-menu-split-down"
                    onClick={() => {
                      onSplitNodeDown(contextNode.targetNodeId!);
                      setContextMenu(null);
                    }}
                    className="kveria-graph-menu-item"
                  >
                    <IconSplitVertical size={13} />
                    <span>{t.graphMenuSplitDown}</span>
                  </button>
                )}

              {contextNode.targetNodeId !== undefined &&
                onPopOutNode !== undefined && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="kveria-graph-menu-popout"
                    onClick={() => {
                      onPopOutNode(contextNode.targetNodeId!);
                      setContextMenu(null);
                    }}
                    className="kveria-graph-menu-item"
                  >
                    <IconExternalWindow size={13} />
                    <span>{t.graphMenuPopOut}</span>
                  </button>
                )}

              <button
                type="button"
                role="menuitem"
                data-testid="kveria-graph-menu-focus-neighbors"
                onClick={() => {
                  const id = String(contextNode.entity.id);
                  const nextFocus = focusedEntityId === id ? null : id;
                  setFocusedEntityId(nextFocus);
                  setScopeMode(nextFocus !== null ? "local" : "global");
                  emitQueryChange({
                    focusNodeId: nextFocus,
                    depth: localDepth,
                  });
                  setContextMenu(null);
                }}
                className="kveria-graph-menu-item"
              >
                <IconCrosshair size={13} />
                <span>{t.graphMenuFocusNeighbors}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="kveria-graph-menu-save-view"
                onClick={() => {
                  setSaveDialogVisible(true);
                  setContextMenu(null);
                }}
                className="kveria-graph-menu-item"
              >
                <IconSave size={13} />
                <span>{t.graphMenuSaveView}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="kveria-graph-menu-pin"
                onClick={() => {
                  const id = String(contextNode.entity.id);
                  runtime.setNodePinned(id, !contextNode.pinned);
                  bumpState();
                  hostRef.current?.markDirty("graph-pin");
                  setContextMenu(null);
                }}
                className="kveria-graph-menu-item"
              >
                <IconPin size={13} />
                <span>
                  {contextNode.pinned
                    ? t.graphMenuUnpinPosition
                    : t.graphMenuPinPosition}
                </span>
              </button>

              {contextNode.itemPath !== undefined &&
                onUpdateItemCustomization !== undefined && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="kveria-graph-menu-customize"
                    onClick={() => {
                      setCustomizePath(contextNode.itemPath!);
                      setContextMenu(null);
                    }}
                    className="kveria-graph-menu-item"
                  >
                    <IconSparkles size={13} />
                    <span>{t.graphMenuCustomize}</span>
                  </button>
                )}

              {contextNode.itemPath !== undefined &&
                onToggleGroupMembership !== undefined && (
                  <div>
                    <button
                      type="button"
                      role="menuitem"
                      aria-expanded={addToGroupSubmenuOpen}
                      data-testid="kveria-graph-menu-add-group"
                      onClick={() => setAddToGroupSubmenuOpen((prev) => !prev)}
                      className="kveria-graph-menu-item justify-between"
                    >
                      <span className="inline-flex items-center gap-2">
                        <IconTag size={13} />
                        <span>{t.graphMenuAddToGroup}</span>
                      </span>
                      <IconPlus size={11} />
                    </button>

                    {addToGroupSubmenuOpen && (
                      <div
                        data-testid="kveria-graph-menu-group-list"
                        className="mt-1 space-y-0.5 border-t pt-1"
                        style={{ borderColor: "var(--border-subtle)" }}
                      >
                        {fileGroups.length === 0 ? (
                          <p
                            className="px-2 py-1 text-[11px]"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {t.explorerNoGroupsYet}
                          </p>
                        ) : (
                          fileGroups.map((group) => {
                            const isMember = group.memberPaths.includes(
                              contextNode.itemPath!,
                            );
                            return (
                              <button
                                key={group.id}
                                type="button"
                                role="menuitemcheckbox"
                                aria-checked={isMember}
                                data-testid={`kveria-graph-assign-group-${group.id}`}
                                onClick={() => {
                                  onToggleGroupMembership(
                                    group.id,
                                    contextNode.itemPath!,
                                  );
                                  setContextMenu(null);
                                  setAddToGroupSubmenuOpen(false);
                                }}
                                className="kveria-graph-menu-item justify-between"
                              >
                                <span className="truncate">{group.name}</span>
                                {isMember && <IconCheck size={12} />}
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                )}
            </div>
          )}
        </div>
      )}

      <GraphSaveViewDialog
        open={saveDialogVisible}
        locale={locale}
        defaultName={defaultSaveFileName}
        summary={{
          nodes: viewProjection.nodes.length,
          edges: viewProjection.edges.length,
          clusters: viewProjection.clusters.length,
        }}
        onClose={() => setSaveDialogVisible(false)}
        onSave={handleSaveGraphView}
      />
    </div>
  );
}
