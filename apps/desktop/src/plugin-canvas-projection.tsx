import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  attachLinkedCanvasView,
  normalizeCanvasPluginMotionDescriptors,
  serializeCanvasDocument,
  validateCanvasDocument,
  type CanvasDocument,
  type CanvasLinkedViewFacts,
  type CanvasLinkedViewMetadata,
  type CanvasPluginMotionHost,
} from "@kveria/canvas/core";
import { CanvasPanel } from "@kveria/canvas";
import {
  getWorkbenchTranslations,
  sanitizeUserErrorMessage,
  type ActivePluginFileViewerEntryUi,
  type WorkbenchState,
} from "@kveria/workbench-state";
import { getKveriaBridge } from "./workbench/types.ts";
import {
  buildWorkbenchPluginCanvasRegistry,
  createWorkbenchPluginCanvasMediaResolver,
  createWorkbenchPluginCanvasSandboxHost,
} from "./plugin-canvas-runtime.ts";

/** Props accepted by the plugin-driven Canvas projection surface. */
export interface PluginCanvasProjectionSurfaceProps {
  /** Source Vault file path opened for projection. */
  readonly filePath: string;
  /** Tab title for the projected canvas. */
  readonly title: string;
  /** Active plugin file-viewer entry resolving this source. */
  readonly entry: ActivePluginFileViewerEntryUi;
  /** SourceRef owning the opened source file, when resolved by the explorer. */
  readonly sourceRefId?: string | null;
  /** Workbench state providing Vault, config, locale, and canvas creation. */
  readonly state: WorkbenchState;
}

function projectionFileName(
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

/**
 * Generic surface rendering an active plugin's `"canvas-projection"` file
 * viewer through the existing portable `CanvasPanel`. Projection output is
 * validated as `.kvcanvas` and always read-only with runtime actor controls
 * kept interactive; saving snapshots or linked copies is an explicit action.
 *
 * @param props Source file, active viewer entry, and workbench state.
 * @returns Projected Canvas Panel or localized loading/error fallback.
 */
export function PluginCanvasProjectionSurface({
  filePath,
  title,
  entry,
  sourceRefId,
  state,
}: PluginCanvasProjectionSurfaceProps): ReactNode {
  const t = getWorkbenchTranslations(state.locale);
  const [document, setDocument] = useState<CanvasDocument | null>(null);
  const [facts, setFacts] = useState<CanvasLinkedViewFacts | undefined>();
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const documentRef = useRef<CanvasDocument | null>(null);
  documentRef.current = document;

  const vaultId = state.activeVault?.id;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMessage(null);
    setRefreshError(null);
    const bridge = getKveriaBridge();
    if (bridge?.projectPluginCanvas === undefined) {
      setLoading(false);
      setDocument(null);
      setErrorMessage(t.canvasLinkedViewRefreshFailed);
      return () => {
        cancelled = true;
      };
    }
    void bridge
      .projectPluginCanvas({
        pluginId: entry.pluginId,
        viewerId: entry.viewer.id,
        filePath,
        ...(vaultId !== undefined ? { vaultId } : {}),
        ...(sourceRefId !== undefined && sourceRefId !== null
          ? { sourceRefId }
          : {}),
        params: {},
        mode: "linked",
      })
      .then(
        (result) => {
          if (cancelled) {
            return;
          }
          const validated = validateCanvasDocument(result.document);
          if (!validated.valid || validated.document === null) {
            setDocument(null);
            setErrorMessage(
              validated.errors[0] ?? "Invalid projected canvas document.",
            );
            setLoading(false);
            return;
          }
          setDocument(validated.document);
          setFacts({
            sourceExists: true,
            sourceSha256: result.binding.sourceSha256,
            pluginActive: true,
            projectionAvailable: true,
          });
          setLoading(false);
        },
        (error: unknown) => {
          if (cancelled) {
            return;
          }
          setDocument(null);
          setErrorMessage(
            sanitizeUserErrorMessage(error, state.locale) ||
              t.canvasLinkedViewRefreshFailed,
          );
          setFacts({
            sourceExists: true,
            pluginActive: false,
            projectionAvailable: false,
          });
          setLoading(false);
        },
      );
    return () => {
      cancelled = true;
    };
    // Attempt re-runs retries; source file identity and active viewer re-project.
  }, [
    attempt,
    entry.pluginId,
    entry.viewer.id,
    filePath,
    sourceRefId,
    state.locale,
    t.canvasLinkedViewRefreshFailed,
    vaultId,
  ]);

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

  const handleRefresh = async (metadata: CanvasLinkedViewMetadata) => {
    if (refreshing) {
      return;
    }
    const bridge = getKveriaBridge();
    if (bridge?.projectPluginCanvas === undefined) {
      setRefreshError(t.canvasLinkedViewRefreshFailed);
      return;
    }
    const previousSnapshot = documentRef.current;
    setRefreshing(true);
    setRefreshError(null);
    try {
      const result = await bridge.projectPluginCanvas({
        pluginId: metadata.binding.pluginId,
        viewerId: metadata.binding.viewerId,
        filePath,
        ...(vaultId !== undefined ? { vaultId } : {}),
        sourceRefId: metadata.binding.sourceRefId,
        params: metadata.binding.params,
        mode: "linked",
      });
      const validated = validateCanvasDocument(result.document);
      if (!validated.valid || validated.document === null) {
        throw new Error(
          validated.errors[0] ?? "Invalid refreshed canvas projection.",
        );
      }
      if (documentRef.current !== previousSnapshot) {
        return;
      }
      setDocument(validated.document);
      setFacts({
        sourceExists: true,
        sourceSha256: result.binding.sourceSha256,
        pluginActive: true,
        projectionAvailable: true,
      });
    } catch (error: unknown) {
      setRefreshError(
        sanitizeUserErrorMessage(error, state.locale) ||
          t.canvasLinkedViewRefreshFailed,
      );
      const code =
        error !== null && typeof error === "object"
          ? (error as { readonly code?: unknown }).code
          : undefined;
      if (code === "FILE_NOT_FOUND" || code === "SOURCE_NOT_FOUND") {
        setFacts((prev) => ({
          sourceExists: false,
          pluginActive: prev?.pluginActive ?? true,
          projectionAvailable: prev?.projectionAvailable ?? true,
        }));
      } else if (code === "PLUGIN_NOT_FOUND") {
        setFacts((prev) => ({
          sourceExists: prev?.sourceExists ?? true,
          pluginActive: false,
          projectionAvailable: false,
        }));
      } else if (code === "CAPABILITY_DENIED") {
        setFacts((prev) => ({
          sourceExists: prev?.sourceExists ?? true,
          pluginActive: true,
          projectionAvailable: false,
        }));
      }
    } finally {
      setRefreshing(false);
    }
  };

  const saveProjection = async (
    current: CanvasDocument,
    metadata: CanvasLinkedViewMetadata,
    mode: "linked" | "snapshot",
  ) => {
    try {
      const attached = attachLinkedCanvasView(current, {
        mode,
        binding: metadata.binding,
      });
      const content = serializeCanvasDocument(attached);
      const ok = await state.createNewCanvas(
        projectionFileName(metadata.binding.relativePath, mode),
        undefined,
        metadata.binding.sourceRefId,
        { content },
      );
      if (!ok) {
        setRefreshError(t.canvasLinkedViewRefreshFailed);
      } else {
        setRefreshError(null);
      }
    } catch (error: unknown) {
      setRefreshError(
        sanitizeUserErrorMessage(error, state.locale) ||
          t.canvasLinkedViewRefreshFailed,
      );
    }
  };

  if (loading) {
    return (
      <section
        data-testid="kveria-plugin-canvas-projection-loading"
        aria-label={entry.viewer.label}
        className="flex min-h-0 flex-1 items-center justify-center p-6 text-xs"
        style={{ color: "var(--text-muted)" }}
      >
        {t.canvasProjectionLoading}
      </section>
    );
  }

  if (document === null) {
    return (
      <section
        data-testid="kveria-plugin-canvas-projection-error"
        role="alert"
        aria-label={t.canvasProjectionErrorTitle}
        className="flex min-h-0 flex-1 items-center justify-center p-6"
      >
        <div
          className="w-full max-w-lg space-y-3 rounded-2xl border p-5 shadow-sm"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--status-danger)",
            color: "var(--text-primary)",
          }}
        >
          <h2 className="text-sm font-semibold">
            {t.canvasProjectionErrorTitle}
          </h2>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            {errorMessage ?? t.canvasLinkedViewRefreshFailed}
          </p>
          <button
            type="button"
            data-testid="kveria-plugin-canvas-projection-retry"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
            className="kveria-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
          >
            {t.canvasProjectionRetryButton}
          </button>
        </div>
      </section>
    );
  }

  return (
    <div
      data-testid="kveria-plugin-canvas-projection"
      data-plugin-id={entry.pluginId}
      data-viewer-id={entry.viewer.id}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <CanvasPanel
        filePath={null}
        title={title}
        document={document}
        locale={state.locale}
        canvasConfig={state.appearance.canvas}
        graphConfig={state.appearance.graph}
        motionHost={motionHost}
        nodeRegistry={pluginCanvasRuntime.registry}
        sandboxHost={pluginCanvasSandboxHost}
        resolveMediaUrl={pluginCanvasMediaResolver}
        status="ready"
        readOnly={true}
        allowRuntimeControlsInReadOnly={true}
        onChange={(nextDocument) => {
          setDocument(nextDocument);
        }}
        linkedView={{
          ...(facts !== undefined ? { facts } : {}),
          refreshing,
          ...(refreshError !== null ? { errorMessage: refreshError } : {}),
          onRefresh: handleRefresh,
          onSaveSnapshot: async (current, metadata) => {
            await saveProjection(current, metadata, "snapshot");
          },
          onSaveLinkedView: async (current, metadata) => {
            await saveProjection(current, metadata, "linked");
          },
        }}
      />
    </div>
  );
}
