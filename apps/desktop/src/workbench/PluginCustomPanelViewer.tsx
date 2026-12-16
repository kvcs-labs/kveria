import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import {
  sanitizeSvgContent,
  type LocaleId,
  type ThemeMode,
} from "@kveria/core";
import { StreamdownMathView } from "@kveria/editor";
import { getWorkbenchTranslations } from "./i18n.ts";
import {
  IconFileText,
  IconListTree,
  IconPlug,
  IconRefresh,
  IconShield,
} from "./Icons.tsx";
import type { PluginViewerResolution } from "./plugin-viewer-helpers.ts";
import { sanitizeUserErrorMessage } from "./error-sanitizer.ts";
import {
  getKveriaBridge,
  openExternalUrlSafely,
  type PluginRenderFileViewerResultUi,
  type PluginStructuredTreeNodeUi,
  type PluginViewerRenderPayloadUi,
} from "./types.ts";

/** Props accepted by `PluginCustomPanelViewer`. */
export interface PluginCustomPanelViewerProps {
  readonly filePath: string;
  readonly vaultId?: string | null;
  readonly sourceRefId?: string | null;
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly resolution: Exclude<
    PluginViewerResolution,
    { readonly mode: "core-note" }
  >;
  readonly renderViewer?: (request: {
    readonly pluginId: string;
    readonly viewerId: string;
    readonly filePath: string;
    readonly vaultId?: string;
    readonly sourceRefId?: string;
  }) => Promise<PluginRenderFileViewerResultUi>;
  readonly onOpenPluginManager: () => void;
}

interface ViewerBoundaryProps {
  readonly title: string;
  readonly retryLabel: string;
  readonly onRetry: () => void;
  readonly children: ReactNode;
}

interface ViewerBoundaryState {
  readonly errorMessage: string | null;
}

class PluginViewerErrorBoundary extends Component<
  ViewerBoundaryProps,
  ViewerBoundaryState
> {
  override state: ViewerBoundaryState = { errorMessage: null };

  static getDerivedStateFromError(error: Error): ViewerBoundaryState {
    return {
      errorMessage: error.message || "Plugin panel rendering error.",
    };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Fault isolation boundary prevents renderer crash without logging secrets.
  }

  override render(): ReactNode {
    if (this.state.errorMessage !== null) {
      return (
        <div
          role="alert"
          data-testid="kveria-plugin-viewer-error"
          className="m-4 rounded-xl border p-4 text-xs"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--status-danger)",
            color: "var(--text-primary)",
          }}
        >
          <div
            className="mb-1 font-semibold"
            style={{ color: "var(--status-danger)" }}
          >
            {this.props.title}
          </div>
          <p className="mb-3" style={{ color: "var(--text-secondary)" }}>
            {this.state.errorMessage}
          </p>
          <button
            type="button"
            data-testid="kveria-plugin-viewer-retry"
            onClick={() => {
              this.setState({ errorMessage: null });
              this.props.onRetry();
            }}
            className="kveria-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
          >
            <IconRefresh size={13} />
            <span>{this.props.retryLabel}</span>
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function StructuredTreeBranch({
  node,
  depth = 0,
}: {
  readonly node: PluginStructuredTreeNodeUi;
  readonly depth?: number;
}) {
  const children = node.children ?? [];
  return (
    <li
      role="treeitem"
      aria-expanded={children.length > 0 ? true : undefined}
      className="space-y-1"
    >
      <div
        className="flex flex-wrap items-baseline gap-2 rounded-md px-2 py-1"
        style={{
          marginLeft: `${Math.min(depth, 8) * 14}px`,
          backgroundColor:
            depth === 0 ? "var(--surface-elevated)" : "transparent",
        }}
      >
        <span className="font-medium" style={{ color: "var(--text-primary)" }}>
          {node.label}
        </span>
        {node.detail !== undefined && node.detail.length > 0 && (
          <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
            {node.detail}
          </span>
        )}
      </div>
      {children.length > 0 && (
        <ul role="group" className="space-y-0.5">
          {children.map((child, idx) => (
            <StructuredTreeBranch
              key={`${child.id}:${idx}`}
              node={child}
              depth={depth + 1}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function SanitizedPluginPayloadView({
  payload,
  fileName,
  locale,
  theme,
  emptyTreeLabel,
}: {
  readonly payload: PluginViewerRenderPayloadUi;
  readonly fileName: string;
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly emptyTreeLabel: string;
}) {
  const safeSvgDataUrl = useMemo(() => {
    if (payload.kind !== "svg-scene") {
      return null;
    }
    const cleanSvg = sanitizeSvgContent(payload.svg);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`;
  }, [payload]);

  if (payload.kind === "svg-scene" && safeSvgDataUrl !== null) {
    return (
      <div
        data-testid="kveria-plugin-viewer-svg-scene"
        className="flex flex-col gap-3 p-4"
      >
        {payload.summary !== undefined && (
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            {payload.summary}
          </p>
        )}
        <div
          className="flex items-center justify-center overflow-auto rounded-xl border p-4"
          style={{
            backgroundColor: "var(--surface-canvas)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <img
            src={safeSvgDataUrl}
            alt={payload.title ?? fileName}
            width={payload.width}
            height={payload.height}
            className="max-h-[520px] max-w-full object-contain"
          />
        </div>
      </div>
    );
  }

  if (payload.kind === "structured-tree") {
    return (
      <div
        data-testid="kveria-plugin-viewer-structured-tree"
        className="space-y-3 p-4"
      >
        {payload.summary !== undefined && (
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            {payload.summary}
          </p>
        )}
        {payload.root.label.length === 0 ? (
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            {emptyTreeLabel}
          </p>
        ) : (
          <ul
            role="tree"
            aria-label={payload.title ?? fileName}
            className="space-y-1 rounded-xl border p-3 text-xs"
            style={{
              backgroundColor: "var(--surface-canvas)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <StructuredTreeBranch node={payload.root} />
          </ul>
        )}
      </div>
    );
  }

  if (payload.kind === "markdown") {
    return (
      <div
        data-testid="kveria-plugin-viewer-markdown"
        className="min-h-0 flex-1 overflow-auto p-4"
      >
        <StreamdownMathView
          markdown={payload.markdown}
          locale={locale}
          theme={theme}
          noteTitle={payload.title ?? fileName}
          showInlineTitle={false}
          onOpenExternalUrl={openExternalUrlSafely}
        />
      </div>
    );
  }

  return (
    <div
      data-testid="kveria-plugin-viewer-text"
      className="min-h-0 flex-1 overflow-auto p-4"
    >
      {payload.kind === "text" && payload.summary !== undefined && (
        <p className="mb-2 text-xs" style={{ color: "var(--text-secondary)" }}>
          {payload.summary}
        </p>
      )}
      <pre
        className="overflow-auto whitespace-pre-wrap rounded-xl border p-3 font-mono text-xs"
        style={{
          backgroundColor: "var(--surface-canvas)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-primary)",
        }}
      >
        {payload.kind === "text" ? payload.text : ""}
      </pre>
    </div>
  );
}

/**
 * Renders either an active sandboxed plugin `FileViewer / CustomPanel` output
 * (sanitized SVG, structured tree, Markdown, or text with error recovery) or the
 * unsupported-format fallback card with Plugin Manager shortcut.
 *
 * @param props File target, plugin resolution metadata, locale, theme, and callbacks.
 * @returns Accessible panel element replacing raw unsupported editor output.
 */
export function PluginCustomPanelViewer({
  filePath,
  vaultId,
  sourceRefId,
  locale,
  theme,
  resolution,
  renderViewer,
  onOpenPluginManager,
}: PluginCustomPanelViewerProps) {
  const t = getWorkbenchTranslations(locale);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<PluginRenderFileViewerResultUi | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);

  const retryLoad = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  const activeEntry =
    resolution.mode === "plugin-viewer" ? resolution.entry : undefined;

  useEffect(() => {
    if (activeEntry === undefined) {
      setResult(null);
      setErrorMessage(null);
      setLoading(false);
      return;
    }

    const invoker = renderViewer ?? getKveriaBridge()?.renderPluginFileViewer;
    if (invoker === undefined) {
      setResult(null);
      setErrorMessage("Plugin file-viewer bridge is unavailable.");
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMessage(null);
    void invoker({
      pluginId: activeEntry.pluginId,
      viewerId: activeEntry.viewer.id,
      filePath,
      ...(vaultId !== null && vaultId !== undefined ? { vaultId } : {}),
      ...(sourceRefId !== null && sourceRefId !== undefined
        ? { sourceRefId }
        : {}),
    }).then(
      (res) => {
        if (cancelled) {
          return;
        }
        setResult(res);
        setErrorMessage(null);
        setLoading(false);
      },
      (err: unknown) => {
        if (cancelled) {
          return;
        }
        setResult(null);
        setErrorMessage(sanitizeUserErrorMessage(err, locale));
        setLoading(false);
      },
    );

    return () => {
      cancelled = true;
    };
  }, [
    activeEntry,
    filePath,
    vaultId,
    sourceRefId,
    renderViewer,
    locale,
    attempt,
  ]);

  if (resolution.mode === "unsupported-fallback") {
    const hint = resolution.hint;
    const hintStatusLabel =
      hint === undefined
        ? null
        : hint.reason === "source-confined"
          ? t.unsupportedFormatSourceConfined
          : hint.reason === "error"
            ? `${t.settingsPluginStatusError}${hint.errorMessage ? `: ${hint.errorMessage}` : ""}`
            : hint.reason === "pending-consent"
              ? t.settingsPluginStatusConsentRequired
              : t.settingsPluginStatusDisabled;

    return (
      <section
        data-testid="kveria-unsupported-format-card"
        aria-label={t.unsupportedFormatTitle}
        className="flex min-h-0 flex-1 items-center justify-center p-6"
      >
        <div
          className="w-full max-w-lg space-y-4 rounded-2xl border p-5 shadow-sm"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          <div className="flex items-start gap-3">
            <span
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
              style={{
                backgroundColor: "var(--surface-elevated)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <IconFileText size={18} />
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold">
                  {t.unsupportedFormatTitle}
                </h2>
                <span
                  data-testid="kveria-unsupported-format-ext"
                  className="rounded border px-1.5 py-0.5 font-mono text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-elevated)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  {resolution.extension}
                </span>
              </div>
              <p
                className="truncate text-xs font-medium"
                style={{ color: "var(--text-secondary)" }}
              >
                {resolution.fileName}
              </p>
            </div>
          </div>

          <p
            className="text-xs leading-relaxed"
            style={{ color: "var(--text-secondary)" }}
          >
            {t.unsupportedFormatDescription}
          </p>

          {hint !== undefined ? (
            <div
              data-testid="kveria-unsupported-plugin-hint"
              className="space-y-1 rounded-xl border px-3 py-2.5 text-xs"
              style={{
                backgroundColor: "var(--surface-elevated)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <div className="flex items-center gap-1.5 font-medium">
                <IconPlug size={13} />
                <span>
                  {t.unsupportedFormatPluginHintPrefix}: {hint.pluginName} (
                  {hint.viewerLabel})
                </span>
              </div>
              {hintStatusLabel !== null && (
                <p style={{ color: "var(--text-muted)" }}>{hintStatusLabel}</p>
              )}
            </div>
          ) : (
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              {t.unsupportedFormatOpenExternallyHint}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              data-testid="kveria-open-plugin-manager-btn"
              onClick={onOpenPluginManager}
              className="kveria-btn kveria-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
            >
              <IconPlug size={13} />
              <span>{t.unsupportedFormatOpenPluginManager}</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      data-testid="kveria-plugin-custom-panel"
      data-plugin-id={resolution.entry.pluginId}
      data-viewer-id={resolution.entry.viewer.id}
      aria-label={`${resolution.entry.viewer.label}: ${resolution.fileName}`}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <header
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <IconListTree size={14} />
            <span>{resolution.fileName}</span>
          </span>
          <span
            data-testid="kveria-plugin-viewer-badge"
            className="kveria-pill-chip inline-flex items-center gap-1 text-[11px] font-medium"
          >
            <IconShield size={11} />
            <span>
              {t.pluginViewerPanelBadge}: {resolution.entry.pluginName} ·{" "}
              {resolution.entry.viewer.label}
            </span>
          </span>
        </div>

        <button
          type="button"
          data-testid="kveria-plugin-viewer-refresh"
          onClick={retryLoad}
          disabled={loading}
          className="kveria-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium"
        >
          <IconRefresh size={12} />
          <span>{t.pluginViewerRetryButton}</span>
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-auto">
        <PluginViewerErrorBoundary
          title={t.pluginViewerErrorTitle}
          retryLabel={t.pluginViewerRetryButton}
          onRetry={retryLoad}
        >
          {loading && (
            <div
              data-testid="kveria-plugin-viewer-loading"
              className="p-6 text-xs"
              style={{ color: "var(--text-muted)" }}
            >
              {t.pluginViewerLoading}
            </div>
          )}

          {!loading && errorMessage !== null && (
            <div
              role="alert"
              data-testid="kveria-plugin-viewer-error"
              className="m-4 rounded-xl border p-4 text-xs"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--status-danger)",
              }}
            >
              <div
                className="mb-1 font-semibold"
                style={{ color: "var(--status-danger)" }}
              >
                {t.pluginViewerErrorTitle}
              </div>
              <p className="mb-3" style={{ color: "var(--text-secondary)" }}>
                {errorMessage}
              </p>
              <button
                type="button"
                data-testid="kveria-plugin-viewer-retry"
                onClick={retryLoad}
                className="kveria-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
              >
                <IconRefresh size={13} />
                <span>{t.pluginViewerRetryButton}</span>
              </button>
            </div>
          )}

          {!loading && errorMessage === null && result !== null && (
            <SanitizedPluginPayloadView
              payload={result.payload}
              fileName={resolution.fileName}
              locale={locale}
              theme={theme}
              emptyTreeLabel={t.pluginViewerEmptyTree}
            />
          )}
        </PluginViewerErrorBoundary>
      </div>
    </section>
  );
}
