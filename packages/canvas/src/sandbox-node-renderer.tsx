import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import type { LocaleId } from "@kveria/core";
import {
  CanvasSandboxBridge,
  type CanvasSandboxFrameTarget,
  type CanvasSandboxHostHandlers,
} from "./sandbox-bridge.ts";
import {
  resolveCanvasLocalizedText,
  type CanvasNodeDefinition,
  type CanvasSandboxedRendererDescriptor,
} from "./node-registry.ts";
import type { CanvasActorAction, CanvasNode } from "./types.ts";
import type { CanvasNodeLabels } from "./nodes.tsx";

/** Host-mediated callbacks and resolver supplied for sandboxed renderers. */
export interface CanvasSandboxHostOptions {
  readonly resolveRendererUrl?: (
    descriptor: CanvasSandboxedRendererDescriptor,
    context: { readonly node: CanvasNode },
  ) => string | null;
  /** Host-resolved verified renderer HTML mounted via isolated `srcDoc`. */
  readonly resolveRendererSrcDoc?: (
    descriptor: CanvasSandboxedRendererDescriptor,
    context: { readonly node: CanvasNode },
  ) => string | null | Promise<string | null>;
  readonly vaultRead?: (request: {
    readonly node: CanvasNode;
    readonly path: string;
    readonly sourceRefId?: string;
  }) => unknown | Promise<unknown>;
  readonly resolveMedia?: (request: {
    readonly node: CanvasNode;
    readonly path: string;
    readonly sourceRefId?: string;
  }) => unknown | Promise<unknown>;
  readonly requestApproval?: (request: {
    readonly node: CanvasNode;
    readonly title?: string;
    readonly reason?: string;
  }) => unknown | Promise<unknown>;
  readonly requestExport?: (request: {
    readonly node: CanvasNode;
    readonly format?: string;
  }) => unknown | Promise<unknown>;
  readonly dispatchAction?: (request: {
    readonly node: CanvasNode;
    readonly action: CanvasActorAction;
  }) => unknown | Promise<unknown>;
}

/** Props accepted by the sandboxed iframe node renderer. */
export interface SandboxedNodeRendererProps {
  readonly node: CanvasNode;
  readonly definition: CanvasNodeDefinition;
  readonly renderer: CanvasSandboxedRendererDescriptor;
  readonly displayData: Readonly<Record<string, unknown>>;
  readonly labels: CanvasNodeLabels;
  readonly locale: LocaleId;
  readonly readOnly: boolean;
  readonly iframeAllowed: boolean;
  readonly sandboxHost?: CanvasSandboxHostOptions;
  readonly onUpdateData: (
    nodeId: string,
    patch: Record<string, unknown>,
  ) => void;
}

/** Basal icon-free drag grip matching built-in node chrome. */
function SandboxGrip({ nodeId }: { readonly nodeId: string }): ReactNode {
  return (
    <span
      data-testid={`kveria-canvas-node-drag-${nodeId}`}
      aria-hidden="true"
      className="inline-flex h-4 w-3 shrink-0 cursor-grab items-center justify-center text-[9px] leading-none opacity-60"
      style={{ color: "var(--text-muted)" }}
    >
      ⋮⋮
    </span>
  );
}

/**
 * Sandboxed iframe renderer for third-party rich UI node bundles. Enforces
 * `sandbox="allow-scripts"` without same-origin/forms/top-navigation access and
 * exposes only a host-mediated capability-scoped postMessage bridge.
 *
 * @param props Node snapshot, sandbox descriptor, labels and host callbacks.
 * @returns Isolated iframe or localized fallback card.
 */
export function SandboxedNodeRenderer(
  props: SandboxedNodeRendererProps,
): ReactNode {
  const {
    node,
    definition,
    renderer,
    displayData,
    labels,
    locale,
    readOnly,
    iframeAllowed,
    sandboxHost,
    onUpdateData,
  } = props;
  let url: string | null = null;
  if (iframeAllowed) {
    try {
      url = sandboxHost?.resolveRendererUrl?.(renderer, { node }) ?? null;
    } catch {
      url = null;
    }
  }
  const resolveSrcDoc = sandboxHost?.resolveRendererSrcDoc;
  const [reloadKey, setReloadKey] = useState(0);
  const [status, setStatus] = useState<
    "loading" | "ready" | "error" | "unavailable"
  >("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [resolvedSrcDoc, setResolvedSrcDoc] = useState<string | null>(null);
  const [srcDocPending, setSrcDocPending] = useState<boolean>(
    iframeAllowed && url === null && resolveSrcDoc !== undefined,
  );
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const bridgeRef = useRef<CanvasSandboxBridge | null>(null);
  const latestRef = useRef({
    node,
    displayData,
    readOnly,
    sandboxHost,
    onUpdateData,
  });
  latestRef.current = {
    node,
    displayData,
    readOnly,
    sandboxHost,
    onUpdateData,
  };
  const hasRendererSource = url !== null || resolvedSrcDoc !== null;

  const disposeBridge = useCallback((): void => {
    bridgeRef.current?.dispose();
    bridgeRef.current = null;
  }, []);

  const createBridge = useCallback((): CanvasSandboxBridge | null => {
    const frameWindow = frameRef.current?.contentWindow;
    if (frameWindow === null || frameWindow === undefined) {
      return null;
    }
    bridgeRef.current?.dispose();
    const capabilities = renderer.capabilities ?? [];
    const handlers: CanvasSandboxHostHandlers = {
      getNode: () => {
        const latest = latestRef.current;
        return {
          nodeId: latest.node.id,
          type: latest.node.type,
          typeVersion: latest.node.typeVersion,
          data: latest.displayData,
          readOnly: latest.readOnly,
          size: {
            width: latest.node.size.width,
            height: latest.node.size.height,
          },
        };
      },
      updateNode: (patch) => {
        const latest = latestRef.current;
        if (latest.readOnly) {
          return { ok: false, error: "Canvas node is read-only." };
        }
        latest.onUpdateData(latest.node.id, patch);
        return { ok: true };
      },
      vaultRead: (request) => {
        const latest = latestRef.current;
        if (latest.sandboxHost?.vaultRead === undefined) {
          throw new Error("Vault reads are not available for this node.");
        }
        return latest.sandboxHost.vaultRead({
          node: latest.node,
          path: request.path,
          ...(request.sourceRefId !== undefined
            ? { sourceRefId: request.sourceRefId }
            : {}),
        });
      },
      resolveMedia: (request) => {
        const latest = latestRef.current;
        if (latest.sandboxHost?.resolveMedia === undefined) {
          throw new Error("Media resolution is not available for this node.");
        }
        return latest.sandboxHost.resolveMedia({
          node: latest.node,
          path: request.path,
          ...(request.sourceRefId !== undefined
            ? { sourceRefId: request.sourceRefId }
            : {}),
        });
      },
      requestApproval: (request) => {
        const latest = latestRef.current;
        if (latest.sandboxHost?.requestApproval === undefined) {
          throw new Error("Approval requests are not available for this node.");
        }
        return latest.sandboxHost.requestApproval({
          node: latest.node,
          ...(request.title !== undefined ? { title: request.title } : {}),
          ...(request.reason !== undefined ? { reason: request.reason } : {}),
        });
      },
      requestExport: (request) => {
        const latest = latestRef.current;
        if (latest.sandboxHost?.requestExport === undefined) {
          throw new Error("Export requests are not available for this node.");
        }
        return latest.sandboxHost.requestExport({
          node: latest.node,
          ...(request.format !== undefined ? { format: request.format } : {}),
        });
      },
      dispatchAction: (action) => {
        const latest = latestRef.current;
        if (latest.readOnly) {
          return { ok: false, error: "Canvas node is read-only." };
        }
        if (latest.sandboxHost?.dispatchAction === undefined) {
          return { ok: false, error: "Action dispatch is not available." };
        }
        return latest.sandboxHost.dispatchAction({
          node: latest.node,
          action,
        });
      },
      onRendererError: (message) => {
        setErrorMessage(message);
        setStatus("error");
      },
      onRendererReady: () => {
        setStatus("ready");
      },
    };
    const bridge = new CanvasSandboxBridge({
      frame: frameWindow as unknown as CanvasSandboxFrameTarget,
      policy: {
        nodeId: node.id,
        capabilities,
        ...(renderer.timeoutMs !== undefined
          ? { timeoutMs: renderer.timeoutMs }
          : {}),
        ...(renderer.maxPayloadBytes !== undefined
          ? { maxPayloadBytes: renderer.maxPayloadBytes }
          : {}),
        ...(renderer.maxMessagesPerSecond !== undefined
          ? { maxMessagesPerSecond: renderer.maxMessagesPerSecond }
          : {}),
      },
      handlers,
    });
    bridgeRef.current = bridge;
    return bridge;
  }, [node.id, renderer]);

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const bridge = bridgeRef.current;
      if (bridge === null) {
        return;
      }
      bridge.handleMessage({
        data: event.data,
        origin: event.origin,
        source: event.source,
      });
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      disposeBridge();
    };
  }, [disposeBridge]);

  useEffect(() => {
    if (!iframeAllowed || url !== null) {
      setResolvedSrcDoc(null);
      setSrcDocPending(false);
      return;
    }
    if (resolveSrcDoc === undefined) {
      setResolvedSrcDoc(null);
      setSrcDocPending(false);
      return;
    }
    let cancelled = false;
    setSrcDocPending(true);
    setResolvedSrcDoc(null);
    void Promise.resolve()
      .then(() => resolveSrcDoc(renderer, { node: latestRef.current.node }))
      .then(
        (html) => {
          if (cancelled) {
            return;
          }
          setResolvedSrcDoc(
            typeof html === "string" && html.length > 0 ? html : null,
          );
          setSrcDocPending(false);
        },
        () => {
          if (cancelled) {
            return;
          }
          setResolvedSrcDoc(null);
          setSrcDocPending(false);
        },
      );
    return () => {
      cancelled = true;
    };
  }, [iframeAllowed, node.id, renderer, resolveSrcDoc, url]);

  useEffect(() => {
    if (!iframeAllowed || (!hasRendererSource && !srcDocPending)) {
      setStatus("unavailable");
    } else if (status === "unavailable") {
      setStatus("loading");
    }
  }, [hasRendererSource, iframeAllowed, srcDocPending, status]);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (bridge === null || bridge.isDisposed || status !== "ready") {
      return;
    }
    bridge.notify("node.updated", displayData);
  }, [displayData, status]);

  const handleFrameLoad = (event: SyntheticEvent<HTMLIFrameElement>): void => {
    void event;
    if (!hasRendererSource) {
      return;
    }
    const bridge = createBridge();
    bridge?.start();
  };

  const retry = (): void => {
    disposeBridge();
    setErrorMessage(null);
    setStatus("loading");
    setReloadKey((value) => value + 1);
  };

  const title = (() => {
    const rawTitle = displayData.title;
    return typeof rawTitle === "string" && rawTitle.length > 0
      ? rawTitle
      : resolveCanvasLocalizedText(definition.label, locale);
  })();
  const label = resolveCanvasLocalizedText(definition.label, locale);
  const exportFormats = definition.exportCapabilities.map(
    (item) => item.format,
  );
  const rootTestId = `kveria-canvas-sandbox-${node.id}`;
  const fallbackReason = !iframeAllowed
    ? labels.canvasNodeSandboxLimit
    : labels.canvasNodeSandboxUnavailable;

  return (
    <div
      data-testid={rootTestId}
      data-renderer-tier="sandboxed"
      role="group"
      aria-label={label}
      className="nodrag nowheel nopan flex min-h-0 flex-1 flex-col gap-1 overflow-hidden"
    >
      <div className="flex items-center gap-1.5">
        <SandboxGrip nodeId={node.id} />
        <span
          className="rounded px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
          style={{
            backgroundColor: "var(--md-secondary-container)",
            color: "var(--md-on-secondary-container)",
          }}
        >
          {label}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold">
          {title}
        </span>
        <span className="sr-only" data-export-formats={exportFormats.join(",")}>
          {`${labels.canvasNodeExportFormatsLabel}: ${exportFormats.join(", ")}`}
        </span>
      </div>
      {!hasRendererSource || status === "unavailable" ? (
        <div
          data-testid={`kveria-canvas-sandbox-fallback-${node.id}`}
          role="note"
          className="flex min-h-0 flex-1 items-center justify-center rounded border border-dashed p-2 text-center text-[10px]"
          style={{
            borderColor: "var(--border-subtle)",
            color: "var(--text-muted)",
          }}
        >
          {fallbackReason}
        </div>
      ) : status === "error" ? (
        <div
          data-testid={`kveria-canvas-sandbox-error-${node.id}`}
          role="alert"
          className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 rounded border border-dashed p-2 text-center text-[10px]"
          style={{
            borderColor: "var(--status-danger)",
            color: "var(--text-muted)",
          }}
        >
          <span>{labels.canvasNodeSandboxError}</span>
          {errorMessage !== null && errorMessage.length > 0 && (
            <span className="max-h-12 overflow-hidden break-words">
              {errorMessage}
            </span>
          )}
          <button
            type="button"
            data-testid={`kveria-canvas-sandbox-reload-${node.id}`}
            className="nodrag nowheel nopan kveria-btn px-2 py-0.5 text-[10px]"
            onClick={retry}
          >
            {labels.canvasNodeSandboxReload}
          </button>
        </div>
      ) : (
        <div className="relative min-h-0 flex-1 overflow-hidden rounded border border-dashed">
          <iframe
            key={`${node.id}-${reloadKey}-${url ?? `srcdoc-${resolvedSrcDoc?.length ?? 0}`}`}
            ref={frameRef}
            data-testid={`kveria-canvas-sandbox-iframe-${node.id}`}
            title={`${label}: ${labels.canvasNodeSandboxTitle}`}
            aria-label={`${label}: ${labels.canvasNodeSandboxTitle}`}
            {...(url !== null
              ? { src: url }
              : { srcDoc: resolvedSrcDoc ?? undefined })}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            loading="lazy"
            className="nodrag nowheel nopan h-full w-full border-0"
            style={{
              backgroundColor: "var(--surface-canvas)",
              minHeight: 72,
            }}
            onLoad={handleFrameLoad}
            onError={() => {
              setErrorMessage(null);
              setStatus("error");
            }}
          />
          {status === "loading" && (
            <span
              className="sr-only"
              role="status"
              data-testid={`kveria-canvas-sandbox-loading-${node.id}`}
            >
              {labels.canvasNodeSandboxLoading}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
